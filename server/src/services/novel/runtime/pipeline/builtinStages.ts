import { createHash } from "node:crypto";
import {
  NON_PATCHABLE_REVIEW_ISSUE_CODES,
  buildQualityDebtAttribution,
  decideAfterCandidateVerification,
  decideAfterOriginalAcceptance,
  evaluateChapterAcceptance,
  evaluatePostRepairDraft,
  extractMissingObligationKinds,
  extractRuntimeIssueCodes,
} from "../decision";
import { currentChapterReviewRetryBudget } from "../acceptance";
import { ChapterArtifactSyncBoundaryError } from "../artifactSync/ChapterArtifactSyncResult";
import {
  assertChapterContentNotEmpty,
  isChapterEmptyContentError,
} from "../chapterEmptyContentError";
import { ChapterPatchRepairFailedError } from "../../chapterPatchRepairService";
import { runChapterRepairText } from "../repair/chapterRepairRuntime";
import type {
  PipelineRecoverableRepairFailure,
  PipelineRuntimeResult,
  RunPipelineChapterDeps,
} from "../chapterRuntimePipeline";
import type { ChapterPipelineState, ChapterStageModule } from "./types";

const DIRECTOR_CHAPTER_PREFLIGHT_RESERVE_TOKENS = 16_000;
const EMPTY_CONTENT_GENERATION_RETRY_LIMIT = 0;

function hashStageContent(content: string | null | undefined): string {
  return createHash("sha256").update(content ?? "").digest("hex");
}

function buildAcceptanceContextFingerprint(state: ChapterPipelineState): string {
  const writeContext = state.assembled?.contextPackage?.chapterWriteContext;
  return createHash("sha256")
    .update(JSON.stringify({
      provider: state.request?.provider ?? null,
      model: state.request?.model ?? null,
      temperature: state.request?.temperature ?? null,
      executionCostMode: state.request?.executionCostMode ?? state.resolvedOptions.executionCostMode ?? null,
      chapterOrder: state.assembled?.contextPackage?.chapter?.order ?? null,
      chapterMission: writeContext?.chapterMission ?? null,
      obligationContract: writeContext?.obligationContract ?? null,
      previousChapterTail: writeContext?.previousChapterTail ?? state.assembled?.contextPackage?.previousChapterTail ?? null,
      previousChapterContent: writeContext?.previousChapterContent ?? state.assembled?.contextPackage?.previousChapterContent ?? null,
      styleProfileId: state.assembled?.contextPackage?.styleContext?.matchedBindings?.map((item) => item.styleProfileId) ?? null,
    }))
    .digest("hex")
    .slice(0, 32);
}

export function createBuiltinChapterStages(): ChapterStageModule[] {
  return [
    prepareStage,
    draftStage,
    reviewAndRepairStage,
    commitStage,
    reconcileStage,
  ];
}

const prepareStage: ChapterStageModule = {
  id: "prepare",
  description: "校验请求、检查角色前提并组装本章运行时上下文。",
  async execute(state, deps) {
    await state.hooks.onCheckCancelled?.();
    const request = deps.validateRequest(state.requestInput);
    await deps.ensureNovelCharacters(state.novelId, "run chapter pipeline");
    const assembled = await deps.assemble(state.novelId, state.chapterId, request);
    state.request = request;
    state.assembled = assembled;
    state.content = assembled.chapter.content?.trim() ? assembled.chapter.content : "";
    state.expectedContentHash = hashStageContent(assembled.chapter.content);
  },
};

