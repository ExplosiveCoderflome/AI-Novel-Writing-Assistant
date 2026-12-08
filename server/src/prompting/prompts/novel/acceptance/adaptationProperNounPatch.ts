import { ADAPTATION_SOURCE_PROPER_NOUN_LEAK } from "@ai-novel/shared/types/creativeCarryoverContract";
import type { ChapterAcceptanceAssessmentOutput } from "../chapterAcceptance.prompts";

export function hasOnlyAdaptationProperNounIssue(assessment?: ChapterAcceptanceAssessmentOutput): boolean {
  return assessment?.blockingIssues.length === 1
    && assessment.blockingIssues[0].code === ADAPTATION_SOURCE_PROPER_NOUN_LEAK
    && assessment.missingObligations.length === 0
    && assessment.repairDirectives.length > 0
    && assessment.repairDirectives.every((directive) => isAdaptationProperNounPatch(directive, assessment.blockingIssues));
}

export function isAdaptationProperNounPatch(
  directive: ChapterAcceptanceAssessmentOutput["repairDirectives"][number],
  blockingIssues: ChapterAcceptanceAssessmentOutput["blockingIssues"],
): boolean {
  if (directive.mode !== "patch" || directive.target !== "character") return false;
  if (directive.issueCode !== undefined) return directive.issueCode === ADAPTATION_SOURCE_PROPER_NOUN_LEAK;
  // Older assessments stored the same instruction on the matching structured issue.
  return blockingIssues.some((issue) => issue.code === ADAPTATION_SOURCE_PROPER_NOUN_LEAK
    && issue.fixSuggestion === directive.instruction);
}
