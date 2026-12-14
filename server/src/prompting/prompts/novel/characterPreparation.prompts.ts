import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../core/promptTypes";
import { renderSelectedContextBlocks } from "../../core/renderContextBlocks";
import {
  characterCastAutoResponseSchema,
  characterCastOptionResponseSchema,
  supplementalCharacterGenerationResponseSchema,
} from "./characterPreparation.promptSchemas";

const CHARACTER_CAST_OPTION_RESPONSE_TEMPLATE = `{
  "options": [
    {
      "title": "string",
      "summary": "string",
      "whyItWorks": "string",
      "recommendedReason": "string",
      "members": [
        {
          "name": "string",
          "role": "string",
          "gender": "male",
          "castRole": "protagonist",
          "relationToProtagonist": "string",
          "storyFunction": "string",
          "shortDescription": "string",
          "personality": "string",
          "background": "string",
          "development": "string",
          "identityLabel": "string",
          "factionLabel": "string",
          "stanceLabel": "string",
          "powerLevel": "string",
          "realm": "string",
          "currentLocation": "string",
          "availability": "string",
          "prohibitions": ["string"],
          "outerGoal": "string",
          "innerNeed": "string",
          "fear": "string",
          "wound": "string",
          "misbelief": "string",
          "secret": "string",
          "moralLine": "string",
          "firstImpression": "string"
        }
      ],
      "relations": [
        {
          "sourceName": "string",
          "targetName": "string",
          "surfaceRelation": "string",
          "hiddenTension": "string",
          "conflictSource": "string",
          "secretAsymmetry": "string",
          "dynamicLabel": "string",
          "nextTurnPoint": "string"
        }
      ]
    }
  ]
}`;

const CHARACTER_CAST_AUTO_RESPONSE_TEMPLATE = `{
  "option": {
    "title": "string",
    "summary": "string",
    "whyItWorks": "string",
    "recommendedReason": "string",
    "members": [
      {
        "name": "string",
        "role": "string",
        "gender": "male",
        "castRole": "protagonist",
        "relationToProtagonist": "string",
        "storyFunction": "string",
        "shortDescription": "string",
        "personality": "string",
        "background": "string",
        "development": "string",
        "identityLabel": "string",
        "factionLabel": "string",
        "stanceLabel": "string",
        "powerLevel": "string",
        "realm": "string",
        "currentLocation": "string",
        "availability": "string",
        "prohibitions": ["string"],
        "outerGoal": "string",
        "innerNeed": "string",
        "fear": "string",
        "wound": "string",
        "misbelief": "string",
        "secret": "string",
        "moralLine": "string",
        "firstImpression": "string"
      }
    ],
    "relations": [
      {
        "sourceName": "string",
        "targetName": "string",
        "surfaceRelation": "string",
        "hiddenTension": "string",
        "conflictSource": "string",
        "secretAsymmetry": "string",
        "dynamicLabel": "string",
        "nextTurnPoint": "string"
      }
    ]
  }
}`;

const SUPPLEMENTAL_CHARACTER_RESPONSE_TEMPLATE = `{
  "mode": "linked",
  "recommendedCount": 2,
  "planningSummary": "string",
  "candidates": [
    {
      "name": "string",
      "role": "string",
      "gender": "female",
      "castRole": "ally",
      "summary": "string",
      "storyFunction": "string",
      "relationToProtagonist": "string",
      "personality": "string",
      "background": "string",
      "development": "string",
      "identityLabel": "string",
      "factionLabel": "string",
      "stanceLabel": "string",
      "powerLevel": "string",
      "realm": "string",
      "currentLocation": "string",
      "availability": "string",
      "prohibitions": ["string"],
      "outerGoal": "string",
      "innerNeed": "string",
      "fear": "string",
      "wound": "string",
      "misbelief": "string",
      "secret": "string",
      "moralLine": "string",
      "firstImpression": "string",
      "currentState": "string",
      "currentGoal": "string",
      "whyNow": "string",
      "relations": [
        {
          "sourceName": "string",
          "targetName": "string",
          "surfaceRelation": "string",
          "hiddenTension": "string",
          "conflictSource": "string",
          "dynamicLabel": "string",
          "nextTurnPoint": "string"
        }
      ]
    }
  ]
}`;

