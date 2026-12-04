import type { UiMessage } from "@ai-novel/shared/types/api";

/** Store display metadata separately from author text and raw diagnostics. */
export function saveRenameUiMessage(uiMessage?: UiMessage): string | null {
  return uiMessage ? JSON.stringify(uiMessage) : null;
}

function asUiMessage(value: unknown): UiMessage | undefined {
  if (!value || typeof value !== "object" || !("key" in value) || typeof value.key !== "string") return undefined;
  return value as UiMessage;
}

/** Historical and malformed metadata fall back to the original saved text. */
export function readRenameUiMessage(value: string | null): UiMessage | undefined {
  if (!value) return undefined;
  try {
    return asUiMessage(JSON.parse(value));
  } catch { return undefined; }
}

export function readRenameWarningMessages(value: string | null): Array<UiMessage | undefined> | undefined {
  if (!value) return undefined;
  try {
    const messages: unknown = JSON.parse(value);
    return Array.isArray(messages) ? messages.map(asUiMessage) : undefined;
  } catch { return undefined; }
}
