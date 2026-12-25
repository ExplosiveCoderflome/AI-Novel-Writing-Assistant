import { createHash } from "node:crypto";
import type {
  CreativeIntentQuery,
  CreativeIntentSnapshot,
  NovelContextReadResult,
  NovelContextSourceRef,
  TieredCreativeConstraint,
} from "@ai-novel/shared/types/novel/contextReader";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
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

function dedupeStrings(items: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const trimmed = (item ?? "").trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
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

  const bookGoal = safeParseJson<{
    coreConflict?: string;
    endingDirection?: string;
    ultimateGoal?: string;
    forbiddenDirections?: string[];
    forbiddenRules?: string[];
    mustAvoid?: string[];
    narrativePov?: string;
    recommendationReasons?: string[];
  }>(novel.bookGoalJson);

  const platformSnapshot = safeParseJson<WritingPlatformSnapshot>(novel.writingPlatformSnapshotJson);
  const macroConstraints = safeParseJson<string[] | { forbidden?: string[]; rules?: string[]; ending?: string }>(
    macroPlan?.constraintEngineJson,
  );
  const macroDecomp = safeParseJson<{ ending?: string; coreConflict?: string }>(macroPlan?.decompositionJson);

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
    ? macroConstraints
    : dedupeStrings([...(macroConstraints?.forbidden ?? []), ...(macroConstraints?.rules ?? [])]);

  const activeSteeringTexts = steeringDirectives
    .filter((d) => d.enabled)
    .map((d) => d.content);

  const contractRedLines = safeParseJson<string[]>(contract?.absoluteRedLinesJson);
  const forbiddenRules = dedupeStrings([
    ...(Array.isArray(contractRedLines) ? contractRedLines : []),
    ...(bookGoal?.forbiddenDirections ?? []),
    ...(bookGoal?.forbiddenRules ?? []),
    ...(bookGoal?.mustAvoid ?? []),
    ...macroForbidden,
  ]);

  // Volume-scoped constraints apply ONLY to the requested volume, never locking whole-book goal.
  const matchedVolume = typeof query.volumeOrder === "number"
    ? volumes.find((v) => v.sortOrder === query.volumeOrder)
    : undefined;
  const volumeScopedRules = matchedVolume
    ? dedupeStrings([matchedVolume.mainPromise, matchedVolume.summary])
    : [];

  const endingDirection = (
    bookGoal?.endingDirection
    ?? bookGoal?.ultimateGoal
    ?? (Array.isArray(macroConstraints) ? null : macroConstraints?.ending)
    ?? macroDecomp?.ending
    ?? null
  )?.trim() || null;

  const coreConflict = (bookGoal?.coreConflict ?? macroDecomp?.coreConflict ?? null)?.trim() || null;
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
    narrativePov: bookGoal?.narrativePov ?? null,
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