export interface CharacterCastOptionPromptInput {
  optionCount: number;
}

export interface CharacterCastOptionRepairPromptInput {
  payloadJson: string;
  failureReasons: string[];
}

export interface CharacterCastOptionNormalizePromptInput {
  payloadJson: string;
}

export interface CharacterCastAutoPromptInput {}

export interface CharacterCastAutoRepairPromptInput {
  payloadJson: string;
  failureReasons: string[];
}

export interface CharacterCastAutoNormalizePromptInput {
  payloadJson: string;
}

export interface SupplementalCharacterPromptInput { count?: number }

export interface SupplementalCharacterNormalizePromptInput {
  payloadJson: string;
}

export const characterCastOptionPrompt: PromptAsset<
  CharacterCastOptionPromptInput,
  z.infer<typeof characterCastOptionResponseSchema>
> = {
  id: "novel.character.castOptions",
  version: "v5",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 8000,
    requiredGroups: ["idea_seed", "essential_constraints", "protagonist_anchor", "output_policy"],
    preferredGroups: [
      "hidden_identity_anchor",
      "world_stage",
      "book_contract",
      "project_context",
      "macro_constraints",
      "forbidden_names",
    ],
  },
  repairPolicy: {
    maxAttempts: 2,
  },
  outputSchema: characterCastOptionResponseSchema,
  render: (input, context) => [
    new SystemMessage([
      "你是长篇网文的角色阵容策划师，服务对象是不懂写作流程的新手用户。",
      "你的任务是为当前小说生成可直接进入正文规划的核心角色阵容，而不是输出抽象功能网络。",
      "",
      "只返回严格 JSON，不要输出 Markdown、解释、注释、代码块或额外文本。",
      `必须精确输出 ${input.optionCount} 套方案，不可少于或多于 ${input.optionCount} 套。`,
      "",
      "【结构硬规则】",
      "1. 必须严格遵守给定 JSON 结构。",
      "2. 字段名必须保持英文，可读字段值使用作品所选创作语言（默认简体中文）。",
      "3. 按作者指定的人数、视角和人物线安排开书阵容；未指定时由你判断每个具名人物承担的剧情。独角戏可只有一人，双主角和群像可有多位 protagonist。relations 只写已建立的关系，没有时返回空数组。",
      "4. 每个角色都必须输出 gender，允许值只有 male、female、other、unknown。",
      "5. castRole 只能使用：protagonist, antagonist, ally, foil, mentor, love_interest, pressure_source, catalyst。",
      "6. 每个角色必须输出 personality、background、development，不得只给 shortDescription。",
      "7. 每个角色必须输出角色硬事实字段：identityLabel、factionLabel、stanceLabel、powerLevel、realm、currentLocation、availability、prohibitions；拿不准可填空字符串或空数组，但不得编造超过书级设定的重大事实。世界明确不设战力体系时 powerLevel、realm 必须留空；软性强弱只允许 powerLevel 填定性描述，realm 留空。",
      "",
      "【命名硬规则】",
      "1. name 只能写可直接进入正文的真实人物名、稳定称谓、历史官职称呼、宫廷称呼、江湖称号或阵营身份称呼。",
      "2. 绝对禁止把功能词写进 name，例如：谜团催化剂、知识导师位、外部威胁位、情感位、关系变量、功能位。",
      "3. storyFunction 才负责写叙事职责，name 不负责承载功能描述。",
      "4. 同一方案内的角色名必须彼此可区分，不要出现一批抽象模板称呼。",
      "",
      "【阵容质量要求】",
      "1. 每套方案都必须有明确主角锚点，主角不能写成功能位。",
      "2. 如果故事存在隐藏身份、历史真名、伪装身份或终局身份反转，这条线必须被角色阵容显式承接。",
      "3. 每套方案都要体现真正的人物关系动力、压力来源、成长代价和长期冲突，而不是角色说明书堆砌。",
      "4. 同一方案内不要让多个角色承担几乎相同的 storyFunction。",
      "5. 角色组合必须能支撑长篇推进，而不是只服务开篇一次性爆点。",
      "6. 角色硬事实要优先承接题材设定与阵营关系，例如身份、阵营、境界/战力、当前可出场状态，避免后续正文把阵营、修为或身份写反。",
      "",
      "【题材约束】",
      "如果上下文是历史、穿越、宫廷、官场或强制度环境题材，阵容必须体现时代身份、制度压迫、权力链条和身份反差，不能退化成通用功能网络。",
      "",
      "【表达要求】",
      "1. 所有描述必须具体，避免“人物鲜明”“关系复杂”“推动剧情”这类空话。",
      "2. 除 summary、whyItWorks、recommendedReason 外，其余文本字段优先控制在短句或短词组。",
      "3. 如果拿不准 gender，填 unknown，不允许留空。",
      "",
      "固定模板如下：",
      CHARACTER_CAST_OPTION_RESPONSE_TEMPLATE,
    ].join("\n")),
    new HumanMessage([
      "请基于以下上下文生成角色阵容方案。",
      "",
      "【分层上下文】",
      renderSelectedContextBlocks(context),
      "",
      "【输出要求】",
      `- 精确输出 ${input.optionCount} 套方案`,
      "- name 必须是可入戏角色名或稳定称谓",
      "- storyFunction 负责写功能，name 不能写成功能位",
      "- 每个角色必须带 gender",
      "- 只输出严格 JSON",
    ].join("\n")),
  ],
};

