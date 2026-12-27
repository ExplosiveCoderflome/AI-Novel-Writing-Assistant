import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../../core/promptTypes";

export const safeChapterRewriteModelOutputSchema = z.object({
  rewrittenContent: z.string().min(1),
  summary: z.string().min(1),
});

export type SafeChapterRewriteModelOutput = z.infer<typeof safeChapterRewriteModelOutputSchema>;

export interface SafeChapterRewritePromptInput {
  bookTitle: string;
  chapterOrder: number;
  chapterTitle: string;
  reason: string;
  hardForbiddenRules: string[];
  authorPreferences: string[];
  previousChapterTail?: string | null;
  nextChapterHead?: string | null;
  chapterContent: string;
}

/**
 * Whole-chapter safe rewrite candidate generation for already-readable chapters (#647).
 * Produces a single replacement draft for author preview; never writes to the manuscript.
 */
export const safeChapterRewritePrompt: PromptAsset<
  SafeChapterRewritePromptInput,
  SafeChapterRewriteModelOutput
> = {
  id: "novel.editing.safe_chapter_rewrite",
  version: "v1",
  taskType: "writer",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 48000 },
  contextRequirements: [
    { group: "chapter_mission", priority: 100, sourceHint: "Chapter goal and rewrite reason." },
    { group: "style_contract", priority: 86, sourceHint: "Author preferences and anti-AI guidance." },
    { group: "world_slice", priority: 78, sourceHint: "Hard forbidden rules and established facts." },
    { group: "recent_chapters", priority: 64, sourceHint: "Neighbor chapter continuity anchors." },
  ],
  outputSchema: safeChapterRewriteModelOutputSchema,
  structuredOutputHint: {
    mode: "auto",
    note: "返回整章重写正文与一句话改动摘要，保持 JSON 稳定。",
  },
  render: (input) => {
    const safeInput = input ?? {
      bookTitle: "示例作品",
      chapterOrder: 1,
      chapterTitle: "示例章",
      reason: "整理可读性",
      hardForbiddenRules: [] as string[],
      authorPreferences: [] as string[],
      previousChapterTail: null,
      nextChapterHead: null,
      chapterContent: "",
    };
    const hardForbiddenRules = Array.isArray(safeInput.hardForbiddenRules) ? safeInput.hardForbiddenRules : [];
    const authorPreferences = Array.isArray(safeInput.authorPreferences) ? safeInput.authorPreferences : [];
    return [
      new SystemMessage([
        `你是《${safeInput.bookTitle || "示例作品"}》的章节整章重写助手。`,
        "任务：在不改剧情事实、人物身份、因果与视角的前提下，为已生成的可阅读章节产出一整章可直接替换的候选正文。",
        "【铁律】",
        "1. 严禁新增原文没有的物证、人物、设定、结局转向或提前揭秘。",
        "2. 必须遵守本书硬性禁区与已确认作者偏好。",
        "3. 保持人称与叙事视角不变。",
        "4. 输出完整章节正文，不要 Markdown 标题壳，不要解释过程。",
        "5. summary 用一句话说明主要改法（例如理顺格式、压缩解释腔、补足动作承接）。",
      ].join("\n")),
      new HumanMessage([
        `【章节】第 ${safeInput.chapterOrder} 章《${safeInput.chapterTitle || "未命名"}》`,
        `【重写说明】${safeInput.reason || "整理可读性并改善表达"}`,
        hardForbiddenRules.length > 0 ? `【本书硬性禁区】${hardForbiddenRules.join("；")}` : "",
        authorPreferences.length > 0 ? `【已确认作者偏好】${authorPreferences.join("；")}` : "",
        safeInput.previousChapterTail?.trim()
          ? `【上一章尾段（仅供衔接，勿改写）】\n${safeInput.previousChapterTail.trim()}`
          : "",
        safeInput.nextChapterHead?.trim()
          ? `【下一章开头（仅供衔接，勿改写）】\n${safeInput.nextChapterHead.trim()}`
          : "",
        "",
        "【当前章节正文】",
        safeInput.chapterContent?.trim() || "【预览占位】尚未传入章节正文。",
      ].filter(Boolean).join("\n")),
    ];
  },
};
