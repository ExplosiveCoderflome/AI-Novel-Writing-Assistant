import { z } from "zod";
import { WRITING_LANGUAGES } from "../novel.js";
import {
  DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
  DIRECTOR_MIN_TARGET_CHAPTER_COUNT,
} from "../novelDirector.js";

export const BOOK_GOAL_SCHEMA_VERSION = 1 as const;

export const BOOK_GOAL_SOURCES = ["author_locked", "ai_suggested", "open"] as const;
export type GoalSource = (typeof BOOK_GOAL_SOURCES)[number];

export const BOOK_GOAL_ITEM_KEYS = [
  "protagonist_end_state",
  "final_conflict",
  "world_reach",
  "core_relationship_end",
  "must_deliver",
  "avoid",
  "final_emotion",
] as const;
export type BookGoalItemKey = (typeof BOOK_GOAL_ITEM_KEYS)[number];

export const BOOK_GOAL_LIMITS = {
  authorStatement: 1500,
  scaleLabel: 80,
  scaleWarning: 320,
  itemValue: 400,
  itemReason: 240,
  optionId: 64,
  optionTitle: 80,
  optionScaleLabel: 60,
  optionSummary: 400,
  optionProtagonistEndState: 240,
  optionWhyItFits: 280,
  optionPacingFitNote: 200,
  optionRouteDifferenceHighlight: 200,
  optionStageName: 60,
  optionStageScope: 120,
  optionStageKeyTurn: 180,
  optionsNote: 280,
} as const;

export function exceedsBookGoalLimits(goal: BookGoal): boolean {
  return goal.authorStatement.length > BOOK_GOAL_LIMITS.authorStatement
    || goal.scaleLabel.length > BOOK_GOAL_LIMITS.scaleLabel
    || goal.items.some((item) => item.value.length > BOOK_GOAL_LIMITS.itemValue);
}

export const bookGoalItemSchema = z.object({
  key: z.enum(BOOK_GOAL_ITEM_KEYS),
  value: z.string().trim().max(BOOK_GOAL_LIMITS.itemValue).default(""),
  source: z.enum(BOOK_GOAL_SOURCES).default("open"),
  reason: z.string().trim().max(BOOK_GOAL_LIMITS.itemReason).nullable().optional(),
});

export type BookGoalItem = z.infer<typeof bookGoalItemSchema>;

export const bookGoalSchema = z.object({
  schemaVersion: z.literal(BOOK_GOAL_SCHEMA_VERSION).default(BOOK_GOAL_SCHEMA_VERSION),
  authorStatement: z.string().trim().max(BOOK_GOAL_LIMITS.authorStatement).default(""),
  /** Missing on older payloads. A non-empty statement without this field is treated as author-written. */
  authorStatementSource: z.enum(BOOK_GOAL_SOURCES).optional(),
  scaleLabel: z.string().trim().max(BOOK_GOAL_LIMITS.scaleLabel).default(""),
  scaleWarning: z.string().trim().max(BOOK_GOAL_LIMITS.scaleWarning).nullable().optional(),
  items: z.array(bookGoalItemSchema).max(BOOK_GOAL_ITEM_KEYS.length).default([]),
  updatedAt: z.string().trim().min(1),
});

export type BookGoal = z.infer<typeof bookGoalSchema>;

export const bookEndingStagePreviewSchema = z.object({
  stageName: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionStageName),
  stageScope: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionStageScope),
  keyTurn: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionStageKeyTurn),
});

export type BookEndingStagePreview = z.infer<typeof bookEndingStagePreviewSchema>;

export const bookEndingOptionSchema = z.object({
  id: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionId),
  title: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionTitle),
  scaleLabel: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionScaleLabel),
  summary: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionSummary),
  protagonistEndState: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionProtagonistEndState),
  whyItFits: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionWhyItFits),
  pacingFitNote: z.string().trim().max(BOOK_GOAL_LIMITS.optionPacingFitNote).nullable().optional(),
  routeDifferenceHighlight: z.string().trim().max(BOOK_GOAL_LIMITS.optionRouteDifferenceHighlight).nullable().optional(),
  stageRoadmapPreview: z.array(bookEndingStagePreviewSchema).max(4).optional(),
});

