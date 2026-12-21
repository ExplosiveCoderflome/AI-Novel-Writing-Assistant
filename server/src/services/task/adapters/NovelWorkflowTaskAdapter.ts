import type {
  NovelWorkflowCheckpoint,
} from "@ai-novel/shared/types/novelWorkflow";
import type {
  DirectorAutoExecutionState,
  DirectorLLMOptions,
  DirectorTaskNotice,
} from "@ai-novel/shared/types/novelDirector";
import type { ResourceRef } from "@ai-novel/shared/types/agent";
import type { TaskStatus, TaskUiMessages, UnifiedTaskDetail, UnifiedTaskSummary } from "@ai-novel/shared/types/task";
import {getWorkflowUiMessage,getWorkflowStageUiMessage} from "@ai-novel/shared/taskUi";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { DirectorCommandService } from "../../novel/director/commands/DirectorCommandService";
import { readDirectorTaskDetailProjection } from "../../novel/director/state/DirectorStateReader";
import { DirectorTaskStateWriter } from "../../novel/director/state/DirectorTaskStateWriter";
import {
  buildSkippableAutoExecutionReviewBlockingReason,
  buildSkippableAutoExecutionReviewCheckpointSummary,
  buildSkippableAutoExecutionReviewFailureSummary,
  buildSkippableAutoExecutionReviewRecoveryHint,
  isSkippableAutoExecutionReviewFailure,
} from "../../novel/director/automation/novelDirectorAutoExecutionFailure";
import { NovelWorkflowService } from "../../novel/workflow/NovelWorkflowService";
import {
  getDirectorLlmOptionsFromSeedPayload,
  type DirectorWorkflowSeedPayload,
} from "../../novel/director/runtime/novelDirectorHelpers";
import { isAutoDirectorRecoveryInProgress } from "../../novel/workflow/novelWorkflowRecoveryHeuristics";
import {
  buildNovelCreateResumeTarget,
  parseMilestones,
  parseSeedPayload,
  parseResumeTarget,
  resumeTargetToRoute,
} from "../../novel/workflow/novelWorkflow.shared";
import { getTaskRecordUiMessages,
  buildTaskRecoveryHint,
  isArchivableTaskStatus,
  normalizeFailureSummary,
} from "../taskSupport";
import { toTaskTokenUsageSummary } from "../taskTokenUsageSummary";
import {
  archiveTask as recordTaskArchive,
  getArchivedTaskIds,
  isTaskArchived,
} from "../taskArchive";
import { buildNovelWorkflowDetailSteps } from "../novelWorkflowDetailSteps";
import { buildWorkflowExplainability } from "../novelWorkflowExplainability";
import { buildNovelWorkflowNextActionLabel, shouldOfferOpeningRetry } from "../novelWorkflowTaskSummary";

function buildOwnerLabel(row: {
  novel?: { title: string } | null;
  title: string;
}): string {
  return row.novel?.title?.trim() || row.title.trim() || "小说主任务";
}

function parseLinkedPipelineJobId(seedPayloadJson?: string | null): string | null {
  if (!seedPayloadJson?.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(seedPayloadJson) as {
      autoExecution?: {
        pipelineJobId?: unknown;
      };
    };
    return typeof parsed.autoExecution?.pipelineJobId === "string"
      && parsed.autoExecution.pipelineJobId.trim()
      ? parsed.autoExecution.pipelineJobId.trim()
      : null;
  } catch {
    return null;
  }
}

function parseTaskNotice(seedPayloadJson?: string | null): DirectorTaskNotice | null {
  const seedPayload = parseSeedPayload<DirectorWorkflowSeedPayload>(seedPayloadJson);
  const notice = seedPayload?.taskNotice;
  const seedResumeTarget = typeof seedPayload?.resumeTarget === "string"
    ? parseResumeTarget(seedPayload.resumeTarget)
    : (seedPayload?.resumeTarget && typeof seedPayload.resumeTarget === "object"
      ? seedPayload.resumeTarget as NonNullable<ReturnType<typeof parseResumeTarget>>
      : null);
  if (!notice || typeof notice !== "object") {
    return null;
  }
  if (typeof notice.code !== "string" || !notice.code.trim()) {
    return null;
  }
  if (typeof notice.summary !== "string" || !notice.summary.trim()) {
    return null;
  }
  const action = notice.action && typeof notice.action === "object"
    ? notice.action
    : null;
  return {
    code: notice.code.trim(),
    summary: notice.summary.trim(),
    action: action && typeof action.type === "string" && typeof action.label === "string"
      ? {
        type: action.type === "open_structured_outline" ? "open_structured_outline" : "open_structured_outline",
        label: action.label.trim() || "打开当前卷拆章",
        volumeId: typeof action.volumeId === "string" && action.volumeId.trim()
          ? action.volumeId.trim()
          : (seedResumeTarget?.volumeId?.trim() || null),
      }
      : null,
  };
}

