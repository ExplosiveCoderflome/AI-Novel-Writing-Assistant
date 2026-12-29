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
import { createContextBlock } from "../../core/contextBudget";
import { buildBookGoalContextBlock } from "./bookGoalContext";
import {
  formatBookMechanicsSummary,
  formatBookRoadmapSummary,
} from "../../../services/novel/storyMacro/storyMacroPlanSchema";
import type { PromptContextBlock } from "../../core/promptTypes";
import { buildDirectorCompletionProfile } from "@ai-novel/shared/types/directorCompletion";

function compactText(value: string | null | undefined, fallback = "none"): string {
  return value?.replace(/\s+/g, " ").trim() || fallback;
}

/** Keeps line breaks so budget summarization drops trailing lines instead of the whole block. */
function compactLines(value: string | null | undefined, fallback = "none"): string {
  const lines = (value ?? "").split(/\r?\n/g).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  return lines.length > 0 ? lines.join("\n") : fallback;
}

function takeUnique(items: Array<string | null | undefined>, limit = items.length): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const normalized = compactText(item, "");
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= limit) {
      break;
    }
  }
  return result;
}

function readerChannelPreferenceLabel(value: DirectorProjectContextInput["readerChannelPreference"]): string {
  switch (value) {
    case "ai_judge":
      return "AI judgment";
    case "male_oriented":
      return "male-oriented";
    case "female_oriented":
      return "female-oriented";
    case "general":
      return "general / unrestricted";
    default:
      return "";
  }
}

export function formatProjectContext(
  input: DirectorProjectContextInput,
  options?: { idea?: string },
): string {
  const styleSummaryLines = input.styleIntentSummary?.stageSummaryLines ?? [];
  const readerChannel = readerChannelPreferenceLabel(input.readerChannelPreference);
  const completionProfile = typeof input.estimatedChapterCount === "number"
    ? buildDirectorCompletionProfile(input.estimatedChapterCount)
    : null;
  const normalizedIdea = compactText(options?.idea, "");
  const normalizedDescription = compactText(input.description, "");
  const includeDescription = Boolean(normalizedDescription) && normalizedDescription !== normalizedIdea;
  const lines = [
    input.title?.trim() ? `current title: ${input.title.trim()}` : "",
    includeDescription ? `current description: ${input.description!.trim()}` : "",
    input.targetAudience?.trim() ? `target audience: ${input.targetAudience.trim()}` : "",
    input.bookSellingPoint?.trim() ? `book selling point: ${input.bookSellingPoint.trim()}` : "",
    input.competingFeel?.trim() ? `competing feel: ${input.competingFeel.trim()}` : "",
    input.first30ChapterPromise?.trim()
      ? `${completionProfile?.promiseScope === "whole_book" ? "whole-book core promise" : "first 30 chapter promise"}: ${input.first30ChapterPromise.trim()}`
      : "",
    input.commercialTags && input.commercialTags.length > 0
      ? `commercial tags: ${input.commercialTags.join(", ")}`
      : "",
    input.genreId?.trim() ? `genre id: ${input.genreId.trim()}` : "",
    input.primaryStoryModeId?.trim() ? `primary story mode id: ${input.primaryStoryModeId.trim()}` : "",
    input.secondaryStoryModeId?.trim() ? `secondary story mode id: ${input.secondaryStoryModeId.trim()}` : "",
    input.productionFoundationPrompt?.trim()
      ? `production foundation contract:\n${input.productionFoundationPrompt.trim()}`
      : "",
    input.openingConstraintGuidance?.trim()
      ? `opening constraint priority:\n${input.openingConstraintGuidance.trim()}`
      : "",
    input.marketBriefPrompt?.trim() ? `market trend reference (background only; never override author edits):\n${input.marketBriefPrompt.trim()}` : "",
    input.worldId?.trim() ? `world id: ${input.worldId.trim()}` : "",
    input.writingMode ? `writing mode: ${input.writingMode}` : "",
    input.projectMode ? `project mode: ${input.projectMode}` : "",
    readerChannel ? `reader channel tendency: ${readerChannel}` : "",
    input.powerSystemPreference ? `power system preference: ${input.powerSystemPreference}` : "",
    input.narrativePov ? `narrative pov: ${input.narrativePov}` : "",
    input.pacePreference ? `pace: ${input.pacePreference}` : "",
    input.styleTone?.trim() && !input.styleProfileId?.trim() ? `style tone: ${input.styleTone.trim()}` : "",
    input.styleProfileId?.trim() ? `style profile id: ${input.styleProfileId.trim()}` : "",
    input.styleIntentSummary?.headline?.trim() ? `active style hint: ${input.styleIntentSummary.headline.trim()}` : "",
    styleSummaryLines.length > 0 ? `style intent summary: ${styleSummaryLines.join(" | ")}` : "",
    input.emotionIntensity ? `emotion intensity: ${input.emotionIntensity}` : "",
    input.aiFreedom ? `ai freedom: ${input.aiFreedom}` : "",
    typeof input.defaultChapterLength === "number" ? `default chapter length: ${input.defaultChapterLength}` : "",
    typeof input.estimatedChapterCount === "number" ? `estimated chapters: ${input.estimatedChapterCount}` : "",
    completionProfile?.mode === "compact_book"
      ? `compact book: three-act structure, ending required by chapter ${completionProfile.endingRequiredBy}, close-only extension up to ${completionProfile.maxChapterCount}`
      : "",
  ].filter(Boolean);
  return lines.join("\n");
}

