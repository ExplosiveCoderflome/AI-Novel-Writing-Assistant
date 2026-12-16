import { createHash } from "node:crypto";

/**
 * Lightweight public contracts for chapter manual synchronization.
 * Read projections (such as `chapterChangeReport.ts` and `workspaceStatus.ts`) MUST import from
 * here instead of `./index` so read paths never pull in sync execution services or LLM pipelines.
 */
export const MANUAL_CHAPTER_SYNC_TYPE = "manual_chapter_sync:v1";
export const TIMELINE_FINALIZATION_ARTIFACT_TYPE = "timeline_finalization";
export const TIMELINE_MANUAL_SYNC_MODE = "manual_pending";

export interface ManualChapterSyncPayload {
  novelId: string;
  chapterId: string;
  contentHash: string;
  revision: string;
  renameOperationId?: string;
}

export function buildTimelineSyncContentHash(content: string): string {
  return createHash("sha1").update(content.trim()).digest("hex");
}
