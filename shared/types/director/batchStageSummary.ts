import { z } from "zod";

export const MAX_BATCH_STAGE_SUMMARY_SPAN = 20;

export const batchStageSummarySettingsSchema = z.object({
  autoRunOnBatchComplete: z.boolean().default(false),
});

export const batchStageSummaryRangeSchema = z.object({
  from: z.number().int().positive(),
  to: z.number().int().positive(),
}).refine((range) => range.to >= range.from, {
  message: "结束章节不能早于起始章节。",
});

export const batchStageSummaryHealthStatusSchema = z.enum([
  "on_track",
  "minor_drift",
  "needs_attention",
]);

export const batchStageSummaryOutlineAlignmentSchema = z.enum([
  "aligned",
  "minor_drift",
  "drifted",
]);

export const batchStageSummarySceneCoverageStatusSchema = z.enum([
  "covered",
  "partial",
  "missing",
]);

export const batchStageSummaryTransitionSmoothnessSchema = z.enum([
  "smooth",
  "slightly_abrupt",
  "broken",
]);

export const batchStageSummaryHookStrengthSchema = z.enum([
  "strong",
  "moderate",
  "weak",
]);

export const batchStageSummaryFollowUpCategorySchema = z.enum([
  "outline_drift",
  "missing_scene",
  "transition_gap",
  "pacing_hook",
]);

export const batchStageSummarySceneCoverageItemSchema = z.object({
  sceneTitle: z.string().trim().min(1).max(160),
  status: batchStageSummarySceneCoverageStatusSchema,
  note: z.string().trim().max(240).default(""),
});

export const batchStageSummaryChapterCheckSchema = z.object({
  chapterOrder: z.number().int().positive(),
  chapterTitle: z.string().trim().min(1).max(200),
  outlineAlignment: batchStageSummaryOutlineAlignmentSchema,
  alignmentNote: z.string().trim().min(1).max(400),
  sceneCoverage: z.array(batchStageSummarySceneCoverageItemSchema).max(12).default([]),
  highlightOrGap: z.string().trim().min(1).max(400),
  evidenceQuotes: z.array(z.string().trim().min(1).max(300)).max(4).default([]),
});

export const batchStageSummaryTransitionSchema = z.object({
  fromOrder: z.number().int().positive(),
  toOrder: z.number().int().positive(),
  smoothness: batchStageSummaryTransitionSmoothnessSchema,
  note: z.string().trim().min(1).max(400),
});

export const batchStageSummaryPacingAndHooksSchema = z.object({
  payoffVerdict: z.string().trim().min(1).max(400),
  hookStrength: batchStageSummaryHookStrengthSchema,
  rhythmNote: z.string().trim().min(1).max(400),
});

export const batchStageSummaryFollowUpSchema = z.object({
  id: z.string().trim().min(1).max(80),
  category: batchStageSummaryFollowUpCategorySchema,
  affectedChapterOrders: z.array(z.number().int().positive()).min(1).max(10),
  title: z.string().trim().min(1).max(160),
  detail: z.string().trim().min(1).max(500),
  handoffPrompt: z.string().trim().min(1).max(1200),
});

export const batchStageSummaryModelOutputSchema = z.object({
  overallVerdict: z.string().trim().min(1).max(600),
  healthStatus: batchStageSummaryHealthStatusSchema,
  topPriorities: z.array(z.string().trim().min(1).max(240)).max(3).default([]),
  chapterChecks: z.array(batchStageSummaryChapterCheckSchema).max(20).default([]),
  transitions: z.array(batchStageSummaryTransitionSchema).max(20).default([]),
  pacingAndHooks: batchStageSummaryPacingAndHooksSchema,
  suggestedFollowUps: z.array(batchStageSummaryFollowUpSchema).max(6).default([]),
});

export const batchStageSummaryFreshnessSchema = z.object({
  status: z.enum(["fresh", "stale"]),
  changedChapterOrders: z.array(z.number().int().positive()).default([]),
  reason: z.string().nullable().default(null),
});

export const batchStageSummaryPreviousBoundarySchema = z.object({
  chapterId: z.string().trim().min(1),
  chapterOrder: z.number().int().positive(),
  tailHash: z.string().trim().min(1),
});

export const batchStageSummaryStoredPayloadSchema = z.object({
  id: z.string().trim().min(1),
  novelId: z.string().trim().min(1),
  runId: z.string().trim().min(1).nullable().default(null),
  scope: z.string().trim().min(1),
  range: batchStageSummaryRangeSchema,
  status: z.enum(["completed", "partial", "failed"]),
  triggerMode: z.enum(["auto", "manual"]),
  generatedAt: z.string().trim().min(1),
  fingerprint: z.string().trim().min(1),
  chapterHashes: z.record(z.string(), z.string()),
  chapterOrdersById: z.record(z.string(), z.number().int().positive()),
  planHashes: z.record(z.string(), z.string()),
  previousBoundary: batchStageSummaryPreviousBoundarySchema.nullable().optional(),
  coverageNote: z.string().nullable().default(null),
  coverageDetails: z.object({
    originalSpan: z.number().int().positive().optional(),
    excerpted: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
  }).optional(),
  error: z.string().nullable().default(null),
  errorUiMessage: z.object({
    key: z.string().min(1),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    fallback: z.string().optional(),
    fieldPath: z.array(z.union([z.string(), z.number()])).optional(),
  }).optional(),
  summary: batchStageSummaryModelOutputSchema.nullable().default(null),
});

