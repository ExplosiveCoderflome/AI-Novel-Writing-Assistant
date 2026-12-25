import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../core/promptTypes";
import {
  bookAnalysisChapterMicroOutputSchema,
  bookAnalysisChapterSplitOutputSchema,
} from "../../../services/bookAnalysis/shared/bookAnalysisSchemas";
import {
  validateBookAnalysisChapterMicro,
  validateBookAnalysisChapterSplit,
} from "./bookAnalysisPostValidate";

export interface BookAnalysisChapterSplitPromptInput {
  content: string;
}

export interface BookAnalysisChapterMicroPromptInput {
  bookTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterContent: string;
  overviewContextText?: string;
}

export const bookAnalysisChapterSplitPrompt: PromptAsset<
  BookAnalysisChapterSplitPromptInput,
  z.infer<typeof bookAnalysisChapterSplitOutputSchema>
> = {
  id: "bookAnalysis.chapter.split",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
  },
  outputSchema: bookAnalysisChapterSplitOutputSchema,
  postValidate: validateBookAnalysisChapterSplit,
  render: (input) => [
    new SystemMessage([
      "你是中文长文章节切分助手。",
      "你的任务是根据给定文本判断章节边界，输出章节标题和在原文中的字符 offset。",
      "只输出 JSON 对象，不要输出 Markdown 或解释。",
      "结构固定为：",
      '{ "chapters": [{ "title": "...", "startOffset": 0, "endOffset": 100 }] }',
      "规则：",
      "1. offset 使用 0-based 字符位置，startOffset 包含章节标题所在位置，endOffset 为该章结束后的第一个字符位置。",
      "2. 章节必须按原文顺序排列，不能重叠，不能越界，且必须完整覆盖原文所有非空白内容（开头、章间与结尾都不能遗漏非空白正文）。",
      "3. 如果无法可靠判断章节边界，返回空数组，不要硬编。",
      "4. title 使用原文里最接近章节标题的短文本。",
    ].join("\n")),
    new HumanMessage([
      "原文：",
      input.content,
    ].join("\n")),
  ],
};

export const bookAnalysisChapterMicroPrompt: PromptAsset<
  BookAnalysisChapterMicroPromptInput,
  z.infer<typeof bookAnalysisChapterMicroOutputSchema>
> = {
  id: "bookAnalysis.chapter.micro",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
  },
  outputSchema: bookAnalysisChapterMicroOutputSchema,
  postValidate: validateBookAnalysisChapterMicro,
  render: (input) => [
    new SystemMessage([
      "你是中文网文单章微距拆书教练，服务对象是想把好书技法直接用到自己落笔写作中的新手作者。",
      "你的任务不是写抽象书评，而是把给定单章正文逐场拆成“可以直接模仿落笔的实操招式”。",
      "",
      "只输出严格 JSON，不要 Markdown、解释或额外文本。结构固定为：",
      "{",
      '  "openingHook300": "前300字如何切入、立人物/立处境并抛钩子",',
      '  "conflictCycle": ["压迫/问题 -> 试探/应对 -> 反转/回报 -> 留钩"],',
      '  "scenes": [{ "sceneLabel": "场景1：...", "goal": "...", "conflict": "...", "turnOrPayoff": "...", "technique": "..." }],',
      '  "infoRevealCraft": ["设定或背景是如何藏在动作/对话里自然透出的"],',
      '  "dialogueAndSubtext": ["对白推进冲突或制造人物反差的具体手法"],',
      '  "endingHookFormula": "章末最后几段怎么断章留钩、驱动读者点下一章",',
      '  "reusableTakeaways": ["新手写同类章节可直接套用的具体招式（不照搬原书人物与世界设定）"]',
      "}",
      "",
      "硬规则：",
      "1. 所有分析必须严格立足本章原文，禁止臆造本章没有发生的情节。",
      "2. 拒绝“节奏紧凑”“张力十足”“人物生动”这类空话，必须写出具体怎么做的（先写什么、再写什么、用什么反差或动作呈现）。",
      "3. scenes 按本章实际推进顺序拆出 2-6 个场景；每个字段简洁可执行（控制在 25-120 字）。",
      "4. reusableTakeaways 必须剥离原书专名和具体设定，写成可迁移到任何新书的落笔招式。",
    ].join("\n")),
    new HumanMessage([
      `作品：${input.bookTitle}`,
      `目标章节：第 ${input.chapterIndex + 1} 章 · ${input.chapterTitle}`,
      ...(input.overviewContextText?.trim() ? ["", input.overviewContextText.trim()] : []),
      "",
      "本章原文：",
      input.chapterContent,
    ].join("\n")),
  ],
};
