import type { WritingLanguage } from "@ai-novel/shared/types/novel";

export type ChapterTitleSurfaceFrame =
  | "of_phrase"
  | "colon_split"
  | "comma_split"
  | "question_hook"
  | "plain_statement";

const ENABLE_CHAPTER_TITLE_DIVERSITY_VALIDATION = true;
const CHAPTER_TITLE_OF_PHRASE_PATTERN = /^[^，,：:？?的\s]{1,18}的[^，,：:？?的\s]{1,18}$/u;
const CHAPTER_TITLE_MAX_CORE_CHARS = 16;
const CHAPTER_TITLE_SOFT_SENTENCE_CHARS = 12;
const CHAPTER_TITLE_FIRST_PERSON_PATTERN =
  /(^|[，,：:？?！!、\s])我|我的|我们|替我|为我|给我|把我|追杀我|杀我|救我|我[亲也却已又将把用拿看暗]/u;
const CHAPTER_TITLE_MAX_ENGLISH_WORDS = 8;
const CHAPTER_TITLE_MAX_ENGLISH_CHARS = 80;
const CHAPTER_TITLE_ENGLISH_OF_PHRASE_PATTERN = /\b[a-z][a-z'’-]*\s+of\s+(?:the\s+|a\s+|an\s+)?[a-z][a-z'’-]*\b/i;
const CHAPTER_TITLE_ENGLISH_FIRST_PERSON_PATTERN =
  /^(?:i|i'm|i've|i'll|i'd|my|we|we're|we've|we'll|our)\b|\b(?:i am|i was|i have|i will|my own|kill me|save me|hunt me)\b/i;
const CHAPTER_TITLE_ENGLISH_SYNOPSIS_CONJUNCTION =
  /\b(?:because|therefore|so that|and then|meanwhile|however)\b/i;
const CHAPTER_TITLE_HAN_PATTERN = /\p{Script=Han}/u;

export function normalizeChapterTitle(title: string, writingLanguage?: WritingLanguage): string {
  const cleaned = title
    .replace(/^["'“”‘’《》〈〉「」『』【】]+|["'“”‘’《》〈〉「」『』【】]+$/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (writingLanguage === "en") {
    return cleaned
      .replace(/，/g, ",")
      .replace(/：/g, ":")
      .replace(/？/g, "?");
  }
  return cleaned
    .replace(/,/g, "，")
    .replace(/:/g, "：")
    .replace(/\?/g, "？");
}

function countEnglishWords(title: string): number {
  const trimmed = title.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export type ReservedChapterTitleEntry = string | {
  title: string;
  chapterOrder?: number;
};

export function getChapterTitleCollisionIssue(
  reservedTitles: ReservedChapterTitleEntry[],
  candidateTitles: string[],
  writingLanguage?: WritingLanguage,
): string | null {
  const reserved = new Map<string, { title: string; chapterOrder?: number }>();
  for (const item of reservedTitles) {
    const rawTitle = typeof item === "string" ? item : item.title;
    const chapterOrder = typeof item === "string" ? undefined : item.chapterOrder;
    const normalized = normalizeChapterTitle(rawTitle, writingLanguage);
    const key = normalized.toLowerCase();
    if (normalized && !reserved.has(key)) {
      reserved.set(key, { title: normalized, chapterOrder });
    }
  }
  for (const title of candidateTitles) {
    const normalized = normalizeChapterTitle(title, writingLanguage);
    const match = normalized ? reserved.get(normalized.toLowerCase()) : undefined;
    if (normalized && match) {
      return match.chapterOrder != null
        ? `章节标题出现重复：${normalized}（与第 ${match.chapterOrder} 章重复）。请确保每章标题唯一。`
        : `章节标题出现重复：${normalized}。请确保每章标题唯一。`;
    }
  }
  return null;
}

export function isChapterTitleDuplicateIssue(message: string | null | undefined): boolean {
  return message?.includes("章节标题出现重复") ?? false;
}

function countChapterTitleCoreChars(title: string): number {
  return Array.from(normalizeChapterTitle(title))
    .filter((char) => !/[，,：:？?！!、；;·\s"'“”‘’《》〈〉「」『』【】]/u.test(char))
    .length;
}

function getChapterTitleBasicQualityIssue(
  title: string,
  writingLanguage?: WritingLanguage,
): string | null {
  const normalized = normalizeChapterTitle(title, writingLanguage);
  if (!normalized) {
    return "章节标题不能为空。";
  }

  if (writingLanguage === "en") {
    if (CHAPTER_TITLE_HAN_PATTERN.test(normalized)) {
      return `章节标题语言不匹配：${normalized}。英文创作时章节标题必须使用自然英文，不能包含中文。`;
    }
    if (CHAPTER_TITLE_ENGLISH_FIRST_PERSON_PATTERN.test(normalized)) {
      return `章节标题不应使用第一人称或口号式主角自述：${normalized}。请改成客观英文章名，例如事件、地点、冲突、异动或结果。`;
    }
    const wordCount = countEnglishWords(normalized);
    const charCount = Array.from(normalized).length;
    if (wordCount > CHAPTER_TITLE_MAX_ENGLISH_WORDS || charCount > CHAPTER_TITLE_MAX_ENGLISH_CHARS) {
      return `章节标题过长：${normalized}。英文章节标题请压缩到 ${CHAPTER_TITLE_MAX_ENGLISH_WORDS} 个词（${CHAPTER_TITLE_MAX_ENGLISH_CHARS} 个字符）以内，避免写成剧情梗概。`;
    }
    if (
      wordCount >= 6
      && /[,;]/u.test(normalized)
      && CHAPTER_TITLE_ENGLISH_SYNOPSIS_CONJUNCTION.test(normalized)
    ) {
      return `章节标题像剧情梗概：${normalized}。请改成更短的英文章节名，不要把完整因果句写进标题。`;
    }
    return null;
  }

  if (CHAPTER_TITLE_FIRST_PERSON_PATTERN.test(normalized)) {
    return `章节标题不应使用第一人称或口号式主角自述：${normalized}。请改成客观章名，例如事件、地点、冲突、异动或结果。`;
  }

  const coreCharCount = countChapterTitleCoreChars(normalized);
  if (coreCharCount > CHAPTER_TITLE_MAX_CORE_CHARS) {
    return `章节标题过长：${normalized}。请压缩到 ${CHAPTER_TITLE_MAX_CORE_CHARS} 个核心字以内，避免写成剧情梗概。`;
  }

  if (
    coreCharCount > CHAPTER_TITLE_SOFT_SENTENCE_CHARS
    && /[，,]/u.test(normalized)
    && /但|却|可|于是|因此|同时|然后/u.test(normalized)
  ) {
    return `章节标题像剧情梗概：${normalized}。请改成更短的章节名，不要把完整因果句写进标题。`;
  }

  return null;
}

export function detectChapterTitleSurfaceFrame(
  title: string,
  writingLanguage?: WritingLanguage,
): ChapterTitleSurfaceFrame {
  const normalized = normalizeChapterTitle(title, writingLanguage);
  if (!normalized) {
    return "plain_statement";
  }
  if (writingLanguage === "en") {
    if (normalized.includes(":")) {
      return "colon_split";
    }
    if (normalized.includes(",")) {
      return "comma_split";
    }
    if (normalized.includes("?")) {
      return "question_hook";
    }
    if (CHAPTER_TITLE_ENGLISH_OF_PHRASE_PATTERN.test(normalized)) {
      return "of_phrase";
    }
    return "plain_statement";
  }
  if (normalized.includes("：")) {
    return "colon_split";
  }
  if (normalized.includes("，")) {
    return "comma_split";
  }
  if (normalized.includes("？")) {
    return "question_hook";
  }
  if (CHAPTER_TITLE_OF_PHRASE_PATTERN.test(normalized)) {
    return "of_phrase";
  }
  return "plain_statement";
}

function maximumOfPhraseCount(titleCount: number): number {
  return Math.max(1, Math.ceil(Math.max(titleCount, 1) * 0.3));
}

function maximumSingleFrameCount(titleCount: number): number {
  return Math.max(2, Math.ceil(Math.max(titleCount, 1) * 0.5));
}

function formatFrameLabel(
  frame: ChapterTitleSurfaceFrame,
  writingLanguage?: WritingLanguage,
): string {
  if (writingLanguage === "en") {
    if (frame === "of_phrase") {
      return "“X of Y”";
    }
    if (frame === "comma_split") {
      return "“A, B”";
    }
    if (frame === "colon_split") {
      return "“A: B”";
    }
    if (frame === "question_hook") {
      return "“question hook”";
    }
    return "“plain statement”";
  }
  if (frame === "of_phrase") {
    return "“X的Y / X中的Y”";
  }
  if (frame === "comma_split") {
    return "“A，B / 四字动作，四字结果”";
  }
  if (frame === "colon_split") {
    return "“A：B”";
  }
  if (frame === "question_hook") {
    return "“问题钩子型”";
  }
  return "“平铺直述型”";
}

export type ChapterTitleDiversitySeverity = "blocking" | "severe" | "marginal";

export interface ChapterTitleDiversityAssessment {
  issue: string;
  severity: ChapterTitleDiversitySeverity;
  /**
   * Raw titles (as passed in) that carry the flagged surface frame.
   * Callers use them to point at the first affected chapter.
   */
  offendingTitles: string[];
}

export function assessChapterTitleDiversity(
  titles: string[],
  writingLanguage?: WritingLanguage,
  chapterOrders?: number[],
): ChapterTitleDiversityAssessment | null {
  if (!ENABLE_CHAPTER_TITLE_DIVERSITY_VALIDATION) {
    return null;
  }
  const entries = titles
    .map((raw, index) => ({
      raw,
      normalized: normalizeChapterTitle(raw, writingLanguage),
      chapterOrder: chapterOrders?.[index],
    }))
    .filter((entry) => entry.normalized.length > 0);
  const normalizedTitles = entries.map((entry) => entry.normalized);
  for (const entry of entries) {
    const basicQualityIssue = getChapterTitleBasicQualityIssue(entry.normalized, writingLanguage);
    if (basicQualityIssue) {
      return { issue: basicQualityIssue, severity: "blocking", offendingTitles: [entry.raw] };
    }
  }

  if (normalizedTitles.length <= 1) {
    return null;
  }

  const seenTitles = new Map<string, number | undefined>();
  const ofPhraseExamples: string[] = [];
  const frameCounts = new Map<ChapterTitleSurfaceFrame, number>();
  const frameExamples = new Map<ChapterTitleSurfaceFrame, string[]>();
  const frameTitles = new Map<ChapterTitleSurfaceFrame, string[]>();
  let previousFrame: ChapterTitleSurfaceFrame | null = null;
  let currentFrameClusterCount = 0;
  let maxFrameClusterCount = 0;
  let dominantClusterFrame: ChapterTitleSurfaceFrame | null = null;

  for (const entry of entries) {
    const title = entry.normalized;
    const dedupeKey = title.toLowerCase();
    if (seenTitles.has(dedupeKey)) {
      const firstOrder = seenTitles.get(dedupeKey);
      const currentOrder = entry.chapterOrder;
      const issue = firstOrder != null && currentOrder != null
        ? `章节标题出现重复：${title}（第 ${firstOrder} 章与第 ${currentOrder} 章重复）。请确保每章标题唯一。`
        : `章节标题出现重复：${title}。请确保每章标题唯一。`;
      return {
        issue,
        severity: "blocking",
        offendingTitles: [entry.raw],
      };
    }
    seenTitles.set(dedupeKey, entry.chapterOrder);

    const frame = detectChapterTitleSurfaceFrame(title, writingLanguage);
    frameCounts.set(frame, (frameCounts.get(frame) ?? 0) + 1);
    const titlesForFrame = frameTitles.get(frame) ?? [];
    titlesForFrame.push(entry.raw);
    frameTitles.set(frame, titlesForFrame);
    const examples = frameExamples.get(frame) ?? [];
    if (examples.length < 3) {
      examples.push(title);
      frameExamples.set(frame, examples);
    }

    if (frame === "of_phrase") {
      if (ofPhraseExamples.length < 3) {
        ofPhraseExamples.push(title);
      }
    }

    if (frame === previousFrame) {
      currentFrameClusterCount += 1;
    } else {
      currentFrameClusterCount = 1;
      previousFrame = frame;
    }
    if (currentFrameClusterCount > maxFrameClusterCount) {
      maxFrameClusterCount = currentFrameClusterCount;
      dominantClusterFrame = frame;
    }
  }

  const ofPhraseCount = frameCounts.get("of_phrase") ?? 0;
  const maxAllowedOfPhraseCount = maximumOfPhraseCount(normalizedTitles.length);
  if (ofPhraseCount > maxAllowedOfPhraseCount) {
    const ofPhraseLabel = formatFrameLabel("of_phrase", writingLanguage);
    const issue = [
      `章节标题结构过于集中：${ofPhraseCount}/${normalizedTitles.length} 个标题使用了${ofPhraseLabel}式结构。`,
      ofPhraseExamples.length > 0 ? `重复骨架示例：${ofPhraseExamples.join("、")}。` : "",
      "请降低这类标题占比，改用动作推进型、冲突压迫型、异常发现型、结果兑现型等不同章名。",
    ].filter(Boolean).join("");
    // Marginal band: the frame overshoots its allowance by at most one title
    // and still covers less than half of the list. At or above half of the
    // list the concentration stays a hard failure.
    const severity: ChapterTitleDiversitySeverity = ofPhraseCount - maxAllowedOfPhraseCount <= 1
      && ofPhraseCount * 2 < normalizedTitles.length
      ? "marginal"
      : "severe";
    return { issue, severity, offendingTitles: frameTitles.get("of_phrase") ?? [] };
  }

  let dominantFrame: ChapterTitleSurfaceFrame = "plain_statement";
  let dominantFrameCount = 0;
  for (const [frame, count] of frameCounts.entries()) {
    if (count > dominantFrameCount) {
      dominantFrame = frame;
      dominantFrameCount = count;
    }
  }

  const maxAllowedSingleFrameCount = maximumSingleFrameCount(normalizedTitles.length);
  if (dominantFrame !== "plain_statement" && dominantFrameCount > maxAllowedSingleFrameCount) {
    const examples = frameExamples.get(dominantFrame) ?? [];
    const issue = [
      `章节标题结构过于集中：${dominantFrameCount}/${normalizedTitles.length} 个标题都落在 ${formatFrameLabel(dominantFrame, writingLanguage)} 骨架上。`,
      examples.length > 0 ? `重复骨架示例：${examples.join("、")}。` : "",
      "请把标题改得更分散，混用动作推进型、冲突压迫型、异常发现型、结果兑现型、决断转向型等不同句法。",
    ].filter(Boolean).join("");
    // Crossing the single-frame allowance means the frame already holds more
    // than half of the list, so this finding is never marginal.
    return { issue, severity: "severe", offendingTitles: frameTitles.get(dominantFrame) ?? [] };
  }

  if (maxFrameClusterCount > 3 && dominantClusterFrame && dominantClusterFrame !== "plain_statement") {
    const issue = `相邻章节标题结构过于重复：连续 ${maxFrameClusterCount} 个标题都在使用 ${formatFrameLabel(dominantClusterFrame, writingLanguage)} 骨架。请把相邻章名改成不同句法。`;
    const clusterFrameCount = frameCounts.get(dominantClusterFrame) ?? 0;
    const severity: ChapterTitleDiversitySeverity = maxFrameClusterCount <= 4
      && clusterFrameCount * 2 < normalizedTitles.length
      ? "marginal"
      : "severe";
    return { issue, severity, offendingTitles: frameTitles.get(dominantClusterFrame) ?? [] };
  }

  return null;
}

export function getChapterTitleDiversityIssue(
  titles: string[],
  writingLanguage?: WritingLanguage,
): string | null {
  return assessChapterTitleDiversity(titles, writingLanguage)?.issue ?? null;
}

export function isChapterTitleDiversityIssue(message: string | null | undefined): boolean {
  if (!ENABLE_CHAPTER_TITLE_DIVERSITY_VALIDATION) {
    return false;
  }
  const normalized = message?.trim();
  if (!normalized) {
    return false;
  }
  return normalized.includes("章节标题结构过于集中")
    || normalized.includes("相邻章节标题结构过于重复")
    || normalized.includes("章节标题出现重复")
    || normalized.includes("章节标题语言不匹配")
    || normalized.includes("章节标题不应使用第一人称")
    || normalized.includes("章节标题过长")
    || normalized.includes("章节标题像剧情梗概");
}

export function isBlockingChapterTitleQualityIssue(message: string | null | undefined): boolean {
  const normalized = message?.trim();
  if (!normalized) {
    return false;
  }
  return normalized.includes("章节标题语言不匹配")
    || normalized.includes("章节标题不应使用第一人称")
    || normalized.includes("章节标题过长")
    || normalized.includes("章节标题像剧情梗概");
}

export function assertChapterTitleDiversity(
  titles: string[],
  writingLanguage?: WritingLanguage,
): void {
  const issue = getChapterTitleDiversityIssue(titles, writingLanguage);
  if (issue) {
    throw new Error(issue);
  }
}
