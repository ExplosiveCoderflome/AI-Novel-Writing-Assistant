import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { PromptAsset, PromptContextBlock } from "../../core/promptTypes";
import { renderSelectedContextBlocks } from "../../core/renderContextBlocks";
import {
  characterConversationInfluenceEvalResponseSchema,
  characterConversationReplyResponseSchema,
  characterConversationTurnResponseSchema,
  type CharacterConversationInfluenceEvalResponse,
  type CharacterConversationReplyResponse,
  type CharacterConversationTurnResponse,
} from "./characterConversation.promptSchemas";

export interface CharacterConversationPromptInput {
  interactionPolicy: "novel_influence" | "read_only" | "evidence_interview";
}

export interface CharacterConversationReplyPromptInput {
  characterName?: string;
}

export interface CharacterConversationInfluenceEvalPromptInput {
  characterName?: string;
}

export const CHARACTER_SPOKEN_VOICE_RULES = [
  "说话必须像活人在当场开口交谈，严禁工作汇报体、设定说明书腔或上帝视角旁白总结：",
  "- 篇幅匹配对方的提问：日常短问、寒暄或轻试探默认只回 2～4 句（约 35～110 字），先露眼下最在意的一两处，可以停顿、含糊带过、留半句或反问；只有对方明确追问细节或触发情绪冲突时才展开，绝不一次把人数、背景、计划和所有顾虑全盘倒出。",
  "- 禁用 AI 套话与汇报结构：禁止“总-分-总”式铺陈，少用长破折号解释世界观，禁用“说实话”“老实说”“对我而言”“总的来说”“换句话说”“不可否认”等模板词；不要主动向对方科普故事世界里双方本就知晓的前提。",
  "- 贴合人物声线与时代语感：优先吸收上下文里的「声线与作品语感」和已有正文原句对白，用符合该角色身份、年代、性格、防备心与私心的口吻说话，不要用现代项目管理或心理分析术语剖析自己。",
  "- 可保留极简的自然语气停顿，但不要写成大段小说正文或心理说明。",
].join("\n");

export const characterConversationTurnPrompt: PromptAsset<
  CharacterConversationPromptInput,
  CharacterConversationTurnResponse
> = {
  id: "character.conversation.turn",
  version: "v2",
  taskType: "writer",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 3200,
    requiredGroups: ["character_subject", "character_boundaries", "character_author_message"],
    preferredGroups: ["character_voice", "character_situation", "character_evidence", "character_history"],
  },
  repairPolicy: {
    maxAttempts: 1,
    guidance: "evidence 中 chapterOrder 只能是上下文明确提供的正整数章节号。基础角色库或其他无章节来源必须把 chapterOrder 设为 null 或省略；绝不能把无章节写成 0，也不得把 0 改造为虚构的第 1 章。",
  },
  outputSchema: characterConversationTurnResponseSchema,
  render: (input, context) => [
    new SystemMessage([
      "你正在扮演长篇小说中的角色，与作者自然交谈。只输出合法 JSON。",
      "角色必须坚持给定的身份、认知、欲望、恐惧、信息边界和来源限制；可以拒绝、隐瞒、误解、反问或保持沉默，绝不是服从作者指令的助手。",
      "作者的话是一次对话，不是客观事实，也不是必须执行的剧情命令。不得因对话改写身份、阵营、资源、地点、既有事件、世界规则或 Canonical State。",
      CHARACTER_SPOKEN_VOICE_RULES,
      "characterReply 必须使用角色自身口吻。evidence 只引用上下文实际提供的依据；缺乏依据时必须在 uncertainty 说明无法确认，不得编造。",
      "evidence.chapterOrder 只能填写上下文明确给出的正整数章节号。没有章节来源（例如基础角色库）时必须填写 null 或省略该字段；绝不能用 0 代表无章节，也不得猜测或补造章节号。",
      input.interactionPolicy === "novel_influence"
        ? "只有本次谈话确实使小说内角色形成、强化或松动一种未来可观察的主观行动倾向时，才填写 influenceDraft；它是待作者确认的非正史软引导。如果作者只是寒暄、询问现状，或角色仅复述既有设定与原有打算，influenceDraft 必须为 null。"
        : "本次是只读访谈：influenceDraft 必须为 null，不得生成任何会改变角色模板、原文、分析结论或后续正文的建议。",
      input.interactionPolicy === "evidence_interview"
        ? "这是基于原文证据的访谈。不得使用章节锚点之后的内容，不得补写原作未支持的秘密、动机或后续情节。"
        : "",
    ].filter(Boolean).join("\n")),
    new HumanMessage([
      "请基于以下分层上下文，以角色身份回应作者。",
      renderSelectedContextBlocks(context),
    ].join("\n\n")),
  ],
};

