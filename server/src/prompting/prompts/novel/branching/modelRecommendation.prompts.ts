import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { auditionTasks, type AuditionStart, type AuditionTask } from "@ai-novel/shared/types/novel/modelAudition";
import type { PromptAsset } from "../../../core/promptTypes";

const decision = z.object({
  task: z.enum(auditionTasks),
  pair: z.string().max(12),
  side: z.enum(["left", "right", "none"]),
  basis: z.enum(["preference", "retained", "uncertain"]),
}).strict();

export const recommendationSchema = z.object({
  choices: z.array(decision).min(1).max(auditionTasks.length),
}).strict();

export type RecommendationOutput = z.infer<typeof recommendationSchema>;

export interface AnonymousPair {
  task: AuditionTask;
  pair: string;
  outputLimit: AuditionStart["outputLimit"];
  distinct: number;
  ties: number;
  neither: number;
  mixed: number;
  left: { alias: string; wins: number; retained: number; undone: number };
  right: { alias: string; wins: number; retained: number; undone: number };
}

/** The statistical projection is the entire input. No text, identities, styles or retrieval. */
export const modelRecommendationPrompt: PromptAsset<{ pairs: AnonymousPair[] }, RecommendationOutput> = {
  id: "novel.branching.model_recommendation",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 12000 },
  outputSchema: recommendationSchema,
  repairPolicy: { maxAttempts: 0 },
  render(input, context) {
    const en = context.writingLanguage === "en";
    return [
      new SystemMessage(en ? [
        "Suggest a mix of writing models for this author. Return exactly one choice per supplied task, using only the anonymous direct comparisons for that task.",
        "Each row compares two models on distinct briefs at the same output limit. Repeats count once. Mixed means conflicting votes. Ties, neither and mixed are not wins. Retained and undone count distinct briefs with those edit outcomes.",
        "Use preference only for wins on more than half of all distinct briefs. Use retained only for retained edits on more than half, more than the opponent and with strictly more wins than the opponent.",
        "Copy pair and use left or right. Compare support across opponents, sample sizes, reversals and negative votes. Avoid a recommendation if evidence conflicts or is weak. Never infer price or unrelated abilities.",
        "To abstain, use an empty pair, side none and basis uncertain. Never invent a pair or include explanations.",
      ].join("\n") : [
        "按这位作者的实际选择推荐不同写作任务的模型组合。对输入中每个任务恰好返回一项，只参考该任务内的匿名直接对照。",
        "每行是同一输出上限下两个写手在不同题目上的直接比较，重复题只计一次。mixed 表示同题选票矛盾。平局、都不满意和矛盾票都不是胜场。retained 与 undone 分别是有保留采纳和发生撤回的不同题数。",
        "preference 依据必须是胜场严格超过全部不同题数的一半。retained 依据必须是保留采纳题数严格超过一半且比对手多，并且胜场也比对手多。",
        "选定对照时照抄 pair，选择 left 或 right。综合比较不同对手下的表现、样本覆盖、撤回和否定票。证据薄弱或互相冲突可放弃推荐。不得推断价格或其他任务能力。",
        "放弃推荐时 pair 为空字符串，side 为 none，basis 为 uncertain。不得虚构编号或追加说明。",
      ].join("\n")),
      new HumanMessage(JSON.stringify({ pairs: input?.pairs ?? [] })),
    ];
  },
};
