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
import { titleSuggestionStyleSchema } from "../../helper/titleGeneration.promptSchemas";

const openingTitles = z.object({
  namingMoment: z.string().trim().min(1),
  titles: z.array(z.object({
    reason: z.string().trim().min(4).max(220),
    title: z.string().trim().min(2).max(90),
    style: titleSuggestionStyleSchema,
    clickRate: z.number().int().min(35).max(99),
    angle: z.string().trim().min(2).max(60),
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
      "设想目标读者在起点、番茄、晋江或微信读书的推荐流里头一回刷到这本几十万字长篇的封面。根据题材、气质关键词、发布平台和本案走向，起出真正像「正式长篇连载书名」的名字，既有辨识度，又能勾出点击欲。",
      "书名语感必须严格贴合题材气质：现实商战、冷峻博弈、悬疑推理、历史权谋类优先凝练有力、有格局或带行业/命运意象的书名（通常 4–10 字）；轻松脑洞、快节奏升级爽文可用明快高概念书名，但也必须读起来像封面书名，有记忆点与长期连载承载力。",
      "严禁把以下三类低质写法当书名：1）公众号/短视频事件新闻体（如「大厂发函那天，他教村民改合同」「被退婚那天，他亮出了……」）；2）编辑大纲备忘录体或陌生主角姓名直铺（如「沈砚只给框架」「林凡只管算账」——读者刷封面时根本不认识这个陌生人名）；3）干巴巴的剧情流水账概括。",
    ].join("\n"),
  },
  {
    key: "titles.styleExamples", label: "书名风格示例", kind: "replace", maxLength: 3000,
    description: "写下你喜欢的书名和理由，让 AI 掌握你想要的语感。",
    default: [
      "按题材区分语感示例（仅学凝练度与书名质感，严禁照抄）：",
      "- 现实商战 / 冷峻博弈 / 悬疑：用核心规则、筹码、行业暗线或意象反差立名，如《局外人》《灰线》《算盘与刀》《县城造物局》《账外人》，沉稳凌厉、有几十万字大局感；",
      "- 奇幻 / 轻喜剧 / 强概念爽文：用独特身份或反常生意一针见血，如《死者来报案》《我给妖怪开裁缝铺》，一眼懂卖点且有追更空间。",
      "另起书名时必须严格从本案的真实设定与气质取材，不得把严肃商战写成轻喜剧口水句，也不得把爽文写成晦涩散文名。",
    ].join("\n"),
  },
  {
    key: "titles.coverCriteria", label: "首选书名标准", kind: "replace", maxLength: 3000,
    description: "告诉 AI 几个名字中优先选哪一种，以及哪些写法容易落选。",
    default: [
      "把每个候选书名想象成印在正式小说封面上的大字，遮住简介和标签做「封面体检」：它像一部值得放进书架追更几十万字的正式小说名，还是像一条自媒体帖子标题或策划笔记？",
      "凡是出现「某天他教谁做什么」的公众号新闻句、靠陌生主角姓名硬撑的大纲备注句、或只能概括前三章小事件的局促短句，一律淘汰；优先选凝练、有书名质感、能撑起整本长篇格局且与目标读者审美同频的那一个。",
      "把首选放到同轮另一案或另一个题材试读，若同样贴切或过于空泛，则回到本案最独特、最有张力的核心意象或博弈机制重新提炼。",
    ].join("\n"),
  },
];

const ENGLISH_NAMING_DEFAULTS: Record<string, string> = {
  "titles.namingApproach": [
    "Imagine the target reader discovering this serialized novel's cover for the first time in a recommendation feed. Grounded in the author's genre, tone keywords, and story direction, craft genuine long-form book titles that feel publishable, memorable, and click-worthy.",
    "Match title register to the genre: grounded business drama, political intrigue, historical mystery, or literary thrillers call for crisp, evocative, authoritative titles (2–6 words) anchored in stakes, craft, or thematic imagery; high-concept progression or lighthearted fantasy can use punchier hook titles while still reading like a real book cover.",
    "NEVER use clickbait social-media headlines (e.g., \"The Day the Corp Sued, He Taught Villagers to Rewrite Contracts\") or internal outline memos built around an unknown protagonist's name (e.g., \"Shen Yan Only Gives Frameworks\"). Readers do not know the character's name yet.",
  ].join("\n"),
  "titles.styleExamples": "Match register by genre (illustrations only; draw all new titles strictly from this project): for grounded drama or mystery, crisp authoritative titles like \"The Ledger of Rain\" or \"Terms of Leverage\" carry long-form weight; for high-concept fantasy or comedy, vivid premise titles like \"Tailor to the Night Market\" flash the hook instantly.",
  "titles.coverCriteria": [
    "Picture each candidate printed large on a novel cover without the blurb or tags: does it read like an authentic serialized novel readers want on their shelf, or like a clickbait article headline / outline note?",
    "Eliminate any title that reads like a news-post sentence, relies on an unfamiliar character name doing an abstract action, or only describes Chapter 1 rather than the whole book. Pick the frontrunner that is concise, evocative, unmistakably suited to the genre's register, and holds up 100 chapters later.",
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
          "You are a senior fiction editor naming an upcoming serialized English web novel. Start by stating in namingMoment the concrete story details from the draft and what will keep target readers reading. Use any sibling candidate only to keep the two directions distinct.",
          ...namingRules.map((rule) => resolveNamingRuleText(rule, slots, true)),
          "Write namingMoment, every titles[].title, titles[].angle, titles[].reason, coverReason, and coverTitle in natural English—even if the brief labels or notes contain Chinese. Never output Chinese book titles.",
          "Prioritize any explicit words, audience, or tone requested by the author. Ground every title and rationale strictly in details already present in the brief; never invent dialogue, artifacts, victories, or endings to justify a title.",
          "Avoid titles already taken by other candidates. When revising titles, follow the revision feedback and propose genuinely distinct new English titles.",
          "Draft all titles first, then select the cover title. In coverReason, point to the exact phrase in the winning title that creates a specific reader expectation, compare it with another candidate in the set, and verify that the story can fulfill it. Copy the exact winning title into coverTitle. clickRate is only a subjective estimate.",
        ].join("\n")),
        new HumanMessage([
          context.genreName && `Genre: ${context.genreName}`,
          context.brief,
          `Return a JSON object with namingMoment, titles, coverReason, and coverTitle in order. Include ${context.count} English book titles in titles. For each item, write a concise English reason (1 sentence, 4-220 characters) grounded in brief details, then write a natural English book title (2-8 words recommended, no more than 12 words and 90 characters). Pick style verbatim from ${titleSuggestionStyleSchema.options.join(", ")}, write a concise English angle (2-8 words, up to 60 characters), and set clickRate to an integer from 35 to 99.`,
          retryReason && `Fix the issues from the previous attempt: ${retryReason}`,
        ].filter(Boolean).join("\n\n")),
      ];
    }
    return [
      new SystemMessage([
        "你是网文编辑，为即将上架连载的小说拟书名。先在 namingMoment 写明本案已有的故事依据，以及目标读者会想追看的事。同轮另一案只用于核对方向归属。",
        ...namingRules.map((rule) => resolveNamingRuleText(rule, slots, false)),
        "优先遵循作者明确指定的词、读者和语气。书名和取名理由都只用原稿已有的设定。不要为解释一个标题编造原稿没有的对白、道具、战绩或结局。",
        "避开其他方案已占用的书名。作者重做标题时，以这次的修正意见为准，给出与当前标题组有实质区别的新名字。",
        "先写完 titles，再做封面选择。coverReason 指出首选里的哪个词让读者产生什么具体期待，与本组另一个名字比较，再用本案情节核对这个期待能否兑现。最后把首选原样写入 coverTitle。clickRate 仅作主观估分。",
      ].join("\n")),
      new HumanMessage([
        context.genreName && `题材：${context.genreName}`,
        context.brief,
        `返回 JSON 对象，依次给出 namingMoment、titles、coverReason、coverTitle。titles 收录 ${context.count} 个书名，每项先用 4–72 字在 reason 写清原稿细节，再据此写 2–26 字的 title。style 从 ${titleSuggestionStyleSchema.options.join("、")} 中选一项英文原值，angle 用 2–20 字点明角度，clickRate 为 35–99 的整数。`,
        retryReason && `请修正上一组的问题：${retryReason}`,
      ].filter(Boolean).join("\n\n")),
    ];
  },
};
