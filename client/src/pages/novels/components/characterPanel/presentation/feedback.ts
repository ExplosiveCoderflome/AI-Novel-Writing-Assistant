import type { UiMessage } from "@ai-novel/shared/types/api";
import { createUiFeedback } from "@/i18n";

export { feedbackFromResponse, presentUiFeedback as presentCharacterFeedback } from "@/i18n";
export type { UiFeedback as CharacterFeedback } from "@/i18n";

export function characterFeedback(
  namespace: string,
  key: string,
  fallback: string,
  params?: UiMessage["params"],
): UiMessage {
  return createUiFeedback(namespace + ":presentation." + key, fallback, params);
}
