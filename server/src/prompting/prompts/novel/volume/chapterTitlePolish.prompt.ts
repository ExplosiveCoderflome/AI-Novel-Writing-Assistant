import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../../core/promptTypes";
import {
  assessChapterTitleDiversity,
  getChapterTitleCollisionIssue,
} from "../../../../services/novel/volume/chapterTitleDiversity";

const DEFAULT_POLISH_STYLE_ZH = [
  "优先提炼每章最具画面感、冲突反差或情绪张力的具体细节做章名，让读者扫一眼就想知道发生了什么。",
  "同批章名混用动作短句、意象名物、人物对白片段、悬念反问与反差转折，形成节奏起伏。",
  "贴合本书题材气质与叙事基调，不强行套用违和的标题党或固定模板。",
].join("\n");

const DEFAULT_AVOID_PATTERNS_ZH = [
  "避免空泛概括词堆砌（如反复用“危机”“风波”“变故”“抉择”“暗流”“秘密”“突破”等无画面词撑标题）。",
  "避免把本章剧情梗概平铺直叙塞进章名，也不要剧透尚未揭晓的终局底牌。",
  "中文章名保持简短凝练（通常 4–12 字，不超过 16 字），不使用第一人称口号，不与同书保留章名重复，相邻章句式错开。",
].join("\n");

const DEFAULT_POLISH_STYLE_EN = [
  "Elevate ordinary chapter titles using each chapter's most vivid concrete image, dramatic tension, or ironic contrast so readers immediately feel curiosity.",
  "Vary rhythm across adjacent chapters by mixing crisp action phrases, concrete objects/places, sharp dialogue snippets, and quiet tension.",
  "Stay faithful to the novel's genre register and tone without clickbait spoilers.",
].join("\n");

const DEFAULT_AVOID_PATTERNS_EN = [
  "Avoid bland abstract placeholders ('The Crisis', 'A Difficult Choice', 'Hidden Truth', 'The Turning Point') unless anchored by concrete imagery.",
  "Keep English titles concise (2–7 words, max 8 words), objective (no first-person slogans), unique, free of Chinese characters, and distinct from reservedTitles.",
].join("\n");

export const chapterTitlePolishOutputSchema = z.object({
  chapters: z.array(z.object({
    chapterOrder: z.number().int().positive(),
    needsPolish: z.boolean(),
    title: z.string().trim().min(1).max(80),
    reason: z.string().trim().max(160).optional(),
  })).min(1),
});

export interface ChapterTitlePolishInput {
  novelTitle: string;
  genreName?: string | null;
  styleTone?: string | null;
  volumeTitle?: string | null;
  guidance?: string | null;
  chapters: Array<{
    chapterOrder: number;
    title: string;
    summary: string;
  }>;
  reservedTitles: string[];
}

export const chapterTitlePolishPrompt: PromptAsset<
  ChapterTitlePolishInput,
  z.infer<typeof chapterTitlePolishOutputSchema>
