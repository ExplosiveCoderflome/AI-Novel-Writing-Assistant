import type { Prisma } from "@prisma/client";
import type { RunContract } from "../../../../modules/director";
import { hashProductionContent, applyUnitAction, parseProductionUnitRun } from "../../../../modules/production";
import { canonicalProductionJson } from "../../../../modules/production/common";
import { directorChapterBudgetGrantSchema, directorChapterTokenLimitSchema, type DirectorChapterBudgetGrant } from "@ai-novel/shared/types/director/chapterBudget";
import { AppError } from "../../../../middleware/errorHandler";
import { readKernelPausedChapterBudget } from "../readModel/budget";
import { isOrphanPrepareClaim, isUnconfirmedActiveStage, UNKNOWN_MODEL_CLAIM_FILTER } from "../readModel/unknownClaims";
import { BLOCKED, kernelBudgetMode } from "../execution/budgetReader";
import { productionBatchOwnerKey } from "../execution/ownership";
import { resetReplannedUnit } from "./replan";
import { assertKernelCharacterReviewsResolved } from "./characterReviews";
import {assertKernelStartReadiness} from "../readiness";
import {retryUnusableDraft} from "./unusableDraft";

async function lockSourceCommand(tx: Prisma.TransactionClient, contract: RunContract) {
  const book = await tx.novel.updateMany({where:{id:contract.novelId,directorEpoch:contract.executionEpoch ?? 0,
    narrativeForm:{not:"short_story"},OR:[{directorVersion:"v2"},{directorVersion:null}]},data:{directorEpoch:{increment:0}}});
  if (book.count !== 1) throw new AppError("本书执行归属已变化，请刷新后重试。",409, { uiMessage: { key: "serviceErrors:theRunAssignmentForThisBookChangedRefreshAndTry" } });
  const control = await tx.directorNextRunControl.findUniqueOrThrow({where:{runId:contract.runId}});
  if (control.novelId !== contract.novelId || !["paused", "failed"].includes(control.status)) throw new AppError("暂停状态发生变化，请刷新后重试。",409, { uiMessage: { key: "serviceErrors:thePauseStatusChangedRefreshAndTryAgain" } });
  const locked = await tx.directorNextRunControl.updateMany({where:{runId:contract.runId,novelId:contract.novelId,
    version:control.version,status:control.status},data:{version:{increment:0}}});
  if (locked.count !== 1) throw new AppError("运行状态发生变化，请刷新后重试。",409, { uiMessage: { key: "serviceErrors:theRunStatusChangedRefreshAndTryAgain" } });
  const saved = await tx.directorNextRun.findUniqueOrThrow({where:{id:contract.runId},select:{novelId:true,contractJson:true}});
  if (saved.novelId !== contract.novelId || canonicalProductionJson(JSON.parse(saved.contractJson)) !== canonicalProductionJson(contract)) {
    throw new AppError("运行授权范围已变化，请刷新后重试。",409, { uiMessage: { key: "serviceErrors:theScopeApprovedForThisRunChangedRefreshAndTry" } });
  }
  return control;
}

