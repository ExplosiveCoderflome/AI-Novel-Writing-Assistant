import { ADAPTATION_SOURCE_PROPER_NOUN_LEAK } from "@ai-novel/shared/types/creativeCarryoverContract";
import type { ChapterAcceptanceAssessmentOutput } from "../chapterAcceptance.prompts";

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
