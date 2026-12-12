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
  const isContinuation = input.writingMode === "continuation";
  const analysis = await novelReferenceService.buildReferenceFromAnalysisId(
    isContinuation ? input.continuationBookAnalysisId : input.referenceBookAnalysisId,
    isContinuation ? "outline" : "adaptation_candidate",
    isContinuation ? input.continuationBookAnalysisSections : input.referenceBookAnalysisSections,
  );
  const referenceAnalysisPrompt = analysis
    ? isContinuation
      ? `续写来源约束：保留原作既有事实、角色关系、世界规则和未完线索。\n${analysis}`
      : closeness === "structure_only"
        ? `结构参考（结构借鉴）：只借鉴叙事钩子、冲突升级循环、爽点节奏与写作技法，题材与剧情可自由创新；新书卖点与世界观必须独立自洽，禁止沿用原作专名、角色、世界事实或强行拼盘原书元素。\n${analysis}`
        : `参考创作约束（同题仿写）：提取原书最核心的 1 个卖点引擎、主冲突循环与同题材爽感，主动舍弃原书次要支线噱头与不兼容的跨界杂项；新书的题材逻辑、主角身份、卖点与读者预期必须高度自洽，替换为全新人物、世界观与专名，严禁机械换皮或拼盘缝合。\n${analysis}`
    : "";
  return {
    referenceAnalysisPrompt,
    creativeCarryoverPrompt,
    promptBlock: [creativeCarryoverPrompt, referenceAnalysisPrompt].filter(Boolean).join("\n\n"),
  };
}
