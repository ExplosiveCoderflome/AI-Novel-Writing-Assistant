import type { BaseMessageChunk } from "@langchain/core/messages";
import {
  getCurrentRequestAbortSignal,
  type StreamDoneHelpers,
  type StreamDonePayload,
  type WritableSSEFrame,
} from "../../../llm/streaming";
import type { ChapterRuntimePackage, GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import { ChapterWritingGraph } from "../chapterWritingGraph";
import { toText } from "../novelP0Utils";
import { GenerationContextAssembler } from "./GenerationContextAssembler";
import { ChapterRuntimeReadinessService } from "./ChapterRuntimeReadinessService";
import type { ChapterRuntimeRequestInput } from "./chapterRuntimeSchema";
import type { AssembledRuntimeChapter } from "./chapterRuntimePipeline";
import type { ChapterExecutionPreparationService } from "../production/preparation";
import {
  assertChapterContentNotEmpty,
  isChapterEmptyContentError,
  type ChapterEmptyContentError,
} from "./chapterEmptyContentError";
import {
  ChapterContentFinalizationService,
  type FinalizeChapterContentResult,
} from "./ChapterContentFinalizationService";
import {
  ChapterContentVersionConflictError,
  chapterGenerationAttemptGuard,
  createAbortedGenerationError,
  createSupersededGenerationError,
  hashChapterContent,
  isExecutionOwnershipError,
  isSupersededGenerationError,
  type ChapterGenerationAttemptGuard,
  type MarkChapterStatusOptions,
} from "./lifecycle";
import { getCurrentInvocationChain, runWithCapturedInvocationChain, runWithInvocationChain } from "../../../llm/compatibility";

function linkAbortSignals(
  primary?: AbortSignal,
  secondary?: AbortSignal,
): { signal: AbortSignal | undefined; dispose: () => void } {
  if (!primary && !secondary) {
    return { signal: undefined, dispose: () => undefined };
  }
  if (!primary) {
    return { signal: secondary, dispose: () => undefined };
  }
  if (!secondary) {
    return { signal: primary, dispose: () => undefined };
  }
  const controller = new AbortController();
  const abortFrom = (source: AbortSignal) => {
    if (!controller.signal.aborted) {
      controller.abort(source.reason);
    }
  };
  if (primary.aborted) {
    abortFrom(primary);
    return { signal: controller.signal, dispose: () => undefined };
  }
  if (secondary.aborted) {
    abortFrom(secondary);
    return { signal: controller.signal, dispose: () => undefined };
  }
  const onPrimaryAbort = () => abortFrom(primary);
  const onSecondaryAbort = () => abortFrom(secondary);
  primary.addEventListener("abort", onPrimaryAbort, { once: true });
  secondary.addEventListener("abort", onSecondaryAbort, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      primary.removeEventListener("abort", onPrimaryAbort);
      secondary.removeEventListener("abort", onSecondaryAbort);
    },
  };
}

export interface ChapterStreamGenerationAgentRuntime {
  createChapterGenRun: (novelId: string, chapterId: string, chapterOrder: number) => Promise<string>;
}

export interface ChapterStreamGenerationOrchestratorDeps {
  assembler: Pick<GenerationContextAssembler, "assemble">;
  preparationService: Pick<ChapterExecutionPreparationService, "prepare">;
  chapterWritingGraph: Pick<ChapterWritingGraph, "createChapterStream">;
  readinessService: Pick<ChapterRuntimeReadinessService, "assertReady">;
  contentFinalizationService: Pick<ChapterContentFinalizationService, "finalizeChapterContent" | "markChapterStatus">
    & Partial<Pick<ChapterContentFinalizationService, "readChapterProseBaseline">>;
  agentRuntime: ChapterStreamGenerationAgentRuntime;
  validateRequest: (input: ChapterRuntimeRequestInput) => ChapterRuntimeRequestInput;
  ensureNovelCharacters: (novelId: string, actionName: string, minCount?: number) => Promise<void>;
  attemptGuard?: ChapterGenerationAttemptGuard;
}

