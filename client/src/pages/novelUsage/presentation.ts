import { presentLabel, presentationFallback } from "../../i18n/presentation/labels.ts";
import { i18n as uiI18n, formatNumber, getLocale } from "../../i18n/index.ts";
import type { NovelUsageQuery, NovelUsageSummary } from "@ai-novel/shared/types/llmUsage";

export function formatUsageTokens(value: number | null | undefined): string {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? formatNumber(value) : uiI18n.t("presentation.notProvided", {ns:"novelUsage"});
}

export function usageCoverageNotes(summary: Pick<NovelUsageSummary, "recordedCallCount" | "unknownUsageCallCount" | "cacheReportedCallCount" | "partialCallCount">): string[] {
  const notes: string[] = [];
  if (summary.unknownUsageCallCount) notes.push(uiI18n.t("presentation.unreportedCalls", {ns:"novelUsage",count:summary.unknownUsageCallCount,quantity:formatNumber(summary.unknownUsageCallCount)}));
  if (summary.recordedCallCount && summary.cacheReportedCallCount < summary.recordedCallCount) {
    notes.push(uiI18n.t("presentation.cacheCoverage", {ns:"novelUsage",reported:formatNumber(summary.cacheReportedCallCount),total:formatNumber(summary.recordedCallCount)}));
  }
  if (summary.partialCallCount) notes.push(uiI18n.t("presentation.partialCalls", {ns:"novelUsage",count:summary.partialCallCount,quantity:formatNumber(summary.partialCallCount)}));
  return notes;
}

export function usageFiltersFromParams(params: URLSearchParams): NovelUsageQuery {
  const filters: NovelUsageQuery = {};
  for (const key of ["chapterId", "stage", "provider", "model"] as const) {
    const value = params.get(key)?.trim();
    if (value) filters[key] = value;
  }
  const status = params.get("status");
  if (status === "completed" || status === "partial" || status === "failed") filters.status = status;
  return filters;
}

const stages: Record<string, string> = {
  get writer(){return uiI18n.t("presentation.chapterWriting", {ns: "novelUsage"});}, get chapter_writer(){return uiI18n.t("presentation.chapterWriting", {ns: "novelUsage"});}, get chapter_writing(){return uiI18n.t("presentation.chapterWriting", {ns: "novelUsage"});},
  get chapter_acceptance(){return uiI18n.t("presentation.chapterAcceptance", {ns: "novelUsage"});}, get review(){return uiI18n.t("presentation.review", {ns: "novelUsage"});}, get chapter_review(){return uiI18n.t("presentation.chapterReview", {ns: "novelUsage"});},
  get chapter_repair(){return uiI18n.t("presentation.manuscriptRevision", {ns: "novelUsage"});}, get repair(){return uiI18n.t("presentation.manuscriptRevision", {ns: "novelUsage"});}, get chapter_patch(){return uiI18n.t("presentation.localRevision", {ns: "novelUsage"});},
  get chapter_artifact_sync(){return uiI18n.t("presentation.chapterMaterialOrganization", {ns: "novelUsage"});}, get chapter_summary(){return uiI18n.t("presentation.chapterSummary", {ns: "novelUsage"});},
  get chapter_artifact_delta(){return uiI18n.t("presentation.chapterResourceUpdate", {ns: "novelUsage"});}, get payoff_ledger_reconcile(){return uiI18n.t("presentation.foreshadowingReconciliation", {ns: "novelUsage"});}, get payoff_ledger_planning(){return uiI18n.t("presentation.foreshadowingPlanning", {ns: "novelUsage"});},
  get chapter_batch(){return uiI18n.t("presentation.batchChapterWriting", {ns: "novelUsage"});}, get production_run(){return uiI18n.t("presentation.manuscriptWriting", {ns: "novelUsage"});},
  get story_macro(){return uiI18n.t("presentation.storyPlanning", {ns: "novelUsage"});}, get story_macro_plan(){return uiI18n.t("presentation.storyPlanning", {ns: "novelUsage"});}, get book_contract(){return uiI18n.t("presentation.bookWritingGoals", {ns: "novelUsage"});},
  get world_setup(){return uiI18n.t("presentation.worldbuilding", {ns: "novelUsage"});}, get character_setup(){return uiI18n.t("presentation.characterSetup", {ns: "novelUsage"});}, get volume_strategy(){return uiI18n.t("presentation.volumePlanning", {ns: "novelUsage"});},
  get volume_beat_sheet(){return uiI18n.t("presentation.beatPlanning", {ns: "novelUsage"});}, get volume_chapter_list(){return uiI18n.t("presentation.chapterListPlanning", {ns: "novelUsage"});},
  get chapter_detail_bundle(){return uiI18n.t("presentation.chapterTasksAndScenes", {ns: "novelUsage"});}, get structured_outline(){return uiI18n.t("presentation.chapterPlanning", {ns: "novelUsage"});},
  get replan(){return uiI18n.t("presentation.forwardReplanning", {ns: "novelUsage"});}, get chapter_local_replan(){return uiI18n.t("presentation.remainingChapterReplanning", {ns: "novelUsage"});},
};
export function usageStageLabel(stage: string | null): string { return stage ? presentLabel(stages, stage, presentationFallback("stage")) : uiI18n.t("presentation.creativeStepNotRecorded", {ns: "novelUsage"}); }
export function usageStatusLabel(status: string): string {
  return status === "completed" ? uiI18n.t("presentation.callCompleted", {ns: "novelUsage"}) : status === "partial" ? uiI18n.t("presentation.partialResponse", {ns: "novelUsage"}) : status === "failed" ? uiI18n.t("presentation.callFailed", {ns: "novelUsage"}) : uiI18n.t("presentation.statusNotRecorded", {ns: "novelUsage"});
}
export function usageTime(value: string | null): string {
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(getLocale()) : uiI18n.t("presentation.notRecorded", {ns: "novelUsage"});
}

export function formatUsageDuration(ms: number | null | undefined): string {
  if (ms == null) return uiI18n.t("presentation.notProvided", {ns:"novelUsage"});
  return uiI18n.t(ms < 1000 ? "presentation.milliseconds" : "presentation.seconds", {ns:"novelUsage",duration:ms < 1000 ? formatNumber(Math.round(ms)) : formatNumber(ms / 1000, {minimumFractionDigits:1,maximumFractionDigits:1})});
}
export function usageTokensPerSecond(tokens: number | null, durationMs: number | null): string {
  return tokens !== null && durationMs !== null && durationMs > 0 ? formatNumber(tokens * 1000 / durationMs, {minimumFractionDigits:1,maximumFractionDigits:1}) : uiI18n.t("presentation.notProvided", {ns: "novelUsage"});
}

export function usageChapterLabel(chapter: {order:number;title:string} | null | undefined): string {
  return chapter ? uiI18n.t("chapterOrderWithTitle", {ns:"novelUsage",order:formatNumber(chapter.order),title:chapter.title}) : uiI18n.t("chapterInformationNotRecorded", {ns:"novelUsage"});
}
export function usageBreakdownLabel(chapterId: string | null, chapters: Array<{id:string;order:number;title:string}>): string {
  return chapterId ? usageChapterLabel(chapters.find(chapter => chapter.id === chapterId)) : uiI18n.t("presentation.bookPlanningCalls", {ns:"novelUsage"});
}
