import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { AUTHOR_PREFERENCE_DIMENSIONS, AUTHOR_PREFERENCE_SCOPES } from "@ai-novel/shared/types/novel/authorPersonalization";
import { COMPARATIVE_STUDY_DIMENSIONS } from "@ai-novel/shared/types/novel/bookLearning";
import type { PromptAsset } from "../../../core/promptTypes";

const suggestedLessonSchema = z.object({
  lessonId: z.string().trim().min(1).max(80),
  dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS),
  title: z.string().trim().min(1).max(120),
  ruleStatement: z.string().trim().min(1).max(600),
  scope: z.enum(AUTHOR_PREFERENCE_SCOPES),
  rationale: z.string().trim().min(1).max(400),
});

// 1. Same-range Comparative Study (isolated reference vs target book)
export interface ComparativeStudyPromptInput {
  targetBookTitle: string;
  referenceTitle: string;
  fromChapterOrder: number;
  toChapterOrder: number;
  focusQuestion: string;
  referenceChapters: Array<{ order: number; title: string; content: string }>;
  targetChapters: Array<{ order: number; title: string; content: string }>;
}

export const comparativeStudyOutputSchema = z.object({
  summary: z.string().trim().min(1).max(1200),
  dimensions: z.array(z.object({
    dimension: z.enum(COMPARATIVE_STUDY_DIMENSIONS),
    referenceApproach: z.string().trim().min(1).max(800),
    targetApproach: z.string().trim().min(1).max(800),
    reasonForDifference: z.string().trim().min(1).max(800),
    applicableConditions: z.array(z.string().trim().min(1).max(240)).max(6),
    suggestedAdjustment: z.string().trim().min(1).max(800),
  })).min(1).max(4),
  doNotCopyGuardrails: z.array(z.string().trim().min(1).max(240)).max(8),
  suggestedLessons: z.array(suggestedLessonSchema).max(6),
});

export type ComparativeStudyPromptOutput = z.infer<typeof comparativeStudyOutputSchema>;

const PREVIEW_COMPARATIVE_INPUT: ComparativeStudyPromptInput = {
  targetBookTitle: "我的作品",
  referenceTitle: "参考样稿",
  fromChapterOrder: 1,
  toChapterOrder: 3,
  focusQuestion: "比较前三章的冲突切入与回报节奏",
  referenceChapters: [{ order: 1, title: "参考第一章", content: "开篇即出现危机。" }],
  targetChapters: [{ order: 1, title: "本书第一章", content: "开篇交代日常背景。" }],
};

export const comparativeStudyPrompt: PromptAsset<
  ComparativeStudyPromptInput | undefined,
  ComparativeStudyPromptOutput
> = {
  id: "novel.learning.comparative_study",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 32000 },
  outputSchema: comparativeStudyOutputSchema,
  render: (input) => {
    const payload = input ?? PREVIEW_COMPARATIVE_INPUT;
    return [
      new SystemMessage(
        [
          "你是小说拆书学习教练。请在严格相同的阅读章节范围内，比较参考书稿与作者本书的写作技法。",
          "固定比较四个维度（dimensions 逐一覆盖）：",
          "- opening_conflict（开篇冲突）",
          "- character_entrance（人物出场）",
          "- information_density（信息密度）",
          "- payoff_timing（回报时机）",
          "严格隔离与防照搬红线：",
          "1. 只学习结构、节奏与技法，严禁在 suggestedAdjustment 或 suggestedLessons 中照搬参考稿的任何原句、人名、地名、设定专名或具体桥段！",
          "2. 只依据当前传入的 [fromChapterOrder, toChapterOrder] 范围分析，不得臆测或引用未提供的后续章节。",
          "3. 每个维度必须给出适用条件（applicableConditions）和差异原因（reasonForDifference），说明为什么某种做法适合参考书但不一定适合本书。",
          "4. doNotCopyGuardrails 明确列出本次学习须避免照搬的元素。",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(payload)),
    ];
  },
};

// 2. Post-revision Recheck (same question, same model, same range)
export interface PostRevisionRecheckPromptInput {
  bookTitle: string;
  originalQuestion: string;
  fromChapterOrder: number;
  toChapterOrder: number;
  chapters: Array<{
    chapterOrder: number;
    chapterTitle: string;
    beforeContent: string;
    afterContent: string;
  }>;
}

const recheckItemSchema = z.object({
  itemId: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(160),
  detail: z.string().trim().min(1).max(800),
  chapterOrder: z.number().int().min(1),
  beforeQuote: z.string().trim().max(600).optional(),
  afterQuote: z.string().trim().max(600).optional(),
  uncertaintyReason: z.string().trim().max(400).optional(),
});

export const postRevisionRecheckOutputSchema = z.object({
  overallVerdict: z.string().trim().min(1).max(1200),
  improvedItems: z.array(recheckItemSchema).max(12),
  unresolvedItems: z.array(recheckItemSchema).max(12),
  indeterminateItems: z.array(recheckItemSchema).max(12),
  newRisks: z.array(z.string().trim().min(1).max(300)).max(8),
  suggestedLessons: z.array(suggestedLessonSchema).max(6),
});

export type PostRevisionRecheckPromptOutput = z.infer<typeof postRevisionRecheckOutputSchema>;

const PREVIEW_RECHECK_INPUT: PostRevisionRecheckPromptInput = {
  bookTitle: "我的作品",
  originalQuestion: "检查开篇节奏是否拖沓",
  fromChapterOrder: 1,
  toChapterOrder: 1,
  chapters: [{
    chapterOrder: 1,
    chapterTitle: "第一章",
    beforeContent: "他坐了很久，想了很多过去的事。",
    afterContent: "电话响到第三声，他才伸手按住。",
  }],
};

export const postRevisionRecheckPrompt: PromptAsset<
  PostRevisionRecheckPromptInput | undefined,
  PostRevisionRecheckPromptOutput
> = {
  id: "novel.learning.post_revision_recheck",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 32000 },
  outputSchema: postRevisionRecheckOutputSchema,
  render: (input) => {
    const payload = input ?? PREVIEW_RECHECK_INPUT;
    return [
      new SystemMessage(
        [
          "你是小说修后复查编辑。请沿用完全相同的 originalQuestion 和章节范围，对比修改前后（beforeContent / afterContent）的正文变化。",
          "硬性规则：",
          "1. 严格区分三类结果：",
          "   - improvedItems：有明确前后文本依据证明已改善的问题（尽可能给出 beforeQuote 和 afterQuote 的连续原句）。",
          "   - unresolvedItems：问题在修改后仍明确存在。",
          "   - indeterminateItems：仅凭当前修改范围或文本尚无法可靠判断的问题（必须填 uncertaintyReason）。",
          "2. 若修改引入了新的衔接/人设/节奏风险，填入 newRisks。",
          "3. suggestedLessons 可提炼本次改稿中值得沉淀为本书长期经验的做法（最多 6 条，且保持客观可选，不得要求强制启用）。",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(payload)),
    ];
  },
};
