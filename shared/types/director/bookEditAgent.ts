import { z } from "zod";
import { BOOK_GOAL_ITEM_KEYS, BOOK_GOAL_SOURCES } from "./bookGoal.js";
import type { WriteGuardSummary } from "../writeGuard.js";
import {
  assistantAttachmentInputSchema,
  assistantContextConfigPatchSchema,
  assistantImageFallbackModeSchema,
  assistantSessionIdParamSchema,
  assistantTurnAttachmentSummarySchema,
  type AssistantCompressedSummary,
  type AssistantContextConfig,
} from "../assistantEnhancements.js";

export const BOOK_EDIT_GOAL_FIELDS = [
  "authorStatement",
  "scaleLabel",
  ...BOOK_GOAL_ITEM_KEYS,
] as const;

export type BookEditGoalField = (typeof BOOK_EDIT_GOAL_FIELDS)[number];

export const bookEditRoadmapStageDraftSchema = z.object({
  stageId: z.string().trim().min(1).max(40).optional(),
  name: z.string().trim().min(1).max(100),
  stageScope: z.string().trim().min(1).max(200),
  changeFocus: z.string().trim().min(1).max(220),
  triggerAndDecision: z.string().trim().min(1).max(240),
  costAndConsequence: z.string().trim().min(1).max(240),
  exitEvidence: z.string().trim().min(1).max(220),
});

export type BookEditRoadmapStageDraft = z.infer<typeof bookEditRoadmapStageDraftSchema>;

export const BOOK_EDIT_CONTRACT_FIELDS = [
  "readingPromise",
  "protagonistFantasy",
  "coreSellingPoint",
  "chapter3Payoff",
  "chapter10Payoff",
  "chapter30Payoff",
  "escalationLadder",
  "relationshipMainline",
  "absoluteRedLines",
] as const;

export type BookEditContractField = (typeof BOOK_EDIT_CONTRACT_FIELDS)[number];

export const BOOK_EDIT_CHARACTER_CAST_ROLES = [
  "protagonist",
  "antagonist",
  "ally",
  "foil",
  "mentor",
  "love_interest",
  "pressure_source",
  "catalyst",
] as const;

export type BookEditCharacterCastRole = (typeof BOOK_EDIT_CHARACTER_CAST_ROLES)[number];

export const BOOK_EDIT_CHARACTER_GENDERS = ["male", "female", "other", "unknown"] as const;

export type BookEditCharacterGender = (typeof BOOK_EDIT_CHARACTER_GENDERS)[number];

export const BOOK_EDIT_CHARACTER_FIELDS = [
  "role",
  "castRole",
  "gender",
  "relationToProtagonist",
  "storyFunction",
  "personality",
  "background",
  "outerGoal",
  "innerNeed",
  "fear",
  "secret",
  "moralLine",
  "appearance",
  "voiceTexture",
  "currentGoal",
] as const;

export type BookEditCharacterField = (typeof BOOK_EDIT_CHARACTER_FIELDS)[number];

export const BOOK_EDIT_VOLUME_FIELDS = [
  "title",
  "summary",
  "mainPromise",
  "escalationMode",
  "protagonistChange",
  "climax",
  "nextVolumeHook",
] as const;

export type BookEditVolumeField = (typeof BOOK_EDIT_VOLUME_FIELDS)[number];

export const BOOK_EDIT_CHAPTER_PLAN_FIELDS = [
  "title",
  "summary",
  "purpose",
  "taskSheet",
  "mustAvoid",
] as const;

export type BookEditChapterPlanField = (typeof BOOK_EDIT_CHAPTER_PLAN_FIELDS)[number];

export const BOOK_EDIT_WORLD_FIELDS = [
  "title",
  "summary",
  "identity",
  "tone",
  "coreConflict",
  "rulesSummary",
] as const;

export type BookEditWorldField = (typeof BOOK_EDIT_WORLD_FIELDS)[number];

export const BOOK_EDIT_PAYOFF_STATUSES = [
  "setup",
  "hinted",
  "pending_payoff",
  "paid_off",
  "failed",
  "overdue",
] as const;

export type BookEditPayoffStatus = (typeof BOOK_EDIT_PAYOFF_STATUSES)[number];

export const BOOK_EDIT_PAYOFF_SCOPES = ["book", "volume", "chapter"] as const;
export type BookEditPayoffScope = (typeof BOOK_EDIT_PAYOFF_SCOPES)[number];

