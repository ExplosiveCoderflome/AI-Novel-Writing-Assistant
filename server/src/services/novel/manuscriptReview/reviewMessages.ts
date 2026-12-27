import type { UiMessage } from "@ai-novel/shared/types/api";
import type {
  FocusedReviewSummaryReport,
  FullBookCheckupReport,
  ManuscriptReviewChapterResultPayload,
  ManuscriptReviewTaskKind,
  ManuscriptReviewTaskStatus,
  ReviewCoverageSummary,
} from "@ai-novel/shared/types/novel/manuscriptReview";

export interface ReviewMessagePair {
  text: string;
  uiMessage: UiMessage;
}

const KEY_PREFIX = "directorNext:readerStudio.manuscriptReview";

export const REVIEW_MESSAGE_TEXT = {
  quoteTooShort: "引句过短，无法在正文中可靠核验",
  quoteNotFound: "正文中未找到该连续原句（疑似改写、拼凑或跨段），已标记为未核验",
  quotesAllUnverified: "模型给出的引句均未能在当前正文中核验命中",
  evidenceChapterOutOfScope: "引用章节不在本次已检查范围内",
  chapterContentMissing: "章节正文缺失或已清空",
  chapterStaleNotice: "该章或相邻章节已更新，原有审查结果已过期，需复查",
  chapterDriftedDuringCheck: "检查期间正文或相邻章节已更新，已丢弃过期结果",
  chapterCheckFailed: "单章检查失败",
  chapterInsufficientDefault: "证据不足",
  taskExecutionFailed: "检查任务执行失败",
  focusedSynthesisFailed: "跨章归组汇总失败",
  checkupSynthesisFailed: "全书体检汇总失败",
  taskAllFailedFocused: "目标章节检查均失败，未能生成跨章结论。",
  taskAllFailedCheckup: "目标章节体检均失败，未能生成汇总报告。",
  dimNoCheckedEvidence: "暂无已检查章节证据。",
  dimSynthesisOmitted: "本次汇总未返回该维度的完整评估结论，暂无法判定为稳健。",
} as const;

export function quoteTooShortMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.quoteTooShort,
    uiMessage: { key: `${KEY_PREFIX}.quoteTooShort` },
  };
}

export function quoteAmbiguousMessage(paragraphs: number[]): ReviewMessagePair {
  const joined = paragraphs.join("、");
  return {
    text: `该原句在多段重复出现（第 ${joined} 段），无法唯一定位`,
    uiMessage: {
      key: `${KEY_PREFIX}.quoteAmbiguous`,
      params: { paragraphs: paragraphs.join(", ") },
    },
  };
}

export function quoteNotFoundMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.quoteNotFound,
    uiMessage: { key: `${KEY_PREFIX}.quoteNotFound` },
  };
}

export function quotesAllUnverifiedMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.quotesAllUnverified,
    uiMessage: { key: `${KEY_PREFIX}.quotesAllUnverified` },
  };
}

export function evidenceChapterOutOfScopeMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.evidenceChapterOutOfScope,
    uiMessage: { key: `${KEY_PREFIX}.evidenceChapterOutOfScope` },
  };
}

export function chapterContentMissingMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.chapterContentMissing,
    uiMessage: { key: `${KEY_PREFIX}.chapterContentMissing` },
  };
}

export function chapterStaleNoticeMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.chapterStaleNotice,
    uiMessage: { key: `${KEY_PREFIX}.chapterStaleNotice` },
  };
}

export function chapterDriftedDuringCheckMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.chapterDriftedDuringCheck,
    uiMessage: { key: `${KEY_PREFIX}.chapterDriftedDuringCheck` },
  };
}

export function chapterCheckFailedMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.chapterCheckFailed,
    uiMessage: { key: `${KEY_PREFIX}.chapterCheckFailed` },
  };
}

export function chapterInsufficientDefaultMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.chapterInsufficientDefault,
    uiMessage: { key: `${KEY_PREFIX}.chapterStatusInsufficientEvidence` },
  };
}

export function taskExecutionFailedMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.taskExecutionFailed,
    uiMessage: { key: `${KEY_PREFIX}.taskExecutionFailed` },
  };
}

