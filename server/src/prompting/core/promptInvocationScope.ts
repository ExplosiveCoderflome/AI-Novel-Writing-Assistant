import {
  capturePromptInvocationScope,
  resumePromptInvocationScope,
  runWithInvocationChain,
  runWithTransportInvocationCapture,
  type PromptInvocationScope,
} from "../../llm/compatibility";

/** Start (or reuse) a chapter/prompt chain and isolate this prompt's transport identity. */
export function runWithPromptInvocationScope<T>(run: () => T): T {
  return runWithInvocationChain(() => runWithTransportInvocationCapture(run));
}

export function captureCurrentPromptInvocationScope(): PromptInvocationScope {
  return capturePromptInvocationScope();
}

export function resumeCurrentPromptInvocationScope<T>(scope: PromptInvocationScope, run: () => T): T {
  return resumePromptInvocationScope(scope, run);
}

/**
 * Stream consumption happens after the prompt runner returns, so lazy route fallback
 * must re-enter the captured chain and transport slot on each iterator step.
 */
export function iteratePromptInvocationScope<T>(
  scope: PromptInvocationScope,
  stream: AsyncIterable<T>,
): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      const iterator = resumeCurrentPromptInvocationScope(scope, () => stream[Symbol.asyncIterator]());
      return {
        next: () => resumeCurrentPromptInvocationScope(scope, () => iterator.next()),
        return: (value?: unknown) => resumeCurrentPromptInvocationScope(scope, () => (
          typeof iterator.return === "function"
            ? iterator.return(value)
            : Promise.resolve({ done: true as const, value })
        )),
        throw: (error?: unknown) => resumeCurrentPromptInvocationScope(scope, () => {
          if (typeof iterator.throw === "function") {
            return iterator.throw(error);
          }
          return Promise.reject(error);
        }),
      };
    },
  };
}
