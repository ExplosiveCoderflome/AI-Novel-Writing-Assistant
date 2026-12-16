import { createHash } from "node:crypto";
import type {
  BatchStageSummaryFreshness,
  BatchStageSummaryModelOutput,
  BatchStageSummaryRange,
  BatchStageSummaryStoredPayload,
} from "@ai-novel/shared/types/director/batchStageSummary";
import { hashProductionContent } from "../../../../modules/production";
import { filterQuotesPresentInProse } from "../../../../services/novel/characterDialogue/influenceMetadata";

export interface ActiveBatchChapterSnapshot {
  id: string;
  order: number;
  title: string;
  content: string;
  planSummary: string | null;
  purpose: string | null;
  taskSheet: string | null;
  sceneCards: string | null;
  mustAvoid: string | null;
  hook: string | null;
  expectation: string | null;
}

export interface BatchStageFingerprintResult {
  scope: string;
  fingerprint: string;
  chapterHashes: Record<string, string>;
  chapterOrdersById: Record<string, number>;
  planHashes: Record<string, string>;
}

function normalizeOptionalText(value: string | null | undefined): string {
  return String(value ?? "").replace(/\r\n/g, "\n").trim();
}

export function buildBatchStageSummaryScope(range: BatchStageSummaryRange): string {
  return `chapters:${range.from}-${range.to}`;
}

export function buildChapterPlanHash(chapter: Pick<
  ActiveBatchChapterSnapshot,
  "title" | "planSummary" | "purpose" | "taskSheet" | "sceneCards" | "mustAvoid" | "hook" | "expectation"
>): string {
  const canonical = JSON.stringify({
    title: normalizeOptionalText(chapter.title),
    planSummary: normalizeOptionalText(chapter.planSummary),
    purpose: normalizeOptionalText(chapter.purpose),
    taskSheet: normalizeOptionalText(chapter.taskSheet),
    sceneCards: normalizeOptionalText(chapter.sceneCards),
    mustAvoid: normalizeOptionalText(chapter.mustAvoid),
    hook: normalizeOptionalText(chapter.hook),
    expectation: normalizeOptionalText(chapter.expectation),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

export function buildBatchStageFingerprint(
  range: BatchStageSummaryRange,
  activeWrittenChaptersInRange: ActiveBatchChapterSnapshot[],
): BatchStageFingerprintResult {
  const sorted = [...activeWrittenChaptersInRange].sort(
    (left, right) => left.order - right.order || left.id.localeCompare(right.id),
  );
  const chapterHashes: Record<string, string> = {};
  const chapterOrdersById: Record<string, number> = {};
  const planHashes: Record<string, string> = {};
  const entries: Array<{
    id: string;
    order: number;
    contentHash: string;
    planHash: string;
  }> = [];

  for (const chapter of sorted) {
    const contentHash = hashProductionContent(chapter.content);
    const planHash = buildChapterPlanHash(chapter);
    chapterHashes[chapter.id] = contentHash;
    chapterOrdersById[chapter.id] = chapter.order;
    planHashes[chapter.id] = planHash;
    entries.push({
      id: chapter.id,
      order: chapter.order,
      contentHash,
      planHash,
    });
  }

  const scope = buildBatchStageSummaryScope(range);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ from: range.from, to: range.to, entries }))
    .digest("hex");

  return {
    scope,
    fingerprint,
    chapterHashes,
    chapterOrdersById,
    planHashes,
  };
}

export function evaluateBatchStageSummaryFreshness(
  stored: Pick<
    BatchStageSummaryStoredPayload,
    "range" | "chapterHashes" | "chapterOrdersById" | "planHashes"
  >,
  liveActiveWrittenChapters: ActiveBatchChapterSnapshot[],
): BatchStageSummaryFreshness {
  const liveInRange = liveActiveWrittenChapters.filter(
    (chapter) => chapter.order >= stored.range.from && chapter.order <= stored.range.to,
  );
  const liveById = new Map(liveInRange.map((chapter) => [chapter.id, chapter]));
  const changedOrders = new Set<number>();

  for (const [chapterId, storedHash] of Object.entries(stored.chapterHashes)) {
    const storedOrder = stored.chapterOrdersById[chapterId];
    const live = liveById.get(chapterId);
    if (!live) {
      if (typeof storedOrder === "number" && storedOrder > 0) {
        changedOrders.add(storedOrder);
      }
      continue;
    }
    const liveContentHash = hashProductionContent(live.content);
    const livePlanHash = buildChapterPlanHash(live);
    const storedPlanHash = stored.planHashes[chapterId];
    if (
      liveContentHash !== storedHash
      || (typeof storedPlanHash === "string" && livePlanHash !== storedPlanHash)
      || (typeof storedOrder === "number" && live.order !== storedOrder)
    ) {
      changedOrders.add(live.order);
      if (typeof storedOrder === "number" && storedOrder > 0 && storedOrder !== live.order) {
        changedOrders.add(storedOrder);
      }
    }
  }

  for (const live of liveInRange) {
    if (!Object.prototype.hasOwnProperty.call(stored.chapterHashes, live.id)) {
      changedOrders.add(live.order);
    }
  }

  const changedChapterOrders = [...changedOrders].sort((left, right) => left - right);
  if (changedChapterOrders.length === 0) {
    return {
      status: "fresh",
      changedChapterOrders: [],
      reason: null,
    };
  }

  const labels = changedChapterOrders.map((order) => `第 ${order} 章`).join("、");
  return {
    status: "stale",
    changedChapterOrders,
    reason: `${labels}的正文或章节规划已更新，建议重新生成阶段复盘。`,
  };
}

export function verifySummaryEvidenceQuotes(
  summary: BatchStageSummaryModelOutput,
  proseByOrder: Map<number, string>,
  validOrders: Set<number>,
): BatchStageSummaryModelOutput {
  const fallbackOrder = [...validOrders].sort((a, b) => a - b)[0] ?? 1;

  const chapterChecks = summary.chapterChecks.map((check) => {
    const prose = proseByOrder.get(check.chapterOrder) ?? "";
    const verifiedQuotes = prose
      ? filterQuotesPresentInProse(check.evidenceQuotes, prose)
      : [];
    return {
      ...check,
      evidenceQuotes: verifiedQuotes,
    };
  });

  const suggestedFollowUps = summary.suggestedFollowUps.map((item) => {
    const filteredOrders = [...new Set(item.affectedChapterOrders)]
      .filter((order) => validOrders.has(order))
      .sort((a, b) => a - b);
    return {
      ...item,
      affectedChapterOrders: filteredOrders.length > 0 ? filteredOrders : [fallbackOrder],
    };
  });

  return {
    ...summary,
    chapterChecks,
    suggestedFollowUps,
  };
}