function mergeResumeTargets(
  primary: ReturnType<typeof parseResumeTarget>,
  fallback: ReturnType<typeof parseResumeTarget>,
) {
  if (!primary) {
    return fallback;
  }
  if (!fallback) {
    return primary;
  }
  return {
    ...fallback,
    ...primary,
    stage: primary.stage === "basic" && fallback.stage !== "basic"
      ? fallback.stage
      : primary.stage,
    chapterId: primary.chapterId ?? fallback.chapterId ?? null,
    volumeId: primary.volumeId ?? fallback.volumeId ?? null,
  };
}

function hasCandidateSelectionPhase(seedPayloadJson?: string | null): boolean {
  const seedPayload = parseSeedPayload<DirectorWorkflowSeedPayload>(seedPayloadJson);
  if (!seedPayload) {
    return false;
  }
  if (seedPayload.candidateStage) {
    return true;
  }
  const phase = seedPayload.directorSession && typeof seedPayload.directorSession === "object"
    ? (seedPayload.directorSession as { phase?: unknown }).phase
    : null;
  return phase === "candidate_selection";
}

function parseAutoExecutionState(seedPayloadJson?: string | null): DirectorAutoExecutionState | null {
  const seedPayload = parseSeedPayload<DirectorWorkflowSeedPayload>(seedPayloadJson);
  if (!seedPayload?.autoExecution || typeof seedPayload.autoExecution !== "object") {
    return null;
  }
  return seedPayload.autoExecution as DirectorAutoExecutionState;
}

export function normalizeWorkflowResumeTargetForCandidateSelection(input: {
  id: string;
  checkpointType: string | null;
  currentItemKey: string | null;
  resumeTargetJson: string | null;
  seedPayloadJson?: string | null;
}) {
  // The saved handoff owns navigation; candidate history remains useful after confirmation.
  const savedTarget = parseResumeTarget(input.resumeTargetJson);
  if (savedTarget?.route === "/lab/director/:novelId" && savedTarget.novelId?.trim()) {
    return savedTarget;
  }
  const seedResumeTarget = parseSeedPayload<DirectorWorkflowSeedPayload>(input.seedPayloadJson)?.resumeTarget;
  const parsed = mergeResumeTargets(
    parseResumeTarget(input.resumeTargetJson),
    typeof seedResumeTarget === "string"
      ? parseResumeTarget(seedResumeTarget)
      : (seedResumeTarget && typeof seedResumeTarget === "object"
        ? seedResumeTarget as NonNullable<ReturnType<typeof parseResumeTarget>>
        : null),
  );
  const isCandidateSelectionTask = input.checkpointType === "candidate_selection_required"
    || input.currentItemKey === "auto_director"
    || input.currentItemKey?.startsWith("candidate_") === true
    || hasCandidateSelectionPhase(input.seedPayloadJson);
  if (!isCandidateSelectionTask) {
    return parsed;
  }
  return buildNovelCreateResumeTarget(input.id, "director");
}

function isCompletedOpeningHandoff(row: {
  lane: string;
  status: string;
  currentItemKey: string | null;
  resumeTargetJson: string | null;
}): boolean {
  const target = parseResumeTarget(row.resumeTargetJson);
  return row.lane === "auto_director" && row.status === "succeeded"
    && row.currentItemKey === "opening_complete"
    && target?.route === "/lab/director/:novelId" && Boolean(target.novelId?.trim());
}

