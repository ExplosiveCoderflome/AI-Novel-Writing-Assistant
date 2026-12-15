import { z } from "zod";
import { sanitizeCreativeMustAdvanceItems } from "./chapterCreativeContract.js";
import {
  EMPTY_READER_EXPERIENCE_CONTRACT,
  generatedReaderExperienceContractSchema,
  normalizeReaderExperienceContract,
  readerExperienceContractSchema,
} from "./novel/readerExperience.js";

const SCENE_COUNT_MIN = 3;
const SCENE_COUNT_MAX = 8;

export const MIN_BOOK_DEFAULT_CHAPTER_LENGTH = 500;
export const MAX_BOOK_DEFAULT_CHAPTER_LENGTH = 10000;
export const MIN_CHAPTER_TARGET_WORD_COUNT = 200;
export const MAX_CHAPTER_TARGET_WORD_COUNT = 20000;
export const BOOK_CHAPTER_LENGTH_PRESETS_ZH = [2000, 3000, 4000, 5000] as const;
export const BOOK_CHAPTER_LENGTH_PRESETS_EN = [1500, 2000, 3000, 4000] as const;

export function clampBookDefaultChapterLength(value: number): number {
  return Math.max(
    MIN_BOOK_DEFAULT_CHAPTER_LENGTH,
    Math.min(MAX_BOOK_DEFAULT_CHAPTER_LENGTH, Math.round(value)),
  );
}

/**
 * Keeps an AI-generated or planned chapter targetWordCount aligned with the author's
 * chosen book-level or chapter-level word-count target (±15% natural pacing window).
 */
export function constrainChapterTargetWordCount(
  candidate: number | null | undefined,
  anchorWordCount: number | null | undefined,
): number | null {
  const validCandidate = typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0
    ? Math.round(candidate)
    : null;
  if (typeof anchorWordCount !== "number" || !Number.isFinite(anchorWordCount) || anchorWordCount <= 0) {
    return validCandidate;
  }
  const normalizedAnchor = Math.max(
    MIN_CHAPTER_TARGET_WORD_COUNT,
    Math.min(MAX_CHAPTER_TARGET_WORD_COUNT, Math.round(anchorWordCount)),
  );
  const budget = resolveLengthBudgetContract(normalizedAnchor);
  if (!budget) {
    return validCandidate ?? normalizedAnchor;
  }
  if (validCandidate === null) {
    return budget.targetWordCount;
  }
  const softMin = Math.max(MIN_CHAPTER_TARGET_WORD_COUNT, budget.softMinWordCount);
  const softMax = Math.min(MAX_CHAPTER_TARGET_WORD_COUNT, budget.softMaxWordCount);
  return Math.max(softMin, Math.min(softMax, validCandidate));
}

export type ChapterScenePlanNormalizationFailureCode =
  | "target_word_count_missing"
  | "scene_count_below_minimum"
  | "scene_identity_invalid"
  | "scene_word_count_invalid";

export class ChapterScenePlanNormalizationError extends Error {
  readonly code: ChapterScenePlanNormalizationFailureCode;

  constructor(code: ChapterScenePlanNormalizationFailureCode, message: string) {
    super(message);
    this.name = "ChapterScenePlanNormalizationError";
    this.code = code;
  }
}

export const lengthBudgetContractSchema = z.object({
  targetWordCount: z.number().int().positive(),
  softMinWordCount: z.number().int().positive(),
  softMaxWordCount: z.number().int().positive(),
  hardMaxWordCount: z.number().int().positive(),
});

export const chapterSceneCardSchema = z.object({
  key: z.string().trim().min(1),
  title: z.string().trim().min(1),
  purpose: z.string().trim().min(1),
  mustAdvance: z.array(z.string().trim().min(1)).default([]),
  mustPreserve: z.array(z.string().trim().min(1)).default([]),
  entryState: z.string().trim().min(1),
  exitState: z.string().trim().min(1),
  forbiddenExpansion: z.array(z.string().trim().min(1)).default([]),
  targetWordCount: z.number().int().positive(),
  resistance: z.string().trim().default(""),
  turn: z.string().trim().default(""),
  emotionalShift: z.string().trim().default(""),
  readerValue: z.string().trim().default(""),
});

export const generatedChapterSceneCardSchema = chapterSceneCardSchema.extend({
  resistance: z.string().trim().min(1),
  turn: z.string().trim().min(1),
  emotionalShift: z.string().trim().min(1),
  readerValue: z.string().trim().min(1),
});

