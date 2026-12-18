import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import type { VolumeTensionCurveReviewItem } from "@ai-novel/shared/types/director/volumeTensionCurve";

export interface ConflictLevelSnapshot {
  conflictLevel: number | null;
  conflictLevelSource: "user" | "ai" | null;
}

export type ConflictLevelDecision =
  | { kind: "unchanged" }
  | { kind: "update"; conflictLevel: number | null; conflictLevelSource: "user" | "ai" | null }
  | { kind: "reject"; code: "written_chapter" | "release_mismatch" };

export function normalizeConflictLevel(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export function normalizeConflictSource(value: string | null | undefined): "user" | "ai" | null {
  return value === "user" || value === "ai" ? value : null;
}

/** Saved prose uses the same empty-content rule as the V2 workspace. Whitespace is not prose. */
export function chapterContentHasProse(content: string | null | undefined): boolean {
  return hasChapterProse({ content: content ?? null });
}

/**
 * User edits store `user`. Handing a chapter back to AI keeps the saved number and stores `ai`.
 * A different number or an empty source cannot clear a user anchor. Missing values stay null.
 */
export function decideConflictLevelUpdate(input: {
  existing: ConflictLevelSnapshot;
  incoming: ConflictLevelSnapshot;
  hasWrittenProse: boolean;
}): ConflictLevelDecision {
  const existingLevel = normalizeConflictLevel(input.existing.conflictLevel);
  const incomingLevel = normalizeConflictLevel(input.incoming.conflictLevel);
  const existingSource = normalizeConflictSource(input.existing.conflictLevelSource);
  const incomingSource = normalizeConflictSource(input.incoming.conflictLevelSource);
  if (existingLevel === incomingLevel && existingSource === incomingSource) {
    return { kind: "unchanged" };
  }
  if (input.hasWrittenProse) {
    return { kind: "reject", code: "written_chapter" };
  }
  if (incomingSource === "ai") {
    if (existingLevel !== incomingLevel) {
      return { kind: "reject", code: "release_mismatch" };
    }
    return { kind: "update", conflictLevel: existingLevel, conflictLevelSource: "ai" };
  }
  if (existingSource === "user" && incomingSource !== "user") {
    return { kind: "reject", code: "release_mismatch" };
  }
  if (incomingSource === "user") {
    return { kind: "update", conflictLevel: incomingLevel, conflictLevelSource: "user" };
  }
  return { kind: "update", conflictLevel: incomingLevel, conflictLevelSource: null };
}

export function readSceneReaderExperience(sceneCards: string | null | undefined): {
  present: boolean;
  rewardLevel: string | null;
} {
  if (!sceneCards?.trim()) return { present: false, rewardLevel: null };
  try {
    return readExperienceValue(JSON.parse(sceneCards) as unknown);
  } catch {
    return { present: false, rewardLevel: null };
  }
}

function readExperienceValue(value: unknown): { present: boolean; rewardLevel: string | null } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { present: false, rewardLevel: null };
  }
  const record = value as Record<string, unknown>;
  const nested = record.readerExperience ?? record.readerExperienceContract ?? record.reader_experience;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const reward = (nested as Record<string, unknown>).rewardLevel;
    return {
      present: true,
      rewardLevel: typeof reward === "string" && reward.trim() ? reward.trim() : null,
    };
  }
  if (typeof record.rewardLevel === "string" && record.rewardLevel.trim()) {
    return { present: true, rewardLevel: record.rewardLevel.trim() };
  }
  return { present: false, rewardLevel: null };
}

export interface TensionReviewChapter {
  id: string;
  chapterId: string | null;
  chapterOrder: number;
  title: string;
  sceneCards: string | null;
  hasWrittenProse: boolean;
  changed: boolean;
}

/** Changed unwritten outlines, plus unwritten reader-experience contracts from the first changed chapter onward. */
export function buildTensionCurveReviewItems(chapters: TensionReviewChapter[]): VolumeTensionCurveReviewItem[] {
  const changedOrders = chapters.filter((chapter) => chapter.changed).map((chapter) => chapter.chapterOrder);
  if (changedOrders.length === 0) return [];
  const firstChangedOrder = Math.min(...changedOrders);
  const items: VolumeTensionCurveReviewItem[] = [];
  for (const chapter of [...chapters].sort((left, right) => left.chapterOrder - right.chapterOrder)) {
    if (chapter.hasWrittenProse) continue;
    if (chapter.changed) {
      items.push({
        kind: "chapter_outline",
        chapterPlanId: chapter.id,
        chapterId: chapter.chapterId,
        chapterOrder: chapter.chapterOrder,
        title: chapter.title,
        rewardLevel: null,
      });
    }
    if (chapter.chapterOrder < firstChangedOrder) continue;
    const experience = readSceneReaderExperience(chapter.sceneCards);
    if (!experience.present) continue;
    items.push({
      kind: "reader_experience_contract",
      chapterPlanId: chapter.id,
      chapterId: chapter.chapterId,
      chapterOrder: chapter.chapterOrder,
      title: chapter.title,
      rewardLevel: experience.rewardLevel,
    });
  }
  return items;
}

export interface TensionCurveContentPatch {
  chapterPlanId: string;
  chapterOrder: number;
  conflictLevel: number | null;
  conflictLevelSource: "user" | "ai" | null;
}

/** Patch only planned conflict fields inside the active volume version document. */
export function patchVolumeTensionContent(contentJson: string, patches: TensionCurveContentPatch[]): string {
  const document = JSON.parse(contentJson) as Record<string, unknown>;
  const byId = new Map(patches.map((patch) => [patch.chapterPlanId, patch]));
  const byOrder = new Map(patches.map((patch) => [patch.chapterOrder, patch]));
  const volumes = Array.isArray(document.volumes) ? document.volumes : [];
  for (const volume of volumes) {
    if (!volume || typeof volume !== "object") continue;
    const chapters = (volume as { chapters?: unknown }).chapters;
    if (!Array.isArray(chapters)) continue;
    for (const chapter of chapters) {
      if (!chapter || typeof chapter !== "object") continue;
      const record = chapter as Record<string, unknown>;
      const patch = typeof record.id === "string" ? byId.get(record.id) : undefined;
      if (!patch) continue;
      record.conflictLevel = patch.conflictLevel;
      record.conflictLevelSource = patch.conflictLevelSource;
    }
  }
  patchDerivedConflictLevels(document, byOrder);
  return JSON.stringify(document);
}

function patchDerivedConflictLevels(document: Record<string, unknown>, byOrder: Map<number, TensionCurveContentPatch>): void {
  if (typeof document.derivedStructuredOutline !== "string" || !document.derivedStructuredOutline.trim()) return;
  let derived: unknown;
  try {
    derived = JSON.parse(document.derivedStructuredOutline);
  } catch {
    return;
  }
  if (!derived || typeof derived !== "object" || Array.isArray(derived)) return;
  const volumes = (derived as { volumes?: unknown }).volumes;
  if (!Array.isArray(volumes)) return;
  for (const volume of volumes) {
    if (!volume || typeof volume !== "object") continue;
    const chapters = (volume as { chapters?: unknown }).chapters;
    if (!Array.isArray(chapters)) continue;
    for (const chapter of chapters) {
      if (!chapter || typeof chapter !== "object") continue;
      const record = chapter as Record<string, unknown>;
      const order = typeof record.order === "number" ? record.order : null;
      if (order == null) continue;
      const patch = byOrder.get(order);
      if (!patch) continue;
      record.conflict_level = patch.conflictLevel;
    }
  }
  document.derivedStructuredOutline = JSON.stringify(derived, null, 2);
}