> = {
  id: "novel.volume.chapter_title_polish",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: {
    productPrompt: true,
    editModes: ["slots"],
  },
  editableSlots: [
    {
      key: "chapterTitle.polishStyle",
      label: "标题风格与吸睛要求",
      description: "定制章节标题的命名风格、钩子感与表达偏向（支持全局或单本书覆盖）。",
      riskLevel: "low",
      maxLength: 800,
      defaultValue: DEFAULT_POLISH_STYLE_ZH,
    },
    {
      key: "chapterTitle.avoidPatterns",
      label: "标题避坑与禁用套路",
      description: "定制需要避开的平淡词、重复句式、剧透禁忌或字数风格要求。",
      riskLevel: "low",
      maxLength: 500,
      defaultValue: DEFAULT_AVOID_PATTERNS_ZH,
    },
  ],
  slots: [
    {
      kind: "replace",
      key: "chapterTitle.polishStyle",
      label: "标题风格与吸睛要求",
      description: "定制章节标题的命名风格、钩子感与表达偏向（支持全局或单本书覆盖）。",
      default: DEFAULT_POLISH_STYLE_ZH,
      maxLength: 800,
    },
    {
      kind: "replace",
      key: "chapterTitle.avoidPatterns",
      label: "标题避坑与禁用套路",
      description: "定制需要避开的平淡词、重复句式、剧透禁忌或字数风格要求。",
      default: DEFAULT_AVOID_PATTERNS_ZH,
      maxLength: 500,
    },
  ],
  contextPolicy: { maxTokensBudget: 12000 },
  outputSchema: chapterTitlePolishOutputSchema,
  postValidate: (output, input, context) => {
    const writingLanguage = context?.writingLanguage;
    const polishedChapters = output.chapters.filter((chapter) => chapter.needsPolish);
    if (polishedChapters.length === 0) {
      return output;
    }
    const polishedOrders = new Set(polishedChapters.map((chapter) => chapter.chapterOrder));
    const polishedTitles = polishedChapters.map((chapter) => chapter.title);
    const retainedTitles = input.chapters
      .filter((chapter) => !polishedOrders.has(chapter.chapterOrder))
      .map((chapter) => chapter.title);
    const collisionIssue = getChapterTitleCollisionIssue(
      [...input.reservedTitles, ...retainedTitles],
      polishedTitles,
      writingLanguage,
    );
    if (collisionIssue) {
      throw new Error(collisionIssue);
    }
    const assessment = assessChapterTitleDiversity(polishedTitles, writingLanguage);
    if (
      assessment
      && (assessment.severity === "blocking" || (assessment.severity === "severe" && polishedTitles.length >= 4))
    ) {
      throw new Error(assessment.issue);
    }
    return output;
  },
  render: (input, context) => {
    const isEnglish = context?.writingLanguage === "en";
    const styleSlot = context.slots?.text("chapterTitle.polishStyle")?.trim();
    const avoidSlot = context.slots?.text("chapterTitle.avoidPatterns")?.trim();
    const styleGuidance = styleSlot && (!isEnglish || styleSlot !== DEFAULT_POLISH_STYLE_ZH)
      ? styleSlot
      : (isEnglish ? DEFAULT_POLISH_STYLE_EN : DEFAULT_POLISH_STYLE_ZH);
    const avoidGuidance = avoidSlot && (!isEnglish || avoidSlot !== DEFAULT_AVOID_PATTERNS_ZH)
      ? avoidSlot
      : (isEnglish ? DEFAULT_AVOID_PATTERNS_EN : DEFAULT_AVOID_PATTERNS_ZH);

    const systemMessage = isEnglish
      ? [
        "You are a senior serialized-fiction chapter title editor.",
        "Evaluate each chapter's current title against its established summary and polish ordinary, bland, or repetitive titles into memorable, genre-authentic chapter titles.",
        "",
        "Rules:",
        "1. Preserve every input chapterOrder one-to-one without adding, removing, or reordering chapters, and never invent plot not grounded in the summary.",
        "2. Judge each chapter honestly: set `needsPolish: false` and keep the original `title` verbatim if it is already vivid, specific, and distinct; set `needsPolish: true` and supply an elevated `title` when it feels generic, summary-like, or repetitive.",
        "3. Every output title must be unique within the batch and distinct from `reservedTitles`.",
        "4. Return strict JSON only.",
        "",
        "Title Style Guidance:",
        styleGuidance,
        "",
        "Patterns to Avoid:",
        avoidGuidance,
      ].join("\n")
      : [
        "你是资深长篇连载小说的章节标题润色编辑。",
        "你的任务是逐章审视当前章名与已定情节摘要，判断哪些章名过于平淡、像流水账梗概或句式雷同，并将其润色为更有画面感、张力与追读吸引力的正式章节标题。",
        "",
        "硬性规则：",
        "1. 严格逐章保留输入的 chapterOrder，不增减章节、不调换顺序，也不引入摘要之外的新剧情。",
        "2. 先由你逐章评估：若原章名已经具体传神、有张力且与前后不重样，设 `needsPolish: false` 并原样保留 `title`；若偏平淡普通、像干瘪梗概或与邻章雷同，设 `needsPolish: true` 并给出更出彩的 `title`（可用一句极短的 `reason` 说明提升点）。",
        "3. 输出的全部章名之间必须互不重复，且不得与 `reservedTitles` 冲突。",
        "4. 只输出严格合法的 JSON，不要输出 Markdown 或额外解释。",
        "",
        "【标题风格与吸睛要求】",
        styleGuidance,
        "",
        "【避坑与禁用套路】",
        avoidGuidance,
      ].join("\n");

    return [
      new SystemMessage(systemMessage),
      new HumanMessage(JSON.stringify(input)),
    ];
  },
};
