import type { BookAnalysisSectionKey, BookAnalysisTimelineNode } from "@ai-novel/shared/types/bookAnalysis";
import {
  BOOK_ANALYSIS_STRUCTURED_FIELD_LABELS,
  BOOK_ANALYSIS_STRUCTURED_FIELD_SPECS,
} from "@ai-novel/shared/types/bookAnalysis";
import { groupBookAnalysisTimelineNodesByPhase } from "@ai-novel/shared/utils/bookAnalysisTimeline";
import { getManualBookAnalysisContent } from "@ai-novel/shared/utils/bookAnalysisContent";
import {
  formatCreativeCarryoverPromptBlock,
  parseCreativeCarryoverContract,
  resolveCreativeCarryoverCloseness,
  type CreativeCarryoverClosenessMode,
  type CreativeCarryoverContract,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import { prisma } from "../../db/prisma";
import {
  listActiveKnowledgeDocumentContents,
  resolveKnowledgeDocumentIds,
} from "../knowledge/common";
import { normalizeBookAnalysisStructuredData } from "../bookAnalysis/shared/bookAnalysis.utils";

export type NovelReferenceStage =
  | "outline"
  | "adaptation_candidate"
  | "structured_outline"
  | "bible"
  | "beats"
  | "character";

const MAX_REFERENCE_CHARS_PER_STAGE = 5_000;
const MAX_KNOWLEDGE_EXCERPT_CHARS = 1_500;
const MAX_FALLBACK_SECTION_CHARS = 1_200;
const ALL_SECTION_KEYS: BookAnalysisSectionKey[] = [
  "overview",
  "plot_structure",
  "timeline",
  "character_system",
  "worldbuilding",
  "themes",
  "style_technique",
  "market_highlights",
];
const ALL_SECTION_KEY_SET = new Set<BookAnalysisSectionKey>(ALL_SECTION_KEYS);

interface ResolvedAnalysis {
  id: string;
  title: string;
  documentTitle: string;
  documentVersionNumber: number;
  sections: Array<{
    sectionKey: string;
    title: string;
    structuredDataJson: string | null;
    aiContent: string | null;
    editedContent: string | null;
  }>;
}

interface ContinuationAnalysisConfig {
  enabled: boolean;
  analysisId: string | null;
  sectionKeys: Set<BookAnalysisSectionKey> | null;
}

type PrimaryReferenceAnalysisConfig = ContinuationAnalysisConfig;

function clipText(source: string, maxChars: number): string {
  const normalized = source.replace(/\r\n?/g, "\n").trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }
  return `${normalized.slice(0, maxChars).trim()}\n...(truncated)`;
}

function formatStructuredArrayItem(item: unknown): string {
  if (item === null || item === undefined) {
    return "";
  }
  if (typeof item === "object") {
    const record = item as Record<string, unknown>;
    if (typeof record.clue === "string" && record.clue.trim()) {
      const status = record.status === "resolved" ? "已回收" : "待回收";
      return `${record.clue.trim()}（${status}）`;
    }
    if (typeof record.segmentLabel === "string" && typeof record.tensionScore === "number") {
      const tone = typeof record.emotionTone === "string" && record.emotionTone.trim() ? `/${record.emotionTone.trim()}` : "";
      return `${record.segmentLabel.trim()}：张力${record.tensionScore}/5${tone}`;
    }
    if (typeof record.label === "string" && record.label.trim()) {
      return record.label.trim();
    }
    return "";
  }
  return String(item).trim();
}

function formatStructuredData(data: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) {
      continue;
    }
    const label = BOOK_ANALYSIS_STRUCTURED_FIELD_LABELS[key] ?? key;
    if (Array.isArray(value)) {
      const items = value.map(formatStructuredArrayItem).filter(Boolean);
      if (items.length > 0) {
        lines.push(`- ${label}: ${items.join("; ")}`);
      }
      continue;
    }
    if (typeof value === "object") {
      continue;
    }
    const text = String(value).trim();
    if (text) {
      lines.push(`- ${label}: ${text}`);
    }
  }
  return lines.join("\n");
}

