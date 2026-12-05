import type { DirectorLockScope } from "@ai-novel/shared/types/novelDirector";
import type { DirectorDashboardMode, DirectorTaskSnapshot } from "@ai-novel/shared/types/directorRuntime";
import type { NovelEditTakeoverState } from "../../components/NovelEditView.types";
import { scopeFromWorkspaceTab } from "../../novelWorkspaceNavigation";

export function mapDashboardModeToTakeoverMode(mode: DirectorDashboardMode | null | undefined): NovelEditTakeoverState["mode"] | null {
  switch (mode) {
    case "running":
    case "queued":
    case "completed":
      return "running";
    case "waiting_user":
      return "waiting";
    case "recovering":
      return "action_required";
    case "failed":
      return "failed";
    case "idle":
      return "loading";
    default:
      return null;
  }
}

export function scopeFromTab(tab: string): DirectorLockScope | null {
  return scopeFromWorkspaceTab(tab);
}

export function resolveDirectorConsistencyIssue(input: {
  checkpointType: string | null | undefined;
  characterCount: number;
  chapterCount: number;
}): "missing_characters" | "missing_chapters" | null {
  if (input.checkpointType !== "chapter_batch_ready") {
    return null;
  }
  if (input.characterCount === 0) {
    return "missing_characters";
  }
  if (input.chapterCount === 0) {
    return "missing_chapters";
  }
  return null;
}

export function takeoverDismissStorageKey(novelId: string): string {
  return `novel-edit:takeover-dismissed:${novelId}`;
}

export function resolveActiveStructuredOutlineChapterId(snapshot: DirectorTaskSnapshot | null): string {
  if (!snapshot) {
    return "";
  }
  const activeRuntimeStep = snapshot.runtime?.steps.find((step) => (
    step.idempotencyKey === snapshot.activeStep?.idempotencyKey
  ));
  if (
    activeRuntimeStep?.nodeKey === "structured_outline.chapter_detail_bundle"
    && activeRuntimeStep.targetType === "chapter"
    && activeRuntimeStep.targetId?.trim()
  ) {
    return activeRuntimeStep.targetId.trim();
  }
  const latestStructuredChapterStep = [...(snapshot.runtime?.steps ?? [])].reverse().find((step) => (
    step.nodeKey === "structured_outline.chapter_detail_bundle"
    && step.status === "running"
    && step.targetType === "chapter"
    && step.targetId?.trim()
  ));
  return latestStructuredChapterStep?.targetId?.trim() ?? "";
}
