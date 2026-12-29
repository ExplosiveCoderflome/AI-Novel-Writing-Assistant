import { creativeCheckInstruction, renderCreativeRequirements, validateCreativeCheck } from "../shared/creativeRequirements";
import type { BaseMessage } from "@langchain/core/messages";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { PromptAsset } from "../../core/promptTypes";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type { TitlePromptContext } from "../../../services/title/titleGeneration.shared";
import {
  countTitleWords,
  getTitleFieldLimits,
  hasHanCharacters,
  maximumFrameClusterSize,
  minimumStructuralVariety,
  minimumStyleVariety,
} from "../../../services/title/titleGeneration.shared";
import { titleGenerationRawOutputSchema } from "./titleGeneration.promptSchemas";

export interface TitleGenerationPromptInput {
  context: TitlePromptContext;
  forceJson: boolean;
  retryReason: string | null;
}

function resolveModeLabel(mode: TitlePromptContext["mode"]): string {
  switch (mode) {
    case "adapt":
      return "参考标题改写";
    case "novel":
      return "基于项目上下文生成";
    default:
      return "自由标题工坊";
  }
}

function buildModeInstruction(input: TitlePromptContext): string {
  if (input.selectionMode === "primary") {
    return "你要围绕当前方案做一次主书名决策：第一条是可直接采用的最终推荐，其余条目只是不同具体卖点角度的备选。";
  }
  switch (input.mode) {
    case "adapt":
      return "你要学习参考标题的信息密度、节奏和钩子组织方式，但绝不能照抄词组、句式骨架或核心设定。";
    case "novel":
      return "你要围绕当前项目的题材基底、简介和现有标题，生成一组更适合点击测试的候选。当前标题只能作为避重参考，不能做同义改写。";
    default:
      return "你要围绕创作简报直接产出可用于筛选的标题池，突出题材卖点和点击冲动，而不是复述剧情。";
  }
}

function buildDiversityInstruction(input: TitlePromptContext, writingLanguage?: WritingLanguage): string {
  if (input.selectionMode === "primary") {
    return "第 1 条是唯一主书名；其余标题只需从不同的具体卖点角度提供备选，不强制平均覆盖 style。";
  }
  if (writingLanguage === "en") {
    const variety = input.requirements ? "Respect the requested tone. Use at least" : `Use at least ${minimumStyleVariety(input.count)} distinct styles and`;
    return `${variety} ${minimumStructuralVariety(input.count)} distinct hookType values. Each English title needs an explicit hookType. Use at most ${maximumFrameClusterSize(input.count)} titles per hookType. Vary phrasing naturally in English.`;
  }
  return [
    input.requirements ? "在作者允许的基调内变换视角，允许所有标题使用同一种 style。" : `至少覆盖 ${minimumStyleVariety(input.count)} 种 style。`,
    `至少覆盖 ${minimumStructuralVariety(input.count)} 种句式框架。`,
    `同一种句式框架最多出现 ${maximumFrameClusterSize(input.count)} 个标题。`,
    "句式框架要主动拉开，例如：X，我Y / 在X，我Y / X：Y / 当X / 我X，Y / 纯陈述句。",
  ].join("");
}

function buildRetryInstruction(retryReason: string | null | undefined): string {
  if (!retryReason) {
    return "";
  }
  return `\n上一次输出存在问题：${retryReason}。这一次必须先修正问题，再返回最终 JSON。`;
}

