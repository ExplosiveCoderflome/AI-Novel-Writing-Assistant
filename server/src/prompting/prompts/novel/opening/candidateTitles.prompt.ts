import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../../core/promptTypes";
import type { PromptSlotDefReplace } from "../../../slots/slotTypes";
import {
  countTitleWords,
  getTitleFieldLimits,
  hasHanCharacters,
} from "../../../../services/title/titleGeneration.shared";
import type { TitleGenerationPromptInput } from "../../helper/titleGeneration.prompt";
import {
  titleSuggestionHookTypeSchema,
  titleSuggestionStyleSchema,
} from "../../helper/titleGeneration.promptSchemas";

const openingTitles = z.object({
  namingMoment: z.string().trim().min(1),
  titles: z.array(z.object({
    title: z.string().trim().min(2).max(90),
    style: titleSuggestionStyleSchema,
    hookType: titleSuggestionHookTypeSchema.optional(),
    clickRate: z.number().int().min(35).max(99),
    angle: z.string().trim().min(2).max(60),
    reason: z.string().trim().min(4).max(220),
  })),
  coverReason: z.string().trim().min(1),
  coverTitle: z.string().trim().min(2).max(90),
});

type TitleReview = z.infer<typeof openingTitles>;

const namingRules: PromptSlotDefReplace[] = [
  {
    key: "titles.namingApproach", label: "取名方法", kind: "replace", maxLength: 3000,
    description: "告诉 AI 从哪些人物、动作或场面里找书名。",
    default: [
      "你的目标不是写保守的剧情概括，而是像网文平台资深标题策划一样，为这本长篇产出适合封面展示、点击测试与长期连载的爆款书名。",
      "每条书名必须至少清楚承载以下四类信息中的两类：主角身份或处境、题材场景或核心冲突、独有筹码/优势/异常机制、必须面对的代价或倒计时压力。若输入卖点偏平，在不违背设定的前提下主动放大「主角筹码 / 规则反差 / 稀缺资源 / 博弈张力」来制造点击冲动，并且同时覆盖「掌控型」与「压力型」切入，不要全写成憋屈求生。",
      "书名语感严格按题材和发布平台区分：现实商战、冷峻博弈、悬疑推理、历史权谋优先凝练有力、有大局感与封面质感的书名（建议 4–12 字）；脑洞爽文、快节奏升级流可用明快高概念书名（建议 6–14 字），同一组 4 个标题必须在风格和句式框架上真正拉开。",
      "严禁三类低质写法：1）公众号/短视频事件新闻体（如「大厂发函那天，他教村民改合同」「被退婚那天，他亮出了……」）；2）编辑大纲备注体或陌生主角姓名直铺（如「沈砚只给框架」——读者刷封面时不认识这个陌生人名）；3）平淡的简介复述或换到同类书也成立的空泛情绪词。",
    ].join("\n"),
  },
  {
    key: "titles.styleExamples", label: "书名风格示例", kind: "replace", maxLength: 3000,
    description: "写下你喜欢的书名和理由，让 AI 掌握你想要的语感。",
    default: [
      "按题材与点击钩子区分语感示例（仅学凝练度、钩子密度与书名质感，严禁照抄）：",
      "- 现实商战 / 冷峻博弈 / 悬疑：用核心规则、筹码、行业暗线或意象反差立名，如《灰线》《局外筹码》《算盘与刀》《县城造物局》《账外人》，凝练凌厉、有几十万字大局感；",
      "- 高概念 / 奇幻 / 强爽点连载：用身份反差、异常规则或稀缺买卖制造一眼点击欲，如《死者来报案》《我给妖怪开裁缝铺》《我在规则之外收租》。",
      "另起书名时必须严格从本案的真实设定与气质取材，让读者一眼看懂赛道与独特承诺。",
    ].join("\n"),
  },
  {
    key: "titles.coverCriteria", label: "首选书名标准", kind: "replace", maxLength: 3000,
    description: "告诉 AI 几个名字中优先选哪一种，以及哪些写法容易落选。",
    default: [
      "把每个候选想象成印在正式网文/出版封面上的大字，遮住简介和标签做「点击测试」：读者在推荐流划过时，会不会因为这几个字停下来点进第一章，且追到几十章依然觉得贴切带感？",
      "凡是像公众号热点文章、剧情一句话流水账、靠陌生主角姓名硬撑的大纲备注，或换到多数同类书都成立的泛泛标题，一律淘汰；首选必须兼顾题材识别度、商业点击冲动与整本书的长期格局，优先 4–14 字精炼书名。",
      "用同轮另一案对照核验：首选必须属于本案独有方向，不能和同轮另一案混淆。",
    ].join("\n"),
  },
];

