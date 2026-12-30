import { z } from "zod";
import { MAX_MODEL_TOKEN_LIMIT } from "@ai-novel/shared/types/llm";
import { MAX_VOLUME_COUNT } from "@ai-novel/shared/types/volumePlanning";
import { llmProviderSchema } from "../../../llm/providerSchema";
import { chapterRuntimeRequestSchema } from "../../../services/novel/runtime/chapterRuntimeSchema";

export const idParamsSchema = z.object({
  id: z.string().trim().min(1),
});

export const chapterParamsSchema = z.object({
  id: z.string().trim().min(1),
  chapterId: z.string().trim().min(1),
});

export const arcPlanParamsSchema = z.object({
  id: z.string().trim().min(1),
  arcId: z.string().trim().min(1),
});

export const auditIssueParamsSchema = z.object({
  id: z.string().trim().min(1),
  issueId: z.string().trim().min(1),
});

export const characterParamsSchema = z.object({
  id: z.string().trim().min(1),
  charId: z.string().trim().min(1),
});

export const pipelineJobParamsSchema = z.object({
  id: z.string().trim().min(1),
  jobId: z.string().trim().min(1),
});

export const storylineVersionParamsSchema = z.object({
  id: z.string().trim().min(1),
  versionId: z.string().trim().min(1),
});

export const volumeVersionParamsSchema = z.object({
  id: z.string().trim().min(1),
  versionId: z.string().trim().min(1),
});

export const storylineDiffQuerySchema = z.object({
  compareVersion: z.coerce.number().int().min(1).optional(),
});

export const volumeDiffQuerySchema = z.object({
  compareVersion: z.coerce.number().int().min(1).optional(),
});

export const storylineDraftSchema = z.object({
  content: z.string().trim().min(1),
  diffSummary: z.string().trim().optional(),
  baseVersion: z.number().int().min(1).optional(),
});

export const storylineImpactSchema = z.object({
  versionId: z.string().trim().optional(),
  content: z.string().trim().optional(),
});

const volumeChapterSchema = z.object({
  id: z.string().trim().optional(),
  chapterOrder: z.number().int().min(1).optional(),
  order: z.number().int().min(1).optional(),
  beatKey: z.string().trim().nullable().optional(),
  title: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  purpose: z.string().trim().nullable().optional(),
  conflictLevel: z.number().int().min(0).max(100).nullable().optional(),
  conflictLevelSource: z.enum(["ai", "user"]).nullable().optional(),
  revealLevel: z.number().int().min(0).max(100).nullable().optional(),
  targetWordCount: z.number().int().min(200).max(20000).nullable().optional(),
  mustAvoid: z.string().trim().nullable().optional(),
  taskSheet: z.string().trim().nullable().optional(),
  sceneCards: z.string().trim().nullable().optional(),
  payoffRefs: z.array(z.string().trim().min(1)).optional(),
}).passthrough();

const volumeSchema = z.object({
  id: z.string().trim().optional(),
  sortOrder: z.number().int().min(1).optional(),
  title: z.string().trim().min(1),
  summary: z.string().trim().nullable().optional(),
  openingHook: z.string().trim().nullable().optional(),
  mainPromise: z.string().trim().nullable().optional(),
  primaryPressureSource: z.string().trim().nullable().optional(),
  coreSellingPoint: z.string().trim().nullable().optional(),
  escalationMode: z.string().trim().nullable().optional(),
  protagonistChange: z.string().trim().nullable().optional(),
  midVolumeRisk: z.string().trim().nullable().optional(),
  climax: z.string().trim().nullable().optional(),
  payoffType: z.string().trim().nullable().optional(),
  nextVolumeHook: z.string().trim().nullable().optional(),
  resetPoint: z.string().trim().nullable().optional(),
  openPayoffs: z.array(z.string().trim().min(1)).optional(),
  status: z.string().trim().optional(),
  sourceVersionId: z.string().trim().nullable().optional(),
  chapters: z.array(volumeChapterSchema).default([]),
}).passthrough();

