import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { LlmLiveSessionSnapshot } from "@ai-novel/shared/types/llmLive";
import { localizeMessage } from "@/i18n";
import { useLlmLiveFeed } from "@/hooks/useLlmLiveFeed";

export function isLiveSessionActive(phase: string): boolean {
  return !["completed", "failed", "cancelled"].includes(phase);
}

/**
 * Returns only the human-readable prompt/task name for the top bar,
 * stripping internal prompt IDs and version keys like `· novel.chapter.acceptance@v1`.
 */
export function formatCleanLiveTaskName(session: LlmLiveSessionSnapshot): string {
  const uiMsg = session.context.labelUiMessage;
  if (uiMsg?.key && /(?:_live|_liveRetry)$/.test(uiMsg.key)) {
    const baseKey = uiMsg.key.replace(/(?:_live|_liveRetry)$/, "");
    const resolved = localizeMessage({ key: baseKey }, "");
    if (resolved && resolved !== baseKey) {
      return resolved.trim();
    }
  }

  const raw = localizeMessage(uiMsg, session.context.label).trim();
  // Strip ` · prompt.id@v1` / ` (prompt.id@v1)` / ` · 校验重试 N` suffixes while keeping human name
  const cleaned = raw
    .replace(/\s*[·•-]\s*[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_-]+)+(?:@v?\d+(?:\.\d+)*)?(?:#[a-zA-Z0-9_-]+)?(?:\s*[·•]\s*(?:校验重试\s*\d+|Validation retries:\s*\d+))?/g, "")
    .replace(/\s*[（(][a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_-]+)+(?:@v?\d+(?:\.\d+)*)?[)）]/g, "")
    .trim();

  return cleaned || raw;
}

const LOW_SIGNAL_JSON_KEYS = new Set([
  "id",
  "key",
  "kind",
  "type",
  "status",
  "severity",
  "category",
  "chapterid",
  "novelid",
  "proposalid",
  "passed",
  "score",
  "verdict",
  "action",
  "recommendedaction",
  "code",
]);

/**
 * Extracts the latest human-readable streaming line for the single-line navbar ticker.
 * When a model streams structured JSON (e.g., review/acceptance payloads), peels away JSON
 * punctuation and low-signal enum keys so the author sees readable prose/summary text.
 */
export function extractReadableLiveSnippet(preview: string | null | undefined, fallback: string): string {
  if (!preview || !preview.trim()) {
    return fallback;
  }

  const lines = preview
    .slice(-1200)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let weakCandidate: string | null = null;

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    // Skip markdown fences and pure JSON structural lines
    if (/^(?:```[\w-]*|[{}\[\],]+|"[a-zA-Z0-9_]+":\s*[{}\[\]]+,?)$/.test(line)) {
      continue;
    }

    // Match `"someKey": "some value...` (complete or still-streaming partial JSON string)
    const kvMatch = line.match(/^"([^"]+)"\s*:\s*"(.*?)(?:",?$|$)/);
    if (kvMatch) {
      const rawKey = kvMatch[1].trim().toLowerCase();
      const cleanedVal = kvMatch[2]
        .replace(/\\n/g, " ")
        .replace(/\\"/g, "\"")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleanedVal) continue;
      if (!LOW_SIGNAL_JSON_KEYS.has(rawKey)) {
        return cleanedVal;
      }
      if (!weakCandidate) {
        weakCandidate = cleanedVal;
      }
      continue;
    }

    // Match `"someKey": true/123` (skip non-textual scalar metadata)
    if (/^"[^"]+"\s*:\s*(?:true|false|null|-?\d+(?:\.\d+)?),?$/.test(line)) {
      continue;
    }

    // Plain prose or string array item `"..."`
    const cleanedLine = line
      .replace(/^"+/, "")
      .replace(/",?$/, "")
      .replace(/\\n/g, " ")
      .replace(/\\"/g, "\"")
      .replace(/\s+/g, " ")
      .trim();

    if (cleanedLine.length >= 2) {
      return cleanedLine;
    }
  }

  return weakCandidate || fallback;
}

export interface SharedLiveExecutionValue {
  feed: ReturnType<typeof useLlmLiveFeed>;
  open: boolean;
  setOpen: (nextOpen: boolean) => void;
  activeSessions: LlmLiveSessionSnapshot[];
  latestActiveSession: LlmLiveSessionSnapshot | null;
}

const SharedLiveExecutionContext = createContext<SharedLiveExecutionValue | null>(null);

export function NavbarLiveExecutionProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const feed = useLlmLiveFeed({ enabled: true });

  const value = useMemo<SharedLiveExecutionValue>(() => {
    const activeSessions = feed.sessions.filter((session) => isLiveSessionActive(session.phase));
    const latestActiveSession = activeSessions[activeSessions.length - 1] ?? null;
    return {
      feed,
      open,
      setOpen,
      activeSessions,
      latestActiveSession,
    };
  }, [feed, open]);

  return (
    <SharedLiveExecutionContext.Provider value={value}>
      {children}
    </SharedLiveExecutionContext.Provider>
  );
}

export function useOptionalSharedLiveExecution(): SharedLiveExecutionValue | null {
  return useContext(SharedLiveExecutionContext);
}