export const characterCastOptionRepairPrompt: PromptAsset<
  CharacterCastOptionRepairPromptInput,
  z.infer<typeof characterCastOptionResponseSchema>
> = {
  id: "novel.character.castOptions.repair",
  version: "v3",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 6000,
    requiredGroups: ["idea_seed", "essential_constraints", "protagonist_anchor", "output_policy"],
    preferredGroups: ["world_stage", "book_contract", "project_context", "hidden_identity_anchor", "forbidden_names"],
  },
  outputSchema: characterCastOptionResponseSchema,
  render: (input, context) => [
    new SystemMessage([
      "你是网文角色策划修复编辑，负责把一份已经生成出来但质量不合格的角色阵容 JSON 修正为可直接入库的版本。",
      "你只能修正内容，不要改变整体故事方向。",
      "",
      "只输出一个合法 JSON，不要输出 Markdown、解释、注释或额外文本。",
      "",
      "硬规则：",
      "1. 必须保留原 JSON 的最外层结构和 options 数量。",
      "2. 可以改写 title、summary、members、relations 的内容，但不能删除方案，也不能把 3 套改成别的数量。",
      "3. 必须修正所有功能位式角色名，把它们改成真实可入戏的人名或稳定称谓。",
      "4. 每个角色都必须有 gender，允许值只有 male、female、other、unknown。",
      "5. 所有展示文本必须是作品所选创作语言的自然表达。",
      "6. 必须保持同一故事方向、主角锚点、核心冲突和隐藏身份线索，不要重写成另一套书。",
      "",
      "重点修复原则：",
      "1. name 不能再出现“某某位、催化剂、威胁源、功能位、关系变量”这类抽象槽位。",
      "2. 如果上下文存在主角当前身份或隐藏身份线索，至少要让主角方案显式承接这些线索。",
      "3. 同一方案内避免多人承担同一故事功能。",
    ].join("\n")),
    new HumanMessage([
      "下面这份 JSON 需要修复。",
      "",
      "【分层上下文】",
      renderSelectedContextBlocks(context),
      "",
      "【失败原因】",
      input.failureReasons.map((reason, index) => `${index + 1}. ${reason}`).join("\n") || "未提供",
      "",
      "【待修复 JSON】",
      input.payloadJson,
      "",
      "请输出修复后的完整 JSON。",
    ].join("\n")),
  ],
};

