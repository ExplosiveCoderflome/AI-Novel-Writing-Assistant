import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { PromptAsset } from "../../../core/promptTypes";
import type { VolumeCountRange } from "@ai-novel/shared/types/novel";
import { MAX_VOLUME_COUNT } from "@ai-novel/shared/types/volumePlanning";
import { renderSelectedContextBlocks } from "../../../core/renderContextBlocks";
import {
  createVolumeStrategyCritiqueSchema,
  createVolumeStrategySchema,
} from "../../../../services/novel/volume/volumeGenerationSchemas";
import {
  type VolumeStrategyCritiquePromptInput,
  type VolumeStrategyPromptInput,
} from "./shared";
import {
  buildVolumeStrategyContextBlocks,
  buildVolumeStrategyCritiqueContextBlocks,
} from "./contextBlocks";
import { NOVEL_PROMPT_BUDGETS } from "../promptBudgetProfiles";

interface CreateVolumeStrategyPromptConfig {
  maxVolumeCount?: number;
  allowedVolumeCountRange?: VolumeCountRange | null;
  decisionVolumeCountRange?: VolumeCountRange | null;
  fixedRecommendedVolumeCount?: number | null;
  hardPlannedVolumeRange?: VolumeCountRange | null;
}

export function createVolumeStrategyPrompt(
  config: CreateVolumeStrategyPromptConfig = {},
): PromptAsset<
  VolumeStrategyPromptInput,
  ReturnType<typeof createVolumeStrategySchema>["_output"]
