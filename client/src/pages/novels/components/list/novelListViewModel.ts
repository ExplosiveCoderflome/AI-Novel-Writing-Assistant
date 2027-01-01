import {presentTaskField} from "@/lib/taskPresentation";
import { i18n as uiI18n, formatNumber, getLocale } from "../../../../i18n/index.ts";
import type {
  NovelAutoDirectorTaskSummary,
  ProjectProgressStatus,
} from "@ai-novel/shared/types/novel";
import {
  aggregateNovelWorkbenchSummary,
  classifyNovelWorkbenchBucket,
  type NovelListWorkbenchSummary,
  type NovelWorkbenchBucket,
} from "@ai-novel/shared/types/novelListSummary";
import { getNovelWorkflowAttention, type NovelListResponse } from "@/api/novel/shared";
import {
  canContinueChapterBatchAutoExecution,
  canContinueDirector,
  canEnterChapterExecution,
  getWorkflowDescription,
  isWorkflowRunningInBackground,
  requiresCandidateSelection,
} from "@/lib/novelWorkflowTaskUi";
import { featureFlags } from "@/config/featureFlags";
import {getDirectorWorkspaceHref} from "@/lib/novelRoutes";

export type NovelListItem = NovelListResponse["items"][number];
export type StatusFilter = "all" | "draft" | "published";
export type WritingModeFilter = "all" | "original" | "continuation";
export type NovelListTone = "neutral" | "info" | "success" | "warning" | "danger";

export const DIRECTOR_CREATE_LINK = "/novels/auto-director";
export const REFERENCE_CREATE_LINK = "/novels/auto-director?start=reference";
export const SHORT_STORY_CREATE_LINK = featureFlags.creationStudioEnabled
  ? "/create?form=short_story"
  : null;
export function getPrimaryCreateLabel(): string { return uiI18n.t("presentation.startWithAiAutoDirector", {ns: "novelList"}); }
export function getReferenceCreateLabel(): string { return uiI18n.t("presentation.writeFromAReferenceBook", {ns: "novelList"}); }
export const MANUAL_CREATE_LINK = "/novels/create";
export const NOVEL_LIST_PAGE_SIZE = 24;

export interface NovelListSummaryItem {
  id: string;
  label: string;
  value: number;
  tone: NovelListTone;
}

export interface WorkflowDisplay {
  tone: NovelListTone;
  label: string;
  description: string;
  progress: number;
  currentStage: string;
  currentAction: string;
  lastHealthyStage: string;
  running: boolean;
}

export function getNovelWorkflowTask(novel: NovelListItem): NovelAutoDirectorTaskSummary | null {
  if (getDirectorWorkspaceHref(novel)) return null;
  return novel.narrativeForm === "short_story"
    ? novel.latestCreationStudioTask ?? null
    : novel.latestAutoDirectorTask ?? null;
}

export function isShortStoryCompleted(novel: NovelListItem): boolean {
  return novel.narrativeForm === "short_story" && novel.bookProgress?.shortStoryCompleted === true;
}

export function isNovelInContinueSection(novel: NovelListItem): boolean {
  if (isShortStoryCompleted(novel)) return false;
  const task = getNovelWorkflowTask(novel);
  return task?.status === "running" || task?.status === "queued" || task?.status === "failed"
    || Boolean(getNovelWorkflowAttention(task));
}

export function filterNovelList(input: {
  novels: NovelListItem[];
  status: StatusFilter;
  writingMode: WritingModeFilter;
}): NovelListItem[] {
  return input.novels.filter((item) => {
    if (input.status !== "all" && item.status !== input.status) {
      return false;
    }
    if (input.writingMode !== "all" && item.writingMode !== input.writingMode) {
      return false;
    }
    return true;
  });
}

export function formatProgressStatus(status?: ProjectProgressStatus | null): string {
  if (status === "completed") {
    return uiI18n.t("presentation.completed", {ns: "novelList"});
  }
  if (status === "in_progress") {
    return uiI18n.t("presentation.inProgress", {ns: "novelList"});
  }
  if (status === "rework") {
    return uiI18n.t("presentation.needsRework", {ns: "novelList"});
  }
  if (status === "blocked") {
    return uiI18n.t("presentation.blocked", {ns: "novelList"});
  }
  return uiI18n.t("presentation.notStarted", {ns: "novelList"});
}

