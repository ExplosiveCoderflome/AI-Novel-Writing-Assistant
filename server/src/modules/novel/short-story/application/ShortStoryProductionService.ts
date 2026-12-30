import type { NovelWorkflowTask, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { countShortStoryWords } from "@ai-novel/shared/types/writingLanguageDefaults";
import { referenceContract, parseShortStoryReference } from "../../creation-studio/reference";
import type {
  CreationDirection,
  CreationIntentInterpretation,
  ShortStoryPlanContract,
  ShortStoryQualityResult,
} from "@ai-novel/shared/types/creationStudio";
import { prisma } from "../../../../db/prisma";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { runShortStoryPatch, runShortStoryPlan } from "./shortStoryOutputBudget";
import {
  shortStoryFullAuditPrompt,
  shortStorySegmentWritePrompt,
} from "../../../../prompting/prompts/shortStory/shortStory.prompts";
import { ProductionVersionConflictError } from "../../../production/common";
import { NovelWorkflowService } from "../../../../services/novel/workflow/NovelWorkflowService";
import {
  buildShortStoryWriterContextBlocks,
  formatShortStoryStyleContract,
  parseWritingPlatformSnapshot,
  shortStoryProductionFoundationText,
  shortStoryPlatformText,
} from "./shortStoryPromptContext";
import {
  resolveShortStoryConfiguredContextWindow,
  postRepairKeepsManuscript,
  qualityDebtFromAudit,
  ShortStoryAuditBudgetError,
  shortStoryOnV2Enabled,
  withShortStoryAuditBudget,
} from "./shortStoryAuditPolicy";

interface ActiveIntent {
  originalIdea: string;
  understanding: string;
  direction: CreationDirection;
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function countWords(content: string, writingLanguage?: unknown): number {
  return countShortStoryWords(content, writingLanguage);
}

import { shortStoryRevisionService } from "./ShortStoryRevisionService";
import { isLegacyRevision } from "../domain/revisionState";
import { hasOnlyExpressionIssues } from "../domain/shortStoryQuality";
import { StyleRuntimeResolver } from "../../../../services/styleEngine/StyleRuntimeResolver";

export const SHORT_STORY_SEGMENT_LEASE_MS = 5 * 60 * 1000;
export const SHORT_STORY_SEGMENT_HEARTBEAT_MS = 60 * 1000;
const SHORT_STORY_LEASE_WAIT_BUFFER_MS = 100;

type ShortStorySegmentRows = Awaited<ReturnType<typeof prisma.shortStorySegment.findMany>>;
type WriteSegmentsResult =
  | { status: "completed"; segments: ShortStorySegmentRows }
  | { status: "waiting_lease"; resumeAt: number; segmentOrder: number };

class ProductionLeaseLostError extends Error {
  constructor() {
    super("SHORT_STORY_SEGMENT_LEASE_LOST");
    this.name = "ProductionLeaseLostError";
  }
}

type ProductionOwner = Pick<NovelWorkflowTask, "id" | "novelId" | "attemptCount" | "seedPayloadJson">;

function productionWhere(owner: ProductionOwner): Prisma.NovelWorkflowTaskWhereInput {
  return {
    id: owner.id, novelId: owner.novelId, lane: "creation_studio",
    attemptCount: owner.attemptCount, seedPayloadJson: owner.seedPayloadJson,
    status: { in: ["queued", "running"] }, shortStoryOperationId: null,
    cancelRequestedAt: null, pendingManualRecovery: false,
    OR: [{ checkpointType: null }, { checkpointType: { notIn: ["replan_required", "step_review_required", "workflow_completed"] } }],
  };
}

// The segment lease ends on manual save. Keep a separate identity through review and checkpoint writes.
async function advanceExecution(tx: Prisma.TransactionClient, owner: ProductionOwner): Promise<string> {
  const seed = JSON.parse(owner.seedPayloadJson ?? "{}");
  if (!seed || typeof seed !== "object" || Array.isArray(seed)) throw new Error("短篇创作任务信息无效。");
  const seedPayloadJson = JSON.stringify({ ...seed, shortStoryExecutionId: randomUUID() });
  const changed = await tx.novelWorkflowTask.updateMany({ where: productionWhere(owner), data: { seedPayloadJson } });
  if (!changed.count) throw new ProductionLeaseLostError();
  return seedPayloadJson;
}

function productionWorkflow(owner: ProductionOwner) {
  return new NovelWorkflowService(() => productionWhere(owner));
}

export class ShortStoryProductionService {
  private readonly running = new Set<string>();
  private readonly delayedTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly workflowService = new NovelWorkflowService();
  private readonly v2Enabled: () => boolean;
  private readonly readAuditContextWindow: (provider: string, model: string) => Promise<number | null>;
  private readonly segmentLeaseMs: number;
  private readonly segmentHeartbeatMs: number;
  private readonly styleRuntimeResolver = new StyleRuntimeResolver();

  constructor(deps: {
    v2Enabled?: () => boolean;
    readAuditContextWindow?: (provider: string, model: string) => Promise<number | null>;
    segmentLeaseMs?: number;
    segmentHeartbeatMs?: number;
  } = {}) {
    this.v2Enabled = deps.v2Enabled ?? (() => shortStoryOnV2Enabled());
    this.readAuditContextWindow = deps.readAuditContextWindow ?? ((provider, model) => resolveShortStoryConfiguredContextWindow(provider, model));
    this.segmentLeaseMs = deps.segmentLeaseMs ?? SHORT_STORY_SEGMENT_LEASE_MS;
    this.segmentHeartbeatMs = deps.segmentHeartbeatMs ?? SHORT_STORY_SEGMENT_HEARTBEAT_MS;
  }

  schedule(taskId: string): void {
    setImmediate(() => {
      void this.run(taskId).catch((error) => {
        console.error(`[short-story] task failed taskId=${taskId}`, error);
      });
    });
  }

  scheduleDelayed(taskId: string, delayMs: number): void {
    const existing = this.delayedTimers.get(taskId);
    if (existing) clearTimeout(existing);
    const waitMs = Math.max(20, delayMs);
    const timer = setTimeout(() => {
      this.delayedTimers.delete(taskId);
      this.schedule(taskId);
    }, waitMs);
    timer.unref();
    this.delayedTimers.set(taskId, timer);
  }

  async recoverPending(): Promise<void> {
    const RECOVERY_BATCH_SIZE = 50;
    const scheduledIds = new Set<string>();
    let lastConfirmationId: string | undefined;
    for (;;) {
      const confirmations = await prisma.creationStudioConfirmation.findMany({
        where: {
          ...(lastConfirmationId ? { id: { gt: lastConfirmationId } } : {}),
          status: "confirmed",
          narrativeForm: "short_story",
          novelId: { not: null },
          productionTaskId: { not: null },
          novel: { is: { narrativeForm: "short_story" } },
          workflowTask: {
            lane: "creation_studio",
            cancelRequestedAt: null,
            pendingManualRecovery: false,
            checkpointType: null,
            OR: [{ novelId: null }, { status: "waiting_approval" }],
          },
        },
        select: { id: true, novelId: true, productionTaskId: true },
        orderBy: { id: "asc" },
        take: RECOVERY_BATCH_SIZE,
      });
      if (confirmations.length === 0) break;
      lastConfirmationId = confirmations[confirmations.length - 1].id;
      for (const confirmation of confirmations) {
        if (!confirmation.novelId || !confirmation.productionTaskId) continue;
        try {
          const [task, novel, activeIntent] = await Promise.all([
            prisma.novelWorkflowTask.findUnique({ where: { id: confirmation.productionTaskId } }),
            prisma.novel.findUnique({
              where: { id: confirmation.novelId },
              select: { id: true, narrativeForm: true, writingLanguage: true, writingPlatform: true },
            }),
            prisma.novelIntentVersion.findFirst({
              where: { workflowTaskId: confirmation.productionTaskId, status: "active" },
              orderBy: { version: "desc" },
              select: { impactScopeJson: true },
            }),
          ]);
          if (!task || !novel || task.lane !== "creation_studio" || novel.narrativeForm !== "short_story"
            || task.checkpointType || task.cancelRequestedAt || task.pendingManualRecovery
            || (task.novelId && task.novelId !== novel.id)) continue;
          if (!task.novelId) await this.workflowService.attachNovelToTask(task.id, novel.id, "short_story_plan");
          if (task.status === "waiting_approval") {
            const existingSeed = parseJson<Record<string, unknown>>(task.seedPayloadJson, {});
            const impact = parseJson<{ selectedDirectionId?: string }>(activeIntent?.impactScopeJson, {});
            await this.workflowService.markTaskRunning(task.id, {
              stage: "short_story_plan",
              itemKey: "short_story_plan",
              itemLabel: "正在规划完整短篇",
              progress: 0.16,
              seedPayload: {
                ...existingSeed,
                ...(impact.selectedDirectionId ? { selectedDirectionId: impact.selectedDirectionId } : {}),
                productionTaskId: task.id,
                confirmedNarrativeForm: "short_story",
                ...(novel.writingPlatform ? { confirmedWritingPlatform: novel.writingPlatform } : {}),
                writingLanguage: normalizeWritingLanguage(novel.writingLanguage ?? existingSeed.writingLanguage),
              },
            });
          }
          const current = await prisma.novelWorkflowTask.findUnique({ where: { id: task.id }, select: { status: true } });
          if (current?.status === "queued" || current?.status === "running") {
            scheduledIds.add(task.id);
            this.schedule(task.id);
          }
        } catch (error) {
          console.error(`[short-story] failed to recover confirmation taskId=${confirmation.productionTaskId}`, error);
        }
      }
      if (confirmations.length < RECOVERY_BATCH_SIZE) break;
    }

    let lastTaskId: string | undefined;
    for (;;) {
      const tasks = await prisma.novelWorkflowTask.findMany({
        where: {
          ...(lastTaskId ? { id: { gt: lastTaskId } } : {}),
          lane: "creation_studio",
          novelId: { not: null },
          status: { in: ["queued", "running"] },
          pendingManualRecovery: false,
          novel: { narrativeForm: "short_story" },
        },
        select: {
          id: true,
          shortStoryOperationId: true,
          novel: {
            select: {
              shortStoryPlan: {
                select: {
                  segments: {
                    orderBy: { order: "asc" },
                    select: { order: true, status: true, content: true, userEditedAt: true, updatedAt: true, leaseExpiresAt: true },
                  },
                },
              },
            },
          },
        },
        orderBy: { id: "asc" },
        take: RECOVERY_BATCH_SIZE,
      });
      if (tasks.length === 0) break;
      lastTaskId = tasks[tasks.length - 1].id;
      const now = Date.now();
      for (const task of tasks) {
        if (scheduledIds.has(task.id)) continue;
        scheduledIds.add(task.id);
        const segments = !task.shortStoryOperationId ? (task.novel?.shortStoryPlan?.segments ?? []) : [];
        const firstUnfinished = segments.find((segment) => (
          !(segment.status === "completed" && segment.content.trim())
          && !(segment.status === "failed" && segment.userEditedAt && segment.content.trim())
        ));
        if (firstUnfinished?.status === "generating" && !firstUnfinished.userEditedAt) {
          const leaseExpiryMs = firstUnfinished.leaseExpiresAt?.getTime()
            ?? (firstUnfinished.updatedAt.getTime() + this.segmentLeaseMs);
          const remainingMs = leaseExpiryMs - now;
          if (remainingMs > 0) {
            this.scheduleDelayed(task.id, remainingMs + SHORT_STORY_LEASE_WAIT_BUFFER_MS);
            continue;
          }
        }
        this.schedule(task.id);
      }
      if (tasks.length < RECOVERY_BATCH_SIZE) break;
    }
  }

  async run(taskId: string): Promise<void> {
    if (this.running.has(taskId)) return;
    const pendingTimer = this.delayedTimers.get(taskId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.delayedTimers.delete(taskId);
    }
    this.running.add(taskId);
    let owner: ProductionOwner | undefined;
    try {
      const taskState = await prisma.novelWorkflowTask.findUnique({ where: { id: taskId } });
      if (!taskState || taskState.checkpointType === "replan_required" || taskState.pendingManualRecovery
        || taskState.cancelRequestedAt || (taskState.status !== "queued" && taskState.status !== "running")) return;
      if (taskState.shortStoryOperationId) {
        await shortStoryRevisionService.run(taskState.shortStoryOperationId);
        return;
      }
      owner = taskState;
      const context = await this.loadContext(taskId);
      await this.assertRunnable(owner);
      owner = context.task;
      if (isLegacyRevision(context.task, context.intentRow.source)) {
        await productionWorkflow(owner).markTaskFailed(taskId, "请重新预览并确认修改，已保存的正文和快照会保留。", {
          stage: "short_story_review", itemKey: "revision_apply", itemLabel: "请重新预览修改范围",
        });
        return;
      }
      const plan = await this.ensurePlan(context);
      const writeResult = await this.writePendingSegments(context, plan);
      if (writeResult.status === "waiting_lease") {
        await prisma.novelWorkflowTask.updateMany({
          where: productionWhere(owner),
          data: {
            status: "queued",
            currentItemKey: `segment:${writeResult.segmentOrder}`,
            currentItemLabel: "正在等待前序片段释放后自动继续",
            lastError: null,
            heartbeatAt: new Date(),
          },
        });
        this.scheduleDelayed(context.task.id, writeResult.resumeAt - Date.now());
        return;
      }
      await this.auditAndRepair(context, plan, writeResult.segments);
    } catch (error) {
      if (error instanceof ProductionLeaseLostError) return;
      if (owner) {
        const task = await prisma.novelWorkflowTask.findFirst({ where: productionWhere(owner) });
        if (!task) return;
        const message = error instanceof Error ? error.message : "短篇生成未完成。";
        await productionWorkflow(owner).markTaskFailed(taskId, message, {
          stage: this.resolveFailureStage(task.currentItemKey),
          itemLabel: "生成暂时中断，可从当前位置继续",
        });
      }
      throw error;
    } finally {
      this.running.delete(taskId);
    }
  }

  private async loadContext(taskId: string) {
    const task = await prisma.novelWorkflowTask.findUnique({
      where: { id: taskId },
      include: {
        novel: {
          include: {
            genre: true,
            primaryStoryMode: true,
            secondaryStoryMode: true,
          },
        },
        intentVersions: {
          where: { status: "active" },
          orderBy: { version: "desc" },
          take: 1,
        },
      },
    });
    if (!task || task.lane !== "creation_studio" || !task.novel || task.novel.narrativeForm !== "short_story") {
      throw new Error("短篇生产任务不存在或作品形态不匹配。");
    }
    const intentRow = task.intentVersions[0];
    if (!intentRow) {
      throw new Error("短篇生产缺少生效中的创作意图。");
    }
    const interpretation = parseJson<CreationIntentInterpretation | null>(intentRow.structuredIntentJson, null);
    const impact = parseJson<{ selectedDirectionId?: string }>(intentRow.impactScopeJson, {});
    const direction = interpretation?.directions.find((item) => item.id === impact.selectedDirectionId);
    if (!interpretation || !direction) {
      throw new Error("短篇生产缺少已确认的创作方向。");
    }
    let styleContract: string | null = null;
    try {
      const styleRuntime = await this.styleRuntimeResolver.resolve({ novelId: task.novel.id });
      styleContract = formatShortStoryStyleContract(styleRuntime.context.compiledBlocks?.contract);
    } catch (error) {
      console.warn("[short-story] style context unavailable, continue with base writing rules", error);
    }
    return {
      task,
      writingLanguage: normalizeWritingLanguage(
        parseJson<{ writingLanguage?: unknown }>(task.seedPayloadJson, {})?.writingLanguage ?? task.novel.writingLanguage,
      ),
      novel: task.novel,
      intentRow,
      intent: {
        originalIdea: intentRow.originalExpression,
        understanding: interpretation.understanding,
        direction,
      } satisfies ActiveIntent,
      targetWordCount: task.novel.targetWordCount ?? interpretation.recommendedTargetWordCount,
      platform: parseWritingPlatformSnapshot(task.novel.writingPlatformSnapshotJson),
      productionFoundation: shortStoryProductionFoundationText(task.novel),
      reference: referenceContract(parseShortStoryReference(task.novel.shortStoryReferenceJson, Boolean(task.novel.referenceBookAnalysisId))),
      styleContract,
    };
  }

  private async ensurePlan(context: Awaited<ReturnType<ShortStoryProductionService["loadContext"]>>) {
    const existing = await prisma.shortStoryPlan.findUnique({
      where: { novelId: context.novel.id },
      include: { segments: { orderBy: { order: "asc" } } },
    });
    if (existing) {
      return {
        row: existing,
        contract: parseJson<ShortStoryPlanContract>(existing.structureJson, {
          title: context.novel.title,
          targetWordCount: existing.targetWordCount,
          endingPromise: existing.endingPromise,
          segments: [],
        }),
      };
    }
    await this.assertRunnable(context.task);
    await productionWorkflow(context.task).markTaskRunning(context.task.id, {
      stage: "short_story_plan",
      itemKey: "short_story_plan",
      itemLabel: "正在规划完整短篇",
      progress: 0.16,
    });
    const generated = await runShortStoryPlan({
      beforeRetry: () => this.assertRunnable(context.task),
      promptInput: {
        originalIdea: context.intent.originalIdea,
        understanding: context.intent.understanding,
        direction: context.intent.direction,
        targetWordCount: context.targetWordCount,
        writingPlatform: shortStoryPlatformText(context.platform, "planning"),
        productionFoundation: context.productionFoundation, reference: context.reference,
      },
      options: {
        taskId: context.task.id,
        writingLanguage: context.writingLanguage,
        novelId: context.novel.id,
        stage: "short_story_plan",
        entrypoint: "creation_studio",
        temperature: 0.55,
      },
    });
    await this.assertRunnable(context.task);
    const row = await prisma.shortStoryPlan.create({
      data: {
        novelId: context.novel.id,
        intentVersionId: context.intentRow.id,
        status: "ready",
        targetWordCount: context.targetWordCount,
        endingPromise: generated.output.endingPromise,
        structureJson: JSON.stringify(generated.output),
        schemaVersion: 2,
        segments: {
          create: generated.output.segments.map((segment) => ({
            novelId: context.novel.id,
            order: segment.order,
            targetWordCount: segment.targetWordCount,
          })),
        },
      },
      include: { segments: { orderBy: { order: "asc" } } },
    });
    return { row, contract: generated.output };
  }

  private async writePendingSegments(
    context: Awaited<ReturnType<ShortStoryProductionService["loadContext"]>>,
    plan: Awaited<ReturnType<ShortStoryProductionService["ensurePlan"]>>,
  ): Promise<WriteSegmentsResult> {
    await prisma.shortStoryPlan.update({
      where: this.ownedPlan(plan.row.id, context.task),
      data: { status: "writing" },
    });
    const now = new Date();
    const legacyCutoff = new Date(now.getTime() - this.segmentLeaseMs);
    await prisma.shortStorySegment.updateMany({
      where: {
        planId: plan.row.id,
        novel: { workflowTasks: { some: productionWhere(context.task) } },
        status: "generating",
        userEditedAt: null,
        OR: [
          { leaseExpiresAt: { lte: now } },
          { leaseExpiresAt: null, updatedAt: { lt: legacyCutoff } },
        ],
      },
      data: { status: "failed", leaseToken: null, leaseExpiresAt: null },
    });
    let previousContinuity = "";
    let previousContentTail = "";
    const rows = await prisma.shortStorySegment.findMany({
      where: { planId: plan.row.id },
      orderBy: { order: "asc" },
    });
    for (const row of rows) {
      await this.assertRunnable(context.task);
      if (row.status === "failed" && row.userEditedAt && row.content.trim()) {
        await prisma.shortStorySegment.updateMany({
          where: { id: row.id, version: row.version, status: "failed", userEditedAt: { not: null } },
          data: { status: "completed", leaseToken: null, leaseExpiresAt: null },
        });
        previousContentTail = row.content.slice(-1800);
        previousContinuity = parseJson<{ continuitySummary?: string }>(row.qualityResultJson, {}).continuitySummary?.trim() ?? "";
        continue;
      }
      if (row.status === "completed" && row.content.trim()) {
        previousContentTail = row.content.slice(-1800);
        previousContinuity = parseJson<{ continuitySummary?: string }>(row.qualityResultJson, {}).continuitySummary?.trim() ?? "";
        continue;
      }
      if (row.status === "generating" && !row.userEditedAt) {
        const leaseExpiryMs = row.leaseExpiresAt?.getTime() ?? (row.updatedAt.getTime() + this.segmentLeaseMs);
        return {
          status: "waiting_lease",
          resumeAt: leaseExpiryMs + SHORT_STORY_LEASE_WAIT_BUFFER_MS,
          segmentOrder: row.order,
        };
      }
      const segmentPlan = plan.contract.segments.find((item) => item.order === row.order);
      if (!segmentPlan) {
        throw new Error(`短篇计划缺少第 ${row.order} 个内部片段。`);
      }
      const leaseToken = randomUUID();
      const nextSeed = await prisma.$transaction(async tx => {
        const claimNow = new Date();
        const claimed = await tx.shortStorySegment.updateMany({
          where: {
            id: row.id,
            version: row.version,
            userEditedAt: null,
            status: { in: ["pending", "failed"] },
          },
          data: {
            status: "generating",
            leaseToken,
            leaseExpiresAt: new Date(claimNow.getTime() + this.segmentLeaseMs),
            updatedAt: claimNow,
          },
        });
        return claimed.count ? advanceExecution(tx, context.task) : null;
      });
      if (!nextSeed) {
        const latest = await prisma.shortStorySegment.findUnique({ where: { id: row.id } });
        if (latest?.status === "completed" && latest.content.trim()) {
          previousContentTail = latest.content.slice(-1800);
          previousContinuity = parseJson<{ continuitySummary?: string }>(latest.qualityResultJson, {}).continuitySummary?.trim() ?? "";
          continue;
        }
        if (latest?.status === "generating" && !latest.userEditedAt) {
          const leaseExpiryMs = latest.leaseExpiresAt?.getTime() ?? (latest.updatedAt.getTime() + this.segmentLeaseMs);
          return {
            status: "waiting_lease",
            resumeAt: leaseExpiryMs + SHORT_STORY_LEASE_WAIT_BUFFER_MS,
            segmentOrder: row.order,
          };
        }
        throw new ProductionLeaseLostError();
      }
      context.task.seedPayloadJson = nextSeed;
      const ownedSegment: Prisma.ShortStorySegmentWhereInput = {
        id: row.id, version: row.version, status: "generating", userEditedAt: null, leaseToken,
        novel: { workflowTasks: { some: productionWhere(context.task) } },
      };
      let heartbeatStopped = false;
      let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
      const stopHeartbeat = () => {
        heartbeatStopped = true;
        if (heartbeatTimer) {
          clearTimeout(heartbeatTimer);
          heartbeatTimer = null;
        }
      };
      const scheduleHeartbeat = () => {
        if (heartbeatStopped) return;
        heartbeatTimer = setTimeout(() => {
          heartbeatTimer = null;
          if (heartbeatStopped) return;
          const tick = new Date();
          void prisma.shortStorySegment.updateMany({
            where: { ...ownedSegment, leaseExpiresAt: { gt: tick } },
            data: {
              leaseExpiresAt: new Date(tick.getTime() + this.segmentLeaseMs),
              updatedAt: tick,
            },
          }).then(async ({ count }) => {
            if (heartbeatStopped) return;
            if (count === 0) {
              stopHeartbeat();
              return;
            }
            await prisma.novelWorkflowTask.updateMany({
              where: productionWhere(context.task),
              data: { heartbeatAt: tick },
            });
            scheduleHeartbeat();
          }).catch((error) => {
            console.error(`[short-story] segment heartbeat failed segmentId=${row.id}`, error);
            scheduleHeartbeat();
          });
        }, this.segmentHeartbeatMs);
        // Keep the heartbeat ref'd for the duration of the model call (NB-28).
        // stopHeartbeat() always clears it on lease loss (count === 0) and in finally.
      };
      scheduleHeartbeat();
      try {
        await productionWorkflow(context.task).markTaskRunning(context.task.id, {
          stage: "short_story_draft",
          itemKey: `segment:${row.order}`,
          itemLabel: `正在续写完整作品（${row.order}/${rows.length}）`,
          progress: 0.24 + (row.order - 1) / rows.length * 0.58,
        });
        const writerInput = {
          originalIdea: context.intent.originalIdea,
          understanding: context.intent.understanding,
          direction: context.intent.direction,
          plan: plan.contract,
          segment: segmentPlan,
          previousContinuity,
          previousContentTail,
          writingPlatform: shortStoryPlatformText(context.platform, "drafting"),
          bookStyle: context.novel.styleTone ?? context.intent.direction.styleKeywords.join("、"),
          styleContract: context.styleContract,
          productionFoundation: context.productionFoundation, reference: context.reference,
        };
        const generated = await runStructuredPrompt({
          asset: shortStorySegmentWritePrompt,
          promptInput: writerInput,
          contextBlocks: buildShortStoryWriterContextBlocks({
            ...writerInput,
            platform: context.platform,
            writingLanguage: context.writingLanguage,
          }),
          options: {
            taskId: context.task.id,
            writingLanguage: context.writingLanguage,
            novelId: context.novel.id,
            stage: "short_story_draft",
            itemKey: `segment:${row.order}`,
            entrypoint: "creation_studio",
            temperature: 0.78,
          },
        });
        const saved = await prisma.shortStorySegment.updateMany({
          where: ownedSegment,
          data: {
            content: generated.output.content.trim(),
            status: "completed",
            version: { increment: 1 },
            generatedAt: new Date(),
            leaseToken: null,
            leaseExpiresAt: null,
            qualityResultJson: JSON.stringify({
              continuitySummary: generated.output.continuitySummary,
              wordCount: countWords(generated.output.content, context.writingLanguage),
            }),
          },
        });
        if (saved.count > 0) {
          previousContinuity = generated.output.continuitySummary;
          previousContentTail = generated.output.content.slice(-1800);
        } else {
          const latest = await prisma.shortStorySegment.findUnique({ where: { id: row.id } });
          await this.assertRunnable(context.task);
          if (latest?.userEditedAt && latest.status === "completed" && latest.content.trim()) {
            previousContentTail = latest.content.slice(-1800);
            previousContinuity = parseJson<{ continuitySummary?: string }>(latest.qualityResultJson, {}).continuitySummary?.trim() ?? "";
          } else {
            throw new ProductionLeaseLostError();
          }
        }
      } catch (error) {
        if (error instanceof ProductionLeaseLostError) throw error;
        const marked = await prisma.shortStorySegment.updateMany({
          where: ownedSegment,
          data: { status: "failed", leaseToken: null, leaseExpiresAt: null },
        });
        if (marked.count === 0) {
          const latest = await prisma.shortStorySegment.findUnique({ where: { id: row.id } });
          if (!latest?.userEditedAt) {
            throw new ProductionLeaseLostError();
          }
        }
        throw error;
      } finally {
        stopHeartbeat();
      }
    }
    return {
      status: "completed",
      segments: await prisma.shortStorySegment.findMany({
        where: { planId: plan.row.id },
        orderBy: { order: "asc" },
      }),
    };
  }

  private async auditAndRepair(
    context: Awaited<ReturnType<ShortStoryProductionService["loadContext"]>>,
    plan: Awaited<ReturnType<ShortStoryProductionService["ensurePlan"]>>,
    segments: ShortStorySegmentRows,
  ): Promise<void> {
    await this.assertRunnable(context.task);
    if (segments.some((segment) => segment.status !== "completed" || !segment.content.trim())) {
      throw new Error("短篇仍有未完成片段，无法进行全篇审校。");
    }
    const content = segments.map((segment) => segment.content.trim()).join("\n\n");
    context.task.seedPayloadJson = await prisma.$transaction(async tx => {
      const seed = await advanceExecution(tx, context.task);
      await tx.shortStoryPlan.update({ where: { id: plan.row.id }, data: { status: "reviewing" } });
      return seed;
    });
    await productionWorkflow(context.task).markTaskRunning(context.task.id, {
      stage: "short_story_review",
      itemKey: "full_audit",
      itemLabel: "正在检查完整成稿",
      progress: 0.9,
    });
    const audited = await this.auditManuscript(context, plan, content, "full_audit");
    if (!audited) return;
    await this.assertRunnable(context.task);
    await prisma.shortStoryPlan.update({
      where: this.ownedPlan(plan.row.id, context.task),
      data: { auditResultJson: JSON.stringify(audited.output) },
    });
    if (audited.output.decision === "replan_required") {
      await productionWorkflow(context.task).recordCheckpoint(context.task.id, {
        stage: "short_story_review",
        checkpointType: "replan_required",
        checkpointSummary: audited.output.summary,
        itemLabel: "需要重新确认故事方向",
        progress: 0.92,
      });
      return;
    }

    const qualityDebt = audited.output.decision === "patchable"
      ? await this.repairAuditedManuscript(context, plan, segments, audited.output, content)
      : [];
    if (!qualityDebt) return;
    await this.assertRunnable(context.task);
    await prisma.shortStoryPlan.update({
      where: this.ownedPlan(plan.row.id, context.task),
      data: {
        status: "completed",
        qualityDebtJson: JSON.stringify(qualityDebt),
      },
    });
    await productionWorkflow(context.task).recordCheckpoint(context.task.id, {
      stage: "short_story_review",
      checkpointType: "workflow_completed",
      checkpointSummary: qualityDebt.length > 0
        ? "完整成稿已交付，仍有少量可继续优化的建议。"
        : "完整成稿已生成并完成全篇检查。",
      itemLabel: "完整作品已准备好",
      progress: 1,
    });
  }

  private async repairAuditedManuscript(
    context: Awaited<ReturnType<ShortStoryProductionService["loadContext"]>>,
    plan: Awaited<ReturnType<ShortStoryProductionService["ensurePlan"]>>,
    segments: ShortStorySegmentRows,
    audit: ShortStoryQualityResult,
    content: string,
  ): Promise<string[] | null> {
    const affectedOrders = new Set(audit.issues.flatMap(issue => issue.affectedSegmentOrders));
    const allowedSegmentOrders = segments
      .filter(segment => !segment.userEditedAt && affectedOrders.has(segment.order))
      .map(segment => segment.order);
    const qualityDebt = qualityDebtFromAudit(audit);
    if (allowedSegmentOrders.length === 0) return qualityDebt;

    const expressionOnly = hasOnlyExpressionIssues(audit);
    await productionWorkflow(context.task).markTaskRunning(context.task.id, {
      stage: "short_story_review",
      itemKey: "single_patch",
      itemLabel: "正在完成必要修整",
      progress: 0.95,
    });
    let candidate: Array<typeof segments[number] & { continuitySummary?: string }>;
    let reviewed: Awaited<ReturnType<ShortStoryProductionService["auditManuscript"]>>;
    try {
      const repaired = await this.generateSingleRepair(context, plan, segments, audit, content, allowedSegmentOrders);
      candidate = segments.map(segment => {
        const matchedPatch = allowedSegmentOrders.includes(segment.order)
          ? repaired.patches.find(patch => patch.segmentOrder === segment.order)
          : undefined;
        return {
          ...segment,
          content: matchedPatch?.content.trim() ?? segment.content,
          continuitySummary: matchedPatch?.continuitySummary,
        };
      });
      if (candidate.every((segment, index) => segment.content === segments[index].content)) return qualityDebt;
      await this.assertRunnable(context.task);
      const candidateContent = candidate.map(segment => segment.content.trim()).join("\n\n");
      reviewed = await this.auditManuscript(context, plan, candidateContent, "repair_review", expressionOnly);
      if (reviewed) {
        console.info("[short-story.review]", {
          taskId: context.task.id,
          originalWordCount: countWords(content, context.writingLanguage),
          candidateWordCount: countWords(candidateContent, context.writingLanguage),
          decision: reviewed.output.decision,
        });
      }
    } catch (error) {
      if (!expressionOnly) throw error;
      await this.assertRunnable(context.task);
      console.warn("[short-story.review] expression repair deferred", { taskId: context.task.id, error });
      return qualityDebt;
    }
    if (!reviewed) return null;
    if (!postRepairKeepsManuscript(reviewed.output.decision)) return qualityDebt;
    await this.assertRunnable(context.task);
    const acceptedAudit = reviewed.output;
    await prisma.$transaction(async tx => {
      const current = await tx.shortStorySegment.findMany({ where: { planId: plan.row.id } });
      if (current.length !== segments.length || segments.some(before => !current.some(row => row.id === before.id && row.version === before.version))) {
        throw new ProductionVersionConflictError();
      }
      for (const [index, segment] of candidate.entries()) {
        if (segment.content === segments[index].content) continue;
        const parsedQuality = parseJson<unknown>(segments[index].qualityResultJson, {});
        const oldQuality: Record<string, unknown> = parsedQuality && typeof parsedQuality === "object" && !Array.isArray(parsedQuality)
          ? parsedQuality as Record<string, unknown> : {};
        const { continuitySummary: _staleSummary, ...restQuality } = oldQuality;
        const freshSummary = segment.continuitySummary?.trim();
        const saved = await tx.shortStorySegment.updateMany({
          where: { id: segment.id, version: segment.version, userEditedAt: null },
          data: {
            content: segment.content,
            version: { increment: 1 },
            generatedAt: new Date(),
            qualityResultJson: JSON.stringify({
              ...restQuality,
              ...(freshSummary ? { continuitySummary: freshSummary } : {}),
              wordCount: countWords(segment.content, context.writingLanguage),
              repairedFromAudit: true,
            }),
          },
        });
        if (saved.count !== 1) throw new ProductionVersionConflictError();
      }
      await tx.shortStoryPlan.update({ where: this.ownedPlan(plan.row.id, context.task), data: { auditResultJson: JSON.stringify(acceptedAudit) } });
    });
    return [];
  }

  private async auditManuscript(
    context: Awaited<ReturnType<ShortStoryProductionService["loadContext"]>>,
    plan: Awaited<ReturnType<ShortStoryProductionService["ensurePlan"]>>,
    content: string,
    itemKey: "full_audit" | "repair_review",
    expressionOnly = false,
  ) {
    const request = {
      asset: shortStoryFullAuditPrompt,
      promptInput: {
        originalIdea: context.intent.originalIdea,
        understanding: context.intent.understanding,
        direction: context.intent.direction,
        plan: plan.contract,
        content,
        writingPlatform: shortStoryPlatformText(context.platform, "auditing"),
        styleContract: context.styleContract,
        productionFoundation: context.productionFoundation, reference: context.reference,
      },
      options: {
        taskId: context.task.id,
        writingLanguage: context.writingLanguage,
        novelId: context.novel.id,
        stage: "short_story_review",
        itemKey,
        entrypoint: "creation_studio",
        temperature: 0.25,
        maxTokens: this.v2Enabled() ? undefined : 5000,
      },
    };
    try {
      return await (this.v2Enabled()
        ? withShortStoryAuditBudget(this.readAuditContextWindow, () => runStructuredPrompt(request))
        : runStructuredPrompt(request));
    } catch (error) {
      if (!(error instanceof ShortStoryAuditBudgetError) || expressionOnly) throw error;
      const isEnglish = context.writingLanguage === "en";
      await this.assertRunnable(context.task);
      const checkpointSummary = error.reason === "context_budget_exceeded"
        ? (isEnglish
          ? "This manuscript exceeds what the current model can review in one pass. Switch to a model with a larger context window (or lower the route's max output limit) under Models & Providers, then click Continue generation."
          : "这篇成稿超过当前模型一次能读完的范围。请在“模型与厂商”中换用上下文更大的模型（或适当调低审校路由的输出上限）后点击“继续生成”。")
        : error.reason === "invalid_output_limit"
          ? (isEnglish
            ? "Full review requires a valid max output limit. Set a valid output token limit for the review route under Models & Providers, then click Continue generation."
            : "全篇检查缺少有效的单次输出上限。请在“模型与厂商”中为审校路由设置有效的输出上限后点击“继续生成”。")
          : (isEnglish
            ? "The selected model does not have a registered context window size yet, so full review cannot run. Switch to a model with a registered context window or ask your maintainer to add this model's context capability, then click Continue generation."
            : "当前所选模型尚未登记上下文窗口信息，暂无法执行全篇检查。请换用已登记上下文窗口的模型，或联系维护人员补齐模型能力信息后再点击“继续生成”。");
      await productionWorkflow(context.task).recordCheckpoint(context.task.id, {
        stage: "short_story_review", checkpointType: "step_review_required", checkpointSummary,
        itemLabel: "请检查模型的上下文范围", progress: 0.9,
      });
      return null;
    }
  }

  private async generateSingleRepair(
    context: Awaited<ReturnType<ShortStoryProductionService["loadContext"]>>,
    plan: Awaited<ReturnType<ShortStoryProductionService["ensurePlan"]>>,
    segments: ShortStorySegmentRows,
    audit: ShortStoryQualityResult,
    content: string,
    allowedSegmentOrders: number[],
  ) {
    const repaired = await runShortStoryPatch({
      beforeRetry: () => this.assertRunnable(context.task),
      promptInput: {
        originalIdea: context.intent.originalIdea,
        understanding: context.intent.understanding,
        direction: context.intent.direction,
        plan: plan.contract,
        content,
        audit,
        allowedSegmentOrders,
        segments: segments.map((segment) => ({
          order: segment.order,
          content: segment.content,
          humanEdited: Boolean(segment.userEditedAt),
        })),
        writingPlatform: shortStoryPlatformText(context.platform, "repairing"),
        styleContract: context.styleContract,
        productionFoundation: context.productionFoundation, reference: context.reference,
      },
      options: {
        taskId: context.task.id,
        writingLanguage: context.writingLanguage,
        novelId: context.novel.id,
        stage: "short_story_review",
        itemKey: "single_patch",
        entrypoint: "creation_studio",
        temperature: 0.45,
      },
    });
    return repaired.output;
  }

  private ownedPlan(id: string, owner: ProductionOwner): Prisma.ShortStoryPlanWhereUniqueInput {
    return { id, novel: { workflowTasks: { some: productionWhere(owner) } } };
  }

  private async assertRunnable(owner: ProductionOwner): Promise<void> {
    const current = await prisma.novelWorkflowTask.findFirst({
      where: productionWhere(owner), select: { id: true },
    });
    if (!current) throw new ProductionLeaseLostError();
  }

  private resolveFailureStage(itemKey: string | null | undefined) {
    if (itemKey === "full_audit" || itemKey === "repair_review" || itemKey === "single_patch") return "short_story_review" as const;
    if (itemKey?.startsWith("segment:")) return "short_story_draft" as const;
    return "short_story_plan" as const;
  }
}

export const shortStoryProductionService = new ShortStoryProductionService();
