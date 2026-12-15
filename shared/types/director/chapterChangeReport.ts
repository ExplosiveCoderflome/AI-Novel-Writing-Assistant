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

export const chapterChangeHighlightSchema = z.object({
  id: z.string(),
  kind: z.enum(["dialogue_influence", "foreshadow", "character", "relation", "resource"]),
  title: z.string(),
  detail: z.string(),
  evidenceQuotes: z.array(z.string()).default([]),
  characterId: z.string().nullable().optional(),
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
});

export type ChapterChangeSyncStatus = z.infer<typeof chapterChangeSyncStatusSchema>;
export type ChapterChangeHighlight = z.infer<typeof chapterChangeHighlightSchema>;
export type ChapterChangeDialogueInfluence = z.infer<typeof chapterChangeDialogueInfluenceSchema>;
export type ChapterChangeCharacterItem = z.infer<typeof chapterChangeCharacterItemSchema>;
export type ChapterChangeRelationItem = z.infer<typeof chapterChangeRelationItemSchema>;
export type ChapterChangeForeshadowItem = z.infer<typeof chapterChangeForeshadowItemSchema>;
export type ChapterChangeResourceItem = z.infer<typeof chapterChangeResourceItemSchema>;
export type ChapterChangeReport = z.infer<typeof chapterChangeReportSchema>;
