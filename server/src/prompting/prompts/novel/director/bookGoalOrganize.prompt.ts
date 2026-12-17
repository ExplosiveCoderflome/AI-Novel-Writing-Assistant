import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  BOOK_GOAL_ITEM_KEYS,
  BOOK_GOAL_LIMITS,
  BOOK_GOAL_SOURCES,
} from "@ai-novel/shared/types/director/bookGoal";
import type { PromptAsset } from "../../../core/promptTypes";

export const bookGoalOrganizeOutputSchema = z.object({
  scaleLabel: z.string().trim().max(BOOK_GOAL_LIMITS.scaleLabel).default(""),
  scaleWarning: z.string().trim().max(BOOK_GOAL_LIMITS.scaleWarning).nullable().optional(),
  items: z.array(z.object({
    key: z.enum(BOOK_GOAL_ITEM_KEYS),
    value: z.string().trim().max(BOOK_GOAL_LIMITS.itemValue).default(""),
    source: z.enum(BOOK_GOAL_SOURCES).default("open"),
    reason: z.string().trim().max(BOOK_GOAL_LIMITS.itemReason).nullable().optional(),
  })).min(1).max(BOOK_GOAL_ITEM_KEYS.length),
});

export type BookGoalOrganizeRawOutput = z.infer<typeof bookGoalOrganizeOutputSchema>;

export interface BookGoalOrganizePromptInput {
  authorStatement: string;
  bookContextText: string;
  tentativeAiEndingDirection?: string;
  aiAssumptions?: string[];
  existingBookGoalText?: string;
}

export const bookGoalOrganizePrompt: PromptAsset<
  BookGoalOrganizePromptInput,
  BookGoalOrganizeRawOutput
