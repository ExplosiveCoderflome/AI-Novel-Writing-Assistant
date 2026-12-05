import type { UiMessage } from "@ai-novel/shared/types/api";
import type { Prisma } from "@prisma/client";
import type { FirstNovelMilestoneKey, FirstNovelOnboardingProjection } from "@ai-novel/shared/types/onboarding";
import type { NovelWorkflowCheckpoint, NovelWorkflowStage } from "@ai-novel/shared/types/novelWorkflow";
import { prisma } from "../../../../db/prisma";
import { directorSourceRoute } from "../../../novel/director-routing";
import { readNovelBookDirector } from "../../../../services/novel/catalog";
import {
  buildCreationStudioResumeTarget, buildNovelCreateResumeTarget, buildShortStoryResumeTarget,
  NOVEL_WORKFLOW_STAGE_LABELS, parseResumeTarget, resumeTargetToRoute,
} from "../../../../services/novel/workflow/novelWorkflow.shared";

const novelSelect = {
  id: true, title: true, narrativeForm: true, creationExperience: true, updatedAt: true,
  directorVersion: true, directorEpoch: true, manuscriptProject: { select: { id: true } },
} satisfies Prisma.NovelSelect;
type Novel = Prisma.NovelGetPayload<{ select: typeof novelSelect }>;

const taskSelect = {
  id: true, novelId: true, lane: true, updatedAt: true, status: true, pendingManualRecovery: true,
  directorVersion: true, directorEpoch: true, checkpointType: true, checkpointSummary: true,
  currentStage: true, currentItemLabel: true, resumeTargetJson: true, lastError: true,
} satisfies Prisma.NovelWorkflowTaskSelect;
type Task = Prisma.NovelWorkflowTaskGetPayload<{ select: typeof taskSelect }>;

export interface Recommendation {
  currentMilestone: Exclude<FirstNovelMilestoneKey, "production_choice">;
  headline: string;
  headlineUiMessage?: UiMessage;
  description: string;
  descriptionUiMessage?: UiMessage;
  reason: string;
  reasonUiMessage?: UiMessage;
  primaryAction: FirstNovelOnboardingProjection["primaryAction"];
  attention?: boolean;
  refreshWhileRunning?: boolean;
}

export function navigate(label: string, route: string, labelUiMessage?: UiMessage): Recommendation["primaryAction"] {
  return { label, labelUiMessage, route, kind: "navigate" };
}

function taskProjection(task: Task): FirstNovelOnboardingProjection["directorTask"] {
  return {
    id: task.id,
    status: task.status,
    checkpointType: task.checkpointType as NovelWorkflowCheckpoint | null,
    currentStage: task.currentStage,
    currentItemLabel: task.currentItemLabel,
    lastError: task.lastError,
  };
}

