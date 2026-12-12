import type {
  BookAnalysisForeshadowingItem,
  BookAnalysisPacingBeat,
} from "../types/bookAnalysis.js";

export const BOOK_ANALYSIS_PACING_BEAT_LIMIT = 16;
export const BOOK_ANALYSIS_FORESHADOWING_LIMIT = 16;

export function normalizeBookAnalysisPacingBeats(
  value: unknown,
  limit = BOOK_ANALYSIS_PACING_BEAT_LIMIT,
): BookAnalysisPacingBeat[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const items: BookAnalysisPacingBeat[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const row = raw as Record<string, unknown>;
    const segmentLabel = typeof row.segmentLabel === "string" ? row.segmentLabel.trim() : "";
    const summary = typeof row.summary === "string" ? row.summary.trim() : "";
    const emotionTone = typeof row.emotionTone === "string" ? row.emotionTone.trim() : "";
    const rawScore = Number(row.tensionScore);
    const tensionScore = Number.isFinite(rawScore)
      ? Math.max(1, Math.min(5, Math.round(rawScore)))
      : 3;
    const payoffType = typeof row.payoffType === "string" ? row.payoffType.trim() : "";
    if (!segmentLabel && !summary) {
      continue;
    }
    items.push({
      segmentLabel: segmentLabel || `阶段 ${items.length + 1}`,
      tensionScore,
      emotionTone: emotionTone || "平稳推进",
      ...(payoffType ? { payoffType } : {}),
      summary: summary || emotionTone || segmentLabel,
    });
    if (items.length >= limit) {
      break;
    }
  }
  return items;
}

export function normalizeBookAnalysisForeshadowingLedger(
  value: unknown,
  limit = BOOK_ANALYSIS_FORESHADOWING_LIMIT,
): BookAnalysisForeshadowingItem[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const items: BookAnalysisForeshadowingItem[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw === "string") {
      const clue = raw.trim();
      if (!clue || seen.has(clue)) {
        continue;
      }
      seen.add(clue);
      items.push({ clue, status: "unresolved" });
      if (items.length >= limit) {
        break;
      }
      continue;
    }
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const row = raw as Record<string, unknown>;
    const clue = typeof row.clue === "string" ? row.clue.trim() : "";
    if (!clue || seen.has(clue)) {
      continue;
    }
    seen.add(clue);
    const status = row.status === "resolved" ? "resolved" : "unresolved";
    const plantedAt = typeof row.plantedAt === "string" ? row.plantedAt.trim() : "";
    const resolvedAt = typeof row.resolvedAt === "string" ? row.resolvedAt.trim() : "";
    const note = typeof row.note === "string" ? row.note.trim() : "";
    items.push({
      clue,
      status,
      ...(plantedAt ? { plantedAt } : {}),
      ...(resolvedAt ? { resolvedAt } : {}),
      ...(note ? { note } : {}),
    });
    if (items.length >= limit) {
      break;
    }
  }
  return items;
}
