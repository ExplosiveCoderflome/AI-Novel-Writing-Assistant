import { z } from "zod";

export const AUTHOR_PREFERENCE_DIMENSIONS = [
  "language",
  "emotion",
  "character",
  "plot",
  "structure",
  "dialogue",
  "conflict",
  "ending",
] as const;

export type AuthorPreferenceDimension = typeof AUTHOR_PREFERENCE_DIMENSIONS[number];

export const AUTHOR_PREFERENCE_SCOPES = [
  "once",
  "scene",
  "character",
  "book",
  "author_long_term",
] as const;

export type AuthorPreferenceScope = typeof AUTHOR_PREFERENCE_SCOPES[number];

export type AuthorEditSignalSource =
  | "active_edit"
  | "active_approval"
  | "rejected_suggestion"
  | "route_choice"
  | "trial_vote"
  | "trial_adopted"
  | "challenge_adopted"
  | "model_auto_repair"
  | "passive_retention";

export interface AuthorEditObservation {
  observationId: string;
  novelId: string;
  chapterOrder: number;
  signalSource: AuthorEditSignalSource;
  beforeText: string;
  afterText: string;
  authorReason?: string | null;
  characterId?: string | null;
  sceneTag?: string | null;
}

export const authorPreferenceCandidateSchema = z.object({
  dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS),
  title: z.string().min(1),
  ruleStatement: z.string().min(1),
  recommendedScope: z.enum(["once", "scene", "character", "book"]),
  supportingExamples: z.array(z.object({
    beforeText: z.string().min(1),
    afterText: z.string().min(1),
    chapterOrder: z.number().int().min(1),
  })).min(1).max(6),
  possibleExceptionHint: z.string().optional().nullable(),
});

export const authorPreferenceExtractionOutputSchema = z.object({
  candidates: z.array(authorPreferenceCandidateSchema.extend({
    // v2 identifies the original comparisons by ordinal. Accept exact v1 examples from pinned providers.
    evidenceNumbers: z.array(z.number().int().positive()).min(1).max(6).optional(),
    supportingExamples: authorPreferenceCandidateSchema.shape.supportingExamples.optional(),
    memoryKind: z.enum(["collaboration", "taste", "craft"]).optional(),
  })).max(6),
  skippedReason: z.string().optional().nullable(),
});

export type AuthorPreferenceCandidate = z.infer<typeof authorPreferenceCandidateSchema> & { learningId?: string };
export type AuthorPreferenceExtractionModelOutput = z.infer<typeof authorPreferenceExtractionOutputSchema>;

export interface ConfirmedAuthorPreferenceRule {
  id: string;
  novelId: string;
  dimension: AuthorPreferenceDimension;
  title: string;
  ruleStatement: string;
  scope: AuthorPreferenceScope;
  characterId?: string | null;
  sceneTag?: string | null;
  chapterOrder?: number | null;
  exceptions: Array<{
    sceneTag?: string | null;
    chapterOrder?: number | null;
    characterId?: string | null;
    note: string;
  }>;
  examples: Array<{
    beforeText: string;
    afterText: string;
    chapterOrder: number;
  }>;
  active: boolean;
  crossBookAllowed: boolean;
  confirmedAt: string;
  revokedAt?: string | null;
  sourceOrigin?: "novel" | "personal_profile";
  memoryKind?: PersonalMemoryKind;
  rationale?: string | null;
  genreTags?: string[];
}

export type AuthorPreferenceException = ConfirmedAuthorPreferenceRule["exceptions"][number];

export const PERSONAL_AUTHOR_PREFERENCE_SOURCES = [
  "manual",
  "promoted_from_novel",
  "candidate_confirmed",
  "imported",
] as const;

export type PersonalAuthorPreferenceSource = typeof PERSONAL_AUTHOR_PREFERENCE_SOURCES[number];

export const PERSONAL_MEMORY_KINDS = [
  "collaboration",
  "taste",
  "craft",
] as const;

export type PersonalMemoryKind = typeof PERSONAL_MEMORY_KINDS[number];

export function inferPersonalMemoryKind(
  rule: Pick<PersonalAuthorPreferenceRule, "dimension" | "memoryKind">,
): PersonalMemoryKind {
  if (rule.memoryKind) return rule.memoryKind;
  if (rule.dimension === "language" || rule.dimension === "emotion" || rule.dimension === "dialogue") {
    return "craft";
  }
  return "taste";
}

export const learnedObservationSchema = z.object({
  dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS),
  memoryKind: z.enum(PERSONAL_MEMORY_KINDS).optional(),
  title: z.string().trim().min(1).max(120),
  ruleStatement: z.string().trim().min(1).max(600),
  evidence: z.array(z.object({
    chapterOrder: z.number().int().positive(),
    source: z.enum(["active_edit", "active_approval", "rejected_suggestion", "route_choice", "trial_vote", "trial_adopted", "challenge_adopted"]),
  }).strict()).min(2).max(6),
}).strict();

