import { isAnalysisAborted } from "../generation/lifecycle";
import { isBookAnalysisRequestAborted } from "../shared/bookAnalysis.invocation";
import type { SourceNote } from "../shared/bookAnalysis.types";

export type NoteSource = string | SourceNote[];

export const MAX_NOTE_SPLIT_DEPTH = 2;

const MIN_SPLITTABLE_CHARS = 4_000;
const MAX_REGULAR_ITEMS = 5;
const MAX_PROPER_NOUNS = 6;
const MAX_OPENING_HOOKS = 4;
const MAX_ENDING_STATES = 4;
const MAX_FORESHADOWING_ITEMS = 3;
const MAX_EVIDENCE_ITEMS = 3;
const MAX_TONE_CHARS = 40;

function parseHttpStatus(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

type TruncationDiagnostics = {
  response?: { httpStatus?: number | string; failureReason?: string | null };
  fallback_error?: {
    errorCategory?: string | null;
    response?: { httpStatus?: number | string; failureReason?: string | null };
  };
  fallbackErrors?: Array<{
    errorCategory?: string | null;
    response?: { httpStatus?: number | string; failureReason?: string | null };
  }>;
};

function hasHttpClientOrServerError(...values: Array<number | string | null | undefined>): boolean {
  return values.some((raw) => {
    const status = parseHttpStatus(raw);
    return status !== null && status >= 400;
  });
}

function isTruncationCategory(value: string | null | undefined): boolean {
  return value === "output_budget_exhausted";
}

function isTruncationFailureReason(value: string | null | undefined): boolean {
  return value === "output_budget_exhausted";
}

export function isOutputTruncated(error: unknown): boolean {
  if (isBookAnalysisRequestAborted(error) || isAnalysisAborted(error)) {
    return false;
  }
  const failure = error as {
    category?: string;
    status?: number | string;
    statusCode?: number | string;
    diagnostics?: TruncationDiagnostics;
    message?: string;
  } | null;
  const diagnostics = failure?.diagnostics;
  const fallbackEntries = diagnostics?.fallbackErrors?.length
    ? diagnostics.fallbackErrors
    : diagnostics?.fallback_error
      ? [diagnostics.fallback_error]
      : [];
  const lastFallback = fallbackEntries.at(-1);
  if (
    isTruncationCategory(lastFallback?.errorCategory)
    || isTruncationFailureReason(lastFallback?.response?.failureReason)
  ) {
    return !hasHttpClientOrServerError(lastFallback?.response?.httpStatus);
  }

  if (hasHttpClientOrServerError(
    failure?.status,
    failure?.statusCode,
    diagnostics?.response?.httpStatus,
  )) {
    return false;
  }
  if (isTruncationCategory(failure?.category) || isTruncationFailureReason(diagnostics?.response?.failureReason)) {
    return true;
  }
  if (failure?.category) {
    return false;
  }
  const message = typeof error === "string" ? error : failure?.message ?? "";
  return /(?:output_budget_exhausted|(?:finish|stop)_reason=(?:length|max_tokens))\b/i.test(message);
}

export function splitNoteSource(source: NoteSource): [NoteSource, NoteSource] | null {
  const mid = Math.floor(source.length / 2);
  if (typeof source !== "string") {
    return source.length >= 4 ? [source.slice(0, mid), source.slice(mid)] : null;
  }
  if (source.length <= MIN_SPLITTABLE_CHARS || !source.trim()) {
    return null;
  }
  const before = source.lastIndexOf("\n", mid - 1) + 1;
  const after = source.indexOf("\n", mid) + 1;
  const nearby = [before, after]
    .filter((index) => index > 0 && index < source.length && Math.abs(index - mid) <= Math.floor(mid / 2))
    .sort((left, right) => Math.abs(left - mid) - Math.abs(right - mid));
  let cut = nearby[0] ?? mid;
  if (cut <= 0 || cut >= source.length) {
    cut = mid;
  }
  if (/[\uDC00-\uDFFF]/.test(source.charAt(cut))) {
    cut = cut + 1 < source.length ? cut + 1 : cut - 1;
  }
  if (cut <= 0 || cut >= source.length) {
    cut = mid;
  }
  const left = source.slice(0, cut);
  const right = source.slice(cut);
  if (!left.trim() || !right.trim()) {
    return null;
  }
  return [left, right];
}

interface IndexedItem<T> {
  groupIndex: number;
  itemIndex: number;
  item: T;
}

function collectBalancedItems<T>(
  groups: T[][],
  keyOf: (item: T) => string,
  limit: number,
): T[] {
  const seen = new Set<string>();
  const buckets: Array<Array<IndexedItem<T>>> = groups.map(() => []);
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const group = groups[groupIndex];
    for (let itemIndex = 0; itemIndex < group.length; itemIndex += 1) {
      const item = group[itemIndex];
      const key = keyOf(item);
      if (!key || seen.has(key)) {
        continue;
      }
      seen.add(key);
      buckets[groupIndex].push({ groupIndex, itemIndex, item });
    }
  }
  const picked: Array<IndexedItem<T>> = [];
  for (let round = 0; picked.length < limit; round += 1) {
    let progressed = false;
    for (let groupIndex = 0; groupIndex < buckets.length && picked.length < limit; groupIndex += 1) {
      const entry = buckets[groupIndex][round];
      if (!entry) {
        continue;
      }
      picked.push(entry);
      progressed = true;
    }
    if (!progressed) {
      break;
    }
  }
  picked.sort((a, b) => a.groupIndex - b.groupIndex || a.itemIndex - b.itemIndex);
  return picked.map((entry) => entry.item);
}

