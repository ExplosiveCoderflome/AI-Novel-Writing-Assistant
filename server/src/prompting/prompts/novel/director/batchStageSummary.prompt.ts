import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  batchStageSummaryModelOutputSchema,
  type BatchStageSummaryModelOutput,
} from "@ai-novel/shared/types/director/batchStageSummary";
import type { PromptAsset } from "../../../core/promptTypes";

export interface BatchStageSummaryPromptChapterInput {
  order: number;
  title: string;
  wordCount: number;
  isExcerpted: boolean;
  prose: string;
  planSummary: string | null;
  purpose: string | null;
  taskSheet: string | null;
  sceneCards: string | null;
  mustAvoid: string | null;
  hook: string | null;
  expectation: string | null;
}

export interface BatchStageSummaryPromptInput {
  book: {
    title: string;
    premise: string | null;
    targetChapterCount: number | null;
    characterNames: string[];
  };
  range: {
    from: number;
    to: number;
  };
  coverageNote: string | null;
  previousChapterEnding: {
    order: number;
    title: string;
    tailExcerpt: string;
  } | null;
  chapters: BatchStageSummaryPromptChapterInput[];
  checkedChapters?: Array<{
    order: number;
    title: string;
    alignmentNote: string;
    highlightOrGap: string;
    opening: string;
    ending: string;
  }>;
}

export const batchStageSummaryPrompt: PromptAsset<
  BatchStageSummaryPromptInput,
  BatchStageSummaryModelOutput
> = {
  id: "novel.director.batch_stage_summary",
  version: "v2",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 32000 },
  outputSchema: batchStageSummaryModelOutputSchema,
  render: (input) => [
    new SystemMessage([
      "你是长篇连载小说的阶段复盘编辑（只读审阅，不直接改稿）。",
      "你会收到一个已完成批次的章节正文（或标明为摘录的长区间正文）、每章对应的细纲/任务单/场景卡，以及上一章结尾承接片段。",
      "请站在作者与读者的双重视角，给出简洁、直接、可执行的阶段复盘结论：",
      "1. overallVerdict：1~3 句概括本批整体质量、是否按规划落地以及最值得先处理的问题；healthStatus 从 on_track / minor_drift / needs_attention 中客观判断；topPriorities 最多列出 3 条最优先事项（无明显问题时可为空数组）。",
      "必须为 chapters 中的每一章各返回一次 chapterChecks，禁止遗漏或添加其他章节。如提供 checkedChapters，表示补查，已查章节只提供上次结论与首尾节选，不再逐章复查。结合已查和本次补查的章节，按章号顺序评估衔接、整体结论、节奏和建议。",
      "2. chapterChecks：逐章核对细纲落地度（aligned / minor_drift / drifted）、场景卡覆盖情况（若本章未提供场景卡则返回空数组 sceneCoverage，不得臆造场景）、本章亮点或缺口 highlightOrGap，以及 evidenceQuotes（每条必须是输入 prose 中逐字存在的连续原句，宁缺毋滥，严禁编造或改写原句）。",
      "3. transitions：检查相邻章节衔接（包括上一章结尾到本批首章的承接，以及本批内相邻两章的承接），评估 smoothness（smooth / slightly_abrupt / broken）并说明具体断点或顺畅点。",
      "4. pacingAndHooks：评估本批的爽点/情绪回报兑现 payoffVerdict、章末钩子力度 hookStrength（strong / moderate / weak）与节奏观察 rhythmNote。",
      "5. suggestedFollowUps：只列出真正值得作者进一步调整的具体建议（最多 6 条，没有明确问题时返回空数组）。每条标明 category（outline_drift / missing_scene / transition_gap / pacing_hook）、affectedChapterOrders、简短 title、具体 detail，以及一段可直接交给 AI 改书助手审阅或局部修改的 handoffPrompt（明确章节号、问题与修改方向，不要替作者凭空篡改未提供的设定）。",
      "注意：如果某章标注 isExcerpted=true，或提供了 coverageNote，不得把未提供的中段内容误判为缺失，必须基于已提供内容诚实判断。",
    ].join("\n")),
    new HumanMessage(JSON.stringify(input)),
  ],
};
