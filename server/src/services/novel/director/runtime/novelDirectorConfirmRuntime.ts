import { DirectorTaskStateWriter } from "../state";
import {
  CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION,
  requireAdoptedCreativeCarryoverContract,
  resolveCreativeCarryoverCloseness,
  serializeCreativeCarryoverContract,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import {
  DEFAULT_DIRECTOR_STARTUP_PREPARATION,
  isFullBookAutopilotRunMode,
} from "@ai-novel/shared/types/novelDirector";
import type {
  BookSpec,
  DirectorConfirmApiResponse,
  DirectorConfirmRequest,
} from "@ai-novel/shared/types/novelDirector";
import { buildDirectorCompletionProfile } from "@ai-novel/shared/types/directorCompletion";
import type { NovelContextService } from "../../NovelContextService";
import type { NovelWorkflowService } from "../../workflow/NovelWorkflowService";
import {
  buildNovelEditResumeTarget,
} from "../../workflow/novelWorkflow.shared";
import { DirectorStateReader, toDirectorTaskDataView } from "../state/DirectorStateReader";
import { novelFramingSuggestionService } from "../../NovelFramingSuggestionService";
import { resolveDirectorBookFraming } from "./novelDirectorFraming";
import {
  applyDirectorRunModeContract,
  buildDirectorSessionState,
  normalizeDirectorRunMode,
  toBookSpec,
  type DirectorWorkflowSeedPayload,
} from "./novelDirectorHelpers";
import { DIRECTOR_PROGRESS } from "../projections/novelDirectorProgress";
import type { DirectorRuntimeService } from "./DirectorRuntimeService";
import type { NovelDirectorRuntimeOrchestrator } from "./novelDirectorRuntimeOrchestrator";
import type { NovelDirectorPipelineRuntime } from "../novelDirectorPipelineRuntime";
import { getDirectorConfirmNovelCreateStepModule } from "../workflowStepRuntime/directorWorkflowStepModules";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { writingPlatformRecommendationPrompt } from "../../../../prompting/prompts/novel/writingPlatformRecommendation.prompts";
import { writingPlatformProfileService } from "../../../../modules/novel/writing-platform";
import { prisma } from "../../../../db/prisma";
import { directorIssuePolicyService } from "../issues/DirectorIssuePolicyService";
import { novelCreateResourceRecommendationService } from "../../NovelCreateResourceRecommendationService";
import { referenceStyleBindingService } from "../reference";

type WorkflowTaskSnapshot = Awaited<ReturnType<NovelWorkflowService["getTaskByIdWithoutHealing"]>>;

const DIRECTOR_CONFIRM_DUPLICATE_WAIT_MS = 150;
const DIRECTOR_CONFIRM_DUPLICATE_ATTEMPTS = 20;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class NovelDirectorConfirmRuntime {
  constructor(private readonly deps: {
    workflowService: NovelWorkflowService;
    novelContextService: NovelContextService;
    directorRuntime: DirectorRuntimeService;
    runtimeOrchestrator: NovelDirectorRuntimeOrchestrator;
    pipelineRuntime: NovelDirectorPipelineRuntime;
    buildDirectorSeedPayload: (
      input: DirectorConfirmRequest,
      novelId: string | null,
      extra?: Record<string, unknown>,
    ) => Record<string, unknown>;
    enrichDirectorStyleContext: (input: DirectorConfirmRequest) => Promise<DirectorConfirmRequest>;
    ensurePrimaryNovelStyleBinding: (novelId: string, styleProfileId: string | null | undefined) => Promise<void>;
    withWorkflowTaskUsage: <T>(workflowTaskId: string | null | undefined, runner: () => Promise<T>) => Promise<T>;
    scheduleBackgroundRun: (taskId: string, runner: () => Promise<void>) => void;
  }) {}

  async confirmCandidate(input: DirectorConfirmRequest): Promise<DirectorConfirmApiResponse> {
    const resolvedInput = applyDirectorRunModeContract({
      ...await this.deps.enrichDirectorStyleContext(input),
      runMode: "full_book_autopilot" as const,
      startupPreparation: input.startupPreparation ?? DEFAULT_DIRECTOR_STARTUP_PREPARATION,
      completionProfile: input.completionProfile
        ?? buildDirectorCompletionProfile(input.estimatedChapterCount ?? input.candidate.targetChapterCount),
    });
    const runMode = "full_book_autopilot" as const;
    const title = resolvedInput.candidate.workingTitle.trim() || resolvedInput.title?.trim() || "未命名项目";
    const description = resolvedInput.description?.trim() || resolvedInput.candidate.logline.trim();
    const bookSpec = toBookSpec(
      resolvedInput.candidate,
      resolvedInput.idea,
      resolvedInput.estimatedChapterCount,
    );
    const existingTask = resolvedInput.workflowTaskId?.trim()
      ? await this.deps.workflowService.getTaskByIdWithoutHealing(resolvedInput.workflowTaskId.trim())
      : null;
    if (existingTask && existingTask.lane !== "auto_director") {
      throw new Error("Candidate confirmation requires an auto director task.");
    }
    // Repeated confirmations must reach the creation claim without rewriting the
    // winner's contract, including the interval before the novel is attached.
    const workflowTask = existingTask ?? await new DirectorTaskStateWriter(this.deps.workflowService).initializeTask({
      workflowTaskId: resolvedInput.workflowTaskId,
      lane: "auto_director",
      title,
      directorState: this.deps.buildDirectorSeedPayload({ ...resolvedInput, runMode }, null, {
        startupPreparation: resolvedInput.startupPreparation,
        directorSession: buildDirectorSessionState({
          runMode,
          phase: "candidate_selection",
          isBackgroundRunning: false,
        }),
      }),
    });
    const expectedCarryoverMode = resolvedInput.writingMode === "continuation" && resolvedInput.continuationBookAnalysisId
      ? "continuation" as const
      : resolvedInput.referenceBookAnalysisId ? "adaptation" as const : "";
    const adoptedCarryover = workflowTask.novelId ? null : requireAdoptedCreativeCarryoverContract(
      (await new DirectorStateReader().readTaskDataById(workflowTask.id) as DirectorWorkflowSeedPayload | null)?.creativeCarryoverContract,
      expectedCarryoverMode,
      expectedCarryoverMode === "continuation"
        ? resolvedInput.continuationBookAnalysisId
        : resolvedInput.referenceBookAnalysisId,
      resolvedInput.referenceClosenessMode ?? undefined,
    );
    await this.deps.directorRuntime.initializeRun({
      taskId: workflowTask.id,
      novelId: workflowTask.novelId,
      entrypoint: "candidate_confirm",
      policyMode: this.resolveInitialPolicyMode(runMode),
      summary: "自动导演确认方案后进入统一运行时。",
    });

    if (workflowTask.novelId) {
      await this.deps.ensurePrimaryNovelStyleBinding(workflowTask.novelId, resolvedInput.styleProfileId);
      return this.buildExistingConfirmResponse(workflowTask, resolvedInput, bookSpec);
    }

    const novelCreationClaim = await this.deps.workflowService.claimAutoDirectorNovelCreation(workflowTask.id, {
      itemLabel: "正在创建小说项目",
      progress: DIRECTOR_PROGRESS.novelCreate,
    });
    if (novelCreationClaim.status === "attached") {
      const attachedTask = novelCreationClaim.task;
      if (!attachedTask) {
        throw new Error("自动导演确认链缺少已附着的任务快照。");
      }
      if (attachedTask.novelId) {
        await this.deps.directorRuntime.initializeRun({
          taskId: workflowTask.id,
          novelId: attachedTask.novelId,
          entrypoint: "candidate_confirm",
          policyMode: this.resolveInitialPolicyMode(runMode),
          summary: "自动导演复用已创建的小说项目并进入统一运行时。",
        });
        await this.deps.ensurePrimaryNovelStyleBinding(attachedTask.novelId, resolvedInput.styleProfileId);
      }
      return this.buildExistingConfirmResponse(attachedTask, resolvedInput, bookSpec);
    }
    if (novelCreationClaim.status === "in_progress") {
      const existingTask = await this.waitForExistingConfirmedNovel(workflowTask.id);
      if (existingTask?.novelId) {
        await this.deps.directorRuntime.initializeRun({
          taskId: workflowTask.id,
          novelId: existingTask.novelId,
          entrypoint: "candidate_confirm",
          policyMode: this.resolveInitialPolicyMode(runMode),
          summary: "自动导演复用正在创建完成的小说项目并进入统一运行时。",
        });
        await this.deps.ensurePrimaryNovelStyleBinding(existingTask.novelId, resolvedInput.styleProfileId);
        return this.buildExistingConfirmResponse(existingTask, resolvedInput, bookSpec);
      }
      if (existingTask?.status === "failed" || existingTask?.status === "cancelled") {
        throw new Error(existingTask.lastError?.trim() || "当前导演建书流程已中断，请重新尝试。");
      }
      throw new Error("当前导演方案正在创建小说，请勿重复提交。");
    }

    try {
      return await this.deps.withWorkflowTaskUsage(workflowTask.id, async () => {
        const resolvedBookFraming = await resolveDirectorBookFraming({
          context: resolvedInput,
          title,
          description,
          suggest: (suggestInput) => novelFramingSuggestionService.suggest({
            ...suggestInput,
            provider: resolvedInput.provider,
            model: resolvedInput.model,
            temperature: resolvedInput.temperature,
          }),
        });
        const directorInput: DirectorConfirmRequest = {
          ...resolvedInput,
          ...resolvedBookFraming,
          runMode,
        };
        const foundation = await novelCreateResourceRecommendationService.resolveRequired({
          title,
          description,
          targetAudience: resolvedBookFraming.targetAudience,
          bookSellingPoint: resolvedBookFraming.bookSellingPoint,
          competingFeel: resolvedBookFraming.competingFeel,
          first30ChapterPromise: resolvedBookFraming.first30ChapterPromise,
          commercialTags: resolvedBookFraming.commercialTags,
          genreId: directorInput.genreId || directorInput.candidate.productionFoundation?.genre.id,
          primaryStoryModeId: directorInput.primaryStoryModeId || directorInput.candidate.productionFoundation?.primaryStoryMode.id,
          secondaryStoryModeId: directorInput.secondaryStoryModeId || directorInput.candidate.productionFoundation?.secondaryStoryMode?.id,
          writingLanguage: directorInput.writingLanguage,
          writingMode: directorInput.writingMode,
          projectMode: directorInput.projectMode,
          narrativePov: directorInput.narrativePov,
          pacePreference: directorInput.pacePreference,
          styleTone: directorInput.styleTone,
          emotionIntensity: directorInput.emotionIntensity,
          aiFreedom: directorInput.aiFreedom,
          powerSystemPreference: directorInput.powerSystemPreference,
          provider: directorInput.provider,
          model: directorInput.model,
          temperature: directorInput.temperature,
        });
        const resolvedDirectorInput: DirectorConfirmRequest = {
          ...directorInput,
          genreId: foundation.genreId,
          primaryStoryModeId: foundation.primaryStoryModeId,
          secondaryStoryModeId: foundation.secondaryStoryModeId,
          candidate: {
            ...directorInput.candidate,
            productionFoundation: foundation.recommendation,
          },
        };
        const selectedPlatform = resolvedDirectorInput.writingPlatformPreference && resolvedDirectorInput.writingPlatformPreference !== "ai_recommend"
          ? resolvedDirectorInput.writingPlatformPreference
          : resolvedDirectorInput.candidate.recommendedWritingPlatform
            ? resolvedDirectorInput.candidate.recommendedWritingPlatform
            : (await runStructuredPrompt({
            asset: writingPlatformRecommendationPrompt,
            promptInput: {
              narrativeForm: "long_novel",
              title,
              description,
              targetAudience: resolvedBookFraming.targetAudience,
              bookSellingPoint: resolvedBookFraming.bookSellingPoint,
              styleTone: resolvedDirectorInput.styleTone,
              originalIdea: resolvedDirectorInput.idea,
            },
            options: {
              taskId: workflowTask.id,
              entrypoint: "auto_director",
              stage: "writing_platform_recommend",
              writingLanguage: resolvedDirectorInput.writingLanguage,
              temperature: 0.25,
            },
            })).output.platform;
        const latestTask = await this.deps.workflowService.getTaskByIdWithoutHealing(workflowTask.id);
        if (!latestTask || latestTask.status === "cancelled" || latestTask.cancelRequestedAt) {
          throw new Error("WORKFLOW_TASK_CANCELLED");
        }
        const platformSnapshot = await writingPlatformProfileService.snapshot(selectedPlatform, "long_novel");

        // Only the creation-claim owner finalizes the complete startup contract.
        // Attachment closes this boundary; subsequent progress writes are run-only.
        await new DirectorTaskStateWriter(this.deps.workflowService).initializeTask({
          workflowTaskId: workflowTask.id,
          lane: "auto_director",
          title,
          directorState: this.deps.buildDirectorSeedPayload(resolvedDirectorInput, null, {
            startupPreparation: resolvedDirectorInput.startupPreparation,
            creativeCarryoverContract: adoptedCarryover,
            directorSession: buildDirectorSessionState({
              runMode,
              phase: "candidate_selection",
              isBackgroundRunning: false,
            }),
          }),
        }, { replaceLaunchContract: "candidate_confirmation" });

        const novelCreateModule = getDirectorConfirmNovelCreateStepModule();
        const createdNovel = await this.deps.runtimeOrchestrator.runStepModule({
          module: novelCreateModule,
          taskId: workflowTask.id,
          targetId: workflowTask.id,
          runner: async () => {
            await new DirectorTaskStateWriter(this.deps.workflowService).markRunning(workflowTask.id, {
              stage: "auto_director",
              itemKey: "novel_create",
              itemLabel: "正在创建小说项目",
              progress: DIRECTOR_PROGRESS.novelCreate,
            });
            const novel = await this.deps.novelContextService.createNovel({
              title,
              description,
              targetAudience: resolvedBookFraming.targetAudience,
              bookSellingPoint: resolvedBookFraming.bookSellingPoint,
              competingFeel: resolvedBookFraming.competingFeel,
              first30ChapterPromise: resolvedBookFraming.first30ChapterPromise,
              commercialTags: resolvedBookFraming.commercialTags,
              genreId: resolvedDirectorInput.genreId,
              primaryStoryModeId: resolvedDirectorInput.primaryStoryModeId,
              secondaryStoryModeId: resolvedDirectorInput.secondaryStoryModeId,
              worldId: resolvedInput.worldId?.trim() || undefined,
              writingLanguage: resolvedDirectorInput.writingLanguage,
              writingMode: resolvedInput.writingMode,
              projectMode: resolvedInput.projectMode,
              narrativePov: resolvedInput.narrativePov,
              pacePreference: resolvedInput.pacePreference,
              styleTone: resolvedInput.styleTone?.trim() || undefined,
              emotionIntensity: resolvedInput.emotionIntensity,
              aiFreedom: resolvedInput.aiFreedom,
              postGenerationStyleReviewEnabled: resolvedInput.postGenerationStyleReviewEnabled,
              defaultChapterLength: resolvedInput.defaultChapterLength,
              estimatedChapterCount: resolvedInput.estimatedChapterCount ?? bookSpec.targetChapterCount,
              projectStatus: resolvedInput.projectStatus,
              storylineStatus: resolvedInput.storylineStatus,
              outlineStatus: resolvedInput.outlineStatus,
              resourceReadyScore: resolvedInput.resourceReadyScore,
              sourceNovelId: resolvedInput.sourceNovelId ?? undefined,
              sourceKnowledgeDocumentId: resolvedInput.sourceKnowledgeDocumentId ?? undefined,
              continuationBookAnalysisId: resolvedInput.continuationBookAnalysisId ?? undefined,
              continuationBookAnalysisSections: resolvedInput.continuationBookAnalysisSections ?? undefined,
              referenceBookAnalysisId: resolvedInput.referenceBookAnalysisId ?? undefined,
              referenceBookAnalysisSections: resolvedInput.referenceBookAnalysisSections ?? undefined,
              creativeCarryoverContractJson: adoptedCarryover
                ? serializeCreativeCarryoverContract(adoptedCarryover)
                : null,
              creativeCarryoverContractSchemaVersion: adoptedCarryover
                ? CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION
                : null,
            });
            await this.deps.workflowService.attachNovelToTask(workflowTask.id, novel.id, "project_setup");
            return novel;
          },
          collectArtifacts: async (novel) => {
            if (!novel?.id) {
              return [];
            }
            const analysis = await this.deps.directorRuntime.analyzeWorkspace({
              novelId: novel.id,
              workflowTaskId: workflowTask.id,
              includeAiInterpretation: false,
            }).catch(() => null);
            return analysis?.inventory.artifacts ?? [];
          },
        });
        if (!createdNovel?.id) {
          throw new Error("自动导演建书节点没有返回小说项目。");
        }
        const executionDirectorInput: DirectorConfirmRequest = resolvedDirectorInput;
        await prisma.novel.update({
          where: { id: createdNovel.id },
          data: {
            writingPlatform: selectedPlatform,
            writingPlatformProfileVersion: platformSnapshot.profileVersion,
            writingPlatformSnapshotJson: JSON.stringify(platformSnapshot),
          },
        });
        if (executionDirectorInput.issueGovernanceVersion === 1 && executionDirectorInput.issuePolicy) {
          await directorIssuePolicyService.saveNovelOverride(createdNovel.id, executionDirectorInput.issuePolicy);
        }
        await this.deps.ensurePrimaryNovelStyleBinding(createdNovel.id, resolvedInput.styleProfileId);
        if (resolvedInput.referenceBookAnalysisId && resolvedInput.writingMode !== "continuation" && !resolvedInput.styleProfileId) {
          await referenceStyleBindingService.scheduleOrBindForNovel({
            novelId: createdNovel.id, referenceBookAnalysisId: resolvedInput.referenceBookAnalysisId,
            writingMode: resolvedInput.writingMode,
            closenessMode: adoptedCarryover ? resolveCreativeCarryoverCloseness(adoptedCarryover) : resolvedInput.referenceClosenessMode,
            provider: executionDirectorInput.provider, model: executionDirectorInput.model,
          });
        }
        const directorSession = buildDirectorSessionState({
          runMode,
          phase: "story_macro",
          isBackgroundRunning: true,
        });
        const resumeTarget = buildNovelEditResumeTarget({
          novelId: createdNovel.id,
          taskId: workflowTask.id,
          stage: "story_macro",
        });
        await new DirectorTaskStateWriter(this.deps.workflowService).updateDirectorRunStateFromTaskData(
          workflowTask.id,
          this.deps.buildDirectorSeedPayload(executionDirectorInput, createdNovel.id, {
            startupPreparation: executionDirectorInput.startupPreparation,
            directorSession,
            resumeTarget,
          }),
          { title },
        );
        await this.deps.directorRuntime.initializeRun({
          taskId: workflowTask.id,
          novelId: createdNovel.id,
          entrypoint: "candidate_confirm",
          policyMode: this.resolveInitialPolicyMode(runMode),
          summary: "自动导演已创建小说项目并进入统一运行时。",
        });
        await this.deps.runtimeOrchestrator.markRunning(
          workflowTask.id,
          "story_macro",
          "book_contract",
          "正在准备 Book Contract 与故事宏观规划",
          DIRECTOR_PROGRESS.bookContract,
        );
        this.deps.scheduleBackgroundRun(workflowTask.id, async () => {
          await this.deps.pipelineRuntime.runPipeline({
            taskId: workflowTask.id,
            novelId: createdNovel.id,
            input: executionDirectorInput,
            startPhase: "story_macro",
            scope: "book",
            approveCurrentGate: isFullBookAutopilotRunMode(runMode),
            approveAutoExecutionScope: isFullBookAutopilotRunMode(runMode),
          });
        });
        const novel = await this.deps.novelContextService.getNovelById(createdNovel.id) as unknown as DirectorConfirmApiResponse["novel"];
        const seededPlanDigests = {
          book: null,
          arcs: [],
          chapters: [],
        };

        return {
          novel,
          storyMacroPlan: null,
          bookSpec,
          batch: {
            id: input.batchId,
            round: input.round,
          },
          createdChapterCount: 0,
          createdArcCount: 0,
          workflowTaskId: workflowTask.id,
          directorSession,
          resumeTarget,
          plans: seededPlanDigests,
          seededPlans: seededPlanDigests,
        };
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "自动导演确认链执行失败。";
      await new DirectorTaskStateWriter(this.deps.workflowService).markFailed(workflowTask.id, message);
      throw error;
    }
  }

  private resolveInitialPolicyMode(runMode: DirectorConfirmRequest["runMode"]) {
    if (runMode === "stage_review") {
      return "run_next_step" as const;
    }
    if (isFullBookAutopilotRunMode(runMode)) {
      return "auto_safe_scope" as const;
    }
    return "run_until_gate" as const;
  }

  private async buildExistingConfirmResponse(
    task: WorkflowTaskSnapshot,
    input: DirectorConfirmRequest,
    bookSpec: BookSpec,
  ): Promise<DirectorConfirmApiResponse> {
    if (!task?.novelId) {
      throw new Error("自动导演确认链缺少已创建的小说项目。");
    }
    const novel = await this.deps.novelContextService.getNovelById(task.novelId) as unknown as DirectorConfirmApiResponse["novel"];
    if (!novel) {
      throw new Error("自动导演确认链未能读取已创建的小说项目。");
    }
    const storedState = await new DirectorStateReader().readTaskStateById(task.id);
    const directorTaskData = (storedState ? toDirectorTaskDataView(storedState) : {}) as DirectorWorkflowSeedPayload;
    const directorSession = directorTaskData.directorSession ?? buildDirectorSessionState({
      runMode: normalizeDirectorRunMode(input.runMode),
      phase: "story_macro",
      isBackgroundRunning: true,
    });
    const resumeTarget = storedState?.run.resumeTarget ?? buildNovelEditResumeTarget({
      novelId: task.novelId,
      taskId: task.id,
      stage: "story_macro",
    });
    const seededPlanDigests = {
      book: null,
      arcs: [],
      chapters: [],
    };

    return {
      novel,
      storyMacroPlan: null,
      bookSpec,
      batch: {
        id: input.batchId,
        round: input.round,
      },
      createdChapterCount: 0,
      createdArcCount: 0,
      workflowTaskId: task.id,
      directorSession,
      resumeTarget,
      plans: seededPlanDigests,
      seededPlans: seededPlanDigests,
    };
  }

  private async waitForExistingConfirmedNovel(taskId: string): Promise<WorkflowTaskSnapshot> {
    for (let attempt = 0; attempt < DIRECTOR_CONFIRM_DUPLICATE_ATTEMPTS; attempt += 1) {
      const task = await this.deps.workflowService.getTaskByIdWithoutHealing(taskId);
      if (!task || task.novelId || task.status === "failed" || task.status === "cancelled") {
        return task;
      }
      await sleep(DIRECTOR_CONFIRM_DUPLICATE_WAIT_MS);
    }
    return this.deps.workflowService.getTaskByIdWithoutHealing(taskId);
  }
}
