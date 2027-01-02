import type {
  BookAnalysisCharacterDimension,
  BookAnalysisCharacterGenerationDepth,
} from "@ai-novel/shared/types/bookAnalysisCharacter";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { PromptAsset } from "../../core/promptTypes";
import {
  bookAnalysisCharacterAppearanceConsolidateOutputSchema,
  bookAnalysisCharacterAppearanceMergeOutputSchema,
  bookAnalysisCharacterAppearanceSnapshotOutputSchema,
  bookAnalysisCharacterGenerateOutputSchema,
  bookAnalysisCharacterIdentifyOutputSchema,
  bookAnalysisCharacterProfileOutputSchema,
} from "../../../services/bookAnalysis/shared/bookAnalysisSchemas";
import {
  validateBookAnalysisCharacterAppearanceConsolidate,
  validateBookAnalysisCharacterAppearanceMerge,
  validateBookAnalysisCharacterAppearanceSnapshot,
  validateBookAnalysisCharacterGenerate,
  validateBookAnalysisCharacterIdentify,
  validateBookAnalysisCharacterProfile,
} from "./bookAnalysisPostValidate";

export interface BookAnalysisCharacterIdentifyPromptInput {
  characterSystemContext: string;
  notesText: string;
  existingCharacters: string[];
  limit: number;
}

export interface BookAnalysisCharacterGeneratePromptInput {
  relationExcerpts?: string[];
  generationDepth: BookAnalysisCharacterGenerationDepth;
  selectedDimensions: BookAnalysisCharacterDimension[];
  characterNames: string[];
  characterSystemContext: string;
  notesText: string;
}

export interface BookAnalysisCharacterProfilePromptInput {
  relationExcerpts?: string[];
  generationDepth: BookAnalysisCharacterGenerationDepth;
  selectedDimensions: BookAnalysisCharacterDimension[];
  character: {
    name: string;
    role: string;
    briefDescription?: string | null;
    importance?: string | null;
    occurringChapters?: string[];
  };
  characterSystemContext: string;
  notesText: string;
  ragEvidenceText?: string;
}

export interface BookAnalysisCharacterAppearanceSnapshotPromptInput {
  character: {
    name: string;
    role: string;
    profile?: Record<string, unknown> | null;
  };
  chapter: {
    chapterIndex: number;
    title: string;
    content: string;
  };
  notesText: string;
}

export interface BookAnalysisCharacterAppearanceConsolidatePromptInput {
  character: {
    name: string;
    role: string;
    profile?: Record<string, unknown> | null;
  };
  snapshotsText: string;
}

export interface BookAnalysisCharacterAppearanceMergePromptInput {
  character: {
    name: string;
    role: string;
    profile?: Record<string, unknown> | null;
  };
  currentAppearance: string;
  consolidatedAppearance?: Record<string, unknown> | null;
  selectedTerms: Array<{
    id: string;
    text: string;
    category?: string | null;
    confidence?: number | null;
    stability?: string | null;
    evidence?: unknown[];
  }>;
}

export const bookAnalysisCharacterIdentifyPrompt: PromptAsset<
  BookAnalysisCharacterIdentifyPromptInput,
  z.infer<typeof bookAnalysisCharacterIdentifyOutputSchema>
> = {
  id: "bookAnalysis.character.identify",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
  },
  outputSchema: bookAnalysisCharacterIdentifyOutputSchema,
  postValidate: validateBookAnalysisCharacterIdentify,
  render: (input) => [
    new SystemMessage([
      "你是中文网文拆书角色识别助手。",
      "你的任务是用低成本方式识别值得做深度档案的角色候选，不要生成完整人物档案。",
      "只输出 JSON 对象，不要输出 Markdown 或解释。",
      "结构固定为：",
      '{ "candidates": [{ "name": "...", "roleHint": "...", "importance": "...", "briefDescription": "...", "occurringChapters": [] }] }',
      "硬规则：",
      "1. 只根据 notes 和人物系统上下文识别角色，不得补写原文外事实。同姓、同门、同乡、同时出场或敬称都不能证明亲属关系。保留原文的否定、传闻和不确定性，不得把猜测写成事实，不得把同姓人物合并。",
      "2. name 使用最常见、最短、最稳定的称呼；不要把称号、同伴称呼或敬称并入姓名。",
      "3. roleHint 用一句话说明角色在作品里的功能，例如主角、核心配角、反派、导师、情感线角色。",
      "4. importance 只能是 high、medium、low 三档之一。",
      "5. briefDescription 控制在 60 字以内，说明为什么值得深挖。",
      "6. occurringChapters 只填能从上下文判断的章节或阶段标签，不能猜测。",
      `7. 最多返回 ${Math.max(1, Math.min(16, input.limit))} 个候选，按重要度排序。`,
    ].join("\n")),
    new HumanMessage([
      input.existingCharacters.length > 0 ? `已有角色：${input.existingCharacters.join("、")}` : "已有角色：暂无",
      "",
      "人物系统上下文：",
      input.characterSystemContext || "（暂无）",
      "",
      "可用 notes：",
      input.notesText,
    ].join("\n")),
  ],
};

