import type { PrismaClient } from "@prisma/client";
import { formatModelError } from "@ai-novel/shared/errors";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import {
  DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
  DIRECTOR_MIN_TARGET_CHAPTER_COUNT,
} from "@ai-novel/shared/types/novelDirector";
import { clampBookDefaultChapterLength } from "@ai-novel/shared/types/chapterLengthControl";
import {
  BOOK_OPENING_FIELD_LIMITS,
  bookOpeningBriefSchema,
  bookOpeningErrorUiMessageSchema,
  bookOpeningTurnPayloadSchema,
  type BookOpeningBrief,
  type BookOpeningReferenceClosenessMode,
  type BookOpeningTurnPayload,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import { z } from "zod";
import { AppError } from "../../../middleware/errorHandler";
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
    brief.mechanicsSummary ? `${isEn ? "Operating Mechanics" : "适用运行机制"}: ${brief.mechanicsSummary}` : null,
    brief.aiAssumptions.length > 0
      ? `${isEn ? "Tentative AI Assumptions (not locked by author)" : "AI 暂定假设（非作者硬锁定）"}: ${brief.aiAssumptions.join("；")}`
      : null,
    brief.progressionLoop ? `${isEn ? "Progression Loop" : "推进循环"}: ${brief.progressionLoop}` : null,
    brief.first30ChapterPromise ? `${isEn ? "First 30 Chapters Promise" : "前 30 章承诺"}: ${brief.first30ChapterPromise}` : null,
    brief.endingDirection ? `${isEn ? "Ending Direction" : "结局方向"}: ${brief.endingDirection}` : null,
    brief.targetAudience ? `${isEn ? "Target Audience" : "目标读者"}: ${brief.targetAudience}` : null,
    brief.toneKeywords.length > 0 ? `${isEn ? "Tone Keywords" : "气质标签"}: ${brief.toneKeywords.join("、")}` : null,
    brief.narrativeForm !== "short_story" ? `${isEn ? "Estimated Chapters" : "预计章节数"}: ${brief.estimatedChapterCount}` : null,
    brief.narrativeForm !== "short_story" && typeof brief.defaultChapterLength === "number"
      ? `${isEn ? "Default Chapter Length" : "每章目标字数"}: ${brief.defaultChapterLength}`
      : null,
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

function sliceUtf16Safe(text: string, maxLen: number): string {
  if (maxLen <= 0) return "";
  if (text.length <= maxLen) return text;
  let end = maxLen;
  const lastCode = text.charCodeAt(end - 1);
  // Avoid splitting a UTF-16 surrogate pair when slicing by code units.
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end).trimEnd();
}

export function clampOpeningText(
  value: string | null | undefined,
  maxLen: number,
  prose = false,
): string {
  const cleaned = cleanText(value);
  if (!cleaned || cleaned.length <= maxLen) return cleaned;
  if (prose && maxLen > 24) {
    const windowText = sliceUtf16Safe(cleaned, maxLen);
    const minBoundary = Math.floor(maxLen * 0.82);
    let boundary = -1;
    for (let i = windowText.length - 1; i >= minBoundary; i -= 1) {
      if ("。！？.!?\n".includes(windowText[i])) {
        boundary = i + 1;
        break;
      }
    }
    if (boundary > 0) {
      return windowText.slice(0, boundary).trimEnd();
    }
    const truncated = sliceUtf16Safe(cleaned, maxLen - 1);
    return truncated ? `${truncated}…` : "";
  }
  return sliceUtf16Safe(cleaned, maxLen);
}