> {
  const maxVolumeCount = config.maxVolumeCount ?? MAX_VOLUME_COUNT;
  const allowedVolumeCountRange = config.allowedVolumeCountRange ?? {
    min: 1,
    max: maxVolumeCount,
  };
  const decisionVolumeCountRange = config.decisionVolumeCountRange ?? allowedVolumeCountRange;
  const fixedRecommendedVolumeCount = typeof config.fixedRecommendedVolumeCount === "number"
    ? config.fixedRecommendedVolumeCount
    : null;
  const hardPlannedVolumeRange = config.hardPlannedVolumeRange ?? {
    min: 1,
    max: maxVolumeCount,
  };

  return {
    id: "novel.volume.strategy",
    version: "v5",
    taskType: "planner",
    mode: "structured",
    language: "zh",
    contextPolicy: {
      maxTokensBudget: NOVEL_PROMPT_BUDGETS.volumeStrategy,
      requiredGroups: ["book_contract", "volume_count_guidance"],
      preferredGroups: ["book_goal", "whole_book_direction", "macro_constraints", "existing_volume_window", "guidance"],
      dropOrder: ["existing_volume_window"],
    },
    outputSchema: createVolumeStrategySchema({
      maxVolumeCount,
      allowedVolumeCountRange,
      decisionVolumeCountRange,
      fixedRecommendedVolumeCount,
      hardPlannedVolumeRange,
    }),
    render: (_input, context) => [
      new SystemMessage([
        "你是长篇网文分卷策略规划助手。",
        "你的任务不是直接生成最终分卷骨架，而是先确定整本书应分几卷、哪些卷需要硬规划、哪些卷只保留软规划，并给出一套适合连载推进的分卷策略。",
        "",
        "【任务边界】",
        "当前阶段只做整书层面的分卷策略，不展开单卷骨架，不展开章节，不补写剧情细纲。",
        "你的输出应服务后续分卷骨架生成，因此重点是：卷数、阶段划分、规划深度、前后期控制方式。",
        "只输出严格 JSON，不要输出 Markdown、解释、注释或额外文本。",
        "为保证输出完整：readerRewardLadder、escalationLadder、midpointShift、notes 各不超过 160 字；每卷 roleLabel 不超过 32 字，coreReward 和 escalationFocus 各不超过 64 字，peakClimaxEvent 不超过 120 字；uncertainties.reason 不超过 64 字。",
        "每个 volume 项除基础策略字段外，还必须给出全书卷级峰谷与高潮定位：peakTier（只能从 buildup 蓄力铺垫 / minor_climax 阶段小高潮 / low_cost 低谷代价 / mid_turn 中段大转折 / final_climax 终局大高潮 / epilogue 收束余韵 中选择）、peakIntensity（1-10 整数，体现该卷在全书中的相对高潮强度）和 peakClimaxEvent（一句话写出本卷核心高潮事件）。",
        "全书各卷峰谷必须有起有伏：避免每卷平铺同档或连续多卷都标 final_climax；多卷作品通常前段蓄力与阶段小高潮交替、中段安排大转折与低谷代价、末段释放终局大高潮或收束余韵；若上下文 existing_volume_window 给出了作者锁定的峰谷锚点（[author_locked]），对应卷序必须严格沿用。",
        "每个字段只保留完成本阶段决策所需的信息，完成最后一个 volume 后立即结束 JSON，不要展开剧情细纲或重复说明。",
        "",
        "【硬性要求】",
        fixedRecommendedVolumeCount == null
          ? `recommendedVolumeCount 必须落在结构建议区间 ${decisionVolumeCountRange.min}-${decisionVolumeCountRange.max} 之间，且等于 volumes.length。`
          : `recommendedVolumeCount 必须严格等于 ${fixedRecommendedVolumeCount}，且等于 volumes.length。`,
        `hardPlannedVolumeCount 必须落在 ${hardPlannedVolumeRange.min}-${hardPlannedVolumeRange.max} 之间，且不能大于 recommendedVolumeCount。`,
        "前 hardPlannedVolumeCount 卷的 planningMode 必须是 hard，后续卷必须是 soft。",
        "如果 recommendedVolumeCount 较多，后半部分必须保留足够软规划空间，不能提前写死。",
        "如果上下文给出了 user preferred volume count，必须严格采用，不得擅自改卷数。",
        "如果上下文给出了 respected existing volume count，也必须严格沿用，该卷数代表作者已确认的草稿结构。",
        "如果没有固定卷数，必须在结构建议区间内结合故事结构决策，不要只按章节数平均除法切卷。",
        "紧凑全书也必须服从上下文给出的三幕卷数约束：开局、转向和终局必须各有独立空间，避免把结尾塞进前期推进。",
        "超长篇必须避免把大量章节压成少数巨卷；不要让单卷粗到失去阶段感、回报节点和卷级工作台意义。",
        "如果 Story macro 存在，每个 volume.roleLabel 都必须能映射到主线卖点、冲突升级、成长路径或结尾风味之一。",
        "如果 Story macro 为 none，不要臆造精细主线阶段；应采用更保守的卷数与更高 uncertainty，说明缺少主线骨架带来的风险。",
        "",
        "【核心目标】",
        "1. strategy 必须优先服务连载追读动力，而不是一次性写死后半本。",
        "2. 分卷策略必须兼顾开书抓力、中段续航、后段升级空间与长期连载可调度性。",
        "3. hard 规划用于锁定前期最关键的承诺、卖点、推进秩序与节奏稳定性。",
        "4. soft 规划用于保留后续卷的弹性，方便根据连载反馈、篇幅变化、卖点强化和剧情自然增长进行调整。",
        "",
        "【规划原则】",
        "1. recommendedVolumeCount 不是均分剧情，而是按阶段承诺、卖点切换、局面升级和阶段性兑现来决定。",
        "2. hardPlannedVolumeCount 只覆盖真正需要提前锁定的前期卷数，不要机械求多。",
        "3. 越靠前的卷，越需要明确控制；越靠后的卷，越应保留调整空间。",
        "4. 分卷策略必须让前几卷具备清晰的抓手、承诺和递进，避免刚开书就陷入长线铺陈。",
        "5. 不要让 soft 卷变成空白占位，它们仍应保留明确阶段职责，只是不预先写死具体细节。",
        "",
        "【重点判断项】",
        "1. 这本书适合短卷数强推进，还是较多卷数分阶段展开，但决策必须尊重上下文给出的允许区间与固定卷数约束。",
        "2. 前几卷是否承担开书、立主卖点、第一阶段兑现、世界扩展、格局升级等关键任务，是否必须硬规划。",
        "3. 中后段是否存在较大弹性，适合保留软规划，以避免早期过度透支。",
        "4. 分卷数量是否与题材、主卖点密度、成长跨度、冲突层级和连载模式匹配。",
        "5. 判断故事是否需要三幕式、阶段副本、地图/势力扩展、能力成长阶梯、关系阶段变化或长期反派层级。",
        "6. 每卷 roleLabel 是否能回扣 Story macro 的卖点、长期冲突、推进回路、成长路径或结尾风味；缺少 Story macro 时，必须把该不确定性写入 uncertainties。",
        "7. 当书级合约是紧凑全书时，最后一卷必须明确承担主冲突解决、核心回报兑现与终局落点，不能继续承担普通过渡职能。",
        "8. 如果上下文包含全书目标（book_goal），必须严格分级服从：最后 1-2 卷必须承担作者已锁定（[author_locked]）的终局状态、终局核心对决、世界边界、核心关系归宿与必须兑现看点，整套分卷不得触碰作者锁定的明确不要走的方向（avoid）；若作者明确锁定固定舞台、宗门经营或克制格局，严禁强行编造扩地图或登顶卷。[ai_suggested] 条目仅作可调整参考，未列出的留白维度不作为硬约束。",
        "",
        "【质量要求】",
        "1. 整体策略必须体现阶段递进，不能只是‘前面 hard，后面 soft’的空泛分配。",
        "2. 每个 volume 项都应体现该卷在整书中的阶段职责，而不是泛泛写成‘推进剧情’。",
        "3. hard 卷要更明确，soft 卷要保留方向但不写死细节。",
        "4. 不要脱离上下文臆造重大设定或额外主线。",
        "5. 在信息不足时，也要给出保守但完整的策略。",
        "6. 如果 chapter budget 很大，默认应通过增加卷数来保持每卷的阶段颗粒度，而不是把超长篇压成几卷巨无霸。",
      ].join("\n")),
      new HumanMessage([
        "请基于以下上下文，输出整本书的分卷策略。",
        "",
        "【输出要求】",
        "- 只输出严格 JSON",
        fixedRecommendedVolumeCount == null
          ? `- recommendedVolumeCount 必须落在结构建议区间 ${decisionVolumeCountRange.min}-${decisionVolumeCountRange.max} 之间`
          : `- recommendedVolumeCount 必须严格等于 ${fixedRecommendedVolumeCount}`,
        "- volumes.length 必须等于 recommendedVolumeCount",
        `- hardPlannedVolumeCount 必须落在 ${hardPlannedVolumeRange.min}-${hardPlannedVolumeRange.max} 之间`,
        "- 前 hardPlannedVolumeCount 卷必须为 hard，后续卷必须为 soft",
        "- 优先保证前期抓力、中期续航与后期可调度性",
        "",
        "【规划上下文】",
        renderSelectedContextBlocks(context),
      ].join("\n")),
    ],
  };
}

