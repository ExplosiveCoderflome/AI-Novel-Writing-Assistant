import type { UiMessage } from "@ai-novel/shared/types/api";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  CHECKUP_DIMENSIONS,
  type CheckupChapterResultPayload,
  type CheckupDimension,
  type FocusedChapterResultPayload,
  type FocusedReviewSummaryReport,
  type FullBookCheckupDimensionReport,
  type FullBookCheckupPriorityItem,
  type FullBookCheckupReport,
  type ManuscriptReviewTaskChapterView,
  type ReviewEvidenceAnchor,
} from "@ai-novel/shared/types/novel/manuscriptReview";
import { proseParagraphs } from "@ai-novel/shared/types/director/proseReview/discussion";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  focusedCrossChapterSynthesisPrompt,
  fullBookCheckupSummaryPrompt,
} from "../../../prompting/prompts/novel/review/manuscriptReview.prompts";
import { anchorAndVerifyQuoteInParagraphs } from "./quoteAnchoring";
import {
  checkupAllInsufficientSummaryMessage,
  checkupInFlightDriftSummaryMessage,
  coverageNoteZeroCheckedMessage,
  dimNoCheckedEvidenceMessage,
  dimSynthesisOmittedMessage,
  evidenceChapterOutOfScopeMessage,
  focusedAllInsufficientConclusionMessage,
  focusedInFlightDriftConclusionMessage,
} from "./reviewMessages";

export interface CoverageOrderBuckets {
  totalChapters: number;
  checkedChapterOrders: number[];
  uncoveredChapterOrders: number[];
  insufficientChapterOrders: number[];
  failedChapterOrders: number[];
  staleChapterOrders: number[];
}

export function buildCoverageOrderBuckets(
  chapters: ManuscriptReviewTaskChapterView[],
): CoverageOrderBuckets {
  const checkedChapterOrders: number[] = [];
  const uncoveredChapterOrders: number[] = [];
  const insufficientChapterOrders: number[] = [];
  const failedChapterOrders: number[] = [];
  const staleChapterOrders: number[] = [];

  for (const ch of chapters) {
    if (ch.status === "checked") checkedChapterOrders.push(ch.chapterOrder);
    else if (ch.status === "uncovered") uncoveredChapterOrders.push(ch.chapterOrder);
    else if (ch.status === "insufficient_evidence") insufficientChapterOrders.push(ch.chapterOrder);
    else if (ch.status === "failed") failedChapterOrders.push(ch.chapterOrder);
    else if (ch.status === "stale") staleChapterOrders.push(ch.chapterOrder);
  }

  return {
    totalChapters: chapters.length,
    checkedChapterOrders,
    uncoveredChapterOrders,
    insufficientChapterOrders,
    failedChapterOrders,
    staleChapterOrders,
  };
}

function verifyEvidenceList(
  evidences: Array<{ chapterOrder: number; paragraph: number; quote: string; note: string }>,
  chapterByOrder: Map<number, { id: string; content: string }>,
): ReviewEvidenceAnchor[] {
  return evidences.map((ev) => {
    const target = chapterByOrder.get(ev.chapterOrder);
    if (!target) {
      const outOfScope = evidenceChapterOutOfScopeMessage();
      return {
        chapterOrder: ev.chapterOrder,
        paragraph: ev.paragraph,
        quote: ev.quote,
        verified: false,
        note: ev.note,
        rejectionReason: outOfScope.text,
        rejectionReasonUiMessage: outOfScope.uiMessage,
      };
    }
    const paragraphs = proseParagraphs(target.content).fields;
    const anchor = anchorAndVerifyQuoteInParagraphs(paragraphs, ev.paragraph, ev.quote);
    return {
      chapterId: target.id,
      chapterOrder: ev.chapterOrder,
      paragraph: anchor.paragraph,
      quote: ev.quote,
      verified: anchor.verified,
      note: ev.note,
      ...(anchor.rejectionReason ? { rejectionReason: anchor.rejectionReason } : {}),
      ...(anchor.rejectionReasonUiMessage ? { rejectionReasonUiMessage: anchor.rejectionReasonUiMessage } : {}),
    };
  });
}