const draftStage: ChapterStageModule = {
  id: "draft",
  description: "当本章无可用正文时调用写手生成初稿，并保存工作草稿。",
  shouldRun(state) {
    return !state.content.trim();
  },
  async execute(state, deps) {
    const request = requireRequest(state);
    const assembled = requireAssembled(state);
    const cachedDraft = await deps.loadDraftCheckpoint?.(
      state.novelId,
      state.chapterId,
      state.expectedContentHash,
    );
    const generatedDraft = cachedDraft
      ? { content: cachedDraft.content, lengthControl: cachedDraft.lengthControl, artifactsAlreadySynced: false }
      : await generateNonEmptyDraft({
        deps,
        novelId: state.novelId,
        chapterId: state.chapterId,
        request,
        assembled,
        expectedContentHash: state.expectedContentHash,
        hooks: state.hooks,
      });
    if (!cachedDraft) {
      await deps.saveDraftCheckpoint?.(state.novelId, state.chapterId, state.expectedContentHash, {
        content: generatedDraft.content,
        lengthControl: generatedDraft.lengthControl,
      });
    }
    state.content = generatedDraft.content;
    state.latestLengthControl = generatedDraft.lengthControl;
    if (!generatedDraft.artifactsAlreadySynced) {
      await deps.saveDraftAndArtifacts(state.novelId, state.chapterId, state.content, "drafted", {
        scheduleBackgroundSync: false,
        artifactSyncMode: state.resolvedOptions.artifactSyncMode,
        syncArtifacts: false,
        expectedContentHash: state.expectedContentHash,
      });
    }
    state.expectedContentHash = hashStageContent(state.content);
  },
};

