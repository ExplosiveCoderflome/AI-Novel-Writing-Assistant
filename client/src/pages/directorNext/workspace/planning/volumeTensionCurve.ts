import type { VolumeBeat, VolumeChapterPlan } from "@ai-novel/shared/types/novel";
import type { TensionCurveSeries, TensionCurveViewportOption } from "@/components/tensionCurve/tensionCurveTypes";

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