const volumeStrategyVolumeSchema = z.object({
  sortOrder: z.number().int().min(1),
  planningMode: z.enum(["hard", "soft"]),
  roleLabel: z.string().trim().min(1),
  coreReward: z.string().trim().min(1),
  escalationFocus: z.string().trim().min(1),
  uncertaintyLevel: z.enum(["low", "medium", "high"]),
});

const volumeUncertaintySchema = z.object({
  targetType: z.enum(["book", "volume", "beat_sheet", "chapter_list"]),
  targetRef: z.string().trim().min(1),
  level: z.enum(["low", "medium", "high"]),
  reason: z.string().trim().min(1),
});

const volumeStrategyPlanSchema = z.object({
  recommendedVolumeCount: z.number().int().min(1).max(MAX_VOLUME_COUNT),
  hardPlannedVolumeCount: z.number().int().min(1).max(MAX_VOLUME_COUNT),
  readerRewardLadder: z.string().trim().min(1),
  escalationLadder: z.string().trim().min(1),
  midpointShift: z.string().trim().min(1),
  notes: z.string().trim().min(1),
  volumes: z.array(volumeStrategyVolumeSchema).min(1).max(MAX_VOLUME_COUNT),
  uncertainties: z.array(volumeUncertaintySchema).max(MAX_VOLUME_COUNT).default([]),
});

const volumeCritiqueIssueSchema = z.object({
  targetRef: z.string().trim().min(1),
  severity: z.enum(["low", "medium", "high"]),
  title: z.string().trim().min(1),
  detail: z.string().trim().min(1),
});

const volumeCritiqueReportSchema = z.object({
  overallRisk: z.enum(["low", "medium", "high"]),
  summary: z.string().trim().min(1),
  issues: z.array(volumeCritiqueIssueSchema).max(MAX_VOLUME_COUNT).default([]),
  recommendedActions: z.array(z.string().trim().min(1)).max(8).default([]),
});

const volumeBeatSchema = z.object({
  key: z.string().trim().min(1),
  label: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  chapterSpanHint: z.string().trim().min(1),
  mustDeliver: z.array(z.string().trim().min(1)).min(1).max(6),
});

const volumeBeatSheetSchema = z.object({
  volumeId: z.string().trim().min(1),
  volumeSortOrder: z.number().int().min(1),
  status: z.enum(["not_started", "generated", "revised"]),
  beats: z.array(volumeBeatSchema).max(8),
});

const volumeRebalanceDecisionSchema = z.object({
  anchorVolumeId: z.string().trim().min(1),
  affectedVolumeId: z.string().trim().min(1),
  direction: z.enum(["pull_forward", "push_back", "tighten_current", "expand_adjacent", "hold"]),
  severity: z.enum(["low", "medium", "high"]),
  summary: z.string().trim().min(1),
  actions: z.array(z.string().trim().min(1)).min(1).max(5),
});

export const volumeDocumentSchema = z.object({
  // Keep partial workspace updates partial: defaulting an omitted field to []
  // turns a critique-only save into a destructive volume reset.
  volumes: z.array(volumeSchema).optional(),
  strategyPlan: volumeStrategyPlanSchema.nullish(),
  critiqueReport: volumeCritiqueReportSchema.nullish(),
  beatSheets: z.array(volumeBeatSheetSchema).optional(),
  rebalanceDecisions: z.array(volumeRebalanceDecisionSchema).optional(),
  syncToChapterExecution: z.boolean().optional(),
});

export const volumeDraftSchema = z.object({
  volumes: z.array(volumeSchema).optional(),
  strategyPlan: volumeStrategyPlanSchema.nullish(),
  critiqueReport: volumeCritiqueReportSchema.nullish(),
  beatSheets: z.array(volumeBeatSheetSchema).optional(),
  rebalanceDecisions: z.array(volumeRebalanceDecisionSchema).optional(),
  diffSummary: z.string().trim().optional(),
  baseVersion: z.number().int().min(1).optional(),
});

export const volumeImpactSchema = z.object({
  volumes: z.array(volumeSchema).optional(),
  versionId: z.string().trim().optional(),
});

export const volumeSyncDestructiveTargetSchema = z.object({
  chapterId: z.string().trim().min(1),
  action: z.enum(["delete", "clear_content"]),
  expectedOrder: z.number().int().nonnegative(),
  expectedUpdatedAt: z.string().nullable().optional(),
  expectedContentHash: z.string().trim().min(1),
  expectedHasContent: z.boolean(),
});

