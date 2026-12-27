import {verifyReviewedProse} from "./revisions/proseReview";
import {MANUAL_CHAPTER_SYNC_TYPE} from "../../services/novel/chapterEditor/synchronization";
import {buildChapterArtifactContentHash} from "../../services/novel/runtime/artifactSync/ChapterArtifactContentVersion";
import {directorCharacterCandidates} from "../../services/novel/characters/candidates";
import type {Prisma} from "@prisma/client";
import {artifactContentHash, readExecutionContracts, type RunContract} from "../../modules/director";
import {parsePipelinePayload, stringifyPipelinePayload} from "../../services/novel/pipelineJobState";
import {AppError} from "../../middleware/errorHandler";
import {isCurrentV2ChapterProductionCompleted as isCurrentChapterProductionCompleted} from "../../services/novel/production/completion";
import {CHAPTER_ARTIFACT_BOUNDARY_TYPE} from "../../services/novel/runtime/artifactSync";
import {revalidateSavedPlanning} from "./recovery/missingPlanning";
import {assertLegacyReplanSaved, legacyReplanDecision} from "./recovery/legacyReplan";
import {saveReviewAssetEdit} from "./revisions/reviewAssets";
import type {ReviewAssetEdit} from "@ai-novel/shared/types/director/revision";
import {chapterReviewForm} from "@ai-novel/shared/types/director/chapterReview/discussion";
import {readChapterReviewPlans} from "./revisions/chapterReview";
import {saveChapterPlanEdit} from "./revisions/chapterPlan";
import {authorizeChapterBudget, readPausedChapterBudget, readChapterUsageCounters, observeChapterUsage} from "../../services/novel/production/usage";
import type {DirectorChapterBudgetGrant} from "@ai-novel/shared/types/director/chapterBudget";
import {readProductionBatchImplementation,readKernelUnitOutcome,resumeKernelProduction,cancelKernelProduction} from "./productionKernel";
import {NovelCorePipelineService} from "../../services/novel/novelCorePipelineService";