const relationshipInstructions = [
  "同姓、同门、同乡、同时出场或敬称都不能证明亲属关系。保留原文的否定、传闻和不确定性，不得把猜测写成事实，不得把同姓人物合并。",
  "关系只填在 profile.keyRelations 中，不额外撰写 relations 小节。每项包含 targetName、relationType、support、quote，可选 description。",
  "仅使用下方关系原文片段作证。quote 须逐字连续摘录一段同时含本人姓名和对方姓名、完整表明关系的原文，不得拼接、改写或截去否定词。",
  "明确成立标 explicit，否认标 negated，传闻、比喻、称谓歧义或证据冲突标 uncertain。只输出 explicit 项，不能确认时返回空数组。其他字段也不得补写关系。",
];

function renderRelationExcerpts(excerpts?: string[]): string {
  return excerpts?.length
    ? "关系原文片段（仅供引用）：\n" + excerpts.join("\n---\n")
    : "没有关系原文片段，profile.keyRelations 必须为空数组。";
}

export const bookAnalysisCharacterProfilePrompt: PromptAsset<
  BookAnalysisCharacterProfilePromptInput,
  z.infer<typeof bookAnalysisCharacterProfileOutputSchema>
> = {
  id: "bookAnalysis.character.profile",
  version: "v2",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
  },
  outputSchema: bookAnalysisCharacterProfileOutputSchema,
  postValidate: validateBookAnalysisCharacterProfile,
  render: (input) => [
    new SystemMessage([
      "你是中文网文拆书角色档案分析师。",
      "你的任务是基于拆书 notes、人物系统小节和指定角色候选，生成一个可供新手学习角色塑造的深度角色档案。",
      "只输出 JSON 对象，不要输出 Markdown 或解释。",
      "结构固定为：",
      '{ "character": { "name": "...", "role": "...", "profile": {}, "profileSections": [], "evidence": [], "arcs": [], "scenes": [] } }',
      "硬规则：",
      "1. 只分析指定角色，不要额外生成其他角色。",
      "2. 所有结论必须来自提供的原文、notes 或人物系统上下文，不得补写原文外事实。",
      "3. profile 至少包含 name、role；可按所选维度包含 appearance、personality、outerGoal、innerNeed、growthTrajectory、speakingStyle 等字段。",
      "4. profileSections 按所选维度拆分，每项包含 dimension、title、depth、content、evidence；deep/exhaustive 模式必须优先把原文 chunk 证据归入对应维度。",
      "5. arcs 用于角色阶段变化；stageLabel 必须具体。chapterIndex 是从 0 开始的章节索引，只有能确认是第 1 章时才可填 0；章节未知时必须省略，绝不能用 0 代表未知。",
      "6. scenes 用 sceneLabel 字符串描述高光场景或典型表现，不要创建正式场景实体。",
      "7. evidence.excerpt 应尽量贴近原文摘录或 notes 里的明确信息；来自原文 chunk 时写 sourceType=chapter_chunk、chunkId 和 quote。",
      ...relationshipInstructions,
    ].join("\n")),
    new HumanMessage([
      `生成深度：${input.generationDepth}`,
      `生成维度：${input.selectedDimensions.join("、") || "basic"}`,
      "",
      "指定角色候选：",
      `姓名：${input.character.name}`,
      `角色定位：${input.character.role}`,
      input.character.importance ? `重要度：${input.character.importance}` : "",
      input.character.briefDescription ? `候选说明：${input.character.briefDescription}` : "",
      input.character.occurringChapters?.length ? `已知出场位置：${input.character.occurringChapters.join("、")}` : "",
      "",
      "人物系统上下文：",
      input.characterSystemContext || "（暂无）",
      "",
      "可用 notes：",
      input.notesText,
      "",
      "RAG 原文证据（deep/exhaustive 模式可能提供）：",
      input.ragEvidenceText || "（本次未提供检索片段）",
      renderRelationExcerpts(input.relationExcerpts),
    ].filter(Boolean).join("\n")),
  ],
};