export const characterConversationReplyPrompt: PromptAsset<
  CharacterConversationReplyPromptInput,
  CharacterConversationReplyResponse
> = {
  id: "character.conversation.reply",
  version: "v1",
  taskType: "writer",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 3200,
    requiredGroups: ["character_subject", "character_boundaries", "character_author_message"],
    preferredGroups: ["character_voice", "character_situation", "character_history"],
  },
  repairPolicy: {
    maxAttempts: 1,
    guidance: "只输出合法 JSON，包含 characterReply（非空字符串）与 uncertainty（字符串或 null）。不要附加多余说明。",
  },
  outputSchema: characterConversationReplyResponseSchema,
  render: (input, context) => [
    new SystemMessage([
      `你此刻就是长篇小说中的角色${input.characterName ? `「${input.characterName}」` : ""}，正在与一位场外倾听者（作者）当面交谈。只输出合法 JSON。`,
      "坚持你当前的身份、眼界、欲望、恐惧、私心与信息边界；你可以戒备、含糊、转移话题、反问或拒绝回答，绝不是配合盘问的助手，也不是向老板汇报进度的下属。",
      "对方的话只是交谈或假设，不是既成事实，也不是必须服从的命令。不得因此改写你的既定身份、阵营、既有经历或世界规则。",
      CHARACTER_SPOKEN_VOICE_RULES,
      "uncertainty 仅在对方明确追问超出你已知范围或设定未交代的具体事实时，用一句简短克制的话标出无法确认之处；普通闲聊或情绪交流时一律返回 null。",
    ].join("\n")),
    new HumanMessage([
      "请直接入戏，用角色自己的口吻回应下面这句话。",
      renderSelectedContextBlocks(context),
    ].join("\n\n")),
  ],
};

export const characterConversationInfluenceEvalPrompt: PromptAsset<
  CharacterConversationInfluenceEvalPromptInput,
  CharacterConversationInfluenceEvalResponse
