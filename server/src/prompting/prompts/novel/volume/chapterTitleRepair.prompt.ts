import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../../core/promptTypes";
import { getChapterTitleDiversityIssue } from "../../../../services/novel/volume/chapterTitleDiversity";

const outputSchema = z.object({
  chapters: z.array(z.object({
    chapterOrder: z.number().int().positive(),
    title: z.string().trim().min(1),
  })).min(1),
});

interface ChapterTitleRepairInput {
  issue: string;
  chapters: { chapterOrder: number; title: string; summary: string }[];
  reservedTitles: string[];
}

export const chapterTitleRepairPrompt: PromptAsset<ChapterTitleRepairInput, z.infer<typeof outputSchema>> = {
  id: "novel.volume.chapter_title_repair", version: "v1", taskType: "planner", mode: "structured", language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 12000 },
  outputSchema,
  postValidate: (output, _input, context) => {
    if (context?.writingLanguage === "en") {
      const issue = getChapterTitleDiversityIssue(
        output.chapters.map((chapter) => chapter.title),
        "en",
      );
      if (issue) {
        throw new Error(issue);
      }
    }
    return output;
  },
  render: (input, context) => [
    new SystemMessage(
      context?.writingLanguage === "en"
        ? "Rewrite the chapter titles in natural English based on each chapter's established summary, preserving every input chapterOrder. Fix the reported structural repetition or language issue by mixing concrete imagery, action, conflict, and question hooks. Keep every English title concise (2-7 words, max 8 words), objective (no first-person slogans), unique, free of Chinese characters, and distinct from reservedTitles. Return exactly one title per specified chapter without adding or removing chapters or inventing new plot."
        : "根据每章已定的情节重拟章名，逐章保留输入的 chapterOrder。解决给出的句式重复问题，混用短句、对白、动作和意象。章名简短、互不重复，避开保留章名。每个指定章节只返回一个标题，不增减章节，不引入新剧情。",
    ),
    new HumanMessage(JSON.stringify(input)),
  ],
};
