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
const ATTRIBUTED_VOICE_QUOTE_PATTERN = /^原句对白：[“「『"](.+)[”」』"](?:\[v:([0-9a-f]{12,64}(?:-[0-9a-f]{12,64})?)\])?$/;
const VOICE_QUOTE_VERSION_TAG_PATTERN = /\[v:[0-9a-f]{12,64}(?:-[0-9a-f]{12,64})?\]$/;
const OPENING_QUOTE_PREFIX_PATTERN = /^[“「『"']/;

function compact(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeForProseMatch(value: string): string {
  return value.replace(/\s+/g, "").trim();
}

function hashNormalizedParagraph(normalizedParagraph: string): string {
  // Deterministic 64-bit (two independent 32-bit FNV-1a lanes) fingerprint with no Node builtin dependency.
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < normalizedParagraph.length; i += 1) {
    const code = normalizedParagraph.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function findMatchingQuoteParagraphHashes(
  quote: string,
  chapterContent: string | null | undefined,
): string[] {
  const cleaned = cleanSpokenQuote(quote);
  if (cleaned.length < 4 || cleaned.length > 140) {
    return [];
  }
  const normalizedQuote = normalizeForProseMatch(cleaned);
  if (!normalizedQuote) {
    return [];
  }
  const paragraphs = String(chapterContent ?? "")
    .split(/\r?\n+/)
    .map((paragraph) => normalizeForProseMatch(paragraph))
    .filter(Boolean);
  const hashes: string[] = [];
  for (let i = 0; i < paragraphs.length; i += 1) {
    const paragraph = paragraphs[i];
    if (!paragraph.includes(normalizedQuote)) {
      continue;
    }
    const quoteHash = hashNormalizedParagraph(paragraph);
    if (OPENING_QUOTE_PREFIX_PATTERN.test(paragraph) && i > 0) {
      hashes.push(`${quoteHash}-${hashNormalizedParagraph(paragraphs[i - 1])}`);
    } else {
      hashes.push(quoteHash);
    }
  }
  return hashes;
}

export function computeVoiceQuoteParagraphHash(
  quote: string | null | undefined,
  chapterContent: string | null | undefined,
): string | null {
  const hashes = findMatchingQuoteParagraphHashes(String(quote ?? ""), chapterContent);
  return hashes[0] ?? null;
}

export function cleanSpokenQuote(value: string | null | undefined): string {
  return compact(value).replace(/^[“「『"']+|[”」』"']+$/g, "").trim();
}

export function stripAttributedVoiceQuoteVersionTag(entry: string): string {
  return compact(entry).replace(VOICE_QUOTE_VERSION_TAG_PATTERN, "").trim();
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

export function encodeAttributedVoiceQuote(
  quote: string,
  chapterContent?: string | null,
): string {
  const cleaned = cleanSpokenQuote(quote);
  const base = `原句对白：「${cleaned}」`;
  if (chapterContent !== undefined && chapterContent !== null) {
    const versionHash = computeVoiceQuoteParagraphHash(cleaned, chapterContent);
    if (versionHash) {
      return `${base}[v:${versionHash}]`;
    }
  }
  return base;
}

export function mergeVerifiedVoiceEvidence(
  evidence: readonly string[],
  spokenQuotes: readonly string[] | undefined,
  chapterContent: string | null | undefined,
): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const entry of evidence) {
    const text = compact(entry);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    merged.push(text);
  }
  if (!spokenQuotes?.length || !chapterContent?.trim()) {
    return merged;
  }
  for (const rawQuote of spokenQuotes) {
    const quote = cleanSpokenQuote(rawQuote);
    if (!isQuoteVerifiedInChapterContent(quote, chapterContent)) {
      continue;
    }
    const encoded = encodeAttributedVoiceQuote(quote, chapterContent);
    if (seen.has(encoded)) continue;
    seen.add(encoded);
    merged.push(encoded);
  }
  return merged;
}

export function extractAttributedVoiceQuotesFromEvidence(
  evidenceList: readonly string[],
  chapterContent?: string | null,
  options?: { rejectUnversioned?: boolean },
): string[] {
  const seen = new Set<string>();
  const quotes: string[] = [];
  for (const item of evidenceList) {
    const match = ATTRIBUTED_VOICE_QUOTE_PATTERN.exec(compact(item));
    if (!match) continue;
    const cleaned = cleanSpokenQuote(match[1]);
    const versionHash = match[2] ?? null;
    if (cleaned.length < 4 || cleaned.length > 140 || seen.has(cleaned)) continue;
    if (chapterContent !== undefined) {
      if (!isQuoteVerifiedInChapterContent(cleaned, chapterContent)) {
        continue;
      }
      if (versionHash) {
        const currentHashes = findMatchingQuoteParagraphHashes(cleaned, chapterContent);
        if (!currentHashes.includes(versionHash)) {
          continue;
        }
      } else if (options?.rejectUnversioned) {
        continue;
      }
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
