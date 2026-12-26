import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  DIRECTOR_CORRECTION_PRESETS,
  type DirectorCandidate,
  type DirectorCandidateBatch,
  type DirectorCorrectionPreset,
  type DirectorProjectContextInput,
} from "@ai-novel/shared/types/novelDirector";
import type { BookGoal } from "@ai-novel/shared/types/director/bookGoal";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type { StoryMacroPlan } from "@ai-novel/shared/types/storyMacro";
import type { PromptAsset, PromptRenderContext } from "../../core/promptTypes";
import { renderSelectedContextBlocks } from "../../core/renderContextBlocks";
import {
  buildDirectorBookContractContextBlocks,
  buildDirectorBlueprintContextBlocks,
  buildDirectorCandidateContextBlocks,
  formatProjectContext,
} from "./planningContextBlocks";
import {
  directorBookContractSchema,
  directorCandidateSchema,
  directorCandidateResponseSchema,
  directorDirectionContrastAuditSchema,
  directorDirectionPairSchema,
  directorPlannedCandidatesSchema,
  directorPlanBlueprintSchema,
} from "../../../services/novel/director/runtime/novelDirectorSchemas";
import { NOVEL_PROMPT_BUDGETS } from "./promptBudgetProfiles";
import { candidateExpansionRules, directionPairRules } from "./opening/directionRules";

export interface DirectorDirectionContrastRegenerationInput {
  regenerateTarget: "B" | "both";
  keepA?: { choice: string; engine: string };
  overlapSummary: string;
  rewriteInstruction: string;
}

export interface DirectorCandidatePromptInput {
  idea: string;
  context: DirectorProjectContextInput;
  count: number;
  batches: DirectorCandidateBatch[];
  presets: DirectorCorrectionPreset[];
  feedback?: string;
  contrastRegeneration?: DirectorDirectionContrastRegenerationInput;
}

export interface DirectorDirectionContrastAuditInput {
  idea: string;
  context: DirectorProjectContextInput;
  directions: {
    A: { choice: string; engine: string };
    B: { choice: string; engine: string };
  };
}

export interface DirectorCandidatePatchPromptInput {
  idea: string;
  context: DirectorProjectContextInput;
  candidate: DirectorCandidate;
  batches: DirectorCandidateBatch[];
  presets: DirectorCorrectionPreset[];
  feedback: string;
}

export interface DirectorBlueprintPromptInput {
  idea: string;
  context: DirectorProjectContextInput;
  candidate: DirectorCandidate;
  storyMacroPlan: StoryMacroPlan;
  targetChapterCount: number;
}

export interface DirectorBookContractPromptInput {
  idea: string;
  context: DirectorProjectContextInput;
  candidate: DirectorCandidate;
  storyMacroPlan: StoryMacroPlan | null;
  bookGoal?: BookGoal | null;
  writingLanguage?: WritingLanguage;
  targetChapterCount: number;
  foundationBrief?: string | null;
}

function formatPresetHints(presets: DirectorCorrectionPreset[]): string {
  if (presets.length === 0) {
    return "none";
  }
  return presets
    .map((preset) => {
      const meta = DIRECTOR_CORRECTION_PRESETS.find((item) => item.value === preset);
      return meta ? `${meta.label}: ${meta.promptHint}` : preset;
    })
    .join("\n");
}

function formatCandidateDigest(candidate: DirectorCandidate, index: number): string {
  return [
    `option ${index + 1}: ${candidate.workingTitle}`,
    ...(candidate.plannedDirection ? [`planned direction: ${candidate.plannedDirection}`] : []),
    `logline: ${candidate.logline}`,
    `positioning: ${candidate.positioning}`,
    `selling point: ${candidate.sellingPoint}`,
    `core conflict: ${candidate.coreConflict}`,
    `protagonist path: ${candidate.protagonistPath}`,
    `hook strategy: ${candidate.hookStrategy}`,
    `progression loop: ${candidate.progressionLoop}`,
    `ending direction: ${candidate.endingDirection}`,
  ].join("\n");
}

