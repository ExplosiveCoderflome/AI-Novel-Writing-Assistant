type ErrorWithDisplay = Error & {
  display?: { uiMessage?: unknown };
  details?: unknown;
};

function readUiMessage(value: unknown): unknown {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}

/** Keep the director HTTP adapter independent from the global middleware layer. */
export function publicErrorMessage(error: unknown, fallback: string, key: string) {
  if (!(error instanceof Error)) return { error: fallback, uiMessage: { key } };
  const typed = error as ErrorWithDisplay;
  const uiMessage = readUiMessage(typed.display?.uiMessage)
    ?? (typed.details && typeof typed.details === "object" && !Array.isArray(typed.details)
      ? readUiMessage((typed.details as { uiMessage?: unknown }).uiMessage)
      : undefined);
  return { error: error.message, ...(uiMessage ? { uiMessage } : {}) };
}
