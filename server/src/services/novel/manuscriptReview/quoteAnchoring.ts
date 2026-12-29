import type { UiMessage } from "@ai-novel/shared/types/api";
import {
  quoteAmbiguousMessage,
  quoteNotFoundMessage,
  quoteTooShortMessage,
} from "./reviewMessages";

export interface QuoteAnchorVerificationResult {
  verified: boolean;
  paragraph: number;
  rejectionReason?: string;
  rejectionReasonUiMessage?: UiMessage;
}

const WHITESPACE_AND_PUNCT_RE = /[\s\u3000.,!?;:'"“”‘’()（）[\]【】、，。！？；：…—\-·]/g;

function normalizeForLooseExactMatch(input: string): string {
  return input.replace(WHITESPACE_AND_PUNCT_RE, "");
}

function paragraphMatchesQuote(paragraphText: string, quote: string): boolean {
  if (!paragraphText || !quote) return false;
  if (paragraphText.includes(quote)) return true;
  const normalizedQuote = normalizeForLooseExactMatch(quote);
  if (normalizedQuote.length < 4) return false;
  const normalizedParagraph = normalizeForLooseExactMatch(paragraphText);
  return normalizedParagraph.includes(normalizedQuote);
}

/**
 * Deterministically anchors and verifies a cited quote against a chapter's paragraph map.
 * - Accepts exact substring match or continuous match ignoring only whitespace/punctuation differences.
 * - Rejects paraphrased, stitched, cross-paragraph, or ambiguous unmatched quotes.
 */
export function anchorAndVerifyQuoteInParagraphs(
  paragraphs: Record<string, string>,
  paragraphNumber: number,
  rawQuote: string,
): QuoteAnchorVerificationResult {
  const quote = rawQuote.trim();
  if (quote.length < 2) {
    const msg = quoteTooShortMessage();
    return {
      verified: false,
      paragraph: paragraphNumber,
      rejectionReason: msg.text,
      rejectionReasonUiMessage: msg.uiMessage,
    };
  }

  const targetText = paragraphs[String(paragraphNumber)];
  if (typeof targetText === "string" && paragraphMatchesQuote(targetText, quote)) {
    return { verified: true, paragraph: paragraphNumber };
  }

  const matchingParagraphs = Object.entries(paragraphs)
    .filter(([, text]) => paragraphMatchesQuote(text, quote))
    .map(([key]) => Number(key))
    .filter((n) => Number.isInteger(n) && n > 0);

  if (matchingParagraphs.length === 1) {
    return { verified: true, paragraph: matchingParagraphs[0] };
  }

  if (matchingParagraphs.length > 1) {
    const msg = quoteAmbiguousMessage(matchingParagraphs);
    return {
      verified: false,
      paragraph: paragraphNumber,
      rejectionReason: msg.text,
      rejectionReasonUiMessage: msg.uiMessage,
    };
  }

  const notFound = quoteNotFoundMessage();
  return {
    verified: false,
    paragraph: paragraphNumber,
    rejectionReason: notFound.text,
    rejectionReasonUiMessage: notFound.uiMessage,
  };
}
