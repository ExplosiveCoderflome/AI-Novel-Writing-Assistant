import { z } from "zod";
import {
  characterDialogueInfluenceImpactTierSchema,
  characterDialogueInfluenceStatusSchema,
} from "../characterDialogue";

export const chapterChangeSyncStatusSchema = z.enum([
  "not_saved",
  "complete",
  "syncing",
  "partial",
]);

export const chapterChangeSyncStepKeySchema = z.enum([
  "artifact_sync",
  "timeline_sync",
  "voice_reverification",
]);

export const chapterChangeSyncStepStatusSchema = z.enum([
  "complete",
  "syncing",
  "failed",
  "stale",
  "skipped",
]);

export const chapterChangeSyncStepSchema = z.object({
  key: chapterChangeSyncStepKeySchema,
  label: z.string(),
  status: chapterChangeSyncStepStatusSchema,
  reason: z.string().nullable().optional(),
  retryable: z.boolean(),
  contentHash: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
});

export const chapterChangeEvidenceFreshnessSchema = z.object({
  status: z.enum(["fresh", "syncing", "stale"]),
  proseContentHash: z.string().nullable(),
  syncedContentHash: z.string().nullable(),
  reason: z.string().nullable().optional(),
  hasStaleItems: z.boolean(),
});

export const chapterNextBasisSourceKindSchema = z.enum([
  "confirmed_fact",
  "planned",
  "pending_check",
]);

export const chapterNextBasisItemSchema = z.object({
  id: z.string(),
  sourceKind: chapterNextBasisSourceKindSchema,
  category: z.enum(["recap", "dialogue_influence", "foreshadow", "character", "resource", "plan"]),
  title: z.string(),
  detail: z.string(),
  evidenceQuotes: z.array(z.string()).default([]),
  verifiedAgainstCurrentProse: z.boolean(),
  characterId: z.string().nullable().optional(),
});

export const chapterNextDeliveryMaterialSchema = z.object({
  id: z.string(),
  label: z.string(),
  group: z.string().nullable().optional(),
  chars: z.number().int().nonnegative().nullable().optional(),
  /** Truncated SHA-256 of block content; used by Level-1 replay to detect equal-length changes. */
  contentHash: z.string().nullable().optional(),
  /** Optional upstream source/version marker for stale detection. */
  sourceVersion: z.string().nullable().optional(),
  summarized: z.boolean().optional(),
});

export const chapterNextOmittedMaterialSchema = z.object({
  id: z.string(),
  label: z.string(),
  reason: z.string(),
});

/** Lightweight sanitized per-attempt receipt for read-only change reports / run records. */
export const chapterNextInvocationAttemptSchema = z.object({
  invocationId: z.string(),
  chainId: z.string().nullable().optional(),
  parentInvocationId: z.string().nullable().optional(),
  attemptNumber: z.number().int().positive(),
  stage: z.string().nullable().optional(),
  provider: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  fallbackUsed: z.boolean().optional(),
  status: z.enum(["completed", "failed"]),
  contextFingerprint: z.string().optional(),
  triggerReason: z.string().nullable().optional(),
  recordedAt: z.string().optional(),
  errorSummary: z.string().nullable().optional(),
  /** Read-only deep-link back to the source workspace / production page. */
  sourceRoute: z.string().nullable().optional(),
});

export const chapterNextInvocationAttemptDiffSchema = z.object({
  leftInvocationId: z.string(),
  rightInvocationId: z.string(),
  stageChange: z.string(),
  modelChanged: z.boolean(),
  contextFingerprintChanged: z.boolean(),
  addedMaterialIds: z.array(z.string()).default([]),
  removedMaterialIds: z.array(z.string()).default([]),
  newlyOmittedMaterialIds: z.array(z.string()).default([]),
  recoveredMaterialIds: z.array(z.string()).default([]),
});

