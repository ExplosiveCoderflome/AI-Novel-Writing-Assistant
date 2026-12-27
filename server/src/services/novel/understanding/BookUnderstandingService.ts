import type {
  CharacterAliasHistory,
  ConfirmedBookUnderstanding,
  EpistemicFactDefinition,
  EpistemicKnowledgeUpdate,
  EpistemicPerspectiveView,
  ScopedEpistemicFactView,
} from "@ai-novel/shared/types/novel/bookUnderstanding";
import type { StoryPerspective, StoryReadBoundary } from "@ai-novel/shared/types/novel/storyReadScope";
import { prisma } from "../../../db/prisma";
import {
  collectCreativeIntentForbiddenRules,
  novelContextReader,
  resolveEffectiveMaxChapterOrder,
} from "../context";

/**
 * Resolves the character display name valid at a given chapter order so character
 * renames never break historical continuity or leak future real names into early chapters.
 */
export function resolveCharacterNameAsOfChapter(
  aliasHistory: CharacterAliasHistory,
  effectiveMaxChapterOrder: number,
): string {
  const matched = aliasHistory.historicalNames
    .filter((entry) => (
      entry.fromChapter <= effectiveMaxChapterOrder
      && (entry.toChapter == null || effectiveMaxChapterOrder <= entry.toChapter)
    ))
    .sort((a, b) => b.fromChapter - a.fromChapter)[0];
  return matched ? matched.name : aliasHistory.canonicalName;
}

function selectLatestUpdateForTarget(
  updates: EpistemicKnowledgeUpdate[],
  target: {
    perspective: StoryPerspective;
    characterId?: string;
    effectiveMaxChapterOrder: number;
  },
): EpistemicKnowledgeUpdate | null {
  const eligible = updates
    .filter((u) => {
      if (u.effectiveChapter > target.effectiveMaxChapterOrder) return false;
      if (u.perspective !== target.perspective) return false;
      if (target.perspective === "character") {
        return Boolean(target.characterId) && u.characterId === target.characterId;
      }
      return true;
    })
    .sort((a, b) => b.effectiveChapter - a.effectiveChapter);
  return eligible[0] ?? null;
}

/**
 * Projects a multi-perspective epistemic matrix strictly for the requested perspective
 * and chapter cutoff (D2).
 *
 * Guarantees:
 * - Author sees full motivation + truth.
 * - World sees established world truth (up to cutoff), never author meta-motivation.
 * - Character sees ONLY their own knowledge/misconception updates up to cutoff;
 *   other characters' secrets and unrevealed truths are strictly blocked.
 * - Reader sees ONLY reader-perspective updates up to cutoff (clues & reveals),
 *   never unrevealed author/world/character secrets.
 */
