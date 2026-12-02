import type { NovelAutoDirectorTaskSummary } from "@ai-novel/shared/types/novel";
import { i18n } from "../../i18n/index.ts";
import {
  resolveWorkflowDisplayStage,
  type WorkflowStepCatalogDisplayStage,
} from "@ai-novel/shared/types/directorWorkflowStepCatalog";

export interface HomeJourneyStage {
  id: string;
  label: string;
  status: "completed" | "current" | "upcoming";
}

const HOME_JOURNEY_GROUPS: readonly {
  id: string;
  label: "projectSetup" | "storyPlanning" | "worldCharacters" | "volumesChapters" | "proseWriting" | "quality";
  stages: readonly WorkflowStepCatalogDisplayStage[];
}[] = [
  { id: "setup", label: "projectSetup", stages: ["project_setup"] },
  { id: "story", label: "storyPlanning", stages: ["story_planning"] },
  { id: "world-cast", label: "worldCharacters", stages: ["world_setup", "character_setup"] },
  { id: "structure", label: "volumesChapters", stages: ["volume_strategy", "structured_outline"] },
  { id: "writing", label: "proseWriting", stages: ["chapter_execution"] },
  { id: "quality", label: "quality", stages: ["quality_repair"] },
] as const;

export function buildHomeJourney(task: NovelAutoDirectorTaskSummary | null): {
  stages: HomeJourneyStage[];
  progressPercent: number;
} {
  const progressPercent = task
    ? Math.max(0, Math.min(100, Math.round(task.progress * 100)))
    : 0;
  const displayStage = resolveWorkflowDisplayStage({
    checkpointType: task?.checkpointType,
    taskStatus: task?.status,
    currentStage: task?.currentStage,
  });
  const currentIndex = Math.max(0, HOME_JOURNEY_GROUPS.findIndex((group) => group.stages.includes(displayStage)));
  const completed = task?.status === "succeeded" && progressPercent >= 100;

  return {
    progressPercent,
    stages: HOME_JOURNEY_GROUPS.map((stage, index) => ({
      id: stage.id,
      label: i18n.t(stage.label, {ns: "home"}),
      status: completed || index < currentIndex
        ? "completed"
        : index === currentIndex
          ? "current"
          : "upcoming",
    })),
  };
}
