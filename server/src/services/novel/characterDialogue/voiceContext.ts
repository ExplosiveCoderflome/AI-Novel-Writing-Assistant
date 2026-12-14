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

export type SpokenQuoteEvidenceInput =
  | string
  | {
      quote: string;
      attributionExcerpt?: string | null;
    };

const MIN_VERIFIED_SAMPLE_CONFIDENCE = 0.7;
const ATTRIBUTED_VOICE_QUOTE_PATTERN = /^原句对白：[“「『"](.+)[”」』"](?:\[v:([0-9a-f]{12,64}(?:-(?:[pnb])?[0-9a-f]{12,64}){0,2})\])?$/;
const VOICE_QUOTE_VERSION_TAG_PATTERN = /\[v:[0-9a-f]{12,64}(?:-(?:[pnb])?[0-9a-f]{12,64}){0,2}\]$/;
const QUOTED_SPAN_PATTERN = /[“「『"][^”」』"]*[”」』"]/g;
const PURE_PUNCTUATION_PATTERN = /^[\s，。！？、；：…—\-,.!?:;()（）【】《》“”「」『』"']*$/;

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

function splitNormalizedParagraphs(chapterContent: string | null | undefined): string[] {
  return String(chapterContent ?? "")
    .split(/\r?\n+/)
    .map((paragraph) => normalizeForProseMatch(paragraph))
    .filter(Boolean);
}

function isStandaloneDialogueParagraph(normalizedParagraph: string): boolean {
  const outsideQuotes = normalizedParagraph.replace(QUOTED_SPAN_PATTERN, "");
  return PURE_PUNCTUATION_PATTERN.test(outsideQuotes);
}

function buildVersionTagForAnchor(
  paragraphs: readonly string[],
  quoteIndex: number,
  includePrev: boolean,
  includeNext: boolean,
): string {
  const quoteHash = hashNormalizedParagraph(paragraphs[quoteIndex]);
  const hasPrev = includePrev && quoteIndex > 0;
  const hasNext = includeNext && quoteIndex + 1 < paragraphs.length;
  if (hasPrev && hasNext) {
    return `${quoteHash}-b${hashNormalizedParagraph(paragraphs[quoteIndex - 1])}-${hashNormalizedParagraph(paragraphs[quoteIndex + 1])}`;
  }
  if (hasPrev) {
    return `${quoteHash}-p${hashNormalizedParagraph(paragraphs[quoteIndex - 1])}`;
  }
  if (hasNext) {
    return `${quoteHash}-n${hashNormalizedParagraph(paragraphs[quoteIndex + 1])}`;
  }
  return quoteHash;
}

function verifyVoiceQuoteVersionTag(
  cleanedQuote: string,
  versionTag: string,
  chapterContent: string | null | undefined,
): boolean {
  const normalizedQuote = normalizeForProseMatch(cleanedQuote);
  if (!normalizedQuote) {
    return false;
  }
  const paragraphs = splitNormalizedParagraphs(chapterContent);
  const bothMatch = /^([0-9a-f]{12,64})-b([0-9a-f]{12,64})-([0-9a-f]{12,64})$/.exec(versionTag);
  const nextMatch = /^([0-9a-f]{12,64})-n([0-9a-f]{12,64})$/.exec(versionTag);
  const prevMatch = !bothMatch && !nextMatch
    ? /^([0-9a-f]{12,64})-p?([0-9a-f]{12,64})$/.exec(versionTag)
    : null;

  for (let i = 0; i < paragraphs.length; i += 1) {
    if (!paragraphs[i].includes(normalizedQuote)) {
      continue;
    }
    const quoteHash = hashNormalizedParagraph(paragraphs[i]);
    if (bothMatch) {
      if (
        quoteHash === bothMatch[1]
        && i > 0 && hashNormalizedParagraph(paragraphs[i - 1]) === bothMatch[2]
        && i + 1 < paragraphs.length && hashNormalizedParagraph(paragraphs[i + 1]) === bothMatch[3]
      ) {
        return true;
      }
      continue;
    }
    if (nextMatch) {
      if (
        quoteHash === nextMatch[1]
        && i + 1 < paragraphs.length
        && hashNormalizedParagraph(paragraphs[i + 1]) === nextMatch[2]
      ) {
        return true;
      }
      continue;
    }
    if (prevMatch) {
      if (
        quoteHash === prevMatch[1]
        && i > 0
        && hashNormalizedParagraph(paragraphs[i - 1]) === prevMatch[2]
      ) {
        return true;
      }
      continue;
    }
    if (quoteHash === versionTag) {
      return true;
    }
  }
  return false;
}

export function computeVoiceQuoteParagraphHash(
  quote: string | null | undefined,
  chapterContent: string | null | undefined,
  attributionExcerpt?: string | null,
): string | null {
  const cleaned = cleanSpokenQuote(quote);
  if (cleaned.length < 4 || cleaned.length > 140) {
    return null;
  }
  const normalizedQuote = normalizeForProseMatch(cleaned);
  if (!normalizedQuote) {
    return null;
  }
  const paragraphs = splitNormalizedParagraphs(chapterContent);
  const matchingIndices: number[] = [];
  for (let i = 0; i < paragraphs.length; i += 1) {
    if (paragraphs[i].includes(normalizedQuote)) {
      matchingIndices.push(i);
    }
  }
  if (matchingIndices.length === 0) {
    return null;
  }

  const attributionSegments = String(attributionExcerpt ?? "")
    .split(/\r?\n+/)
    .map((segment) => normalizeForProseMatch(segment))
    .filter((segment) => segment.length >= 2);

  if (attributionSegments.length > 0) {
    const matchedTags: string[] = [];
    for (const i of matchingIndices) {
      let allMatched = true;
      let includePrev = false;
      let includeNext = false;
      for (const segment of attributionSegments) {
        if (paragraphs[i].includes(segment)) {
          continue;
        }
        if (i > 0 && paragraphs[i - 1].includes(segment)) {
          includePrev = true;
          continue;
        }
        if (i + 1 < paragraphs.length && paragraphs[i + 1].includes(segment)) {
          includeNext = true;
          continue;
        }
        if (i > 0 && `${paragraphs[i - 1]}${paragraphs[i]}`.includes(segment)) {
          includePrev = true;
          continue;
        }
        if (i + 1 < paragraphs.length && `${paragraphs[i]}${paragraphs[i + 1]}`.includes(segment)) {
          includeNext = true;
          continue;
        }
        if (
          i > 0
          && i + 1 < paragraphs.length
          && `${paragraphs[i - 1]}${paragraphs[i]}${paragraphs[i + 1]}`.includes(segment)
        ) {
          includePrev = true;
          includeNext = true;
          continue;
        }
        allMatched = false;
        break;
      }
      if (allMatched) {
        if (isStandaloneDialogueParagraph(paragraphs[i]) && !includePrev && !includeNext) {
          matchedTags.push(buildVersionTagForAnchor(paragraphs, i, i > 0, i + 1 < paragraphs.length));
        } else {
          matchedTags.push(buildVersionTagForAnchor(paragraphs, i, includePrev, includeNext));
        }
      }
    }
    // Fail closed if attributionExcerpt matches zero or multiple ambiguous paragraphs in chapter prose.
    return matchedTags.length === 1 ? matchedTags[0] : null;
  }

  // Fail closed when the same quote appears multiple times in the chapter without an attributionExcerpt
  // to uniquely identify the speaker's paragraph.
  if (matchingIndices.length > 1) {
    return null;
  }

  const firstIndex = matchingIndices[0];
  if (!isStandaloneDialogueParagraph(paragraphs[firstIndex])) {
    return buildVersionTagForAnchor(paragraphs, firstIndex, false, false);
  }
  return buildVersionTagForAnchor(paragraphs, firstIndex, firstIndex > 0, firstIndex + 1 < paragraphs.length);
}

export function cleanSpokenQuote(value: string | null | undefined): string {
  return compact(value).replace(/^[“「『"']+|[”」』"']+$/g, "").trim();
}

export function stripAttributedVoiceQuoteVersionTag(entry: string): string {
  return compact(entry).replace(VOICE_QUOTE_VERSION_TAG_PATTERN, "").trim();
}

function verifyMindEvidenceEntries(
  evidenceList: readonly string[],
  options: {
    sourceChapterContent?: string | null;
    sourceChapterHumanEditedAt?: Date | string | null;
    snapshotUpdatedAt?: Date | string | null;
  } | undefined,
  stripVersionTag: boolean,
): string[] {
  const editedAtMs = options?.sourceChapterHumanEditedAt
    ? new Date(options.sourceChapterHumanEditedAt).getTime()
    : Number.NaN;
  const snapshotUpdatedAtMs = options?.snapshotUpdatedAt
    ? new Date(options.snapshotUpdatedAt).getTime()
    : Number.NaN;
  const rejectUnversioned = Number.isFinite(editedAtMs)
    && (!Number.isFinite(snapshotUpdatedAtMs) || editedAtMs > snapshotUpdatedAtMs);
  const hasChapterContent = options?.sourceChapterContent !== undefined;
  const filtered: string[] = [];

  for (const rawEntry of evidenceList) {
    const text = compact(rawEntry);
    if (!text) continue;
    const match = ATTRIBUTED_VOICE_QUOTE_PATTERN.exec(text);
    if (!match) {
      filtered.push(text);
      continue;
    }
    const cleaned = cleanSpokenQuote(match[1]);
    const versionHash = match[2] ?? null;
    if (cleaned.length < 4 || cleaned.length > 140) {
      continue;
    }
    if (hasChapterContent) {
      if (!isQuoteVerifiedInChapterContent(cleaned, options?.sourceChapterContent)) {
        continue;
      }
      if (versionHash) {
        if (!verifyVoiceQuoteVersionTag(cleaned, versionHash, options?.sourceChapterContent)) {
          continue;
        }
      } else if (rejectUnversioned) {
        continue;
      }
    }
    filtered.push(stripVersionTag ? stripAttributedVoiceQuoteVersionTag(text) : text);
  }
  return filtered;
}

export function filterVerifiedMindEvidence(
  evidenceList: readonly string[],
  options?: {
    sourceChapterContent?: string | null;
    sourceChapterHumanEditedAt?: Date | string | null;
    snapshotUpdatedAt?: Date | string | null;
  },
): string[] {
  return verifyMindEvidenceEntries(evidenceList, options, true);
}

/**
 * Verifies mind evidence entries against current prose while preserving the internal `[v:...]`
 * anchor tag on valid voice quotes so persistence re-verification does not strip tags.
 */
export function retainVerifiedRawMindEvidence(
  evidenceList: readonly string[],
  options?: {
    sourceChapterContent?: string | null;
    sourceChapterHumanEditedAt?: Date | string | null;
    snapshotUpdatedAt?: Date | string | null;
  },
): string[] {
  return verifyMindEvidenceEntries(evidenceList, options, false);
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
  attributionExcerpt?: string | null,
): string {
  const cleaned = cleanSpokenQuote(quote);
  const base = `原句对白：「${cleaned}」`;
  if (chapterContent !== undefined && chapterContent !== null) {
    const versionHash = computeVoiceQuoteParagraphHash(cleaned, chapterContent, attributionExcerpt);
    if (versionHash) {
      return `${base}[v:${versionHash}]`;
    }
  }
  return base;
}

export function mergeVerifiedVoiceEvidence(
  evidence: readonly string[],
  spokenQuotes: readonly SpokenQuoteEvidenceInput[] | undefined,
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
  for (const rawEntry of spokenQuotes) {
    const rawQuote = typeof rawEntry === "string" ? rawEntry : rawEntry?.quote;
    const attributionExcerpt = typeof rawEntry === "string" ? undefined : rawEntry?.attributionExcerpt;
    const quote = cleanSpokenQuote(rawQuote);
    if (!isQuoteVerifiedInChapterContent(quote, chapterContent)) {
      continue;
    }
    const versionHash = computeVoiceQuoteParagraphHash(quote, chapterContent, attributionExcerpt);
    if (!versionHash) {
      continue;
    }
    const encoded = `原句对白：「${quote}」[v:${versionHash}]`;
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
        if (!verifyVoiceQuoteVersionTag(cleaned, versionHash, chapterContent)) {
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
