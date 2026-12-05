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

/**
 * Verifies that an evidence quote appears verbatim in source text, tolerating only
 * whitespace differences and outer quotation marks / leading-trailing ellipsis added
 * by models when citing prose. Never alters interior characters or accepts fabrications.
 */
export function matchesSourceText(source: string, quote?: string | null): boolean {
  if (!quote) return false;
  const compactQuote = compactText(quote);
  if (!compactQuote) return false;
  const compactSource = compactText(source);
  if (compactSource.includes(compactQuote)) return true;
  const unwrapped = stripOuterQuoteDecorators(compactQuote);
  if (!unwrapped || unwrapped === compactQuote) return false;
  if (unwrapped.length < Math.min(2, compactQuote.length)) return false;
  return compactSource.includes(unwrapped);
}
