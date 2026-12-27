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
