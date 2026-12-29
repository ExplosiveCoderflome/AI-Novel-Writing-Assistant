import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { PromptAsset } from "../../core/promptTypes";

export interface DirectBaselineWriterPromptInput {
  novelTitle: string;
  genre?: string | null;
  chapterOrder: number;
  chapterTitle: string;
  objective: string;
  targetWordCount?: number | null;
  hardConstraints: string[];
  endingPreference?: string | null;
  allowedPrecedingProse: Array<{
    order: number;
    title: string;
    content: string;
  }>;
  authorPreferences?: string[];
}

export const directBaselineWriterPrompt: PromptAsset<
  DirectBaselineWriterPromptInput,
  string,
  string
> = {
  id: "novel.chapter.direct_baseline_writer",
  version: "v1",
  taskType: "writer",
  mode: "text",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 8000,
    preferredGroups: ["direct_baseline_context"],
  },
  contextRequirements: [
    { group: "direct_baseline_context", required: false, priority: 100 },
  ],
  render: (rawInput) => {
    const input: DirectBaselineWriterPromptInput = rawInput ?? {
      novelTitle: "示例作品",
      genre: "现实",
      chapterOrder: 1,
      chapterTitle: "第1章 示例",
      objective: "推进当前场景。",
      targetWordCount: 800,
      hardConstraints: [],
      endingPreference: null,
      allowedPrecedingProse: [],
      authorPreferences: [],
    };
    const constraints = (input.hardConstraints ?? []).map((item) => item.trim()).filter(Boolean);
    const preferences = (input.authorPreferences ?? []).map((item) => item.trim()).filter(Boolean);
    const preceding = (input.allowedPrecedingProse ?? [])
      .map((ch) => `【第 ${ch.order} 章 ${ch.title}】\n${ch.content}`)
      .join("\n\n");

    return [
      new SystemMessage([
        "你是长篇小说直写对照助手（A 组精简直写基线）。",
        "你的任务是根据冻结的前文、本章作者意图和硬性底线，直接写出完整、自然可读的本章正文。",
        "",
        "【任务边界】",
        "1. 只输出本章正文，不要输出标题、提纲、修改说明、分析或任何额外文本。",
        "2. 严格遵守全部硬性底线与前文已发生的事实，不得提前泄露尚未发生的未来剧情，不得改写既有事实。",
        input.endingPreference?.trim()
          ? `3. 尊重已生效的章末偏好：${input.endingPreference.trim()}`
          : "3. 根据本章剧情与题材自然收束，避免空洞总结句或生硬套路。",
        input.targetWordCount && input.targetWordCount > 0
          ? `4. 篇幅尽量贴近约 ${input.targetWordCount} 字。`
          : "4. 篇幅保持完整自然，不要草率省略核心场景。",
      ].join("\n")),
      new HumanMessage([
        `作品：${input.novelTitle}${input.genre ? `（${input.genre}）` : ""}`,
        `当前章节：第 ${input.chapterOrder} 章 ${input.chapterTitle}`,
        `本章写作目标：${input.objective}`,
        "",
        "【必须遵守的硬性底线】",
        constraints.length > 0 ? constraints.map((c, i) => `${i + 1}. ${c}`).join("\n") : "无额外硬性底线。",
        ...(preferences.length > 0 ? [
          "",
          "【已确认作者偏好】",
          preferences.map((p, i) => `${i + 1}. ${p}`).join("\n"),
        ] : []),
        "",
        "【允许阅读的冻结前文】",
        preceding || "（无前文章节）",
        "",
        "请直接写出本章正文。",
      ].join("\n")),
    ];
  },
};