const reviewAndRepairStage: ChapterStageModule = {
  id: "review_and_repair",
  description: "执行结构化验收、调用纯函数决策器判定是否修文与候选二选一。",
  async execute(state, deps) {
    const request = requireRequest(state);
    const assembled = requireAssembled(state);
    const {
      autoReview,
      autoRepair,
      effectiveMaxRetries,
      qualityThreshold,
      repairMode,
      artifactSyncMode,
      artifactSyncPolicy,
    } = state.resolvedOptions;

    if (!autoReview) {
      await state.hooks.onCheckCancelled?.();
      const finalResult: PipelineRuntimeResult = {
        reviewExecuted: false,
        pass: true,
        score: {
          coherence: 100,
          pacing: 100,
          repetition: 100,
          engagement: 100,
          voice: 100,
          overall: 100,
        },
        issues: [],
        runtimePackage: null,
        retryCountUsed: state.retryCountUsed,
        recoverableRepairFailure: null,
        repairSelection: null,
      };
      if (artifactSyncPolicy === "director_v2") {
        await deps.persistFinalizedChapterResult?.(state.novelId, state.chapterId, state.content, finalResult);
      }
      state.finalResult = finalResult;
      state.finalContent = state.content;
      return;
    }

    const decisionPolicy = {
      autoReview,
      autoRepair,
      maxRetries: effectiveMaxRetries,
      qualityThreshold,
      repairMode,
      executionCostMode: request.executionCostMode ?? state.resolvedOptions.executionCostMode,
    };

    for (let attempt = 0; attempt <= effectiveMaxRetries; attempt += 1) {
      await state.hooks.onCheckCancelled?.();
      const contextFingerprint = attempt === 0 ? buildAcceptanceContextFingerprint(state) : undefined;
      const cachedAcceptance = attempt === 0
        ? await deps.loadInitialAcceptanceCheckpoint?.(
          state.novelId,
          state.chapterId,
          state.content,
          contextFingerprint,
        )
        : null;
      if (cachedAcceptance) {
        state.latestResult = cachedAcceptance;
      } else {
        await state.hooks.onStageChange?.("reviewing");
        await state.hooks.onCheckBudget?.(DIRECTOR_CHAPTER_PREFLIGHT_RESERVE_TOKENS, "review");
        const priorAssessment = attempt > 0
          ? state.originalEvaluation?.result.acceptanceResult?.assessment
          : undefined;
        state.latestResult = await deps.finalizeChapterContent({
          novelId: state.novelId,
          chapterId: state.chapterId,
          request,
          contextPackage: assembled.contextPackage,
          content: state.content,
          repairReviewBaseline: priorAssessment
            ? {
              blockingIssues: priorAssessment.blockingIssues.filter(
                (issue) => !NON_PATCHABLE_REVIEW_ISSUE_CODES.has(issue.code),
              ),
              missingObligations: priorAssessment.missingObligations,
              repairDirectives: priorAssessment.repairDirectives,
            }
            : undefined,
          styleRewriteBaseline: state.styleRewriteBaseline,
          lengthControl: state.latestLengthControl,
          runId: null,
          startMs: null,
          assertExecutionOwnership: state.hooks.onCheckCancelled,
        });
        if (attempt === 0) {
          await deps.saveInitialAcceptanceCheckpoint?.(
            state.novelId,
            state.chapterId,
            state.content,
            state.latestResult,
            contextFingerprint,
          );
        }
      }
      await state.hooks.onCheckCancelled?.();
      state.content = state.latestResult.finalContent;
      const evaluation = evaluateChapterAcceptance({
        content: state.content,
        runtimePackage: state.latestResult.runtimePackage,
        qualityThreshold,
      });
      state.latestIssues = evaluation.issues;
      state.pass = evaluation.pass;

      if (attempt === 0) {
        state.originalEvaluation = {
          summary: evaluation,
          result: state.latestResult,
        };
      } else {
        if (!state.originalEvaluation) {
          throw new Error("Pipeline repair selection is missing the original evaluation.");
        }
        state.secondFailureIssueCodes = state.pass
          ? []
          : extractRuntimeIssueCodes(state.latestResult.runtimePackage);
        const selectionDecision = decideAfterCandidateVerification({
          original: state.originalEvaluation.summary,
          candidate: evaluation,
          candidateAcceptance: state.latestResult.acceptanceResult?.assessment,
          rewriteGuard: state.rewriteGuard,
        });
        if (selectionDecision.updatedRewriteGuard) {
          state.rewriteGuard = selectionDecision.updatedRewriteGuard;
          if (state.latestResult.runtimePackage.styleReview) {
            state.latestResult.runtimePackage.styleReview = {
              ...state.latestResult.runtimePackage.styleReview,
              rewriteGuard: state.rewriteGuard,
            };
          }
        }
        state.repairSelection = selectionDecision.selection;
        if (selectionDecision.adoptCandidate) {
          if (state.rewriteGuard && state.latestResult.runtimePackage.styleReview) {
            state.latestResult.runtimePackage.styleReview.autoRewritten = true;
            state.latestResult.runtimePackage.styleReview.originalContent = state.originalEvaluation.summary.content;
          }
          await state.hooks.onCheckCancelled?.();
          await deps.saveDraftAndArtifacts(state.novelId, state.chapterId, state.content, "repaired", {
            scheduleBackgroundSync: false,
            artifactSyncMode,
            syncArtifacts: false,
            expectedContentHash: state.expectedContentHash,
          });
          state.expectedContentHash = hashStageContent(state.content);
        } else {
          state.content = state.originalEvaluation.summary.content;
          state.latestResult = state.originalEvaluation.result;
          state.latestIssues = state.originalEvaluation.summary.issues;
          state.pass = state.originalEvaluation.summary.pass;
          if (state.rewriteGuard && state.latestResult.runtimePackage.styleReview) {
            state.latestResult.runtimePackage.styleReview.rewriteGuard = state.rewriteGuard;
          }
        }
        break;
      }

      if (!state.pass && attempt === 0) {
        state.firstFailureIssueCodes = extractRuntimeIssueCodes(state.latestResult.runtimePackage);
        state.firstFailureClassificationCode = state.latestResult.runtimePackage.failureClassification?.code ?? null;
        state.firstMissingObligationKinds = extractMissingObligationKinds(state.latestResult.runtimePackage);
      }

      const decision = decideAfterOriginalAcceptance({
        evaluation,
        policy: decisionPolicy,
        attempt,
        acceptanceAssessment: state.latestResult.acceptanceResult?.assessment,
      });
      if (decision.kind === "commit_original") {
        if (decision.failureNote) {
          state.recoverableRepairFailure = {
            chapterId: state.chapterId,
            message: decision.failureNote.message,
            repairMode,
            failureTypes: decision.failureNote.failureTypes,
            occurredAt: new Date().toISOString(),
          };
        }
        if (decision.markNeedsRepair) {
          await state.hooks.onCheckCancelled?.();
          await deps.markChapterNeedsRepair(state.chapterId);
        }
        break;
      }

      await state.hooks.onStageChange?.("repairing");
      await state.hooks.onCheckCancelled?.();
      await state.hooks.onCheckBudget?.(DIRECTOR_CHAPTER_PREFLIGHT_RESERVE_TOKENS, "repair");
      if (await state.hooks.onRetryConsumed?.("quality_repair") === false) break;
      state.retryCountUsed += 1;
      await state.hooks.onCheckCancelled?.();
      const repairResult = await runRepairAttempt({
        novelTitle: assembled.novel.title,
        chapterTitle: assembled.chapter.title,
        content: state.content,
        issues: state.latestIssues,
        runtimePackage: state.latestResult.runtimePackage,
        options: {
          provider: request.provider,
          model: request.model,
          temperature: request.temperature,
          repairMode: decision.effectiveRepairMode,
        },
      });
      state.rewriteGuard = repairResult.rewriteGuard;
      state.styleRewriteBaseline = repairResult.styleRewriteBaseline;
      const postRepairDecision = evaluatePostRepairDraft({
        originalContent: state.content,
        repairedContent: repairResult.content,
        hasRecoverableFailure: Boolean(repairResult.recoverableFailure),
      });
      if (postRepairDecision.kind === "retain_original_after_failure") {
        if (repairResult.recoverableFailure) {
          if (state.rewriteGuard && state.latestResult.runtimePackage.styleReview) {
            state.latestResult.runtimePackage.styleReview.rewriteGuard = state.rewriteGuard;
          }
          state.recoverableRepairFailure = repairResult.recoverableFailure;
        } else if (postRepairDecision.failureNote) {
          state.recoverableRepairFailure = {
            chapterId: state.chapterId,
            message: postRepairDecision.failureNote.message,
            repairMode,
            failureTypes: postRepairDecision.failureNote.failureTypes,
            occurredAt: new Date().toISOString(),
          };
        }
        if (postRepairDecision.markNeedsRepair) {
          await deps.markChapterNeedsRepair(state.chapterId);
        }
        break;
      }
      state.content = postRepairDecision.candidateContent;
    }
  },
};

