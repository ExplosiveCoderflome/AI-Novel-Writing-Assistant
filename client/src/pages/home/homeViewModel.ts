import { formatDateTime, i18n } from "@/i18n";
import type { TaskOverviewSummary } from "@ai-novel/shared/types/task";
import { getNovelWorkflowAttention, type NovelListResponse } from "@/api/novel/shared";
import {
  canContinueChapterBatchAutoExecution,
  canContinueDirector,
  canEnterChapterExecution,
  getCandidateSelectionLink,
  getWorkflowDescription,
  isWorkflowActionRequired,
  isWorkflowRunningInBackground,
  requiresCandidateSelection,
} from "@/lib/novelWorkflowTaskUi";
import { featureFlags } from "@/config/featureFlags";
import { getDirectorWorkspaceHref, getNovelWorkspaceHref } from "@/lib/novelRoutes";

export const HOME_NOVEL_FETCH_LIMIT = 12;
export const HOME_RECENT_LIMIT = 6;
export const DIRECTOR_CREATE_LINK = "/novels/auto-director";
export const OPENING_CHAT_LINK = "/novels/opening-chat";
export const SHORT_STORY_CREATE_LINK = featureFlags.creationStudioEnabled
  ? "/create?form=short_story"
  : null;
export const MANUAL_CREATE_LINK = "/novels/create";

export type HomeNovelItem = NovelListResponse["items"][number];
export type HomeTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface HomeMetric {
  id: string;
  title: string;
  value: string | number;
  hint: string;
  tone: HomeTone;
}

export interface HomeAttentionItem {
  id: string;
  title: string;
  description: string;
  tone: HomeTone;
  to?: string;
  actionLabel?: string;
}

export interface HomeAssetHealthItem {
  id: string;
  title: string;
  value: string;
  description: string;
  tone: HomeTone;
}

export interface HomeNextAction {
  kind: "novel" | "starter";
  eyebrow: string;
  title: string;
  description: string;
  reason: string;
  tone: HomeTone;
}

export function getHomeNovelTask(novel: HomeNovelItem) {
  if (isHomeV2Novel(novel)) return null;
  return novel.narrativeForm === "short_story"
    ? novel.latestCreationStudioTask ?? null
    : novel.latestAutoDirectorTask ?? null;
}

export function isHomeV2Novel(novel: HomeNovelItem): boolean {
  return novel.narrativeForm !== "short_story" && (novel.directorVersion === "v2" || !!getDirectorWorkspaceHref(novel));
}

export function getHomeWrittenChapters(novel: HomeNovelItem): number {
  return novel.bookProgress?.writtenChapters ?? (isHomeV2Novel(novel) ? 0 : novel._count.chapters);
}

function isHomeRunning(novel: HomeNovelItem): boolean {
  if (isHomeV2Novel(novel)) return ["queued", "running"].includes(novel.bookProgress?.director?.status ?? "");
  const task = getHomeNovelTask(novel);
  return getNovelWorkflowAttention(task) !== "recovery" && isWorkflowRunningInBackground(task);
}

function isHomeActionRequired(novel: HomeNovelItem): boolean {
  if (isHomeV2Novel(novel)) return ["paused", "waiting_gate", "failed"].includes(novel.bookProgress?.director?.status ?? "");
  const task = getHomeNovelTask(novel);
  return getNovelWorkflowAttention(task) === "recovery" || isWorkflowActionRequired(task);
}

export function getHomeNovelActionHref(novel: HomeNovelItem): string | null {
  if (isHomeV2Novel(novel)) return getDirectorWorkspaceHref(novel);
  const task = getHomeNovelTask(novel);
  if (task && requiresCandidateSelection(task)) return getCandidateSelectionLink(task.id);
  return getNovelWorkspaceHref(novel);
}

function canHomeWrite(novel: HomeNovelItem): boolean {
  if (isHomeV2Novel(novel)) return novel.bookProgress?.director?.status === "completed"
    && (!novel.bookProgress.targetChapters || getHomeWrittenChapters(novel) < novel.bookProgress.targetChapters);
  return novel.narrativeForm === "short_story" ? getHomeNovelTask(novel)?.status === "succeeded"
    : canEnterChapterExecution(getHomeNovelTask(novel));
}

