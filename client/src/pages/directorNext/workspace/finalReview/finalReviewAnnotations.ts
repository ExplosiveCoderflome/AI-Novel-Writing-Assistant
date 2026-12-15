import type {
  FinalChapter,
  FinalFinding,
  FinalFindingCategory,
} from "@ai-novel/shared/types/director/finalReview/contract";
import { proseParagraphs } from "@ai-novel/shared/types/director/proseReview/discussion";
import type {
  ReviewFindingResolutionStatus,
  SavedFindingResolution,
} from "../editing/reviewDraftStorage";

export type FinalFindingDisposition = "open" | ReviewFindingResolutionStatus;
export type FinalFindingCategoryFilter = "all" | FinalFindingCategory | "uncategorized";
export type FinalFindingStatusFilter = "all" | "open" | "deferred" | "resolved";
export type FinalFindingScopeFilter = "chapter" | "all_chapters";

export interface FinalReviewFindingItem {
  key: string;
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  sourceHash: string;
  findingIndex: number;
  paragraphKey: string;
  finding: FinalFinding;
  category: FinalFindingCategory | "uncategorized";
  characterNames: string[];
  crossChapterTag: string | null;
  disposition: FinalFindingDisposition;
  isResolved: boolean;
  evidenceStale: boolean;
}

export interface FinalReviewFilterState {
  scope: FinalFindingScopeFilter;
  category: FinalFindingCategoryFilter;
  characterName: string;
  status: FinalFindingStatusFilter;
}

export interface FinalReviewJumpTarget {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  findingIndex: number | "all";
}

export function buildFindingResolutionKey(chapterId: string, findingIndex: number): string {
  return `${chapterId}:${findingIndex}`;
}

export function isFindingResolved(disposition: FinalFindingDisposition): boolean {
  return disposition === "accepted" || disposition === "kept";
}

export function collectReviewFindings(
  chapters: readonly FinalChapter[],
  reports: Record<string, FinalFinding[] | null>,
  drafts: Record<string, Record<string, string>>,
  resolutions: Record<string, SavedFindingResolution>,
): FinalReviewFindingItem[] {
  const items: FinalReviewFindingItem[] = [];
  for (const chapter of chapters) {
    const findings = reports[chapter.id];
    if (!findings || findings.length === 0) continue;
    const activeFields = drafts[chapter.id] ?? proseParagraphs(chapter.content).fields;
    for (let index = 0; index < findings.length; index += 1) {
      const finding = findings[index];
      const key = buildFindingResolutionKey(chapter.id, index);
      const saved = resolutions[key];
      const disposition: FinalFindingDisposition = saved && saved.sourceHash === chapter.sourceHash
        ? saved.status
        : "open";
      const paragraphKey = String(finding.paragraph);
      const paragraphText = activeFields[paragraphKey] ?? "";
      const evidenceStale = Boolean(finding.quote.trim()) && !paragraphText.includes(finding.quote);
      items.push({
        key,
        chapterId: chapter.id,
        chapterOrder: chapter.order,
        chapterTitle: chapter.title,
        sourceHash: chapter.sourceHash,
        findingIndex: index,
        paragraphKey,
        finding,
        category: finding.category ?? "uncategorized",
        characterNames: (finding.characterNames ?? []).map((name) => name.trim()).filter(Boolean),
        crossChapterTag: finding.crossChapterTag?.trim() || null,
        disposition,
        isResolved: isFindingResolved(disposition),
        evidenceStale,
      });
    }
  }
  return items;
}

export function collectFilterOptions(items: readonly FinalReviewFindingItem[]): {
  categories: Array<FinalFindingCategory | "uncategorized">;
  characterNames: string[];
} {
  const categoryOrder: Array<FinalFindingCategory | "uncategorized"> = [
    "continuity",
    "character",
    "pacing",
    "repetition",
    "payoff",
    "style",
    "other",
    "uncategorized",
  ];
  const seenCategories = new Set<FinalFindingCategory | "uncategorized">();
  const seenCharacters = new Set<string>();
  for (const item of items) {
    seenCategories.add(item.category);
    for (const name of item.characterNames) {
      seenCharacters.add(name);
    }
  }
  return {
    categories: categoryOrder.filter((category) => seenCategories.has(category)),
    characterNames: [...seenCharacters].sort((a, b) => a.localeCompare(b, "zh-CN")),
  };
}