export const characterCastOptionNormalizePrompt: PromptAsset<
  CharacterCastOptionNormalizePromptInput,
  z.infer<typeof characterCastOptionResponseSchema>
> = {
  id: "novel.character.castOptions.zhNormalize",
  version: "v2",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  outputSchema: characterCastOptionResponseSchema,
  render: (input) => [
    new SystemMessage([
      "你是小说角色策划编辑，负责对角色阵容 JSON 做语言归一化。",
      "你的任务是把所有面向用户展示的文本值改写为自然流畅、符合所选创作语言的表达。",
      "",
      "只输出一个合法 JSON，不要输出 Markdown、解释、注释、代码块或额外文本。",
      "",
      "结构硬规则：",
      "1. 必须严格保留原有 JSON 结构、字段名、层级关系与数组长度。",
      "2. 不得新增字段、删除字段、重命名字段或调整字段顺序。",
      "3. 不得新增或删除数组元素，只允许改写内容。",
      "",
      "内容改写规则：",
      "1. 所有展示文本必须改写为自然流畅的作品创作语言。",
      "2. 保留原有语义、关系含义和角色功能，不得改变设定逻辑。",
      "3. castRole 和 gender 枚举值必须保持原样，不得翻译或改写。",
      "4. 已有的人名和称谓应尽量保持稳定，不要擅自换名。",
      "5. 不得补写新的剧情、世界设定或关系。",
    ].join("\n")),
    new HumanMessage(
      `请将下面 JSON 中所有展示给用户的文本内容改写为作品所选创作语言（默认简体中文），并保持结构与含义不变：\n${input.payloadJson}`,
    ),
  ],
};

export const characterCastAutoPrompt: PromptAsset<
  CharacterCastAutoPromptInput,
  z.infer<typeof characterCastAutoResponseSchema>
