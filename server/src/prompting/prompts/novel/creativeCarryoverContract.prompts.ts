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

export class CarryoverValidationError extends Error {}

function createAbortError(): Error {
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function assertRequestNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

export interface CreativeCarryoverContractPromptInput {
  mode: CreativeCarryoverMode;
  closenessMode?: CreativeCarryoverClosenessMode;
  analysisTitle: string;
  documentTitle: string;
  documentVersionNumber: number;
  sourceCoverageText?: string;
  userIdea?: string;
  openingMicroSummary?: string;
  sectionSummaries: string;
  /** Cancellation signal used only to stop semantic retries; never rendered into prompts. */
  signal?: AbortSignal;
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
    example: ({ mode }: CreativeCarryoverContractPromptInput) => ({
      sourceTraits: ["原书特点示例"],
      bookRealization: ["本书如何落地示例"],
      openingChapters: [
        { chapterNumber: 1, direction: "第一章方向" },
        { chapterNumber: 2, direction: "第二章方向" },
        { chapterNumber: 3, direction: "第三章方向" },
      ],
      basis: [{ sectionKey: "plot_structure", fieldKeys: ["mainlineSummary"], summary: "依据摘要" }],
      continuationFocus: mode === "continuation" ? {
        finalCharacterStates: ["主角终局状态"],
        unfinishedThreads: ["未完线索"],
      } : null,
      adaptationFocus: mode === "adaptation" ? {
        hooks: ["读者最想追问的问题"],
        conflictLoops: ["每次解决困境后引发的新阻力"],
        payoffRhythm: ["小胜兑现与下一次反转"],
        conversionPlan: "用新书人物的目标和代价重建冲突",
        targetGenreCue: "新书的主赛道",
        mainlineSkeleton: ["被迫入局", "代价升级", "解决核心冲突"],
        forbiddenSourceProperNouns: [],
      } : null,
    }),
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
    shouldRetry: (error) => error instanceof CarryoverValidationError,
    buildMessages: ({ baseMessages, validationError, promptInput }) => {
      assertRequestNotAborted(promptInput.signal);
      return [
        ...baseMessages,
        new HumanMessage([
          `失败原因：${validationError}`,
          promptInput.mode === "adaptation"
            ? "补全 adaptationFocus 的 hooks、conflictLoops、payoffRhythm、conversionPlan，continuationFocus 设为 null。"
            : "补全 continuationFocus 的 finalCharacterStates、unfinishedThreads，adaptationFocus 设为 null。",
          "保留已满足要求的内容，按示例重新输出完整 JSON，前三章编号依次为 1、2、3。",
        ].join("\n")),
      ];
    },
  },
  postValidate: (output, input) => {
    assertRequestNotAborted(input.signal);
    try {
      assertCreativeCarryoverFocusForMode(input.mode, output);
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      throw new CarryoverValidationError(error.message);
    }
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
            "核心原则——先提纯，再落地，严禁缝合怪：",
            "1. 原书往往包含多个支线标签或跨界元素；必须先提炼原书最抓人的【1 个核心卖点引擎 + 1 套主冲突循环】，主动舍弃与新书主线不兼容的次要噱头，绝不能把原书所有元素机械换皮堆成不伦不类的拼盘。",
            "2. 新书的题材赛道、主角身份、核心爽点、世界逻辑与前3章入局必须属于同一套自洽故事逻辑，写得像一本天生独立的爆款新书，禁止出现“把原书XX换成YY”的生硬套壳腔。",
            "3. 若作者提供了自己的起始想法，必须以作者想法为新书载体，把原书的钩子和冲突节奏自然融进作者的新故事里。",
            "4. adaptationFocus 必填：hooks、conflictLoops、payoffRhythm、conversionPlan（说明保留哪 1 个核心卖点引擎、主动舍弃哪些原书杂项、新书如何自洽落地）、targetGenreCue（简洁聚焦的单一主赛道词）、mainlineSkeleton（3~5 条按前中后期排列的自洽主线骨架）。",
            "5. continuationFocus 必须为 null。",
          ].join("\n")
          : [
            "当前模式：参考创作新书（结构借鉴）。",
            "重点提炼原书最可迁移的钩子手法、冲突循环与爽点节奏，允许新书在题材与剧情上完全独立；禁止强行沿用原书题材元素、专名、角色、世界事实或把原书元素硬缝进新书。",
            "若作者提供了自己的起始想法，必须围绕作者想法落地新书实现与前三章方向，确保卖点聚焦、逻辑自洽。",
            "adaptationFocus 必填：hooks、conflictLoops、payoffRhythm、conversionPlan（说明只借哪些叙事机制、如何与新书独立题材自然结合），并可按需填写 targetGenreCue 与 mainlineSkeleton。",
            "continuationFocus 必须为 null。",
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
        "1. sourceTraits：提炼原书最核心、最值得借鉴的 3-5 条读者体验特点，不要面面俱到堆砌杂项。",
        "2. bookRealization：围绕统一的单一核心卖点说明新书如何自洽落地，聚焦核心引擎，不要逐条机械照搬原书所有次要元素。",
        "3. openingChapters：恰好 3 项，chapterNumber 为 1、2、3，写出具体可落笔的开篇动作与钩子方向（如提供了开篇章节微距精拆，优先吸收其切入节奏与断章手法）。",
        "4. basis：每条依据写清 sectionKey、可用 fieldKeys 与一句话 summary，必须能在给定拆书材料里找到依据。",
        "5. 信息不足时保守归纳，禁止编造拆书里没有的关键事实。",
      ].join("\n")),
      new HumanMessage([
        `模式：${isContinuation ? "续写原作" : closenessMode === "same_genre_skeleton" ? "参考创作新书（同题仿写）" : "参考创作新书（结构借鉴）"}`,
        `拆书标题：${input.analysisTitle}`,
        `来源文档：${input.documentTitle} v${input.documentVersionNumber}`,
        ...(input.sourceCoverageText?.trim() ? [input.sourceCoverageText.trim()] : []),
        ...(input.userIdea?.trim() ? ["", "作者当前的新书想法（请围绕它自洽落地，不要偏离）：", input.userIdea.trim()] : []),
        ...(input.openingMicroSummary?.trim() ? ["", "原书开篇关键章微距技法参考：", input.openingMicroSummary.trim()] : []),
        "",
        "拆书材料：",
        input.sectionSummaries,
      ].join("\n")),
    ];
  },
};
