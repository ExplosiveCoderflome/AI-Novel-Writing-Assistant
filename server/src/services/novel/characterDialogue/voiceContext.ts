import type { ResolvedStyleContext } from "@ai-novel/shared/types/styleEngine";

export interface AttributedCharacterDialogueSample {
  speakerCharacterId?: string | null;
  speakerName?: string | null;
  chapterOrder: number;
  quote: string;
  emotion?: string | null;
  confidence?: number | null;
}

export interface CharacterDialogueSample {
  chapterOrder: number;
  quote: string;
  emotion?: string | null;
}

export interface CharacterVoiceContextInput {
  characterId?: string | null;
  characterName: string;
  role?: string | null;
  identityLabel?: string | null;
  personality?: string | null;
  stanceLabel?: string | null;
  emotionalStance?: string | null;
  voiceTexture?: string | null;
  signatureDetail?: string | null;
  genreName?: string | null;
  worldSettingSummary?: string | null;
  attributedSamples?: readonly AttributedCharacterDialogueSample[];
  styleContext?: ResolvedStyleContext | null;
}

const MIN_VERIFIED_SAMPLE_CONFIDENCE = 0.7;
const ATTRIBUTED_VOICE_QUOTE_PATTERN = /^原句对白：[“「『"](.+)[”」』"]$/;

function compact(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeForProseMatch(value: string): string {
  return value.replace(/\s+/g, "").trim();
}

export function cleanSpokenQuote(value: string | null | undefined): string {
  return compact(value).replace(/^[“「『"']+|[”」』"']+$/g, "").trim();
}

export function isQuoteVerifiedInChapterContent(
  quote: string | null | undefined,
  chapterContent: string | null | undefined,
): boolean {
  const cleaned = cleanSpokenQuote(quote);
  if (cleaned.length < 4 || cleaned.length > 140) {
    return false;
  }
  const normalizedProse = normalizeForProseMatch(String(chapterContent ?? ""));
  if (!normalizedProse) {
    return false;
  }
  return normalizedProse.includes(normalizeForProseMatch(cleaned));
}

export function encodeAttributedVoiceQuote(quote: string): string {
  return `原句对白：「${cleanSpokenQuote(quote)}」`;
}

export function extractAttributedVoiceQuotesFromEvidence(
  evidenceList: readonly string[],
  chapterContent?: string | null,
): string[] {
  const seen = new Set<string>();
  const quotes: string[] = [];
  for (const item of evidenceList) {
    const match = ATTRIBUTED_VOICE_QUOTE_PATTERN.exec(compact(item));
    if (!match) continue;
    const cleaned = cleanSpokenQuote(match[1]);
    if (cleaned.length < 4 || cleaned.length > 140 || seen.has(cleaned)) continue;
    if (chapterContent !== undefined && !isQuoteVerifiedInChapterContent(cleaned, chapterContent)) {
      continue;
    }
    seen.add(cleaned);
    quotes.push(cleaned);
  }
  return quotes;
}

/**
 * Selects only explicitly speaker-attributed dialogue samples for this character.
 * Never guesses speakers by name proximity in raw prose, preventing cross-character quote misattribution.
 */
export function selectVerifiedCharacterDialogueSamples(
  input: {
    characterId?: string | null;
    characterName: string;
    samples?: readonly AttributedCharacterDialogueSample[];
    maxSamples?: number;
  },
): CharacterDialogueSample[] {
  const maxSamples = input.maxSamples ?? 5;
  if (maxSamples <= 0 || !input.samples?.length) {
    return [];
  }
  const expectedId = compact(input.characterId);
  const expectedName = compact(input.characterName);
  const seen = new Set<string>();
  const verified: CharacterDialogueSample[] = [];

  for (const sample of input.samples) {
    if (!Number.isInteger(sample.chapterOrder) || sample.chapterOrder < 1) {
      continue;
    }
    if (typeof sample.confidence === "number" && sample.confidence < MIN_VERIFIED_SAMPLE_CONFIDENCE) {
      continue;
    }
    const sampleSpeakerId = compact(sample.speakerCharacterId);
    const sampleSpeakerName = compact(sample.speakerName);
    const speakerMatches = expectedId
      ? sampleSpeakerId === expectedId
      : Boolean(expectedName && sampleSpeakerName === expectedName && !sampleSpeakerId);
    if (!speakerMatches) {
      continue;
    }
    const quote = compact(sample.quote).replace(/^[“「『"']+|[”」』"']+$/g, "").trim();
    if (quote.length < 4 || quote.length > 140 || seen.has(quote)) {
      continue;
    }
    seen.add(quote);
    verified.push({
      chapterOrder: sample.chapterOrder,
      quote,
      emotion: compact(sample.emotion) || null,
    });
    if (verified.length >= maxSamples) {
      break;
    }
  }

  return verified;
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
    compact(input.voiceTexture) ? `嗓音与说话质感=${compact(input.voiceTexture).slice(0, 100)}` : "",
    compact(input.signatureDetail) ? `标志习惯=${compact(input.signatureDetail).slice(0, 80)}` : "",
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

  const samples = selectVerifiedCharacterDialogueSamples({
    characterId: input.characterId,
    characterName: input.characterName,
    samples: input.attributedSamples,
    maxSamples: 5,
  });
  if (samples.length > 0) {
    lines.push("角色在正文中的已确认本人对白示例（请贴近这种用词和断句，不要照抄原句）：");
    for (const sample of samples) {
      const emotionTag = sample.emotion ? `（${sample.emotion}）` : "";
      lines.push(`- 第${sample.chapterOrder}章${emotionTag}：「${sample.quote}」`);
    }
  } else {
    lines.push("当前暂无可靠归属的本人正文对白样例，请直接贴合上述题材年代、说话底色与作品风格，用自然口语作答，不要套用他人语气。");
  }

  return lines.join("\n");
}
