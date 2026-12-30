import { normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import type { NovelCreateResourceRecommendation } from "@ai-novel/shared/types/novelResourceRecommendation";
import { prisma } from "../../../../db/prisma";

export const FOUNDATION_BRIEF_MAX_CHARS = 1800;

export interface ManualCreateFoundationSnapshot {
  aiRecommended: boolean;
  recommendation: NovelCreateResourceRecommendation;
  promptBlock: string;
  foundationBrief: string;
}

function cleanText(value: string | null | undefined): string {
  return value?.replace(/\r\n/g, "\n").trim() ?? "";
}

function truncateCleanly(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  if (maxLength <= 1) return text.slice(0, maxLength);
  let cut = maxLength - 1;
  // Avoid slicing in the middle of a UTF-16 surrogate pair.
  const prevCode = text.charCodeAt(cut - 1);
  if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
    cut -= 1;
  }
  return `${text.slice(0, cut).trimEnd()}…`;
}

/**
 * Formats AI resource recommendation rationale, caution hints, and foundation promptBlock
 * into a bounded text brief suitable for persisting in `NovelWorkflowTask.seedPayloadJson`
 * and injecting as an optional context block into Director V2 first-round planning (#638).
 */
export function buildFoundationBrief(input: {
  recommendation?: NovelCreateResourceRecommendation | null;
  promptBlock?: string | null;
  writingLanguage?: WritingLanguage;
  maxLength?: number;
}): string | null {
  const maxLength = Math.max(200, Math.floor(input.maxLength ?? FOUNDATION_BRIEF_MAX_CHARS));
  const isEn = normalizeWritingLanguage(input.writingLanguage) === "en";
  const rec = input.recommendation;
  const sections: string[] = [];

  if (rec) {
    const summary = cleanText(rec.summary);
    if (summary) sections.push(isEn ? `Recommendation summary: ${summary}` : `推荐综述：${summary}`);

    const genrePath = cleanText(rec.genre?.path || rec.genre?.name);
    const genreReason = cleanText(rec.genre?.reason);
    if (genrePath || genreReason) {
      sections.push(
        isEn
          ? (genreReason
            ? `Genre foundation (${genrePath || "selected"}): ${genreReason}`
            : `Genre foundation: ${genrePath}`)
          : (genreReason
            ? `题材基底（${genrePath || "已选"}）：${genreReason}`
            : `题材基底：${genrePath}`),
      );
    }

    const primaryPath = cleanText(rec.primaryStoryMode?.path || rec.primaryStoryMode?.name);
    const primaryReason = cleanText(rec.primaryStoryMode?.reason);
    if (primaryPath || primaryReason) {
      sections.push(
        isEn
          ? (primaryReason
            ? `Primary story mode (${primaryPath || "selected"}): ${primaryReason}`
            : `Primary story mode: ${primaryPath}`)
          : (primaryReason
            ? `主推进模式（${primaryPath || "已选"}）：${primaryReason}`
            : `主推进模式：${primaryPath}`),
      );
    }

    if (rec.secondaryStoryMode) {
      const secondaryPath = cleanText(rec.secondaryStoryMode.path || rec.secondaryStoryMode.name);
      const secondaryReason = cleanText(rec.secondaryStoryMode.reason);
      if (secondaryPath || secondaryReason) {
        sections.push(
          isEn
            ? (secondaryReason
              ? `Secondary story mode (${secondaryPath || "selected"}): ${secondaryReason}`
              : `Secondary story mode: ${secondaryPath}`)
            : (secondaryReason
              ? `副推进模式（${secondaryPath || "已选"}）：${secondaryReason}`
              : `副推进模式：${secondaryPath}`),
        );
      }
    }

    if (rec.powerSystem) {
      const powerReason = cleanText(rec.powerSystem.reason);
      sections.push(
        isEn
          ? (powerReason
            ? `Power system (${rec.powerSystem.mode}): ${powerReason}`
            : `Power system: ${rec.powerSystem.mode}`)
          : (powerReason
            ? `战力体系（${rec.powerSystem.mode}）：${powerReason}`
            : `战力体系：${rec.powerSystem.mode}`),
      );
    }

    const caution = cleanText(rec.caution);
    if (caution) sections.push(isEn ? `Caution: ${caution}` : `避坑提示：${caution}`);
  }

  const promptBlock = cleanText(input.promptBlock);
  if (promptBlock) {
    const coreText = sections.join("\n");
    const remaining = maxLength - coreText.length - (coreText ? 12 : 0);
    if (remaining >= 60) {
      const blockSection = isEn
        ? `Creative foundation summary:\n${promptBlock}`
        : `创作底座摘要：\n${promptBlock}`;
      sections.push(
        blockSection.length > remaining
          ? truncateCleanly(blockSection, remaining)
          : blockSection,
      );
    }
  }

  if (sections.length === 0) return null;
  return truncateCleanly(sections.join("\n"), maxLength);
}

