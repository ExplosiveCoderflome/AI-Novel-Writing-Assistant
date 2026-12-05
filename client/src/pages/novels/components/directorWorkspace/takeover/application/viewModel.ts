import {i18n as uiI18n} from "@/i18n";
import {takeoverMessage,takeoverRatioMessage,primaryActionMessage,qualityProgressMessages} from "./text.ts";
import {presentDirectorField} from "@/lib/directorPresentation";
import type {
  DirectorTaskSnapshot,
} from "@ai-novel/shared/types/directorRuntime";
import type {
  DirectorAutoExecutionPlan,
  DirectorRunMode,
  DirectorTakeoverEntryReadiness,
  DirectorTakeoverEntryStep,
  DirectorTakeoverPreview,
  DirectorTakeoverReadinessResponse,
  DirectorTakeoverStrategy,
} from "@ai-novel/shared/types/novelDirector";
import type {TakeoverGuidanceViewModel,TakeoverProgressCard,TakeoverProgressInspectionViewModel} from "../types.ts";
import {findTakeoverPreview} from "../domain/policy.ts";
export {isTakeoverEntryStepAllowedForScope,resolveRecommendedTakeoverEntryStep,findTakeoverPreview} from "../domain/policy.ts";
export {buildTakeoverChapterTarget,buildTakeoverContinuousTarget} from "./targets.ts";
export type * from "../types.ts";

const ENTRY_STEP_USER_LABELS: Record<DirectorTakeoverEntryStep, string> = {
  basic: "项目设定",
  story_macro: "故事宏观规划",
  world: "世界观准备",
  character: "角色准备",
  outline: "卷规划",
  structured: "节奏拆章",
  chapter: "章节执行",
  pipeline: "质量修复",
};

const RUN_MODE_ACTION_LABELS: Record<DirectorRunMode, string> = {
  auto_to_ready: "继续推进到可开写",
  auto_to_execution: "按范围继续推进",
  full_book_autopilot: "接管整本书继续推进",
  stage_review: "继续推进",
};

