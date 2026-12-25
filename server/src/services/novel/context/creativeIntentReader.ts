import { createHash } from "node:crypto";
import type {
  CreativeIntentQuery,
  CreativeIntentSnapshot,
  NovelContextReadResult,
  NovelContextSourceRef,
  TieredCreativeConstraint,
} from "@ai-novel/shared/types/novel/contextReader";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { extractRedLineTexts } from "@ai-novel/shared/types/bookContractRedLines";
import { parseBookGoalJson } from "@ai-novel/shared/types/director/bookGoal";
import type { WritingPlatformSnapshot } from "@ai-novel/shared/types/writingPlatform";
import { prisma } from "../../../db/prisma";
import { readBookSteeringDirectives } from "../steering/bookSteeringDirectives";

function safeParseJson<T>(raw: string | null | undefined): T | null {
  if (!raw || !raw.trim()) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function dedupeStrings(items: Array<unknown>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function splitDirectiveTexts(raw: string | null | undefined): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  return raw
    .split(/\r?\n|；|;/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function computeVersionHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

export async function readCreativeIntent(
  query: CreativeIntentQuery,
): Promise<NovelContextReadResult<CreativeIntentSnapshot>> {
  const [novel, contract, macroPlan, steeringDirectives, volumes] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: query.novelId },
      select: {
        id: true,
        title: true,
        description: true,
        writingLanguage: true,
        styleTone: true,
        narrativePov: true,
        competingFeel: true,
        bookSellingPoint: true,
        first30ChapterPromise: true,
        bookGoalJson: true,
        writingPlatformSnapshotJson: true,
        updatedAt: true,
        genre: { select: { id: true, name: true, description: true } },
      },
    }),
    prisma.bookContract.findUnique({
      where: { novelId: query.novelId },
      select: {
        id: true,
        readingPromise: true,
        coreSellingPoint: true,
        protagonistFantasy: true,
        escalationLadder: true,
        relationshipMainline: true,
        absoluteRedLinesJson: true,
        updatedAt: true,
      },
    }),
    prisma.storyMacroPlan.findUnique({
      where: { novelId: query.novelId },
      select: {
        id: true,
        storyInput: true,
        constraintEngineJson: true,
        decompositionJson: true,
        updatedAt: true,
      },
    }),
    readBookSteeringDirectives(query.novelId).catch(() => []),
    typeof query.volumeOrder === "number"
      ? prisma.volumePlan.findMany({
        where: { novelId: query.novelId },
        select: { id: true, sortOrder: true, title: true, summary: true, mainPromise: true, updatedAt: true },
        orderBy: { sortOrder: "asc" },
      })
      : Promise.resolve([]),
  ]);

  const missingReasons: string[] = [];
  const sources: NovelContextSourceRef[] = [];

  if (!novel) {
    return {
      novelId: query.novelId,
      domain: "creative_intent",
      version: "missing",
      effectiveScope: { asOfChapter: query.chapterOrder ?? null, volumeOrder: query.volumeOrder ?? null, perspective: "author" },
      completeness: "missing",
      missingReasons: ["小说记录不存在"],
      sources: [],
      data: {
        title: "",
        description: null,
        writingLanguage: "zh-CN",
        genreName: null,
        genreDescription: null,
        styleTone: null,
        competingFeel: null,
        sellingPoint: null,
        first30ChapterPromise: null,
        readingPromise: null,
        coreConflict: null,
        endingDirection: null,
        narrativePov: null,
        platformLabel: null,
        forbiddenRules: [],
        steeringDirectives: [],
        volumeScopedRules: [],
        tieredConstraints: [],
        allowQuietScenes: true,
      },
    };
  }

  sources.push({
    table: "Novel",
    id: novel.id,
    version: novel.updatedAt.toISOString(),
    authority: "author_confirmed",
  });

  const structuredBookGoal = parseBookGoalJson(novel.bookGoalJson);
  const goalItemsByKey = new Map(
    (structuredBookGoal?.items ?? [])
      .filter((item) => item.value.trim().length > 0)
      .map((item) => [item.key, item.value.trim()] as const),
  );
  const legacyBookGoal = safeParseJson<{
    coreConflict?: string;
    endingDirection?: string;
    ultimateGoal?: string;
    forbiddenDirections?: unknown[];
    forbiddenRules?: unknown[];
    mustAvoid?: unknown[];
    narrativePov?: string;
    recommendationReasons?: string[];
  }>(novel.bookGoalJson);

  const platformSnapshot = safeParseJson<WritingPlatformSnapshot>(novel.writingPlatformSnapshotJson);
  const macroConstraints = safeParseJson<
    unknown[] | { constraints?: unknown[]; forbidden?: unknown[]; rules?: unknown[]; ending?: string; engine?: string }
  >(macroPlan?.constraintEngineJson);
  const macroDecomp = safeParseJson<{
    ending?: string;
    ending_flavor?: string;
    coreConflict?: string;
    core_conflict?: string;
  }>(macroPlan?.decompositionJson);

  if (contract) {
    sources.push({
      table: "BookContract",
      id: contract.id,
      version: contract.updatedAt.toISOString(),
      authority: "author_confirmed",
    });
  } else {
    missingReasons.push("尚未建立正式书稿合同（BookContract），已回退到作品基础字段");
  }

  if (macroPlan) {
    sources.push({
      table: "StoryMacroPlan",
      id: macroPlan.id,
      version: macroPlan.updatedAt.toISOString(),
      authority: "planned",
    });
  }

  const macroForbidden = Array.isArray(macroConstraints)
    ? dedupeStrings(macroConstraints)
    : dedupeStrings([
      ...(Array.isArray(macroConstraints?.constraints) ? macroConstraints.constraints : []),
      ...(Array.isArray(macroConstraints?.forbidden) ? macroConstraints.forbidden : []),
      ...(Array.isArray(macroConstraints?.rules) ? macroConstraints.rules : []),
    ]);

  const activeSteeringTexts = steeringDirectives
    .filter((d) => d.enabled)
    .map((d) => d.content);

  const parsedRedLinesRaw = safeParseJson<unknown>(contract?.absoluteRedLinesJson);
  const contractRedLines = extractRedLineTexts(parsedRedLinesRaw);
  const structuredGoalAvoid = splitDirectiveTexts(goalItemsByKey.get("avoid"));
  const forbiddenRules = dedupeStrings([
    ...contractRedLines,
    ...structuredGoalAvoid,
    ...(Array.isArray(legacyBookGoal?.forbiddenDirections) ? legacyBookGoal.forbiddenDirections : []),
    ...(Array.isArray(legacyBookGoal?.forbiddenRules) ? legacyBookGoal.forbiddenRules : []),
    ...(Array.isArray(legacyBookGoal?.mustAvoid) ? legacyBookGoal.mustAvoid : []),
    ...macroForbidden,
  ]);

  // Volume-scoped constraints apply ONLY to the requested volume, never locking whole-book goal.
  const matchedVolume = typeof query.volumeOrder === "number"
    ? volumes.find((v) => v.sortOrder === query.volumeOrder)
    : undefined;
  const volumeScopedRules = matchedVolume
    ? dedupeStrings([matchedVolume.mainPromise, matchedVolume.summary])
    : [];

  const structuredEndingParts = [
    goalItemsByKey.get("protagonist_end_state"),
    goalItemsByKey.get("final_emotion"),
  ].filter((v): v is string => Boolean(v));
  const structuredEnding = structuredEndingParts.length > 0
    ? structuredEndingParts.join("；")
    : (structuredBookGoal?.authorStatement?.trim() || null);

  const endingDirection = (
    structuredEnding
    ?? legacyBookGoal?.endingDirection
    ?? legacyBookGoal?.ultimateGoal
    ?? (Array.isArray(macroConstraints) ? null : macroConstraints?.ending)
    ?? macroDecomp?.ending_flavor
    ?? macroDecomp?.ending
    ?? null
  )?.trim() || null;

  const coreConflict = (
    goalItemsByKey.get("final_conflict")
    ?? legacyBookGoal?.coreConflict
    ?? macroDecomp?.core_conflict
    ?? macroDecomp?.coreConflict
    ?? null
  )?.trim() || null;
  const sellingPoint = (contract?.coreSellingPoint ?? novel.bookSellingPoint ?? null)?.trim() || null;
  const readingPromise = (contract?.readingPromise ?? novel.first30ChapterPromise ?? null)?.trim() || null;

  const tieredConstraints: TieredCreativeConstraint[] = [
    ...forbiddenRules.map((text, idx) => ({
      id: `hard_forbidden_${idx + 1}`,
      tier: "hard" as const,
      source: "creative_intent",
      text,
      scope: "book" as const,
    })),
    ...activeSteeringTexts.map((text, idx) => ({
      id: `hard_steering_${idx + 1}`,
      tier: "hard" as const,
      source: "book_steering_directive",
      text,
      scope: "book" as const,
    })),
    ...(endingDirection ? [{
      id: "mission_ending_direction",
      tier: "mission" as const,
      source: "book_goal",
      text: `全书终局方向：${endingDirection}`,
      scope: "book" as const,
    }] : []),
    ...volumeScopedRules.map((text, idx) => ({
      id: `mission_volume_${query.volumeOrder}_${idx + 1}`,
      tier: "mission" as const,
      source: "volume_plan",
      text,
      scope: "volume" as const,
    })),
    ...(novel.styleTone?.trim() ? [{
      id: "optional_style_tone",
      tier: "optional" as const,
      source: "novel_style_tone",
      text: novel.styleTone.trim(),
      scope: "book" as const,
    }] : []),
  ];

  const data: CreativeIntentSnapshot = {
    title: novel.title,
    description: novel.description ?? null,
    writingLanguage: normalizeWritingLanguage(novel.writingLanguage),
    genreName: novel.genre?.name ?? null,
    genreDescription: novel.genre?.description ?? null,
    styleTone: novel.styleTone ?? null,
    competingFeel: novel.competingFeel ?? null,
    sellingPoint,
    first30ChapterPromise: novel.first30ChapterPromise ?? null,
    readingPromise,
    coreConflict,
    endingDirection,
    narrativePov: novel.narrativePov ?? legacyBookGoal?.narrativePov ?? null,
    platformLabel: platformSnapshot?.label ?? null,
    forbiddenRules,
    steeringDirectives: activeSteeringTexts,
    volumeScopedRules,
    tieredConstraints,
    allowQuietScenes: true,
  };

  const completeness = !sellingPoint && !readingPromise && !endingDirection && forbiddenRules.length === 0
    ? "partial"
    : missingReasons.length > 0
      ? "partial"
      : "complete";

  return {
    novelId: query.novelId,
    domain: "creative_intent",
    version: computeVersionHash({ sources, data }),
    effectiveScope: {
      asOfChapter: query.chapterOrder ?? null,
      volumeOrder: query.volumeOrder ?? null,
      perspective: "author",
    },
    completeness,
    missingReasons,
    sources,
    data,
  };
}
