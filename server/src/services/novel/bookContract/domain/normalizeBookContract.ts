import {
  normalizeScopedRedLines,
  type RawRedLineEntry,
} from "@ai-novel/shared/types/bookContractRedLines";
import type { BookContractDraft } from "@ai-novel/shared/types/novelWorkflow";

export type RawBookContractDraftInput = Omit<BookContractDraft, "absoluteRedLines" | "scopedAbsoluteRedLines"> & {
  absoluteRedLines: readonly RawRedLineEntry[];
  scopedAbsoluteRedLines?: readonly RawRedLineEntry[];
};

export function normalizeBookContract(parsed: RawBookContractDraftInput): BookContractDraft {
  const scopedAbsoluteRedLines = normalizeScopedRedLines(
    parsed.scopedAbsoluteRedLines ?? parsed.absoluteRedLines,
    6,
  );
  return {
    readingPromise: parsed.readingPromise.trim(),
    protagonistFantasy: parsed.protagonistFantasy.trim(),
    coreSellingPoint: parsed.coreSellingPoint.trim(),
    chapter3Payoff: parsed.chapter3Payoff.trim(),
    chapter10Payoff: parsed.chapter10Payoff.trim(),
    chapter30Payoff: parsed.chapter30Payoff.trim(),
    escalationLadder: parsed.escalationLadder.trim(),
    relationshipMainline: parsed.relationshipMainline.trim(),
    absoluteRedLines: scopedAbsoluteRedLines.map((item) => item.text),
    scopedAbsoluteRedLines,
  };
}
