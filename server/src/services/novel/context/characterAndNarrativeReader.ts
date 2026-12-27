import { createHash } from "node:crypto";
import type { UiMessage } from "@ai-novel/shared/types/api";
import type {
  CharacterKnowledgeEntry,
  CharacterKnowledgeQuery,
  CharacterKnowledgeSnapshot,
  NarrativeStateQuery,
  NarrativeStateSnapshot,
  NovelContextReadResult,
  NovelContextSourceRef,
} from "@ai-novel/shared/types/novel/contextReader";
import { prisma } from "../../../db/prisma";
import type { ChapterCharacterSnapshot } from "../characters/forwardAdjustments/fieldPolicy";
import {
  collectFutureIntroducedNames,
  groupAdjustmentsByCharacter,
  resolveHistoricalCharacterName,
  resolveHistoricalCharacterPatch,
} from "./characterHistoricalHelpers";

function computeVersionHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

function parseStringArray(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

/**
 * Reads character knowledge strictly bounded by `asOfChapter` and scoped to the
 * requested character when `characterId` is given, isolating other characters'
 * private secrets and future chapter events.
 *
 * When `asOfChapter` is provided (historical view):
 * - NEVER falls back to live mutable `Character.currentState`, `Character.currentGoal`,
 *   or `Character.outgoingCharacterRelations`.
 * - Resolves historical display names & strips future-only aliases via `CharacterForwardAdjustment`.
 * - Explicitly marks missing historical fields with `historicalGap: true` + `missingReasonUiMessages`.
 * - Excludes `CharacterMindSnapshot` rows with `sourceChapterId: null` so unanchored refreshes
 *   cannot leak future knowledge into early chapters.
 */
export async function readCharacterKnowledge(
  query: CharacterKnowledgeQuery,
): Promise<NovelContextReadResult<CharacterKnowledgeSnapshot>> {
  const cutoff = typeof query.asOfChapter === "number" ? query.asOfChapter : null;
  const scopedId = query.characterId?.trim() || null;

  const characters = await prisma.character.findMany({
    where: {
      novelId: query.novelId,
      ...(scopedId ? { id: scopedId } : {}),
    },
    include: {
      timelines: {
        where: cutoff !== null ? { chapterOrder: { lte: cutoff } } : undefined,
        orderBy: [{ chapterOrder: "asc" }, { createdAt: "asc" }],
        take: 40,
      },
      mindSnapshots: {
        // Historical queries strictly require a concrete sourceChapter <= cutoff (never sourceChapterId: null).
        where: cutoff !== null ? { sourceChapter: { order: { lte: cutoff } } } : undefined,
        include: { sourceChapter: { select: { order: true } } },
        orderBy: [{ createdAt: "asc" }],
        take: 40,
      },
      outgoingCharacterRelations: {
        include: { targetCharacter: { select: { id: true, name: true } } },
        take: 30,
      },
    },
    orderBy: { createdAt: "asc" },
    take: scopedId ? 1 : 30,
  });

  const missingReasons: string[] = [];
  const missingReasonUiMessages: UiMessage[] = [];
  if (characters.length === 0) {
    missingReasons.push(scopedId ? `未找到角色 ${scopedId}` : "当前作品尚未登记角色");
  }

  let adjustmentsByChar = new Map<string, ReturnType<typeof groupAdjustmentsByCharacter> extends Map<string, infer V> ? V : never>();
  const characterStatesByChar = new Map<string, ChapterCharacterSnapshot[]>();
  const relationStagesByChar = new Map<string, Array<{
    targetCharacterId: string;
    targetCanonicalName: string;
    stageLabel: string;
    stageSummary: string;
    chapterOrder: number;
  }>>();
  const relationStatesByChar = new Map<string, Array<{
    targetCharacterId: string;
    targetCanonicalName: string;
    summary: string | null;
    chapterOrder: number;
  }>>();

  if (cutoff !== null && characters.length > 0) {
    const charIds = characters.map((ch) => ch.id);
    const [adjustmentRows, stateRows, stageRows, relStateRows] = await Promise.all([
      typeof prisma.characterForwardAdjustment?.findMany === "function"
        ? prisma.characterForwardAdjustment.findMany({
          where: { novelId: query.novelId },
        })
        : Promise.resolve([]),
      typeof prisma.characterState?.findMany === "function"
        ? prisma.characterState.findMany({
          where: {
            characterId: { in: charIds },
            snapshot: {
              novelId: query.novelId,
              sourceChapter: { order: { lte: cutoff } },
            },
          },
          include: {
            snapshot: { select: { sourceChapter: { select: { order: true } } } },
          },
          orderBy: [{ updatedAt: "desc" }],
          take: 200,
        })
        : Promise.resolve([]),
      typeof prisma.characterRelationStage?.findMany === "function"
        ? prisma.characterRelationStage.findMany({
          where: {
            novelId: query.novelId,
            sourceCharacterId: { in: charIds },
            OR: [
              { chapterOrder: { lte: cutoff } },
              { chapter: { order: { lte: cutoff } } },
            ],
          },
          include: {
            targetCharacter: { select: { id: true, name: true } },
            chapter: { select: { order: true } },
          },
          orderBy: [{ chapterOrder: "desc" }, { createdAt: "desc" }],
          take: 200,
        })
        : Promise.resolve([]),
      typeof prisma.relationState?.findMany === "function"
        ? prisma.relationState.findMany({
          where: {
            sourceCharacterId: { in: charIds },
            snapshot: {
              novelId: query.novelId,
              sourceChapter: { order: { lte: cutoff } },
            },
          },
          include: {
            targetCharacter: { select: { id: true, name: true } },
            snapshot: { select: { sourceChapter: { select: { order: true } } } },
          },
          orderBy: [{ updatedAt: "desc" }],
          take: 200,
        })
        : Promise.resolve([]),
    ]);

    adjustmentsByChar = groupAdjustmentsByCharacter(adjustmentRows);

    for (const row of stateRows) {
      const order = row.snapshot?.sourceChapter?.order;
      if (typeof order !== "number" || order > cutoff) continue;
      const list = characterStatesByChar.get(row.characterId) ?? [];
      list.push({
        chapterOrder: order,
        createdAt: row.updatedAt ?? new Date(0),
        currentState: row.summary ?? null,
        currentGoal: row.currentGoal ?? null,
      });
      characterStatesByChar.set(row.characterId, list);
    }

    for (const stage of stageRows) {
      const order = stage.chapter?.order ?? stage.chapterOrder;
      if (typeof order !== "number" || order > cutoff) continue;
      const list = relationStagesByChar.get(stage.sourceCharacterId) ?? [];
      list.push({
        targetCharacterId: stage.targetCharacterId,
        targetCanonicalName: stage.targetCharacter.name,
        stageLabel: stage.stageLabel,
        stageSummary: stage.stageSummary,
        chapterOrder: order,
      });
      relationStagesByChar.set(stage.sourceCharacterId, list);
    }

    for (const rs of relStateRows) {
      const order = rs.snapshot?.sourceChapter?.order;
      if (typeof order !== "number" || order > cutoff) continue;
      const list = relationStatesByChar.get(rs.sourceCharacterId) ?? [];
      list.push({
        targetCharacterId: rs.targetCharacterId,
        targetCanonicalName: rs.targetCharacter.name,
        summary: rs.summary ?? null,
        chapterOrder: order,
      });
      relationStatesByChar.set(rs.sourceCharacterId, list);
    }
  }

  let anyHistoricalGap = false;

  const entries: CharacterKnowledgeEntry[] = characters.map((char) => {
    const knownEvents = char.timelines.map((t) => ({
      chapterOrder: t.chapterOrder ?? 0,
      summary: `${t.title}：${t.content}`,
    }));
    const sortedMinds = char.mindSnapshots
      .slice()
      .sort((a, b) => (a.sourceChapter?.order ?? 0) - (b.sourceChapter?.order ?? 0));
    const mindBeliefs = sortedMinds.map((m) => ({
      chapterOrder: m.sourceChapter?.order ?? 0,
      summary: [m.currentInterpretation, m.privateIntent, m.emotionalStance].filter(Boolean).join(" | "),
    }));

    if (cutoff === null) {
      const relations = char.outgoingCharacterRelations.map((r) => ({
        targetCharacterId: r.targetCharacterId,
        targetName: r.targetCharacter.name,
        relationType: r.surfaceRelation,
        summary: r.hiddenTension ?? r.dynamicLabel ?? null,
      }));
      return {
        characterId: char.id,
        name: char.name,
        aliases: parseStringArray(char.aliasesJson),
        role: char.role,
        currentState: char.currentState ?? null,
        currentGoal: char.currentGoal ?? null,
        knownEvents,
        mindBeliefs,
        relations,
        prohibitions: parseStringArray(char.prohibitionsJson),
      };
    }

    // Historical view (cutoff !== null): strictly reconstruct from <= cutoff records.
    const historicalName = resolveHistoricalCharacterName({
      characterId: char.id,
      canonicalName: char.name,
      cutoff,
      adjustmentsByChar,
    });
    const futureNames = collectFutureIntroducedNames({
      characterId: char.id,
      cutoff,
      adjustmentsByChar,
    });
    const historicalAliases = parseStringArray(char.aliasesJson).filter(
      (alias) => alias !== historicalName && !futureNames.has(alias),
    );

    const charAdjustments = adjustmentsByChar.get(char.id);
    const charSnapshots = (characterStatesByChar.get(char.id) ?? [])
      .slice()
      .sort((a, b) => b.chapterOrder - a.chapterOrder || b.createdAt.getTime() - a.createdAt.getTime());
    const forwardPatch = resolveHistoricalCharacterPatch(cutoff, charAdjustments, charSnapshots);
    const latestSnapshot = charSnapshots[0];
    const latestMind = sortedMinds.at(-1);

    const mindStateFallback = latestMind
      ? ([latestMind.currentInterpretation, latestMind.emotionalStance].filter(Boolean).join(" | ") || null)
      : null;
    const mindGoalFallback = latestMind
      ? ((latestMind.activePlan?.trim() || latestMind.privateIntent?.trim()) || null)
      : null;

    const currentState = forwardPatch.currentState !== undefined
      ? (forwardPatch.currentState ?? null)
      : (latestSnapshot?.currentState?.trim() || mindStateFallback || null);

    const currentGoal = forwardPatch.currentGoal !== undefined
      ? (forwardPatch.currentGoal ?? null)
      : (latestSnapshot?.currentGoal?.trim() || mindGoalFallback || null);

    // Build historical relations strictly from CharacterRelationStage / RelationState <= cutoff.
    const relMap = new Map<string, CharacterKnowledgeEntry["relations"][number]>();
    const stages = (relationStagesByChar.get(char.id) ?? [])
      .slice()
      .sort((a, b) => b.chapterOrder - a.chapterOrder);
    for (const stage of stages) {
      if (relMap.has(stage.targetCharacterId)) continue;
      relMap.set(stage.targetCharacterId, {
        targetCharacterId: stage.targetCharacterId,
        targetName: resolveHistoricalCharacterName({
          characterId: stage.targetCharacterId,
          canonicalName: stage.targetCanonicalName,
          cutoff,
          adjustmentsByChar,
        }),
        relationType: stage.stageLabel,
        summary: stage.stageSummary ?? null,
      });
    }
    const relStates = (relationStatesByChar.get(char.id) ?? [])
      .slice()
      .sort((a, b) => b.chapterOrder - a.chapterOrder);
    for (const rs of relStates) {
      if (relMap.has(rs.targetCharacterId)) continue;
      relMap.set(rs.targetCharacterId, {
        targetCharacterId: rs.targetCharacterId,
        targetName: resolveHistoricalCharacterName({
          characterId: rs.targetCharacterId,
          canonicalName: rs.targetCanonicalName,
          cutoff,
          adjustmentsByChar,
        }),
        relationType: "snapshot_relation",
        summary: rs.summary ?? null,
      });
    }
    const relations = Array.from(relMap.values());

    const historicalGapFields: NonNullable<CharacterKnowledgeEntry["historicalGapFields"]> = [];
    const entryGapUiMessages: UiMessage[] = [];
    if (currentState === null) {
      historicalGapFields.push("currentState");
    }
    if (currentGoal === null) {
      historicalGapFields.push("currentGoal");
    }
    if (currentState === null || currentGoal === null) {
      const msg = `第 ${cutoff} 章前缺少「${historicalName}」的历史状态/目标快照，已拒绝使用最新角色卡冒充历史`;
      missingReasons.push(msg);
      const uiMsg: UiMessage = {
        key: "serviceErrors:historicalCharacterStateMissing",
        params: { name: historicalName, chapterOrder: cutoff },
      };
      missingReasonUiMessages.push(uiMsg);
      entryGapUiMessages.push(uiMsg);
    }
    if (relations.length === 0 && char.outgoingCharacterRelations.length > 0) {
      historicalGapFields.push("relations");
      const msg = `第 ${cutoff} 章前缺少「${historicalName}」的历史关系阶段快照，已拒绝回退最新关系`;
      missingReasons.push(msg);
      const uiMsg: UiMessage = {
        key: "serviceErrors:historicalCharacterRelationsMissing",
        params: { name: historicalName, chapterOrder: cutoff },
      };
      missingReasonUiMessages.push(uiMsg);
      entryGapUiMessages.push(uiMsg);
    }

    const historicalGap = historicalGapFields.length > 0;
    if (historicalGap) {
      anyHistoricalGap = true;
    }

    return {
      characterId: char.id,
      name: historicalName,
      aliases: historicalAliases,
      role: char.role,
      currentState,
      currentGoal,
      knownEvents,
      mindBeliefs,
      relations,
      prohibitions: parseStringArray(char.prohibitionsJson),
      historicalGap,
      ...(historicalGapFields.length > 0 ? { historicalGapFields } : {}),
      ...(entryGapUiMessages.length > 0 ? { historicalGapUiMessages: entryGapUiMessages } : {}),
    };
  });

  const sources: NovelContextSourceRef[] = characters.map((char) => ({
    table: "Character",
    id: char.id,
    version: char.updatedAt.toISOString(),
    authority: "author_confirmed",
  }));

  const data: CharacterKnowledgeSnapshot = {
    asOfChapter: cutoff,
    scopedCharacterId: scopedId,
    characters: entries,
    isolatedOtherSecrets: Boolean(scopedId),
  };

  return {
    novelId: query.novelId,
    domain: "character_knowledge",
    version: computeVersionHash(data),
    effectiveScope: {
      asOfChapter: cutoff,
      characterId: scopedId,
      perspective: scopedId ? "character" : "author",
    },
    completeness: characters.length === 0 ? "missing" : anyHistoricalGap ? "partial" : "complete",
    missingReasons,
    ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
    sources,
    data,
  };
}

export async function readNarrativeState(
  query: NarrativeStateQuery,
): Promise<NovelContextReadResult<NarrativeStateSnapshot>> {
  const cutoff = typeof query.asOfChapter === "number" ? query.asOfChapter : null;

  const [conflictRows, payoffItems, timelineHooks, qualityDebts] = await Promise.all([
    prisma.openConflict.findMany({
      where: {
        novelId: query.novelId,
        ...(cutoff === null ? { status: "open" } : {}),
      },
      include: {
        chapter: { select: { order: true } },
        sourceSnapshot: { select: { sourceChapter: { select: { order: true } } } },
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
    prisma.payoffLedgerItem.findMany({
      where: { novelId: query.novelId },
      include: {
        setupChapter: { select: { order: true } },
        payoffChapter: { select: { order: true } },
        lastTouchedChapter: { select: { order: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
    prisma.timelineHook.findMany({
      where: {
        novelId: query.novelId,
        ...(cutoff !== null ? { createdInChapterIndex: { lte: cutoff } } : {}),
      },
      orderBy: { createdAt: "asc" },
      take: 50,
    }),
    prisma.directorNextQualityDebt.findMany({
      where: {
        novelId: query.novelId,
        ...(cutoff !== null ? { chapterOrder: { lte: cutoff } } : {}),
      },
      orderBy: [{ chapterOrder: "asc" }, { createdAt: "asc" }],
      take: 50,
    }),
  ]);

  const missingReasons: string[] = [];
  const missingReasonUiMessages: UiMessage[] = [];

  // Reconstruct openConflicts strictly at `cutoff` (including conflicts opened <= cutoff and resolved > cutoff).
  const openConflicts: NarrativeStateSnapshot["openConflicts"] = [];
  for (const c of conflictRows) {
    const introducedOrder = c.chapter?.order ?? c.sourceSnapshot?.sourceChapter?.order ?? null;
    const lastSeenOrder = c.lastSeenChapterOrder ?? null;
    if (cutoff === null) {
      if (c.status === "open") {
        openConflicts.push({
          id: c.id,
          title: c.title,
          summary: c.summary,
          severity: c.severity,
          status: "open",
          introducedChapterOrder: introducedOrder,
          resolvedChapterOrder: null,
        });
      }
      continue;
    }

    if (introducedOrder !== null && introducedOrder > cutoff) {
      continue;
    }
    if (introducedOrder === null) {
      if (lastSeenOrder !== null && lastSeenOrder > cutoff) continue;
      if (c.status !== "open") continue;
    }
    if (c.status === "open") {
      openConflicts.push({
        id: c.id,
        title: c.title,
        summary: c.summary,
        severity: c.severity,
        status: "open",
        introducedChapterOrder: introducedOrder,
        resolvedChapterOrder: null,
      });
    } else if (c.status === "resolved") {
      if (lastSeenOrder !== null && lastSeenOrder > cutoff) {
        openConflicts.push({
          id: c.id,
          title: c.title,
          summary: c.summary,
          severity: c.severity,
          status: "open",
          introducedChapterOrder: introducedOrder,
          resolvedChapterOrder: lastSeenOrder,
          resolvedAfterCutoff: true,
        });
      } else if (lastSeenOrder === null && introducedOrder !== null && introducedOrder <= cutoff) {
        missingReasons.push(`冲突「${c.title}」缺少解决章序，无法确定其在第 ${cutoff} 章时是否已解决`);
        missingReasonUiMessages.push({
          key: "serviceErrors:historicalConflictResolutionMissing",
          params: { title: c.title, chapterOrder: cutoff },
        });
      }
    }
  }

  const payoffs: NarrativeStateSnapshot["payoffs"] = {
    planned: [],
    surfaced: [],
    paidOff: [],
    overdue: [],
  };

  for (const item of payoffItems) {
    const setupOrder = item.setupChapter?.order ?? item.firstSeenChapterOrder ?? null;
    const payoffOrder = item.payoffChapter?.order ?? null;
    const lastTouchedOrder = item.lastTouchedChapter?.order ?? item.lastTouchedChapterOrder ?? null;

    if (cutoff !== null) {
      if (setupOrder !== null && setupOrder > cutoff) {
        continue;
      }
      if (
        setupOrder === null
        && payoffOrder !== null
        && payoffOrder > cutoff
        && (lastTouchedOrder === null || lastTouchedOrder > cutoff)
      ) {
        continue;
      }
    }

    const pushAsPending = (historicalGap = false) => {
      const target = setupOrder !== null && (cutoff === null || setupOrder <= cutoff)
        ? payoffs.surfaced
        : payoffs.planned;
      target.push({
        id: item.id,
        title: item.title,
        ledgerKey: item.ledgerKey,
        setupChapterOrder: setupOrder,
        ...(historicalGap ? { historicalGap: true } : {}),
      });
    };

    if (item.currentStatus === "paid_off") {
      if (cutoff === null || (payoffOrder !== null && payoffOrder <= cutoff)) {
        payoffs.paidOff.push({ id: item.id, title: item.title, ledgerKey: item.ledgerKey, payoffChapterOrder: payoffOrder });
      } else if (payoffOrder !== null && payoffOrder > cutoff) {
        pushAsPending(false);
      } else {
        // Paid off without a concrete payoffChapterOrder: never leak into historical paidOff!
        pushAsPending(true);
        missingReasons.push(`伏笔「${item.title}」缺少回收章序，第 ${cutoff} 章视角下暂不计入已回收`);
        missingReasonUiMessages.push({
          key: "serviceErrors:historicalPayoffChapterMissing",
          params: { title: item.title, chapterOrder: cutoff },
        });
      }
    } else if (item.currentStatus === "overdue") {
      if (cutoff !== null && item.targetEndChapterOrder !== null && cutoff <= item.targetEndChapterOrder) {
        pushAsPending(false);
      } else {
        payoffs.overdue.push({ id: item.id, title: item.title, ledgerKey: item.ledgerKey, setupChapterOrder: setupOrder });
      }
    } else if (item.currentStatus === "hinted" || item.currentStatus === "pending_payoff") {
      payoffs.surfaced.push({ id: item.id, title: item.title, ledgerKey: item.ledgerKey, setupChapterOrder: setupOrder });
    } else {
      payoffs.planned.push({ id: item.id, title: item.title, ledgerKey: item.ledgerKey, setupChapterOrder: setupOrder });
    }
  }

  if (openConflicts.length === 0 && payoffItems.length === 0 && timelineHooks.length === 0) {
    missingReasons.push("当前作品尚无已登记的开放冲突、伏笔账本或时间线钩子（旧书可缺省）");
    missingReasonUiMessages.push({ key: "serviceErrors:understandingMissingNarrativeRecords" });
  }

  const paidOffIds = new Set(payoffs.paidOff.map((p) => p.id));
  const sources: NovelContextSourceRef[] = [
    ...openConflicts.slice(0, 15).map((c) => ({ table: "OpenConflict", id: c.id, authority: "prose_occurred" as const })),
    ...payoffItems.slice(0, 15).map((p) => ({
      table: "PayoffLedgerItem",
      id: p.id,
      authority: paidOffIds.has(p.id) ? ("prose_occurred" as const) : ("planned" as const),
    })),
  ];

  const data: NarrativeStateSnapshot = {
    asOfChapter: cutoff,
    openConflicts,
    payoffs,
    timelineHooks: timelineHooks.map((h) => {
      const resolvedAfterCutoff = cutoff !== null
        && h.status === "resolved"
        && typeof h.resolvedInChapterIndex === "number"
        && h.resolvedInChapterIndex > cutoff;
      return {
        id: h.id,
        summary: `${h.title}：${h.description}`,
        status: resolvedAfterCutoff ? "open" : h.status,
        introducedChapterOrder: h.createdInChapterIndex,
      };
    }),
    qualityDebts: qualityDebts.map((d) => ({
      id: d.id,
      chapterOrder: d.chapterOrder,
      code: d.code,
      action: d.action,
    })),
  };

  return {
    novelId: query.novelId,
    domain: "narrative_state",
    version: computeVersionHash(data),
    effectiveScope: { asOfChapter: cutoff, perspective: "author" },
    completeness: missingReasons.length === 0 ? "complete" : "partial",
    missingReasons,
    ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
    sources,
    data,
  };
}
