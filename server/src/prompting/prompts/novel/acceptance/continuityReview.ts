import { z } from "zod";
import type { ChapterAcceptanceAssessmentOutput, ChapterAcceptancePromptInput } from "../chapterAcceptance.prompts";
import { matchesSourceText } from "./quoteMatch";

export const continuityCheckSchema = z.object({
  subject: z.string().trim().min(1),
  previousFact: z.string().trim().min(1),
  currentFact: z.string().trim().min(1),
  previousEvidence: z.string().trim().min(1).max(600),
  currentEvidence: z.string().trim().min(1).max(600),
  verdict: z.enum(["consistent", "conflict", "uncertain"]),
  reason: z.string().trim().min(1),
  issueCode: z.string().trim().min(1).nullable(),
});

export class ChapterContinuityReviewValidationError extends Error {
  constructor(readonly code: string) {
    const detail = code === "conflict_reference_invalid"
      ? "前后章事实核对未通过（conflict_reference_invalid）：当 continuityChecks[].verdict 为 conflict 时，issueCode 必须非空，且 blockingIssues 中必须存在一条 code 相同、category 为 continuity 的对应问题（不要归入 plot 或漏写）。"
      : `前后章事实核对未通过（${code}），请连续复制对应正文原句并引用对应 continuity 问题编号。`;
    super(detail);
    this.name = "ChapterContinuityReviewValidationError";
  }
}

function normalizeCodeKey(value: string | null | undefined): string {
  return String(value ?? "").trim().toLowerCase();
}

/** AI judges continuity; runtime checks evidence origins and references only. */
export function validateContinuityReview(output: ChapterAcceptanceAssessmentOutput, input: ChapterAcceptancePromptInput) {
  if (!input.previousChapterContent?.trim()) return output;
  if (!output.continuityChecks?.length) throw new ChapterContinuityReviewValidationError("missing_checks");
  const normalizedChecks = output.continuityChecks.map((check) => ({ ...check }));
  const normalizedIssues = output.blockingIssues.map((issue) => ({ ...issue }));
  const conflictChecks = normalizedChecks.filter((check) => check.verdict === "conflict");
  const continuityIssues = normalizedIssues.filter((issue) => issue.category === "continuity");
  const reclassifiedFromVoice = new Set<string>();

  for (const check of normalizedChecks) {
    if (!matchesSourceText(input.previousChapterContent, check.previousEvidence)) {
      throw new ChapterContinuityReviewValidationError("previous_quote_invalid");
    }
    if (!matchesSourceText(input.content, check.currentEvidence)) {
      throw new ChapterContinuityReviewValidationError("current_quote_invalid");
    }
    if (check.verdict !== "conflict") {
      continue;
    }
    const exactContinuityMatch = normalizedIssues.find((issue) => (
      issue.code === check.issueCode && issue.category === "continuity"
    ));
    if (exactContinuityMatch) {
      continue;
    }
    const checkCodeKey = normalizeCodeKey(check.issueCode);
    // Align structural bucket when the AI already reported the same issueCode in blockingIssues
    // (e.g., classified cross-chapter repetition under "plot" or differed only in casing).
    const matchedByCode = checkCodeKey
      ? normalizedIssues.find((issue) => normalizeCodeKey(issue.code) === checkCodeKey)
      : undefined;
    if (matchedByCode) {
      if (matchedByCode.category === "voice") {
        reclassifiedFromVoice.add(matchedByCode.code);
      }
      matchedByCode.category = "continuity";
      delete matchedByCode.layer;
      delete matchedByCode.styleRuleId;
      delete matchedByCode.canAutoRewrite;
      check.issueCode = matchedByCode.code;
      continue;
    }
    // Unambiguous 1:1 structural binding when the model emitted one conflict check and one continuity issue.
    if (conflictChecks.length === 1 && continuityIssues.length === 1) {
      check.issueCode = continuityIssues[0]!.code;
      continue;
    }
    throw new ChapterContinuityReviewValidationError("conflict_reference_invalid");
  }

  const styleReview = output.styleReview && reclassifiedFromVoice.size > 0
    ? {
        ...output.styleReview,
        issueCodes: output.styleReview.issueCodes.filter((code) => !reclassifiedFromVoice.has(code)),
      }
    : output.styleReview;

  return {
    ...output,
    continuityChecks: normalizedChecks,
    blockingIssues: normalizedIssues,
    styleReview,
  };
}