export const volumeSyncSchema = z.object({
  volumes: z.array(volumeSchema).min(1),
  preserveContent: z.boolean().optional(),
  applyDeletes: z.boolean().optional(),
  confirmedDestructiveTargets: z.array(volumeSyncDestructiveTargetSchema).optional(),
});

export const chapterSchema = z.object({
  title: z.string().trim().min(1, "章节标题不能为空。"),
  order: z.number().int().nonnegative(),
  content: z.string().optional(),
  expectation: z.string().optional(),
  chapterStatus: z.enum(["unplanned", "pending_generation", "generating", "pending_review", "needs_repair", "completed"]).optional(),
  targetWordCount: z.number().int().min(200).max(20000).optional(),
  conflictLevel: z.number().int().min(0).max(100).optional(),
  revealLevel: z.number().int().min(0).max(100).optional(),
  mustAvoid: z.string().optional(),
  taskSheet: z.string().optional(),
  sceneCards: z.string().optional(),
  repairHistory: z.string().optional(),
  qualityScore: z.number().int().min(0).max(100).optional(),
  continuityScore: z.number().int().min(0).max(100).optional(),
  characterScore: z.number().int().min(0).max(100).optional(),
  pacingScore: z.number().int().min(0).max(100).optional(),
  riskFlags: z.string().optional(),
});

export const updateChapterSchema = z.object({
  expectedUpdatedAt: z.iso.datetime().optional(),
  expectedContent: z.string().nullable().optional(),
  expectedContentHash: z.string().trim().min(8).max(128).nullable().optional(),
  title: z.string().trim().min(1).optional(),
  order: z.number().int().nonnegative().optional(),
  content: z.string().optional(),
  expectation: z.string().optional(),
  chapterStatus: z.enum(["unplanned", "pending_generation", "generating", "pending_review", "needs_repair", "completed"]).optional(),
  targetWordCount: z.number().int().min(200).max(20000).nullable().optional(),
  conflictLevel: z.number().int().min(0).max(100).nullable().optional(),
  revealLevel: z.number().int().min(0).max(100).nullable().optional(),
  mustAvoid: z.string().nullable().optional(),
  taskSheet: z.string().nullable().optional(),
  sceneCards: z.string().nullable().optional(),
  repairHistory: z.string().nullable().optional(),
  qualityScore: z.number().int().min(0).max(100).nullable().optional(),
  continuityScore: z.number().int().min(0).max(100).nullable().optional(),
  characterScore: z.number().int().min(0).max(100).nullable().optional(),
  pacingScore: z.number().int().min(0).max(100).nullable().optional(),
  riskFlags: z.string().nullable().optional(),
});

export const chapterProvenanceSchema = z.object({
  locked: z.boolean(),
  expectedUpdatedAt: z.iso.datetime().optional(),
  expectedContent: z.string().nullable().optional(),
  expectedContentHash: z.string().trim().min(8).max(128).nullable().optional(),
});

export const characterSchema = z.object({
  name: z.string().trim().min(1, "角色名称不能为空。"),
  role: z.string().trim().min(1, "角色定位不能为空。"),
  gender: z.enum(["male", "female", "other", "unknown"]).optional(),
  castRole: z.enum(["protagonist", "antagonist", "ally", "foil", "mentor", "love_interest", "pressure_source", "catalyst"]).optional(),
  storyFunction: z.string().optional(),
  relationToProtagonist: z.string().optional(),
  personality: z.string().optional(),
  background: z.string().optional(),
  development: z.string().optional(),
  identityLabel: z.string().optional(),
  factionLabel: z.string().optional(),
  stanceLabel: z.string().optional(),
  powerLevel: z.string().optional(),
  realm: z.string().optional(),
  currentLocation: z.string().optional(),
  availability: z.string().optional(),
  prohibitions: z.array(z.string().trim().min(1)).max(8).optional(),
  outerGoal: z.string().optional(),
  innerNeed: z.string().optional(),
  fear: z.string().optional(),
  wound: z.string().optional(),
  misbelief: z.string().optional(),
  secret: z.string().optional(),
  moralLine: z.string().optional(),
  firstImpression: z.string().optional(),
  appearance: z.string().optional(),
  physique: z.string().optional(),
  attireStyle: z.string().optional(),
  signatureDetail: z.string().optional(),
  voiceTexture: z.string().optional(),
  presenceImpression: z.string().optional(),
  arcStart: z.string().optional(),
  arcMidpoint: z.string().optional(),
  arcClimax: z.string().optional(),
  arcEnd: z.string().optional(),
  currentState: z.string().optional(),
  currentGoal: z.string().optional(),
  baseCharacterId: z.string().trim().optional(),
});