export const chapterNextActualDeliverySchema = z.object({
  recorded: z.boolean(),
  recordedAt: z.string().nullable().optional(),
  promptVersion: z.string().nullable().optional(),
  includedMaterials: z.array(chapterNextDeliveryMaterialSchema).default([]),
  omittedMaterials: z.array(chapterNextOmittedMaterialSchema).default([]),
  note: z.string().nullable().optional(),
  /** Sanitized per-attempt ledger (no raw prompt/prose dumps). */
  invocationAttempts: z.array(chapterNextInvocationAttemptSchema).default([]),
  /** Consecutive sanitized diffs for read-only inspection. */
  attemptDiffs: z.array(chapterNextInvocationAttemptDiffSchema).default([]),
});

export const chapterNextChapterBasisSchema = z.object({
  targetChapterOrder: z.number().int().positive(),
  targetChapterId: z.string().nullable(),
  targetChapterTitle: z.string().nullable().optional(),
  targetChapterWritten: z.boolean(),
  predictedItems: z.array(chapterNextBasisItemSchema).max(3).default([]),
  actualDelivery: chapterNextActualDeliverySchema.nullable().optional(),
});

export const chapterChangeRetrySyncSchema = z.object({
  canRetry: z.boolean(),
  retryableSteps: z.array(chapterChangeSyncStepKeySchema).default([]),
  hasPendingRestoreFollowUp: z.boolean().default(false),
});

export const chapterChangeHighlightSchema = z.object({
  id: z.string(),
  kind: z.enum(["dialogue_influence", "foreshadow", "character", "relation", "resource"]),
  title: z.string(),
  detail: z.string(),
  evidenceQuotes: z.array(z.string()).default([]),
  characterId: z.string().nullable().optional(),
  sourceKind: chapterNextBasisSourceKindSchema.optional(),
  evidenceStatus: z.enum(["verified", "stale", "unverified"]).optional(),
});

export const chapterChangeDialogueInfluenceSchema = z.object({
  id: z.string(),
  characterId: z.string(),
  characterName: z.string(),
  summary: z.string(),
  behaviorGuidance: z.string(),
  emotionalGuidance: z.string().nullable().optional(),
  relationTension: z.string().nullable().optional(),
  status: characterDialogueInfluenceStatusSchema,
  targetStartChapterOrder: z.number().int(),
  targetEndChapterOrder: z.number().int(),
  appliedInThisChapter: z.boolean(),
  evidenceQuotes: z.array(z.string()).default([]),
  impactTier: characterDialogueInfluenceImpactTierSchema.optional(),
  sourceAuthorTurnId: z.string().nullable().optional(),
  sourceCharacterTurnId: z.string().nullable().optional(),
  sourceAuthorQuote: z.string().nullable().optional(),
  sourceCharacterQuote: z.string().nullable().optional(),
  activatedAt: z.string().nullable().optional(),
  unappliedReason: z.string().nullable().optional(),
  deferredChapterOrder: z.number().int().positive().nullable().optional(),
});

export const chapterChangeCharacterItemSchema = z.object({
  characterId: z.string(),
  characterName: z.string(),
  summary: z.string(),
  emotion: z.string().nullable().optional(),
  currentGoal: z.string().nullable().optional(),
});

export const chapterChangeRelationItemSchema = z.object({
  sourceCharacterName: z.string(),
  targetCharacterName: z.string(),
  summary: z.string(),
});

export const chapterChangeForeshadowItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  status: z.string(),
  kind: z.enum(["setup", "paid_off", "updated"]),
  evidenceQuotes: z.array(z.string()).default([]),
});

export const chapterChangeResourceItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  summary: z.string(),
  status: z.string(),
  holderName: z.string().nullable().optional(),
});