function parseSeedRecord(seedPayloadJson: string | null | undefined): Record<string, unknown> {
  if (!seedPayloadJson?.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(seedPayloadJson);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? { ...(parsed as Record<string, unknown>) }
      : {};
  } catch {
    return {};
  }
}

export function mergeFoundationIntoSeedPayload(
  seedPayloadJson: string | null | undefined,
  foundation: ManualCreateFoundationSnapshot,
): string {
  const existing = parseSeedRecord(seedPayloadJson);
  return JSON.stringify({
    ...existing,
    foundationBrief: foundation.foundationBrief,
    resourceRecommendation: foundation.recommendation,
    foundationPromptBlock: foundation.promptBlock,
    foundationAiRecommended: foundation.aiRecommended,
  });
}

function resolveSeedWritingLanguage(
  record: Record<string, unknown>,
  explicit?: WritingLanguage,
): WritingLanguage {
  if (explicit) return normalizeWritingLanguage(explicit);
  const basicForm = record.basicForm && typeof record.basicForm === "object" && !Array.isArray(record.basicForm)
    ? (record.basicForm as Record<string, unknown>)
    : null;
  return normalizeWritingLanguage(basicForm?.writingLanguage ?? record.writingLanguage);
}

export function extractFoundationBriefFromSeedPayload(
  seedPayloadJson: string | null | undefined,
  writingLanguage?: WritingLanguage,
): string | null {
  const record = parseSeedRecord(seedPayloadJson);
  const direct = typeof record.foundationBrief === "string" ? cleanText(record.foundationBrief) : "";
  if (direct) {
    return truncateCleanly(direct, FOUNDATION_BRIEF_MAX_CHARS);
  }
  const recommendation = record.resourceRecommendation && typeof record.resourceRecommendation === "object"
    ? (record.resourceRecommendation as NovelCreateResourceRecommendation)
    : null;
  const promptBlock = typeof record.foundationPromptBlock === "string" ? record.foundationPromptBlock : null;
  if (!recommendation && !promptBlock) return null;
  return buildFoundationBrief({
    recommendation,
    promptBlock,
    writingLanguage: resolveSeedWritingLanguage(record, writingLanguage),
  });
}

export function extractFoundationSnapshotFromSeedPayload(
  seedPayloadJson: string | null | undefined,
  writingLanguage?: WritingLanguage,
): ManualCreateFoundationSnapshot | null {
  const record = parseSeedRecord(seedPayloadJson);
  const recommendation = record.resourceRecommendation && typeof record.resourceRecommendation === "object"
    ? (record.resourceRecommendation as NovelCreateResourceRecommendation)
    : null;
  if (!recommendation) return null;
  const promptBlock = typeof record.foundationPromptBlock === "string" ? record.foundationPromptBlock : "";
  const foundationBrief = typeof record.foundationBrief === "string" && record.foundationBrief.trim()
    ? truncateCleanly(cleanText(record.foundationBrief), FOUNDATION_BRIEF_MAX_CHARS)
    : (buildFoundationBrief({
      recommendation,
      promptBlock,
      writingLanguage: resolveSeedWritingLanguage(record, writingLanguage),
    }) ?? "");
  return {
    aiRecommended: record.foundationAiRecommended === true,
    recommendation,
    promptBlock,
    foundationBrief,
  };
}

/**
 * Reads the persisted `foundationBrief` from the novel's `manual_create` workflow task seed,
 * if one exists. Returns `null` for legacy books, non-manual books, or manual books created
 * without AI recommendation — keeping their prompts 100% unchanged.
 */
export async function readNovelManualFoundationBrief(novelId: string): Promise<string | null> {
  if (!novelId.trim() || typeof prisma.novelWorkflowTask?.findFirst !== "function") {
    return null;
  }
  const task = await prisma.novelWorkflowTask.findFirst({
    where: {
      novelId,
      lane: "manual_create",
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: {
      seedPayloadJson: true,
      novel: { select: { writingLanguage: true } },
    },
  });
  return extractFoundationBriefFromSeedPayload(
    task?.seedPayloadJson,
    task?.novel?.writingLanguage ? normalizeWritingLanguage(task.novel.writingLanguage) : undefined,
  );
}
