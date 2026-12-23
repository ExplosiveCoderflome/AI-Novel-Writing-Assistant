import type { ShortStoryReferenceContract } from "@ai-novel/shared/types/shortStoryReference";
import { normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import type { StyleContract } from "@ai-novel/shared/types/styleEngine";
import type { PromptContextBlock } from "../../../../prompting/core/promptTypes";
import type { WritingPlatformSnapshot } from "@ai-novel/shared/types/writingPlatform";
import type { CreationDirection, ShortStoryPlanContract, ShortStoryPlanSegment } from "@ai-novel/shared/types/creationStudio";
import { buildStoryModePromptBlock, parseStoryModeProfileJson } from "../../../../services/storyMode/storyModeProfile";
import { shortStoryProseBudget } from "../../../../prompting/prompts/shortStory/shortStory.prompts";

interface ShortStoryFoundationNovel {
  genre?: { name: string; description?: string | null; template?: string | null } | null;
  primaryStoryMode?: { id: string; name: string; description?: string | null; template?: string | null; profileJson?: string | null } | null;
  secondaryStoryMode?: { id: string; name: string; description?: string | null; template?: string | null; profileJson?: string | null } | null;
}

export function shortStoryProductionFoundationText(novel: ShortStoryFoundationNovel): string {
  const toMode = (mode: ShortStoryFoundationNovel["primaryStoryMode"]) => mode
    ? {
      id: mode.id,
      name: mode.name,
      description: mode.description ?? null,
      template: mode.template ?? null,
      profile: parseStoryModeProfileJson(mode.profileJson),
    }
    : null;
  return [
    novel.genre?.name ? `题材基底：${novel.genre.name}` : "",
    novel.genre?.description ? `题材定位：${novel.genre.description}` : "",
    novel.genre?.template ? `题材使用倾向：${novel.genre.template}` : "",
    buildStoryModePromptBlock({
      primary: toMode(novel.primaryStoryMode),
      secondary: toMode(novel.secondaryStoryMode),
    }),
  ].filter(Boolean).join("\n\n");
}

export function parseWritingPlatformSnapshot(raw: string | null | undefined): WritingPlatformSnapshot | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as WritingPlatformSnapshot; } catch { return null; }
}

export function shortStoryPlatformText(snapshot: WritingPlatformSnapshot | null, stage: "planning" | "drafting" | "auditing" | "repairing"): string {
  if (!snapshot) return "沿用商业网文写法，优先保证事件推进、因果清晰、人物主动和完整结局。";
  return `${snapshot.label}（配置版本 ${snapshot.profileVersion}）：${snapshot.guidance[stage]}`;
}

export function formatShortStoryStyleContract(contract: StyleContract | null | undefined): string | null {
  if (!contract) return null;
  return [
    contract.narrative.text,
    contract.character.text,
    contract.language.text,
    contract.rhythm.text,
    contract.antiAi.text,
    contract.selfCheck.text,
  ].filter(Boolean).join("\n\n").trim() || null;
}

export function buildShortStoryStyleContextBlocks(styleContract: string | null | undefined): PromptContextBlock[] {
  if (!styleContract?.trim()) return [];
  return [{
    id: "short-story:style-contract",
    group: "style_contract",
    content: styleContract.trim(),
    priority: 106,
    required: true,
    estimatedTokens: Math.max(1, Math.ceil(styleContract.trim().length / 2)),
  }];
}

export function buildShortStoryWriterContextBlocks(input: {
  revisionInstruction?: string;
  reference?: ShortStoryReferenceContract;
  originalIdea: string;
  understanding: string;
  direction: CreationDirection;
  plan: ShortStoryPlanContract;
  segment: ShortStoryPlanSegment;
  previousContinuity: string;
  previousContentTail: string;
  platform: WritingPlatformSnapshot | null;
  bookStyle?: string | null;
  styleContract?: string | null;
  productionFoundation: string;
  writingLanguage?: WritingLanguage;
}): PromptContextBlock[] {
  const block = (id: string, group: string, content: string, priority: number): PromptContextBlock => ({
    id, group, content, priority, required: true, estimatedTokens: Math.max(1, Math.ceil(content.length / 2)),
  });
  const isEnglish = normalizeWritingLanguage(input.writingLanguage) === "en";
  const lengthHeader = isEnglish
    ? `[Segment Length Budget] Write only segment ${input.segment.order}, targeting about ${input.segment.targetWordCount} English words (full story target: ${input.plan.targetWordCount} words). ${shortStoryProseBudget(input.segment.targetWordCount, input.writingLanguage)} Word count is measured by English words in content only, excluding JSON and continuitySummary.`
    : `【本次篇幅】只写第${input.segment.order}段，目标约${input.segment.targetWordCount}字；全篇${input.plan.targetWordCount}字。${shortStoryProseBudget(input.segment.targetWordCount, input.writingLanguage)}字数统计正文去空白、含标点，不含JSON与连续性摘要。`;
  return [
    ...(input.reference ? [block("short-story:reference", "creation_reference", JSON.stringify(input.reference), 101)] : []),
    block("short-story:intent", "creation_intent", JSON.stringify({ originalIdea: input.originalIdea, understanding: input.understanding, direction: input.direction, revisionInstruction: input.revisionInstruction }, null, 2), 100),
    block("short-story:plan", "short_story_plan", `${lengthHeader}\n${JSON.stringify({ plan: input.plan, currentSegment: input.segment }, null, 2)}`, 100),
    block("short-story:continuity", "short_story_continuity", JSON.stringify({ previousContinuity: input.previousContinuity, previousContentTail: input.previousContentTail }, null, 2), 96),
    block("short-story:platform", "writing_platform", shortStoryPlatformText(input.platform, "drafting"), 104),
    block("short-story:production-foundation", "production_foundation", input.productionFoundation, 103),
    block("short-story:book-style", "book_style", input.bookStyle?.trim() || input.direction.styleKeywords.join("、"), 80),
    ...buildShortStoryStyleContextBlocks(input.styleContract),
  ];
}
