import { prisma } from "../../../db/prisma";
import type { Prisma } from "@prisma/client";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { getArchivedTaskIdSet, isTaskArchived } from "../../task/taskArchive";
import type { TaskStatus } from "@ai-novel/shared/types/task";
import type {
  NovelWorkflowCheckpoint,
  NovelWorkflowLane,
  NovelWorkflowResumeTarget,
  NovelWorkflowStage,
} from "@ai-novel/shared/types/novelWorkflow";
import { NovelVolumeService } from "../volume/NovelVolumeService";
import { AutoDirectorFollowUpNotificationService } from "../../task/autoDirectorFollowUps/AutoDirectorFollowUpNotificationService";
import type { AutoDirectorEventWorkflowSnapshot } from "../../task/autoDirectorFollowUps/autoDirectorFollowUpEventBuilder";
import {
  buildCreationStudioResumeTarget,
  buildNovelCreateResumeTarget,
  buildNovelEditResumeTarget,
  buildShortStoryResumeTarget,
  parseResumeTarget,
  stringifyResumeTarget,
  mergeSeedPayload,
} from "./novelWorkflow.shared";
import { buildWorkflowTaskInitialData } from "./taskCreation";
import {
  mapStageToTab,
} from "./novelWorkflow.helpers";
import { isStaleAutoDirectorRunningTask } from "./autoDirectorStaleTaskRecovery";

export type NovelWorkflowTaskUpdateArgs = Parameters<typeof prisma.novelWorkflowTask.update>[0];
export type NovelWorkflowTaskUpdateManyArgs = Parameters<typeof prisma.novelWorkflowTask.updateMany>[0];
export type TaskWriteGuard = () => Prisma.NovelWorkflowTaskWhereInput | undefined;

const ACTIVE_STATUSES = ["queued", "running", "waiting_approval"] as const;

export class NovelWorkflowStoreService {
  constructor(private readonly taskWriteGuard?: TaskWriteGuard) {}

  // Re-evaluate expiring conditions on each SQLite retry, in the write itself.
  private guardedWhere(where: Prisma.NovelWorkflowTaskWhereUniqueInput): Prisma.NovelWorkflowTaskWhereUniqueInput {
    const guard = this.taskWriteGuard?.();
    if (!guard) return where;
    const and = where.AND ?? [];
    return { ...where, AND: [...(Array.isArray(and) ? and : [and]), guard] };
  }

  public readonly volumeService = new NovelVolumeService();

  public readonly autoDirectorFollowUpNotificationService = new AutoDirectorFollowUpNotificationService();

  public updateTaskWithRetry(args: NovelWorkflowTaskUpdateArgs, transaction?: Prisma.TransactionClient) {
    const write = () => (transaction ?? prisma).novelWorkflowTask.update({
      ...args, where: this.guardedWhere(args.where),
    });
    return transaction ? write() : withSqliteRetry(write, { label: "novelWorkflowTask.update" });
  }

  public updateTaskManyWithRetry(args: NovelWorkflowTaskUpdateManyArgs, transaction?: Prisma.TransactionClient) {
    const write = () => {
      const guard = this.taskWriteGuard?.();
      return (transaction ?? prisma).novelWorkflowTask.updateMany(guard
        ? { ...args, where: { AND: [args.where ?? {}, guard] } }
        : args);
    };
    return transaction ? write() : withSqliteRetry(write, { label: "novelWorkflowTask.updateMany" });
  }

  private toAutoDirectorEventSnapshot(row: {
    id: string;
    novelId: string | null;
    lane: string;
    status: string;
    progress?: number | null;
    currentStage: string | null;
    checkpointType: string | null;
    checkpointSummary?: string | null;
    currentItemLabel?: string | null;
    pendingManualRecovery: boolean;
    lastError?: string | null;
    updatedAt: Date;
    seedPayloadJson?: string | null;
    novel?: {
      title?: string | null;
    } | null;
  } | null): AutoDirectorEventWorkflowSnapshot | null {
    if (!row || row.lane !== "auto_director") {
      return null;
    }
    return {
      id: row.id,
      novelId: row.novelId,
      status: row.status as TaskStatus,
      progress: row.progress ?? null,
      currentStage: row.currentStage,
      checkpointType: row.checkpointType as NovelWorkflowCheckpoint | null,
      checkpointSummary: row.checkpointSummary ?? null,
      currentItemLabel: row.currentItemLabel ?? null,
      pendingManualRecovery: row.pendingManualRecovery,
      updatedAt: row.updatedAt,
      seedPayloadJson: row.seedPayloadJson ?? null,
      novel: row.novel ?? null,
    };
  }