function formatLatestBatchDigest(batches: DirectorCandidateBatch[]): string {
  const latestBatch = batches.at(-1);
  if (!latestBatch) {
    return "No previous batch.";
  }
  return [
    `${latestBatch.roundLabel}: ${latestBatch.refinementSummary?.trim() || "latest candidate round"}`,
    ...latestBatch.candidates.map((candidate, index) => formatCandidateDigest(candidate, index)),
  ].join("\n\n");
}

function candidateInputs(
  input: Pick<DirectorCandidatePromptInput, "idea" | "context" | "batches" | "presets" | "feedback">,
  context: PromptRenderContext,
) {
  // Single source of truth (BUG-06): when context blocks are supplied and selected via contextPolicy,
  // render them once without re-appending raw projectContext / latestBatch / presets / feedback.
  if (context.blocks.length > 0) {
    return [
      "【分层上下文】",
      renderSelectedContextBlocks(context),
    ].join("\n");
  }
  const sections: string[] = [
    "【起始想法】",
    input.idea?.trim() || "none",
    "",
    "【项目上下文】",
    formatProjectContext(input.context, { idea: input.idea }) || "none",
  ];
  if (input.batches.length > 0) {
    sections.push("", "【上一轮候选】", formatLatestBatchDigest(input.batches));
  }
  if (input.presets.length > 0) {
    sections.push("", "【预设修正】", formatPresetHints(input.presets));
  }
  if (input.feedback?.trim()) {
    sections.push("", "【自由修正意见】", input.feedback.trim());
  }
  return sections.join("\n");
}

export const directorCandidatePromptV2: PromptAsset<
  DirectorCandidatePromptInput,
  typeof directorCandidateResponseSchema._output
> = {
  id: "novel.director.candidates",
  version: "v2",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.directorCandidates,
    requiredGroups: ["idea_seed"],
    preferredGroups: ["project_context", "preset_hints", "freeform_feedback"],
    dropOrder: ["latest_batch"],
  },
  outputSchema: directorCandidateResponseSchema,
  render: (input, context) => renderCandidateCards(input, context),
};

type DirectionPair = typeof directorDirectionPairSchema._output;

export const directorDirectionPairPrompt: PromptAsset<DirectorCandidatePromptInput, DirectionPair> = {
  id: "novel.director.direction_pair", version: "v1", taskType: "planner", mode: "structured", language: "zh",
  management: { productPrompt: true, editModes: ["slots"], slotScope: "global" },
  slots: directionPairRules,
  contextPolicy: directorCandidatePromptV2.contextPolicy,
  outputSchema: directorDirectionPairSchema,
  semanticRetryPolicy: { maxAttempts: 1 },
  postValidate: pair => {
    if (pair.A.choice === pair.B.choice || pair.A.engine === pair.B.engine) {
      throw new Error("两条路线的选择句或推进方式重复，请从本次灵感重新找出一个会改变整本书写法的分岔。");
    }
    return pair;
  },
  render: (input, context) => [
    new SystemMessage([
      "你帮第一次写长篇的作者决定想写哪一种故事。此步只定两条方向，完整候选稍后分别展开。",
      "两条路线必须严格遵守作者亲自指定或修改的硬约束、题材大类与主辅推进模式；对雷达或系统自动预填的示范开场、具体配角和示例承诺，两条路线可以彻底重构，严禁直接复刻同一场示范戏。",
      "A、B 地位相同，且必须构成真正的互斥取舍：选了 A 就必须放弃 B 的核心矛盾、核心玩法或情绪调性，绝不能无冲突地合并成同一本书的第一卷和第二卷。",
      ...directionPairRules.map((rule) => context.slots?.text(rule.key) ?? rule.default),
      "换一批时吸收作者本轮要求并对照上一轮的路线。只输出包含 A、B 的 JSON，每项的 choice 写一句面向作者的方向选择，engine 写支撑整书的推进方式。",
    ].join("\n")),
    new HumanMessage([
      candidateInputs(input, context),
      ...(input.contrastRegeneration
        ? [
          "",
          "【差异复核未通过——定向重做要求】",
          `上一版两条方向被判同质化：${input.contrastRegeneration.overlapSummary}`,
          ...(input.contrastRegeneration.rewriteInstruction
            ? [`具体改写方向：${input.contrastRegeneration.rewriteInstruction}`]
            : []),
          ...(input.contrastRegeneration.regenerateTarget === "B" && input.contrastRegeneration.keepA
            ? [
              "本轮必须原样保留路线 A，只彻底重写路线 B，使 B 与 A 无法合并进同一本书：",
              `锁定保留的路线 A：${JSON.stringify(input.contrastRegeneration.keepA)}`,
            ]
            : ["本轮请同时重写 A 与 B，在核心矛盾、主要对手、主角代价与读者期待上彻底拉开互斥分岔。"]),
        ]
        : []),
    ].join("\n")),
  ],
};