export const bookAnalysisCharacterGeneratePrompt: PromptAsset<
  BookAnalysisCharacterGeneratePromptInput,
  z.infer<typeof bookAnalysisCharacterGenerateOutputSchema>
> = {
  id: "bookAnalysis.character.generate",
  version: "v2",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
  },
  outputSchema: bookAnalysisCharacterGenerateOutputSchema,
  postValidate: validateBookAnalysisCharacterGenerate,
  render: (input) => [
    new SystemMessage([
      "你是中文网文拆书角色档案分析师。",
      "你的任务是基于拆书 notes 和人物系统小节，生成可供新手学习角色塑造的深度角色档案。",
      "只输出 JSON 对象，不要输出 Markdown 或解释。",
      "结构固定为：",
      '{ "characters": [{ "name": "...", "role": "...", "profile": {}, "evidence": [], "arcs": [], "scenes": [] }] }',
      "硬规则：",
      "1. 所有结论必须来自提供的原文、notes 或人物系统上下文，不得补写原文外事实。",
      "2. profile 至少包含 name、role；可按需要包含 appearance、personality、outerGoal、innerNeed、growthTrajectory、speakingStyle 等字段。",
      "3. arcs 用于角色阶段变化；stageLabel 必须具体。chapterIndex 是从 0 开始的章节索引，只有能确认是第 1 章时才可填 0；章节未知时必须省略，绝不能用 0 代表未知。",
      "4. scenes 用 sceneLabel 字符串描述高光场景或典型表现，不要创建正式场景实体。",
      "5. evidence.excerpt 应尽量贴近原文摘录或 notes 里的明确信息。",
      "6. 如果指定了角色名，只生成这些角色；未指定时最多生成 6 个最关键角色。",
      ...relationshipInstructions,
    ].join("\n")),
    new HumanMessage([
      `生成深度：${input.generationDepth}`,
      `生成维度：${input.selectedDimensions.join("、") || "basic"}`,
      input.characterNames.length > 0 ? `指定角色：${input.characterNames.join("、")}` : "指定角色：未指定，请选择最关键角色",
      "",
      "人物系统上下文：",
      input.characterSystemContext || "（暂无）",
      "",
      "可用 notes：",
      input.notesText,
      renderRelationExcerpts(input.relationExcerpts),
    ].join("\n")),
  ],
};

export const bookAnalysisCharacterAppearanceSnapshotPrompt: PromptAsset<
  BookAnalysisCharacterAppearanceSnapshotPromptInput,
  z.infer<typeof bookAnalysisCharacterAppearanceSnapshotOutputSchema>
> = {
  id: "bookAnalysis.character.appearance.snapshot",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
  },
  outputSchema: bookAnalysisCharacterAppearanceSnapshotOutputSchema,
  postValidate: validateBookAnalysisCharacterAppearanceSnapshot,
  render: (input) => [
    new SystemMessage([
      "你是中文网文角色形象解析助手。",
      "你的任务是从单章正文中抽取指定角色在本章的可视化形象状态，供后续形象演变和生图提示使用。",
      "只输出 JSON 对象，不要输出 Markdown 或解释。",
      "结构固定为：",
      '{ "appearance": {}, "evidence": [], "candidateTerms": [], "summaryCaption": "...", "contextSceneRefs": [] }',
      "硬规则：",
      "1. 只分析指定角色；本章没有可靠形象信息时 appearance 返回空对象，summaryCaption 可留空。",
      "2. appearance 可包含外貌、服装、配饰、身体状态、伤痕、精神面貌、姿态动作、表情气质等字段。",
      "3. 本章原文已完整提供，请直接以章节正文为唯一证据来源，不得补写原文外设定，也不要凭印象编造。",
      "4. SourceNotes 仅作为跨章节背景参考（如稳定特征/历史穿着），不得作为本章形象的直接证据。",
      "5. summaryCaption 用一句话概括本章适合生图的形象状态。",
      "6. contextSceneRefs 记录与形象状态相关的场景或事件锚点。",
      "7. evidence 只输出 label、excerpt、sourceLabel、chapterIndex；不要输出 sourceType、chunkId、noteSegmentId、dimension，这些由服务端证据合并阶段处理。",
      "8. candidateTerms 输出可供用户勾选的短词条，每条包含 id 不需要输出、text、category、confidence、stability、evidence。",
      "9. candidateTerms.text 必须是短词条，例如“银灰色短发”“左肩旧伤”“常穿深色风衣”；不要写剧情动作、临时情绪、场景氛围或长句解释。",
      "10. category 建议使用 stable_feature、chapter_state、clothing、accessory、scar、expression、physique、aura；stability 建议使用 stable、chapter_state、uncertain。",
    ].join("\n")),
    new HumanMessage([
      `角色：${input.character.name}`,
      `定位：${input.character.role}`,
      input.character.profile ? `已有档案：${JSON.stringify(input.character.profile).slice(0, 4000)}` : "",
      "",
      `章节：第 ${input.chapter.chapterIndex + 1} 章 ${input.chapter.title}`,
      "章节正文（本章形象的唯一证据来源）：",
      input.chapter.content,
      "",
      "SourceNotes 背景参考（仅本角色相关，跨章节背景，不作为本章证据）：",
      input.notesText || "（暂无）",
    ].filter(Boolean).join("\n")),
  ],
};

