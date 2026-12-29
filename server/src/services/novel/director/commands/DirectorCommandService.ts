import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import type {
  DirectorCommandAcceptedResponse,
  DirectorRuntimePolicyUpdateRequest,
  DirectorRunCommandStatus,
  DirectorRunCommandType,
} from "@ai-novel/shared/types/directorRuntime";
import type {
  DirectorCandidate,
  DirectorCandidateBatch,
  DirectorCandidatePatchRequest,
  DirectorCandidateTitleRefineRequest,
  DirectorCandidatesRequest,
  DirectorConfirmRequest,
  DirectorLLMOptions,
  DirectorRefinementRequest,
  DirectorTakeoverRequest,
  DirectorStepCalibrationRequest,
} from "@ai-novel/shared/types/novelDirector";
import { directorIssuePolicySchema } from "@ai-novel/shared/types/directorIssue";
import {
  creativeCarryoverClosenessModeSchema,
  matchesCreativeCarryoverSource,
  parseCreativeCarryoverContract,
  resolveCreativeCarryoverCloseness,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import { normalizeCommercialTags } from "@ai-novel/shared/types/novelFraming";
import { prisma } from "../../../../db/prisma";
import { withSqliteRetry } from "../../../../db/sqliteRetry";
import { AppError } from "../../../../middleware/errorHandler";
import {assertLegacyTaskExecution, assertNovelDirectorVersion, readOpeningVersion} from "../../../../modules/novel/director-routing";
import { NovelWorkflowService } from "../../workflow/NovelWorkflowService";
import { DirectorTaskStateWriter } from "../state";
import { DirectorStateReader, readDirectorTaskState, toDirectorTaskDataView } from "../state/DirectorStateReader";
import {
  applyDirectorRunModeContract,
  buildDirectorSessionState,
  buildDirectorWorkflowSeedPayload,
} from "../runtime/novelDirectorHelpers";
import {
  buildAcceptedTaskState,
  hashPayload,
  isUniqueConstraintError,
  parsePayload,
  resolveNumberEnv,
  stableJson,
  toAcceptedResponse,
  type DirectorCommandPayload,
} from "./DirectorCommandServiceHelpers";
import { taskDispatcher } from "../../../../workers/TaskDispatcher";
import { DirectorCommandLeaseService } from "./leases/DirectorCommandLeaseService";

const ACTIVE_COMMAND_STATUSES: DirectorRunCommandStatus[] = ["queued", "leased", "running"];
const ACTIVE_DIRECTOR_TASK_STATUSES = ["queued", "running", "waiting_approval"] as const;
const EXECUTION_COMMAND_TYPES: DirectorRunCommandType[] = [
  "generate_candidates",
  "refine_candidates",
  "patch_candidate",
  "refine_titles",
  "confirm_candidate",
  "continue",
  "resume_from_checkpoint",
  "retry",
  "takeover",
  "approve_gate",
  "policy_update",
  "workspace_analysis",
  "manual_edit_impact",
  "calibrate_step",
  "accept_manual_changes_and_continue",
  "repair_chapter_titles",
];

function resolveTakeoverStrategy(request: DirectorTakeoverRequest | undefined) {
  return request?.strategy ?? (request?.startPhase ? "restart_current_step" : "continue_existing");
}

export type DirectorRunCommandRow = Awaited<ReturnType<DirectorCommandService["getCommandById"]>>;

const UNICODE_REPLACEMENT_CHARACTER = "\uFFFD";

interface ConfirmTaskSeedPayload extends Record<string, unknown> {
  idea?: unknown;
  basicForm?: Record<string, unknown>;
  batches?: DirectorCandidateBatch[];
  candidate?: unknown;
  commercialTags?: unknown;
  estimatedChapterCount?: unknown;
  directorInput?: {
    candidate?: unknown;
  };
  styleIntentSummary?: unknown;
}

function readPositiveChapterCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.round(value)
    : undefined;
}

function containsUnicodeReplacementCharacter(value: unknown): boolean {
  if (typeof value === "string") {
    return value.includes(UNICODE_REPLACEMENT_CHARACTER);
  }
  if (Array.isArray(value)) {
    return value.some(containsUnicodeReplacementCharacter);
  }
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some(containsUnicodeReplacementCharacter);
  }
  return false;
}

function recoverText(value: string | undefined, ...fallbacks: unknown[]): string | undefined {
  if (!containsUnicodeReplacementCharacter(value)) {
    return value;
  }
  return fallbacks.find((fallback): fallback is string => (
    typeof fallback === "string" && !containsUnicodeReplacementCharacter(fallback)
  )) ?? value;
}

function findAuthoritativeCandidate(
  seed: ConfirmTaskSeedPayload,
  input: DirectorConfirmRequest,
): DirectorCandidate | null {
  const batches = Array.isArray(seed.batches) ? seed.batches : [];
  const preferredBatch = input.batchId
    ? batches.find((batch) => batch.id === input.batchId)
    : null;
  const batchCandidate = input.batchId
    ? preferredBatch?.candidates.find((candidate) => candidate.id === input.candidate.id) ?? null
    : batches.flatMap((batch) => batch.candidates).find((candidate) => candidate.id === input.candidate.id) ?? null;
  if (batches.length > 0 && !batchCandidate) {
    return null;
  }
  const previouslyConfirmedCandidate = [seed.candidate, seed.directorInput?.candidate]
    .find((candidate): candidate is DirectorCandidate => Boolean(
      candidate
      && typeof candidate === "object"
      && !Array.isArray(candidate)
      && (candidate as { id?: unknown }).id === input.candidate.id
      && !containsUnicodeReplacementCharacter(candidate),
    ));
  return previouslyConfirmedCandidate ?? batchCandidate;
}