function uniqueCleanList(
  values: Array<string | null | undefined> | null | undefined,
  max: number,
  maxItemLen?: number,
): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    const cleaned = typeof maxItemLen === "number"
      ? clampOpeningText(item, maxItemLen)
      : cleanText(item);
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
  const pickStr = (
    next: string | null | undefined,
    fallback: string,
    maxLen: number,
    prose = false,
  ) => clampOpeningText(next, maxLen, prose) || clampOpeningText(fallback, maxLen, prose);

  const genreById = new Map(catalog.genres.map(g => [g.id, g]));
  const genreByName = new Map(catalog.genres.map(g => [g.name.toLowerCase(), g]));
  const modeById = new Map(catalog.storyModes.map(m => [m.id, m]));
  const modeByName = new Map(catalog.storyModes.map(m => [m.name.toLowerCase(), m]));

  const rawGenreId = cleanText(patch.genreId);
  const rawGenreName = clampOpeningText(patch.genreName, BOOK_OPENING_FIELD_LIMITS.genreName);
  const matchedGenre = (rawGenreId ? genreById.get(rawGenreId) : undefined)
    ?? (rawGenreName ? genreByName.get(rawGenreName.toLowerCase()) : undefined);
  const genrePivotedOffCatalog = Boolean(
    !matchedGenre
    && rawGenreName
    && rawGenreName.toLowerCase() !== base.genreName.toLowerCase(),
  );
  const resolvedGenreId = matchedGenre
    ? matchedGenre.id
    : genrePivotedOffCatalog
      ? null
      : (base.genreId && genreById.has(base.genreId) ? base.genreId : null);
  const genreId = resolvedGenreId && resolvedGenreId.length <= BOOK_OPENING_FIELD_LIMITS.genreId
    ? resolvedGenreId
    : null;
  const genreName = clampOpeningText(
    matchedGenre?.name || rawGenreName || base.genreName,
    BOOK_OPENING_FIELD_LIMITS.genreName,
  );

  const rawModeId = cleanText(patch.primaryStoryModeId);
  const rawModeName = clampOpeningText(patch.primaryStoryModeName, BOOK_OPENING_FIELD_LIMITS.primaryStoryModeName);
  const matchedMode = (rawModeId ? modeById.get(rawModeId) : undefined)
    ?? (rawModeName ? modeByName.get(rawModeName.toLowerCase()) : undefined);
  const modePivotedOffCatalog = Boolean(
    !matchedMode
    && rawModeName
    && rawModeName.toLowerCase() !== base.primaryStoryModeName.toLowerCase(),
  );
  const resolvedModeId = matchedMode
    ? matchedMode.id
    : modePivotedOffCatalog
      ? null
      : (base.primaryStoryModeId && modeById.has(base.primaryStoryModeId) ? base.primaryStoryModeId : null);
  const primaryStoryModeId = resolvedModeId && resolvedModeId.length <= BOOK_OPENING_FIELD_LIMITS.primaryStoryModeId
    ? resolvedModeId
    : null;
  const primaryStoryModeName = clampOpeningText(
    matchedMode?.name || rawModeName || base.primaryStoryModeName,
    BOOK_OPENING_FIELD_LIMITS.primaryStoryModeName,
  );

  const workingTitle = pickStr(patch.workingTitle, base.workingTitle, BOOK_OPENING_FIELD_LIMITS.workingTitle);
  const nextAltTitles = uniqueCleanList(
    patch.alternateTitles,
    BOOK_OPENING_FIELD_LIMITS.alternateTitlesMax,
    BOOK_OPENING_FIELD_LIMITS.alternateTitleItem,
  ).filter(t => t !== workingTitle);
  const alternateTitles = nextAltTitles.length > 0
    ? nextAltTitles
    : uniqueCleanList(
      base.alternateTitles.filter(t => t !== workingTitle),
      BOOK_OPENING_FIELD_LIMITS.alternateTitlesMax,
      BOOK_OPENING_FIELD_LIMITS.alternateTitleItem,
    );

  const nextTones = uniqueCleanList(
    patch.toneKeywords,
    BOOK_OPENING_FIELD_LIMITS.toneKeywordsMax,
    BOOK_OPENING_FIELD_LIMITS.toneKeywordItem,
  );
  const toneKeywords = nextTones.length > 0
    ? nextTones
    : uniqueCleanList(
      base.toneKeywords,
      BOOK_OPENING_FIELD_LIMITS.toneKeywordsMax,
      BOOK_OPENING_FIELD_LIMITS.toneKeywordItem,
    );

  const rawChapters = patch.estimatedChapterCount;
  const narrativeForm = patch.narrativeForm ?? base.narrativeForm ?? "long_novel";
  const estimatedChapterCount = narrativeForm === "short_story" ? null
    : typeof rawChapters === "number" && Number.isFinite(rawChapters)
      ? Math.max(DIRECTOR_MIN_TARGET_CHAPTER_COUNT, Math.min(DIRECTOR_MAX_TARGET_CHAPTER_COUNT, Math.round(rawChapters)))
      : base.estimatedChapterCount ?? 80;
  const rawChapterLength = patch.defaultChapterLength;
  const defaultChapterLength = narrativeForm === "short_story" ? null
    : typeof rawChapterLength === "number" && Number.isFinite(rawChapterLength)
      ? clampBookDefaultChapterLength(rawChapterLength)
      : base.defaultChapterLength ?? null;

  const rawRefId = referenceBinding === null
    ? null
    : (referenceBinding?.analysisId ?? base.referenceBookAnalysisId ?? null);
  const referenceBookAnalysisId = rawRefId && rawRefId.trim().length <= BOOK_OPENING_FIELD_LIMITS.referenceBookAnalysisId
    ? rawRefId.trim()
    : null;

  return bookOpeningBriefSchema.parse({
    narrativeForm,
    workingTitle,
    alternateTitles,
    logline: pickStr(patch.logline, base.logline, BOOK_OPENING_FIELD_LIMITS.logline, true),
    positioning: pickStr(patch.positioning, base.positioning, BOOK_OPENING_FIELD_LIMITS.positioning, true),
    sellingPoint: pickStr(patch.sellingPoint, base.sellingPoint, BOOK_OPENING_FIELD_LIMITS.sellingPoint, true),
    coreConflict: pickStr(patch.coreConflict, base.coreConflict, BOOK_OPENING_FIELD_LIMITS.coreConflict, true),
    protagonistPath: pickStr(patch.protagonistPath, base.protagonistPath, BOOK_OPENING_FIELD_LIMITS.protagonistPath, true),
    endingDirection: pickStr(patch.endingDirection, base.endingDirection, BOOK_OPENING_FIELD_LIMITS.endingDirection, true),
    hookStrategy: pickStr(patch.hookStrategy, base.hookStrategy, BOOK_OPENING_FIELD_LIMITS.hookStrategy, true),
    progressionLoop: pickStr(patch.progressionLoop, base.progressionLoop, BOOK_OPENING_FIELD_LIMITS.progressionLoop, true),
    first30ChapterPromise: narrativeForm === "short_story"
      ? ""
      : pickStr(patch.first30ChapterPromise, base.first30ChapterPromise, BOOK_OPENING_FIELD_LIMITS.first30ChapterPromise, true),
    targetAudience: pickStr(patch.targetAudience, base.targetAudience, BOOK_OPENING_FIELD_LIMITS.targetAudience, true),
    toneKeywords,
    estimatedChapterCount,
    defaultChapterLength,
    writingLanguage,
    genreId,
    genreName,
    primaryStoryModeId,
    primaryStoryModeName,
    worldSetupMode: patch.worldSetupMode ?? base.worldSetupMode,
    runMode: patch.runMode ?? base.runMode,
    referenceBookAnalysisId,
    referenceBookTitle: referenceBinding === null
      ? ""
      : clampOpeningText(referenceBinding?.title || base.referenceBookTitle, BOOK_OPENING_FIELD_LIMITS.referenceBookTitle),
    referenceClosenessMode: referenceBinding === null
      ? null
      : referenceBinding
        ? (patch.referenceClosenessMode ?? referenceBinding.closenessMode)
        : (patch.referenceClosenessMode ?? base.referenceClosenessMode ?? null),
    referenceCarryoverSummary: referenceBinding === null
      ? ""
      : pickStr(
        patch.referenceCarryoverSummary,
        base.referenceCarryoverSummary,
        BOOK_OPENING_FIELD_LIMITS.referenceCarryoverSummary,
        true,
      ),
    mechanicsSummary: pickStr(patch.mechanicsSummary, base.mechanicsSummary, BOOK_OPENING_FIELD_LIMITS.mechanicsSummary, true),
    aiAssumptions: (() => {
      const nextAssumptions = uniqueCleanList(
        patch.aiAssumptions,
        BOOK_OPENING_FIELD_LIMITS.aiAssumptionsMax,
        BOOK_OPENING_FIELD_LIMITS.aiAssumptionItem,
      );
      return nextAssumptions.length > 0
        ? nextAssumptions
        : uniqueCleanList(
          base.aiAssumptions,
          BOOK_OPENING_FIELD_LIMITS.aiAssumptionsMax,
          BOOK_OPENING_FIELD_LIMITS.aiAssumptionItem,
        );
    })(),
  });
}