export interface PreparedRuntimeChapter {
  request: ChapterRuntimeRequestInput;
  assembled: AssembledRuntimeChapter;
}

export class ChapterStreamGenerationOrchestrator {
  private readonly deps: ChapterStreamGenerationOrchestratorDeps;
  private readonly attemptGuard: ChapterGenerationAttemptGuard;

  constructor(deps: ChapterStreamGenerationOrchestratorDeps) {
    this.deps = deps;
    this.attemptGuard = deps.attemptGuard ?? chapterGenerationAttemptGuard;
  }

  async createChapterStream(
    novelId: string,
    chapterId: string,
    options: ChapterRuntimeRequestInput = {},
    config: { includeRuntimePackage: boolean; signal?: AbortSignal } = { includeRuntimePackage: false },
  ): Promise<{
    stream: AsyncIterable<BaseMessageChunk>;
    onDone: (fullContent: string, helpers: StreamDoneHelpers) => Promise<void | StreamDonePayload>;
  }> {
    return runWithInvocationChain(() => this.createChapterStreamInChain(novelId, chapterId, options, config));
  }

  private async createChapterStreamInChain(
    novelId: string,
    chapterId: string,
    options: ChapterRuntimeRequestInput = {},
    config: { includeRuntimePackage: boolean; signal?: AbortSignal } = { includeRuntimePackage: false },
  ): Promise<{
    stream: AsyncIterable<BaseMessageChunk>;
    onDone: (fullContent: string, helpers: StreamDoneHelpers) => Promise<void | StreamDonePayload>;
  }> {
    const requestSignal = config.signal ?? getCurrentRequestAbortSignal?.();
    const attempt = this.attemptGuard.register(chapterId);
    let request: ChapterRuntimeRequestInput;
    let assembled: AssembledRuntimeChapter;
    let entryBaseline: Awaited<ReturnType<ChapterContentFinalizationService["readChapterProseBaseline"]>> = null;
    try {
      if (requestSignal?.aborted) {
        throw createAbortedGenerationError("章节生成在开始前已取消。");
      }
      entryBaseline = (await this.deps.contentFinalizationService.readChapterProseBaseline?.(novelId, chapterId)) ?? null;
      if (entryBaseline?.authorProvenance === "human_locked") {
        throw new ChapterContentVersionConflictError(chapterId, "章节已人工锁定，已保留当前正文并取消生成。");
      }
      const prepared = await this.prepareRuntimeChapter(novelId, chapterId, options);
      request = prepared.request;
      assembled = prepared.assembled;
      if (requestSignal?.aborted) {
        throw createAbortedGenerationError("章节生成在开始前已取消。");
      }
      if (attempt.isSuperseded()) {
        throw createSupersededGenerationError();
      }
      if (entryBaseline) {
        const current = await this.deps.contentFinalizationService.readChapterProseBaseline?.(novelId, chapterId);
        // Only a confirmed save by an older overlapping request can advance our baseline.
        // The assembled context must already describe that exact draft.
        if (
          !current || current.authorProvenance === "human_locked"
          || current.humanEditedAtIso !== entryBaseline.humanEditedAtIso
          || hashChapterContent(assembled.chapter.content) !== current.contentHash
          || (current.contentHash !== entryBaseline.contentHash && !attempt.matchesEarlierDraft(current.contentHash))
        ) {
          throw new ChapterContentVersionConflictError(chapterId);
        }
        entryBaseline = current;
      }
      attempt.activate(requestSignal);
    } catch (error) {
      attempt.dispose();
      throw error;
    }

    let hasPersistedUsableDraft = Boolean(assembled.chapter.content?.trim());
    const resolveAbortRecoveryStatus = (): "pending_generation" | "pending_review" => (
      hasPersistedUsableDraft ? "pending_review" : "pending_generation"
    );
    const buildOwnershipStatusOptions = (
      signal?: AbortSignal,
      extra?: Pick<MarkChapterStatusOptions, "expectedCurrentStatus" | "expectedContentHash">,
    ): MarkChapterStatusOptions => ({
      ...extra,
      assertExecutionOwnership: () => attempt.assertOwnership(signal),
      runSerializedWrite: (operation) => attempt.runSerializedWrite(operation, { signal }),
    });
    const buildRecoveryStatusOptions = (): MarkChapterStatusOptions => ({
      expectedCurrentStatus: "generating",
      recoverFromCurrentContent: true,
      assertExecutionOwnership: () => attempt.assertOwnership(),
      runSerializedWrite: (operation) => attempt.runSerializedWrite(operation),
    });

    let statusSettled = false;
    let recoveryPromise: Promise<void> | undefined;
    const writerAbort = linkAbortSignals(requestSignal, attempt.supersededSignal);
    const disposeAttempt = () => {
      writerAbort.dispose();
      attempt.dispose();
    };
    const recoverOnce = (action: () => Promise<void>): Promise<void> => {
      if (statusSettled || attempt.isTerminalStatusCommitted()) {
        disposeAttempt();
        return recoveryPromise ?? Promise.resolve();
      }
      statusSettled = true;
      if (!attempt.isCurrent()) {
        disposeAttempt();
        return Promise.resolve();
      }
      recoveryPromise = (async () => {
        try {
          if (!attempt.isCurrent()) {
            return;
          }
          await action();
        } finally {
          disposeAttempt();
        }
      })();
      return recoveryPromise;
    };
    const recoverAbortedOnce = () => recoverOnce(
      () => this.markChapterStatusQuietly(
        chapterId,
        resolveAbortRecoveryStatus(),
        buildRecoveryStatusOptions(),
      ),
    );
    const recoverFailureOnce = (error: unknown, stage: string) => recoverOnce(
      () => this.markRecoverableWriterFailure(
        chapterId,
        error,
        stage,
        hasPersistedUsableDraft,
        buildRecoveryStatusOptions(),
      ),
    );

    try {
      await this.markChapterStatus(
        chapterId,
        "generating",
        buildOwnershipStatusOptions(
          requestSignal,
          entryBaseline ? { expectedContentHash: entryBaseline.contentHash } : undefined,
        ),
      );
    } catch (error) {
      // Activation already retired the previous writer, even when the first write fails.
      await recoverAbortedOnce();
      throw error;
    }

    let traceRunId: string | null = null;
    try {
      traceRunId = await this.deps.agentRuntime.createChapterGenRun(novelId, chapterId, assembled.chapter.order);
    } catch {
      traceRunId = null;
    }

    const startMs = Date.now();
    const baselineContentHash = entryBaseline ? entryBaseline.contentHash : hashChapterContent(assembled.chapter.content);
    const baselineHumanEditedAtIso = entryBaseline ? entryBaseline.humanEditedAtIso : undefined;
    let writerResult: Awaited<ReturnType<ChapterWritingGraph["createChapterStream"]>>;
    try {
      writerResult = await this.deps.chapterWritingGraph.createChapterStream({
        novelId,
        novelTitle: assembled.novel.title,
        chapter: assembled.chapter,
        contextPackage: assembled.contextPackage,
        options: {
          ...request,
          expectedContentHash: baselineContentHash,
          ...(baselineHumanEditedAtIso !== undefined ? { expectedHumanEditedAtIso: baselineHumanEditedAtIso } : {}),
          assertExecutionOwnership: () => attempt.assertOwnership(requestSignal),
          runSerializedWrite: (operation) => attempt.runSerializedWrite(operation, { signal: requestSignal }),
          ...(writerAbort.signal ? { signal: writerAbort.signal } : {}),
        },
      });
    } catch (error) {
      if (!requestSignal?.aborted && attempt.isSuperseded()) {
        await recoverAbortedOnce();
        throw isSupersededGenerationError(error) ? error : createSupersededGenerationError();
      }
      if (requestSignal?.aborted) {
        await recoverAbortedOnce();
        throw error;
      }
      await recoverFailureOnce(error, "create");
      throw error;
    }

    if (!requestSignal?.aborted && attempt.isSuperseded()) {
      await writerResult.stream[Symbol.asyncIterator]().return?.().catch(() => undefined);
      await recoverAbortedOnce();
      throw createSupersededGenerationError();
    }
    if (requestSignal?.aborted) {
      await writerResult.stream[Symbol.asyncIterator]().return?.().catch(() => undefined);
      await recoverAbortedOnce();
      throw createAbortedGenerationError();
    }

    const invocationChain = getCurrentInvocationChain();
    return {
      stream: this.guardWriterStream(
        writerResult.stream,
        requestSignal,
        attempt.supersededSignal,
        () => attempt.isSuperseded(),
        recoverAbortedOnce,
        (error) => recoverFailureOnce(error, "stream"),
      ),
      onDone: async (fullContent: string, helpers: StreamDoneHelpers) => runWithCapturedInvocationChain(invocationChain, async () => {
        const effectiveSignal = helpers.signal ?? requestSignal ?? getCurrentRequestAbortSignal?.();
        const retryAbort = linkAbortSignals(effectiveSignal, attempt.supersededSignal);
        const assertExecutionOwnership = () => attempt.assertOwnership(effectiveSignal);
        const runSerializedWrite = <T>(operation: () => Promise<T>) => (
          attempt.runSerializedWrite(operation, { signal: effectiveSignal })
        );
        try {
          await assertExecutionOwnership();
          const runStatusId = traceRunId ?? `chapter-runtime:${chapterId}`;
          this.emitRunStatus(helpers, {
            type: "run_status",
            runId: runStatusId,
            status: "running",
            phase: "finalizing",
            message: "正文已生成，正在整理章节文本并保存草稿。",
          });
          const normalized = await this.resolveWriterResultWithEmptyRetry({
            novelId,
            chapterId,
            request,
            assembled,
            expectedContentHash: baselineContentHash,
            ...(baselineHumanEditedAtIso !== undefined ? { expectedHumanEditedAtIso: baselineHumanEditedAtIso } : {}),
            signal: retryAbort.signal,
            assertExecutionOwnership,
            runSerializedWrite,
            writerDone: () => writerResult.onDone(fullContent, {
              ...(retryAbort.signal ? { signal: retryAbort.signal } : {}),
              assertExecutionOwnership,
              runSerializedWrite,
            }),
            fallbackContent: fullContent,
          });
          if (normalized.finalContent.trim()) {
            hasPersistedUsableDraft = true;
            attempt.recordSavedDraft(hashChapterContent(normalized.finalContent));
          }
          await assertExecutionOwnership();
          const generatedContent = normalized.finalContent;
          this.emitRunStatus(helpers, {
            type: "run_status",
            runId: runStatusId,
            status: "running",
            phase: "finalizing",
            message: "正在完成正文接收检查并同步章节状态。",
          });
          const finalized = await this.finalizeChapterContent({
            novelId,
            chapterId,
            request,
            contextPackage: assembled.contextPackage,
            content: generatedContent,
            lengthControl: normalized?.lengthControl,
            runId: traceRunId,
            startMs,
            deferArtifactBackgroundSync: true,
            assertExecutionOwnership,
            runSerializedWrite,
            onTerminalStatusCommitted: () => {
              attempt.markTerminalStatusCommitted();
              statusSettled = true;
            },
          });
          await assertExecutionOwnership();
          statusSettled = true;
          disposeAttempt();
          this.emitRunStatus(helpers, {
            type: "run_status",
            runId: runStatusId,
            status: "succeeded",
            phase: "completed",
            message: finalized.runtimePackage.audit.hasBlockingIssues
              ? "章节已保存，但检测到待修复问题。"
              : "章节已保存，可继续审校。",
          });

          return {
            fullContent: finalized.finalContent,
            frames: config.includeRuntimePackage
              ? [{ type: "runtime_package", package: finalized.runtimePackage }]
              : [],
          };
        } catch (error) {
          if (attempt.isTerminalStatusCommitted()) {
            disposeAttempt();
            if (effectiveSignal?.aborted) {
              return;
            }
            throw error;
          }
          if (!effectiveSignal?.aborted && attempt.isSuperseded()) {
            await recoverAbortedOnce();
            throw isSupersededGenerationError(error) ? error : createSupersededGenerationError();
          }
          if (effectiveSignal?.aborted) {
            await recoverAbortedOnce();
            return;
          }
          await recoverFailureOnce(error, "finalize");
          throw error;
        } finally {
          retryAbort.dispose();
        }
      }),
    };
  }

