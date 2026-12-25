import { createHash } from "node:crypto";
import type {
  NovelContextReadResult,
  NovelContextSourceRef,
  StoryFactsQuery,
  StoryFactsSnapshot,
  WorldFactsQuery,
  WorldFactsSnapshot,
} from "@ai-novel/shared/types/novel/contextReader";
import { prisma } from "../../../db/prisma";

function computeVersionHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

function splitNonEmptyLines(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .split(/\r?\n|；|;/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export async function readWorldFacts(
  query: WorldFactsQuery,
): Promise<NovelContextReadResult<WorldFactsSnapshot>> {
  const novel = await prisma.novel.findUnique({
    where: { id: query.novelId },
    select: {
      id: true,
      worldId: true,
      bookGoalJson: true,
      world: {
        select: {
          id: true,
          name: true,
          worldType: true,
          geography: true,
          factions: true,
          magicSystem: true,
          axioms: true,
          conflicts: true,
          updatedAt: true,
        },
      },
    },
  });

  if (!novel) {
    return {
      novelId: query.novelId,
      domain: "world_facts",
      version: "missing",
      effectiveScope: { asOfChapter: null, perspective: "world" },
      completeness: "missing",
      missingReasons: ["小说记录不存在"],
      sources: [],
      data: {
        worldId: null,
        name: null,
        worldType: null,
        geography: null,
        factions: null,
        powerSystem: null,
        rules: [],
        forbiddenDirections: [],
        hasSupernaturalProhibition: false,
      },
    };
  }

  let goalForbidden: string[] = [];
  if (novel.bookGoalJson) {
    try {
      const parsed = JSON.parse(novel.bookGoalJson) as { forbiddenDirections?: string[]; forbiddenRules?: string[] };
      goalForbidden = [...(parsed.forbiddenDirections ?? []), ...(parsed.forbiddenRules ?? [])]
        .map((s) => s.trim())
        .filter(Boolean);
    } catch {
      goalForbidden = [];
    }
  }

  const world = novel.world;
  const sources: NovelContextSourceRef[] = [];
  const missingReasons: string[] = [];

  if (world) {
    sources.push({
      table: "World",
      id: world.id,
      version: world.updatedAt.toISOString(),
      authority: "author_confirmed",
    });
  } else {
    missingReasons.push("当前作品未绑定独立世界观记录（World）");
  }

  const rules = [
    ...splitNonEmptyLines(world?.axioms),
    ...splitNonEmptyLines(world?.magicSystem),
  ];
  const forbiddenDirections = Array.from(new Set(goalForbidden));
  const combinedConstraintText = [...rules, ...forbiddenDirections].join(" ");
  const hasSupernaturalProhibition = /(禁止|严禁|无|不出现).{0,6}(超自然|玄幻|灵异|修仙|魔法|异能)/.test(combinedConstraintText);

  const data: WorldFactsSnapshot = {
    worldId: world?.id ?? null,
    name: world?.name ?? null,
    worldType: world?.worldType ?? null,
    geography: world?.geography ?? null,
    factions: world?.factions ?? null,
    powerSystem: world?.magicSystem ?? null,
    rules,
    forbiddenDirections,
    hasSupernaturalProhibition,
  };

  return {
    novelId: query.novelId,
    domain: "world_facts",
    version: computeVersionHash({ sources, data }),
    effectiveScope: { asOfChapter: null, perspective: "world" },
    completeness: world ? "complete" : forbiddenDirections.length > 0 ? "partial" : "missing",
    missingReasons,
    sources,
    data,
  };
}

export async function readStoryFacts(
  query: StoryFactsQuery,
): Promise<NovelContextReadResult<StoryFactsSnapshot>> {
  const cutoff = typeof query.asOfChapter === "number" ? query.asOfChapter : null;
  const chapterOrderFilter = cutoff !== null ? { lte: cutoff } : undefined;

  const [factEntries, consistencyFacts, summaries, resources, timelineEvents] = await Promise.all([
    prisma.novelFactEntry.findMany({
      where: {
        novelId: query.novelId,
        ...(chapterOrderFilter ? { chapterOrder: chapterOrderFilter } : {}),
      },
      orderBy: [{ chapterOrder: "asc" }, { createdAt: "asc" }],
      take: 100,
    }),
    prisma.consistencyFact.findMany({
      where: {
        novelId: query.novelId,
        ...(cutoff !== null ? { chapter: { order: { lte: cutoff } } } : {}),
      },
      include: { chapter: { select: { order: true } } },
      orderBy: { createdAt: "asc" },
      take: 100,
    }),
    // Only read confirmed summaries from chapters that actually have prose (never overwrite occurred summary with future plan!)
    prisma.chapterSummary.findMany({
      where: {
        novelId: query.novelId,
        chapter: {
          content: { not: "" },
          ...(chapterOrderFilter ? { order: chapterOrderFilter } : {}),
        },
      },
      include: { chapter: { select: { id: true, order: true, content: true } } },
      orderBy: { chapter: { order: "asc" } },
      take: 80,
    }),
    prisma.characterResourceLedgerItem.findMany({
      where: {
        novelId: query.novelId,
        ...(cutoff !== null
          ? {
            OR: [
              { lastTouchedChapter: { order: { lte: cutoff } } },
              { introducedChapter: { order: { lte: cutoff } } },
              { introducedChapterId: null },
            ],
          }
          : {}),
      },
      include: {
        holderCharacter: { select: { name: true } },
        lastTouchedChapter: { select: { order: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 80,
    }),
    prisma.storyTimelineEvent.findMany({
      where: {
        novelId: query.novelId,
        ...(cutoff !== null ? { chapterIndex: { lte: cutoff } } : {}),
      },
      orderBy: [{ chapterIndex: "asc" }, { eventOrder: "asc" }],
      take: 80,
    }),
  ]);

  const occurredFacts = [
    ...factEntries.map((row) => ({
      id: row.id,
      chapterOrder: row.chapterOrder,
      category: row.category,
      text: row.text,
      authority: row.source === "manual" ? ("author_confirmed" as const) : ("prose_occurred" as const),
    })),
    ...consistencyFacts.map((row) => ({
      id: row.id,
      chapterOrder: row.chapter?.order ?? null,
      category: row.category,
      text: row.content,
      authority: "prose_occurred" as const,
    })),
  ];

  const confirmedSummaries = summaries
    .filter((row) => Boolean(row.chapter?.content?.trim()))
    .map((row) => ({
      chapterId: row.chapterId,
      chapterOrder: row.chapter.order,
      summary: row.summary,
    }));

  const resourceItems = resources.map((item) => ({
    id: item.id,
    name: item.name,
    status: item.status,
    holderName: item.holderCharacter?.name ?? null,
    summary: item.summary,
    lastTouchedChapterOrder: item.lastTouchedChapter?.order ?? null,
  }));

  const events = timelineEvents.map((ev) => ({
    id: ev.id,
    chapterOrder: ev.chapterIndex ?? 0,
    summary: ev.summary,
  }));

  const sources: NovelContextSourceRef[] = [
    ...factEntries.slice(0, 20).map((r) => ({
      table: "NovelFactEntry",
      id: r.id,
      chapterOrder: r.chapterOrder,
      authority: r.source === "manual" ? ("author_confirmed" as const) : ("prose_occurred" as const),
    })),
    ...confirmedSummaries.slice(0, 20).map((s) => ({
      table: "ChapterSummary",
      id: s.chapterId,
      chapterOrder: s.chapterOrder,
      authority: "prose_occurred" as const,
    })),
  ];

  const missingReasons: string[] = [];
  if (occurredFacts.length === 0 && confirmedSummaries.length === 0) {
    missingReasons.push("截止当前章序尚无已发生事实或已定稿章节摘要");
  }

  const data: StoryFactsSnapshot = {
    asOfChapter: cutoff,
    occurredFacts,
    confirmedSummaries,
    resources: resourceItems,
    timelineEvents: events,
  };

  return {
    novelId: query.novelId,
    domain: "story_facts",
    version: computeVersionHash(data),
    effectiveScope: { asOfChapter: cutoff, perspective: "world" },
    completeness: missingReasons.length === 0 ? "complete" : "partial",
    missingReasons,
    sources,
    data,
  };
}