  private async notifyAutoDirectorTaskTransition(input: {
    before: {
      id: string;
      novelId: string | null;
      lane: string;
      status: string;
      progress?: number | null;
      currentStage: string | null;
      checkpointType: string | null;
      checkpointSummary?: string | null;
      currentItemLabel?: string | null;
      pendingManualRecovery: boolean;
      updatedAt: Date;
      seedPayloadJson?: string | null;
      novel?: {
        title?: string | null;
      } | null;
    } | null;
    after: {
      id: string;
      novelId: string | null;
      lane: string;
      status: string;
      progress?: number | null;
      currentStage: string | null;
      checkpointType: string | null;
      checkpointSummary?: string | null;
      currentItemLabel?: string | null;
      pendingManualRecovery: boolean;
      updatedAt: Date;
      seedPayloadJson?: string | null;
      novel?: {
        title?: string | null;
      } | null;
    } | null;
  }): Promise<void> {
    await this.autoDirectorFollowUpNotificationService.handleTaskTransition({
      before: this.toAutoDirectorEventSnapshot(input.before),
      after: this.toAutoDirectorEventSnapshot(input.after),
    });
  }

  public async updateWorkflowTaskWithNotifications<T extends {
    id: string;
    novelId: string | null;
    lane: string;
    status: string;
    progress?: number | null;
    currentStage: string | null;
    checkpointType: string | null;
    checkpointSummary?: string | null;
    currentItemLabel?: string | null;
    pendingManualRecovery: boolean;
    lastError?: string | null;
    updatedAt: Date;
    seedPayloadJson?: string | null;
  }>(input: {
    before: T;
    data: NovelWorkflowTaskUpdateArgs["data"];
  }): Promise<T> {
    const next = await withSqliteRetry(
      () => prisma.novelWorkflowTask.update({
        where: this.guardedWhere({ id: input.before.id }),
        data: input.data,
        include: {
          novel: {
            select: {
              title: true,
            },
          },
        },
      }),
      { label: "novelWorkflowTask.update" },
    ) as unknown as T;
    const stepStatus = next.pendingManualRecovery
      ? "waiting_approval"
      : next.status === "failed"
        ? "failed"
        : next.status === "cancelled"
          ? "skipped"
          : next.status === "succeeded"
            ? "succeeded"
            : null;
    if (stepStatus) {
      await withSqliteRetry(
        () => prisma.directorStepRun.updateMany({
          where: { taskId: next.id, status: "running" },
          data: {
            status: stepStatus,
            finishedAt: new Date(),
            ...(stepStatus === "failed" ? { error: next.lastError ?? "自动导演任务执行失败。" } : {}),
          },
        }),
        { label: "directorStepRun.finalizeRunning" },
      );
    }
    await this.notifyAutoDirectorTaskTransition({
      before: input.before,
      after: next,
    });
    return next;
  }

  public async getVisibleRowsByNovelIdRaw(novelId: string, lane?: NovelWorkflowLane) {
    const rows = await prisma.novelWorkflowTask.findMany({
      where: {
        novelId,
        ...(lane ? { lane } : {}),
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: 10,
    });
    const archived = await getArchivedTaskIdSet("novel_workflow", rows.map((row) => row.id));
    return rows.filter((row) => !archived.has(row.id));
  }

  public async getVisibleRowsByNovelId(novelId: string, lane?: NovelWorkflowLane) {
    return this.getVisibleRowsByNovelIdRaw(novelId, lane);
  }

  public async getVisibleRowByIdRaw(taskId: string) {
    if (await isTaskArchived("novel_workflow", taskId)) {
      return null;
    }
    return prisma.novelWorkflowTask.findUnique({
      where: { id: taskId },
    });
  }

  public async getVisibleRowById(taskId: string) {
    return this.getVisibleRowByIdRaw(taskId);
  }

  public async findLatestVisibleTaskByNovelId(novelId: string, lane?: NovelWorkflowLane) {
    const rows = await this.getVisibleRowsByNovelId(novelId, lane);
    return rows[0] ?? null;
  }

  public async listVisibleTasksByNovelAndLane(novelId: string, lane: NovelWorkflowLane) {
    return this.getVisibleRowsByNovelId(novelId, lane);
  }

  public async findActiveTaskByNovelAndLane(novelId: string, lane: NovelWorkflowLane) {
    const rows = await this.getVisibleRowsByNovelId(novelId, lane);
    return rows.find((row) => ACTIVE_STATUSES.includes(row.status as (typeof ACTIVE_STATUSES)[number])) ?? null;
  }

  public async listActiveTasksByNovelAndLane(novelId: string, lane: NovelWorkflowLane) {
    const rows = await this.getVisibleRowsByNovelId(novelId, lane);
    return rows.filter((row) => ACTIVE_STATUSES.includes(row.status as (typeof ACTIVE_STATUSES)[number]));
  }

  public async listRecoverableAutoDirectorTasks(options: {
    includeStaleRunningFlag?: boolean;
  } = {}) {
    const rows = await prisma.novelWorkflowTask.findMany({
      where: {
        lane: "auto_director",
        status: {
          in: ["queued", "running"],
        },
        pendingManualRecovery: false,
      },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        status: true,
        lane: true,
        currentItemKey: true,
        pendingManualRecovery: true,
        cancelRequestedAt: true,
        heartbeatAt: true,
        updatedAt: true,
      },
    });
    const archived = await getArchivedTaskIdSet("novel_workflow", rows.map((row) => row.id));
    return rows
      .filter((row) => !archived.has(row.id))
      .map((row) => ({
        id: row.id,
        status: row.status,
        ...(options.includeStaleRunningFlag
          ? { stale: isStaleAutoDirectorRunningTask(row) }
          : {}),
      }));
  }