export type BookEndingOption = z.infer<typeof bookEndingOptionSchema>;

export const bookEndingOptionsResultSchema = z.object({
  options: z.array(bookEndingOptionSchema).min(2).max(4),
  note: z.string().trim().max(BOOK_GOAL_LIMITS.optionsNote).nullable().optional(),
});

export type BookEndingOptionsResult = z.infer<typeof bookEndingOptionsResultSchema>;

export const suggestBookEndingOptionsInputSchema = z.object({
  currentEndingIdea: z.string().trim().max(BOOK_GOAL_LIMITS.authorStatement).optional(),
  estimatedChapterCount: z.number().int().min(DIRECTOR_MIN_TARGET_CHAPTER_COUNT).max(DIRECTOR_MAX_TARGET_CHAPTER_COUNT).optional(),
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  provider: z.string().trim().min(1).max(80).optional(),
  model: z.string().trim().min(1).max(160).optional(),
});

export type SuggestBookEndingOptionsInput = z.infer<typeof suggestBookEndingOptionsInputSchema>;

export const organizeBookGoalInputSchema = z.object({
  authorStatement: z.string().trim().max(BOOK_GOAL_LIMITS.authorStatement).default(""),
  /** False when the statement text came from an AI recommendation or a tweak of one. */
  authorStatementConfirmed: z.boolean().optional(),
  tentativeAiEndingDirection: z.string().trim().max(BOOK_GOAL_LIMITS.authorStatement).optional(),
  existingBookGoal: bookGoalSchema.nullable().optional(),
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  provider: z.string().trim().min(1).max(80).optional(),
  model: z.string().trim().min(1).max(160).optional(),
});

export type OrganizeBookGoalInput = z.infer<typeof organizeBookGoalInputSchema>;

export const saveBookGoalInputSchema = z.union([
  z.object({
    bookGoal: bookGoalSchema.nullable(),
    expectedBookGoal: bookGoalSchema.nullable(),
  }).strict(),
  z.object({
    expectedItem: bookGoalItemSchema,
    source: z.enum(BOOK_GOAL_SOURCES),
  }).strict(),
]);

export type SaveBookGoalInput = z.infer<typeof saveBookGoalInputSchema>;

export const checkBookPlanningConsistencyInputSchema = z.object({
  provider: z.string().trim().min(1).max(80).optional(),
  model: z.string().trim().min(1).max(160).optional(),
});

export type CheckBookPlanningConsistencyInput = z.infer<typeof checkBookPlanningConsistencyInputSchema>;

export interface BookPlanningConsistencyIssue {
  targetRef: string;
  severity: "low" | "medium" | "high";
  title: string;
  detail: string;
}

export function planningCheckRevision(revision?: Pick<import("./workspaceStatus").DirectorWorkspaceRevisionSummary,
  "novelId" | "directorEpoch" | "chaptersRevision" | "planningRevision" | "materialsRevision">) {
  if (!revision?.planningRevision || !revision.materialsRevision || !revision.chaptersRevision) return null;
  return JSON.stringify([revision.novelId, revision.directorEpoch, revision.chaptersRevision,
    revision.planningRevision, revision.materialsRevision]);
}

export interface BookPlanningConsistencyReport {
  sourceRevision: string | null;
  overallRisk: "low" | "medium" | "high";
  summary: string;
  issues: BookPlanningConsistencyIssue[];
  recommendedActions: string[];
  checkedAt: string;
  strategySource: "saved_strategy" | "derived_from_volumes";
}

function clampString(value: string | null | undefined, maxLen: number): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) return "";
  return trimmed.length <= maxLen ? trimmed : trimmed.slice(0, maxLen).trimEnd();
}

export type BookGoalDraftOrigin = "ai" | "author" | "open";

export function isAuthoritativeBookGoalStatement(input: {
  authorStatement?: string | null;
  authorStatementConfirmed?: boolean;
}): boolean {
  if (input.authorStatementConfirmed === false) return false;
  return Boolean(input.authorStatement?.trim());
}

