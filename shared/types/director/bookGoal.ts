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
  optionsNote: 280,
} as const;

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
  scaleLabel: z.string().trim().max(BOOK_GOAL_LIMITS.scaleLabel).default(""),
  scaleWarning: z.string().trim().max(BOOK_GOAL_LIMITS.scaleWarning).nullable().optional(),
  items: z.array(bookGoalItemSchema).max(BOOK_GOAL_ITEM_KEYS.length).default([]),
  updatedAt: z.string().trim().min(1),
});

export type BookGoal = z.infer<typeof bookGoalSchema>;

export const bookEndingOptionSchema = z.object({
  id: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionId),
  title: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionTitle),
  scaleLabel: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionScaleLabel),
  summary: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionSummary),
  protagonistEndState: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionProtagonistEndState),
  whyItFits: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionWhyItFits),
  pacingFitNote: z.string().trim().max(BOOK_GOAL_LIMITS.optionPacingFitNote).nullable().optional(),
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
  existingBookGoal: bookGoalSchema.nullable().optional(),
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  provider: z.string().trim().min(1).max(80).optional(),
  model: z.string().trim().min(1).max(160).optional(),
});

export type OrganizeBookGoalInput = z.infer<typeof organizeBookGoalInputSchema>;

export const saveBookGoalInputSchema = z.object({
  bookGoal: bookGoalSchema.nullable(),
});

export type SaveBookGoalInput = z.infer<typeof saveBookGoalInputSchema>;

function clampString(value: string | null | undefined, maxLen: number): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) return "";
  return trimmed.length <= maxLen ? trimmed : trimmed.slice(0, maxLen).trimEnd();
}

export function createEmptyBookGoal(updatedAt = new Date().toISOString()): BookGoal {
  return {
    schemaVersion: BOOK_GOAL_SCHEMA_VERSION,
    authorStatement: "",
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

  return {
    schemaVersion: BOOK_GOAL_SCHEMA_VERSION,
    authorStatement: clampString(input.authorStatement, BOOK_GOAL_LIMITS.authorStatement),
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