export const batchStageSummaryRecordSchema = batchStageSummaryStoredPayloadSchema.extend({
  freshness: batchStageSummaryFreshnessSchema,
});

export const directorBatchStageSummaryProjectionSchema = z.object({
  novelId: z.string().trim().min(1),
  settings: batchStageSummarySettingsSchema,
  latest: batchStageSummaryRecordSchema.nullable(),
  history: z.array(batchStageSummaryRecordSchema).default([]),
  availableRange: batchStageSummaryRangeSchema.nullable().default(null),
  inFlight: z.boolean().default(false),
  inFlightRange: batchStageSummaryRangeSchema.nullable().default(null),
});

export interface NormalizedBatchStageSummaryRange {
  range: BatchStageSummaryRange;
  clamped: boolean;
  originalRange: BatchStageSummaryRange;
}

/**
 * Single source of truth shared by backend auto-trigger and frontend batch review
 * so batches exceeding MAX_BATCH_STAGE_SUMMARY_SPAN always resolve to the exact same trailing window.
 */
export function normalizeBatchStageSummaryRange(
  input: BatchStageSummaryRange,
): NormalizedBatchStageSummaryRange {
  const from = Math.max(1, Math.trunc(input.from));
  const to = Math.max(from, Math.trunc(input.to));
  const originalRange: BatchStageSummaryRange = { from, to };
  if (to - from + 1 <= MAX_BATCH_STAGE_SUMMARY_SPAN) {
    return {
      range: originalRange,
      clamped: false,
      originalRange,
    };
  }
  const clampedFrom = Math.max(1, to - MAX_BATCH_STAGE_SUMMARY_SPAN + 1);
  return {
    range: { from: clampedFrom, to },
    clamped: true,
    originalRange,
  };
}

export type BatchStageSummarySettings = z.infer<typeof batchStageSummarySettingsSchema>;
export type BatchStageSummaryRange = z.infer<typeof batchStageSummaryRangeSchema>;
export type BatchStageSummaryHealthStatus = z.infer<typeof batchStageSummaryHealthStatusSchema>;
export type BatchStageSummaryOutlineAlignment = z.infer<typeof batchStageSummaryOutlineAlignmentSchema>;
export type BatchStageSummarySceneCoverageStatus = z.infer<typeof batchStageSummarySceneCoverageStatusSchema>;
export type BatchStageSummaryTransitionSmoothness = z.infer<typeof batchStageSummaryTransitionSmoothnessSchema>;
export type BatchStageSummaryHookStrength = z.infer<typeof batchStageSummaryHookStrengthSchema>;
export type BatchStageSummaryFollowUpCategory = z.infer<typeof batchStageSummaryFollowUpCategorySchema>;
export type BatchStageSummaryChapterCheck = z.infer<typeof batchStageSummaryChapterCheckSchema>;
export type BatchStageSummaryTransition = z.infer<typeof batchStageSummaryTransitionSchema>;
export type BatchStageSummaryPacingAndHooks = z.infer<typeof batchStageSummaryPacingAndHooksSchema>;
export type BatchStageSummaryFollowUp = z.infer<typeof batchStageSummaryFollowUpSchema>;
export type BatchStageSummaryModelOutput = z.infer<typeof batchStageSummaryModelOutputSchema>;
export type BatchStageSummaryFreshness = z.infer<typeof batchStageSummaryFreshnessSchema>;
export type BatchStageSummaryPreviousBoundary = z.infer<typeof batchStageSummaryPreviousBoundarySchema>;
export type BatchStageSummaryStoredPayload = z.infer<typeof batchStageSummaryStoredPayloadSchema>;
export type BatchStageSummaryRecord = z.infer<typeof batchStageSummaryRecordSchema>;
export type DirectorBatchStageSummaryProjection = z.infer<typeof directorBatchStageSummaryProjectionSchema>;

/** Count only written chapters and the adjacent pairs actually supplied to the review. */
export function getBatchStageSummaryCoverage(
  record: Pick<BatchStageSummaryStoredPayload, "chapterOrdersById" | "previousBoundary" | "summary">,
) {
  const orders = [...new Set(Object.values(record.chapterOrdersById))].sort((a, b) => a - b);
  const checked = new Set(record.summary?.chapterChecks.map((item) => item.chapterOrder));
  const missingOrders = orders.filter((order) => !checked.has(order));
  const transitions = new Set(record.summary?.transitions.map((item) => `${item.fromOrder}->${item.toOrder}`));
  const path = record.previousBoundary ? [record.previousBoundary.chapterOrder, ...orders] : orders;
  const pairs = path.slice(1).map((order, i) => `${path[i]}->${order}`);
  return {
    total: orders.length,
    checked: orders.length - missingOrders.length,
    missingOrders,
    transitions: pairs.filter((pair) => transitions.has(pair)).length,
    totalTransitions: pairs.length,
  };
}