function resolveConfirmRequestFromTaskSeed(
  input: DirectorConfirmRequest,
  taskData: ConfirmTaskSeedPayload | null | undefined,
): DirectorConfirmRequest {
  const seed = taskData ?? {};
  const basicForm = seed.basicForm ?? {};
  const batches = Array.isArray(seed.batches) ? seed.batches : [];
  const authoritativeCandidate = findAuthoritativeCandidate(seed, input);
  if (batches.length > 0 && !authoritativeCandidate) {
    throw new AppError("所选书级方向与任务记录不一致，请刷新候选方案后重新确认。", 409, { uiMessage: { key: "serviceErrors:theSelectedDirectionDoesntMatchTheTaskRecordRefreshThe" } });
  }
  if (authoritativeCandidate && (input.candidate.reviewRevision ?? 0) !== (authoritativeCandidate.reviewRevision ?? 0)) {
    throw new AppError("所选方向有更新，请刷新后确认想采用的内容。", 409, { uiMessage: { key: "serviceErrors:theSelectedDirectionChangedRefreshAndConfirmWhatToUse" } });
  }

  const candidate = authoritativeCandidate
    ? {
        ...authoritativeCandidate,
        workingTitle: recoverText(
          input.candidate.workingTitle,
          authoritativeCandidate.workingTitle,
        ) ?? authoritativeCandidate.workingTitle,
      }
    : input.candidate;
  const commercialTags = containsUnicodeReplacementCharacter(input.commercialTags)
    ? [seed.commercialTags, basicForm.commercialTagsText]
        .map((value) => normalizeCommercialTags(value as string | string[] | null | undefined))
        .find((value) => value.length > 0 && !containsUnicodeReplacementCharacter(value))
        ?? input.commercialTags
    : input.commercialTags;
  const styleIntentSummary = containsUnicodeReplacementCharacter(input.styleIntentSummary)
    && !containsUnicodeReplacementCharacter(seed.styleIntentSummary)
    ? seed.styleIntentSummary as DirectorConfirmRequest["styleIntentSummary"]
    : input.styleIntentSummary;
  const savedPolicy = directorIssuePolicySchema.safeParse(seed.issuePolicy);
  const issuePolicy = input.issuePolicy ?? (savedPolicy.success ? savedPolicy.data : undefined);
  const savedWritingMode = seed.writingMode ?? basicForm.writingMode;
  const writingMode = input.writingMode ?? savedWritingMode;
  const canRecoverSeedSource = input.writingMode === undefined || input.writingMode === savedWritingMode;
  const resolveAnalysisId = (key: "continuationBookAnalysisId" | "referenceBookAnalysisId") => {
    if (input[key] === null) {
      return undefined;
    }
    const saved = typeof seed[key] === "string" ? seed[key] : basicForm[key];
    const value = input[key] !== undefined ? input[key] : canRecoverSeedSource ? saved : undefined;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const continuationBookAnalysisId = resolveAnalysisId("continuationBookAnalysisId");
  const referenceBookAnalysisId = resolveAnalysisId("referenceBookAnalysisId");
  const continuationBookAnalysisSections = continuationBookAnalysisId
    ? (input.continuationBookAnalysisSections === null ? undefined : input.continuationBookAnalysisSections)
    : undefined;
  const referenceBookAnalysisSections = referenceBookAnalysisId
    ? (input.referenceBookAnalysisSections === null ? undefined : input.referenceBookAnalysisSections)
    : undefined;
  // An explicitly cleared (null / empty) or changed source cannot inherit the previous seed contract.
  const carryoverMode = writingMode === "continuation" && continuationBookAnalysisId
    ? "continuation" as const
    : writingMode !== "continuation" && referenceBookAnalysisId ? "adaptation" as const : "";
  const carryoverSourceId = carryoverMode === "continuation"
    ? continuationBookAnalysisId : referenceBookAnalysisId;
  const hasExplicitCarryover = input.creativeCarryoverContract !== undefined;
  const savedCarryover = parseCreativeCarryoverContract(seed.creativeCarryoverContract);
  const seedCarryover = savedCarryover?.adopted === true
    && matchesCreativeCarryoverSource(savedCarryover, carryoverMode, carryoverSourceId)
    ? savedCarryover : undefined;
  const parsedSeedCloseness = creativeCarryoverClosenessModeSchema.safeParse(seed.referenceClosenessMode);
  const seedClosenessMode = parsedSeedCloseness.success ? parsedSeedCloseness.data : undefined;
  const seedClosenessMatchesRequest = Boolean(referenceBookAnalysisId)
    && seed.referenceBookAnalysisId === referenceBookAnalysisId;
  const creativeCarryoverContract = hasExplicitCarryover
    ? (input.creativeCarryoverContract ?? undefined)
    : seedCarryover;
  const referenceClosenessMode = !referenceBookAnalysisId || input.referenceClosenessMode === null
    ? undefined
    : input.referenceClosenessMode
      ?? (creativeCarryoverContract?.mode === "adaptation"
        ? resolveCreativeCarryoverCloseness(creativeCarryoverContract)
        : !hasExplicitCarryover && seedClosenessMatchesRequest ? seedClosenessMode : undefined);
  const normalized: DirectorConfirmRequest = {
    ...input,
    ...(writingMode === "original" || writingMode === "continuation" ? { writingMode } : {}),
    continuationBookAnalysisId,
    continuationBookAnalysisSections,
    referenceBookAnalysisId,
    referenceBookAnalysisSections,
    creativeCarryoverContract,
    referenceClosenessMode,
    ...(issuePolicy ? {
      issuePolicy, issueGovernanceVersion: 1,
      issuePolicySource: input.issuePolicySource
        ?? (input.issuePolicy ? "novel" : seed.issuePolicySource === "global" ? "global" : "novel"),
    } : {}),
    candidate,
    writingLanguage: normalizeWritingLanguage(input.writingLanguage ?? seed.writingLanguage ?? basicForm.writingLanguage),
    idea: recoverText(input.idea, seed.idea, basicForm.description, batches.at(-1)?.idea) ?? input.idea,
    title: recoverText(input.title, seed.title, basicForm.title),
    description: recoverText(input.description, seed.description, basicForm.description),
    targetAudience: recoverText(input.targetAudience, seed.targetAudience, basicForm.targetAudience),
    bookSellingPoint: recoverText(input.bookSellingPoint, seed.bookSellingPoint, basicForm.bookSellingPoint),
    competingFeel: recoverText(input.competingFeel, seed.competingFeel, basicForm.competingFeel),
    first30ChapterPromise: recoverText(
      input.first30ChapterPromise,
      seed.first30ChapterPromise,
      basicForm.first30ChapterPromise,
    ),
    commercialTags,
    styleTone: recoverText(input.styleTone, seed.styleTone, basicForm.styleTone),
    styleIntentSummary,
    // #199: the create form omits this field when the chapter count stays on
    // "AI 推荐"; recover the value captured in the task seed so the launch
    // contract does not lose it between candidate generation and confirmation.
    estimatedChapterCount: readPositiveChapterCount(input.estimatedChapterCount)
      ?? readPositiveChapterCount(seed.estimatedChapterCount)
      ?? readPositiveChapterCount(basicForm.estimatedChapterCount),
  };
  if (containsUnicodeReplacementCharacter(normalized)) {
    throw new AppError("书级方向包含无法还原的异常字符，请刷新候选方案后重新确认。", 400, { uiMessage: { key: "serviceErrors:theDirectionContainsUnreadableCharactersRefreshTheCandidatesAndConfirm" } });
  }
  return normalized;
}

export class DirectorCommandService {
  private readonly stateWriter: DirectorTaskStateWriter;

  constructor(private readonly workflowService = new NovelWorkflowService()) {
    this.stateWriter = new DirectorTaskStateWriter(this.workflowService);
  }

  async enqueueGenerateCandidatesCommand(input: DirectorCandidatesRequest): Promise<DirectorCommandAcceptedResponse> {
    const task = await this.ensureCandidateTask(input, {
      mode: "generate",
    });
    return this.enqueueExecutionCommand({
      taskId: task.id,
      commandType: "generate_candidates",
      payload: {
        candidatesRequest: {
          ...input,
          writingLanguage: task.writingLanguage,
          workflowTaskId: task.id,
        },
      },
    });
  }

  async enqueueRefineCandidatesCommand(input: DirectorRefinementRequest): Promise<DirectorCommandAcceptedResponse> {
    const task = await this.ensureCandidateTask(input, {
      mode: "refine",
      presets: input.presets ?? [],
      feedback: input.feedback ?? null,
    });
    return this.enqueueExecutionCommand({
      taskId: task.id,
      commandType: "refine_candidates",
      openingStateFilter: task.openingStateFilter,
      payload: {
        refinementRequest: {
          ...input,
          writingLanguage: task.writingLanguage,
          workflowTaskId: task.id,
        },
      },
    });
  }

  async enqueuePatchCandidateCommand(input: DirectorCandidatePatchRequest): Promise<DirectorCommandAcceptedResponse> {
    const task = await this.ensureCandidateTask(input, {
      mode: "patch_candidate",
      batchId: input.batchId,
      candidateId: input.candidateId,
      presets: input.presets ?? [],
      feedback: input.feedback,
    });
    return this.enqueueExecutionCommand({
      taskId: task.id,
      commandType: "patch_candidate",
      openingStateFilter: task.openingStateFilter,
      payload: {
        candidatePatchRequest: {
          ...input,
          writingLanguage: task.writingLanguage,
          workflowTaskId: task.id,
        },
      },
    });
  }

  async enqueueRefineTitlesCommand(input: DirectorCandidateTitleRefineRequest): Promise<DirectorCommandAcceptedResponse> {
    const task = await this.ensureCandidateTask(input, {
      mode: "refine_titles",
      batchId: input.batchId,
      candidateId: input.candidateId,
      feedback: input.feedback,
    });
    return this.enqueueExecutionCommand({
      taskId: task.id,
      commandType: "refine_titles",
      openingStateFilter: task.openingStateFilter,
      payload: {
        titleRefineRequest: {
          ...input,
          writingLanguage: task.writingLanguage,
          workflowTaskId: task.id,
        },
      },
    });
  }

  async enqueueConfirmCandidateCommand(input: DirectorConfirmRequest): Promise<DirectorCommandAcceptedResponse> {
    const directorVersion = await readOpeningVersion(input.workflowTaskId, input.directorVersion);
    const existingTask = input.workflowTaskId?.trim()
      ? await this.workflowService.getTaskByIdWithoutHealing(input.workflowTaskId.trim())
      : null;
    const existingTaskState = existingTask
      ? await new DirectorStateReader().readTaskStateById(existingTask.id)
      : null;
    const confirmedInput = applyDirectorRunModeContract(resolveConfirmRequestFromTaskSeed(
      input,
      existingTaskState ? toDirectorTaskDataView(existingTaskState) as ConfirmTaskSeedPayload : null,
    ));
    const runMode = confirmedInput.runMode;
    const activeConfirmation = existingTask && !existingTask.novelId
      ? await prisma.directorRunCommand.findFirst({
        where: {
          taskId: existingTask.id,
          commandType: "confirm_candidate",
          status: { in: ACTIVE_COMMAND_STATUSES },
        },
      })
      : null;
    // A repeated request must not replace a contract already being resolved by
    // the worker, or reset a task that has attached its novel. Command acceptance
    // below still owns stale-lease, manual-lock and active-command checks.
    const task = existingTask && (existingTask.novelId || activeConfirmation)
      ? existingTask
      : await new DirectorTaskStateWriter(this.workflowService).initializeTask({
      directorVersion,
      workflowTaskId: input.workflowTaskId,
      lane: "auto_director",
      title: input.candidate.workingTitle.trim() || input.title?.trim() || "自动导演开书",
      directorState: buildDirectorWorkflowSeedPayload(confirmedInput, null, {
        directorSession: buildDirectorSessionState({
          runMode,
          phase: "candidate_selection",
          isBackgroundRunning: false,
        }),
      }),
      initialState: {
        stage: "auto_director",
        itemKey: "candidate_confirm",
        itemLabel: "等待创建小说项目",
        progress: 0.18,
      },
    }, existingTask ? { replaceLaunchContract: "candidate_confirmation" } : undefined);
    await prisma.novelWorkflowTask.update({where: {id: task.id}, data: {directorVersion}});
    return this.enqueueExecutionCommand({
      taskId: task.id,
      commandType: "confirm_candidate",
      payload: {
        confirmRequest: {
          ...confirmedInput,
          workflowTaskId: task.id,
        },
      },
    });
  }

  async enqueueContinueCommand(taskId: string, input: DirectorCommandPayload = {}): Promise<DirectorCommandAcceptedResponse> {
    return this.enqueueExecutionCommand({
      taskId,
      commandType: "continue",
      payload: input,
      clearPendingManualRecovery: true,
    });
  }

  async enqueueApproveGateCommand(taskId: string, input: DirectorCommandPayload = {}): Promise<DirectorCommandAcceptedResponse> {
    return this.enqueueExecutionCommand({
      taskId,
      commandType: "approve_gate",
      payload: {
        ...input,
        continuationMode: "resume",
        forceResume: true,
      },
      clearPendingManualRecovery: true,
    });
  }

  async enqueuePolicyUpdateCommand(taskId: string, input: DirectorRuntimePolicyUpdateRequest): Promise<DirectorCommandAcceptedResponse> {
    return this.enqueueExecutionCommand({
      taskId,
      commandType: "policy_update",
      payload: {
        policyUpdateRequest: input,
      },
    });
  }

  async enqueueWorkspaceAnalysisCommand(input: {
    novelId: string;
    workflowTaskId?: string | null;
    includeAiInterpretation?: boolean;
  }): Promise<DirectorCommandAcceptedResponse> {
    await assertNovelDirectorVersion(input.novelId, "v1");
    const task = await new DirectorTaskStateWriter(this.workflowService).initializeTask({
      workflowTaskId: input.workflowTaskId?.trim() || undefined,
      novelId: input.novelId,
      lane: "auto_director",
      directorState: await this.newBookAnalysisTaskState(input),
      title: "AI 自动导演工作区分析",
      initialState: {
        stage: "auto_director",
        itemKey: "workspace_analysis",
        itemLabel: "AI 正在检查当前小说产物和可继续状态",
        progress: 0.08,
      },
    });
    return this.enqueueExecutionCommand({
      taskId: task.id,
      commandType: "workspace_analysis",
      payload: {
        workspaceAnalysisRequest: {
          novelId: input.novelId,
          workflowTaskId: task.id,
          includeAiInterpretation: input.includeAiInterpretation,
        },
      },
    });
  }

  async enqueueManualEditImpactCommand(input: {
    novelId: string;
    workflowTaskId?: string | null;
    chapterId?: string | null;
    includeAiInterpretation?: boolean;
  }): Promise<DirectorCommandAcceptedResponse> {
    await assertNovelDirectorVersion(input.novelId, "v1");
    const task = await new DirectorTaskStateWriter(this.workflowService).initializeTask({
      workflowTaskId: input.workflowTaskId?.trim() || undefined,
      novelId: input.novelId,
      lane: "auto_director",
      directorState: await this.newBookAnalysisTaskState(input),
      title: "AI 自动导演编辑影响分析",
      initialState: {
        stage: "auto_director",
        itemKey: "manual_edit_impact",
        itemLabel: "AI 正在分析手动编辑对后续产物的影响",
        progress: 0.08,
      },
    });
    return this.enqueueExecutionCommand({
      taskId: task.id,
      commandType: "manual_edit_impact",
      payload: {
        manualEditImpactRequest: {
          novelId: input.novelId,
          workflowTaskId: task.id,
          chapterId: input.chapterId ?? null,
          includeAiInterpretation: input.includeAiInterpretation,
        },
      },
    });
  }

  private async newBookAnalysisTaskState(input: { novelId: string; workflowTaskId?: string | null }) {
    const taskId = input.workflowTaskId?.trim();
    if (taskId && await this.workflowService.getTaskByIdWithoutHealing(taskId)) return undefined;
    const book = await prisma.novel.findUnique({ where: { id: input.novelId }, select: { writingLanguage: true } });
    return { writingLanguage: normalizeWritingLanguage(book?.writingLanguage) };
  }

  async enqueueCalibrateStepCommand(taskId: string, input: DirectorStepCalibrationRequest): Promise<DirectorCommandAcceptedResponse> {
    return this.enqueueExecutionCommand({
      taskId,
      commandType: "calibrate_step",
      payload: { stepCalibrationRequest: input },
    });
  }

  async enqueueAcceptManualChangesAndContinueCommand(taskId: string): Promise<DirectorCommandAcceptedResponse> {
    return this.enqueueExecutionCommand({
      taskId,
      commandType: "accept_manual_changes_and_continue",
      payload: {
        acceptManualChanges: true,
        continuationMode: "resume",
        forceResume: true,
      },
      clearPendingManualRecovery: true,
    });
  }

  async enqueueRecoveryCommand(taskId: string, input: DirectorCommandPayload = {}): Promise<DirectorCommandAcceptedResponse> {
    return this.enqueueExecutionCommand({
      taskId,
      commandType: "resume_from_checkpoint",
      payload: {
        ...input,
        forceResume: true,
      },
      clearPendingManualRecovery: true,
    });
  }

  async enqueueRetryCommand(input: {
    taskId: string;
    llmOverride?: Pick<DirectorLLMOptions, "provider" | "model" | "temperature">;
    batchAlreadyStartedCount?: number;
  }): Promise<DirectorCommandAcceptedResponse> {
    const row = await this.workflowService.getTaskById(input.taskId);
    if (!row) {
      throw new AppError("Task not found.", 404, { uiMessage: { key: "serviceErrors:taskNotFound2" } });
    }
    if (row.lane !== "auto_director") {
      throw new AppError("Only auto director workflow tasks can be queued as director commands.", 400, { uiMessage: { key: "serviceErrors:onlyAutoDirectorWorkflowTasksCanBeQueuedAsDirector" } });
    }
    if (input.llmOverride) {
      await this.workflowService.applyAutoDirectorLlmOverride(input.taskId, input.llmOverride);
    }
    await this.stateWriter.retryTask(input.taskId);
    return this.enqueueExecutionCommand({
      taskId: input.taskId,
      commandType: "retry",
      payload: {
        forceResume: true,
        batchAlreadyStartedCount: input.batchAlreadyStartedCount,
      },
      clearPendingManualRecovery: true,
    });
  }

  async enqueueCancelCommand(taskId: string): Promise<DirectorCommandAcceptedResponse> {
    const row = await this.workflowService.getTaskById(taskId);
    if (!row) {
      throw new AppError("Task not found.", 404, { uiMessage: { key: "serviceErrors:taskNotFound2" } });
    }
    if (row.lane !== "auto_director") {
      throw new AppError("Only auto director workflow tasks can be queued as director commands.", 400, { uiMessage: { key: "serviceErrors:onlyAutoDirectorWorkflowTasksCanBeQueuedAsDirector" } });
    }
    await this.stateWriter.markCancelled(taskId);
    await prisma.directorRunCommand.updateMany({
      where: {
        taskId,
        commandType: { in: EXECUTION_COMMAND_TYPES },
        status: { in: ACTIVE_COMMAND_STATUSES },
      },
      data: {
        status: "cancelled",
        finishedAt: new Date(),
        errorMessage: "用户请求取消自动导演任务。",
      },
    });
    await new DirectorCommandLeaseService(this.workflowService).closeCancelledTaskRuntimeState(taskId, new Date());
    const now = new Date();
    const command = await withSqliteRetry(() => prisma.directorRunCommand.create({
      data: {
        taskId,
        novelId: row.novelId,
        commandType: "cancel",
        idempotencyKey: `cancel:${now.getTime()}`,
        status: "succeeded",
        payloadJson: stableJson({}),
        finishedAt: now,
      },
    }), { label: "director.command.cancel.record" });
    return toAcceptedResponse(command, null);
  }

  async enqueueTakeoverCommand(input: DirectorTakeoverRequest): Promise<DirectorCommandAcceptedResponse> {
    const takeoverInput = applyDirectorRunModeContract(input);
    const takeoverStrategy = resolveTakeoverStrategy(takeoverInput);
    const reusableCommand = await prisma.directorRunCommand.findFirst({
      where: {
        novelId: takeoverInput.novelId,
        commandType: "takeover",
        status: { in: ACTIVE_COMMAND_STATUSES },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (reusableCommand) {
      const existingRequest = parsePayload(reusableCommand.payloadJson).takeoverRequest;
      const existingTask = await this.workflowService.getTaskByIdWithoutHealing(reusableCommand.taskId);
      if (
        existingRequest
        && resolveTakeoverStrategy(existingRequest) === takeoverStrategy
        && stableJson(existingRequest) === stableJson(takeoverInput)
        && existingTask?.novelId === takeoverInput.novelId
        && existingTask.lane === "auto_director"
        && ACTIVE_DIRECTOR_TASK_STATUSES.includes(
          existingTask.status as (typeof ACTIVE_DIRECTOR_TASK_STATUSES)[number],
        )
      ) {
        return toAcceptedResponse(reusableCommand, null);
      }
    }

    const task = await this.workflowService.startDirectorTaskForNovel({
      novelId: takeoverInput.novelId,
      title: "执行 AI 自动导演接管",
      initialState: {
        stage: "auto_director",
        itemKey: "takeover",
        itemLabel: "自动导演接管任务已提交",
        progress: 0,
      },
      directorState: {
        takeover: {
          entryStep: takeoverInput.entryStep ?? null,
          startPhase: takeoverInput.startPhase ?? null,
          strategy: takeoverInput.strategy ?? null,
          autoExecutionPlan: takeoverInput.autoExecutionPlan ?? null,
        },
      },
    }, {
      whenActive: takeoverStrategy === "continue_existing" ? "supersede" : "reject",
    });
    return this.enqueueExecutionCommand({
      taskId: task.id,
      commandType: "takeover",
      requireActiveTask: true,
      payload: {
        takeoverRequest: takeoverInput,
      },
    });
  }

  async enqueueChapterTitleRepairCommand(taskId: string, input: {
    volumeId?: string | null;
  } = {}): Promise<DirectorCommandAcceptedResponse> {
    return this.enqueueExecutionCommand({
      taskId,
      commandType: "repair_chapter_titles",
      payload: {
        volumeId: input.volumeId?.trim() || null,
      },
      preserveLastError: true,
    });
  }

  private async ensureCandidateTask(
    input: DirectorCandidatesRequest | DirectorRefinementRequest | DirectorCandidatePatchRequest | DirectorCandidateTitleRefineRequest,
    candidateStage: {
      mode: "generate" | "refine" | "patch_candidate" | "refine_titles";
      presets?: unknown[];
      feedback?: string | null;
      batchId?: string | null;
      candidateId?: string | null;
    },
  ) {
    const directorVersion = await readOpeningVersion(input.workflowTaskId, input.directorVersion);
    const task = await this.stateWriter.prepareOpeningCommand({
      directorVersion,
      workflowTaskId: input.workflowTaskId?.trim() || undefined,
      lane: "auto_director",
      title: input.title?.trim() || "AI 自动导演候选方向",
      directorState: {
        ...(input.writingLanguage !== undefined || !input.workflowTaskId
          ? { writingLanguage: normalizeWritingLanguage(input.writingLanguage) } : {}),
        idea: input.idea,
        ...(input.provider ? { provider: input.provider } : {}),
        ...(input.model?.trim() ? { model: input.model.trim() } : {}),
        ...(typeof input.temperature === "number" ? { temperature: input.temperature } : {}),
        runMode: input.runMode,
        batches: "previousBatches" in input ? input.previousBatches : [],
        candidateStage,
        directorSession: buildDirectorSessionState({
          runMode: input.runMode,
          phase: "candidate_selection",
          isBackgroundRunning: true,
        }),
      },
      initialState: {
        stage: "auto_director",
        itemKey: "candidate_direction_batch",
        itemLabel: "AI 正在生成书级方向候选",
        progress: 0.1,
      },
    });
    await prisma.novelWorkflowTask.update({where: {id: task.id}, data: {directorVersion}});
    const launch = readDirectorTaskState(task.openingStateFilter).launch;
    return { ...task, writingLanguage: normalizeWritingLanguage(launch.writingLanguage) };
  }

  async getCommandById(commandId: string) {
    return prisma.directorRunCommand.findUnique({
      where: { id: commandId },
    });
  }

  async getCommandResult(commandId: string) {
    const command = await this.getCommandById(commandId);
    if (!command) {
      throw new AppError("Director command not found.", 404, { uiMessage: { key: "serviceErrors:directorCommandNotFound" } });
    }
    const task = await this.workflowService.getTaskByIdWithoutHealing(command.taskId);
    const directorTaskData = task
      ? await new DirectorStateReader().readTaskDataById(task.id) as { directorCommandResults?: Record<string, { result?: unknown } | unknown> } | null ?? {}
      : {};
    const resultEntry = directorTaskData.directorCommandResults?.[commandId] ?? null;
    const result = resultEntry && typeof resultEntry === "object" && "result" in resultEntry
      ? (resultEntry as { result?: unknown }).result ?? null
      : resultEntry;
    return {
      commandId: command.id,
      taskId: command.taskId,
      commandType: command.commandType,
      status: command.status,
      result,
      errorMessage: command.errorMessage ?? null,
    };
  }

  async recoverStaleLeases(now = new Date(), options: {
    taskId?: string;
  } = {}): Promise<number> {
    return new DirectorCommandLeaseService(this.workflowService).recoverStaleLeases(now, options);
  }

  async leaseNextCommand(input: {
    workerId: string;
    leaseMs: number;
  }) {
    return new DirectorCommandLeaseService(this.workflowService).leaseNextCommand(input);
  }

  async markCommandRunning(commandId: string, workerId: string, leaseMs: number) {
    return new DirectorCommandLeaseService(this.workflowService).markCommandRunning(commandId, workerId, leaseMs);
  }

  async renewLease(commandId: string, workerId: string, leaseMs: number): Promise<boolean> {
    return new DirectorCommandLeaseService(this.workflowService).renewLease(commandId, workerId, leaseMs);
  }

  async markCommandSucceeded(commandId: string, workerId: string): Promise<void> {
    return new DirectorCommandLeaseService(this.workflowService).markCommandSucceeded(commandId, workerId);
  }

  async markCommandCancelled(commandId: string, workerId: string): Promise<void> {
    return new DirectorCommandLeaseService(this.workflowService).markCommandCancelled(commandId, workerId);
  }

  async markCommandFailed(commandId: string, workerId: string, error: unknown): Promise<void> {
    return new DirectorCommandLeaseService(this.workflowService).markCommandFailed(commandId, workerId, error);
  }

  parseCommandPayload(command: NonNullable<DirectorRunCommandRow>): DirectorCommandPayload {
    return parsePayload(command.payloadJson);
  }

  async getLatestTakeoverRequestForTask(taskId: string): Promise<DirectorTakeoverRequest | null> {
    const command = await prisma.directorRunCommand.findFirst({
      where: {
        taskId,
        commandType: "takeover",
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (!command) {
      return null;
    }
    return parsePayload(command.payloadJson).takeoverRequest ?? null;
  }

  private async enqueueExecutionCommand(input: {
    taskId: string;
    openingStateFilter?: Awaited<ReturnType<DirectorTaskStateWriter["prepareOpeningCommand"]>>["openingStateFilter"];
    commandType: DirectorRunCommandType;
    payload: DirectorCommandPayload;
    allowTerminalReuse?: boolean;
    preserveLastError?: boolean;
    requireActiveTask?: boolean;
    clearPendingManualRecovery?: boolean;
  }): Promise<DirectorCommandAcceptedResponse> {
    await assertLegacyTaskExecution(input.taskId, input.commandType, true);
    let row = await this.workflowService.getTaskByIdWithoutHealing(input.taskId);
    if (!row) {
      throw new AppError("Task not found.", 404, { uiMessage: { key: "serviceErrors:taskNotFound2" } });
    }
    if (row.lane !== "auto_director") {
      throw new AppError("Only auto director workflow tasks can be queued as director commands.", 400, { uiMessage: { key: "serviceErrors:onlyAutoDirectorWorkflowTasksCanBeQueuedAsDirector" } });
    }
    if (!input.clearPendingManualRecovery && row.pendingManualRecovery) {
      throw new AppError("This auto director task is waiting for explicit manual recovery.", 409, {
        uiMessage: { key: "serviceErrors:thisAutoDirectorTaskIsWaitingForExplicitManualRecovery" },
        code: "DIRECTOR_MANUAL_RECOVERY_REQUIRED",
        taskId: input.taskId,
      });
    }
    const recoveredStaleLeaseCount = await this.recoverStaleLeases(new Date(), { taskId: input.taskId });
    if (recoveredStaleLeaseCount > 0) {
      row = await this.workflowService.getTaskByIdWithoutHealing(input.taskId);
      if (!row) {
        throw new AppError("Task not found.", 404, { uiMessage: { key: "serviceErrors:taskNotFound2" } });
      }
      if (!input.clearPendingManualRecovery && row.pendingManualRecovery) {
        throw new AppError("This auto director task is waiting for explicit manual recovery.", 409, {
          uiMessage: { key: "serviceErrors:thisAutoDirectorTaskIsWaitingForExplicitManualRecovery" },
          code: "DIRECTOR_MANUAL_RECOVERY_REQUIRED",
          taskId: input.taskId,
        });
      }
    }
    const reusableCommand = await prisma.directorRunCommand.findFirst({
      where: {
        taskId: input.taskId,
        commandType: input.commandType === "cancel" ? "cancel" : { in: EXECUTION_COMMAND_TYPES },
        status: { in: ACTIVE_COMMAND_STATUSES },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (reusableCommand) {
      if (input.clearPendingManualRecovery) {
        const reusedCommand = await withSqliteRetry(() => prisma.$transaction(async (tx) => {
          const currentTask = await tx.novelWorkflowTask.findUnique({
            where: { id: input.taskId },
            select: {
              novelId: true,
              lane: true,
              pendingManualRecovery: true,
            },
          });
          if (!currentTask || currentTask.novelId !== row.novelId || currentTask.lane !== "auto_director") {
            throw new AppError("这项 AI 任务已被替换或已结束，请重新尝试接管。", 409, {
              uiMessage: { key: "serviceErrors:thisAiTaskEndedOrWasReplacedTryTakingOver" },
              code: "DIRECTOR_TASK_SUPERSEDED",
              taskId: input.taskId,
            });
          }

          const activeCommand = await tx.directorRunCommand.findFirst({
            where: {
              id: reusableCommand.id,
              taskId: input.taskId,
              commandType: { in: EXECUTION_COMMAND_TYPES },
              // A locked task needs its own durable queued command because an
              // older leased/running command can finish after this transaction.
              // An unlocked task may safely reuse any active command without
              // resetting its current execution state.
              ...(currentTask.pendingManualRecovery
                ? { status: "queued" }
                : { status: { in: ACTIVE_COMMAND_STATUSES } }),
            },
          });
          if (!activeCommand) {
            return null;
          }
          if (!currentTask.pendingManualRecovery) {
            return { command: activeCommand, manualRecoveryCleared: false };
          }

          const reusableExecutionCommandType = EXECUTION_COMMAND_TYPES.find(
            (commandType) => commandType === activeCommand.commandType,
          );
          if (!reusableExecutionCommandType) {
            throw new AppError("无法恢复这项 AI 任务，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:couldntResumeThisAiTaskRefreshAndTryAgain" } });
          }
          const acceptedTask = await this.stateWriter.clearPendingManualRecovery({
            userCommandId: activeCommand.id,
            where: {
              id: input.taskId,
              novelId: row.novelId,
              lane: "auto_director",
              pendingManualRecovery: true,
              OR: [
                { status: { in: ["queued", "running", "waiting_approval", "failed"] } },
                { pendingManualRecovery: true },
              ],
            },
            data: {
              status: "queued",
              lastError: null,
              ...buildAcceptedTaskState(reusableExecutionCommandType),
              heartbeatAt: new Date(),
              finishedAt: null,
              cancelRequestedAt: null,
            },
          }, { transaction: tx });
          if (acceptedTask.count === 0) {
            throw new AppError("这项 AI 任务已被替换或已结束，请重新尝试接管。", 409, {
              uiMessage: { key: "serviceErrors:thisAiTaskEndedOrWasReplacedTryTakingOver" },
              code: "DIRECTOR_TASK_SUPERSEDED",
              taskId: input.taskId,
            });
          }
          return { command: activeCommand, manualRecoveryCleared: true };
        }, { isolationLevel: "Serializable" }), { label: "director.command.reuse_recovery" });
        if (reusedCommand) {
          if (reusedCommand.manualRecoveryCleared) {
            taskDispatcher.notify({ commandType: reusedCommand.command.commandType, taskId: input.taskId });
          }
          return toAcceptedResponse(reusedCommand.command, null);
        }
      } else {
        return toAcceptedResponse(reusableCommand, null);
      }
    }

    const normalizedPayload = Object.fromEntries(
      Object.entries(input.payload).filter(([, value]) => value !== undefined),
    );
    const idempotencyKey = `${input.commandType}:${row.updatedAt.getTime()}:${hashPayload(normalizedPayload)}`;
    const payloadJson = stableJson(normalizedPayload);
    const commandData = {
      taskId: input.taskId,
      novelId: row.novelId,
      commandType: input.commandType,
      idempotencyKey,
      status: "queued" as const,
      payloadJson,
    };
    const createCommand = () => prisma.$transaction(async (tx) => {
        if (row.novelId) await tx.novel.update({where: {id: row.novelId}, data: {directorEpoch: {increment: 0}}});
        await assertLegacyTaskExecution(input.taskId, input.commandType, true, tx);
        const command = await tx.directorRunCommand.create({ data: commandData });
        const taskUpdate: Parameters<typeof prisma.novelWorkflowTask.updateMany>[0] = {
          where: input.requireActiveTask
            ? {
              id: input.taskId,
              novelId: row.novelId,
              lane: "auto_director",
              status: { in: [...ACTIVE_DIRECTOR_TASK_STATUSES] },
              ...(!input.clearPendingManualRecovery ? { pendingManualRecovery: false } : {}),
            }
            : {
              id: input.taskId,
              novelId: row.novelId,
              lane: "auto_director",
              OR: [
                { status: { in: ["queued", "running", "waiting_approval", "failed"] } },
                { pendingManualRecovery: true },
              ],
              ...(!input.clearPendingManualRecovery ? { pendingManualRecovery: false } : {}),
            },
          data: {
            status: "queued",
            ...(input.preserveLastError ? {} : { lastError: null }),
            ...buildAcceptedTaskState(input.commandType),
            heartbeatAt: new Date(),
            finishedAt: null,
            cancelRequestedAt: null,
          },
        };
        // Adoption can finish after the opening inputs were prepared and before command acceptance.
        if (input.openingStateFilter) {
          taskUpdate.where = { ...taskUpdate.where, ...input.openingStateFilter };
        }
        const acceptedTask = input.clearPendingManualRecovery
          ? await this.stateWriter.clearPendingManualRecovery({
            userCommandId: command.id,
            where: taskUpdate.where!,
            data: taskUpdate.data,
          }, { transaction: tx })
          : await this.stateWriter.updateRunState(taskUpdate, { transaction: tx, many: true });
        if (acceptedTask.count === 0) {
          if (input.openingStateFilter) throw new AppError("开书方向或任务状态有更新，请刷新后再继续。", 409, { uiMessage: { key: "serviceErrors:theBookDirectionOrTaskChangedRefreshBeforeContinuing" } });
          if (!input.clearPendingManualRecovery) {
            const currentTask = await tx.novelWorkflowTask.findUnique({
              where: { id: input.taskId },
              select: { pendingManualRecovery: true },
            });
            if (currentTask?.pendingManualRecovery) {
              throw new AppError("This auto director task is waiting for explicit manual recovery.", 409, {
                uiMessage: { key: "serviceErrors:thisAutoDirectorTaskIsWaitingForExplicitManualRecovery" },
                code: "DIRECTOR_MANUAL_RECOVERY_REQUIRED",
                taskId: input.taskId,
              });
            }
          }
          throw new AppError("这项 AI 任务已被替换或已结束，请重新尝试接管。", 409, {
            uiMessage: { key: "serviceErrors:thisAiTaskEndedOrWasReplacedTryTakingOver" },
            code: "DIRECTOR_TASK_SUPERSEDED",
            taskId: input.taskId,
          });
        }
        return command;
      }, { isolationLevel: "Serializable" });

    try {
      const command = await withSqliteRetry(createCommand, { label: "director.command.create" });
      taskDispatcher.notify({ commandType: input.commandType, taskId: input.taskId });
      return toAcceptedResponse(command, null);
    } catch (error) {
      if (!isUniqueConstraintError(error) || input.allowTerminalReuse === false) {
        throw error;
      }
      const existing = await prisma.directorRunCommand.findFirst({
        where: {
          taskId: input.taskId,
          commandType: input.commandType,
          idempotencyKey,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      if (!existing) {
        throw error;
      }
      return toAcceptedResponse(existing, null);
    }
  }

}
