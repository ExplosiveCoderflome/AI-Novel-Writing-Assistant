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

export function isOutputTruncated(error: unknown): boolean {
  if (isBookAnalysisRequestAborted(error)) {
    return false;
  }
  const failure = error as {
    category?: string;
    status?: number | string;
    statusCode?: number | string;
    message?: string;
  } | null;
  const status = Number(failure?.status ?? failure?.statusCode);
  if (Number.isFinite(status) && status >= 400) {
    return false;
  }
  if (failure?.category) {
    return failure.category === "output_budget_exhausted";
  }
  const message = typeof error === "string" ? error : failure?.message ?? "";
  return /output_budget_exhausted|finish_reason=length\b/i.test(message);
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
  return [source.slice(0, cut), source.slice(cut)];
}

function uniqueLimited(values: string[], limit: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= limit) {
      break;
    }
  }
  return result;
}

function pickTone(
  notes: SourceNote[],
  select: (note: SourceNote) => string | undefined,
): string | undefined {
  for (const note of notes) {
    const value = select(note)?.trim();
    if (value) {
      return value.slice(0, MAX_TONE_CHARS);
    }
  }
  return undefined;
}

function collectEvidence(notes: SourceNote[]): SourceNote["evidence"] {
  const seen = new Set<string>();
  const result: SourceNote["evidence"] = [];
  for (const note of notes) {
    for (const item of note.evidence ?? []) {
      if (!item || result.length >= MAX_EVIDENCE_ITEMS) {
        continue;
      }
      const key = JSON.stringify([
        item.sourceLabel ?? "",
        item.label ?? "",
        item.excerpt ?? "",
        item.fieldKey ?? "",
        item.fieldIndex ?? null,
        item.chapterIndex ?? null,
        item.excerptOffsetRange ?? null,
      ]);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      result.push(item);
    }
    if (result.length >= MAX_EVIDENCE_ITEMS) {
      break;
    }
  }
  return result;
}

export function mergeSplitSourceNotes(notes: SourceNote[], sourceLabel: string): SourceNote {
  const collect = (select: (note: SourceNote) => string[] | undefined, limit: number) =>
    uniqueLimited(notes.flatMap((note) => select(note) ?? []), limit);
  const rawTension = notes.find(
    (note) => typeof note.tensionScore === "number" && Number.isFinite(note.tensionScore),
  )?.tensionScore;
  const tensionScore = rawTension === undefined
    ? undefined
    : Math.max(1, Math.min(5, Math.round(rawTension)));
  const emotionTone = pickTone(notes, (note) => note.emotionTone);
  const payoffType = pickTone(notes, (note) => note.payoffType);
  return {
    sourceLabel,
    summary: notes.map((note) => (note.summary ?? "").trim()).filter(Boolean).join("\n"),
    plotPoints: collect((note) => note.plotPoints, MAX_REGULAR_ITEMS),
    timelineEvents: collect((note) => note.timelineEvents, MAX_REGULAR_ITEMS),
    characters: collect((note) => note.characters, MAX_REGULAR_ITEMS),
    worldbuilding: collect((note) => note.worldbuilding, MAX_REGULAR_ITEMS),
    themes: collect((note) => note.themes, MAX_REGULAR_ITEMS),
    styleTechniques: collect((note) => note.styleTechniques, MAX_REGULAR_ITEMS),
    marketHighlights: collect((note) => note.marketHighlights, MAX_REGULAR_ITEMS),
    readerSignals: collect((note) => note.readerSignals, MAX_REGULAR_ITEMS),
    weaknessSignals: collect((note) => note.weaknessSignals, MAX_REGULAR_ITEMS),
    properNouns: collect((note) => note.properNouns, MAX_PROPER_NOUNS),
    openingHooks: collect((note) => note.openingHooks, MAX_OPENING_HOOKS),
    endingStates: collect((note) => note.endingStates, MAX_ENDING_STATES),
    foreshadowingPlanted: collect((note) => note.foreshadowingPlanted, MAX_FORESHADOWING_ITEMS),
    foreshadowingResolved: collect((note) => note.foreshadowingResolved, MAX_FORESHADOWING_ITEMS),
    ...(tensionScore !== undefined ? { tensionScore } : {}),
    ...(emotionTone ? { emotionTone } : {}),
    ...(payoffType ? { payoffType } : {}),
    evidence: collectEvidence(notes),
  };
}