export const BOOK_EDIT_RESOURCE_STATUSES = [
  "available",
  "hidden",
  "borrowed",
  "transferred",
  "lost",
  "consumed",
  "damaged",
  "destroyed",
  "stale",
] as const;

export type BookEditResourceStatus = (typeof BOOK_EDIT_RESOURCE_STATUSES)[number];

export const BOOK_EDIT_RESOURCE_TYPES = [
  "physical_item",
  "clue",
  "credential",
  "ability_resource",
  "relationship_token",
  "consumable",
  "hidden_card",
  "world_resource",
] as const;

export type BookEditResourceType = (typeof BOOK_EDIT_RESOURCE_TYPES)[number];

export const BOOK_EDIT_RESOURCE_FUNCTIONS = [
  "tool",
  "clue",
  "weapon",
  "proof",
  "key",
  "cost",
  "promise",
  "hidden_card",
  "constraint",
] as const;

export type BookEditResourceFunction = (typeof BOOK_EDIT_RESOURCE_FUNCTIONS)[number];

export const bookEditReplanChapterDraftSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(2000),
  purpose: z.string().trim().max(600).default(""),
  taskSheet: z.string().trim().max(2000).default(""),
  mustAvoid: z.string().trim().max(1000).default(""),
});

export type BookEditReplanChapterDraft = z.infer<typeof bookEditReplanChapterDraftSchema>;

export const BOOK_STEERING_SCOPES = [
  "all_future",
  "pacing",
  "style",
  "character",
  "plot",
] as const;

export type BookSteeringScope = (typeof BOOK_STEERING_SCOPES)[number];

export const bookSteeringDirectiveSchema = z.object({
  id: z.string().trim().min(1).max(120),
  scope: z.enum(BOOK_STEERING_SCOPES),
  title: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(1200),
  enabled: z.boolean(),
  createdAt: z.string().trim().min(1),
  sourceTurnId: z.string().trim().min(1).max(160).nullable().optional(),
});

export type BookSteeringDirective = z.infer<typeof bookSteeringDirectiveSchema>;

export const BOOK_EDIT_SCOPE_CLASSES = [
  "author_explicit",
  "ai_provisional",
  "opening_local",
  "book_boundary",
] as const;

export type BookEditScopeClass = (typeof BOOK_EDIT_SCOPE_CLASSES)[number];

export const BOOK_EDIT_RECOMMENDED_ACTIONS = [
  "apply",
  "optional",
  "preserve",
  "review_prose",
] as const;

export type BookEditRecommendedAction = (typeof BOOK_EDIT_RECOMMENDED_ACTIONS)[number];

export const BOOK_EDIT_STAGE_SCOPE_MODES = [
  "expanding",
  "fixed_stage",
  "episodic",
  "flexible",
] as const;

export type BookEditStageScopeMode = (typeof BOOK_EDIT_STAGE_SCOPE_MODES)[number];

const opId = z.string().trim().min(1).max(120);
const shortText = z.string().trim().min(1).max(240);
const reasonText = z.string().trim().min(1).max(600);
const fieldValue = z.string().max(12000);

const bookEditOperationImpactMetaFields = {
  scopeClass: z.enum(BOOK_EDIT_SCOPE_CLASSES).optional(),
  impactBasis: z.string().trim().min(1).max(400).optional(),
  dependsOn: z.array(opId).max(10).optional(),
  recommendedAction: z.enum(BOOK_EDIT_RECOMMENDED_ACTIONS).optional(),
  preservedItems: z.array(z.string().trim().min(1).max(200)).max(6).optional(),
  stageRefs: z.array(z.string().trim().min(1).max(120)).max(6).optional(),
};