  private guardWriterStream(
    stream: AsyncIterable<BaseMessageChunk>,
    requestSignal: AbortSignal | undefined,
    supersededSignal: AbortSignal | undefined,
    isSuperseded: () => boolean,
    recoverAbortedOnce: () => Promise<void>,
    recoverFailureOnce: (error: unknown) => Promise<void>,
  ): AsyncIterable<BaseMessageChunk> {
    return {
      [Symbol.asyncIterator]() {
        const inner = stream[Symbol.asyncIterator]();
        let returning = false;
        let onSuperseded: (() => void) | undefined;
        const supersededPromise = supersededSignal
          ? new Promise<"superseded">((resolve) => {
              if (supersededSignal.aborted) {
                resolve("superseded");
                return;
              }
              onSuperseded = () => resolve("superseded");
              supersededSignal.addEventListener("abort", onSuperseded, { once: true });
            })
          : null;
        const detachSuperseded = () => {
          if (supersededSignal && onSuperseded) {
            supersededSignal.removeEventListener("abort", onSuperseded);
            onSuperseded = undefined;
          }
        };
        const abortSuperseded = async () => {
          detachSuperseded();
          await inner.return?.().catch(() => undefined);
          await recoverAbortedOnce();
          throw createSupersededGenerationError();
        };
        return {
          async next() {
            if (!requestSignal?.aborted && isSuperseded()) {
              return abortSuperseded();
            }
            try {
              const nextPromise = inner.next();
              if (!supersededPromise) {
                const step = await nextPromise;
                if (step.done) {
                  detachSuperseded();
                }
                return step;
              }
              const raced = await Promise.race([
                nextPromise.then((step) => ({ superseded: false as const, step })),
                supersededPromise.then(() => ({ superseded: true as const })),
              ]);
              if (raced.superseded && !requestSignal?.aborted) {
                nextPromise.catch(() => undefined);
                return abortSuperseded();
              }
              const step = raced.superseded ? await nextPromise : raced.step;
              if (step.done) {
                detachSuperseded();
              }
              return step;
            } catch (error) {
              detachSuperseded();
              if (!requestSignal?.aborted && isSuperseded()) {
                await recoverAbortedOnce();
                throw isSupersededGenerationError(error) ? error : createSupersededGenerationError();
              }
              if (returning || requestSignal?.aborted) {
                await recoverAbortedOnce();
              } else {
                await recoverFailureOnce(error);
              }
              throw error;
            }
          },
          async return(value?: unknown) {
            returning = true;
            detachSuperseded();
            try {
              await inner.return?.(value);
            } finally {
              await recoverAbortedOnce();
            }
            return { done: true as const, value };
          },
          async throw(error?: unknown) {
            detachSuperseded();
            try {
              if (typeof inner.throw === "function") {
                return await inner.throw(error);
              }
              await inner.return?.();
              throw error;
            } catch (caught) {
              if (!requestSignal?.aborted && isSuperseded()) {
                await recoverAbortedOnce();
                throw isSupersededGenerationError(caught) ? caught : createSupersededGenerationError();
              }
              if (returning || requestSignal?.aborted) {
                await recoverAbortedOnce();
              } else {
                await recoverFailureOnce(caught);
              }
              throw caught;
            }
          },
        };
      },
    };
  }

