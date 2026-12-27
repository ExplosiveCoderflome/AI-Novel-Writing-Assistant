import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  formatConversationSummaryBlock,
  formatDocumentAttachmentsBlock,
  type PromptDocumentAttachment,
} from "../../../core/multimodal";
import type { PromptAsset } from "../../../core/promptTypes";

export const bookEditResearchToolCallSchema = z.discriminatedUnion("tool", [
  z.object({
    tool: z.literal("read_chapter_prose"),
    chapterOrders: z.array(z.number().int().positive()).min(1).max(3),
    focus: z.string().trim().max(160).optional(),
  }),
  z.object({
    tool: z.literal("read_foreshadowing_and_resources"),
    statusFilter: z.enum(["all", "open", "overdue", "paid_off"]).optional(),
  }),
  z.object({
    tool: z.literal("read_character_relations"),
    characterNames: z.array(z.string().trim().min(1).max(80)).max(6).optional(),
  }),
  z.object({
    tool: z.literal("search_book_memory"),
    query: z.string().trim().min(2).max(200),
  }),
]);

export type BookEditResearchToolCall = z.infer<typeof bookEditResearchToolCallSchema>;

export const bookEditResearchOutputSchema = z.object({
  needsResearch: z.boolean(),
  rationale: z.string().trim().max(300).default(""),
  toolCalls: z.array(bookEditResearchToolCallSchema).max(4).default([]),
});

export type BookEditResearchPlan = z.infer<typeof bookEditResearchOutputSchema>;

export interface BookEditResearchPromptInput {
  snapshotText: string;
  conversationSummary?: string;
  documentAttachments?: PromptDocumentAttachment[];
  history: Array<{ requestText: string; replyText: string | null }>;
  focusContext?: string;
  requestText: string;
}

export const bookEditResearchPrompt: PromptAsset<BookEditResearchPromptInput, BookEditResearchPlan> = {
  id: "novel.director.book_edit_research",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 0 },
  outputSchema: bookEditResearchOutputSchema,
  render: (input, context) => {
    const isEnglish = context?.writingLanguage === "en";
    const historyBlock = input.history.length
      ? input.history
        .slice(-4)
        .map((turn, index) => [
          `Turn ${index + 1} Author: ${turn.requestText}`,
          turn.replyText ? `Turn ${index + 1} Assistant: ${turn.replyText.slice(0, 240)}` : null,
        ].filter(Boolean).join("\n"))
        .join("\n\n")
      : (isEnglish ? "None." : "无。");

    const systemContent = isEnglish
      ? [
        "You are the read-only Research Planner for the Novel Director's Book Edit Assistant.",
        "Before the assistant answers the author or proposes edits, decide whether extra verified evidence from the book is needed beyond the compact snapshot already provided.",
        "",
        "Available read-only tools (call at most 4 total):",
        "1. read_chapter_prose: read the actual written prose of up to 3 specific chapters (by chapterOrders) when the author asks about specific scenes, dialogue, continuity bugs, pacing/tone in written chapters, or when a proposed upstream edit might contradict specific written chapters.",
        "2. read_foreshadowing_and_resources: inspect the book's foreshadowing/payoff ledger and character inventory/resources when checking plot holes, overdue payoffs, clues, items, or long-term setups.",
        "3. read_character_relations: inspect detailed character relationship dynamics, secrets, trust/conflict levels, and character timelines when revising relationships, factions, or character arcs.",
        "4. search_book_memory: search across written prose and indexed book memory for a specific clue, prop, event, location, or subplot across many chapters.",
        "",
        "Decision rules:",
        "- Set needsResearch: false and toolCalls: [] whenever the snapshot ALREADY contains everything needed (for example: adding a straightforward persistent steering directive, tweaking a single volume title, or adding a brand-new force that does not touch written prose).",
        "- Set needsResearch: true with targeted toolCalls whenever verifying written prose, foreshadowing ledgers, character relations, or cross-chapter details will make the diagnosis or edit plan materially more accurate.",
        "- Only pass chapterOrders that actually exist among already-written chapters in the snapshot.",
        "- Keep rationale concise and in plain English.",
      ].join("\n")
      : [
        "你是小说工作台「AI 改书助手」的只读查证规划器。",
        "在改书助手回复作者或产出修改方案前，由你判断是否需要超出当前精简快照，按需调用只读工具查阅本书真实资料。",
        "",
        "可用的只读查证工具（最多调用 4 个）：",
        "1. read_chapter_prose：读取最多 3 个指定已写章节（按 chapterOrders）的真实正文文本。适用于作者询问具体章节写法/对白/节奏/逻辑漏洞，或本次设定修改需要精准核对前文已写段落。",
        "2. read_foreshadowing_and_resources：读取本书的伏笔台账（埋设/逾期/兑现状态与证据）和角色背包/关键道具台账。适用于排查伏笔遗漏、线索回收、道具流转或长线冲突。",
        "3. read_character_relations：读取角色关系网络（表面关系、隐秘关系、信任与冲突张力）与角色状态演变。适用于调整人物关系、阵营站队、势力代表人物或角色弧线。",
        "4. search_book_memory：在全书已写正文与知识库记忆中按关键词/语义检索特定线索、事件、地点或人物细节。适用于跨章查证具体细节。",
        "",
        "决策原则：",
        "- 如果现有全书快照已经完全足够回答或生成修改方案（例如只是新增一条通用文风/节奏纠偏指令、微调单个字段、或简单新增一个不涉及已写前文的设定），请直接返回 needsResearch: false 和 toolCalls: []，避免多余耗时。",
        "- 只要需要核对已写正文细节、检查伏笔与道具、核查人物关系张力、或跨章查证剧情一致性，就返回 needsResearch: true 并给出精准的工具调用。",
        "- read_chapter_prose 的 chapterOrders 必须来自快照中确实已写出正文的章节号。",
        "- rationale 用一句简短自然的中文说明为什么需要或不需要查证，不要暴露工具名或字段名。",
      ].join("\n");

    const summaryBlock = formatConversationSummaryBlock(input.conversationSummary, isEnglish);
    const docsBlock = formatDocumentAttachmentsBlock(input.documentAttachments, isEnglish);
    const humanContent = [
      "=== Book Snapshot ===",
      input.snapshotText,
      "",
      summaryBlock ? `${summaryBlock}\n` : "",
      docsBlock ? `${docsBlock}\n` : "",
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
