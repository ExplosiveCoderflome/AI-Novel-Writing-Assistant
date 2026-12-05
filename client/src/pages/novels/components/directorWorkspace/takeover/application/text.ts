import type {UiMessage} from "@ai-novel/shared/types/api";
import type {DirectorTaskSnapshot} from "@ai-novel/shared/types/directorRuntime";
import type {DirectorRunMode,DirectorTakeoverReadinessResponse} from "@ai-novel/shared/types/novelDirector";

export function takeoverMessage(key: string, fallback: string, params?: UiMessage["params"]): UiMessage {
  return {key: "novelTakeover:presentation." + key, fallback, ...(params ? {params} : {})};
}

export function takeoverRatioMessage(done: number, total: number): UiMessage {
  return total <= 0
    ? done > 0 ? takeoverMessage("itemCount", `${done} 项`, {count: done}) : takeoverMessage("none", "暂无")
    : takeoverMessage("ratio", `${done} / ${total}`, {done, total});
}

export function primaryActionMessage(input: {
  fallback: string;
  runMode: DirectorRunMode;
  taskSnapshot?: DirectorTaskSnapshot | null;
  readiness?: DirectorTakeoverReadinessResponse | null;
}): UiMessage {
  const progress = input.taskSnapshot?.chapterProgress ?? input.taskSnapshot?.projection?.chapterExecutionProgress ?? null;
  if (progress?.currentChapterOrder) return takeoverMessage("continueChapter", `继续写第 ${progress.currentChapterOrder} 章`, {chapter: progress.currentChapterOrder});
  const drafted = progress?.draftedChapterCount ?? input.readiness?.snapshot.generatedChapterCount ?? 0;
  const approved = progress?.approvedChapterCount ?? input.readiness?.snapshot.approvedChapterCount ?? 0;
  if (drafted > approved) return takeoverMessage("reviewPendingChapters", "处理待确认章节");
  if ((input.readiness?.snapshot.chapterCount ?? 0) > 0) return takeoverMessage("continueChapterExecution", "继续章节执行");
  return takeoverMessage("runMode." + input.runMode, input.fallback);
}

export function qualityProgressMessages(reviewed: number, approved: number, pendingRepair: number, nextChapter: number | null): UiMessage[] | undefined {
  const messages = [
    ...(reviewed > 0 ? [takeoverMessage("reviewedChapters", `已审校 ${reviewed} 章`, {count:reviewed})] : []),
    ...(approved > 0 ? [takeoverMessage("approvedChapters", `已通过 ${approved} 章`, {count:approved})] : []),
    ...(pendingRepair > 0 ? [takeoverMessage("pendingRepairChapters", `待处理 ${pendingRepair} 章`, {count:pendingRepair})] : []),
    ...(nextChapter ? [takeoverMessage("nextChapter", `下一章第 ${nextChapter} 章`, {chapter:nextChapter})] : []),
  ];
  return messages.length > 0 ? messages : undefined;
}
