import type { Prisma } from "@prisma/client";
import { AppError } from "../../../../middleware/errorHandler";
import { candidateStoryFields } from "@ai-novel/shared/types/director/candidateReview";
import {
  parseCreativeCarryoverContract,
  resolveCreativeCarryoverCloseness,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import type { DirectorLLMOptions } from "@ai-novel/shared/types/novelDirector";
import { NovelWorkflowService } from "../../workflow/NovelWorkflowService";
import type {
  NovelWorkflowTaskUpdateArgs,
  NovelWorkflowTaskUpdateManyArgs,
} from "../../workflow/NovelWorkflowStoreService";
import {
  mergeDirectorTaskRunState,
  readDirectorTaskState,
  serializeDirectorTaskState,
  splitDirectorTaskState,
  type DirectorTaskDataView,
  type DirectorTaskState,
} from "./DirectorStateReader";

type WorkflowDelegateName =
  | "getTaskById"
  | "bootstrapTask"
  | "markTaskRunning"
  | "markTaskWaitingApproval"
  | "recordCandidateSelectionRequired"
  | "retryTask"
  | "recordCheckpoint"
  | "markTaskFailed"
  | "cancelTask"
  | "requeueTaskForRecovery"
  | "updateTaskWithRetry"
  | "updateTaskManyWithRetry";

export type DirectorTaskStateWorkflowPort = Partial<Pick<NovelWorkflowService, WorkflowDelegateName>>;

type WorkflowBootstrapInput = Parameters<NovelWorkflowService["bootstrapTask"]>[0];

export type DirectorTaskInitializationInput = Omit<WorkflowBootstrapInput, "seedPayload"> & {
  directorVersion?: "v1" | "v2";
  directorState?: DirectorTaskState | Record<string, unknown>;
};

export interface DirectorTaskInitializationOptions {
  prepareOpeningCommand?: boolean;
  replaceLaunchContract?: "takeover" | "candidate_confirmation";
  /** Explicit adoption only; ordinary generation/retry must preserve the saved reference. */
  updateCandidateReference?: boolean;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? String(value);
}

function normalizeLaunchLlm(launch: DirectorTaskState["launch"]): {
  provider?: DirectorLLMOptions["provider"];
  model?: string;
  temperature?: number;
} {
  return {
    provider: typeof launch.provider === "string" && launch.provider.trim()
      ? launch.provider.trim() as DirectorLLMOptions["provider"]
      : undefined,
    model: typeof launch.model === "string" && launch.model.trim()
      ? launch.model.trim()
      : undefined,
    temperature: typeof launch.temperature === "number" && Number.isFinite(launch.temperature)
      ? launch.temperature
      : undefined,
  };
}

function findLaunchContractConflict(
  current: DirectorTaskState,
  incoming: DirectorTaskState,
  allowMissingFields: boolean,
  allowCandidateReferenceUpdate = false,
): string | null {
  const currentLaunch = current.launch as unknown as Record<string, unknown>;
  // Candidate-generation tasks can predate the final novel input. A missing
  // contract field may be finalized only before the task is bound to a novel.
  // Unknown legacy payload is compatibility context, not a typed contract.
  for (const [key, value] of Object.entries(incoming.launch)) {
    if (key === "legacyContext") continue;
    if (currentLaunch[key] === undefined && allowMissingFields) continue;
    if (key === "writingLanguage" && allowMissingFields && !current.launch.directorInput) continue;
    if (allowCandidateReferenceUpdate && (key === "creativeCarryoverContract" || key === "referenceClosenessMode")) continue;
    if (value !== undefined && stableJson(currentLaunch[key]) !== stableJson(value)) {
      return key;
    }
  }
  return null;
}

/** Reference planning stays editable until confirmation; the saved pair must agree. */
function normalizeCandidateReferenceUpdate(state: DirectorTaskState): DirectorTaskState {
  const raw = state.launch.creativeCarryoverContract;
  const contract = raw === null ? null : parseCreativeCarryoverContract(raw);
  if (raw !== null && !contract?.adopted) {
    throw new AppError("请先生成并采用完整的创作承接方案。", 400, { uiMessage: { key: "serviceErrors:generateAndAcceptACompleteAdaptationPlanFirst" } });
  }
  const closeness = contract?.mode === "adaptation" ? resolveCreativeCarryoverCloseness(contract) : undefined;
  if (state.launch.referenceClosenessMode !== undefined && state.launch.referenceClosenessMode !== closeness) {
    throw new AppError("参考贴近方式与创作承接方案不一致，请重新采用匹配方案。", 400, { uiMessage: { key: "serviceErrors:theReferenceApproachDoesntMatchTheAdaptationPlanAcceptA" } });
  }
  return {
    ...state,
    launch: { ...state.launch, creativeCarryoverContract: contract, referenceClosenessMode: closeness },
  };
}

function assertPreservesManualRecoveryLock(data: { pendingManualRecovery?: unknown } | undefined): void {
  const value = data?.pendingManualRecovery;
  if (value === false
    || (typeof value === "object" && value !== null && (value as { set?: unknown }).set === false)) {
    throw new Error("Use clearPendingManualRecovery with a user command id to clear the recovery lock.");
  }
}

/** Opening commands also carry older clients' copies of the batches. Keep an adopted direction authoritative. */
function assertCurrentOpeningCandidates(current: DirectorTaskState, incoming: DirectorTaskState) {
  const confirm = incoming.launch.directorInput;
  const submittedBatches = incoming.run.batches;
  for (const batch of current.run.batches ?? []) {
    const submittedBatch = submittedBatches?.find(item => item.id === batch.id);
    for (const candidate of batch.candidates) {
      if (!candidate.reviewRevision) continue;
      const isSelected = confirm?.candidate.id === candidate.id && (!confirm.batchId || confirm.batchId === batch.id);
      if (!isSelected && !submittedBatches?.length) continue;
      const submitted = isSelected ? confirm.candidate : submittedBatch?.candidates.find(item => item.id === candidate.id);
      if (submitted?.reviewRevision !== candidate.reviewRevision || candidateStoryFields.some(field => submitted[field] !== candidate[field])) {
        throw new AppError("候选方向有新修改，请刷新后再继续。", 409, { uiMessage: { key: "serviceErrors:theCandidateDirectionChangedRefreshBeforeContinuing" } });
      }
    }
  }
}

function mergeLaunchState(
  current: DirectorTaskState["launch"],
  incoming: DirectorTaskState["launch"],
): DirectorTaskState["launch"] {
  return {
    ...current,
    ...incoming,
    legacyContext: { ...current.legacyContext, ...incoming.legacyContext },
  };
}

export interface DirectorTaskStateWriteOptions {
  transaction?: Prisma.TransactionClient;
}

export interface ClearPendingManualRecoveryInput {
  userCommandId: string;
  where: NovelWorkflowTaskUpdateManyArgs["where"];
  data?: Omit<NovelWorkflowTaskUpdateManyArgs["data"], "pendingManualRecovery">;
}

export class DirectorTaskStateWriter {
  constructor(private readonly workflowService: DirectorTaskStateWorkflowPort = new NovelWorkflowService()) {}

  async prepareOpeningCommand(input: DirectorTaskInitializationInput) {
    const task = await this.initializeTask(input, { prepareOpeningCommand: true });
    return { id: task.id, openingStateFilter: { seedPayloadJson: task.seedPayloadJson } };
  }

  async initializeTask(
    input: DirectorTaskInitializationInput,
    options: DirectorTaskInitializationOptions = {},
  ) {
    if (!this.workflowService.bootstrapTask) throw new Error("Task state workflow port does not support initialization.");
    const directorStateInput = input.directorState;
    let directorState = directorStateInput
      ? ("launch" in directorStateInput && "run" in directorStateInput
          ? directorStateInput as DirectorTaskState
          : splitDirectorTaskState(directorStateInput))
      : undefined;
    const workflowTaskId = input.workflowTaskId?.trim();
    if (options.updateCandidateReference && (!workflowTaskId || !directorState || !this.workflowService.getTaskById
      || input.lane !== "auto_director" || input.novelId?.trim())) {
      throw new AppError("请从已有的开书候选任务中采用参考方案。", 400, { uiMessage: { key: "serviceErrors:adoptTheReferencePlanFromAnExistingBookSetupTask" } });
    }
    let replacePersistedState = false;
    let expectedSeedPayload: string | null | undefined;
    if (workflowTaskId && directorState && this.workflowService.getTaskById) {
      const currentTask = await this.workflowService.getTaskById(workflowTaskId);
      if (options.updateCandidateReference && (currentTask?.lane !== "auto_director" || currentTask.novelId !== null)) {
        throw new AppError("只有尚未确认立项的开书候选任务可以更换参考方案。", 409, { uiMessage: { key: "serviceErrors:youCanChangeTheReferencePlanOnlyBeforeTheBook" } });
      }
      if (options.replaceLaunchContract === "candidate_confirmation"
        && (currentTask?.lane !== "auto_director" || currentTask.novelId !== null)) {
        throw new AppError("只有尚未立项的自动导演开书任务才能确认候选方向。", 409, {
          code: "DIRECTOR_CANDIDATE_CONFIRMATION_CONFLICT",
          uiMessage: { key: "serviceErrors:directorCandidateConfirmationRequiresUnboundTask" },
        });
      }
      if (currentTask?.lane === "auto_director") {
        const currentState = readDirectorTaskState(currentTask);
        // Initialization writes a composed snapshot too: an in-flight generation
        // must not restore the old reference after a concurrent adoption.
        if (currentTask.novelId === null && !input.novelId?.trim()
          && [currentState, directorState].some(state => state.launch.creativeCarryoverContract !== undefined
            || state.launch.referenceClosenessMode !== undefined)) {
          expectedSeedPayload = currentTask.seedPayloadJson;
        }
        if (options.updateCandidateReference) {
          if (currentState.launch.directorInput || directorState.launch.directorInput) {
            throw new AppError("开书方向已确认，请进入导演工作台调整创作要求。", 409, { uiMessage: { key: "serviceErrors:theDirectionIsConfirmedAdjustWritingRequirementsInTheDirector" } });
          }
          directorState = normalizeCandidateReferenceUpdate(directorState);
          expectedSeedPayload = currentTask.seedPayloadJson;
        }
        if (!currentTask.novelId && (options.prepareOpeningCommand || options.replaceLaunchContract === "candidate_confirmation")) {
          expectedSeedPayload = currentTask.seedPayloadJson;
          assertCurrentOpeningCandidates(currentState, directorState);
        }
        const mayReplaceLaunchContract = options.replaceLaunchContract === "takeover"
          || (options.replaceLaunchContract === "candidate_confirmation" && currentTask.novelId === null);
        // Candidate services echo their effective model when persisting progress. Keep the
        // original launch fields intact, including when the author starts another round.
        const override = currentState.run.llmOverride;
        const savedLaunchLlm = normalizeLaunchLlm(currentState.launch);
        const incomingLlm = normalizeLaunchLlm(directorState.launch);
        const hasSavedLaunchModel = Boolean(
          savedLaunchLlm.provider
          || savedLaunchLlm.model
          || savedLaunchLlm.temperature !== undefined,
        );
        const hasPersistedNullLaunchModel = currentState.launch.provider === null
          || currentState.launch.model === null
          || currentState.launch.temperature === null;

        if (!mayReplaceLaunchContract && !currentTask.novelId) {
          if (options.prepareOpeningCommand && (override || hasSavedLaunchModel || hasPersistedNullLaunchModel)) {
            const baseline = {
              provider: override?.provider ?? savedLaunchLlm.provider,
              model: override?.model ?? savedLaunchLlm.model,
              temperature: override?.temperature ?? savedLaunchLlm.temperature,
            };
            const incomingSpecifiesModel = incomingLlm.provider !== undefined || incomingLlm.model !== undefined;
            const nextProvider = incomingLlm.provider ?? baseline.provider;
            const nextModel = incomingLlm.model ?? baseline.model;
            const nextTemperature = incomingLlm.temperature !== undefined
              ? incomingLlm.temperature
              : (incomingSpecifiesModel ? undefined : baseline.temperature);
            const modelChanged = Boolean(
              override
              || (nextProvider && nextProvider !== savedLaunchLlm.provider)
              || (nextModel && nextModel !== savedLaunchLlm.model)
              || (incomingLlm.temperature !== undefined && incomingLlm.temperature !== savedLaunchLlm.temperature),
            );
            const { provider: _provider, model: _model, temperature: _temperature, ...launch } = directorState.launch;
            if (modelChanged && (nextProvider || nextModel || nextTemperature !== undefined)) {
              expectedSeedPayload = currentTask.seedPayloadJson;
              directorState = {
                launch,
                run: {
                  ...directorState.run,
                  llmOverride: {
                    ...(nextProvider ? { provider: nextProvider } : {}),
                    ...(nextModel ? { model: nextModel } : {}),
                    ...(nextTemperature !== undefined ? { temperature: nextTemperature } : {}),
                  },
                },
              };
            } else {
              // Preserve saved launch baseline verbatim when incoming command keeps the same model (avoids null vs undefined false conflicts).
              directorState = { ...directorState, launch };
            }
          } else if (!options.prepareOpeningCommand && override) {
            expectedSeedPayload = currentTask.seedPayloadJson;
            const { provider: _provider, model: _model, temperature: rawTemperature, ...launch } = directorState.launch;
            const temperatureMismatch = (incomingLlm.temperature !== undefined && incomingLlm.temperature !== override.temperature)
              || (rawTemperature === null && override.temperature !== undefined);
            if ((incomingLlm.provider !== undefined && incomingLlm.provider !== override.provider)
              || (incomingLlm.model !== undefined && incomingLlm.model !== override.model)
              || temperatureMismatch) {
              throw new AppError("开书模型已变化，请刷新后重试。", 409, {
                uiMessage: { key: "serviceErrors:openingRetryChanged" },
              });
            }
            directorState = { ...directorState, launch };
          }
        }
        const launchConflict = mayReplaceLaunchContract
          ? null
          : findLaunchContractConflict(currentState, directorState, currentTask.novelId === null, options.updateCandidateReference);
        if (launchConflict) {
          throw new AppError(
            "导演任务创建后的初始启动配置不可直接修改，请刷新页面或在任务重试中切换设置。",
            409,
            {
              code: "DIRECTOR_LAUNCH_CONTRACT_IMMUTABLE",
              conflictField: launchConflict,
              uiMessage: { key: "serviceErrors:directorLaunchContractImmutable" },
            },
          );
        }
        directorState = {
          launch: mayReplaceLaunchContract
            ? directorState.launch
            : mergeLaunchState(currentState.launch, directorState.launch),
          run: { ...currentState.run, ...directorState.run },
        };
        if (options.replaceLaunchContract === "candidate_confirmation") {
          delete directorState.run.llmOverride;
        }
        replacePersistedState = mayReplaceLaunchContract || Boolean(options.updateCandidateReference);
      }
    }
    const { directorState: _directorState, directorVersion, ...bootstrapInput } = input;
    const request = directorState
      ? {
        ...bootstrapInput,
        seedPayload: {...JSON.parse(serializeDirectorTaskState(directorState)) as Record<string, unknown>, ...(directorVersion ? {directorVersion} : {})},
      }
      : bootstrapInput;
    return replacePersistedState || expectedSeedPayload !== undefined
      ? this.workflowService.bootstrapTask(request, { replaceSeedPayload: replacePersistedState, expectedSeedPayload })
      : this.workflowService.bootstrapTask(request);
  }

  markRunning(...args: Parameters<NovelWorkflowService["markTaskRunning"]>) {
    if (!this.workflowService.markTaskRunning) throw new Error("Task state workflow port does not support running updates.");
    return this.workflowService.markTaskRunning(...args);
  }

  markWaitingCheckpoint(...args: Parameters<NovelWorkflowService["markTaskWaitingApproval"]>) {
    if (!this.workflowService.markTaskWaitingApproval) throw new Error("Task state workflow port does not support checkpoint updates.");
    return this.workflowService.markTaskWaitingApproval(...args);
  }

  markCandidateSelectionRequired(...args: Parameters<NovelWorkflowService["recordCandidateSelectionRequired"]>) {
    if (!this.workflowService.recordCandidateSelectionRequired) throw new Error("Task state workflow port does not support candidate checkpoints.");
    return this.workflowService.recordCandidateSelectionRequired(...args);
  }

  retryTask(...args: Parameters<NovelWorkflowService["retryTask"]>) {
    if (!this.workflowService.retryTask) throw new Error("Task state workflow port does not support retries.");
    return this.workflowService.retryTask(...args);
  }

  async applyLlmOverride(
    taskId: string,
    override: Pick<DirectorLLMOptions, "provider" | "model" | "temperature">,
  ) {
    if (!this.workflowService.getTaskById) throw new Error("Task state workflow port does not support task reads.");
    const task = await this.workflowService.getTaskById(taskId);
    if (!task || task.lane !== "auto_director") throw new Error("Auto director task was not found.");
    const current = readDirectorTaskState(task).run.llmOverride ?? {};
    return this.updateDirectorRunState(taskId, {
      llmOverride: {
        ...current,
        ...(override.provider ? { provider: override.provider } : {}),
        ...(override.model?.trim() ? { model: override.model.trim() } : {}),
        ...(typeof override.temperature === "number" ? { temperature: override.temperature } : {}),
      },
    }, { heartbeatAt: new Date() });
  }

  persistCheckpoint(...args: Parameters<NovelWorkflowService["recordCheckpoint"]>) {
    if (!this.workflowService.recordCheckpoint) throw new Error("Task state workflow port does not support checkpoint persistence.");
    if (args[1].checkpointType === "workflow_completed") {
      return this.markCompleted(args[0], args[1]);
    }
    return this.workflowService.recordCheckpoint(...args);
  }

  markFailed(...args: Parameters<NovelWorkflowService["markTaskFailed"]>) {
    if (!this.workflowService.markTaskFailed) throw new Error("Task state workflow port does not support failure updates.");
    return this.workflowService.markTaskFailed(...args);
  }

  markCompleted(
    taskId: string,
    input: Parameters<NovelWorkflowService["recordCheckpoint"]>[1],
  ) {
    if (!this.workflowService.recordCheckpoint) throw new Error("Task state workflow port does not support completion checkpoints.");
    return this.workflowService.recordCheckpoint(taskId, {
      ...input,
      checkpointType: "workflow_completed",
    });
  }

  markCancelled(taskId: string) {
    if (!this.workflowService.cancelTask) throw new Error("Task state workflow port does not support cancellation.");
    return this.workflowService.cancelTask(taskId);
  }

  markPendingManualRecovery(
    taskId: string,
    message: string,
    patch?: Parameters<NovelWorkflowService["requeueTaskForRecovery"]>[2],
  ) {
    if (!this.workflowService.requeueTaskForRecovery) throw new Error("Task state workflow port does not support manual recovery pauses.");
    return this.workflowService.requeueTaskForRecovery(taskId, message, patch);
  }

  clearPendingManualRecovery(
    input: ClearPendingManualRecoveryInput,
    options?: DirectorTaskStateWriteOptions,
  ) {
    if (typeof input?.userCommandId !== "string" || input.userCommandId.trim().length === 0) {
      throw new Error("Clearing pending manual recovery requires a user command id.");
    }
    if (!this.workflowService.updateTaskManyWithRetry) throw new Error("Task state workflow port does not support task updates.");
    return this.workflowService.updateTaskManyWithRetry({
      where: input.where,
      data: {
        ...input.data,
        pendingManualRecovery: false,
      },
    }, options?.transaction);
  }

  updateRunState(
    args: NovelWorkflowTaskUpdateArgs,
    options?: DirectorTaskStateWriteOptions & { many?: false },
  ): ReturnType<NovelWorkflowService["updateTaskWithRetry"]>;
  updateRunState(
    args: NovelWorkflowTaskUpdateManyArgs,
    options: DirectorTaskStateWriteOptions & { many: true },
  ): ReturnType<NovelWorkflowService["updateTaskManyWithRetry"]>;
  updateRunState(
    args: NovelWorkflowTaskUpdateArgs | NovelWorkflowTaskUpdateManyArgs,
    options?: DirectorTaskStateWriteOptions & { many?: boolean },
  ) {
    assertPreservesManualRecoveryLock(args.data);
    if (options?.many) {
      if (!this.workflowService.updateTaskManyWithRetry) throw new Error("Task state workflow port does not support task updates.");
      return this.workflowService.updateTaskManyWithRetry(
        args as NovelWorkflowTaskUpdateManyArgs,
        options.transaction,
      );
    }
    if (!this.workflowService.updateTaskWithRetry) throw new Error("Task state workflow port does not support task updates.");
    return this.workflowService.updateTaskWithRetry(
      args as NovelWorkflowTaskUpdateArgs,
      options?.transaction,
    );
  }

  async updateDirectorRunState(
    taskId: string,
    patch: Partial<DirectorTaskState["run"]>,
    taskData?: Partial<NovelWorkflowTaskUpdateArgs["data"]>,
    options?: DirectorTaskStateWriteOptions,
  ) {
    assertPreservesManualRecoveryLock(taskData);
    if (!this.workflowService.getTaskById) throw new Error("Task state workflow port does not support task reads.");
    if (!this.workflowService.updateTaskWithRetry) throw new Error("Task state workflow port does not support task updates.");
    const currentTask = await this.workflowService.getTaskById(taskId);
    if (!currentTask || currentTask.lane !== "auto_director") {
      throw new Error("Auto director task was not found.");
    }
    const currentState = readDirectorTaskState(currentTask);
    const nextState: DirectorTaskState = {
      launch: currentState.launch,
      run: mergeDirectorTaskRunState(currentState.run, patch),
    };
    return this.workflowService.updateTaskWithRetry({
      where: { id: taskId },
      data: {
        ...taskData,
        seedPayloadJson: serializeDirectorTaskState(nextState),
      } as NovelWorkflowTaskUpdateArgs["data"],
    }, options?.transaction);
  }

  async updateDirectorRunStateMany(
    args: NovelWorkflowTaskUpdateManyArgs,
    patch: Partial<DirectorTaskState["run"]>,
    options?: DirectorTaskStateWriteOptions,
  ) {
    assertPreservesManualRecoveryLock(args.data);
    if (!this.workflowService.getTaskById) throw new Error("Task state workflow port does not support task reads.");
    if (!this.workflowService.updateTaskManyWithRetry) throw new Error("Task state workflow port does not support task updates.");
    const taskId = typeof args.where?.id === "string" ? args.where.id : null;
    if (!taskId) throw new Error("Updating director run state many requires one task id.");
    const currentTask = await this.workflowService.getTaskById(taskId);
    if (!currentTask || currentTask.lane !== "auto_director") {
      throw new Error("Auto director task was not found.");
    }
    const currentState = readDirectorTaskState(currentTask);
    const nextState: DirectorTaskState = {
      launch: currentState.launch,
      run: mergeDirectorTaskRunState(currentState.run, patch),
    };
    return this.workflowService.updateTaskManyWithRetry({
      ...args,
      data: {
        ...args.data,
        seedPayloadJson: serializeDirectorTaskState(nextState),
      },
    }, options?.transaction);
  }

  async updateDirectorRunStateFromTaskData(
    taskId: string,
    directorTaskData: DirectorTaskDataView,
    taskData?: Partial<NovelWorkflowTaskUpdateArgs["data"]>,
    options?: DirectorTaskStateWriteOptions,
  ) {
    assertPreservesManualRecoveryLock(taskData);
    if (!this.workflowService.getTaskById) throw new Error("Task state workflow port does not support task reads.");
    const currentTask = await this.workflowService.getTaskById(taskId);
    if (!currentTask || currentTask.lane !== "auto_director") {
      throw new Error("Auto director task was not found.");
    }
    const currentState = readDirectorTaskState(currentTask);
    const incomingState = splitDirectorTaskState(directorTaskData);
    const { resumeTarget, directorRuntime: _directorRuntime, ...runPatch } = incomingState.run;
    const persistenceData: Partial<NovelWorkflowTaskUpdateArgs["data"]> = { ...taskData };
    if (Object.prototype.hasOwnProperty.call(directorTaskData, "resumeTarget")
      && !Object.prototype.hasOwnProperty.call(persistenceData, "resumeTargetJson")) {
      persistenceData.resumeTargetJson = resumeTarget ? JSON.stringify(resumeTarget) : null;
    }
    return this.updateDirectorRunState(taskId, runPatch, persistenceData, options);
  }
}
