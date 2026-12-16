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
  scopeSummary: z.string().optional(),
  hasOutlineData: z.boolean(),
  chapterEntryCount: z.number().int().nonnegative().optional(),
  coveredChapterCount: z.number().int().nonnegative(),
  writtenChapterCount: z.number().int().nonnegative().optional(),
  emptyChapterCount: z.number().int().nonnegative().optional(),
  hasVolumePlan: z.boolean().optional(),
  hasOutlineBinding: z.boolean().optional(),
  hasWorldSliceChecksum: z.boolean().optional(),
  restorableItems: z.array(z.string()).optional(),
  referenceOnlyItems: z.array(z.string()).optional(),
  notIncludedItems: z.array(z.string()).optional(),
  coveredChapterRange: z.object({
    from: z.number().int().positive(),
    to: z.number().int().positive(),
  }).nullable(),
  changedChapterCount: z.number().int().nonnegative(),
  missingCurrentChapterCount: z.number().int().nonnegative(),
  chapters: z.array(directorBookHistoryChapterSchema),
});

export const directorBookHistoryLayersSchema = z.object({
  snapshotCount: z.number().int().nonnegative(),
  volumePlanVersionCount: z.number().int().nonnegative(),
  directorRunCount: z.number().int().nonnegative(),
});

export const directorBookHistoryProjectionSchema = z.object({
  novelId: z.string(),
  currentChapterCount: z.number().int().nonnegative(),
  historyLayers: directorBookHistoryLayersSchema.optional(),
  snapshots: z.array(directorBookHistorySnapshotSchema),
});

export type DirectorBookHistoryChapter = z.infer<typeof directorBookHistoryChapterSchema>;
export type DirectorBookHistorySnapshot = z.infer<typeof directorBookHistorySnapshotSchema>;
export type DirectorBookHistoryLayers = z.infer<typeof directorBookHistoryLayersSchema>;
export type DirectorBookHistoryProjection = z.infer<typeof directorBookHistoryProjectionSchema>;
