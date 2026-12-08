import { z } from "zod";
import { WRITING_LANGUAGES } from "../novel.js";
import { CREATIVE_CARRYOVER_CLOSENESS_MODES } from "../creativeCarryoverContract.js";
import { DIRECTOR_MIN_TARGET_CHAPTER_COUNT } from "../novelDirector.js";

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

export const bookOpeningBriefSchema = z.object({
  narrativeForm: z.enum(["long_novel", "short_story"]).nullable().optional(),
  workingTitle: z.string().trim().max(120).default(""),
  alternateTitles: z.array(z.string().trim().min(1).max(120)).max(5).default([]),
  logline: z.string().trim().max(1000).default(""),
  positioning: z.string().trim().max(400).default(""),
  sellingPoint: z.string().trim().max(800).default(""),
  coreConflict: z.string().trim().max(800).default(""),
  protagonistPath: z.string().trim().max(800).default(""),
  endingDirection: z.string().trim().max(600).default(""),
  hookStrategy: z.string().trim().max(600).default(""),
  progressionLoop: z.string().trim().max(600).default(""),
  first30ChapterPromise: z.string().trim().max(800).default(""),
  targetAudience: z.string().trim().max(240).default(""),
  toneKeywords: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  estimatedChapterCount: z.number().int().min(DIRECTOR_MIN_TARGET_CHAPTER_COUNT).max(500).nullable().default(80),
  writingLanguage: z.enum(WRITING_LANGUAGES).default("zh-CN"),
  genreId: z.string().trim().max(160).nullable().optional(),
  genreName: z.string().trim().max(120).default(""),
  primaryStoryModeId: z.string().trim().max(160).nullable().optional(),
  primaryStoryModeName: z.string().trim().max(120).default(""),
  worldSetupMode: z.enum(BOOK_OPENING_WORLD_MODES).default("auto_generate"),
  runMode: z.enum(BOOK_OPENING_RUN_MODES).default("stage_review"),
  referenceBookAnalysisId: z.string().trim().max(160).nullable().optional(),
  referenceBookTitle: z.string().trim().max(200).default(""),
  referenceClosenessMode: z.enum(BOOK_OPENING_REFERENCE_CLOSENESS_MODES).nullable().optional(),
  referenceCarryoverSummary: z.string().trim().max(1200).default(""),
});

export type BookOpeningBrief = z.infer<typeof bookOpeningBriefSchema>;

export const bookOpeningTurnPayloadSchema = z.object({
  brief: bookOpeningBriefSchema,
  quickReplies: z.array(z.string().trim().min(1).max(120)).max(4).default([]),
  readyToLaunch: z.boolean().default(false),
  missingNotes: z.array(z.string().trim().min(1).max(200)).max(4).default([]),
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
  estimatedChapterCount: z.number().int().min(DIRECTOR_MIN_TARGET_CHAPTER_COUNT).max(500).optional(),
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  worldSetupMode: z.enum(BOOK_OPENING_WORLD_MODES).optional(),
  runMode: z.enum(BOOK_OPENING_RUN_MODES).optional(),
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
