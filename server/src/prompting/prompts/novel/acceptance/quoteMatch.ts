const OUTER_QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["\"", "\""],
  ["'", "'"],
  ["“", "”"],
  ["‘", "’"],
  ["「", "」"],
  ["『", "』"],
  ["《", "》"],
];

function compactText(value: string): string {
  return value.replace(/\s+/gu, "");
}

function stripOuterQuoteDecorators(compact: string): string {
  let current = compact;
  for (let pass = 0; pass < 4; pass += 1) {
    const before = current;
    current = current.replace(/^(?:\.{3,}|…+)+/u, "").replace(/(?:\.{3,}|…+)+$/u, "");
    for (const [open, close] of OUTER_QUOTE_PAIRS) {
      if (current.length > open.length + close.length && current.startsWith(open) && current.endsWith(close)) {
        current = current.slice(open.length, current.length - close.length);
      }
    }
    if (current === before) break;
  }
  return current;
}

function normalizeTypographicPunctuation(compact: string): string {
  return compact
    .replace(/[“”「」『』]/gu, "\"")
    .replace(/[‘’]/gu, "'")
    .replace(/…+|\.{3,}/gu, "...")
    .replace(/—+|-{2,}/gu, "--")
    .replace(/，/gu, ",")
    .replace(/：/gu, ":")
    .replace(/；/gu, ";")
    .replace(/！/gu, "!")
    .replace(/？/gu, "?")
    .replace(/（/gu, "(")
    .replace(/）/gu, ")");
}

/**
 * Verifies that an evidence quote appears verbatim in source text, tolerating only
 * whitespace differences, outer quotation marks / leading-trailing ellipsis, and
 * equivalent typographic punctuation variants (e.g. curly vs straight quotes,
 * fullwidth vs halfwidth punctuation). Never alters words or accepts fabrications.
 */
export function matchesSourceText(source: string, quote?: string | null): boolean {
  if (!quote) return false;
  const compactQuote = compactText(quote);
  if (!compactQuote) return false;
  const compactSource = compactText(source);
  if (compactSource.includes(compactQuote)) return true;
  const unwrapped = stripOuterQuoteDecorators(compactQuote);
  if (unwrapped && unwrapped !== compactQuote && unwrapped.length >= Math.min(2, compactQuote.length)) {
    if (compactSource.includes(unwrapped)) return true;
  }
  const normalizedSource = normalizeTypographicPunctuation(compactSource);
  const normalizedQuote = normalizeTypographicPunctuation(compactQuote);
  if (normalizedSource.includes(normalizedQuote)) return true;
  const normalizedUnwrapped = normalizeTypographicPunctuation(unwrapped || compactQuote);
  if (!normalizedUnwrapped || normalizedUnwrapped.length < Math.min(2, normalizedQuote.length)) return false;
  return normalizedSource.includes(normalizedUnwrapped);
}