function formatCandidateDigest(candidate: DirectorCandidate): string {
  return [
    `title: ${candidate.workingTitle}`,
    `logline: ${candidate.logline}`,
    `positioning: ${candidate.positioning}`,
    `selling point: ${candidate.sellingPoint}`,
    `core conflict: ${candidate.coreConflict}`,
    `protagonist path: ${candidate.protagonistPath}`,
    `hook strategy: ${candidate.hookStrategy}`,
    `progression loop: ${candidate.progressionLoop}`,
    candidate.endingDirection?.trim() ? `ending direction: ${candidate.endingDirection.trim()}` : "",
  ].filter(Boolean).join("\n");
}

function formatLatestBatchDigest(batch: DirectorCandidateBatch | undefined): string {
  if (!batch) {
    return "No previous batch.";
  }
  return [
    `${batch.roundLabel}: ${compactText(batch.refinementSummary, "latest candidate round")}`,
    ...batch.candidates.map((candidate, index) => (
      [`option ${index + 1}`, formatCandidateDigest(candidate)].join("\n")
    )),
  ].join("\n\n");
}

function formatWholeBookDirection(plan: StoryMacroPlan | null | undefined): string {
  if (!plan) {
    return "";
  }
  return [
    plan.decomposition?.growth_path ? `growth path: ${plan.decomposition.growth_path}` : "",
    plan.decomposition?.ending_flavor ? `ending flavor: ${plan.decomposition.ending_flavor}` : "",
    formatBookRoadmapSummary(plan.constraintEngine?.roadmap),
  ].filter(Boolean).join("\n");
}

function formatStoryMacroSummary(
  plan: StoryMacroPlan | null | undefined,
  options: { omitWholeBookDirection?: boolean } = {},
): string {
  if (!plan) {
    return "No story macro plan.";
  }
  const withDirection = !options.omitWholeBookDirection;
  return [
    plan.expansion?.expanded_premise ? `expanded premise: ${plan.expansion.expanded_premise}` : "",
    plan.expansion?.conflict_engine ? `conflict engine: ${plan.expansion.conflict_engine}` : "",
    plan.expansion?.mystery_box ? `mystery box: ${plan.expansion.mystery_box}` : "",
    plan.decomposition?.selling_point ? `selling point: ${plan.decomposition.selling_point}` : "",
    plan.decomposition?.core_conflict ? `core conflict: ${plan.decomposition.core_conflict}` : "",
    plan.decomposition?.progression_loop ? `progression loop: ${plan.decomposition.progression_loop}` : "",
    withDirection && plan.decomposition?.growth_path ? `growth path: ${plan.decomposition.growth_path}` : "",
    withDirection && plan.decomposition?.ending_flavor ? `ending flavor: ${plan.decomposition.ending_flavor}` : "",
    plan.constraints.length > 0 ? `constraints: ${plan.constraints.join(" | ")}` : "",
    formatBookMechanicsSummary(plan.constraintEngine?.mechanics),
    withDirection ? formatBookRoadmapSummary(plan.constraintEngine?.roadmap) : "",
  ].filter(Boolean).join("\n");
}

function formatPresetCorrectionHints(presets: readonly string[]): string {
  if (presets.length === 0) {
    return "none";
  }
  return presets
    .map((preset) => {
      const meta = DIRECTOR_CORRECTION_PRESETS.find((item) => item.value === (preset as DirectorCorrectionPreset));
      return meta ? `${meta.label}: ${meta.promptHint}` : preset;
    })
    .join("\n");
}

