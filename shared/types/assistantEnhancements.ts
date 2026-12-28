import { z } from "zod";

export const ASSISTANT_KINDS = [
  "book_opening",
  "book_edit",
  "outline_workbench",
] as const;

export type AssistantKind = (typeof ASSISTANT_KINDS)[number];

export const DEFAULT_ASSISTANT_SESSION_ID = "default";

export const BOOK_OPENING_CONTEXT_SECTIONS = [
  "catalog",
  "current_brief",
  "reference_book",
] as const;

export type BookOpeningContextSection = (typeof BOOK_OPENING_CONTEXT_SECTIONS)[number];

export const BOOK_EDIT_CONTEXT_SECTIONS = [
  "book_contract",
  "world",
  "directives",
  "characters",
  "volumes",
  "chapter_plans",
  "ledgers",
  "on_demand_research",
] as const;

export type BookEditContextSection = (typeof BOOK_EDIT_CONTEXT_SECTIONS)[number];

export const OUTLINE_WORKBENCH_CONTEXT_SECTIONS = [
  "story_meta",
  "volumes",
  "chapters",
  "characters",
  "payoffs",
  "facts",
  "prior_proposal",
] as const;

export type OutlineWorkbenchContextSection = (typeof OUTLINE_WORKBENCH_CONTEXT_SECTIONS)[number];

export const ASSISTANT_CONTEXT_SECTIONS_BY_KIND: Record<AssistantKind, readonly string[]> = {
  book_opening: BOOK_OPENING_CONTEXT_SECTIONS,
  book_edit: BOOK_EDIT_CONTEXT_SECTIONS,
  outline_workbench: OUTLINE_WORKBENCH_CONTEXT_SECTIONS,
};

export const ASSISTANT_ATTACHMENT_LIMITS = {
  maxDocumentBytes: 5 * 1024 * 1024,
  maxImageBytes: 8 * 1024 * 1024,
  maxDocumentChars: 24_000,
  maxTotalDocumentChars: 40_000,
  maxDocumentsPerTurn: 4,
  maxImagesPerTurn: 4,
  maxAttachmentsPerTurn: 6,
  maxImageDimensionPx: 1568,
  maxInputImageDimensionPx: 16_000,
  thumbnailDimensionPx: 200,
  maxExcerptChars: 300,
  maxImageDataUrlLength: 6 * 1024 * 1024,
  maxImageThumbnailDataUrlLength: 400_000,
  maxTurnJsonBodyBytes: 32 * 1024 * 1024,
  allowedDocumentExtensions: [".txt", ".md", ".markdown", ".json", ".csv", ".docx"] as const,
  allowedImageMimeTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"] as const,
} as const;

export const assistantChapterRangeSchema = z.object({
  from: z.number().int().positive().max(100_000).nullable().optional(),
  to: z.number().int().positive().max(100_000).nullable().optional(),
});

export type AssistantChapterRange = z.infer<typeof assistantChapterRangeSchema>;

export const assistantContextConfigSchema = z.object({
  includedSections: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  chapterRange: assistantChapterRangeSchema.nullable().optional(),
  maxHistoryTurns: z.number().int().min(1).max(30).default(12),
  autoSummarize: z.boolean().default(true),
  summarizeThresholdTurns: z.number().int().min(1).max(20).default(4),
});

export type AssistantContextConfig = z.infer<typeof assistantContextConfigSchema>;

export const assistantContextConfigPatchSchema = z.object({
  includedSections: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  chapterRange: assistantChapterRangeSchema.nullable().optional(),
  maxHistoryTurns: z.number().int().min(1).max(30).optional(),
  autoSummarize: z.boolean().optional(),
  summarizeThresholdTurns: z.number().int().min(1).max(20).optional(),
});

export type AssistantContextConfigPatch = z.infer<typeof assistantContextConfigPatchSchema>;

export const assistantCompressedSummarySchema = z.object({
  summaryText: z.string().trim().min(1).max(4000),
  keyDecisions: z.array(z.string().trim().min(1).max(240)).max(12).default([]),
  openQuestions: z.array(z.string().trim().min(1).max(240)).max(8).default([]),
  summarizedUpToTurnId: z.string().trim().min(1).max(160),
  summarizedTurnCount: z.number().int().nonnegative(),
  updatedAt: z.string().trim().min(1),
});