function mapSummary(row: {
  id: string;
  title: string;
  lane: string;
  status: string;
  pendingManualRecovery?: boolean | null;
  progress: number;
  currentStage: string | null;
  currentItemKey: string | null;
  currentItemLabel: string | null;
  checkpointType: string | null;
  checkpointSummary: string | null;
  resumeTargetJson: string | null;
  attemptCount: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  heartbeatAt: Date | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  llmCallCount: number;
  lastTokenRecordedAt: Date | null;
  novelId: string | null;
  novel?: { title: string } | null;
  seedPayloadJson?: string | null;
}): UnifiedTaskSummary {
  const completedOpening = isCompletedOpeningHandoff(row);
  const pendingManualRecovery = Boolean(row.pendingManualRecovery);
  const status = (pendingManualRecovery && (row.status === "queued" || row.status === "running")
    ? "queued"
    : row.status) as TaskStatus;
  const checkpointType = row.checkpointType as NovelWorkflowCheckpoint | null;
  const autoExecution = parseAutoExecutionState(row.seedPayloadJson);
  const isRecoveryInProgress = isAutoDirectorRecoveryInProgress({
    status,
    lastError: row.lastError,
  });
  const isSkippableReviewBlockedFailure = status === "failed"
    && checkpointType === "chapter_batch_ready"
    && isSkippableAutoExecutionReviewFailure(row.lastError);
  const lastError = (isRecoveryInProgress || isSkippableReviewBlockedFailure) ? null : row.lastError;
  const resumeTarget = normalizeWorkflowResumeTargetForCandidateSelection({
    id: row.id,
    checkpointType: row.checkpointType,
    currentItemKey: row.currentItemKey,
    resumeTargetJson: row.resumeTargetJson,
    seedPayloadJson: row.seedPayloadJson,
  });
  const sourceRoute = resumeTargetToRoute(resumeTarget);
  const ownerLabel = buildOwnerLabel(row);
  const linkedPipelineJobId = parseLinkedPipelineJobId(row.seedPayloadJson);
  const taskNotice = parseTaskNotice(row.seedPayloadJson);
  const targetResources: ResourceRef[] = [{
    type: "task",
    id: row.id,
    label: row.title,
    route: sourceRoute,
  }];
  if (linkedPipelineJobId && row.novelId) {
    targetResources.push({
      type: "generation_job" as const,
      id: linkedPipelineJobId,
      label: "章节流水线",
      route: `/novels/${row.novelId}/edit`,
    });
  }
  const explainability = buildWorkflowExplainability({
    status,
    pendingManualRecovery,
    currentStage: row.currentStage,
    currentItemKey: row.currentItemKey,
    checkpointType,
    lastError: row.lastError,
    executionScopeLabel: autoExecution?.scopeLabel ?? null,
  });
  const blockingReason = isSkippableReviewBlockedFailure
    ? buildSkippableAutoExecutionReviewBlockingReason(autoExecution)
    : explainability.blockingReason;
  const checkpointSummary = isSkippableReviewBlockedFailure
    ? buildSkippableAutoExecutionReviewCheckpointSummary({
      scopeLabel: autoExecution?.scopeLabel?.trim() || "前 10 章",
      autoExecution,
    })
    : row.checkpointSummary;
  const failureSummary = status === "failed"
    ? (isSkippableReviewBlockedFailure
      ? buildSkippableAutoExecutionReviewFailureSummary(autoExecution)
      : normalizeFailureSummary(lastError, "Novel workflow stopped without a recorded error."))
    : null;
  const recoveryHint = isSkippableReviewBlockedFailure
    ? buildSkippableAutoExecutionReviewRecoveryHint(autoExecution)
    : status === "failed" && row.lane === "auto_director" && row.currentItemKey === "candidate_direction_batch"
      ? "在这本书的开书页重试，导演会沿用已保存的想法和设置，重新生成本轮方向。"
      : pendingManualRecovery
        ? (row.lastError?.trim() || "服务重启后任务已暂停，等待手动恢复。")
        : buildTaskRecoveryHint("novel_workflow", status);
  const uiMessages: TaskUiMessages = {
    ...(!isSkippableReviewBlockedFailure&&!pendingManualRecovery?getTaskRecordUiMessages("novel_workflow",status,completedOpening?null:row.currentStage):{}),
    ...explainability.uiMessages,
  };
  const stageMessage=getWorkflowStageUiMessage(row.currentStage);
  if(stageMessage)uiMessages.currentStage=stageMessage;
  if(isSkippableReviewBlockedFailure)delete uiMessages.blockingReason;
  if(pendingManualRecovery&&!row.lastError?.trim())uiMessages.recoveryHint=getWorkflowUiMessage("reason.manual");
  if(completedOpening){
    uiMessages.currentStage=getWorkflowUiMessage("opening.stage");
    uiMessages.executionScopeLabel=getWorkflowUiMessage("opening.stage");
    uiMessages.displayStatus=getWorkflowUiMessage("opening.confirmed");
    uiMessages.nextActionLabel=getWorkflowUiMessage("action.director");
  }
  if (status === "failed" && row.lane === "auto_director" && row.currentItemKey === "candidate_direction_batch") delete uiMessages.recoveryHint;
  return {
    id: row.id,
    kind: "novel_workflow",
    title: row.title,
    status,
    pendingManualRecovery,
    progress: row.progress,
    currentStage: completedOpening ? "开书准备" : row.currentStage,
    currentItemKey: row.currentItemKey,
    currentItemLabel: row.currentItemLabel,
    executionScopeLabel: completedOpening ? "开书准备" : autoExecution?.scopeLabel?.trim() || null,
    displayStatus: completedOpening ? "开书方向已确认" : explainability.displayStatus,
    blockingReason,
    resumeAction: explainability.resumeAction,
    lastHealthyStage: explainability.lastHealthyStage,
    attemptCount: row.attemptCount,
    maxAttempts: row.maxAttempts,
    lastError,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    heartbeatAt: row.heartbeatAt?.toISOString() ?? null,
    ownerId: row.novelId ?? row.id,
    ownerLabel,
    sourceRoute,
    checkpointType,
    checkpointSummary,
    resumeTarget,
    nextActionLabel: completedOpening ? "打开小说导演台" : buildNovelWorkflowNextActionLabel(
      status,
      checkpointType,
      autoExecution?.scopeLabel ?? null,
      pendingManualRecovery,
      uiMessages,
    ),
    noticeCode: taskNotice?.code ?? null,
    noticeSummary: taskNotice?.summary ?? null,
    failureCode: status === "failed" && !isSkippableReviewBlockedFailure ? "NOVEL_WORKFLOW_FAILED" : null,
    failureSummary,
    recoveryHint,
    uiMessages,
    tokenUsage: toTaskTokenUsageSummary({
      promptTokens: row.promptTokens,
      completionTokens: row.completionTokens,
      totalTokens: row.totalTokens,
      llmCallCount: row.llmCallCount,
      lastTokenRecordedAt: row.lastTokenRecordedAt,
    }),
    sourceResource: row.novelId
      ? {
        type: "novel",
        id: row.novelId,
        label: ownerLabel,
        route: sourceRoute,
      }
      : {
        type: "task",
        id: row.id,
        label: row.title,
        route: sourceRoute,
      },
    targetResources,
  };
}