export const bookEditOperationSchema = z.discriminatedUnion("targetType", [
  z.object({
    id: opId,
    targetType: z.literal("book_goal"),
    beforeSource: z.enum(BOOK_GOAL_SOURCES).optional(),
    field: z.enum(BOOK_EDIT_GOAL_FIELDS),
    label: shortText,
    before: fieldValue,
    after: fieldValue,
    source: z.enum(BOOK_GOAL_SOURCES).optional(),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("book_roadmap"),
    stageScopeMode: z.enum(BOOK_EDIT_STAGE_SCOPE_MODES).optional(),
    bookBounds: z.string().trim().max(320).optional(),
    stages: z.array(bookEditRoadmapStageDraftSchema).min(1).max(6).optional(),
    before: fieldValue,
    beforeFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("book_contract"),
    field: z.enum(BOOK_EDIT_CONTRACT_FIELDS),
    label: shortText,
    before: fieldValue,
    after: fieldValue,
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("character"),
    characterId: opId,
    characterName: shortText,
    field: z.enum(BOOK_EDIT_CHARACTER_FIELDS),
    label: shortText,
    before: fieldValue,
    after: fieldValue,
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("volume"),
    volumeId: opId,
    volumeOrder: z.number().int().positive(),
    volumeTitle: shortText,
    field: z.enum(BOOK_EDIT_VOLUME_FIELDS),
    label: shortText,
    before: fieldValue,
    after: fieldValue,
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("chapter_plan"),
    planId: opId,
    volumeId: opId,
    chapterOrder: z.number().int().positive(),
    chapterTitle: shortText,
    field: z.enum(BOOK_EDIT_CHAPTER_PLAN_FIELDS),
    label: shortText,
    before: fieldValue,
    after: fieldValue,
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("world"),
    worldId: opId,
    worldName: shortText,
    field: z.enum(BOOK_EDIT_WORLD_FIELDS),
    label: shortText,
    before: fieldValue,
    after: fieldValue,
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("world_force"),
    action: z.enum(["add", "update"]),
    worldId: opId,
    worldName: shortText,
    forceId: opId.optional(),
    name: shortText,
    forceType: z.string().trim().max(80).default(""),
    summary: z.string().trim().max(2000).default(""),
    baseOfPower: z.string().trim().max(1000).default(""),
    currentObjective: z.string().trim().max(1000).default(""),
    pressure: z.string().trim().max(1000).default(""),
    leader: z.string().trim().max(160).optional(),
    narrativeRole: z.string().trim().max(1000).default(""),
    before: fieldValue.optional(),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("character_create"),
    name: z.string().trim().min(1).max(80),
    role: z.string().trim().min(1).max(80),
    castRole: z.enum(BOOK_EDIT_CHARACTER_CAST_ROLES).optional(),
    gender: z.enum(BOOK_EDIT_CHARACTER_GENDERS).optional(),
    relationToProtagonist: z.string().trim().max(400).default(""),
    storyFunction: z.string().trim().max(400).default(""),
    personality: z.string().trim().max(1000).default(""),
    background: z.string().trim().max(2000).default(""),
    outerGoal: z.string().trim().max(600).default(""),
    currentGoal: z.string().trim().max(600).default(""),
    secret: z.string().trim().max(600).default(""),
    voiceTexture: z.string().trim().max(400).default(""),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("character_relation"),
    action: z.enum(["add", "update"]),
    relationId: opId.optional(),
    sourceCharacterId: opId,
    sourceCharacterName: shortText,
    targetCharacterId: opId,
    targetCharacterName: shortText,
    surfaceRelation: z.string().trim().min(1).max(200),
    hiddenTension: z.string().trim().max(600).default(""),
    conflictSource: z.string().trim().max(600).default(""),
    secretAsymmetry: z.string().trim().max(600).default(""),
    dynamicLabel: z.string().trim().max(120).default(""),
    nextTurnPoint: z.string().trim().max(600).default(""),
    before: fieldValue.optional(),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("payoff_ledger"),
    action: z.enum(["add", "update"]),
    ledgerId: opId.optional(),
    title: z.string().trim().min(1).max(160),
    summary: z.string().trim().max(1200).default(""),
    scopeType: z.enum(BOOK_EDIT_PAYOFF_SCOPES).optional(),
    currentStatus: z.enum(BOOK_EDIT_PAYOFF_STATUSES).optional(),
    targetStartChapterOrder: z.number().int().positive().nullable().optional(),
    targetEndChapterOrder: z.number().int().positive().nullable().optional(),
    statusReason: z.string().trim().max(600).optional(),
    before: fieldValue.optional(),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("resource_ledger"),
    action: z.enum(["add", "update"]),
    resourceId: opId.optional(),
    name: z.string().trim().min(1).max(120),
    summary: z.string().trim().max(1200).default(""),
    resourceType: z.enum(BOOK_EDIT_RESOURCE_TYPES).optional(),
    narrativeFunction: z.enum(BOOK_EDIT_RESOURCE_FUNCTIONS).optional(),
    status: z.enum(BOOK_EDIT_RESOURCE_STATUSES).optional(),
    holderCharacterId: opId.nullable().optional(),
    holderCharacterName: z.string().trim().max(120).nullable().optional(),
    readerKnows: z.boolean().optional(),
    holderKnows: z.boolean().optional(),
    before: fieldValue.optional(),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("chapter_plan_structure"),
    action: z.enum(["insert", "remove"]),
    volumeId: opId,
    volumeOrder: z.number().int().positive(),
    planId: opId.optional(),
    chapterOrder: z.number().int().positive(),
    title: z.string().trim().min(1).max(160),
    summary: z.string().trim().max(2000).default(""),
    purpose: z.string().trim().max(600).default(""),
    taskSheet: z.string().trim().max(2000).default(""),
    mustAvoid: z.string().trim().max(1000).default(""),
    before: fieldValue.optional(),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("outline_range_replan"),
    volumeId: opId,
    volumeOrder: z.number().int().positive(),
    fromChapterOrder: z.number().int().positive(),
    toChapterOrder: z.number().int().positive(),
    chapters: z.array(bookEditReplanChapterDraftSchema).min(1).max(12),
    before: fieldValue,
    beforeFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
  z.object({
    id: opId,
    targetType: z.literal("steering_directive"),
    action: z.enum(["add", "remove"]),
    directiveId: opId.optional(),
    scope: z.enum(BOOK_STEERING_SCOPES),
    title: z.string().trim().min(1).max(120),
    content: z.string().trim().max(1200),
    reason: reasonText,
    ...bookEditOperationImpactMetaFields,
  }),
]);

export type BookEditOperation = z.infer<typeof bookEditOperationSchema>;

export const BOOK_EDIT_RESEARCH_TOOLS = [
  "read_chapter_prose",
  "read_foreshadowing_and_resources",
  "read_character_relations",
  "search_book_memory",
] as const;

export type BookEditResearchToolName = (typeof BOOK_EDIT_RESEARCH_TOOLS)[number];

export const bookEditInspectedSourceSchema = z.object({
  tool: z.enum(BOOK_EDIT_RESEARCH_TOOLS),
  label: shortText,
  summary: z.string().trim().min(1).max(300),
});

export type BookEditInspectedSource = z.infer<typeof bookEditInspectedSourceSchema>;

export const bookEditWrittenChapterImpactSchema = z.object({
  chapterId: opId,
  chapterOrder: z.number().int().positive(),
  chapterTitle: shortText,
  reason: reasonText,
  proseFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

export type BookEditWrittenChapterImpact = z.infer<typeof bookEditWrittenChapterImpactSchema>;

export const bookEditSuggestedActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("start_chapter_writing"),
    fromChapter: z.number().int().positive(),
    toChapter: z.number().int().positive(),
    driver: z.enum(["assisted", "auto"]).optional(),
    label: shortText,
    reason: reasonText,
  }),
  z.object({
    kind: z.literal("pause_active_run"),
    label: shortText,
    reason: reasonText,
  }),
  z.object({
    kind: z.literal("open_character_rename"),
    characterId: opId,
    characterName: shortText,
    suggestedNewName: z.string().trim().min(1).max(80).optional(),
    label: shortText,
    reason: reasonText,
  }),
]);