> = {
  id: "novel.director.book_goal.organize",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 0 },
  repairPolicy: {
    maxAttempts: 2,
    guidance: "Always return valid JSON with `scaleLabel`, optional `scaleWarning`, and `items` covering the 7 canonical book-goal keys. Never mark AI guesses as `author_locked`.",
  },
  structuredOutputHint: {
    note: "请严格输出 scaleLabel、scaleWarning 与 7 项 items（protagonist_end_state、final_conflict、world_reach、core_relationship_end、must_deliver、avoid、final_emotion），并准确区分 author_locked / ai_suggested / open。",
  },
  outputSchema: bookGoalOrganizeOutputSchema,
  render: (input, context) => {
    const isEn = context?.writingLanguage === "en";
    const hasAuthorStatement = Boolean(input.authorStatement.trim());

    const systemContent = isEn
      ? [
        "You are a senior story architect organizing an author's whole-book goal and ending vision into a clean, structured BookGoal.",
        "",
        "Strict Semantic Rules:",
        "1. Author authority comes first, never invent genre templates:",
        "   - Do NOT assume a fantasy/xuanhuan novel must ascend to the peak of the universe, or that a novel must switch maps after N chapters.",
        "   - A single-hotel mystery, a lifelong cozy sect-management story, or an expanding world-scale epic are all equally valid—follow THIS book's premise and the author's stated wishes.",
        "2. Strictly distinguish `source` for each of the 7 items:",
        "   - `author_locked`: ONLY use when the author's own `Author Statement` (or an existing `author_locked` item that the author did not contradict/clear) explicitly states or confirms that requirement.",
        "   - `ai_suggested`: Use when the author did NOT state that dimension, yet a long-form plan benefits from a concrete recommendation grounded in this story's premise/tentative brief. Always fill a brief `reason` explaining why you suggest it.",
        "   - `open`: Use when the author left it open and it should NOT be forced into a hard constraint yet (leave `value` empty string `\"\"`).",
        "   - CRITICAL: Anything coming ONLY from `Tentative AI Ending` or `Tentative AI Assumptions` is NEVER `author_locked`—treat it as `ai_suggested` or `open`.",
        "   - CRITICAL: If `Author Statement` is empty, do NOT produce any new `author_locked` items.",
        "3. Capture explicit negative constraints accurately:",
        "   - Whenever the author says what they do NOT want (e.g., 'do not ascend to another realm', 'no harem', 'stay as a shopkeeper'), put it in `avoid` as `author_locked` and align `world_reach` / `protagonist_end_state` with it.",
        "4. `scaleLabel`: Synthesize a natural, story-specific scale phrase in 2–12 words (e.g., 'Single-sect politics', 'Continental alchemy pinnacle', 'Closed-room mystery loop'). Never force a rigid preset tier.",
        "5. `scaleWarning`: ONLY when the desired scope clearly mismatches the planned chapter count (e.g., 60 chapters aiming for multi-universe conquest, or 400 chapters with a tiny single-incident conflict), write a calm 1–2 sentence advisory reminder for the author to decide—NEVER silently overwrite the author's locked wishes. Otherwise set `scaleWarning` to null.",
        "6. Output all 7 canonical keys exactly once: protagonist_end_state, final_conflict, world_reach, core_relationship_end, must_deliver, avoid, final_emotion. Write in plain, concrete author-facing English with zero internal jargon.",
      ].join("\n")
      : [
        "你是一位资深的中文长篇小说策划编辑，负责把作者关于「这本书最终走到哪里」的原话与当前作品信息，整理成结构清晰、来源分明的全书目标（BookGoal）。",
        "",
        "核心判断规则（必须严格遵守）：",
        "1. 尊重作者意图，绝不套用题材模板：",
        "   - 绝不默认「玄幻就必须称霸世界/飞升诸天」「写到多少章就必须换地图」。",
        "   - 全程经营宗门/开丹铺的种田文、只发生在一间旅馆的悬疑、或是从底层一路登顶世界巅峰的升级长篇，都可以成立——一切以这本书的实际设定和作者意愿为准。",
        "2. 严格区分每一项的来源标注（source）：",
        "   - `author_locked`（作者已确定）：**仅当**「作者原话」中明确表达或确认了该项要求（或原全书目标中本就是 `author_locked` 且未被作者推翻/清空）时，才能标为 `author_locked`。",
        "   - `ai_suggested`（AI 建议）：作者没提、但长篇规划值得先有一个参考方向时，结合本书核心冲突与篇幅给出具体建议，并必须在 `reason` 里用一句话说明推荐理由。",
        "   - `open`（暂未确定）：作者刻意留白或当前无需过早定死的维度，标为 `open` 且 `value` 置为空字符串 `\"\"`。",
        "   - 严禁越权：仅出现在「AI 暂定结局」或「AI 暂定假设」里的内容，**绝不能**标成 `author_locked`，只能标为 `ai_suggested` 或 `open`。",
        "   - 若「作者原话」为空，绝不能凭空把任何新内容标成 `author_locked`。",
        "3. 准确承接否定要求：",
        "   - 只要作者明确说了「不要……」「不想……」（例如「不要飞升」「不要换大世界」「就想留在宗门当丹铺掌柜」），必须把否定要求写入 `avoid` 并标为 `author_locked`，同时让 `world_reach` / `protagonist_end_state` 与之保持一致。",
        "4. `scaleLabel`：用一句简短自然的中文概括本书的故事格局规模（如「宗门规则内破局」「全大陆丹道巅峰」「单城连环谜案闭环」「边城商行崛起」），完全按本书内容归纳，不要套固定档位枚举。",
        "5. `scaleWarning`：仅当目标格局与预计章数存在明显失配时（例如 60 章却要写诸天万界称尊，或 420 章却只打算解决一件单人小纠纷），用 1～2 句平和的话提醒作者自行权衡，**严禁**擅自篡改作者已锁定的意愿；没有明显失配时输出 `null`。",
        "6. `items` 必须完整覆盖以下 7 个键各一次：protagonist_end_state（主角最终状态）、final_conflict（终局核心对决/收束）、world_reach（全书舞台与世界边界）、core_relationship_end（核心关系归宿）、must_deliver（全书必须兑现的看点/承诺）、avoid（明确不要走的方向）、final_emotion（结局留给读者的核心余味）。全部用通俗自然的中文表达，不要出现任何英文键名或程序术语。",
      ].join("\n");

    const humanSections = [
      isEn ? "=== Book Context ===" : "=== 作品基础信息与现状 ===",
      input.bookContextText.trim(),
      "",
      isEn ? "=== Author Statement (Author-Confirmed Input) ===" : "=== 作者原话（只有这部分属于作者明确表达）===",
      hasAuthorStatement
        ? input.authorStatement.trim()
        : (isEn ? "(Empty — the author has not locked a specific ending statement yet.)" : "（空——作者暂未写明具体终局要求。）"),
      "",
      ...(input.tentativeAiEndingDirection?.trim() ? [
        isEn
          ? "=== Tentative AI Ending Direction (NOT author-confirmed; at most ai_suggested) ==="
          : "=== AI 暂定结局参考（非作者确认，最多只能作为 ai_suggested）===",
        input.tentativeAiEndingDirection.trim(),
        "",
      ] : []),
      ...(input.aiAssumptions?.length ? [
        isEn
          ? "=== Tentative AI Assumptions (NOT author-confirmed) ==="
          : "=== AI 暂定假设（非作者锁定）===",
        ...input.aiAssumptions.map((item, idx) => `${idx + 1}. ${item}`),
        "",
      ] : []),
      ...(input.existingBookGoalText?.trim() ? [
        isEn ? "=== Existing BookGoal (Preserve prior author_locked items unless overridden above) ===" : "=== 原有全书目标（除非作者原话明确调整或否定，否则保留既有 author_locked 项）===",
        input.existingBookGoalText.trim(),
        "",
      ] : []),
    ];

    return [
      new SystemMessage(systemContent),
      new HumanMessage(humanSections.join("\n")),
    ];
  },
};
