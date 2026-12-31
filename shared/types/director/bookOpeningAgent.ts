import { z } from "zod";
import { WRITING_LANGUAGES } from "../novel.js";
import { bookGoalSchema } from "./bookGoal.js";
import { CREATIVE_CARRYOVER_CLOSENESS_MODES } from "../creativeCarryoverContract.js";
import {
  DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
  DIRECTOR_MIN_TARGET_CHAPTER_COUNT,
} from "../novelDirector.js";
import {
  MAX_BOOK_DEFAULT_CHAPTER_LENGTH,
  MIN_BOOK_DEFAULT_CHAPTER_LENGTH,
} from "../chapterLengthControl.js";
import {
  assistantAttachmentInputSchema,
  assistantCompressedSummarySchema,
  assistantContextConfigPatchSchema,
  assistantContextConfigSchema,
  assistantImageFallbackModeSchema,
  assistantTurnAttachmentSummarySchema,
} from "../assistantEnhancements.js";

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

export const BOOK_OPENING_TRIAL_POVS = [
  "first_person",
  "third_limited",
  "third_omniscient",
] as const;
export type BookOpeningTrialPov = typeof BOOK_OPENING_TRIAL_POVS[number];

export const BOOK_OPENING_TRIAL_PACINGS = [
  "fast_hook",
  "balanced",
  "slow_burn",
] as const;
export type BookOpeningTrialPacing = typeof BOOK_OPENING_TRIAL_PACINGS[number];

export const BOOK_OPENING_TRIAL_LIMITS = {
  scenePrompt: 400,
  toneNote: 200,
  sceneTitle: 120,
  prose: 3600,
  voiceSummary: 400,
  pacingSummary: 300,
  directionNote: 600,
  minTargetWords: 300,
  maxTargetWords: 600,
  defaultTargetWords: 450,
  maxStoredTrials: 5,
} as const;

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

export const bookOpeningErrorUiMessageSchema = z.object({
  key: z.union([
    z.string().startsWith("errors:modelService."),
    z.string().regex(/^settingsPages:localAgents\.errors\.[a-zA-Z]+$/),
  ]),
  params: z.object({ status: z.number().int().min(400).max(599) }).optional(),
});

export const bookOpeningTurnSchema = z.object({
  id: z.string(),
  requestText: z.string(),
  replyText: z.string().nullable(),
  errorUiMessage: bookOpeningErrorUiMessageSchema.optional(),
  status: z.enum(["running", "completed", "failed", "interrupted"]),
  createdAt: z.string(),
  payload: bookOpeningTurnPayloadSchema.nullable(),
  attachments: z.array(assistantTurnAttachmentSummarySchema).optional(),
});

export type BookOpeningTurn = z.infer<typeof bookOpeningTurnSchema>;

export const bookOpeningSessionSummarySchema = z.object({
  sessionId: z.string(),
  title: z.string(),
  customTitle: z.string().nullable().optional(),
  previewText: z.string(),
  turnCount: z.number().int().nonnegative(),
  readyToLaunch: z.boolean(),
  launchedNovelId: z.string().nullable(),
  referenceBookTitle: z.string().nullable().optional(),
  updatedAt: z.string(),
});

export type BookOpeningSessionSummary = z.infer<typeof bookOpeningSessionSummarySchema>;

export const bookOpeningTrialPreferenceSchema = z.object({
  trialId: z.string().trim().min(1).max(160),
  sceneTitle: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.sceneTitle).default(""),
  pov: z.enum(BOOK_OPENING_TRIAL_POVS),
  pacing: z.enum(BOOK_OPENING_TRIAL_PACINGS),
  toneNote: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.toneNote).default(""),
  voiceSummary: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.voiceSummary).default(""),
  pacingSummary: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.pacingSummary).default(""),
  directionNote: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.directionNote).default(""),
  adoptedAt: z.string(),
});

export type BookOpeningTrialPreference = z.infer<typeof bookOpeningTrialPreferenceSchema>;

