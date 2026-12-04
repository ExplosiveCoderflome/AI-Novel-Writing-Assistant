import type { UiMessage } from "@ai-novel/shared/types/api";

/** Keep diagnostic text intact; resolve its display message when the UI renders. */
export function demoModelError(fallback: string, key: string): Error & {uiMessage: UiMessage} {
  return Object.assign(new Error(fallback), {uiMessage: {key: `demo:${key}`, fallback}});
}