export function focusedSynthesisFailedMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.focusedSynthesisFailed,
    uiMessage: { key: `${KEY_PREFIX}.focusedSynthesisFailed` },
  };
}

export function checkupSynthesisFailedMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.checkupSynthesisFailed,
    uiMessage: { key: `${KEY_PREFIX}.checkupSynthesisFailed` },
  };
}

export function taskAllFailedFocusedMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.taskAllFailedFocused,
    uiMessage: { key: `${KEY_PREFIX}.taskAllFailedFocused` },
  };
}

export function taskAllFailedCheckupMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.taskAllFailedCheckup,
    uiMessage: { key: `${KEY_PREFIX}.taskAllFailedCheckup` },
  };
}

export function finalReviewIncompleteMessage(failed: number, stale: number): ReviewMessagePair {
  return {
    text: `尚有 ${failed} 章失败、${stale} 章过期，可单独重试或增量复查。`,
    uiMessage: {
      key: `${KEY_PREFIX}.finalReviewIncomplete`,
      params: { failed, stale },
    },
  };
}

export function focusedAllInsufficientConclusionMessage(params: {
  total: number;
  insufficient: number;
  uncovered: number;
  stale: number;
}): ReviewMessagePair {
  return {
    text: `本次专项审查目标范围内共 ${params.total} 章，已检查 0 章（证据不足 ${params.insufficient} / 未覆盖 ${params.uncovered} / 过期 ${params.stale}），未能形成有效的跨章结论。`,
    uiMessage: {
      key: `${KEY_PREFIX}.focusedAllInsufficientConclusion`,
      params: {
        total: params.total,
        insufficient: params.insufficient,
        uncovered: params.uncovered,
        stale: params.stale,
      },
    },
  };
}

export function checkupAllInsufficientSummaryMessage(params: {
  total: number;
  insufficient: number;
  uncovered: number;
  stale: number;
}): ReviewMessagePair {
  return {
    text: `本次全书体检目标范围内共 ${params.total} 章，已检查 0 章（证据不足 ${params.insufficient} / 未覆盖 ${params.uncovered} / 过期 ${params.stale}），未能形成有效的体检结论。`,
    uiMessage: {
      key: `${KEY_PREFIX}.checkupAllInsufficientSummary`,
      params: {
        total: params.total,
        insufficient: params.insufficient,
        uncovered: params.uncovered,
        stale: params.stale,
      },
    },
  };
}

export function focusedInFlightDriftConclusionMessage(params: {
  total: number;
  stale: number;
}): ReviewMessagePair {
  return {
    text: `审查进行中有 ${params.stale} 章内容已变更（目标共 ${params.total} 章），当前结果已过期，未能形成结论，请复查后再继续。`,
    uiMessage: {
      key: `${KEY_PREFIX}.focusedInFlightDriftConclusion`,
      params: {
        total: params.total,
        stale: params.stale,
      },
    },
  };
}

export function checkupInFlightDriftSummaryMessage(params: {
  total: number;
  stale: number;
}): ReviewMessagePair {
  return {
    text: `体检进行中有 ${params.stale} 章内容已变更（目标共 ${params.total} 章），当前结果已过期，未能形成结论，请复查后再继续。`,
    uiMessage: {
      key: `${KEY_PREFIX}.checkupInFlightDriftSummary`,
      params: {
        total: params.total,
        stale: params.stale,
      },
    },
  };
}

export function coverageNoteZeroCheckedMessage(params: {
  uncovered: number;
  insufficient: number;
  failed: number;
  stale: number;
}): ReviewMessagePair {
  return {
    text: `已检查 0 章，未能形成审查结论（未覆盖 ${params.uncovered} / 证据不足 ${params.insufficient} / 失败 ${params.failed} / 过期 ${params.stale}）。`,
    uiMessage: {
      key: `${KEY_PREFIX}.coverageNoteZeroChecked`,
      params: {
        uncovered: params.uncovered,
        insufficient: params.insufficient,
        failed: params.failed,
        stale: params.stale,
      },
    },
  };
}

export function dimNoCheckedEvidenceMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.dimNoCheckedEvidence,
    uiMessage: { key: `${KEY_PREFIX}.dimNoCheckedEvidence` },
  };
}

