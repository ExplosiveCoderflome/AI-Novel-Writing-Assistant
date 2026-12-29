import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import {
  BOOK_ANALYSIS_SECTIONS,
  type BookAnalysisSectionKey,
} from "@ai-novel/shared/types/bookAnalysis";
import {
  CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION,
  OPTIONAL_SECTIONS_BY_CARRYOVER_MODE,
  REQUIRED_SECTIONS_BY_CARRYOVER_MODE,
  creativeCarryoverContractSchema,
  getCarryoverSourceProperNouns,
  type CreativeCarryoverClosenessMode,
  type CreativeCarryoverContract,
  type CreativeCarryoverMode,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { getManualBookAnalysisContent } from "@ai-novel/shared/utils/bookAnalysisContent";
import {
  evaluateBookAnalysisSourceCoverage,
  evaluateCarryoverCoverageWarning,
  formatBookAnalysisSourceCoverageForPrompt,
  type BookAnalysisSourceCoverage,
} from "@ai-novel/shared/utils/bookAnalysisCoverage";
import { prisma } from "../../../../db/prisma";
import { AppError } from "../../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { StructuredOutputError } from "../../../../llm/structuredOutput";
import {
  CarryoverValidationError,
  creativeCarryoverContractPrompt,
} from "../../../../prompting/prompts/novel/creativeCarryoverContract.prompts";
import { normalizeBookAnalysisStructuredData } from "../../../bookAnalysis/shared/bookAnalysis.utils";
import { bookAnalysisService } from "../../../bookAnalysis/BookAnalysisService";

const SECTION_TITLE_BY_KEY = new Map(
  BOOK_ANALYSIS_SECTIONS.map((section) => [section.key, section.title] as const),
);

const MAX_SECTION_CHARS = 2_400;
const MAX_SECTION_PROSE_WITH_STRUCTURED_CHARS = 1_200;

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }
  if (signal.reason instanceof Error) {
    throw signal.reason;
  }
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  throw error;
}

export type CreativeCarryoverGenerateResult =
  | {
    status: "ready";
    contract: CreativeCarryoverContract;
    sourceCoverage?: BookAnalysisSourceCoverage;
    coverageWarning?: string | null;
  }
  | {
    status: "insufficient_material";
    bookAnalysisId: string;
    analysisTitle: string;
    missingSectionKeys: BookAnalysisSectionKey[];
    missingSectionTitles: string[];
    sourceVersionReadable: boolean;
  };

type SectionRow = {
  sectionKey: string;
  title: string;
  structuredDataJson: string | null;
  aiContent: string | null;
  editedContent: string | null;
};

function isReadableSection(section: SectionRow | undefined): boolean {
  if (!section) {
    return false;
  }
  if ((section.editedContent ?? "").trim() || (section.aiContent ?? "").trim()) {
    return true;
  }
  if (!section.structuredDataJson?.trim()) {
    return false;
  }
  try {
    const parsed = JSON.parse(section.structuredDataJson) as unknown;
    return Boolean(parsed && typeof parsed === "object" && Object.keys(parsed as object).length > 0);
  } catch {
    return false;
  }
}