  /** A rejected fenced save means the author's newer text is already on disk. */
  isChapterContentVersionConflict(error: unknown): boolean {
    return error instanceof ChapterContentVersionConflictError;
  }

  private async markRecoverableWriterFailure(
    chapterId: string,
    error: unknown,
    stage: string,
    hasPersistedUsableDraft = false,
    statusOptions?: MarkChapterStatusOptions,
  ): Promise<void> {
    if (error instanceof ChapterContentVersionConflictError || hasPersistedUsableDraft) {
      // Either the author's newer text won the race or this run already persisted
      // a usable draft before failing later, so the chapter leaves "generating"
      // for review instead of guiding the author to regenerate from scratch.
      await this.markChapterStatusQuietly(chapterId, "pending_review", statusOptions);
      return;
    }
    console.error("[chapter-runtime] chapter generation failed", {
      chapterId,
      stage,
      errorName: error instanceof Error ? error.name : "UnknownError",
      recovery: "pending_generation",
    });
    await this.markChapterStatusQuietly(chapterId, "pending_generation", statusOptions);
  }

  private async markChapterStatusQuietly(
    chapterId: string,
    chapterStatus: "pending_generation" | "pending_review",
    statusOptions?: MarkChapterStatusOptions,
  ): Promise<void> {
    try {
      await this.markChapterStatus(chapterId, chapterStatus, statusOptions);
    } catch (statusError) {
      if (isExecutionOwnershipError(statusError) || statusError instanceof ChapterContentVersionConflictError) {
        return;
      }
      console.error("[chapter-runtime] failed to save recoverable chapter status", {
        chapterId,
        errorName: statusError instanceof Error ? statusError.name : "UnknownError",
      });
    }
  }

