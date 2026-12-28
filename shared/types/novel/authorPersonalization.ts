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
  candidates: z.array(authorPreferenceCandidateSchema).max(6),
  skippedReason: z.string().optional().nullable(),
});

export type AuthorPreferenceCandidate = z.infer<typeof authorPreferenceCandidateSchema>;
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
}

export type AuthorPreferenceException = ConfirmedAuthorPreferenceRule["exceptions"][number];

/** Every active rule of one book, independent of any chapter being generated. */
export interface ManagedAuthorPreferences {
  novelId: string;
  totalActive: number;
  groups: Array<{ scope: AuthorPreferenceScope; rules: ConfirmedAuthorPreferenceRule[] }>;
  characters: Array<{ id: string; name: string }>;
  /** Scene titles of the requested chapter, offered as ready-made scene targets. */
  sceneTagOptions: string[];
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
}