export const bookOpeningTrialScenePayloadSchema = z.object({
  scenePrompt: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.scenePrompt).default(""),
  pov: z.enum(BOOK_OPENING_TRIAL_POVS).default("third_limited"),
  pacing: z.enum(BOOK_OPENING_TRIAL_PACINGS).default("balanced"),
  toneNote: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.toneNote).default(""),
  targetWords: z.number().int().min(BOOK_OPENING_TRIAL_LIMITS.minTargetWords).max(BOOK_OPENING_TRIAL_LIMITS.maxTargetWords).default(BOOK_OPENING_TRIAL_LIMITS.defaultTargetWords),
  writingLanguage: z.enum(WRITING_LANGUAGES).default("zh-CN"),
  sceneTitle: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.sceneTitle).default(""),
  prose: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.prose).default(""),
  wordCount: z.number().int().nonnegative().default(0),
  voiceSummary: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.voiceSummary).default(""),
  pacingSummary: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.pacingSummary).default(""),
  directionNote: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.directionNote).default(""),
  adopted: z.boolean().default(false),
  adoptedAt: z.string().nullable().default(null),
});

export type BookOpeningTrialScenePayload = z.infer<typeof bookOpeningTrialScenePayloadSchema>;

export const bookOpeningTrialSceneSchema = z.object({
  id: z.string(),
  status: z.enum(["running", "completed", "failed", "interrupted"]),
  createdAt: z.string(),
  errorMessage: z.string().nullable().default(null),
  payload: bookOpeningTrialScenePayloadSchema,
});

export type BookOpeningTrialScene = z.infer<typeof bookOpeningTrialSceneSchema>;

export const createBookOpeningTrialSceneSchema = z.object({
  requestId: z.string().trim().min(1).max(160),
  scenePrompt: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.scenePrompt).optional(),
  pov: z.enum(BOOK_OPENING_TRIAL_POVS).default("third_limited"),
  pacing: z.enum(BOOK_OPENING_TRIAL_PACINGS).default("balanced"),
  toneNote: z.string().trim().max(BOOK_OPENING_TRIAL_LIMITS.toneNote).optional(),
  targetWords: z.number().int().min(BOOK_OPENING_TRIAL_LIMITS.minTargetWords).max(BOOK_OPENING_TRIAL_LIMITS.maxTargetWords).default(BOOK_OPENING_TRIAL_LIMITS.defaultTargetWords),
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  provider: z.string().trim().min(1).max(80).optional(),
  model: z.string().trim().min(1).max(160).optional(),
  reasoningEnabled: z.boolean().optional(),
});

export type CreateBookOpeningTrialSceneInput = z.infer<typeof createBookOpeningTrialSceneSchema>;

export const bookOpeningSessionStateSchema = z.object({
  sessionId: z.string(),
  customTitle: z.string().nullable().optional(),
  contextConfig: assistantContextConfigSchema.optional(),
  compressedSummary: assistantCompressedSummarySchema.nullable().optional(),
  turns: z.array(bookOpeningTurnSchema),
  brief: bookOpeningBriefSchema.nullable(),
  quickReplies: z.array(z.string()),
  readyToLaunch: z.boolean(),
  missingNotes: z.array(z.string()),
  launchedNovelId: z.string().nullable(),
  launchedTitle: z.string().nullable(),
  trialScenes: z.array(bookOpeningTrialSceneSchema).default([]),
  adoptedTrialPreference: bookOpeningTrialPreferenceSchema.nullable().default(null),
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
  contextConfig: assistantContextConfigPatchSchema.optional(),
  attachments: z.array(assistantAttachmentInputSchema).max(6).optional(),
  imageFallbackMode: assistantImageFallbackModeSchema.optional(),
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
  adoptedTrialId: z.string().trim().min(1).max(160).nullable().optional(),
  endingDirection: z.string().trim().max(BOOK_OPENING_FIELD_LIMITS.endingDirection).nullable().optional(),
  endingDirectionAuthorConfirmed: z.boolean().optional(),
  bookGoal: bookGoalSchema.nullable().optional(),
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
