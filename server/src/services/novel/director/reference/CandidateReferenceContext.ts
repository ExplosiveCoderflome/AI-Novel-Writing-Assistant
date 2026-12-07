import {
  formatCreativeCarryoverPromptBlock,
  parseCreativeCarryoverContract,
  resolveCreativeCarryoverCloseness,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import type { DirectorProjectContextInput } from "@ai-novel/shared/types/novelDirector";

/** One reference contract for recommendation, initial candidates and later revisions. */
export async function buildCandidateReferenceContext(input: DirectorProjectContextInput) {
  const { novelReferenceService } = await import("../../NovelReferenceService.js");
  const parsed = parseCreativeCarryoverContract(input.creativeCarryoverContract);
  const adoptedCarryover = parsed?.adopted ? parsed : null;
  const creativeCarryoverPrompt = adoptedCarryover
    ? formatCreativeCarryoverPromptBlock(adoptedCarryover)
    : "";
  const closeness = input.referenceClosenessMode ?? resolveCreativeCarryoverCloseness(adoptedCarryover);
  const analysis = await novelReferenceService.buildReferenceFromAnalysisId(
    input.writingMode === "continuation" ? input.continuationBookAnalysisId : input.referenceBookAnalysisId,
    "outline",
    input.writingMode === "continuation" ? input.continuationBookAnalysisSections : input.referenceBookAnalysisSections,
  );
  const referenceAnalysisPrompt = analysis
    ? input.writingMode === "continuation"
      ? `续写来源约束：保留原作既有事实、角色关系、世界规则和未完线索。\n${analysis}`
      : closeness === "structure_only"
        ? `结构参考（结构借鉴）：借鉴结构机制、节奏、钩子和写法，题材与剧情可自由创新，禁止沿用原作专名、角色、世界事实和具体剧情。\n${analysis}`
        : `参考创作约束（同题仿写）：必须保持与原书一致的题材赛道、核心卖点与主线阶段骨架，同时替换为全新人物、世界观设定与专名，形成可独立连载的新书。\n${analysis}`
    : "";
  return {
    referenceAnalysisPrompt,
    creativeCarryoverPrompt,
    promptBlock: [creativeCarryoverPrompt, referenceAnalysisPrompt].filter(Boolean).join("\n\n"),
  };
}