export function buildOpeningTurnPayload(input: {
  brief: BookOpeningBrief;
  quickReplies?: Array<string | null | undefined> | null;
  readyToLaunch?: boolean;
  missingNotes?: Array<string | null | undefined> | null;
}): BookOpeningTurnPayload {
  return bookOpeningTurnPayloadSchema.parse({
    brief: input.brief,
    quickReplies: uniqueCleanList(
      input.quickReplies,
      BOOK_OPENING_FIELD_LIMITS.quickRepliesMax,
      BOOK_OPENING_FIELD_LIMITS.quickReplyItem,
    ),
    readyToLaunch: Boolean(input.readyToLaunch) && isOpeningBriefLaunchable(input.brief),
    missingNotes: uniqueCleanList(
      input.missingNotes,
      BOOK_OPENING_FIELD_LIMITS.missingNotesMax,
      BOOK_OPENING_FIELD_LIMITS.missingNoteItem,
    ),
  });
}

const BRIEF_FIELD_LABELS: Record<string, { zh: string; en: string }> = {
  workingTitle: { zh: "暂定书名", en: "Working title" },
  alternateTitles: { zh: "备选书名", en: "Alternate titles" },
  logline: { zh: "一句话核心", en: "Logline" },
  positioning: { zh: "故事定位", en: "Positioning" },
  sellingPoint: { zh: "核心卖点", en: "Selling point" },
  coreConflict: { zh: "核心冲突", en: "Core conflict" },
  protagonistPath: { zh: "主角成长线", en: "Protagonist arc" },
  endingDirection: { zh: "结局方向", en: "Ending direction" },
  hookStrategy: { zh: "开篇钩子", en: "Opening hook" },
  progressionLoop: { zh: "推进循环", en: "Progression loop" },
  first30ChapterPromise: { zh: "前 30 章承诺", en: "First 30 chapters promise" },
  targetAudience: { zh: "目标读者", en: "Target audience" },
  toneKeywords: { zh: "气质标签", en: "Tone keywords" },
  estimatedChapterCount: { zh: "预计章节数", en: "Estimated chapters" },
  defaultChapterLength: { zh: "每章目标字数", en: "Default chapter length" },
  genreName: { zh: "题材名称", en: "Genre name" },
  primaryStoryModeName: { zh: "推进模式名称", en: "Story mode name" },
  referenceBookTitle: { zh: "参考作品名称", en: "Reference book title" },
  referenceCarryoverSummary: { zh: "参考承接方案", en: "Reference carryover plan" },
  quickReplies: { zh: "快捷回复选项", en: "Quick replies" },
  missingNotes: { zh: "待补全提示", en: "Missing notes" },
};