/** Reads saved business assets in the same transaction as gate confirmation. */
export async function readEditedArtifact(input: {contract: RunContract; type: string; contentRef: string; expectedVolumePlanVersionId?: string; proseReview?: import("@ai-novel/shared/types/director/proseReview/discussion").BatchProseReview; assetEdit?: ReviewAssetEdit; chapterPlanEdit?: import("@ai-novel/shared/types/director/revision").ChapterPlanRevision}, tx: Prisma.TransactionClient) {
  if (input.assetEdit) {
    if (input.assetEdit.type !== input.type) throw new AppError("修改的内容与本次确认阶段不符。", 400, { uiMessage: { key: "serviceErrors:theseEditsDontMatchTheStageAwaitingConfirmation" } });
    await saveReviewAssetEdit(input.contract.novelId, input.assetEdit, tx);
  }
  let approvedChapterFingerprint: string | undefined;
  if (input.chapterPlanEdit) {
    if (input.type !== "chapter_task_sheet") throw new AppError("只能编辑当前章节任务与场景。", 400, { uiMessage: { key: "serviceErrors:onlyTheCurrentChapterTasksAndScenesCanBeEdited" } });
    approvedChapterFingerprint = await saveChapterPlanEdit(input.contract, input.chapterPlanEdit, tx);
  }
  const novelId = input.contract.novelId;
  let content: unknown;
  let protectedUserContent = false;
  switch (input.type) {
    case "character_cast":
      content = {characters: await tx.character.findMany({where: {novelId}, orderBy: {id: "asc"}}), relations: await tx.characterRelation.findMany({where: {novelId}, orderBy: {id: "asc"}})};
      break;
    case "volume_strategy": {
      const version = await tx.volumePlanVersion.findFirst({where: {novelId, status: "active"}, orderBy: {version: "desc"}});
      if (!version || (input.expectedVolumePlanVersionId && version.id !== input.expectedVolumePlanVersionId)) {
        throw new AppError("卷纲版本有变化，请重新打开卷纲确认页。", 409, { uiMessage: { key: "serviceErrors:theVolumeOutlineChangedReopenTheConfirmationPage" } });
      }
      content = JSON.parse(version.contentJson) as unknown;
      break;
    }
    case "chapter_task_sheet": {
      const chapters = await readChapterReviewPlans(tx, input.contract);
      for (const chapter of chapters) {
        const missing = [!chapter.taskSheet?.trim() && "章节任务", !chapter.sceneCards?.trim() && "场景安排"].filter(Boolean);
        if (missing.length) throw new AppError(`第 ${chapter.chapterOrder} 章缺少已保存的${missing.join("和")}，请先处理当前阶段。`, 409, { uiMessage: { key: "serviceErrors:chapterIsMissingCompleteTheCurrentStageFirst", params: { value: String(chapter.chapterOrder), second: String(missing.join("和")) } } });
      }
      if (approvedChapterFingerprint && chapters.some(chapter => !chapterReviewForm(chapter).scenePlan)) {
        throw new AppError("本批含有无法逐项核对的场景，请先重新生成章节任务与场景。", 409, { uiMessage: { key: "serviceErrors:someScenesCantBeCheckedIndividuallyRegenerateTheChapterTasks" } });
      }
      content = chapters;
      break;
    }
    case "chapter_execution_contract": {
      content = await readExecutionContracts(tx, input.contract);
      break;
    }
    case "chapter_batch_closed": {
      const range = input.contract.chapterRange;
      if (!range) throw new Error("缺少正文授权范围。");
      const chapters = await tx.chapter.findMany({where: {novelId, order: {gte: range.from, lte: range.to}}, orderBy: {order: "asc"}, select: {id: true, order: true, content: true, updatedAt: true, generationState: true, chapterStatus: true, riskFlags: true,
        artifactSyncCheckpoints: {where: {OR: [{artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE, status: "succeeded"}, {artifactType: MANUAL_CHAPTER_SYNC_TYPE}]},
          select: {contentHash: true, metadataJson: true, artifactType: true}, orderBy: {updatedAt: "desc"}}}});
      if (chapters.length !== range.to-range.from+1 || chapters.some(chapter => !chapter.content?.trim())) throw new Error("请先保存本批次的章节正文。");
      if (input.proseReview) await verifyReviewedProse(tx,input.contract,chapters,input.proseReview);
      const kernel = await readProductionBatchImplementation(tx,input.contract) === "kernel";
      const closed = kernel ? (await Promise.all(chapters.map(chapter=>readKernelUnitOutcome(tx,input.contract,{...chapter,novelId},{allowSynchronizedRevision:true}))))
        .every(outcome=>outcome?.status === "completed") : chapters.every(isCurrentChapterProductionCompleted);
      if (!closed) throw new AppError("正文修改尚未完成状态同步，请在章节页面完成收尾后再确认。", 400, { uiMessage: { key: "serviceErrors:finishSyncingTheManuscriptChangesOnTheChapterPageBefore" } });
      for (const chapter of chapters) {
        const locked = await tx.chapter.updateMany({where: {id: chapter.id, novelId, content: chapter.content}, data: {updatedAt: chapter.updatedAt}});
        if (!locked.count) throw new AppError("正文在确认期间发生变化，请检查修订后再继续。", 409, { uiMessage: { key: "serviceErrors:theManuscriptChangedDuringConfirmationReviewTheChangesBeforeContinuing" } });
      }
      protectedUserContent = chapters.some(chapter => chapter.artifactSyncCheckpoints.some(row =>
        row.artifactType === MANUAL_CHAPTER_SYNC_TYPE && row.contentHash === buildChapterArtifactContentHash(chapter.content ?? "")));
      content = chapters.map(({id, order, content}) => ({id, order, content}));
      break;
    }
    default: throw new Error("该阶段请使用确认结果，或从对应资产页面查看修改。");
  }
  return {contentRef: input.contentRef, contentHash: artifactContentHash(content), protectedUserContent, approvedChapterFingerprint};
}

