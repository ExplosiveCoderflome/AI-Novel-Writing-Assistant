import type { VolumeBeat, VolumeChapterPlan } from "@ai-novel/shared/types/novel";
import type { VolumeTensionCurveChange } from "@ai-novel/shared/types/director/volumeTensionCurve";
import type { TensionCurvePoint, TensionCurveSeries, TensionCurveViewportOption } from "@/components/tensionCurve/tensionCurveTypes";

export interface VolumeTensionCurveModel {
  series: TensionCurveSeries[];
  viewportOptions: TensionCurveViewportOption[];
  hasConflictValues: boolean;
  hasRevealValues: boolean;
}

export function buildVolumeTensionCurveModel(input: {
  chapters: VolumeChapterPlan[];
  beats: VolumeBeat[];
  includeRevealSeries: boolean;
  lockedChapterIds?: ReadonlySet<string>;
  labels: {
    conflict: string;
    reveal: string;
    wholeVolume: string;
  };
}): VolumeTensionCurveModel {
  const ordered = [...input.chapters].sort((left, right) => left.chapterOrder - right.chapterOrder);
  const hasConflictValues = ordered.some((chapter) => typeof chapter.conflictLevel === "number");
  const hasRevealValues = ordered.some((chapter) => typeof chapter.revealLevel === "number");

  const series: TensionCurveSeries[] = [
    {
      id: "conflictLevel",
      label: input.labels.conflict,
      color: "#2563eb",
      editable: false,
      points: ordered.map((chapter) => ({
        id: chapter.id,
        chapterOrder: chapter.chapterOrder,
        title: chapter.title,
        value: typeof chapter.conflictLevel === "number" ? chapter.conflictLevel : null,
        source: chapter.conflictLevelSource ?? null,
        beatKey: chapter.beatKey ?? null,
        locked: input.lockedChapterIds?.has(chapter.id) === true,
      })),
    },
  ];

  if (input.includeRevealSeries && hasRevealValues) {
    series.push({
      id: "revealLevel",
      label: input.labels.reveal,
      color: "#0f766e",
      editable: false,
      points: ordered.map((chapter) => ({
        id: chapter.id,
        chapterOrder: chapter.chapterOrder,
        title: chapter.title,
        value: typeof chapter.revealLevel === "number" ? chapter.revealLevel : null,
        source: null,
        beatKey: chapter.beatKey ?? null,
        locked: input.lockedChapterIds?.has(chapter.id) === true,
      })),
    });
  }

  const viewportOptions: TensionCurveViewportOption[] = [
    { key: "all", label: input.labels.wholeVolume },
    ...input.beats.map((beat) => ({
      key: beat.key,
      label: beat.title || beat.label,
    })),
  ];

  return {
    series,
    viewportOptions,
    hasConflictValues,
    hasRevealValues,
  };
}

export function toEditableConflictSeries(series: TensionCurveSeries[]): TensionCurveSeries[] {
  return series.map((item) => ({
    ...item,
    editable: item.id === "conflictLevel",
  }));
}

/** A drag pins the new number. Locked chapters stay unchanged. */
export function applyTensionCurvePointEdit(
  points: TensionCurvePoint[],
  pointId: string,
  value: number,
): TensionCurvePoint[] {
  return points.map((point) => {
    if (point.id !== pointId || point.locked) return point;
    return { ...point, value, source: "user" };
  });
}

/**
 * Hand a chapter back against the saved baseline, not the unsaved drag.
 * A saved user anchor returns at that saved number. A drag on an AI or empty point is discarded.
 */
export function handBackTensionCurvePoints(
  draft: TensionCurvePoint[],
  baseline: TensionCurvePoint[],
  pointIds: ReadonlySet<string>,
): TensionCurvePoint[] {
  const savedById = new Map(baseline.map((point) => [point.id, point]));
  return draft.map((point) => {
    if (!pointIds.has(point.id) || point.locked) return point;
    const saved = savedById.get(point.id);
    if (!saved || saved.locked) return point;
    if (saved.source === "user" && typeof saved.value === "number") {
      return { ...point, value: saved.value, source: "ai" };
    }
    return { ...saved };
  });
}

export function buildVolumeTensionCurveChanges(
  baseline: TensionCurvePoint[],
  draft: TensionCurvePoint[],
): VolumeTensionCurveChange[] {
  const baseById = new Map(baseline.map((point) => [point.id, point]));
  const changes: VolumeTensionCurveChange[] = [];
  for (const point of draft) {
    if (point.locked) continue;
    const previous = baseById.get(point.id);
    if (!previous || previous.locked) continue;
    const nextValue = typeof point.value === "number" ? point.value : null;
    const previousValue = typeof previous.value === "number" ? previous.value : null;
    const nextSource = point.source ?? null;
    const previousSource = previous.source ?? null;
    if (nextValue === previousValue && nextSource === previousSource) continue;
    changes.push({
      chapterPlanId: point.id,
      expected: {
        chapterOrder: previous.chapterOrder,
        conflictLevel: previousValue,
        conflictLevelSource: previousSource,
      },
      conflictLevel: nextValue,
      conflictLevelSource: nextSource,
    });
  }
  return changes;
}
