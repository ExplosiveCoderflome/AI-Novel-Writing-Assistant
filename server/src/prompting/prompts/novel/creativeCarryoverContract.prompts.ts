import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  assertCreativeCarryoverFocusForMode,
  creativeCarryoverContractDraftSchema,
  type CreativeCarryoverClosenessMode,
  type CreativeCarryoverContractDraft,
  type CreativeCarryoverMode,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import type { PromptAsset } from "../../core/promptTypes";
import { NOVEL_PROMPT_BUDGETS } from "./promptBudgetProfiles";

export interface CreativeCarryoverContractPromptInput {
  mode: CreativeCarryoverMode;
  closenessMode?: CreativeCarryoverClosenessMode;
  analysisTitle: string;
  documentTitle: string;
  documentVersionNumber: number;
  sourceCoverageText?: string;
  sectionSummaries: string;
}

export const creativeCarryoverContractPrompt: PromptAsset<
  CreativeCarryoverContractPromptInput,
  CreativeCarryoverContractDraft
> = {
  id: "novel.creative_carryover.contract",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: {
    productPrompt: true,
    editModes: ["readonly"],
  },
  contextPolicy: {
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.creativeCarryoverContract,
  },
  outputSchema: creativeCarryoverContractDraftSchema,
  repairPolicy: {
    maxAttempts: 2,
    guidance: "Keep conversionPlan concise (under 800 chars) and each list item concise (under 240 chars) without dropping any required focus fields or openingChapters 1-3.",
  },
  structuredOutputHint: {
    mode: "auto",
    note: "openingChapters 必须恰好覆盖第 1、2、3 章；续写只填 continuationFocus，参考创作只填 adaptationFocus。",
    example: {
      sourceTraits: ["原书特点示例"],
      bookRealization: ["本书如何落地示例"],
      openingChapters: [
        { chapterNumber: 1, direction: "第一章方向" },
        { chapterNumber: 2, direction: "第二章方向" },
        { chapterNumber: 3, direction: "第三章方向" },
      ],
      basis: [{ sectionKey: "plot_structure", fieldKeys: ["mainlineSummary"], summary: "依据摘要" }],
      continuationFocus: {
        finalCharacterStates: ["主角终局状态"],
        unfinishedThreads: ["未完线索"],
      },
      adaptationFocus: null,
    },
  },
  postValidate: (output, input) => {
    assertCreativeCarryoverFocusForMode(input.mode, output);
    return {
      ...output,
      continuationFocus: input.mode === "continuation" ? (output.continuationFocus ?? null) : null,
      adaptationFocus: input.mode === "adaptation" ? (output.adaptationFocus ?? null) : null,
    };
  },
  render: (input) => {
    const isContinuation = input.mode === "continuation";
    const closenessMode: CreativeCarryoverClosenessMode = input.closenessMode === "structure_only"
      ? "structure_only"
      : "same_genre_skeleton";
    const modeGuidance = isContinuation
      ? [
        "当前模式：续写原作。",
        "必须保留原作角色、世界规则、时间线事实与未完线索。",
        "continuationFocus 必填：finalCharacterStates（终局人物状态）、unfinishedThreads（未完线索）。",
        "adaptationFocus 必须为 null。",
        "bookRealization 要说明本书如何承接这些事实继续写，而不是另起炉灶。",
      ].join("\n")
      : closenessMode === "same_genre_skeleton"
        ? [
          "当前模式：参考创作新书（同题仿写）。",
          "必须保持与原书相同的题材赛道、核心爽点机制、读者情绪体验和主线阶段骨架；同时将专名、角色姓名、具体世界观地名和具体事件替换为全新原创设定，形成独立可连载的新书。",
          "adaptationFocus 必填：hooks、conflictLoops、payoffRhythm、conversionPlan（说明保留哪些同题卖点与主线骨架、替换哪些人物和设定）、targetGenreCue（用简洁题材/赛道词点明必须继承的题材方向）、mainlineSkeleton（3~5 条按前中后期排列的主线阶段骨架，与原书节奏对应但使用新设定表述）。",
          "continuationFocus 必须为 null。",
          "bookRealization 要逐条说明新书如何落实同题材卖点、冲突推进和主线骨架，确保不跑题、不变成完全无关的题材。",
        ].join("\n")
        : [
          "当前模式：参考创作新书（结构借鉴）。",
          "重点继承钩子、冲突循环、爽点节奏与结构方法；允许新书在题材与剧情上自由发挥，禁止沿用原作专名、角色、世界事实或具体剧情当新书正史。",
          "adaptationFocus 必填：hooks、conflictLoops、payoffRhythm、conversionPlan（如何转成独立新书），并可按需填写 targetGenreCue（原书所属题材参考）与 mainlineSkeleton（可迁移的通用阶段骨架）。",
          "continuationFocus 必须为 null。",
          "bookRealization 要说明新书如何转化这些结构与阅读体验，并形成独立故事。",
        ].join("\n");

    return [
      new SystemMessage([
        "你是长篇网文开书顾问，负责把已完成的拆书结论整理成一份「创作承接合同」。",
        "服务对象是不懂写作流程的新手；输出必须让用户一眼看懂：原书特点、本书如何实现、前三章往哪走。",
        "",
        "只输出严格 JSON，不要 Markdown、解释或额外字段。",
        "字段：sourceTraits、bookRealization、openingChapters、basis、continuationFocus、adaptationFocus。",
        "",
        modeGuidance,
        ...(!isContinuation ? [
          "从拆书的人物、世界观与概览中提炼最多 16 个有辨识度的原作专名，填入 adaptationFocus.forbiddenSourceProperNouns。优先主要角色姓名，以及独特的地名、势力、金手指、功法和器物名。只填写材料能确认的原作完整专名，排除皇帝、宗门、系统、客栈、灵气等通用词。缺少依据时允许留空。",
        ] : []),
        "",
        "通用要求：",
        "1. sourceTraits：提炼原书可感知特点，短句，面向读者体验。",
        "2. bookRealization：对应说明本书怎么实现，与 sourceTraits 一一可对照。",
        "3. openingChapters：恰好 3 项，chapterNumber 为 1、2、3，写出可执行开篇方向。",
        "4. basis：每条依据写清 sectionKey、可用 fieldKeys 与一句话 summary，必须能在给定拆书材料里找到依据。",
        "5. 信息不足时保守归纳，禁止编造拆书里没有的关键事实。",
      ].join("\n")),
      new HumanMessage([
        `模式：${isContinuation ? "续写原作" : closenessMode === "same_genre_skeleton" ? "参考创作新书（同题仿写）" : "参考创作新书（结构借鉴）"}`,
        `拆书标题：${input.analysisTitle}`,
        `来源文档：${input.documentTitle} v${input.documentVersionNumber}`,
        ...(input.sourceCoverageText?.trim() ? [input.sourceCoverageText.trim()] : []),
        "",
        "拆书材料：",
        input.sectionSummaries,
      ].join("\n")),
    ];
  },
};
