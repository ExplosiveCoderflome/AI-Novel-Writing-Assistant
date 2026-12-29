import { createHash } from "node:crypto";
import type { UiMessage } from "@ai-novel/shared/types/api";
import type {
  NovelContextReadResult,
  NovelContextSourceRef,
  StoryFactsQuery,
  StoryFactsSnapshot,
  StoryResourceRecord,
  WorldFactsQuery,
  WorldFactsSnapshot,
  WorldProhibitionEntry,
} from "@ai-novel/shared/types/novel/contextReader";
import { parseBookGoalJson } from "@ai-novel/shared/types/director/bookGoal";
import { prisma } from "../../../db/prisma";
import { normalizeWorldStructuredData } from "../../world/worldStructure";
import {
  groupAdjustmentsByCharacter,
  resolveHistoricalCharacterName,
} from "./characterHistoricalHelpers";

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

function mapEventTypeToStatus(eventType: string, fallback: string): string {
  switch (eventType) {
    case "introduced":
    case "acquired":
    case "recovered":
    case "used":
      return "available";
    case "revealed":
      return "available";
    case "transferred":
      return "transferred";
    case "lost":
      return "lost";
    case "consumed":
      return "consumed";
    case "damaged":
      return "damaged";
    case "destroyed":
      return "destroyed";
    case "stale_marked":
      return "stale";
    default:
      return fallback;
  }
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
      missingReasonUiMessages: [{ key: "serviceErrors:bookNotFound" }],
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
        structuredProhibitions: [],
      },
    };
  }

  const structuredProhibitions: WorldProhibitionEntry[] = [];
  const pushProhibition = (source: WorldProhibitionEntry["source"], raw: string | null | undefined) => {
    const text = (raw ?? "").trim();
    if (!text) return;
    if (structuredProhibitions.some((item) => item.source === source && item.text === text)) return;
    structuredProhibitions.push({ source, text });
  };

  const goalForbidden: string[] = [];
  const structuredGoal = parseBookGoalJson(novel.bookGoalJson);
  const avoidItem = structuredGoal?.items.find(
    (item) => item.key === "avoid" && item.source === "author_locked" && item.value.trim().length > 0,
  );
  if (avoidItem) {
    for (const line of splitNonEmptyLines(avoidItem.value)) {
      goalForbidden.push(line);
      pushProhibition("book_goal", line);
    }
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
          pushProhibition("book_goal", raw.trim());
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
  const missingReasonUiMessages: UiMessage[] = [];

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
        const rawParsed = JSON.parse(novelWorld.structuredDataJson) as Record<string, unknown>;
        const structured = normalizeWorldStructuredData(rawParsed);
        const bindingSupport = rawParsed?.bindingSupport as { forbiddenCombinations?: unknown[] } | undefined;
        worldType = structured.profile.identity?.trim() || structured.profile.tone?.trim() || null;
        if (structured.rules.summary?.trim()) {
          rules.push(...splitNonEmptyLines(structured.rules.summary));
        }
        for (const axiom of structured.rules.axioms ?? []) {
          const text = [axiom.name, axiom.summary, axiom.boundary].filter((v) => v && v.trim()).join("：");
          if (text) rules.push(text);
        }
        for (const taboo of structured.rules.taboo ?? []) {
          if (taboo?.trim()) {
            worldTaboos.push(taboo.trim());
            pushProhibition("world_taboo", taboo.trim());
          }
        }
        for (const combo of Array.isArray(bindingSupport?.forbiddenCombinations) ? bindingSupport.forbiddenCombinations : []) {
          if (typeof combo === "string" && combo.trim()) {
            worldTaboos.push(combo.trim());
            pushProhibition("world_forbidden_combination", combo.trim());
          }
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
        const rawParsed = JSON.parse(libraryWorld.structureJson) as Record<string, unknown>;
        const structured = normalizeWorldStructuredData(rawParsed);
        const bindingSupport = rawParsed?.bindingSupport as { forbiddenCombinations?: unknown[] } | undefined;
        for (const axiom of structured.rules.axioms ?? []) {
          const text = [axiom.name, axiom.summary, axiom.boundary].filter((v) => v && v.trim()).join("：");
          if (text) rules.push(text);
        }
        for (const taboo of structured.rules.taboo ?? []) {
          if (taboo?.trim()) {
            worldTaboos.push(taboo.trim());
            pushProhibition("world_taboo", taboo.trim());
          }
        }
        for (const combo of Array.isArray(bindingSupport?.forbiddenCombinations) ? bindingSupport.forbiddenCombinations : []) {
          if (typeof combo === "string" && combo.trim()) {
            worldTaboos.push(combo.trim());
            pushProhibition("world_forbidden_combination", combo.trim());
          }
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
    missingReasonUiMessages.push({ key: "serviceErrors:understandingMissingWorld" });
  }

  const dedupedRules = Array.from(new Set(rules));
  const forbiddenDirections = Array.from(new Set([...goalForbidden, ...worldTaboos]));

  const data: WorldFactsSnapshot = {
    worldId,
    name: worldName,
    worldType,
    geography,
    factions,
    powerSystem,
    rules: dedupedRules,
    forbiddenDirections,
    structuredProhibitions,
  };

  const hasWorld = Boolean(novelWorld || libraryWorld);
  const hasMeaningfulWorldFacts = Boolean(
    worldType || geography || factions || powerSystem || dedupedRules.length > 0 || worldTaboos.length > 0,
  );
  if (hasWorld && !hasMeaningfulWorldFacts) {
    missingReasons.push("已绑定世界观记录但尚未补充有效规则或设定详情");
    missingReasonUiMessages.push({ key: "serviceErrors:understandingMissingWorldDetails" });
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
    ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
    sources,
    data,
  };
}

export async function readStoryFacts(
  query: StoryFactsQuery,
): Promise<NovelContextReadResult<StoryFactsSnapshot>> {
  const cutoff = typeof query.asOfChapter === "number" ? query.asOfChapter : null;
  const chapterOrderFilter = cutoff !== null ? { lte: cutoff } : undefined;

  const [factEntries, consistencyFacts, summaries, resources, timelineEvents, adjustmentRows] = await Promise.all([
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
      where: { novelId: query.novelId },
      include: {
        holderCharacter: { select: { id: true, name: true } },
        introducedChapter: { select: { order: true } },
        lastTouchedChapter: { select: { order: true } },
        events: {
          include: {
            chapter: { select: { order: true } },
            toHolderCharacter: { select: { id: true, name: true } },
            fromHolderCharacter: { select: { id: true, name: true } },
            actorCharacter: { select: { id: true, name: true } },
          },
          orderBy: [{ chapterOrder: "asc" }, { createdAt: "asc" }],
        },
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
    cutoff !== null && typeof prisma.characterForwardAdjustment?.findMany === "function"
      ? prisma.characterForwardAdjustment.findMany({ where: { novelId: query.novelId } })
      : Promise.resolve([]),
  ]);

  const adjustmentsByChar = groupAdjustmentsByCharacter(adjustmentRows);
  const resolveHolderName = (char: { id: string; name: string } | null | undefined): string | null => {
    if (!char) return null;
    if (cutoff === null) return char.name;
    return resolveHistoricalCharacterName({
      characterId: char.id,
      canonicalName: char.name,
      cutoff,
      adjustmentsByChar,
    });
  };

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

  const missingReasons: string[] = [];
  const missingReasonUiMessages: UiMessage[] = [];
  const resourceItems: StoryResourceRecord[] = [];

  for (const item of resources) {
    const rawEvents = Array.isArray(item.events) ? item.events : [];
    const getEventOrder = (ev: (typeof rawEvents)[number]) => ev.chapter?.order ?? ev.chapterOrder ?? null;
    const sortedEvents = rawEvents
      .slice()
      .sort((a, b) => (getEventOrder(a) ?? Number.MAX_SAFE_INTEGER) - (getEventOrder(b) ?? Number.MAX_SAFE_INTEGER));

    const firstEventOrder = sortedEvents.length > 0 ? getEventOrder(sortedEvents[0]!) : null;
    const lastEventOrder = sortedEvents.length > 0 ? getEventOrder(sortedEvents[sortedEvents.length - 1]!) : null;
    const introducedOrder = item.introducedChapter?.order ?? item.introducedChapterOrder ?? firstEventOrder;
    const lastTouchedOrder = item.lastTouchedChapter?.order ?? item.lastTouchedChapterOrder ?? lastEventOrder;

    if (cutoff === null) {
      resourceItems.push({
        id: item.id,
        name: item.name,
        status: item.status,
        holderName: item.holderCharacter?.name ?? item.holderCharacterName ?? null,
        summary: item.summary,
        introducedChapterOrder: introducedOrder,
        lastTouchedChapterOrder: lastTouchedOrder,
        historicalGap: false,
        mutatedAfterCutoff: false,
        historicalStateSource: "live",
      });
      continue;
    }

    const eventsUpToCutoff = sortedEvents.filter((ev) => {
      const order = getEventOrder(ev);
      return order !== null && order <= cutoff;
    });
    const eventsAfterCutoff = sortedEvents.filter((ev) => {
      const order = getEventOrder(ev);
      return order !== null && order > cutoff;
    });

    // Exclude resources introduced strictly after cutoff
    if (introducedOrder !== null && introducedOrder > cutoff) {
      continue;
    }
    if (introducedOrder === null && eventsUpToCutoff.length === 0 && lastTouchedOrder !== null && lastTouchedOrder > cutoff) {
      continue;
    }

    const mutatedAfterCutoff = (lastTouchedOrder !== null && lastTouchedOrder > cutoff) || eventsAfterCutoff.length > 0;
    if (!mutatedAfterCutoff) {
      resourceItems.push({
        id: item.id,
        name: item.name,
        status: item.status,
        holderName: resolveHolderName(item.holderCharacter) ?? item.holderCharacterName ?? null,
        summary: item.summary,
        introducedChapterOrder: introducedOrder,
        lastTouchedChapterOrder: lastTouchedOrder,
        historicalGap: false,
        mutatedAfterCutoff: false,
        historicalStateSource: "unchanged_since_cutoff",
      });
      continue;
    }

    // Mutated after cutoff: NEVER return live future holder/status/summary!
    if (eventsUpToCutoff.length > 0) {
      let reconstructedStatus = "available";
      let reconstructedHolder: { id: string; name: string } | null = null;
      let lastSummary = "";
      let lastOrder: number | null = introducedOrder;

      for (const ev of eventsUpToCutoff) {
        reconstructedStatus = mapEventTypeToStatus(ev.eventType, reconstructedStatus);
        if (ev.toHolderCharacter) {
          reconstructedHolder = ev.toHolderCharacter;
        } else if (ev.eventType === "lost" || ev.eventType === "consumed" || ev.eventType === "destroyed") {
          reconstructedHolder = null;
        } else if (!reconstructedHolder && ev.actorCharacter) {
          reconstructedHolder = ev.actorCharacter;
        }
        if (ev.summary?.trim()) {
          lastSummary = ev.summary.trim();
        }
        const evOrder = getEventOrder(ev);
        if (evOrder !== null) {
          lastOrder = evOrder;
        }
      }

      if (!reconstructedHolder && eventsAfterCutoff[0]?.fromHolderCharacter) {
        reconstructedHolder = eventsAfterCutoff[0].fromHolderCharacter;
      }

      resourceItems.push({
        id: item.id,
        name: item.name,
        status: reconstructedStatus,
        holderName: resolveHolderName(reconstructedHolder),
        summary: lastSummary,
        introducedChapterOrder: introducedOrder,
        lastTouchedChapterOrder: lastOrder,
        historicalGap: false,
        mutatedAfterCutoff: true,
        historicalStateSource: "reconstructed_from_events",
      });
      continue;
    }

    // No event log <= cutoff to reconstruct pre-mutation state: mark explicit historical gap.
    const inferredPriorHolder = eventsAfterCutoff[0]?.fromHolderCharacter ?? null;
    const gapReason = `资源「${item.name}」在第 ${cutoff} 章后发生变更，缺少截止章前的历史事件记录，已拒绝使用当前归属或状态冒充历史`;
    const gapUiMessage: UiMessage = {
      key: "serviceErrors:historicalResourceStateMissing",
      params: { name: item.name, chapterOrder: cutoff },
    };
    missingReasons.push(gapReason);
    missingReasonUiMessages.push(gapUiMessage);
    resourceItems.push({
      id: item.id,
      name: item.name,
      status: "historical_unknown",
      holderName: resolveHolderName(inferredPriorHolder),
      summary: "",
      introducedChapterOrder: introducedOrder,
      lastTouchedChapterOrder: introducedOrder,
      historicalGap: true,
      mutatedAfterCutoff: true,
      historicalStateSource: "historical_gap",
      historicalGapReason: gapReason,
      historicalGapUiMessage: gapUiMessage,
    });
  }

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
    ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
    sources,
    data,
  };
}
