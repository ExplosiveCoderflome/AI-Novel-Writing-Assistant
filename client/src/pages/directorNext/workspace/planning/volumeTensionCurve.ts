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

/** A drag pins the current number. Handing back to AI keeps that number and only changes the source. */
export function applyTensionCurvePointEdit(
  points: TensionCurvePoint[],
  pointId: string,
  value: number,
  source: "user" | "ai",
): TensionCurvePoint[] {
  return points.map((point) => {
    if (point.id !== pointId || point.locked) return point;
    if (source === "ai") {
      if (point.source !== "user" || typeof point.value !== "number") return point;
      return { ...point, source: "ai" };
    }
    return { ...point, value, source: "user" };
  });
}

export function releaseTensionCurvePoints(
  points: TensionCurvePoint[],
  pointIds: ReadonlySet<string>,
): TensionCurvePoint[] {
  return points.map((point) => {
    if (!pointIds.has(point.id) || point.locked) return point;
    if (point.source !== "user" || typeof point.value !== "number") return point;
    return { ...point, source: "ai" };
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
      conflictLevel: nextValue,
      conflictLevelSource: nextSource,
    });
  }
  return changes;
}