function formatTimelineNode(node: BookAnalysisTimelineNode): string {
  const meta = [
    node.timeHint ? `时间=${node.timeHint}` : "",
    node.sourceRefs?.length ? `来源=${node.sourceRefs.join(", ")}` : "",
  ].filter(Boolean).join("; ");
  return meta ? `- ${node.label} (${meta})` : `- ${node.label}`;
}

function formatTimelineNodes(nodes: BookAnalysisTimelineNode[]): string {
  if (nodes.length === 0) {
    return "";
  }
  return groupBookAnalysisTimelineNodesByPhase(nodes)
    .map((group) => `### ${group.phase}\n${group.nodes.map((node) => formatTimelineNode(node)).join("\n")}`)
    .join("\n");
}

function formatTimelineStructuredData(data: Record<string, unknown>): string {
  const normalized = normalizeBookAnalysisStructuredData("timeline", data);
  const lines: string[] = [];

  for (const field of BOOK_ANALYSIS_STRUCTURED_FIELD_SPECS.timeline) {
    const label = BOOK_ANALYSIS_STRUCTURED_FIELD_LABELS[field.key] ?? field.key;
    const value = normalized[field.key];
    if (field.type === "timelineNodeArray") {
      const nodes = Array.isArray(value) ? value as BookAnalysisTimelineNode[] : [];
      const formatted = formatTimelineNodes(nodes);
      if (formatted) {
        lines.push(`## ${label}`, formatted);
      }
      continue;
    }

    const values = Array.isArray(value)
      ? value.map((item) => String(item).trim()).filter(Boolean)
      : [];
    if (values.length > 0) {
      lines.push(`## ${label}`, values.map((item) => `- ${item}`).join("\n"));
    }
  }
  return lines.join("\n");
}