// Read only the latest command for each active pre-book task. Filtering expired
// leases first would incorrectly revive older attempts after a retry.
export async function projectInterruptedOpenings<T extends {
  id: string; directorVersion?: string | null; lane: string; novelId: string | null; status: string;
  cancelRequestedAt?: Date | null;
}>(rows: T[]): Promise<T[]> {
  const ids = rows.filter(row => row.directorVersion === "v2" && row.lane === "auto_director"
    && !row.novelId && !row.cancelRequestedAt && (row.status === "queued" || row.status === "running")).map(row => row.id);
  if (!ids.length) return rows;

  const latest = await prisma.directorRunCommand.findMany({
    where: { taskId: { in: ids } },
    orderBy: [{ taskId: "asc" }, { createdAt: "desc" }, { id: "desc" }],
    distinct: ids.length > 1 ? ["taskId"] : undefined,
    take: ids.length === 1 ? 1 : undefined,
    select: { taskId: true, novelId: true, commandType: true, status: true, leaseExpiresAt: true },
  });
  const now = new Date();
  const interrupted = new Set(latest.filter(command =>
    !command.novelId && ["generate_candidates", "refine_candidates", "patch_candidate", "refine_titles", "confirm_candidate"].includes(command.commandType)
    && (command.status === "leased" || command.status === "running")
    && command.leaseExpiresAt && command.leaseExpiresAt <= now
  ).map(command => command.taskId));
  return rows.map(row => interrupted.has(row.id)
    ? { ...row, status: "failed", pendingManualRecovery: true, lastError: "开书操作中断，请重试。" }
    : row);
}