export function buildDirectorCandidateContextBlocks(input: {
  idea: string;
  context: DirectorProjectContextInput;
  latestBatch?: DirectorCandidateBatch;
  presets: string[];
  feedback?: string;
}): PromptContextBlock[] {
  const projectContextText = formatProjectContext(input.context, { idea: input.idea });
  const latestBatchText = formatLatestBatchDigest(input.latestBatch);
  const presetHintsText = formatPresetCorrectionHints(input.presets);
  const freeformFeedbackText = compactText(input.feedback, "");

  const blocks: PromptContextBlock[] = [
    createContextBlock({
      id: "idea_seed",
      group: "idea_seed",
      priority: 100,
      required: true,
      content: `Idea seed:\n${compactText(input.idea)}`,
    }),
    createContextBlock({
      id: "project_context",
      group: "project_context",
      priority: 90,
      content: `Project context:\n${projectContextText || "none"}`,
    }),
  ];
  if (input.latestBatch) {
    blocks.push(createContextBlock({
      id: "latest_batch",
      group: "latest_batch",
      priority: 70,
      content: `Latest batch digest:\n${latestBatchText}`,
    }));
  }
  if (input.presets.length > 0) {
    blocks.push(createContextBlock({
      id: "preset_hints",
      group: "preset_hints",
      priority: 80,
      content: `Preset correction hints:\n${presetHintsText}`,
    }));
  }
  if (freeformFeedbackText) {
    blocks.push(createContextBlock({
      id: "freeform_feedback",
      group: "freeform_feedback",
      priority: 76,
      content: `Freeform correction hint:\n${freeformFeedbackText}`,
    }));
  }
  return blocks.filter((block) => block.content.trim().length > 0);
}

export function buildDirectorBlueprintContextBlocks(input: {
  idea: string;
  context: DirectorProjectContextInput;
  candidate: DirectorCandidate;
  storyMacroPlan: StoryMacroPlan;
  targetChapterCount: number;
}): PromptContextBlock[] {
  return [
    createContextBlock({
      id: "book_contract",
      group: "book_contract",
      priority: 100,
      required: true,
      content: [
        "Book contract:",
        formatCandidateDigest(input.candidate),
        `target chapters: ${input.targetChapterCount}`,
      ].join("\n"),
    }),
    createContextBlock({
      id: "idea_seed",
      group: "idea_seed",
      priority: 96,
      required: true,
      content: `Idea seed:\n${compactText(input.idea)}`,
    }),
    createContextBlock({
      id: "project_context",
      group: "project_context",
      priority: 86,
      content: `Project context:\n${formatProjectContext(input.context) || "none"}`,
    }),
    createContextBlock({
      id: "macro_constraints",
      group: "macro_constraints",
      priority: 92,
      required: true,
      content: `Story macro summary:\n${formatStoryMacroSummary(input.storyMacroPlan)}`,
    }),
  ];
}

export function buildDirectorBookContractContextBlocks(input: {
  idea: string;
  context: DirectorProjectContextInput;
  candidate: DirectorCandidate;
  storyMacroPlan: StoryMacroPlan | null | undefined;
  bookGoal?: BookGoal | null;
  writingLanguage?: WritingLanguage;
  targetChapterCount: number;
  foundationBrief?: string | null;
}): PromptContextBlock[] {
  const wholeBookDirection = formatWholeBookDirection(input.storyMacroPlan);
  const bookGoalBlock = buildBookGoalContextBlock(input.bookGoal, {
    writingLanguage: input.writingLanguage,
    purposeHint: input.writingLanguage === "en"
      ? "Align escalationLadder, relationshipMainline, and absoluteRedLines with [author_locked] goals."
      : "升级阶梯、核心关系主线与创作红线的终局兑现须严格对齐 [author_locked] 目标。",
  });
  const foundationBriefText = input.foundationBrief?.trim() ?? "";
  return [
    createContextBlock({
      id: "book_direction",
      group: "book_contract",
      priority: 100,
      required: true,
      content: [
        "Director book direction:",
        formatCandidateDigest(input.candidate),
        `target chapters: ${input.targetChapterCount}`,
      ].join("\n"),
    }),
    bookGoalBlock,
    wholeBookDirection ? createContextBlock({
      id: "whole_book_direction",
      group: "whole_book_direction",
      priority: 98,
      required: true,
      content: `Whole-book direction (escalationLadder must reach its final stage):\n${wholeBookDirection}`,
    }) : null,
    createContextBlock({
      id: "idea_seed",
      group: "idea_seed",
      priority: 96,
      required: true,
      content: `Idea seed:\n${compactLines(input.idea)}`,
    }),
    createContextBlock({
      id: "project_context",
      group: "project_context",
      priority: 88,
      content: `Project context:\n${formatProjectContext(input.context) || "none"}`,
    }),
    createContextBlock({
      id: "macro_constraints",
      group: "macro_constraints",
      priority: 92,
      content: `Story macro summary:\n${formatStoryMacroSummary(input.storyMacroPlan, { omitWholeBookDirection: true })}`,
    }),
    foundationBriefText ? createContextBlock({
      id: "foundation_brief",
      group: "production_foundation",
      priority: 68,
      required: false,
      content: `AI resource recommendation & caution brief:\n${compactLines(foundationBriefText)}`,
    }) : null,
  ].filter((block): block is PromptContextBlock => Boolean(block && block.content.trim().length > 0));
}

