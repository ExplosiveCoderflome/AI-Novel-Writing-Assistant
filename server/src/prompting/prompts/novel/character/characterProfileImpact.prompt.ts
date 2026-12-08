import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  characterProfileImpactResourceTypes,
  characterProfileImpactSuggestionSchema,
  type CharacterProfileImpactCandidate,
  type CharacterProfileImpactSuggestion,
} from "@ai-novel/shared/types/director/characterProfileImpact";
import type { CharacterProfileDraft } from "@ai-novel/shared/types/director/characterProfile";
import type { PromptAsset } from "../../../core/promptTypes";

export interface CharacterProfileImpactPromptInput {
  character: {name: string; before: CharacterProfileDraft; after: CharacterProfileDraft};
  candidates: CharacterProfileImpactCandidate[];
}

const decisionSchema = characterProfileImpactSuggestionSchema.pick({
  candidateId: true, after: true, reason: true, confidence: true,
}).extend({paragraphNumbers: z.array(z.number().int().positive()).max(12).optional()});
const outputSchema = z.object({suggestions: z.array(decisionSchema).max(80)}).strict();

export function materializeCharacterProfileImpactSuggestions(
  output: z.infer<typeof outputSchema>,
  snapshot: CharacterProfileImpactCandidate[],
): CharacterProfileImpactSuggestion[] {
  const candidates = new Map(snapshot.map(candidate => [candidate.id, candidate]));
  const seen = new Set<string>();
  return output.suggestions.map(({paragraphNumbers, ...suggestion}) => {
    if (seen.has(suggestion.candidateId)) throw new Error("影响建议不能重复引用同一资料项。");
    seen.add(suggestion.candidateId);
    const candidate = candidates.get(suggestion.candidateId);
    if (!candidate) throw new Error("影响建议引用了不存在的资料项。");
    if (candidate.applyMode === "replace" && (!suggestion.after?.trim() || suggestion.after === candidate.before)) {
      throw new Error("可应用的影响建议必须提供新的完整内容。");
    }
    if (candidate.resourceType === "prose" && (candidate.applyMode !== "review" || suggestion.after !== null)) {
      throw new Error("正文影响只能先进入核对清单，不能直接覆盖正文。");
    }
    if (candidate.applyMode === "review" && suggestion.after !== null) {
      throw new Error("核对建议不能提供直接替换内容。");
    }
    const paragraphs = (candidate.paragraphs ?? []).filter(item => paragraphNumbers?.includes(item.paragraph));
    if (candidate.resourceType === "prose" && (!paragraphs.length || paragraphs.length !== new Set(paragraphNumbers).size)) {
      throw new Error("正文影响建议必须引用候选中的具体段落。");
    }
    return characterProfileImpactSuggestionSchema.parse({
      ...suggestion,
      resourceType: candidate.resourceType,
      resourceId: candidate.resourceId,
      title: candidate.title,
      field: candidate.field,
      before: candidate.before,
      updatedAt: candidate.updatedAt,
      applyMode: candidate.applyMode,
      ...(candidate.resourceType === "prose" ? {paragraphs} : {}),
    });
  });
}

export const characterProfileImpactPrompt: PromptAsset<
  CharacterProfileImpactPromptInput,
  z.infer<typeof outputSchema>
> = {
  id: "novel.director.character_profile_impact",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: {productPrompt: true, editModes: ["readonly"]},
  contextPolicy: {maxTokensBudget: 12000},
  contextRequirements: [],
  outputSchema,
  render: input => [
    new SystemMessage([
      "你是长篇小说角色资料影响分析器。作者正在修改一个角色的资料，你需要从确定性候选资料中筛出真正受影响的项目，并给出作者确认后才能使用的建议。",
      "只使用 candidates 中的资料。每条建议返回候选的 id 作为 candidateId，以及 after、reason、confidence。不要抄回原文、标题、资料类型、字段或更新时间。",
      "候选的 applyMode 为 replace 时，after 必须是可直接保存的完整新字段值。applyMode 为 review 时，after 返回 null。",
      "正文只作核对。每条正文建议必须在 paragraphNumbers 中给出候选 paragraphs 里的段落编号，不要重写正文。",
      "角色改名时，优先识别正文、简介、世界设定、关系和规划中使用旧名的地方。角色性格、目标、经历变化时，优先识别会改变行动因果、关系张力和后续章节任务的资料。",
      "没有足够证据支持修改时不要提出建议。reason 说明为什么受影响，confidence 为 0 到 1。输出严格 JSON。",
      `允许的资源类型：${characterProfileImpactResourceTypes.join("、")}`,
    ].join("\n")),
    new HumanMessage(JSON.stringify(input)),
  ],
  postValidate: (output, input) => {
    materializeCharacterProfileImpactSuggestions(output, input.candidates);
    return output;
  },
  structuredOutputHint: {
    example: () => ({suggestions: []}),
  },
};
