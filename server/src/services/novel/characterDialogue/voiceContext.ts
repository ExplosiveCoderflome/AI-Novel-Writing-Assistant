import type { ResolvedStyleContext } from "@ai-novel/shared/types/styleEngine";

export interface DialogueSampleChapter {
  order: number;
  title: string;
  content: string | null;
}

export interface CharacterDialogueSample {
  chapterOrder: number;
  quote: string;
}

export interface CharacterVoiceContextInput {
  characterName: string;
  role?: string | null;
  identityLabel?: string | null;
  personality?: string | null;
  stanceLabel?: string | null;
  emotionalStance?: string | null;
  genreName?: string | null;
  worldSettingSummary?: string | null;
  recentChapters: DialogueSampleChapter[];
  styleContext?: ResolvedStyleContext | null;
}

const QUOTE_PATTERN = /[“「『]([^”」』]{4,140})[”」』]|"([^"]{8,140})"/g;

function compact(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectQuotesInParagraph(paragraph: string): string[] {
  const quotes: string[] = [];
  QUOTE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = QUOTE_PATTERN.exec(paragraph)) !== null) {
    const text = compact(match[1] ?? match[2]);
    if (text.length >= 6 && text.length <= 120) {
      quotes.push(text);
    }
  }
  return quotes;
}

/**
 * Deterministically extracts real quoted lines spoken by (or directly attributed to) the character
 * from already-saved chapters so roleplay stays anchored to the book's actual voice.
 */
export function extractCharacterDialogueSamples(
  characterName: string,
  chapters: readonly DialogueSampleChapter[],
  maxSamples = 5,
): CharacterDialogueSample[] {
  const normalizedName = compact(characterName);
  if (!normalizedName || maxSamples <= 0) {
    return [];
  }
  const namePattern = new RegExp(escapeRegExp(normalizedName));
  const seen = new Set<string>();
  const samples: CharacterDialogueSample[] = [];

  for (const chapter of chapters) {
    const content = chapter.content?.trim();
    if (!content) continue;
    const paragraphs = content
      .split(/\r?\n+/)
      .map((line) => compact(line))
      .filter(Boolean);

    for (let index = 0; index < paragraphs.length; index += 1) {
      const paragraph = paragraphs[index];
      const quotes = collectQuotesInParagraph(paragraph);
      if (quotes.length === 0) continue;

      const attributedInParagraph = namePattern.test(paragraph);
      const previousParagraph = index > 0 ? paragraphs[index - 1] : "";
      const attributedByPrevious = !attributedInParagraph
        && previousParagraph.length <= 80
        && namePattern.test(previousParagraph)
        && collectQuotesInParagraph(previousParagraph).length === 0;

      if (!attributedInParagraph && !attributedByPrevious) continue;

      for (const quote of quotes) {
        if (seen.has(quote)) continue;
        seen.add(quote);
        samples.push({ chapterOrder: chapter.order, quote });
        if (samples.length >= maxSamples) {
          return samples;
        }
      }
    }
  }

  return samples;
}

/**
 * Compacts the novel's resolved StyleContract into concise dialogue-focused guidance
 * (character speech style, language register, rhythm, and anti-AI rules).
 */
export function summarizeStyleContextForDialogue(
  styleContext: ResolvedStyleContext | null | undefined,
): string {
  const contract = styleContext?.compiledBlocks?.contract;
  if (!contract) {
    return "";
  }
  const collectSection = (
    label: string,
    section: { hasContent: boolean; summary?: string | null; lines: string[] } | undefined,
    maxLines: number,
  ): string | null => {
    if (!section?.hasContent) return null;
    const items = section.lines
      .map((line) => compact(line))
      .filter(Boolean)
      .slice(0, maxLines);
    const fallback = compact(section.summary);
    const body = items.length > 0 ? items.join("；") : fallback;
    return body ? `${label}：${body.slice(0, 200)}` : null;
  };

  return [
    collectSection("人物表达", contract.character, 3),
    collectSection("语言质感", contract.language, 3),
    collectSection("节奏偏好", contract.rhythm, 2),
    collectSection("去 AI 味约束", contract.antiAi, 4),
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");
}

export function buildCharacterVoiceContextBlock(input: CharacterVoiceContextInput): string {
  const lines: string[] = ["【声线与作品语感】"];

  const eraParts = [
    compact(input.genreName) ? `题材=${compact(input.genreName)}` : "",
    compact(input.worldSettingSummary) ? `背景底色=${compact(input.worldSettingSummary).slice(0, 140)}` : "",
  ].filter(Boolean);
  if (eraParts.length > 0) {
    lines.push(`作品语境：${eraParts.join("｜")}`);
  }

  const personaParts = [
    compact(input.identityLabel) ? `身份=${compact(input.identityLabel)}` : "",
    compact(input.personality) ? `性格=${compact(input.personality).slice(0, 120)}` : "",
    compact(input.stanceLabel) ? `立场=${compact(input.stanceLabel)}` : "",
    compact(input.emotionalStance) ? `眼下情绪=${compact(input.emotionalStance)}` : "",
  ].filter(Boolean);
  if (personaParts.length > 0) {
    lines.push(`说话底色：${personaParts.join("｜")}`);
  }

  const styleSummary = summarizeStyleContextForDialogue(input.styleContext);
  if (styleSummary) {
    lines.push(styleSummary);
  }

  const samples = extractCharacterDialogueSamples(input.characterName, input.recentChapters, 5);
  if (samples.length > 0) {
    lines.push("角色在正文中的真实说话口吻示例（请尽量贴近这种用词和断句，不要照抄原句）：");
    for (const sample of samples) {
      lines.push(`- 第${sample.chapterOrder}章：「${sample.quote}」`);
    }
  } else {
    lines.push("当前尚未有已写正文对白，请直接贴合上述题材年代与角色性格，用自然口语作答。");
  }

  return lines.join("\n");
}
