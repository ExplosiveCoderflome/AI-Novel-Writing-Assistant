import type { Novel, Prisma, ShortStoryPlan, ShortStoryRevisionJob, ShortStorySegment } from "@prisma/client";
import { prisma } from "../../../../db/prisma";
import { AppError } from "../../../../middleware/errorHandler";
import { appendSnapshot, parseJson, revisionVersionsMatch, type RevisionBaseline } from "../domain/revisionState";
import { RevisionConflict } from "./ShortStoryContext";

export const revisionNovelSelect = {
  title: true, description: true, bookSellingPoint: true, targetWordCount: true,
} as const;

type NovelFields = Pick<Novel, keyof typeof revisionNovelSelect>;

export function revisionNovelFields(novel: NovelFields): NovelFields {
  const { title, description, bookSellingPoint, targetWordCount } = novel;
  return { title, description, bookSellingPoint, targetWordCount };
}

export function revisionPlanFields(plan: ShortStoryPlan) {
  const { intentVersionId, structureJson, status, targetWordCount, endingPromise,
    qualityDebtJson, auditResultJson, schemaVersion } = plan;
  return { intentVersionId, structureJson, status, targetWordCount, endingPromise,
    qualityDebtJson, auditResultJson, schemaVersion };
}

export function snapshotRevisedSegment(segment: ShortStorySegment) {
  const { id, content, targetWordCount, status, qualityResultJson, generatedAt, userEditedAt } = segment;
  return { id, content, targetWordCount, status, qualityResultJson,
    generatedAt: generatedAt?.toISOString() ?? null, userEditedAt: userEditedAt?.toISOString() ?? null };
}

export interface RevisionUndoSnapshot {
  before: {
    novel: NovelFields;
    plan: ReturnType<typeof revisionPlanFields>;
    segments: Array<ReturnType<typeof snapshotRevisedSegment>>;
  };
  after: {
    novel: NovelFields;
    plan: ReturnType<typeof revisionPlanFields>;
    planUpdatedAt: string;
    segments: RevisionBaseline["segments"];
  };
}

export type RevisionWithUndo = RevisionBaseline & { undo?: RevisionUndoSnapshot };

export function availableRevisionUndo(
  job: Pick<ShortStoryRevisionJob, "status" | "baselineJson" | "intentVersionId"> | null,
  task: { status: string } | null,
  novel: NovelFields,
  plan: (ShortStoryPlan & { segments: Array<Pick<ShortStorySegment, "id" | "order" | "version">> }) | null,
  activeIntentId: string | undefined,
): RevisionWithUndo & { undo: RevisionUndoSnapshot } | null {
  if (!plan || !task || task.status === "queued" || task.status === "running"
    || job?.status !== "completed" || job.intentVersionId !== activeIntentId) return null;
  const baseline = parseJson<RevisionWithUndo | null>(job.baselineJson, null);
  const undo = baseline?.undo;
  if (!baseline || !undo?.before || !undo.after || !Array.isArray(undo.after.segments)
    || !Array.isArray(undo.before.segments) || !Array.isArray(baseline.affectedIds)
    || undo.before.segments.length !== baseline.affectedIds.length
    || !baseline.affectedIds.every((id) => undo.before.segments.some((segment) => segment.id === id))
    || !revisionVersionsMatch({ ...baseline, ...undo.after, intentId: job.intentVersionId }, plan, activeIntentId)
    || JSON.stringify(revisionNovelFields(novel)) !== JSON.stringify(undo.after.novel)
    || JSON.stringify(revisionPlanFields(plan)) !== JSON.stringify(undo.after.plan)) return null;
  return { ...baseline, undo };
}

