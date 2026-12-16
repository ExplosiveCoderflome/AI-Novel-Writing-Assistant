import type { Chapter } from "@ai-novel/shared/types/novel";
import type { DirectorWorkspaceChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import { locateEvidenceParagraph } from "../changes/proseEvidenceLocate.ts";

export interface DirectorEditorRevisionFocus {
  key: string;
  title: string;
  detail?: string;
  instruction: string;
  quote?: string | null;
  paragraph?: number | null;
}

export type DirectorEditorLeaveAction =
  | "blocked_busy"
  | "confirm_leave"
  | "close_immediately";

export function resolveDirectorEditorLeaveAction(state: {
  isDirty: boolean;
  isBusy: boolean;
  hasCandidate: boolean;
}): DirectorEditorLeaveAction {
  if (state.isBusy) {
    return "blocked_busy";
  }
  if (state.isDirty || state.hasCandidate) {
    return "confirm_leave";
  }
  return "close_immediately";
}

export function toEditorChapterFromWorkspaceProse(
  novelId: string,
  prose: DirectorWorkspaceChapterProse,
): Chapter {
  const updatedAt = prose.updatedAt;
  const generationState = prose.status === "completed"
    ? "approved"
    : prose.hasContent
      ? "drafted"
      : "planned";
  const chapterStatus = prose.status === "generating"
    ? "generating"
    : prose.status === "completed"
      ? "completed"
      : prose.hasContent
        ? "pending_review"
        : "unplanned";
  return {
    id: prose.id,
    novelId,
    title: prose.title,
    content: prose.content ?? "",
    order: prose.order,
    generationState,
    chapterStatus,
    targetWordCount: prose.executionPlan?.targetWordCount ?? null,
    taskSheet: prose.executionPlan?.taskSheet ?? null,
    sceneCards: prose.executionPlan?.sceneCards ?? null,
    mustAvoid: prose.executionPlan?.mustAvoid ?? null,
    riskFlags: prose.qualityDebt ? JSON.stringify({ qualityDebt: prose.qualityDebt }) : null,
    authorProvenance: prose.authorProvenance,
    humanEditedAt: prose.humanEditedAt,
    createdAt: updatedAt,
    updatedAt,
  };
}

/**
 * Resolves a stage-recap quote or explicit paragraph hint into a 1-based paragraph number
 * inside normalized chapter prose without modifying content.
 */
export function resolveRevisionFocusParagraph(
  content: string,
  focus: Pick<DirectorEditorRevisionFocus, "quote" | "paragraph">,
): { paragraph: number; matchedByQuote: boolean } | null {
  const normalized = content.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return null;
  }
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((text, index) => ({ index, text: text.trim() }))
    .filter((item) => item.text.length > 0);
  if (paragraphs.length === 0) {
    return null;
  }

  const quote = focus.quote?.trim();
  if (quote) {
    const located = locateEvidenceParagraph(paragraphs, [quote]);
    if (located && Number.isInteger(located.paragraphIndex)) {
      return { paragraph: located.paragraphIndex + 1, matchedByQuote: true };
    }
  }

  if (typeof focus.paragraph === "number" && Number.isInteger(focus.paragraph)) {
    const clamped = Math.max(1, Math.min(paragraphs.length, focus.paragraph));
    return { paragraph: clamped, matchedByQuote: false };
  }

  return { paragraph: 1, matchedByQuote: false };
}