function collectHeadStrings(
  notes: SourceNote[],
  select: (note: SourceNote) => string[] | undefined,
  limit: number,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const note of notes) {
    for (const value of select(note) ?? []) {
      const trimmed = value.trim();
      if (!trimmed || seen.has(trimmed)) {
        continue;
      }
      seen.add(trimmed);
      result.push(trimmed);
      if (result.length >= limit) {
        return result;
      }
    }
  }
  return result;
}

function collectTailStrings(
  notes: SourceNote[],
  select: (note: SourceNote) => string[] | undefined,
  limit: number,
): string[] {
  const seen = new Set<string>();
  const picked: Array<IndexedItem<string>> = [];
  for (let groupIndex = notes.length - 1; groupIndex >= 0 && picked.length < limit; groupIndex -= 1) {
    const items = select(notes[groupIndex]) ?? [];
    for (let itemIndex = 0; itemIndex < items.length && picked.length < limit; itemIndex += 1) {
      const trimmed = items[itemIndex].trim();
      if (!trimmed || seen.has(trimmed)) {
        continue;
      }
      seen.add(trimmed);
      picked.push({ groupIndex, itemIndex, item: trimmed });
    }
  }
  picked.sort((a, b) => a.groupIndex - b.groupIndex || a.itemIndex - b.itemIndex);
  return picked.map((entry) => entry.item);
}

function pickTone(
  notes: SourceNote[],
  select: (note: SourceNote) => string | undefined,
): string | undefined {
  let bestValue: string | undefined;
  let bestScore = -Infinity;
  for (const note of notes) {
    const value = select(note)?.trim();
    if (!value) {
      continue;
    }
    const score = typeof note.tensionScore === "number" && Number.isFinite(note.tensionScore)
      ? note.tensionScore
      : -Infinity;
    if (bestValue === undefined || score >= bestScore) {
      bestValue = value.slice(0, MAX_TONE_CHARS);
      bestScore = score;
    }
  }
  return bestValue;
}

function evidenceDedupeKey(item: SourceNote["evidence"][number]): string {
  return JSON.stringify([
    item.sourceLabel ?? "",
    item.label ?? "",
    item.excerpt ?? "",
    item.fieldKey ?? "",
    item.fieldIndex ?? null,
    item.chapterIndex ?? null,
    item.excerptOffsetRange ?? null,
  ]);
}

function collectEvidence(notes: SourceNote[]): SourceNote["evidence"] {
  const groups = notes.map((note) => (note.evidence ?? []).filter(Boolean));
  return collectBalancedItems(groups, evidenceDedupeKey, MAX_EVIDENCE_ITEMS);
}

export function mergeSplitSourceNotes(notes: SourceNote[], sourceLabel: string): SourceNote {
  const collectBalanced = (select: (note: SourceNote) => string[] | undefined, limit: number) =>
    collectBalancedItems(
      notes.map((note) => (select(note) ?? []).map((value) => value.trim())),
      (value) => value,
      limit,
    );
  const tensionScores = notes
    .map((note) => note.tensionScore)
    .filter((score): score is number => typeof score === "number" && Number.isFinite(score));
  const tensionScore = tensionScores.length === 0
    ? undefined
    : Math.max(1, Math.min(5, Math.round(Math.max(...tensionScores))));
  const emotionTone = pickTone(notes, (note) => note.emotionTone);
  const payoffType = pickTone(notes, (note) => note.payoffType);
  return {
    sourceLabel,
    summary: notes.map((note) => (note.summary ?? "").trim()).filter(Boolean).join("\n"),
    plotPoints: collectBalanced((note) => note.plotPoints, MAX_REGULAR_ITEMS),
    timelineEvents: collectBalanced((note) => note.timelineEvents, MAX_REGULAR_ITEMS),
    characters: collectBalanced((note) => note.characters, MAX_REGULAR_ITEMS),
    worldbuilding: collectBalanced((note) => note.worldbuilding, MAX_REGULAR_ITEMS),
    themes: collectBalanced((note) => note.themes, MAX_REGULAR_ITEMS),
    styleTechniques: collectBalanced((note) => note.styleTechniques, MAX_REGULAR_ITEMS),
    marketHighlights: collectBalanced((note) => note.marketHighlights, MAX_REGULAR_ITEMS),
    readerSignals: collectBalanced((note) => note.readerSignals, MAX_REGULAR_ITEMS),
    weaknessSignals: collectBalanced((note) => note.weaknessSignals, MAX_REGULAR_ITEMS),
    properNouns: collectBalanced((note) => note.properNouns, MAX_PROPER_NOUNS),
    openingHooks: collectHeadStrings(notes, (note) => note.openingHooks, MAX_OPENING_HOOKS),
    endingStates: collectTailStrings(notes, (note) => note.endingStates, MAX_ENDING_STATES),
    foreshadowingPlanted: collectBalanced((note) => note.foreshadowingPlanted, MAX_FORESHADOWING_ITEMS),
    foreshadowingResolved: collectBalanced((note) => note.foreshadowingResolved, MAX_FORESHADOWING_ITEMS),
    ...(tensionScore !== undefined ? { tensionScore } : {}),
    ...(emotionTone ? { emotionTone } : {}),
    ...(payoffType ? { payoffType } : {}),
    evidence: collectEvidence(notes),
  };
}