  async prepareRuntimeChapter(
    novelId: string,
    chapterId: string,
    options: ChapterRuntimeRequestInput = {},
    directorRunId?: string,
  ): Promise<PreparedRuntimeChapter> {
    const request = this.deps.validateRequest(options);
    await this.deps.ensureNovelCharacters(novelId, "generate chapter content");
    await this.deps.preparationService.prepare(novelId, chapterId, request, directorRunId);
    const assembled = await this.deps.assembler.assemble(novelId, chapterId, request);
    this.deps.readinessService.assertReady(assembled.contextPackage);
    this.assertStateDrivenReady(assembled.contextPackage, request);
    return {
      request,
      assembled: assembled as AssembledRuntimeChapter,
    };
  }

  async generateDraftFromWriter(input: {
    novelId: string;
    chapterId: string;
    request: ChapterRuntimeRequestInput;
    assembled: AssembledRuntimeChapter;
    expectedContentHash?: string | null;
    expectedHumanEditedAtIso?: string | null;
    signal?: AbortSignal;
    assertExecutionOwnership?: () => Promise<void>;
    runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
    onDraftProgress?: (content: string, state: "writing" | "checking") => void;
  }): Promise<{
    content: string;
    lengthControl?: ChapterRuntimePackage["lengthControl"];
    artifactsAlreadySynced?: boolean;
    backgroundSyncDeferred?: boolean;
  }> {
    return runWithInvocationChain(() => this.generateDraftFromWriterInChain(input));
  }

