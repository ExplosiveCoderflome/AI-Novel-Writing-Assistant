import type { UiMessage } from "@ai-novel/shared/types/api";
import { localizeMessage, createUiMessageError } from "../../../i18n/index.ts";
import type messages from "../../../i18n/locales/zh-CN/features/writingFormula/presentation.ts";

type FeedbackKey = keyof typeof messages.feedback;
export type WritingFormulaFeedback = string | UiMessage;

export function writingFeedback(key: FeedbackKey, params?: UiMessage["params"]): UiMessage {
  return { key: `writingFormula:presentation.feedback.${key}`, ...(params ? { params } : {}) };
}

export function presentWritingFeedback(message: WritingFormulaFeedback): string {
  return typeof message === "string" ? message : localizeMessage(message);
}

export function writingFeedbackError(key: FeedbackKey): Error {
  return createUiMessageError(writingFeedback(key));
}
