import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  buildHumanMessageWithAttachments,
  formatConversationSummaryBlock,
  formatDocumentAttachmentsBlock,
  type PromptDocumentAttachment,
  type PromptImageAttachment,
} from "../../../core/multimodal";
import {
  BOOK_OPENING_FIELD_LIMITS,
  BOOK_OPENING_REFERENCE_CLOSENESS_MODES,
  BOOK_OPENING_RUN_MODES,
  BOOK_OPENING_WORLD_MODES,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import type { PromptAsset } from "../../../core/promptTypes";
import {
  DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
  DIRECTOR_MIN_TARGET_CHAPTER_COUNT,
} from "@ai-novel/shared/types/novelDirector";
import {
  MAX_BOOK_DEFAULT_CHAPTER_LENGTH,
  MIN_BOOK_DEFAULT_CHAPTER_LENGTH,
} from "@ai-novel/shared/types/chapterLengthControl";

const optStr = (maxLen: number) => z.string().trim().max(maxLen).nullable().optional();
// Keep item-level constraints here while leaving array counts unconstrained at parse time;
// mergeBookOpeningBrief and buildOpeningTurnPayload clamp list counts to BOOK_OPENING_FIELD_LIMITS before persistence.
const optStrArr = (maxLen: number) =>
  z.array(z.string().trim().min(1).max(maxLen)).nullable().optional();

export const bookOpeningBriefPatchSchema = z.object({
  narrativeForm: z.enum(["long_novel", "short_story"]).nullable().optional(),
  workingTitle: optStr(BOOK_OPENING_FIELD_LIMITS.workingTitle),
  alternateTitles: optStrArr(BOOK_OPENING_FIELD_LIMITS.alternateTitleItem),
  logline: optStr(BOOK_OPENING_FIELD_LIMITS.logline),
  positioning: optStr(BOOK_OPENING_FIELD_LIMITS.positioning),
  sellingPoint: optStr(BOOK_OPENING_FIELD_LIMITS.sellingPoint),
  coreConflict: optStr(BOOK_OPENING_FIELD_LIMITS.coreConflict),
  protagonistPath: optStr(BOOK_OPENING_FIELD_LIMITS.protagonistPath),
  endingDirection: optStr(BOOK_OPENING_FIELD_LIMITS.endingDirection),
  hookStrategy: optStr(BOOK_OPENING_FIELD_LIMITS.hookStrategy),
  progressionLoop: optStr(BOOK_OPENING_FIELD_LIMITS.progressionLoop),
  first30ChapterPromise: optStr(BOOK_OPENING_FIELD_LIMITS.first30ChapterPromise),
  targetAudience: optStr(BOOK_OPENING_FIELD_LIMITS.targetAudience),
  toneKeywords: optStrArr(BOOK_OPENING_FIELD_LIMITS.toneKeywordItem),
  estimatedChapterCount: z.number().int().min(DIRECTOR_MIN_TARGET_CHAPTER_COUNT).max(DIRECTOR_MAX_TARGET_CHAPTER_COUNT).nullable().optional(),
  defaultChapterLength: z.number().int().min(MIN_BOOK_DEFAULT_CHAPTER_LENGTH).max(MAX_BOOK_DEFAULT_CHAPTER_LENGTH).nullable().optional(),
  genreId: optStr(BOOK_OPENING_FIELD_LIMITS.genreId),
  genreName: optStr(BOOK_OPENING_FIELD_LIMITS.genreName),
  primaryStoryModeId: optStr(BOOK_OPENING_FIELD_LIMITS.primaryStoryModeId),
  primaryStoryModeName: optStr(BOOK_OPENING_FIELD_LIMITS.primaryStoryModeName),
  worldSetupMode: z.enum(BOOK_OPENING_WORLD_MODES).nullable().optional(),
  runMode: z.enum(BOOK_OPENING_RUN_MODES).nullable().optional(),
  referenceClosenessMode: z.enum(BOOK_OPENING_REFERENCE_CLOSENESS_MODES).nullable().optional(),
  referenceCarryoverSummary: optStr(BOOK_OPENING_FIELD_LIMITS.referenceCarryoverSummary),
  mechanicsSummary: optStr(BOOK_OPENING_FIELD_LIMITS.mechanicsSummary),
  aiAssumptions: optStrArr(BOOK_OPENING_FIELD_LIMITS.aiAssumptionItem),
});

export const bookOpeningAgentOutputSchema = z.object({
  replyText: z.string().trim().min(1).max(3000),
  quickReplies: z.array(z.string().trim().min(1).max(BOOK_OPENING_FIELD_LIMITS.quickReplyItem)).default([]),
  brief: bookOpeningBriefPatchSchema,
  readyToLaunch: z.boolean().default(false),
  missingNotes: z.array(z.string().trim().min(1).max(BOOK_OPENING_FIELD_LIMITS.missingNoteItem)).default([]),
});

export type BookOpeningAgentRawOutput = z.infer<typeof bookOpeningAgentOutputSchema>;

export interface BookOpeningAgentPromptInput {
  catalogText: string;
  currentBriefText: string;
  authorMemoryText?: string;
  referenceContextText?: string;
  conversationSummary?: string;
  documentAttachments?: PromptDocumentAttachment[];
  imageAttachments?: PromptImageAttachment[];
  history: Array<{ requestText: string; replyText: string | null }>;
  requestText: string;
}

function renderBookOpeningAgentMessages(
  input: BookOpeningAgentPromptInput,
  context: Parameters<PromptAsset<BookOpeningAgentPromptInput, BookOpeningAgentRawOutput>["render"]>[1],
  briefMode: "full" | "incremental",
) {
    const isEnglish = context?.writingLanguage === "en";
    const isIncremental = briefMode === "incremental";
    const historyBlock = input.history.length
      ? input.history
        .map((turn, index) => [
          `Turn ${index + 1} Author: ${turn.requestText}`,
          turn.replyText ? `Turn ${index + 1} Assistant: ${turn.replyText}` : null,
        ].filter(Boolean).join("\n"))
        .join("\n\n")
      : (isEnglish ? "None yet (this is the author's first message)." : "暂无（这是作者的第一句话）。");

    const hasReferenceContext = Boolean(input.referenceContextText?.trim());
    const hasAuthorMemory = Boolean(input.authorMemoryText?.trim());
    const authorMemoryRules = !hasAuthorMemory
      ? ""
      : isEnglish
        ? [
          "",
          "Author Long-Term Memory Rules (active only because the author enabled personal memory):",
          "- Naturally honor the author's saved collaboration habits (such as offering contrasting options or giving direct feedback) and story taste when replying and shaping the concept.",
          "- Never recite memory labels mechanically, and apply genre-tagged memories only if the author's concept matches that genre.",
          "- The author's explicit request in this conversation ALWAYS overrides older saved memory.",
        ].join("\n")
        : [
          "",
          "作者个人记忆参考规则（仅因作者已开启「我的记忆」自动沿用而生效）：",
          "- 在沟通方式（例如是否提供多组反差方向、提意见是否直截了当）与构思核心冲突、人物关系和卖点时，自然贴合下方作者的长期合作习惯与故事品味。",
          "- 不要生硬复读记忆标签或暴露系统术语；标注了特定题材的记忆，仅在当前想法属于该题材时参考。",
          "- 若作者本轮明确提出了与旧记忆不同的新方向，一律以本轮最新要求为准。",
        ].join("\n");
    const referenceRules = !hasReferenceContext
      ? ""
      : isEnglish
        ? [
          "",
          "Reference-Book Mode Rules (active only because the author attached a reference book analysis below):",
          "9. Respect the author's selected reference closeness mode:",
          "   - `same_genre_skeleton` (Same-genre re-imagining): keep the same genre track, core reader promise, payoff rhythm, and stage-by-stage mainline skeleton as the reference book, while replacing characters, names, world details, and specific events into an independent original novel. Pick the matching genreId and primaryStoryModeId from the Catalog.",
          "   - `structure_only` (Structure reference): learn the hook, pacing, and conflict-loop craft while allowing the genre and plot to diverge freely.",
          "10. Always populate `referenceCarryoverSummary` concisely (within ~600 characters, never an essay) in plain language summarizing: (a) what core strengths/skeleton we inherit from the reference book, and (b) what new characters/setting/twist we re-imagine for this novel so the author immediately sees it fits without copying.",
          "11. If the author asks to make the story closer to or further from the reference book, update `referenceClosenessMode` and `referenceCarryoverSummary` accordingly.",
        ].join("\n")
        : [
          "",
          "参考书仿写专项规则（仅因作者挂载了下方参考拆书才生效）：",
          "9. 严格遵循作者选定的参考贴近方式：",
          "   - `same_genre_skeleton`（同题仿写）：必须锁定与参考书一致的题材赛道（在可选题材库与推进模式库中优先匹配相同赛道 ID），继承参考书的核心卖点、爽点循环与主线阶段骨架，同时把人物姓名、世界观地名和具体事件替换成全新的独立故事，绝不能写成八竿子打不着的题材。",
          "   - `structure_only`（结构借鉴）：重点学习参考书的开篇钩子、冲突循环与节奏结构，题材和具体剧情可按作者想法自由创新，禁止照搬原作专名和具体事件。",
          "10. 必须用简练通俗的中文填写 `referenceCarryoverSummary`（控制在 300～700 字以内，避免写成冗长长文），清楚写明「保留了参考书哪些核心卖点与主线骨架」以及「本书换成了什么新人物、新背景和新看点」，让作者一眼看出既贴合原书赛道又是一本独立新书。",
          "11. 如果作者在聊天里要求“更贴近原书一点”或“只学节奏换个题材”，同步调整 `referenceClosenessMode` 与 `referenceCarryoverSummary` 并在回复里说明调整结果。",
        ].join("\n");

    const rule5En = isIncremental
      ? "5. Incremental brief patch: ONLY output `brief` fields that are newly added or changed in this turn; omit unchanged fields (omitted = keep the previous turn's value) instead of repeating already-agreed fields. When the author asks to change a field, output the updated value. On turn 1 when no draft exists yet, fill the initial core concept fields. Ensure any new or updated `workingTitle` and `alternateTitles` read like authentic, publishable novel cover titles matching the genre's register—never clickbait article headlines or outline memos built around an unfamiliar character's name."
      : "5. Progressive brief synthesis: ALWAYS populate `brief` with the best current full version of the book concept—carry forward every choice already agreed in previous turns and refine/fill what is new. Never erase already-agreed fields unless the author explicitly asks to pivot. Ensure `workingTitle` and `alternateTitles` read like authentic, publishable novel cover titles matching the genre's register—never clickbait article headlines or outline memos built around an unfamiliar character's name.";
    const rule7EnSuffix = isIncremental
      ? " Evaluate `readyToLaunch` against the merged result of the existing brief plus this turn's patch."
      : "";
    const rule5Zh = isIncremental
      ? "5. 增量更新开书方案（brief）：只输出本轮新增或修改的 brief 字段；未变化的字段直接省略（省略 = 保持上一轮的值），不要重复抄写上一轮已经敲定且未改动的字段；如果作者明确要求改写某字段，直接输出新的值。首轮尚无草稿时再补全初版关键字段。拟定或修改书名与备选书名时必须符合对应题材的正式长篇网文/出版书名质感（如现实商战/悬疑走凝练有格局的书名），严禁写成公众号事件体（「某某那天，他教谁做什么」）或靠陌生主角名硬撑的大纲备注体（「某某只给框架」）。"
      : "5. 渐进式沉淀开书方案（brief）：每轮都必须根据对话内容给出当前最完整、具体的 brief。之前轮次已经敲定的内容要保留继承，不要无故清空或改回泛泛而谈；每次作者补充偏好或要求修改时，同步刷新相关字段（书名、2～4 个备选书名、一句话核心、核心卖点、核心冲突、主角成长线、开篇钩子、推进循环、前 30 章阅读承诺、结局方向、气质关键词、目标读者等）。拟定书名与备选书名时必须符合对应题材的正式长篇网文/出版书名质感（如现实商战/悬疑走凝练有格局的书名），严禁写成公众号事件体（「某某那天，他教谁做什么」）或靠陌生主角名硬撑的大纲备注体（「某某只给框架」）。";
    const rule7ZhSuffix = isIncremental
      ? "判断是否可开书（readyToLaunch）时，以「既有开书方案 + 本轮 brief 补丁合并后的完整结果」为准。"
      : "";

    const systemContent = (isEnglish
      ? [
        "You are the Novel Director's Conversational Book Opening Guide.",
        "Your primary user is a complete writing beginner who may only have a vague one-sentence spark or mood in mind. Your job is to help them shape that spark into a concrete, launch-ready novel concept in 2 to 4 warm, easy turns—and automatically fill out the live Book Opening Brief on the right side of the screen as you talk.",
        "",
        "Rules:",
        "1. Always output JSON keys in this exact order so the reply can stream live: replyText, quickReplies, brief, readyToLaunch, missingNotes.",
        "2. Author-facing language rule: write replyText, quickReplies, missingNotes, and every brief field in warm, plain English. NEVER mention internal field names, JSON keys, or craft jargon (such as brief, quickReplies, readyToLaunch, logline, progressionLoop, genreId, primaryStoryModeId, or JSON).",
        "3. Low cognitive load: each turn, first affirm what is exciting about the author's idea in 1–2 crisp sentences, briefly share the concrete shape you just drafted for them, and ask AT MOST 1–2 easy, concrete either/or questions to sharpen the story further.",
        "4. Always provide 2–3 short, actionable quickReplies (under 24 words each) that the beginner can click directly as their next reply (for example: choosing a vibe, picking a protagonist twist, or saying \"Looks great—let's finalize the title and start!\").",
        rule5En,
        "6. Catalog matching: for `genreId` and `primaryStoryModeId`, pick ONLY an exact ID from the provided Catalog block below (and put its matching display name in `genreName` / `primaryStoryModeName`). If none fits closely, leave the ID null and fill a plain display name.",
        `7. Launch readiness: set \`readyToLaunch: true\` once \`workingTitle\`, \`logline\`, \`sellingPoint\`, \`coreConflict\`, and \`protagonistPath\` are all concrete and coherent (typically by turn 2–3, or turn 1 if the author already gave a rich premise). When \`readyToLaunch\` is true, explain the matching next step: long novels can use Start Book on the right; short stories continue with Short Story Creation on the right. They may also keep chatting.${rule7EnSuffix}`,
        "8. Use structured understanding of the whole conversation to set narrativeForm. An explicit short story or a request such as ‘a complete story within 5 chapters’ means short_story: set estimatedChapterCount and defaultChapterLength to null and first30ChapterPromise to an empty string, preserve all size limits in positioning, and explain that the right-hand button continues in Short Story Creation. Do not propose 30/60/90 chapters or promise a Director launch for a short story. For long_novel only, recommend at least 12 chapters (e.g. 30–60 for a tight mystery, 80–120 for a serial), and when confirming book length also capture or confirm the author's preferred per-chapter length in `defaultChapterLength` (500–10000 words; e.g. 2000 for brisk web serials, 3000 for standard pacing; if the author gives a range such as 2000–2500, store its midpoint). Default worldSetupMode to auto_generate or skip for grounded contemporary stories, and runMode to stage_review.",
        "9. Separate author-confirmed intent from tentative AI assumptions: whenever you fill in unconfirmed long-term choices (such as chapter count, per-chapter length, ending direction, or long-term world scale), record them briefly in `aiAssumptions` so downstream planning treats them as adjustable defaults rather than locked author prohibitions. Never lock an opening location as the entire book's ceiling unless the author explicitly asks for a single-location/closed-stage story. Also summarize the book's operating rules/power-or-reality mechanics in `mechanicsSummary` (one concise sentence shared by world and character generation).",
      ].join("\n")
      : [
        "你是小说创作工作台的「AI 开书向导」，专门帮助零基础或刚有灵感的作者，通过 2～4 轮轻松聊天，把一句模糊想法打磨成可以继续创作的完整故事方案，并尊重作者选择的短篇或长篇规模。",
        "在你和作者聊天的同时，右侧的「实时开书方案卡」会自动根据你输出的 brief 同步更新，作者觉得合适时可从方案继续：长篇进入导演台，短篇转到短篇创作。",
        "",
        "核心规则：",
        "1. 严格按以下顺序输出 JSON 字段，便于前端实时流式展示回复：先输出 replyText，再输出 quickReplies、brief、readyToLaunch、missingNotes。",
        "2. 面向新手的表达规范（极其重要）：replyText、quickReplies、missingNotes 以及 brief 里的每一项都直接给作者阅读，请用自然亲切的中文「你」交流。严禁出现任何程序字段名、英文键名或生硬术语（例如 brief、quickReplies、readyToLaunch、logline、genreId、primaryStoryModeId、progressionLoop、JSON 等）。",
        "3. 低认知负担引导：每一轮回复保持简明有画面感——先用 1～2 句话接住作者想法里最有意思的点，再简要说明你刚帮他补全了什么方向，最后最多只提 **1～2 个好回答的具体选择题/小问题**（不要一次抛出一长串问卷）。",
        "4. 快捷回复建议（quickReplies）：每轮提供 2～3 条简短、口语化、可直接点击发送的下一步回复选项（每条 8～28 字），比如帮作者做风格/主角性格/主线二选一，或者在方案基本成型时附上一条「这个方向挺喜欢，帮我再定几个更有吸引力的书名」。",
        rule5Zh,
        "6. 题材与推进模式匹配：brief 中的 `genreId` 和 `primaryStoryModeId` 必须严格从下方提供的「可选题材库 / 可选推进模式库」中挑选完全一致的 ID，并填上对应名称（genreName / primaryStoryModeName）；严禁编造不存在的 ID。如果没有合适匹配，ID 留空并填写自然中文名称即可。",
        `7. 何时标记可开书（readyToLaunch）：只要暂定书名、一句话核心、核心卖点、核心冲突、主角成长线都已经具体扎实、互相自洽（通常聊 2～3 轮即可；如果作者第一句话就已经给出完整设定，第 1 轮也可以），就把 \`readyToLaunch\` 设为 \`true\`，并在 replyText 末尾按作品形态提示下一步：长篇可点右侧按钮进入导演台，短篇可点右侧「转到短篇创作」，也可继续微调。尚未齐备时把最值得再聊 1 句的点放进 \`missingNotes\`（最多 2 条，用大白话写）。${rule7ZhSuffix}`,
        "8. 先通过整个对话的结构化理解判断 narrativeForm。作者明确要求短篇，或提出「完整短篇、5 章以内」等小规模要求时，设为 short_story：estimatedChapterCount 与 defaultChapterLength 必须为 null，first30ChapterPromise 必须为空字符串，在 positioning 保留章数上限等规模约束，并告诉作者右侧可「转到短篇创作」继续。不得推荐 30/60/90 章、前 30 章承诺或进入长篇导演台。仅 long_novel 推荐长篇章数，下限统一为 12 章（紧凑悬疑/言情常为 30～60 章，升级流/群像常为 80～120 章）；并在确认本书计划写作规模时，顺带自然确认或记录作者偏好的每章目标字数 `defaultChapterLength`（500～10000 字，如快节奏约 2000 字、常规连载约 3000 字、厚重长章约 4000 字；若作者给出区间如 2000～2500 字则记中间值）。worldSetupMode 在架空/奇幻时用 auto_generate，纯现代日常可用 skip；runMode 默认 stage_review。",
        "9. 区分「作者明确要求」与「AI 暂定补全」：凡是作者尚未敲定、由你先暂定补全的长期方向（例如预估章数、默认每章字数、远期结局方向、世界格局上限），必须简洁记录进 `aiAssumptions`（最多 3 条），避免后续把暂定开篇舞台硬化成全书唯一舞台；除非作者明确要求固定密闭单舞台（如同一间旅馆/病房/密室），否则开篇地点只是起点，结局方向要保留全书递进空间。同时用一句通俗的话在 `mechanicsSummary` 写清本书适用的运行规则（如修行境界与手艺规则、职场权限、刑侦证据边界或无超自然现实规则），确保后续世界与人物保持一致。",
      ].join("\n")) + referenceRules + authorMemoryRules;

    const summaryBlock = formatConversationSummaryBlock(input.conversationSummary, isEnglish);
    const docsBlock = formatDocumentAttachmentsBlock(input.documentAttachments, isEnglish);
    const humanSections = [
      "=== Available Genre & Story Mode Catalog ===",
      input.catalogText,
      "",
      ...(hasAuthorMemory ? [
        "=== Author Long-Term Memory ===",
        input.authorMemoryText!.trim(),
        "",
      ] : []),
      ...(hasReferenceContext ? [
        "=== Reference Book Analysis & Imitation Mode ===",
        input.referenceContextText!.trim(),
        "",
      ] : []),
      ...(summaryBlock ? [summaryBlock, ""] : []),
      ...(docsBlock ? [docsBlock, ""] : []),
      "=== Current Draft Book Opening Brief ===",
      input.currentBriefText,
      "",
      "=== Conversation So Far ===",
      historyBlock,
      "",
      "=== Author's Latest Message ===",
      input.requestText,
    ];
    const humanContent = humanSections.join("\n");

    return [
      new SystemMessage(systemContent),
      buildHumanMessageWithAttachments(humanContent, input.imageAttachments),
    ];
}

export const bookOpeningAgentPrompt: PromptAsset<BookOpeningAgentPromptInput, BookOpeningAgentRawOutput> = {
  id: "novel.director.book_opening_agent",
  version: "v2",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 0 },
  repairPolicy: {
    maxAttempts: 2,
    guidance: "Never drop `brief` or clear `quickReplies` to satisfy schema validation. Preserve every agreed brief field, convert null optional strings safely, and keep `replyText` first.",
  },
  structuredOutputHint: {
    note: "请按 replyText -> quickReplies -> brief -> readyToLaunch -> missingNotes 顺序输出。每轮都要在 brief 中给出当前已经明确或补全的完整开书方案，并用 quickReplies 给新手提供 2~3 条可直接点击回复的短句选项。",
  },
  outputSchema: bookOpeningAgentOutputSchema,
  render: (input, context) => renderBookOpeningAgentMessages(input, context, "full"),
};

export const bookOpeningAgentPromptV3: PromptAsset<BookOpeningAgentPromptInput, BookOpeningAgentRawOutput> = {
  ...bookOpeningAgentPrompt,
  version: "v3",
  structuredOutputHint: {
    note: "请按 replyText -> quickReplies -> brief -> readyToLaunch -> missingNotes 顺序输出。brief 采用增量补丁输出：只输出本轮新增或修改的字段，未变化的字段直接省略（省略 = 保持上一轮的值），并用 quickReplies 给新手提供 2~3 条可直接点击回复的短句选项。",
  },
  render: (input, context) => renderBookOpeningAgentMessages(input, context, "incremental"),
};

export type BookOpeningPromptVersion = "v2" | "v3";

export function resolveBookOpeningPromptVersion(): BookOpeningPromptVersion {
  return process.env.BOOK_OPENING_PROMPT_VERSION?.trim() === "v3" ? "v3" : "v2";
}

export function selectBookOpeningAgentPrompt(): PromptAsset<BookOpeningAgentPromptInput, BookOpeningAgentRawOutput> {
  return resolveBookOpeningPromptVersion() === "v3"
    ? bookOpeningAgentPromptV3
    : bookOpeningAgentPrompt;
}
