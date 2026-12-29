import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  ProseEvidenceExcerpt,
  ProseEvidenceLookupQuery,
  ProseEvidenceLookupResult,
} from "@ai-novel/shared/types/novel/storyReadScope";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { proseQueryExpandPrompt } from "../../../prompting/prompts/novel/context/historicalContext.prompts";
import {
  computeProseHash,
  MAINLINE_BRANCH_ID,
  readScopedStoryState,
  resolveEffectiveMaxChapterOrder,
} from "./storyStateReader";
import { readWorldFacts } from "./worldAndStoryFactsReader";

const DISTANT_CHAPTER_BATCH_SIZE = 20;

type ChapterMetaRow = { id: string; order: number; title: string };

function hasWrittenProse(content: string | null | undefined): boolean {
  return typeof content === "string" && content.trim().length > 0;
}

async function collectWrittenChapterMeta(
  novelId: string,
  metaRows: ChapterMetaRow[],
): Promise<ChapterMetaRow[]> {
  const written: ChapterMetaRow[] = [];
  for (let end = metaRows.length; end > 0; end -= DISTANT_CHAPTER_BATCH_SIZE) {
    const start = Math.max(0, end - DISTANT_CHAPTER_BATCH_SIZE);
    const batch = metaRows.slice(start, end);
    const rows = await prisma.chapter.findMany({
      where: { novelId, id: { in: batch.map((row) => row.id) } },
      select: { id: true, content: true },
    });
    const contentById = new Map(rows.map((row) => [row.id, row.content]));
    const batchWritten: ChapterMetaRow[] = [];
    for (const row of batch) {
      if (hasWrittenProse(contentById.get(row.id))) {
        batchWritten.push(row);
      }
    }
    written.unshift(...batchWritten);
  }
  return written;
}

