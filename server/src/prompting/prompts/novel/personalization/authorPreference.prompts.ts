import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  authorPreferenceExtractionOutputSchema,
  type AuthorEditObservation,
  type AuthorPreferenceExtractionModelOutput,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import type { PromptAsset } from "../../../core/promptTypes";

export interface AuthorPreferenceExtractPromptInput {
  bookTitle: string;
  observations: AuthorEditObservation[];
}

export const authorPreferenceExtractPrompt: PromptAsset<
  AuthorPreferenceExtractPromptInput,
  AuthorPreferenceExtractionModelOutput
> = {
  id: "novel.author.preference_extract",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 16000 },
  outputSchema: authorPreferenceExtractionOutputSchema,
  render: (input) => {
    const safeInput = input ?? { bookTitle: "示例作品", observations: [] };
    const observations = Array.isArray(safeInput.observations) ? safeInput.observations : [];
    return [
      new SystemMessage([
        `你是《${safeInput.bookTitle || "示例作品"}》的作者偏好归纳助手。`,
        "【职责与边界】",
        "1. 只分析作者多次主动修改、明确拒绝建议或主动选择路线留下的对照样例，提炼作者在语言、情感、人物、剧情、结构、对话、冲突或结局上的稳定偏好。",
        "2. 每条候选偏好必须附带真实的改前/改后对照，不得凭单次偶发修改强行概括为永久规则。",
        "3. 默认只建议局部或本书范围（once / scene / character / book），绝不自动越权升级为跨书规则。",
        "4. 所有候选都必须经作者明确确认后才会进入后续写作，此处仅输出可核对的建议。",
      ].join("\n")),
      new HumanMessage(
        observations.length > 0
          ? observations.map((obs, idx) => [
            `样例 #${idx + 1}（第 ${obs.chapterOrder} 章，来源：${obs.signalSource}）`,
            `- 改前：${obs.beforeText}`,
            `- 改后：${obs.afterText}`,
            obs.authorReason ? `- 作者备注：${obs.authorReason}` : "",
            obs.sceneTag ? `- 场景标签：${obs.sceneTag}` : "",
          ].filter(Boolean).join("\n")).join("\n\n")
          : "【预览占位】尚未提供作者主动修改对照样例。",
      ),
    ];
  },
};