function clipText(value: string, maxChars: number): string {
  const normalized = value.trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function formatSectionForPrompt(section: SectionRow): string {
  const manualContent = getManualBookAnalysisContent(section);
  let structuredBlock = "";
  if (!manualContent && section.structuredDataJson?.trim()) {
    try {
      const parsed = JSON.parse(section.structuredDataJson) as unknown;
      if (parsed && typeof parsed === "object") {
        const normalized = normalizeBookAnalysisStructuredData(
          section.sectionKey as BookAnalysisSectionKey,
          parsed as Record<string, unknown>,
        );
        if (Object.keys(normalized).length > 0) {
          structuredBlock = JSON.stringify(normalized, null, 2);
        }
      }
    } catch {
      structuredBlock = "";
    }
  }
  const prose = manualContent ?? section.aiContent?.trim() ?? "";
  const proseLimit = !manualContent && structuredBlock
    ? MAX_SECTION_PROSE_WITH_STRUCTURED_CHARS
    : MAX_SECTION_CHARS;
  const parts = [
    `## ${section.title} (${section.sectionKey})`,
    structuredBlock ? `结构化结论：\n${structuredBlock}` : "",
    prose ? `正文摘录：\n${clipText(prose, proseLimit)}` : "",
  ].filter(Boolean);
  return parts.join("\n");
}

function extractProperNounsFromSections(sections: readonly SectionRow[]): string[] {
  const overview = sections.find((section) => section.sectionKey === "overview");
  if (!overview?.structuredDataJson?.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(overview.structuredDataJson) as Record<string, unknown>;
    const normalized = normalizeBookAnalysisStructuredData("overview", parsed);
    const nouns = normalized.sourceProperNouns;
    return Array.isArray(nouns)
      ? nouns.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function resolveUsedSectionKeys(
  mode: CreativeCarryoverMode,
  sectionByKey: Map<string, SectionRow>,
): BookAnalysisSectionKey[] {
  const required = REQUIRED_SECTIONS_BY_CARRYOVER_MODE[mode];
  const optional = OPTIONAL_SECTIONS_BY_CARRYOVER_MODE[mode];
  const used: BookAnalysisSectionKey[] = [];
  for (const key of required) {
    used.push(key);
  }
  for (const key of optional) {
    if (isReadableSection(sectionByKey.get(key))) {
      used.push(key);
    }
  }
  return used;
}

export class CreativeCarryoverContractService {
  async evaluateMaterials(input: {
    mode: CreativeCarryoverMode;
    bookAnalysisId: string;
  }): Promise<{
    analysis: {
      id: string;
      title: string;
      documentId: string;
      documentVersionId: string;
      documentTitle: string;
      documentVersionNumber: number;
    };
    sections: SectionRow[];
    usedSectionKeys: BookAnalysisSectionKey[];
    missingSectionKeys: BookAnalysisSectionKey[];
    missingSectionTitles: string[];
    sourceVersionReadable: boolean;
    sourceCoverage: BookAnalysisSourceCoverage;
    coverageWarning: string | null;
    sourceCharacterNames?: string[];
    analysisProperNouns?: string[];
  }> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: input.bookAnalysisId },
      select: {
        id: true,
        title: true,
        status: true,
        documentId: true,
        documentVersionId: true,
        sourceStartOffset: true,
        sourceEndOffset: true,
        sourceScopeLabel: true,
        document: { select: { title: true } },
        documentVersion: { select: { id: true, versionNumber: true, content: true } },
        ...(input.mode === "adaptation" ? {
          characters: { where: { importance: "high" }, orderBy: { sortOrder: "asc" }, take: 20, select: { name: true } },
        } : {}),
        sections: {
          select: {
            sectionKey: true,
            title: true,
            structuredDataJson: true,
            aiContent: true,
            editedContent: true,
          },
        },
      },
    });

    if (!analysis) {
      throw new AppError("未找到对应的拆书结果。", 404, { uiMessage: { key: "serviceErrors:analysisResultNotFound" } });
    }
    if (analysis.status !== "succeeded") {
      throw new AppError("请先完成拆书后再生成创作承接方案。", 400, { uiMessage: { key: "serviceErrors:completeTheBookAnalysisBeforeGeneratingAnAdaptationPlan" } });
    }

    const sectionByKey = new Map(analysis.sections.map((section) => [section.sectionKey, section]));
    const missingSectionKeys = REQUIRED_SECTIONS_BY_CARRYOVER_MODE[input.mode]
      .filter((key) => !isReadableSection(sectionByKey.get(key)));
    const missingSectionTitles = missingSectionKeys
      .map((key) => SECTION_TITLE_BY_KEY.get(key) ?? key);

    const sourceContent = analysis.documentVersion?.content ?? "";
    const sourceVersionReadable = Boolean(sourceContent.trim());
    if (!sourceVersionReadable) {
      missingSectionTitles.push("原文版本");
    }

    const sourceCoverage = evaluateBookAnalysisSourceCoverage({
      totalChars: sourceContent.length,
      sourceStartOffset: analysis.sourceStartOffset,
      sourceEndOffset: analysis.sourceEndOffset,
      sourceScopeLabel: analysis.sourceScopeLabel,
    });
    const coverageWarning = evaluateCarryoverCoverageWarning(input.mode, sourceCoverage);
    const analysisProperNouns = input.mode === "adaptation"
      ? extractProperNounsFromSections(analysis.sections)
      : [];

    return {
      analysis: {
        id: analysis.id,
        title: analysis.title,
        documentId: analysis.documentId,
        documentVersionId: analysis.documentVersionId,
        documentTitle: analysis.document.title,
        documentVersionNumber: analysis.documentVersion?.versionNumber ?? 1,
      },
      sections: analysis.sections,
      usedSectionKeys: resolveUsedSectionKeys(input.mode, sectionByKey),
      missingSectionKeys,
      missingSectionTitles,
      sourceVersionReadable,
      sourceCoverage,
      coverageWarning,
      ...(analysis.characters?.length ? { sourceCharacterNames: analysis.characters.map((character) => character.name) } : {}),
      ...(analysisProperNouns.length ? { analysisProperNouns } : {}),
    };
  }

  async generate(input: {
    writingLanguage?: WritingLanguage;
    mode: CreativeCarryoverMode;
    closenessMode?: CreativeCarryoverClosenessMode;
    bookAnalysisId: string;
    userIdea?: string;
    provider?: LLMProvider | string;
    model?: string;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<CreativeCarryoverGenerateResult> {
    throwIfAborted(input.signal);
    const effectiveCloseness: CreativeCarryoverClosenessMode | undefined = input.mode === "adaptation"
      ? (input.closenessMode === "structure_only" ? "structure_only" : "same_genre_skeleton")
      : undefined;
    const materials = await this.evaluateMaterials({
      mode: input.mode,
      bookAnalysisId: input.bookAnalysisId,
    });
    throwIfAborted(input.signal);

    if (materials.missingSectionTitles.length > 0) {
      return {
        status: "insufficient_material",
        bookAnalysisId: materials.analysis.id,
        analysisTitle: materials.analysis.title,
        missingSectionKeys: materials.missingSectionKeys,
        missingSectionTitles: materials.missingSectionTitles,
        sourceVersionReadable: materials.sourceVersionReadable,
      };
    }

    const sectionByKey = new Map(materials.sections.map((section) => [section.sectionKey, section]));
    const sectionSummaries = materials.usedSectionKeys
      .map((key) => sectionByKey.get(key))
      .filter((section): section is SectionRow => Boolean(section))
      .map((section) => formatSectionForPrompt(section))
      .join("\n\n");

    let openingMicroSummary = "";
    if (input.mode === "adaptation") {
      try {
        const microList = await bookAnalysisService.listChapterMicroAnalyses(materials.analysis.id);
        const openingMicros = microList.filter((item) => item.chapterIndex <= 2).slice(0, 3);
        if (openingMicros.length > 0) {
          openingMicroSummary = openingMicros
            .map((item) => [
              `第 ${item.chapterIndex + 1} 章（${item.chapterTitle}）：`,
              `- 前300字切入：${clipText(item.openingHook300, 180)}`,
              `- 章末留钩：${clipText(item.endingHookFormula, 160)}`,
              item.reusableTakeaways.length > 0
                ? `- 可迁移招式：${item.reusableTakeaways.slice(0, 3).join("；")}`
                : "",
            ].filter(Boolean).join("\n"))
            .join("\n\n");
        }
      } catch {
        openingMicroSummary = "";
      }
    }

    throwIfAborted(input.signal);
    const result = await runStructuredPrompt({
      asset: creativeCarryoverContractPrompt,
      promptInput: {
        mode: input.mode,
        closenessMode: effectiveCloseness,
        analysisTitle: materials.analysis.title,
        documentTitle: materials.analysis.documentTitle,
        documentVersionNumber: materials.analysis.documentVersionNumber,
        sourceCoverageText: formatBookAnalysisSourceCoverageForPrompt(materials.sourceCoverage),
        userIdea: input.userIdea?.trim() || undefined,
        openingMicroSummary: openingMicroSummary || undefined,
        sectionSummaries,
      },
      options: {
        writingLanguage: input.writingLanguage,
        provider: input.provider,
        model: input.model,
        temperature: input.temperature ?? 0.45,
        signal: input.signal,
        stage: "auto_director",
        itemKey: "creative_carryover_contract",
        entrypoint: "auto_director_create",
      },
    }).catch((error: unknown) => {
      if (error instanceof CarryoverValidationError) {
        const key = input.mode === "adaptation"
          ? "serviceErrors:carryoverInvalidAdaptationPlan"
          : "serviceErrors:carryoverInvalidContinuationPlan";
        throw new AppError(`${error.message}请重新生成承接方案。`, 422, { uiMessage: { key } });
      }
      if (error instanceof StructuredOutputError && error.category === "schema_mismatch") {
        throw new AppError("生成的承接方案字段不完整，请重新生成承接方案。", 422, {
          uiMessage: { key: "serviceErrors:carryoverIncompletePlan" },
        });
      }
      throw error;
    });

    const adaptationFocus = result.output.adaptationFocus;
    const forbiddenSourceProperNouns = adaptationFocus && input.mode === "adaptation"
      ? getCarryoverSourceProperNouns([
        ...(adaptationFocus.forbiddenSourceProperNouns ?? []).slice(0, 16),
        ...(materials.analysisProperNouns ?? []),
        ...(materials.sourceCharacterNames ?? []),
      ])
      : [];
    const contract = creativeCarryoverContractSchema.parse({
      ...result.output,
      ...(adaptationFocus && forbiddenSourceProperNouns.length > 0
        ? { adaptationFocus: { ...adaptationFocus, forbiddenSourceProperNouns } }
        : {}),
      schemaVersion: CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION,
      mode: input.mode,
      closenessMode: effectiveCloseness,
      bookAnalysisId: materials.analysis.id,
      documentId: materials.analysis.documentId,
      documentVersionId: materials.analysis.documentVersionId,
      documentVersionNumber: materials.analysis.documentVersionNumber,
      documentTitle: materials.analysis.documentTitle,
      usedSectionKeys: materials.usedSectionKeys,
      generatedAt: new Date().toISOString(),
      adopted: false,
    });

    return {
      status: "ready",
      contract,
      sourceCoverage: materials.sourceCoverage,
      coverageWarning: materials.coverageWarning,
    };
  }
}

export const creativeCarryoverContractService = new CreativeCarryoverContractService();