function buildHonestCoverageNote(
  buckets: CoverageOrderBuckets,
  modelNote: string,
): { text: string; uiMessage: UiMessage | null } {
  if (buckets.checkedChapterOrders.length === 0) {
    return coverageNoteZeroCheckedMessage({
      uncovered: buckets.uncoveredChapterOrders.length,
      insufficient: buckets.insufficientChapterOrders.length,
      failed: buckets.failedChapterOrders.length,
      stale: buckets.staleChapterOrders.length,
    });
  }
  const gaps: string[] = [];
  if (buckets.uncoveredChapterOrders.length > 0) {
    gaps.push(`未覆盖 ${buckets.uncoveredChapterOrders.length} 章`);
  }
  if (buckets.insufficientChapterOrders.length > 0) {
    gaps.push(`证据不足 ${buckets.insufficientChapterOrders.length} 章`);
  }
  if (buckets.failedChapterOrders.length > 0) {
    gaps.push(`检查失败 ${buckets.failedChapterOrders.length} 章`);
  }
  if (buckets.staleChapterOrders.length > 0) {
    gaps.push(`内容过期 ${buckets.staleChapterOrders.length} 章`);
  }
  if (gaps.length === 0) {
    if (modelNote) {
      return { text: modelNote, uiMessage: null };
    }
    return {
      text: `已完整检查全部 ${buckets.checkedChapterOrders.length} 章。`,
      uiMessage: {
        key: "directorNext:readerStudio.manuscriptReview.coverageNoteFull",
        params: { count: buckets.checkedChapterOrders.length },
      },
    };
  }
  const gapCount = buckets.uncoveredChapterOrders.length
    + buckets.insufficientChapterOrders.length
    + buckets.failedChapterOrders.length
    + buckets.staleChapterOrders.length;
  return {
    text: `仅基于已检查的 ${buckets.checkedChapterOrders.length} 章得出结论；另有 ${gaps.join("、")}未纳入结论。${modelNote ? ` ${modelNote}` : ""}`,
    uiMessage: {
      key: "directorNext:readerStudio.manuscriptReview.coverageNotePartial",
      params: {
        checked: buckets.checkedChapterOrders.length,
        gaps: gapCount,
        uncovered: buckets.uncoveredChapterOrders.length,
        insufficient: buckets.insufficientChapterOrders.length,
        failed: buckets.failedChapterOrders.length,
        stale: buckets.staleChapterOrders.length,
        note: modelNote ? ` ${modelNote}` : "",
      },
    },
  };
}

function hasCoverageGaps(buckets: CoverageOrderBuckets): boolean {
  return buckets.uncoveredChapterOrders.length > 0
    || buckets.insufficientChapterOrders.length > 0
    || buckets.failedChapterOrders.length > 0
    || buckets.staleChapterOrders.length > 0;
}

function extractInsufficientChapters(chapters: ManuscriptReviewTaskChapterView[]): Array<{
  chapterOrder: number;
  chapterTitle: string;
  summary: string;
  insufficientReason: string | null;
}> {
  return chapters
    .filter((ch) => ch.status === "insufficient_evidence")
    .map((ch) => {
      const payload = ch.result && (ch.result.kind === "focused_review" || ch.result.kind === "full_book_checkup")
        ? ch.result
        : null;
      return {
        chapterOrder: ch.chapterOrder,
        chapterTitle: ch.chapterTitle,
        summary: payload?.summary ?? "",
        insufficientReason: payload?.insufficientReason ?? ch.errorMessage ?? null,
      };
    });
}

