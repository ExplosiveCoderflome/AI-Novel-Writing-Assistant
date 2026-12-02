import type {DirectorTaskSnapshot} from "@ai-novel/shared/types/directorRuntime";
import type {DirectorAutoExecutionPlan,DirectorTakeoverReadinessResponse} from "@ai-novel/shared/types/novelDirector";
import type {TakeoverChapterTargetViewModel,TakeoverContinuousTargetViewModel} from "../types.ts";
import {normalizePositiveOrder,maxNormalizedOrder} from "../domain/policy.ts";
import {takeoverMessage} from "./text.ts";

export function buildTakeoverChapterTarget(
  readiness: DirectorTakeoverReadinessResponse | null,
  taskSnapshot?: DirectorTaskSnapshot | null,
  selectedOrder?: number | null,
): TakeoverChapterTargetViewModel | null {
  const progress = taskSnapshot?.chapterProgress
    ?? taskSnapshot?.projection?.chapterExecutionProgress
    ?? null;
  const snapshot = readiness?.snapshot ?? null;
  const writtenChapterCount = maxNormalizedOrder([
    progress?.draftedChapterCount,
    progress?.completedChapters,
    snapshot?.generatedChapterCount,
  ]);
  const startOrder = maxNormalizedOrder([
    progress?.currentChapterOrder
      ?? null,
    progress?.activeChapterOrder
      ?? null,
    readiness?.executableRange?.nextChapterOrder
      ?? null,
    writtenChapterCount ? writtenChapterCount + 1 : null,
    snapshot?.approvedChapterCount ? snapshot.approvedChapterCount + 1 : null,
  ]);
  const totalChapters = maxNormalizedOrder([
    progress?.totalChapters
      ?? null,
    snapshot?.plannedChapterCount
      ?? null,
    readiness?.executableRange?.endOrder
      ?? null,
    snapshot?.chapterCount
      ?? null,
    snapshot?.firstVolumeChapterCount
      ?? null,
  ]);
  if (!startOrder || !totalChapters || startOrder > totalChapters) {
    return null;
  }
  const normalizedSelected = normalizePositiveOrder(selectedOrder ?? null);
  const selected = normalizedSelected
    ? Math.min(Math.max(normalizedSelected, startOrder), totalChapters)
    : startOrder;
  const plan: DirectorAutoExecutionPlan = {
    mode: "chapter_range",
    startOrder,
    endOrder: selected,
    autoReview: true,
    autoRepair: true,
  };
  return {
    startOrder,
    maxOrder: totalChapters,
    selectedOrder: selected,
    plan,
    actionLabel: `推进至第 ${selected} 章`,
    summary: selected === startOrder
      ? `从第 ${startOrder} 章继续推进。`
      : `从第 ${startOrder} 章开始，连续推进到第 ${selected} 章。`,
    uiMessages: {
      actionLabel: takeoverMessage("advanceToChapter", `推进至第 ${selected} 章`, {chapter:selected}),
      summary: selected === startOrder
        ? takeoverMessage("resumeChapter", `从第 ${startOrder} 章继续推进。`, {chapter:startOrder})
        : takeoverMessage("advanceRange", `从第 ${startOrder} 章开始，连续推进到第 ${selected} 章。`, {start:startOrder,end:selected}),
    },
  };
}

export function buildTakeoverContinuousTarget(
  readiness: DirectorTakeoverReadinessResponse | null,
  taskSnapshot?: DirectorTaskSnapshot | null,
  selectedOrder?: number | null,
): TakeoverContinuousTargetViewModel | null {
  const currentWindow = readiness
    ? buildTakeoverChapterTarget({
      ...readiness,
      snapshot: { ...readiness.snapshot, plannedChapterCount: null },
    }, taskSnapshot)
    : null;
  const targetOrder = normalizePositiveOrder(readiness?.snapshot.plannedChapterCount ?? null);
  if (!currentWindow || !targetOrder || targetOrder <= currentWindow.maxOrder) {
    return null;
  }
  const normalizedSelected = normalizePositiveOrder(selectedOrder ?? null);
  const resolvedSelected = normalizedSelected
    ? Math.min(Math.max(normalizedSelected, currentWindow.startOrder), targetOrder)
    : targetOrder;
  return {
    startOrder: currentWindow.startOrder,
    currentWindowEndOrder: currentWindow.maxOrder,
    targetOrder,
    selectedOrder: resolvedSelected,
    actionLabel: resolvedSelected === targetOrder ? `持续推进至第 ${targetOrder} 章` : `推进至第 ${resolvedSelected} 章`,
    summary: resolvedSelected === targetOrder
      ? `先推进第 ${currentWindow.startOrder}-${currentWindow.maxOrder} 章；接近范围末尾时，AI 会补后续卷骨架和近期拆章，不会预先生成远期章节任务。`
      : `本次只推进第 ${currentWindow.startOrder}-${resolvedSelected} 章；之后仍可从当前进度继续，预计章节数为 ${targetOrder} 章。`,
    uiMessages: {
      actionLabel: resolvedSelected === targetOrder
        ? takeoverMessage("continueThroughTarget", `持续推进至第 ${targetOrder} 章`, {chapter:targetOrder})
        : takeoverMessage("advanceToChapter", `推进至第 ${resolvedSelected} 章`, {chapter:resolvedSelected}),
      summary: resolvedSelected === targetOrder
        ? takeoverMessage("rollingWindow", `先推进第 ${currentWindow.startOrder}-${currentWindow.maxOrder} 章；接近范围末尾时，AI 会补后续卷骨架和近期拆章，不会预先生成远期章节任务。`, {start:currentWindow.startOrder,end:currentWindow.maxOrder})
        : takeoverMessage("limitedWindow", `本次只推进第 ${currentWindow.startOrder}-${resolvedSelected} 章；之后仍可从当前进度继续，预计章节数为 ${targetOrder} 章。`, {start:currentWindow.startOrder,end:resolvedSelected,target:targetOrder}),
    },
  };
}