function buildTitleGenerationMessages(
  input: TitlePromptContext,
  options: {
    writingLanguage?: WritingLanguage;
    forceJson?: boolean;
    retryReason?: string | null;
  } = {},
): BaseMessage[] {
  const primarySelection = input.selectionMode === "primary";
  const isEnglish = options.writingLanguage === "en";
  const forceJsonInstruction = options.forceJson
    ? "\n当前模型支持稳定 JSON 输出，请直接返回 JSON 对象本体。"
    : "";

  return [
    new SystemMessage(`你是网文平台的资深标题策划。${primarySelection
      ? "你的任务是为一套已经确定的长篇网文方向，直接确定最适合当前平台与读者的主书名，并给出少量备选。"
      : "根据作品基调生成适合封面展示的候选。点击吸引力不能凌驾于作者要求。"}

【唯一任务】
${primarySelection
      ? "titles[0] 必须是你综合题材、平台、读者、核心卖点和长篇承诺后选定的唯一主书名；后续条目是次级备选。不要另做复审，也不要把选择责任交回用户。"
      : "只返回高质量标题池，不解释创作过程，不输出 Markdown，不输出代码块。"}

【输出格式】
只能返回一个 JSON 对象，结构固定如下：
{
  ${input.requirements ? '"requirementConflicts": [],\n  ' : ""}"titles": [
    {
      "title": ${isEnglish ? "\"English Book Title\"" : "\"标题\""},
      "clickRate": 83,
      "style": "literary|conflict|suspense|high_concept",
      "hookType": "identity_gap|abnormal_situation|power_mutation|rule_hook|direct_conflict|high_concept",
      "angle": ${isEnglish ? "\"Concise English hook angle\"" : "\"8字内卖点角度\""},
      "reason": ${isEnglish ? "\"One concise English sentence explaining why readers would click.\"" : "\"一句话说明为什么有人会点开\""}
    }
  ]
}

【字段要求】
1. 必须恰好输出 ${input.count} 个标题，不多不少。
2. ${isEnglish
      ? "Every title, angle, and reason MUST be written in natural English suitable for an English web-novel cover (never output Chinese titles, synopsis sentences, or category labels)."
      : "title 必须像该作品创作语言的网文书名，适合封面展示，不要写成简介句、栏目名或世界观说明。"}
3. ${isEnglish
      ? "Keep each English title concise: 2-8 words recommended, no more than 12 words and 90 characters."
      : "标题建议 6-16 个字符，最长不超过 20 个字符。"}
4. clickRate 使用 35-99 的整数，表示主观点击预估分。
5. style 只允许使用：literary / conflict / suspense / high_concept。
6. hookType 表示标题主钩子机制，只允许使用：identity_gap / abnormal_situation / power_mutation / rule_hook / direct_conflict / high_concept。
7. ${isEnglish
      ? "angle must be concise English (2-8 words, up to 60 characters) naming the title's primary hook."
      : "angle 用 4-20 个字概括这一条标题主打的唯一切入角度。"}
8. ${isEnglish
      ? "reason must be concise English (1 sentence, up to 220 characters) explaining why a reader would click, without summarizing the plot."
      : "reason 用 8-40 个字说明标题为什么能成立，重点说“点击理由”，不要复述剧情。"}
9. ${creativeCheckInstruction(input.requirements) || "禁止输出任何额外字段。"}

【质量要求】
${primarySelection
      ? `1. 主书名必须让目标读者快速识别这是什么类型的故事，以及最值得点开的独有承诺。
2. 主书名至少清楚承载以下四类信息中的两类：主角身份或处境、题材场景或具体事件、独有机制或优势、必须付出的具体代价。
3. 优先使用输入中已经存在的具体人物关系、职业场景、关键行动、异常规则和稀缺资源；不要把它们抽象成“成功、失败、失去、命运、真相、抉择”等可套在任何故事上的情绪词。
4. 如果一个标题换到多数同类故事上仍然成立，它就不够具体，必须重写。
5. 平台适配服从输入中的推荐平台和读者频道，不为了凑风格而生成不适配的文学化标题。
6. 文艺感只能服务于题材识别和故事钩子，不能替代具体卖点。
7. 先确定主书名，再生成备选；不要用 clickRate 高低代替主书名决策。`
      : `1. 每个标题都要让读者一眼看出题材方向和主卖点。
2. 从给定的人物、场景、物件、关系与情绪中发掘不同角度。
3. 只有原作支持时才能借助异常规则或强冲突，不为吸睛添加案件、恐怖意象、倒计时或超自然设定。
4. 标题、角度和理由都要逐条核对作者要求。即使使用悬疑或冲突分类，也应在作品允许的强度内表达。`}

【多样性规则】
1. ${buildDiversityInstruction(input, options.writingLanguage)}
2. 严禁只换近义词、只换一个名词，或在同一标题骨架上做轻微改写。
3. 不允许连续多个标题使用同一开头、同一标点骨架或同一反差结构。
4. 冒号标题可以有，但不能刷屏；逗号反差句也不能刷屏。

【模式理解】
${buildModeInstruction(input)}
${buildRetryInstruction(options.retryReason)}${forceJsonInstruction}`),
    new HumanMessage(`任务输入
- 模式：${resolveModeLabel(input.mode)}
- 选择目标：${primarySelection ? "为当前方案确定唯一主书名，titles[0] 即最终推荐" : "生成用于筛选的标题池"}
- 目标数量：${input.count}
- 当前项目名：${input.novelTitle || "未提供"}
- 当前工作标题：${input.currentTitle || "无"}
- 创作简报：
${input.brief || "未提供"}
- 参考标题：${input.referenceTitle || "无"}
- 题材基底：${input.genreName || "未指定"}
${renderCreativeRequirements(input.requirements) || `- 题材说明：${input.genreDescription || "无"}`}

额外提醒：
- 如果提供了参考标题，只能学习其信息组织和节奏，不能照抄词组、不能复刻句式骨架。
- 如果材料不完整，宁可保守，也不要输出题材明显错位的标题。`),
  ];
}

export const titleGenerationPrompt: PromptAsset<
  TitleGenerationPromptInput,
  typeof titleGenerationRawOutputSchema._output
> = {
  id: "title.generation",
  version: "v3",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  outputSchema: titleGenerationRawOutputSchema,
  postValidate: (output, input, context) => {
    validateCreativeCheck(input?.context?.requirements, Array.isArray(output) ? undefined : output.requirementConflicts);
    const items = Array.isArray(output) ? output : output.titles;
    const writingLanguage = context?.writingLanguage;
    const limits = getTitleFieldLimits(writingLanguage, input?.context?.selectionMode);
    for (const item of items) {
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
        const angle = item.angle ?? item.coreSell;
        if (angle && Array.from(angle).length > limits.maxAngleChars) {
          throw new Error(`书名角度 angle 超过 ${limits.maxAngleChars} 字上限：${angle}`);
        }
        if (item.reason && Array.from(item.reason).length > limits.maxReasonChars) {
          throw new Error(`书名理由 reason 超过 ${limits.maxReasonChars} 字上限。`);
        }
      }
    }
    return output;
  },
  render: (input, context) => buildTitleGenerationMessages(input.context, {
    writingLanguage: context?.writingLanguage,
    forceJson: input.forceJson,
    retryReason: input.retryReason,
  }),
};