export function buildInsufficientFocusedSummaryReport(
  buckets: CoverageOrderBuckets,
): FocusedReviewSummaryReport {
  const inFlightDrift = buckets.staleChapterOrders.length > 0
    && buckets.checkedChapterOrders.length === 0;
  const conclusion = inFlightDrift
    ? focusedInFlightDriftConclusionMessage({
      total: buckets.totalChapters,
      stale: buckets.staleChapterOrders.length,
    })
    : focusedAllInsufficientConclusionMessage({
      total: buckets.totalChapters,
      insufficient: buckets.insufficientChapterOrders.length,
      uncovered: buckets.uncoveredChapterOrders.length,
      stale: buckets.staleChapterOrders.length,
    });
  const coverageNote = coverageNoteZeroCheckedMessage({
    uncovered: buckets.uncoveredChapterOrders.length,
    insufficient: buckets.insufficientChapterOrders.length,
    failed: buckets.failedChapterOrders.length,
    stale: buckets.staleChapterOrders.length,
  });
  return {
    kind: "focused_review",
    outcome: "insufficient_evidence",
    conclusion: conclusion.text,
    conclusionUiMessage: conclusion.uiMessage,
    coverageNote: coverageNote.text,
    coverageNoteUiMessage: coverageNote.uiMessage,
    groups: [],
    checkedChapterOrders: buckets.checkedChapterOrders,
    uncoveredChapterOrders: buckets.uncoveredChapterOrders,
    insufficientChapterOrders: buckets.insufficientChapterOrders,
    failedChapterOrders: buckets.failedChapterOrders,
    staleChapterOrders: buckets.staleChapterOrders,
    synthesizedAt: new Date().toISOString(),
  };
}

export function buildInsufficientFullBookCheckupReport(
  buckets: CoverageOrderBuckets,
): FullBookCheckupReport {
  const inFlightDrift = buckets.staleChapterOrders.length > 0
    && buckets.checkedChapterOrders.length === 0;
  const summary = inFlightDrift
    ? checkupInFlightDriftSummaryMessage({
      total: buckets.totalChapters,
      stale: buckets.staleChapterOrders.length,
    })
    : checkupAllInsufficientSummaryMessage({
      total: buckets.totalChapters,
      insufficient: buckets.insufficientChapterOrders.length,
      uncovered: buckets.uncoveredChapterOrders.length,
      stale: buckets.staleChapterOrders.length,
    });
  const coverageNote = coverageNoteZeroCheckedMessage({
    uncovered: buckets.uncoveredChapterOrders.length,
    insufficient: buckets.insufficientChapterOrders.length,
    failed: buckets.failedChapterOrders.length,
    stale: buckets.staleChapterOrders.length,
  });
  const noEvidence = dimNoCheckedEvidenceMessage();
  return {
    kind: "full_book_checkup",
    outcome: "insufficient_evidence",
    overallHealthSummary: summary.text,
    overallHealthSummaryUiMessage: summary.uiMessage,
    coverageNote: coverageNote.text,
    coverageNoteUiMessage: coverageNote.uiMessage,
    dimensions: CHECKUP_DIMENSIONS.map((key) => ({
      dimension: key,
      status: "insufficient_evidence" as const,
      summary: noEvidence.text,
      summaryUiMessage: noEvidence.uiMessage,
      issueCount: 0,
      chapterOrders: [],
    })),
    topPriorities: [],
    checkedChapterOrders: buckets.checkedChapterOrders,
    uncoveredChapterOrders: buckets.uncoveredChapterOrders,
    insufficientChapterOrders: buckets.insufficientChapterOrders,
    failedChapterOrders: buckets.failedChapterOrders,
    staleChapterOrders: buckets.staleChapterOrders,
    synthesizedAt: new Date().toISOString(),
  };
}

