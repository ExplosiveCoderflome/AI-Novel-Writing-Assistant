import {
  filterRedLinesForStage,
  resolveRoadmapStageIdForChapter,
  type ScopedRedLine,
} from "@ai-novel/shared/types/bookContractRedLines";
import { extractBookRoadmapFromConstraintEngineJson } from "../storyMacro/storyMacroPlanSchema";

export function chapterRedLineTexts(
  rules: readonly ScopedRedLine[],
  constraintEngineJson: string | null | undefined,
  order: number,
  estimatedChapterCount: number | null | undefined,
): string[] {
  const roadmap = extractBookRoadmapFromConstraintEngineJson(constraintEngineJson);
  const stageId = resolveRoadmapStageIdForChapter(roadmap?.stages, order, estimatedChapterCount);
  return filterRedLinesForStage(rules, stageId).map((item) => item.text);
}
