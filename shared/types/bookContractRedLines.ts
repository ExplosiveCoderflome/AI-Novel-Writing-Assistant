import { z } from "zod";

export const redLineStageScopeSchema = z.object({
  stageId: z.string().trim().min(1).max(64),
});

export const redLineScopeSchema = z.union([
  z.literal("whole_book"),
  redLineStageScopeSchema,
]);

export type RedLineScope = z.infer<typeof redLineScopeSchema>;

export const scopedRedLineSchema = z.object({
  text: z.string().trim().min(1).max(320),
  scope: redLineScopeSchema.default("whole_book"),
});

export type ScopedRedLine = z.infer<typeof scopedRedLineSchema>;

export const rawRedLineEntrySchema = z.union([
  z.string().trim().min(1).max(320),
  scopedRedLineSchema,
]);

export type RawRedLineEntry = z.infer<typeof rawRedLineEntrySchema>;

function scopeKey(scope: RedLineScope): string {
  return scope === "whole_book" ? "whole_book" : `stage:${scope.stageId}`;
}

export function normalizeRedLineScope(raw: unknown): RedLineScope {
  if (raw === "whole_book" || raw == null) {
    return "whole_book";
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "whole_book") return "whole_book";
    return { stageId: trimmed.slice(0, 64) };
  }
  if (typeof raw === "object" && "stageId" in raw) {
    const stageId = typeof (raw as { stageId?: unknown }).stageId === "string"
      ? (raw as { stageId: string }).stageId.trim().slice(0, 64)
      : "";
    return stageId ? { stageId } : "whole_book";
  }
  return "whole_book";
}

export function normalizeScopedRedLines(
  entries: readonly unknown[],
  maxItems = 6,
): ScopedRedLine[] {
  const seen = new Set<string>();
  const result: ScopedRedLine[] = [];

  for (const raw of entries) {
    let text = "";
    let scope: RedLineScope = "whole_book";

    if (typeof raw === "string") {
      text = raw.trim();
    } else if (raw && typeof raw === "object") {
      const candidate = raw as { text?: unknown; scope?: unknown };
      text = typeof candidate.text === "string" ? candidate.text.trim() : "";
      scope = normalizeRedLineScope(candidate.scope);
    }

    if (!text) continue;
    const dedupeKey = `${scopeKey(scope)}::${text}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push({ text, scope });
    if (result.length >= maxItems) break;
  }

  return result;
}

export function parseScopedRedLines(raw: unknown, maxItems = 20): ScopedRedLine[] {
  if (Array.isArray(raw)) {
    return normalizeScopedRedLines(raw, maxItems);
  }
  if (typeof raw !== "string") {
    return [];
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return normalizeScopedRedLines(parsed, maxItems);
    }
  } catch {
    return normalizeScopedRedLines(
      trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      maxItems,
    );
  }
  return [];
}

export function extractRedLineTexts(raw: unknown, maxItems = 20): string[] {
  return parseScopedRedLines(raw, maxItems).map((item) => item.text);
}

/**
 * Preserves legacy plain string[] JSON when every entry is whole_book so existing
 * storage expectations stay backward-compatible, and writes structured ScopedRedLine[]
 * whenever any entry carries a stage scope.
 */
export function serializeScopedRedLinesForStorage(
  entries: readonly RawRedLineEntry[],
  maxItems = 6,
): string {
  const normalized = normalizeScopedRedLines(entries, maxItems);
  const hasStageScope = normalized.some((item) => item.scope !== "whole_book");
  if (!hasStageScope) {
    return JSON.stringify(normalized.map((item) => item.text));
  }
  return JSON.stringify(normalized);
}

export function resolveRoadmapStageIdForChapter(
  stages: ReadonlyArray<{ stageId: string }> | null | undefined,
  chapterOrder: number | null | undefined,
  estimatedChapterCount: number | null | undefined,
): string | null {
  if (!stages || stages.length === 0) return null;
  if (typeof chapterOrder !== "number" || !Number.isFinite(chapterOrder) || chapterOrder < 1) {
    return null;
  }
  if (typeof estimatedChapterCount !== "number" || !Number.isFinite(estimatedChapterCount) || estimatedChapterCount < 1) {
    return chapterOrder === 1 ? stages[0].stageId : null;
  }
  const ratio = Math.max(0, Math.min(0.999999, (chapterOrder - 1) / estimatedChapterCount));
  const index = Math.min(stages.length - 1, Math.floor(ratio * stages.length));
  return stages[index]?.stageId ?? null;
}

export function filterRedLinesForStage(
  redLines: readonly ScopedRedLine[],
  currentStageId: string | null | undefined,
): ScopedRedLine[] {
  const normalizedStageId = currentStageId?.trim() || null;
  return redLines.filter((entry) => {
    if (entry.scope === "whole_book") return true;
    if (!normalizedStageId) return false;
    return entry.scope.stageId === normalizedStageId;
  });
}

export function formatScopedRedLinesForBookEdit(
  entries: readonly RawRedLineEntry[],
): string {
  const normalized = normalizeScopedRedLines(entries, 20);
  if (normalized.length === 0) return "";
  const hasAnyStageScope = normalized.some((item) => item.scope !== "whole_book");
  if (!hasAnyStageScope) {
    return normalized.map((item) => item.text).join("\n");
  }
  return normalized
    .map((item) => (
      item.scope === "whole_book"
        ? `[whole_book] ${item.text}`
        : `[stage:${item.scope.stageId}] ${item.text}`
    ))
    .join("\n");
}

export function parseBookEditRedLinesText(text: string): ScopedRedLine[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean);

  const parsed: ScopedRedLine[] = [];
  for (const line of lines) {
    const stageMatch = line.match(/^\[(?:stage|阶段)\s*[:：]\s*([^\]\s]+)(?:[^\]]*)\]\s*(.+)$/i);
    if (stageMatch) {
      const stageId = stageMatch[1].trim();
      const body = stageMatch[2].trim();
      if (stageId && body) {
        parsed.push({ text: body, scope: { stageId } });
      }
      continue;
    }
    const wholeMatch = line.match(/^\[(?:whole_book|全书)\]\s*(.+)$/i);
    if (wholeMatch) {
      const body = wholeMatch[1].trim();
      if (body) {
        parsed.push({ text: body, scope: "whole_book" });
      }
      continue;
    }
    parsed.push({ text: line, scope: "whole_book" });
  }

  return normalizeScopedRedLines(parsed, 12);
}
