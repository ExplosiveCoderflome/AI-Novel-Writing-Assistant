import type { VolumeChapterPlan } from "../types/novel";

export interface SyncComparableExecutionChapter {
  order: number;
  title: string;
  expectation?: string | null;
  targetWordCount?: number | null;
  conflictLevel?: number | null;
  revealLevel?: number | null;
  mustAvoid?: string | null;
  taskSheet?: string | null;
  sceneCards?: string | null;
}

// Only fields with a Chapter column may trigger an execution update or a prose clear.
export const syncedChapterFields = [
  { planField: "title", dbColumn: "title", label: "标题" },
  { planField: "summary", dbColumn: "expectation", label: "摘要" },
  { planField: "targetWordCount", dbColumn: "targetWordCount", label: "目标字数" },
  { planField: "conflictLevel", dbColumn: "conflictLevel", label: "冲突等级" },
  { planField: "revealLevel", dbColumn: "revealLevel", label: "揭露等级" },
  { planField: "mustAvoid", dbColumn: "mustAvoid", label: "禁止事项" },
  { planField: "taskSheet", dbColumn: "taskSheet", label: "任务单" },
  { planField: "sceneCards", dbColumn: "sceneCards", label: "场景预算" },
] as const;

export type SyncedPlanField = typeof syncedChapterFields[number]["planField"];
type SyncValue = string | number | null | undefined;

export function normalizeSyncValue(value: SyncValue): string | number | null {
  return typeof value === "string" ? value.trim() || null : value ?? null;
}

export function chapterSyncFields(
  chapter: VolumeChapterPlan,
  existing?: SyncComparableExecutionChapter,
) {
  return syncedChapterFields.map((spec) => {
    const expectedValue = existing?.[spec.dbColumn];
    const nextValue = spec.planField === "taskSheet" ? chapter.taskSheet?.trim() || null : chapter[spec.planField] ?? null;
    const comparable = spec.dbColumn !== "sceneCards" || expectedValue !== undefined;
    return {
      ...spec,
      nextValue,
      expectedValue,
      changed: comparable && normalizeSyncValue(expectedValue) !== normalizeSyncValue(nextValue),
    };
  });
}

export function getSyncedChapterChangedFields(
  existing: SyncComparableExecutionChapter,
  chapter: VolumeChapterPlan,
  action: "update" | "move",
): string[] {
  const changed = action === "move" ? ["章节顺序"] : [];
  for (const spec of chapterSyncFields(chapter, existing)) {
    if (spec.changed) changed.push(spec.label);
  }
  return changed;
}