export type AssistantCompressedSummary = z.infer<typeof assistantCompressedSummarySchema>;

export const assistantDocumentAttachmentInputSchema = z.object({
  id: z.string().trim().min(1).max(120),
  kind: z.literal("document"),
  fileName: z.string().trim().min(1).max(240),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.number().int().nonnegative().max(ASSISTANT_ATTACHMENT_LIMITS.maxDocumentBytes),
  textContent: z.string().min(1).max(ASSISTANT_ATTACHMENT_LIMITS.maxDocumentChars),
  charCount: z.number().int().positive().max(ASSISTANT_ATTACHMENT_LIMITS.maxDocumentChars),
  originalCharCount: z.number().int().nonnegative().optional(),
  truncated: z.boolean().default(false),
});

export type AssistantDocumentAttachmentInput = z.infer<typeof assistantDocumentAttachmentInputSchema>;

export const assistantImageAttachmentInputSchema = z.object({
  id: z.string().trim().min(1).max(120),
  kind: z.literal("image"),
  fileName: z.string().trim().min(1).max(240),
  mimeType: z.enum(ASSISTANT_ATTACHMENT_LIMITS.allowedImageMimeTypes),
  sizeBytes: z.number().int().nonnegative().max(ASSISTANT_ATTACHMENT_LIMITS.maxImageBytes),
  dataUrl: z.string().min(20).max(ASSISTANT_ATTACHMENT_LIMITS.maxImageDataUrlLength),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  thumbnailDataUrl: z.string().max(ASSISTANT_ATTACHMENT_LIMITS.maxImageThumbnailDataUrlLength).optional(),
});

export type AssistantImageAttachmentInput = z.infer<typeof assistantImageAttachmentInputSchema>;

export const assistantAttachmentInputSchema = z.discriminatedUnion("kind", [
  assistantDocumentAttachmentInputSchema,
  assistantImageAttachmentInputSchema,
]);

export type AssistantAttachmentInput = z.infer<typeof assistantAttachmentInputSchema>;

export const assistantTurnAttachmentSummarySchema = z.object({
  id: z.string().trim().min(1).max(120),
  kind: z.enum(["document", "image"]),
  fileName: z.string().trim().min(1).max(240),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.number().int().nonnegative(),
  charCount: z.number().int().nonnegative().optional(),
  originalCharCount: z.number().int().nonnegative().optional(),
  truncated: z.boolean().optional(),
  excerpt: z.string().max(ASSISTANT_ATTACHMENT_LIMITS.maxExcerptChars + 4).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  thumbnailDataUrl: z.string().max(ASSISTANT_ATTACHMENT_LIMITS.maxImageThumbnailDataUrlLength).optional(),
  visionDegraded: z.boolean().optional(),
});

export type AssistantTurnAttachmentSummary = z.infer<typeof assistantTurnAttachmentSummarySchema>;

export const assistantImageFallbackModeSchema = z.enum(["require_vision", "strip_images"]);
export type AssistantImageFallbackMode = z.infer<typeof assistantImageFallbackModeSchema>;

export const assistantUiMessageSchema = z.object({
  key: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  fieldPath: z.array(z.union([z.string(), z.number()])).optional(),
  fallback: z.string().optional(),
});

export const assistantVisionCapabilitySchema = z.object({
  state: z.enum(["supported", "unsupported", "unknown"]),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  reason: z.string(),
  reasonUiMessage: assistantUiMessageSchema.optional(),
});

export type AssistantVisionCapability = z.infer<typeof assistantVisionCapabilitySchema>;

export const assistantSessionProtectionReasonSchema = z.enum([
  "running",
  "launched_book",
  "queued_edits",
  "pending_proposal",
]);

export type AssistantSessionProtectionReason = z.infer<typeof assistantSessionProtectionReasonSchema>;

