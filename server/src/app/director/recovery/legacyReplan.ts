import type { GenerationJob, Prisma } from "@prisma/client";
import type { DirectorReplanTarget, RunContract } from "../../../modules/director";
import { parsePipelinePayload } from "../../../services/novel/pipelineJobState";
import type { PipelinePayload } from "../../../services/novel/novelCoreShared";
import { AppError } from "../../../middleware/errorHandler";
import { readReplanRoute } from "../productionKernel/recovery/replan";

type LegacyReplanJob = Pick<GenerationJob, "id" | "novelId" | "startOrder" | "endOrder"
  | "status" | "pendingManualRecovery" | "heartbeatAt" | "cancelRequestedAt" | "payload"
  | "executionOwner" | "executionLeaseExpiresAt">;

export function legacyReplanDecision(payload: PipelinePayload) {
  return payload.directorNext?.decisions.slice(payload.directorNext.resolvedDecisionCount ?? 0)
    .find(decision => decision.issueCode === "quality.replan_required");
}

export function legacyReplanChapterOrder(payload: PipelinePayload): number | null {
  const order = legacyReplanDecision(payload)?.chapterOrder;
  if (order) return order;
  // Historic jobs may have a structured replan marker without recorded decisions.
  // Only extract the chapter from the stored, app-generated replan marker.
  const marker = payload.replanAlertDetails?.map(detail => /^第\s*(\d+)\s*章需要书级重规划/u.exec(detail)).find(Boolean);
  return marker ? Number(marker[1]) : null;
}

async function readLegacyReplanRoute(db: Prisma.TransactionClient, contract: RunContract, job: LegacyReplanJob) {
  const payload = parsePipelinePayload(job.payload);
  const order = legacyReplanChapterOrder(payload);
  const range = contract.chapterRange;
  if (!job.pendingManualRecovery || job.status !== "queued" || job.heartbeatAt || job.cancelRequestedAt
    || (job.executionOwner && (!job.executionLeaseExpiresAt || job.executionLeaseExpiresAt >= new Date()))
    || job.novelId !== contract.novelId || payload.directorNext?.runId !== contract.runId
    || !range || job.startOrder !== range.from || job.endOrder !== range.to
    || !order || order < range.from || order > range.to) return null;
  const chapter = await db.chapter.findFirst({where: {novelId: contract.novelId, order}, select: {id: true}});
  if (!chapter) return null;
  const route = await readReplanRoute(db, {novelId: contract.novelId, chapterId: chapter.id, order});
  const latest = await db.directorNextEvent.findFirst({
    where: {runId: contract.runId, type: {in: ["stop_signal", "stop_signal_cleared", "legacy_replan_route_baseline"]}}, orderBy: {seq: "desc"},
  });
  const signal = latest && latest.type !== "stop_signal_cleared" ? JSON.parse(latest.payloadJson) : null;
  const baseline = signal?.kind === "replan" ? signal.chapterRoute : undefined;
  const routeSaved = Boolean(route && baseline?.jobId === job.id && baseline.chapterId === chapter.id
    && baseline.fingerprint !== route.fingerprint);
  return {chapterId: chapter.id, chapterOrder: order, route, routeSaved, baseline};
}

export async function readLegacyPausedReplan(db: Prisma.TransactionClient, contract: RunContract, job: LegacyReplanJob): Promise<DirectorReplanTarget | null> {
  const state = await readLegacyReplanRoute(db, contract, job);
  return state ? {chapterId: state.chapterId, chapterOrder: state.chapterOrder, planId: state.route?.plan.id ?? null, routeSaved: state.routeSaved} : null;
}

export async function assertLegacyReplanSaved(db: Prisma.TransactionClient, contract: RunContract, job: LegacyReplanJob) {
  const state = await readLegacyReplanRoute(db, contract, job);
  if (!state) throw new AppError("本次暂停缺少可核对的受影响章节，请检查运行记录。", 409);
  if (!state.route || !state.routeSaved) throw new AppError(`请先保存第 ${state.chapterOrder} 章调整后的路线，再继续创作。`, 400);
  const version = state.route.version;
  const locked = await db.volumePlanVersion.updateMany({where: {id: version.id, novelId: contract.novelId,
    updatedAt: version.updatedAt, contentJson: version.contentJson}, data: {updatedAt: version.updatedAt}});
  if (locked.count !== 1) throw new AppError("规划在恢复期间发生变化，请刷新后重试。", 409);
}

/** Explicit chapter-only edits may cross just this otherwise blocked manual-recovery boundary. */
export async function readLegacyReplanEditBoundary(db: Prisma.TransactionClient, novelId: string, chapterPlanId: string) {
  const idleLease = [{leaseOwner: null}, {leaseExpiresAt: {lt: new Date()}}];
  const run = await db.directorNextRunControl.findFirst({
    where: {novelId, status: "paused", cursorStepId: null, OR: idleLease},
  });
  if (!run?.pauseJson || JSON.parse(run.pauseJson).kind !== "replan") return null;
  const event = await db.directorNextEvent.findFirst({
    where: {runId: run.runId, type: "chapter_batch_job"}, orderBy: {seq: "desc"}, select: {payloadJson: true},
  });
  const jobId = event ? JSON.parse(event.payloadJson)?.jobId : undefined;
  if (typeof jobId !== "string") return null;
  const saved = await db.directorNextRun.findUnique({where: {id: run.runId}, select: {contractJson: true}});
  const job = await db.generationJob.findUnique({where: {id: jobId}});
  if (!saved || !job) return null;
  const contract = JSON.parse(saved.contractJson) as RunContract;
  if (contract.runId !== run.runId || contract.novelId !== novelId) return null;
  const state = await readLegacyReplanRoute(db, contract, job);
  if (!state?.route || state.route.plan.id !== chapterPlanId) return null;
  const locked = await db.directorNextRunControl.updateMany({
    where: {runId: run.runId, version: run.version, status: "paused", cursorStepId: null, OR: idleLease},
    data: {version: {increment: 0}},
  });
  if (locked.count !== 1) return null;
  if (!state.baseline) {
    // Older pauses never captured a route. Persist the pre-edit value alongside
    // the first explicit chapter edit so unrelated saves cannot unlock them.
    const latest = await db.directorNextEvent.findFirst({where: {runId: run.runId}, orderBy: {seq: "desc"}, select: {seq: true}});
    const seq = (latest?.seq ?? 0) + 1;
    await db.directorNextEvent.create({data: {id: `${run.runId}:${seq}`, runId: run.runId, seq, type: "legacy_replan_route_baseline",
      payloadJson: JSON.stringify({kind: "replan", chapterRoute: {jobId, chapterId: state.chapterId, fingerprint: state.route.fingerprint}})}});
  }
  return {chapterPlanId, jobId};
}