export function buildStoryMacroDecompositionContextBlocks(input: {
  storyInput: string;
  projectContext: string;
  bookGoal?: BookGoal | null;
  writingLanguage?: WritingLanguage;
  foundationBrief?: string | null;
}): PromptContextBlock[] {
  const bookGoalBlock = buildBookGoalContextBlock(input.bookGoal, {
    writingLanguage: input.writingLanguage,
    purposeHint: input.writingLanguage === "en"
      ? "The final roadmap stage must land on [author_locked] end states and avoid locked exclusions; ending_flavor carries tone/resonance only."
      : "roadmap 最后阶段必须落到 [author_locked] 终局并避开明确不要走的方向；ending_flavor 只写结局气质与余味。",
  });
  const foundationBriefText = input.foundationBrief?.trim() ?? "";
  return [
    createContextBlock({
      id: "story_input",
      group: "story_input",
      priority: 100,
      required: true,
      content: `Story input:\n${compactText(input.storyInput)}`,
    }),
    bookGoalBlock,
    createContextBlock({
      id: "project_context",
      group: "project_context",
      priority: 92,
      content: `Project context:\n${compactText(input.projectContext)}`,
    }),
    foundationBriefText ? createContextBlock({
      id: "foundation_brief",
      group: "production_foundation",
      priority: 68,
      required: false,
      content: `AI resource recommendation & caution brief:\n${compactLines(foundationBriefText)}`,
    }) : null,
  ].filter((block): block is PromptContextBlock => Boolean(block));
}

export function buildStoryMacroFieldRegenerationContextBlocks(input: {
  field: string;
  storyInput: string;
  projectContext: string;
  expansionSummary: string;
  decompositionSummary: string;
  constraints: string[];
  lockedFields: string[];
  bookGoal?: BookGoal | null;
  writingLanguage?: WritingLanguage;
  foundationBrief?: string | null;
}): PromptContextBlock[] {
  const foundationBriefText = input.foundationBrief?.trim() ?? "";
  return [
    createContextBlock({
      id: "story_input",
      group: "story_input",
      priority: 100,
      required: true,
      content: `Story input:\n${compactText(input.storyInput)}`,
    }),
    buildBookGoalContextBlock(input.bookGoal, {
      writingLanguage: input.writingLanguage,
      purposeHint: input.writingLanguage === "en"
        ? "Respect [author_locked] end states and avoid locked exclusions when regenerating this field; keep ending_flavor to tone/resonance only."
        : "重写该字段时必须遵守 [author_locked] 终局与明确不要走的方向；重写 ending_flavor 时只写结局气质与余味。",
    }),
    createContextBlock({
      id: "target_field",
      group: "target_field",
      priority: 98,
      required: true,
      content: `Target field: ${input.field}`,
    }),
    createContextBlock({
      id: "project_context",
      group: "project_context",
      priority: 90,
      content: `Project context:\n${compactText(input.projectContext)}`,
    }),
    createContextBlock({
      id: "expansion_summary",
      group: "expansion_summary",
      priority: 88,
      content: `Expansion summary:\n${compactText(input.expansionSummary)}`,
    }),
    createContextBlock({
      id: "decomposition_summary",
      group: "decomposition_summary",
      priority: 94,
      required: true,
      content: `Decomposition summary:\n${compactText(input.decompositionSummary)}`,
    }),
    createContextBlock({
      id: "constraints",
      group: "constraints",
      priority: 96,
      required: true,
      content: `Constraints:\n${takeUnique(input.constraints, 8).join("\n") || "none"}`,
    }),
    createContextBlock({
      id: "locked_fields",
      group: "locked_fields",
      priority: 82,
      content: `Locked fields:\n${takeUnique(input.lockedFields, 12).join("\n") || "none"}`,
    }),
    foundationBriefText ? createContextBlock({
      id: "foundation_brief",
      group: "production_foundation",
      priority: 68,
      required: false,
      content: `AI resource recommendation & caution brief:\n${compactLines(foundationBriefText)}`,
    }) : null,
  ].filter((block): block is PromptContextBlock => Boolean(block && block.content.trim().length > 0));
}
