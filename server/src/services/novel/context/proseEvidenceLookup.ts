import type {
  ProseEvidenceExcerpt,
  ProseEvidenceLookupQuery,
  ProseEvidenceLookupResult,
} from "@ai-novel/shared/types/novel/storyReadScope";
import { readScopedStoryState } from "./storyStateReader";

function estimateTokens(text: string): number {
  if (!text) return 0;
  // Conservative mixed Chinese/English token estimator (~1.3 chars/token for CJK + ~4 chars/token for ASCII)
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 0x2e80) cjk += 1;
    else other += 1;
  }
  return Math.max(1, Math.ceil(cjk * 0.85 + other / 3.8));
}

function clipTextToTokenBudget(text: string, maxTokens: number): {
  text: string;
  truncated: boolean;
  truncationReason?: string;
} {
  if (estimateTokens(text) <= maxTokens) {
    return { text, truncated: false };
  }
  const approxChars = Math.max(80, Math.floor(maxTokens * 1.15));
  return {
    text: text.slice(0, approxChars),
    truncated: true,
    truncationReason: `超出单段原文预算（上限约 ${maxTokens} tokens），按字符边界安全截断`,
  };
}

function findSceneWindowAroundMatch(
  content: string,
  term: string,
  radiusChars = 260,
): { startOffset: number; endOffset: number; text: string } | null {
  const index = content.indexOf(term);
  if (index < 0) {
    return null;
  }
  const startOffset = Math.max(0, index - radiusChars);
  const endOffset = Math.min(content.length, index + term.length + radiusChars);
  return {
    startOffset,
    endOffset,
    text: content.slice(startOffset, endOffset),
  };
}

/**
 * Prose-first scoped evidence lookup (F4).
 *
 * 1. Always pre-filters chapters via `readScopedStoryState(query.scope)` BEFORE searching,
 *    guaranteeing zero future spoilers, zero branch leakage, and revision-hash verification.
 * 2. Includes recent chapters as full prose (within token budget) to preserve tone,
 *    subtext, and intentional ambiguity lost in summaries.
 * 3. For distant earlier chapters (e.g., reading Ch 7 while writing Ch 80), extracts
 *    exact offset-anchored scene excerpts matching `distantSceneQueries`.
 * 4. Optionally attaches confirmed structural hard world rules (strictly omitted for `reader`).
 */
export async function lookupScopedProseEvidence(
  query: ProseEvidenceLookupQuery,
  options?: Parameters<typeof readScopedStoryState>[1],
): Promise<ProseEvidenceLookupResult> {
  const state = await readScopedStoryState(query.scope, options);
  const maxBudget = Math.max(256, query.maxTokenBudget ?? 6000);
  const recentCount = Math.max(0, query.recentFullChapterCount ?? 2);
  const queries = (query.distantSceneQueries ?? [])
    .map((q) => q.trim())
    .filter((q) => q.length > 0);

  const missingReasons = [...state.missingReasons];
  const excerpts: ProseEvidenceExcerpt[] = [];
  let usedTokens = 0;

  const chapters = state.proseChapters;
  const recentChapters = recentCount > 0 ? chapters.slice(-recentCount) : [];
  const recentOrders = new Set(recentChapters.map((ch) => ch.chapterOrder));
  const distantChapters = chapters.filter((ch) => !recentOrders.has(ch.chapterOrder));

  // 1. Recent full chapters (newest first so most immediate prose always wins budget)
  const recentResults: ProseEvidenceExcerpt[] = [];
  for (let i = recentChapters.length - 1; i >= 0; i -= 1) {
    const ch = recentChapters[i];
    const remaining = maxBudget - usedTokens;
    if (remaining < 80) {
      missingReasons.push(`原文预算已用尽，跳过近期第 ${ch.chapterOrder} 章全量原文`);
      continue;
    }
    const clipped = clipTextToTokenBudget(ch.content, remaining);
    const est = estimateTokens(clipped.text);
    usedTokens += est;
    recentResults.unshift({
      chapterId: ch.chapterId,
      chapterOrder: ch.chapterOrder,
      chapterTitle: ch.title,
      mode: "recent_full",
      startOffset: 0,
      endOffset: clipped.text.length,
      text: clipped.text,
      sourceContentHash: ch.contentHash,
      truncated: clipped.truncated,
      truncationReason: clipped.truncationReason,
      estimatedTokens: est,
    });
  }

  // 2. Distant chapter targeted scene lookup (e.g., Ch 7 evidence when writing Ch 80)
  const distantResults: ProseEvidenceExcerpt[] = [];
  const unmatchedQueries: string[] = [];
  for (const term of queries) {
    let matchedAny = false;
    for (const ch of distantChapters) {
      const hit = findSceneWindowAroundMatch(ch.content, term);
      if (!hit) continue;
      matchedAny = true;
      const remaining = maxBudget - usedTokens;
      if (remaining < 60) {
        missingReasons.push(`原文预算不足，未能附带第 ${ch.chapterOrder} 章关于“${term}”的远期原文`);
        break;
      }
      const clipped = clipTextToTokenBudget(hit.text, remaining);
      const est = estimateTokens(clipped.text);
      usedTokens += est;
      distantResults.push({
        chapterId: ch.chapterId,
        chapterOrder: ch.chapterOrder,
        chapterTitle: ch.title,
        mode: "distant_excerpt",
        matchedQuery: term,
        startOffset: hit.startOffset,
        endOffset: hit.startOffset + clipped.text.length,
        text: clipped.text,
        sourceContentHash: ch.contentHash,
        truncated: clipped.truncated || hit.startOffset > 0 || hit.endOffset < ch.content.length,
        truncationReason: clipped.truncationReason ?? "按命中线索前后窗口节选远期场景原文",
        estimatedTokens: est,
      });
    }
    if (!matchedAny) {
      unmatchedQueries.push(term);
    }
  }

  if (unmatchedQueries.length > 0) {
    missingReasons.push(`截止范围内远期正文未检索到以下线索原文（不虚构补全）：${unmatchedQueries.join("、")}`);
  }

  excerpts.push(...distantResults, ...recentResults);

  const confirmedHardWorldRules = query.includeHardWorldRules !== false && query.scope.perspective !== "reader"
    ? Array.from(new Set([
      ...(state.worldFacts?.rules ?? []),
      ...(state.worldFacts?.forbiddenDirections ?? []),
    ]))
    : [];

  return {
    scope: query.scope,
    effectiveMaxChapterOrder: state.effectiveMaxChapterOrder,
    completeness: missingReasons.length === 0 ? "complete" : excerpts.length > 0 ? "partial" : "incomplete",
    missingReasons,
    totalEstimatedTokens: usedTokens,
    excerpts,
    confirmedHardWorldRules,
    blockedCategories: state.blockedCategories,
  };
}