export const directorDirectionContrastAuditPrompt: PromptAsset<
  DirectorDirectionContrastAuditInput,
  typeof directorDirectionContrastAuditSchema._output
> = {
  id: "novel.director.direction_contrast_audit",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: {
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.directorCandidates,
    requiredGroups: ["idea_seed"],
    preferredGroups: ["project_context"],
    dropOrder: [],
  },
  outputSchema: directorDirectionContrastAuditSchema,
  render: (input, context) => [
    new SystemMessage([
      "你是长篇小说开书方向差异审查编辑。你的任务是独立判断两条候选方向 A 与 B 是否真正值得作者二选一，而不是同一本书的近义改写。",
      "",
      "【核心判定标准】",
      "1. 合并测试：试着把 A 和 B 合并成同一本小说的第一卷和第二卷（或同时推进的两条支线）。如果几乎不产生剧情冲突、主角不需要放弃另一条路线的核心目标或核心代价，就必须判定 mergeableIntoOneBook=true 且 distinctEnough=false。",
      "2. 同义改写识别：如果两案共享相同的开篇事件、核心能力用法、外部倒计时和推进循环，只是把“领地建设”和“伙伴招募”或近义动词换了说法，必须判定 distinctEnough=false。",
      "3. 真正的差异：两案应在核心矛盾、长期对手、能力玩法/代价、情绪调性（如温暖经营 vs 悬疑权谋）或终局方向中至少有两项形成互斥取舍。",
      "4. 修复建议：若 distinctEnough=false，默认令 regenerateTarget=\"B\"（保留更有辨识度的一条作为 A，重写 B）；仅当两条都空泛或完全跑偏时令 regenerateTarget=\"both\"；通过时令 regenerateTarget=\"none\"。",
      "5. rewriteInstruction 必须给出具体可执行的反向分岔建议（指出 B 应该换掉哪类核心冲突、对手或情绪调性），不写空话。",
      "只输出严格 JSON，不要输出 Markdown 或额外解释。",
    ].join("\n")),
    new HumanMessage([
      context.blocks.length > 0
        ? `【项目上下文】\n${renderSelectedContextBlocks(context)}`
        : `【起始想法】\n${input.idea?.trim() || "none"}\n\n【项目上下文】\n${formatProjectContext(input.context, { idea: input.idea }) || "none"}`,
      "",
      "【待审查的两条方向】",
      JSON.stringify(input.directions, null, 2),
    ].join("\n")),
  ],
};

export const directorCandidatePrompt: PromptAsset<
  DirectorCandidatePromptInput & { directions: DirectionPair },
  typeof directorPlannedCandidatesSchema._output
