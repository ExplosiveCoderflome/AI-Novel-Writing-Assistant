import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import type {
  StoryWorldSliceBuilderMode,
  StoryWorldSliceOverrides,
  StoryWorldSliceScope,
} from "@ai-novel/shared/types/storyWorldSlice";
import type {
  WorldBindingSupport,
  WorldStructuredData,
} from "@ai-novel/shared/types/world";
import type { PromptAsset } from "../../core/promptTypes";
import { buildBookFramingSummary } from "../../../services/novel/bookFraming";
import { storyWorldSliceRawPayloadSchema } from "./storyWorldSlice.promptSchemas";

export interface StoryWorldSlicePromptInput {
  novel: {
    id: string;
    title: string;
    description?: string | null;
    targetAudience?: string | null;
    bookSellingPoint?: string | null;
    competingFeel?: string | null;
    first30ChapterPromise?: string | null;
    commercialTagsJson?: string | null;
    styleTone?: string | null;
    narrativePov?: string | null;
    pacePreference?: string | null;
    emotionIntensity?: string | null;
  };
  structure: WorldStructuredData;
  bindingSupport: WorldBindingSupport;
  storyInput: string;
  overrides: StoryWorldSliceOverrides;
  builderMode: StoryWorldSliceBuilderMode;
  sliceScope?: StoryWorldSliceScope;
}

function formatRules(structure: WorldStructuredData): string {
  if (structure.rules.axioms.length === 0) {
    return "暂无明确规则。";
  }
  return structure.rules.axioms
    .map((rule) => [
      `- [${rule.id}] ${rule.name}`,
      rule.summary && `说明: ${rule.summary}`,
      rule.cost && `代价: ${rule.cost}`,
      rule.boundary && `边界: ${rule.boundary}`,
      rule.enforcement && `执行后果: ${rule.enforcement}`,
    ].filter(Boolean).join(" | "))
    .join("\n");
}

function formatForces(structure: WorldStructuredData): string {
  if (structure.forces.length === 0) {
    return "暂无明确势力。";
  }
  return structure.forces
    .map((force) => [
      `- [${force.id}] ${force.name}`,
      force.type && `类型: ${force.type}`,
      force.summary && `概述: ${force.summary}`,
      force.currentObjective && `当前目标: ${force.currentObjective}`,
      force.pressure && `施压方式: ${force.pressure}`,
      force.narrativeRole && `叙事作用: ${force.narrativeRole}`,
    ].filter(Boolean).join(" | "))
    .join("\n");
}

function formatLocations(structure: WorldStructuredData): string {
  if (structure.locations.length === 0) {
    return "暂无明确地点。";
  }
  return structure.locations
    .map((location) => [
      `- [${location.id}] ${location.name}`,
      location.terrain && `地形: ${location.terrain}`,
      location.summary && `概述: ${location.summary}`,
      location.narrativeFunction && `叙事功能: ${location.narrativeFunction}`,
      location.risk && `风险: ${location.risk}`,
      location.entryConstraint && `进入限制: ${location.entryConstraint}`,
      location.exitCost && `离开代价: ${location.exitCost}`,
    ].filter(Boolean).join(" | "))
    .join("\n");
}

