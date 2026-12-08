import type { PrismaClient } from "@prisma/client";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import { DIRECTOR_MIN_TARGET_CHAPTER_COUNT } from "@ai-novel/shared/types/novelDirector";
import {
  bookOpeningBriefSchema,
  bookOpeningTurnPayloadSchema,
  type BookOpeningBrief,
  type BookOpeningReferenceClosenessMode,
  type BookOpeningTurnPayload,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import type { BookOpeningAgentRawOutput } from "../../../prompting/prompts/novel/director/bookOpeningAgent.prompt";

export interface OpeningCatalogOption {
  id: string;
  name: string;
  description: string;
}

export interface OpeningCatalogSnapshot {
  genres: OpeningCatalogOption[];
  storyModes: OpeningCatalogOption[];
}

export function createEmptyOpeningBrief(writingLanguage: WritingLanguage = "zh-CN"): BookOpeningBrief {
  return bookOpeningBriefSchema.parse({ writingLanguage, narrativeForm: "long_novel" });
}

export async function loadOpeningCatalog(db: PrismaClient): Promise<OpeningCatalogSnapshot> {
  const [genreRows, modeRows] = await Promise.all([
    db.novelGenre.findMany({
      select: { id: true, name: true, description: true },
      orderBy: [{ name: "asc" }],
      take: 60,
    }),
    db.novelStoryMode.findMany({
      select: { id: true, name: true, description: true },
      orderBy: [{ name: "asc" }],
      take: 60,
    }),
  ]);
  return {
    genres: genreRows.map(row => ({
      id: row.id,
      name: row.name.trim(),
      description: (row.description ?? "").trim().slice(0, 120),
    })),
    storyModes: modeRows.map(row => ({
      id: row.id,
      name: row.name.trim(),
      description: (row.description ?? "").trim().slice(0, 120),
    })),
  };
}

export function renderOpeningCatalogText(
  catalog: OpeningCatalogSnapshot,
  writingLanguage: WritingLanguage,
): string {
  const isEn = writingLanguage === "en";
  const genreLines = catalog.genres.length > 0
    ? catalog.genres.map(g => `- [genreId=${g.id}] ${g.name}${g.description ? `：${g.description}` : ""}`)
    : [isEn ? "- None available" : "- 暂无预设题材"];
  const modeLines = catalog.storyModes.length > 0
    ? catalog.storyModes.map(m => `- [primaryStoryModeId=${m.id}] ${m.name}${m.description ? `：${m.description}` : ""}`)
    : [isEn ? "- None available" : "- 暂无预设推进模式"];
  return [
    isEn ? "Genres:" : "可选题材库：",
    ...genreLines,
    "",
    isEn ? "Progression / Story Modes:" : "可选推进模式库：",
    ...modeLines,
  ].join("\n");
}

export function renderCurrentBriefText(
  brief: BookOpeningBrief | null,
  writingLanguage: WritingLanguage,
): string {
  const isEn = writingLanguage === "en";
  if (!brief || (!brief.workingTitle && !brief.logline && !brief.sellingPoint)) {
    return isEn
      ? "No draft brief yet. Draft an initial concrete concept from the author's first message."
      : "尚未形成开书方案草稿。请结合本轮作者想法先整理出初版方案。";
  }
  const lines = [
    `${isEn ? "Story Form" : "作品形态"}: ${brief.narrativeForm ?? "long_novel"}`,
    `${isEn ? "Working Title" : "暂定书名"}: ${brief.workingTitle || (isEn ? "(TBD)" : "待定")}`,
    brief.alternateTitles.length > 0
      ? `${isEn ? "Alternate Titles" : "备选书名"}: ${brief.alternateTitles.join(" / ")}`
      : null,
    `${isEn ? "Logline" : "一句话核心"}: ${brief.logline || (isEn ? "(TBD)" : "待定")}`,
    brief.positioning ? `${isEn ? "Positioning" : "故事定位"}: ${brief.positioning}` : null,
    brief.sellingPoint ? `${isEn ? "Core Selling Point" : "核心卖点"}: ${brief.sellingPoint}` : null,
    brief.coreConflict ? `${isEn ? "Core Conflict" : "核心冲突"}: ${brief.coreConflict}` : null,
    brief.protagonistPath ? `${isEn ? "Protagonist Arc" : "主角成长线"}: ${brief.protagonistPath}` : null,
    brief.hookStrategy ? `${isEn ? "Opening Hook" : "开篇钩子"}: ${brief.hookStrategy}` : null,
    brief.progressionLoop ? `${isEn ? "Progression Loop" : "推进循环"}: ${brief.progressionLoop}` : null,
    brief.first30ChapterPromise ? `${isEn ? "First 30 Chapters Promise" : "前 30 章承诺"}: ${brief.first30ChapterPromise}` : null,
    brief.endingDirection ? `${isEn ? "Ending Direction" : "结局方向"}: ${brief.endingDirection}` : null,
    brief.targetAudience ? `${isEn ? "Target Audience" : "目标读者"}: ${brief.targetAudience}` : null,
    brief.toneKeywords.length > 0 ? `${isEn ? "Tone Keywords" : "气质标签"}: ${brief.toneKeywords.join("、")}` : null,
    brief.narrativeForm !== "short_story" ? `${isEn ? "Estimated Chapters" : "预计章节数"}: ${brief.estimatedChapterCount}` : null,
    brief.genreName ? `${isEn ? "Genre" : "题材"}: ${brief.genreName}${brief.genreId ? ` (${brief.genreId})` : ""}` : null,
    brief.primaryStoryModeName
      ? `${isEn ? "Story Mode" : "推进模式"}: ${brief.primaryStoryModeName}${brief.primaryStoryModeId ? ` (${brief.primaryStoryModeId})` : ""}`
      : null,
    `${isEn ? "World Setup Mode" : "世界观模式"}: ${brief.worldSetupMode}`,
    `${isEn ? "Run Mode" : "开书推进模式"}: ${brief.runMode}`,
    brief.referenceBookTitle
      ? `${isEn ? "Reference Book" : "参考作品"}: ${brief.referenceBookTitle}${brief.referenceClosenessMode ? ` (${brief.referenceClosenessMode})` : ""}`
      : null,
    brief.referenceCarryoverSummary
      ? `${isEn ? "Reference Carryover Plan" : "参考承接方案"}: ${brief.referenceCarryoverSummary}`
      : null,
  ].filter(Boolean);
  return lines.join("\n");
}

function cleanText(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function uniqueCleanList(values: Array<string | null | undefined> | null | undefined, max: number): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    const cleaned = cleanText(item);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
    if (result.length >= max) break;
  }
  return result;
}