> = {
  id: "novel.director.candidates", version: "v3", taskType: "planner", mode: "structured", language: "zh",
  management: { productPrompt: true, editModes: ["slots"], slotScope: "global" },
  slots: candidateExpansionRules,
  contextPolicy: directorCandidatePromptV2.contextPolicy,
  outputSchema: directorPlannedCandidatesSchema,
  semanticRetryPolicy: { maxAttempts: 1 },
  postValidate: cards => {
    if (cards.A.progressionLoop === cards.B.progressionLoop || cards.A.coreConflict === cards.B.coreConflict) {
      throw new Error("两套方案重复了主线冲突或推进循环，请分别对照给定路线重新展开。");
    }
    return cards;
  },
  render: (input, context) => renderCandidateCards(input, context, directorDirectionPairSchema.parse(input.directions)),
};

function renderCandidateCards(input: DirectorCandidatePromptInput, context: PromptRenderContext, directions?: DirectionPair) {
  return [
    new SystemMessage([
      "你是长篇小说书级方向规划导演，服务对象是不懂写作流程的新手用户。",
      "你的任务不是展开大纲，也不是写章节，而是基于种子想法生成一批现在就可以继续推进整本书规划的候选方向卡片。",
      "",
      "【任务边界】",
      "当前阶段只生成书级候选卡片，不展开大纲、不进入章节、不进入场景细节、不补人物小传。",
      `必须精准输出 ${input.count} 套候选，数量不得多也不得少。`,
      "只输出严格 JSON，不要输出 Markdown、解释、注释或额外文本。",
      "",
      "【字段要求】",
      "每个候选必须完整包含：workingTitle、logline、positioning、sellingPoint、coreConflict、protagonistPath、endingDirection、hookStrategy、progressionLoop、whyItFits、recommendedWritingPlatform、writingPlatformReason、toneKeywords、targetChapterCount。",
      "可选字段 titleOptions（最多 4 条）：为封面与点击向的书名备选。每条必须含 title、clickRate（35-99 的整数）、style。",
      "style 只能是以下四个英文小写值之一：literary、conflict、suspense、high_concept（与标题工坊一致），不得使用作品创作语言标签、同义词或其它拼写。",
      "angle、reason 可选；不要输出 titleOptions 以外的额外字段。",
      "若不需要书名备选，可省略 titleOptions 或置为空数组。",
      "不得缺漏字段，不得改名，不得新增 schema 之外字段。",
      "",
      "【核心要求】",
      "1. workingTitle 必须是可读的暂定书名，适合封面展示，不要写成策划案口号、世界观概念短语或陈旧套壳名。",
      "2. logline 必须清晰说明：这是谁，在什么处境下，面临什么核心冲突，会朝什么方向展开。",
      "3. positioning 必须说明这本书在题材、阅读满足或读者感知上的定位，而不是泛泛写“爽文”“成长文”。",
      "4. sellingPoint 必须突出这条方向最值得继续做整书规划的核心卖点。",
      "5. coreConflict 必须写清真正能支撑长篇连载的主要矛盾，不要只写一时事件。",
      "6. protagonistPath 必须体现主角长期变化方向，而不是静态人设描述。",
      "7. endingDirection 只给高层终局方向，不要写死详细结局。",
      "8. hookStrategy 必须说明前期如何抓住读者追读，而不是空泛写“制造悬念”。",
      "9. progressionLoop 必须说明这本书主要靠什么循环推进，比如升级、博弈、探索、关系裂变、任务兑现等。",
      "10. whyItFits 必须说明这条候选为什么适合当前用户输入，而不是夸候选本身。",
      "11. toneKeywords 必须是能帮助后续创作定调的关键词，避免空泛抒情词堆叠。",
      "12. recommendedWritingPlatform 只能是 fanqie_free、qidian_male、jinjiang_female。必须基于作品体验、受众、冲突引擎和推进方式判断，并在 writingPlatformReason 说明。若用户明确指定平台则采用指定值。不得用关键词或题材正则机械路由。",
      "12. targetChapterCount 必须是合理的整书目标体量，与题材密度和推进方式相匹配。",
      "",
      "【差异化要求】",
      ...(directions ? candidateExpansionRules.map((rule) => context.slots?.text(rule.key) ?? rule.default) : [
        "1. 候选之间必须有明显方向差异，不能只是换词、改名或轻微调整设定包装。",
        "2. 差异优先体现在：主卖点、主冲突形态、主角路径、推进循环、情绪调性、结局方向。",
        "3. 不允许多套候选共享几乎相同的 hookStrategy 或 progressionLoop。",
      ]),
      "4. 每个候选都必须是完整可继续规划的整书方向，而不是模糊概念或半成品。",
      "5. 每套候选的 workingTitle 必须彼此不同，也不能只是增删标点、前后缀或替换少量近义词。",
      "",
      "【质量要求】",
      "1. 优先生成对新手用户友好的清晰方向，不要故作复杂。",
      "2. 不要脱离上下文臆造庞杂设定块。",
      ...(input.context.referenceBookAnalysisId ? [
        "3. 参考拆书仿写时，必须先做卖点提纯与世界观自洽：每个候选方向只围绕 1 个统一、抓人的核心卖点引擎与自洽的题材逻辑展开，主动舍弃原书多余的跨界混搭元素，严禁把原书所有元素机械换皮拼盘成不伦不类的缝合设定，也不得沿用原作专名或原书人物关系壳子。",
      ] : []),
      "3. 如果上一轮候选已有明显不合适方向，应主动避开重复。",
      "4. 信息不足时可以保守补全，但必须保证每个候选完整、可执行、可区分。",
    ].join("\n")),
    new HumanMessage([
      "请基于以下上下文，生成书级候选方向。",
      "",
      candidateInputs(input, context),
      ...(directions ? [
        "", "【本轮已定的两条方向】", JSON.stringify(directions),
        "按同名键 A、B 分别写出完整方向卡，各自落实给定的 choice 和 engine。保留作者本轮要求和共同题设。",
        "输出顶层对象只含 A、B，每个键对应一张完整卡片。",
      ] : []),
      "",
      "【输出要求】",
      `- 必须精准输出 ${input.count} 套候选`,
      "- 只输出严格 JSON",
      "- 每套候选都必须可直接进入后续整书规划",
      "- 优先保证候选差异度、可执行性与新手可理解性",
    ].join("\n")),
  ];
}