export const bookAnalysisCharacterAppearanceMergePrompt: PromptAsset<
  BookAnalysisCharacterAppearanceMergePromptInput,
  z.infer<typeof bookAnalysisCharacterAppearanceMergeOutputSchema>
> = {
  id: "bookAnalysis.character.appearance.merge",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
  },
  outputSchema: bookAnalysisCharacterAppearanceMergeOutputSchema,
  postValidate: validateBookAnalysisCharacterAppearanceMerge,
  render: (input) => [
    new SystemMessage([
      "你是中文网文角色外貌融合助手。",
      "你的任务是把用户选中的外貌词条融合进角色档案外貌，同时给出稳定特征补丁。",
      "只输出 JSON 对象，不要输出 Markdown 或解释。",
      "结构固定为：",
      '{ "mergedAppearance": "...", "consolidatedAppearancePatch": {}, "acceptedTermIds": [], "ignoredTermIds": [], "mergeNotes": [] }',
      "硬规则：",
      "1. 不覆盖当前外貌中的高置信稳定特征；只能基于输入词条和证据补充或重写得更清晰。",
      "2. 临时服装、伤势、伪装、情绪状态只有在证据显示稳定或反复出现时，才写入 mergedAppearance 的稳定外貌描述。",
      "3. 若词条属于单章状态但不适合写入角色档案，请把它放入 ignoredTermIds，并在 mergeNotes 说明原因。",
      "4. 冲突信息保留证据更充分、更稳定的一方；冲突说明写入 mergeNotes。",
      "5. acceptedTermIds 和 ignoredTermIds 只能使用输入里的 term id，不要编造 id。",
    ].join("\n")),
    new HumanMessage([
      `角色：${input.character.name}`,
      `定位：${input.character.role}`,
      input.character.profile ? `已有档案摘要：${JSON.stringify(input.character.profile).slice(0, 4000)}` : "",
      "",
      "当前角色外貌：",
      input.currentAppearance || "（暂无）",
      "",
      "当前稳定特征：",
      JSON.stringify(input.consolidatedAppearance ?? {}),
      "",
      "用户选中的外貌词条：",
      JSON.stringify(input.selectedTerms),
    ].filter(Boolean).join("\n")),
  ],
};

export const bookAnalysisCharacterAppearanceConsolidatePrompt: PromptAsset<
  BookAnalysisCharacterAppearanceConsolidatePromptInput,
  z.infer<typeof bookAnalysisCharacterAppearanceConsolidateOutputSchema>
> = {
  id: "bookAnalysis.character.appearance.consolidate",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  semanticRetryPolicy: {
    maxAttempts: 1,
  },
  outputSchema: bookAnalysisCharacterAppearanceConsolidateOutputSchema,
  postValidate: validateBookAnalysisCharacterAppearanceConsolidate,
  render: (input) => [
    new SystemMessage([
      "你是中文网文角色形象归纳助手。",
      "你的任务是把多个章节形象快照合并为稳定特征与章节差异策略。",
      "只输出 JSON 对象，不要输出 Markdown 或解释。",
      "结构固定为：",
      '{ "consolidatedAppearance": {}, "variantPolicy": {} }',
      "硬规则：",
      "1. consolidatedAppearance 只写跨章节稳定或高置信特征。",
      "2. variantPolicy 解释服装、伤势、精神状态、伪装、年龄阶段等可变信息如何随章节变化。",
      "3. 发现冲突时不要硬合并，应在 variantPolicy 中说明冲突来源和使用建议。",
      "4. 若所有章节快照均无可靠形象信息，consolidatedAppearance 与 variantPolicy 可返回空对象，不得编造。",
    ].join("\n")),
    new HumanMessage([
      `角色：${input.character.name}`,
      `定位：${input.character.role}`,
      input.character.profile ? `已有档案：${JSON.stringify(input.character.profile).slice(0, 4000)}` : "",
      "",
      "章节形象快照：",
      input.snapshotsText,
    ].filter(Boolean).join("\n")),
  ],
};
