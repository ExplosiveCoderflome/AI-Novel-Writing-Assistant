export interface ParagraphSliceLike {
  index: number;
  text: string;
}

export interface LocatedProseEvidence {
  paragraphIndex: number;
  matchedQuote: string;
}

function normalizeForMatch(text: string): string {
  return text
    .replace(/[\s\u3000]+/g, "")
    .replace(/[“”"'‘’`·，。！？、；：（）()【】[\]《》…—\-,.!?;:]/g, "")
    .toLowerCase();
}

function extractCandidateFragments(quote: string): string[] {
  const cleaned = quote.replace(/^[「『“"']+|[」』”"']+$/g, "").trim();
  if (!cleaned) return [];
  const clauses = cleaned
    .split(/[。！？；\n]/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 6)
    .sort((left, right) => right.length - left.length);
  return [cleaned, ...clauses];
}

export function locateEvidenceParagraph(
  paragraphs: ParagraphSliceLike[],
  quotes: string[],
): LocatedProseEvidence | null {
  if (!paragraphs.length || !quotes.length) return null;

  for (const quote of quotes) {
    const trimmed = quote.trim();
    if (!trimmed) continue;
    const direct = paragraphs.find((paragraph) => paragraph.text.includes(trimmed));
    if (direct) {
      return { paragraphIndex: direct.index, matchedQuote: trimmed };
    }
  }

  const normalizedParagraphs = paragraphs.map((paragraph) => ({
    index: paragraph.index,
    normalized: normalizeForMatch(paragraph.text),
  }));

  for (const quote of quotes) {
    const fragments = extractCandidateFragments(quote);
    for (const fragment of fragments) {
      const normalizedFragment = normalizeForMatch(fragment);
      if (normalizedFragment.length < 5) continue;
      const found = normalizedParagraphs.find((paragraph) => paragraph.normalized.includes(normalizedFragment));
      if (found) {
        return { paragraphIndex: found.index, matchedQuote: fragment };
      }
    }
  }

  let bestScore = 0;
  let bestParagraphIndex: number | null = null;
  let bestQuote = "";

  for (const quote of quotes) {
    const normalizedQuote = normalizeForMatch(quote);
    if (normalizedQuote.length < 6) continue;
    const grams = new Set<string>();
    for (let i = 0; i <= normalizedQuote.length - 4; i += 2) {
      grams.add(normalizedQuote.slice(i, i + 4));
    }
    if (grams.size === 0) continue;

    for (const paragraph of normalizedParagraphs) {
      let hits = 0;
      for (const gram of grams) {
        if (paragraph.normalized.includes(gram)) hits += 1;
      }
      const ratio = hits / grams.size;
      if (hits >= 2 && ratio > bestScore && ratio >= 0.35) {
        bestScore = ratio;
        bestParagraphIndex = paragraph.index;
        bestQuote = quote;
      }
    }
  }

  if (bestParagraphIndex != null) {
    return { paragraphIndex: bestParagraphIndex, matchedQuote: bestQuote };
  }
  return null;
}
