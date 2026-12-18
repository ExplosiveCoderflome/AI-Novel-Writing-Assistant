import type { ChapterInput } from "../../novelCoreShared";

interface ManualChapterVersion {
  authorProvenance: string;
  content: string | null;
  contentHash: string;
  updatedAt: Date;
}

type ManualChapterUpdate =
  | { kind: "locked" }
  | { kind: "stale" }
  | { kind: "body"; content: string }
  | { kind: "versioned" };

/** Body-only saves tolerate metadata drift. Mixed edits must still use the editor version. */
export function planManualChapterUpdate(current: ManualChapterVersion, input: Partial<ChapterInput>): ManualChapterUpdate {
  if (current.authorProvenance === "human_locked" && typeof input.content === "string" && input.content !== current.content) {
    return { kind: "locked" };
  }
  const expectedHash = input.expectedContentHash?.trim();
  if (expectedHash && expectedHash !== current.contentHash) return { kind: "stale" };
  if (typeof input.content === "string" && (input.expectedContent !== undefined || expectedHash)
    && Object.keys(input).every(key => ["content", "expectedContent", "expectedContentHash", "expectedUpdatedAt"].includes(key))) {
    // Only the comparison is normalized. The database guard must use the original stored bytes.
    const normalize = (text: string | null) => (text ?? "").replace(/\r\n?/g, "\n");
    return input.expectedContent === undefined || normalize(current.content) === normalize(input.expectedContent)
      ? { kind: "body", content: input.content }
      : { kind: "stale" };
  }
  if (input.expectedUpdatedAt && current.updatedAt.getTime() !== Date.parse(input.expectedUpdatedAt)) {
    return { kind: "stale" };
  }
  return { kind: "versioned" };
}

export interface ManualChapterRemovalState {
  generationState: string;
  chapterStatus: string | null;
  content: string | null;
  expectation: string | null;
  taskSheet: string | null;
  sceneCards: string | null;
  repairHistory: string | null;
  riskFlags: string | null;
}

/** Only an untouched manual placeholder may be removed. */
export function canRemoveManualChapter(chapter: ManualChapterRemovalState): boolean {
  return chapter.generationState === "planned"
      && (chapter.chapterStatus ?? "unplanned") === "unplanned"
      && !chapter.content?.trim()
      && !chapter.expectation?.trim()
      && !chapter.taskSheet?.trim()
      && !chapter.sceneCards?.trim()
      && !chapter.repairHistory?.trim()
      && !chapter.riskFlags?.trim();
}
