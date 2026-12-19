import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { BookGoal } from "@ai-novel/shared/types/director/bookGoal";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import { chapterInspection } from "@ai-novel/shared/types/director/finalReview/contract";
import type { z } from "zod";
import type { PromptAsset, PromptContextBlock } from "../../../core/promptTypes";
import { renderSelectedContextBlocks } from "../../../core/renderContextBlocks";
import { buildBookGoalContextBlock, type StructuredBookGoalSummary } from "../bookGoalContext";

export interface InspectionInput {
  book: {
    title: string;
    premise: string | null;
    promise: string | null;
    target: number;
    opening: string | null;
    ending: string | null;
    milestones: string[];
    characterNames?: string[];
    bookGoal?: StructuredBookGoalSummary;
  };
  chapter: {
    order: number;
    title: string;
    taskSheet: string | null;
    mustAvoid: string | null;
    paragraphs: Record<string, string>;
  };
  previousEnding: string | null;
  nextOpening: string | null;
  earlierConcerns: string[];
}

export function buildFinalInspectionContextBlocks(
  bookGoal: BookGoal | null | undefined,
  writingLanguage?: WritingLanguage,
): PromptContextBlock[] {
  const block = buildBookGoalContextBlock(bookGoal, {
    writingLanguage,
    purposeHint: writingLanguage === "en"
      ? "Verify that [author_locked] ending goals and must-deliver promises are fulfilled by the book's ending and that locked avoid exclusions are respected."
      : "结合全书结尾与本章位置，核对 [author_locked] 终局状态、终局核心对决、世界边界、核心关系归宿与必兑现看点是否真正兑现，以及是否违背已锁定的 avoid 方向。",
  });
  return block ? [block] : [];
}

export const finalInspectionPrompt: PromptAsset<InspectionInput, z.infer<typeof chapterInspection>> = {
  id: "novel.director.final_inspection",
  version: "v3",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: {
    maxTokensBudget: 24000,
    preferredGroups: ["book_goal"],
  },
  outputSchema: chapterInspection,
  render: (input, context) => {
    const selectedBookGoal = Boolean(
      context?.selectedBlockIds.includes("book_goal")
      || context?.blocks.some((block) => block.id === "book_goal"),
    );
    const payload = selectedBookGoal && input.book.bookGoal
      ? { ...input, book: { ...input.book, bookGoal: undefined } }
      : input;
    const contextText = context && context.blocks.length > 0
      ? renderSelectedContextBlocks(context)
      : "";
    return [
      new SystemMessage(
        "你是长篇小说的完稿编辑。通读这一章，结合本书开篇、结尾、已保存的故事进展、读者承诺、全书目标（book_goal）、章节任务和相邻章的衔接，检查情节前后矛盾、人物立场、重复叙述，以及章末承接或结局兑现。若上下文提供了全书目标（book_goal 或 book.bookGoal），在审读后段与终局章节时重点核对作者已锁定（[author_locked]）的主角最终状态、终局核心对决、世界边界、核心关系归宿与必须兑现看点是否真实兑现，以及是否触碰作者锁定的明确不要走的方向（avoid）；标注为 [ai_suggested] 的条目允许随剧情合理调整，未列出的留白维度不视为缺失或违背。旧审校意见只作线索，必须用当前正文复核。只列出影响阅读且可在本章局部处理的问题，每项标明已有段号 paragraph，quote 必须是该段连续原句，problem 说明读者会在哪里困惑，advice 给出具体方向。可补充结构化分类字段：category 从 continuity/character/pacing/repetition/payoff/style/other 中选择；characterNames 列出涉及的本书人物名（优先使用 book.characterNames 中的标准人名）；若该问题牵涉多章伏笔、人物线或跨章设定矛盾，在 crossChapterTag 给出一句简短统一的主题标签以便跨章关联（纯单章问题可省略）。保留有意的悬念、口吻和留白，不臆测未提供的章节。没有明确问题时返回空 findings。",
      ),
      new HumanMessage(
        contextText
          ? `${contextText}\n\n${JSON.stringify(payload)}`
          : JSON.stringify(payload),
      ),
    ];
  },
};
