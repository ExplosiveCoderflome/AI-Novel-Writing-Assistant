import { createHash, randomUUID } from "node:crypto";
import type { Prisma, VolumeChapterPlan as StoredVolumeChapterPlan } from "@prisma/client";
import type { BookEditOperation } from "@ai-novel/shared/types/director/bookEditAgent";
import type { VolumeChapterPlan, VolumePlanDocument } from "@ai-novel/shared/types/novel";
import { AppError } from "../../../../middleware/errorHandler";
import { assertOutlineWorkspaceWrite } from "../../../../modules/planning/outline/constraints";
import { OutlineOpenBookError } from "../../../../modules/planning/outline/openBook/domain/errors";
import { readPreservedChapterFields } from "../../../../modules/planning/outline/openBook/domain/protection";
import { invalidateChangedPageContracts } from "../../../../services/novel/volume/pageContract";
import { normalizeVolumeWorkspaceDocument } from "../../../../services/novel/volume/volumeWorkspaceDocument";
import {
  getActiveVersionRow,
  persistActiveVolumeWorkspace,
} from "../../../../services/novel/volume/volumeWorkspacePersistence";

export type ChapterPlanStructureOp = Extract<BookEditOperation, { targetType: "chapter_plan_structure" }>;
export type OutlineRangeReplanOp = Extract<BookEditOperation, { targetType: "outline_range_replan" }>;
type RangePlanFields = Pick<StoredVolumeChapterPlan, "title" | "summary" | "purpose" | "taskSheet" | "mustAvoid">;

const independentChapterFields = ["summary", "purpose", "mustAvoid", "taskSheet", "sceneCards"] as const;
const independentVolumeFields = ["summary", "mainPromise", "escalationMode", "protagonistChange", "climax", "nextVolumeHook", "resetPoint"] as const;

function mergeIndependentChapterFields(plan: VolumeChapterPlan | undefined, row: StoredVolumeChapterPlan, writes: Partial<RangePlanFields> = {}) {
  if (!plan) return;
  for (const field of independentChapterFields) {
    if (!(field in writes)) Object.assign(plan, { [field]: row[field] });
  }
}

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

