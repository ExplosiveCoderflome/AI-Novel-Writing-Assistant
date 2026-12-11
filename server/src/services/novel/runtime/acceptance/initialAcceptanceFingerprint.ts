import { createHash } from "node:crypto";
import type { GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import { chapterAcceptanceAssessmentPrompt } from "../../../../prompting/prompts/novel/chapterAcceptance.prompts";
import type { ChapterRuntimeRequestInput } from "../chapterRuntimeSchema";

/**
 * Synchronous fallback identity for the initial-acceptance stage checkpoint.
 *
 * The preferred identity is the acceptance cache identity built by the
 * finalization service, which also covers rendered prompt messages and the
 * router-resolved model. This helper only covers the declared request/context
 * inputs and exists for callers that run the stage pipeline without a
 * finalization service (offline fixtures and unit tests).
 */
export function buildInitialAcceptanceContextFingerprint(input: {
  request?: Pick<ChapterRuntimeRequestInput, "provider" | "model" | "temperature" | "executionCostMode">;
  /** Route-resolved cost mode, used when the request leaves it implicit. */
  resolvedExecutionCostMode?: ChapterRuntimeRequestInput["executionCostMode"];
  contextPackage?: GenerationContextPackage;
}): string {
  const writeContext = input.contextPackage?.chapterWriteContext;
  const payload = {
    promptId: chapterAcceptanceAssessmentPrompt.id,
    promptVersion: chapterAcceptanceAssessmentPrompt.version,
    provider: input.request?.provider ?? null,
    model: input.request?.model ?? null,
    temperature: input.request?.temperature ?? null,
    executionCostMode: input.request?.executionCostMode ?? input.resolvedExecutionCostMode ?? null,
    chapterOrder: input.contextPackage?.chapter?.order ?? null,
    chapterMission: writeContext?.chapterMission ?? null,
    obligationContract: writeContext?.obligationContract ?? null,
    previousChapterTail: writeContext?.previousChapterTail ?? input.contextPackage?.previousChapterTail ?? null,
    previousChapterContent: writeContext?.previousChapterContent ?? input.contextPackage?.previousChapterContent ?? null,
    styleProfileId: input.contextPackage?.styleContext?.matchedBindings?.map((item) => item.styleProfileId) ?? null,
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 32);
}
