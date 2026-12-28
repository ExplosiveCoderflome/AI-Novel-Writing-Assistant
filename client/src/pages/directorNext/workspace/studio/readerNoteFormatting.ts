import type {
  IndependentReaderChapterMemory,
  VerifiedQuoteMatch,
} from "@ai-novel/shared/types/novel";

export interface ParsedReaderSpeculation {
  kind: "speculation" | "gap" | "misreading" | "note";
  text: string;
}

export interface StructuredReaderObservation {
  kind: "observed" | "speculated" | "insufficient_evidence";
  statement: string;
}

/** Legacy prefix parsing — only for historical string notes that lack structured observation kinds. */
const SPECULATION_PREFIX = /^(?:猜测|推测|猜想|speculation|guess)\s*[：:]\s*/i;
const GAP_PREFIX = /^(?:信息不足|缺少信息|未交代|信息缺失|missing\s*info|insufficient\s*info|gap)\s*[：:]\s*/i;
const MISREADING_PREFIX = /^(?:可能误解|误解|理解偏差|possible\s*misreading|misreading|misunderstanding)\s*[：:]\s*/i;

function mapObservationKind(
  kind: StructuredReaderObservation["kind"],
): ParsedReaderSpeculation["kind"] | null {
  switch (kind) {
    case "speculated":
      return "speculation";
    case "insufficient_evidence":
      return "gap";
    case "observed":
      return null;
  }
}

/**
 * Prefer structured observation classification from the model/schema.
 * Falls back to legacy prefix parsing only when no structured observations are present.
 */
export function resolveReaderAttentionNotes(input: {
  observations?: readonly StructuredReaderObservation[] | null;
  speculationsAndMisunderstandings?: readonly string[] | null;
}): ParsedReaderSpeculation[] {
  const structured = (input.observations ?? [])
    .map((item) => {
      const kind = mapObservationKind(item.kind);
      const text = item.statement.trim();
      if (!kind || !text) return null;
      return { kind, text } satisfies ParsedReaderSpeculation;
    })
    .filter((item): item is ParsedReaderSpeculation => item !== null);

  if (structured.length > 0) {
    return structured;
  }

  return (input.speculationsAndMisunderstandings ?? []).map(parseReaderSpeculationItem);
}

export function resolveChapterReaderAttentionNotes(
  memory: Pick<IndependentReaderChapterMemory, "observations" | "speculationsAndMisunderstandings">,
): ParsedReaderSpeculation[] {
  return resolveReaderAttentionNotes({
    observations: memory.observations,
    speculationsAndMisunderstandings: memory.speculationsAndMisunderstandings,
  });
}

/**
 * Legacy fallback for historical free-text notes that embedded classification in Chinese/English prefixes.
 * New paths should pass structured `observations` through `resolveReaderAttentionNotes` instead.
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
