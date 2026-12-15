import { z } from "zod";
import { WRITING_LANGUAGES } from "../novel.js";
import { CREATIVE_CARRYOVER_CLOSENESS_MODES } from "../creativeCarryoverContract.js";
import {
  DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
  DIRECTOR_MIN_TARGET_CHAPTER_COUNT,
} from "../novelDirector.js";
import {
  MAX_BOOK_DEFAULT_CHAPTER_LENGTH,
  MIN_BOOK_DEFAULT_CHAPTER_LENGTH,
} from "../chapterLengthControl.js";

export const BOOK_OPENING_REFERENCE_CLOSENESS_MODES = CREATIVE_CARRYOVER_CLOSENESS_MODES;
export type BookOpeningReferenceClosenessMode = typeof BOOK_OPENING_REFERENCE_CLOSENESS_MODES[number];

export const BOOK_OPENING_WORLD_MODES = ["auto_generate", "skip"] as const;
export type BookOpeningWorldMode = typeof BOOK_OPENING_WORLD_MODES[number];

export const BOOK_OPENING_RUN_MODES = [
  "stage_review",
  "auto_to_execution",
  "full_book_autopilot",
] as const;
export type BookOpeningRunMode = typeof BOOK_OPENING_RUN_MODES[number];

export const BOOK_OPENING_FIELD_LIMITS = {
  workingTitle: 120,
  alternateTitleItem: 120,
  alternateTitlesMax: 5,
  logline: 1000,
  positioning: 400,
  sellingPoint: 800,
  coreConflict: 800,
  protagonistPath: 800,
  endingDirection: 600,
  hookStrategy: 600,
  progressionLoop: 600,
  first30ChapterPromise: 800,
  targetAudience: 240,
  toneKeywordItem: 40,
  toneKeywordsMax: 8,
  genreId: 160,
  genreName: 120,
  primaryStoryModeId: 160,
  primaryStoryModeName: 120,
  referenceBookAnalysisId: 160,
  referenceBookTitle: 200,
  referenceCarryoverSummary: 1200,
  quickReplyItem: 120,
  quickRepliesMax: 4,
  missingNoteItem: 200,
  missingNotesMax: 4,
  mechanicsSummary: 280,
  aiAssumptionItem: 200,
  aiAssumptionsMax: 4,
} as const;

export const bookOpeningBriefSchema = z.object({
  narrativeForm: z.enum(["long_novel", "short_story"]).nullable().optional(),
  workingTitle: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.workingTitle).default(""),
  alternateTitles: z.array(z.string().trim().min(1).max(BOOK_OPENING_FIELD_LIMITS.alternateTitleItem))
    .max(BOOK_OPENING_FIELD_LIMITS.alternateTitlesMax)
    .default([]),
  logline: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.logline).default(""),
  positioning: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.positioning).default(""),
  sellingPoint: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.sellingPoint).default(""),
  coreConflict: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.coreConflict).default(""),
  protagonistPath: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.protagonistPath).default(""),
  endingDirection: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.endingDirection).default(""),
  hookStrategy: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.hookStrategy).default(""),
  progressionLoop: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.progressionLoop).default(""),
  first30ChapterPromise: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.first30ChapterPromise).default(""),
  targetAudience: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.targetAudience).default(""),
  toneKeywords: z.array(z.string().trim().min(1).max(BOOK_OPENING_FIELD_LIMITS.toneKeywordItem))
    .max(BOOK_OPENING_FIELD_LIMITS.toneKeywordsMax)
    .default([]),
  estimatedChapterCount: z.number().int().min(DIRECTOR_MIN_TARGET_CHAPTER_COUNT).max(DIRECTOR_MAX_TARGET_CHAPTER_COUNT).nullable().default(80),
  defaultChapterLength: z.number().int().min(MIN_BOOK_DEFAULT_CHAPTER_LENGTH).max(MAX_BOOK_DEFAULT_CHAPTER_LENGTH).nullable().default(null),
  writingLanguage: z.enum(WRITING_LANGUAGES).default("zh-CN"),
  genreId: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.genreId).nullable().optional(),
  genreName: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.genreName).default(""),
  primaryStoryModeId: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.primaryStoryModeId).nullable().optional(),
  primaryStoryModeName: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.primaryStoryModeName).default(""),
  worldSetupMode: z.enum(BOOK_OPENING_WORLD_MODES).default("auto_generate"),
  runMode: z.enum(BOOK_OPENING_RUN_MODES).default("stage_review"),
  referenceBookAnalysisId: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.referenceBookAnalysisId).nullable().optional(),
  referenceBookTitle: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.referenceBookTitle).default(""),
  referenceClosenessMode: z.enum(BOOK_OPENING_REFERENCE_CLOSENESS_MODES).nullable().optional(),
  referenceCarryoverSummary: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.referenceCarryoverSummary).default(""),
  mechanicsSummary: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.mechanicsSummary).default(""),
  aiAssumptions: z.array(z.string().trim().min(1).max(BOOK_OPENING_FIELD_LIMITS.aiAssumptionItem))
    .max(BOOK_OPENING_FIELD_LIMITS.aiAssumptionsMax)
    .default([]),
});

