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
  render: (input) => [
    new SystemMessage([
      `你正在为《${input.bookTitle}》第 ${input.atChapterOrder} 章节点进行角色自主行为推演（仅限隔离草案，不写入正式剧情）。`,
      `当前仅扮演角色：${input.character.name}。`,
      "【铁律】",
      "1. 你只能根据本角色自己已知的事实（knownFacts）、误解（misconceptions）与可用资源（availableResources）行动，严禁上帝视角。",
      "2. 行动必须符合本角色的欲望、恐惧与行为底线（moralLine），并明确写出依据了哪一条已知信息（groundingKnownFact）。",
    ].join("\n")),
    new HumanMessage([
      `推演轮次：第 ${input.round} 轮`,
      `当前公开局势：${input.publicSituationSummary}`,
      input.publicEventsFromPreviousRound.length > 0
        ? `上一轮已公开可见的动向：${input.publicEventsFromPreviousRound.join("；")}`
        : "",
      "",
      `【角色档案：${input.character.name}】`,
      `- 长期目标：${input.character.longTermGoal}`,
      `- 当前目标：${input.character.currentGoal}`,
      `- 核心欲望：${input.character.coreDesire}`,
      `- 最大恐惧：${input.character.greatestFear}`,
      `- 行为底线：${input.character.moralLine}`,
      `- 已知信息：${input.character.knownFacts.join("；") || "无"}`,
      `- 当前误解：${input.character.misconceptions.join("；") || "无"}`,
      `- 本人掌握的隐秘：${input.character.hiddenSecrets.join("；") || "无"}`,
      `- 可用资源：${input.character.availableResources.join("；") || "无"}`,
      `- 当前人际关系：${input.character.currentRelations.join("；") || "无"}`,
    ].filter(Boolean).join("\n")),
  ],
};