export function filterReviewFindings(
  items: readonly FinalReviewFindingItem[],
  selectedChapterId: string,
  filters: FinalReviewFilterState,
): FinalReviewFindingItem[] {
  return items.filter((item) => {
    if (filters.scope === "chapter" && item.chapterId !== selectedChapterId) {
      return false;
    }
    if (filters.category !== "all" && item.category !== filters.category) {
      return false;
    }
    if (filters.characterName !== "all" && !item.characterNames.includes(filters.characterName)) {
      return false;
    }
    if (filters.status === "open" && item.disposition !== "open") {
      return false;
    }
    if (filters.status === "deferred" && item.disposition !== "deferred") {
      return false;
    }
    if (filters.status === "resolved" && !item.isResolved) {
      return false;
    }
    return true;
  });
}

export function partitionFindingsForCollapse(items: readonly FinalReviewFindingItem[]): {
  activeItems: FinalReviewFindingItem[];
  resolvedItems: FinalReviewFindingItem[];
} {
  const activeItems: FinalReviewFindingItem[] = [];
  const resolvedItems: FinalReviewFindingItem[] = [];
  for (const item of items) {
    if (item.isResolved) {
      resolvedItems.push(item);
    } else {
      activeItems.push(item);
    }
  }
  return { activeItems, resolvedItems };
}

export function groupParagraphAnnotations(
  items: readonly FinalReviewFindingItem[],
  chapterId: string,
): Record<string, FinalReviewFindingItem[]> {
  const grouped: Record<string, FinalReviewFindingItem[]> = {};
  for (const item of items) {
    if (item.chapterId !== chapterId) continue;
    if (!grouped[item.paragraphKey]) {
      grouped[item.paragraphKey] = [];
    }
    grouped[item.paragraphKey].push(item);
  }
  return grouped;
}

function normalizeTag(tag: string | null): string {
  return tag ? tag.replace(/[\s\u3000]+/g, "").toLowerCase() : "";
}

/**
 * Links findings in other chapters using only AI-structured crossChapterTag or
 * shared characterNames + identical structured category (never regex guessing).
 */
export function findRelatedCrossChapterFindings(
  allItems: readonly FinalReviewFindingItem[],
  currentItem: FinalReviewFindingItem | null,
): FinalReviewFindingItem[] {
  if (!currentItem) return [];
  const currentTag = normalizeTag(currentItem.crossChapterTag);
  const currentCharacters = new Set(currentItem.characterNames);
  const related: Array<{ item: FinalReviewFindingItem; priority: number }> = [];

  for (const candidate of allItems) {
    if (candidate.chapterId === currentItem.chapterId) continue;
    const candidateTag = normalizeTag(candidate.crossChapterTag);
    if (currentTag && candidateTag && currentTag === candidateTag) {
      related.push({ item: candidate, priority: 0 });
      continue;
    }
    if (
      currentItem.category !== "uncategorized"
      && candidate.category === currentItem.category
      && currentCharacters.size > 0
      && candidate.characterNames.some((name) => currentCharacters.has(name))
    ) {
      related.push({ item: candidate, priority: 1 });
    }
  }

  related.sort((a, b) => (
    (a.priority - b.priority)
    || (a.item.chapterOrder - b.item.chapterOrder)
    || (a.item.finding.paragraph - b.item.finding.paragraph)
  ));
  return related.map((entry) => entry.item);
}

export function pushReviewJumpHistory(
  history: readonly FinalReviewJumpTarget[],
  target: FinalReviewJumpTarget,
  maxDepth = 20,
): FinalReviewJumpTarget[] {
  const last = history[history.length - 1];
  if (last && last.chapterId === target.chapterId && last.findingIndex === target.findingIndex) {
    return [...history];
  }
  const next = [...history, target];
  return next.length > maxDepth ? next.slice(next.length - maxDepth) : next;
}

export function popReviewJumpHistory(
  history: readonly FinalReviewJumpTarget[],
): { target: FinalReviewJumpTarget | null; nextHistory: FinalReviewJumpTarget[] } {
  if (history.length === 0) {
    return { target: null, nextHistory: [] };
  }
  return {
    target: history[history.length - 1],
    nextHistory: history.slice(0, -1),
  };
}
