import type { GenerationJob, Prisma } from "@prisma/client";
import type { VolumePlanDocument } from "@ai-novel/shared/types/novel";
import type { DirectorReplanTarget, RunContract } from "../../../modules/director";
import { parsePipelinePayload } from "../../../services/novel/pipelineJobState";
import type { PipelinePayload } from "../../../services/novel/novelCoreShared";
import { AppError } from "../../../middleware/errorHandler";
import { lockReplanRouteVersion, plannedReplanRoute, readReplanRoute } from "../productionKernel/recovery/replan";

export const idleReplanLease = () => [{leaseOwner: null}, {leaseExpiresAt: {lt: new Date()}}];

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
  if (!state) throw new AppError("本次暂停缺少可核对的受影响章节，请检查运行记录。", 409, { uiMessage: { key: "serviceErrors:thePauseHasNoAffectedChaptersToVerifyCheckThe" } });
  if (!state.route || !state.routeSaved) throw new AppError(`请先保存第 ${state.chapterOrder} 章调整后的路线，再继续创作。`, 400, { uiMessage: { key: "serviceErrors:saveTheRevisedRouteForChapterBeforeContinuing", params: { value: String(state.chapterOrder) } } });
  await lockReplanRouteVersion(db, state.route.version);
}

export async function readLegacyReplanJob(db: Prisma.TransactionClient, runId: string) {
  const event = await db.directorNextEvent.findFirst({
    where: {runId, type: "chapter_batch_job"}, orderBy: {seq: "desc"}, select: {payloadJson: true},
  });
  const jobId = event ? JSON.parse(event.payloadJson)?.jobId : undefined;
  return typeof jobId === "string" ? db.generationJob.findUnique({where: {id: jobId}}) : null;
}

async function captureLegacyRoute(db: Prisma.TransactionClient, contract: RunContract, job: LegacyReplanJob,
  state: NonNullable<Awaited<ReturnType<typeof readLegacyReplanRoute>>>) {
  if (state.baseline) return;
  if (state.route) await lockReplanRouteVersion(db, state.route.version);
  const latest = await db.directorNextEvent.findFirst({where: {runId: contract.runId}, orderBy: {seq: "desc"}, select: {seq: true}});
  const seq = (latest?.seq ?? 0) + 1;
  await db.directorNextEvent.create({data: {id: `${contract.runId}:${seq}`, runId: contract.runId, seq, type: "legacy_replan_route_baseline",
    payloadJson: JSON.stringify({kind: "replan", chapterRoute: {jobId: job.id, chapterId: state.chapterId, fingerprint: state.route?.fingerprint ?? null}})}});
}

export async function captureLegacyWorkspaceReplanBaseline(db: Prisma.TransactionClient, contract: RunContract,
  job: LegacyReplanJob, document: VolumePlanDocument, lockRun: () => Promise<void>) {
  const state = await readLegacyReplanRoute(db, contract, job);
  if (!state || state.baseline) return;
  const next = plannedReplanRoute(document, {chapterId: state.chapterId, order: state.chapterOrder});
  if (!next || next.fingerprint === state.route?.fingerprint) return;
  await lockRun();
  await captureLegacyRoute(db, contract, job, state);
}

/** Explicit chapter-only edits may cross just this otherwise blocked manual-recovery boundary. */
export async function readLegacyReplanEditBoundary(db: Prisma.TransactionClient, novelId: string, chapterPlanId: string) {
  const idleLease = idleReplanLease();
  const run = await db.directorNextRunControl.findFirst({
    where: {novelId, status: "paused", cursorStepId: null, OR: idleLease},
  });
  if (!run?.pauseJson || JSON.parse(run.pauseJson).kind !== "replan") return null;
  const saved = await db.directorNextRun.findUnique({where: {id: run.runId}, select: {contractJson: true}});
  const job = await readLegacyReplanJob(db, run.runId);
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
  await captureLegacyRoute(db, contract, job, state);
  return {chapterPlanId, jobId: job.id};
}
