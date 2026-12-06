import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { BookEditOperation } from "@ai-novel/shared/types/director/bookEditAgent";
import type { VolumeChapterPlan, VolumePlanDocument } from "@ai-novel/shared/types/novel";
import { AppError } from "../../../../middleware/errorHandler";
import { assertOutlineWorkspaceWrite } from "../../../../modules/planning/outline/constraints";
import { OutlineOpenBookError } from "../../../../modules/planning/outline/openBook/domain/errors";
import { readPreservedChapterFields } from "../../../../modules/planning/outline/openBook/domain/protection";
import { normalizeVolumeWorkspaceDocument } from "../../../../services/novel/volume/volumeWorkspaceDocument";
import {
  getActiveVersionRow,
  persistActiveVolumeWorkspace,
} from "../../../../services/novel/volume/volumeWorkspacePersistence";

export type ChapterPlanStructureOp = Extract<BookEditOperation, { targetType: "chapter_plan_structure" }>;
export type OutlineRangeReplanOp = Extract<BookEditOperation, { targetType: "outline_range_replan" }>;

const OUTLINE_BOUND_FRIENDLY_ERROR =
  "本书由独立大纲开书并受保留章节槽位与字段保护，已锁定的卷纲、章号、标题或摘要请前往「独立大纲」页面调整；改书助手可直接修改未锁定的章节任务单、避坑要求、角色、世界观与台账。";

export async function assertOutlineWorkspaceWriteForBookEdit(
  tx: Prisma.TransactionClient,
  novelId: string,
  normalized: VolumePlanDocument,
): Promise<void> {
  try {
    await assertOutlineWorkspaceWrite(tx, novelId, normalized);
  } catch (error) {
    if (error instanceof OutlineOpenBookError && error.code === "OUTLINE_PRESERVED_FIELD") {
      throw new AppError(OUTLINE_BOUND_FRIENDLY_ERROR, 409);
    }
    throw error;
  }
}

export function formatOutlineRangeBeforeSummary(
  chapters: ReadonlyArray<{ chapterOrder: number; title: string }>,
): string {
  return chapters
    .slice()
    .sort((a, b) => a.chapterOrder - b.chapterOrder)
    .map(ch => `第 ${ch.chapterOrder} 章《${ch.title}》`)
    .join(" → ");
}

