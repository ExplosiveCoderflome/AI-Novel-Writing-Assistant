import { z } from "zod";

export const characterDialogueSessionStatusSchema = z.enum(["active", "archived"]);
export const characterDialogueInfluenceStatusSchema = z.enum([
  "draft",
  "active",
  "applied",
  "expired",
  "dismissed",
  "superseded",
]);

export const characterDialogueTurnSchema = z.object({
  id: z.string(),
  role: z.enum(["author", "character"]),
  content: z.string(),
  createdAt: z.string(),
});

export const characterDialogueInfluenceImpactTierSchema = z.enum([
  "short_term",
  "medium_term",
  "long_term",
]);

export const characterDialogueInfluenceSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  novelId: z.string(),
  characterId: z.string(),
  sourceMindSnapshotId: z.string().nullable().optional(),
  summary: z.string(),
  behaviorGuidance: z.string(),
  emotionalGuidance: z.string().nullable().optional(),
  relationTension: z.string().nullable().optional(),
  impactTier: characterDialogueInfluenceImpactTierSchema.optional(),
  mediumTermRelationFocus: z.string().nullable().optional(),
  mediumTermStageGoal: z.string().nullable().optional(),
  longTermBookEditPrompt: z.string().nullable().optional(),
  sourceAuthorTurnId: z.string().nullable().optional(),
  sourceCharacterTurnId: z.string().nullable().optional(),
  sourceAuthorQuote: z.string().nullable().optional(),
  sourceCharacterQuote: z.string().nullable().optional(),
  evidence: z.array(z.string()),
  confidence: z.number().nullable().optional(),
  targetStartChapterOrder: z.number().int(),
  targetEndChapterOrder: z.number().int(),
  status: characterDialogueInfluenceStatusSchema,
  activatedAt: z.string().nullable().optional(),
  appliedAt: z.string().nullable().optional(),
  resolvedChapterId: z.string().nullable().optional(),
  resolutionEvidence: z.array(z.string()),
  unappliedReason: z.string().nullable().optional(),
  deferredChapterOrder: z.number().int().positive().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const characterDialogueInfluenceAssessmentStatusSchema = z.enum([
  "suggested",
  "none",
  "failed",
  "pending",
]);

export const characterDialogueSessionSchema = z.object({
  id: z.string(),
  novelId: z.string(),
  characterId: z.string(),
  sourceMindSnapshotId: z.string().nullable().optional(),
  status: characterDialogueSessionStatusSchema,
  turns: z.array(characterDialogueTurnSchema),
  latestInfluence: characterDialogueInfluenceSchema.nullable().optional(),
  pendingInfluences: z.array(characterDialogueInfluenceSchema).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const characterDialogueTurnResultSchema = z.object({
  session: characterDialogueSessionSchema,
  characterTurn: characterDialogueTurnSchema,
  influence: characterDialogueInfluenceSchema.nullable().optional(),
  createdInfluenceId: z.string().nullable().optional(),
  influenceAssessmentStatus: characterDialogueInfluenceAssessmentStatusSchema.optional(),
  uncertainty: z.string().nullable().optional(),
});

export const characterDialogueInfluenceResolutionSchema = z.object({
  influenceId: z.string().trim().min(1),
  status: z.enum(["applied", "defer"]),
  evidence: z.array(z.string().trim().min(1).max(220)).max(3).default([]),
  unappliedReason: z.string().trim().max(260).nullable().optional(),
  confidence: z.number().min(0).max(1),
});

export const characterDialogueInfluenceConflictSchema = z.object({
  id: z.string(),
  summary: z.string(),
  targetStartChapterOrder: z.number().int(),
  targetEndChapterOrder: z.number().int(),
});

export const characterDialogueInfluenceScopeCheckSchema = z.object({
  characterId: z.string(),
  characterName: z.string(),
  targetStartChapterOrder: z.number().int(),
  targetEndChapterOrder: z.number().int(),
  latestCompletedChapterOrder: z.number().int().nonnegative(),
  nextUnwrittenChapterOrder: z.number().int().positive(),
  scheduledChapters: z.array(z.number().int().positive()),
  unscheduledChapters: z.array(z.number().int().positive()),
  unknownScheduleChapters: z.array(z.number().int().positive()),
  nextScheduledChapterOrder: z.number().int().positive().nullable(),
  suggestedWindow: z.object({
    start: z.number().int().positive(),
    end: z.number().int().positive(),
  }).nullable(),
  conflictingInfluences: z.array(characterDialogueInfluenceConflictSchema),
  readiness: z.enum(["ready", "partial_window", "character_not_scheduled", "window_passed"]),
  guidanceMessage: z.string(),
  bookEditPrompt: z.string().nullable(),
});

export const characterDialogueInfluenceActivateInputSchema = z.object({
  influenceId: z.string().trim().min(1).optional(),
  expectedUpdatedAt: z.string().trim().min(1).optional(),
  targetStartChapterOrder: z.coerce.number().int().positive().optional(),
  targetEndChapterOrder: z.coerce.number().int().positive().optional(),
  confirmSupersede: z.boolean().optional(),
  confirmedConflictIds: z.array(z.string().trim().min(1)).optional(),
});

export const characterDialogueInfluenceDismissInputSchema = z.object({
  influenceId: z.string().trim().min(1).optional(),
  expectedUpdatedAt: z.string().trim().min(1).optional(),
});

export type CharacterDialogueSessionStatus = z.infer<typeof characterDialogueSessionStatusSchema>;
export type CharacterDialogueInfluenceStatus = z.infer<typeof characterDialogueInfluenceStatusSchema>;
export type CharacterDialogueInfluenceImpactTier = z.infer<typeof characterDialogueInfluenceImpactTierSchema>;
export type CharacterDialogueInfluenceAssessmentStatus = z.infer<typeof characterDialogueInfluenceAssessmentStatusSchema>;
export type CharacterDialogueTurn = z.infer<typeof characterDialogueTurnSchema>;
export type CharacterDialogueInfluence = z.infer<typeof characterDialogueInfluenceSchema>;
export type CharacterDialogueSession = z.infer<typeof characterDialogueSessionSchema>;
export type CharacterDialogueTurnResult = z.infer<typeof characterDialogueTurnResultSchema>;
export type CharacterDialogueInfluenceResolution = z.infer<typeof characterDialogueInfluenceResolutionSchema>;
export type CharacterDialogueInfluenceConflict = z.infer<typeof characterDialogueInfluenceConflictSchema>;
export type CharacterDialogueInfluenceScopeCheck = z.infer<typeof characterDialogueInfluenceScopeCheckSchema>;
export type CharacterDialogueInfluenceActivateInput = z.infer<typeof characterDialogueInfluenceActivateInputSchema>;
export type CharacterDialogueInfluenceDismissInput = z.infer<typeof characterDialogueInfluenceDismissInputSchema>;
