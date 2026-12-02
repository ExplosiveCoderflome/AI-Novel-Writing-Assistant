import type { ApiResponse, UiMessage } from "@ai-novel/shared/types/api";
import { localizeMessage, presentErrorMessage } from "./messages.ts";

export type UiFeedback = string | UiMessage | Error | UiFeedback[];

export function createUiFeedback(key: string, fallback: string, params?: UiMessage["params"]): UiMessage {
  return { key, fallback, ...(params ? { params } : {}) };
}

export function feedbackFromResponse(
  response: Pick<ApiResponse<unknown>, "message" | "uiMessage">,
  fallback: UiMessage,
): UiFeedback {
  return response.uiMessage
    ? { ...response.uiMessage, fallback: response.message ?? response.uiMessage.fallback ?? fallback.fallback }
    : response.message ?? fallback;
}

export function presentUiFeedback(value: UiFeedback): string {
  if (Array.isArray(value)) return value.map(presentUiFeedback).join("");
  if (typeof value === "string") return value;
  if (value instanceof Error) return presentErrorMessage(value);
  return localizeMessage(value);
}