export const chapterScenePlanSchema = z.object({
  targetWordCount: z.number().int().positive(),
  lengthBudget: lengthBudgetContractSchema,
  scenes: z.array(chapterSceneCardSchema).min(SCENE_COUNT_MIN).max(SCENE_COUNT_MAX),
  readerExperience: readerExperienceContractSchema.default(EMPTY_READER_EXPERIENCE_CONTRACT),
});

export const generatedChapterScenePlanSchema = chapterScenePlanSchema.extend({
  scenes: z.array(generatedChapterSceneCardSchema).min(SCENE_COUNT_MIN).max(SCENE_COUNT_MAX),
  readerExperience: generatedReaderExperienceContractSchema,
});

export type LengthBudgetContract = z.infer<typeof lengthBudgetContractSchema>;
export type ChapterSceneCard = z.infer<typeof chapterSceneCardSchema>;
export type ChapterScenePlan = z.infer<typeof chapterScenePlanSchema>;

type LooseRecord = Record<string, unknown>;

function isRecord(value: unknown): value is LooseRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeText(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(Math.round(value));
  }
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed || null;
}

function normalizeStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => normalizeText(item))
      .filter((item): item is string => Boolean(item));
  }
  if (typeof value === "string") {
    return value
      .split(/[\n,，;；、|]/g)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value === "string") {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) {
      return Math.round(parsed);
    }
  }
  return null;
}

function readAlias(record: LooseRecord, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) {
      return record[key];
    }
  }
  return undefined;
}

function normalizeSceneCardInput(raw: unknown, index: number): ChapterSceneCard | null {
  if (!isRecord(raw)) {
    return null;
  }

  const targetWordCount = normalizeInteger(readAlias(raw, [
    "targetWordCount",
    "target_word_count",
    "targetWords",
    "wordCount",
    "budget",
    "字数",
  ]));
  const key = normalizeText(readAlias(raw, [
    "key",
    "sceneKey",
    "id",
  ])) ?? `scene_${index + 1}`;
  const title = normalizeText(readAlias(raw, [
    "title",
    "sceneTitle",
    "label",
    "name",
  ]));
  const purpose = normalizeText(readAlias(raw, [
    "purpose",
    "objective",
    "goal",
    "summary",
  ]));
  const entryState = normalizeText(readAlias(raw, [
    "entryState",
    "startState",
    "sceneEntry",
    "openingState",
  ]));
  const exitState = normalizeText(readAlias(raw, [
    "exitState",
    "endState",
    "sceneExit",
    "closingState",
  ]));
  const resistance = normalizeText(readAlias(raw, [
    "resistance",
    "obstacle",
    "opposition",
    "阻力",
  ]));
  const turn = normalizeText(readAlias(raw, [
    "turn",
    "turningPoint",
    "reversal",
    "转折",
  ]));
  const emotionalShift = normalizeText(readAlias(raw, [
    "emotionalShift",
    "emotionShift",
    "emotionalTurn",
    "情绪位移",
  ]));
  const readerValue = normalizeText(readAlias(raw, [
    "readerValue",
    "readerReward",
    "scenePayoff",
    "读者价值",
  ]));

  if (!title || !purpose || !entryState || !exitState || !targetWordCount || targetWordCount <= 0) {
    return null;
  }

  return chapterSceneCardSchema.parse({
    key,
    title,
    purpose,
    mustAdvance: sanitizeCreativeMustAdvanceItems(normalizeStringArray(readAlias(raw, [
      "mustAdvance",
      "mustAdvanceItems",
      "advanceItems",
      "deliverables",
    ]))),
    mustPreserve: normalizeStringArray(readAlias(raw, [
      "mustPreserve",
      "mustPreserveItems",
      "preserveItems",
      "guardrails",
    ])),
    entryState,
    exitState,
    forbiddenExpansion: normalizeStringArray(readAlias(raw, [
      "forbiddenExpansion",
      "forbiddenExpansions",
      "mustAvoid",
      "forbidden",
    ])),
    targetWordCount,
    resistance: resistance ?? "",
    turn: turn ?? "",
    emotionalShift: emotionalShift ?? "",
    readerValue: readerValue ?? "",
  });
}