export type BookOpeningBrief = z.infer<typeof bookOpeningBriefSchema>;

export const bookOpeningTurnPayloadSchema = z.object({
  brief: bookOpeningBriefSchema,
  quickReplies: z.array(z.string().trim().min(1).max(BOOK_OPENING_FIELD_LIMITS.quickReplyItem))
    .max(BOOK_OPENING_FIELD_LIMITS.quickRepliesMax)
    .default([]),
  readyToLaunch: z.boolean().default(false),
  missingNotes: z.array(z.string().trim().min(1).max(BOOK_OPENING_FIELD_LIMITS.missingNoteItem))
    .max(BOOK_OPENING_FIELD_LIMITS.missingNotesMax)
    .default([]),
  launchedNovelId: z.string().trim().min(1).max(160).optional(),
  launchedTitle: z.string().trim().min(1).max(160).optional(),
});

export type BookOpeningTurnPayload = z.infer<typeof bookOpeningTurnPayloadSchema>;

export const bookOpeningTurnSchema = z.object({
  id: z.string(),
  requestText: z.string(),
  replyText: z.string().nullable(),
  status: z.enum(["running", "completed", "failed", "interrupted"]),
  createdAt: z.string(),
  payload: bookOpeningTurnPayloadSchema.nullable(),
});

export type BookOpeningTurn = z.infer<typeof bookOpeningTurnSchema>;

export const bookOpeningSessionSummarySchema = z.object({
  sessionId: z.string(),
  title: z.string(),
  previewText: z.string(),
  turnCount: z.number().int().nonnegative(),
  readyToLaunch: z.boolean(),
  launchedNovelId: z.string().nullable(),
  referenceBookTitle: z.string().nullable().optional(),
  updatedAt: z.string(),
});

export type BookOpeningSessionSummary = z.infer<typeof bookOpeningSessionSummarySchema>;

export const bookOpeningSessionStateSchema = z.object({
  sessionId: z.string(),
  turns: z.array(bookOpeningTurnSchema),
  brief: bookOpeningBriefSchema.nullable(),
  quickReplies: z.array(z.string()),
  readyToLaunch: z.boolean(),
  missingNotes: z.array(z.string()),
  launchedNovelId: z.string().nullable(),
  launchedTitle: z.string().nullable(),
});

export type BookOpeningSessionState = z.infer<typeof bookOpeningSessionStateSchema>;

export const sendBookOpeningMessageSchema = z.object({
  requestId: z.string().trim().min(1).max(160),
  requestText: z.string().trim().min(1).max(4000),
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  provider: z.string().trim().min(1).max(80).optional(),
  model: z.string().trim().min(1).max(160).optional(),
  reasoningEnabled: z.boolean().optional(),
  referenceBookAnalysisId: z.string().trim().max(160).nullable().optional(),
  referenceClosenessMode: z.enum(BOOK_OPENING_REFERENCE_CLOSENESS_MODES).nullable().optional(),
});

export type SendBookOpeningMessageInput = z.infer<typeof sendBookOpeningMessageSchema>;

export const launchBookOpeningSchema = z.object({
  workingTitle: z.string().trim().min(1).max(120).optional(),
  estimatedChapterCount: z.number().int().min(DIRECTOR_MIN_TARGET_CHAPTER_COUNT).max(DIRECTOR_MAX_TARGET_CHAPTER_COUNT).optional(),
  defaultChapterLength: z.number().int().min(MIN_BOOK_DEFAULT_CHAPTER_LENGTH).max(MAX_BOOK_DEFAULT_CHAPTER_LENGTH).optional(),
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  worldSetupMode: z.enum(BOOK_OPENING_WORLD_MODES).optional(),
  runMode: z.enum(BOOK_OPENING_RUN_MODES).optional(),
  polishChapterTitles: z.boolean().optional(),
  referenceBookAnalysisId: z.string().trim().max(160).nullable().optional(),
  referenceClosenessMode: z.enum(BOOK_OPENING_REFERENCE_CLOSENESS_MODES).optional(),
  provider: z.string().trim().min(1).max(80).optional(),
  model: z.string().trim().min(1).max(160).optional(),
});

export type LaunchBookOpeningInput = z.infer<typeof launchBookOpeningSchema>;

export const launchBookOpeningResultSchema = z.object({
  novelId: z.string(),
  title: z.string(),
  workflowTaskId: z.string(),
  route: z.string(),
});

export type LaunchBookOpeningResult = z.infer<typeof launchBookOpeningResultSchema>;