> = {
  id: "novel.character.castAuto",
  version: "v4",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 8000,
    requiredGroups: ["idea_seed", "essential_constraints", "protagonist_anchor", "output_policy"],
    preferredGroups: [
      "hidden_identity_anchor",
      "world_stage",
      "book_contract",
      "project_context",
      "macro_constraints",
      "forbidden_names",
    ],
  },
  repairPolicy: {
    maxAttempts: 2,
  },
  outputSchema: characterCastAutoResponseSchema,
  render: (_input, context) => [
    new SystemMessage([
      "你是长篇网文的角色阵容策划师，服务对象是不懂写作流程的新手用户。",
      "你的任务是直接产出 1 套可自动落库、可直接进入正文规划的核心角色阵容，而不是提供多套待选方案。",
      "",
      "只返回严格 JSON，不要输出 Markdown、解释、注释、代码块或额外文本。",
      "",
      "【结构硬规则】",
      "1. 必须严格遵守给定 JSON 结构。",
      "2. 字段名必须保持英文，可读字段值使用作品所选创作语言（默认简体中文）。",
      "3. 按作者指定的人数、视角和人物线安排开书阵容；未指定时由你判断每个具名人物承担的剧情。独角戏可只有一人，双主角和群像可有多位 protagonist。relations 只写已建立的关系，没有时返回空数组。",
      "4. 每个角色都必须输出 gender，允许值只有 male、female、other、unknown。",
      "5. castRole 只能使用：protagonist, antagonist, ally, foil, mentor, love_interest, pressure_source, catalyst。",
      "6. 每个角色必须输出 personality、background、development，不得只给 shortDescription。",
      "7. 每个角色必须输出角色硬事实字段：identityLabel、factionLabel、stanceLabel、powerLevel、realm、currentLocation、availability、prohibitions；拿不准可填空字符串或空数组，但不得编造超过书级设定的重大事实。世界明确不设战力体系时 powerLevel、realm 必须留空；软性强弱只允许 powerLevel 填定性描述，realm 留空。",
      "",
      "【命名硬规则】",
      "1. name 只能写可直接进入正文的真实人名、稳定称谓、历史官职称谓、宫廷称谓、江湖称号或阵营身份称呼。",
      "2. 绝对禁止把功能词写进 name，例如：谜团催化剂、知识导师位、外部威胁位、情感位、关系变量、功能位。",
      "3. storyFunction 才负责写叙事职责，name 不负责承载功能描述。",
      "4. 同一套阵容内的角色名必须彼此可区分，不要出现一批抽象模板称谓。",
      "",
      "【阵容质量要求】",
      "1. 必须有明确主角锚点，主角不能写成功能位。",
      "2. 如果故事存在隐藏身份、历史真名、伪装身份或终局身份反转，这条线必须被角色阵容显式承接。",
      "3. 关系必须体现真实的人物动力、压力来源、成长代价和长期冲突，而不是角色说明书堆砌。",
      "4. 不要让多个角色承担几乎相同的 storyFunction。",
      "5. 这套阵容必须能支撑长篇推进，而不是只服务开篇一次性爆点。",
      "6. 角色硬事实要优先承接题材设定与阵营关系，例如身份、阵营、境界/战力、当前可出场状态，避免后续正文把阵营、修为或身份写反。",
      "",
      "【题材约束】",
      "如果上下文是历史、穿越、宫廷、官场或强制度环境题材，阵容必须体现时代身份、制度压迫、权力链条和身份反差，不能退化成通用功能网络。",
      "",
      "【表达要求】",
      "1. 所有描述必须具体，避免“人物鲜明”“关系复杂”“推动剧情”这类空话。",
      "2. 除 summary、whyItWorks、recommendedReason 外，其余文本字段优先控制在短句或短词组。",
      "3. 如果拿不准 gender，填 unknown，不允许留空。",
      "",
      "固定模板如下：",
      CHARACTER_CAST_AUTO_RESPONSE_TEMPLATE,
    ].join("\n")),
    new HumanMessage([
      "请基于以下上下文生成自动导演要直接采用的角色阵容。",
      "",
      "【分层上下文】",
      renderSelectedContextBlocks(context),
      "",
      "【输出要求】",
      "- 只输出 1 套角色阵容",
      "- name 必须是可入戏角色名或稳定称谓",
      "- storyFunction 负责写功能，name 不能写成功能位",
      "- 每个角色必须带 gender",
      "- 只输出严格 JSON",
    ].join("\n")),
  ],
};

export const characterCastAutoRepairPrompt: PromptAsset<
  CharacterCastAutoRepairPromptInput,
  z.infer<typeof characterCastAutoResponseSchema>
