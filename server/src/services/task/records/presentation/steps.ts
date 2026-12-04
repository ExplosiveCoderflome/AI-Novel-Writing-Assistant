import type {TaskStatus,UnifiedTaskStep} from "@ai-novel/shared/types/task";
import {getTaskStepDefinitions,type TaskStepDefinition} from "@ai-novel/shared/taskUi";

export const BOOK_ANALYSIS_STEPS=getTaskStepDefinitions("book_analysis");

export const NOVEL_PIPELINE_STEPS=getTaskStepDefinitions("novel_pipeline");

export const KNOWLEDGE_DOCUMENT_STEPS=getTaskStepDefinitions("knowledge_document");

export const IMAGE_TASK_STEPS=getTaskStepDefinitions("image_generation");

export const STYLE_EXTRACTION_TASK_STEPS=getTaskStepDefinitions("style_extraction");

export const NOVEL_WORKFLOW_STAGE_STEPS=getTaskStepDefinitions("novel_workflow");

function resolveStageIndex(
  definitions: ReadonlyArray<TaskStepDefinition>,
  currentStage: string | null | undefined,
): number {
  if (!currentStage) {
    return 0;
  }
  const index = definitions.findIndex((item) => item.key === currentStage);
  return index >= 0 ? index : 0;
}

export function buildSteps(
  definitions: ReadonlyArray<TaskStepDefinition>,
  status: TaskStatus,
  currentStage: string | null | undefined,
  createdAt: string,
  updatedAt: string,
): UnifiedTaskStep[] {
  const stageIndex = resolveStageIndex(definitions, currentStage);
  return definitions.map((item, index) => {
    let stepStatus: UnifiedTaskStep["status"] = "idle";
    if (status === "queued") {
      stepStatus = index === 0 ? "running" : "idle";
    } else if (status === "running" || status === "waiting_approval") {
      if (index < stageIndex) {
        stepStatus = "succeeded";
      } else if (index === stageIndex) {
        stepStatus = status === "waiting_approval" ? "cancelled" : "running";
      }
    } else if (status === "succeeded") {
      stepStatus = "succeeded";
    } else if (status === "failed") {
      if (index < stageIndex) {
        stepStatus = "succeeded";
      } else if (index === stageIndex) {
        stepStatus = "failed";
      }
    } else if (status === "cancelled") {
      if (index < stageIndex) {
        stepStatus = "succeeded";
      } else if (index === stageIndex) {
        stepStatus = "cancelled";
      }
    }

    return {
      key: item.key,
      label: item.label,
      ...(item.labelUiMessage?{labelUiMessage:item.labelUiMessage}:{}),
      status: stepStatus,
      startedAt: stepStatus === "idle" ? null : createdAt,
      updatedAt: stepStatus === "idle" ? null : updatedAt,
    };
  });
}