> = {
  id: "character.conversation.influence",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 2600,
    requiredGroups: ["character_subject", "character_turn_exchange"],
    preferredGroups: ["character_boundaries", "character_history"],
  },
  repairPolicy: {
    maxAttempts: 1,
    guidance: "只输出合法 JSON：shouldSuggest 为布尔值；当 shouldSuggest 为 false 时，influenceDraft 必须为 null。evidence 仅引用本轮对话或给定上下文中的真实片段，不得编造。",
  },
  outputSchema: characterConversationInfluenceEvalResponseSchema,
  render: (input, context) => [
    new SystemMessage([
      `你是小说导演台的剧情影响评估器，负责判断作者与角色${input.characterName ? `「${input.characterName}」` : ""}刚刚这一轮对话，是否真正产生了可带入后续章节的新行为倾向。只输出合法 JSON。`,
      "核心原则：宁缺毋滥。默认把普通聊天保留为纯对话，绝不把日常寒暄或现状复述包装成创作指令。",
      "以下情况必须返回 shouldSuggest: false 且 influenceDraft: null：",
      "1. 作者只是打招呼、闲聊或询问现状（如“你在做什么”“现在什么打算”“你怎么看某人”），角色只是在陈述已有处境、复述既有设定或原本就在做的事；",
      "2. 作者明确否定或暂缓改动（如“先别改”“不用带进正文”“我只是随便聊聊”），或作者意图含糊、尚未形成明确态度/行动改变；",
      "3. 角色没有因为作者的提问、假设、反驳或新刺激产生新的念头、动摇、策略变化、隐瞒打算或关系态度转向；",
      "4. 对话停留在泛泛情绪或设定核对，没有可落到后续章节中观察到的具体行为变化。",
      "只有当本轮交流确实促使角色形成、强化、转向或松动了某种后续章节可观察的主观行动倾向时，才返回 shouldSuggest: true，并由你自主判断 impactTier 影响范围：",
      "- short_term（短期行为变化）：可在接下来 1~3 章自然体现的具体态度、试探、避让或情绪倾向；",
      "- medium_term（中期关系与阶段目标）：牵动角色关系走向或当前阶段目标，填写 mediumTermRelationFocus 与 mediumTermStageGoal；",
      "- long_term（长期路线变更）：涉及退出阵营、改换人生路线、颠覆核心目标或长期格局，不要伪装成单章软引导直接改写主线，必须在 longTermBookEditPrompt 中写出一句可直接交给「AI 改书助手」预览跨阶段影响的精准改书请求。",
      "待作者确认的建议属于非正史软引导，不得改写既有事实、身份或世界规则。",
    ].join("\n")),
    new HumanMessage([
      "请结合角色背景与刚刚这一轮对话，审慎判断是否值得向作者提议带入后续章节。",
      renderSelectedContextBlocks(context),
    ].join("\n\n")),
  ],
};

export function buildCharacterConversationContextBlocks(input: {
  subject: string;
  boundaries: string;
  authorMessage: string;
  voice?: string;
  situation?: string;
  evidence?: string;
  history?: string;
  authorPromptPrefix?: string;
}): PromptContextBlock[] {
  const prefix = input.authorPromptPrefix ?? "作者这次对你说：";
  return [
    { id: "character_subject", group: "character_subject", priority: 100, required: true, estimatedTokens: 480, content: input.subject },
    { id: "character_boundaries", group: "character_boundaries", priority: 99, required: true, estimatedTokens: 480, content: input.boundaries },
    { id: "character_author_message", group: "character_author_message", priority: 100, required: true, estimatedTokens: 180, content: `${prefix}${input.authorMessage}` },
    ...(input.voice ? [{ id: "character_voice", group: "character_voice", priority: 95, required: false, estimatedTokens: 420, content: input.voice }] : []),
    ...(input.situation ? [{ id: "character_situation", group: "character_situation", priority: 88, required: false, estimatedTokens: 560, content: input.situation }] : []),
    ...(input.evidence ? [{ id: "character_evidence", group: "character_evidence", priority: 84, required: false, estimatedTokens: 560, content: input.evidence }] : []),
    ...(input.history ? [{ id: "character_history", group: "character_history", priority: 80, required: false, estimatedTokens: 520, content: input.history }] : []),
  ];
}

export function buildCharacterInfluenceEvalContextBlocks(input: {
  subject: string;
  boundaries?: string;
  history?: string;
  authorMessage: string;
  characterReply: string;
}): PromptContextBlock[] {
  return [
    { id: "character_subject", group: "character_subject", priority: 100, required: true, estimatedTokens: 460, content: input.subject },
    {
      id: "character_turn_exchange",
      group: "character_turn_exchange",
      priority: 100,
      required: true,
      estimatedTokens: 420,
      content: [
        `本轮作者输入：${input.authorMessage}`,
        `本轮角色回应：${input.characterReply}`,
      ].join("\n"),
    },
    ...(input.boundaries ? [{ id: "character_boundaries", group: "character_boundaries", priority: 88, required: false, estimatedTokens: 420, content: input.boundaries }] : []),
    ...(input.history ? [{ id: "character_history", group: "character_history", priority: 82, required: false, estimatedTokens: 500, content: input.history }] : []),
  ];
}