  private async generateDraftFromWriterInChain(input: {
    novelId: string;
    chapterId: string;
    request: ChapterRuntimeRequestInput;
    assembled: AssembledRuntimeChapter;
    expectedContentHash?: string | null;
    expectedHumanEditedAtIso?: string | null;
    signal?: AbortSignal;
    assertExecutionOwnership?: () => Promise<void>;
    runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
    onDraftProgress?: (content: string, state: "writing" | "checking") => void;
  }): Promise<{
    content: string;
    lengthControl?: ChapterRuntimePackage["lengthControl"];
    artifactsAlreadySynced?: boolean;
    backgroundSyncDeferred?: boolean;
  }> {
    await input.assertExecutionOwnership?.();
    const writerResult = await this.deps.chapterWritingGraph.createChapterStream({
      novelId: input.novelId,
      novelTitle: input.assembled.novel.title,
      chapter: input.assembled.chapter,
      contextPackage: input.assembled.contextPackage,
      onDraftProgress: input.onDraftProgress,
      options: {
        ...input.request,
        deferArtifactBackgroundSync: true,
        ...(input.expectedContentHash !== undefined
          ? { expectedContentHash: input.expectedContentHash }
          : {}),
        ...(input.expectedHumanEditedAtIso !== undefined
          ? { expectedHumanEditedAtIso: input.expectedHumanEditedAtIso }
          : {}),
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.assertExecutionOwnership ? { assertExecutionOwnership: input.assertExecutionOwnership } : {}),
        ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
      },
    });

