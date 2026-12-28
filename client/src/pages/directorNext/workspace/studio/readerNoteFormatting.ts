import type { VerifiedQuoteMatch } from "@ai-novel/shared/types/novel";

export interface ParsedReaderSpeculation {
  kind: "speculation" | "gap" | "misreading" | "note";
  text: string;
}

const SPECULATION_PREFIX = /^(?:猜测|推测|猜想|speculation|guess)\s*[：:]\s*/i;
const GAP_PREFIX = /^(?:信息不足|缺少信息|未交代|信息缺失|missing\s*info|insufficient\s*info|gap)\s*[：:]\s*/i;
const MISREADING_PREFIX = /^(?:可能误解|误解|理解偏差|misreading|misunderstanding)\s*[：:]\s*/i;

/**
 * Strips repetitive AI-emitted prefixes ("猜测：", "信息不足：") into a structured semantic kind
 * so the UI can display crisp, low-fatigue bullets instead of a semicolon-joined wall of text.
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
