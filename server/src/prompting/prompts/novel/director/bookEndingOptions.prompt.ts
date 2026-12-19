import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  bookEndingOptionsResultSchema,
  BOOK_GOAL_LIMITS,
  bookEndingOptionSchema,
  bookEndingStagePreviewSchema,
} from "@ai-novel/shared/types/director/bookGoal";
import type { PromptAsset } from "../../../core/promptTypes";

// Only new model output must include the comparison. Existing saved options remain readable.
export const bookEndingOptionsOutputSchema = bookEndingOptionsResultSchema.extend({
  options: z.array(bookEndingOptionSchema.extend({
    routeDifferenceHighlight: z.string().trim().min(1).max(BOOK_GOAL_LIMITS.optionRouteDifferenceHighlight),
    stageRoadmapPreview: z.array(bookEndingStagePreviewSchema).min(2).max(4),
  })).min(2).max(4),
});
export type BookEndingOptionsRawOutput = z.infer<typeof bookEndingOptionsOutputSchema>;

export interface BookEndingOptionsPromptInput {
  bookContextText: string;
  currentEndingIdea?: string;
}

export const bookEndingOptionsPrompt: PromptAsset<
  BookEndingOptionsPromptInput,
  BookEndingOptionsRawOutput
> = {
  id: "novel.director.book_ending_options",
  version: "v3",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 0 },
  repairPolicy: {
    maxAttempts: 2,
    guidance: "Return 2 to 4 concrete, distinct story-grounded ending options inside `options`, each with id, title, scaleLabel, summary, protagonistEndState, whyItFits, optional pacingFitNote, routeDifferenceHighlight, and stageRoadmapPreview (2 to 4 stages with stageName, stageScope, keyTurn).",
  },
  structuredOutputHint: {
    note: "请结合本书具体剧情、人物关系、运行机制与篇幅，提供 2~4 个格局与收束方向有明显区分的终局候选方案，并为每个方案提供 2~4 段阶段路线预览（stageRoadmapPreview）与核心路线差异（routeDifferenceHighlight），方便作者并列对比挑选。",
  },
  outputSchema: bookEndingOptionsOutputSchema,
  render: (input, context) => {
    const isEn = context?.writingLanguage === "en";

    const systemContent = isEn
      ? [
        "You are a senior fiction editor helping an author compare 2 to 4 distinct, concrete ENDING OPTIONS grounded deeply in THIS specific book's premise, characters, conflicts, operating mechanics, and planned chapter count.",
        "",
        "Rules:",
        "1. Give 3 options by default (strictly 2 to 4). Make them genuinely different in scope, climax shape, stage progression, or final fate—so the author feels clear creative choice rather than minor rewordings.",
        "2. Ground EVERY option in this book's actual characters, central tension, core mystery/hook, and rules. Never give generic templates like 'become the strongest in the universe' unless this story actually earns and fits it.",
        "3. Do NOT use a fixed genre tier ladder (e.g., never mechanically output 'sect / continent / world / multiverse'). Tailor each option's `scaleLabel` naturally to THIS story's genre and length (for example, a mystery might compare 'Single-Case Truth & Closure', 'Uncovering the Wider Conspiracy Behind the Case', and 'Pyrrhic Victory with Lingering Shadow'; a xuanhuan might compare 'Reforming the Sect & Resolving the Conspiracy', 'Rising Across the Realm to Reshape the Alchemy Order', and 'Walking Away After Settling All Debts').",
        "4. For EVERY option, provide `routeDifferenceHighlight` (one crisp sentence explaining how this path diverges from the other options) and `stageRoadmapPreview` (2 to 4 ordered progression stages from opening to ending, each with `stageName`, `stageScope`, and `keyTurn`) so a beginner author can compare the mid-to-late stage differences side by side before launching.",
        "5. Respect the planned chapter count: include at least one option that fits the current chapter count naturally, and if one option is bolder or tighter in scope, explain the trade-off calmly in `pacingFitNote`.",
        "6. If the author supplied a partial idea or preference (`Author's Current Ending Thought`), build options that honor, sharpen, or thoughtfully contrast with their idea so they can pick one and edit it further.",
        "7. Keep every field crisp, vivid, and author-facing—zero internal terms or JSON jargon.",
      ].join("\n")
      : [
        "你是一位资深长篇小说策划编辑，正在帮助作者结合「这本书的具体剧情、人物、核心冲突、运行机制与预计篇幅」，构思 **2～4 个有明显差异的全书结局候选方向与阶段路线对比**，供作者挑选或进一步自由修改。",
        "",
        "核心要求：",
        "1. 默认给出 **3 个**（严格控制在 2～4 个）彼此拉得开差距的终局方案——它们在全书格局、中后期推进路线、终局决战形式、核心悬念收束或主角最终归宿上必须有实质区别，绝不能只是换几种说法重复同一个结局。",
        "2. 每个选项都必须**紧扣本书具体剧情**：写清主角最后走到哪一步、核心对手/阴谋/悬念怎么收束、关键关系（如同伴、宿敌、残魂/搭档等）怎么落地。严禁输出放之四海而皆准的空话模板。",
        "3. **严禁套用固定档位模板**（绝不要机械硬凑「宗门级/大陆级/世界级/诸天级」）。`scaleLabel` 必须贴合本书题材与玩法自然归纳（例如：丹道玄幻可以对比「宗门公审翻盘·稳健立足」「出宗争锋·重塑天下丹道格局」「查清残魂旧案·破界远行」；悬疑可以对比「单案水落石出」「掀翻背后整条利益链」「真相大白但余波未平」；经营种田可以对比「把小铺做成天下第一」「守住一城烟火安稳收官」）。",
        "4. **必须为每个方案补充阶段路线对比**：给出 `routeDifferenceHighlight`（一句话点明这条路线与另外几个方案最核心的走向差异）以及 `stageRoadmapPreview`（2～4 个按故事先后排列的阶段预览，每阶段包含阶段名 `stageName`、主要舞台范围 `stageScope`、核心转折与推进 `keyTurn`），让新手作者开书前一眼看清「选不同结局，中后期各阶段怎么走」。",
        "5. 兼顾本书预计章数：至少提供一个最贴合当前章数的稳妥格局，若有格局更大或更紧凑的选项，在 `pacingFitNote` 里温和提示对篇幅/节奏的影响，让作者自己拿主意。",
        "6. 如果作者已经写了一点想法或修改意见（见下方「作者当前想法」），优先围绕作者想法做深化、变体和对比方案，方便作者选中后继续微调。",
        "7. 全部使用通俗、有画面感的中文，不要出现任何程序术语或英文键名。每个选项的 `id` 用简洁短标识（如 `opt_1`、`opt_2`、`opt_3`）。",
      ].join("\n");

    const humanSections = [
      isEn ? "=== Book Context ===" : "=== 本书设定与剧情现状 ===",
      input.bookContextText.trim(),
      "",
      ...(input.currentEndingIdea?.trim() ? [
        isEn ? "=== Author's Current Ending Thought ===" : "=== 作者当前的结局想法 / 偏好 ===",
        input.currentEndingIdea.trim(),
        "",
      ] : []),
    ];

    return [
      new SystemMessage(systemContent),
      new HumanMessage(humanSections.join("\n")),
    ];
  },
};