export function formatHomeDate(value: string | undefined): string {
  if (!value) {
    return i18n.t("noDate", {ns: "home"});
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return i18n.t("noDate", {ns: "home"});
  }
  return formatDateTime(date);
}

export function getNovelPriorityScore(novel: HomeNovelItem): number {
  if (isHomeV2Novel(novel)) return isHomeActionRequired(novel) ? 0 : isHomeRunning(novel) ? 3 : canHomeWrite(novel) ? 4 : 6;
  const task = getHomeNovelTask(novel);
  if (getNovelWorkflowAttention(task) === "recovery" || canContinueChapterBatchAutoExecution(task)) {
    return 0;
  }
  if (requiresCandidateSelection(task)) {
    return 1;
  }
  if (canContinueDirector(task)) {
    return 2;
  }
  if (task?.status === "running" || task?.status === "queued") {
    return 3;
  }
  if (canEnterChapterExecution(task)) {
    return 4;
  }
  if (task?.status === "failed" || task?.status === "cancelled") {
    return 5;
  }
  return 6;
}

export function getNovelLeadSummary(novel: HomeNovelItem): string {
  if (isHomeV2Novel(novel)) return i18n.t("directorLead", {ns: "home"});
  const workflowDescription = getWorkflowDescription(getHomeNovelTask(novel));
  if (workflowDescription) {
    return workflowDescription;
  }
  if (novel.description?.trim()) {
    return novel.description.trim();
  }
  if (novel.world?.name) {
    return i18n.t("worldAttached", {ns: "home", name: novel.world.name});
  }
  return i18n.t("noDescription", {ns: "home"});
}

export function selectPrimaryNovel(novels: HomeNovelItem[]): HomeNovelItem | null {
  if (novels.length === 0) {
    return null;
  }
  return novels.reduce<HomeNovelItem | null>((selected, current) => {
    if (!selected) {
      return current;
    }
    const selectedPriority = getNovelPriorityScore(selected);
    const currentPriority = getNovelPriorityScore(current);
    return currentPriority < selectedPriority ? current : selected;
  }, null);
}

