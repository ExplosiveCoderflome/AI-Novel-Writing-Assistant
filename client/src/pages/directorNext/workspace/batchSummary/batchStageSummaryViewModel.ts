import {
  MAX_BATCH_STAGE_SUMMARY_SPAN,
  normalizeBatchStageSummaryRange,
  type BatchStageSummaryFollowUp,
  type BatchStageSummaryRange,
  type BatchStageSummaryRecord,
  type NormalizedBatchStageSummaryRange,
} from "@ai-novel/shared/types/director/batchStageSummary";

export const MAX_STAGE_SUMMARY_SPAN = MAX_BATCH_STAGE_SUMMARY_SPAN;
export const BATCH_STAGE_SUMMARY_IN_FLIGHT_POLL_MS = 2000;

export { normalizeBatchStageSummaryRange, type NormalizedBatchStageSummaryRange };

export function resolveBatchStageSummaryPollInterval(
  projection: { inFlight?: boolean } | null | undefined,
): number | false {
  return projection?.inFlight ? BATCH_STAGE_SUMMARY_IN_FLIGHT_POLL_MS : false;
}

export function resolveDefaultStageSummaryRange(
  writtenOrders: number[],
  windowSize = 3,
): BatchStageSummaryRange | null {
  const uniqueSorted = [...new Set(writtenOrders.filter((order) => Number.isInteger(order) && order > 0))]
    .sort((left, right) => left - right);
  if (uniqueSorted.length === 0) {
    return null;
  }
  const to = uniqueSorted[uniqueSorted.length - 1];
  const minAllowedFrom = Math.max(1, to - MAX_STAGE_SUMMARY_SPAN + 1);
  const withinMaxSpan = uniqueSorted.filter((order) => order >= minAllowedFrom);
  const startIndex = Math.max(0, withinMaxSpan.length - Math.max(1, windowSize));
  const from = withinMaxSpan[startIndex] ?? to;
  return { from, to };
}

export function validateStageSummaryRange(
  from: number,
  to: number,
): boolean {
  return (
    Number.isInteger(from)
    && Number.isInteger(to)
    && from >= 1
    && to >= from
    && to - from + 1 <= MAX_STAGE_SUMMARY_SPAN
  );
}

export function buildFollowUpHandoffPrompt(
  record: Pick<BatchStageSummaryRecord, "range">,
  followUp: BatchStageSummaryFollowUp,
): string {
  const chapters = followUp.affectedChapterOrders.map((order) => `第 ${order} 章`).join("、");
  const basePrompt = followUp.handoffPrompt.trim();
  if (basePrompt) {
    return `【阶段复盘 · 第 ${record.range.from}–${record.range.to} 章】请先基于现稿分析以下问题并给出修改方案（涉及${chapters}）：\n\n问题：${followUp.title}\n说明：${followUp.detail}\n建议方向：${basePrompt}`;
  }
  return `【阶段复盘 · 第 ${record.range.from}–${record.range.to} 章】请检查${chapters}的「${followUp.title}」：${followUp.detail}，并给出局部改稿建议。`;
}

export interface ProseReviewSafeCloseDecision {
  action: "blocked_busy" | "close_and_handoff" | "prompt_discard";
  persistedResult?: { ok: true; savedAt: string } | { ok: false; error: string; copyableText: string };
}

export function resolveProseReviewSafeClose(input: {
  busy: boolean;
  hasUnsavedDraft: boolean;
  hasStaleConflicts: boolean;
  saveStatus: "idle" | "saving" | "saved" | "error";
  flushDraftNow: () => { ok: true; savedAt: string } | { ok: false; error: string; copyableText: string };
}): ProseReviewSafeCloseDecision {
  if (input.busy) {
    return { action: "blocked_busy" };
  }
  if (input.hasUnsavedDraft || input.hasStaleConflicts) {
    if (input.saveStatus === "saving") {
      const persistedResult = input.flushDraftNow();
      if (persistedResult.ok) {
        return { action: "close_and_handoff", persistedResult };
      }
      return { action: "prompt_discard", persistedResult };
    }
    if (input.saveStatus !== "saved") {
      return { action: "prompt_discard" };
    }
  }
  return { action: "close_and_handoff" };
}

export function buildFullRecapHandoffPrompt(
  record: BatchStageSummaryRecord,
): string {
  if (!record.summary) {
    return `请帮我复核第 ${record.range.from}–${record.range.to} 章的正文与细纲落地情况，并提出局部优化建议。`;
  }
  const lines: string[] = [
    `【阶段复盘 · 第 ${record.range.from}–${record.range.to} 章】以下是本阶段只读复盘结论，请先帮我核对并给出可执行的改书方案：`,
    `整体结论：${record.summary.overallVerdict}`,
  ];
  if (record.summary.topPriorities.length > 0) {
    lines.push("优先关注：");
    for (const item of record.summary.topPriorities) {
      lines.push(`- ${item}`);
    }
  }
  if (record.summary.suggestedFollowUps.length > 0) {
    lines.push("具体问题：");
    for (const item of record.summary.suggestedFollowUps) {
      const chapters = item.affectedChapterOrders.map((order) => `第 ${order} 章`).join("、");
      lines.push(`- [${chapters}] ${item.title}：${item.detail}`);
    }
  }
  return lines.join("\n");
}
