import { buildDirectorCompletionProfile } from "@ai-novel/shared/types/directorCompletion";
import { hasConfirmedExecutionContract } from "./confirmedExecutionContract";
import { prisma } from "../../../../db/prisma";
import { rejectLegacyManuscriptWrite } from "../../../../modules/novel/manuscript/application/ManuscriptIsolation";
import { plannerService } from "../../../planner/PlannerService";
import { ChapterPlanJITService, type ChapterPlanJITDeps } from "../../planning/ChapterPlanJITService";
import { ChapterRouteWindowService } from "../../planning/ChapterRouteWindowService";
import type { ChapterRuntimeRequestInput } from "../../runtime/chapterRuntimeSchema";
import { NovelVolumeService } from "../../volume/NovelVolumeService";
import { chapterTimelineFinalizationService } from "../../runtime/ChapterTimelineFinalizationService";
import { assertPageContractSynchronized } from "../../volume/pageContract";

export interface ChapterExecutionPreparationResult {
  status: "ready";
  mode: "manual" | "full_book_autopilot" | "director_execution";
  planId: string;
  preparedArtifacts: Array<"chapter_execution_contract" | "chapter_plan">;
}

export interface ChapterExecutionPreparationServiceDeps {
  hasConfirmedExecutionContract?: (novelId: string, runId: string, chapterId: string) => Promise<boolean>;
  assertChapterWriteAllowed?: (novelId: string, chapterId: string) => Promise<void>;
  chapterPlanJITService: Pick<ChapterPlanJITService, "ensureExecutionReady">;
  planner: Pick<typeof plannerService, "ensureChapterPlan">;
  loadEstimatedChapterCount: (novelId: string) => Promise<number | null>;
  ensureTimelineReady: (novelId: string, chapterId: string, request: ChapterRuntimeRequestInput) => Promise<void>;
}

/** Owns every planning write that must finish before context assembly starts. */
export class ChapterExecutionPreparationService {
  constructor(private readonly deps: ChapterExecutionPreparationServiceDeps) {}

  async prepare(
    novelId: string,
    chapterId: string,
    request: ChapterRuntimeRequestInput,
    directorRunId?: string,
  ): Promise<ChapterExecutionPreparationResult> {
    await this.deps.assertChapterWriteAllowed?.(novelId, chapterId);
    await this.deps.ensureTimelineReady(novelId, chapterId, request);
    const isAutopilot = request.controlPolicy?.advanceMode === "full_book_autopilot";
    const isDirectorExecution = request.controlPolicy?.advanceMode === "auto_to_execution"
      && request.controlPolicy.kickoffMode === "director_start";
    const preparedArtifacts: ChapterExecutionPreparationResult["preparedArtifacts"] = [];
    const confirmed = directorRunId && await this.deps.hasConfirmedExecutionContract?.(novelId, directorRunId, chapterId);
    if ((isAutopilot || isDirectorExecution) && !confirmed) {
      const estimatedChapterCount = await this.deps.loadEstimatedChapterCount(novelId);
      await this.deps.chapterPlanJITService.ensureExecutionReady(novelId, chapterId, {
        ...(isDirectorExecution ? { prepareRouteWindow: false } : {}),
        ...(request.executionCostMode === "fast" ? { skipContinuityReview: true } : {}),
        min: 3,
        target: 5,
        provider: request.provider,
        model: request.model,
        temperature: request.temperature,
        taskId: request.workflowTaskId,
        completionProfile: buildDirectorCompletionProfile(estimatedChapterCount ?? 80),
      });
      preparedArtifacts.push("chapter_execution_contract");
    }
    const plan = await this.deps.planner.ensureChapterPlan(novelId, chapterId,
      confirmed ? {...request, preserveExecutionContract: true} : request);
    preparedArtifacts.push("chapter_plan");
    return {
      status: "ready",
      mode: isAutopilot ? "full_book_autopilot" : isDirectorExecution ? "director_execution" : "manual",
      planId: plan.id,
      preparedArtifacts,
    };
  }
}

export function createChapterExecutionPreparationService(input: {
  ensureChapterExecutionContract?: ChapterPlanJITDeps["ensureChapterExecutionContract"];
} = {}): ChapterExecutionPreparationService {
  const volumeService = new NovelVolumeService();
  const routeWindowService = new ChapterRouteWindowService(volumeService);
  const chapterPlanJITService = new ChapterPlanJITService({
    ensureChapterExecutionContract: input.ensureChapterExecutionContract ?? ((novelId, chapterId, options) => (
      volumeService.ensureChapterExecutionContract(novelId, chapterId, options)
    )),
    ensureRouteWindow: (novelId, fromChapterOrder, options) => (
      routeWindowService.ensureRouteWindow(novelId, fromChapterOrder, options)
    ),
  });
  return new ChapterExecutionPreparationService({
    hasConfirmedExecutionContract: (novelId, runId, chapterId) => hasConfirmedExecutionContract(prisma, novelId, runId, chapterId),
    assertChapterWriteAllowed: async (novelId, chapterId) => {
      await rejectLegacyManuscriptWrite(prisma, novelId);
      await assertPageContractSynchronized(prisma, novelId, chapterId);
    },
    ensureTimelineReady: (novelId, chapterId, request) => chapterTimelineFinalizationService.ensureBeforeGeneration({ novelId, chapterId, request }),
    chapterPlanJITService,
    planner: plannerService,
    loadEstimatedChapterCount: async (novelId) => {
      const novel = await prisma.novel.findUnique({
        where: { id: novelId },
        select: { estimatedChapterCount: true },
      });
      return novel?.estimatedChapterCount ?? null;
    },
  });
}
