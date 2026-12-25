import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  characterAgencyActionOutputSchema,
  type CharacterAgencyActionModelOutput,
  type CharacterAgencyProfile,
} from "@ai-novel/shared/types/novel/characterAgency";
import type { PromptAsset } from "../../../core/promptTypes";

/**
 * Strictly single-character prompt input for D8 Character Agency Simulation.
 * NEVER receives other characters' `hiddenSecrets` or author omniscient spoilers!
 */
export interface CharacterAgencyTurnPromptInput {
  bookTitle: string;
  atChapterOrder: number;
  round: number;
  publicSituationSummary: string;
  /** Only this single character's own profile (strictly isolated from sibling secrets). */
  character: CharacterAgencyProfile;
  publicEventsFromPreviousRound: string[];
}

export const characterAgencyTurnPrompt: PromptAsset<
  CharacterAgencyTurnPromptInput,
  CharacterAgencyActionModelOutput
> = {
  id: "novel.agency.character_turn",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 12000 },
  outputSchema: characterAgencyActionOutputSchema,
  render: (input) => {
    const safeInput = input ?? {
      bookTitle: "示例作品",
      atChapterOrder: 1,
      round: 1,
      publicSituationSummary: "【预览占位】当前公开局势。",
      character: {
        characterId: "preview-char",
        name: "示例角色",
        longTermGoal: "待填写",
        currentGoal: "待填写",
        coreDesire: "待填写",
        greatestFear: "待填写",
        moralLine: "待填写",
        knownFacts: [],
        misconceptions: [],
        hiddenSecrets: [],
        availableResources: [],
        currentRelations: [],
      },
      publicEventsFromPreviousRound: [],
    };
    const ch = safeInput.character ?? {
      name: "示例角色",
      longTermGoal: "待填写",
      currentGoal: "待填写",
      coreDesire: "待填写",
      greatestFear: "待填写",
      moralLine: "待填写",
      knownFacts: [],
      misconceptions: [],
      hiddenSecrets: [],
      availableResources: [],
      currentRelations: [],
    };
    const prevEvents = Array.isArray(safeInput.publicEventsFromPreviousRound)
      ? safeInput.publicEventsFromPreviousRound
      : [];
    return [
      new SystemMessage([
        `你正在为《${safeInput.bookTitle || "示例作品"}》第 ${safeInput.atChapterOrder ?? 1} 章节点进行角色自主行为推演（仅限隔离草案，不写入正式剧情）。`,
        `当前仅扮演角色：${ch.name || "示例角色"}。`,
        "【铁律】",
        "1. 你只能根据本角色自己已知的事实（knownFacts）、误解（misconceptions）与可用资源（availableResources）行动，严禁上帝视角。",
        "2. 行动必须符合本角色的欲望、恐惧与行为底线（moralLine），并明确写出依据了哪一条已知信息（groundingKnownFact）。",
      ].join("\n")),
      new HumanMessage([
        `推演轮次：第 ${safeInput.round ?? 1} 轮`,
        `当前公开局势：${safeInput.publicSituationSummary || "待填写"}`,
        prevEvents.length > 0
          ? `上一轮已公开可见的动向：${prevEvents.join("；")}`
          : "",
        "",
        `【角色档案：${ch.name || "示例角色"}】`,
        `- 长期目标：${ch.longTermGoal || "无"}`,
        `- 当前目标：${ch.currentGoal || "无"}`,
        `- 核心欲望：${ch.coreDesire || "无"}`,
        `- 最大恐惧：${ch.greatestFear || "无"}`,
        `- 行为底线：${ch.moralLine || "无"}`,
        `- 已知信息：${(ch.knownFacts ?? []).join("；") || "无"}`,
        `- 当前误解：${(ch.misconceptions ?? []).join("；") || "无"}`,
        `- 本人掌握的隐秘：${(ch.hiddenSecrets ?? []).join("；") || "无"}`,
        `- 可用资源：${(ch.availableResources ?? []).join("；") || "无"}`,
        `- 当前人际关系：${(ch.currentRelations ?? []).join("；") || "无"}`,
      ].filter(Boolean).join("\n")),
    ];
  },
};