/**
 * `undefined` keeps the fallback. An explicit empty string means the author cleared the idea.
 */
export function resolveSuppliedEndingIdea(
  provided: string | null | undefined,
  fallback?: string | null,
): string | undefined {
  if (provided !== undefined && provided !== null) {
    return provided.trim() || undefined;
  }
  return fallback?.trim() || undefined;
}

export function assignBookEndingOptionId(rawId: string, index: number, seen: Set<string>): string {
  const max = BOOK_GOAL_LIMITS.optionId;
  const preferred = (rawId.trim() || `opt_${index + 1}`).slice(0, max);
  let candidate = preferred;
  let salt = index + 1;
  while (seen.has(candidate) && salt < index + 24) {
    const suffix = `_${salt}`;
    candidate = `${preferred.slice(0, Math.max(1, max - suffix.length))}${suffix}`.slice(0, max);
    salt += 1;
  }
  seen.add(candidate);
  return candidate;
}

export function formatBookEndingOptionStatement(
  option: Pick<BookEndingOption, "title" | "scaleLabel" | "summary">,
  writingLanguage: "zh-CN" | "en" = "zh-CN",
): string {
  if (writingLanguage === "en") return `${option.title} (${option.scaleLabel}): ${option.summary}`;
  return `${option.title}（${option.scaleLabel}）：${option.summary}`;
}

export function normalizeBookEndingStagePreviews(
  stages: ReadonlyArray<Partial<BookEndingStagePreview> | null | undefined> | null | undefined,
): BookEndingStagePreview[] {
  if (!Array.isArray(stages)) return [];
  const normalized: BookEndingStagePreview[] = [];
  for (const raw of stages) {
    if (!raw) continue;
    const stageName = clampString(raw.stageName, BOOK_GOAL_LIMITS.optionStageName);
    const stageScope = clampString(raw.stageScope, BOOK_GOAL_LIMITS.optionStageScope);
    const keyTurn = clampString(raw.keyTurn, BOOK_GOAL_LIMITS.optionStageKeyTurn);
    if (!stageName || (!stageScope && !keyTurn)) continue;
    normalized.push({
      stageName,
      stageScope: stageScope || stageName,
      keyTurn: keyTurn || stageScope,
    });
    if (normalized.length >= 4) break;
  }
  return normalized;
}

export function nextBookGoalDraftOrigin(current: BookGoalDraftOrigin, nextText: string): {
  origin: BookGoalDraftOrigin;
  authorConfirmed: boolean;
} {
  if (!nextText.trim()) return { origin: "open", authorConfirmed: false };
  if (current === "ai") return { origin: "ai", authorConfirmed: false };
  return { origin: "author", authorConfirmed: true };
}

export function bookGoalStatementSource(origin: BookGoalDraftOrigin): GoalSource {
  if (origin === "author") return "author_locked";
  if (origin === "ai") return "ai_suggested";
  return "open";
}

export function originFromBookGoal(goal: Pick<BookGoal, "authorStatement" | "authorStatementSource"> | null | undefined): BookGoalDraftOrigin {
  if (!goal?.authorStatement.trim()) return "open";
  return goal.authorStatementSource === "ai_suggested" ? "ai" : "author";
}

export function buildOrganizeBookGoalRequest(input: {
  statement: string;
  origin: BookGoalDraftOrigin;
  existingBookGoal: BookGoal | null;
  writingLanguage?: "zh-CN" | "en";
}): OrganizeBookGoalInput {
  const authoritative = input.origin === "author" && input.statement.trim().length > 0;
  const draft = input.existingBookGoal
    ? normalizeBookGoal({
      ...input.existingBookGoal,
      authorStatement: input.statement,
      authorStatementSource: bookGoalStatementSource(input.origin),
    }, input.existingBookGoal.updatedAt)
    : null;
  return {
    authorStatement: authoritative ? input.statement.trim() : "",
    authorStatementConfirmed: authoritative,
    ...(authoritative ? {} : { tentativeAiEndingDirection: input.statement.trim() || undefined }),
    existingBookGoal: draft,
    ...(input.writingLanguage ? { writingLanguage: input.writingLanguage } : {}),
  };
}