export function formatTokenCount(value?: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const normalized = Math.max(0, Math.round(value));
  return new Intl.NumberFormat(getLocale()).format(normalized);
}

export function classifyNovelListStatus(novel: NovelListItem): NovelWorkbenchBucket {
  return classifyNovelWorkbenchBucket(novel);
}

export function buildNovelListSummaryItems(counts: NovelListWorkbenchSummary): NovelListSummaryItem[] {
  return [
    { id: "running", get label(){return uiI18n.t("presentation.inProgress2", {ns: "novelList"});}, value: counts.running, tone: counts.running > 0 ? "info" : "neutral" },
    { id: "waiting", get label(){return uiI18n.t("presentation.awaitingConfirmation", {ns: "novelList"});}, value: counts.waiting, tone: counts.waiting > 0 ? "warning" : "neutral" },
    { id: "ready", get label(){return uiI18n.t("presentation.readyToContinue", {ns: "novelList"});}, value: counts.ready, tone: counts.ready > 0 ? "success" : "neutral" },
    { id: "issue", get label(){return uiI18n.t("presentation.pausedFailed", {ns: "novelList"});}, value: counts.issue, tone: counts.issue > 0 ? "danger" : "neutral" },
  ];
}

export function buildNovelListSummary(novels: NovelListItem[]): NovelListSummaryItem[] {
  return buildNovelListSummaryItems(aggregateNovelWorkbenchSummary(novels));
}

export function getWorkflowTone(task?: NovelAutoDirectorTaskSummary | null): NovelListTone {
  if (!task) {
    return "neutral";
  }
  const attention = getNovelWorkflowAttention(task);
  if (attention === "recovery" || task.status === "failed" || task.status === "cancelled") {
    return "danger";
  }
  if (attention === "confirmation") {
    return "warning";
  }
  if (canEnterChapterExecution(task)) {
    return "success";
  }
  if (task.status === "running" || task.status === "queued") {
    return "info";
  }
  return "neutral";
}

export function buildWorkflowDisplay(novel: NovelListItem): WorkflowDisplay {
  const task = getNovelWorkflowTask(novel);
  if (novel.narrativeForm === "short_story") {
    const completed = novel.bookProgress?.shortStoryCompleted || task?.status === "succeeded";
    const paused = getNovelWorkflowAttention(task) === "recovery" && !novel.bookProgress?.shortStoryCompleted;
    return {
      tone: paused ? "danger" : completed ? "success" : task?.status === "failed" ? "danger" : "info",
      label: paused ? uiI18n.t("recoveryNeeded", {ns: "novelList"})
        : completed ? uiI18n.t("presentation.completeShortStory", {ns: "novelList"}) : uiI18n.t("presentation.shortStoryInProgress", {ns: "novelList"}),
      description: task?.checkpointSummary?.trim()
        || task?.currentItemLabel?.trim()
        || novel.description?.trim()
        || uiI18n.t("presentation.aiIsTurningTheConfirmedDirectionIntoAContinuous", {ns: "novelList"}),
      progress: Math.round((task?.progress ?? 0) * 100),
      currentStage: uiI18n.t("presentation.continuousStory", {ns: "novelList"}),
      currentAction: task?.currentItemLabel?.trim() || "",
      lastHealthyStage: "",
      running: classifyNovelListStatus(novel) === "running",
    };
  }
  const description = getWorkflowDescription(task);
  if (!task) {
    return {
      tone: "neutral",
      label: uiI18n.t("presentation.projectResources", {ns: "novelList"}),
      description: novel.description?.trim() || uiI18n.t("presentation.thereIsNoAutoDirectorTaskOpenTheProject", {ns: "novelList"}),
      progress: 0,
      currentStage: uiI18n.t("presentation.autoDirectorNotStarted", {ns: "novelList"}),
      currentAction: "",
      lastHealthyStage: "",
      running: false,
    };
  }
  const currentAction = task.currentItemLabel?.trim() || "";
  return {
    tone: getWorkflowTone(task),
    label: presentTaskField(task,"displayStatus")?.trim() || presentTaskField(task,"resumeAction")?.trim() || presentTaskField(task,"nextActionLabel")?.trim() || uiI18n.t("presentation.autoDirector", {ns: "novelList"}),
    description: description || uiI18n.t("presentation.progressIsSavedYouCanInspectTheTaskOr", {ns: "novelList"}),
    progress: Math.round(task.progress * 100),
    currentStage: presentTaskField(task,"currentStage") ?? uiI18n.t("presentation.autoDirector", {ns: "novelList"}),
    currentAction,
    lastHealthyStage: presentTaskField(task,"lastHealthyStage") ?? "",
    running: getNovelWorkflowAttention(task) !== "recovery" && isWorkflowRunningInBackground(task),
  };
}