export function buildHomeNextAction(primaryNovel: HomeNovelItem | null): HomeNextAction {
  if (!primaryNovel) {
    return {
      kind: "starter",
      eyebrow: i18n.t("firstNovel", {ns: "home"}),
      title: i18n.t("chooseApproach", {ns: "home"}),
      description: i18n.t("approachDescription", {ns: "home"}),
      reason: i18n.t("approachReason", {ns: "home"}),
      tone: "info",
    };
  }

  const task = getHomeNovelTask(primaryNovel);
  if (isHomeV2Novel(primaryNovel)) {
    const status = primaryNovel.bookProgress?.director?.status;
    const action = status === "waiting_gate" ? i18n.t("confirmStage", {ns: "home"}) : isHomeActionRequired(primaryNovel) || status === "cancelled"
      ? i18n.t("inspectInterruption", {ns: "home"}) : isHomeRunning(primaryNovel) ? i18n.t("viewProgress", {ns: "home"})
      : primaryNovel.bookProgress?.targetChapters && getHomeWrittenChapters(primaryNovel) >= primaryNovel.bookProgress.targetChapters
        ? i18n.t("inspectProse", {ns: "home"}) : i18n.t("continueNovel", {ns: "home"});
    return {kind: "novel", eyebrow: i18n.t("nextStep", {ns: "home"}), title: action, description: getNovelLeadSummary(primaryNovel),
      reason: i18n.t("directorReason", {ns: "home"}),
      tone: isHomeActionRequired(primaryNovel) ? "warning" : "info"};
  }
  if (primaryNovel.narrativeForm === "short_story") {
    return {
      kind: "novel",
      eyebrow: task?.status === "succeeded" ? i18n.t("completeStory", {ns: "home"}) : i18n.t("creationInProgress", {ns: "home"}),
      title: task?.status === "succeeded" ? i18n.t("refineStory", {ns: "home"}) : i18n.t("manuscriptProgress", {ns: "home"}),
      description: getNovelLeadSummary(primaryNovel),
      reason: task?.status === "succeeded"
        ? i18n.t("storyCompletedHint", {ns: "home"})
        : i18n.t("storyRunningHint", {ns: "home"}),
      tone: task?.status === "succeeded" ? "success" : "info",
    };
  }
  if (getNovelWorkflowAttention(task) === "recovery" || canContinueChapterBatchAutoExecution(task)) {
    return {
      kind: "novel",
      eyebrow: i18n.t("nextStep", {ns: "home"}),
      title: i18n.t("resumeChapters", {ns: "home"}),
      description: getNovelLeadSummary(primaryNovel),
      reason: i18n.t("resumeReason", {ns: "home"}),
      tone: "danger",
    };
  }
  if (requiresCandidateSelection(task)) {
    return {
      kind: "novel",
      eyebrow: i18n.t("nextStep", {ns: "home"}),
      title: i18n.t("confirmDirection", {ns: "home"}),
      description: getNovelLeadSummary(primaryNovel),
      reason: i18n.t("confirmDirectionReason", {ns: "home"}),
      tone: "warning",
    };
  }
  if (canContinueDirector(task)) {
    return {
      kind: "novel",
      eyebrow: i18n.t("nextStep", {ns: "home"}),
      title: i18n.t("continuePreparation", {ns: "home"}),
      description: getNovelLeadSummary(primaryNovel),
      reason: i18n.t("continuePreparationReason", {ns: "home"}),
      tone: "warning",
    };
  }
  if (task?.status === "running" || task?.status === "queued") {
    return {
      kind: "novel",
      eyebrow: i18n.t("aiWriting", {ns: "home"}),
      title: i18n.t("viewProgress", {ns: "home"}),
      description: getNovelLeadSummary(primaryNovel),
      reason: i18n.t("runningReason", {ns: "home"}),
      tone: "info",
    };
  }
  if (canEnterChapterExecution(task)) {
    return {
      kind: "novel",
      eyebrow: i18n.t("nextStep", {ns: "home"}),
      title: i18n.t("startChapters", {ns: "home"}),
      description: getNovelLeadSummary(primaryNovel),
      reason: i18n.t("readyReason", {ns: "home"}),
      tone: "success",
    };
  }
  if (task?.status === "failed" || task?.status === "cancelled") {
    return {
      kind: "novel",
      eyebrow: i18n.t("actionRequired", {ns: "home"}),
      title: i18n.t("handleInterruption", {ns: "home"}),
      description: getNovelLeadSummary(primaryNovel),
      reason: i18n.t("interruptionReason", {ns: "home"}),
      tone: "danger",
    };
  }
  return {
    kind: "novel",
    eyebrow: i18n.t("nextStep", {ns: "home"}),
    title: i18n.t("refineNovel", {ns: "home"}),
    description: getNovelLeadSummary(primaryNovel),
    reason: i18n.t("refineReason", {ns: "home"}),
    tone: "neutral",
  };
}

export function buildHomeMetrics(input: {
  novels: HomeNovelItem[];
  taskOverview?: TaskOverviewSummary | null;
}): HomeMetric[] {
  const liveWorkflowCount = input.novels.filter((novel) => (
    isHomeRunning(novel)
  )).length;
  const actionRequiredCount = input.novels.filter((novel) => (
    isHomeActionRequired(novel)
  )).length;
  const readyForExecutionCount = input.novels.filter((novel) => (
    canHomeWrite(novel)
  )).length;
  const totalChapterCount = input.novels.reduce((sum, novel) => sum + getHomeWrittenChapters(novel), 0);

  return [
    {
      id: "running",
      title: i18n.t("writing", {ns: "home"}),
      value: liveWorkflowCount,
      hint: i18n.t("runningHint", {ns: "home"}),
      tone: "info",
    },
    {
      id: "attention",
      title: i18n.t("awaitingConfirmation", {ns: "home"}),
      value: actionRequiredCount,
      hint: i18n.t("awaitingConfirmationHint", {ns: "home"}),
      tone: actionRequiredCount > 0 ? "warning" : "success",
    },
    {
      id: "chapter-ready",
      title: i18n.t("readyToWrite", {ns: "home"}),
      value: readyForExecutionCount,
      hint: i18n.t("readyToWriteHint", {ns: "home"}),
      tone: readyForExecutionCount > 0 ? "success" : "neutral",
    },
    {
      id: "chapters",
      title: i18n.t("writtenProse", {ns: "home"}),
      value: totalChapterCount,
      hint: i18n.t("writtenHint", {ns: "home"}),
      tone: totalChapterCount > 0 ? "info" : "neutral",
    },
  ];
}

