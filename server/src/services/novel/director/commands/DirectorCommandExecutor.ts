import { AppError } from "../../../../middleware/errorHandler";
import {assertLegacyTaskExecution} from "../../../../modules/novel/director-routing";
import { prisma } from "../../../../db/prisma";
import { NovelWorkflowService } from "../../workflow/NovelWorkflowService";
import type { TaskWriteGuard } from "../../workflow/NovelWorkflowStoreService";
import { DirectorCommandInterpreter } from "./DirectorCommandInterpreter";
import { DirectorCommandService } from "./DirectorCommandService";
import type { DirectorCommandPayload } from "./DirectorCommandServiceHelpers";
import { DirectorStateStore } from "../DirectorStateStore";
import { DirectorTaskStateWriter } from "../state";
import { DirectorStateReader, type DirectorTaskRunState } from "../state/DirectorStateReader";
import { NovelDirectorService } from "../NovelDirectorService";
import {
  getDirectorInputFromSeedPayload,
} from "../runtime/novelDirectorHelpers";
import type { DirectorTakeoverRequest } from "@ai-novel/shared/types/novelDirector";

export type DirectorCommandExecutionOutcome = "completed" | "cancelled";

export class DirectorCommandExecutor {
  private readonly directorService: NovelDirectorService;
  private readonly workflowService: NovelWorkflowService;
  private readonly commandService: DirectorCommandService;
  private readonly interpreter: DirectorCommandInterpreter;
  private readonly stateStore: DirectorStateStore;

  constructor(deps: {
    directorService?: NovelDirectorService;
    workflowService?: NovelWorkflowService;
    commandService?: DirectorCommandService;
    interpreter?: DirectorCommandInterpreter;
    stateStore?: DirectorStateStore;
    taskWriteGuard?: TaskWriteGuard;
  } = {}) {
    this.directorService = deps.directorService ?? new NovelDirectorService({ taskWriteGuard: deps.taskWriteGuard });
    this.workflowService = deps.workflowService ?? new NovelWorkflowService(deps.taskWriteGuard);
    this.commandService = deps.commandService ?? new DirectorCommandService(this.workflowService);
    this.interpreter = deps.interpreter ?? new DirectorCommandInterpreter();
    this.stateStore = deps.stateStore ?? new DirectorStateStore();
  }

  async execute(commandId: string, options: {openingOnly?: boolean} = {}): Promise<DirectorCommandExecutionOutcome> {
    const command = await this.commandService.getCommandById(commandId);
    if (!command) {
      throw new AppError("Director command not found.", 404, { uiMessage: { key: "serviceErrors:directorCommandNotFound" } });
    }
    await assertLegacyTaskExecution(command.taskId, command.commandType, options.openingOnly === true);
    const payload = this.commandService.parseCommandPayload(command);
    return this.dispatch(command, payload, options);
  }

