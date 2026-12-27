import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../core/promptTypes";

export const conversationSummaryOutputSchema = z.object({
  summary: z.string().trim().min(1).max(2000),
  keyDecisions: z.array(z.string().trim().min(1).max(200)).max(8).default([]),
  openQuestions: z.array(z.string().trim().min(1).max(200)).max(5).default([]),
});

export type ConversationSummaryOutput = z.infer<typeof conversationSummaryOutputSchema>;

export interface ConversationSummaryPromptInput {
  assistantKindLabel: string;
  previousSummary?: string;
  turns: Array<{ requestText: string; replyText: string | null }>;
}

export const conversationSummaryPrompt: PromptAsset<
  ConversationSummaryPromptInput | undefined,
  ConversationSummaryOutput
> = {
  id: "agent.conversation.compress_summary",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 0 },
  repairPolicy: {
    maxAttempts: 1,
    guidance: "Return a concise summary string plus optional keyDecisions and openQuestions arrays.",
  },
  outputSchema: conversationSummaryOutputSchema,
  render: (input, context) => {
    const isEnglish = context?.writingLanguage === "en";
    const assistantKindLabel = input?.assistantKindLabel || (isEnglish ? "Writing Assistant" : "写作助手");
    const previousSummary = input?.previousSummary?.trim() || "";
    const turns = input?.turns ?? [];

    const turnsBlock = turns.length > 0
      ? turns
        .map((turn, index) => [
          `Round ${index + 1} Author: ${turn.requestText}`,
          turn.replyText ? `Round ${index + 1} Assistant: ${turn.replyText}` : null,
        ].filter(Boolean).join("\n"))
        .join("\n\n")
      : (isEnglish ? "(No older turns provided.)" : "（暂无需要压缩的历史轮次。）");

    const systemContent = isEnglish
      ? [
        `You compress older conversation turns for the ${assistantKindLabel} so the author can continue a long discussion without blowing up context.`,
        "Preserve every confirmed preference, creative constraint, rejected idea, named entity, and concrete decision verbatim where practical.",
        "Merge cleanly with the previous summary if provided. Keep the summary tight (200–600 words), objective, and free of meta-commentary or invented details.",
      ].join("\n")
      : [
        `你负责为「${assistantKindLabel}」压缩较早的对话记录，帮助长对话在节省上下文的同时保留关键记忆。`,
        "请准确保留作者已经敲定的偏好、硬性约束、明确否决过的方案、关键专名以及已达成的阶段性结论。",
        "若提供了上一版摘要，请在其基础上增量合并更新。summary 控制在 200～600 字左右，简明客观，绝不编造对话中未出现的设定。",
      ].join("\n");

    const humanContent = [
      previousSummary
        ? `${isEnglish ? "=== Previous Summary ===" : "=== 上一版压缩摘要 ==="}\n${previousSummary}\n`
        : "",
      `${isEnglish ? "=== Turns to Compress ===" : "=== 待压缩的历史轮次 ==="}\n${turnsBlock}`,
    ].filter(Boolean).join("\n");

    return [
      new SystemMessage(systemContent),
      new HumanMessage(humanContent),
    ];
  },
};