export function buildHomeAttentionItems(
  novels: HomeNovelItem[],
  primaryNovelId?: string,
): HomeAttentionItem[] {
  return novels.filter((novel) => novel.id !== primaryNovelId && isHomeActionRequired(novel)).map((novel) => {
    const task = getHomeNovelTask(novel);
    const status = isHomeV2Novel(novel) ? novel.bookProgress?.director?.status : task?.status;
    const to = getHomeNovelActionHref(novel);
    const description = status === "waiting_gate" || getNovelWorkflowAttention(task) === "confirmation"
      ? i18n.t("stageConfirmation", {ns: "home"})
      : status === "failed" ? i18n.t("interruptedHint", {ns: "home"})
        : status === "cancelled" ? i18n.t("cancelledHint", {ns: "home"}) : i18n.t("pausedHint", {ns: "home"});
    return {
      id: novel.id,
      title: novel.title,
      description: to ? description : i18n.t("missingEntry", {ns: "home", description}),
      tone: status === "failed" ? "danger" : "warning",
      to: to ?? undefined,
      actionLabel: isHomeV2Novel(novel) ? i18n.t("openDirector", {ns: "home"}) : i18n.t("openWork", {ns: "home"}),
    };
  });
}

export function buildHomeAssetHealthItems(novels: HomeNovelItem[]): HomeAssetHealthItem[] {
  const totalNovels = novels.length;
  const worldBoundCount = novels.filter((novel) => Boolean(novel.world?.id || novel.worldId)).length;
  const totalCharacters = novels.reduce((sum, novel) => sum + novel._count.characters, 0);
  const totalChapters = novels.reduce((sum, novel) => sum + getHomeWrittenChapters(novel), 0);
  const resourceScores = novels
    .map((novel) => novel.resourceReadyScore)
    .filter((score): score is number => typeof score === "number" && Number.isFinite(score));
  const averageResourceScore = resourceScores.length > 0
    ? Math.round(resourceScores.reduce((sum, score) => sum + score, 0) / resourceScores.length)
    : null;

  return [
    {
      id: "world",
      title: i18n.t("worldCoverage", {ns: "home"}),
      value: totalNovels > 0 ? `${worldBoundCount}/${totalNovels}` : "0",
      description: totalNovels > 0
        ? i18n.t("worldCoverageHint", {ns: "home"})
        : i18n.t("worldCoverageEmpty", {ns: "home"}),
      tone: totalNovels === 0 ? "neutral" : worldBoundCount === totalNovels ? "success" : "warning",
    },
    {
      id: "characters",
      title: i18n.t("characterAssets", {ns: "home"}),
      value: String(totalCharacters),
      description: i18n.t("characterAssetsHint", {ns: "home"}),
      tone: totalCharacters > 0 ? "success" : "warning",
    },
    {
      id: "chapters",
      title: i18n.t("chapterAssets", {ns: "home"}),
      value: String(totalChapters),
      description: i18n.t("chapterAssetsHint", {ns: "home"}),
      tone: totalChapters > 0 ? "info" : "neutral",
    },
    {
      id: "readiness",
      title: i18n.t("readiness", {ns: "home"}),
      value: averageResourceScore == null ? "--" : `${averageResourceScore}`,
      description: i18n.t("readinessHint", {ns: "home"}),
      tone: averageResourceScore == null
        ? "neutral"
        : averageResourceScore >= 80
          ? "success"
          : averageResourceScore >= 50
            ? "warning"
            : "danger",
    },
  ];
}