export type LearnedObservation = z.infer<typeof learnedObservationSchema> & {
  id: string; novelId: string; novelTitle: string;
};

export const historyReviewLimit = 1536;
export const historyReviewRequest = z.object({
  revision: z.string().min(1).max(128), confirmed: z.literal(true), limit: z.literal(historyReviewLimit),
}).strict();
export type HistoryReviewRequest = z.infer<typeof historyReviewRequest>;
export interface HistoryPreview {
  revision: string;
  state: "insufficient" | "busy" | "unavailable" | "ready" | "reviewed";
  planner?: { model: string; provider: string };
  pairs: Array<{
    source: "trial_vote" | "trial_adopted" | "challenge_adopted";
    chapterOrder: number; beforeText: string; afterText: string;
  }>;
}

const learningKey = {
  id: z.string().trim().min(1).max(160),
  novelId: z.string().trim().min(1).max(180),
};
export const learningDecisionSchema = z.discriminatedUnion("action", [
  z.object({ ...learningKey, action: z.literal("dismiss") }).strict(),
  z.object({
    ...learningKey, action: z.literal("confirm"),
    scope: z.enum(AUTHOR_PREFERENCE_SCOPES),
    statement: z.string().trim().min(1).max(600).optional(),
    fromEditor: z.boolean().optional(),
    chapterOrder: z.number().int().positive().optional(),
    sceneTag: z.string().trim().min(1).max(200).optional(),
    characterId: z.string().trim().min(1).max(180).optional(),
  }).strict(),
]);
export type LearningDecision = z.infer<typeof learningDecisionSchema>;

export const NOVEL_PERSONAL_INHERIT_MODES = [
  "default",
  "enabled",
  "disabled",
] as const;

export type NovelPersonalInheritMode = typeof NOVEL_PERSONAL_INHERIT_MODES[number];

export const PERSONAL_GENRE_TAGS_MAX = 8;
export const PERSONAL_RED_LINES_MAX = 20;
export const PERSONAL_RULES_MAX = 100;

export interface PersonalAuthorPreferenceRule {
  id: string;
  dimension: AuthorPreferenceDimension;
  memoryKind?: PersonalMemoryKind;
  title: string;
  ruleStatement: string;
  rationale?: string | null;
  genreTags: string[];
  active: boolean;
  source: PersonalAuthorPreferenceSource;
  sourceNovelId?: string | null;
  sourceNovelTitle?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalAuthorMemoryProfile {
  version: 1;
  defaultInheritForNovels: boolean;
  writingIdentity: string;
  personalRedLines: string[];
  rules: PersonalAuthorPreferenceRule[];
  updatedAt: string;
}

export interface NovelPersonalPreferencePolicy {
  novelId: string;
  inheritMode: NovelPersonalInheritMode;
  mutedPersonalRuleIds: string[];
  muteWritingIdentity: boolean;
  mutedRedLines: string[];
  updatedAt: string;
}

export interface ManagedNovelPersonalMemoryRule extends PersonalAuthorPreferenceRule {
  mutedForBook: boolean;
  genreMatched: boolean;
}

export interface ManagedNovelPersonalMemorySummary {
  globalDefaultInherit: boolean;
  inheritMode: NovelPersonalInheritMode;
  effectiveInherited: boolean;
  novelGenreName?: string | null;
  writingIdentity: string;
  muteWritingIdentity: boolean;
  personalRedLines: string[];
  mutedRedLines: string[];
  rules: ManagedNovelPersonalMemoryRule[];
}

export const personalAuthorMemoryOverviewUpdateSchema = z.object({
  defaultInheritForNovels: z.boolean().optional(),
  writingIdentity: z.string().max(1200).optional(),
  personalRedLines: z.array(z.string().trim().min(1).max(200)).max(PERSONAL_RED_LINES_MAX).optional(),
}).refine(
  (value) => (
    value.defaultInheritForNovels !== undefined
    || value.writingIdentity !== undefined
    || value.personalRedLines !== undefined
  ),
  { message: "请至少更新一项个人创作记忆设置" },
);

export const personalAuthorPreferenceRuleCreateSchema = z.object({
  dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS),
  memoryKind: z.enum(PERSONAL_MEMORY_KINDS).optional(),
  title: z.string().trim().min(1).max(120),
  ruleStatement: z.string().trim().min(1).max(600),
  rationale: z.string().trim().max(400).nullable().optional(),
  genreTags: z.array(z.string().trim().min(1).max(40)).max(PERSONAL_GENRE_TAGS_MAX).optional(),
  active: z.boolean().optional(),
  source: z.enum(PERSONAL_AUTHOR_PREFERENCE_SOURCES).optional(),
  sourceNovelId: z.string().trim().max(120).nullable().optional(),
  sourceNovelTitle: z.string().trim().max(160).nullable().optional(),
});