export async function readCurrentWork() {
  const [opening, latestBook] = await Promise.all([
    prisma.novelWorkflowTask.findFirst({
      where: { lane: { in: ["auto_director", "creation_studio"] } },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: {
        ...taskSelect,
        novel: { select: novelSelect },
        creationStudioConfirmation: { select: { status: true, productionTaskId: true, updatedAt: true, novel: { select: novelSelect } } },
      },
    }),
    prisma.novel.findFirst({
      where: { NOT: { id: { startsWith: "demo-sample-novel-" } } },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: novelSelect,
    }),
  ]);
  const confirmation = opening?.creationStudioConfirmation;
  const incompleteHandoff = confirmation && !opening?.novelId && !confirmation.productionTaskId;
  const openingBook = opening?.novel ?? (confirmation?.productionTaskId ? confirmation.novel : null);
  const openingUpdated = opening && confirmation && confirmation.updatedAt > opening.updatedAt ? confirmation.updatedAt : opening?.updatedAt;
  const reservedBook = incompleteHandoff && confirmation.novel?.id === latestBook?.id;
  const focusLatestBook = latestBook && !reservedBook && (!openingUpdated || latestBook.updatedAt > openingUpdated);
  const novel = focusLatestBook ? latestBook : openingBook ?? null;
  if (!novel) {
    if (!opening) return null;
    const target = opening.lane === "creation_studio"
      ? buildCreationStudioResumeTarget(opening.id) : buildNovelCreateResumeTarget(opening.id, "director");
    const route = resumeTargetToRoute(target);
    const recommendation = workflowRecommendation(opening, null, route);
    if (incompleteHandoff && !opening.pendingManualRecovery && (opening.status === "waiting_approval" || opening.status === "running")) {
      const failed = confirmation.status === "failed";
      recommendation.headline = failed ? "创作方向确认失败" : "正在确认创作方向";
      recommendation.headlineUiMessage = failed ? {"key":"onboarding:guideConfirmationFailed","fallback":"创作方向确认失败"} : {"key":"onboarding:guideConfirmationRunning","fallback":"正在确认创作方向"};
      recommendation.description = failed ? "回到这次创作，查看原因并重新确认方向。" : "确认完成后即可打开作品查看进度。";
      recommendation.descriptionUiMessage = failed ? {"key":"onboarding:guideConfirmationFailureHelp","fallback":"回到这次创作，查看原因并重新确认方向。"} : {"key":"onboarding:guideConfirmationProgressHelp","fallback":"确认完成后即可打开作品查看进度。"};
      recommendation.primaryAction = navigate(failed ? "返回这次创作" : "查看确认进度", route, failed ? {"key":"onboarding:guideReturnToWork","fallback":"返回这次创作"} : {"key":"onboarding:guideViewConfirmation","fallback":"查看确认进度"});
      recommendation.attention = failed;
      recommendation.refreshWhileRunning = !failed;
    }
    return { novel: null, directorTask: taskProjection(opening), recommendation };
  }

  const related = openingBook?.id === novel.id ? opening : null;
  const saved = parseResumeTarget(related?.resumeTargetJson);
  const shortStory = novel.narrativeForm === "short_story";
  const director = !shortStory && !novel.manuscriptProject ? await readNovelBookDirector(novel) : null;
  if (!novel.manuscriptProject && !shortStory && (novel.directorVersion === "v2" || director)) {
    const route = saved?.novelId === novel.id && saved.route === "/lab/director/:novelId"
      ? resumeTargetToRoute(saved) : directorSourceRoute(novel.id, "v2");
    return { novel, directorTask: null, recommendation: v2Recommendation(director, route) };
  }

  const lane = shortStory ? "creation_studio" : "auto_director";
  const owned = related?.lane === lane && related.novelId === novel.id && (shortStory
    || (related.directorVersion !== "v2" && (related.directorEpoch ?? 0) === novel.directorEpoch));
  const task = novel.manuscriptProject ? null : owned ? related : await prisma.novelWorkflowTask.findFirst({
    where: {
      novelId: novel.id, lane,
      ...(!shortStory && {
        AND: [
          { OR: [{ directorVersion: null }, { directorVersion: "v1" }] },
          { OR: [{ directorEpoch: novel.directorEpoch }, ...(novel.directorEpoch === 0 ? [{ directorEpoch: null }] : [])] },
        ],
      }),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }], select: taskSelect,
  });
  const target = parseResumeTarget(task?.resumeTargetJson);
  const root = `/novels/${encodeURIComponent(novel.id)}`;
  let route = novel.creationExperience === "simple" ? `${root}/simple` : directorSourceRoute(novel.id, "v1");
  if (novel.manuscriptProject) route = `${root}/revision`;
  else if (shortStory) route = resumeTargetToRoute(buildShortStoryResumeTarget(novel.id));
  else if (target?.novelId === novel.id && (target.route === "/novels/:id/edit" || target.route === "/novels/:id/simple")) {
    route = resumeTargetToRoute(target);
  }
  return { novel, directorTask: task ? taskProjection(task) : null, recommendation: workflowRecommendation(task, novel, route) };
}