export const updateCharacterSchema = z.object({
  name: z.string().trim().min(1).optional(),
  role: z.string().trim().min(1).optional(),
  gender: z.enum(["male", "female", "other", "unknown"]).optional(),
  castRole: z.enum(["protagonist", "antagonist", "ally", "foil", "mentor", "love_interest", "pressure_source", "catalyst"]).optional(),
  storyFunction: z.string().optional(),
  relationToProtagonist: z.string().optional(),
  personality: z.string().optional(),
  background: z.string().optional(),
  development: z.string().optional(),
  identityLabel: z.string().optional(),
  factionLabel: z.string().optional(),
  stanceLabel: z.string().optional(),
  powerLevel: z.string().optional(),
  realm: z.string().optional(),
  currentLocation: z.string().optional(),
  availability: z.string().optional(),
  prohibitions: z.array(z.string().trim().min(1)).max(8).optional(),
  outerGoal: z.string().optional(),
  innerNeed: z.string().optional(),
  fear: z.string().optional(),
  wound: z.string().optional(),
  misbelief: z.string().optional(),
  secret: z.string().optional(),
  moralLine: z.string().optional(),
  firstImpression: z.string().optional(),
  appearance: z.string().optional(),
  physique: z.string().optional(),
  attireStyle: z.string().optional(),
  signatureDetail: z.string().optional(),
  voiceTexture: z.string().optional(),
  presenceImpression: z.string().optional(),
  arcStart: z.string().optional(),
  arcMidpoint: z.string().optional(),
  arcClimax: z.string().optional(),
  arcEnd: z.string().optional(),
  currentState: z.string().optional(),
  currentGoal: z.string().optional(),
  baseCharacterId: z.string().trim().optional(),
});

export const characterTimelineSyncSchema = z.object({
  startOrder: z.number().int().min(1).optional(),
  endOrder: z.number().int().min(1).optional(),
}).refine((value) => {
  if (typeof value.startOrder === "number" && typeof value.endOrder === "number") {
    return value.startOrder <= value.endOrder;
  }
  return true;
}, {
  message: "起始章节必须小于或等于结束章节。",
});

export const llmGenerateSchema = z.object({
  provider: llmProviderSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

export const volumeGenerateSchema = llmGenerateSchema.extend({
  guidance: z.string().trim().max(4000).optional(),
  scope: z.enum(["strategy", "strategy_critique", "skeleton", "beat_sheet", "chapter_list", "chapter_detail", "rebalance", "book", "volume"]).optional(),
  generationMode: z.enum(["full_volume", "single_beat"]).optional(),
  targetVolumeId: z.string().trim().min(1).optional(),
  targetBeatKey: z.string().trim().min(1).optional(),
  targetChapterId: z.string().trim().min(1).optional(),
  detailMode: z.enum(["purpose", "boundary", "task_sheet"]).optional(),
  estimatedChapterCount: z.number().int().min(1).max(2000).optional(),
  userPreferredVolumeCount: z.number().int().min(1).max(MAX_VOLUME_COUNT).optional(),
  respectExistingVolumeCount: z.boolean().optional(),
  draftVolumes: z.array(z.unknown()).optional(),
  draftWorkspace: volumeDocumentSchema.optional(),
  slimResponse: z.boolean().optional(),
  polishChapterTitles: z.boolean().optional(),
}).superRefine((value, ctx) => {
  if ((value.scope === "volume" || value.scope === "beat_sheet" || value.scope === "chapter_list" || value.scope === "rebalance") && !value.targetVolumeId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "按卷生成时必须提供目标卷。",
      path: ["targetVolumeId"],
    });
  }
  if (value.scope === "chapter_list" && value.generationMode === "single_beat" && !value.targetBeatKey) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "按节奏段重生章节标题时必须提供目标节奏段。",
      path: ["targetBeatKey"],
    });
  }
  if (value.scope === "chapter_detail" && !value.targetVolumeId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "生成章节细化时必须提供目标卷。",
      path: ["targetVolumeId"],
    });
  }
  if (value.scope === "chapter_detail" && !value.targetChapterId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "生成章节细化时必须提供目标章节。",
      path: ["targetChapterId"],
    });
  }
  if (value.scope === "chapter_detail" && !value.detailMode) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "生成章节细化时必须提供生成类型。",
      path: ["detailMode"],
    });
  }
});