function buildNewChapterPlan(params: {
  volumeId: string;
  chapterOrder: number;
  title: string;
  summary: string;
  purpose?: string;
  taskSheet?: string;
  mustAvoid?: string;
}): VolumeChapterPlan {
  const now = new Date().toISOString();
  return {
    id: `vcp_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
    volumeId: params.volumeId,
    chapterOrder: params.chapterOrder,
    beatKey: null,
    title: params.title.trim(),
    summary: params.summary.trim(),
    purpose: params.purpose?.trim() || null,
    conflictLevel: null,
    revealLevel: null,
    targetWordCount: null,
    mustAvoid: params.mustAvoid?.trim() || null,
    taskSheet: params.taskSheet?.trim() || null,
    sceneCards: null,
    payoffRefs: [],
    createdAt: now,
    updatedAt: now,
  };
}

function renumberUnwrittenTail(document: VolumePlanDocument, maxWrittenOrder: number): void {
  const orderedVolumes = [...document.volumes].sort((a, b) => a.sortOrder - b.sortOrder);
  let nextOrder = maxWrittenOrder + 1;
  for (const volume of orderedVolumes) {
    for (const chapter of volume.chapters) {
      if (chapter.chapterOrder <= maxWrittenOrder) continue;
      chapter.chapterOrder = nextOrder;
      nextOrder += 1;
    }
  }
}

export async function applyOutlineStructureAndRangeOps(
  novelId: string,
  structureOps: ChapterPlanStructureOp[],
  rangeOps: OutlineRangeReplanOp[],
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (structureOps.length === 0 && rangeOps.length === 0) return;

  const version = await getActiveVersionRow(novelId, tx);
  if (!version) {
    throw new AppError("当前作品尚未保存分卷章节规划，无法增删或重排章节大纲。", 409);
  }

  const [writtenChapters, preservedFieldsByPlan] = await Promise.all([
    tx.chapter.findMany({
      where: { novelId },
      select: { id: true, order: true, content: true },
    }),
    tx.outlineBookBinding ? readPreservedChapterFields(tx, novelId) : Promise.resolve(new Map<string, ReadonlySet<string>>()),
  ]);
  const writtenOrders = new Set(
    writtenChapters.filter(ch => Boolean(ch.content?.trim())).map(ch => ch.order),
  );
  const maxWrittenOrder = writtenOrders.size > 0 ? Math.max(...writtenOrders) : 0;

  const snapshot = JSON.parse(version.contentJson) as VolumePlanDocument;
  const original = normalizeVolumeWorkspaceDocument(novelId, snapshot);

  // Track chapter-count deltas produced by range replans so subsequent inserts stay aligned with author intent.
  const rangeDeltas: Array<{ toOrder: number; delta: number }> = [];

  // 1. Apply contiguous unwritten range replans FIRST so their `before` checks match pre-shift orders.
  for (const op of rangeOps) {
    const volume = snapshot.volumes.find(v => v.id === op.volumeId);
    if (!volume) {
      throw new AppError(`找不到第 ${op.volumeOrder} 卷，无法重排大纲。`, 409);
    }
    if (op.fromChapterOrder <= maxWrittenOrder || op.toChapterOrder < op.fromChapterOrder) {
      throw new AppError(
        `重排范围第 ${op.fromChapterOrder}–${op.toChapterOrder} 章包含已写正文保护区（前 ${maxWrittenOrder} 章），仅允许重排未写章节范围。`,
        409,
      );
    }

    const rangeChapters = volume.chapters
      .filter(ch => ch.chapterOrder >= op.fromChapterOrder && ch.chapterOrder <= op.toChapterOrder)
      .sort((a, b) => a.chapterOrder - b.chapterOrder);

    if (rangeChapters.length === 0) {
      throw new AppError(`第 ${op.volumeOrder} 卷中未找到第 ${op.fromChapterOrder}–${op.toChapterOrder} 章规划，请刷新后重试。`, 409);
    }
    if (rangeChapters.some(ch => writtenOrders.has(ch.chapterOrder))) {
      throw new AppError("目标重排范围内存在已写正文，受保护无法覆盖。", 409);
    }

    const currentBefore = formatOutlineRangeBeforeSummary(rangeChapters);
    if (currentBefore.trim() !== op.before.trim()) {
      throw new AppError(
        `第 ${op.fromChapterOrder}–${op.toChapterOrder} 章大纲在生成方案后已变化，请重新生成方案后再应用。`,
        409,
      );
    }

    const now = new Date().toISOString();
    if (op.chapters.length === rangeChapters.length) {
      // Preserve existing planId, chapterOrder, chapterId, beatKey, plannedCharacterIds, payoffRefs, and any outline-preserved fields in place.
      for (let idx = 0; idx < rangeChapters.length; idx += 1) {
        const existing = rangeChapters[idx];
        const draft = op.chapters[idx];
        const locked = preservedFieldsByPlan.get(existing.id);
        if (!locked?.has("title")) existing.title = draft.title.trim();
        if (!locked?.has("summary")) existing.summary = draft.summary.trim();
        if (draft.purpose !== undefined && !locked?.has("purpose")) existing.purpose = draft.purpose.trim() || null;
        if (draft.taskSheet !== undefined) existing.taskSheet = draft.taskSheet.trim() || null;
        if (draft.mustAvoid !== undefined) existing.mustAvoid = draft.mustAvoid.trim() || null;
        existing.updatedAt = now;
      }
    } else {
      const firstIndex = volume.chapters.findIndex(ch => ch.id === rangeChapters[0].id);
      const removeIds = new Set(rangeChapters.map(ch => ch.id));
      const retained = volume.chapters.filter(ch => !removeIds.has(ch.id));
      const replacement = op.chapters.map((draft, idx) =>
        buildNewChapterPlan({
          volumeId: volume.id,
          chapterOrder: op.fromChapterOrder + idx,
          title: draft.title,
          summary: draft.summary,
          purpose: draft.purpose,
          taskSheet: draft.taskSheet,
          mustAvoid: draft.mustAvoid,
        }),
      );

      const insertAt = Math.min(Math.max(0, firstIndex), retained.length);
      retained.splice(insertAt, 0, ...replacement);
      volume.chapters = retained;
      rangeDeltas.push({
        toOrder: op.toChapterOrder,
        delta: op.chapters.length - rangeChapters.length,
      });
      renumberUnwrittenTail(snapshot, maxWrittenOrder);
    }
  }

  // 2. Apply single unwritten chapter insert / remove operations (removals sorted descending so indices stay stable).
  const orderedStructureOps = [
    ...structureOps.filter(op => op.action === "remove").sort((a, b) => b.chapterOrder - a.chapterOrder),
    ...structureOps.filter(op => op.action === "insert").sort((a, b) => a.chapterOrder - b.chapterOrder),
  ];

  for (const op of orderedStructureOps) {
    const volume = snapshot.volumes.find(v => v.id === op.volumeId);
    if (!volume) {
      throw new AppError(`找不到第 ${op.volumeOrder} 卷，无法调整章节结构。`, 409);
    }

    if (op.action === "insert") {
      const priorShift = rangeDeltas
        .filter(item => item.toOrder < op.chapterOrder)
        .reduce((sum, item) => sum + item.delta, 0);
      const adjustedOrder = Math.max(maxWrittenOrder + 1, op.chapterOrder + priorShift);
      if (op.chapterOrder <= maxWrittenOrder) {
        throw new AppError(
          `不能在第 ${op.chapterOrder} 章位置插入新章：前 ${maxWrittenOrder} 章已有已写正文，为保护已写章节顺序，仅允许在已写章节之后插入。`,
          409,
        );
      }
      const insertIndex = volume.chapters.findIndex(ch => ch.chapterOrder >= adjustedOrder);
      const created = buildNewChapterPlan({
        volumeId: volume.id,
        chapterOrder: adjustedOrder,
        title: op.title,
        summary: op.summary || op.title,
        purpose: op.purpose,
        taskSheet: op.taskSheet,
        mustAvoid: op.mustAvoid,
      });
      if (insertIndex === -1) {
        volume.chapters.push(created);
      } else {
        volume.chapters.splice(insertIndex, 0, created);
      }
      renumberUnwrittenTail(snapshot, maxWrittenOrder);
    } else {
      const targetIndex = volume.chapters.findIndex(ch =>
        (op.planId ? ch.id === op.planId : ch.chapterOrder === op.chapterOrder),
      );
      if (targetIndex === -1) {
        throw new AppError(`找不到待删除的第 ${op.chapterOrder} 章未写大纲，请刷新后重试。`, 409);
      }
      const target = volume.chapters[targetIndex];
      if (target.chapterOrder <= maxWrittenOrder || writtenOrders.has(target.chapterOrder)) {
        throw new AppError(`第 ${target.chapterOrder} 章已写出正文或位于已写章节之前，受保护无法删除。`, 409);
      }
      if (op.before !== undefined && target.title.trim() !== op.before.trim()) {
        throw new AppError(`第 ${target.chapterOrder} 章大纲在生成方案后已变化，请重新生成方案后再应用。`, 409);
      }
      volume.chapters.splice(targetIndex, 1);
      renumberUnwrittenTail(snapshot, maxWrittenOrder);
    }
  }

  const normalized = normalizeVolumeWorkspaceDocument(novelId, snapshot);
  await assertOutlineWorkspaceWriteForBookEdit(tx, novelId, normalized);
  snapshot.derivedOutline = normalized.derivedOutline;
  snapshot.derivedStructuredOutline = normalized.derivedStructuredOutline;

  const savedVersion = await tx.volumePlanVersion.updateMany({
    where: { id: version.id, novelId, status: "active", contentJson: version.contentJson },
    data: { contentJson: JSON.stringify(snapshot) },
  });
  if (savedVersion.count !== 1) {
    throw new AppError("分卷规划版本在保存时发生变化，请刷新后重试。", 409);
  }

  try {
    await persistActiveVolumeWorkspace(tx, novelId, normalized, version.id);
  } catch (error) {
    if (error instanceof OutlineOpenBookError && error.code === "OUTLINE_PRESERVED_FIELD") {
      throw new AppError(OUTLINE_BOUND_FRIENDLY_ERROR, 409);
    }
    throw error;
  }

  await tx.novel.updateMany({
    where: { id: novelId, OR: [{ outline: null }, { outline: original.derivedOutline }] },
    data: { outline: normalized.derivedOutline },
  });
  await tx.novel.updateMany({
    where: { id: novelId, OR: [{ structuredOutline: null }, { structuredOutline: original.derivedStructuredOutline }] },
    data: { structuredOutline: normalized.derivedStructuredOutline },
  });
}
