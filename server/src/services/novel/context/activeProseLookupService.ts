import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  ProseEvidenceExcerpt,
  StoryReadScope,
} from "@ai-novel/shared/types/novel/storyReadScope";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  activeProseLookupPrompt,
  type ActiveProseLookupOutput,
} from "../../../prompting/prompts/novel/context/activeProseLookup.prompts";
import { lookupScopedProseEvidence } from "./proseEvidenceLookup";

const HARD_MAX_ACTIVE_LOOKUP_ROUNDS = 2;
const HARD_MAX_QUERIES_PER_ROUND = 3;

export interface ActiveProseLookupMissRecord {
  round: number;
  query: string;
  targetEntityOrClue: string;
  reason: string;
  status: "no_prose_match_in_scope";
}

export interface ActiveProseLookupHitRecord {
  round: number;
  query: string;
  targetEntityOrClue: string;
  reason: string;
  excerpt: ProseEvidenceExcerpt;
}

export interface BoundedActiveProseLookupResult {
  roundsExecuted: number;
  maxRoundsCap: number;
  requestsIssued: number;
  hits: ActiveProseLookupHitRecord[];
  misses: ActiveProseLookupMissRecord[];
  deliveredExcerpts: ProseEvidenceExcerpt[];
  budgetCapTokens: number;
  budgetUsedTokens: number;
  scopeCutoffChapter: number;
  branchId: string | null;
  perspective: StoryReadScope["perspective"];
  blockedFutureExcerptsCount: number;
  stoppedReason: "model_satisfied" | "max_rounds_reached" | "budget_exhausted" | "model_error";
  error?: string;
}

/**
 * Isolated bounded active prose lookup (Stage 4.2.3).
 *
 * Safeguards:
 * - Model explicitly requests lookup targets + reasons via registered `novel.context.active_prose_lookup@v1`.
 * - System enforces strict chapter cutoff (`boundary: "before"`), branch isolation, perspective boundary,
 *   round cap (<= 2), query cap (<= 3 per round), and token budget cap.
 * - Unmatched queries are recorded honestly in `misses`; never fabricates or infers prose quotes.
 */
export async function runBoundedActiveProseLookup(input: {
  scope: StoryReadScope;
  chapterTitle: string;
  chapterObjective: string;
  knownParticipantNames?: ReadonlyArray<string>;
  existingExcerptSummaries?: ReadonlyArray<string>;
  maxRounds?: number;
  maxQueriesPerRound?: number;
  maxTokenBudget?: number;
  provider?: LLMProvider;
  model?: string;
  runModelCall?: <T>(fn: () => Promise<T>) => Promise<T>;
}): Promise<BoundedActiveProseLookupResult> {
  const maxRoundsCap = Math.max(1, Math.min(input.maxRounds ?? 1, HARD_MAX_ACTIVE_LOOKUP_ROUNDS));
  const maxQueriesPerRound = Math.max(1, Math.min(input.maxQueriesPerRound ?? 3, HARD_MAX_QUERIES_PER_ROUND));
  const budgetCapTokens = Math.max(200, Math.min(input.maxTokenBudget ?? 1200, 4000));
  const cutoffOrder = typeof input.scope.asOfChapter === "number" ? input.scope.asOfChapter : 0;

  const hits: ActiveProseLookupHitRecord[] = [];
  const misses: ActiveProseLookupMissRecord[] = [];
  const deliveredExcerpts: ProseEvidenceExcerpt[] = [];
  const seenExcerptKeys = new Set<string>();
  const existingSummaries = [...(input.existingExcerptSummaries ?? [])];
  let roundsExecuted = 0;
  let requestsIssued = 0;
  let budgetUsedTokens = 0;
  let blockedFutureExcerptsCount = 0;
  let stoppedReason: BoundedActiveProseLookupResult["stoppedReason"] = "max_rounds_reached";
  let errorMessage: string | undefined;

  for (let round = 1; round <= maxRoundsCap; round += 1) {
    const remainingBudget = budgetCapTokens - budgetUsedTokens;
    if (remainingBudget < 120) {
      stoppedReason = "budget_exhausted";
      break;
    }

    let decision: ActiveProseLookupOutput;
    try {
      const invoke = () => runStructuredPrompt({
        asset: activeProseLookupPrompt,
        promptInput: {
          chapterOrder: cutoffOrder,
          chapterTitle: input.chapterTitle,
          chapterObjective: input.chapterObjective,
          knownParticipantNames: [...(input.knownParticipantNames ?? [])],
          existingExcerptSummaries: existingSummaries.slice(0, 8),
          maxRequests: maxQueriesPerRound,
        },
        options: {
          novelId: input.scope.novelId,
          chapterId: input.scope.chapterId ?? undefined,
          provider: input.provider,
          model: input.model,
          temperature: 0.2,
          stage: "active_prose_lookup",
        },
      });
      const response = input.runModelCall ? await input.runModelCall(invoke) : await invoke();
      decision = response.output;
      roundsExecuted += 1;
    } catch (err) {
      stoppedReason = "model_error";
      errorMessage = err instanceof Error ? err.message : String(err);
      break;
    }

    const boundedRequests = (decision.requests ?? []).slice(0, maxQueriesPerRound);
    if (!decision.needsLookup || boundedRequests.length === 0) {
      stoppedReason = "model_satisfied";
      break;
    }

    requestsIssued += boundedRequests.length;
    const lookupResult = await lookupScopedProseEvidence({
      scope: {
        ...input.scope,
        boundary: "before",
      },
      recentFullChapterCount: 0,
      distantSceneQueries: boundedRequests.map((r) => r.query),
      maxTokenBudget: remainingBudget,
      includeHardWorldRules: false,
    });

    const distantExcerpts = lookupResult.excerpts.filter((ex) => {
      if (ex.mode !== "distant_excerpt") return false;
      if (cutoffOrder > 0 && ex.chapterOrder >= cutoffOrder) {
        blockedFutureExcerptsCount += 1;
        return false;
      }
      return true;
    });

    for (const req of boundedRequests) {
      const matched = distantExcerpts.filter((ex) => ex.matchedQuery === req.query || ex.text.includes(req.query));
      if (matched.length === 0) {
        // Strictly record misses; never fabricate or substitute inferred quotes.
        misses.push({
          round,
          query: req.query,
          targetEntityOrClue: req.targetEntityOrClue,
          reason: req.reason,
          status: "no_prose_match_in_scope",
        });
        continue;
      }
      for (const ex of matched) {
        const key = `${ex.chapterId}:${ex.startOffset}:${ex.endOffset}:${ex.sourceContentHash}`;
        if (seenExcerptKeys.has(key)) continue;
        seenExcerptKeys.add(key);
        hits.push({
          round,
          query: req.query,
          targetEntityOrClue: req.targetEntityOrClue,
          reason: req.reason,
          excerpt: ex,
        });
        deliveredExcerpts.push(ex);
        budgetUsedTokens += ex.estimatedTokens;
        existingSummaries.push(`第 ${ex.chapterOrder} 章《${ex.chapterTitle}》[${req.query}]：${ex.text.slice(0, 80)}`);
      }
    }
  }

  return {
    roundsExecuted,
    maxRoundsCap,
    requestsIssued,
    hits,
    misses,
    deliveredExcerpts,
    budgetCapTokens,
    budgetUsedTokens,
    scopeCutoffChapter: cutoffOrder,
    branchId: input.scope.branchId ?? null,
    perspective: input.scope.perspective,
    blockedFutureExcerptsCount,
    stoppedReason,
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}