function estimateTokens(text: string): number {
  if (!text) return 0;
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

function findAllSceneWindowsAroundMatches(
  content: string,
  term: string,
  options?: { radiusChars?: number; maxHitsPerChapter?: number },
): Array<{ startOffset: number; endOffset: number; text: string }> {
  if (!term) return [];
  const radiusChars = options?.radiusChars ?? 260;
  const maxHits = Math.max(1, Math.min(options?.maxHitsPerChapter ?? 3, 8));
  const windows: Array<{ startOffset: number; endOffset: number; text: string }> = [];

  let searchFrom = 0;
  while (searchFrom < content.length && windows.length < maxHits) {
    const index = content.indexOf(term, searchFrom);
    if (index < 0) break;
    const startOffset = Math.max(0, index - radiusChars);
    const endOffset = Math.min(content.length, index + term.length + radiusChars);
    const prev = windows[windows.length - 1];
    if (!prev || startOffset >= prev.endOffset - Math.floor(radiusChars * 0.35)) {
      windows.push({
        startOffset,
        endOffset,
        text: content.slice(startOffset, endOffset),
      });
    }
    searchFrom = index + Math.max(1, term.length);
  }
  return windows;
}

function computeBlockedCategories(perspective: ProseEvidenceLookupQuery["scope"]["perspective"]): string[] {
  const blocked = ["future_chapters"];
  if (perspective === "reader") {
    blocked.push(
      "author_intent",
      "book_contract",
      "task_sheet",
      "scene_cards",
      "world_hidden_facts",
      "character_secrets",
      "unadopted_branches",
    );
  } else if (perspective === "character") {
    blocked.push(
      "author_intent",
      "book_contract",
      "other_character_secrets",
      "unrevealed_world_truths",
      "unadopted_branches",
    );
  } else if (perspective === "world") {
    blocked.push(
      "author_intent",
      "future_outline_plans",
      "unadopted_branches",
    );
  } else {
    blocked.push("unadopted_other_branches");
  }
  return blocked;
}

async function expandClueQueries(input: {
  novelId: string;
  queries: string[];
  chapterCountInScope: number;
  provider?: string;
  model?: string;
}): Promise<string[]> {
  if (input.queries.length === 0) return [];
  try {
    const res = await runStructuredPrompt({
      asset: proseQueryExpandPrompt,
      promptInput: {
        queries: input.queries,
        chapterCountInScope: input.chapterCountInScope,
      },
      options: {
        novelId: input.novelId,
        provider: input.provider as LLMProvider | undefined,
        model: input.model,
        temperature: 0.2,
      },
    });
    const literalSet = new Set(input.queries);
    const expanded: string[] = [];
    const seen = new Set<string>();
    for (const group of res.output.expandedClues ?? []) {
      for (const candidate of group.candidates ?? []) {
        const trimmed = candidate.trim();
        if (trimmed.length < 2 || literalSet.has(trimmed) || seen.has(trimmed)) continue;
        seen.add(trimmed);
        expanded.push(trimmed);
      }
    }
    return expanded;
  } catch (error) {
    console.warn("[prose-evidence] semantic clue expansion degraded to literal search", {
      novelId: input.novelId,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

/**
 * Prose-first scoped evidence lookup (F4).
 *
 * 1. Pre-filters chapters strictly by `scope` (`asOfChapter`, `boundary`, `revisionId`, `branchId`).
 * 2. On mainline reads, fetches lightweight metadata first, loads full prose ONLY for the
 *    recent window, and scans distant chapters in bounded batches stopping once budget is exhausted.
 * 3. Extracts MULTIPLE distinct offset-anchored windows per distant chapter (no longer stops at first hit).
 * 4. Optionally expands clues via registered PromptAsset `novel.context.prose_query_expand@v1`
 *    so paraphrased scenes can be recovered without hand-coded synonym tables.
 * 5. Fetches confirmed hard world rules ONLY when requested and never for `reader` perspective.
 */
export async function lookupScopedProseEvidence(
  query: ProseEvidenceLookupQuery,
  options?: Parameters<typeof readScopedStoryState>[1],
): Promise<ProseEvidenceLookupResult> {
  const effectiveMaxChapterOrder = resolveEffectiveMaxChapterOrder(query.scope);
  const branchId = (query.scope.branchId ?? MAINLINE_BRANCH_ID).trim() || MAINLINE_BRANCH_ID;
  const maxBudget = Math.max(256, query.maxTokenBudget ?? 6000);
  const recentCount = Math.max(0, query.recentFullChapterCount ?? 2);
  const maxHitsPerChapter = Math.max(1, Math.min(query.maxMatchesPerChapter ?? 3, 8));
  const literalQueries = Array.from(new Set(
    (query.distantSceneQueries ?? []).map((q) => q.trim()).filter((q) => q.length > 0),
  ));
  const wantHardWorldRules = query.includeHardWorldRules !== false && query.scope.perspective !== "reader";

  const missingReasons: string[] = [];
  const excerpts: ProseEvidenceExcerpt[] = [];
  let usedTokens = 0;
  let blockedCategories = computeBlockedCategories(query.scope.perspective);
  let confirmedHardWorldRules: string[] = [];
  let expandedQueries: string[] = [];

  const isMainlineDbMode = !query.scope.revisionId && branchId === MAINLINE_BRANCH_ID;

  if (isMainlineDbMode) {
    // Mainline chunked loading: metadata first -> recent prose -> batched distant scan
    const metaRows = await prisma.chapter.findMany({
      where: {
        novelId: query.scope.novelId,
        order: { lte: effectiveMaxChapterOrder },
        AND: [
          { content: { not: null } },
          { content: { not: "" } },
        ],
      },
      orderBy: { order: "asc" },
      select: {
        id: true,
        order: true,
        title: true,
      },
    });
    const writtenMeta = await collectWrittenChapterMeta(query.scope.novelId, metaRows);

    if (effectiveMaxChapterOrder > 0 && writtenMeta.length === 0) {
      missingReasons.push(`截至第 ${effectiveMaxChapterOrder} 章尚无已保存正文`);
    }

    const recentMeta = recentCount > 0 ? writtenMeta.slice(-recentCount) : [];
    const recentIds = new Set(recentMeta.map((m) => m.id));
    const distantMeta = writtenMeta.filter((m) => !recentIds.has(m.id));

    // Fetch recent full prose (only those chapters)
    const recentResults: ProseEvidenceExcerpt[] = [];
    if (recentMeta.length > 0) {
      const recentRows = await prisma.chapter.findMany({
        where: {
          novelId: query.scope.novelId,
          id: { in: recentMeta.map((m) => m.id) },
        },
        orderBy: { order: "desc" },
        select: { id: true, order: true, title: true, content: true },
      });
      for (const ch of recentRows) {
        if (!ch.content?.trim()) continue;
        const remaining = maxBudget - usedTokens;
        if (remaining < 80) {
          missingReasons.push(`原文预算已用尽，跳过近期第 ${ch.order} 章全量原文`);
          continue;
        }
        const clipped = clipTextToTokenBudget(ch.content, remaining);
        const est = estimateTokens(clipped.text);
        usedTokens += est;
        recentResults.unshift({
          chapterId: ch.id,
          chapterOrder: ch.order,
          chapterTitle: ch.title,
          mode: "recent_full",
          startOffset: 0,
          endOffset: clipped.text.length,
          text: clipped.text,
          sourceContentHash: computeProseHash(ch.content),
          truncated: clipped.truncated,
          truncationReason: clipped.truncationReason,
          estimatedTokens: est,
        });
      }
    }

    if (query.enableSemanticExpansion && literalQueries.length > 0 && distantMeta.length > 0) {
      expandedQueries = await expandClueQueries({
        novelId: query.scope.novelId,
        queries: literalQueries,
        chapterCountInScope: distantMeta.length,
        provider: query.provider,
        model: query.model,
      });
    }

    const searchTerms: Array<{ term: string; source: "literal" | "semantic_expansion" }> = [
      ...literalQueries.map((term) => ({ term, source: "literal" as const })),
      ...expandedQueries.map((term) => ({ term, source: "semantic_expansion" as const })),
    ];

    const distantResults: ProseEvidenceExcerpt[] = [];
    const matchedLiteralQueries = new Set<string>();
    const seenExcerptKeys = new Set<string>();

    if (searchTerms.length > 0 && distantMeta.length > 0) {
      for (let batchStart = 0; batchStart < distantMeta.length; batchStart += DISTANT_CHAPTER_BATCH_SIZE) {
        if (maxBudget - usedTokens < 60) {
          missingReasons.push(`原文预算已用尽，停止扫描其余远期章节`);
          break;
        }
        const batchIds = distantMeta.slice(batchStart, batchStart + DISTANT_CHAPTER_BATCH_SIZE).map((m) => m.id);
        const batchRows = await prisma.chapter.findMany({
          where: {
            novelId: query.scope.novelId,
            id: { in: batchIds },
          },
          orderBy: { order: "asc" },
          select: { id: true, order: true, title: true, content: true },
        });

        for (const ch of batchRows) {
          if (!ch.content?.trim()) continue;
          const contentHash = computeProseHash(ch.content);
          for (const { term, source } of searchTerms) {
            const hits = findAllSceneWindowsAroundMatches(ch.content, term, { maxHitsPerChapter });
            if (hits.length === 0) continue;
            if (source === "literal") {
              matchedLiteralQueries.add(term);
            }
            for (const hit of hits) {
              const dedupKey = `${ch.id}:${hit.startOffset}:${hit.endOffset}`;
              if (seenExcerptKeys.has(dedupKey)) continue;
              const remaining = maxBudget - usedTokens;
              if (remaining < 60) {
                missingReasons.push(`原文预算不足，未能附带第 ${ch.order} 章关于“${term}”的远期原文`);
                break;
              }
              seenExcerptKeys.add(dedupKey);
              const clipped = clipTextToTokenBudget(hit.text, remaining);
              const est = estimateTokens(clipped.text);
              usedTokens += est;
              distantResults.push({
                chapterId: ch.id,
                chapterOrder: ch.order,
                chapterTitle: ch.title,
                mode: "distant_excerpt",
                matchedQuery: term,
                matchSource: source,
                startOffset: hit.startOffset,
                endOffset: hit.startOffset + clipped.text.length,
                text: clipped.text,
                sourceContentHash: contentHash,
                truncated: clipped.truncated || hit.startOffset > 0 || hit.endOffset < ch.content.length,
                truncationReason: clipped.truncationReason ?? "按命中线索前后窗口节选远期场景原文",
                estimatedTokens: est,
              });
            }
          }
        }
      }
    }

    const unmatchedQueries = literalQueries.filter((q) => !matchedLiteralQueries.has(q));
    if (unmatchedQueries.length > 0 && !(expandedQueries.length > 0 && distantResults.some((d) => d.matchSource === "semantic_expansion"))) {
      missingReasons.push(`截止范围内远期正文未检索到以下线索原文（不虚构补全）：${unmatchedQueries.join("、")}`);
    }

    excerpts.push(...distantResults, ...recentResults);

    if (wantHardWorldRules) {
      const worldFactsRes = await readWorldFacts({ novelId: query.scope.novelId });
      confirmedHardWorldRules = Array.from(new Set([
        ...worldFactsRes.data.rules,
        ...worldFactsRes.data.forbiddenDirections,
      ]));
    }
  } else {
    // Snapshot / branch mode: delegate strictly to readScopedStoryState
    const state = await readScopedStoryState(query.scope, options);
    missingReasons.push(...state.missingReasons);
    blockedCategories = state.blockedCategories;

    const chapters = state.proseChapters;
    const recentChapters = recentCount > 0 ? chapters.slice(-recentCount) : [];
    const recentOrders = new Set(recentChapters.map((ch) => ch.chapterOrder));
    const distantChapters = chapters.filter((ch) => !recentOrders.has(ch.chapterOrder));

    const recentResults: ProseEvidenceExcerpt[] = [];
    for (let i = recentChapters.length - 1; i >= 0; i -= 1) {
      const ch = recentChapters[i]!;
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

    if (query.enableSemanticExpansion && literalQueries.length > 0 && distantChapters.length > 0) {
      expandedQueries = await expandClueQueries({
        novelId: query.scope.novelId,
        queries: literalQueries,
        chapterCountInScope: distantChapters.length,
        provider: query.provider,
        model: query.model,
      });
    }

    const searchTerms: Array<{ term: string; source: "literal" | "semantic_expansion" }> = [
      ...literalQueries.map((term) => ({ term, source: "literal" as const })),
      ...expandedQueries.map((term) => ({ term, source: "semantic_expansion" as const })),
    ];

    const distantResults: ProseEvidenceExcerpt[] = [];
    const matchedLiteralQueries = new Set<string>();
    const seenExcerptKeys = new Set<string>();

    for (const { term, source } of searchTerms) {
      for (const ch of distantChapters) {
        const hits = findAllSceneWindowsAroundMatches(ch.content, term, { maxHitsPerChapter });
        if (hits.length === 0) continue;
        if (source === "literal") {
          matchedLiteralQueries.add(term);
        }
        for (const hit of hits) {
          const dedupKey = `${ch.chapterId}:${hit.startOffset}:${hit.endOffset}`;
          if (seenExcerptKeys.has(dedupKey)) continue;
          const remaining = maxBudget - usedTokens;
          if (remaining < 60) {
            missingReasons.push(`原文预算不足，未能附带第 ${ch.chapterOrder} 章关于“${term}”的远期原文`);
            break;
          }
          seenExcerptKeys.add(dedupKey);
          const clipped = clipTextToTokenBudget(hit.text, remaining);
          const est = estimateTokens(clipped.text);
          usedTokens += est;
          distantResults.push({
            chapterId: ch.chapterId,
            chapterOrder: ch.chapterOrder,
            chapterTitle: ch.title,
            mode: "distant_excerpt",
            matchedQuery: term,
            matchSource: source,
            startOffset: hit.startOffset,
            endOffset: hit.startOffset + clipped.text.length,
            text: clipped.text,
            sourceContentHash: ch.contentHash,
            truncated: clipped.truncated || hit.startOffset > 0 || hit.endOffset < ch.content.length,
            truncationReason: clipped.truncationReason ?? "按命中线索前后窗口节选远期场景原文",
            estimatedTokens: est,
          });
        }
      }
    }

    const unmatchedQueries = literalQueries.filter((q) => !matchedLiteralQueries.has(q));
    if (unmatchedQueries.length > 0 && !(expandedQueries.length > 0 && distantResults.some((d) => d.matchSource === "semantic_expansion"))) {
      missingReasons.push(`截止范围内远期正文未检索到以下线索原文（不虚构补全）：${unmatchedQueries.join("、")}`);
    }

    excerpts.push(...distantResults, ...recentResults);

    if (wantHardWorldRules && state.worldFacts) {
      confirmedHardWorldRules = Array.from(new Set([
        ...(state.worldFacts.rules ?? []),
        ...(state.worldFacts.forbiddenDirections ?? []),
      ]));
    }
  }

  return {
    scope: query.scope,
    effectiveMaxChapterOrder,
    completeness: missingReasons.length === 0 ? "complete" : excerpts.length > 0 ? "partial" : "incomplete",
    missingReasons,
    totalEstimatedTokens: usedTokens,
    excerpts,
    confirmedHardWorldRules,
    blockedCategories,
    ...(expandedQueries.length > 0 ? { expandedQueries } : {}),
  };
}
