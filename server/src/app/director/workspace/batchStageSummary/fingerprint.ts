import { createHash } from "node:crypto";
import type {
  BatchStageSummaryFreshness,
  BatchStageSummaryModelOutput,
  BatchStageSummaryPreviousBoundary,
  BatchStageSummaryRange,
  BatchStageSummaryStoredPayload,
} from "@ai-novel/shared/types/director/batchStageSummary";
import { hashProductionContent } from "../../../../modules/production";
import { filterQuotesPresentInProse } from "../../../../services/novel/characterDialogue/influenceMetadata";

export const PREVIOUS_ENDING_TAIL_CHARS = 600;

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
  previousBoundary: BatchStageSummaryPreviousBoundary | null;
}

function normalizeOptionalText(value: string | null | undefined): string {
  return String(value ?? "").replace(/\r\n/g, "\n").trim();
}

export function buildBatchStageSummaryScope(range: BatchStageSummaryRange): string {
  return `chapters:${range.from}-${range.to}`;
}

export function extractPreviousChapterTailExcerpt(content: string): string {
  return content.trim().slice(-PREVIOUS_ENDING_TAIL_CHARS);
}

export function buildPreviousBoundaryFingerprint(
  previousChapter: Pick<ActiveBatchChapterSnapshot, "id" | "order" | "content"> | null,
): BatchStageSummaryPreviousBoundary | null {
  if (!previousChapter || !previousChapter.content.trim()) {
    return null;
  }
  const tailExcerpt = extractPreviousChapterTailExcerpt(previousChapter.content);
  return {
    chapterId: previousChapter.id,
    chapterOrder: previousChapter.order,
    tailHash: hashProductionContent(tailExcerpt),
  };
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
  previousBoundary: BatchStageSummaryPreviousBoundary | null = null,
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
    .update(JSON.stringify({
      from: range.from,
      to: range.to,
      previousBoundary,
      entries,
    }))
    .digest("hex");

  return {
    scope,
    fingerprint,
    chapterHashes,
    chapterOrdersById,
    planHashes,
    previousBoundary,
  };
}

export function evaluateBatchStageSummaryFreshness(
  stored: Pick<
    BatchStageSummaryStoredPayload,
    "range" | "chapterHashes" | "chapterOrdersById" | "planHashes" | "previousBoundary"
  >,
  liveActiveWrittenChaptersInRange: ActiveBatchChapterSnapshot[],
  livePreviousBoundary: BatchStageSummaryPreviousBoundary | null = null,
): BatchStageSummaryFreshness {
  const liveInRange = liveActiveWrittenChaptersInRange.filter(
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

  // Check previous-chapter transition boundary if the stored summary tracked it (or if a new boundary appeared)
  if (stored.previousBoundary !== undefined) {
    const storedPrev = stored.previousBoundary ?? null;
    const prevChanged =
      (storedPrev?.chapterId ?? null) !== (livePreviousBoundary?.chapterId ?? null)
      || (storedPrev?.chapterOrder ?? null) !== (livePreviousBoundary?.chapterOrder ?? null)
      || (storedPrev?.tailHash ?? null) !== (livePreviousBoundary?.tailHash ?? null);
    if (prevChanged) {
      if (storedPrev?.chapterOrder) changedOrders.add(storedPrev.chapterOrder);
      if (livePreviousBoundary?.chapterOrder) changedOrders.add(livePreviousBoundary.chapterOrder);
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

function extractExplicitChapterMentions(text: string): number[] {
  const mentioned: number[] = [];
  const pattern = /(?:第\s*(\d+)\s*章|\bCh(?:apter)?\.?\s*(\d+)\b)/gi;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    const raw = match[1] ?? match[2];
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed > 0) {
      mentioned.push(parsed);
    }
    match = pattern.exec(text);
  }
  return mentioned;
}

export function verifySummaryEvidenceQuotes(
  summary: BatchStageSummaryModelOutput,
  proseByOrder: Map<number, string>,
  validOrders: Set<number>,
  previousChapterOrder: number | null = null,
): BatchStageSummaryModelOutput {
  const sortedValidOrders = [...validOrders].sort((left, right) => left - right);

  // 1. Filter chapterChecks strictly to validOrders, deduplicate by chapterOrder, verify quotes against live prose
  const seenCheckOrders = new Set<number>();
  const chapterChecks = summary.chapterChecks
    .filter((check) => {
      if (!validOrders.has(check.chapterOrder)) return false;
      if (seenCheckOrders.has(check.chapterOrder)) return false;
      seenCheckOrders.add(check.chapterOrder);
      return true;
    })
    .sort((left, right) => left.chapterOrder - right.chapterOrder)
    .map((check) => {
      const prose = proseByOrder.get(check.chapterOrder) ?? "";
      const verifiedQuotes = prose
        ? filterQuotesPresentInProse(check.evidenceQuotes, prose)
        : [];
      return {
        ...check,
        evidenceQuotes: verifiedQuotes,
      };
    });

  // 2. Filter transitions strictly to real adjacent chapter pairs (including previousChapter -> first)
  const allowedTransitionPairs = new Set<string>();
  if (previousChapterOrder != null && sortedValidOrders.length > 0) {
    allowedTransitionPairs.add(`${previousChapterOrder}->${sortedValidOrders[0]}`);
  }
  for (let index = 0; index < sortedValidOrders.length - 1; index += 1) {
    allowedTransitionPairs.add(`${sortedValidOrders[index]}->${sortedValidOrders[index + 1]}`);
  }
  const seenTransitionPairs = new Set<string>();
  const transitions = summary.transitions.filter((item) => {
    const key = `${item.fromOrder}->${item.toOrder}`;
    if (!allowedTransitionPairs.has(key) || seenTransitionPairs.has(key)) {
      return false;
    }
    seenTransitionPairs.add(key);
    return true;
  });

  // 3. Filter suggestedFollowUps strictly to real validOrders and reject text instructing edits on out-of-range chapters
  const allowedMentionedOrders = new Set<number>(validOrders);
  if (previousChapterOrder != null) {
    allowedMentionedOrders.add(previousChapterOrder);
  }
  const suggestedFollowUps = summary.suggestedFollowUps.flatMap((item) => {
    const filteredOrders = [...new Set(item.affectedChapterOrders)]
      .filter((order) => validOrders.has(order))
      .sort((left, right) => left - right);
    if (filteredOrders.length === 0) {
      return [];
    }
    const textToInspect = `${item.title}\n${item.detail}\n${item.handoffPrompt}`;
    const mentionedOrders = extractExplicitChapterMentions(textToInspect);
    const hasOutOfScopeChapterMention = mentionedOrders.some(
      (order) => !allowedMentionedOrders.has(order),
    );
    if (hasOutOfScopeChapterMention) {
      return [];
    }
    return [{
      ...item,
      affectedChapterOrders: filteredOrders,
    }];
  });

  return {
    ...summary,
    chapterChecks,
    transitions,
    suggestedFollowUps,
  };
}
