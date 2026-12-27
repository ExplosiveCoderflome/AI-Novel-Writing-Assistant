import type {
  FocusedReviewPlan,
  ManuscriptReviewTaskKind,
} from "@ai-novel/shared/types/novel/manuscriptReview";
import { computeChapterReviewSourceHash, countReadableChars, sha256Hex } from "./types";

export const FOCUSED_CROSS_CHAPTER_TOTAL_BUDGET_CHARS = 6000;
export const FOCUSED_CROSS_CHAPTER_MAX_PER_CHAPTER_CHARS = 600;
export const FOCUSED_CROSS_CHAPTER_MIN_PER_CHAPTER_CHARS = 120;
export const FOCUSED_CROSS_CHAPTER_MAX_PEERS = 40;

export type FocusedReviewExecutionMode = "single_chapter" | "cross_chapter";

export interface ReviewChapterSnapshot {
  id: string;
  order: number;
  title: string;
  content: string | null;
}

export interface PeerChapterSummary {
  chapterOrder: number;
  chapterTitle: string;
  summary: string;
}

export function resolveFocusedReviewMode(
  plan: FocusedReviewPlan | null | undefined,
  targetChapterCount: number,
): FocusedReviewExecutionMode {
  if (targetChapterCount <= 1) {
    return "single_chapter";
  }
  if (plan?.reviewMode === "single_chapter") {
    return "single_chapter";
  }
  return "cross_chapter";
}

export function summarizeChapterProseForContext(
  content: string | null | undefined,
  maxChars: number,
): string {
  const cleaned = (content ?? "").replace(/\r\n/g, "\n").trim();
  if (!cleaned || maxChars <= 0) {
    return "";
  }
  if (cleaned.length <= maxChars) {
    return cleaned;
  }
  const ellipsis = " … ";
  if (maxChars <= ellipsis.length + 2) {
    return cleaned.slice(0, maxChars);
  }
  const headLen = Math.floor((maxChars - ellipsis.length) * 0.6);
  const tailLen = Math.max(1, maxChars - ellipsis.length - headLen);
  return `${cleaned.slice(0, headLen)}${ellipsis}${cleaned.slice(-tailLen)}`;
}

function selectPeersWithinLimit<T extends { order: number }>(
  peers: T[],
  currentChapterOrder: number,
  maxPeers: number,
): T[] {
  if (peers.length <= maxPeers) {
    return peers;
  }
  const selected = new Set<T>();
  const add = (item: T | undefined) => {
    if (item && selected.size < maxPeers) {
      selected.add(item);
    }
  };

  // Always preserve immediate surrounding peers (±5 orders), plus first & last.
  add(peers[0]);
  add(peers[peers.length - 1]);
  for (const peer of peers) {
    if (Math.abs(peer.order - currentChapterOrder) <= 5) {
      add(peer);
    }
  }

  if (selected.size < maxPeers) {
    const remaining = peers.filter((peer) => !selected.has(peer));
    const slots = maxPeers - selected.size;
    for (let i = 0; i < slots && i < remaining.length; i += 1) {
      const idx = Math.floor((i * remaining.length) / slots);
      add(remaining[idx]);
    }
  }

  return [...selected].sort((a, b) => a.order - b.order);
}

export function buildPeerChapterSummariesForFocusedReview(
  targetChapters: ReviewChapterSnapshot[],
  currentChapterOrder: number,
): PeerChapterSummary[] {
  const peers = targetChapters
    .filter((ch) => ch.order !== currentChapterOrder)
    .sort((a, b) => a.order - b.order);
  if (peers.length === 0) {
    return [];
  }
  const selected = selectPeersWithinLimit(peers, currentChapterOrder, FOCUSED_CROSS_CHAPTER_MAX_PEERS);
  const perChapterBudget = Math.max(
    FOCUSED_CROSS_CHAPTER_MIN_PER_CHAPTER_CHARS,
    Math.min(
      FOCUSED_CROSS_CHAPTER_MAX_PER_CHAPTER_CHARS,
      Math.floor(FOCUSED_CROSS_CHAPTER_TOTAL_BUDGET_CHARS / selected.length),
    ),
  );
  return selected.map((peer) => ({
    chapterOrder: peer.order,
    chapterTitle: peer.title,
    summary: summarizeChapterProseForContext(peer.content, perChapterBudget),
  }));
}

export function computeTaskChapterSourceHashMap(input: {
  novelId: string;
  kind: Exclude<ManuscriptReviewTaskKind, "final_review">;
  allChapters: ReviewChapterSnapshot[];
  targetChapterIds?: string[];
  plan?: FocusedReviewPlan | null;
}): Map<string, string> {
  const sorted = [...input.allChapters].sort((a, b) => a.order - b.order);
  const map = new Map<string, string>();

  if (input.kind === "full_book_checkup") {
    for (let i = 0; i < sorted.length; i += 1) {
      const ch = sorted[i];
      const prev = i > 0 ? sorted[i - 1] : undefined;
      const next = i + 1 < sorted.length ? sorted[i + 1] : undefined;
      map.set(ch.id, computeChapterReviewSourceHash({
        novelId: input.novelId,
        chapterId: ch.id,
        title: ch.title,
        content: ch.content ?? "",
        previousEnding: prev?.content ?? null,
        nextOpening: next?.content ?? null,
      }));
    }
    return map;
  }

  const targetIdSet = input.targetChapterIds && input.targetChapterIds.length > 0
    ? new Set(input.targetChapterIds)
    : null;
  const targetChapters = targetIdSet
    ? sorted.filter((ch) => targetIdSet.has(ch.id))
    : input.plan?.chapterRange
      ? sorted.filter(
        (ch) => ch.order >= input.plan!.chapterRange.fromOrder
          && ch.order <= input.plan!.chapterRange.toOrder
          && countReadableChars(ch.content) > 0,
      )
      : sorted.filter((ch) => countReadableChars(ch.content) > 0);

  const reviewMode = resolveFocusedReviewMode(input.plan, targetChapters.length);
  const targetIndexById = new Map(targetChapters.map((ch, idx) => [ch.id, idx]));

  for (const ch of sorted) {
    const tIdx = targetIndexById.get(ch.id);
    if (reviewMode === "cross_chapter" && tIdx !== undefined) {
      const prevTarget = tIdx > 0 ? targetChapters[tIdx - 1] : null;
      const nextTarget = tIdx + 1 < targetChapters.length ? targetChapters[tIdx + 1] : null;
      const peers = buildPeerChapterSummariesForFocusedReview(targetChapters, ch.order);
      const extraSalt = peers.length > 0 ? sha256Hex(peers) : "";
      map.set(ch.id, computeChapterReviewSourceHash({
        novelId: input.novelId,
        chapterId: ch.id,
        title: ch.title,
        content: ch.content ?? "",
        previousEnding: prevTarget?.content ?? null,
        nextOpening: nextTarget?.content ?? null,
        extraSalt,
      }));
    } else {
      map.set(ch.id, computeChapterReviewSourceHash({
        novelId: input.novelId,
        chapterId: ch.id,
        title: ch.title,
        content: ch.content ?? "",
        previousEnding: null,
        nextOpening: null,
        extraSalt: "",
      }));
    }
  }

  return map;
}