export function dimSynthesisOmittedMessage(): ReviewMessagePair {
  return {
    text: REVIEW_MESSAGE_TEXT.dimSynthesisOmitted,
    uiMessage: { key: `${KEY_PREFIX}.dimSynthesisOmitted` },
  };
}

const EXACT_CHAPTER_ERROR_KEYS: Readonly<Record<string, string>> = {
  [REVIEW_MESSAGE_TEXT.chapterContentMissing]: `${KEY_PREFIX}.chapterContentMissing`,
  [REVIEW_MESSAGE_TEXT.chapterDriftedDuringCheck]: `${KEY_PREFIX}.chapterDriftedDuringCheck`,
  [REVIEW_MESSAGE_TEXT.chapterCheckFailed]: `${KEY_PREFIX}.chapterCheckFailed`,
  [REVIEW_MESSAGE_TEXT.quotesAllUnverified]: `${KEY_PREFIX}.quotesAllUnverified`,
  [REVIEW_MESSAGE_TEXT.chapterInsufficientDefault]: `${KEY_PREFIX}.chapterStatusInsufficientEvidence`,
};

export function resolveReviewChapterErrorUiMessage(input: {
  isStale: boolean;
  errorMessage: string | null;
  result: ManuscriptReviewChapterResultPayload | null;
}): UiMessage | null {
  if (input.isStale) {
    return chapterStaleNoticeMessage().uiMessage;
  }
  if (
    input.result
    && (input.result.kind === "focused_review" || input.result.kind === "full_book_checkup")
    && input.result.insufficientReasonUiMessage
  ) {
    return input.result.insufficientReasonUiMessage;
  }
  if (!input.errorMessage) {
    return null;
  }
  const key = EXACT_CHAPTER_ERROR_KEYS[input.errorMessage];
  return key ? { key } : null;
}

const EXACT_TASK_ERROR_KEYS: Readonly<Record<string, string>> = {
  [REVIEW_MESSAGE_TEXT.taskExecutionFailed]: `${KEY_PREFIX}.taskExecutionFailed`,
  [REVIEW_MESSAGE_TEXT.focusedSynthesisFailed]: `${KEY_PREFIX}.focusedSynthesisFailed`,
  [REVIEW_MESSAGE_TEXT.checkupSynthesisFailed]: `${KEY_PREFIX}.checkupSynthesisFailed`,
  [REVIEW_MESSAGE_TEXT.taskAllFailedFocused]: `${KEY_PREFIX}.taskAllFailedFocused`,
  [REVIEW_MESSAGE_TEXT.taskAllFailedCheckup]: `${KEY_PREFIX}.taskAllFailedCheckup`,
};

export function resolveReviewTaskLastErrorUiMessage(input: {
  kind: ManuscriptReviewTaskKind;
  status: ManuscriptReviewTaskStatus;
  lastError: string | null;
  coverage: ReviewCoverageSummary;
  focusedSummary: FocusedReviewSummaryReport | null;
  checkupReport: FullBookCheckupReport | null;
}): UiMessage | null {
  if (input.status === "insufficient_evidence") {
    const existing = input.focusedSummary?.conclusionUiMessage
      ?? input.checkupReport?.overallHealthSummaryUiMessage;
    if (existing) {
      return existing;
    }
    const params = {
      total: input.coverage.totalChapters,
      insufficient: input.coverage.insufficientEvidenceCount,
      uncovered: input.coverage.uncoveredCount,
      stale: input.coverage.staleCount,
    };
    return input.kind === "full_book_checkup"
      ? checkupAllInsufficientSummaryMessage(params).uiMessage
      : focusedAllInsufficientConclusionMessage(params).uiMessage;
  }
  if (!input.lastError) {
    return null;
  }
  const exactKey = EXACT_TASK_ERROR_KEYS[input.lastError];
  if (exactKey) {
    return { key: exactKey };
  }
  if (input.kind === "final_review" && input.status === "failed") {
    const incomplete = finalReviewIncompleteMessage(
      input.coverage.failedCount,
      input.coverage.staleCount,
    );
    if (input.lastError === incomplete.text) {
      return incomplete.uiMessage;
    }
  }
  return null;
}