const commitStage: ChapterStageModule = {
  id: "commit",
  description: "提交选定正文的终态验收报告与质量债归因，并持久化恢复回执。",
  shouldRun(state) {
    return state.finalResult === null;
  },
  async execute(state, deps) {
    const request = requireRequest(state);
    const assembled = requireAssembled(state);
    const latestResult = state.latestResult;
    if (!latestResult) {
      throw new Error("Pipeline chapter runtime did not produce a result.");
    }

    await deps.commitFinalizedChapterContent({
      novelId: state.novelId,
      chapterId: state.chapterId,
      request,
      contextPackage: assembled.contextPackage,
      evaluation: latestResult,
      assertExecutionOwnership: state.hooks.onCheckCancelled,
    });

    const qualityDebtAttribution = !state.pass
      ? buildQualityDebtAttribution({
        repairAttemptsUsed: state.retryCountUsed,
        repairAttemptsAllowed: state.resolvedOptions.repairAttemptsAllowed,
        firstFailureIssueCodes: state.firstFailureIssueCodes,
        secondFailureIssueCodes: state.secondFailureIssueCodes,
        firstFailureClassificationCode: state.firstFailureClassificationCode,
        firstMissingObligationKinds: state.firstMissingObligationKinds,
      })
      : null;

    const reviewRetries = await currentChapterReviewRetryBudget()?.loadSummary();
    if (reviewRetries) {
      reviewRetries.exhausted = reviewRetries.exhausted && !state.pass && (
        latestResult.runtimePackage.meta.riskTags?.some(
          (tag) => tag === "acceptance_gate_unavailable" || tag === "style_review_unavailable",
        ) === true
        || state.repairSelection?.reasonCode === "original_retained_unverified_review"
      );
    }

    const finalResult: PipelineRuntimeResult = {
      reviewRetries,
      reviewExecuted: !latestResult.runtimePackage.meta?.riskTags?.includes("acceptance_gate_unavailable"),
      pass: state.pass,
      score: latestResult.runtimePackage.audit.score,
      issues: state.latestIssues,
      runtimePackage: latestResult.runtimePackage,
      retryCountUsed: state.retryCountUsed,
      recoverableRepairFailure: state.recoverableRepairFailure,
      repairSelection: state.repairSelection,
      qualityDebtAttribution,
    };
    if (finalResult.reviewRetries) {
      latestResult.runtimePackage.meta.reviewRetries = finalResult.reviewRetries;
    }
    await state.hooks.onCheckCancelled?.();
    if (state.resolvedOptions.artifactSyncPolicy === "director_v2") {
      await deps.persistFinalizedChapterResult?.(
        state.novelId,
        state.chapterId,
        latestResult.finalContent,
        finalResult,
      );
    }
    state.finalResult = finalResult;
    state.finalContent = latestResult.finalContent;
  },
};

