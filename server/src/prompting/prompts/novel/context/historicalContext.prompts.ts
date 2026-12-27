import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../../core/promptTypes";

export const proseQueryExpandOutputSchema = z.object({
  expandedClues: z.array(z.object({
    originalQuery: z.string().trim().min(1),
    candidates: z.array(z.string().trim().min(1)).max(6).default([]),
  })).default([]),
});

export type ProseQueryExpandOutput = z.infer<typeof proseQueryExpandOutputSchema>;

export interface ProseQueryExpandPromptInput {
  queries: string[];
  chapterCountInScope: number;
}

export const proseQueryExpandPrompt: PromptAsset<
  ProseQueryExpandPromptInput,
  ProseQueryExpandOutput
> = {
  id: "novel.context.prose_query_expand",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 8000 },
  outputSchema: proseQueryExpandOutputSchema,
  render: (input) => {
    const safeInput: ProseQueryExpandPromptInput = {
      queries: Array.isArray(input?.queries) ? input.queries : ["旧信"],
      chapterCountInScope: typeof input?.chapterCountInScope === "number" ? input.chapterCountInScope : 10,
    };
    return [
      new SystemMessage([
        "你是小说远期原文查证的检索线索扩展助手。",
        "你的唯一职责是为每个检索线索补充 2 到 5 个可能出现在正文中、语义相近或同指的短语/别称/动作表述。",
        "不要编造剧情事实，不要猜测未来章节，只输出可在已有正文中直接检索的短词或短语。",
      ].join("\n")),
      new HumanMessage([
        `当前可检索历史章节数：${safeInput.chapterCountInScope}`,
        "待扩展线索：",
        ...safeInput.queries.map((q, idx) => `${idx + 1}. ${q}`),
      ].join("\n")),
    ];
  },
};

export const changeImpactCausalOutputSchema = z.object({
  assessments: z.array(z.object({
    chapterOrder: z.number().int().min(1),
    isAffected: z.boolean(),
    causalReason: z.string().trim().min(1),
    certainty: z.enum(["high", "medium", "low"]),
    suggestedAction: z.string().trim().min(1),
    relatedCharacters: z.array(z.string().trim().min(1)).default([]),
  })).default([]),
});

export type ChangeImpactCausalOutput = z.infer<typeof changeImpactCausalOutputSchema>;

export interface ChangeImpactCausalPromptInput {
  sourceChapterOrder: number;
  changeKind: string;
  previousExcerpt: string;
  nextExcerpt: string;
  changedFactTerms: string[];
  affectedCharacterNames: string[];
  candidateChapters: Array<{
    chapterOrder: number;
    chapterTitle: string;
    excerpt: string;
  }>;
}

export const changeImpactCausalPrompt: PromptAsset<
  ChangeImpactCausalPromptInput,
  ChangeImpactCausalOutput
> = {
  id: "novel.context.change_impact_causal",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 16000 },
  outputSchema: changeImpactCausalOutputSchema,
  render: (input) => {
    const safeInput: ChangeImpactCausalPromptInput = {
      sourceChapterOrder: typeof input?.sourceChapterOrder === "number" ? input.sourceChapterOrder : 1,
      changeKind: input?.changeKind || "edit",
      previousExcerpt: input?.previousExcerpt || "【预览占位】修改前正文片段。",
      nextExcerpt: input?.nextExcerpt || "【预览占位】修改后正文片段。",
      changedFactTerms: Array.isArray(input?.changedFactTerms) ? input.changedFactTerms : [],
      affectedCharacterNames: Array.isArray(input?.affectedCharacterNames) ? input.affectedCharacterNames : [],
      candidateChapters: Array.isArray(input?.candidateChapters)
        ? input.candidateChapters
        : [{ chapterOrder: 2, chapterTitle: "示例后文", excerpt: "【预览占位】候选章节片段。" }],
    };
    return [
      new SystemMessage([
        "你是小说改稿影响的因果与人物动机复核助手。",
        "你的职责是判断前文修改是否真正影响候选后文的因果前提、人物知情状态或行动动机。",
        "【硬规则】",
        "1. 同词但无关语境（例如普通日常用语重合、不同指代）必须判 isAffected=false。",
        "2. 仅输出复核建议，绝不替作者直接重写后文正文。",
        "3. 对每个判为 isAffected=true 的章节，给出简洁清晰的因果理由、置信度与下一步建议。",
      ].join("\n")),
      new HumanMessage([
        `源章节：第 ${safeInput.sourceChapterOrder} 章（变更类型：${safeInput.changeKind}）`,
        safeInput.changedFactTerms.length > 0 ? `变更线索词：${safeInput.changedFactTerms.join("、")}` : "",
        safeInput.affectedCharacterNames.length > 0 ? `涉及角色：${safeInput.affectedCharacterNames.join("、")}` : "",
        "【修改前片段】",
        safeInput.previousExcerpt.slice(0, 1200),
        "【修改后片段】",
        safeInput.nextExcerpt.slice(0, 1200),
        "【待判断候选后文】",
        ...safeInput.candidateChapters.map((ch) => (
          `--- 第 ${ch.chapterOrder} 章《${ch.chapterTitle}》 ---\n${ch.excerpt.slice(0, 1000)}`
        )),
      ].filter(Boolean).join("\n\n")),
    ];
  },
};
