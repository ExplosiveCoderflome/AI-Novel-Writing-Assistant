import { createHash } from "node:crypto";
import type { VolumePlan } from "@ai-novel/shared/types/novel";
import type {
  NovelSnapshotChapterImpact,
  NovelSnapshotRestoreChapterField,
} from "@ai-novel/shared/types/novelSnapshot";
import type { WriteGuardItemOutcome } from "@ai-novel/shared/types/writeGuard";
import { AppError } from "../../../middleware/errorHandler";
import { resolveChapterAuthorProvenance } from "../chapterEditor/domain/chapterProvenance";
import { evaluateWriteGuard } from "../writeGuard";
import {
  normalizeSnapshotText as normalizeText,
  type StoredNovelSnapshotChapter,
} from "./novelSnapshotPayload";

export interface ChapterRestoreEvaluation {
  titleChanged: boolean;
  orderChanged: boolean;
  contentChanged: boolean;
  changed: boolean;
  provenance: ReturnType<typeof resolveChapterAuthorProvenance>;
  manualLocked: boolean;
  humanEdited: boolean;
  excludedBySelection: boolean;
  outcome: WriteGuardItemOutcome;
  defaultAction: NovelSnapshotChapterImpact["defaultAction"];
}

export function extractPlannedChapterFields(
  evaluation: ChapterRestoreEvaluation,
  snapChapter: StoredNovelSnapshotChapter,
  orderBlocked: boolean,
): NovelSnapshotRestoreChapterField[] {
  const fields: NovelSnapshotRestoreChapterField[] = [];
  if (evaluation.titleChanged && snapChapter.title != null) fields.push("title");
  if (evaluation.orderChanged && !orderBlocked && snapChapter.order != null) fields.push("order");
  if (evaluation.contentChanged && snapChapter.content != null) fields.push("content");
  return fields;
}

export function evaluateChapterRestoreDecision(params: {
  current: {
    id: string;
    order: number;
    title: string;
    content: string | null;
    authorProvenance: string | null;
    humanEditedAt: Date | null;
  };
  snapChapter: StoredNovelSnapshotChapter;
  selectedChapterSet: ReadonlySet<string> | null;
  preserveManualLocked: boolean;
  skipUnchanged: boolean;
  isPreview: boolean;
}): ChapterRestoreEvaluation {
  const { current, snapChapter, selectedChapterSet, preserveManualLocked, skipUnchanged, isPreview } = params;
  const provenance = resolveChapterAuthorProvenance(current);
  const manualLocked = provenance === "human_locked";
  const humanEdited = provenance === "human_edited" || provenance === "human_locked";
  const titleChanged = snapChapter.title !== undefined && snapChapter.title !== current.title;
  const orderChanged = snapChapter.order !== undefined && snapChapter.order !== current.order;
  const contentChanged = snapChapter.content !== undefined
    && normalizeText(snapChapter.content) !== normalizeText(current.content);
  const changed = titleChanged || orderChanged || contentChanged;
  const excludedBySelection = Boolean(selectedChapterSet && !selectedChapterSet.has(current.id));
  const willSkipLocked = manualLocked && preserveManualLocked && changed;

  const defaultAction: NovelSnapshotChapterImpact["defaultAction"] = !changed
    ? "unchanged"
    : willSkipLocked
      ? "skip_locked"
      : "restore";

  if (excludedBySelection) {
    return {
      titleChanged,
      orderChanged,
      contentChanged,
      changed,
      provenance,
      manualLocked,
      humanEdited,
      excludedBySelection,
      defaultAction,
      outcome: evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: current.id,
        field: "content",
        label: `第 ${current.order} 章《${current.title}》`,
        duplicateOrNoop: true,
        duplicateOrNoopReason: isPreview
          ? "未选中恢复该章节，将保留当前内容。"
          : "未选中恢复该章节，已保留当前内容。",
        canRegenerate: false,
      }),
    };
  }

  const primaryField = contentChanged ? "content" : titleChanged ? "title" : orderChanged ? "order" : "content";
  const currentValue = primaryField === "content"
    ? (current.content ?? "")
    : primaryField === "title"
      ? current.title
      : String(current.order);
  const nextValue = primaryField === "content"
    ? (snapChapter.content ?? current.content ?? "")
    : primaryField === "title"
      ? (snapChapter.title ?? current.title)
      : String(snapChapter.order ?? current.order);

  const outcome = evaluateWriteGuard({
    targetType: "chapter_prose",
    targetId: current.id,
    field: primaryField,
    label: `第 ${current.order} 章《${current.title}》`,
    currentValue,
    nextValue,
    manualLock: willSkipLocked,
    manualLockReason: isPreview
      ? "该章节已人工锁定，已自动保留作者正文。"
      : "该章节已人工锁定，已保留当前正文。",
    duplicateOrNoop: skipUnchanged && !changed,
    duplicateOrNoopReason: isPreview
      ? "章节标题、章序与正文均无变化，恢复时将跳过。"
      : "章节无变化，已跳过覆盖。",
    normalizeWhitespace: false,
    canRegenerate: false,
  });

  return {
    titleChanged,
    orderChanged,
    contentChanged,
    changed,
    provenance,
    manualLocked,
    humanEdited,
    excludedBySelection,
    defaultAction,
    outcome,
  };
}