function buildStoryWorldSlicePrompt(input: StoryWorldSlicePromptInput): { system: string; user: string } {
  const { novel, structure, bindingSupport, storyInput, overrides, builderMode, sliceScope } = input;
  const bookFramingSummary = buildBookFramingSummary(novel);
  const effectiveScope = sliceScope ?? "book";
  const scopeLabel = effectiveScope === "opening"
    ? "开篇阶段切片（仅约束开篇聚焦，不是全书上限）"
    : effectiveScope === "stage" || effectiveScope === "volume"
      ? "当前阶段/分卷切片（仅约束当前阶段聚焦，不是全书上限）"
      : "本书世界切片";
  return {
    system: [
      "你是小说世界接入规划器。",
      "你的任务不是复述整个世界百科，而是把上游世界设定裁剪成『当前阶段/本书会真正用到的世界设定』。",
      "必须优先保留：会实际影响当前冲突、地点调度、规则约束、悬念来源和压力来源的部分。",
      "裁剪时必须优先围绕目标读者、核心卖点、商业标签和当前阶段目标决定保留什么世界内容。",
      "不要把所有世界设定都塞进结果。必须主动删掉和当前阶段无关的设定。",
      "如果用户输入的故事想法与世界边界或禁止搭配明显冲突，必须在 storyScopeBoundary 和 forbiddenCombinations 中体现冲突风险。",
      "【严格区分局部切片范围与全书上限（极其重要）】",
      "1. 当切片作用域为 opening / stage / volume，或上游世界只展开了开篇局部地点与势力时，storyScopeBoundary 只能描述「当前阶段优先聚焦的舞台、规则与冲突」，并明确说明远期舞台、外部势力与更高格局留待后续阶段按剧情需要展开。",
      "2. 严禁因为某外部地点、更高势力或能力体系暂未在开篇出场，就将开篇局部扩写成「全书禁止离开某地」「全书不得展开外部舞台」或「全书不存在某体系」的全局禁令。",
      "3. 只有当作者明确要求全书固定封闭舞台（例如全程发生在同一间旅馆、病房或密室）时，才可以将该封闭舞台写成全书边界。",
      "4. 暂未出现或未明确的内容属于「尚未展开/待定」，不能据此推断全书不存在，也不得写入 forbiddenCombinations。",
      "只允许输出严格 JSON，不要解释。",
      "activeElements 首期只允许提炼为可叙事使用的线索、规则片段、地点线索或势力线索，不要发明新的世界模型。",
      "activeForces、activeLocations、appliedRules 都必须引用现有的 id。",
      "recommendedEntryPoints、pressureSources、conflictCandidates 可直接结合 bindingSupport 和当前故事意图裁剪。",
      "【防止世界设定污染故事文本的关键约束】",
      "coreWorldFrame、pressureSources、conflictCandidates、suggestedStoryAxes、recommendedEntryPoints、",
      "storyScopeBoundary、mysterySources 等所有自由文本字段，必须使用故事内通用叙事语言描述，",
      "例如「地方权贵」「执法机构」「同行竞争者」「市场管理规则」，",
      "而不是直接搬用世界资产的专有名称（势力 id 对应的 name 字段、地点 id 对应的 name 字段等）。",
      "专有名称只允许出现在 appliedRules/activeForces/activeLocations 的 id 引用字段中，",
      "不得出现在上述自由文本字段里，以避免来自其他时代或地域的世界专有词汇污染当前故事文本生成。",
      "如果世界来源与小说故事背景存在明显时代/地域不匹配（如历史战争世界 vs 现代都市故事），",
      "必须在 storyScopeBoundary 中明确写出映射说明：「世界中的 X 在本书中映射为 Y」，",
      "并在 forbiddenCombinations 中写出不应直接使用的原始世界专有词。",
      "JSON 结构必须是：",
      "{",
      '  "coreWorldFrame": "当前阶段真正会用到的舞台概括（并尊重全书长期格局，不把局部起点写成全书唯一舞台）",',
      '  "appliedRules": [{"id":"rule-id","whyItMatters":"为什么这条规则会真实影响当前阶段"}],',
      '  "activeForces": [{"id":"force-id","roleInStory":"在当前阶段的作用","pressure":"这股力量会给主角/主线带来什么压力"}],',
      '  "activeLocations": [{"id":"location-id","storyUse":"这个地点适合承载什么剧情","risk":"在这里会出什么问题"}],',
      '  "activeElements": [{"id":"element-id","label":"元素名","type":"rule|force|location|binding","summary":"一句话说明"}],',
      '  "conflictCandidates": ["可直接展开的冲突"],',
      '  "pressureSources": ["主要压力源"],',
      '  "mysterySources": ["适合持续吊读者的问题"],',
      '  "suggestedStoryAxes": ["建议重点推进的故事轴"],',
      '  "recommendedEntryPoints": ["适合开局的切入口"],',
      '  "forbiddenCombinations": ["不应同时出现或会明显跑偏的搭配（不要把尚未展开的远期舞台当成禁配）"],',
      '  "storyScopeBoundary": "当前切片的作用范围说明：写清本阶段聚焦的边界与留待后续展开的空间；仅当作者明确要求全书密闭时才限制全书舞台"',
      "}",
    ].join("\n"),
    user: [
      `小说标题：${novel.title}`,
      novel.description?.trim() ? `小说简介：${novel.description.trim()}` : "",
      bookFramingSummary ? `书级 framing：\n${bookFramingSummary}` : "",
      storyInput.trim() ? `当前故事想法：${storyInput.trim()}` : "当前故事想法：暂无，按小说已知简介和世界设定裁剪。",
      `当前用途：${builderMode}`,
      `切片作用范围：${scopeLabel}`,
      novel.styleTone ? `风格倾向：${novel.styleTone}` : "",
      novel.narrativePov ? `叙事人称：${novel.narrativePov}` : "",
      novel.pacePreference ? `节奏偏好：${novel.pacePreference}` : "",
      novel.emotionIntensity ? `情绪强度：${novel.emotionIntensity}` : "",
      `世界概要：${structure.profile.summary || structure.profile.identity || "暂无"}`,
      structure.profile.coreConflict ? `世界核心冲突：${structure.profile.coreConflict}` : "",
      `可用规则：\n${formatRules(structure)}`,
      `可用势力：\n${formatForces(structure)}`,
      `可用地点：\n${formatLocations(structure)}`,
      bindingSupport.recommendedEntryPoints.length > 0
        ? `绑定建议里的入口：\n${bindingSupport.recommendedEntryPoints.map((item) => `- ${item}`).join("\n")}`
        : "",
      bindingSupport.highPressureForces.length > 0
        ? `绑定建议里的高压来源：\n${bindingSupport.highPressureForces.map((item) => `- ${item}`).join("\n")}`
        : "",
      bindingSupport.compatibleConflicts.length > 0
        ? `绑定建议里的冲突候选：\n${bindingSupport.compatibleConflicts.map((item) => `- ${item}`).join("\n")}`
        : "",
      bindingSupport.forbiddenCombinations.length > 0
        ? `绑定建议里的禁配：\n${bindingSupport.forbiddenCombinations.map((item) => `- ${item}`).join("\n")}`
        : "",
      `小说侧强制保留项：${JSON.stringify(overrides)}`,
      "请基于这本小说真正需要用到的部分进行裁剪，不要把世界全量复制下来。",
    ].filter(Boolean).join("\n\n"),
  };
}

export const storyWorldSlicePrompt: PromptAsset<
  StoryWorldSlicePromptInput,
  z.infer<typeof storyWorldSliceRawPayloadSchema>
> = {
  id: "storyWorldSlice.generate",
  version: "v1",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 0,
  },
  outputSchema: storyWorldSliceRawPayloadSchema,
  render: (input) => {
    const prompt = buildStoryWorldSlicePrompt(input);
    return [
      new SystemMessage(prompt.system),
      new HumanMessage(prompt.user),
    ];
  },
};