export const assistantSessionSummarySchema = z.object({
  sessionId: z.string().trim().min(1).max(120),
  assistantKind: z.enum(ASSISTANT_KINDS),
  resourceId: z.string().trim().min(1).max(160),
  title: z.string(),
  customTitle: z.string().nullable().default(null),
  fallbackTitleKind: z.enum(["default", "new"]).optional(),
  previewText: z.string(),
  turnCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
  isDefault: z.boolean().default(false),
  hasRunningTurn: z.boolean().default(false),
  hasCompressedSummary: z.boolean().default(false),
  compressedSummary: assistantCompressedSummarySchema.nullable().optional(),
  contextConfig: assistantContextConfigSchema.optional(),
  protectionReason: assistantSessionProtectionReasonSchema.nullable().default(null),
  launchedNovelId: z.string().nullable().optional(),
  readyToLaunch: z.boolean().optional(),
  referenceBookTitle: z.string().nullable().optional(),
});

export type AssistantSessionSummary = z.infer<typeof assistantSessionSummarySchema>;

export const assistantSessionRetentionPolicySchema = z.object({
  autoCleanupEnabled: z.boolean().default(false),
  retentionDays: z.number().int().min(1).max(365).default(30),
  maxSessionsPerScope: z.number().int().min(5).max(200).default(30),
  keepLaunchedOpeningSessions: z.boolean().default(true),
});

export type AssistantSessionRetentionPolicy = z.infer<typeof assistantSessionRetentionPolicySchema>;

export const assistantSessionCleanupInputSchema = z.object({
  assistantKind: z.enum(ASSISTANT_KINDS).optional(),
  resourceId: z.string().trim().min(1).max(160).optional(),
  olderThanDays: z.number().int().min(1).max(365).optional(),
  keepLatestCount: z.number().int().min(0).max(200).optional(),
  keepLaunchedOpeningSessions: z.boolean().optional(),
  dryRun: z.boolean().default(true),
});

export type AssistantSessionCleanupInput = z.infer<typeof assistantSessionCleanupInputSchema>;

export const assistantSessionCleanupCandidateSchema = z.object({
  sessionId: z.string(),
  assistantKind: z.enum(ASSISTANT_KINDS),
  resourceId: z.string(),
  title: z.string(),
  turnCount: z.number().int().nonnegative(),
  updatedAt: z.string(),
  reason: z.enum(["expired", "over_limit"]),
});

export type AssistantSessionCleanupCandidate = z.infer<typeof assistantSessionCleanupCandidateSchema>;

export const assistantSessionCleanupResultSchema = z.object({
  dryRun: z.boolean(),
  deletedCount: z.number().int().nonnegative(),
  deletedSessionIds: z.array(z.string()),
  skippedProtected: z.number().int().nonnegative(),
  candidateSessions: z.array(assistantSessionCleanupCandidateSchema),
});

export type AssistantSessionCleanupResult = z.infer<typeof assistantSessionCleanupResultSchema>;

export const prepareAssistantAttachmentInputSchema = z.object({
  fileName: z.string().trim().min(1).max(240),
  mimeType: z.string().trim().max(120).optional(),
  fileBase64: z.string().min(1).max(16 * 1024 * 1024),
});

export type PrepareAssistantAttachmentInput = z.infer<typeof prepareAssistantAttachmentInputSchema>;

export const createAssistantSessionInputSchema = z.object({
  title: z.string().trim().max(120).optional(),
  contextConfig: assistantContextConfigPatchSchema.optional(),
});

export type CreateAssistantSessionInput = z.infer<typeof createAssistantSessionInputSchema>;

export const updateAssistantSessionInputSchema = z.object({
  title: z.string().trim().max(120).nullable().optional(),
  contextConfig: assistantContextConfigPatchSchema.optional(),
});

export type UpdateAssistantSessionInput = z.infer<typeof updateAssistantSessionInputSchema>;

export const compressAssistantSessionInputSchema = z.object({
  provider: z.string().trim().min(1).max(80).optional(),
  model: z.string().trim().min(1).max(160).optional(),
  writingLanguage: z.enum(["zh-CN", "en"]).optional(),
  keepRecentTurns: z.number().int().min(1).max(30).optional(),
});

export type CompressAssistantSessionInput = z.infer<typeof compressAssistantSessionInputSchema>;

export const assistantSessionIdParamSchema = z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/);

export function createDefaultAssistantContextConfig(kind: AssistantKind): AssistantContextConfig {
  return {
    includedSections: [...ASSISTANT_CONTEXT_SECTIONS_BY_KIND[kind]],
    chapterRange: null,
    maxHistoryTurns: 12,
    autoSummarize: true,
    summarizeThresholdTurns: 4,
  };
}
