import type { IndependentReaderRunResult } from "@ai-novel/shared/types/novel";

export interface ReaderChapterBeforeAfterDiff {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  proseChanged: boolean;
  interestBefore: number;
  interestAfter: number;
  interestDelta: number;
  fatigueBefore: number;
  fatigueAfter: number;
  fatigueDelta: number;
  questionsBeforeCount: number;
  questionsAfterCount: number;
  questionsRemovedExact: string[];
  questionsAddedExact: string[];
  speculationsBeforeCount: number;
  speculationsAfterCount: number;
}

export interface ReaderBeforeAfterComparison {
  persona: IndependentReaderRunResult["persona"];
  standaloneMode: boolean;
  changedChapters: ReaderChapterBeforeAfterDiff[];
  unchangedChapterOrders: number[];
  averageInterestBefore: number;
  averageInterestAfter: number;
  averageFatigueBefore: number;
  averageFatigueAfter: number;
}

function normalizeLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Deterministic same-condition before/after reader comparison (Stage A · A8).
 * - Requires identical persona and standaloneMode so incompatible reads are never compared.
 * - Strictly separates chapters whose saved prose hash actually changed from unchanged chapters,
 *   preventing model variance on unmodified prose from being presented as revision improvement.
 * - Performs verbatim list diffs only (never pretends two differently-worded questions are identical).
 */
export function buildReaderBeforeAfterComparison(
  baseline: IndependentReaderRunResult | null | undefined,
  current: IndependentReaderRunResult | null | undefined,
): ReaderBeforeAfterComparison | null {
  if (!baseline || !current) return null;
  if (baseline.persona !== current.persona) return null;
  if (Boolean(baseline.standaloneMode) !== Boolean(current.standaloneMode)) return null;

  const baselineById = new Map(baseline.chapterMemories.map((m) => [m.chapterId, m]));
  const changedChapters: ReaderChapterBeforeAfterDiff[] = [];
  const unchangedChapterOrders: number[] = [];

  for (const after of current.chapterMemories) {
    const before = baselineById.get(after.chapterId);
    if (!before) continue;
    const proseChanged = before.sourceContentHash !== after.sourceContentHash;
    if (!proseChanged) {
      unchangedChapterOrders.push(after.chapterOrder);
      continue;
    }

    const beforeQNorm = new Set(before.openQuestions.map(normalizeLine).filter(Boolean));
    const afterQNorm = new Set(after.openQuestions.map(normalizeLine).filter(Boolean));

    const questionsRemovedExact = before.openQuestions.filter((q) => {
      const norm = normalizeLine(q);
      return norm.length > 0 && !afterQNorm.has(norm);
    });
    const questionsAddedExact = after.openQuestions.filter((q) => {
      const norm = normalizeLine(q);
      return norm.length > 0 && !beforeQNorm.has(norm);
    });

    changedChapters.push({
      chapterId: after.chapterId,
      chapterOrder: after.chapterOrder,
      chapterTitle: after.chapterTitle,
      proseChanged: true,
      interestBefore: before.continueReadingInterest,
      interestAfter: after.continueReadingInterest,
      interestDelta: after.continueReadingInterest - before.continueReadingInterest,
      fatigueBefore: before.fatigueLevel,
      fatigueAfter: after.fatigueLevel,
      fatigueDelta: after.fatigueLevel - before.fatigueLevel,
      questionsBeforeCount: before.openQuestions.length,
      questionsAfterCount: after.openQuestions.length,
      questionsRemovedExact,
      questionsAddedExact,
      speculationsBeforeCount: before.speculationsAndMisunderstandings.length,
      speculationsAfterCount: after.speculationsAndMisunderstandings.length,
    });
  }

  if (changedChapters.length === 0) {
    return null;
  }

  const avg = (values: number[]) =>
    Math.round((values.reduce((sum, n) => sum + n, 0) / values.length) * 10) / 10;

  return {
    persona: current.persona,
    standaloneMode: Boolean(current.standaloneMode),
    changedChapters,
    unchangedChapterOrders,
    averageInterestBefore: avg(changedChapters.map((c) => c.interestBefore)),
    averageInterestAfter: avg(changedChapters.map((c) => c.interestAfter)),
    averageFatigueBefore: avg(changedChapters.map((c) => c.fatigueBefore)),
    averageFatigueAfter: avg(changedChapters.map((c) => c.fatigueAfter)),
  };
}