const reconcileStage: ChapterStageModule = {
  id: "reconcile",
  description: "执行章末资产与时间线回填，并将章节推进至 approved/reviewed 终态。",
  async execute(state, deps) {
    if (!state.finalResult) {
      throw new Error("Reconcile stage requires a committed finalResult.");
    }
    await state.hooks.onCheckCancelled?.();
    await state.hooks.onCheckBudget?.(DIRECTOR_CHAPTER_PREFLIGHT_RESERVE_TOKENS, "artifact_sync");
    const content = state.finalContent;
    const artifactSyncResult = !content.trim()
      ? {
        status: "failed" as const,
        contentHash: "",
        completedArtifacts: [],
        reason: "章节正文为空，无法提交连续性资产。",
      }
      : await deps.syncFinalChapterArtifacts(state.novelId, state.chapterId, content, {
        artifactSyncMode: state.resolvedOptions.artifactSyncMode,
        contentProvenance: state.finalResult.pass ? "confirmed" : "debt",
        ...(state.resolvedOptions.artifactSyncPolicy
          ? { artifactSyncPolicy: state.resolvedOptions.artifactSyncPolicy }
          : {}),
      });
    if ((artifactSyncResult.status !== "completed" && artifactSyncResult.status !== "degraded")
      || (state.resolvedOptions.artifactSyncPolicy === "director_v2"
        && !artifactSyncResult.completedArtifacts.includes("artifact_delta"))) {
      throw new ChapterArtifactSyncBoundaryError(artifactSyncResult);
    }
    await state.hooks.onCheckCancelled?.();
    await deps.markChapterGenerationState(
      state.chapterId,
      state.finalResult.pass ? "approved" : "reviewed",
    );
    state.artifactSyncResult = artifactSyncResult;
    state.finalResult = {
      ...state.finalResult,
      artifactSyncResult,
    };
  },
};

function requireRequest(state: ChapterPipelineState) {
  if (!state.request) {
    throw new Error("Chapter pipeline stage requires request from prepare stage.");
  }
  return state.request;
}

function requireAssembled(state: ChapterPipelineState) {
  if (!state.assembled) {
    throw new Error("Chapter pipeline stage requires assembled context from prepare stage.");
  }
  return state.assembled;
}

