import type { BaseMessageChunk } from "@langchain/core/messages";
import type { GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import type { ReviewIssue } from "@ai-novel/shared/types/novel";
import type { StreamDoneHelpers } from "../../../../llm/streaming";
import { prisma } from "../../../../db/prisma";
import { streamTextPrompt } from "../../../../prompting/core/promptRunner";
import { getCurrentInvocationChain, runWithCapturedInvocationChain, runWithInvocationChain } from "../../../../llm/compatibility";
import { withChapterRepairContext } from "../../../../prompting/prompts/novel/chapterLayeredContext";
import { auditService } from "../../../audit/AuditService";
import { chapterQualityLoopService } from "../../quality/ChapterQualityLoopService";
import { ChapterPatchRepairFailedError } from "../../chapterPatchRepairService";
import {
  logPipelineError,
  type RepairOptions,
} from "../../novelCoreShared";
import { evaluateChapterAcceptance } from "../decision";
import {
  ChapterContentVersionConflictError,
  chapterGenerationAttemptGuard,
  createSupersededGenerationError,
  hashChapterContent,
  isChapterContentVersionConflict,
  isSupersededGenerationError,
  type ChapterLifecycleService,
} from "../lifecycle";
import type { ChapterArtifactSyncService } from "../ChapterArtifactSyncService";
import type { ChapterContentFinalizationService } from "../ChapterContentFinalizationService";
import type { GenerationContextAssembler } from "../GenerationContextAssembler";
import { ChapterArtifactSyncBoundaryError } from "../artifactSync/ChapterArtifactSyncResult";
import {
  ChapterContextAssemblyError,
  assembleChapterAuditContextPackage,
} from "./chapterAuditContext";
import {
  createHeavyRepairPromptExecution,
  prepareChapterRepairExecution,
} from "./chapterRepairRuntime";

export interface ChapterRepairStreamRuntimeDeps {
  assembler?: Pick<GenerationContextAssembler, "assemble">;
  auditService: Pick<typeof auditService, "auditChapter">;
  artifactSyncService: Pick<ChapterArtifactSyncService, "syncChapterArtifacts">;
  contentFinalizationService: Pick<ChapterContentFinalizationService, "finalizeChapterContent">
    & Partial<Pick<ChapterContentFinalizationService, "commitFinalizedChapterContent">>;
  lifecycleService: Pick<ChapterLifecycleService, "saveWorkingContent" | "markChapterStatus" | "markGenerationState">;
  resolveAuditIssues?: (novelId: string, issueIds: string[]) => Promise<unknown>;
  recordQualityAssessment?: typeof chapterQualityLoopService.recordAssessment;
}

export class ChapterRepairStreamRuntime {
  constructor(private readonly deps: ChapterRepairStreamRuntimeDeps) {}

  async createRepairStream(
    novelId: string,
    chapterId: string,
    options: RepairOptions = {},
  ): Promise<{
    stream: AsyncIterable<BaseMessageChunk>;
    onDone: (fullContent: string, helpers: StreamDoneHelpers) => Promise<void>;
  }> {
    return runWithInvocationChain(() => this.createRepairStreamInChain(novelId, chapterId, options));
  }

  private async createRepairStreamInChain(
    novelId: string,
    chapterId: string,
    options: RepairOptions = {},
  ): Promise<{
    stream: AsyncIterable<BaseMessageChunk>;
    onDone: (fullContent: string, helpers: StreamDoneHelpers) => Promise<void>;
  }> {
    const [novel, chapter, bible] = await Promise.all([
      prisma.novel.findUnique({ where: { id: novelId } }),
      prisma.chapter.findFirst({ where: { id: chapterId, novelId } }),
      prisma.novelBible.findUnique({ where: { novelId } }),
    ]);
    if (!novel || !chapter) {
      throw new Error("小说或章节不存在");
    }

    const assembledContextPackage = await assembleChapterAuditContextPackage({
      assembler: this.deps.assembler,
      novelId,
      chapterId,
      options,
      operation: "repair",
    });
    const issues = await this.resolveRepairIssues(
      novelId,
      chapterId,
      chapter.content ?? "",
      options,
      assembledContextPackage,
    );
    const repairContextPackage = withChapterRepairContext(assembledContextPackage, issues);
    if (!repairContextPackage.chapterRepairContext) {
      const error = new Error("chapterRepairContext missing after successful context assembly");
      logPipelineError("Failed to derive repair context from assembled chapter context package.", {
        novelId,
        chapterId,
        operation: "repair",
        provider: options.provider ?? null,
        model: options.model ?? null,
        error: error.message,
      });
      throw new ChapterContextAssemblyError(novelId, chapterId, "repair", error);
    }

    const prepared = await prepareChapterRepairExecution({
      novelId,
      chapterId,
      novelTitle: novel.title,
      chapterTitle: chapter.title,
      content: chapter.content ?? "",
      issues,
      repairContext: repairContextPackage.chapterRepairContext,
      bibleContent: bible?.rawContent ?? "",
      options: {
        provider: options.provider,
        model: options.model,
        temperature: options.temperature,
        repairMode: options.repairMode,
      },
    });

    const baselineContentHash = hashChapterContent(chapter.content ?? "");
    const invocationChain = getCurrentInvocationChain();
    if (prepared.kind === "no_change") {
      return {
        stream: createSingleChunkStream(prepared.content),
        onDone: async (_fullContent, helpers) => runWithCapturedInvocationChain(invocationChain, async () => {
          await this.recheckNoChangeRepairResult({
            novelId,
            chapterId,
            chapterOrder: chapter.order,
            options,
            content: prepared.content,
            reason: prepared.reason,
            expectedContentHash: baselineContentHash,
            contextPackage: assembledContextPackage,
            helpers,
          });
        }),
      };
    }

    const baseline = {
      expectedContentHash: baselineContentHash,
      expectedHumanEditedAtIso: chapter.humanEditedAt?.toISOString() ?? null,
    };
    if (prepared.kind === "patched") {
      return {
        stream: createSingleChunkStream(prepared.content),
        onDone: async (fullContent: string, helpers: StreamDoneHelpers) => runWithCapturedInvocationChain(invocationChain, async () => {
          await this.finalizeRepairResult({
            novelId,
            chapterId,
            chapterOrder: chapter.order,
            options,
            content: prepared.content.trim() || fullContent,
            ...baseline,
            contextPackage: assembledContextPackage,
            helpers,
          });
        }),
      };
    }

    const streamed = await streamTextPrompt(createHeavyRepairPromptExecution(prepared));
    return {
      stream: streamed.stream as AsyncIterable<BaseMessageChunk>,
      onDone: async (fullContent: string, helpers: StreamDoneHelpers) => runWithCapturedInvocationChain(invocationChain, async () => {
        const completed = await streamed.complete;
        await this.finalizeRepairResult({
          novelId,
          chapterId,
          chapterOrder: chapter.order,
          options,
          content: completed.output.trim() || fullContent,
          ...baseline,
          contextPackage: assembledContextPackage,
          helpers,
        });
      }),
    };
  }

  private async resolveRepairIssues(
    novelId: string,
    chapterId: string,
    content: string,
    options: RepairOptions,
    contextPackage: GenerationContextPackage,
  ): Promise<ReviewIssue[]> {
    if (Array.isArray(options.reviewIssues) && options.reviewIssues.length > 0) {
      return options.reviewIssues;
    }

    const auditIssues = options.auditIssueIds?.length
      ? await prisma.auditIssue.findMany({
        where: { id: { in: options.auditIssueIds } },
        orderBy: { createdAt: "asc" },
      })
      : [];
    if (auditIssues.length > 0) {
      return auditIssues.map((item) => ({
        severity: item.severity as ReviewIssue["severity"],
        category: item.auditType === "continuity"
          ? "coherence"
          : item.auditType === "character"
            ? "logic"
            : "pacing",
        evidence: item.evidence,
        fixSuggestion: item.fixSuggestion,
      }));
    }

    const fallbackAudit = await this.deps.auditService.auditChapter(novelId, chapterId, "full", {
      provider: options.provider,
      model: options.model,
      temperature: options.temperature,
      content,
      contextPackage,
    });
    return fallbackAudit.issues;
  }

  private async recheckNoChangeRepairResult(input: {
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    options: RepairOptions;
    content: string;
    reason: string;
    expectedContentHash?: string;
    contextPackage: GenerationContextPackage;
    helpers: StreamDoneHelpers;
  }): Promise<void> {
    const runId = `chapter-repair:${input.chapterId}`;
    input.helpers.writeFrame({
      type: "run_status",
      runId,
      status: "running",
      phase: "finalizing",
      message: "AI 复核认为正文无需修改，正在重新审校并更新质量状态。",
    });

    if (!input.content.trim()) {
      throw new ChapterPatchRepairFailedError("当前章节正文为空，无法完成复审。");
    }

    if (chapterGenerationAttemptGuard.hasTrackedChapter(input.chapterId)) {
      throw createSupersededGenerationError("本章已有生成或修文任务，已取消更新本次复审结果。");
    }
    const attempt = chapterGenerationAttemptGuard.register(input.chapterId);
    const runSerializedWrite = <T>(operation: () => Promise<T>) => attempt.runSerializedWrite(operation);
    const expectedContentHash = input.expectedContentHash ?? hashChapterContent(input.content);
    const assertVersionFence = async () => {
      await attempt.assertOwnership();
      await this.assertChapterContentHashMatches(
        input.novelId,
        input.chapterId,
        expectedContentHash,
      );
    };

    let canApproveChapter: boolean;
    try {
      attempt.activate();
      await assertVersionFence();

      const finalized = await this.deps.contentFinalizationService.finalizeChapterContent({
        novelId: input.novelId,
        chapterId: input.chapterId,
        request: {
          provider: input.options.provider,
          model: input.options.model,
          temperature: input.options.temperature,
        },
        contextPackage: input.contextPackage,
        content: input.content,
        runId: null,
        startMs: null,
        deferArtifactBackgroundSync: true,
        scheduleDeferredArtifactBackgroundSync: false,
        deferTerminalCommit: true,
        assertExecutionOwnership: assertVersionFence,
        runSerializedWrite,
      });
      const recheck = this.evaluateRepairRecheck(input.content, finalized);
      ({ canApproveChapter } = await this.commitRepairRecheckOutcome({
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: input.chapterOrder,
        options: input.options,
        contextPackage: input.contextPackage,
        finalized,
        recheck,
        expectedContentHash,
        assertExecutionOwnership: assertVersionFence,
        runSerializedWrite,
        onTerminalStatusCommitted: attempt.markTerminalStatusCommitted,
      }));
      await attempt.assertOwnership();
    } finally {
      attempt.dispose();
    }

    input.helpers.writeFrame({
      type: "run_status",
      runId,
      status: "succeeded",
      phase: "completed",
      message: canApproveChapter
        ? `AI 复核认为正文无需修改，保留原稿。${input.reason} 复审已通过，本章已达到可继续推进状态。`
        : `AI 复核认为正文无需修改，保留原稿。${input.reason} 复审仍有问题待继续处理。`,
      uiMessage: { key: "novelEditor:repairNoChange", params: { reason: input.reason } },
    });
  }

  private async finalizeRepairResult(input: {
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    options: RepairOptions;
    content: string;
    expectedContentHash: string;
    expectedHumanEditedAtIso?: string | null;
    contextPackage: GenerationContextPackage;
    helpers: StreamDoneHelpers;
  }): Promise<void> {
    const runId = `chapter-repair:${input.chapterId}`;
    input.helpers.writeFrame({
      type: "run_status",
      runId,
      status: "running",
      phase: "finalizing",
      message: "修复稿已生成，正在保存正文并重新审校。",
    });

    const repairedContent = input.content.trim();
    if (!repairedContent) {
      throw new ChapterPatchRepairFailedError("修复结果为空，未保存章节正文。");
    }

    // A repair stream can finish after a new generation has already started.
    // Never let its late callback take ownership away from that request.
    if (chapterGenerationAttemptGuard.hasTrackedChapter(input.chapterId)) {
      throw createSupersededGenerationError("本章已有生成或修文任务，已取消保存本次修复稿。");
    }
    const attempt = chapterGenerationAttemptGuard.register(input.chapterId);
    const runSerializedWrite = <T>(operation: () => Promise<T>) => attempt.runSerializedWrite(operation);
    const ownership = {
      assertExecutionOwnership: () => attempt.assertOwnership(),
      runSerializedWrite,
    };
    let saved = false;
    const repairedContentHash = hashChapterContent(repairedContent);
    const assertVersionFence = async () => {
      await attempt.assertOwnership();
      await this.assertChapterContentHashMatches(
        input.novelId,
        input.chapterId,
        repairedContentHash,
      );
    };
    let canApproveChapter: boolean;
    try {
      attempt.activate();
      await this.deps.lifecycleService.saveWorkingContent({
        novelId: input.novelId,
        chapterId: input.chapterId,
        content: repairedContent,
        generationState: "repaired",
        ...(input.expectedContentHash !== undefined ? { expectedContentHash: input.expectedContentHash } : {}),
        ...(input.expectedHumanEditedAtIso !== undefined ? { expectedHumanEditedAtIso: input.expectedHumanEditedAtIso } : {}),
        ...ownership,
      });
      saved = true;
      const finalized = await this.deps.contentFinalizationService.finalizeChapterContent({
        novelId: input.novelId,
        chapterId: input.chapterId,
        request: {
          provider: input.options.provider,
          model: input.options.model,
          temperature: input.options.temperature,
        },
        contextPackage: input.contextPackage,
        content: repairedContent,
        runId: null,
        startMs: null,
        deferArtifactBackgroundSync: true,
        scheduleDeferredArtifactBackgroundSync: false,
        deferTerminalCommit: true,
        assertExecutionOwnership: assertVersionFence,
        runSerializedWrite,
      });
      const recheck = this.evaluateRepairRecheck(repairedContent, finalized);
      const { pass } = recheck;
      await assertVersionFence();
      const artifactSyncResult = await this.deps.artifactSyncService.syncChapterArtifacts(
        input.novelId,
        input.chapterId,
        repairedContent,
        {
          scheduleBackgroundSync: true,
          awaitArtifactDelta: true,
          skipLegacySummaryAndFacts: true,
          contentProvenance: pass ? "confirmed" : "debt",
          provider: input.options.provider,
          model: input.options.model,
          assertExecutionOwnership: assertVersionFence,
          runSerializedWrite,
        },
      );
      await assertVersionFence();
      if (artifactSyncResult.status !== "completed" && artifactSyncResult.status !== "degraded") {
        throw new ChapterArtifactSyncBoundaryError(artifactSyncResult);
      }

      ({ canApproveChapter } = await this.commitRepairRecheckOutcome({
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: input.chapterOrder,
        options: input.options,
        contextPackage: input.contextPackage,
        finalized,
        recheck,
        expectedContentHash: repairedContentHash,
        assertExecutionOwnership: assertVersionFence,
        runSerializedWrite,
        onTerminalStatusCommitted: attempt.markTerminalStatusCommitted,
      }));
      await attempt.assertOwnership();
    } catch (error) {
      if (saved && attempt.isCurrent() && !attempt.isTerminalStatusCommitted()) {
        await this.recoverPostSaveRepairStatus({
          novelId: input.novelId,
          chapterId: input.chapterId,
          repairedContentHash,
          ...ownership,
        });
      }
      throw error;
    } finally {
      attempt.dispose();
    }

    input.helpers.writeFrame({
      type: "run_status",
      runId,
      status: "succeeded",
      phase: "completed",
      message: canApproveChapter
        ? "章节修复已完成，本章已达到可继续推进状态。"
        : "修复稿已保存，但仍有问题待继续处理。",
    });
  }

  private async recoverPostSaveRepairStatus(input: {
    novelId: string;
    chapterId: string;
    repairedContentHash: string;
    assertExecutionOwnership?: () => Promise<void>;
    runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
  }): Promise<void> {
    if (typeof this.deps.lifecycleService.markChapterStatus !== "function") {
      return;
    }
    const ownership = {
      ...(input.assertExecutionOwnership ? { assertExecutionOwnership: input.assertExecutionOwnership } : {}),
      ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
    };
    try {
      await this.deps.lifecycleService.markChapterStatus(input.chapterId, "needs_repair", {
        expectedCurrentStatus: "generating",
        expectedContentHash: input.repairedContentHash,
        ...ownership,
      });
      return;
    } catch (error) {
      if (isSupersededGenerationError(error)) {
        return;
      }
      if (!isChapterContentVersionConflict(error)) {
        logPipelineError("Failed to recover chapter status after post-repair finalization failure.", {
          novelId: input.novelId,
          chapterId: input.chapterId,
          operation: "repair_status_recovery",
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }
    }
    // 若正文已被作者并发更新（例如编辑器保存新正文时保留了此前的 chapterStatus="generating"），
    // 仅在当前仍为瞬态 "generating" 时释放为 "pending_review"（若被清空则为 "pending_generation"），
    // 不改动正文内容，也不覆盖作者或其他流程已写入的非 "generating" 状态。
    try {
      await this.deps.lifecycleService.markChapterStatus(input.chapterId, "pending_generation", {
        expectedCurrentStatus: "generating",
        recoverFromCurrentContent: true,
        ...ownership,
      });
    } catch (error) {
      if (!isChapterContentVersionConflict(error) && !isSupersededGenerationError(error)) {
        logPipelineError("Failed to release transient generating status after concurrent chapter edit.", {
          novelId: input.novelId,
          chapterId: input.chapterId,
          operation: "repair_status_recovery",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private evaluateRepairRecheck(
    content: string,
    finalized: Awaited<ReturnType<ChapterContentFinalizationService["finalizeChapterContent"]>>,
  ) {
    if (!finalized?.runtimePackage?.audit?.score) {
      throw new Error("章节复审未返回有效评分结果，未更新质量闭环。");
    }
    const evaluation = evaluateChapterAcceptance({
      content,
      runtimePackage: finalized.runtimePackage,
      qualityThreshold: 75,
    });
    const hasUnavailableReview = evaluation.hasAcceptanceGateUnavailable || evaluation.hasStyleReviewUnavailable;
    const pass = !finalized.needsRepair && evaluation.pass && !hasUnavailableReview;
    const replanRecommendation = finalized.runtimePackage.replanRecommendation;
    const isGlobalStopReplan = Boolean(
      replanRecommendation?.recommended
      && replanRecommendation.action === "stop_for_replan"
      && replanRecommendation.scope === "global_book",
    );
    const canApproveChapter = pass && !isGlobalStopReplan;
    const effectiveScore = evaluation.hasAcceptanceGateUnavailable
      ? { coherence: 0, repetition: 0, pacing: 0, voice: 0, engagement: 0, overall: 0 }
      : finalized.runtimePackage.audit.score;
    return {
      evaluation,
      pass,
      replanRecommendation,
      canApproveChapter,
      effectiveScore,
    };
  }

  private async assertChapterContentHashMatches(
    novelId: string,
    chapterId: string,
    expectedContentHash: string,
  ): Promise<void> {
    const latestChapter = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      select: { content: true },
    });
    if (!latestChapter) {
      throw new Error("章节不存在");
    }
    if (hashChapterContent(latestChapter.content ?? "") !== expectedContentHash) {
      throw new ChapterContentVersionConflictError(chapterId);
    }
  }

  private async commitRepairRecheckOutcome(input: {
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    options: RepairOptions;
    contextPackage: GenerationContextPackage;
    finalized: Awaited<ReturnType<ChapterContentFinalizationService["finalizeChapterContent"]>>;
    recheck: ReturnType<ChapterRepairStreamRuntime["evaluateRepairRecheck"]>;
    expectedContentHash: string;
    assertExecutionOwnership: () => Promise<void>;
    runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
    onTerminalStatusCommitted?: () => void;
  }): Promise<{ canApproveChapter: boolean }> {
    await input.assertExecutionOwnership();
    if (this.deps.contentFinalizationService.commitFinalizedChapterContent) {
      await this.deps.contentFinalizationService.commitFinalizedChapterContent({
        novelId: input.novelId,
        chapterId: input.chapterId,
        request: {
          provider: input.options.provider,
          model: input.options.model,
          temperature: input.options.temperature,
        },
        contextPackage: input.contextPackage,
        runId: null,
        startMs: null,
        deferArtifactBackgroundSync: true,
        scheduleDeferredArtifactBackgroundSync: false,
        evaluation: {
          ...input.finalized,
          needsRepair: !input.recheck.canApproveChapter,
        },
        assertExecutionOwnership: input.assertExecutionOwnership,
        ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
        ...(input.onTerminalStatusCommitted ? { onTerminalStatusCommitted: input.onTerminalStatusCommitted } : {}),
        commitChapterState: async (committedEvaluation) => {
          await this.recordRepairRecheckOutcome({
            novelId: input.novelId,
            chapterId: input.chapterId,
            chapterOrder: input.chapterOrder,
            options: input.options,
            contextPackage: input.contextPackage,
            runtimePackage: committedEvaluation.runtimePackage,
            recheck: input.recheck,
            expectedContentHash: input.expectedContentHash,
            assertExecutionOwnership: input.assertExecutionOwnership,
            runSerializedWrite: input.runSerializedWrite,
          });
        },
      });
    } else {
      await this.recordRepairRecheckOutcome({
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: input.chapterOrder,
        options: input.options,
        contextPackage: input.contextPackage,
        runtimePackage: input.finalized.runtimePackage,
        recheck: input.recheck,
        expectedContentHash: input.expectedContentHash,
        assertExecutionOwnership: input.assertExecutionOwnership,
        runSerializedWrite: input.runSerializedWrite,
      });
      input.onTerminalStatusCommitted?.();
    }

    return { canApproveChapter: input.recheck.canApproveChapter };
  }

  private async recordRepairRecheckOutcome(input: {
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    options: RepairOptions;
    contextPackage: GenerationContextPackage;
    runtimePackage: Awaited<ReturnType<ChapterContentFinalizationService["finalizeChapterContent"]>>["runtimePackage"];
    recheck: ReturnType<ChapterRepairStreamRuntime["evaluateRepairRecheck"]>;
    expectedContentHash: string;
    assertExecutionOwnership: () => Promise<void>;
    runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
  }): Promise<{ canApproveChapter: boolean }> {
    const { evaluation, replanRecommendation, canApproveChapter, effectiveScore } = input.recheck;
    const recordQualityAssessment = this.deps.recordQualityAssessment
      ?? ((assessmentInput: Parameters<typeof chapterQualityLoopService.recordAssessment>[0]) => (
        chapterQualityLoopService.recordAssessment(assessmentInput)
      ));
    await recordQualityAssessment({
      novelId: input.novelId,
      chapterId: input.chapterId,
      chapterOrder: input.contextPackage.chapter?.order ?? input.chapterOrder,
      score: effectiveScore,
      issues: evaluation.issues,
      runtimePackage: input.runtimePackage,
      replanRecommendation: input.runtimePackage.replanRecommendation ?? replanRecommendation,
      source: "repair_recheck",
      terminalAction: canApproveChapter ? "defer_and_continue" : null,
      allowChapterCompletion: canApproveChapter,
      expectedContentHash: input.expectedContentHash,
      assertExecutionOwnership: input.assertExecutionOwnership,
    });

    if (canApproveChapter) {
      await input.assertExecutionOwnership();
      await this.deps.lifecycleService.markGenerationState(input.chapterId, "approved", {
        expectedContentHash: input.expectedContentHash,
        assertExecutionOwnership: input.assertExecutionOwnership,
        ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
      });
      await input.assertExecutionOwnership();
      if (input.options.auditIssueIds?.length) {
        const resolveAuditIssues = this.deps.resolveAuditIssues
          ?? ((novelId: string, issueIds: string[]) => auditService.resolveIssues(novelId, issueIds));
        await resolveAuditIssues(input.novelId, input.options.auditIssueIds).catch(() => null);
      }
    }

    return { canApproveChapter };
  }
}

async function* createSingleChunkStream(content: string): AsyncIterable<BaseMessageChunk> {
  yield { content } as BaseMessageChunk;
}
