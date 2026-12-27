import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  storyBranchExplorationOutputSchema,
  type StoryBranchExplorationModelOutput,
} from "@ai-novel/shared/types/novel/storyBranching";
import type { PromptAsset } from "../../../core/promptTypes";

export interface StoryBranchExplorePromptInput {
  bookTitle: string;
  forkAfterChapterOrder: number;
  forkChapterExcerpt: string;
  authorQuestion: string;
  projectionChapters: number;
  hardForbiddenRules: string[];
  includeTrialScene: boolean;
}

export const storyBranchExplorePrompt: PromptAsset<
  StoryBranchExplorePromptInput,
  StoryBranchExplorationModelOutput
> = {
  id: "novel.branching.explore_routes",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 20000 },
  outputSchema: storyBranchExplorationOutputSchema,
  render: (input) => {
    const safeInput = input ?? {
      bookTitle: "示例作品",
      forkAfterChapterOrder: 1,
      forkChapterExcerpt: "【预览占位】尚未传入分叉起点章节原文。",
      authorQuestion: "探索后续关键抉择的不同发展路线",
      projectionChapters: 5,
      hardForbiddenRules: [],
      includeTrialScene: false,
    };
    const hardForbiddenRules = Array.isArray(safeInput.hardForbiddenRules) ? safeInput.hardForbiddenRules : [];
    return [
      new SystemMessage([
        `你是《${safeInput.bookTitle || "示例作品"}》的多路线剧情推演伙伴。`,
        "【铁律】",
        "1. 所有路线都在隔离草案中推演，绝不修改正式主线正文。",
        "2. 给出 2～4 条动机真实、代价清晰的不同剧情分支，必须明确列出每条路线所需的「前期铺垫前提（requiredEarlierSetups）」。",
        "3. 必须遵守本书硬性禁区，不得为制造强反转而破坏既有硬事实。",
      ].join("\n")),
      new HumanMessage([
        `分叉起点：第 ${safeInput.forkAfterChapterOrder ?? 1} 章之后｜推演跨度：未来 ${safeInput.projectionChapters ?? 5} 章`,
        `作者想探索的假设：${safeInput.authorQuestion || "待填写"}`,
        hardForbiddenRules.length > 0 ? `本书硬性禁区：${hardForbiddenRules.join("；")}` : "",
        safeInput.includeTrialScene ? "请为每条路线附带一段关键试写场景（trialSceneDraft）。" : "",
        "",
        `【第 ${safeInput.forkAfterChapterOrder ?? 1} 章原文参考】`,
        safeInput.forkChapterExcerpt || "【预览占位】",
      ].filter(Boolean).join("\n")),
    ];
  },
};
