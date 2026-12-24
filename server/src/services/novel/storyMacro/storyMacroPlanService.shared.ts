import type { BookGoal } from "@ai-novel/shared/types/director/bookGoal";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type { StoryMacroField, StoryMacroFieldValue, StoryMacroPlan } from "@ai-novel/shared/types/storyMacro";
import type { NovelStoryMode } from "@ai-novel/shared/types/storyMode";
import { buildBookFramingSummary } from "../bookFraming";
import { buildStoryModePromptBlock } from "../../storyMode/storyModeProfile";
import {
  EMPTY_DECOMPOSITION,
  EMPTY_EXPANSION,
  type StoryMacroEditablePlan,
  normalizeConflictLayers,
  normalizeConstraints,
  normalizeDecomposition,
  normalizeExpansion,
} from "./storyMacroPlanUtils";

export interface StoryMacroNovelContext {
  id: string;
  title: string;
  targetAudience: string | null;
  bookSellingPoint: string | null;
  competingFeel: string | null;
  first30ChapterPromise: string | null;
  commercialTagsJson: string | null;
  styleTone: string | null;
  narrativePov: string | null;
  pacePreference: string | null;
  emotionIntensity: string | null;
  projectMode?: string | null;
  aiFreedom?: string | null;
  writingMode?: string | null;
  estimatedChapterCount: number | null;
  writingLanguage?: WritingLanguage;
  bookGoal?: BookGoal | null;
  genre: { name: string } | null;
  primaryStoryMode: NovelStoryMode | null;
  secondaryStoryMode: NovelStoryMode | null;
}

export function formatProjectContext(novel: StoryMacroNovelContext, worldSliceContext = "", continuationContext = ""): string {
  const bookFramingSummary = buildBookFramingSummary(novel);
  const storyModeBlock = buildStoryModePromptBlock({
    primary: novel.primaryStoryMode,
    secondary: novel.secondaryStoryMode,
  });
  const projectModeLabel = ({ ai_led: "AI 主导", co_pilot: "人机协作", draft_mode: "草稿优先", auto_pipeline: "自动流水线" } as Record<string, string>)[novel.projectMode ?? ""];
  const aiFreedomLabel = ({ low: "低", medium: "中", high: "高" } as Record<string, string>)[novel.aiFreedom ?? ""];

  return [
    novel.title ? `项目标题：${novel.title}` : "",
    novel.genre?.name ? `预设题材：${novel.genre.name}` : "",
    bookFramingSummary ? `书级 framing：\n${bookFramingSummary}` : "",
    storyModeBlock,
    novel.styleTone ? `风格倾向：${novel.styleTone}` : "",
    novel.narrativePov ? `叙事人称：${novel.narrativePov}` : "",
    novel.pacePreference ? `节奏偏好：${novel.pacePreference}` : "",
    novel.emotionIntensity ? `情绪强度：${novel.emotionIntensity}` : "",
    projectModeLabel ? `项目模式：${projectModeLabel}` : "",
    aiFreedomLabel ? `AI 自由度：${aiFreedomLabel}` : "",
    continuationContext.trim(),
    novel.estimatedChapterCount ? `预计章节数：${novel.estimatedChapterCount}` : "",
    worldSliceContext.trim(),
  ].filter(Boolean).join("\n");
}

export function toEditablePlan(plan: StoryMacroPlan | null | undefined): StoryMacroEditablePlan {
  return {
    expansion: normalizeExpansion(plan?.expansion ?? EMPTY_EXPANSION),
    decomposition: normalizeDecomposition(plan?.decomposition ?? EMPTY_DECOMPOSITION),
    constraints: normalizeConstraints(plan?.constraints ?? []),
    mechanics: plan?.constraintEngine?.mechanics ?? null,
    roadmap: plan?.constraintEngine?.roadmap ?? null,
  };
}

function normalizeStringList(value: unknown, maxItems: number): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function normalizeRegeneratedFieldValue(field: StoryMacroField, value: unknown): StoryMacroFieldValue {
  if (field === "conflict_layers") {
    const layers = normalizeConflictLayers(value);
    if (!layers.external || !layers.internal || !layers.relational) {
      throw new Error("AI 未返回完整的冲突层。");
    }
    return layers;
  }
  if (field === "major_payoffs" || field === "setpiece_seeds" || field === "constraints") {
    const arrayValue = field === "constraints"
      ? normalizeConstraints(value)
      : normalizeStringList(value, field === "setpiece_seeds" ? 3 : 5);
    if (arrayValue.length === 0) {
      throw new Error(`AI 未返回有效的 ${field} 列表。`);
    }
    return arrayValue;
  }
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`AI 未返回有效的 ${field}。`);
  }
  return value.trim();
}