const ENGLISH_NAMING_DEFAULTS: Record<string, string> = {
  "titles.namingApproach": [
    "Act as a senior serialized-fiction title strategist designing cover titles built for recommendation-feed CTR and long-form bingeability—never passive plot summaries.",
    "Ground each title in at least two concrete pillars: protagonist role/leverage, genre arena, unique mechanism/anomaly, or escalating stakes. Amplify protagonist agency, contrast, scarce resources, or countdown pressure without inventing fake lore, and balance both pressure-driven and agency/mastery angles across the set.",
    "Match register to the genre: grounded business drama, political intrigue, historical mystery, or thrillers call for crisp, evocative, authoritative titles (2–6 words); high-concept progression or lighthearted fantasy can use punchier premise hooks while still reading like a publishable cover title.",
    "NEVER use clickbait social-media headlines (e.g., \"The Day the Corp Sued, He Taught Villagers to Rewrite Contracts\") or internal outline memos built around an unknown character's name (e.g., \"Shen Yan Only Gives Frameworks\"). Vary hookType and phrasing across the 4 candidates.",
  ].join("\n"),
  "titles.styleExamples": "Match register by genre (illustrations only; draw all new titles strictly from this project): for grounded drama or mystery, crisp authoritative titles like \"The Ledger of Rain\" or \"Terms of Leverage\" carry long-form weight; for high-concept fantasy or comedy, vivid premise titles like \"Tailor to the Night Market\" flash the hook instantly.",
  "titles.coverCriteria": [
    "Run a cover CTR test without the blurb or tags: does it stop a reader scrolling a recommendation feed, clearly promise the right genre/hook, and still hold up 100 chapters later?",
    "Eliminate any title that reads like a news-post sentence, relies on an unfamiliar character name doing an abstract action, or feels generic enough to fit any sibling book. Pick the sharpest, most shelf-worthy frontrunner.",
  ].join("\n"),
};

function resolveNamingRuleText(
  rule: PromptSlotDefReplace,
  slots: { text: (key: string) => string } | undefined,
  isEnglish: boolean,
): string {
  const resolved = slots?.text(rule.key) ?? rule.default;
  if (isEnglish && resolved === rule.default && ENGLISH_NAMING_DEFAULTS[rule.key]) {
    return ENGLISH_NAMING_DEFAULTS[rule.key];
  }
  return resolved;
}

