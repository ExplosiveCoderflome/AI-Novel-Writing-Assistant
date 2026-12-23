import { normalizeWritingLanguage, type WritingLanguage } from "./novel.js";

export type StarterAssetKind =
  | "genre"
  | "storyMode"
  | "styleTemplate"
  | "antiAiRule"
  | "styleProfile";

export interface WritingLanguageScaleDefaults {
  shortStoryDefaultWords: number;
  shortStoryMinWords: number;
  shortStoryMaxWords: number;
  longNovelDefaultWords: number;
  longNovelMinWords: number;
  longNovelMaxWords: number;
  defaultChapterLength: number;
  defaultEstimatedChapterCount: number;
  chapterDivisor: number;
  minEstimatedLongChapters: number;
}

const SCALE_DEFAULTS: Record<WritingLanguage, WritingLanguageScaleDefaults> = {
  "zh-CN": {
    shortStoryDefaultWords: 8000,
    shortStoryMinWords: 3000,
    shortStoryMaxWords: 30000,
    longNovelDefaultWords: 200000,
    longNovelMinWords: 30001,
    longNovelMaxWords: 3_000_000,
    defaultChapterLength: 2800,
    defaultEstimatedChapterCount: 80,
    chapterDivisor: 2500,
    minEstimatedLongChapters: 30,
  },
  en: {
    shortStoryDefaultWords: 4500,
    shortStoryMinWords: 1500,
    shortStoryMaxWords: 20000,
    longNovelDefaultWords: 80000,
    longNovelMinWords: 20001,
    longNovelMaxWords: 1_000_000,
    defaultChapterLength: 2000,
    defaultEstimatedChapterCount: 40,
    chapterDivisor: 2000,
    minEstimatedLongChapters: 15,
  },
};

export function getWritingLanguageScaleDefaults(language?: unknown): WritingLanguageScaleDefaults {
  return SCALE_DEFAULTS[normalizeWritingLanguage(language)];
}

const ENGLISH_WORD_TOKEN_PATTERN = /[\p{L}\p{N}]+(?:(?:['’\-]|\.(?=\p{N})|,(?=\p{N}))[\p{L}\p{N}]+)*/gu;

/**
 * Counts short-story manuscript length using the language's native unit:
 * - zh-CN: non-whitespace characters (including punctuation)
 * - en: English words (contractions, hyphenated compounds, and formatted numbers count as one word)
 */
export function countShortStoryWords(content: string, writingLanguage?: unknown): number {
  if (!content) return 0;
  if (normalizeWritingLanguage(writingLanguage) === "en") {
    return content.match(ENGLISH_WORD_TOKEN_PATTERN)?.length ?? 0;
  }
  return content.replace(/\s+/g, "").length;
}

export const BUILT_IN_ZH_STYLE_TEMPLATE_KEYS = new Set<string>([
  "bottom-loop-reality",
  "power-up-escalation",
  "suspense-pressure",
  "emotional-tension",
  "ensemble-weave",
  "immersive-daily",
  "cold-professional",
  "absurd-dark-humor",
]);

export const BUILT_IN_ZH_ANTI_AI_RULE_KEYS = new Set<string>([
  "forbid-explicit-psychology",
  "forbid-ending-elevation",
  "forbid-theme-summary",
  "forbid-direct-preaching",
  "risk-even-paragraph-length",
  "risk-three-paragraphs-exposition",
  "risk-dialogue-too-functional",
  "risk-repeated-sentence-structure",
  "encourage-useless-action",
  "encourage-reality-gap",
  "encourage-hard-mouth-compensation",
  "encourage-life-noise",
]);

const STARTER_STYLE_PROFILE_SOURCE_PREFIX = "starter-style-profile:";

/**
 * Classifies built-in starter assets by language while returning `null` for
 * user-created custom assets so custom assets remain visible in every language.
 */
export function resolveBuiltInAssetLanguage(
  kind: StarterAssetKind,
  identifier?: string | null,
): WritingLanguage | null {
  const value = typeof identifier === "string" ? identifier.trim() : "";
  if (!value) return null;

  switch (kind) {
    case "genre":
      if (value.startsWith("genre_en_")) return "en";
      if (value.startsWith("genre_")) return "zh-CN";
      return null;
    case "storyMode":
      if (value.startsWith("story_mode_en_")) return "en";
      if (value.startsWith("story_mode_")) return "zh-CN";
      return null;
    case "styleTemplate":
      if (value.startsWith("en-")) return "en";
      if (BUILT_IN_ZH_STYLE_TEMPLATE_KEYS.has(value)) return "zh-CN";
      return null;
    case "antiAiRule":
      if (value.startsWith("en-")) return "en";
      if (BUILT_IN_ZH_ANTI_AI_RULE_KEYS.has(value)) return "zh-CN";
      return null;
    case "styleProfile":
      if (value.startsWith(`${STARTER_STYLE_PROFILE_SOURCE_PREFIX}en-`)) return "en";
      if (value.startsWith(STARTER_STYLE_PROFILE_SOURCE_PREFIX)) return "zh-CN";
      return null;
    default:
      return null;
  }
}

export function matchesAssetLanguage(
  assetLanguage: WritingLanguage | null,
  targetLanguage: WritingLanguage,
): boolean {
  return assetLanguage === null || assetLanguage === targetLanguage;
}

export function filterAssetTreeByLanguage<T extends { id: string; children: T[] }>(
  nodes: T[],
  targetLanguage: WritingLanguage,
  kind: "genre" | "storyMode",
): T[] {
  const result: T[] = [];
  for (const node of nodes) {
    const filteredChildren = filterAssetTreeByLanguage(node.children, targetLanguage, kind);
    const ownLanguage = resolveBuiltInAssetLanguage(kind, node.id);
    if (matchesAssetLanguage(ownLanguage, targetLanguage) || filteredChildren.length > 0) {
      result.push({
        ...node,
        children: filteredChildren,
      });
    }
  }
  return result;
}
