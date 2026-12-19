import type { Prisma } from "@prisma/client";
import type { VolumePlanDocument } from "@ai-novel/shared/types/novel";
import type { DirectorReplanTarget, RunContract, RunControl } from "../../../../modules/director";
import type { UnitRun, PreparedChapter } from "../../../../modules/production";
import { hashProductionContent, parseProductionUnitRun } from "../../../../modules/production";
import { canonicalProductionJson } from "../../../../modules/production/common";
import { AppError } from "../../../../middleware/errorHandler";
import { normalizeVolumeWorkspaceDocument } from "../../../../services/novel/volume/volumeWorkspaceDocument";
import { findPageChapter } from "../../../../services/novel/volume/pageContract";
import { productionBatchOwnerKey } from "../execution/ownership";

type RouteDb = Pick<Prisma.TransactionClient, "volumePlanVersion">;
type KernelReplanDb = RouteDb & Pick<Prisma.TransactionClient, "directorNextEvent" | "productionUnitRun">;
type ProjectionDb = KernelReplanDb & Pick<Prisma.TransactionClient, "directorNextRunControl">;

export function plannedReplanRoute(document: VolumePlanDocument, unit: {chapterId: string; order: number}) {
  const linked = findPageChapter(document, unit.chapterId);
  const atOrder = document.volumes.flatMap(volume => volume.chapters).filter(plan => plan.chapterOrder === unit.order);
  // Historical planning rows may predate the chapter-to-plan link.
  const plan = linked ?? (atOrder.length === 1 && !atOrder[0].chapterId ? atOrder[0] : null);
  if (!plan || plan.chapterOrder !== unit.order) return null;
  const fingerprint = hashProductionContent(canonicalProductionJson({
    volumeId: plan.volumeId, beatKey: plan.beatKey ?? null, title: plan.title,
    summary: plan.summary, purpose: plan.purpose ?? null, exclusiveEvent: plan.exclusiveEvent ?? null,
    endingState: plan.endingState ?? null, nextChapterEntryState: plan.nextChapterEntryState ?? null,
    conflictLevel: plan.conflictLevel ?? null, revealLevel: plan.revealLevel ?? null,
    targetWordCount: plan.targetWordCount ?? null, mustAvoid: plan.mustAvoid ?? null,
    taskSheet: plan.taskSheet ?? null, sceneCards: plan.sceneCards ?? null,
    plannedCharacterIds: plan.plannedCharacterIds ?? null, payoffRefs: plan.payoffRefs,
  }));
  return { plan, fingerprint };
}

export async function readReplanRoute(db: RouteDb, unit: UnitRun["progress"]["unit"]) {
  const version = await db.volumePlanVersion.findFirst({where: {novelId: unit.novelId, status: "active"}, orderBy: {version: "desc"}});
  if (!version) return null;
  const document = normalizeVolumeWorkspaceDocument(unit.novelId, version.contentJson, {activeVersionId: version.id, source: "volume"});
  const route = plannedReplanRoute(document, unit);
  return route ? {...route, version} : null;
}

type SavedRoute = NonNullable<Awaited<ReturnType<typeof readReplanRoute>>>;

export async function lockReplanRouteVersion(db: RouteDb, version: SavedRoute["version"]) {
  const locked = await db.volumePlanVersion.updateMany({where: {id: version.id, novelId: version.novelId,
    status: "active", updatedAt: version.updatedAt, contentJson: version.contentJson}, data: {updatedAt: version.updatedAt}});
  if (locked.count !== 1) throw new AppError("规划在保存期间发生变化，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:thePlanChangedWhileSavingRefreshAndTryAgain" } });
}