  async dispatch(
    command: NonNullable<Awaited<ReturnType<DirectorCommandService["getCommandById"]>>>,
    payload: DirectorCommandPayload,
    options: {openingOnly?: boolean} = {},
  ): Promise<DirectorCommandExecutionOutcome> {
    await assertLegacyTaskExecution(command.taskId, command.commandType, options.openingOnly === true);
    const pipelineCommand = this.interpreter.interpret(command, payload);
    const state = await this.stateStore.readTaskState(pipelineCommand.taskId);
    if (!state) {
      throw new AppError("Director workflow task not found.", 404, { uiMessage: { key: "serviceErrors:directorWorkflowTaskNotFound" } });
    }
    await this.stateStore.recordPipelineDispatch({
      taskId: pipelineCommand.taskId,
      novelId: pipelineCommand.novelId ?? state.task.novelId,
      runtimeId: state.runtime?.id ?? null,
      commandType: pipelineCommand.intent,
      summary: "导演任务已进入单轨执行管线。",
    });

    // The V2 opening adapter checks the lease before persisting failures.
    const failureOwner = options.openingOnly ? "opening_command" : "workflow";
    switch (pipelineCommand.intent) {
      case "cancel":
        await new DirectorTaskStateWriter(this.workflowService).markCancelled(pipelineCommand.taskId);
        return "cancelled";
      case "generate_candidates": {
        const request = pipelineCommand.payload.candidatesRequest;
        if (!request) {
          throw new AppError("Director candidate generation payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorCandidateGenerationPayloadIsMissing" } });
        }
        const result = await this.directorService.generateCandidates({
          ...request,
          workflowTaskId: pipelineCommand.taskId,
        }, failureOwner);
        await this.recordCommandResult(pipelineCommand.taskId, pipelineCommand.id, result, {
          batches: [result.batch],
          candidateStage: null,
        }, true);
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      case "refine_candidates": {
        const request = pipelineCommand.payload.refinementRequest;
        if (!request) {
          throw new AppError("Director candidate refinement payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorCandidateRefinementPayloadIsMissing" } });
        }
        const result = await this.directorService.refineCandidates({
          ...request,
          workflowTaskId: pipelineCommand.taskId,
        }, failureOwner);
        await this.recordCommandResult(pipelineCommand.taskId, pipelineCommand.id, result, {
          batches: request.previousBatches.concat(result.batch),
          candidateStage: null,
        }, true);
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      case "patch_candidate": {
        const request = pipelineCommand.payload.candidatePatchRequest;
        if (!request) {
          throw new AppError("Director candidate patch payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorCandidatePatchPayloadIsMissing" } });
        }
        const result = await this.directorService.patchCandidate({
          ...request,
          workflowTaskId: pipelineCommand.taskId,
        }, failureOwner);
        const nextBatches = request.previousBatches.some((batch) => batch.id === result.batch.id)
          ? request.previousBatches.map((batch) => (batch.id === result.batch.id ? result.batch : batch))
          : request.previousBatches.concat(result.batch);
        await this.recordCommandResult(pipelineCommand.taskId, pipelineCommand.id, result, {
          batches: nextBatches,
          candidateStage: null,
        }, true);
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      case "refine_titles": {
        const request = pipelineCommand.payload.titleRefineRequest;
        if (!request) {
          throw new AppError("Director title refinement payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorTitleRefinementPayloadIsMissing" } });
        }
        const result = await this.directorService.refineCandidateTitleOptions({
          ...request,
          workflowTaskId: pipelineCommand.taskId,
        }, failureOwner);
        const nextBatches = request.previousBatches.some((batch) => batch.id === result.batch.id)
          ? request.previousBatches.map((batch) => (batch.id === result.batch.id ? result.batch : batch))
          : request.previousBatches.concat(result.batch);
        await this.recordCommandResult(pipelineCommand.taskId, pipelineCommand.id, result, {
          batches: nextBatches,
          candidateStage: null,
        }, true);
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      case "confirm_candidate":
        if (!pipelineCommand.payload.confirmRequest) {
          throw new AppError("Director confirm command payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorConfirmCommandPayloadIsMissing" } });
        }
        await this.directorService.confirmCandidate({
          ...pipelineCommand.payload.confirmRequest,
          workflowTaskId: pipelineCommand.taskId,
        });
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      case "takeover": {
        const request = pipelineCommand.takeoverRequest;
        if (!request) {
          throw new AppError("Director takeover command payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorTakeoverCommandPayloadIsMissing" } });
        }
        await this.directorService.startTakeover(request, {
          workflowTaskId: pipelineCommand.taskId,
        });
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      case "repair_chapter_titles":
        await this.directorService.executeChapterTitleRepair(pipelineCommand.taskId, {
          volumeId: pipelineCommand.payload.volumeId,
        });
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      case "policy_update": {
        const request = pipelineCommand.payload.policyUpdateRequest;
        if (!request) {
          throw new AppError("Director policy update payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorPolicyUpdatePayloadIsMissing" } });
        }
        const snapshot = await this.directorService.updateRuntimePolicy(pipelineCommand.taskId, {
          mode: request.mode,
          patch: {
            mayOverwriteUserContent: request.mayOverwriteUserContent,
            allowExpensiveReview: request.allowExpensiveReview,
            modelTier: request.modelTier,
          },
        });
        await this.recordCommandResult(pipelineCommand.taskId, pipelineCommand.id, { snapshot });
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      case "workspace_analysis": {
        const request = pipelineCommand.payload.workspaceAnalysisRequest;
        if (!request?.novelId) {
          throw new AppError("Director workspace analysis payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorWorkspaceAnalysisPayloadIsMissing" } });
        }
        const analysis = await this.directorService.analyzeRuntimeWorkspace(request.novelId, {
          workflowTaskId: request.workflowTaskId ?? pipelineCommand.taskId,
          includeAiInterpretation: request.includeAiInterpretation,
        });
        await this.recordCommandResult(pipelineCommand.taskId, pipelineCommand.id, { analysis });
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      case "manual_edit_impact": {
        const request = pipelineCommand.payload.manualEditImpactRequest;
        if (!request?.novelId) {
          throw new AppError("Director manual edit impact payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorManualEditImpactPayloadIsMissing" } });
        }
        const impact = await this.directorService.evaluateManualEditImpact(request.novelId, {
          workflowTaskId: request.workflowTaskId ?? pipelineCommand.taskId,
          chapterId: request.chapterId,
          includeAiInterpretation: request.includeAiInterpretation,
        });
        await this.recordCommandResult(pipelineCommand.taskId, pipelineCommand.id, { impact });
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      case "calibrate_step": {
        const request = pipelineCommand.payload.stepCalibrationRequest;
        if (!request) {
          throw new AppError("Director step calibration payload is missing.", 400, { uiMessage: { key: "serviceErrors:directorStepCalibrationPayloadIsMissing" } });
        }
        const result = await this.directorService.calibrateStep(pipelineCommand.taskId, request);
        await this.recordCommandResult(pipelineCommand.taskId, pipelineCommand.id, { calibration: result });
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      case "accept_manual_changes_and_continue":
      case "continue":
      case "resume_from_checkpoint":
      case "retry":
      case "approve_gate": {
        const takeoverRequest = await this.resolveContextlessTakeoverRecovery(pipelineCommand.taskId);
        if (takeoverRequest) {
          await this.directorService.startTakeover(takeoverRequest, {
            workflowTaskId: pipelineCommand.taskId,
          });
          return this.resolveCommandOutcome(pipelineCommand.taskId);
        }
        await this.directorService.executeContinueTask(pipelineCommand.taskId, {
          ...pipelineCommand.payload,
          continuationMode: pipelineCommand.intent === "approve_gate" ? "resume" : pipelineCommand.payload.continuationMode,
          forceResume: true,
        });
        return this.resolveCommandOutcome(pipelineCommand.taskId);
      }
      default:
        throw new AppError(`Unsupported director command type: ${pipelineCommand.intent}`, 400, { uiMessage: { key: "serviceErrors:unsupportedDirectorCommandType", params: { value: String(pipelineCommand.intent) } } });
    }
  }

  private async resolveCommandOutcome(taskId: string): Promise<DirectorCommandExecutionOutcome> {
    const row = await this.workflowService.getTaskByIdWithoutHealing(taskId).catch(() => null);
    return row?.status === "cancelled" || row?.cancelRequestedAt ? "cancelled" : "completed";
  }

  private async resolveContextlessTakeoverRecovery(taskId: string): Promise<DirectorTakeoverRequest | null> {
    const directorTaskData = await new DirectorStateReader().readTaskDataById(taskId) ?? {};
    if (getDirectorInputFromSeedPayload(directorTaskData)) {
      return null;
    }
    return this.commandService.getLatestTakeoverRequestForTask(taskId);
  }

  private async recordCommandResult(
    taskId: string,
    commandId: string,
    result: unknown,
    statePatch: Partial<DirectorTaskRunState> = {},
    candidateSelectionReady = false,
  ): Promise<void> {
    const currentState = await new DirectorStateReader().readTaskStateById(taskId);
    if (!currentState) {
      return;
    }
    const current = currentState.run.directorCommandResults ?? {};
    const directorCommandResults = {
      ...current,
      [commandId]: {
        result,
        completedAt: new Date().toISOString(),
      },
    };
    await new DirectorTaskStateWriter(this.workflowService).updateDirectorRunState(taskId, {
      ...statePatch,
      directorCommandResults,
    }, {
        ...(candidateSelectionReady
          ? {
            status: "waiting_approval",
            currentStage: "AI 自动导演",
            currentItemKey: "candidate_selection_required",
            currentItemLabel: "书级方向已准备好，请选择一套继续",
            progress: 0.18,
            checkpointType: "candidate_selection_required",
            checkpointSummary: "AI 已生成可选的书级方向。",
          }
          : {}),
        heartbeatAt: new Date(),
    });
  }
}