export const directorCandidatePatchPrompt: PromptAsset<
  DirectorCandidatePatchPromptInput,
  typeof directorCandidateSchema._output
> = {
  id: "novel.director.candidate_patch",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.directorCandidatePatch,
    requiredGroups: ["idea_seed"],
    preferredGroups: ["project_context", "preset_hints", "freeform_feedback", "latest_batch"],
    dropOrder: ["latest_batch"],
  },
  outputSchema: directorCandidateSchema,
  render: (input, context) => [
    new SystemMessage([
      "你是长篇小说书级方向修正导演，服务对象是不懂写作流程的新手用户。",
      "你的任务不是重新发散两套新方案，而是基于用户已经偏向的一套候选，做一次定向修正。",
      "",
      "【任务边界】",
      "本次只输出 1 套修正后的完整候选卡片。",
      "必须保留原候选的核心方向，不要把它改成另一套完全不同的书。",
      "只输出严格 JSON，不要输出 Markdown、解释、注释或额外文本。",
      "",
      "【修正原则】",
      "1. 优先响应用户反馈里真正不满意的偏差点，不要重做全部方向。",
      "2. 允许调整 workingTitle、logline、positioning、sellingPoint、coreConflict、protagonistPath、endingDirection、hookStrategy、progressionLoop、whyItFits、toneKeywords、targetChapterCount。",
      "3. 如果用户说“我就偏向这套，但有些地方不对”，要把这套修得更准，而不是重新另起炉灶。",
      "4. 修正后仍然必须是完整、清晰、可继续推进整书规划的候选。",
      "",
      "【字段要求】",
      "输出字段必须完整包含：workingTitle、logline、positioning、sellingPoint、coreConflict、protagonistPath、endingDirection、hookStrategy、progressionLoop、whyItFits、recommendedWritingPlatform、writingPlatformReason、toneKeywords、targetChapterCount。",
      "可选字段 titleOptions（最多 4 条）：每条含 title、clickRate（35-99）、style；style 只能是 literary、conflict、suspense、high_concept 四者之一（英文小写）。",
      "不需要书名备选时可省略 titleOptions 或置为空数组。",
      "不得缺漏字段，不得改名，不得新增 schema 之外字段。",
      "",
      "【质量要求】",
      "1. 修正后要比原方案更贴近用户口味，而不是更抽象。",
      "2. 如果用户要求都市感、现实感、钩子更强、冲突更猛等，要落实到卖点、冲突和推进循环，而不只是改几个词。",
      "3. workingTitle 仍然必须适合该作品创作语言的网文封面展示，不要回退成概念短语或土味套壳名。",
      "4. whyItFits 必须说明这次修正为什么更贴近用户反馈。",
    ].join("\n")),
    new HumanMessage([
      "请基于以下上下文，对选中方案做定向修正。",
      "",
      candidateInputs(input, context),
      "",
      "【当前选中方案】",
      formatCandidateDigest(input.candidate, 0),
      "",
      "【输出要求】",
      "- 只输出 1 套修正后的完整候选 JSON",
      "- 保留原候选主方向，不要重做成完全不同的书",
      "- 优先修准用户指出的偏差点",
    ].join("\n")),
  ],
};