function v2Recommendation(director: Awaited<ReturnType<typeof readNovelBookDirector>>, route: string): Recommendation {
  const status = director?.status;
  const drafting = director?.cursorStepId === "chapter_batch";
  const guidance: Recommendation = {
    currentMilestone: drafting || status === "completed" ? "first_chapter" : "preparation",
    headline: "到导演台继续这本书", headlineUiMessage: {"key":"onboarding:guideContinueDirector","fallback":"到导演台继续这本书"},
    description: "打开作品查看已保存的规划，并选择下一步创作范围。", descriptionUiMessage: {"key":"onboarding:guideContinueDirectorDescription","fallback":"打开作品查看已保存的规划，并选择下一步创作范围。"},
    reason: "导演台保留这本书的设定、规划和正文。", reasonUiMessage: {"key":"onboarding:guideContinueDirectorReason","fallback":"导演台保留这本书的设定、规划和正文。"},
    primaryAction: navigate("打开本书导演台", route, {"key":"onboarding:guideOpenDirector","fallback":"打开本书导演台"}),
  };
  if (status === "waiting_gate") {
    return { ...guidance, headline: "有一份创作结果等你确认", headlineUiMessage: {"key":"onboarding:guideAwaitingConfirmation","fallback":"有一份创作结果等你确认"}, description: "到导演台查看这一步的内容，确认后再继续。", descriptionUiMessage: {"key":"onboarding:guideAwaitingConfirmationDescription","fallback":"到导演台查看这一步的内容，确认后再继续。"}, primaryAction: navigate("查看并确认", route, {"key":"onboarding:guideReviewAndConfirm","fallback":"查看并确认"}), attention: true };
  }
  if (status === "failed" || status === "paused" || status === "cancelled") {
    const headline = status === "failed" ? "本次创作遇到问题" : status === "paused" ? "本书创作已暂停" : "本次创作已取消";
    return { ...guidance, headline, headlineUiMessage: {key: `onboarding:${status === "failed" ? "guideWorkFailed" : status === "paused" ? "guideBookPaused" : "guideWorkCancelled"}`, fallback: headline}, description: "到导演台查看停止位置和可用操作，已保存的内容可以继续查看。", descriptionUiMessage: {"key":"onboarding:guideDirectorStoppedDescription","fallback":"到导演台查看停止位置和可用操作，已保存的内容可以继续查看。"}, primaryAction: navigate("查看本书进度", route, {"key":"onboarding:guideViewBookProgress","fallback":"查看本书进度"}), attention: true };
  }
  if (status === "queued" || status === "running") {
    return { ...guidance, headline: status === "queued" ? "本书的创作任务正在排队" : drafting ? "AI 正在写正文" : "AI 正在准备开书内容", headlineUiMessage: status === "queued" ? {"key":"onboarding:guideBookQueued","fallback":"本书的创作任务正在排队"} : drafting ? {"key":"onboarding:guideWritingProse","fallback":"AI 正在写正文"} : {"key":"onboarding:guidePreparingOpening","fallback":"AI 正在准备开书内容"},
      description: "可以到导演台查看当前步骤和已保存的结果。", descriptionUiMessage: {"key":"onboarding:guideDirectorProgressDescription","fallback":"可以到导演台查看当前步骤和已保存的结果。"}, refreshWhileRunning: true };
  }
  return guidance;
}