export function evaluateVolumePlanRestoreDecision(params: {
  novelId: string;
  hasSnapshotVolumePlan: boolean;
  volumeCount: number;
  chapterPlanCount: number;
  restoreVolumePlan: boolean;
  forceRestoreVolumePlan: boolean;
  snapshotVersionId: string | null;
  currentVersionId: string | null;
  isPreview: boolean;
}): WriteGuardItemOutcome | null {
  const {
    novelId,
    hasSnapshotVolumePlan,
    volumeCount,
    chapterPlanCount,
    restoreVolumePlan,
    forceRestoreVolumePlan,
    snapshotVersionId,
    currentVersionId,
    isPreview,
  } = params;
  if (!hasSnapshotVolumePlan) return null;
  return evaluateWriteGuard({
    targetType: "volume_plan",
    targetId: currentVersionId ?? novelId,
    field: "volumes",
    label: `分卷规划（${volumeCount} 卷 / ${chapterPlanCount} 章纲）`,
    sourceVersion: forceRestoreVolumePlan ? null : snapshotVersionId,
    currentVersion: forceRestoreVolumePlan ? null : currentVersionId,
    duplicateOrNoop: !restoreVolumePlan,
    duplicateOrNoopReason: isPreview
      ? "已选择仅恢复正文与大纲，跳过分卷规划覆盖。"
      : "已跳过分卷规划恢复，保留当前规划。",
    canRegenerate: false,
  });
}

export function isOutlineProtectionError(error: unknown): boolean {
  if (error instanceof AppError && error.statusCode === 409) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /大纲|保留字段|人工锁定|受保护|outline|preserved|locked/i.test(message);
}

function normText(value: string | null | undefined): string {
  return String(value ?? "").replace(/\r\n?/g, "\n").trim();
}

/**
 * Computes a deterministic content digest over all author-editable fields of a volume plan
 * so snapshot restore can detect in-place edits made within the SAME active volume version
 * after the pre-restore backup was taken (preventing silent overwrite of post-backup edits).
 */
