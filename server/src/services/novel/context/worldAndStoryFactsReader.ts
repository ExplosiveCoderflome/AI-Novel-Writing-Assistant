import { createHash } from "node:crypto";
import type {
  NovelContextReadResult,
  NovelContextSourceRef,
  StoryFactsQuery,
  StoryFactsSnapshot,
  WorldFactsQuery,
  WorldFactsSnapshot,
} from "@ai-novel/shared/types/novel/contextReader";
import { parseBookGoalJson } from "@ai-novel/shared/types/director/bookGoal";
import { prisma } from "../../../db/prisma";
import { normalizeWorldStructuredData } from "../../world/worldStructure";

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
      novelWorld: {
        select: {
          id: true,
          title: true,
          coverSummary: true,
          structuredDataJson: true,
          updatedAt: true,
        },
      },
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
          structureJson: true,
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

  const goalForbidden: string[] = [];
  const structuredGoal = parseBookGoalJson(novel.bookGoalJson);
  const avoidItem = structuredGoal?.items.find(
    (item) => item.key === "avoid" && item.source === "author_locked" && item.value.trim().length > 0,
  );
  if (avoidItem) {
    goalForbidden.push(...splitNonEmptyLines(avoidItem.value));
  }
  if (novel.bookGoalJson) {
    try {
      const parsed = JSON.parse(novel.bookGoalJson) as {
        forbiddenDirections?: unknown[];
        forbiddenRules?: unknown[];
        mustAvoid?: unknown[];
      };
      for (const raw of [
        ...(Array.isArray(parsed.forbiddenDirections) ? parsed.forbiddenDirections : []),
        ...(Array.isArray(parsed.forbiddenRules) ? parsed.forbiddenRules : []),
        ...(Array.isArray(parsed.mustAvoid) ? parsed.mustAvoid : []),
      ]) {
        if (typeof raw === "string" && raw.trim()) {
          goalForbidden.push(raw.trim());
        }
      }
    } catch {
      // Malformed JSON ignored safely
    }
  }

  const novelWorld = novel.novelWorld;
  const libraryWorld = novel.world;
  const sources: NovelContextSourceRef[] = [];
  const missingReasons: string[] = [];

  let worldId: string | null = null;
  let worldName: string | null = null;
  let worldType: string | null = null;
  let geography: string | null = null;
  let factions: string | null = null;
  let powerSystem: string | null = null;
  const rules: string[] = [];
  const worldTaboos: string[] = [];

  let hasNovelWorldStructuredContent = false;

  if (novelWorld) {
    worldId = novelWorld.id;
    worldName = novelWorld.title?.trim() || null;
    sources.push({
      table: "NovelWorld",
      id: novelWorld.id,
      version: novelWorld.updatedAt.toISOString(),
      authority: "author_confirmed",
    });
    if (novelWorld.structuredDataJson?.trim()) {
      try {
        const structured = normalizeWorldStructuredData(JSON.parse(novelWorld.structuredDataJson));
        worldType = structured.profile.identity?.trim() || structured.profile.tone?.trim() || null;
        if (structured.rules.summary?.trim()) {
          rules.push(...splitNonEmptyLines(structured.rules.summary));
        }
        for (const axiom of structured.rules.axioms ?? []) {
          const text = [axiom.name, axiom.summary, axiom.boundary].filter((v) => v && v.trim()).join("：");
          if (text) rules.push(text);
        }
        for (const taboo of structured.rules.taboo ?? []) {
          if (taboo?.trim()) worldTaboos.push(taboo.trim());
        }
        for (const cons of structured.rules.sharedConsequences ?? []) {
          if (cons?.trim()) rules.push(cons.trim());
        }
        const locSummaries = (structured.locations ?? [])
          .map((loc) => [loc.name, loc.summary].filter((v) => v && v.trim()).join("："))
          .filter(Boolean);
        geography = locSummaries.length > 0 ? locSummaries.join("；") : null;
        const forceSummaries = (structured.forces ?? [])
          .map((f) => [f.name, f.summary].filter((v) => v && v.trim()).join("："))
          .filter(Boolean);
        factions = forceSummaries.length > 0 ? forceSummaries.join("；") : null;
        powerSystem = structured.rules.summary?.trim() || null;
        hasNovelWorldStructuredContent = Boolean(
          worldType || geography || factions || powerSystem || rules.length > 0 || worldTaboos.length > 0,
        );
      } catch {
        hasNovelWorldStructuredContent = false;
      }
    }
    if (!hasNovelWorldStructuredContent && novelWorld.coverSummary?.trim()) {
      rules.push(...splitNonEmptyLines(novelWorld.coverSummary));
    }
  }

  if (libraryWorld && (!novelWorld || !hasNovelWorldStructuredContent)) {
    worldId ??= libraryWorld.id;
    worldName ||= libraryWorld.name;
    worldType ??= libraryWorld.worldType ?? null;
    geography ??= libraryWorld.geography ?? null;
    factions ??= libraryWorld.factions ?? null;
    powerSystem ??= libraryWorld.magicSystem ?? null;
    sources.push({
      table: "World",
      id: libraryWorld.id,
      version: libraryWorld.updatedAt.toISOString(),
      authority: "author_confirmed",
    });
    rules.push(
      ...splitNonEmptyLines(libraryWorld.axioms),
      ...splitNonEmptyLines(libraryWorld.magicSystem),
    );
    if (libraryWorld.structureJson?.trim()) {
      try {
        const structured = normalizeWorldStructuredData(JSON.parse(libraryWorld.structureJson));
        for (const axiom of structured.rules.axioms ?? []) {
          const text = [axiom.name, axiom.summary, axiom.boundary].filter((v) => v && v.trim()).join("：");
          if (text) rules.push(text);
        }
        for (const taboo of structured.rules.taboo ?? []) {
          if (taboo?.trim()) worldTaboos.push(taboo.trim());
        }
      } catch {
        // Fallback to flat fields already extracted
      }
    }
  }

  if (novelWorld && !worldName) {
    worldName = "本书世界";
  }

  if (!novelWorld && !libraryWorld) {
    missingReasons.push("当前作品未绑定独立世界观记录（NovelWorld / World）");
  }

  const dedupedRules = Array.from(new Set(rules));
  const forbiddenDirections = Array.from(new Set([...goalForbidden, ...worldTaboos]));
  const combinedConstraintText = [...dedupedRules, ...forbiddenDirections].join(" ");
  const hasSupernaturalProhibition = /(禁止|严禁|无|不出现).{0,6}(超自然|玄幻|灵异|修仙|魔法|异能)/.test(combinedConstraintText);

  const data: WorldFactsSnapshot = {
    worldId,
    name: worldName,
    worldType,
    geography,
    factions,
    powerSystem,
    rules: dedupedRules,
    forbiddenDirections,
    hasSupernaturalProhibition,
  };

  const hasWorld = Boolean(novelWorld || libraryWorld);
  const hasMeaningfulWorldFacts = Boolean(
    worldType || geography || factions || powerSystem || dedupedRules.length > 0 || worldTaboos.length > 0,
  );
  if (hasWorld && !hasMeaningfulWorldFacts) {
    missingReasons.push("已绑定世界观记录但尚未补充有效规则或设定详情");
  }
  return {
    novelId: query.novelId,
    domain: "world_facts",
    version: computeVersionHash({ sources, data }),
    effectiveScope: { asOfChapter: null, perspective: "world" },
    completeness: hasWorld && hasMeaningfulWorldFacts
      ? "complete"
      : (hasWorld || forbiddenDirections.length > 0)
        ? "partial"
        : "missing",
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