export function fingerprintOutlineRange(chapters: ReadonlyArray<{
  planId: string;
  chapterOrder: number;
  fields: Pick<VolumeChapterPlan, "title" | "summary" | "purpose" | "taskSheet" | "mustAvoid">;
  replacementFingerprint?: string;
}>, replacesChapters = false): string {
  const input = [...chapters].sort((a, b) => a.chapterOrder - b.chapterOrder).map(
    ({ planId, chapterOrder, fields, replacementFingerprint }) => [
      planId, chapterOrder, fields.title.trim(), fields.summary.trim(), fields.purpose?.trim() ?? "",
      fields.taskSheet?.trim() ?? "", fields.mustAvoid?.trim() ?? "",
      ...(replacesChapters ? [replacementFingerprint ?? null] : []),
    ],
  );
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export function fingerprintOutlineChapterReplacement(plan: VolumeChapterPlan, row?: StoredVolumeChapterPlan): string {
  function storedFields({ createdAt, updatedAt, ...content }: VolumeChapterPlan | StoredVolumeChapterPlan) {
    return Object.entries(content).sort(([left], [right]) => left.localeCompare(right));
  }
  return createHash("sha256").update(JSON.stringify([storedFields(plan), row ? storedFields(row) : null])).digest("hex");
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
    throw new AppError("当前作品尚未保存分卷章节规划，无法增删或重排章节大纲。", 409, { uiMessage: { key: "serviceErrors:saveAChapterPlanBeforeAddingRemovingOrReorderingChapter" } });
  }

  const [linkedChapters, preservedFieldsByPlan] = await Promise.all([
    tx.chapter.findMany({
      where: { novelId },
      select: { id: true, order: true, content: true, taskSheet: true, mustAvoid: true },
    }),
    tx.outlineBookBinding ? readPreservedChapterFields(tx, novelId) : Promise.resolve(new Map<string, ReadonlySet<string>>()),
  ]);
  const writtenOrders = new Set(
    linkedChapters.filter(ch => Boolean(ch.content?.trim())).map(ch => ch.order),
  );
  const maxWrittenOrder = writtenOrders.size > 0 ? Math.max(...writtenOrders) : 0;

  const snapshot = JSON.parse(version.contentJson) as VolumePlanDocument;
  const original = normalizeVolumeWorkspaceDocument(novelId, snapshot);
  const originalPlans = new Map(original.volumes.flatMap(volume => volume.chapters.map(chapter => [chapter.id, chapter] as const)));
  const chapterWrites = new Map<string, { row: StoredVolumeChapterPlan | undefined; data: Partial<RangePlanFields> }>();

  // Track chapter-count deltas produced by range replans so subsequent inserts stay aligned with author intent.
  const rangeDeltas: Array<{ toOrder: number; delta: number }> = [];

  // 1. Apply contiguous unwritten range replans FIRST so their `before` checks match pre-shift orders.
  for (const op of rangeOps) {
    const volume = snapshot.volumes.find(v => v.id === op.volumeId);
    if (!volume) {
      throw new AppError(`找不到第 ${op.volumeOrder} 卷，无法重排大纲。`, 409, { uiMessage: { key: "serviceErrors:cantReorderTheOutlineVolumeWasntFound", params: { value: String(op.volumeOrder) } } });
    }
    if (op.fromChapterOrder <= maxWrittenOrder || op.toChapterOrder < op.fromChapterOrder) {
      throw new AppError(
        `重排范围第 ${op.fromChapterOrder}–${op.toChapterOrder} 章包含已写正文保护区（前 ${maxWrittenOrder} 章），仅允许重排未写章节范围。`,
        409,
        { uiMessage: { key: "serviceErrors:chaptersOverlapTheFirstProtectedChaptersOnlyUnwrittenChaptersCan", params: { value: String(op.fromChapterOrder), second: String(op.toChapterOrder), third: String(maxWrittenOrder) } } },
      );
    }

    const rangeChapters = volume.chapters
      .filter(ch => ch.chapterOrder >= op.fromChapterOrder && ch.chapterOrder <= op.toChapterOrder)
      .sort((a, b) => a.chapterOrder - b.chapterOrder);

    if (rangeChapters.length === 0) {
      throw new AppError(`第 ${op.volumeOrder} 卷中未找到第 ${op.fromChapterOrder}–${op.toChapterOrder} 章规划，请刷新后重试。`, 409, { uiMessage: { key: "serviceErrors:volumeHasNoPlanForChaptersRefreshAndTryAgain", params: { value: String(op.volumeOrder), second: String(op.fromChapterOrder), third: String(op.toChapterOrder) } } });
    }
    if (rangeChapters.some(ch => writtenOrders.has(ch.chapterOrder))) {
      throw new AppError("目标重排范围内存在已写正文，受保护无法覆盖。", 409, { uiMessage: { key: "serviceErrors:theRangeContainsDraftedTextThatCantBeOverwritten" } });
    }

    const persistedPlans = await tx.volumeChapterPlan.findMany({
      where: { volumeId: volume.id, volume: { novelId }, id: { in: rangeChapters.map(ch => ch.id) } },
    });
    const byPlanId = new Map(persistedPlans.map(row => [row.id, row]));
    const replacesChapters = op.chapters.length !== rangeChapters.length;
    const replacePlans = new Map(replacesChapters
      ? normalizeVolumeWorkspaceDocument(novelId, snapshot).volumes.flatMap(item => item.chapters).map(ch => [ch.id, ch])
      : []);
    const currentBefore = fingerprintOutlineRange(rangeChapters.map(ch => {
      const row = byPlanId.get(ch.id);
      const replacePlan = replacePlans.get(ch.id);
      const chapter = linkedChapters.find(link => link.id === ch.chapterId)
        ?? linkedChapters.find(link => link.id === row?.chapterId)
        ?? linkedChapters.find(link => link.order === ch.chapterOrder);
      return {
        planId: ch.id,
        chapterOrder: ch.chapterOrder,
        ...(replacePlan ? { replacementFingerprint: fingerprintOutlineChapterReplacement(replacePlan, row) } : {}),
        fields: {
          title: row?.title ?? ch.title,
          summary: row?.summary ?? ch.summary,
          purpose: row?.purpose ?? ch.purpose,
          taskSheet: row?.taskSheet ?? ch.taskSheet ?? chapter?.taskSheet,
          mustAvoid: row?.mustAvoid ?? ch.mustAvoid ?? chapter?.mustAvoid,
        },
      };
    }), replacesChapters);
    if (currentBefore !== op.beforeFingerprint) {
      throw new AppError(
        `第 ${op.fromChapterOrder}–${op.toChapterOrder} 章大纲在生成方案后已变化，请重新生成方案后再应用。`,
        409,
        { uiMessage: { key: "serviceErrors:theOutlineForChaptersChangedRegenerateThePlanBeforeApplying", params: { value: String(op.fromChapterOrder), second: String(op.toChapterOrder) } } },
      );
    }

    const now = new Date().toISOString();
    if (!replacesChapters) {
      // Preserve existing planId, chapterOrder, chapterId, beatKey, plannedCharacterIds, payoffRefs, and any outline-preserved fields in place.
      for (let idx = 0; idx < rangeChapters.length; idx += 1) {
        const existing = rangeChapters[idx];
        const draft = op.chapters[idx];
        const locked = preservedFieldsByPlan.get(existing.id);
        if (chapterWrites.has(existing.id)) throw new AppError(`第 ${existing.chapterOrder} 章有重复重排修改，请选择一份方案后再应用。`, 409, { uiMessage: { key: "serviceErrors:multipleReorderEditsAffectChapterChooseOnePlan", params: { value: String(existing.chapterOrder) } } });
        const row = byPlanId.get(existing.id);
        const data: Partial<RangePlanFields> = {};
        if (!locked?.has("title")) data.title = draft.title.trim();
        if (!locked?.has("summary")) data.summary = draft.summary.trim();
        if (draft.purpose !== undefined && !locked?.has("purpose")) data.purpose = draft.purpose.trim() || null;
        if (draft.taskSheet !== undefined) data.taskSheet = draft.taskSheet.trim() || null;
        if (draft.mustAvoid !== undefined) data.mustAvoid = draft.mustAvoid.trim() || null;
        if (row) {
          mergeIndependentChapterFields(originalPlans.get(existing.id), row);
          mergeIndependentChapterFields(existing, row, data);
        }
        Object.assign(existing, data, { updatedAt: now });
        chapterWrites.set(existing.id, { row, data });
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
      throw new AppError(`找不到第 ${op.volumeOrder} 卷，无法调整章节结构。`, 409, { uiMessage: { key: "serviceErrors:cantRestructureChaptersVolumeWasntFound", params: { value: String(op.volumeOrder) } } });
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
          { uiMessage: { key: "serviceErrors:cantInsertAtChapterInsertOnlyAfterTheFirstChapters", params: { value: String(op.chapterOrder), second: String(maxWrittenOrder) } } },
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
        throw new AppError(`找不到待删除的第 ${op.chapterOrder} 章未写大纲，请刷新后重试。`, 409, { uiMessage: { key: "serviceErrors:theUnwrittenOutlineForChapterCantBeFoundForDeletion", params: { value: String(op.chapterOrder) } } });
      }
      const target = volume.chapters[targetIndex];
      if (target.chapterOrder <= maxWrittenOrder || writtenOrders.has(target.chapterOrder)) {
        throw new AppError(`第 ${target.chapterOrder} 章已写出正文或位于已写章节之前，受保护无法删除。`, 409, { uiMessage: { key: "serviceErrors:chapterContainsTextOrPrecedesADraftedChapterAndCant", params: { value: String(target.chapterOrder) } } });
      }
      if (op.before !== undefined && target.title.trim() !== op.before.trim()) {
        throw new AppError(`第 ${target.chapterOrder} 章大纲在生成方案后已变化，请重新生成方案后再应用。`, 409, { uiMessage: { key: "serviceErrors:theOutlineForChapterChangedRegenerateThePlanBeforeApplying", params: { value: String(target.chapterOrder) } } });
      }
      volume.chapters.splice(targetIndex, 1);
      renumberUnwrittenTail(snapshot, maxWrittenOrder);
    }
  }

  const rewriteWorkspace = structureOps.length > 0 || rangeDeltas.length > 0 || [...chapterWrites.values()].some(write => !write.row);
  if (rewriteWorkspace) {
    // Character impact edits can update materialized rows without rewriting the active version.
    const rows = await tx.volumePlan.findMany({ where: { novelId }, include: { chapters: true } });
    const volumesById = new Map(rows.map(volume => [volume.id, volume]));
    const chaptersById = new Map(rows.flatMap(volume => volume.chapters.map(chapter => [chapter.id, chapter] as const)));
    for (const volume of snapshot.volumes) {
      const row = volumesById.get(volume.id);
      if (row) for (const field of independentVolumeFields) Object.assign(volume, { [field]: row[field] });
      for (const chapter of volume.chapters) {
        const chapterRow = chaptersById.get(chapter.id);
        if (!chapterRow) continue;
        mergeIndependentChapterFields(originalPlans.get(chapter.id), chapterRow);
        mergeIndependentChapterFields(chapter, chapterRow, chapterWrites.get(chapter.id)?.data);
      }
    }
  }

  const normalized = normalizeVolumeWorkspaceDocument(novelId, snapshot);
  await assertOutlineWorkspaceWriteForBookEdit(tx, novelId, normalized);
  await invalidateChangedPageContracts(tx, novelId, original, normalized, { includePrepared: true });
  snapshot.derivedOutline = normalized.derivedOutline;
  snapshot.derivedStructuredOutline = normalized.derivedStructuredOutline;

  const savedVersion = await tx.volumePlanVersion.updateMany({
    where: { id: version.id, novelId, status: "active", contentJson: version.contentJson },
    data: { contentJson: JSON.stringify(snapshot) },
  });
  if (savedVersion.count !== 1) {
    throw new AppError("分卷规划版本在保存时发生变化，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:theVolumePlanVersionChangedWhileSavingRefreshAndTry" } });
  }

  try {
    if (rewriteWorkspace) {
      await persistActiveVolumeWorkspace(tx, novelId, normalized, version.id);
    } else {
      for (const [id, { row, data }] of chapterWrites) {
        if (!row || Object.keys(data).length === 0) continue;
        const expected = Object.fromEntries((Object.keys(data) as Array<keyof RangePlanFields>).map(field => [field, row[field]]));
        const saved = await tx.volumeChapterPlan.updateMany({
          where: { id, volumeId: row.volumeId, volume: { novelId }, ...expected },
          data,
        });
        if (saved.count !== 1) throw new AppError(`第 ${row.chapterOrder} 章大纲在保存时有变化，请刷新后重试。`, 409, { uiMessage: { key: "serviceErrors:theOutlineForChapterChangedWhileSavingRefreshAndTry", params: { value: String(row.chapterOrder) } } });
      }
    }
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
