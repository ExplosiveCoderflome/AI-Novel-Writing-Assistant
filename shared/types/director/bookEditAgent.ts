import { z } from "zod";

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

export const BOOK_EDIT_CHARACTER_FIELDS = [
  "role",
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

const opId = z.string().trim().min(1).max(120);
const shortText = z.string().trim().min(1).max(240);
const reasonText = z.string().trim().min(1).max(600);
const fieldValue = z.string().max(12000);

export const bookEditOperationSchema = z.discriminatedUnion("targetType", [
  z.object({
    id: opId,
    targetType: z.literal("book_contract"),
    field: z.enum(BOOK_EDIT_CONTRACT_FIELDS),
    label: shortText,
    before: fieldValue,
    after: fieldValue,
    reason: reasonText,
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
  }),
  z.object({
    id: opId,
    targetType: z.literal("character_create"),
    name: z.string().trim().min(1).max(80),
    role: z.string().trim().min(1).max(80),
    storyFunction: z.string().trim().max(400).default(""),
    personality: z.string().trim().max(1000).default(""),
    background: z.string().trim().max(2000).default(""),
    outerGoal: z.string().trim().max(600).default(""),
    currentGoal: z.string().trim().max(600).default(""),
    secret: z.string().trim().max(600).default(""),
    voiceTexture: z.string().trim().max(400).default(""),
    reason: reasonText,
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
  }),
  z.object({
    id: opId,
    targetType: z.literal("steering_directive"),
    action: z.enum(["add", "remove"]),
    directiveId: opId.optional(),
    scope: z.enum(BOOK_STEERING_SCOPES),
    title: z.string().trim().min(1).max(120),
    content: z.string().trim().min(1).max(1200),
    reason: reasonText,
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

export const bookEditPlanSchema = z.object({
  planId: opId,
  summary: z.string().trim().min(1).max(600),
  operations: z.array(bookEditOperationSchema),
  writtenChapterImpacts: z.array(bookEditWrittenChapterImpactSchema),
  appliedOperationIds: z.array(opId),
  status: z.enum(["proposed", "partially_applied", "applied"]),
  inspectedSources: z.array(bookEditInspectedSourceSchema).optional(),
  suggestedActions: z.array(bookEditSuggestedActionSchema).optional(),
});

export type BookEditPlan = z.infer<typeof bookEditPlanSchema>;

export const bookEditTurnSchema = z.object({
  id: opId,
  requestText: z.string(),
  replyText: z.string().nullable(),
  status: z.enum(["running", "completed", "failed", "interrupted"]),
  createdAt: z.string(),
  plan: bookEditPlanSchema.nullable(),
});

export type BookEditTurn = z.infer<typeof bookEditTurnSchema>;

export const queuedBookEditBatchSchema = z.object({
  id: opId,
  turnId: opId,
  summary: z.string().trim().min(1).max(600),
  operations: z.array(bookEditOperationSchema).min(1),
  status: z.enum(["queued", "applied", "failed", "cancelled"]),
  createdAt: z.string().trim().min(1),
  appliedAt: z.string().trim().min(1).nullable().optional(),
  error: z.string().trim().max(600).nullable().optional(),
});

export type QueuedBookEditBatch = z.infer<typeof queuedBookEditBatchSchema>;

export interface BookEditAgentState {
  novelId: string;
  editBlockedReason: string | null;
  runStatus: string | null;
  directives: BookSteeringDirective[];
  queuedBatches: QueuedBookEditBatch[];
  turns: BookEditTurn[];
}

export const sendBookEditMessageSchema = z.object({
  requestId: z.string().trim().min(1).max(160),
  requestText: z.string().trim().min(1).max(4000),
  focusContext: z.string().trim().max(400).optional(),
  provider: z.string().trim().min(1).max(64).optional(),
  model: z.string().trim().min(1).max(120).optional(),
  reasoningEnabled: z.boolean().optional(),
});

export type SendBookEditMessageInput = z.infer<typeof sendBookEditMessageSchema>;

export const applyBookEditPlanSchema = z.object({
  turnId: z.string().trim().min(1).max(160),
  operationIds: z.array(opId).min(1).max(40),
  mode: z.enum(["immediate", "queue_if_busy"]).optional(),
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
