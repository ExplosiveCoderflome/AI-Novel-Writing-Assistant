import type { Prisma } from "@prisma/client";
import type { VolumePlanDocument } from "@ai-novel/shared/types/novel";
import type { RunContract } from "../../../modules/director";
import { AppError } from "../../../middleware/errorHandler";
import { captureKernelReplanBaseline } from "../productionKernel/recovery/replan";
import { captureLegacyWorkspaceReplanBaseline, idleReplanLease, readLegacyReplanJob } from "./legacyReplan";

/** Add a missing historic baseline in the same transaction as an explicit planning save. */
export async function captureWorkspaceReplanBaseline(db: Prisma.TransactionClient, novelId: string, document: VolumePlanDocument) {
  const idleLease = idleReplanLease();
  const run = await db.directorNextRunControl.findFirst({
    where: {novelId, status: "paused", cursorStepId: null},
    select: {runId: true, version: true, updatedAt: true, pauseJson: true, run: {select: {contractJson: true}}},
    orderBy: {updatedAt: "desc"},
  });
  if (!run?.pauseJson || JSON.parse(run.pauseJson).kind !== "replan") return;
  const contract = JSON.parse(run.run.contractJson) as RunContract;
  if (contract.runId !== run.runId || contract.novelId !== novelId) return;
  const book = await db.novel.findUnique({where: {id: novelId}, select: {directorEpoch: true}});
  if (!book || (contract.executionEpoch ?? 0) !== book.directorEpoch) return;
  const lockRun = async () => {
    const lockedBook = await db.novel.updateMany({where: {id: novelId, directorEpoch: book.directorEpoch}, data: {directorEpoch: {increment: 0}}});
    const locked = await db.directorNextRunControl.updateMany({
      where: {runId: run.runId, novelId, version: run.version, updatedAt: run.updatedAt, status: "paused", cursorStepId: null, OR: idleLease},
      data: {updatedAt: run.updatedAt},
    });
    if (!lockedBook.count || !locked.count) throw new AppError("重规划状态在保存期间发生变化，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:theReplanningStatusChangedWhileSavingRefreshAndTryAgain" } });
  };
  const job = await readLegacyReplanJob(db, run.runId);
  if (job) await captureLegacyWorkspaceReplanBaseline(db, contract, job, document, lockRun);
  else await captureKernelReplanBaseline(db, contract, document, lockRun);
}
