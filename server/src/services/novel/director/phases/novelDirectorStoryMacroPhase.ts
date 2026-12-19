import { parseBookGoalJson } from "@ai-novel/shared/types/director/bookGoal";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import type { DirectorConfirmRequest } from "@ai-novel/shared/types/novelDirector";
import type { StoryMacroPlan } from "@ai-novel/shared/types/storyMacro";
import { prisma } from "../../../../db/prisma";
import { BookContractGenerationService } from "../../bookContract";
import { BookContractService } from "../../BookContractService";
import { StoryMacroPlanService } from "../../storyMacro/StoryMacroPlanService";
import {
  buildStoryInput,
  toBookSpec,
} from "../runtime/novelDirectorHelpers";
import { runDirectorTrackedStep } from "../projections/directorProgressTracker";
import {
  DIRECTOR_PROGRESS,
} from "../projections/novelDirectorProgress";
import type { DirectorMarkTaskRunningCallback } from "./novelDirectorPhaseTypes";

interface DirectorStoryMacroDependencies {
  storyMacroService: StoryMacroPlanService;
  bookContractService: BookContractService;
}

interface DirectorStoryMacroCallbacks {
  markDirectorTaskRunning: DirectorMarkTaskRunningCallback;
}

async function ensureDirectorConstraintEngine(
  storyMacroService: StoryMacroPlanService,
  novelId: string,
  plan: StoryMacroPlan,
): Promise<StoryMacroPlan> {
  if (plan.constraintEngine) {
    return plan;
  }

  try {
    return await storyMacroService.buildConstraintEngine(novelId);
  } catch {
    return plan;
  }
}

export async function runDirectorStoryMacroAssetPhase(input: {
  taskId: string;
  novelId: string;
  request: DirectorConfirmRequest;
  dependencies: Pick<DirectorStoryMacroDependencies, "storyMacroService">;
  callbacks: DirectorStoryMacroCallbacks;
}): Promise<StoryMacroPlan> {
  const { taskId, novelId, request, dependencies, callbacks } = input;
  const bookSpec = toBookSpec(request.candidate, request.idea, request.estimatedChapterCount);
  const storyInput = buildStoryInput(request, bookSpec);
  const storyMacroPlan = await runDirectorTrackedStep({
    taskId,
    stage: "story_macro",
    itemKey: "story_macro",
    itemLabel: "正在生成故事宏观规划",
    progress: DIRECTOR_PROGRESS.storyMacro,
    callbacks,
    run: async () => dependencies.storyMacroService.decompose(novelId, storyInput, request),
  });
  const hydratedStoryMacroPlan = await runDirectorTrackedStep({
    taskId,
    stage: "story_macro",
    itemKey: "constraint_engine",
    itemLabel: "正在构建约束引擎",
    progress: DIRECTOR_PROGRESS.constraintEngine,
    callbacks,
    run: async () => ensureDirectorConstraintEngine(
      dependencies.storyMacroService,
      novelId,
      storyMacroPlan,
    ),
  });
  return hydratedStoryMacroPlan;
}

export async function runDirectorBookContractPhase(input: {
  taskId: string;
  novelId: string;
  request: DirectorConfirmRequest;
  storyMacroPlan?: StoryMacroPlan | null;
  dependencies: DirectorStoryMacroDependencies;
  callbacks: DirectorStoryMacroCallbacks;
}): Promise<void> {
  const { taskId, novelId, request, dependencies, callbacks } = input;
  const hydratedStoryMacroPlan = input.storyMacroPlan
    ?? await dependencies.storyMacroService.getPlan(novelId);
  const bookContractDraft = await runDirectorTrackedStep({
    taskId,
    stage: "story_macro",
    itemKey: "book_contract",
    itemLabel: "正在生成 Book Contract",
    progress: DIRECTOR_PROGRESS.bookContract,
    callbacks,
    run: async () => {
      const bookSpec = toBookSpec(request.candidate, request.idea, request.estimatedChapterCount);
      const novelMeta = await prisma.novel.findUnique({
        where: { id: novelId },
        select: { bookGoalJson: true, writingLanguage: true },
      });
      const bookGoal = parseBookGoalJson(novelMeta?.bookGoalJson);
      const writingLanguage = normalizeWritingLanguage(novelMeta?.writingLanguage ?? request.writingLanguage);
      return new BookContractGenerationService().generate({
        taskId,
        novelId,
        provider: request.provider,
        model: request.model,
        temperature: request.temperature,
        promptInput: {
          idea: buildStoryInput(request, bookSpec),
          context: request,
          candidate: request.candidate,
          storyMacroPlan: hydratedStoryMacroPlan,
          targetChapterCount: request.estimatedChapterCount ?? bookSpec.targetChapterCount,
          bookGoal,
          writingLanguage,
        },
      });
    },
  });
  await dependencies.bookContractService.upsert(novelId, bookContractDraft);
}

export async function runDirectorStoryMacroPhase(input: {
  taskId: string;
  novelId: string;
  request: DirectorConfirmRequest;
  dependencies: DirectorStoryMacroDependencies;
  callbacks: DirectorStoryMacroCallbacks;
}): Promise<void> {
  const storyMacroPlan = await runDirectorStoryMacroAssetPhase(input);
  await runDirectorBookContractPhase({
    ...input,
    storyMacroPlan,
  });
}
