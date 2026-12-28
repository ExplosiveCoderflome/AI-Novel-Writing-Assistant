import type {
  IndependentReaderChapterMemory,
  VerifiedQuoteMatch,
} from "@ai-novel/shared/types/novel";

export interface ParsedReaderSpeculation {
  kind: "speculation" | "gap" | "misreading" | "note";
  text: string;
}

/** Compatibility parsing for free-text notes that carry no structured classification. */
const SPECULATION_PREFIX = /^(?:猜测|推测|猜想|speculation|guess)\s*[：:]\s*/i;
const GAP_PREFIX = /^(?:信息不足|缺少信息|未交代|信息缺失|missing\s*info|insufficient\s*info|gap)\s*[：:]\s*/i;
const MISREADING_PREFIX = /^(?:可能误解|误解|理解偏差|possible\s*misreading|misreading|misunderstanding)\s*[：:]\s*/i;

const OBSERVATION_KINDS: Record<
  IndependentReaderChapterMemory["observations"][number]["kind"],
  ParsedReaderSpeculation["kind"] | null
> = {
  speculated: "speculation",
  insufficient_evidence: "gap",
  observed: null,
};

function noteDedupeKey(text: string): string {
  return text.replace(/\s+/g, " ").replace(/[。.!！?？；;]+$/, "").trim().toLowerCase();
}

/**
 * Shows model-classified `observations` first, then merges in the free-text notes so entries
 * without a structured counterpart (such as possible misreadings) stay visible.
 * Duplicate statements keep their structured classification.
 */
export function resolveChapterReaderAttentionNotes(
  memory: Pick<IndependentReaderChapterMemory, "observations" | "speculationsAndMisunderstandings">,
): ParsedReaderSpeculation[] {
  const notes: ParsedReaderSpeculation[] = [];
  const seen = new Set<string>();
  const append = (note: ParsedReaderSpeculation) => {
    const key = noteDedupeKey(note.text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    notes.push(note);
  };

  for (const observation of memory.observations ?? []) {
    const kind = OBSERVATION_KINDS[observation.kind];
    if (!kind) continue;
    append({ kind, text: parseReaderSpeculationItem(observation.statement).text });
  }
  for (const raw of memory.speculationsAndMisunderstandings ?? []) {
    append(parseReaderSpeculationItem(raw));
  }
  return notes;
}

/**
 * Compatibility fallback for free-text notes that embed classification in Chinese/English prefixes.
 */
export function parseReaderSpeculationItem(raw: string): ParsedReaderSpeculation {
  const trimmed = raw.trim();
  if (GAP_PREFIX.test(trimmed)) {
    return { kind: "gap", text: trimmed.replace(GAP_PREFIX, "").trim() || trimmed };
  }
  if (MISREADING_PREFIX.test(trimmed)) {
    return { kind: "misreading", text: trimmed.replace(MISREADING_PREFIX, "").trim() || trimmed };
  }
  if (SPECULATION_PREFIX.test(trimmed)) {
    return { kind: "speculation", text: trimmed.replace(SPECULATION_PREFIX, "").trim() || trimmed };
  }
  return { kind: "note", text: trimmed };
}

export function dedupeVerifiedQuotes(quotes: VerifiedQuoteMatch[]): VerifiedQuoteMatch[] {
  return [...new Map(quotes.map((quote) => [quote.exactQuote, quote])).values()];
}

export function formatScannableQuote(quote: string, maxChars = 48): string {
  const normalized = quote.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trimEnd()}…`;
}