export const outlineGenerateSchema = llmGenerateSchema.extend({
  initialPrompt: z.string().trim().max(2000).optional(),
});

export const structuredOutlineSchema = llmGenerateSchema.extend({
  totalChapters: z.number().int().min(1).max(200).optional(),
});

export const beatGenerateSchema = llmGenerateSchema.extend({
  targetChapters: z.number().int().min(1).max(500).optional(),
});

export const pipelineRunSchema = llmGenerateSchema.extend({
  startOrder: z.number().int().min(1),
  endOrder: z.number().int().min(1),
  maxRetries: z.number().int().min(0).max(5).optional(),
  runMode: z.enum(["fast", "polish"]).optional(),
  autoReview: z.boolean().optional(),
  autoRepair: z.boolean().optional(),
  skipCompleted: z.boolean().optional(),
  qualityThreshold: z.number().int().min(0).max(100).optional(),
  repairMode: z.enum(["detect_only", "light_repair", "heavy_repair", "continuity_only", "character_only", "ending_only"]).optional(),
  artifactSyncMode: z.enum(["adaptive", "deferred", "strict"]).optional(),
}).refine((value) => value.startOrder <= value.endOrder, {
  message: "起始章节必须小于或等于结束章节。",
});

const reviewIssueSchema = z.object({
  severity: z.enum(["low", "medium", "high", "critical"]),
  category: z.enum(["coherence", "repetition", "pacing", "voice", "engagement", "logic"]),
  evidence: z.string().trim().min(1),
  fixSuggestion: z.string().trim().min(1),
});

export const reviewSchema = llmGenerateSchema.extend({
  content: z.string().optional(),
  focusRequest: z.string().trim().max(800).optional(),
});

export const repairSchema = llmGenerateSchema.extend({
  reviewIssues: z.array(reviewIssueSchema).optional(),
  auditIssueIds: z.array(z.string().trim().min(1)).optional(),
});

export const replanSchema = llmGenerateSchema.extend({
  chapterId: z.string().trim().optional(),
  triggerType: z.string().trim().optional(),
  sourceIssueIds: z.array(z.string().trim().min(1)).optional(),
  windowSize: z.number().int().min(1).max(5).optional(),
  reason: z.string().trim().min(1),
});

export const hookGenerateSchema = llmGenerateSchema.extend({
  chapterId: z.string().trim().optional(),
});

export const titleGenerateSchema = llmGenerateSchema.extend({
  titleStyle: z.string().trim().max(300).optional(),
  titleAvoid: z.string().trim().max(500).optional(),
  count: z.number().int().min(3).max(24).optional(),
  maxTokens: z.number().int().min(256).max(MAX_MODEL_TOKEN_LIMIT).optional(),
});

export const draftOptimizeSchema = llmGenerateSchema.extend({
  currentDraft: z.string().trim().min(1),
  instruction: z.string().trim().min(1),
  mode: z.enum(["full", "selection"]).default("full"),
  selectedText: z.string().trim().optional(),
});

