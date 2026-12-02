import { i18n } from "@/i18n";

const stageMessages = {
  assemble_context: "presentation.assembleContext", queued: "presentation.assembleContext",
  generate_task_sheet: "presentation.generateTaskSheet",
  generate_scene_cards: "presentation.generateSceneBeats",
  generate_content: "presentation.generateContent", generating_chapters: "presentation.generateContent",
  quality_check: "presentation.qualityCheck", reviewing: "presentation.qualityCheck",
  auto_repair: "presentation.autoRepair", repairing: "presentation.autoRepair",
  update_memory: "presentation.updateMemory", finalizing: "presentation.updateMemory",
} as const;
const statusMessages = {
  queued: "presentation.queued", running: "presentation.running", paused: "presentation.paused",
  succeeded: "presentation.succeeded", failed: "presentation.jobFailed", cancelled: "presentation.cancelled",
} as const;

function isStage(value: string): value is keyof typeof stageMessages {
  return Object.hasOwn(stageMessages, value);
}
function isStatus(value: string): value is keyof typeof statusMessages {
  return Object.hasOwn(statusMessages, value);
}

export function presentPipelineStage(value: string | null | undefined, fallback = value || "-"): string {
  return value && isStage(value) ? i18n.t(stageMessages[value], {ns: "novelPipelineTab"}) : fallback;
}
export function presentPipelineStatus(value: string): string {
  return isStatus(value) ? i18n.t(statusMessages[value], {ns: "novelPipelineTab"}) : value;
}