export class NovelWorkflowTaskAdapter {
  private readonly workflowService = new NovelWorkflowService();
  private readonly directorCommandService = new DirectorCommandService(this.workflowService);
  readonly novelDirectorService = {
    continueTask: (taskId: string, input?: Parameters<DirectorCommandService["enqueueContinueCommand"]>[1]) =>
      this.directorCommandService.enqueueContinueCommand(taskId, input).then(() => undefined),
  };

  async list(input: {
    status?: TaskStatus;
    keyword?: string;
    take: number;
  }): Promise<UnifiedTaskSummary[]> {
    const archivedIds = await getArchivedTaskIds("novel_workflow");
    const rows = await prisma.novelWorkflowTask.findMany({
      where: {
        ...(archivedIds.length
          ? {
            id: {
              notIn: archivedIds,
            },
          }
          : {}),
        lane: "auto_director",
        ...(input.status ? { status: input.status } : {}),
        ...(input.keyword
          ? {
            OR: [
              { title: { contains: input.keyword } },
              { id: { contains: input.keyword } },
              { novel: { title: { contains: input.keyword } } },
            ],
          }
          : {}),
      },
      include: {
        novel: {
          select: {
            title: true,
          },
        },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: input.take,
    });
    const visibleRows = rows.filter((row) => {
      if (row.lane !== "manual_create" || !row.novelId) {
        return true;
      }
      return !rows.some((candidate) =>
        candidate.id !== row.id
        && candidate.novelId === row.novelId
        && candidate.lane === "auto_director"
        && ["queued", "running", "waiting_approval", "succeeded"].includes(candidate.status)
        && candidate.updatedAt >= row.updatedAt);
    });

    return visibleRows.map((row) => mapSummary(row));
  }

  async detail(id: string, _options: { heal?: boolean } = {}): Promise<UnifiedTaskDetail | null> {
    return this.readDetail(id, "full");
  }

  async detailCompact(id: string): Promise<UnifiedTaskDetail | null> {
    return this.readDetail(id, "compact");
  }

  private async readDetail(
    id: string,
    projectionMode: "full" | "compact",
  ): Promise<UnifiedTaskDetail | null> {
    if (await isTaskArchived("novel_workflow", id)) {
      return null;
    }
    const rawRow = await prisma.novelWorkflowTask.findUnique({
      where: { id },
      include: {
        novel: {
          select: {
            title: true,
          },
        },
      },
    });
    if (!rawRow) {
      return null;
    }
    const [row] = await projectInterruptedOpenings([rawRow]);

    const summary = mapSummary(row);
    const resumeTarget = normalizeWorkflowResumeTargetForCandidateSelection({
      id: row.id,
      checkpointType: row.checkpointType,
      currentItemKey: row.currentItemKey,
      resumeTargetJson: row.resumeTargetJson,
      seedPayloadJson: row.seedPayloadJson,
    });
    const milestones = parseMilestones(row.milestonesJson);
    const directorProjection = readDirectorTaskDetailProjection(row, projectionMode);
    const boundLlm = getDirectorLlmOptionsFromSeedPayload(
      directorProjection.effectiveTaskData as DirectorWorkflowSeedPayload,
    );

    return {
      ...summary,
      provider: boundLlm?.provider ?? null,
      model: boundLlm?.model ?? null,
      startedAt: row.startedAt?.toISOString() ?? null,
      finishedAt: row.finishedAt?.toISOString() ?? null,
      retryCountLabel: `${row.attemptCount}/${row.maxAttempts}`,
      meta: {
        ...(shouldOfferOpeningRetry(row) ? { openingRetry: true } : {}),
        directorVersion: row.directorVersion ?? "v1",
        directorEpoch: row.directorEpoch ?? 0,
        lane: row.lane,
        checkpointType: row.checkpointType,
        checkpointSummary: row.checkpointSummary,
        resumeTarget,
        directorSession: directorProjection.directorSession,
        llm: boundLlm
          ? {
            provider: boundLlm.provider ?? null,
            model: boundLlm.model ?? null,
            temperature: boundLlm.temperature ?? null,
          }
          : null,
        taskNotice: parseTaskNotice(row.seedPayloadJson),
        seedPayload: directorProjection.seedPayload,
        milestones,
        cancelRequestedAt: row.cancelRequestedAt?.toISOString() ?? null,
      },
      steps: isCompletedOpeningHandoff(row) ? [{
        key: "opening_complete", label: "确认开书方向", status: "succeeded",
        startedAt: row.startedAt?.toISOString() ?? null, updatedAt: summary.updatedAt,
      }] : buildNovelWorkflowDetailSteps({
        lane: row.lane,
        novelId: row.novelId,
        status: summary.status,
        pendingManualRecovery: summary.pendingManualRecovery,
        currentItemKey: row.currentItemKey,
        checkpointType: row.checkpointType as NovelWorkflowCheckpoint | null,
        directorSessionPhase: directorProjection.directorSession && typeof directorProjection.directorSession === "object"
          ? (directorProjection.directorSession as { phase?: unknown }).phase
          : null,
        createdAt: summary.createdAt,
        updatedAt: summary.updatedAt,
      }),
      failureDetails: row.lastError,
    };
  }

  async retry(input: {
    id: string;
    llmOverride?: Pick<DirectorLLMOptions, "provider" | "model" | "temperature">;
    resume?: boolean;
    batchAlreadyStartedCount?: number;
  }): Promise<UnifiedTaskDetail> {
    const { id, llmOverride, resume, batchAlreadyStartedCount } = input;
    if (await isTaskArchived("novel_workflow", id)) {
      throw new AppError("Task not found.", 404, { uiMessage: { key: "serviceErrors:taskNotFound2" } });
    }
    const row = await this.workflowService.getTaskById(id);
    if (!row) {
      throw new AppError("Task not found.", 404, { uiMessage: { key: "serviceErrors:taskNotFound2" } });
    }
    const shouldResumeAutoDirector = row.lane === "auto_director" && (
      resume === true
      || (resume !== false && (row.status === "failed" || row.status === "cancelled"))
    );
    if (row.lane === "auto_director" && llmOverride) {
      await this.workflowService.applyAutoDirectorLlmOverride(id, llmOverride);
    }
    if (row.lane === "auto_director") {
      await new DirectorTaskStateWriter(this.workflowService).retryTask(id);
    } else {
      await this.workflowService.retryTask(id);
    }
    if (shouldResumeAutoDirector) {
      await this.novelDirectorService.continueTask(id, {
        batchAlreadyStartedCount,
        forceResume: true,
      });
    }
    const detail = await this.detail(id);
    if (!detail) {
      throw new AppError("Task not found after retry.", 404, { uiMessage: { key: "serviceErrors:taskNotFoundAfterRetry" } });
    }
    return detail;
  }

  async cancel(id: string): Promise<UnifiedTaskDetail> {
    if (await isTaskArchived("novel_workflow", id)) {
      throw new AppError("Task not found.", 404, { uiMessage: { key: "serviceErrors:taskNotFound2" } });
    }
    const row = await this.workflowService.getTaskById(id);
    if (!row) {
      throw new AppError("Task not found.", 404, { uiMessage: { key: "serviceErrors:taskNotFound2" } });
    }
    if (row.lane === "auto_director") {
      await this.directorCommandService.enqueueCancelCommand(id);
    } else {
      await this.workflowService.cancelTask(id);
    }
    const detail = await this.detail(id);
    if (!detail) {
      throw new AppError("Task not found after cancellation.", 404, { uiMessage: { key: "serviceErrors:taskNotFoundAfterCancellation" } });
    }
    return detail;
  }

  async archive(id: string): Promise<UnifiedTaskDetail | null> {
    if (await isTaskArchived("novel_workflow", id)) {
      return null;
    }

    const row = await prisma.novelWorkflowTask.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!row) {
      throw new AppError("Task not found.", 404, { uiMessage: { key: "serviceErrors:taskNotFound2" } });
    }
    if (!isArchivableTaskStatus(row.status as TaskStatus)) {
      throw new AppError("Only completed, failed, or cancelled tasks can be archived.", 400, { uiMessage: { key: "serviceErrors:onlyCompletedFailedOrCancelledTasksCanBeArchived" } });
    }
    await recordTaskArchive("novel_workflow", id);
    return null;
  }
}