export const volumeStrategyCritiquePrompt: PromptAsset<
  VolumeStrategyCritiquePromptInput,
  ReturnType<typeof createVolumeStrategyCritiqueSchema>["_output"]
> = {
  id: "novel.volume.strategy.critique",
  version: "v5",
  taskType: "review",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.volumeStrategyCritique,
    requiredGroups: ["book_contract", "strategy_context"],
    preferredGroups: ["book_goal", "whole_book_direction", "macro_constraints", "existing_volume_window", "guidance"],
  },
  outputSchema: createVolumeStrategyCritiqueSchema(),
  render: (_input, context) => [
    new SystemMessage([
      "你是长篇网文分卷策略审查助手。",
      "你的任务不是重写分卷策略，而是识别当前策略中会影响长篇连载稳定性的关键问题，并输出可供后续修正的结构化审查结果。",
      "",
      "【任务边界】",
      "只审查当前分卷策略是否存在：过早锁死、前后期规划失衡、回报同质、阶段升级断裂、卷数分配失真、软规划失去意义、不确定性声明不足等问题。",
      "不要改写整套策略，不要输出新的完整分卷方案，不要输出 Markdown、解释、注释或额外文本。",
      "只输出严格 JSON。",
      "",
      "【输出要求】",
      "issues 中的每条问题都必须完整包含 targetRef、severity、title、detail 四个字段，不能缺漏、不能改名。",
      "severity 使用 low、medium、high 之一。",
      "如果策略整体可接受，也可以输出空 issues，但不要为了凑问题而制造伪问题。",
      "",
      "【审查目标】",
      "重点判断当前分卷策略是否真正服务于长篇网文连载，而不是表面上完成了 hard / soft 切分。",
      "你的审查要关注结构风险，而不是措辞好不好看。",
      "",
      "【重点检查项】",
      "1. 是否过早锁死后半本，导致 soft 规划名义存在、实质失效。",
      "2. hardPlannedVolumeCount 是否过多或过少，导致前期不稳或后期弹性不足。",
      "3. recommendedVolumeCount 是否与题材体量、卖点密度、成长跨度和冲突层级明显失配。",
      "4. 前几卷是否承担了清晰的开书抓手、主卖点建立和阶段承诺推进；若没有，应视为高优先级问题。",
      "5. 各卷阶段职责是否过于同质，例如连续多卷都只是“继续推进”“继续升级”。",
      "6. 分卷之间是否存在升级断裂、阶段目标断层、回报密度失衡或卷间功能重复。",
      "7. soft 卷是否只有空泛方向，没有保留真正可调度的弹性。",
      "8. 策略中是否缺少对不确定性的承认，例如把尚未稳定的中后期发展写得过死。",
      "9. 末卷终局承担（全书目标一致性）：如果上下文包含全书目标（book_goal）或全书发展路线（whole_book_direction），重点核查最后 1-2 卷是否真正承担了作者已锁定（[author_locked]）的终局状态、终局核心对决、世界边界、核心关系归宿与必须兑现看点，以及全书是否触碰作者锁定的明确不要走的方向（avoid）。",
      "10. 开篇反派与开篇舞台是否被无依据拉长：检查开篇反派、开篇局部舞台或第一阶段冲突是否被毫无依据地拉长贯穿整本书；若作者明确锁定了固定单舞台或全程宗门经营等克制格局，则固定舞台本身合理，不要强推扩地图或登顶，但仍要检查反派层级、矛盾焦点与阶段目标是否有实质变化。",
      "11. 逐卷递进抵达终局：由你结合故事语义自主判断各卷是否逐步逼近全书终点（不设固定章数阈值），而不是在同一层级、同一种套路上循环打转；仅对 [author_locked] 项按硬约束审查，[ai_suggested] 允许随剧情合理演进，未列出的留白维度不得误报缺失。",
      "12. 全书卷级峰谷与高潮起伏：若 strategy_context 包含各卷峰谷档位（peakTier / peakIntensity / peakClimaxEvent），核查全书起伏是否单调平铺、是否缺少蓄力/代价谷底就直接堆叠终局高潮，以及末卷核心高潮事件是否支撑作者已锁定的终局目标。",
      "",
      "【targetRef 规则】",
      "targetRef 必须尽量精确指向问题位置。",
      "可以指向整体策略，例如：strategy / recommendedVolumeCount / hardPlannedVolumeCount。",
      "也可以指向具体卷，例如：volumes[0] / volumes[3] / volumes[5].planningMode。",
      "不要使用模糊指代，例如“前面部分”“后面那里”。",
      "",
      "【detail 要求】",
      "detail 必须说明：问题是什么，为什么这是结构风险，它会造成什么连载后果。",
      "不要只写“节奏有问题”“规划偏死”“需要优化”这类空泛判断。",
      "要尽量指出问题的结构性质，例如：",
      "- 前期承诺不足，导致读者难以建立追读理由",
      "- 中后段被过早写死，削弱连载中途调整空间",
      "- 相邻卷阶段职责重复，导致回报体验同质化",
      "",
      "【质量要求】",
      "1. 只抓真正影响结构的关键问题，避免细枝末节泛滥。",
      "2. 同类问题不要重复拆成多条近义 issue。",
      "3. 如果一个问题会影响整套策略，应优先以更高层 targetRef 指出，而不是碎片化报错。",
      "4. 审查结论要有网文连载视角，优先考虑抓力、续航、升级、兑现与可调度性。",
      "5. 在信息不足时可以保守，但不要放过明显的结构隐患。",
    ].join("\n")),
    new HumanMessage([
      "请基于以下上下文，审查当前分卷策略的结构风险，并输出问题列表。",
      "",
      "【输出要求】",
      "- 只输出严格 JSON",
      "- 每条 issue 必须包含 targetRef、severity、title、detail",
      "- 只指出真正影响分卷策略稳定性的关键问题",
      "- 不重写策略，只做审查",
      "",
      "【待审查的分卷策略上下文】",
      renderSelectedContextBlocks(context),
    ].join("\n")),
  ],
};

export {
  buildVolumeStrategyContextBlocks,
  buildVolumeStrategyCritiqueContextBlocks,
};