export async function resumeBusiness(contract: RunContract, tx: Prisma.TransactionClient, chapterBudget?: DirectorChapterBudgetGrant, resolveUnknownClaims?: {chapterId: string}) {
  if (await readProductionBatchImplementation(tx,contract) === "kernel") return resumeKernelProduction(contract,tx,chapterBudget,resolveUnknownClaims);
  if ((await tx.directorNextRunControl.findUniqueOrThrow({where: {runId: contract.runId}})).status === "failed") {
    throw new AppError("本次失败没有可恢复的正文步骤，请从本书内容核对创作范围。",400, { uiMessage: { key: "serviceErrors:theresNoDraftingStepToResumeCheckTheWritingScope" } });
  }
  if (resolveUnknownClaims) throw new AppError("本次创作没有可确认的未决步骤。",400, { uiMessage: { key: "serviceErrors:thereAreNoPendingStepsToConfirm" } });
  const event = await tx.directorNextEvent.findFirst({where: {runId: contract.runId, type: "chapter_batch_job"}, orderBy: {seq: "desc"}});
  if (!event) {
    if (chapterBudget) throw new AppError("本次创作没有可调整的章节预算。",400, { uiMessage: { key: "serviceErrors:theresNoChapterBudgetToAdjust" } });
    await revalidateSavedPlanning(contract,tx);return;
  }
  const binding = JSON.parse(event.payloadJson) as {jobId?: unknown};
  if (typeof binding.jobId !== "string") throw new Error("正文恢复绑定无效。");
  const job = await tx.generationJob.findUniqueOrThrow({where: {id: binding.jobId}});
  const payload = parsePipelinePayload(job.payload);
  if (job.novelId !== contract.novelId || payload.directorNext?.runId !== contract.runId) throw new Error("正文作业不属于本次运行。");
  if (chapterBudget && (!job.pendingManualRecovery || !["queued","running"].includes(job.status) || job.cancelRequestedAt)) {
    throw new AppError("暂停状态发生变化，请刷新后重试。",400, { uiMessage: { key: "serviceErrors:thePauseStatusChangedRefreshAndTryAgain" } });
  }
  if (job.pendingManualRecovery) {
    const pausedBudget = readPausedChapterBudget(payload.directorNext, job.id);
    if (chapterBudget) {
      const range = contract.chapterRange;
      const chapter = await tx.chapter.findFirst({where: {id: chapterBudget.chapterId, novelId: contract.novelId},select: {order: true}});
      if (!range || !chapter || chapter.order < range.from || chapter.order > range.to) throw new AppError("预算授权不属于本次章节范围。",400, { uiMessage: { key: "serviceErrors:thisBudgetApprovalDoesntCoverTheCurrentChapters" } });
      try {
        const usage = await readChapterUsageCounters(job.id,tx);
        observeChapterUsage(payload.directorNext,chapterBudget.chapterId,usage.job,usage.batch);
        authorizeChapterBudget(payload.directorNext, job.id, chapterBudget);
      }
      catch (error) {throw new AppError(error instanceof Error ? error.message : "本章额度无效。", 400, error instanceof Error ? undefined : { uiMessage: { key: "serviceErrors:invalidBudget" } });}
    } else if (pausedBudget) {
      throw new AppError("请在导演台确认本章新额度，再从保存进度继续。",400, { uiMessage: { key: "serviceErrors:confirmTheNewChapterBudgetInTheDirectorWorkspaceThen" } });
    }
    if (payload.directorNext.pendingCharacterReviewId) {
      await directorCharacterCandidates.assertResolved(contract.runId, payload.directorNext.pendingCharacterReviewId, tx);
      delete payload.directorNext.pendingCharacterReviewId;
    }
    const replan = Boolean(payload.replanAlertDetails?.length || legacyReplanDecision(payload));
    if (replan) await assertLegacyReplanSaved(tx, contract, job);
    payload.directorNext.resolvedDecisionCount = payload.directorNext.decisions.length;
    payload.replanAlertDetails = [];
    const data = {pendingManualRecovery: false, payload: stringifyPipelinePayload(payload)};
    if (chapterBudget || replan) {
      const changed = await tx.generationJob.updateMany({where: {id: job.id, pendingManualRecovery: true, payload: job.payload},data});
      if (changed.count !== 1) throw new AppError("暂停状态发生变化，请刷新后重试。",409, { uiMessage: { key: "serviceErrors:thePauseStatusChangedRefreshAndTryAgain" } });
    } else await tx.generationJob.update({where: {id: job.id}, data});
  }
}

export async function cancelBusiness(contract: RunContract, tx: Prisma.TransactionClient) {
  if (await readProductionBatchImplementation(tx,contract) === "kernel") return cancelKernelProduction(contract,tx);
  const now = new Date();
  const jobs = await tx.generationJob.findMany({where: {novelId: contract.novelId, status: {in: ["queued","running"]}}});
  for (const job of jobs) {
    if (parsePipelinePayload(job.payload).directorNext?.runId !== contract.runId) continue;
    const hasNoLiveLease = job.executionOwner === null
      || job.executionLeaseExpiresAt === null
      || (job.executionLeaseExpiresAt instanceof Date && job.executionLeaseExpiresAt.getTime() <= now.getTime());
    const finalizeImmediately = job.status === "queued"
      || (!NovelCorePipelineService.isJobActiveInProcess(job.id) && hasNoLiveLease);
    await tx.generationJob.update({
      where: {id: job.id},
      data: {
        cancelRequestedAt: now,
        ...(finalizeImmediately
          ? {
              status: "cancelled",
              finishedAt: now,
              heartbeatAt: null,
              executionOwner: null,
              executionLeaseExpiresAt: null,
              pendingManualRecovery: false,
            }
          : {}),
      },
    });
  }
}