  public async getTaskById(taskId: string) {
    return this.getVisibleRowById(taskId);
  }

  public async getTaskByIdWithoutHealing(taskId: string) {
    return this.getVisibleRowByIdRaw(taskId);
  }

  public async getNovelTitle(novelId: string): Promise<string | null> {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      select: { title: true },
    });
    return novel?.title ?? null;
  }

  public buildResumeTarget(input: {
    taskId: string;
    novelId?: string | null;
    lane: NovelWorkflowLane;
    stage: NovelWorkflowStage;
    chapterId?: string | null;
    volumeId?: string | null;
  }): NovelWorkflowResumeTarget {
    if (input.lane === "creation_studio") {
      return input.novelId
        ? buildShortStoryResumeTarget(input.novelId, input.taskId)
        : buildCreationStudioResumeTarget(input.taskId);
    }
    if (!input.novelId) {
      return buildNovelCreateResumeTarget(input.taskId, input.lane === "auto_director" ? "director" : null);
    }
    return buildNovelEditResumeTarget({
      novelId: input.novelId,
      taskId: input.taskId,
      lane: input.lane,
      stage: mapStageToTab(input.stage),
      chapterId: input.chapterId,
      volumeId: input.volumeId,
    });
  }

  public async createWorkflow(input: {
    workflowTaskId?: string | null;
    novelId?: string | null;
    lane: NovelWorkflowLane;
    title?: string | null;
    seedPayload?: Record<string, unknown>;
    forceNew?: boolean;
    initialState?: {
      stage: NovelWorkflowStage;
      itemKey?: string | null;
      itemLabel: string;
      progress?: number;
      chapterId?: string | null;
      volumeId?: string | null;
    };
  }) {
    const novelTitle = input.novelId ? await this.getNovelTitle(input.novelId) : null;
    const initialState = input.initialState;
    const { data: initialTaskData, initialStage } = buildWorkflowTaskInitialData(input, novelTitle);
    // The manual form reserves its task identity before its first network request.
    if (input.lane === "manual_create" && !input.novelId && input.workflowTaskId &&
        /^manual-create-[a-f0-9]{32}$/.test(input.workflowTaskId)) {
      const id = input.workflowTaskId;
      return prisma.novelWorkflowTask.upsert({
        where: {id},
        create: {...initialTaskData, id, resumeTargetJson: stringifyResumeTarget(buildNovelCreateResumeTarget(id))},
        update: {id},
      });
    }
    const created = await prisma.novelWorkflowTask.create({
      data: {
        ...initialTaskData,
        resumeTargetJson: stringifyResumeTarget(
          this.buildResumeTarget({
            taskId: "",
            novelId: input.novelId ?? null,
            lane: input.lane,
            stage: initialStage,
            chapterId: initialState?.chapterId,
            volumeId: initialState?.volumeId,
          }),
        ),
      },
    });
    const resumeTarget = this.buildResumeTarget({
      taskId: created.id,
      novelId: created.novelId,
      lane: created.lane,
      stage: initialStage,
      chapterId: initialState?.chapterId,
      volumeId: initialState?.volumeId,
    });
    return this.updateTaskWithRetry({
      where: { id: created.id },
      data: {
        resumeTargetJson: stringifyResumeTarget(resumeTarget),
      },
    });
  }
}
