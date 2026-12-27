import { createHash } from "node:crypto";
import type { ChapterRuntimePackage, GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import type { ChapterAcceptanceAssessmentResult } from "./ChapterAcceptanceAssessmentService";
import { novelEventBus } from "../../../events/publisher";
import { openConflictService } from "../../state/OpenConflictService";
import { directorAutomationLedgerEventService } from "../director/runtime/DirectorAutomationLedgerEventService";
import { filterAcceptedFactItems, type FactLedgerExcludedItem } from "../fact/factLedgerFilter";
import { novelFactService } from "../fact/NovelFactService";
import { ChapterArtifactSyncService } from "./ChapterArtifactSyncService";
import type { ChapterRuntimeRequestInput } from "./chapterRuntimeSchema";
import type { StyleReviewResult } from "./PostGenerationStyleReviewRunner";
import { ChapterQualityGateService } from "./ChapterQualityGateService";
import type { ChapterTimelineFinalizationService } from "./ChapterTimelineFinalizationService";
import {
  buildRuntimePackage,
  type ChapterRuntimePlannerPort,
} from "./chapterRuntimePackageBuilders";
import {
  buildProseQualityAuditReport,
  detectProseQuality,
} from "./proseQuality/ProseQualityDetector";
import type { ChapterLifecycleService, ChapterProseBaseline, MarkChapterStatusOptions } from "./lifecycle";

function hashChapterContentSha256(content: string | null | undefined): string {
  return createHash("sha256").update(content ?? "").digest("hex");
}

function isExecutionOwnershipError(error: unknown): boolean {
  return error instanceof Error
    && (error.name === "AbortError" || (error as { code?: string }).code === "CHAPTER_STREAM_SUPERSEDED");
}

export interface ChapterContentFinalizationAgentRuntime {
  finishChapterGenRun: (runId: string, summary: string, durationMs: number) => Promise<void>;
}

export interface ChapterContentFinalizationServiceDeps {
  qualityGateService: Pick<ChapterQualityGateService, "runAcceptanceGate">
    & Partial<Pick<ChapterQualityGateService, "persistAcceptanceResult" | "buildAcceptanceFingerprint">>;
  artifactSyncService: Pick<ChapterArtifactSyncService, "syncChapterArtifacts">;
  plannerService: ChapterRuntimePlannerPort;
  agentRuntime: ChapterContentFinalizationAgentRuntime;
  timelineFinalizer: Pick<ChapterTimelineFinalizationService, "finalizeCurrentContent">;
  lifecycleService: Pick<ChapterLifecycleService, "markChapterStatus">
    & Partial<Pick<ChapterLifecycleService, "readChapterProseBaseline">>;
}

export interface FinalizeChapterContentInput {
  novelId: string;
  chapterId: string;
  request: ChapterRuntimeRequestInput;
  contextPackage: GenerationContextPackage;
  content: string;
  repairReviewBaseline?: Parameters<ChapterQualityGateService["runAcceptanceGate"]>[0]["repairReviewBaseline"];
  styleRewriteBaseline?: Parameters<ChapterQualityGateService["runAcceptanceGate"]>[0]["styleRewriteBaseline"];
  lengthControl?: ChapterRuntimePackage["lengthControl"];
  runId: string | null;
  startMs: number | null;
  deferArtifactBackgroundSync?: boolean;
  scheduleDeferredArtifactBackgroundSync?: boolean;
  deferTerminalCommit?: boolean;
  assertExecutionOwnership?: () => Promise<void>;
  runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
  onTerminalStatusCommitted?: () => void;
  /**
   * Optional custom terminal chapter state writer (e.g. repair recheck writing
   * quality loop assessment + lifecycle state atomically) that replaces the
   * default `markChapterStatus` call while keeping acceptance persistence,
   * timeline finalization, accepted facts, and `chapter:finalized` in one boundary.
   */
  commitChapterState?: (
    evaluation: CommitFinalizedChapterContentInput["evaluation"],
  ) => Promise<void>;
}

export interface FinalizeChapterContentResult {
  finalContent: string;
  runtimePackage: ChapterRuntimePackage;
  styleReview: StyleReviewResult;
  needsRepair: boolean;
  acceptanceResult?: ChapterAcceptanceAssessmentResult;
  acceptancePersistenceDeferred?: boolean;
}

export interface CommitFinalizedChapterContentInput {
  novelId: string;
  chapterId: string;
  request: ChapterRuntimeRequestInput;
  contextPackage: GenerationContextPackage;
  runId: string | null;
  startMs: number | null;
  deferArtifactBackgroundSync?: boolean;
  scheduleDeferredArtifactBackgroundSync?: boolean;
  /** When true, timeline finalization runs inside the immediately following artifact delta sync instead of a separate LLM call. */
  deferTimelineFinalization?: boolean;
  evaluation: Pick<FinalizeChapterContentResult, "finalContent" | "runtimePackage" | "needsRepair">
    & Partial<Pick<FinalizeChapterContentResult, "styleReview" | "acceptanceResult" | "acceptancePersistenceDeferred">>;
  lengthControl?: ChapterRuntimePackage["lengthControl"];
  assertExecutionOwnership?: () => Promise<void>;
  runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
  onTerminalStatusCommitted?: () => void;
  /**
   * Optional custom terminal chapter state writer (e.g. repair recheck writing
   * quality loop assessment + lifecycle state atomically) that replaces the
   * default `markChapterStatus` call while keeping acceptance persistence,
   * timeline finalization, accepted facts, and `chapter:finalized` in one boundary.
   */
  commitChapterState?: (
    evaluation: CommitFinalizedChapterContentInput["evaluation"],
  ) => Promise<void>;
}

export class ChapterContentFinalizationService {
  private readonly qualityGateService: Pick<ChapterQualityGateService, "runAcceptanceGate">
    & Partial<Pick<ChapterQualityGateService, "persistAcceptanceResult" | "buildAcceptanceFingerprint">>;
  private readonly artifactSyncService: Pick<ChapterArtifactSyncService, "syncChapterArtifacts">;
  private readonly plannerService: ChapterRuntimePlannerPort;
  private readonly agentRuntime: ChapterContentFinalizationAgentRuntime;
  private readonly timelineFinalizer: Pick<ChapterTimelineFinalizationService, "finalizeCurrentContent">;
  private readonly lifecycleService: Pick<ChapterLifecycleService, "markChapterStatus">
    & Partial<Pick<ChapterLifecycleService, "readChapterProseBaseline">>;

  constructor(deps: ChapterContentFinalizationServiceDeps) {
    this.qualityGateService = deps.qualityGateService;
    this.artifactSyncService = deps.artifactSyncService;
    this.plannerService = deps.plannerService;
    this.agentRuntime = deps.agentRuntime;
    this.timelineFinalizer = deps.timelineFinalizer;
    this.lifecycleService = deps.lifecycleService;
  }

  /**
   * Identity of the acceptance call this input would run, used to key the
   * stage-level checkpoint. Null means the identity is unavailable and the
   * checkpoint must not be reused.
   */
  async buildAcceptanceContextFingerprint(
    input: Pick<
      FinalizeChapterContentInput,
      "novelId" | "chapterId" | "request" | "contextPackage" | "content" | "repairReviewBaseline" | "styleRewriteBaseline"
    >,
  ): Promise<string | null> {
    return (await this.qualityGateService.buildAcceptanceFingerprint?.({
      novelId: input.novelId,
      chapterId: input.chapterId,
      contextPackage: input.contextPackage,
      content: input.content,
      request: input.request,
      repairReviewBaseline: input.repairReviewBaseline,
      styleRewriteBaseline: input.styleRewriteBaseline,
    })) ?? null;
  }

  async readChapterProseBaseline(novelId: string, chapterId: string): Promise<ChapterProseBaseline | null> {
    return (await this.lifecycleService.readChapterProseBaseline?.(novelId, chapterId)) ?? null;
  }

  private async assembleRuntimePackage(input: {
    novelId: string;
    chapterId: string;
    request: ChapterRuntimeRequestInput;
    contextPackage: GenerationContextPackage;
    finalContent: string;
    lengthControl?: ChapterRuntimePackage["lengthControl"];
    runId: string | null;
    acceptance: ChapterAcceptanceAssessmentResult;
    preservedStyleReview?: {
      autoRewritten?: boolean;
      originalContent?: string | null;
      rewriteGuard?: NonNullable<ChapterRuntimePackage["styleReview"]>["rewriteGuard"];
    };
  }): Promise<{
    runtimePackage: ChapterRuntimePackage;
    styleReview: StyleReviewResult;
    needsRepair: boolean;
  }> {
    const proseQualityReport = detectProseQuality(input.finalContent);
    const proseQualityAuditReport = buildProseQualityAuditReport({
      novelId: input.novelId,
      chapterId: input.chapterId,
      report: proseQualityReport,
    });
    const acceptanceHasProseReport = input.acceptance.auditReports.some((report) => (
      report.issues?.some((issue) => issue.code.startsWith("prose_"))
    ));
    const auditResult = {
      score: input.acceptance.score,
      issues: input.acceptance.issues,
      auditReports: proseQualityAuditReport && !acceptanceHasProseReport
        ? [...input.acceptance.auditReports, proseQualityAuditReport]
        : input.acceptance.auditReports,
    };
    const styleReview: StyleReviewResult = {
      report: input.acceptance.styleReviewReport ?? null,
      signalScan: input.acceptance.styleSignalScan,
      autoRewritten: input.preservedStyleReview?.autoRewritten ?? false,
      originalContent: input.preservedStyleReview?.originalContent ?? null,
      finalContent: input.finalContent,
    };
    const activeOpenConflicts = await openConflictService.listOpenConflicts(input.novelId, {
      beforeChapterOrder: input.contextPackage.chapter.order,
      includeCurrentChapter: true,
      limit: 8,
    });
    const runtimePackage = buildRuntimePackage({
      novelId: input.novelId,
      chapterId: input.chapterId,
      request: input.request,
      contextPackage: input.contextPackage,
      finalContent: input.finalContent,
      lengthControl: input.lengthControl,
      auditResult,
      activeOpenConflicts,
      styleReview,
      acceptance: input.acceptance.assessment,
      runId: input.runId,
      plannerService: this.plannerService,
    });
    if (input.preservedStyleReview?.rewriteGuard !== undefined && runtimePackage.styleReview) {
      runtimePackage.styleReview = {
        ...runtimePackage.styleReview,
        rewriteGuard: input.preservedStyleReview.rewriteGuard,
      };
    }
    const needsRepair = input.acceptance.assessment.status === "repairable"
      || input.acceptance.assessment.status === "needs_manual_review"
      || runtimePackage.audit.hasBlockingIssues;
    return { runtimePackage, styleReview, needsRepair };
  }

  async finalizeChapterContent(input: FinalizeChapterContentInput): Promise<FinalizeChapterContentResult> {
    const finalContent = input.content;
    await input.assertExecutionOwnership?.();
    const deferAcceptancePersistence = Boolean(
      input.deferTerminalCommit
      || (input.assertExecutionOwnership && this.qualityGateService.persistAcceptanceResult),
    );
    const acceptance = await this.qualityGateService.runAcceptanceGate({
      novelId: input.novelId,
      chapterId: input.chapterId,
      contextPackage: input.contextPackage,
      content: finalContent,
      request: input.request,
      persistAssessment: !deferAcceptancePersistence,
      repairReviewBaseline: input.repairReviewBaseline,
      styleRewriteBaseline: input.styleRewriteBaseline,
    });
    await input.assertExecutionOwnership?.();
    let effectiveAcceptance = acceptance;
    let remainingDeferred = deferAcceptancePersistence;
    if (!input.deferTerminalCommit && deferAcceptancePersistence && this.qualityGateService.persistAcceptanceResult) {
      const persistedAcceptance = await this.qualityGateService.persistAcceptanceResult({
        novelId: input.novelId,
        chapterId: input.chapterId,
        contextPackage: input.contextPackage,
        content: finalContent,
        request: input.request,
        ...(input.assertExecutionOwnership || input.runSerializedWrite
          ? { expectedContentHash: hashChapterContentSha256(finalContent) }
          : {}),
        ...(input.assertExecutionOwnership ? { assertExecutionOwnership: input.assertExecutionOwnership } : {}),
        ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
      }, acceptance);
      await input.assertExecutionOwnership?.();
      effectiveAcceptance = persistedAcceptance ?? acceptance;
      remainingDeferred = false;
    }
    const assembled = await this.assembleRuntimePackage({
      novelId: input.novelId,
      chapterId: input.chapterId,
      request: input.request,
      contextPackage: input.contextPackage,
      finalContent,
      lengthControl: input.lengthControl,
      runId: input.runId,
      acceptance: effectiveAcceptance,
    });
    const result: FinalizeChapterContentResult = {
      finalContent,
      runtimePackage: assembled.runtimePackage,
      styleReview: assembled.styleReview,
      needsRepair: assembled.needsRepair,
      acceptanceResult: effectiveAcceptance,
      acceptancePersistenceDeferred: remainingDeferred,
    };
    if (!input.deferTerminalCommit) {
      await this.commitFinalizedChapterContent({
        ...input,
        evaluation: result,
      });
    }
    return result;
  }

  async commitFinalizedChapterContent(input: CommitFinalizedChapterContentInput): Promise<void> {
    const { finalContent } = input.evaluation;
    await input.assertExecutionOwnership?.();
    if (input.evaluation.acceptancePersistenceDeferred && input.evaluation.acceptanceResult) {
      const persistedAcceptance = await this.qualityGateService.persistAcceptanceResult?.({
        novelId: input.novelId,
        chapterId: input.chapterId,
        contextPackage: input.contextPackage,
        content: finalContent,
        request: input.request,
        ...(input.assertExecutionOwnership || input.runSerializedWrite
          ? { expectedContentHash: hashChapterContentSha256(finalContent) }
          : {}),
        ...(input.assertExecutionOwnership ? { assertExecutionOwnership: input.assertExecutionOwnership } : {}),
        ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
      }, input.evaluation.acceptanceResult);
      await input.assertExecutionOwnership?.();
      if (persistedAcceptance) {
        input.evaluation.acceptanceResult = persistedAcceptance;
        input.evaluation.acceptancePersistenceDeferred = false;
        const existingStyleReview = input.evaluation.runtimePackage.styleReview;
        const preservedStyleReview = existingStyleReview
          ? {
              autoRewritten: existingStyleReview.autoRewritten,
              originalContent: existingStyleReview.originalContent,
              ...(existingStyleReview.rewriteGuard !== undefined
                ? { rewriteGuard: existingStyleReview.rewriteGuard }
                : {}),
            }
          : input.evaluation.styleReview
            ? {
                autoRewritten: input.evaluation.styleReview.autoRewritten,
                originalContent: input.evaluation.styleReview.originalContent,
              }
            : undefined;
        const refreshed = await this.assembleRuntimePackage({
          novelId: input.novelId,
          chapterId: input.chapterId,
          request: input.request,
          contextPackage: input.contextPackage,
          finalContent,
          lengthControl: input.lengthControl ?? input.evaluation.runtimePackage.lengthControl,
          runId: input.runId,
          acceptance: persistedAcceptance,
          preservedStyleReview,
        });
        const forceNeedsRepair = Boolean(input.evaluation.needsRepair);
        input.evaluation.runtimePackage = refreshed.runtimePackage;
        input.evaluation.styleReview = refreshed.styleReview;
        input.evaluation.needsRepair = forceNeedsRepair || refreshed.needsRepair;
      }
      await input.assertExecutionOwnership?.();
    }
    const { runtimePackage, needsRepair } = input.evaluation;
    if (!input.deferTimelineFinalization) {
      const timelineFinalization = await this.timelineFinalizer.finalizeCurrentContent({
        novelId: input.novelId,
        chapterId: input.chapterId,
        content: finalContent,
        contextPackage: input.contextPackage,
        request: input.request,
        mode: needsRepair ? "degraded" : "stable",
        sourceStage: "chapter_content_finalization",
        qualityDebt: needsRepair,
      });
      if (!timelineFinalization.checkpointWritten) {
        throw new Error("Chapter timeline finalization is still running");
      }
    }
    await input.assertExecutionOwnership?.();
    const statusOptions: MarkChapterStatusOptions | undefined = (
      input.assertExecutionOwnership || input.runSerializedWrite
        ? {
            expectedContentHash: hashChapterContentSha256(finalContent),
            ...(input.assertExecutionOwnership ? { assertExecutionOwnership: input.assertExecutionOwnership } : {}),
            ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
          }
        : undefined
    );
    if (input.commitChapterState) {
      await input.commitChapterState(input.evaluation);
    } else {
      await this.markChapterStatus(
        input.chapterId,
        needsRepair ? "needs_repair" : "pending_review",
        statusOptions,
      );
    }
    input.onTerminalStatusCommitted?.();
    if (!needsRepair) {
      // 保证义务账本在下一章 JIT 上下文组装前完成；失败只告警，不阻断定稿返回。
      await input.assertExecutionOwnership?.();
      try {
        await this.writeAcceptedFacts(
          input.novelId,
          input.chapterId,
          input.runId,
          input.contextPackage,
          runtimePackage,
        );
      } catch (error) {
        if (isExecutionOwnershipError(error)) {
          throw error;
        }
        console.warn("[chapter-runtime] fact ledger write failed", {
          novelId: input.novelId,
          chapterId: input.chapterId,
          error: error instanceof Error ? error.message : String(error),
        });
      }

    }

    if (!needsRepair && input.deferArtifactBackgroundSync && input.scheduleDeferredArtifactBackgroundSync !== false) {
      await input.assertExecutionOwnership?.();
      await this.artifactSyncService.syncChapterArtifacts(
        input.novelId,
        input.chapterId,
        finalContent,
        {
          scheduleBackgroundSync: true,
          artifactSyncMode: input.request.artifactSyncMode,
          awaitArtifactDelta: true,
          skipLegacySummaryAndFacts: true,
          provider: input.request.provider,
          model: input.request.model,
          ...(input.assertExecutionOwnership ? { assertExecutionOwnership: input.assertExecutionOwnership } : {}),
          ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
        },
      );
      await input.assertExecutionOwnership?.();
    }

    await this.finishTraceRun(input.runId, finalContent.length, input.startMs);

    if (!needsRepair) {
      void novelEventBus.emit({
        type: "chapter:finalized",
        payload: {
          novelId: input.novelId,
          chapterId: input.chapterId,
          chapterOrder: input.contextPackage.chapter.order,
        },
      });
    }

  }

  async finishTraceRun(runId: string | null, contentLength: number, startMs: number | null): Promise<void> {
    if (!runId || startMs == null) {
      return;
    }

    try {
      await this.agentRuntime.finishChapterGenRun(
        runId,
        `chapter draft generated, ${contentLength} chars`,
        Date.now() - startMs,
      );
    } catch {
      // Ignore trace failures so chapter generation still completes.
    }
  }

  async markChapterStatus(
    chapterId: string,
    chapterStatus: "pending_generation" | "generating" | "pending_review" | "needs_repair",
    options?: MarkChapterStatusOptions,
  ): Promise<void> {
    await this.lifecycleService.markChapterStatus(chapterId, chapterStatus, options);
  }

  /**
   * 章节接收通过后，仅将验收确认已完成的 mustHitNow 义务写入事实账本。
   *
   * payoffDirectives 是写前指令，不是正文观测结果；伏笔“已揭示”事实应由
   * payoff ledger 状态迁移或 timeline gate 的 resolvedHookIds 等观测来源写入。
   */
  private async writeAcceptedFacts(
    novelId: string,
    chapterId: string,
    runId: string | null,
    contextPackage: GenerationContextPackage,
    runtimePackage: ChapterRuntimePackage,
  ): Promise<void> {
    const chapterOrder = contextPackage.chapter.order;
    const writeCtx = contextPackage.chapterWriteContext;
    if (!writeCtx) {
      return;
    }
    const obligationCoverage = runtimePackage.obligationCoverage ?? {
      status: "satisfied" as const,
      missing: [],
      summary: "旧运行记录未包含章节义务覆盖信息。",
    };
    const filtered = filterAcceptedFactItems({
      chapterOrder,
      mustHitNow: writeCtx.obligationContract?.mustHitNow ?? [],
      obligationCoverage,
      acceptanceRiskTags: runtimePackage.meta?.riskTags ?? [],
    });
    if (filtered.excluded.length > 0) {
      await this.recordExcludedFactItems({
        novelId,
        chapterId,
        chapterOrder,
        runId,
        obligationCoverageStatus: obligationCoverage.status,
        excluded: filtered.excluded,
      });
    }

    if (filtered.accepted.length === 0) {
      return;
    }
    await novelFactService.writeFacts(novelId, chapterOrder, filtered.accepted);
  }

  private async recordExcludedFactItems(input: {
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    runId: string | null;
    obligationCoverageStatus: ChapterRuntimePackage["obligationCoverage"]["status"];
    excluded: FactLedgerExcludedItem[];
  }): Promise<void> {
    for (const item of input.excluded) {
      console.warn("[fact-ledger] skipped unverified chapter obligation", {
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: input.chapterOrder,
        reason: item.reason,
        matchedMissingKind: item.matchedMissingKind ?? null,
        matchedMissingSummary: item.matchedMissingSummary ?? null,
        matchScore: item.matchScore ?? null,
        text: item.text,
      });
    }

    const fingerprint = createHash("sha1")
      .update(JSON.stringify(input.excluded.map((item) => ({
        text: item.text,
        reason: item.reason,
        matchedMissingKind: item.matchedMissingKind ?? null,
        matchedMissingSummary: item.matchedMissingSummary ?? null,
      }))))
      .digest("hex")
      .slice(0, 16);
    await directorAutomationLedgerEventService.recordEvent({
      type: "continue_with_risk",
      idempotencyKey: [
        input.novelId,
        input.chapterId,
        input.chapterOrder,
        "fact-ledger-obligation-filter",
        fingerprint,
      ].join(":"),
      runId: input.runId,
      novelId: input.novelId,
      nodeKey: "chapter_execution_node",
      summary: `本章 ${input.excluded.length} 条义务未由验收确认，未写入事实账本。`,
      affectedScope: `chapter:${input.chapterId}`,
      severity: "medium",
      metadata: {
        decision: "exclude_unverified_fact_items",
        chapterOrder: input.chapterOrder,
        obligationCoverageStatus: input.obligationCoverageStatus,
        excludedObligations: input.excluded,
      },
    }).catch((error) => {
      console.warn("[fact-ledger] skipped obligation exclusion event failed", {
        novelId: input.novelId,
        chapterId: input.chapterId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }
}
