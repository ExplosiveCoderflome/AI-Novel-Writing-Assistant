import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { VolumeChapterPlan, VolumePlanDocument } from "@ai-novel/shared/types/novel";
import { AppError } from "../../../../middleware/errorHandler";
import { readPageChapterConfirmation, type PageContractDb } from "./source";

export const PAGE_CONTRACT_SYNC_TYPE = "chapter_page_contract";
type SyncDb = Pick<Prisma.TransactionClient, "chapterArtifactSyncCheckpoint">;
type ExecutionText = {taskSheet?: string | null; sceneCards?: string | null};
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const pageContractHash = (plan: VolumeChapterPlan) => hash([
  plan.purpose ?? null, plan.summary, plan.exclusiveEvent ?? null, plan.endingState ?? null,
  plan.nextChapterEntryState ?? null,
]);
const executionHash = (plan: ExecutionText) => hash([plan.taskSheet ?? null, plan.sceneCards ?? null]);
// Multiple saves/syncs can share a millisecond. Keep the latest receipt unambiguous, including version rollback.
const nextReceiptTime = (receipt: {updatedAt?: Date} | null) =>
  new Date(Math.max(Date.now(), (receipt?.updatedAt?.getTime() ?? 0) + 1));

export async function readPageContractSync(db: SyncDb, novelId: string, chapterId: string) {
  return db.chapterArtifactSyncCheckpoint.findFirst({
    where: {novelId, chapterId, artifactType: PAGE_CONTRACT_SYNC_TYPE}, orderBy: {updatedAt: "desc"},
  });
}

export async function readPageContractPreparation(db: SyncDb, novelId: string, plan: VolumeChapterPlan) {
  const receipt = plan.chapterId ? await readPageContractSync(db, novelId, plan.chapterId)
    : await db.chapterArtifactSyncCheckpoint.findFirst({where: {
      novelId, chapter: {novelId, order: plan.chapterOrder}, artifactType: PAGE_CONTRACT_SYNC_TYPE,
    }, orderBy: {updatedAt: "desc"}});
  const stale = receipt?.status === "stale";
  const approvedTaskSheet = stale && plan.taskSheet?.trim()
    && JSON.parse(receipt.metadataJson || "{}").approvedTaskSheetHash === hash(plan.taskSheet)
    ? plan.taskSheet : undefined;
  return {stale, approvedTaskSheet};
}

function needsFreshExecutionText(receipt: {status: string; metadataJson: string | null}, plan: ExecutionText,
  options: {preparedFromCurrentContract?: boolean} = {}) {
  if (receipt.status !== "stale") return false;
  const old = JSON.parse(receipt.metadataJson || "{}");
  return !plan.taskSheet?.trim() || !plan.sceneCards?.trim()
    || (!options.preparedFromCurrentContract
      && ((old.taskSheetHash === hash(plan.taskSheet) && old.approvedTaskSheetHash !== hash(plan.taskSheet))
        || old.sceneCardsHash === hash(plan.sceneCards)));
}

/** Keep execution text unchanged when a stale contract is still paired with its old (or missing) artifacts. */
export async function shouldSkipStalePageContractSync(db: SyncDb, novelId: string, plan: VolumeChapterPlan) {
  if (!plan.chapterId) return false;
  const receipt = await readPageContractSync(db, novelId, plan.chapterId);
  return receipt ? needsFreshExecutionText(receipt, plan) : false;
}