export async function undoShortStoryRevision(novelId: string, intentVersionId: string): Promise<{ intentVersionId: string }> {
  return prisma.$transaction(async (tx) => {
    const job = await tx.shortStoryRevisionJob.findFirst({ where: { intentVersionId, novelId } });
    if (job?.status === "reverted") return { intentVersionId };
    if (!job) throw new AppError("找不到可撤回的短篇修改。", 404, { uiMessage: { key: "serviceErrors:noShortStoryEditIsAvailableToUndo" } });
    const task = await tx.novelWorkflowTask.findFirstOrThrow({
      where: { novelId, lane: "creation_studio" }, orderBy: { updatedAt: "desc" },
    });
    const claim = await tx.novelWorkflowTask.updateMany({
      where: { id: task.id, shortStoryOperationId: task.shortStoryOperationId, updatedAt: task.updatedAt,
        status: { notIn: ["queued", "running"] } },
      data: { heartbeatAt: new Date() },
    });
    if (!claim.count || task.id !== job.workflowTaskId) throw new RevisionConflict("请等当前任务结束，再撤回短篇修改。");
    const [novel, plan, active] = await Promise.all([
      tx.novel.findUniqueOrThrow({ where: { id: novelId }, select: { ...revisionNovelSelect, narrativeForm: true } }),
      tx.shortStoryPlan.findUnique({ where: { novelId }, include: { segments: { orderBy: { order: "asc" } } } }),
      tx.novelIntentVersion.findFirst({ where: { novelId, status: "active" }, orderBy: { version: "desc" } }),
    ]);
    const baseline = availableRevisionUndo(job, task, novel, plan, active?.id);
    if (!baseline || !plan || novel.narrativeForm !== "short_story") {
      throw new RevisionConflict("作品内容有变化，无法安全撤回这次修改。请刷新后查看。");
    }
    const { before, after } = baseline.undo;
    for (const { id, ...original } of before.segments) {
      const segment = plan.segments.find((item) => item.id === id)!;
      const restored = await tx.shortStorySegment.updateMany({
        where: { id, version: segment.version },
        data: { ...original, version: { increment: 1 },
          humanSnapshotJson: appendSnapshot(segment.humanSnapshotJson, segment.content, segment.version) },
      });
      if (!restored.count) throw new RevisionConflict();
    }
    const restoredPlan = await tx.shortStoryPlan.updateMany({
      where: { id: plan.id, updatedAt: plan.updatedAt, ...after.plan }, data: before.plan,
    });
    const restoredNovel = await tx.novel.updateMany({ where: { id: novelId, ...after.novel }, data: before.novel });
    const superseded = await tx.novelIntentVersion.updateMany({
      where: { id: intentVersionId, novelId, status: "active" }, data: { status: "superseded" },
    });
    const restoredIntent = await tx.novelIntentVersion.updateMany({
      where: { id: baseline.intentId, novelId, status: "superseded" }, data: { status: "active" },
    });
    if (!restoredPlan.count || !restoredNovel.count || !superseded.count || !restoredIntent.count) throw new RevisionConflict();
    await tx.shortStoryRevisionJob.update({ where: { id: job.id }, data: { status: "reverted" } });
    const checkpoint = baseline.checkpoint;
    const status = checkpoint.status === "waiting_approval" || checkpoint.status === "failed" || checkpoint.status === "cancelled"
      ? checkpoint.status : "succeeded";
    await tx.novelWorkflowTask.update({
      where: { id: task.id },
      data: {
        shortStoryOperationId: null, status,
        checkpointType: checkpoint.type,
        checkpointSummary: status === "succeeded" ? "正文、故事方案和创作方向已恢复。" : checkpoint.summary,
        pendingManualRecovery: checkpoint.pendingManualRecovery,
        cancelRequestedAt: checkpoint.cancelRequestedAt,
        currentItemKey: status !== "succeeded" && checkpoint.operationId ? "revision_undo" : "short_story_review",
        currentItemLabel: "已撤回短篇修改", lastError: null,
        finishedAt: status === "waiting_approval" ? null : new Date(),
      },
    });
    return { intentVersionId };
  }, { isolationLevel: "Serializable" });
}

export function isRevisionSerializationConflict(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2034";
}

export async function lockUnconfirmedRevision(tx: Prisma.TransactionClient, novelId: string, intentVersionId: string): Promise<boolean> {
  // Lock the intent first. Existence checked inside an UPDATE predicate can use a snapshot from before the wait.
  const locked = await tx.novelIntentVersion.updateMany({
    where: { id: intentVersionId, novelId, status: "proposed", source: "revision" },
    data: { status: "proposed" },
  });
  if (!locked.count) return false;
  return !await tx.shortStoryRevisionJob.findUnique({ where: { intentVersionId }, select: { id: true } });
}

export async function discardShortStoryRevision(novelId: string, intentVersionId: string): Promise<{ intentVersionId: string }> {
  let discarded = false;
  try {
    discarded = await prisma.$transaction(async (tx) => {
      if (!await lockUnconfirmedRevision(tx, novelId, intentVersionId)) return false;
      await tx.novelIntentVersion.update({ where: { id: intentVersionId }, data: { status: "superseded" } });
      return true;
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (!isRevisionSerializationConflict(error)) throw error;
  }
  if (!discarded) {
    const current = await prisma.novelIntentVersion.findFirst({
      where: { id: intentVersionId, novelId, source: "revision", status: "superseded", shortStoryRevisionJob: null },
    });
    if (!current) throw new RevisionConflict("这份修改方案已变化，请刷新作品。");
  }
  return { intentVersionId };
}
