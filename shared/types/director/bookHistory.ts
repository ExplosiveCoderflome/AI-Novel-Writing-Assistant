import { z } from "zod";

export const directorBookHistoryUiMessageSchema = z.object({
  key: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  fieldPath: z.array(z.union([z.string(), z.number()])).optional(),
  fallback: z.string().optional(),
});

export const directorBookHistoryChapterSchema = z.object({
  chapterId: z.string(),
  chapterOrder: z.number().int().positive(),
  title: z.string(),
  snapshotLength: z.number().int().nonnegative(),
  currentLength: z.number().int().nonnegative().nullable(),
  diffStatus: z.enum(["same", "changed", "snapshot_only"]),
});

export const directorBookHistoryChecklistCategorySchema = z.enum([
  "direct_restore",
  "rebuildable",
  "no_record",
]);

export const directorBookHistoryChecklistItemKeySchema = z.enum([
  "chapter_directory",
  "chapter_titles",
  "chapter_prose",
  "planning",
  "characters_and_relations",
  "world",
  "events",
  "resources",
  "foreshadowing",
  "preferences",
  "confirmed_impacts",
  "search_index",
  "memory",
  "voice_evidence",
  "chapter_receipts",
  "final_approval",
]);

export const directorBookHistoryChecklistItemSchema = z.object({
  key: directorBookHistoryChecklistItemKeySchema,
  category: directorBookHistoryChecklistCategorySchema,
  group: z.enum(["content", "derived"]),
  needsRebuild: z.boolean(),
  affectedCount: z.number().int().nonnegative().optional(),
  detail: z.string(),
  legacyCaveat: z.string().nullable().optional(),
  detailUiMessage: directorBookHistoryUiMessageSchema.optional(),
  legacyCaveatUiMessage: directorBookHistoryUiMessageSchema.nullable().optional(),
});

export const directorBookHistorySnapshotSourceSchema = z.enum([
  "manual",
  "auto_milestone",
  "before_pipeline",
  "before_restore",
  "book_edit",
  "volume_regenerate",
  "title_polish",
]);

export const directorBookHistorySnapshotSchema = z.object({
  id: z.string(),
  novelId: z.string(),
  label: z.string().nullable(),
  triggerType: z.enum(["manual", "auto_milestone", "before_pipeline"]),
  createdAt: z.string(),
  source: directorBookHistorySnapshotSourceSchema.optional(),
  changesSummary: z.string().nullable().optional(),
  schemaVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  isLegacySnapshot: z.boolean().optional(),
  affectedChapterOrders: z.array(z.number().int().positive()).optional(),
  restoreChecklist: z.array(directorBookHistoryChecklistItemSchema).optional(),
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

export const directorBookHistoryChapterSummarySchema = z.object({
  chapterId: z.string(),
  chapterOrder: z.number().int().positive(),
  title: z.string(),
  versionCount: z.number().int().nonnegative(),
  latestSnapshotId: z.string(),
  latestSnapshotLabel: z.string().nullable(),
  latestSnapshotAt: z.string(),
  latestSnapshotLength: z.number().int().nonnegative(),
  currentLength: z.number().int().nonnegative().nullable(),
  hasDiffFromLatest: z.boolean(),
  existsInCurrentBook: z.boolean(),
});

export const directorBookHistoryPlanningVersionSchema = z.object({
  id: z.string(),
  version: z.number().int().nonnegative(),
  status: z.string(),
  source: z.string(),
  diffSummary: z.string().nullable(),
  volumeCount: z.number().int().nonnegative(),
  chapterPlanCount: z.number().int().nonnegative(),
  affectedChapterRange: z.object({
    from: z.number().int().positive(),
    to: z.number().int().positive(),
  }).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  restorableItems: z.array(z.string()),
  missingItems: z.array(z.string()),
  restorableItemUiMessages: z.array(directorBookHistoryUiMessageSchema).optional(),
  missingItemUiMessages: z.array(directorBookHistoryUiMessageSchema).optional(),
});

export const directorBookHistoryRunCheckpointSchema = z.object({
  runId: z.string(),
  driver: z.string(),
  status: z.string(),
  source: z.string(),
  pauseKind: z.string().nullable(),
  pauseReason: z.string().nullable(),
  cursorStepId: z.string().nullable(),
  checkpointSummary: z.string(),
  checkpointSummaryUiMessages: z.array(directorBookHistoryUiMessageSchema).optional(),
  affectedChapterRange: z.object({
    from: z.number().int().positive(),
    to: z.number().int().positive(),
  }).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  isCurrentEpoch: z.boolean(),
  restorableItems: z.array(z.string()),
  missingItems: z.array(z.string()),
  restorableItemUiMessages: z.array(directorBookHistoryUiMessageSchema).optional(),
  missingItemUiMessages: z.array(directorBookHistoryUiMessageSchema).optional(),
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
  chapterVersionSummaries: z.array(directorBookHistoryChapterSummarySchema).optional(),
  planningVersions: z.array(directorBookHistoryPlanningVersionSchema).optional(),
  runCheckpoints: z.array(directorBookHistoryRunCheckpointSchema).optional(),
});

export type DirectorBookHistoryChapter = z.infer<typeof directorBookHistoryChapterSchema>;
export type DirectorBookHistorySnapshot = z.infer<typeof directorBookHistorySnapshotSchema>;
export type DirectorBookHistoryChapterSummary = z.infer<typeof directorBookHistoryChapterSummarySchema>;
export type DirectorBookHistoryPlanningVersion = z.infer<typeof directorBookHistoryPlanningVersionSchema>;
export type DirectorBookHistoryRunCheckpoint = z.infer<typeof directorBookHistoryRunCheckpointSchema>;
export type DirectorBookHistoryLayers = z.infer<typeof directorBookHistoryLayersSchema>;
export type DirectorBookHistoryProjection = z.infer<typeof directorBookHistoryProjectionSchema>;
