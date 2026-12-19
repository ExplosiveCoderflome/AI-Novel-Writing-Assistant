import { i18n, type UiLocale } from "../../../../i18n/index.ts";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import {
  MAX_BOOK_DEFAULT_CHAPTER_LENGTH,
  MIN_BOOK_DEFAULT_CHAPTER_LENGTH,
} from "@ai-novel/shared/types/chapterLengthControl";
import type { BookRoadmap } from "@ai-novel/shared/types/storyMacro";

/** Novel update accepts 1–2000. Director launch's minimum of 12 must not rewrite an existing shorter book. */
export const BOOK_OVERVIEW_CHAPTER_COUNT_BOUNDS = { min: 1, max: 2_000 } as const;
export const BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS = {
  min: MIN_BOOK_DEFAULT_CHAPTER_LENGTH,
  max: MAX_BOOK_DEFAULT_CHAPTER_LENGTH,
} as const;

export type BookOverviewIntegerPatch =
  | { ok: true; value: number | null | undefined }
  | { ok: false; reason: "invalid" | "out_of_range" };

/**
 * Turns a chapter-count or chapter-length draft into an update patch.
 * `undefined` leaves the stored value untouched. `null` clears it.
 * An unchanged value is omitted even when it sits outside the editable range,
 * so saving another field cannot clamp or wipe it. Non-numeric text is rejected
 * instead of being stored as empty.
 */
export function resolveBookOverviewIntegerPatch(
  raw: string,
  current: number | null | undefined,
  bounds: { min: number; max: number },
): BookOverviewIntegerPatch {
  const normalizedCurrent = typeof current === "number" && Number.isFinite(current) ? current : null;
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: normalizedCurrent == null ? undefined : null };
  }
  if (!/^\d+$/.test(trimmed)) return { ok: false, reason: "invalid" };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) return { ok: false, reason: "invalid" };
  if (value === normalizedCurrent) return { ok: true, value: undefined };
  if (value < bounds.min || value > bounds.max) return { ok: false, reason: "out_of_range" };
  return { ok: true, value };
}

export interface BookOverviewHeaderInput {
  writingLanguage?: WritingLanguage | null;
  genreName?: string | null;
  primaryStoryModeName?: string | null;
  secondaryStoryModeName?: string | null;
  estimatedChapterCount?: number | null;
  defaultChapterLength?: number | null;
}

export function computeEstimatedTotalWords(
  estimatedChapterCount?: number | null,
  defaultChapterLength?: number | null,
): number | null {
  if (
    typeof estimatedChapterCount !== "number"
    || !Number.isFinite(estimatedChapterCount)
    || estimatedChapterCount <= 0
    || typeof defaultChapterLength !== "number"
    || !Number.isFinite(defaultChapterLength)
    || defaultChapterLength <= 0
  ) {
    return null;
  }
  return Math.round(estimatedChapterCount * defaultChapterLength);
}

export function formatEstimatedTotalWords(
  totalWords: number | null,
  locale: UiLocale,
  writingLanguage?: WritingLanguage | null,
): string | null {
  if (totalWords == null || totalWords <= 0) return null;
  const t = i18n.getFixedT(locale, "directorNext");
  if (writingLanguage === "en") return t("lengthSummary.words", { count: totalWords });
  if (locale === "zh-CN" && totalWords >= 10_000) {
    const wan = totalWords / 10_000;
    return t("lengthSummary.wan", { value: Number(wan.toFixed(wan >= 100 ? 0 : 1)) });
  }
  return t("lengthSummary.characters", { count: totalWords });
}

export function formatChapterTarget(count: number, locale: UiLocale, writingLanguage?: WritingLanguage | null) {
  const t = i18n.getFixedT(locale, "directorNext");
  return writingLanguage === "en"
    ? t("lengthSummary.wordsPerChapter", { count })
    : t("lengthSummary.charactersPerChapter", { count });
}

export function formatBookHeaderSummary(
  novel: BookOverviewHeaderInput | null | undefined,
  locale: UiLocale,
): string | null {
  if (!novel) return null;
  const parts: string[] = [];
  if (novel.genreName?.trim()) parts.push(novel.genreName.trim());
  const modes = [novel.primaryStoryModeName?.trim(), novel.secondaryStoryModeName?.trim()].filter(Boolean);
  if (modes.length) parts.push(modes.join(" / "));
  const { estimatedChapterCount, defaultChapterLength, writingLanguage } = novel;
  if (estimatedChapterCount && estimatedChapterCount > 0) {
    parts.push(i18n.t("lengthSummary.chapters", { ns: "directorNext", lng: locale, count: estimatedChapterCount }));
  }
  if (defaultChapterLength && defaultChapterLength > 0) {
    parts.push(formatChapterTarget(defaultChapterLength, locale, writingLanguage));
  }
  const total = computeEstimatedTotalWords(estimatedChapterCount, defaultChapterLength);
  const formatted = formatEstimatedTotalWords(total, locale, writingLanguage);
  if (formatted) parts.push(formatted);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * Resolves the zero-based active stage index from chapters already written.
 * No written chapters yet: highlight the first stage.
 * Written progress without a planned chapter count: highlight nothing.
 * StoryMacroPlan `currentPhase` defaults to 0 and chapter production does not advance it,
 * so it is not an authorship cursor.
 */
export function resolveCurrentRoadmapStageIndex(
  roadmap: BookRoadmap | null | undefined,
  options: {
    writtenChapterCount: number;
    estimatedChapterCount?: number | null;
  },
): number | null {
  const stageCount = roadmap?.stages?.length ?? 0;
  if (stageCount === 0) return null;

  const written = Number.isFinite(options.writtenChapterCount) ? options.writtenChapterCount : 0;
  if (written <= 0) return 0;

  const totalTarget = typeof options.estimatedChapterCount === "number"
    && Number.isFinite(options.estimatedChapterCount)
    && options.estimatedChapterCount > 0
    ? options.estimatedChapterCount
    : null;
  if (totalTarget == null) return null;

  const ratio = Math.min(0.9999, Math.max(0, written / totalTarget));
  return Math.min(stageCount - 1, Math.floor(ratio * stageCount));
}