    let fullContent = "";
    for await (const chunk of writerResult.stream) {
      fullContent += toText(chunk.content);
      input.onDraftProgress?.(fullContent, "writing");
    }
    await input.assertExecutionOwnership?.();
    input.onDraftProgress?.(fullContent, "checking");
    const normalized = await writerResult.onDone(fullContent, {
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.assertExecutionOwnership ? { assertExecutionOwnership: input.assertExecutionOwnership } : {}),
      ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
    });
    const content = assertChapterContentNotEmpty(normalized?.finalContent ?? fullContent, {
      novelId: input.novelId,
      chapterId: input.chapterId,
      chapterOrder: input.assembled.chapter.order,
      source: "chapter_runtime_writer",
    });
    input.onDraftProgress?.(content, "checking");
    return {
      content,
      lengthControl: normalized?.lengthControl,
      artifactsAlreadySynced: Boolean(normalized?.artifactsAlreadySynced),
      backgroundSyncDeferred: Boolean(normalized?.backgroundSyncDeferred),
    };
  }

  finalizeChapterContent(input: Parameters<ChapterContentFinalizationService["finalizeChapterContent"]>[0]): Promise<FinalizeChapterContentResult> {
    return this.deps.contentFinalizationService.finalizeChapterContent(input);
  }

  markChapterStatus(
    chapterId: string,
    chapterStatus: "pending_generation" | "generating" | "pending_review" | "needs_repair",
    options?: MarkChapterStatusOptions,
  ): Promise<void> {
    return this.deps.contentFinalizationService.markChapterStatus(chapterId, chapterStatus, options);
  }

  private assertStateDrivenReady(contextPackage: GenerationContextPackage, request: ChapterRuntimeRequestInput): void {
    if (contextPackage.nextAction === "hold_for_review") {
      const isFullBookAutopilot = request.controlPolicy?.advanceMode === "full_book_autopilot";
      const hasPendingStateProposals = contextPackage.pendingReviewProposalCount > 0;
      const hasOpenAuditIssues = contextPackage.openAuditIssues.length > 0;
      if (isFullBookAutopilot && hasPendingStateProposals && !hasOpenAuditIssues) {
        return;
      }
      const reasons = [
        contextPackage.pendingReviewProposalCount > 0
          ? `${contextPackage.pendingReviewProposalCount} pending state proposal(s)`
          : "",
        ...contextPackage.openAuditIssues.slice(0, 2).map((issue) => issue.description),
      ].filter(Boolean);
      throw new Error(
        `Chapter generation is blocked until review is resolved.${reasons.length > 0 ? ` ${reasons.join(" | ")}` : ""}`,
      );
    }
  }

  private async resolveWriterResultWithEmptyRetry(input: {
    novelId: string;
    chapterId: string;
    request: ChapterRuntimeRequestInput;
    assembled: AssembledRuntimeChapter;
    /** Baseline hash captured before the first attempt; the retry writer must not overwrite newer author text. */
    expectedContentHash?: string | null;
    expectedHumanEditedAtIso?: string | null;
    signal?: AbortSignal;
    assertExecutionOwnership?: () => Promise<void>;
    runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
    writerDone: () => Promise<{
      finalContent: string;
      lengthControl?: ChapterRuntimePackage["lengthControl"];
      artifactsAlreadySynced?: boolean;
      backgroundSyncDeferred?: boolean;
    } | void>;
    fallbackContent: string;
  }): Promise<{
    finalContent: string;
    lengthControl?: ChapterRuntimePackage["lengthControl"];
    artifactsAlreadySynced?: boolean;
    backgroundSyncDeferred?: boolean;
  }> {
    try {
      const normalized = await input.writerDone();
      const finalContent = assertChapterContentNotEmpty(normalized?.finalContent ?? input.fallbackContent, {
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: input.assembled.chapter.order,
        source: "chapter_stream_writer",
        attempt: 1,
        maxEmptyRetries: 1,
      });
      return {
        ...(normalized ?? {}),
        finalContent,
      };
    } catch (error) {
      if (!isChapterEmptyContentError(error) || input.signal?.aborted || getCurrentRequestAbortSignal?.()?.aborted) {
        throw error;
      }
      await input.assertExecutionOwnership?.();
      this.logEmptyChapterContent({
        error,
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: input.assembled.chapter.order,
        request: input.request,
        willRetry: true,
        attempt: 1,
      });
    }

    try {
      await input.assertExecutionOwnership?.();
      const retryDraft = await this.generateDraftFromWriter({
        novelId: input.novelId,
        chapterId: input.chapterId,
        request: input.request,
        assembled: input.assembled,
        ...(input.expectedContentHash !== undefined
          ? { expectedContentHash: input.expectedContentHash }
          : {}),
        ...(input.expectedHumanEditedAtIso !== undefined
          ? { expectedHumanEditedAtIso: input.expectedHumanEditedAtIso }
          : {}),
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.assertExecutionOwnership ? { assertExecutionOwnership: input.assertExecutionOwnership } : {}),
        ...(input.runSerializedWrite ? { runSerializedWrite: input.runSerializedWrite } : {}),
      });
      return {
        finalContent: retryDraft.content,
        lengthControl: retryDraft.lengthControl,
        artifactsAlreadySynced: retryDraft.artifactsAlreadySynced,
        backgroundSyncDeferred: retryDraft.backgroundSyncDeferred,
      };
    } catch (error) {
      if (isChapterEmptyContentError(error)) {
        this.logEmptyChapterContent({
          error,
          novelId: input.novelId,
          chapterId: input.chapterId,
          chapterOrder: input.assembled.chapter.order,
          request: input.request,
          willRetry: false,
          attempt: 2,
        });
      }
      throw error;
    }
  }

  private logEmptyChapterContent(input: {
    error: ChapterEmptyContentError;
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    request: ChapterRuntimeRequestInput;
    willRetry: boolean;
    attempt: number;
  }): void {
    console.warn("[chapter-runtime] empty chapter content", {
      novelId: input.novelId,
      chapterId: input.chapterId,
      chapterOrder: input.chapterOrder,
      provider: input.request.provider,
      model: input.request.model,
      willRetry: input.willRetry,
      attempt: input.attempt,
      contentLength: input.error.details.trimmedLength,
      rawContentLength: input.error.details.rawLength,
      source: input.error.details.source,
    });
  }

  private emitRunStatus(
    helpers: StreamDoneHelpers | undefined,
    payload: Extract<WritableSSEFrame, { type: "run_status" }>,
  ): void {
    helpers?.writeFrame(payload);
  }
}