export function getPrimaryActionLabel(novel: NovelListItem): string {
  if (novel.narrativeForm === "short_story") {
    return uiI18n.t("presentation.openWork", {ns: "novelList"});
  }
  if (getDirectorWorkspaceHref(novel)) return uiI18n.t("presentation.openDirectorWorkspace", {ns: "novelList"});
  const task = getNovelWorkflowTask(novel);
  if (canContinueChapterBatchAutoExecution(task)) {
    return (task?presentTaskField(task,"resumeAction"):undefined) ?? uiI18n.t("presentation.continueRange", {ns:"novelList",scope:task?.executionScopeLabel ?? uiI18n.t("presentation.theCurrentChapterRange", {ns: "novelList"})});
  }
  if (canContinueDirector(task)) {
    return (task?presentTaskField(task,"resumeAction"):undefined) ?? uiI18n.t("presentation.continueAutoDirector", {ns: "novelList"});
  }
  if (requiresCandidateSelection(task)) {
    return (task?presentTaskField(task,"resumeAction"):undefined) ?? uiI18n.t("presentation.continueDirectionSelection", {ns: "novelList"});
  }
  if (canEnterChapterExecution(task)) {
    return uiI18n.t("presentation.openChapterExecution", {ns: "novelList"});
  }
  if (task) {
    return uiI18n.t("presentation.viewProgress", {ns: "novelList"});
  }
  return uiI18n.t("presentation.editNovel", {ns: "novelList"});
}

export function getProjectAssetRows(novel: NovelListItem): Array<{
  label: string;
  value: string;
  tone?: NovelListTone;
}> {
  if (novel.narrativeForm === "short_story") {
    return [
      { label: uiI18n.t("presentation.form", {ns: "novelList"}), value: uiI18n.t("presentation.shortStory", {ns: "novelList"}) },
      { label: uiI18n.t("presentation.target", {ns: "novelList"}), value: uiI18n.t("presentation.characterCount", {ns:"novelList",count:novel.targetWordCount??0,quantity:formatNumber(novel.targetWordCount??0)}) },
      { label: uiI18n.t("presentation.manuscript", {ns: "novelList"}), value: getNovelWorkflowTask(novel)?.status === "succeeded" ? uiI18n.t("presentation.completed", {ns: "novelList"}) : uiI18n.t("presentation.generating", {ns: "novelList"}), tone: "info" },
      { label: uiI18n.t("presentation.source", {ns: "novelList"}), value: novel.derivedFromNovelId ? uiI18n.t("presentation.derivedWork", {ns: "novelList"}) : uiI18n.t("presentation.original", {ns: "novelList"}) },
    ];
  }
  return [
    { label: uiI18n.t("presentation.chapters", {ns: "novelList"}), value: formatNumber(novel._count.chapters) },
    { label: uiI18n.t("presentation.characters", {ns: "novelList"}), value: formatNumber(novel._count.characters) },
    {
      label: uiI18n.t("presentation.world", {ns: "novelList"}),
      value: novel.world?.name ?? uiI18n.t("presentation.notLinked", {ns: "novelList"}),
      tone: novel.world?.name ? "neutral" : "warning",
    },
    {
      label: uiI18n.t("presentation.resources", {ns: "novelList"}),
      value: novel.resourceReadyScore == null ? uiI18n.t("resourceNotAssessed", {ns: "novelList"}) : `${novel.resourceReadyScore}/100`,
      tone: "neutral",
    },
  ];
}
