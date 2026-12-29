import { SystemMessage } from "@langchain/core/messages";
import { styleProfileFromBookAnalysisPrompt as base } from "../style/style.prompts";

// Keep the registered asset's identity, schema and source material.
export const styleProfileFromBookAnalysisPrompt: typeof base = {
  ...base,
  render(input, context) {
    return [
      new SystemMessage("narrativeRules、characterRules、languageRules、rhythmRules 每个对象都要包含顶层 summary，用一句话概括写法。其余字段用清晰的规则名，值写成可执行的短句，分组时保留应该怎么写、应该避免什么、优先保留什么。"),
      ...base.render(input, context),
    ];
  },
};
