import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { PromptAsset } from "../../../core/promptTypes";

export interface AuditionPromptInput {
  excerpt: string;
  question: string;
}

/** An isolated continuation exercise. No book, retrieval, profile or draft context. */
export const auditionScenePrompt: PromptAsset<AuditionPromptInput, string> = {
  id: "novel.branching.audition_scene",
  version: "v1",
  taskType: "writer",
  mode: "text",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 10000 },
  render(input, context) {
    const en = context.writingLanguage === "en";
    return [
      new SystemMessage(en
        ? "Write a short scene in English continuing the excerpt. Follow the author's brief, keep the point of view and respect what characters know. Return prose only, with no title, commentary, signature or model identity."
        : "沿用前文的视角与人物认知，按作者要求续写一场简短的中文戏。只交付小说片段，不附标题、分析、署名或模型信息。"),
      new HumanMessage([
        en ? "Preceding passage" : "前文",
        input?.excerpt ?? "",
        en ? "Author's brief" : "本次创作要求",
        input?.question ?? "",
      ].join("\n\n")),
    ];
  },
  postValidate(output) {
    const scene = output.trim();
    if (!scene) throw new Error("Empty scene in model audition");
    return scene;
  },
};