export type BookEditSuggestedAction = z.infer<typeof bookEditSuggestedActionSchema>;

export const bookEditPreservedSummaryItemSchema = z.object({
  scope: z.string().trim().min(1).max(120),
  items: z.array(z.string().trim().min(1).max(360)).min(1).max(8),
  basis: z.string().trim().min(1).max(300).optional(),
});

export type BookEditPreservedSummaryItem = z.infer<typeof bookEditPreservedSummaryItemSchema>;

export const bookEditDependencyWarningSchema = z.object({
  operationId: opId,
  missingDependencyIds: z.array(opId).max(10),
  status: z.enum(["missing_upstream", "upstream_not_recommended", "ready_after_partial_apply"]),
  message: z.string().trim().min(1).max(400),
  suggestedFix: z.string().trim().min(1).max(240).optional(),
});

export type BookEditDependencyWarning = z.infer<typeof bookEditDependencyWarningSchema>;

export const bookEditPlanSchema = z.object({
  planId: opId,
  summary: z.string().trim().min(1).max(600),
  operations: z.array(bookEditOperationSchema),
  writtenChapterImpacts: z.array(bookEditWrittenChapterImpactSchema),
  appliedOperationIds: z.array(opId),
  status: z.enum(["proposed", "partially_applied", "applied"]),
  inspectedSources: z.array(bookEditInspectedSourceSchema).optional(),
  suggestedActions: z.array(bookEditSuggestedActionSchema).optional(),
  stageScopeMode: z.enum(BOOK_EDIT_STAGE_SCOPE_MODES).optional(),
  preservedSummary: z.array(bookEditPreservedSummaryItemSchema).optional(),
  dependencyWarnings: z.array(bookEditDependencyWarningSchema).optional(),
  sourceVolumeVersionId: opId.nullable().optional(),
});

