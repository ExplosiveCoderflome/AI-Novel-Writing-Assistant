import {
  ADAPTATION_SOURCE_PROPER_NOUN_LEAK,
  ADAPTATION_SOURCE_PROPER_NOUN_PATCH_PREFIX,
  getCarryoverSourceProperNouns,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import type { ChapterAcceptanceAssessmentOutput } from "../../../../prompting/prompts/novel/chapterAcceptance.prompts";

export function hasOnlyAdaptationProperNounIssue(assessment?: ChapterAcceptanceAssessmentOutput): boolean {
  return assessment?.blockingIssues.length === 1
    && assessment.blockingIssues[0].code === ADAPTATION_SOURCE_PROPER_NOUN_LEAK
    && assessment.missingObligations.length === 0
    && assessment.repairDirectives.every((directive) => directive.instruction.startsWith(ADAPTATION_SOURCE_PROPER_NOUN_PATCH_PREFIX));
}

function termPattern(term: string): RegExp {
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const left = /^[\p{Script=Latin}\d]/u.test(term) ? "(?<![\\p{Script=Latin}\\d])" : "";
  const right = /[\p{Script=Latin}\d]$/u.test(term) ? "(?![\\p{Script=Latin}\\d])" : "";
  return new RegExp(`${left}${literal}${right}`, "giu");
}

export function checkAdaptationProperNouns(input: {
  content: string;
  sourceNames?: readonly string[];
  ownedNames: readonly string[];
}): Array<{ term: string; excerpt: string }> {
  const { content, ownedNames } = input;
  const names = getCarryoverSourceProperNouns(input.sourceNames, ownedNames);
  if (names.length === 0) return [];
  const matches = [];
  for (const term of names) {
    const protectedSpans = ownedNames
      .map((name) => name.trim())
      .filter((name) => name.toLowerCase().includes(term.toLowerCase()))
      .flatMap((name) => [...content.matchAll(termPattern(name))]);
    const leak = [...content.matchAll(termPattern(term))].find((match) => !protectedSpans.some((span) => (
      span.index <= match.index && span.index + span[0].length >= match.index + match[0].length
    )));
    if (leak) {
      matches.push({ term, excerpt: content.slice(Math.max(0, leak.index - 16), leak.index + leak[0].length + 16).trim() });
    }
  }
  return matches;
}

export function addAdaptationProperNounAssessment(
  assessment: ChapterAcceptanceAssessmentOutput,
  input: Parameters<typeof checkAdaptationProperNouns>[0],
): ChapterAcceptanceAssessmentOutput {
  const hits = checkAdaptationProperNouns(input);
  if (!hits.length) return assessment;

  const code = ADAPTATION_SOURCE_PROPER_NOUN_LEAK;
  const names = hits.map((hit) => `「${hit.term}」`).join("、");
  const instruction = `${ADAPTATION_SOURCE_PROPER_NOUN_PATCH_PREFIX}${names}。优先使用新书已确认的对应专名，否则使用符合本书设定的称谓。只改命中的称呼及必要的相邻指代，保留事件、人物关系和已有事实。`;
  const independentPause = assessment.status === "needs_manual_review" || assessment.continuePolicy === "pause";
  return {
    ...assessment,
    status: independentPause ? assessment.status : "repairable",
    continuePolicy: independentPause ? assessment.continuePolicy : "repair_once",
    blockingIssues: [{
      code,
      severity: hits.length > 1 ? "high" : "medium",
      category: "mode_fit",
      evidence: `命中${names}。正文：${hits.slice(0, 3).map((hit) => `「${hit.excerpt}」`).join("、")}`,
      currentEvidence: hits[0].excerpt,
      fixSuggestion: instruction,
    }, ...assessment.blockingIssues.filter((issue) => issue.code !== code)],
    repairDirectives: [{ mode: "patch", target: "character", instruction }, ...assessment.repairDirectives],
    riskTags: [...new Set([...assessment.riskTags, code])],
  };
}