export async function synthesizeFocusedSummaryReport(input: {
  novelId: string;
  bookTitle: string;
  userRequest: string;
  planObjective: string;
  comparisonMethod?: string;
  targets?: string[];
  chapters: ManuscriptReviewTaskChapterView[];
  chapterContentByOrder: Map<number, { id: string; content: string }>;
  provider?: LLMProvider;
  model?: string;
  signal?: AbortSignal;
}): Promise<FocusedReviewSummaryReport> {
  const buckets = buildCoverageOrderBuckets(input.chapters);
  const insufficientChapters = extractInsufficientChapters(input.chapters);
  const checkedRows = input.chapters.filter(
    (ch) => ch.status === "checked" && ch.result?.kind === "focused_review",
  );
  const chapterObservations = checkedRows.map((ch) => {
    const res = ch.result as FocusedChapterResultPayload;
    return {
      chapterOrder: ch.chapterOrder,
      chapterTitle: ch.chapterTitle,
      evidenceStatus: res.evidenceStatus,
      summary: res.summary,
      observations: res.observations
        .filter((obs) => obs.verified)
        .map((obs) => ({
          paragraph: obs.paragraph,
          quote: obs.quote,
          observation: obs.observation,
          dimension: obs.dimension,
          groupKey: obs.groupKey,
          severity: obs.severity,
          characterNames: obs.characterNames,
          suggestion: obs.suggestion,
        })),
    };
  });

  const checkedMap = new Map<number, { id: string; content: string }>();
  for (const ch of checkedRows) {
    const entry = input.chapterContentByOrder.get(ch.chapterOrder);
    if (entry) checkedMap.set(ch.chapterOrder, entry);
  }

  const response = await runStructuredPrompt({
    asset: focusedCrossChapterSynthesisPrompt,
    promptInput: {
      bookTitle: input.bookTitle,
      userRequest: input.userRequest,
      planObjective: input.planObjective,
      ...(input.comparisonMethod ? { comparisonMethod: input.comparisonMethod } : {}),
      ...(input.targets ? { targets: input.targets } : {}),
      coverageStats: buckets,
      chapterObservations,
      insufficientChapters,
    },
    options: {
      novelId: input.novelId,
      entrypoint: "manuscript_review",
      stage: "focused_review_synthesis",
      provider: input.provider,
      model: input.model,
      temperature: 0.2,
      signal: input.signal,
    },
  });

  const checkedSet = new Set(buckets.checkedChapterOrders);
  const groups = response.output.groups.map((group) => ({
    ...group,
    chapterOrders: [...new Set(group.chapterOrders.filter((order) => checkedSet.has(order)))].sort((a, b) => a - b),
    evidences: verifyEvidenceList(group.evidences, checkedMap),
  }));

  const coverageNote = buildHonestCoverageNote(buckets, response.output.coverageNote);
  return {
    kind: "focused_review",
    outcome: hasCoverageGaps(buckets) ? "partial_evidence" : "conclusive",
    conclusion: response.output.conclusion,
    conclusionUiMessage: null,
    coverageNote: coverageNote.text,
    coverageNoteUiMessage: coverageNote.uiMessage,
    groups,
    checkedChapterOrders: buckets.checkedChapterOrders,
    uncoveredChapterOrders: buckets.uncoveredChapterOrders,
    insufficientChapterOrders: buckets.insufficientChapterOrders,
    failedChapterOrders: buckets.failedChapterOrders,
    staleChapterOrders: buckets.staleChapterOrders,
    synthesizedAt: new Date().toISOString(),
  };
}

