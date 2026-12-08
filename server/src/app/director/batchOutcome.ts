import { prisma } from "../../db/prisma";
import type { StepContext, BatchJob, BatchOutcome } from "../../modules/director";
import { parsePipelinePayload } from "../../services/novel/pipelineJobState";
import { isCurrentV2ChapterProductionCompleted as isCurrentChapterProductionCompleted } from "../../services/novel/production/completion";
import { CHAPTER_ARTIFACT_BOUNDARY_TYPE } from "../../services/novel/runtime/artifactSync";
import { DIRECTOR_ISSUE_CATALOG_BY_CODE } from "@ai-novel/shared/types/directorIssue";
import { legacyReplanChapterOrder, legacyReplanDecision } from "./recovery/legacyReplan";
import { readReplanRoute } from "./productionKernel/recovery/replan";

export async function readBatchOutcome(job: BatchJob, context: StepContext): Promise<BatchOutcome> {
  const saved = await prisma.generationJob.findUniqueOrThrow({where: {id: job.id}});
  const payload = parsePipelinePayload(saved.payload);
  if (payload.directorNext?.runId !== context.runId || saved.novelId !== context.contract.novelId) {
    return {chapters: [], debts: [], stopSignal: {kind: "data_integrity", reason: "正文作业不属于本次创作运行。"}};
  }
  const chapters = await prisma.chapter.findMany({where: {novelId: saved.novelId, order: {gte: saved.startOrder, lte: saved.endOrder}},
    orderBy: {order: "asc"}, include: {artifactSyncCheckpoints: {where: {artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE, status: "succeeded"},
      select: {contentHash: true, metadataJson: true}, orderBy: {updatedAt: "desc"}, take: 6}}});
  const decisions = payload.directorNext.decisions.slice(payload.directorNext.resolvedDecisionCount ?? 0);
  const debts = decisions.filter(decision => decision.chapterOrder && decision.action !== "auto_retry" && DIRECTOR_ISSUE_CATALOG_BY_CODE[decision.issueCode].category === "quality")
    .map(decision => ({chapterOrder: decision.chapterOrder!, code: decision.issueCode, action: decision.action}));
  const outcome: BatchOutcome = {chapters: chapters.map(chapter => ({...chapter, closed: isCurrentChapterProductionCompleted(chapter)})), debts};
  if (saved.pendingManualRecovery && payload.directorNext.pendingCharacterReviewId) {
    return {...outcome, stopSignal: {kind: "manual_recovery", action: "pause_for_manual", source: "runtime",
      reason: "本章正文已保存，请在导演台确认本章人物，再继续回填和下一章创作。"}};
  }
  const replan = legacyReplanDecision(payload);
  if (replan || payload.replanAlertDetails?.length) {
    const target = chapters.find(chapter => chapter.order === legacyReplanChapterOrder(payload));
    const route = target && await readReplanRoute(prisma, {novelId: saved.novelId, chapterId: target.id, order: target.order});
    return {...outcome, stopSignal: {kind: "replan", action: "stop_for_replan", reason: replan?.reason ?? "章节生产明确要求重规划后续路线。",
      ...(target ? {chapterRoute: {jobId: job.id, chapterId: target.id, fingerprint: route?.fingerprint ?? null}} : {})}};
  }
  const terminal = [...decisions].reverse().find(decision => decision.action === "fail_task" || decision.action === "pause_for_manual");
  if (terminal?.action === "fail_task") {
    const category = DIRECTOR_ISSUE_CATALOG_BY_CODE[terminal.issueCode].category;
    return {...outcome, stopSignal: {kind: category === "generation" ? "no_usable_content" : "safety", action: "fail_task", reason: terminal.reason}};
  }
  if (saved.pendingManualRecovery && terminal?.action === "pause_for_manual") {
    const quality = DIRECTOR_ISSUE_CATALOG_BY_CODE[terminal.issueCode].category === "quality";
    const retryPause = terminal.issueCode === "quality.loop_exhausted"
      && context.contract.issuePolicy.pipelinePolicy?.chapterReviewRetryPolicy?.onExhausted === "pause_for_manual";
    if (quality && context.contract.issuePolicy.mode !== "quality_first" && !retryPause) throw new Error("完成优先运行出现了不一致的质量暂停策略。");
    return {...outcome, stopSignal: {kind: "manual_recovery", action: "pause_for_manual", source: retryPause ? "retry_policy" : quality ? "quality" : "runtime", reason: saved.error?.trim() || terminal.reason}};
  }
  return outcome;
}
