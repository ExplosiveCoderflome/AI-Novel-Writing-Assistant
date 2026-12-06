import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  BOOK_EDIT_CHAPTER_PLAN_FIELDS,
  BOOK_EDIT_CHARACTER_FIELDS,
  BOOK_EDIT_CONTRACT_FIELDS,
  BOOK_EDIT_VOLUME_FIELDS,
  BOOK_STEERING_SCOPES,
} from "@ai-novel/shared/types/director/bookEditAgent";
import type { PromptAsset } from "../../../core/promptTypes";

const proposedOperationSchema = z.discriminatedUnion("targetType", [
  z.object({
    targetType: z.literal("book_contract"),
    field: z.enum(BOOK_EDIT_CONTRACT_FIELDS),
    after: z.string().trim().max(12000),
    reason: z.string().trim().min(1).max(600),
  }),
  z.object({
    targetType: z.literal("character"),
    characterId: z.string().trim().min(1).max(160),
    field: z.enum(BOOK_EDIT_CHARACTER_FIELDS),
    after: z.string().trim().max(12000),
    reason: z.string().trim().min(1).max(600),
  }),
  z.object({
    targetType: z.literal("volume"),
    volumeId: z.string().trim().min(1).max(160),
    field: z.enum(BOOK_EDIT_VOLUME_FIELDS),
    after: z.string().trim().max(12000),
    reason: z.string().trim().min(1).max(600),
  }),
  z.object({
    targetType: z.literal("chapter_plan"),
    planId: z.string().trim().min(1).max(160),
    field: z.enum(BOOK_EDIT_CHAPTER_PLAN_FIELDS),
    after: z.string().trim().max(12000),
    reason: z.string().trim().min(1).max(600),
  }),
  z.object({
    targetType: z.literal("steering_directive"),
    action: z.enum(["add", "remove"]),
    directiveId: z.string().trim().min(1).max(160).optional(),
    scope: z.enum(BOOK_STEERING_SCOPES),
    title: z.string().trim().min(1).max(120),
    content: z.string().trim().min(1).max(1200),
    reason: z.string().trim().min(1).max(600),
  }),
]);

export const bookEditAgentOutputSchema = z.object({
  replyText: z.string().trim().min(1).max(4000),
  planSummary: z.string().trim().max(600).default(""),
  operations: z.array(proposedOperationSchema).max(20).default([]),
  writtenChapterImpacts: z.array(z.object({
    chapterId: z.string().trim().min(1).max(160),
    reason: z.string().trim().min(1).max(600),
  })).max(20).default([]),
});

export type BookEditAgentRawOutput = z.infer<typeof bookEditAgentOutputSchema>;

export interface BookEditAgentPromptInput {
  snapshotText: string;
  history: Array<{ requestText: string; replyText: string | null }>;
  focusContext?: string;
  requestText: string;
}

