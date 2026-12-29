import type { PrismaClient } from "@prisma/client";
import type { StepContext } from "../../../../modules/director";
import type { ChapterStageServices, PostGenerationStyleReviewPort, UnitRun, UnitRef } from "../../../../modules/production";
import type { createKernelOwnership } from "../execution/ownership";
import type { createKernelChapterBudget } from "../execution/chapterBudget";
import type { createKernelPromptPreparer } from "../prompts/preflight";

export interface NativeStageDependencies {
  db: PrismaClient;
  unit: UnitRef;
  context: StepContext;
  ownership: ReturnType<typeof createKernelOwnership>;
  preflight: ReturnType<typeof createKernelPromptPreparer>;
  budget: ReturnType<typeof createKernelChapterBudget>;
  fence(run: UnitRun): Promise<void>;
  readBaseline: ChapterStageServices["readBaseline"];
  /** Optional post-generation style review. Never installed by default; the kernel only
   *  calls it when the book switch is on and a port is explicitly provided. */
  postGenerationStyleReview?: PostGenerationStyleReviewPort;
  /** Optional approved D4 distant prose queries keyed by chapter order (strictly opt-in). */
  extraDistantProseQueriesByOrder?: ReadonlyMap<number, readonly string[]>;
  /** Optional approved D4 per-chapter model call caps keyed by chapter order (strictly opt-in). */
  maxModelCallsByOrder?: ReadonlyMap<number, number>;
}
