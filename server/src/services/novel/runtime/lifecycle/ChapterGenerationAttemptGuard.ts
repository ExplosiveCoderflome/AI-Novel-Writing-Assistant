export const CHAPTER_STREAM_SUPERSEDED_CODE = "CHAPTER_STREAM_SUPERSEDED";

export function createSupersededGenerationError(
  message = "当前章节已启动新的生成任务，本次生成结果已放弃保存。",
): Error & { code: string } {
  const error = new Error(message) as Error & { code: string };
  error.code = CHAPTER_STREAM_SUPERSEDED_CODE;
  return error;
}

export function createAbortedGenerationError(message = "章节生成已取消。"): Error {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

export function isSupersededGenerationError(error: unknown): error is Error & { code: string } {
  return error instanceof Error
    && (error as { code?: unknown }).code === CHAPTER_STREAM_SUPERSEDED_CODE;
}

export function isExecutionOwnershipError(error: unknown): boolean {
  return error instanceof Error
    && (error.name === "AbortError" || isSupersededGenerationError(error));
}

interface ChapterAttemptState {
  highestActivatedSeq: number;
  activeSeq: number | null;
  lastDraft?: { sequence: number; hash: string };
  activeAbortController: AbortController | null;
  pendingSeqs: Set<number>;
  writeTail: Promise<void>;
  writeQueueDepth: number;
}

export interface SerializedWriteOptions {
  signal?: AbortSignal;
  requireActiveOwnership?: boolean;
}

export interface ChapterGenerationAttemptHandle {
  readonly chapterId: string;
  readonly sequence: number;
  readonly supersededSignal: AbortSignal;
  activate(signal?: AbortSignal): void;
  recordSavedDraft(hash: string): void;
  matchesEarlierDraft(hash: string): boolean;
  isCurrent(): boolean;
  isSuperseded(): boolean;
  assertOwnership(signal?: AbortSignal): Promise<void>;
  assertOwnershipSync(signal?: AbortSignal): void;
  runSerializedWrite<T>(
    operation: () => Promise<T>,
    options?: SerializedWriteOptions,
  ): Promise<T>;
  markTerminalStatusCommitted(): void;
  isTerminalStatusCommitted(): boolean;
  dispose(): void;
}

/**
 * In-process per-chapter generation attempt coordinator.
 *
 * Scope boundary:
 * - Assigns strictly monotonic sequence numbers upon request entry so async
 *   preparation order can never allow an older request to preempt a newer one.
 * - Serializes critical lifecycle/content writes per chapter within the server
 *   process so an already-issued stale write always completes before a newer
 *   attempt writes its own status/prose.
 * - Cross-process / concurrent author-edit protection relies on database
 *   conditional updates (`updatedAt`, content hash, and `chapterStatus`) in
 *   `ChapterLifecycleService`.
 */
export class ChapterGenerationAttemptGuard {
  private globalSequence = 0;
  private readonly statesByChapterId = new Map<string, ChapterAttemptState>();

  register(chapterId: string): ChapterGenerationAttemptHandle {
    const state = this.getOrCreateState(chapterId);
    const sequence = ++this.globalSequence;
    state.pendingSeqs.add(sequence);

    let activated = false;
    let disposed = false;
    let terminalStatusCommitted = false;
    const supersededController = new AbortController();

    const isSuperseded = (): boolean => {
      if (disposed) {
        return true;
      }
      if (state.highestActivatedSeq > sequence) {
        return true;
      }
      if (activated && state.activeSeq !== sequence) {
        return true;
      }
      return false;
    };

    const isCurrent = (): boolean => (
      !disposed
      && activated
      && state.activeSeq === sequence
      && state.highestActivatedSeq === sequence
    );

    const assertOwnershipSync = (signal?: AbortSignal): void => {
      if (signal?.aborted) {
        throw createAbortedGenerationError();
      }
      if (!isCurrent()) {
        throw createSupersededGenerationError();
      }
    };

    const assertOwnership = async (signal?: AbortSignal): Promise<void> => {
      assertOwnershipSync(signal);
    };

    const dispose = (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      if (state.activeSeq === sequence) {
        state.activeSeq = null;
        state.activeAbortController = null;
      }
      state.pendingSeqs.delete(sequence);
      this.cleanupIfIdle(chapterId, state);
    };

    const activate = (signal?: AbortSignal): void => {
      if (signal?.aborted) {
        dispose();
        throw createAbortedGenerationError("章节生成在开始前已取消。");
      }
      if (disposed || sequence < state.highestActivatedSeq) {
        dispose();
        throw createSupersededGenerationError();
      }
      const previousController = state.activeAbortController;
      activated = true;
      state.highestActivatedSeq = sequence;
      state.activeSeq = sequence;
      state.activeAbortController = supersededController;
      if (previousController && previousController !== supersededController && !previousController.signal.aborted) {
        previousController.abort(createSupersededGenerationError());
      }
    };

    const runSerializedWrite = async <T>(
      operation: () => Promise<T>,
      options?: SerializedWriteOptions,
    ): Promise<T> => {
      const requireActiveOwnership = options?.requireActiveOwnership ?? true;
      const prevTail = state.writeTail;
      let releaseLock!: () => void;
      const nextLock = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      state.writeTail = nextLock;
      state.writeQueueDepth += 1;
      try {
        await prevTail;
        if (requireActiveOwnership) {
          assertOwnershipSync(options?.signal);
        } else if (options?.signal?.aborted) {
          throw createAbortedGenerationError();
        }
        return await operation();
      } finally {
        state.writeQueueDepth -= 1;
        releaseLock();
        this.cleanupIfIdle(chapterId, state);
      }
    };

    return {
      chapterId,
      sequence,
      supersededSignal: supersededController.signal,
      activate,
      recordSavedDraft(hash) {
        if (isCurrent()) state.lastDraft = { sequence, hash };
      },
      matchesEarlierDraft(hash) {
        return state.lastDraft?.hash === hash && state.lastDraft.sequence < sequence;
      },
      isCurrent,
      isSuperseded,
      assertOwnership,
      assertOwnershipSync,
      runSerializedWrite,
      markTerminalStatusCommitted: () => {
        terminalStatusCommitted = true;
      },
      isTerminalStatusCommitted: () => terminalStatusCommitted,
      dispose,
    };
  }

  getTrackedChapterCount(): number {
    return this.statesByChapterId.size;
  }

  hasTrackedChapter(chapterId: string): boolean {
    return this.statesByChapterId.has(chapterId);
  }

  private getOrCreateState(chapterId: string): ChapterAttemptState {
    let existing = this.statesByChapterId.get(chapterId);
    if (!existing) {
      existing = {
        highestActivatedSeq: 0,
        activeSeq: null,
        activeAbortController: null,
        pendingSeqs: new Set<number>(),
        writeTail: Promise.resolve(),
        writeQueueDepth: 0,
      };
      this.statesByChapterId.set(chapterId, existing);
    }
    return existing;
  }

  private cleanupIfIdle(chapterId: string, state: ChapterAttemptState): void {
    if (
      state.pendingSeqs.size === 0
      && state.activeSeq === null
      && state.writeQueueDepth === 0
      && this.statesByChapterId.get(chapterId) === state
    ) {
      this.statesByChapterId.delete(chapterId);
    }
  }
}

export const chapterGenerationAttemptGuard = new ChapterGenerationAttemptGuard();
