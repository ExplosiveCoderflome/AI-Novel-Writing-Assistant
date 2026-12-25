import { createHash } from "node:crypto";
import type {
  CharacterKnowledgeQuery,
  CharacterKnowledgeSnapshot,
  NarrativeStateQuery,
  NarrativeStateSnapshot,
  NovelContextReadResult,
  NovelContextSourceRef,
} from "@ai-novel/shared/types/novel/contextReader";
import { prisma } from "../../../db/prisma";

function computeVersionHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

function parseStringArray(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
  } catch {
    return [];
  }
}

/**
 * Reads character knowledge strictly bounded by `asOfChapter` and scoped to the
 * requested character when `characterId` is given, isolating other characters'
 * private secrets and future chapter events.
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
        where: cutoff !== null ? { OR: [{ sourceChapter: { order: { lte: cutoff } } }, { sourceChapterId: null }] } : undefined,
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
  if (characters.length === 0) {
    missingReasons.push(scopedId ? `未找到角色 ${scopedId}` : "当前作品尚未登记角色");
  }

  const entries = characters.map((char) => {
    const knownEvents = char.timelines.map((t) => ({
      chapterOrder: t.chapterOrder ?? 0,
      summary: `${t.title}：${t.content}`,
    }));
    const mindBeliefs = char.mindSnapshots.map((m) => ({
      chapterOrder: m.sourceChapter?.order ?? 0,
      summary: [m.currentInterpretation, m.privateIntent, m.emotionalStance].filter(Boolean).join(" | "),
    }));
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
    completeness: characters.length > 0 ? "complete" : "missing",
    missingReasons,
    sources,
    data,
  };
}

export async function readNarrativeState(
  query: NarrativeStateQuery,
): Promise<NovelContextReadResult<NarrativeStateSnapshot>> {
  const cutoff = typeof query.asOfChapter === "number" ? query.asOfChapter : null;

  const [openConflicts, payoffItems, timelineHooks, qualityDebts] = await Promise.all([
    prisma.openConflict.findMany({
      where: {
        novelId: query.novelId,
        status: "open",
        ...(cutoff !== null ? { OR: [{ chapter: { order: { lte: cutoff } } }, { chapterId: null }] } : {}),
      },
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
    prisma.payoffLedgerItem.findMany({
      where: { novelId: query.novelId },
      include: {
        setupChapter: { select: { order: true } },
        payoffChapter: { select: { order: true } },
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

  const payoffs: NarrativeStateSnapshot["payoffs"] = {
    planned: [],
    surfaced: [],
    paidOff: [],
    overdue: [],
  };

  for (const item of payoffItems) {
    const setupOrder = item.setupChapter?.order ?? null;
    const payoffOrder = item.payoffChapter?.order ?? null;
    if (cutoff !== null && setupOrder !== null && setupOrder > cutoff) {
      continue;
    }
    if (item.currentStatus === "paid_off") {
      payoffs.paidOff.push({ id: item.id, title: item.title, ledgerKey: item.ledgerKey, payoffChapterOrder: payoffOrder });
    } else if (item.currentStatus === "overdue") {
      payoffs.overdue.push({ id: item.id, title: item.title, ledgerKey: item.ledgerKey, setupChapterOrder: setupOrder });
    } else if (item.currentStatus === "hinted" || item.currentStatus === "pending_payoff") {
      payoffs.surfaced.push({ id: item.id, title: item.title, ledgerKey: item.ledgerKey, setupChapterOrder: setupOrder });
    } else {
      payoffs.planned.push({ id: item.id, title: item.title, ledgerKey: item.ledgerKey, setupChapterOrder: setupOrder });
    }
  }

  const missingReasons: string[] = [];
  if (openConflicts.length === 0 && payoffItems.length === 0 && timelineHooks.length === 0) {
    missingReasons.push("当前作品尚无已登记的开放冲突、伏笔账本或时间线钩子（旧书可缺省）");
  }

  const sources: NovelContextSourceRef[] = [
    ...openConflicts.slice(0, 15).map((c) => ({ table: "OpenConflict", id: c.id, authority: "prose_occurred" as const })),
    ...payoffItems.slice(0, 15).map((p) => ({
      table: "PayoffLedgerItem",
      id: p.id,
      authority: p.currentStatus === "paid_off" ? ("prose_occurred" as const) : ("planned" as const),
    })),
  ];

  const data: NarrativeStateSnapshot = {
    asOfChapter: cutoff,
    openConflicts: openConflicts.map((c) => ({
      id: c.id,
      title: c.title,
      summary: c.summary,
      severity: c.severity,
      status: c.status,
    })),
    payoffs,
    timelineHooks: timelineHooks.map((h) => ({
      id: h.id,
      summary: `${h.title}：${h.description}`,
      status: h.status,
      introducedChapterOrder: h.createdInChapterIndex,
    })),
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
    sources,
    data,
  };
}