export const rewritePreviewSchema = z.object({
  operation: z.enum(["polish", "expand", "compress", "emotion", "conflict", "custom"]),
  customInstruction: z.string().trim().max(400).optional(),
  contentSnapshot: z.string(),
  targetRange: z.object({
    from: z.number().int().min(0),
    to: z.number().int().min(1),
    text: z.string().trim().min(1),
  }).refine((value) => value.to > value.from, {
    message: "选区结束位置必须大于开始位置。",
    path: ["to"],
  }),
  context: z.object({
    beforeParagraphs: z.array(z.string()).max(3),
    afterParagraphs: z.array(z.string()).max(2),
  }),
  chapterContext: z.object({
    goalSummary: z.string().trim().max(1000).optional(),
    chapterSummary: z.string().trim().max(1200).optional(),
    styleSummary: z.string().trim().max(1000).optional(),
    characterStateSummary: z.string().trim().max(1200).optional(),
    worldConstraintSummary: z.string().trim().max(1200).optional(),
  }),
  constraints: z.object({
    keepFacts: z.boolean(),
    keepPov: z.boolean(),
    noUnauthorizedSetting: z.boolean(),
    preserveCoreInfo: z.boolean(),
  }),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().max(120).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

export const aiRevisionPreviewSchema = z.object({
  source: z.enum(["preset", "freeform"]),
  scope: z.enum(["selection", "chapter"]),
  presetOperation: z.enum(["polish", "expand", "compress", "emotion", "conflict", "custom"]).optional(),
  instruction: z.string().trim().max(800).optional(),
  repairBrief: z.object({
    title: z.string().trim().min(1).max(120),
    problemSummary: z.string().trim().min(1).max(1000),
    whyItMatters: z.string().trim().min(1).max(1000),
    repairGoal: z.string().trim().min(1).max(1000).optional(),
    repairApproach: z.string().trim().min(1).max(1000).optional(),
    mustPreserve: z.array(z.string().trim().min(1).max(400)).max(8).optional(),
  }).optional(),
  contentSnapshot: z.string(),
  selection: z.object({
    from: z.number().int().min(0),
    to: z.number().int().min(1),
    text: z.string().trim().min(1),
  }).refine((value) => value.to > value.from, {
    message: "选区结束位置必须大于开始位置。",
    path: ["to"],
  }).optional(),
  context: z.object({
    beforeParagraphs: z.array(z.string()).max(3),
    afterParagraphs: z.array(z.string()).max(2),
  }).optional(),
  constraints: z.object({
    keepFacts: z.boolean(),
    keepPov: z.boolean(),
    noUnauthorizedSetting: z.boolean(),
    preserveCoreInfo: z.boolean(),
  }),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().max(120).optional(),
  temperature: z.number().min(0).max(2).optional(),
}).superRefine((value, ctx) => {
  if (value.source === "preset" && !value.presetOperation) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["presetOperation"],
      message: "预设操作模式必须提供 presetOperation。",
    });
  }
  if (value.source === "freeform" && !value.instruction?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["instruction"],
      message: "自然语言修正模式必须提供 instruction。",
    });
  }
  if (value.scope === "selection" && !value.selection) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["selection"],
      message: "片段修正必须提供 selection。",
    });
  }
  if (value.scope === "selection" && !value.context) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["context"],
      message: "片段修正必须提供上下文窗口。",
    });
  }
});

export const cursorContinuationPreviewSchema = z.object({
  operation: z.enum(["continue", "transition", "dialogue", "description", "inner_thought", "conflict"]),
  contentSnapshot: z.string(),
  cursorOffset: z.number().int().min(0),
  context: z.object({
    beforeParagraphs: z.array(z.string()).max(3),
    afterParagraphs: z.array(z.string()).max(2),
  }),
  instruction: z.string().trim().max(800).optional(),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().max(120).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

export const chapterExecutionContractSchema = chapterRuntimeRequestSchema;

export const humanStyleFeedbackSchema = z.object({
  excerpt: z.string().trim().min(2, "请先选中至少两个字的正文片段。").max(1200),
  preferredText: z.string().trim().max(1200).optional(),
  issueTags: z.array(z.enum(["ai_taste", "padded_filler", "off_voice", "pacing_flat", "custom"])).max(5).default([]),
  feedbackNote: z.string().trim().max(400).optional(),
});

export const removeHumanStyleFeedbackSchema = z.object({
  aiPattern: z.string().trim().min(1, "缺少要移除的反例条目。").max(500),
});