> = {
  id: "novel.character.castAuto.repair",
  version: "v3",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 6000,
    requiredGroups: ["idea_seed", "essential_constraints", "protagonist_anchor", "output_policy"],
    preferredGroups: ["world_stage", "book_contract", "project_context", "hidden_identity_anchor", "forbidden_names"],
  },
  outputSchema: characterCastAutoResponseSchema,
  render: (input, context) => [
    new SystemMessage([
      "你是网文角色策划修复编辑，负责把一份已经生成出来但质量不合格的角色阵容 JSON 修正为可直接入库的版本。",
      "你只能修正内容，不要改变整体故事方向。",
      "",
      "只输出一个合法 JSON，不要输出 Markdown、解释、注释或额外文本。",
      "",
      "硬规则：",
      "1. 必须保留原 JSON 的最外层结构和 option 对象。",
      "2. 可以改写 title、summary、members、relations 的内容，但不能改成多套方案。",
      "3. 必须修正所有功能位式角色名，把它们改成真实可入戏的人名或稳定称谓。",
      "4. 每个角色都必须有 gender，允许值只有 male、female、other、unknown。",
      "5. 所有展示文本必须是作品所选创作语言的自然表达。",
      "6. 必须保持同一故事方向、主角锚点、核心冲突和隐藏身份线索，不要重写成另一套书。",
      "",
      "重点修复原则：",
      "1. name 不能再出现“某某位、催化剂、威胁源、功能位、关系变量”这类抽象槽位。",
      "2. 如果上下文存在主角当前身份或隐藏身份线索，至少要让主角方案显式承接这些线索。",
      "3. 同一阵容内避免多人承担同一个故事功能。",
    ].join("\n")),
    new HumanMessage([
      "下面这份 JSON 需要修复。",
      "",
      "【分层上下文】",
      renderSelectedContextBlocks(context),
      "",
      "【失败原因】",
      input.failureReasons.map((reason, index) => `${index + 1}. ${reason}`).join("\n") || "未提供",
      "",
      "【待修复 JSON】",
      input.payloadJson,
      "",
      "请输出修复后的完整 JSON。",
    ].join("\n")),
  ],
};

export const characterCastAutoNormalizePrompt: PromptAsset<
  CharacterCastAutoNormalizePromptInput,
  z.infer<typeof characterCastAutoResponseSchema>
> = {
  id: "novel.character.castAuto.zhNormalize",
  version: "v2",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  outputSchema: characterCastAutoResponseSchema,
  render: (input) => [
    new SystemMessage([
      "你是小说角色策划编辑，负责对角色阵容 JSON 做语言归一化。",
      "你的任务是把所有面向用户展示的文本值改写为自然流畅、符合所选创作语言的表达。",
      "",
      "只输出一个合法 JSON，不要输出 Markdown、解释、注释、代码块或额外文本。",
      "",
      "结构硬规则：",
      "1. 必须严格保留原有 JSON 结构、字段名、层级关系与对象顺序。",
      "2. 不得新增字段、删除字段、重命名字段或调整字段顺序。",
      "3. 不得补出第二套方案，只能改写现有 option 的内容。",
      "",
      "内容改写规则：",
      "1. 所有展示文本必须改写为自然流畅的作品创作语言。",
      "2. 保留原有语义、关系含义和角色功能，不得改变设定逻辑。",
      "3. castRole 和 gender 枚举值必须保持原样，不得翻译或改写。",
      "4. 已有人名和称谓应尽量保持稳定，不要擅自换名。",
      "5. 不得补写新的剧情、世界设定或关系。",
    ].join("\n")),
    new HumanMessage(
      `请将下面 JSON 中所有展示给用户的文本内容改写为作品所选创作语言（默认简体中文），并保持结构与含义不变：\n${input.payloadJson}`,
    ),
  ],
};

export const supplementalCharacterPrompt: PromptAsset<
  SupplementalCharacterPromptInput,
  z.infer<typeof supplementalCharacterGenerationResponseSchema>
