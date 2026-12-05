import type { UiMessage } from "@ai-novel/shared/types/api";
import { localizeMessage, presentErrorMessage, createUiMessageError } from "../../../i18n/index.ts";

type FeedbackKey = "selectPromptToPreview" | "selectNovelToApply" | "selectPromptToSave" | "selectPromptToReset" | "selectPromptToUpdate" | "saveFailed";
export type PromptFeedback = Error | UiMessage;

export function promptFeedback(key: FeedbackKey): UiMessage {
  return { key: `promptWorkbench:presentation.feedback.${key}` };
}

export function presentPromptFeedback(feedback: PromptFeedback): string {
  if (!(feedback instanceof Error)) return localizeMessage(feedback);
  return presentErrorMessage(feedback);
}

export function promptUiError(key: FeedbackKey): Error {
  return createUiMessageError(promptFeedback(key));
}