function rescaleSceneTargets(targetWordCount: number, scenes: ChapterSceneCard[]): ChapterSceneCard[] {
  const rawTotal = scenes.reduce((sum, scene) => sum + scene.targetWordCount, 0);
  if (targetWordCount < scenes.length) throw new ChapterScenePlanNormalizationError("scene_word_count_invalid", "本章目标字数不足以分配到每个场景。");
  if (rawTotal <= 0) {
    throw new ChapterScenePlanNormalizationError(
      "scene_word_count_invalid",
      "章节场景拆解的场景字数总和必须大于 0。",
    );
  }

  const scaled = scenes.map((scene) => ({
    ...scene,
    targetWordCount: Math.max(1, Math.floor((scene.targetWordCount * targetWordCount) / rawTotal)),
  }));
  let delta = targetWordCount - scaled.reduce((sum, scene) => sum + scene.targetWordCount, 0);
  const ordered = scaled
    .map((scene, index) => ({ scene, index }))
    .sort((left, right) => right.scene.targetWordCount - left.scene.targetWordCount || left.index - right.index);

  let cursor = 0;
  while (delta !== 0 && ordered.length > 0) {
    const target = ordered[cursor % ordered.length]?.scene;
    if (!target) {
      break;
    }
    if (delta < 0 && target.targetWordCount <= 1) {
      cursor += 1;
      continue;
    }
    target.targetWordCount += delta > 0 ? 1 : -1;
    delta += delta > 0 ? -1 : 1;
    cursor += 1;
  }

  return scaled.map((scene) => chapterSceneCardSchema.parse(scene));
}

export function resolveLengthBudgetContract(targetWordCount: number | null | undefined): LengthBudgetContract | null {
  if (!Number.isFinite(targetWordCount) || (targetWordCount ?? 0) <= 0) {
    return null;
  }
  const normalizedTarget = Math.round(targetWordCount as number);
  return {
    targetWordCount: normalizedTarget,
    softMinWordCount: Math.floor(normalizedTarget * 0.85),
    softMaxWordCount: Math.ceil(normalizedTarget * 1.15),
    hardMaxWordCount: Math.ceil(normalizedTarget * 1.25),
  };
}

export function normalizeChapterScenePlan(
  raw: unknown,
  targetWordCount: number | null | undefined,
  requireAllScenes = false,
): ChapterScenePlan {
  const record = isRecord(raw) ? raw : null;
  const rawLengthBudget = isRecord(record?.lengthBudget) ? record.lengthBudget : null;
  const budget = resolveLengthBudgetContract(targetWordCount)
    ?? resolveLengthBudgetContract(normalizeInteger(record?.targetWordCount))
    ?? resolveLengthBudgetContract(normalizeInteger(rawLengthBudget?.targetWordCount));
  if (!budget) {
    throw new ChapterScenePlanNormalizationError(
      "target_word_count_missing",
      "章节场景拆解缺少有效的目标字数。",
    );
  }

  const scenesRaw = Array.isArray(raw)
    ? raw
    : Array.isArray(record?.scenes)
      ? record.scenes
      : Array.isArray(record?.sceneCards)
        ? record.sceneCards
        : Array.isArray(record?.scenePlan)
          ? record.scenePlan
          : [];
  const normalizedScenes = scenesRaw
    .map((scene, index) => normalizeSceneCardInput(scene, index))
    .filter((scene): scene is ChapterSceneCard => Boolean(scene));

  if (normalizedScenes.length < SCENE_COUNT_MIN) {
    throw new ChapterScenePlanNormalizationError(
      "scene_count_below_minimum",
      `章节场景拆解至少需要 ${SCENE_COUNT_MIN} 个有效场景。`,
    );
  }

  if (requireAllScenes && (normalizedScenes.length !== scenesRaw.length || normalizedScenes.length > SCENE_COUNT_MAX
    || new Set(normalizedScenes.map(scene => scene.key)).size !== normalizedScenes.length)) {
    throw new ChapterScenePlanNormalizationError("scene_identity_invalid", "本章包含无法逐项识别的场景。");
  }
  const boundedScenes = normalizedScenes.slice(0, SCENE_COUNT_MAX);
  return chapterScenePlanSchema.parse({
    targetWordCount: budget.targetWordCount,
    lengthBudget: budget,
    scenes: rescaleSceneTargets(budget.targetWordCount, boundedScenes),
    readerExperience: normalizeReaderExperienceContract(record?.readerExperience),
  });
}

export function parseChapterScenePlan(
  raw: unknown,
  options: { targetWordCount?: number | null; requireAllScenes?: boolean } = {},
): ChapterScenePlan | null {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) as unknown : raw;
    if (options.targetWordCount != null || options.requireAllScenes) {
      return normalizeChapterScenePlan(parsed, options.targetWordCount, options.requireAllScenes);
    }
    return chapterScenePlanSchema.parse(parsed);
  } catch {
    return null;
  }
}

export function isCanonicalChapterScenePlan(
  raw: unknown,
  options: { targetWordCount?: number | null } = {},
): boolean {
  return Boolean(parseChapterScenePlan(raw, options));
}

export function serializeChapterScenePlan(plan: ChapterScenePlan): string {
  return JSON.stringify(chapterScenePlanSchema.parse(plan));
}