export function computeVolumePlanContentDigest(volumes: readonly VolumePlan[] | null | undefined): string {
  const canonical = (volumes ?? [])
    .map((vol) => ({
      id: vol.id,
      sortOrder: vol.sortOrder,
      title: normText(vol.title),
      summary: normText(vol.summary),
      openingHook: normText(vol.openingHook),
      mainPromise: normText(vol.mainPromise),
      primaryPressureSource: normText(vol.primaryPressureSource),
      coreSellingPoint: normText(vol.coreSellingPoint),
      escalationMode: normText(vol.escalationMode),
      protagonistChange: normText(vol.protagonistChange),
      midVolumeRisk: normText(vol.midVolumeRisk),
      climax: normText(vol.climax),
      payoffType: normText(vol.payoffType),
      nextVolumeHook: normText(vol.nextVolumeHook),
      resetPoint: normText(vol.resetPoint),
      openPayoffs: [...(vol.openPayoffs ?? [])].map((item) => normText(item)),
      chapters: (vol.chapters ?? [])
        .map((chap) => ({
          id: chap.id,
          chapterOrder: chap.chapterOrder,
          beatKey: normText(chap.beatKey),
          title: normText(chap.title),
          summary: normText(chap.summary),
          purpose: normText(chap.purpose),
          exclusiveEvent: normText(chap.exclusiveEvent),
          endingState: normText(chap.endingState),
          nextChapterEntryState: normText(chap.nextChapterEntryState),
          conflictLevel: chap.conflictLevel ?? null,
          conflictLevelSource: chap.conflictLevelSource ?? null,
          revealLevel: chap.revealLevel ?? null,
          targetWordCount: chap.targetWordCount ?? null,
          mustAvoid: normText(chap.mustAvoid),
          taskSheet: normText(chap.taskSheet),
          sceneCards: normText(chap.sceneCards),
          styleContract: normText(chap.styleContract),
          payoffRefs: [...(chap.payoffRefs ?? [])].map((item) => normText(item)),
          plannedCharacterIds: chap.plannedCharacterIds ? [...chap.plannedCharacterIds] : null,
        }))
        .sort((a, b) => a.chapterOrder - b.chapterOrder || a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export interface PlannedOrderCandidate {
  chapterId: string;
  currentOrder: number;
  targetOrder: number;
}

/**
 * Fixed-point collision resolver: ensures no chapter's target order collides with any
 * reserved/locked/unselected/conflicted chapter or with another restoring chapter's target order.
 */
export function resolveChapterOrderCollisions(params: {
  allChapters: Array<{ id: string; order: number }>;
  plannedCandidates: PlannedOrderCandidate[];
}): Set<string> {
  const candidateById = new Map(params.plannedCandidates.map((item) => [item.chapterId, item]));
  const reservedOrders = new Map<number, string>();
  for (const chapter of params.allChapters) {
    if (!candidateById.has(chapter.id)) {
      reservedOrders.set(chapter.order, chapter.id);
    }
  }
  const activeIds = new Set(candidateById.keys());
  const blockedIds = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    const targetCount = new Map<number, number>();
    for (const id of activeIds) {
      const candidate = candidateById.get(id)!;
      targetCount.set(candidate.targetOrder, (targetCount.get(candidate.targetOrder) ?? 0) + 1);
    }
    for (const id of [...activeIds]) {
      const candidate = candidateById.get(id)!;
      if (reservedOrders.has(candidate.targetOrder) || (targetCount.get(candidate.targetOrder) ?? 0) > 1) {
        activeIds.delete(id);
        blockedIds.add(id);
        reservedOrders.set(candidate.currentOrder, id);
        changed = true;
      }
    }
  }
  return blockedIds;
}

/**
 * Partitions order-changing chapters into connected swap/shift components so any chapters
 * that occupy each other's order slots are committed or rolled back atomically together.
 */
export function groupOrderSwapComponents<T extends PlannedOrderCandidate>(items: readonly T[]): T[][] {
  if (items.length === 0) return [];
  const byCurrentOrder = new Map<number, number[]>();
  const byTargetOrder = new Map<number, number[]>();
  items.forEach((item, index) => {
    const curList = byCurrentOrder.get(item.currentOrder) ?? [];
    curList.push(index);
    byCurrentOrder.set(item.currentOrder, curList);
    const tgtList = byTargetOrder.get(item.targetOrder) ?? [];
    tgtList.push(index);
    byTargetOrder.set(item.targetOrder, tgtList);
  });

  const visited = new Set<number>();
  const components: T[][] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (visited.has(i)) continue;
    const queue = [i];
    visited.add(i);
    const group: T[] = [];
    while (queue.length > 0) {
      const idx = queue.shift()!;
      const node = items[idx];
      group.push(node);
      const neighbors = [
        ...(byCurrentOrder.get(node.targetOrder) ?? []),
        ...(byTargetOrder.get(node.currentOrder) ?? []),
        ...(byTargetOrder.get(node.targetOrder) ?? []),
      ];
      for (const nextIdx of neighbors) {
        if (!visited.has(nextIdx)) {
          visited.add(nextIdx);
          queue.push(nextIdx);
        }
      }
    }
    components.push(group);
  }
  return components;
}
