import { AsyncLocalStorage } from "node:async_hooks";

export const DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS = 90_000;
export const DEFAULT_LLM_REQUEST_TIMEOUT_MS = 180_000;
export const DEFAULT_TRANSPORT_HEADERS_BODY_TIMEOUT_MS = 300_000;

export function shouldDisableDefaultTransportTimeouts(
  enforcedSilentTimeoutMs: number | null | undefined,
): boolean {
  return typeof enforcedSilentTimeoutMs === "number"
    && Number.isFinite(enforcedSilentTimeoutMs)
    && enforcedSilentTimeoutMs > DEFAULT_TRANSPORT_HEADERS_BODY_TIMEOUT_MS;
}

function readPositiveEnvMs(envKey: string, fallback: number): number {
  const raw = process.env[envKey];
  if (!raw?.trim()) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function normalizePositiveMs(value: number | undefined, defaultMs: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : defaultMs;
}

export function resolveDefaultLlmRequestTimeoutMs(explicitTimeoutMs?: number, fallbackMs = DEFAULT_LLM_REQUEST_TIMEOUT_MS): number {
  if (typeof explicitTimeoutMs === "number" && Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0) {
    return Math.floor(explicitTimeoutMs);
  }
  return readPositiveEnvMs("LLM_DEFAULT_TIMEOUT_MS", normalizePositiveMs(fallbackMs, DEFAULT_LLM_REQUEST_TIMEOUT_MS));
}

export function resolveDefaultStreamIdleTimeoutMs(explicitTimeoutMs?: number, fallbackMs = DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS): number {
  if (typeof explicitTimeoutMs === "number" && Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0) {
    return Math.floor(explicitTimeoutMs);
  }
  return readPositiveEnvMs("LLM_STREAM_IDLE_TIMEOUT_MS", normalizePositiveMs(fallbackMs, DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS));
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
  // Keep typed cancellation, takeover and timeout reasons intact.
  if (reason instanceof Error && reason.name !== "Error") {
    return reason;
  }
  const message = typeof reason === "string" && reason.trim()
    ? reason.trim()
    : "Request aborted.";
  const error = new Error(reason instanceof Error ? reason.message : message, { cause: reason });
  error.name = "AbortError";
  return error;
}

interface QueueClock {
  readonly maxSilentWaitMs: number | null;
  pause(): void;
  resume(): void;
}

// A guard can wrap another guarded client. Pause every enclosing budget on
// this async chain, never unrelated calls sharing the same provider.
const activeClocks = new AsyncLocalStorage<readonly QueueClock[]>();

export function getActiveEnforcedSilentTimeoutMs(): number | null {
  const clocks = activeClocks.getStore();
  if (!clocks || clocks.length === 0) {
    return null;
  }
  let effective: number | null = null;
  for (const clock of clocks) {
    if (clock.maxSilentWaitMs === null) {
      continue;
    }
    effective = effective === null
      ? clock.maxSilentWaitMs
      : Math.min(effective, clock.maxSilentWaitMs);
  }
  return effective;
}

export async function runWhileQueued<T>(operation: () => Promise<T>): Promise<T> {
  const clocks = activeClocks.getStore();
  if (!clocks) return operation();
  for (const clock of clocks) clock.pause();
  try {
    return await operation();
  } finally {
    for (const clock of clocks) clock.resume();
  }
}

export interface StreamTimeoutController {
  signal: AbortSignal | undefined;
  touchActivity: () => void;
  dispose: () => void;
  raceWithTimeout: <T>(promise: Promise<T>) => Promise<T>;
  runWithQueuePause: <T>(operation: () => Promise<T>) => Promise<T>;
}

interface TimeoutOptions {
  label?: string;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
}

export function createStreamTimeoutController(input: TimeoutOptions): StreamTimeoutController {
  const timeoutMs = typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
    ? Math.floor(input.timeoutMs)
    : null;
  const idleTimeoutMs = typeof input.idleTimeoutMs === "number" && Number.isFinite(input.idleTimeoutMs) && input.idleTimeoutMs > 0
    ? Math.floor(input.idleTimeoutMs)
    : null;

  if (!timeoutMs && !idleTimeoutMs && !input.signal) {
    return {
      signal: undefined,
      runWithQueuePause: (operation) => operation(),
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
  let pauseDepth = 0;
  let remainingMs = timeoutMs;
  let armedAt = 0;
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
    if (!idleTimeoutMs || pauseDepth || finished || terminalError) {
      return;
    }
    if (idleTimeoutHandle) {
      clearTimeout(idleTimeoutHandle);
    }
    idleTimeoutHandle = setTimeout(() => {
      fail(createTimeoutError(idleTimeoutMs, input.label, "idle"));
    }, idleTimeoutMs);
  };

  const clearTimers = () => {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
    if (idleTimeoutHandle) {
      clearTimeout(idleTimeoutHandle);
      idleTimeoutHandle = null;
    }
  };

  const dispose = () => {
    if (finished) return;
    finished = true;
    clearTimers();
    if (removeAbortListener) {
      removeAbortListener();
      removeAbortListener = null;
    }
  };

  const armTimers = () => {
    if (timeoutMs && remainingMs !== null) {
      armedAt = Date.now();
      timeoutHandle = setTimeout(() => fail(createTimeoutError(timeoutMs, input.label)), remainingMs);
    }
    armIdleTimer();
  };

  const maxSilentWaitMs = timeoutMs !== null && idleTimeoutMs !== null
    ? Math.min(timeoutMs, idleTimeoutMs)
    : (idleTimeoutMs ?? timeoutMs);

  const clock: QueueClock = {
    maxSilentWaitMs,
    pause() {
      if (finished) return;
      pauseDepth++;
      if (pauseDepth > 1) return;
      clearTimers();
      if (remainingMs !== null) {
        remainingMs = Math.max(0, remainingMs - Math.max(0, Date.now() - armedAt));
      }
      // The upstream abort listener stays live through the entire wait.
    },
    resume() {
      if (finished) return;
      pauseDepth--;
      if (pauseDepth === 0) armTimers();
    },
  };
  armTimers();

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
    touchActivity: armIdleTimer,
    runWithQueuePause: (operation) => activeClocks.run([...(activeClocks.getStore() ?? []), clock], operation),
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

export async function runWithEnforcedTimeout<T>(input: TimeoutOptions & {
  run: (signal?: AbortSignal, touchActivity?: () => void) => Promise<T>;
}): Promise<T> {
  const guard = createStreamTimeoutController(input);
  try {
    guard.signal?.throwIfAborted();
    return await guard.raceWithTimeout(guard.runWithQueuePause(() => input.run(guard.signal, guard.touchActivity)));
  } finally {
    guard.dispose();
  }
}
