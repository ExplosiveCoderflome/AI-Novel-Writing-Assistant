import type { VerifiedQuoteMatch } from "@ai-novel/shared/types/novel/independentReader";

/**
 * Deterministically verifies reader/editor quotes against the exact saved chapter prose.
 *
 * - Rejects paraphrased, stitched, or hallucinated quotes (e.g., "她用丢失的钥匙开了门"
 *   when prose only says "她进了门").
 * - Locates ALL exact UTF-16 occurrences so repeated quotes can cycle positions cleanly
 *   without guessing or stealing manual cursor focus.
 */
export function verifyExactQuoteInProse(input: {
  chapterId: string;
  chapterOrder: number;
  prose: string;
  exactQuote: string;
}): VerifiedQuoteMatch {
  const quote = input.exactQuote.trim();
  if (quote.length < 2) {
    return {
      chapterId: input.chapterId,
      chapterOrder: input.chapterOrder,
      exactQuote: quote,
      verified: false,
      occurrences: [],
      rejectionReason: "引句过短，无法在正文中可靠定位",
    };
  }

  const occurrences: Array<{ from: number; to: number }> = [];
  let cursor = 0;
  while (cursor <= input.prose.length - quote.length) {
    const idx = input.prose.indexOf(quote, cursor);
    if (idx < 0) break;
    occurrences.push({ from: idx, to: idx + quote.length });
    cursor = idx + 1;
  }

  if (occurrences.length === 0) {
    return {
      chapterId: input.chapterId,
      chapterOrder: input.chapterOrder,
      exactQuote: quote,
      verified: false,
      occurrences: [],
      rejectionReason: "正文中未找到该逐字原句（疑似意译或脑补），已拒绝跳转定位",
    };
  }

  return {
    chapterId: input.chapterId,
    chapterOrder: input.chapterOrder,
    exactQuote: quote,
    verified: true,
    occurrences,
  };
}

export function verifyReaderEvidenceQuotes(input: {
  chapterId: string;
  chapterOrder: number;
  prose: string;
  quotes: Array<string | null | undefined>;
}): {
  verified: VerifiedQuoteMatch[];
  rejected: VerifiedQuoteMatch[];
} {
  const seen = new Set<string>();
  const verified: VerifiedQuoteMatch[] = [];
  const rejected: VerifiedQuoteMatch[] = [];

  for (const raw of input.quotes) {
    const quote = (raw ?? "").trim();
    if (!quote || seen.has(quote)) continue;
    seen.add(quote);
    const result = verifyExactQuoteInProse({
      chapterId: input.chapterId,
      chapterOrder: input.chapterOrder,
      prose: input.prose,
      exactQuote: quote,
    });
    if (result.verified) verified.push(result);
    else rejected.push(result);
  }

  return { verified, rejected };
}
