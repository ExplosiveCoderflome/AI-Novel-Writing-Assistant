import type { WorldReferenceMode } from "@ai-novel/shared/types/worldWizard";
import type { WorldReferenceInspirationPromptInput } from "./world.promptTypes";
import { renderCreativeRequirements } from "../shared/creativeRequirements";

export function buildReferenceModeLabel(mode: WorldReferenceMode | null | undefined): string {
  switch (mode) {
    case "extract_base":
      return "提取原作世界基底";
    case "tone_rebuild":
      return "借用原作气质与结构重建";
    case "adapt_world":
    default:
      return "基于原作做架空改造";
  }
}

export function buildReferencePrompt(input: WorldReferenceInspirationPromptInput): string {
  return [
    renderCreativeRequirements(input.requirements),
    `参考方式：${buildReferenceModeLabel(input.referenceMode)}`,
    input.worldTypeHint?.trim() ? `世界类型提示：${input.worldTypeHint.trim()}` : "",
    input.preserveElements && input.preserveElements.length > 0
      ? `必须保留：${input.preserveElements.join("、")}`
      : "",
    input.allowedChanges && input.allowedChanges.length > 0
      ? `允许改造：${input.allowedChanges.join("、")}`
      : "",
    input.forbiddenElements && input.forbiddenElements.length > 0
      ? `禁止偏离：${input.forbiddenElements.join("、")}`
      : "",
    `参考材料：${input.sourceText}`,
    input.isRetry ? `请注意：
1. 如果是“基于原作做架空改造”，重点是提炼原作世界锚点、可直接沿用的原作设定和改造边界，而不是生成新的题材模板。
2. 如果是“提取原作世界基底”，重点是稳定事实与世界组织方式，不要主动放大改造。
3. 如果是“借用原作气质与结构重建”，重点是保留氛围、关系结构和生活质感，不要求保留全部具体事实。` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
