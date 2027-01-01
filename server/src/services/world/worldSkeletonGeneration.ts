import { writingTargetOrDefault } from "../../platform/llm/execution/WritingModelScope";
import { resolveGenreRequirements } from "../genre/genreRequirements";
import { buildCreativeRequirements } from "../../prompting/context/creativeRequirements";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  WorldGenerationBlueprint,
  WorldReferenceContext,
  WorldSkeletonGenerationPayload,
  WorldSkeletonGenerationOptions,
} from "@ai-novel/shared/types/worldWizard";
import { normalizeWorldReferenceContext, normalizeWorldSkeletonGenerationOptions } from "@ai-novel/shared/types/worldWizard";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { worldSkeletonGenerationPrompt } from "../../prompting/prompts/world/worldDraft.prompts";
import {
  getWorldGenerationTimeoutMs,
  rethrowWithWorldGenerationTimeoutHint,
} from "../settings/worldGeneration/timeoutSettings";
import {
  buildWorldBindingSupport,
  normalizeWorldBindingSupport,
  normalizeWorldStructuredData,
  WORLD_STRUCTURE_SCHEMA_VERSION,
} from "./worldStructure";

const WORLD_SKELETON_GENERATION_MAX_TOKENS = 6_000;

export interface WorldSkeletonGenerateInput {
  idea: string;
  worldType?: string;
  genreId?: string;
  genreDescription?: string;
  template?: string;
  referenceContext?: WorldReferenceContext | null;
  blueprint?: WorldGenerationBlueprint | null;
  options?: Partial<WorldSkeletonGenerationOptions>;
  provider?: LLMProvider;
  model?: string;
}

export async function generateWorldSkeleton(
  input: WorldSkeletonGenerateInput,
): Promise<WorldSkeletonGenerationPayload> {
  const options = normalizeWorldSkeletonGenerationOptions(input.options);
  const referenceContext = normalizeWorldReferenceContext(input.referenceContext ?? input.blueprint?.referenceContext);
  const timeoutMs = await getWorldGenerationTimeoutMs();
  const genre = await resolveGenreRequirements(input.genreId, input.genreDescription);
  const result = await runStructuredPrompt({
    asset: worldSkeletonGenerationPrompt,
    promptInput: {
      requirements: buildCreativeRequirements({
        genreDescription: genre.description,
        forbiddenElements: referenceContext?.forbiddenElements,
      }),
      idea: input.idea,
      worldType: input.worldType,
      template: input.template,
      referenceContext,
      blueprint: input.blueprint ?? null,
      options,
    },
    options: {
      ...writingTargetOrDefault(input),
      temperature: 0.7,
      maxTokens: WORLD_SKELETON_GENERATION_MAX_TOKENS,
      timeoutMs,
    },
  }).catch((error: unknown) => {
    rethrowWithWorldGenerationTimeoutHint(error);
  });

  const output = result.output;
  const structuredData = normalizeWorldStructuredData({
    ...output.structuredData,
    metadata: {
      ...output.structuredData.metadata,
      schemaVersion: WORLD_STRUCTURE_SCHEMA_VERSION,
      seededFrom: "world-skeleton",
      lastGeneratedAt: new Date().toISOString(),
    },
  });
  const generatedBindingSupport = buildWorldBindingSupport(structuredData);
  const bindingSupport = normalizeWorldBindingSupport(output.bindingSupport, {
    ...generatedBindingSupport,
    recommendedEntryPoints: [
      ...output.storyEntrySuggestions.map((item) => `${item.title}：${item.description}`),
      ...generatedBindingSupport.recommendedEntryPoints,
    ].slice(0, 6),
  });

  return {
    concept: output.concept,
    structuredData,
    bindingSupport,
    storyEntrySuggestions: output.storyEntrySuggestions,
    assessment: output.assessment,
  };
}
