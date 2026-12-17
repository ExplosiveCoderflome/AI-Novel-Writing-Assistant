import type { BookRoadmap } from "@ai-novel/shared/types/storyMacro";

export interface BookOverviewHeaderInput {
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
  locale: "zh-CN" | "en",
): string | null {
  if (totalWords == null || totalWords <= 0) return null;
  if (locale === "zh-CN") {
    if (totalWords >= 10_000) {
      const wan = totalWords / 10_000;
      const formatted = wan >= 100
        ? String(Math.round(wan))
        : (Number.isInteger(wan) ? String(wan) : wan.toFixed(1).replace(/\.0$/, ""));
      return `约 ${formatted} 万字`;
    }
    return `约 ${totalWords.toLocaleString("zh-CN")} 字`;
  }
  return `~${totalWords.toLocaleString("en-US")} words`;
}

export function formatBookHeaderSummary(
  novel: BookOverviewHeaderInput | null | undefined,
  locale: "zh-CN" | "en",
): string | null {
  if (!novel) return null;
  const parts: string[] = [];
  if (novel.genreName?.trim()) {
    parts.push(novel.genreName.trim());
  }
  const modes = [novel.primaryStoryModeName?.trim(), novel.secondaryStoryModeName?.trim()].filter(Boolean);
  if (modes.length > 0) {
    parts.push(modes.join(" / "));
  }
  if (typeof novel.estimatedChapterCount === "number" && novel.estimatedChapterCount > 0) {
    parts.push(
      locale === "en"
        ? `${novel.estimatedChapterCount.toLocaleString("en-US")} chapters`
        : `${novel.estimatedChapterCount.toLocaleString("zh-CN")} 章`,
    );
  }
  if (typeof novel.defaultChapterLength === "number" && novel.defaultChapterLength > 0) {
    parts.push(
      locale === "en"
        ? `~${novel.defaultChapterLength.toLocaleString("en-US")} words/ch`
        : `每章约 ${novel.defaultChapterLength.toLocaleString("zh-CN")} 字`,
    );
  }
  const totalWords = computeEstimatedTotalWords(novel.estimatedChapterCount, novel.defaultChapterLength);
  const formattedTotal = formatEstimatedTotalWords(totalWords, locale);
  if (formattedTotal) {
    parts.push(formattedTotal);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * Resolves the zero-based active stage index for read-only roadmap display.
 * Prefers persisted StoryMacroPlan `currentPhase` when available, otherwise maps
 * written chapter progress proportionally across roadmap stages.
 */
export function resolveCurrentRoadmapStageIndex(
  roadmap: BookRoadmap | null | undefined,
  options: {
    macroCurrentPhase?: number | null;
    writtenChapterCount: number;
    estimatedChapterCount?: number | null;
  },
): number | null {
  const stageCount = roadmap?.stages?.length ?? 0;
  if (stageCount === 0) return null;

  if (
    typeof options.macroCurrentPhase === "number"
    && Number.isInteger(options.macroCurrentPhase)
    && options.macroCurrentPhase >= 0
  ) {
    return Math.min(options.macroCurrentPhase, stageCount - 1);
  }

  if (options.writtenChapterCount <= 0) {
    return 0;
  }

  const totalTarget = typeof options.estimatedChapterCount === "number" && options.estimatedChapterCount > 0
    ? options.estimatedChapterCount
    : Math.max(options.writtenChapterCount, stageCount);
  const ratio = Math.min(0.9999, Math.max(0, options.writtenChapterCount / totalTarget));
  return Math.min(stageCount - 1, Math.floor(ratio * stageCount));
}
