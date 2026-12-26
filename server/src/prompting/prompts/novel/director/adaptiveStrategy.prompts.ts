import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  adaptiveWindowStrategyOutputSchema,
  type AdaptiveWindowStrategyModelOutput,
} from "@ai-novel/shared/types/novel/adaptiveDirector";
import type { PromptAsset } from "../../../core/promptTypes";

export interface AdaptiveWindowStrategyPromptInput {
  bookTitle: string;
  fromChapterOrder: number;
  toChapterOrder: number;
  authorizedTotalBudgetTokens: number;
  recentReaderFeedbackSummary?: string | null;
  plannedChapters: Array<{
    order: number;
    title: string;
    summary?: string | null;
  }>;
}

export const adaptiveWindowStrategyPrompt: PromptAsset<
  AdaptiveWindowStrategyPromptInput,
  AdaptiveWindowStrategyModelOutput
> = {
  id: "novel.director.adaptive_window_strategy",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 16000 },
  outputSchema: adaptiveWindowStrategyOutputSchema,
  render: (input) => {
    const safeInput = input ?? {
      bookTitle: "示例作品",
      fromChapterOrder: 1,
      toChapterOrder: 3,
      authorizedTotalBudgetTokens: 120_000,
      recentReaderFeedbackSummary: null,
      plannedChapters: [],
    };
    const plannedChapters = Array.isArray(safeInput.plannedChapters) ? safeInput.plannedChapters : [];
    return [
      new SystemMessage([
        `你是《${safeInput.bookTitle || "示例作品"}》的 V2 自适应导演策略顾问。`,
        "【职责与边界】",
        "1. 识别接下来章节窗口中的关键剧情节点（milestone_climax / turning_point）与普通日常/过渡章节（routine）。",
        "2. 把更多上下文回读与深度一致性审校预算分配给关键节点，普通章节采用轻量策略（lightweight）并允许安静留白章节（allowQuietChapter=true）。",
        "3. 你只提出可解释的策略建议；授权范围、费用上限、手改锁定保护与模型选择权由程序守卫最终裁定，禁止越权。",
        "4. recommendedModelCalls 表示单章核心写作/验收/修复/复核阶段（draft/accept/repair/verify）的模型调用上限，至少 2 次（轻量章节建议 2–3 次，标准/深度章节建议 4–6 次）。",
      ].join("\n")),
      new HumanMessage([
        `窗口范围：第 ${safeInput.fromChapterOrder ?? 1}～${safeInput.toChapterOrder ?? 1} 章｜总授权预算上限：${safeInput.authorizedTotalBudgetTokens ?? 60_000} tokens`,
        safeInput.recentReaderFeedbackSummary ? `近期独立读者反馈摘要：${safeInput.recentReaderFeedbackSummary}` : "",
        "",
        ...(plannedChapters.length > 0
          ? plannedChapters.map((ch) => `- 第 ${ch.order} 章《${ch.title}》：${ch.summary || "待展开"}`)
          : ["- 【预览占位】尚未提供窗口章节规划。"]),
      ].filter(Boolean).join("\n")),
    ];
  },
};