export const openingCandidateTitlesPrompt: PromptAsset<TitleGenerationPromptInput, Pick<TitleReview, "titles">, TitleReview> = {
  id: "novel.director.candidate_titles", version: "v1", taskType: "planner", mode: "structured", language: "zh",
  management: { productPrompt: true, editModes: ["slots"], slotScope: "global" },
  slots: namingRules,
  contextPolicy: { maxTokensBudget: 0 },
  outputSchema: openingTitles,
  postValidate: ({ titles, coverTitle }, _input, context) => {
    const selectedIndex = titles.findIndex((item) => item.title === coverTitle);
    if (selectedIndex < 0) {
      throw new Error("coverTitle 必须从本次给出的 titles 中原样选取。");
    }
    const writingLanguage = context?.writingLanguage;
    const limits = getTitleFieldLimits(writingLanguage, "primary");
    for (const item of titles) {
      const titleLen = Array.from(item.title).length;
      if (writingLanguage === "en") {
        if (hasHanCharacters(item.title)) {
          throw new Error(`English book title must be written in English without Chinese characters: ${item.title}`);
        }
        if (limits.maxTitleWords !== null && countTitleWords(item.title) > limits.maxTitleWords) {
          throw new Error(`English book title exceeds ${limits.maxTitleWords} words: ${item.title}`);
        }
        if (titleLen > limits.maxTitleChars) {
          throw new Error(`English book title exceeds ${limits.maxTitleChars} characters: ${item.title}`);
        }
      } else {
        if (titleLen < limits.minTitleLength || titleLen > limits.maxTitleChars) {
          throw new Error(`书名长度需在 ${limits.minTitleLength}-${limits.maxTitleChars} 字之间：${item.title}`);
        }
        if (Array.from(item.angle).length > limits.maxAngleChars) {
          throw new Error(`书名角度 angle 超过 ${limits.maxAngleChars} 字上限：${item.angle}`);
        }
        if (Array.from(item.reason).length > limits.maxReasonChars) {
          throw new Error(`书名理由 reason 超过 ${limits.maxReasonChars} 字上限。`);
        }
      }
    }
    return { titles: [titles[selectedIndex], ...titles.filter((_, index) => index !== selectedIndex)] };
  },
  render: ({ context, retryReason }, renderContext) => {
    const slots = renderContext?.slots;
    const isEnglish = renderContext?.writingLanguage === "en";
    if (isEnglish) {
      return [
        new SystemMessage([
          "You are a senior web-novel title strategist naming an upcoming serialized English novel for cover CTR and binge-read appeal. Start by stating in namingMoment the sharpest commercial hooks, protagonist leverage, and reader promise from the brief. Use any sibling candidate only to keep the two directions distinct.",
          ...namingRules.map((rule) => resolveNamingRuleText(rule, slots, true)),
          "Write namingMoment, every titles[].title, titles[].angle, titles[].reason, coverReason, and coverTitle in natural English—even if the brief labels or notes contain Chinese. Never output Chinese book titles.",
          "Prioritize any explicit words, audience, or tone requested by the author. Ground titles in real brief details without inventing fake artifacts or endings.",
          "Avoid titles already taken by other candidates. When revising titles, follow the revision feedback and propose genuinely distinct new English titles.",
          "Draft all titles first (title before reason so every candidate is conceived as a real cover title rather than a compressed summary), then select the cover title. In coverReason, point to the exact phrase in the winning title that triggers clicks and matches the story's promise, compare it with another candidate in the set, and copy the exact winning title into coverTitle.",
        ].join("\n")),
        new HumanMessage([
          context.genreName && `Genre: ${context.genreName}`,
          context.brief,
          `Return a JSON object with namingMoment, titles, coverReason, and coverTitle in order. Include ${context.count} distinct English book titles in titles. For each item, output title FIRST (2-8 words recommended, no more than 12 words and 90 characters), then style from ${titleSuggestionStyleSchema.options.join(", ")}, hookType from ${titleSuggestionHookTypeSchema.options.join(", ")}, clickRate (integer 35-99), concise English angle (2-8 words, up to 60 characters), and concise English reason (1 sentence, 4-220 characters explaining why readers would click).`,
          retryReason && `Fix the issues from the previous attempt: ${retryReason}`,
        ].filter(Boolean).join("\n\n")),
      ];
    }
    return [
      new SystemMessage([
        "你是网文平台的资深标题策划，负责为即将上架连载的长篇小说确定最具点击冲动与封面质感的主书名和差异化备选。先在 namingMoment 提炼本案最值钱的商业钩子、主角筹码与目标读者会追看的核心承诺；同轮另一案仅用于区分方向归属。",
        ...namingRules.map((rule) => resolveNamingRuleText(rule, slots, false)),
        "优先遵循作者明确指定的词、目标读者、平台和气质对标；在不违背设定的前提下放大冲突张力与卖点锋芒，但不要为解释标题编造原稿不存在的道具、战绩或结局。",
        "避开其他方案已占用的书名。作者重做标题时，以这次的修正意见为准，给出与当前标题组有实质区别的新名字。",
        "每条候选必须先直接构思抓人的正式书名 title，再补 style、hookType、angle 和点击理由 reason（严禁先写剧情再压缩成土标题）。4 个候选在句式与切入角度上要真正拉开。写完 titles 后做封面决选：在 coverReason 里指出首选凭哪几个字最能打动目标读者、为什么胜过本组其他备选，最后把首选原样写入 coverTitle。",
      ].join("\n")),
      new HumanMessage([
        context.genreName && `题材：${context.genreName}`,
        context.brief,
        `返回 JSON 对象，依次给出 namingMoment、titles、coverReason、coverTitle。titles 收录 ${context.count} 个句式与角度拉开的正式书名：每项先输出 title（推荐 4–14 字精炼封面书名，最长不超过 20 字），再依次输出 style（${titleSuggestionStyleSchema.options.join("、")} 英文原值）、hookType（${titleSuggestionHookTypeSchema.options.join("、")} 英文原值）、clickRate（35–99 整数）、angle（4–20 字点明卖点切入角度）和 reason（8–60 字说明读者为什么会点开，不要复述剧情）。`,
        retryReason && `请修正上一组的问题：${retryReason}`,
      ].filter(Boolean).join("\n\n")),
    ];
  },
};
