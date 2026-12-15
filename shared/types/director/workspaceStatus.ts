import type { ChapterQualityDebtDetails } from "../chapterQualityLoop";
import type { ChapterAuthorProvenance } from "../novel";

/**
 * Unified chapter prose availability & workspace revision contracts (T02 / T03 / T06).
 *
 * Explicitly separates:
 * - "loaded": prose is present in the DTO (`hasContent === true`, `content` populated)
 * - "unloaded": prose exists on the server (`hasContent === true`, `content` omitted to save payload)
 * - "empty": chapter has no effective non-whitespace prose (`hasContent === false`, `content === null`)
 */
export type ChapterContentAvailability = "loaded" | "unloaded" | "empty";

export type DirectorWorkspaceProseMode = "full" | "summary";

export interface ChapterProseStatusFields {
  hasContent?: boolean;
  contentAvailability?: ChapterContentAvailability;
  contentHash?: string | null;
  contentVersion?: string;
  content?: string | null;
  wordCount?: number;
}

export type DirectorWorkspaceChapterStatus =
  | "waiting_planning"
  | "waiting_writing"
  | "generating"
  | "reviewing"
  | "completed"
  | "quality_debt"
  | "replan_required";

export interface DirectorWorkspaceChapterProse {
  id: string;
  order: number;
  title: string;
  content: string | null;
  hasContent: boolean;
  contentAvailability: ChapterContentAvailability;
  contentHash: string | null;
  contentVersion: string;
  status: DirectorWorkspaceChapterStatus;
  qualityDebt: ChapterQualityDebtDetails | null;
  wordCount: number;
  updatedAt: string;
  authorProvenance: ChapterAuthorProvenance;
  humanEditedAt: string | null;
  activeManuscriptProjectId: string | null;
  executionPlan?: {
    taskSheet: string | null;
    sceneCards: string | null;
    targetWordCount: number | null;
    mustAvoid: string | null;
  };
}

export interface DirectorWorkspaceChaptersBatchResponse {
  activeManuscriptProjectId: string | null;
  chapters: DirectorWorkspaceChapterProse[];
}

export interface DirectorWorkspaceRevisionSummary {
  novelId: string;
  directorVersion: "v1" | "v2";
  directorEpoch: number;
  activeManuscriptProjectId: string | null;
  worldId: string | null;
  workspaceRevision: string;
  chaptersRevision: string;
  planningRevision: string;
  materialsRevision: string;
  reviewRevision: string;
  chapterCount: number;
  /**
   * Populated from exact JS-trimmed prose during full workspace reads.
   * Intentionally omitted by lightweight `/workspace/status` and unchanged `/workspace/delta`
   * probes so the database never touches or scans the `Chapter.content` column.
   */
  writtenChapterCount?: number;
  totalWordCount?: number;
  directorStatus: string | null;
  activeRunId: string | null;
}

export type DirectorWorkspaceDeltaResponse<TWorkspace = unknown> =
  | {
    changed: false;
    revision: DirectorWorkspaceRevisionSummary;
  }
  | {
    changed: true;
    revision: DirectorWorkspaceRevisionSummary;
    workspace: TWorkspace;
  };

/**
 * Authoritative check for whether a chapter has saved non-empty prose.
 * Never misclassifies an unloaded chapter (`content === null`, `hasContent === true`) as empty.
 */
export function hasChapterProse(chapter: ChapterProseStatusFields | null | undefined): boolean {
  if (!chapter) return false;
  if (typeof chapter.hasContent === "boolean") {
    return chapter.hasContent;
  }
  if (chapter.contentAvailability === "loaded" || chapter.contentAvailability === "unloaded") {
    return true;
  }
  if (chapter.contentAvailability === "empty") {
    return false;
  }
  return Boolean(chapter.content?.trim());
}

/**
 * Returns true when a chapter is known to have saved prose on the server,
 * but its prose body was intentionally omitted from the current lightweight payload.
 */
export function isChapterContentUnloaded(chapter: ChapterProseStatusFields | null | undefined): boolean {
  if (!chapter) return false;
  if (chapter.contentAvailability === "unloaded") {
    return true;
  }
  return chapter.hasContent === true && chapter.content == null;
}