function parseStructuredData(json: string | null): Record<string, unknown> | null {
  if (!json?.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(json) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function extractSectionText(
  section: {
    sectionKey: string;
    title: string;
    structuredDataJson: string | null;
    aiContent: string | null;
    editedContent: string | null;
  },
): string {
  const manualContent = getManualBookAnalysisContent(section);
  if (manualContent) {
    return `## ${section.title}\n${clipText(manualContent, MAX_FALLBACK_SECTION_CHARS)}`;
  }
  const data = parseStructuredData(section.structuredDataJson);
  if (data && Object.keys(data).length > 0) {
    const structuredText = section.sectionKey === "timeline"
      ? formatTimelineStructuredData(data)
      : formatStructuredData(data);
    if (structuredText.trim()) {
      return `## ${section.title}\n${structuredText}`;
    }
  }
  const fallback = section.aiContent?.trim() || "";
  if (!fallback) {
    return "";
  }
  return `## ${section.title}\n${clipText(fallback, MAX_FALLBACK_SECTION_CHARS)}`;
}

function parseContinuationSectionKeys(raw: string | null | undefined): Set<BookAnalysisSectionKey> | null {
  if (!raw?.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return null;
    }
    const keys = parsed
      .map((item) => (typeof item === "string" ? item : ""))
      .filter((item): item is BookAnalysisSectionKey => ALL_SECTION_KEY_SET.has(item as BookAnalysisSectionKey));
    if (keys.length === 0) {
      return null;
    }
    return new Set(keys);
  } catch {
    return null;
  }
}

function toResolvedAnalysis(source: {
  id: string;
  title: string;
  document: { title: string };
  documentVersion: { versionNumber: number };
  sections: Array<{
    sectionKey: string;
    title: string;
    structuredDataJson: string | null;
    aiContent: string | null;
    editedContent: string | null;
  }>;
}): ResolvedAnalysis {
  return {
    id: source.id,
    title: source.title,
    documentTitle: source.document.title,
    documentVersionNumber: source.documentVersion.versionNumber,
    sections: source.sections,
  };
}

const STAGE_SECTION_MAP: Record<NovelReferenceStage, BookAnalysisSectionKey[]> = {
  outline: ["plot_structure", "timeline", "worldbuilding", "overview"],
  adaptation_candidate: ["plot_structure", "style_technique", "market_highlights"],
  structured_outline: ["plot_structure", "timeline", "character_system"],
  bible: ["character_system", "worldbuilding", "themes"],
  beats: ["plot_structure", "timeline", "market_highlights"],
  character: ["character_system"],
};

const FRAMING_SECTION_KEYS: Record<"continuation" | "adaptation", BookAnalysisSectionKey[]> = {
  continuation: ["overview", "character_system", "plot_structure", "timeline", "market_highlights"],
  adaptation: ["overview", "plot_structure", "themes", "style_technique", "market_highlights"],
};

const MAX_FRAMING_REFERENCE_CHARS = 4_500;

export class NovelReferenceService {
  async buildReferenceFromAnalysisId(
    analysisId: string | null | undefined,
    stage: NovelReferenceStage,
    sectionKeys?: BookAnalysisSectionKey[] | null,
  ): Promise<string> {
    if (!analysisId) {
      return "";
    }
    const analysis = await this.resolveAnalysisById(analysisId);
    if (!analysis) {
      return "";
    }
    const stageKeys = new Set(STAGE_SECTION_MAP[stage]);
    const selected = sectionKeys?.length
      ? new Set(sectionKeys.filter((key) => stageKeys.has(key)))
      : stageKeys;
    return clipText(
      this.buildAnalysisBlock(analysis, selected.size > 0 ? selected : stageKeys, "analysis.reference.input"),
      MAX_REFERENCE_CHARS_PER_STAGE,
    );
  }

  async buildFramingReferenceFromAnalysisId(
    analysisId: string | null | undefined,
    intent: "continuation" | "adaptation",
    sectionKeys?: BookAnalysisSectionKey[] | null,
  ): Promise<string> {
    if (!analysisId) {
      return "";
    }
    const analysis = await this.resolveAnalysisById(analysisId);
    if (!analysis) {
      return "";
    }
    const defaults = FRAMING_SECTION_KEYS[intent];
    const preferred = sectionKeys?.length
      ? sectionKeys.filter((key) => defaults.includes(key) || ALL_SECTION_KEY_SET.has(key))
      : defaults;
    const selected = new Set(preferred.length > 0 ? preferred : defaults);
    return clipText(
      this.buildAnalysisBlock(
        analysis,
        selected,
        intent === "continuation" ? "continuation.framing.analysis" : "structure.framing.analysis",
      ),
      MAX_FRAMING_REFERENCE_CHARS,
    );
  }

  private async resolveContinuationAnalysisConfig(novelId: string): Promise<ContinuationAnalysisConfig> {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      select: {
        writingMode: true,
        continuationBookAnalysisId: true,
        continuationBookAnalysisSections: true,
      },
    });
    if (!novel || novel.writingMode !== "continuation" || !novel.continuationBookAnalysisId) {
      return {
        enabled: false,
        analysisId: null,
        sectionKeys: null,
      };
    }
    return {
      enabled: true,
      analysisId: novel.continuationBookAnalysisId,
      sectionKeys: parseContinuationSectionKeys(novel.continuationBookAnalysisSections),
    };
  }

  private async resolvePrimaryReferenceAnalysisConfig(novelId: string): Promise<PrimaryReferenceAnalysisConfig> {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      select: {
        writingMode: true,
        referenceBookAnalysisId: true,
        referenceBookAnalysisSections: true,
      },
    });
    if (!novel || novel.writingMode !== "original" || !novel.referenceBookAnalysisId) {
      return { enabled: false, analysisId: null, sectionKeys: null };
    }
    return {
      enabled: true,
      analysisId: novel.referenceBookAnalysisId,
      sectionKeys: parseContinuationSectionKeys(novel.referenceBookAnalysisSections),
    };
  }

  async resolveAnalysesForNovel(novelId: string): Promise<ResolvedAnalysis[]> {
    const bindings = await prisma.knowledgeBinding.findMany({
      where: {
        targetType: "novel",
        targetId: novelId,
        document: { status: "enabled" },
      },
      select: { documentId: true },
    });
    const documentIds = [...new Set(bindings.map((item) => item.documentId))];
    if (documentIds.length === 0) {
      return [];
    }

    const analyses = await prisma.bookAnalysis.findMany({
      where: {
        documentId: { in: documentIds },
        status: "succeeded",
      },
      include: {
        document: { select: { title: true } },
        documentVersion: { select: { versionNumber: true } },
        sections: {
          orderBy: { sortOrder: "asc" },
          select: {
            sectionKey: true,
            title: true,
            structuredDataJson: true,
            aiContent: true,
            editedContent: true,
          },
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    return analyses.map((item) => toResolvedAnalysis(item));
  }

  private async resolveAnalysisById(analysisId: string): Promise<ResolvedAnalysis | null> {
    const analysis = await prisma.bookAnalysis.findFirst({
      where: {
        id: analysisId,
        status: "succeeded",
      },
      include: {
        document: { select: { title: true } },
        documentVersion: { select: { versionNumber: true } },
        sections: {
          orderBy: { sortOrder: "asc" },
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
    return analysis ? toResolvedAnalysis(analysis) : null;
  }

  async resolveKnowledgeContentsForNovel(novelId: string): Promise<
    Array<{
      id: string;
      title: string;
      content: string;
    }>
  > {
    const documentIds = await resolveKnowledgeDocumentIds({
      targetType: "novel",
      targetId: novelId,
    });
    if (documentIds.length === 0) {
      return [];
    }
    const contents = await listActiveKnowledgeDocumentContents(documentIds);
    return contents.map((item) => ({
      id: item.id,
      title: item.title,
      content: item.content,
    }));
  }

  private buildAnalysisBlock(
    analysis: ResolvedAnalysis,
    sectionKeys: Set<BookAnalysisSectionKey>,
    tag: string,
  ): string {
    const texts = analysis.sections
      .filter((section) => sectionKeys.has(section.sectionKey as BookAnalysisSectionKey))
      .map((section) => extractSectionText(section))
      .filter((item) => item.trim().length > 0);
    if (texts.length === 0) {
      return "";
    }
    return `[${tag}] ${analysis.title} (source: ${analysis.documentTitle} v${analysis.documentVersionNumber})\n${texts.join("\n\n")}`;
  }

  async getAnalysisSummaryMeta(analysisId: string | null | undefined): Promise<{
    id: string;
    title: string;
    documentId: string;
    documentTitle: string;
    documentVersionNumber: number;
  } | null> {
    if (!analysisId?.trim()) {
      return null;
    }
    const analysis = await prisma.bookAnalysis.findFirst({
      where: { id: analysisId.trim(), status: "succeeded" },
      select: {
        id: true,
        title: true,
        documentId: true,
        document: { select: { title: true } },
        documentVersion: { select: { versionNumber: true } },
      },
    });
    if (!analysis) {
      return null;
    }
    return {
      id: analysis.id,
      title: analysis.title,
      documentId: analysis.documentId,
      documentTitle: analysis.document.title,
      documentVersionNumber: analysis.documentVersion?.versionNumber ?? 1,
    };
  }

  async buildV2OpeningReferenceBlock(input: {
    writingMode?: "original" | "continuation";
    referenceBookAnalysisId?: string | null;
    referenceBookAnalysisSections?: BookAnalysisSectionKey[] | null;
    continuationBookAnalysisId?: string | null;
    continuationBookAnalysisSections?: BookAnalysisSectionKey[] | null;
    adoptedCarryover?: CreativeCarryoverContract | null;
    closenessMode?: CreativeCarryoverClosenessMode | null;
  }): Promise<string> {
    const isContinuation = input.writingMode === "continuation";
    const analysisId = isContinuation ? input.continuationBookAnalysisId : input.referenceBookAnalysisId;
    const sectionKeys = isContinuation ? input.continuationBookAnalysisSections : input.referenceBookAnalysisSections;
    if (!input.adoptedCarryover && !analysisId) {
      return "";
    }

    const parts: string[] = [];
    if (input.adoptedCarryover) {
      parts.push(formatCreativeCarryoverPromptBlock(input.adoptedCarryover));
    }

    if (analysisId) {
      const refText = await this.buildFramingReferenceFromAnalysisId(
        analysisId,
        isContinuation ? "continuation" : "adaptation",
        sectionKeys ?? null,
      );
      if (refText) {
        const closeness = input.closenessMode
          ?? resolveCreativeCarryoverCloseness(input.adoptedCarryover);
        const heading = isContinuation
          ? "【原作拆书依据 · 续写约束】请保留原作既有角色状态、世界规则、时间线事实与未完线索："
          : closeness === "structure_only"
            ? "【参考作品拆书依据 · 结构借鉴】借鉴原作钩子、节奏与叙事写法，题材与剧情可自由创新，禁止沿用原作专名与人物："
            : "【参考作品拆书依据 · 同题仿写】保持与原作一致的题材赛道、核心卖点与主线阶段骨架，替换为全新人物姓名、世界设定与专名：";
        parts.push(`${heading}\n${clipText(refText, 2_800)}`);
      }
    }

    const combined = parts.join("\n\n").trim();
    return combined ? clipText(combined, 4_200) : "";
  }

  private async resolveAdoptedCarryoverPromptBlock(novelId: string): Promise<string> {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      select: { creativeCarryoverContractJson: true },
    });
    if (!novel?.creativeCarryoverContractJson?.trim()) {
      return "";
    }
    try {
      const parsed = parseCreativeCarryoverContract(JSON.parse(novel.creativeCarryoverContractJson));
      if (!parsed?.adopted) {
        return "";
      }
      return `[creative.carryover.contract]\n${formatCreativeCarryoverPromptBlock(parsed)}`;
    } catch {
      return "";
    }
  }

  async buildReferenceForStage(novelId: string, stage: NovelReferenceStage): Promise<string> {
    try {
      const [carryoverBlock, continuationConfig, primaryReferenceConfig, analyses, knowledgeContents] = await Promise.all([
        this.resolveAdoptedCarryoverPromptBlock(novelId),
        this.resolveContinuationAnalysisConfig(novelId),
        this.resolvePrimaryReferenceAnalysisConfig(novelId),
        this.resolveAnalysesForNovel(novelId),
        this.resolveKnowledgeContentsForNovel(novelId),
      ]);

      const parts: string[] = [];
      if (carryoverBlock) {
        parts.push(carryoverBlock);
      }
      const stageSectionKeySet = new Set(STAGE_SECTION_MAP[stage]);

      let preferredAnalysisId: string | null = null;
      if (continuationConfig.enabled && continuationConfig.analysisId) {
        const preferred = await this.resolveAnalysisById(continuationConfig.analysisId);
        if (preferred) {
          preferredAnalysisId = preferred.id;
          const preferredKeySet = continuationConfig.sectionKeys
            ? new Set(continuationConfig.sectionKeys)
            : new Set(stageSectionKeySet);
          preferredKeySet.add("timeline");

          const timelineOnly = this.buildAnalysisBlock(
            preferred,
            new Set<BookAnalysisSectionKey>(["timeline"]),
            "continuation.timeline.priority",
          );
          if (timelineOnly) {
            parts.push(timelineOnly);
          }

          const preferredBlock = this.buildAnalysisBlock(preferred, preferredKeySet, "continuation.analysis.primary");
          if (preferredBlock) {
            parts.push(preferredBlock);
          }
        }
      }

      if (primaryReferenceConfig.enabled && primaryReferenceConfig.analysisId) {
        const primaryReference = await this.resolveAnalysisById(primaryReferenceConfig.analysisId);
        if (primaryReference) {
          preferredAnalysisId = primaryReference.id;
          const selectedKeys = primaryReferenceConfig.sectionKeys
            ? new Set([...primaryReferenceConfig.sectionKeys].filter((key) => stageSectionKeySet.has(key)))
            : new Set(stageSectionKeySet);
          const effectiveKeys = selectedKeys.size > 0 ? selectedKeys : new Set(stageSectionKeySet);
          const block = this.buildAnalysisBlock(primaryReference, effectiveKeys, "structure.reference.primary");
          if (block) {
            parts.push(block);
          }
        }
      }

      for (const analysis of analyses) {
        if (preferredAnalysisId && analysis.id === preferredAnalysisId) {
          continue;
        }
        const block = this.buildAnalysisBlock(analysis, stageSectionKeySet, "analysis.reference");
        if (block) {
          parts.push(block);
        }
      }

      if (knowledgeContents.length > 0) {
        const knowledgeExcerpts = knowledgeContents
          .map((item) => `[knowledge] ${item.title}\n${clipText(item.content, MAX_KNOWLEDGE_EXCERPT_CHARS)}`)
          .join("\n\n");
        parts.push(knowledgeExcerpts);
      }

      const combined = parts.join("\n\n");
      if (!combined.trim()) {
        return "";
      }
      return clipText(combined, MAX_REFERENCE_CHARS_PER_STAGE);
    } catch (error) {
      console.warn("[novel-reference] reference context skipped.", {
        novelId,
        stage,
        error: error instanceof Error ? error.message : String(error),
      });
      return "";
    }
  }
}

export const novelReferenceService = new NovelReferenceService();

export function getRagQueryForChapter(
  chapterOrder: number,
  novelTitle: string,
  structuredOutline?: string | null,
): string {
  if (!structuredOutline?.trim()) {
    return `novel context chapter ${chapterOrder} ${novelTitle}`;
  }
  try {
    const chapters = JSON.parse(structuredOutline) as Array<{
      order?: number;
      title?: string;
      summary?: string;
    }>;
    const chapter = Array.isArray(chapters)
      ? chapters.find((item) => Number(item.order) === chapterOrder)
      : null;
    if (chapter?.title || chapter?.summary) {
      return `chapter ${chapterOrder} ${chapter.title ?? ""} ${chapter.summary ?? ""} ${novelTitle}`.trim();
    }
  } catch {
    // ignore parse failure and use fallback query
  }
  return `novel context chapter ${chapterOrder} ${novelTitle}`;
}

const MAX_RAG_QUERY_CHARS = 600;

export interface ChapterRagQueryInput {
  chapterOrder: number;
  novelTitle: string;
  chapterTitle?: string | null;
  objective?: string | null;
  expectation?: string | null;
  mustAdvance?: string[];
  targetConflicts?: string[];
  participantNames?: string[];
  structuredOutline?: string | null;
}

/**
 * Build a semantically richer retrieval query for chapter drafting.
 *
 * The legacy {@link getRagQueryForChapter} only used the chapter title/summary
 * from the structured outline, which made writer-stage retrieval weak. This
 * variant folds in the current chapter mission, the beats that must advance,
 * the active conflicts and the participating characters so the knowledge-base
 * recall is aligned with what the chapter is actually trying to do. It falls
 * back to the outline-based query when no runtime mission signal is available.
 */
export function buildChapterRagQuery(input: ChapterRagQueryInput): string {
  const seen = new Set<string>();
  const terms: string[] = [];
  const push = (value: string | null | undefined): void => {
    const normalized = value?.replace(/\s+/g, " ").trim();
    if (!normalized) {
      return;
    }
    const key = normalized.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    terms.push(normalized);
  };

  push(input.novelTitle);
  push(input.chapterTitle);
  push(input.objective);
  push(input.expectation);
  for (const item of input.mustAdvance ?? []) {
    push(item);
  }
  for (const item of input.targetConflicts ?? []) {
    push(item);
  }
  for (const name of (input.participantNames ?? []).slice(0, 6)) {
    push(name);
  }

  // If nothing beyond the novel title was collected, the runtime mission is
  // empty; fall back to the outline-based query to avoid an information-free
  // retrieval that only matches the book title.
  if (terms.length <= 1) {
    return getRagQueryForChapter(input.chapterOrder, input.novelTitle, input.structuredOutline ?? null);
  }

  const query = terms.join(" ").trim();
  return query.length > MAX_RAG_QUERY_CHARS ? query.slice(0, MAX_RAG_QUERY_CHARS).trim() : query;
}
