import type { UiMessage } from "@ai-novel/shared/types/api";
import type {
  BookGoalAffectedChapterPreview,
  BookGoalAffectedPayoffPreview,
  BookGoalChangedField,
  BookGoalChangeImpactPreview,
  BookUnderstandingDomainAdoption,
  CharacterAliasHistory,
  ConfirmedBookUnderstanding,
  EpistemicFactDefinition,
  EpistemicKnowledgeUpdate,
  EpistemicPerspectiveView,
  ScopedEpistemicFactView,
} from "@ai-novel/shared/types/novel/bookUnderstanding";
import type { StoryPerspective, StoryReadBoundary } from "@ai-novel/shared/types/novel/storyReadScope";
import { parseBookGoalJson } from "@ai-novel/shared/types/director/bookGoal";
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

function dedupeUiMessages(messages: UiMessage[]): UiMessage[] {
  const seen = new Set<string>();
  const result: UiMessage[] = [];
  for (const msg of messages) {
    const key = `${msg.key}:${JSON.stringify(msg.params ?? {})}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(msg);
  }
  return result;
}

/**
 * Reads the author-confirmed book understanding summary built on top of F2's
 * read-only `NovelContextReader` (D2), including per-domain adoption details and
 * structured `UiMessage` missing reasons for bilingual display.
 */
export async function readConfirmedBookUnderstanding(
  novelId: string,
  options?: { asOfChapter?: number | null },
): Promise<ConfirmedBookUnderstanding> {
  const asOfChapter = typeof options?.asOfChapter === "number" && Number.isFinite(options.asOfChapter) && options.asOfChapter >= 1
    ? Math.floor(options.asOfChapter)
    : null;

  const [intentRes, worldRes, narrativeRes, latestWritten] = await Promise.all([
    novelContextReader.readCreativeIntent({
      novelId,
      ...(asOfChapter !== null ? { chapterOrder: asOfChapter } : {}),
    }),
    novelContextReader.readWorldFacts({ novelId }),
    novelContextReader.readNarrativeState({
      novelId,
      ...(asOfChapter !== null ? { asOfChapter } : {}),
    }),
    prisma.chapter.findFirst({
      where: {
        novelId,
        content: { not: "" },
        ...(asOfChapter !== null ? { order: { lte: asOfChapter } } : {}),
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

  const adoptedDomains: BookUnderstandingDomainAdoption[] = [
    {
      domain: "creative_intent",
      completeness: intentRes.completeness,
      asOfChapter,
      adoptedSummary: whatAuthorWantsToExpress ?? desiredReaderExperience,
      sourceTables: Array.from(new Set(intentRes.sources.map((s) => s.table))),
      missingReasons: intentRes.missingReasons,
      ...(intentRes.missingReasonUiMessages?.length ? { missingReasonUiMessages: intentRes.missingReasonUiMessages } : {}),
    },
    {
      domain: "world_facts",
      completeness: worldRes.completeness,
      asOfChapter: null,
      adoptedSummary: worldRes.data.name ?? worldRes.data.worldType ?? null,
      sourceTables: Array.from(new Set(worldRes.sources.map((s) => s.table))),
      missingReasons: worldRes.missingReasons,
      ...(worldRes.missingReasonUiMessages?.length ? { missingReasonUiMessages: worldRes.missingReasonUiMessages } : {}),
    },
    {
      domain: "narrative_state",
      completeness: narrativeRes.completeness,
      asOfChapter,
      adoptedSummary: `open:${narrativeRes.data.openConflicts.length} payoff:${narrativeRes.data.payoffs.surfaced.length + narrativeRes.data.payoffs.planned.length}`,
      sourceTables: Array.from(new Set(narrativeRes.sources.map((s) => s.table))),
      missingReasons: narrativeRes.missingReasons,
      ...(narrativeRes.missingReasonUiMessages?.length ? { missingReasonUiMessages: narrativeRes.missingReasonUiMessages } : {}),
    },
  ];

  const missingReasonUiMessages = dedupeUiMessages([
    ...(intentRes.missingReasonUiMessages ?? []),
    ...(worldRes.missingReasonUiMessages ?? []),
    ...(narrativeRes.missingReasonUiMessages ?? []),
  ]);

  return {
    novelId,
    title: intentRes.data.title,
    asOfChapter,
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
      ...narrativeRes.missingReasons,
    ])),
    ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
    adoptedDomains,
  };
}

function normalizeNullableText(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Book-goal forbidden directions only. World taboos and stage-scoped red lines
 * are outside this preview's edit surface and must not be compared as if they
 * were the same list as `nextForbiddenDirections`.
 */
function collectBookGoalForbiddenDirections(raw: string | null | undefined): string[] {
  const items: string[] = [];
  const structured = parseBookGoalJson(raw);
  const avoidItem = structured?.items.find(
    (item) => item.key === "avoid" && item.source === "author_locked" && item.value.trim().length > 0,
  );
  if (avoidItem) {
    for (const line of avoidItem.value.split(/[\n；;]/).map((part) => part.trim()).filter(Boolean)) {
      items.push(line);
    }
  }
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        forbiddenDirections?: unknown[];
        forbiddenRules?: unknown[];
        mustAvoid?: unknown[];
      };
      for (const rawItem of [
        ...(Array.isArray(parsed.forbiddenDirections) ? parsed.forbiddenDirections : []),
        ...(Array.isArray(parsed.forbiddenRules) ? parsed.forbiddenRules : []),
        ...(Array.isArray(parsed.mustAvoid) ? parsed.mustAvoid : []),
      ]) {
        if (typeof rawItem === "string" && rawItem.trim()) {
          items.push(rawItem.trim());
        }
      }
    } catch {
      // Malformed book-goal JSON contributes no comparable forbidden list.
    }
  }
  return Array.from(new Set(items));
}

/**
 * Strictly read-only preview showing how proposed book-goal changes would affect
 * already written chapters and active payoffs (D2). Never mutates any database row.
 */
export async function previewBookGoalChangeImpact(input: {
  novelId: string;
  nextEndingDirection?: string | null;
  nextCoreConflict?: string | null;
  nextForbiddenDirections?: string[];
  nextStyleTone?: string | null;
}): Promise<BookGoalChangeImpactPreview> {
  const [intentRes, novelRow, writtenChapters, payoffs, openConflictCount] = await Promise.all([
    novelContextReader.readCreativeIntent({ novelId: input.novelId }),
    prisma.novel.findUnique({
      where: { id: input.novelId },
      select: { bookGoalJson: true },
    }),
    prisma.chapter.findMany({
      where: { novelId: input.novelId, content: { not: "" } },
      orderBy: { order: "asc" },
      select: {
        id: true,
        order: true,
        title: true,
        content: true,
        chapterSummary: { select: { summary: true } },
      },
    }),
    typeof prisma.payoffLedgerItem?.findMany === "function"
      ? prisma.payoffLedgerItem.findMany({
        where: {
          novelId: input.novelId,
          currentStatus: { not: "paid_off" },
        },
        include: { setupChapter: { select: { order: true } } },
        orderBy: { updatedAt: "desc" },
        take: 40,
      })
      : Promise.resolve([]),
    typeof prisma.openConflict?.count === "function"
      ? prisma.openConflict.count({ where: { novelId: input.novelId, status: "open" } })
      : Promise.resolve(0),
  ]);

  const currentEnding = normalizeNullableText(intentRes.data.endingDirection);
  const currentConflict = normalizeNullableText(intentRes.data.coreConflict);
  const currentStyleTone = normalizeNullableText(intentRes.data.styleTone);
  const currentForbidden = collectBookGoalForbiddenDirections(novelRow?.bookGoalJson);

  const changedFields: BookGoalChangedField[] = [];
  if (input.nextEndingDirection !== undefined) {
    const nextVal = normalizeNullableText(input.nextEndingDirection);
    if (nextVal !== currentEnding) {
      changedFields.push({ field: "endingDirection", before: currentEnding, after: nextVal });
    }
  }
  if (input.nextCoreConflict !== undefined) {
    const nextVal = normalizeNullableText(input.nextCoreConflict);
    if (nextVal !== currentConflict) {
      changedFields.push({ field: "coreConflict", before: currentConflict, after: nextVal });
    }
  }
  if (input.nextStyleTone !== undefined) {
    const nextVal = normalizeNullableText(input.nextStyleTone);
    if (nextVal !== currentStyleTone) {
      changedFields.push({ field: "styleTone", before: currentStyleTone, after: nextVal });
    }
  }

  let addedForbiddenTerms: string[] = [];
  if (input.nextForbiddenDirections !== undefined) {
    const nextList = Array.from(new Set(input.nextForbiddenDirections.map((v) => v.trim()).filter(Boolean)));
    const currentSet = new Set(currentForbidden);
    addedForbiddenTerms = nextList.filter((term) => !currentSet.has(term));
    const removedAny = currentForbidden.some((term) => !nextList.includes(term));
    if (addedForbiddenTerms.length > 0 || removedAny) {
      changedFields.push({
        field: "forbiddenDirections",
        before: currentForbidden.join("；") || null,
        after: nextList.join("；") || null,
      });
    }
  }

  const nonEmptyWritten = writtenChapters.filter((ch) => Boolean(ch.content?.trim()));
  const latestWrittenChapterOrder = nonEmptyWritten.at(-1)?.order ?? 0;
  const affectedWrittenChapters: BookGoalAffectedChapterPreview[] = [];
  const hasGoalOrStyleShift = changedFields.some((f) => (
    f.field === "endingDirection" || f.field === "coreConflict" || f.field === "styleTone"
  ));

  for (const ch of nonEmptyWritten) {
    const haystack = `${ch.content ?? ""}\n${ch.chapterSummary?.summary ?? ""}`;
    const matchedForbidden = addedForbiddenTerms.filter((term) => term.length >= 2 && haystack.includes(term));
    if (matchedForbidden.length > 0) {
      affectedWrittenChapters.push({
        chapterId: ch.id,
        chapterOrder: ch.order,
        chapterTitle: ch.title,
        impactKind: "new_forbidden_violation_candidate",
        matchedTerms: matchedForbidden,
        reason: `第 ${ch.order} 章已写正文包含新增禁区词：${matchedForbidden.join("、")}，建议人工复核`,
        reasonUiMessage: {
          key: "serviceErrors:understandingGoalChangeChapterForbidden",
          params: { chapterOrder: ch.order, terms: matchedForbidden.join(", ") },
        },
        authorDecisionRequired: true,
      });
      continue;
    }
    if (hasGoalOrStyleShift) {
      affectedWrittenChapters.push({
        chapterId: ch.id,
        chapterOrder: ch.order,
        chapterTitle: ch.title,
        impactKind: "goal_alignment_review",
        matchedTerms: [],
        reason: `第 ${ch.order} 章写于目标变更前，建议核对是否与新目标保持一致`,
        reasonUiMessage: {
          key: "serviceErrors:understandingGoalChangeChapterReview",
          params: { chapterOrder: ch.order },
        },
        authorDecisionRequired: true,
      });
    }
  }

  const affectedPayoffs: BookGoalAffectedPayoffPreview[] = [];
  if (changedFields.some((f) => f.field === "endingDirection" || f.field === "coreConflict")) {
    for (const p of payoffs) {
      const setupOrder = p.setupChapter?.order ?? p.firstSeenChapterOrder ?? null;
      affectedPayoffs.push({
        id: p.id,
        title: p.title,
        setupChapterOrder: setupOrder,
        reason: `未回收伏笔「${p.title}」可能需要对齐新的终局或核心冲突`,
        reasonUiMessage: {
          key: "serviceErrors:understandingGoalChangePayoffReview",
          params: { title: p.title },
        },
      });
    }
  }

  const affectedWrittenChapterCount = affectedWrittenChapters.length;
  const affectedChapterSampleLimit = 10;
  const affectedWrittenChaptersTruncated = affectedWrittenChapterCount > affectedChapterSampleLimit;
  const sampledAffectedWrittenChapters = affectedWrittenChapters.slice(0, affectedChapterSampleLimit);

  const impactSummary = changedFields.length === 0
    ? "未检测到全书目标或禁区变化，无需复核已写章节。"
    : affectedWrittenChaptersTruncated
      ? `检测到 ${changedFields.length} 项变更，已扫描 ${nonEmptyWritten.length} 章已写正文，标记 ${affectedWrittenChapterCount} 章待复核（列表仅展示前 ${sampledAffectedWrittenChapters.length} 章）、${affectedPayoffs.length} 条未回收伏笔待对齐。`
      : `检测到 ${changedFields.length} 项变更，已扫描 ${nonEmptyWritten.length} 章已写正文，标记 ${affectedWrittenChapterCount} 章待复核、${affectedPayoffs.length} 条未回收伏笔待对齐。`;
  const impactSummaryUiMessage: UiMessage = changedFields.length === 0
    ? { key: "serviceErrors:understandingGoalChangeNoChanges" }
    : affectedWrittenChaptersTruncated
      ? {
        key: "serviceErrors:understandingGoalChangeSummaryTruncated",
        params: {
          changedCount: changedFields.length,
          writtenCount: nonEmptyWritten.length,
          affectedChapterCount: affectedWrittenChapterCount,
          sampleCount: sampledAffectedWrittenChapters.length,
          affectedPayoffCount: affectedPayoffs.length,
        },
      }
      : {
        key: "serviceErrors:understandingGoalChangeSummary",
        params: {
          changedCount: changedFields.length,
          writtenCount: nonEmptyWritten.length,
          affectedChapterCount: affectedWrittenChapterCount,
          affectedPayoffCount: affectedPayoffs.length,
        },
      };

  return {
    novelId: input.novelId,
    changedFields,
    writtenChapterCount: nonEmptyWritten.length,
    latestWrittenChapterOrder,
    affectedWrittenChapters: sampledAffectedWrittenChapters,
    affectedWrittenChapterCount,
    affectedWrittenChaptersTruncated,
    affectedPayoffs,
    openConflictCount,
    impactSummary,
    impactSummaryUiMessage,
    notes: ["本次影响预览为严格只读计算，不会自动修改任何已写正文或全书目标。"],
    noteUiMessages: [{ key: "serviceErrors:understandingGoalChangeReadOnlyNote" }],
  };
}
