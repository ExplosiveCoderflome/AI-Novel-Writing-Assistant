import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../../core/promptTypes";

export const activeProseLookupRequestItemSchema = z.object({
  query: z.string().trim().min(2).max(24),
  targetEntityOrClue: z.string().trim().min(1).max(60),
  reason: z.string().trim().min(2).max(160),
});

export const activeProseLookupOutputSchema = z.object({
  needsLookup: z.boolean(),
  requests: z.array(activeProseLookupRequestItemSchema).max(3).default([]),
  rationale: z.string().trim().min(1).max(240),
});

export type ActiveProseLookupOutput = z.infer<typeof activeProseLookupOutputSchema>;

export interface ActiveProseLookupPromptInput {
  chapterOrder: number;
  chapterTitle: string;
  chapterObjective: string;
  knownParticipantNames: string[];
  existingExcerptSummaries: string[];
  maxRequests: number;
}

export const activeProseLookupPrompt: PromptAsset<
  ActiveProseLookupPromptInput,
  ActiveProseLookupOutput
> = {
  id: "novel.context.active_prose_lookup",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 2048,
  },
  outputSchema: activeProseLookupOutputSchema,
  render: (input) => {
    const safeInput = input ?? ({} as Partial<ActiveProseLookupPromptInput>);
    const maxRequests = Math.max(
      1,
      Math.min(
        typeof safeInput.maxRequests === "number" && Number.isFinite(safeInput.maxRequests)
          ? Math.floor(safeInput.maxRequests)
          : 2,
        3,
      ),
    );
    const chapterOrder = typeof safeInput.chapterOrder === "number" && Number.isFinite(safeInput.chapterOrder)
      ? safeInput.chapterOrder
      : 1;
    const chapterTitle = typeof safeInput.chapterTitle === "string" && safeInput.chapterTitle.trim().length > 0
      ? safeInput.chapterTitle.trim()
      : "示例章节";
    const chapterObjective = typeof safeInput.chapterObjective === "string" && safeInput.chapterObjective.trim().length > 0
      ? safeInput.chapterObjective.trim()
      : "（未提供本章任务）";
    const knownParticipantNames = Array.isArray(safeInput.knownParticipantNames)
      ? safeInput.knownParticipantNames.filter((name): name is string => typeof name === "string" && name.trim().length > 0)
      : [];
    const existingExcerptSummaries = Array.isArray(safeInput.existingExcerptSummaries)
      ? safeInput.existingExcerptSummaries.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];

    return [
      new SystemMessage([
        "你是长篇小说远期原文按需查证决策器。",
        "你的任务是在正式起草本章前，判断是否需要向系统申请补充查证截止本章之前的历史原文片段。",
        "",
        "【严格规则】",
        "1. 只输出合法 JSON，不输出 Markdown、解释或多余文本。",
        `2. 最多提出 ${maxRequests} 条具体原文查证请求；若已有上下文足够，设 needsLookup=false 且 requests=[]。`,
        "3. 每条请求必须明确 query（2-24字的原文关键词、物件、称谓或具体事件短语）、targetEntityOrClue 与 reason。",
        "4. 只能请求截止本章之前已发生的原文证据；严禁要求查看未来章节或推测未发生剧情，严禁虚构引文。",
        "5. 系统会在执行查证时强制施加章节、时间、分支与预算上限；未命中会如实记录，不得脑补。",
      ].join("\n")),
      new HumanMessage([
        `当前目标章：第 ${chapterOrder} 章《${chapterTitle}》`,
        `本章任务：${chapterObjective}`,
        `出场人物：${knownParticipantNames.length > 0 ? knownParticipantNames.join("、") : "未指定"}`,
        "已有远期原文摘要：",
        existingExcerptSummaries.length > 0
          ? existingExcerptSummaries.map((item, idx) => `${idx + 1}. ${item}`).join("\n")
          : "（当前尚未提供远期原文片段）",
        "",
        "请输出结构化 JSON：{ needsLookup, requests: [{ query, targetEntityOrClue, reason }], rationale }。",
      ].join("\n")),
    ];
  },
};