export type BookEditPlan = z.infer<typeof bookEditPlanSchema>;

export const bookEditTurnSchema = z.object({
  id: opId,
  requestText: z.string(),
  replyText: z.string().nullable(),
  status: z.enum(["running", "completed", "failed", "interrupted"]),
  createdAt: z.string(),
  plan: bookEditPlanSchema.nullable(),
  attachments: z.array(assistantTurnAttachmentSummarySchema).optional(),
});

export type BookEditTurn = z.infer<typeof bookEditTurnSchema>;

export const queuedBookEditBatchSchema = z.object({
  id: opId,
  turnId: opId,
  sessionId: assistantSessionIdParamSchema.optional(),
  summary: z.string().trim().min(1).max(600),
  operations: z.array(bookEditOperationSchema).min(1),
  status: z.enum(["queued", "applied", "failed", "cancelled"]),
  allowMissingDependencies: z.boolean().optional(),
  acknowledgedMissingDependencies: z.record(opId, z.array(opId).max(10)).optional(),
  createdAt: z.string().trim().min(1),
  appliedAt: z.string().trim().min(1).nullable().optional(),
  error: z.string().trim().max(600).nullable().optional(),
});

export type QueuedBookEditBatch = z.infer<typeof queuedBookEditBatchSchema>;

export interface BookEditAgentState {
  novelId: string;
  sessionId?: string;
  customTitle?: string | null;
  contextConfig?: AssistantContextConfig;
  compressedSummary?: AssistantCompressedSummary | null;
  editBlockedReason: string | null;
  runStatus: string | null;
  directives: BookSteeringDirective[];
  queuedBatches: QueuedBookEditBatch[];
  turns: BookEditTurn[];
}

export const sendBookEditMessageSchema = z.object({
  requestId: z.string().trim().min(1).max(160),
  requestText: z.string().trim().min(1).max(4000),
  sessionId: assistantSessionIdParamSchema.optional(),
  focusContext: z.string().trim().max(400).optional(),
  provider: z.string().trim().min(1).max(64).optional(),
  model: z.string().trim().min(1).max(120).optional(),
  reasoningEnabled: z.boolean().optional(),
  contextConfig: assistantContextConfigPatchSchema.optional(),
  attachments: z.array(assistantAttachmentInputSchema).max(6).optional(),
  imageFallbackMode: assistantImageFallbackModeSchema.optional(),
});

export type SendBookEditMessageInput = z.infer<typeof sendBookEditMessageSchema>;

export const applyBookEditPlanSchema = z.object({
  turnId: z.string().trim().min(1).max(160),
  sessionId: assistantSessionIdParamSchema.optional(),
  operationIds: z.array(opId).min(1).max(40),
  mode: z.enum(["immediate", "queue_if_busy"]).optional(),
  allowMissingDependencies: z.boolean().optional(),
});

export type ApplyBookEditPlanInput = z.infer<typeof applyBookEditPlanSchema>;

export interface ApplyBookEditPlanResult {
  appliedIds: string[];
  skippedIds: string[];
  queuedIds: string[];
  queuedBatch?: QueuedBookEditBatch | null;
  warnings: string[];
  directives: BookSteeringDirective[];
  queuedBatches: QueuedBookEditBatch[];
  plan: BookEditPlan;
  writeGuardSummary?: WriteGuardSummary;
}

export const prepareBookEditProseReviewSchema = z.object({
  impacts: z.array(bookEditWrittenChapterImpactSchema).min(1).max(20),
});

export type PrepareBookEditProseReviewInput = z.infer<typeof prepareBookEditProseReviewSchema>;

export interface BookEditProseReviewItem {
  key: string;
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  paragraph: number;
  before: string;
  reason: string;
}
