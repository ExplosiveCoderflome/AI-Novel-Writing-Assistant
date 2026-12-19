import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ApiResponse, UiMessage } from "@ai-novel/shared/types/api";
import type { resources } from "./resources.ts";
import { feedbackFromResponse, presentUiFeedback, type UiFeedback } from "./feedback.ts";

type FeedbackKey = keyof (typeof resources)["zh-CN"]["authorFeedback"];

export function authorFeedback(key: FeedbackKey, params?: UiMessage["params"]): UiMessage {
  return { key: "authorFeedback:" + key, ...(params ? { params } : {}) };
}

export function authorText(key: FeedbackKey, params?: UiMessage["params"]): string {
  return presentUiFeedback(authorFeedback(key, params));
}

// Older endpoints return a fixed success sentence in one language. The action
// already supplies a localized equivalent, including counts from the response.
export function actionFeedback(response: Pick<ApiResponse<unknown>, "uiMessage" | "message">, action: UiMessage): UiFeedback {
  return response.uiMessage ? feedbackFromResponse(response, action) : action;
}

// Keep the descriptor or original error alive while the author switches languages.
export function useFeedbackState() {
  useTranslation("authorFeedback");
  const [feedback, setFeedback] = useState<UiFeedback>("");
  return [presentUiFeedback(feedback), setFeedback] as const;
}
