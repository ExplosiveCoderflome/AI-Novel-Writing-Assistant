import type { PromptBudgetProfile } from "@ai-novel/shared/types/chapterRuntime";
import { DEFAULT_MODEL_OUTPUT_TOKENS } from "@ai-novel/shared/types/llm";

export const NOVEL_PROMPT_BUDGETS = {
  directorCandidates: 1200,
  directorCandidatePatch: 1200,
  directorBookContract: 3600,
  creativeCarryoverContract: 1600,
  directorBlueprint: 2400,
  storyMacroDecomposition: 2600,
  storyMacroFieldRegeneration: 2200,
  volumeStrategy: 3800,
  volumeStrategyCritique: 4600,
  volumeSkeleton: 4200,
  volumeBeatSheet: 3200,
  volumeChapterList: 6400,
  volumeChapterDetail: 6400,
  volumeRebalance: 3200,
  chapterWriter: 8000,
  chapterAcceptance: 3600,
  chapterArtifactDelta: 3600,
  chapterEditorWorkspaceDiagnosis: 1400,
  chapterEditorUserIntent: 900,
  chapterEditorRewrite: 1400,
  chapterLightAudit: 1600,
  chapterReview: 4000,
  chapterRepair: 4000,
  chapterSummary: 1000,
} as const;

const VOLUME_STRATEGY_OUTPUT_TOKEN_FLOOR = 1_800;
const VOLUME_STRATEGY_OUTPUT_TOKENS_PER_VOLUME = 160;
const VOLUME_STRATEGY_OUTPUT_TOKEN_CEILING = 5_200;

export function resolveVolumeStrategyOutputTokenBudget(expectedVolumeCount: number): number {
  const normalizedVolumeCount = Number.isFinite(expectedVolumeCount)
    ? Math.max(1, Math.round(expectedVolumeCount))
    : 1;
  return Math.min(
    VOLUME_STRATEGY_OUTPUT_TOKEN_CEILING,
    Math.max(
      VOLUME_STRATEGY_OUTPUT_TOKEN_FLOOR,
      1_200 + normalizedVolumeCount * VOLUME_STRATEGY_OUTPUT_TOKENS_PER_VOLUME,
    ),
  );
}

const DIRECTOR_CANDIDATES_OUTPUT_TOKEN_FLOOR = DEFAULT_MODEL_OUTPUT_TOKENS;
const DIRECTOR_CANDIDATES_OUTPUT_TOKENS_PER_CANDIDATE = 4_096;
const DIRECTOR_CANDIDATES_OUTPUT_TOKEN_CEILING = 32_768;

// Book-level candidate batches carry several full direction drafts. The floor
// scales with the requested candidate count so a larger batch never runs on
// the same budget as a single direction.
export function resolveDirectorCandidatesOutputTokenBudget(candidateCount: number): number {
  const normalizedCount = Number.isFinite(candidateCount)
    ? Math.max(1, Math.round(candidateCount))
    : 1;
  return Math.min(
    DIRECTOR_CANDIDATES_OUTPUT_TOKEN_CEILING,
    Math.max(
      DIRECTOR_CANDIDATES_OUTPUT_TOKEN_FLOOR,
      normalizedCount * DIRECTOR_CANDIDATES_OUTPUT_TOKENS_PER_CANDIDATE,
    ),
  );
}

export const RUNTIME_PROMPT_BUDGET_PROFILES: PromptBudgetProfile[] = [
  {
    promptId: "novel.chapter.writer",
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.chapterWriter,
    preferredGroups: [
      "chapter_boundary",
      "chapter_mission",
      "previous_chapter_tail",
      "reader_experience",
      "character_hard_facts",
      "payoff_directives",
      "style_contract",
      "volume_window",
      "opening_constraints",
      "participant_subset",
      "local_state",
      "open_conflicts",
      "recent_chapters",
      "author_preferences",
      "character_epistemic_boundaries",
      "distant_prose_evidence",
      "rag_context",
    ],
    dropOrder: [
      "world_rules",
      "continuation_constraints",
    ],
  },
  {
    promptId: "novel.chapter.acceptance_assessment",
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.chapterAcceptance,
    preferredGroups: [
      "chapter_mission",
      "structure_obligations",
      "character_hard_facts",
      "local_state",
      "style_contract",
      "open_conflicts",
    ],
    dropOrder: [
      "recent_chapters",
      "participant_subset",
      "world_rules",
      "historical_issues",
    ],
  },
  {
    promptId: "novel.chapter.artifact_delta.extract",
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.chapterArtifactDelta,
    preferredGroups: [
      "chapter_mission",
      "local_state",
      "character_hard_facts",
      "payoff_directives",
      "open_conflicts",
    ],
    dropOrder: [
      "recent_chapters",
      "world_rules",
      "historical_issues",
      "participant_subset",
    ],
  },
  {
    promptId: "audit.chapter.light",
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.chapterLightAudit,
    preferredGroups: [
      "chapter_mission",
      "structure_obligations",
      "character_hard_facts",
      "local_state",
    ],
    dropOrder: [
      "recent_chapters",
      "participant_subset",
      "historical_issues",
      "world_rules",
    ],
  },
  {
    promptId: "audit.chapter.full",
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.chapterReview,
    preferredGroups: [
      "chapter_mission",
      "structure_obligations",
      "character_hard_facts",
      "world_rules",
      "historical_issues",
    ],
    dropOrder: [
      "recent_chapters",
      "participant_subset",
      "rag_context",
    ],
  },
  {
    promptId: "novel.review.repair",
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.chapterRepair,
    preferredGroups: [
      "style_contract",
      "repair_issues",
      "chapter_mission",
      "previous_chapter_tail",
      "repair_boundaries",
      "character_hard_facts",
      "world_rules",
    ],
    dropOrder: [
      "recent_chapters",
      "participant_subset",
      "continuation_constraints",
    ],
  },
];