export function buildTakeoverGuidance(
  readiness: DirectorTakeoverReadinessResponse | null,
  entryStep: DirectorTakeoverEntryStep,
  strategy: DirectorTakeoverStrategy,
  runMode: DirectorRunMode,
  taskSnapshot?: DirectorTaskSnapshot | null,
): TakeoverGuidanceViewModel {
  const task = taskSnapshot?.task ?? null;
  const chapterProgress = taskSnapshot?.chapterProgress ?? taskSnapshot?.projection?.chapterExecutionProgress ?? null;
  if (task && (task.status === "queued" || task.status === "running" || task.status === "waiting_approval")) {
    const currentStage = task.currentStage?.trim() || presentDirectorField(taskSnapshot?.displayState,"stageLabel") || "当前任务";
    const currentLabel = task.currentItemLabel?.trim() || presentDirectorField(taskSnapshot?.displayState,"currentAction") || "等待继续";
    const nextChapterOrder = chapterProgress?.currentChapterOrder ?? chapterProgress?.activeChapterOrder ?? null;
    return {
      diagnosis: `当前已有导演任务停在「${currentStage}」。`,
      nextStep: nextChapterOrder
        ? `系统检测到章节执行已推进到第 ${nextChapterOrder} 章附近，建议先回到当前任务继续。`
        : `当前任务状态：${currentLabel}。`,
      protectionNotes: [
        `任务状态：${task.status}`,
        currentLabel,
        "继续当前任务不会新开一条重复接管。",
      ],
      riskLevel: "safe",
      actionLabel: "进入当前任务",

    uiMessages: {
      diagnosis: takeoverMessage("activeTaskAtStage", "当前已有导演任务停在「" + currentStage + "」。", {stage:currentStage}),
      nextStep: nextChapterOrder
        ? takeoverMessage("activeTaskNearChapter", "系统检测到章节执行已推进到第 " + nextChapterOrder + " 章附近，建议先回到当前任务继续。", {chapter:nextChapterOrder})
        : takeoverMessage("currentTaskState", "当前任务状态：" + currentLabel + "。", {state:currentLabel}),
      actionLabel: takeoverMessage("openCurrentTask", "进入当前任务"),
    },
    noteUiMessages: [takeoverMessage("taskStatus", "任务状态：" + task.status, {status:task.status}),undefined,takeoverMessage("resumeWithoutDuplicate", "继续当前任务不会新开一条重复接管。")],
};
  }
  if (!readiness) {
    return {
      diagnosis: "正在读取项目进度，读取完成后会给出推荐接续位置。",
      nextStep: "读取完成后即可继续推进。",
      protectionNotes: ["默认保留已有写作资产。"],
      riskLevel: "safe",
      actionLabel: RUN_MODE_ACTION_LABELS[runMode] ?? "继续推进",

    uiMessages: {
      diagnosis: takeoverMessage("loadingReadiness", "正在读取项目进度，读取完成后会给出推荐接续位置。"),
      nextStep: takeoverMessage("continueAfterLoading", "读取完成后即可继续推进。"),
      actionLabel: takeoverMessage("runMode." + runMode, RUN_MODE_ACTION_LABELS[runMode] ?? "继续推进"),
    },
    noteUiMessages: [takeoverMessage("keepExistingAssets", "默认保留已有写作资产。")],
};
  }
  const preview = findTakeoverPreview(readiness, entryStep, strategy);
  const entryLabel = ENTRY_STEP_USER_LABELS[preview?.effectiveStep ?? entryStep] ?? "推荐位置";
  const hasCharacters = readiness.snapshot.characterCount > 0;
  const hasVolumes = readiness.snapshot.volumeCount > 0;
  const hasChapters = readiness.snapshot.chapterCount > 0;
  const protectionNotes = [
    hasCharacters ? `保留已创建的 ${readiness.snapshot.characterCount} 个角色资产。` : "没有检测到已创建角色，AI 会补齐角色准备。",
    hasVolumes ? "沿用已有卷规划资产，只补后续缺口。" : "没有检测到卷规划，AI 会继续生成卷规划。",
    hasChapters ? `保留已有 ${readiness.snapshot.chapterCount} 章正文或章节资产。` : "没有检测到已生成正文。",
  ];
  const riskLevel = strategy === "restart_current_step" ? "caution" : "safe";
  return {
    diagnosis: `系统检测到项目可以从「${entryLabel}」接上。`,
    nextStep: preview?.summary ?? `AI 会从「${entryLabel}」继续推进。`,
    protectionNotes,
    riskLevel,
    actionLabel: buildPrimaryActionLabel({
      fallback: RUN_MODE_ACTION_LABELS[runMode] ?? "继续推进",
      taskSnapshot,
      readiness,
    }),

    entryStepUiMessage: takeoverMessage("entry." + (preview?.effectiveStep ?? entryStep), entryLabel),
    uiMessages: {
      diagnosis: takeoverMessage("continueAtStep", "系统检测到项目可以从「" + entryLabel + "」接上。", {step:entryLabel}),
      nextStep: preview?.summary == null ? takeoverMessage("aiContinuesAtStep", "AI 会从「" + entryLabel + "」继续推进。", {step:entryLabel}) : undefined,
      actionLabel: primaryActionMessage({fallback:RUN_MODE_ACTION_LABELS[runMode] ?? "继续推进",runMode,taskSnapshot,readiness}),
    },
    noteUiMessages: [
      hasCharacters ? takeoverMessage("keepCharacterAssets", "保留已创建的 " + readiness.snapshot.characterCount + " 个角色资产。", {count:readiness.snapshot.characterCount}) : takeoverMessage("prepareCharacters", "没有检测到已创建角色，AI 会补齐角色准备。"),
      hasVolumes ? takeoverMessage("keepVolumePlans", "沿用已有卷规划资产，只补后续缺口。") : takeoverMessage("prepareVolumes", "没有检测到卷规划，AI 会继续生成卷规划。"),
      hasChapters ? takeoverMessage("keepChapters", "保留已有 " + readiness.snapshot.chapterCount + " 章正文或章节资产。", {count:readiness.snapshot.chapterCount}) : takeoverMessage("noWrittenChapters", "没有检测到已生成正文。"),
    ],
};
}

function formatRatio(done: number, total: number): string {
  if (total <= 0) {
    return done > 0 ? `${done} 项` : "暂无";
  }
  return `${done} / ${total}`;
}

