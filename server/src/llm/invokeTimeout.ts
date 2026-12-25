export const DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS = 90_000;
export const DEFAULT_LLM_REQUEST_TIMEOUT_MS = 180_000;

function readPositiveEnvMs(envKey: string, fallback: number): number {
  const raw = process.env[envKey];
  if (!raw?.trim()) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function resolveDefaultLlmRequestTimeoutMs(explicitTimeoutMs?: number): number {
  if (typeof explicitTimeoutMs === "number" && Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0) {
    return Math.floor(explicitTimeoutMs);
  }
  return readPositiveEnvMs("LLM_DEFAULT_TIMEOUT_MS", DEFAULT_LLM_REQUEST_TIMEOUT_MS);
}

export function resolveDefaultStreamIdleTimeoutMs(explicitTimeoutMs?: number): number {
  const defaultIdleMs = readPositiveEnvMs("LLM_STREAM_IDLE_TIMEOUT_MS", DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS);
  if (typeof explicitTimeoutMs === "number" && Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0) {
    return Math.floor(explicitTimeoutMs);
  }
  return defaultIdleMs;
}

function createTimeoutError(timeoutMs: number, label?: string, kind: "total" | "idle" = "total"): Error {
  const detail = kind === "idle"
    ? `Request stalled with no response for ${timeoutMs}ms.`
    : `Request timed out after ${timeoutMs}ms.`;
  const error = new Error(label?.trim() ? `[${label}] ${detail}` : detail);
  error.name = "TimeoutError";
  return error;
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  const message = typeof reason === "string" && reason.trim()
    ? reason.trim()
    : "Request aborted.";
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

export interface StreamTimeoutController {
  signal: AbortSignal | undefined;
  touchActivity: () => void;
  dispose: () => void;
  raceWithTimeout: <T>(promise: Promise<T>) => Promise<T>;
}

export function createStreamTimeoutController(input: {
  label?: string;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
}): StreamTimeoutController {
  const timeoutMs = typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
    ? Math.floor(input.timeoutMs)
    : null;
  const idleTimeoutMs = typeof input.idleTimeoutMs === "number" && Number.isFinite(input.idleTimeoutMs) && input.idleTimeoutMs > 0
    ? Math.floor(input.idleTimeoutMs)
    : null;

  if (!timeoutMs && !idleTimeoutMs && !input.signal) {
    return {
      signal: undefined,
      touchActivity: () => undefined,
      dispose: () => undefined,
      raceWithTimeout: <T>(promise: Promise<T>) => promise,
    };
  }

  const controller = new AbortController();
  const upstreamSignal = input.signal;
  let timeoutHandle: NodeJS.Timeout | null = null;
  let idleTimeoutHandle: NodeJS.Timeout | null = null;
  let removeAbortListener: (() => void) | null = null;
  let terminalError: Error | null = null;
  let finished = false;
  let rejectTerminal!: (error: Error) => void;

  const terminalPromise = new Promise<never>((_resolve, reject) => {
    rejectTerminal = reject;
  });
  // Prevent unhandled rejection when timeout fires between awaits.
  terminalPromise.catch(() => undefined);

  const fail = (error: Error) => {
    if (finished || terminalError) {
      return;
    }
    terminalError = error;
    controller.abort(error);
    rejectTerminal(error);
    dispose();
  };

  const armIdleTimer = () => {
    if (!idleTimeoutMs || finished || terminalError) {
      return;
    }
    if (idleTimeoutHandle) {
      clearTimeout(idleTimeoutHandle);
    }
    idleTimeoutHandle = setTimeout(() => {
      fail(createTimeoutError(idleTimeoutMs, input.label, "idle"));
    }, idleTimeoutMs);
  };

  const dispose = () => {
    if (finished) {
      return;
    }
    finished = true;
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
    if (idleTimeoutHandle) {
      clearTimeout(idleTimeoutHandle);
      idleTimeoutHandle = null;
    }
    if (removeAbortListener) {
      removeAbortListener();
      removeAbortListener = null;
    }
  };

  if (timeoutMs) {
    timeoutHandle = setTimeout(() => {
      fail(createTimeoutError(timeoutMs, input.label, "total"));
    }, timeoutMs);
  }

  if (idleTimeoutMs) {
    armIdleTimer();
  }

  if (upstreamSignal) {
    const onAbort = () => {
      fail(createAbortError(upstreamSignal.reason));
    };
    if (upstreamSignal.aborted) {
      onAbort();
    } else {
      upstreamSignal.addEventListener("abort", onAbort, { once: true });
      removeAbortListener = () => {
        upstreamSignal.removeEventListener("abort", onAbort);
      };
    }
  }

  return {
    signal: controller.signal,
    touchActivity: () => {
      armIdleTimer();
    },
    dispose,
    raceWithTimeout: <T>(promise: Promise<T>): Promise<T> => {
      if (terminalError) {
        promise.catch(() => undefined);
        return Promise.reject(terminalError);
      }
      const raced = Promise.race([promise, terminalPromise]);
      // When timeout/abort wins, the underlying work may stay pending forever
      // (e.g. stalled iterator.next). Attach a quiet handler so later settlement
      // cannot become an unhandledRejection after the consumer already moved on.
      void raced.catch(() => {
        promise.catch(() => undefined);
      });
      return raced;
    },
  };
}

export async function runWithEnforcedTimeout<T>(input: {
  label?: string;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  run: (signal?: AbortSignal, touchActivity?: () => void) => Promise<T>;
}): Promise<T> {
  const timeoutMs = typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
    ? Math.floor(input.timeoutMs)
    : null;
  const idleTimeoutMs = typeof input.idleTimeoutMs === "number" && Number.isFinite(input.idleTimeoutMs) && input.idleTimeoutMs > 0
    ? Math.floor(input.idleTimeoutMs)
    : null;

  if (!timeoutMs && !idleTimeoutMs && !input.signal) {
    return input.run(undefined, () => undefined);
  }

  const controller = new AbortController();
  const upstreamSignal = input.signal;
  let timedOutKind: "total" | "idle" | null = null;
  let timeoutHandle: NodeJS.Timeout | null = null;
  let idleTimeoutHandle: NodeJS.Timeout | null = null;
  let removeAbortListener: (() => void) | null = null;
  let rejectIdleTimeout: ((error: Error) => void) | null = null;
  let finished = false;

  const armIdleTimer = () => {
    if (!idleTimeoutMs || finished) {
      return;
    }
    if (idleTimeoutHandle) {
      clearTimeout(idleTimeoutHandle);
    }
    idleTimeoutHandle = setTimeout(() => {
      if (finished) {
        return;
      }
      timedOutKind = "idle";
      const timeoutError = createTimeoutError(idleTimeoutMs, input.label, "idle");
      controller.abort(timeoutError);
      rejectIdleTimeout?.(timeoutError);
    }, idleTimeoutMs);
  };

  const touchActivity = () => {
    armIdleTimer();
  };

  const raceCandidates: Array<Promise<T>> = [];

  if (timeoutMs) {
    raceCandidates.push(new Promise<T>((_resolve, reject) => {
      timeoutHandle = setTimeout(() => {
        if (finished) {
          return;
        }
        timedOutKind = "total";
        const timeoutError = createTimeoutError(timeoutMs, input.label, "total");
        controller.abort(timeoutError);
        reject(timeoutError);
      }, timeoutMs);
    }));
  }

  if (idleTimeoutMs) {
    raceCandidates.push(new Promise<T>((_resolve, reject) => {
      rejectIdleTimeout = reject;
      armIdleTimer();
    }));
  }

  if (upstreamSignal) {
    raceCandidates.push(new Promise<T>((_resolve, reject) => {
      const onAbort = () => {
        controller.abort(upstreamSignal.reason);
        reject(createAbortError(upstreamSignal.reason));
      };

      if (upstreamSignal.aborted) {
        onAbort();
        return;
      }

      upstreamSignal.addEventListener("abort", onAbort, { once: true });
      removeAbortListener = () => {
        upstreamSignal.removeEventListener("abort", onAbort);
      };
    }));
  }

  const workPromise = input.run(controller.signal, touchActivity);
  raceCandidates.unshift(workPromise);

  try {
    return await Promise.race(raceCandidates);
  } catch (error) {
    if (timedOutKind === "idle") {
      throw createTimeoutError(idleTimeoutMs ?? 0, input.label, "idle");
    }
    if (timedOutKind === "total") {
      throw createTimeoutError(timeoutMs ?? 0, input.label, "total");
    }
    if (upstreamSignal?.aborted) {
      throw createAbortError(upstreamSignal.reason);
    }
    throw error;
  } finally {
    finished = true;
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    if (idleTimeoutHandle) {
      clearTimeout(idleTimeoutHandle);
    }
    const cleanupAbortListener = removeAbortListener as (() => void) | null;
    if (cleanupAbortListener) {
      cleanupAbortListener();
    }
  }
}
