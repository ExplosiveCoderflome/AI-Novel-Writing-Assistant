export interface ParagraphSliceLike {
  index: number;
  text: string;
}

export interface LocatedProseEvidence {
  paragraphIndex: number;
  matchedQuote: string;
  ambiguous: boolean;
  candidateParagraphIndices: number[];
  matchMode: "exact" | "normalized" | "fuzzy";
}

interface CandidateMatchSet {
  quote: string;
  indices: number[];
  specificity: number;
  matchMode: "exact" | "normalized";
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

function uniqueSortedQuotes(quotes: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: Array<{ text: string; normLen: number; rawLen: number; order: number }> = [];
  for (let i = 0; i < quotes.length; i += 1) {
    const trimmed = quotes[i]?.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push({
      text: trimmed,
      normLen: normalizeForMatch(trimmed).length,
      rawLen: trimmed.length,
      order: i,
    });
  }
  cleaned.sort((a, b) => (b.normLen - a.normLen) || (b.rawLen - a.rawLen) || (a.order - b.order));
  return cleaned.map((item) => item.text);
}

function intersectCandidateSets(matchSets: CandidateMatchSet[]): CandidateMatchSet | null {
  if (matchSets.length < 2) return null;
  let current = matchSets[0].indices;
  let bestQuote = matchSets[0].quote;
  let bestMode = matchSets[0].matchMode;
  for (let i = 1; i < matchSets.length; i += 1) {
    const setB = new Set(matchSets[i].indices);
    const next = current.filter((idx) => setB.has(idx));
    if (next.length > 0 && next.length < current.length) {
      current = next;
      if (matchSets[i].specificity > normalizeForMatch(bestQuote).length) {
        bestQuote = matchSets[i].quote;
        bestMode = matchSets[i].matchMode;
      }
      if (current.length === 1) {
        return {
          quote: bestQuote,
          indices: current,
          specificity: normalizeForMatch(bestQuote).length,
          matchMode: bestMode,
        };
      }
    }
  }
  return current.length < matchSets[0].indices.length
    ? {
      quote: bestQuote,
      indices: current,
      specificity: normalizeForMatch(bestQuote).length,
      matchMode: bestMode,
    }
    : null;
}

function pickTightestAmbiguous(candidates: CandidateMatchSet[]): CandidateMatchSet | null {
  if (!candidates.length) return null;
  const sorted = candidates.slice().sort((a, b) => (
    (a.indices.length - b.indices.length)
    || (b.specificity - a.specificity)
    || (a.matchMode === "exact" ? -1 : 1) - (b.matchMode === "exact" ? -1 : 1)
  ));
  return sorted[0] ?? null;
}

function resolveUniqueMatchAgainstPriorSets(
  targetIndex: number,
  matchedQuote: string,
  matchMode: "exact" | "normalized",
  priorSets: CandidateMatchSet[],
): LocatedProseEvidence {
  const compatibleWithAllPrior = priorSets.length === 0
    || priorSets.every((set) => set.indices.includes(targetIndex));
  if (compatibleWithAllPrior) {
    return {
      paragraphIndex: targetIndex,
      matchedQuote,
      ambiguous: false,
      candidateParagraphIndices: [targetIndex],
      matchMode,
    };
  }
  const primarySet = priorSets[0];
  const combinedIndices = [...new Set([
    ...priorSets.flatMap((set) => set.indices),
    targetIndex,
  ])].sort((a, b) => a - b);
  return {
    paragraphIndex: combinedIndices[0],
    matchedQuote: primarySet.quote,
    ambiguous: true,
    candidateParagraphIndices: combinedIndices,
    matchMode: primarySet.matchMode,
  };
}

export function locateEvidenceParagraph(
  paragraphs: ParagraphSliceLike[],
  quotes: string[],
): LocatedProseEvidence | null {
  if (!paragraphs.length || !quotes.length) return null;

  const orderedQuotes = uniqueSortedQuotes(quotes);
  if (!orderedQuotes.length) return null;

  const exactMatchSets: CandidateMatchSet[] = [];
  for (const trimmed of orderedQuotes) {
    const matched = paragraphs
      .filter((paragraph) => paragraph.text.includes(trimmed))
      .map((paragraph) => paragraph.index);
    if (matched.length === 1) {
      return resolveUniqueMatchAgainstPriorSets(matched[0], trimmed, "exact", exactMatchSets);
    }
    if (matched.length > 1) {
      exactMatchSets.push({
        quote: trimmed,
        indices: matched,
        specificity: normalizeForMatch(trimmed).length,
        matchMode: "exact",
      });
    }
  }

  const exactIntersection = intersectCandidateSets(exactMatchSets);
  if (exactIntersection && exactIntersection.indices.length === 1) {
    return {
      paragraphIndex: exactIntersection.indices[0],
      matchedQuote: exactIntersection.quote,
      ambiguous: false,
      candidateParagraphIndices: exactIntersection.indices,
      matchMode: "exact",
    };
  }

  const normalizedParagraphs = paragraphs.map((paragraph) => ({
    index: paragraph.index,
    normalized: normalizeForMatch(paragraph.text),
  }));

  const normalizedMatchSets: CandidateMatchSet[] = [];
  const fullFragments: Array<{ fragment: string; normalized: string }> = [];
  const clauseFragments: Array<{ fragment: string; normalized: string }> = [];
  const seenNormalized = new Set<string>();

  for (const quote of orderedQuotes) {
    const [full, ...clauses] = extractCandidateFragments(quote);
    if (full) {
      const normalized = normalizeForMatch(full);
      if (normalized.length >= 5 && !seenNormalized.has(normalized)) {
        seenNormalized.add(normalized);
        fullFragments.push({ fragment: full, normalized });
      }
    }
    for (const clause of clauses) {
      const normalized = normalizeForMatch(clause);
      if (normalized.length >= 5 && !seenNormalized.has(normalized)) {
        seenNormalized.add(normalized);
        clauseFragments.push({ fragment: clause, normalized });
      }
    }
  }

  fullFragments.sort((a, b) => b.normalized.length - a.normalized.length);
  clauseFragments.sort((a, b) => b.normalized.length - a.normalized.length);

  for (const entry of [...fullFragments, ...clauseFragments]) {
    const matched = normalizedParagraphs
      .filter((paragraph) => paragraph.normalized.includes(entry.normalized))
      .map((paragraph) => paragraph.index);
    if (matched.length === 1) {
      const priorSets = [...exactMatchSets, ...normalizedMatchSets];
      return resolveUniqueMatchAgainstPriorSets(matched[0], entry.fragment, "normalized", priorSets);
    }
    if (matched.length > 1) {
      normalizedMatchSets.push({
        quote: entry.fragment,
        indices: matched,
        specificity: entry.normalized.length,
        matchMode: "normalized",
      });
    }
  }

  const combinedMatchSets = [...exactMatchSets, ...normalizedMatchSets];
  const combinedIntersection = intersectCandidateSets(combinedMatchSets);
  if (combinedIntersection && combinedIntersection.indices.length === 1) {
    return {
      paragraphIndex: combinedIntersection.indices[0],
      matchedQuote: combinedIntersection.quote,
      ambiguous: false,
      candidateParagraphIndices: combinedIntersection.indices,
      matchMode: combinedIntersection.matchMode,
    };
  }

  const ambiguousPool = combinedIntersection
    ? [combinedIntersection, ...combinedMatchSets]
    : combinedMatchSets;
  const bestAmbiguous = pickTightestAmbiguous(ambiguousPool);
  if (bestAmbiguous) {
    let candidateIndices = bestAmbiguous.indices;
    if (!combinedIntersection && combinedMatchSets.length > 1) {
      const baseSet = new Set(bestAmbiguous.indices);
      const disjointExtras = combinedMatchSets
        .filter((set) => set.indices.every((idx) => !baseSet.has(idx)))
        .flatMap((set) => set.indices);
      if (disjointExtras.length > 0) {
        candidateIndices = [...new Set([...bestAmbiguous.indices, ...disjointExtras])].sort((a, b) => a - b);
      }
    }
    return {
      paragraphIndex: candidateIndices[0],
      matchedQuote: bestAmbiguous.quote,
      ambiguous: true,
      candidateParagraphIndices: candidateIndices,
      matchMode: bestAmbiguous.matchMode,
    };
  }

  let bestScore = 0;
  let bestParagraphIndices: number[] = [];
  let bestQuote = "";

  for (const quote of orderedQuotes) {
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
      if (hits >= 2 && ratio >= 0.35) {
        if (ratio > bestScore + 0.001) {
          bestScore = ratio;
          bestParagraphIndices = [paragraph.index];
          bestQuote = quote;
        } else if (Math.abs(ratio - bestScore) <= 0.001 && !bestParagraphIndices.includes(paragraph.index)) {
          bestParagraphIndices.push(paragraph.index);
        }
      }
    }
  }

  if (bestParagraphIndices.length > 0) {
    bestParagraphIndices.sort((a, b) => a - b);
    return {
      paragraphIndex: bestParagraphIndices[0],
      matchedQuote: bestQuote,
      ambiguous: bestParagraphIndices.length > 1,
      candidateParagraphIndices: bestParagraphIndices,
      matchMode: "fuzzy",
    };
  }
  return null;
}
