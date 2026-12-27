import type { CharacterAliasHistory } from "@ai-novel/shared/types/novel/bookUnderstanding";
import { characterForwardFieldNames } from "@ai-novel/shared/types/characterForwardAdjustment";
import {
  resolveForwardCharacterFields,
  type ChapterCharacterAdjustment,
  type ChapterCharacterSnapshot,
  type ForwardFieldPatch,
} from "../characters/forwardAdjustments/fieldPolicy";

export interface ForwardAdjustmentRowLike {
  characterId: string;
  revision: number;
  effectiveFromChapterOrder: number;
  beforeJson: string;
  afterJson: string;
  createdAt?: Date;
}

export function parseForwardPatch(raw: string): ForwardFieldPatch {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};
    const patch: ForwardFieldPatch = {};
    for (const field of [...characterForwardFieldNames, "name"] as const) {
      if (!(field in parsed)) continue;
      const val = parsed[field];
      if (val === null) {
        patch[field] = null;
      } else if (typeof val === "string") {
        patch[field] = val.trim();
      }
    }
    return patch;
  } catch {
    return {};
  }
}

export function groupAdjustmentsByCharacter(
  rows: ReadonlyArray<ForwardAdjustmentRowLike>,
): Map<string, ChapterCharacterAdjustment[]> {
  const grouped = new Map<string, ChapterCharacterAdjustment[]>();
  for (const row of rows) {
    const items = grouped.get(row.characterId) ?? [];
    items.push({
      effectiveFromChapterOrder: row.effectiveFromChapterOrder,
      revision: row.revision,
      createdAt: row.createdAt ?? new Date(0),
      before: parseForwardPatch(row.beforeJson),
      after: parseForwardPatch(row.afterJson),
    });
    grouped.set(row.characterId, items);
  }
  return grouped;
}

export function resolveHistoricalCharacterPatch(
  cutoff: number,
  adjustments: ChapterCharacterAdjustment[] | undefined,
  snapshots: ChapterCharacterSnapshot[] | undefined,
): ForwardFieldPatch {
  if (!adjustments?.length) return {};
  return resolveForwardCharacterFields(cutoff, adjustments, snapshots ?? []);
}

export function resolveHistoricalCharacterName(input: {
  characterId: string;
  canonicalName: string;
  cutoff: number;
  adjustmentsByChar: ReadonlyMap<string, ChapterCharacterAdjustment[]>;
}): string {
  const adjustments = input.adjustmentsByChar.get(input.characterId);
  if (!adjustments?.length) return input.canonicalName;
  const patch = resolveForwardCharacterFields(input.cutoff, adjustments, []);
  const resolved = typeof patch.name === "string" ? patch.name.trim() : "";
  return resolved || input.canonicalName;
}

export function collectFutureIntroducedNames(input: {
  characterId: string;
  cutoff: number;
  adjustmentsByChar: ReadonlyMap<string, ChapterCharacterAdjustment[]>;
}): Set<string> {
  const futureNames = new Set<string>();
  const adjustments = input.adjustmentsByChar.get(input.characterId);
  if (!adjustments?.length) return futureNames;
  for (const adj of adjustments) {
    if (adj.effectiveFromChapterOrder > input.cutoff) {
      const afterName = typeof adj.after.name === "string" ? adj.after.name.trim() : "";
      if (afterName) futureNames.add(afterName);
    }
  }
  return futureNames;
}

export function buildHistoricalAliasHistories(
  characters: ReadonlyArray<{ id: string; name: string }>,
  adjustments: ReadonlyArray<ForwardAdjustmentRowLike>,
): CharacterAliasHistory[] {
  const grouped = groupAdjustmentsByCharacter(adjustments);
  const histories: CharacterAliasHistory[] = [];
  for (const ch of characters) {
    const rawChanges = (grouped.get(ch.id) ?? [])
      .filter((item) => typeof item.after.name === "string" && item.after.name.trim().length > 0);
    if (rawChanges.length === 0) continue;
    const minRev = rawChanges.reduce((first, item) => (item.revision < first.revision ? item : first));
    const baselineName = (typeof minRev.before.name === "string" && minRev.before.name.trim())
      ? minRev.before.name.trim()
      : ch.name;

    const latestByOrder = new Map<number, { revision: number; effectiveFromChapterOrder: number; afterName: string }>();
    for (const item of rawChanges) {
      const afterName = item.after.name!.trim();
      const prev = latestByOrder.get(item.effectiveFromChapterOrder);
      if (!prev || item.revision > prev.revision) {
        latestByOrder.set(item.effectiveFromChapterOrder, {
          revision: item.revision,
          effectiveFromChapterOrder: item.effectiveFromChapterOrder,
          afterName,
        });
      }
    }
    const ordered = [...latestByOrder.values()].sort(
      (a, b) => a.effectiveFromChapterOrder - b.effectiveFromChapterOrder || a.revision - b.revision,
    );
    const segments: Array<{ name: string; fromChapter: number; toChapter: number | null }> = [];
    if (ordered[0]!.effectiveFromChapterOrder > 1 && baselineName) {
      segments.push({ name: baselineName, fromChapter: 1, toChapter: ordered[0]!.effectiveFromChapterOrder - 1 });
    }
    for (let i = 0; i < ordered.length; i += 1) {
      const current = ordered[i]!;
      const next = ordered[i + 1];
      segments.push({
        name: current.afterName,
        fromChapter: current.effectiveFromChapterOrder,
        toChapter: next ? next.effectiveFromChapterOrder - 1 : null,
      });
    }
    const merged: Array<{ name: string; fromChapter: number; toChapter: number | null }> = [];
    for (const seg of segments) {
      const prev = merged[merged.length - 1];
      if (prev && prev.name === seg.name) {
        prev.toChapter = seg.toChapter;
      } else {
        merged.push({ ...seg });
      }
    }
    if (merged.length > 1 || (merged.length === 1 && merged[0]!.name !== ch.name)) {
      histories.push({ characterId: ch.id, canonicalName: ch.name, historicalNames: merged });
    }
  }
  return histories;
}
