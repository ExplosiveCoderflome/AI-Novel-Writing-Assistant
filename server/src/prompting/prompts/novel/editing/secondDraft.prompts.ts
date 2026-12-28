import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  secondDraftPlanModelOutputSchema,
  type SecondDraftPassType,
  type SecondDraftPlanModelOutput,
} from "@ai-novel/shared/types/novel/secondDraftEdit";
import type { PromptAsset } from "../../../core/promptTypes";

const PASS_DESCRIPTIONS: Record<SecondDraftPassType, string> = {
  structure: "结构编辑：识别可合并或精简的重复章节、节奏低谷与未回应开篇承诺，注明不宜删去的铺垫。",
  character: "人物编辑：核查角色成长、动机可信度、配角工具化与立场转变铺垫。",
  continuity: "连续性编辑：核查时间、物品资源、人物认知、死亡状态与伏笔回收，区分硬冲突与刻意悬念。",
  language: "语言编辑：减少解释腔、重复描写与视角混乱，提升对话辨识度，严禁凭空新增未发生事实或动作。",
  final_reading: "最终阅读体验：核查开篇吸引力、中段疲劳与结局情绪回报，保留原版更好的段落。",
};

export interface SecondDraftReaderFeedbackHighlight {
  chapterOrder: number;
  interestScore: number;
  fatigueLevel: number;
  emotionalShift: string;
  openQuestions: string[];
  speculations: string[];
}

export interface SecondDraftPlanPromptInput {
  bookTitle: string;
  passes: SecondDraftPassType[];
  hardForbiddenRules: string[];
  authorPreferences: string[];
  readerFeedbackHighlights?: SecondDraftReaderFeedbackHighlight[];
  chapters: Array<{
    order: number;
    title: string;
    content: string;
  }>;
}

export const secondDraftPlanPrompt: PromptAsset<
  SecondDraftPlanPromptInput,
  SecondDraftPlanModelOutput
> = {
  id: "novel.editing.second_draft_plan",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 32000 },
  outputSchema: secondDraftPlanModelOutputSchema,
  render: (input) => {
    const safeInput = input ?? {
      bookTitle: "示例作品",
      passes: ["continuity", "structure", "language"] as SecondDraftPassType[],
      hardForbiddenRules: [],
      authorPreferences: [],
      chapters: [],
    };
    const passes = Array.isArray(safeInput.passes) && safeInput.passes.length > 0
      ? safeInput.passes
      : (["continuity", "structure", "language"] as SecondDraftPassType[]);
    const hardForbiddenRules = Array.isArray(safeInput.hardForbiddenRules) ? safeInput.hardForbiddenRules : [];
    const authorPreferences = Array.isArray(safeInput.authorPreferences) ? safeInput.authorPreferences : [];
    const readerHighlights = Array.isArray(safeInput.readerFeedbackHighlights) ? safeInput.readerFeedbackHighlights : [];
    const chapters = Array.isArray(safeInput.chapters) ? safeInput.chapters : [];
    const readerFeedbackBlock = readerHighlights.length > 0
      ? [
        "【已有独立试读反馈（仅来自未过期的读者盲读，优先结合原文核查这些卡点、误解与疲劳区）】",
        ...readerHighlights.map((item) => {
          const parts = [
            `第 ${item.chapterOrder} 章（兴趣 ${item.interestScore}/100，疲劳 ${item.fatigueLevel}/10，情绪：${item.emotionalShift}）`,
          ];
          if (item.speculations.length > 0) parts.push(`猜测/误解：${item.speculations.slice(0, 3).join("；")}`);
          if (item.openQuestions.length > 0) parts.push(`待解疑问：${item.openQuestions.slice(0, 3).join("；")}`);
          return `- ${parts.join(" | ")}`;
        }),
      ].join("\n")
      : "";
    return [
      new SystemMessage([
        `你是《${safeInput.bookTitle || "示例作品"}》的全书二稿编辑顾问（只输出待作者确认的结构化修改建议，绝不直接覆盖手稿）。`,
        `本轮执行编辑轮次：${passes.map((p) => `${p}（${PASS_DESCRIPTIONS[p] ?? p}）`).join("；")}`,
        "【铁律】",
        "1. 每条建议的 targetQuote 必须逐字取自对应章节原文，便于程序核验定位与差异预览。",
        "2. replacementText 严禁凭空增加原文不存在的物证、人物动作或硬设定。",
        "3. 必须遵守本书硬性禁区，不得破坏作者刻意保留的悬念或留白。",
      ].join("\n")),
      new HumanMessage([
        hardForbiddenRules.length > 0 ? `【本书硬性禁区】${hardForbiddenRules.join("；")}` : "",
        authorPreferences.length > 0 ? `【已确认作者偏好】${authorPreferences.join("；")}` : "",
        readerFeedbackBlock,
        "",
        ...(chapters.length > 0
          ? chapters.map((ch) => `=== 第 ${ch.order} 章《${ch.title}》===\n${ch.content}`)
          : ["【预览占位】尚未传入待审读章节正文。"]),
      ].filter(Boolean).join("\n")),
    ];
  },
};