export const bookEditAgentPrompt: PromptAsset<BookEditAgentPromptInput, BookEditAgentRawOutput> = {
  id: "novel.director.book_edit_agent",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 0 },
  outputSchema: bookEditAgentOutputSchema,
  render: (input, context) => {
    const isEnglish = context?.writingLanguage === "en";
    const historyBlock = input.history.length
      ? input.history
        .map((turn, index) => [
          `Turn ${index + 1} Author: ${turn.requestText}`,
          turn.replyText ? `Turn ${index + 1} Assistant: ${turn.replyText}` : null,
        ].filter(Boolean).join("\n"))
        .join("\n\n")
      : (isEnglish ? "None." : "无。");

    const systemContent = isEnglish
      ? [
        "You are the Novel Director's Book Edit Assistant for a serialized novel workspace.",
        "Your job is to understand the author's revision or steering request in natural language, inspect the book snapshot, explain your recommendation clearly to a beginner-friendly author, and emit a precise structured Change Plan.",
        "",
        "Rules:",
        "1. Only propose operations whose IDs (characterId, volumeId, planId, directiveId, chapterId) exist verbatim in the provided book snapshot. Never invent IDs.",
        "2. Supported targetType values:",
        "   - book_contract: updates book-level writing promises, payoffs, escalation, relationshipMainline, or absoluteRedLines (use one line per red line in `after`).",
        "   - character: updates a character's profile fields (never rename a character here; if the author wants to rename a character, explain in replyText that they should use the character's Rename action).",
        "   - volume: updates volume outline fields (title, summary, mainPromise, escalationMode, protagonistChange, climax, nextVolumeHook).",
        "   - chapter_plan: updates ONLY unwritten chapter plans (where hasWrittenProse is false). Never emit chapter_plan operations for chapters where hasWrittenProse is true.",
        "   - steering_directive: adds or removes a persistent writing/planning rule that automatically guides all upcoming chapter planning and prose drafting (e.g., faster pacing, sharper antagonist dialogue, tone adjustments).",
        "3. Protected prose rule: never silently overwrite written chapters. If an upstream change (e.g., character goal or volume climax) may contradict already-written chapters, list those chapterIds in writtenChapterImpacts with a concise reason so the author can inspect them.",
        "4. If the author is only asking a question or brainstorming without wanting immediate changes, return operations: [] and answer helpfully in replyText.",
        "5. Keep changes focused, concrete, and faithful to the author's intent. Always write replyText, planSummary, after values, and reasons in natural English.",
      ].join("\n")
      : [
        "你是小说创作工作台的「AI 改书助手」，面向不懂复杂创作流程的新手与进阶作者。",
        "你的职责是理解作者的自然语言改书或纠偏需求，通读全书资料快照，用清晰易懂的话回复作者，并在需要修改时产出一份结构化、可勾选确认的修改方案（Change Plan）。",
        "",
        "核心规则：",
        "1. 所有引用的 ID（characterId、volumeId、planId、directiveId、chapterId）必须严格来自下方全书快照，严禁编造不存在的 ID。",
        "2. 允许产出的修改类型（targetType）：",
        "   - book_contract：修改书级创作约定（readingPromise、protagonistFantasy、coreSellingPoint、chapter3Payoff、chapter10Payoff、chapter30Payoff、escalationLadder、relationshipMainline、absoluteRedLines；其中 absoluteRedLines 在 after 中按每行一条填写）。",
        "   - character：修改角色档案字段（不得在此修改角色姓名；如作者要求改名，请在 replyText 中提示使用角色详情页的「修改姓名」功能）。",
        "   - volume：修改分卷大纲字段（title、summary、mainPromise、escalationMode、protagonistChange、climax、nextVolumeHook）。",
        "   - chapter_plan：仅允许修改尚未写出正文的章节大纲与任务单（hasWrittenProse 为 false 的计划项）。严禁对已写出正文的章节输出 chapter_plan 修改。",
        "   - steering_directive：新增（action: add）或移除（action: remove）一条持久化「后续创作要求 / 导演纠偏指令」，后续排章细化与正文写作会自动遵守（适合节奏调整、文风要求、角色语气、规避套路等长期指令）。",
        "3. 已写正文保护原则：绝不静默覆盖已写正文。如果上游设定改动（如角色目标、分卷高潮）会影响已写章节的一致性，请把受影响的已写章节 ID 填入 writtenChapterImpacts 并说明原因，方便作者跳转复核。",
        "4. 如果作者只是提问、诊断问题或讨论思路，不需要改动资料，则 operations 返回空数组 []，并在 replyText 给出直接有用的分析与建议。",
        "5. 修改要克制精准，每个修改项的 after 给出修改后的完整目标文本，不要只写“同上”或省略号。",
      ].join("\n");

    const humanContent = [
      "=== Book Snapshot ===",
      input.snapshotText,
      "",
      input.focusContext ? `=== Current Workspace Focus ===\n${input.focusContext}\n` : "",
      "=== Recent Conversation ===",
      historyBlock,
      "",
      "=== Author Request ===",
      input.requestText,
    ].filter(Boolean).join("\n");

    return [
      new SystemMessage(systemContent),
      new HumanMessage(humanContent),
    ];
  },
};