export const personalAuthorPreferenceRuleUpdateSchema = z.object({
  expectedUpdatedAt: z.string().trim().min(1),
  dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS).optional(),
  memoryKind: z.enum(PERSONAL_MEMORY_KINDS).optional(),
  title: z.string().trim().min(1).max(120).optional(),
  ruleStatement: z.string().trim().min(1).max(600).optional(),
  rationale: z.string().trim().max(400).nullable().optional(),
  genreTags: z.array(z.string().trim().min(1).max(40)).max(PERSONAL_GENRE_TAGS_MAX).optional(),
  active: z.boolean().optional(),
}).refine(
  (value) => (
    value.dimension !== undefined
    || value.memoryKind !== undefined
    || value.title !== undefined
    || value.ruleStatement !== undefined
    || value.rationale !== undefined
    || value.genreTags !== undefined
    || value.active !== undefined
  ),
  { message: "请至少修改一项个人偏好内容" },
);

export type PersonalAuthorPreferenceRuleUpdate = z.infer<typeof personalAuthorPreferenceRuleUpdateSchema>;

export const personalAuthorMemoryExportRuleSchema = z.object({
  dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS),
  memoryKind: z.enum(PERSONAL_MEMORY_KINDS).optional(),
  title: z.string().trim().min(1).max(120),
  ruleStatement: z.string().trim().min(1).max(600),
  rationale: z.string().trim().max(400).nullable().optional(),
  genreTags: z.array(z.string().trim().min(1).max(40)).max(PERSONAL_GENRE_TAGS_MAX).default([]),
  active: z.boolean().default(true),
});

export const personalAuthorMemoryExportBundleSchema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string().optional(),
  profile: z.object({
    writingIdentity: z.string().max(1200).default(""),
    personalRedLines: z.array(z.string().trim().min(1).max(200)).max(PERSONAL_RED_LINES_MAX).default([]),
    rules: z.array(personalAuthorMemoryExportRuleSchema).max(PERSONAL_RULES_MAX).default([]),
  }),
});

export const personalAuthorMemoryImportRequestSchema = z.object({
  mode: z.enum(["merge", "replace"]).default("merge"),
  bundle: personalAuthorMemoryExportBundleSchema,
});

export const novelPersonalPreferencePolicyUpdateSchema = z.object({
  inheritMode: z.enum(NOVEL_PERSONAL_INHERIT_MODES).optional(),
  mutedPersonalRuleIds: z.array(z.string().trim().min(1).max(120)).max(PERSONAL_RULES_MAX).optional(),
  muteWritingIdentity: z.boolean().optional(),
  mutedRedLines: z.array(z.string().trim().min(1).max(200)).max(PERSONAL_RED_LINES_MAX).optional(),
}).refine(
  (value) => (
    value.inheritMode !== undefined
    || value.mutedPersonalRuleIds !== undefined
    || value.muteWritingIdentity !== undefined
    || value.mutedRedLines !== undefined
  ),
  { message: "请至少修改一项本书继承设置" },
);

export type PersonalAuthorMemoryExportBundle = z.infer<typeof personalAuthorMemoryExportBundleSchema>;

export interface PersonalAuthorMemoryImportResult {
  importedCount: number;
  skippedDuplicateCount: number;
  skippedLimitCount: number;
  importedRedLineCount: number;
  skippedDuplicateRedLineCount: number;
  skippedRedLineLimitCount: number;
  profile: PersonalAuthorMemoryProfile;
}

/** Every active rule of one book, independent of any chapter being generated. */
export interface ManagedAuthorPreferences {
  novelId: string;
  totalActive: number;
  groups: Array<{ scope: AuthorPreferenceScope; rules: ConfirmedAuthorPreferenceRule[] }>;
  characters: Array<{ id: string; name: string }>;
  /** Scene titles of the requested chapter, offered as ready-made scene targets. */
  sceneTagOptions: string[];
  /** Author's cross-book personal memory profile & this book's inheritance overrides. */
  personalMemory?: ManagedNovelPersonalMemorySummary;
}

export interface ResolvedAuthorPreferenceStack {
  novelId: string;
  chapterOrder?: number;
  characterId?: string;
  sceneTag?: string;
  crossBookOptIn: boolean;
  /** Rules ordered by descending priority: chapter/scene/character local overrides -> book -> opted-in long-term. */
  effectiveRules: ConfirmedAuthorPreferenceRule[];
  suppressedByExceptionRuleIds: string[];
  suppressedByHardConstraintNote: string;
  /** Active personal writing identity summary when inherited and not muted for this book. */
  personalWritingIdentity?: string | null;
  /** Active personal long-term red lines when inherited and not muted for this book. */
  personalRedLines?: string[];
}