function workflowRecommendation(task: Task | null, novel: Novel | null, route: string): Recommendation {
  const shortStory = novel?.narrativeForm === "short_story";
  const stages: NovelWorkflowStage[] = ["chapter_execution", "quality_repair", "short_story_draft", "short_story_review"];
  const drafting = !task || task.checkpointType === "chapter_batch_ready"
    || stages.some(stage => task.currentStage === stage || task.currentStage === NOVEL_WORKFLOW_STAGE_LABELS[stage]);
  const guidance: Recommendation = {
    currentMilestone: !novel ? "idea_direction" : drafting ? "first_chapter" : "preparation",
    headline: !novel ? "查看你的创作方向" : shortStory ? "继续完成这篇故事" : "继续完成第一章", headlineUiMessage: !novel ? {"key":"onboarding:guideViewDirection","fallback":"查看你的创作方向"} : shortStory ? {"key":"onboarding:guideFinishShortStory","fallback":"继续完成这篇故事"} : {"key":"onboarding:guideFinishFirstChapter","fallback":"继续完成第一章"},
    description: !novel ? "打开这次创作，查看灵感和候选方向。" : "打开作品，查看已保存的内容和下一步。", descriptionUiMessage: !novel ? {"key":"onboarding:guideViewIdeaDescription","fallback":"打开这次创作，查看灵感和候选方向。"} : {"key":"onboarding:guideOpenWorkDescription","fallback":"打开作品，查看已保存的内容和下一步。"},
    reason: !novel ? "确认方向后，AI 才会按你的选择准备作品。" : "回到同一部作品可以接着已有内容创作。", reasonUiMessage: !novel ? {"key":"onboarding:guideConfirmDirectionReason","fallback":"确认方向后，AI 才会按你的选择准备作品。"} : {"key":"onboarding:guideContinueSameWorkReason","fallback":"回到同一部作品可以接着已有内容创作。"},
    primaryAction: navigate(!novel ? "查看创作方向" : "打开作品", route, !novel ? {"key":"onboarding:guideViewDirectionAction","fallback":"查看创作方向"} : {"key":"onboarding:guideOpenWork","fallback":"打开作品"}),
  };
  if (!task) return guidance;
  if (task.status === "failed" || task.status === "cancelled" || task.pendingManualRecovery) {
    const headline = task.status === "failed" ? (novel ? "本次创作遇到问题" : "创作方向生成失败")
      : task.status === "cancelled" ? "本次创作已取消" : "本次创作已暂停";
    return { ...guidance, attention: true, headline, headlineUiMessage: {key: `onboarding:${task.status === "failed" ? novel ? "guideWorkFailed" : "guideDirectionFailed" : task.status === "cancelled" ? "guideWorkCancelled" : "guideWorkPaused"}`, fallback: headline}, description: task.lastError || "打开这次创作，查看停止位置和可用操作。", descriptionUiMessage: task.lastError ? undefined : {"key":"onboarding:guideWorkStoppedDescription","fallback":"打开这次创作，查看停止位置和可用操作。"},
      primaryAction: { kind: "resume", label: "查看原因和下一步", labelUiMessage: {"key":"onboarding:guideViewReasonNextStep","fallback":"查看原因和下一步"}, route } };
  }
  if (task.checkpointType === "production_experience_required") {
    return { ...guidance, currentMilestone: "preparation", headline: "选择这本书的正文创作方式", headlineUiMessage: {"key":"onboarding:guideChooseWritingMode","fallback":"选择这本书的正文创作方式"}, description: "开书内容已备好，可以选择自动续写或进入工作台。", descriptionUiMessage: {"key":"onboarding:guideChooseWritingModeDescription","fallback":"开书内容已备好，可以选择自动续写或进入工作台。"},
      primaryAction: navigate("选择创作方式", route, {"key":"onboarding:guideChooseWritingModeAction","fallback":"选择创作方式"}) };
  }
  if (task.status === "waiting_approval" || task.checkpointType === "candidate_selection_required") {
    return { ...guidance, attention: true, headline: novel ? "有一项创作决定等你确认" : "选择你想写的故事方向", headlineUiMessage: novel ? {"key":"onboarding:guideDecisionAwaiting","fallback":"有一项创作决定等你确认"} : {"key":"onboarding:guideChooseDirection","fallback":"选择你想写的故事方向"},
      description: task.checkpointSummary || task.currentItemLabel || "打开这次创作查看选项并确认。", descriptionUiMessage: task.checkpointSummary || task.currentItemLabel ? undefined : {"key":"onboarding:guideReviewOptions","fallback":"打开这次创作查看选项并确认。"}, primaryAction: navigate(novel ? "查看并确认" : "选择故事方向", route, novel ? {"key":"onboarding:guideReviewAndConfirm","fallback":"查看并确认"} : {"key":"onboarding:guideChooseDirectionAction","fallback":"选择故事方向"}) };
  }
  if (task.status === "queued" || task.status === "running") {
    return { ...guidance, headline: task.status === "queued" ? "这次创作正在排队" : !novel ? "AI 正在准备创作方向"
      : drafting ? shortStory ? "AI 正在完成短篇成稿" : "AI 正在写正文" : "AI 正在准备故事规划", headlineUiMessage: task.status === "queued" ? {"key":"onboarding:guideWorkQueued","fallback":"这次创作正在排队"} : !novel ? {"key":"onboarding:guidePreparingDirections","fallback":"AI 正在准备创作方向"} : drafting ? shortStory ? {"key":"onboarding:guideWritingShortStory","fallback":"AI 正在完成短篇成稿"} : {"key":"onboarding:guideWritingProse","fallback":"AI 正在写正文"} : {"key":"onboarding:guidePreparingPlans","fallback":"AI 正在准备故事规划"},
      description: task.currentItemLabel || guidance.description, descriptionUiMessage: task.currentItemLabel ? undefined : guidance.descriptionUiMessage, refreshWhileRunning: true };
  }
  return guidance;
}