async function generateNonEmptyDraft(input: {
  deps: RunPipelineChapterDeps;
  novelId: string;
  chapterId: string;
  request: NonNullable<ChapterPipelineState["request"]>;
  assembled: NonNullable<ChapterPipelineState["assembled"]>;
  expectedContentHash?: string | null;
  hooks: ChapterPipelineState["hooks"];
}) {
  let emptyAttempt = 0;
  while (true) {
    await input.hooks.onCheckCancelled?.();
    await input.hooks.onStageChange?.("generating_chapters");
    await input.hooks.onCheckBudget?.(DIRECTOR_CHAPTER_PREFLIGHT_RESERVE_TOKENS, "draft");
    try {
      const generatedDraft = await input.deps.generateDraftFromWriter({
        novelId: input.novelId,
        chapterId: input.chapterId,
        request: input.request,
        assembled: input.assembled,
        ...(input.expectedContentHash !== undefined
          ? { expectedContentHash: input.expectedContentHash }
          : {}),
      });
      const content = assertChapterContentNotEmpty(generatedDraft.content, {
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: input.assembled.chapter.order,
        source: "pipeline_chapter_writer",
        attempt: emptyAttempt + 1,
        maxEmptyRetries: EMPTY_CONTENT_GENERATION_RETRY_LIMIT,
      });
      return {
        ...generatedDraft,
        content,
      };
    } catch (error) {
      if (!isChapterEmptyContentError(error)) {
        throw error;
      }
      emptyAttempt += 1;
      const willRetry = emptyAttempt <= EMPTY_CONTENT_GENERATION_RETRY_LIMIT;
      await input.hooks.onEmptyContent?.({
        attempt: emptyAttempt,
        willRetry,
        error,
        contentLength: error.details.trimmedLength,
        rawContentLength: error.details.rawLength,
      });
      if (willRetry) {
        continue;
      }
      throw error;
    }
  }
}

async function runRepairAttempt(input: {
  novelTitle: string;
  chapterTitle: string;
  content: string;
  issues: ChapterPipelineState["latestIssues"];
  runtimePackage: NonNullable<ChapterPipelineState["latestResult"]>["runtimePackage"];
  options: {
    provider?: NonNullable<ChapterPipelineState["request"]>["provider"];
    model?: string;
    temperature?: number;
    repairMode?: ChapterPipelineState["resolvedOptions"]["repairMode"];
  };
}): Promise<{
  content: string;
  recoverableFailure?: PipelineRecoverableRepairFailure | null;
  rewriteGuard?: ChapterPipelineState["rewriteGuard"];
  styleRewriteBaseline?: ChapterPipelineState["styleRewriteBaseline"];
}> {
  let repaired: Awaited<ReturnType<typeof runChapterRepairText>>;
  try {
    repaired = await runChapterRepairText({
      novelId: input.runtimePackage.novelId,
      chapterId: input.runtimePackage.chapterId,
      novelTitle: input.novelTitle,
      chapterTitle: input.chapterTitle,
      content: input.content,
      issues: input.issues,
      runtimePackage: input.runtimePackage,
      options: input.options,
    });
  } catch (error) {
    if (!(error instanceof ChapterPatchRepairFailedError)) {
      throw error;
    }
    return {
      content: input.content,
      rewriteGuard: error.rewriteGuard,
      recoverableFailure: {
        chapterId: input.runtimePackage.chapterId,
        message: error.message,
        repairMode: input.options.repairMode ?? "light_repair",
        failureTypes: error.applyResult?.failures.map((failure) => failure.failureType)
          ?? [error.plan?.requiresFullRewrite ? "full_rewrite_requested" : "patch_plan_invalid"],
        occurredAt: new Date().toISOString(),
      },
    };
  }
  return {
    content: repaired.content.trim() ? repaired.content : input.content,
    recoverableFailure: null,
    rewriteGuard: repaired.rewriteGuard,
    styleRewriteBaseline: repaired.styleRewriteBaseline,
  };
}