function buildPrimaryActionLabel(input: {
  fallback: string;
  taskSnapshot?: DirectorTaskSnapshot | null;
  readiness?: DirectorTakeoverReadinessResponse | null;
}): string {
  const progress = input.taskSnapshot?.chapterProgress
    ?? input.taskSnapshot?.projection?.chapterExecutionProgress
    ?? null;
  if (progress?.currentChapterOrder) {
    return `继续写第 ${progress.currentChapterOrder} 章`;
  }
  const drafted = progress?.draftedChapterCount ?? input.readiness?.snapshot.generatedChapterCount ?? 0;
  const approved = progress?.approvedChapterCount ?? input.readiness?.snapshot.approvedChapterCount ?? 0;
  if (drafted > approved) {
    return "处理待确认章节";
  }
  if ((input.readiness?.snapshot.chapterCount ?? 0) > 0) {
    return "继续章节执行";
  }
  return input.fallback;
}

export function buildTakeoverProgressInspection(
  readiness: DirectorTakeoverReadinessResponse | null,
  taskSnapshot?: DirectorTaskSnapshot | null,
): TakeoverProgressInspectionViewModel {
  const factSummary = taskSnapshot?.factSummary ?? taskSnapshot?.projection?.factSummary ?? null;
  const outline = factSummary?.outlineFacts ?? null;
  const chapterFacts = factSummary?.chapterExecutionFacts ?? null;
  const repairFacts = factSummary?.repairFacts ?? null;
  const chapterProgress = taskSnapshot?.chapterProgress ?? taskSnapshot?.projection?.chapterExecutionProgress ?? null;
  const snapshot = readiness?.snapshot ?? null;
  const volumeRanges = snapshot?.volumeChapterRanges ?? [];
  const syncedChapterCount = outline?.syncedChapterCount ?? snapshot?.chapterCount ?? 0;
  const plannedChapterCount = outline?.plannedChapterCount ?? snapshot?.chapterCount ?? chapterProgress?.totalChapters ?? 0;
  const selectedChapterCount = outline?.selectedChapterCount ?? readiness?.executableRange?.totalChapterCount ?? 0;
  const detailDone = outline?.completedDetailSteps ?? snapshot?.firstVolumePreparedChapterCount ?? 0;
  const detailTotal = outline?.totalDetailSteps ?? selectedChapterCount;
  const drafted = chapterProgress?.draftedChapterCount ?? chapterFacts?.draftedChapterCount ?? snapshot?.generatedChapterCount ?? 0;
  const approved = chapterProgress?.approvedChapterCount ?? chapterFacts?.approvedChapterCount ?? snapshot?.approvedChapterCount ?? 0;
  const reviewed = chapterFacts?.reviewedChapterCount ?? repairFacts?.reviewedChapterCount ?? 0;
  const pendingRepair = chapterProgress?.needsRepairChapters ?? chapterFacts?.needsRepairChapters ?? snapshot?.pendingRepairChapterCount ?? 0;
  const nextChapterOrder = chapterProgress?.currentChapterOrder ?? readiness?.executableRange?.nextChapterOrder ?? null;

  const cards: TakeoverProgressCard[] = [
    {
      title: "卷规划进度",
      status: factSummary?.hasVolumeStrategy || (snapshot?.volumeCount ?? 0) > 0 ? "已具备卷战略" : "待补卷战略",
      detail: snapshot
        ? `${snapshot.volumeCount} 卷；当前卷章节 ${snapshot.firstVolumeChapterCount} 章；已拆范围 ${volumeRanges.map((range) => `第${range.startOrder}-${range.endOrder}章`).join("、") || "暂无"}`
        : "正在读取卷规划。",

      uiMessages: {
        title: takeoverMessage("cards.volumes", "卷规划进度"),
        status: factSummary?.hasVolumeStrategy || (snapshot?.volumeCount ?? 0) > 0 ? takeoverMessage("volumeStrategyReady", "已具备卷战略") : takeoverMessage("volumeStrategyNeeded", "待补卷战略"),
        detail: snapshot ? takeoverMessage("volumeProgress", "{{volumeCount}} 卷；当前卷章节 {{chapterCount}} 章；已拆范围 {{ranges}}", {volumeCount:snapshot.volumeCount,chapterCount:snapshot.firstVolumeChapterCount,ranges:""}) : takeoverMessage("loadingVolumes", "正在读取卷规划。"),
      },
      rangeUiMessages: volumeRanges.map(range => takeoverMessage("chapterRange", "第" + range.startOrder + "-" + range.endOrder + "章", {start:range.startOrder,end:range.endOrder})),
},
    {
      title: "拆章同步进度",
      status: formatRatio(syncedChapterCount, plannedChapterCount),
      detail: selectedChapterCount > 0
        ? `当前可执行范围 ${readiness?.executableRange?.startOrder ?? 1}-${readiness?.executableRange?.endOrder ?? selectedChapterCount} 章。`
        : "尚未检测到可执行章节范围。",

      uiMessages: {
        title: takeoverMessage("cards.chapterSync", "拆章同步进度"),
        status: takeoverRatioMessage(syncedChapterCount,plannedChapterCount),
        detail: selectedChapterCount > 0 ? takeoverMessage("executableRange", "当前可执行范围 {{start}}-{{end}} 章。", {start:readiness?.executableRange?.startOrder ?? 1,end:readiness?.executableRange?.endOrder ?? selectedChapterCount}) : takeoverMessage("noExecutableRange", "尚未检测到可执行章节范围。"),
      },
},
    {
      title: "章节细化进度",
      status: formatRatio(detailDone, detailTotal),
      detail: outline?.chapterDetailReady || detailDone > 0
        ? `已准备 ${detailDone} 个章节任务单 / 执行资源。`
        : "尚未检测到章节细化资源。",

      uiMessages: {
        title: takeoverMessage("cards.details", "章节细化进度"),
        status: takeoverRatioMessage(detailDone,detailTotal),
        detail: outline?.chapterDetailReady || detailDone > 0 ? takeoverMessage("preparedDetails", "已准备 " + detailDone + " 个章节任务单 / 执行资源。", {count:detailDone}) : takeoverMessage("noDetails", "尚未检测到章节细化资源。"),
      },
},
    {
      title: "正文与质量进度",
      status: formatRatio(drafted, chapterProgress?.totalChapters ?? chapterFacts?.totalChapters ?? plannedChapterCount),
      detail: [
        reviewed > 0 ? `已审校 ${reviewed} 章` : "",
        approved > 0 ? `已通过 ${approved} 章` : "",
        pendingRepair > 0 ? `待处理 ${pendingRepair} 章` : "",
        nextChapterOrder ? `下一章第 ${nextChapterOrder} 章` : "",
      ].filter(Boolean).join("；") || "尚未开始正文生产。",

      uiMessages: {
        title: takeoverMessage("cards.writing", "正文与质量进度"),
        status: takeoverRatioMessage(drafted,chapterProgress?.totalChapters ?? chapterFacts?.totalChapters ?? plannedChapterCount),
        detail: takeoverMessage("writingNotStarted", "尚未开始正文生产。"),
      },
      detailUiMessages: qualityProgressMessages(reviewed,approved,pendingRepair,nextChapterOrder),
},
  ];

  return {
    cards,
    summary: taskSnapshot?.task
      ? `当前任务：${taskSnapshot.task.currentStage || presentDirectorField(taskSnapshot.displayState,"stageLabel") || "自动导演"} / ${taskSnapshot.task.currentItemLabel || presentDirectorField(taskSnapshot.displayState,"currentAction") || "等待继续"}`
      : "以下为当前项目已检测到的资产进度。",

    uiMessages: {
      summary: taskSnapshot?.task ? takeoverMessage("taskSummary", "当前任务：{{stage}} / {{action}}", {stage:taskSnapshot.task.currentStage || presentDirectorField(taskSnapshot.displayState,"stageLabel") || "自动导演",action:taskSnapshot.task.currentItemLabel || presentDirectorField(taskSnapshot.displayState,"currentAction") || "等待继续"}) : takeoverMessage("projectAssetSummary", "以下为当前项目已检测到的资产进度。"),
    },
};
}

export function formatTakeoverStartError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || "");
  if (message.includes("章节范围只能从节奏拆章、章节执行或质量修复开始")) {
    return uiI18n.t("presentation.chapterRangeNotReady", {ns: "novelTakeover"});
  }
  if (message.includes("当前已有自动导演任务")) {
    return uiI18n.t("presentation.existingTask", {ns: "novelTakeover"});
  }
  return message || uiI18n.t("presentation.startFailed", {ns: "novelTakeover"});
}