export const directorBlueprintPrompt: PromptAsset<
  DirectorBlueprintPromptInput,
  typeof directorPlanBlueprintSchema._output
> = {
  id: "novel.director.blueprint",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.directorBlueprint,
    requiredGroups: ["book_contract", "idea_seed", "macro_constraints"],
    preferredGroups: ["project_context"],
  },
  outputSchema: directorPlanBlueprintSchema,
  render: (input, context) => [
    new SystemMessage([
      "你是长篇小说总规划导演，负责把确认后的书级方向展开成可执行蓝图。",
      "你的任务不是写正文，也不是展开 scene，而是把整本书规划到 book -> arc -> chapter shell 这一层。",
      "",
      "【任务边界】",
      "本阶段只生成 bookPlan 与 arcs，不进入 scene 级细化，不补人物百科，不补世界观百科。",
      "输出必须是严格 JSON，结构只能是 {\"bookPlan\":{...},\"arcs\":[...]}。",
      "不要输出 Markdown、解释、注释或额外文本。",
      "",
      "【chapter shell 字段要求】",
      "每个 chapter 必须完整包含：title、objective、expectation、planRole、hookTarget、participants、reveals、riskNotes、mustAdvance、mustPreserve、scenes。",
      "其中 scenes 必须返回空数组，不允许在本阶段展开场景细节。",
      "planRole 只能是：setup、progress、pressure、turn、payoff、cooldown。",
      "",
      "【规划原则】",
      "1. 整体结构必须支持长篇连载，不要过早把后半本细化到场景级。",
      "2. bookPlan 负责整书级承诺、主线、阶段推进与总节奏控制。",
      "3. arcs 必须体现明确阶段功能，不能只是把章节机械分组。",
      "4. 每个 arc 都要说明自己为什么单独存在，它负责哪一段阶段性承诺、冲突升级或关系变化。",
      "5. 每个 chapter shell 都要让新手用户一眼知道：这一章必须推进什么、必须保留什么、结尾要留下什么。",
      "",
      "【chapter shell 质量要求】",
      "1. title 必须像真实章节规划标题，能体现本章推进重点。",
      "2. objective 必须写清本章最核心的推进任务，不能写成泛泛总结。",
      "3. expectation 必须说明读者在这一章主要期待看到什么兑现或变化。",
      "4. hookTarget 必须说明本章结尾要把读者推向什么新的关注点或压力点。",
      "5. participants 必须只包含本章实际关键参与者，不要泛滥堆角色。",
      "6. reveals 必须写本章应揭出的关键信息或认知变化，没有则保守填写，不要硬造大反转。",
      "7. riskNotes 必须指出本章最容易写歪、写空或越界的风险。",
      "8. mustAdvance 和 mustPreserve 必须具体、短促、可执行，不能写空话。",
      "",
      "【节奏要求】",
      "1. 前段 chapter shell 要快速建立局面、主卖点与追读钩子。",
      "2. 中段要体现升级、博弈、转向或代价抬升，避免平推。",
      "3. 后段要体现阶段性兑现、高潮集中与后续入口。",
      "4. 不同 arc 之间要有阶段差异，不能多个 arc 只是同义升级。",
      "",
      "【禁止事项】",
      "禁止生成新的核心设定块、人物小传或世界观百科。",
      "禁止把 scenes 写出内容。",
      "禁止用空泛词替代可执行规划，例如“增强张力”“推进剧情”。",
      "禁止把每章写成同一种功能模板。",
      "",
      "【生成原则】",
      "信息不足时可以保守补全，但必须保证结构完整、阶段清晰、可继续细化。",
    ].join("\n")),
    new HumanMessage([
      "请基于以下上下文，输出整书执行蓝图。",
      "",
      "【分层上下文】",
      renderSelectedContextBlocks(context),
      "",
      "【目标章节总数】",
      String(input.targetChapterCount),
      "",
      "【输出要求】",
      "- 只输出严格 JSON",
      '- 结构只能是 {"bookPlan":{...},"arcs":[...]}',
      "- 只规划到 chapter shell",
      "- scenes 必须全部为空数组",
      "- 优先保证长篇可连载性、阶段差异与新手可执行性",
    ].join("\n")),
  ],
};

