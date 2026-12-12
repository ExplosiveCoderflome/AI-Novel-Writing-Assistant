import { z } from "zod";

export const directorBookHistoryChapterSchema = z.object({
  chapterId: z.string(),
  chapterOrder: z.number().int().positive(),
  title: z.string(),
  snapshotLength: z.number().int().nonnegative(),
  currentLength: z.number().int().nonnegative().nullable(),
  diffStatus: z.enum(["same", "changed", "snapshot_only"]),
});

export const directorBookHistorySnapshotSchema = z.object({
  id: z.string(),
  novelId: z.string(),
  label: z.string().nullable(),
  triggerType: z.enum(["manual", "auto_milestone", "before_pipeline"]),
  createdAt: z.string(),
  scopeNote: z.string(),
  hasOutlineData: z.boolean(),
  coveredChapterCount: z.number().int().nonnegative(),
  coveredChapterRange: z.object({
    from: z.number().int().positive(),
    to: z.number().int().positive(),
  }).nullable(),
  changedChapterCount: z.number().int().nonnegative(),
  missingCurrentChapterCount: z.number().int().nonnegative(),
  chapters: z.array(directorBookHistoryChapterSchema),
});

export const directorBookHistoryProjectionSchema = z.object({
  novelId: z.string(),
  currentChapterCount: z.number().int().nonnegative(),
  snapshots: z.array(directorBookHistorySnapshotSchema),
});

export type DirectorBookHistoryChapter = z.infer<typeof directorBookHistoryChapterSchema>;
export type DirectorBookHistorySnapshot = z.infer<typeof directorBookHistorySnapshotSchema>;
export type DirectorBookHistoryProjection = z.infer<typeof directorBookHistoryProjectionSchema>;