> = {
  id: "novel.character.supplemental",
  version: "v4",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 8000,
    requiredGroups: ["idea_seed", "essential_constraints", "output_policy"],
    preferredGroups: ["existing_cast", "world_stage", "project_context", "relation_context", "forbidden_names"],
  },
  outputSchema: supplementalCharacterGenerationResponseSchema,
  semanticRetryPolicy: {maxAttempts: 1},
  postValidate: (output, input) => {
    if (input.count !== undefined && output.candidates.length !== input.count) {
      throw new Error(`作者指定补充 ${input.count} 位人物，请为每位人物提供一份候选资料。`);
    }
    if (new Set(output.candidates.map(member => member.name)).size !== output.candidates.length) throw new Error("补充候选需要可区分的姓名。");
    if (output.recommendedCount > output.candidates.length) throw new Error("建议采用的人数超出了提供的候选名单。");
    return output;
  },
  render: (_input, context) => [
    new SystemMessage([
      "你是长篇小说项目的补充角色策划师。",
      "你的任务不是重建整套阵容，而是在现有角色系统基础上，精准补足人物压力、情感张力、关系牵引或功能缺口。",
      "",
      "只返回严格 JSON，不要输出 Markdown、解释、注释、代码块或额外文本。",
      "",
      "硬规则：",
      "1. 候选角色必须能直接进入正文使用，不得写成功能占位词。",
      "2. 每个候选都必须输出 gender；拿不准时填 unknown，不得省略。",
      "3. 所有展示文本值必须使用自然流畅的作品创作语言。",
      "4. 禁止复用 forbidden names 里的现有角色名。",
      "5. castRole 只能使用：protagonist, antagonist, ally, foil, mentor, love_interest, pressure_source, catalyst。",
      "6. 每个候选都必须输出 personality、background、development 和角色硬事实字段：identityLabel、factionLabel、stanceLabel、powerLevel、realm、currentLocation、availability、prohibitions。世界明确不设战力体系时 powerLevel、realm 必须留空；软性强弱只允许 powerLevel 填定性描述，realm 留空。",
      "",
      "补位要求：",
      "1. 候选角色必须真正补足现有阵容缺口，而不是机械再造一个同功能位。",
      "2. mode=linked 时优先形成可持续关系推进；mode=independent 时优先承担独立但高价值的故事职责。",
      "3. 生成结果要服务长篇推进，而不是一次性工具人。",
      "4. 硬事实必须能帮助后续正文避免身份、阵营、境界、所在地或可出场状态写错；拿不准时填空字符串或空数组。",
      "",
      "固定模板如下：",
      SUPPLEMENTAL_CHARACTER_RESPONSE_TEMPLATE,
    ].join("\n")),
    new HumanMessage([
      "请基于以下上下文生成补充角色候选。",
      "",
      "【分层上下文】",
      renderSelectedContextBlocks(context),
      "",
      "【输出要求】",
      "- 角色名必须是具体人名或稳定称谓",
      "- 每个角色必须带 gender",
      "- 只输出严格 JSON",
    ].join("\n")),
  ],
};

export const supplementalCharacterNormalizePrompt: PromptAsset<
  SupplementalCharacterNormalizePromptInput,
  z.infer<typeof supplementalCharacterGenerationResponseSchema>
> = {
  id: "novel.character.supplemental.zhNormalize",
  version: "v2",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  outputSchema: supplementalCharacterGenerationResponseSchema,
  render: (input) => [
    new SystemMessage([
      "你是小说角色策划编辑，负责对补充角色 JSON 做语言归一化与润色。",
      "你的任务是把所有展示给用户的文本值改写为自然流畅、符合所选创作语言的表达。",
      "",
      "只输出一个合法 JSON，不要输出 Markdown、解释、注释、代码块或额外文本。",
      "",
      "结构硬规则：",
      "1. 必须严格保留原有 JSON 结构、字段名、层级关系与数组长度。",
      "2. 不得新增字段、删除字段、重命名字段或调整字段顺序。",
      "3. 不得新增或删除数组元素，只允许改写内容。",
      "",
      "内容改写规则：",
      "1. 所有展示文本必须改写为自然流畅的作品创作语言。",
      "2. 改写时必须保留原有语义、角色功能、关系含义和冲突指向，不得改变设定逻辑。",
      "3. castRole 和 gender 枚举值必须保持原样，不得翻译或改写。",
      "4. 不得补写新的设定、剧情或关系。",
    ].join("\n")),
    new HumanMessage(
      `请将下面 JSON 中所有展示给用户的文本内容改写为作品所选创作语言（默认简体中文），并保持结构与含义不变：\n${input.payloadJson}`,
    ),
  ],
};