function getReplanTarget(contract: RunContract, runs: UnitRun[]): UnitRun | null {
  const replans = runs.filter(run => run.progress.original?.verdict?.replan === "global_book");
  if (!replans.length) return null;
  if (replans.length !== 1) throw new AppError("存在多个待重规划章节，请检查运行记录。", 409, { uiMessage: { key: "serviceErrors:multipleChaptersAreAwaitingReplanningCheckTheRunHistory" } });
  const [run] = replans;
  const { unit } = run.progress;
  const range = contract.chapterRange;
  if (!range || unit.novelId !== contract.novelId || unit.order < range.from || unit.order > range.to
    || run.activeStage || run.progress.completed.includes("commit") || run.progress.committedContentHash) {
    throw new AppError("已保存正文或未确认的请求不能重新规划，请检查章节。", 409, { uiMessage: { key: "serviceErrors:savedTextAndUnconfirmedRequestsCantBeReplannedCheckThe" } });
  }
  return run;
}

async function readKernelRouteBaseline(db: KernelReplanDb, contract: RunContract, run: UnitRun) {
  const event = await db.directorNextEvent.findFirst({
    where: {runId: contract.runId, type: "kernel_replan_route_baseline"}, orderBy: {seq: "desc"},
  });
  const baseline = event ? JSON.parse(event.payloadJson) : null;
  return baseline?.unitRunId === run.id && baseline.unitVersion === run.version ? baseline : null;
}

async function hasSavedTargetRoute(db: KernelReplanDb, contract: RunContract, run: UnitRun, route: SavedRoute) {
  const prepared = run.artifacts.prepared as unknown as PreparedChapter | undefined;
  if (prepared?.routeFingerprint !== undefined) return prepared.routeFingerprint !== route.fingerprint;
  const baseline = await readKernelRouteBaseline(db, contract, run);
  if (baseline) return baseline.fingerprint !== route.fingerprint;
  // Older records may still prove an already-saved change through the exact
  // approved chapter contract. The first later plan edit records the full route.
  const before = prepared?.contextPackage?.confirmedChapterContract;
  if (before) return before.summary !== route.plan.summary || (before.purpose ?? null) !== (route.plan.purpose ?? null)
    || (before.exclusiveEvent ?? null) !== (route.plan.exclusiveEvent ?? null)
    || (before.endingState ?? null) !== (route.plan.endingState ?? null)
    || (before.nextChapterEntryState ?? null) !== (route.plan.nextChapterEntryState ?? null);
  return false;
}

/** Older Kernel pauses predate route fingerprints. Capture the affected route before a real plan edit. */
export async function captureKernelReplanBaseline(db: Prisma.TransactionClient, contract: RunContract, document: VolumePlanDocument,
  lockRun: () => Promise<void>) {
  const rows = await db.productionUnitRun.findMany({where: {ownerKey: productionBatchOwnerKey(contract.runId), novelId: contract.novelId}});
  const run = getReplanTarget(contract, rows.map(parseProductionUnitRun));
  if (!run) return;
  const prepared = run.artifacts.prepared as unknown as PreparedChapter | undefined;
  if (prepared?.routeFingerprint !== undefined || await readKernelRouteBaseline(db, contract, run)) return;
  const unit = run.progress.unit;
  const current = await readReplanRoute(db, unit);
  const next = plannedReplanRoute(document, unit);
  if (!next || current?.fingerprint === next.fingerprint) return;
  await lockRun();
  if (current) await lockReplanRouteVersion(db, current.version);
  const latest = await db.directorNextEvent.findFirst({where: {runId: contract.runId}, orderBy: {seq: "desc"}, select: {seq: true}});
  const seq = (latest?.seq ?? 0) + 1;
  await db.directorNextEvent.create({data: {id: `${contract.runId}:${seq}`, runId: contract.runId, seq, type: "kernel_replan_route_baseline",
    payloadJson: canonicalProductionJson({unitRunId: run.id, unitVersion: run.version, fingerprint: current?.fingerprint ?? null})}});
}