export function formatBookOpeningTurnFailure(
  error: unknown,
  writingLanguage: WritingLanguage = "zh-CN",
): string {
  const isEn = writingLanguage === "en";
  if (error instanceof AppError && error.message.trim()) {
    return error.message.trim();
  }
  if (error instanceof z.ZodError) {
    const first = error.issues[0];
    const fieldKey = first?.path
      .map(segment => String(segment))
      .find(segment => Object.hasOwn(BRIEF_FIELD_LABELS, segment));
    const fieldLabel = fieldKey
      ? BRIEF_FIELD_LABELS[fieldKey][isEn ? "en" : "zh"]
      : (isEn ? "Opening brief" : "开书方案");
    const isTooBig = first?.code === "too_big";
    if (isEn) {
      return isTooBig
        ? `This opening turn could not be saved because "${fieldLabel}" exceeded the length limit. Please try again.`
        : `This opening turn could not be saved because "${fieldLabel}" did not match the expected format. Please try again.`;
    }
    return isTooBig
      ? `本轮开书构思未能保存：${fieldLabel}超出长度上限，请重试。`
      : `本轮开书构思未能保存：${fieldLabel}格式校验未通过，请重试。`;
  }
  if (!isEn) {
    const modelError = formatModelError(error);
    if (modelError) {
      return modelError;
    }
  }
  if (error instanceof Error) {
    if (error.name === "StructuredOutputError") {
      return isEn
        ? "This opening turn did not finish because the model output did not match the expected structure. Please try again."
        : "本轮开书构思未完成：模型返回的结构化内容未通过格式校验，可以简化要求或再试一次。";
    }
    const firstLine = error.message
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean);
    if (firstLine) {
      const stripped = firstLine.replace(/^\[[^\]]+@v\d+[^\]]*\]\s*/i, "").trim();
      const detail = clampOpeningText((stripped || firstLine).replace(/\s+/g, " "), 220);
      return isEn
        ? `This opening turn did not finish: ${detail}. Please try again.`
        : `本轮开书构思未完成：${detail}。可以调整后重试。`;
    }
  }
  return isEn
    ? "This opening turn did not finish. You can try sending that idea again."
    : "本轮开书构思未完成，可以用这句话再试一次。";
}

export function isOpeningBriefLaunchable(brief: BookOpeningBrief | null): boolean {
  if (!brief) return false;
  return Boolean(brief.workingTitle.trim() && brief.logline.trim());
}

export function parseOpeningErrorUiMessage(raw: string | null) {
  if (!raw) return undefined;
  try {
    const parsed = bookOpeningErrorUiMessageSchema.safeParse(JSON.parse(raw)?.errorUiMessage);
    return parsed.success ? parsed.data : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined; // Keep the stored reply for legacy records.
    throw error;
  }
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