/** Retain saved tasks/scenes; only invalidate their authority, never silently regenerate. */
export async function invalidateChangedPageContracts(db: PageContractDb & SyncDb,
  novelId: string, before: VolumePlanDocument, after: VolumePlanDocument, options: {includePrepared?: boolean} = {}) {
  const previous = new Map(before.volumes.flatMap(volume => volume.chapters).map(plan => [plan.id, plan]));
  let confirmed: Awaited<ReturnType<typeof readPageChapterConfirmation>> | undefined;
  for (const plan of after.volumes.flatMap(volume => volume.chapters)) {
    const old = previous.get(plan.id);
    if (!old?.chapterId || old.chapterId !== plan.chapterId) continue;
    const prepared = options.includePrepared && Boolean(old.taskSheet?.trim() || old.sceneCards?.trim());
    const approvedTaskSheet = options.includePrepared && plan.taskSheet !== old.taskSheet && plan.taskSheet?.trim()
      ? plan.taskSheet : undefined;
    const inputsChanged = pageContractHash(old) !== pageContractHash(plan)
      || (options.includePrepared && (old.title !== plan.title || old.mustAvoid !== plan.mustAvoid || old.taskSheet !== plan.taskSheet));
    if (!inputsChanged) continue;
    if (!prepared && !approvedTaskSheet) {
      confirmed ??= await readPageChapterConfirmation(db, novelId);
      if (!confirmed(old)) continue;
    }
    const current = await readPageContractSync(db, novelId, old.chapterId);
    const oldHashes = current?.status === "stale" ? JSON.parse(current.metadataJson || "{}") : {
      taskSheetHash: hash(old.taskSheet ?? null), sceneCardsHash: hash(old.sceneCards ?? null),
    };
    const approvedTaskSheetHash = approvedTaskSheet ? hash(approvedTaskSheet)
      : old.taskSheet === plan.taskSheet ? oldHashes.approvedTaskSheetHash : undefined;
    const metadataJson = JSON.stringify({...oldHashes, approvedTaskSheetHash});
    const key = {novelId, chapterId: old.chapterId, contentHash: pageContractHash(plan),
      artifactType: PAGE_CONTRACT_SYNC_TYPE, syncMode: "planning"};
    const updatedAt = nextReceiptTime(current);
    await db.chapterArtifactSyncCheckpoint.upsert({
      where: {novelId_chapterId_contentHash_artifactType_syncMode: key},
      create: {...key, status: "stale", metadataJson, updatedAt}, update: {status: "stale", metadataJson, updatedAt},
    });
  }
}

export async function assertPageContractSynchronized(db: SyncDb, novelId: string, chapterId: string, plan?: VolumeChapterPlan | null,
  execution?: ExecutionText) {
  const receipt = await readPageContractSync(db, novelId, chapterId);
  if (receipt && (receipt.status !== "succeeded" || (plan && receipt.contentHash !== pageContractHash(plan)
      && receipt.contentHash !== hash([plan.purpose ?? null, plan.summary, plan.exclusiveEvent ?? null, plan.endingState ?? null]))
    || (execution && JSON.parse(receipt.metadataJson || "{}").executionHash !== executionHash(execution)))) {
    throw new AppError("本章剧情目标、概要、核心事件、结尾状态或下章入口有修改，任务单与场景卡需重新同步。请返回章节规划重新准备并同步后再写作。", 409, { uiMessage: { key: "serviceErrors:thePlotGoalSummaryEventsEndingStateOrNextChapter" } });
  }
}

/** Explicit sync may only acknowledge freshly prepared tasks AND scenes, not old exitState/doNotCross. */
export async function completePageContractSync(db: SyncDb, novelId: string, plan: VolumeChapterPlan,
  options: {preparedFromCurrentContract?: boolean} = {}) {
  if (!plan.chapterId) return;
  const receipt = await readPageContractSync(db, novelId, plan.chapterId);
  if (!receipt) return;
  if (needsFreshExecutionText(receipt, plan, options)) {
    throw new AppError("本章合同有修改，任务单与场景卡需重新同步。请先依据本章要求重新准备任务单和场景卡，不能沿用旧稿。", 409, { uiMessage: { key: "serviceErrors:theChapterContractChangedRebuildAndSyncTheTaskSheet" } });
  }
  const key = {novelId, chapterId: plan.chapterId, contentHash: pageContractHash(plan),
    artifactType: PAGE_CONTRACT_SYNC_TYPE, syncMode: "planning"};
  const metadataJson = JSON.stringify({executionHash: executionHash(plan)});
  const updatedAt = nextReceiptTime(receipt);
  await db.chapterArtifactSyncCheckpoint.upsert({
    where: {novelId_chapterId_contentHash_artifactType_syncMode: key},
    create: {...key, status: "succeeded", metadataJson, updatedAt}, update: {status: "succeeded", metadataJson, updatedAt},
  });
}