export const chapterChangeReportSchema = z.object({
  novelId: z.string(),
  chapterId: z.string(),
  chapterOrder: z.number().int().positive(),
  chapterTitle: z.string(),
  proseSaved: z.boolean(),
  wordCount: z.number().int().nonnegative(),
  contentHash: z.string().nullable(),
  syncStatus: chapterChangeSyncStatusSchema,
  syncStatusMessage: z.string(),
  recap: z.string().nullable(),
  counts: z.object({
    characterChanges: z.number().int().nonnegative(),
    relationChanges: z.number().int().nonnegative(),
    newForeshadows: z.number().int().nonnegative(),
    resolvedForeshadows: z.number().int().nonnegative(),
    resourceChanges: z.number().int().nonnegative(),
    appliedInfluences: z.number().int().nonnegative(),
  }),
  highlights: z.array(chapterChangeHighlightSchema),
  dialogueInfluences: z.array(chapterChangeDialogueInfluenceSchema),
  characterChanges: z.array(chapterChangeCharacterItemSchema),
  relationChanges: z.array(chapterChangeRelationItemSchema),
  foreshadowChanges: z.array(chapterChangeForeshadowItemSchema),
  resourceChanges: z.array(chapterChangeResourceItemSchema),
  syncSteps: z.array(chapterChangeSyncStepSchema).default([]),
  evidenceFreshness: chapterChangeEvidenceFreshnessSchema.optional(),
  nextChapterBasis: chapterNextChapterBasisSchema.nullable().optional(),
  retrySync: chapterChangeRetrySyncSchema.optional(),
});

export const chapterSyncRetryStepResultSchema = z.object({
  key: chapterChangeSyncStepKeySchema,
  label: z.string(),
  outcome: z.enum(["queued", "succeeded", "skipped", "failed"]),
  reason: z.string().nullable().optional(),
});

export const chapterSyncRetryResultSchema = z.object({
  novelId: z.string(),
  chapterId: z.string(),
  contentHash: z.string(),
  steps: z.array(chapterSyncRetryStepResultSchema),
  report: chapterChangeReportSchema,
});

export type ChapterChangeSyncStatus = z.infer<typeof chapterChangeSyncStatusSchema>;
export type ChapterChangeSyncStepKey = z.infer<typeof chapterChangeSyncStepKeySchema>;
export type ChapterChangeSyncStepStatus = z.infer<typeof chapterChangeSyncStepStatusSchema>;
export type ChapterChangeSyncStep = z.infer<typeof chapterChangeSyncStepSchema>;
export type ChapterChangeEvidenceFreshness = z.infer<typeof chapterChangeEvidenceFreshnessSchema>;
export type ChapterNextBasisSourceKind = z.infer<typeof chapterNextBasisSourceKindSchema>;
export type ChapterNextBasisItem = z.infer<typeof chapterNextBasisItemSchema>;
export type ChapterNextDeliveryMaterial = z.infer<typeof chapterNextDeliveryMaterialSchema>;
export type ChapterNextOmittedMaterial = z.infer<typeof chapterNextOmittedMaterialSchema>;
export type ChapterNextInvocationAttempt = z.infer<typeof chapterNextInvocationAttemptSchema>;
export type ChapterNextInvocationAttemptDiff = z.infer<typeof chapterNextInvocationAttemptDiffSchema>;
export type ChapterNextActualDelivery = z.infer<typeof chapterNextActualDeliverySchema>;
export type ChapterNextChapterBasis = z.infer<typeof chapterNextChapterBasisSchema>;
export type ChapterChangeRetrySync = z.infer<typeof chapterChangeRetrySyncSchema>;
export type ChapterSyncRetryStepResult = z.infer<typeof chapterSyncRetryStepResultSchema>;
export type ChapterSyncRetryResult = z.infer<typeof chapterSyncRetryResultSchema>;
export type ChapterChangeHighlight = z.infer<typeof chapterChangeHighlightSchema>;
export type ChapterChangeDialogueInfluence = z.infer<typeof chapterChangeDialogueInfluenceSchema>;
export type ChapterChangeCharacterItem = z.infer<typeof chapterChangeCharacterItemSchema>;
export type ChapterChangeRelationItem = z.infer<typeof chapterChangeRelationItemSchema>;
export type ChapterChangeForeshadowItem = z.infer<typeof chapterChangeForeshadowItemSchema>;
export type ChapterChangeResourceItem = z.infer<typeof chapterChangeResourceItemSchema>;
export type ChapterChangeReport = z.infer<typeof chapterChangeReportSchema>;
