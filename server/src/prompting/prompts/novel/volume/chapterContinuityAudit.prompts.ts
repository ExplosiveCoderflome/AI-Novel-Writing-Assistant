import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../../core/promptTypes";

export const chapterContinuityConflictSchema = z.object({
  subject: z.string().trim().min(1),
  attribute: z.string().trim().min(1),
  establishedFact: z.string().trim().min(1),
  establishedChapterOrder: z.number().int().positive(),
  conflictingPlanChapterOrder: z.number().int().positive(),
  conflictingClaim: z.string().trim().min(1),
  severity: z.enum(["medium", "high", "critical"]),
  repairSuggestion: z.string().trim().min(1),
});

export const chapterContinuityAuditOutputSchema = z.object({
  hasBlockingConflict: z.boolean(),
  summary: z.string().trim().min(1),
  conflicts: z.array(chapterContinuityConflictSchema).default([]),
});

export type ChapterContinuityAuditOutput = z.infer<typeof chapterContinuityAuditOutputSchema>;

export interface ChapterContinuityAuditPromptInput {
  novelTitle: string;
  establishedChapters: Array<{
    chapterOrder: number;
    title: string;
    source: "written_fact" | "previous_plan";
    summary: string;
    mustAvoid?: string | null;
    endingState?: string | null;
  }>;
  candidatePlans: Array<{
    chapterOrder: number;
    title: string;
    summary: string;
    mustAvoid?: string | null;
    expectation?: string | null;
    endingState?: string | null;
  }>;
}

const CHAPTER_CONTINUITY_AUDIT_EXAMPLE: ChapterContinuityAuditOutput = {
  hasBlockingConflict: true,
  summary: "第 5 章计划与第 3 章已确立的人物会面和物品交付事实直接矛盾。",
  conflicts: [
    {
      subject: "周明远",
      attribute: "行踪与会面状态",
      establishedFact: "第 3 章主角已找到周明远并将修好的旧表当面归还。",
      establishedChapterOrder: 3,
      conflictingPlanChapterOrder: 5,
      conflictingClaim: "第 5 章计划写主角去寻周明远却得知其三年前已搬走、查无此人，且 mustAvoid 禁止周明远出场。",
      severity: "critical",
      repairSuggestion: "改写第 5 章摘要与 mustAvoid，沿用周明远已在第 3-4 章出场并收回旧表的事实，围绕后续异变或新线索推进。",
    },
  ],
};

export const chapterContinuityAuditPrompt: PromptAsset<
  ChapterContinuityAuditPromptInput,
  ChapterContinuityAuditOutput
> = {
  id: "novel.volume.chapter_continuity_audit",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
  },
  structuredOutputHint: {
    placement: "stable_prefix",
    example: CHAPTER_CONTINUITY_AUDIT_EXAMPLE,
    note: "只报告基于输入的真实跨章硬事实矛盾；前文未提及的新增设定不算矛盾。无矛盾时返回 hasBlockingConflict=false、conflicts=[]。",
  },
  outputSchema: chapterContinuityAuditOutputSchema,
  render: (input) => [
    new SystemMessage([
      "你是长篇小说章节规划的跨章事实一致性审查器。",
      "你的任务是核对待执行的后续章节计划是否与前序已写正文事实或前序章节计划存在直接矛盾。",
      "",
      "只输出合法 JSON 对象，不要输出 Markdown、解释或额外文本。",
      "",
      "核对边界：",
      "1. 重点检查人物存活/行踪/已建立会面关系、关键物品的归属/形态/交付状态、核心时间线与不可逆事件结果，以及 mustAvoid 是否禁止了前文已经发生的既定事实。",
      "2. 仅报告前后直接相悖的事实冲突；正常的剧情发展、状态推进或前文未提及的新线索不算矛盾。",
      "3. 已写正文事实（written_fact）的权威高于未写规划（previous_plan）；若后续计划与已写正文冲突，必须优先建议修改后续计划，不得改写已写正文。",
      "4. 严重级别：critical 表示直接推翻核心人物行踪/生死/物品归属或使后续主线无法自洽；high 表示重要状态或时间线明显冲突；medium 表示局部设定衔接隐患。",
      "5. 存在任何 critical 或 high 级冲突时 hasBlockingConflict 设为 true，否则设为 false。",
    ].join("\n")),
    new HumanMessage([
      `小说标题：${input.novelTitle}`,
      "",
      "前序已确立事实（按章序排列）：",
      JSON.stringify(input.establishedChapters),
      "",
      "待核对的后续章节计划：",
      JSON.stringify(input.candidatePlans),
    ].join("\n")),
  ],
};