export function resolveEpistemicPerspectiveView(input: {
  novelId: string;
  asOfChapter: number;
  boundary: StoryReadBoundary;
  perspective: StoryPerspective;
  characterId?: string;
  facts: EpistemicFactDefinition[];
  aliasHistories?: CharacterAliasHistory[];
}): EpistemicPerspectiveView {
  const effectiveMaxChapterOrder = resolveEffectiveMaxChapterOrder({
    novelId: input.novelId,
    asOfChapter: input.asOfChapter,
    boundary: input.boundary,
    perspective: input.perspective,
    characterId: input.characterId,
  });

  const aliasResolvedNames: Record<string, string> = {};
  for (const history of input.aliasHistories ?? []) {
    aliasResolvedNames[history.characterId] = resolveCharacterNameAsOfChapter(history, effectiveMaxChapterOrder);
  }

  const visibleFacts: ScopedEpistemicFactView[] = [];
  const blockedSecretFactIds: string[] = [];

  for (const fact of input.facts) {
    if (input.perspective === "author") {
      visibleFacts.push({
        factId: fact.factId,
        subject: fact.subject,
        status: "knows_truth",
        visibleSummary: fact.authorMotivation
          ? `${fact.worldTruthSummary}（作者动机：${fact.authorMotivation}）`
          : fact.worldTruthSummary,
        evidenceOrigin: "confirmed_archive",
        sourceChapterOrder: fact.establishedAtChapter,
      });
      continue;
    }

    if (input.perspective === "world") {
      if (fact.establishedAtChapter <= effectiveMaxChapterOrder) {
        visibleFacts.push({
          factId: fact.factId,
          subject: fact.subject,
          status: "knows_truth",
          visibleSummary: fact.worldTruthSummary,
          evidenceOrigin: "confirmed_archive",
          sourceChapterOrder: fact.establishedAtChapter,
        });
      } else {
        blockedSecretFactIds.push(fact.factId);
      }
      continue;
    }

    // Character or Reader perspective: strictly driven by explicit scoped updates <= cutoff
    const latest = selectLatestUpdateForTarget(fact.updates, {
      perspective: input.perspective,
      characterId: input.characterId,
      effectiveMaxChapterOrder,
    });
    if (!latest) {
      blockedSecretFactIds.push(fact.factId);
      continue;
    }
    visibleFacts.push({
      factId: fact.factId,
      subject: fact.subject,
      status: latest.status,
      visibleSummary: latest.beliefSummary,
      evidenceOrigin: latest.evidenceOrigin,
      sourceChapterOrder: latest.sourceChapterOrder ?? latest.effectiveChapter,
      sourceQuote: latest.sourceQuote,
    });
  }

  return {
    novelId: input.novelId,
    asOfChapter: input.asOfChapter,
    boundary: input.boundary,
    effectiveMaxChapterOrder,
    perspective: input.perspective,
    characterId: input.characterId,
    characterDisplayName: input.characterId ? aliasResolvedNames[input.characterId] : undefined,
    visibleFacts,
    blockedSecretFactIds,
    aliasResolvedNames,
  };
}

/**
 * Reads the author-confirmed book understanding summary built on top of F2's
 * read-only `NovelContextReader` (D2).
 */
export async function readConfirmedBookUnderstanding(
  novelId: string,
): Promise<ConfirmedBookUnderstanding> {
  const [intentRes, worldRes, narrativeRes, latestWritten] = await Promise.all([
    novelContextReader.readCreativeIntent({ novelId }),
    novelContextReader.readWorldFacts({ novelId }),
    novelContextReader.readNarrativeState({ novelId }),
    prisma.chapter.findFirst({
      where: {
        novelId,
        content: { not: "" },
      },
      orderBy: { order: "desc" },
      select: { order: true },
    }),
  ]);

  const stageScopedRedLines = intentRes.data.stageScopedRedLines ?? [];
  const absoluteForbiddenRedLines = Array.from(new Set([
    ...collectCreativeIntentForbiddenRules(intentRes.data),
    ...worldRes.data.forbiddenDirections,
  ]));

  const desiredReaderExperience = [
    intentRes.data.styleTone,
    intentRes.data.readingPromise,
    intentRes.data.sellingPoint,
  ].filter((v): v is string => Boolean(v && v.trim())).join("；") || null;

  const whatAuthorWantsToExpress = [
    intentRes.data.coreConflict,
    intentRes.data.endingDirection ? `终局方向：${intentRes.data.endingDirection}` : null,
  ].filter((v): v is string => Boolean(v && v.trim())).join("；") || null;

  return {
    novelId,
    title: intentRes.data.title,
    whatAuthorWantsToExpress,
    desiredReaderExperience,
    absoluteForbiddenRedLines,
    ...(stageScopedRedLines.length > 0 ? { stageScopedRedLines } : {}),
    currentStoryPosition: {
      latestWrittenChapterOrder: latestWritten?.order ?? 0,
      openConflictCount: narrativeRes.data.openConflicts.length,
      pendingPayoffCount: narrativeRes.data.payoffs.surfaced.length + narrativeRes.data.payoffs.planned.length,
    },
    intentVersion: intentRes.version,
    provenanceSources: Array.from(new Set([
      ...intentRes.sources.map((s) => s.table),
      ...worldRes.sources.map((s) => s.table),
      ...narrativeRes.sources.map((s) => s.table),
    ])),
    missingReasons: Array.from(new Set([
      ...intentRes.missingReasons,
      ...worldRes.missingReasons,
    ])),
  };
}