/** Called only by the explicit source-page command, within its existing control/command/event transaction. */
export async function resumeKernelProduction(contract: RunContract, tx: Prisma.TransactionClient, grant?: DirectorChapterBudgetGrant, resolveUnknownClaims?: {chapterId: string}) {
  await assertKernelStartReadiness(tx,contract);
  const control = await lockSourceCommand(tx,contract), pause = JSON.parse(control.pauseJson ?? "null");
  await assertKernelCharacterReviewsResolved(tx,contract);
  const budget = await readKernelPausedChapterBudget(tx,contract,{status:"paused",pause});
  if (budget) {
    if (!grant) throw new AppError("请在导演台确认本章新额度，再从保存进度继续。",400, { uiMessage: { key: "serviceErrors:confirmTheNewChapterBudgetInTheDirectorWorkspaceThen" } });
    const valid = directorChapterBudgetGrantSchema.safeParse(grant);
    if (!valid.success || grant.jobId !== budget.jobId || grant.chapterId !== budget.chapterId) throw new AppError("预算授权与暂停章节不一致。",400, { uiMessage: { key: "serviceErrors:budgetApprovalDoesntMatchThePausedChapter" } });
    if (grant.metric !== budget.metric) throw new AppError("预算计量口径发生变化，请刷新后重试。",400, { uiMessage: { key: "serviceErrors:theBudgetUnitChangedRefreshAndTryAgain" } });
    if (grant.tokenLimit <= budget.tokenLimit || grant.tokenLimit <= budget.usedTokens + budget.reserveTokens
      || grant.applyToRemaining && !directorChapterTokenLimitSchema.safeParse(grant.tokenLimit).success) throw new AppError("本章额度须高于已用量、下一步预留及当前上限。",400, { uiMessage: { key: "serviceErrors:theChapterAllowanceMustExceedUsagePlusTheNextSteps" } });
    await tx.chapterArtifactSyncCheckpoint.updateMany({where:{novelId:contract.novelId,chapterId:budget.chapterId,
      syncMode:kernelBudgetMode(contract.runId),artifactType:BLOCKED,status:"blocked"},data:{status:"authorized"}});
    // The command repository appends the immutable chapter_budget_granted event before committing.
  } else if (grant) throw new AppError("本次暂停没有可调整的章节预算。",400, { uiMessage: { key: "serviceErrors:thisPauseHasNoChapterBudgetToAdjust" } });
  const rows = await tx.productionUnitRun.findMany({where:{ownerKey:productionBatchOwnerKey(contract.runId)}});
  const runs=rows.map(parseProductionUnitRun);
  const retried = await retryUnusableDraft(tx,contract,runs);
  if (control.status === "failed" && retried !== 1) throw new AppError("本次失败没有可重试的空正文步骤。",409, { uiMessage: { key: "serviceErrors:noFailedStepWithoutManuscriptTextIsAvailableToRetry" } });
  await resetReplannedUnit(tx,contract,runs);
  const stylePaused = runs.filter(run=>run.progress.styleReviewPause && !run.progress.styleReviewPause.acknowledged);
  if (stylePaused.length > 1) throw new AppError("写法复核暂停的章节不唯一，请检查运行记录。",409, { uiMessage: { key: "serviceErrors:theStyleReviewPauseDoesntIdentifyOneChapterCheckThe" } });
  for (const run of stylePaused) {
    const unit = run.progress.unit, range = contract.chapterRange;
    const selected = run.progress.selected === "candidate" ? run.artifacts.candidate : run.artifacts.original;
    if (!range || unit.novelId !== contract.novelId || unit.order < range.from || unit.order > range.to || run.activeStage
      || run.progress.committedContentHash || !run.progress.selectedContentHash || !selected?.trim()
      || hashProductionContent(selected) !== run.progress.selectedContentHash
      || run.progress.styleReviewPause!.contentHash !== run.progress.selectedContentHash) {
      throw new AppError("写法复核暂停的章节范围无效。",409, { uiMessage: { key: "serviceErrors:invalidChapterRangeForTheStyleReviewPause" } });
    }
    // Explicit source-page recovery only: the user accepts this manuscript so the
    // commit stage may run again. A rejected attempt never commits on its own.
    const progress = applyUnitAction(run.progress,{kind:"acknowledge_style_review_pause",contentHash:run.progress.selectedContentHash});
    const changed = await tx.productionUnitRun.updateMany({where:{id:run.id,ownerKey:run.ownerKey,novelId:unit.novelId,chapterId:unit.chapterId,
      version:run.version,activeStage:null,activeRequestKey:null},data:{progressJson:canonicalProductionJson(progress),version:{increment:1}}});
    if (changed.count !== 1) throw new AppError("写法复核暂停状态发生变化。",409, { uiMessage: { key: "serviceErrors:theStyleReviewPauseChanged" } });
  }
  const paused = runs.filter(run=>run.progress.qualityPause && !run.progress.qualityPause.acknowledged);
  if (paused.length > 1) throw new AppError("质量暂停的章节不唯一，请检查运行记录。",409, { uiMessage: { key: "serviceErrors:theQualityPauseDoesntIdentifyOneChapterCheckTheRun" } });
  for (const run of paused) {
    const unit = run.progress.unit, range = contract.chapterRange;
    if (!range || unit.novelId !== contract.novelId || unit.order < range.from || unit.order > range.to || run.activeStage) throw new AppError("质量暂停的章节范围无效。",409, { uiMessage: { key: "serviceErrors:invalidChapterRangeForTheQualityPause" } });
    const chapter = await tx.chapter.findFirst({where:{id:unit.chapterId,novelId:contract.novelId,order:unit.order},select:{content:true,updatedAt:true}});
    if (!chapter?.content || hashProductionContent(chapter.content) !== run.progress.committedContentHash) throw new AppError("正文已被修改，请先从章节页面检查。",409, { uiMessage: { key: "serviceErrors:theManuscriptChangedCheckItOnTheChapterPageFirst" } });
    const locked = await tx.chapter.updateMany({where:{id:unit.chapterId,novelId:contract.novelId,content:chapter.content,updatedAt:chapter.updatedAt},data:{updatedAt:chapter.updatedAt}});
    if (locked.count !== 1) throw new AppError("正文在恢复期间发生变化。",409, { uiMessage: { key: "serviceErrors:theManuscriptChangedDuringRecovery" } });
    const progress = applyUnitAction(run.progress,{kind:"acknowledge_quality_pause",contentHash:run.progress.committedContentHash!});
    const changed = await tx.productionUnitRun.updateMany({where:{id:run.id,ownerKey:run.ownerKey,novelId:unit.novelId,chapterId:unit.chapterId,
      version:run.version,activeStage:null,activeRequestKey:null},data:{progressJson:canonicalProductionJson(progress),version:{increment:1}}});
    if (changed.count !== 1) throw new AppError("质量暂停状态发生变化。",409, { uiMessage: { key: "serviceErrors:theQualityPauseChanged" } });
  }
  if (resolveUnknownClaims) {
    // A separate, explicit confirmation — never part of a plain resume. The user has
    // checked the chapter on its source page; only model-step claims of that chapter
    // are released, and only when the saved manuscript still matches what was committed.
    const target = runs.find(run=>run.progress.unit.chapterId === resolveUnknownClaims.chapterId);
    if (!target) throw new AppError("待确认的章节不属于本次创作。",400, { uiMessage: { key: "serviceErrors:theChapterAwaitingConfirmationIsntPartOfThisRun" } });
    const unit = target.progress.unit, range = contract.chapterRange;
    if (!range || unit.novelId !== contract.novelId || unit.order < range.from || unit.order > range.to) throw new AppError("待确认的章节范围无效。",409, { uiMessage: { key: "serviceErrors:invalidChapterRangeAwaitingConfirmation" } });
    if (target.progress.committedContentHash) {
      const chapter = await tx.chapter.findFirst({where:{id:unit.chapterId,novelId:contract.novelId,order:unit.order},select:{content:true}});
      if (!chapter?.content || hashProductionContent(chapter.content) !== target.progress.committedContentHash) throw new AppError("正文已被修改，请先从章节页面检查后再确认。",409, { uiMessage: { key: "serviceErrors:theTextChangedCheckTheChapterPageBeforeConfirming" } });
    }
    const released = await tx.chapterArtifactSyncCheckpoint.updateMany({
      where:{novelId:contract.novelId,chapterId:unit.chapterId,status:"running",sourceType:"production_kernel",
        ...UNKNOWN_MODEL_CLAIM_FILTER},
      data:{status:"ready"}});
    // Writing/review stages keep only the unit's activeStage (no durable model
    // checkpoint), so the chapter's own pending claim is the thing to confirm. A
    // prepare claim qualifies only when it left no prepare/reconcile checkpoint.
    const orphanPrepare = target.activeStage === "prepare" && released.count === 0
      && await isOrphanPrepareClaim(tx, contract.novelId, unit.chapterId);
    if (!released.count && !isUnconfirmedActiveStage(target.activeStage) && !orphanPrepare) {
      throw new AppError("本章没有待确认的未决步骤。",400, { uiMessage: { key: "serviceErrors:thisChapterHasNoUnresolvedStepToConfirm" } });
    }
    if (target.activeStage) {
      // The interrupted stage is re-entered from scratch, so its stale claim on the
      // unit goes with the released model claims; the stage result was never saved.
      const cleared = await tx.productionUnitRun.updateMany({where:{id:target.id,ownerKey:target.ownerKey,version:target.version},
        data:{activeStage:null,activeRequestKey:null,version:{increment:1}}});
      if (cleared.count !== 1) throw new AppError("章节恢复状态发生变化，请刷新后重试。",409, { uiMessage: { key: "serviceErrors:chapterRecoveryStatusChangedRefreshAndTryAgain" } });
    }
  }
  // Unknown active requests are retained. A plain resume can only recover a durable
  // result, never clear a claim or retry it; releasing one requires the explicit
  // per-chapter confirmation handled above.
}

export async function cancelKernelProduction(contract: RunContract, tx: Prisma.TransactionClient) {
  const run = await tx.directorNextRun.findUniqueOrThrow({where:{id:contract.runId},select:{novelId:true}});
  if (run.novelId !== contract.novelId) throw new AppError("取消的运行不属于本书。",409, { uiMessage: { key: "serviceErrors:theRunBeingCancelledDoesntBelongToThisBook" } });
  // The surrounding command transaction changes control status/version; all captured worker identities then fail.
  // A replaced book epoch cannot prevent cancellation of this old run; the newer run and manuscript remain untouched.
}
