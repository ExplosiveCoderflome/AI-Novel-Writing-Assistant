import type { Prisma } from "@prisma/client";
import type { DirectorReplanTarget, RunContract, RunControl } from "../../../../modules/director";
import type { UnitRun, PreparedChapter } from "../../../../modules/production";
import { hashProductionContent, parseProductionUnitRun } from "../../../../modules/production";
import { canonicalProductionJson } from "../../../../modules/production/common";
import { AppError } from "../../../../middleware/errorHandler";
import { normalizeVolumeWorkspaceDocument } from "../../../../services/novel/volume/volumeWorkspaceDocument";
import { findPageChapter } from "../../../../services/novel/volume/pageContract";
import { productionBatchOwnerKey } from "../execution/ownership";

type RouteDb = Pick<Prisma.TransactionClient, "volumePlanVersion">;
type ProjectionDb = RouteDb & Pick<Prisma.TransactionClient, "directorNextRunControl" | "productionUnitRun">;

export async function readReplanRoute(db: RouteDb, unit: UnitRun["progress"]["unit"]) {
  const version = await db.volumePlanVersion.findFirst({where: {novelId: unit.novelId, status: "active"}, orderBy: {version: "desc"}});
  if (!version) return null;
  const document = normalizeVolumeWorkspaceDocument(unit.novelId, version.contentJson, {activeVersionId: version.id, source: "volume"});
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
  return { version, plan, fingerprint };
}

function getReplanTarget(contract: RunContract, runs: UnitRun[]): UnitRun | null {
  const replans = runs.filter(run => run.progress.original?.verdict?.replan === "global_book");
  if (!replans.length) return null;
  if (replans.length !== 1) throw new AppError("存在多个待重规划章节，请检查运行记录。", 409);
  const [run] = replans;
  const { unit } = run.progress;
  const range = contract.chapterRange;
  if (!range || unit.novelId !== contract.novelId || unit.order < range.from || unit.order > range.to
    || run.activeStage || run.progress.completed.includes("commit") || run.progress.committedContentHash) {
    throw new AppError("已保存正文或未确认的请求不能重新规划，请检查章节。", 409);
  }
  return run;
}

function hasSavedTargetRoute(run: UnitRun, route: NonNullable<Awaited<ReturnType<typeof readReplanRoute>>>, pausedAt: Date) {
  const prepared = run.artifacts.prepared as unknown as PreparedChapter | undefined;
  if (prepared?.routeFingerprint !== undefined) return prepared.routeFingerprint !== route.fingerprint;
  // Older preparations had no route fingerprint. Use their approved chapter
  // contract when available, otherwise fall back to the target route's own save.
  const before = prepared?.contextPackage?.confirmedChapterContract;
  if (before) return before.summary !== route.plan.summary || (before.purpose ?? null) !== (route.plan.purpose ?? null)
    || (before.exclusiveEvent ?? null) !== (route.plan.exclusiveEvent ?? null)
    || (before.endingState ?? null) !== (route.plan.endingState ?? null)
    || (before.nextChapterEntryState ?? null) !== (route.plan.nextChapterEntryState ?? null);
  return new Date(route.plan.updatedAt) > pausedAt && route.version.updatedAt > pausedAt;
}

export async function readKernelPausedReplan(db: ProjectionDb, contract: RunContract, control: RunControl): Promise<DirectorReplanTarget | null> {
  if (control.status !== "paused" || control.pause?.kind !== "replan") return null;
  const rows = await db.productionUnitRun.findMany({where: {ownerKey: productionBatchOwnerKey(contract.runId), novelId: contract.novelId}});
  const run = getReplanTarget(contract, rows.map(parseProductionUnitRun));
  if (!run) return null;
  const { unit } = run.progress;
  const route = await readReplanRoute(db, unit);
  const saved = await db.directorNextRunControl.findUnique({where: {runId: contract.runId}, select: {version: true, updatedAt: true}});
  return {chapterId: unit.chapterId, chapterOrder: unit.order, planId: route?.plan.id ?? null,
    routeSaved: Boolean(route && saved?.version === control.version && hasSavedTargetRoute(run, route, saved.updatedAt))};
}

/** An explicit resume may invalidate an uncommitted decision only after the user saves a changed route for the affected chapter. */
export async function resetReplannedUnit(tx: Prisma.TransactionClient, contract: RunContract,
  pausedAt: Date, runs: UnitRun[]): Promise<void> {
  const run = getReplanTarget(contract, runs);
  if (!run) return;
  const { unit } = run.progress;
  const target = await readReplanRoute(tx, unit);
  if (!target || !hasSavedTargetRoute(run, target, pausedAt)) throw new AppError(`请先保存第 ${unit.order} 章调整后的路线，再继续创作。`, 400);
  const route = target.version;
  const lockedRoute=await tx.volumePlanVersion.updateMany({where:{id:route.id,novelId:contract.novelId,
    updatedAt:route.updatedAt,contentJson:route.contentJson},data:{updatedAt:route.updatedAt}});
  if(lockedRoute.count!==1)throw new AppError("规划在恢复期间发生变化，请刷新后重试。",409);
  const baseline=(run.artifacts.prepared as unknown as PreparedChapter | undefined)?.baseline;
  if(!baseline)throw new AppError("章节缺少可核对的原始正文，请检查运行记录。",409);
  const chapter=await tx.chapter.findFirst({where:{id:unit.chapterId,novelId:unit.novelId,order:unit.order}});
  if(!chapter||chapter.content!==baseline.content)throw new AppError("正文已被修改，请先从章节页面检查。",409);
  const lockedChapter=await tx.chapter.updateMany({where:{id:unit.chapterId,novelId:unit.novelId,
    content:chapter.content,updatedAt:chapter.updatedAt},data:{updatedAt:chapter.updatedAt}});
  if(lockedChapter.count!==1)throw new AppError("正文在恢复期间发生变化。",409);
  const changed=await tx.productionUnitRun.updateMany({where:{id:run.id,ownerKey:run.ownerKey,novelId:unit.novelId,
    chapterId:unit.chapterId,version:run.version,activeStage:null,activeRequestKey:null},data:{
    progressJson:canonicalProductionJson({unit,completed:[],repairAttemptsUsed:0}),stageArtifactsJson:canonicalProductionJson({receipts:{}}),version:{increment:1}}});
  if(changed.count!==1)throw new AppError("重规划状态发生变化，请刷新后重试。",409);
  const latest=await tx.directorNextEvent.findFirst({where:{runId:contract.runId},orderBy:{seq:"desc"},select:{seq:true}});
  await tx.directorNextEvent.create({data:{id:`${contract.runId}:kernel-replan:${run.id}:${run.version}`,runId:contract.runId,
    seq:(latest?.seq??0)+1,type:"production_kernel_replan_reset",payloadJson:canonicalProductionJson({version:1,unitRunId:run.id,
      route:{id:route.id,updatedAt:route.updatedAt.toISOString()},previous:{version:run.version,progress:run.progress,artifacts:run.artifacts}})}});
}