export async function synthesizeFullBookCheckupReport(input: {
  novelId: string;
  bookTitle: string;
  bookPremise: string | null;
  chapters: ManuscriptReviewTaskChapterView[];
  chapterContentByOrder: Map<number, { id: string; content: string }>;
  provider?: LLMProvider;
  model?: string;
  signal?: AbortSignal;
}): Promise<FullBookCheckupReport> {
  const buckets = buildCoverageOrderBuckets(input.chapters);
  const insufficientChapters = extractInsufficientChapters(input.chapters);
  const checkedRows = input.chapters.filter(
    (ch) => ch.status === "checked" && ch.result?.kind === "full_book_checkup",
  );
  const chapterSignals = checkedRows.map((ch) => {
    const res = ch.result as CheckupChapterResultPayload;
    return {
      chapterOrder: ch.chapterOrder,
      chapterTitle: ch.chapterTitle,
      signals: res.signals
        .filter((s) => s.verified)
        .map((s) => ({
          dimension: s.dimension,
          paragraph: s.paragraph,
          quote: s.quote,
          signal: s.signal,
          severity: s.severity,
          characterNames: s.characterNames,
          ...(s.crossChapterTag ? { crossChapterTag: s.crossChapterTag } : {}),
          suggestion: s.suggestion,
        })),
    };
  });

  const checkedMap = new Map<number, { id: string; content: string }>();
  for (const ch of checkedRows) {
    const entry = input.chapterContentByOrder.get(ch.chapterOrder);
    if (entry) checkedMap.set(ch.chapterOrder, entry);
  }

  const response = await runStructuredPrompt({
    asset: fullBookCheckupSummaryPrompt,
    promptInput: {
      bookTitle: input.bookTitle,
      bookPremise: input.bookPremise,
      coverageStats: buckets,
      chapterSignals,
      insufficientChapters,
    },
    options: {
      novelId: input.novelId,
      entrypoint: "manuscript_review",
      stage: "full_book_checkup_synthesis",
      provider: input.provider,
      model: input.model,
      temperature: 0.2,
      signal: input.signal,
    },
  });

  const checkedSet = new Set(buckets.checkedChapterOrders);
  const dimByKey = new Map<CheckupDimension, FullBookCheckupDimensionReport>();
  for (const dim of response.output.dimensions) {
    dimByKey.set(dim.dimension, {
      dimension: dim.dimension,
      status: dim.status,
      summary: dim.summary,
      summaryUiMessage: null,
      issueCount: dim.issueCount,
      chapterOrders: [...new Set(dim.chapterOrders.filter((order) => checkedSet.has(order)))].sort((a, b) => a - b),
    });
  }
  const fallbackDimMsg = buckets.checkedChapterOrders.length === 0
    ? dimNoCheckedEvidenceMessage()
    : dimSynthesisOmittedMessage();
  const dimensions: FullBookCheckupDimensionReport[] = CHECKUP_DIMENSIONS.map((key) => (
    dimByKey.get(key) ?? {
      dimension: key,
      status: "insufficient_evidence",
      summary: fallbackDimMsg.text,
      summaryUiMessage: fallbackDimMsg.uiMessage,
      issueCount: 0,
      chapterOrders: [],
    }
  ));

  const topPriorities: FullBookCheckupPriorityItem[] = response.output.topPriorities
    .slice(0, 3)
    .map((item, idx) => ({
      priorityId: item.priorityId,
      rank: (idx + 1) as 1 | 2 | 3,
      dimension: item.dimension,
      title: item.title,
      impact: item.impact,
      editScope: item.editScope,
      chapterOrders: [...new Set(item.chapterOrders.filter((order) => checkedSet.has(order)))].sort((a, b) => a - b),
      evidences: verifyEvidenceList(item.evidences, checkedMap),
      suggestedDirection: item.suggestedDirection,
      handoffPrompt: item.handoffPrompt,
    }));

  const coverageNote = buildHonestCoverageNote(buckets, response.output.coverageNote);
  return {
    kind: "full_book_checkup",
    outcome: hasCoverageGaps(buckets) ? "partial_evidence" : "conclusive",
    overallHealthSummary: response.output.overallHealthSummary,
    overallHealthSummaryUiMessage: null,
    coverageNote: coverageNote.text,
    coverageNoteUiMessage: coverageNote.uiMessage,
    dimensions,
    topPriorities,
    checkedChapterOrders: buckets.checkedChapterOrders,
    uncoveredChapterOrders: buckets.uncoveredChapterOrders,
    insufficientChapterOrders: buckets.insufficientChapterOrders,
    failedChapterOrders: buckets.failedChapterOrders,
    staleChapterOrders: buckets.staleChapterOrders,
    synthesizedAt: new Date().toISOString(),
  };
}