export interface OpeningReferenceBinding {
  analysisId: string;
  title: string;
  closenessMode: BookOpeningReferenceClosenessMode;
}

export function mergeBookOpeningBrief(
  previous: BookOpeningBrief | null,
  patch: BookOpeningAgentRawOutput["brief"],
  catalog: OpeningCatalogSnapshot,
  writingLanguage: WritingLanguage,
  referenceBinding?: OpeningReferenceBinding | null,
): BookOpeningBrief {
  const base = previous ?? createEmptyOpeningBrief(writingLanguage);
  const pickStr = (next: string | null | undefined, fallback: string) => cleanText(next) || fallback;

  const genreById = new Map(catalog.genres.map(g => [g.id, g]));
  const genreByName = new Map(catalog.genres.map(g => [g.name.toLowerCase(), g]));
  const modeById = new Map(catalog.storyModes.map(m => [m.id, m]));
  const modeByName = new Map(catalog.storyModes.map(m => [m.name.toLowerCase(), m]));

  const rawGenreId = cleanText(patch.genreId);
  const rawGenreName = cleanText(patch.genreName);
  const matchedGenre = (rawGenreId ? genreById.get(rawGenreId) : undefined)
    ?? (rawGenreName ? genreByName.get(rawGenreName.toLowerCase()) : undefined);
  const genrePivotedOffCatalog = Boolean(
    !matchedGenre
    && rawGenreName
    && rawGenreName.toLowerCase() !== base.genreName.toLowerCase(),
  );
  const genreId = matchedGenre
    ? matchedGenre.id
    : genrePivotedOffCatalog
      ? null
      : (base.genreId && genreById.has(base.genreId) ? base.genreId : null);
  const genreName = matchedGenre?.name || rawGenreName || base.genreName;

  const rawModeId = cleanText(patch.primaryStoryModeId);
  const rawModeName = cleanText(patch.primaryStoryModeName);
  const matchedMode = (rawModeId ? modeById.get(rawModeId) : undefined)
    ?? (rawModeName ? modeByName.get(rawModeName.toLowerCase()) : undefined);
  const modePivotedOffCatalog = Boolean(
    !matchedMode
    && rawModeName
    && rawModeName.toLowerCase() !== base.primaryStoryModeName.toLowerCase(),
  );
  const primaryStoryModeId = matchedMode
    ? matchedMode.id
    : modePivotedOffCatalog
      ? null
      : (base.primaryStoryModeId && modeById.has(base.primaryStoryModeId) ? base.primaryStoryModeId : null);
  const primaryStoryModeName = matchedMode?.name || rawModeName || base.primaryStoryModeName;

  const workingTitle = pickStr(patch.workingTitle, base.workingTitle);
  const nextAltTitles = uniqueCleanList(patch.alternateTitles, 5).filter(t => t !== workingTitle);
  const alternateTitles = nextAltTitles.length > 0
    ? nextAltTitles
    : base.alternateTitles.filter(t => t !== workingTitle);

  const nextTones = uniqueCleanList(patch.toneKeywords, 8);
  const toneKeywords = nextTones.length > 0 ? nextTones : base.toneKeywords;

  const rawChapters = patch.estimatedChapterCount;
  const narrativeForm = patch.narrativeForm ?? base.narrativeForm ?? "long_novel";
  const estimatedChapterCount = narrativeForm === "short_story" ? null
    : typeof rawChapters === "number" && Number.isFinite(rawChapters)
      ? Math.max(DIRECTOR_MIN_TARGET_CHAPTER_COUNT, Math.min(500, Math.round(rawChapters)))
      : base.estimatedChapterCount ?? 80;

  return bookOpeningBriefSchema.parse({
    narrativeForm,
    workingTitle,
    alternateTitles,
    logline: pickStr(patch.logline, base.logline),
    positioning: pickStr(patch.positioning, base.positioning),
    sellingPoint: pickStr(patch.sellingPoint, base.sellingPoint),
    coreConflict: pickStr(patch.coreConflict, base.coreConflict),
    protagonistPath: pickStr(patch.protagonistPath, base.protagonistPath),
    endingDirection: pickStr(patch.endingDirection, base.endingDirection),
    hookStrategy: pickStr(patch.hookStrategy, base.hookStrategy),
    progressionLoop: pickStr(patch.progressionLoop, base.progressionLoop),
    first30ChapterPromise: narrativeForm === "short_story" ? "" : pickStr(patch.first30ChapterPromise, base.first30ChapterPromise),
    targetAudience: pickStr(patch.targetAudience, base.targetAudience),
    toneKeywords,
    estimatedChapterCount,
    writingLanguage,
    genreId,
    genreName,
    primaryStoryModeId,
    primaryStoryModeName,
    worldSetupMode: patch.worldSetupMode ?? base.worldSetupMode,
    runMode: patch.runMode ?? base.runMode,
    referenceBookAnalysisId: referenceBinding === null
      ? null
      : (referenceBinding?.analysisId ?? base.referenceBookAnalysisId ?? null),
    referenceBookTitle: referenceBinding === null
      ? ""
      : (referenceBinding?.title || base.referenceBookTitle),
    referenceClosenessMode: referenceBinding === null
      ? null
      : referenceBinding
        ? (patch.referenceClosenessMode ?? referenceBinding.closenessMode)
        : (patch.referenceClosenessMode ?? base.referenceClosenessMode ?? null),
    referenceCarryoverSummary: referenceBinding === null
      ? ""
      : pickStr(patch.referenceCarryoverSummary, base.referenceCarryoverSummary),
  });
}

export function isOpeningBriefLaunchable(brief: BookOpeningBrief | null): boolean {
  if (!brief) return false;
  return Boolean(brief.workingTitle.trim() && brief.logline.trim());
}

export function parseOpeningTurnPayload(raw: string | null | undefined): BookOpeningTurnPayload | null {
  if (!raw?.trim()) return null;
  try {
    const payload = JSON.parse(raw);
    // Old saved briefs could contain 10/11 chapters; retain their history under the unified minimum.
    const chapters = payload?.brief?.estimatedChapterCount;
    if (typeof chapters === "number" && chapters >= 10 && chapters < DIRECTOR_MIN_TARGET_CHAPTER_COUNT) {
      payload.brief.estimatedChapterCount = DIRECTOR_MIN_TARGET_CHAPTER_COUNT;
    }
    const parsed = bookOpeningTurnPayloadSchema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