function resolveAuthorStatementSource(statement: string, raw: GoalSource | null | undefined): GoalSource {
  if (!statement) return "open";
  if (raw === "author_locked" || raw === "ai_suggested") return raw;
  if (raw === "open") return "ai_suggested";
  return "author_locked";
}

export function createEmptyBookGoal(updatedAt = new Date().toISOString()): BookGoal {
  return {
    schemaVersion: BOOK_GOAL_SCHEMA_VERSION,
    authorStatement: "",
    authorStatementSource: "open",
    scaleLabel: "",
    scaleWarning: null,
    items: BOOK_GOAL_ITEM_KEYS.map((key) => ({
      key,
      value: "",
      source: "open",
    })),
    updatedAt,
  };
}

export function normalizeBookGoal(
  input: {
    schemaVersion?: 1;
    authorStatement?: string | null;
    authorStatementSource?: GoalSource | null;
    scaleLabel?: string | null;
    scaleWarning?: string | null;
    items?: Array<Partial<BookGoalItem> & { key: BookGoalItemKey }> | null;
    updatedAt?: string | null;
  },
  fallbackUpdatedAt = new Date().toISOString(),
): BookGoal {
  const byKey = new Map<BookGoalItemKey, BookGoalItem>();
  for (const rawItem of input.items ?? []) {
    if (!rawItem || !BOOK_GOAL_ITEM_KEYS.includes(rawItem.key)) continue;
    const value = clampString(rawItem.value, BOOK_GOAL_LIMITS.itemValue);
    const rawSource = rawItem.source;
    const validSource: GoalSource = rawSource === "author_locked" || rawSource === "ai_suggested" || rawSource === "open"
      ? rawSource
      : "open";
    // An empty slot can never be locked or treated as an active suggestion.
    const source: GoalSource = value ? validSource : "open";
    const reason = source === "ai_suggested"
      ? (clampString(rawItem.reason, BOOK_GOAL_LIMITS.itemReason) || undefined)
      : undefined;
    byKey.set(rawItem.key, {
      key: rawItem.key,
      value,
      source,
      ...(reason ? { reason } : {}),
    });
  }

  const items: BookGoalItem[] = BOOK_GOAL_ITEM_KEYS.map((key) => (
    byKey.get(key) ?? { key, value: "", source: "open" }
  ));

  const scaleWarning = clampString(input.scaleWarning, BOOK_GOAL_LIMITS.scaleWarning);
  const updatedAt = clampString(input.updatedAt, 64) || fallbackUpdatedAt;
  const authorStatement = clampString(input.authorStatement, BOOK_GOAL_LIMITS.authorStatement);

  return {
    schemaVersion: BOOK_GOAL_SCHEMA_VERSION,
    authorStatement,
    authorStatementSource: resolveAuthorStatementSource(authorStatement, input.authorStatementSource),
    scaleLabel: clampString(input.scaleLabel, BOOK_GOAL_LIMITS.scaleLabel),
    scaleWarning: scaleWarning || null,
    items,
    updatedAt,
  };
}

export function hasBookGoalContent(goal: BookGoal | null | undefined): boolean {
  if (!goal) return false;
  if (goal.authorStatement.trim().length > 0) return true;
  if (goal.scaleLabel.trim().length > 0) return true;
  return goal.items.some((item) => item.source !== "open" && item.value.trim().length > 0);
}

export function parseBookGoalJson(raw: string | null | undefined): BookGoal | null {
  if (!raw || typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const validated = bookGoalSchema.safeParse(parsed);
    if (!validated.success) return null;
    const normalized = normalizeBookGoal(validated.data, validated.data.updatedAt);
    return hasBookGoalContent(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

export function serializeBookGoal(goal: BookGoal | null | undefined): string | null {
  if (!goal) return null;
  const normalized = normalizeBookGoal(goal, goal.updatedAt);
  if (!hasBookGoalContent(normalized)) return null;
  return JSON.stringify(normalized);
}
