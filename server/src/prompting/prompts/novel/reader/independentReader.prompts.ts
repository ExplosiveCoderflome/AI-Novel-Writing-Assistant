import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  independentReaderChapterOutputSchema,
  readingCurveDiagnosisOutputSchema,
  type IndependentReaderChapterModelOutput,
  type ReaderPersonaType,
  type ReadingCurveDiagnosisModelOutput,
} from "@ai-novel/shared/types/novel/independentReader";
import type { PromptAsset } from "../../../core/promptTypes";

const PERSONA_DESCRIPTIONS: Record<ReaderPersonaType, string> = {
  target_reader: "普通首次目标读者：只凭已读正文感受故事是否吸引人、能否跟上节奏、有没有产生阅读疲劳或想追读下去的冲动。",
  senior_editor: "资深文学/网文编辑视角：同样只凭已读正文评估结构推进、信息重复、角色辨识度与中段弃读风险，不猜测未公开大纲。",
  fast_commercial: "快节奏商业连载读者：重视推进速度、阶段回报与追读钩子。",
  relationship: "人物关系型读者：重视情感变化、对话潜台词与关系张力。",
  mystery: "悬疑推理读者：重视线索公平性、因果逻辑与未回应疑问。",
  literary: "文学型读者：重视语言质感、意象留白与人物复杂性。",
  casual: "休闲读者：重视阅读门槛、易读性与疲劳程度。",
};

/**
 * Strictly prose-only prompt input for D1 Independent Reader.
 * NEVER accepts bookContract, outline, taskSheet, sceneCards, authorIntent, or hidden character secrets.
 */
export interface IndependentReaderChapterPromptInput {
  bookTitle: string;
  persona: ReaderPersonaType;
  chapterOrder: number;
  chapterTitle: string;
  prose: string;
  priorMemorySummary?: {
    lastReadChapterOrder: number;
    understoodEvents: string[];
    openQuestions: string[];
    speculationsAndMisunderstandings: string[];
  } | null;
}

export const independentReaderChapterPrompt: PromptAsset<
  IndependentReaderChapterPromptInput,
  IndependentReaderChapterModelOutput
> = {
  id: "novel.reader.chapter_cold_read",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 24000 },
  outputSchema: independentReaderChapterOutputSchema,
  render: (input) => {
    const safeInput = input ?? {
      bookTitle: "示例作品",
      persona: "target_reader" as ReaderPersonaType,
      chapterOrder: 1,
      chapterTitle: "示例章节",
      prose: "【预览占位】尚未提供章节正文。",
      priorMemorySummary: null,
    };
    const persona = safeInput.persona ?? "target_reader";
    const prior = safeInput.priorMemorySummary;
    return [
      new SystemMessage([
        `你是《${safeInput.bookTitle || "示例作品"}》的独立首次阅读者（视角：${PERSONA_DESCRIPTIONS[persona] ?? PERSONA_DESCRIPTIONS.target_reader}）。`,
        "【铁律】",
        "1. 你完全不知道未来剧情、作者大纲、人物隐藏秘密或预期情绪，只允许依据当前已读正文作答。",
        "2. 严格区分「原文已明确写出的观察（observed）」「你的猜测（speculated）」与「信息不足（insufficient_evidence）」。",
        "3. 凡填写 exactQuote 字段，必须逐字复制正文中的连续原句，禁止改写、意译或脑补正文未出现的细节。",
        "4. 给出真实的阅读疲劳度（0-10）与继续追读兴趣（0-100），如实指出重复信息或拖沓处；若视角为 senior_editor，请在 editorStructuralNotes 给出结构观察。",
      ].join("\n")),
      new HumanMessage([
        prior
          ? [
            `【你此前读到第 ${prior.lastReadChapterOrder} 章时的累积记忆】`,
            `- 你已经理解的事件：${(prior.understoodEvents ?? []).join("；") || "无"}`,
            `- 你还在等答案的疑问：${(prior.openQuestions ?? []).join("；") || "无"}`,
            `- 你之前的猜测或可能误解：${(prior.speculationsAndMisunderstandings ?? []).join("；") || "无"}`,
          ].join("\n")
          : "【首次冷读起点：你尚未读过任何前置章节。】",
        "",
        `【当前正在阅读：第 ${safeInput.chapterOrder ?? 1} 章 ${safeInput.chapterTitle || "示例章节"}】`,
        safeInput.prose || "【预览占位】",
      ].join("\n")),
    ];
  },
};

export interface ReadingCurveDiagnosisPromptInput {
  bookTitle: string;
  persona: ReaderPersonaType;
  chapterSnapshots: Array<{
    chapterOrder: number;
    chapterTitle: string;
    interestScore: number;
    fatigueLevel: number;
    fatigueReasons: string[];
    openQuestions: string[];
    sampleVerifiedQuotes: string[];
  }>;
}

export const readingCurveDiagnosisPrompt: PromptAsset<
  ReadingCurveDiagnosisPromptInput,
  ReadingCurveDiagnosisModelOutput
> = {
  id: "novel.reader.curve_diagnosis",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 16000 },
  outputSchema: readingCurveDiagnosisOutputSchema,
  render: (input) => {
    const safeInput = input ?? {
      bookTitle: "示例作品",
      persona: "target_reader" as ReaderPersonaType,
      chapterSnapshots: [],
    };
    const snapshots = Array.isArray(safeInput.chapterSnapshots) ? safeInput.chapterSnapshots : [];
    return [
      new SystemMessage([
        `你是《${safeInput.bookTitle || "示例作品"}》的独立读感曲线分析助手（基于 ${safeInput.persona ?? "target_reader"} 逐章冷读记录）。`,
        "你只依据逐章独立阅读记录识别读感下降区间（dropZones），给出根因、已核验原句以及可直接交给改书助手的修改建议摘要。",
        "严禁虚构原句，严禁直接替作者改稿，严禁预测商业签约率或真实留存率。",
      ].join("\n")),
      new HumanMessage(
        snapshots.length > 0
          ? snapshots.map((ch) => [
            `第 ${ch.chapterOrder} 章《${ch.chapterTitle}》｜兴趣=${ch.interestScore}/100｜疲劳=${ch.fatigueLevel}/10`,
            ch.fatigueReasons?.length ? `  疲劳原因：${ch.fatigueReasons.join("；")}` : "",
            ch.openQuestions?.length ? `  未回应疑问：${ch.openQuestions.join("；")}` : "",
            ch.sampleVerifiedQuotes?.length ? `  原句参考：${ch.sampleVerifiedQuotes.join(" / ")}` : "",
          ].filter(Boolean).join("\n")).join("\n\n")
          : "【预览占位】尚未提供逐章独立阅读记录。",
      ),
    ];
  },
};