export async function readKernelPausedReplan(db: ProjectionDb, contract: RunContract, control: RunControl): Promise<DirectorReplanTarget | null> {
  if (control.status !== "paused" || control.pause?.kind !== "replan") return null;
  const rows = await db.productionUnitRun.findMany({where: {ownerKey: productionBatchOwnerKey(contract.runId), novelId: contract.novelId}});
  const run = getReplanTarget(contract, rows.map(parseProductionUnitRun));
  if (!run) return null;
  const { unit } = run.progress;
  const route = await readReplanRoute(db, unit);
  const saved = await db.directorNextRunControl.findUnique({where: {runId: contract.runId}, select: {version: true}});
  return {chapterId: unit.chapterId, chapterOrder: unit.order, planId: route?.plan.id ?? null,
    routeSaved: Boolean(route && saved?.version === control.version && await hasSavedTargetRoute(db, contract, run, route))};
}

/** An explicit resume may invalidate an uncommitted decision only after the user saves a changed route for the affected chapter. */
export async function resetReplannedUnit(tx: Prisma.TransactionClient, contract: RunContract, runs: UnitRun[]): Promise<void> {
  const run = getReplanTarget(contract, runs);
  if (!run) return;
  const { unit } = run.progress;
  const target = await readReplanRoute(tx, unit);
  if (!target || !await hasSavedTargetRoute(tx, contract, run, target)) throw new AppError(`请先保存第 ${unit.order} 章调整后的路线，再继续创作。`, 400, { uiMessage: { key: "serviceErrors:saveTheRevisedRouteForChapterBeforeContinuing", params: { value: String(unit.order) } } });
  const route = target.version;
  await lockReplanRouteVersion(tx, route);
  const baseline=(run.artifacts.prepared as unknown as PreparedChapter | undefined)?.baseline;
  if(!baseline)throw new AppError("章节缺少可核对的原始正文，请检查运行记录。",409, { uiMessage: { key: "serviceErrors:theOriginalTextIsMissingCheckTheRunHistory" } });
  const chapter=await tx.chapter.findFirst({where:{id:unit.chapterId,novelId:unit.novelId,order:unit.order}});
  if(!chapter||chapter.content!==baseline.content)throw new AppError("正文已被修改，请先从章节页面检查。",409, { uiMessage: { key: "serviceErrors:theManuscriptChangedCheckItOnTheChapterPageFirst" } });
  const lockedChapter=await tx.chapter.updateMany({where:{id:unit.chapterId,novelId:unit.novelId,
    content:chapter.content,updatedAt:chapter.updatedAt},data:{updatedAt:chapter.updatedAt}});
  if(lockedChapter.count!==1)throw new AppError("正文在恢复期间发生变化。",409, { uiMessage: { key: "serviceErrors:theManuscriptChangedDuringRecovery" } });
  const changed=await tx.productionUnitRun.updateMany({where:{id:run.id,ownerKey:run.ownerKey,novelId:unit.novelId,
    chapterId:unit.chapterId,version:run.version,activeStage:null,activeRequestKey:null},data:{
    progressJson:canonicalProductionJson({unit,completed:[],repairAttemptsUsed:0}),stageArtifactsJson:canonicalProductionJson({receipts:{}}),version:{increment:1}}});
  if(changed.count!==1)throw new AppError("重规划状态发生变化，请刷新后重试。",409, { uiMessage: { key: "serviceErrors:theReplanningStatusChangedRefreshAndTryAgain" } });
  const latest=await tx.directorNextEvent.findFirst({where:{runId:contract.runId},orderBy:{seq:"desc"},select:{seq:true}});
  await tx.directorNextEvent.create({data:{id:`${contract.runId}:kernel-replan:${run.id}:${run.version}`,runId:contract.runId,
    seq:(latest?.seq??0)+1,type:"production_kernel_replan_reset",payloadJson:canonicalProductionJson({version:1,unitRunId:run.id,
      route:{id:route.id,updatedAt:route.updatedAt.toISOString()},previous:{version:run.version,progress:run.progress,artifacts:run.artifacts}})}});
}