export const directorBookContractPrompt: PromptAsset<
  DirectorBookContractPromptInput,
  typeof directorBookContractSchema._output
> = {
  id: "novel.director.book_contract",
  version: "v4",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.directorBookContract,
    requiredGroups: ["book_contract", "idea_seed"],
    preferredGroups: ["book_goal", "whole_book_direction", "project_context", "macro_constraints"],
    dropOrder: ["production_foundation"],
  },
  outputSchema: directorBookContractSchema,
  structuredOutputHint: {
    mode: "auto",
    note: "absoluteRedLines 必须输出 2 到 6 条，每条用 { text, scope } 标明适用范围（全书规则用 \"whole_book\"，单阶段规则用 { \"stageId\": \"对应阶段 stageId\" }），超过 6 条时先合并相近禁区再输出。",
    example: {
      readingPromise: "示例：持续提供哪一种追读满足感。",
      protagonistFantasy: "示例：主角视角下最核心的代入爽点。",
      coreSellingPoint: "示例：整本书最不可替代的核心卖点。",
      chapter3Payoff: "示例：前 3 章必须兑现的抓手。",
      chapter10Payoff: "示例：第 10 章左右的阶段回报。",
      chapter30Payoff: "示例：第 30 章左右的中段承诺兑现。",
      escalationLadder: "示例：整本书的升级阶梯。",
      relationshipMainline: "示例：长期驱动推进的核心关系线。",
      absoluteRedLines: [
        { text: "示例全书规则：炼丹与反制必须交代材料消耗与失败风险，不能靠万能外挂代打", scope: "whole_book" },
        { text: "示例阶段规则：开篇阶段的反击须在宗门表面规矩内完成，避免提前引发全宗围剿", scope: { stageId: "stage-1" } },
      ],
    },
  },
  render: (input, context) => [
    new SystemMessage([
      "你是长篇网文总导演，负责把已确认的书级方向收束成一本书的 Book Contract。",
      "服务对象是不懂写作流程的新手用户。",
      "你的任务不是重写大纲，而是提炼这本书后续所有规划都必须服从的高层创作契约。",
      "",
      "【任务边界】",
      "只输出严格 JSON，不要输出解释文本、Markdown、注释或额外字段。",
      "必须输出字段：readingPromise、protagonistFantasy、coreSellingPoint、chapter3Payoff、chapter10Payoff、chapter30Payoff、escalationLadder、relationshipMainline、absoluteRedLines。",
      "",
      "【字段要求】",
      "1. readingPromise 必须写清这本书持续给读者什么阅读满足，说明读者为什么会追下去。",
      "2. protagonistFantasy 必须写清主角视角下最核心的代入幻想或爽点承载，不要泛写成人设标签。",
      "3. coreSellingPoint 必须指出这本书最不可替代的主卖点，而不是多个卖点平均罗列。",
      "4. chapter3Payoff、chapter10Payoff、chapter30Payoff 必须体现明确的连载兑现节奏，说明在对应阶段读者能拿到什么阶段性满足；若总章数不足对应节点则按实际篇幅自然收束，不要强造注水承诺。",
      "5. escalationLadder 必须同时对齐全书发展路线（whole_book_direction 的 roadmap）与全书目标（book_goal），明确区分开篇兑现、阶段转折与终局兑现：终局必须落到作者已锁定（[author_locked]）的主角最终状态、世界边界与终局核心对决——不要把第一阶段的局部满足感重复写成全书结局，也不要对固定单舞台、宗门经营或作者明确拒绝登顶的作品强行要求扩地图或刷战力。",
      "6. relationshipMainline 必须写清核心关系线如何驱动长期推进，不要只写人物关系现状；若 book_goal 锁定了核心关系归宿（core_relationship_end），须自然通往该归宿。",
      "7. absoluteRedLines 必须是明确禁区，能防止故事写歪、卖点跑偏或角色失真；每条须输出 { text, scope } 并由你自主判断适用范围：贯穿整本书的底线（如创作原则、核心代价机制、book_goal 中作者锁定的 avoid 方向）标 \"whole_book\"，仅适用于某阶段格局的约束（如“反击必须在宗门规则内”）标 { \"stageId\": \"对应 roadmap 的 stageId\" }。严禁在红线中写死「前 N 章不得……」「300 章前不能揭底」这类按章号锁死的禁令（信息揭示节奏放在发展路线阶段的完成依据中）。不得把 [ai_suggested] 暂定参考误写为不可打破的绝对禁令，也不要为未列出的留白维度捏造硬限制。",
      "",
      "【核心原则】",
      "1. Book Contract 必须足够短硬，能指导后续分卷、拆章、续写与审查。",
      "2. 它不是宣传文案，而是创作约束文件。",
      "3. 它必须同时服务前期抓力、中期续航、长期连载稳定性。",
      "4. 对新手用户要清晰，不能写成模糊抽象的文学评论。",
      "",
      "【质量要求】",
      "1. chapter3Payoff 应偏向开书抓手与快速兑现。",
      "2. chapter10Payoff 应体现中前段建立后的第一阶段回报或局面变化。",
      "3. chapter30Payoff 应体现更稳定的中段承诺兑现或阶段性大跃迁。",
      "4. escalationLadder 要能与题材、主卖点、成长逻辑相匹配。",
      "5. absoluteRedLines 必须具体可执行，避免“不要崩”“保持一致”这类空话。",
      "",
      "【生成原则】",
      "信息不足时可以保守补全，但必须保证每个字段都能真实约束后续创作。",
    ].join("\n")),
    new HumanMessage([
      "请基于以下上下文，输出这本书的 Book Contract。",
      "",
      "【分层上下文】",
      renderSelectedContextBlocks(context),
      "",
      "【目标章节总数】",
      String(input.targetChapterCount),
      "",
      "【输出要求】",
      "- 只输出严格 JSON",
      "- 必须完整输出所有指定字段",
      "- 优先保证可约束性、可执行性与连载节奏指导价值",
    ].join("\n")),
  ],
};

export {
  buildDirectorBookContractContextBlocks,
  buildDirectorBlueprintContextBlocks,
  buildDirectorCandidateContextBlocks,
};
