import { z } from "zod";
import type { VolumePlan, VolumeStrategyPlan, VolumeStrategyVolume } from "../novel.js";

export const BOOK_PEAK_TIERS = [
  "buildup",
  "minor_climax",
  "low_cost",
  "mid_turn",
  "final_climax",
  "epilogue",
] as const;

export type BookPeakTier = (typeof BOOK_PEAK_TIERS)[number];
export type BookPeakSource = "ai" | "user";

export const BOOK_PEAK_TIER_DEFAULT_INTENSITY: Record<BookPeakTier, number> = {
  buildup: 4,
  minor_climax: 7,
  low_cost: 5,
  mid_turn: 8,
  final_climax: 10,
  epilogue: 3,
};

export const BOOK_PEAK_TIER_LABELS_ZH: Record<BookPeakTier, string> = {
  buildup: "蓄力铺垫",
  minor_climax: "阶段小高潮",
  low_cost: "低谷代价",
  mid_turn: "中段大转折",
  final_climax: "终局大高潮",
  epilogue: "收束余韵",
};

export const BOOK_PEAK_TIER_LABELS_EN: Record<BookPeakTier, string> = {
  buildup: "Buildup & Setup",
  minor_climax: "Stage Climax",
  low_cost: "Low & Cost",
  mid_turn: "Midpoint Turn",
  final_climax: "Finale Climax",
  epilogue: "Epilogue & Resonance",
};

export const bookPeakTierSchema = z.enum(BOOK_PEAK_TIERS);
export const bookPeakSourceSchema = z.enum(["ai", "user"]);
export const bookPeakIntensitySchema = z.number().int().min(1).max(10);

export const bookPeakMapEntryInputSchema = z.object({
  sortOrder: z.number().int().min(1).max(24),
  peakTier: bookPeakTierSchema,
  peakIntensity: bookPeakIntensitySchema,
  peakClimaxEvent: z.string().trim().max(120),
  peakSource: bookPeakSourceSchema,
});

const peakBaselineSchema = bookPeakMapEntryInputSchema.extend({
  title: z.string(),
  isFallbackDisplay: z.boolean(),
});

export const saveBookPeakMapInputSchema = z.object({
  entries: z.array(bookPeakMapEntryInputSchema).min(1).max(24),
  expected: z.array(peakBaselineSchema).min(1).max(24),
});

export type BookPeakMapEntryInput = z.infer<typeof bookPeakMapEntryInputSchema>;
export type SaveBookPeakMapInput = z.infer<typeof saveBookPeakMapInputSchema>;

export interface SaveBookPeakMapResult {
  strategyPlan: VolumeStrategyPlan;
  planningRevision: string;
  updatedCount: number;
}

export interface BookPeakMapVolumeView {
  sortOrder: number;
  title: string;
  roleLabel: string;
  planningMode: "hard" | "soft";
  peakTier: BookPeakTier;
  peakIntensity: number;
  peakClimaxEvent: string;
  peakSource: BookPeakSource;
  /** True when the book has no persisted peak tier for this volume yet (read-only fallback display). */
  isFallbackDisplay: boolean;
}

const PEAK_TIER_SET = new Set<string>(BOOK_PEAK_TIERS);

export function normalizeBookPeakTier(raw: unknown): BookPeakTier | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return PEAK_TIER_SET.has(trimmed) ? (trimmed as BookPeakTier) : undefined;
}

export function normalizeBookPeakIntensity(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.min(10, Math.max(1, Math.round(raw)));
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed)) {
      return Math.min(10, Math.max(1, Math.round(parsed)));
    }
  }
  return undefined;
}

export function normalizeBookPeakClimaxEvent(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const compact = raw.replace(/\s+/g, " ").trim();
  if (!compact) return undefined;
  return compact.slice(0, 120);
}

export function normalizeBookPeakSource(raw: unknown): BookPeakSource | undefined {
  if (raw === "user" || raw === "ai") return raw;
  return undefined;
}

export function extractVolumePeakFields(raw: Record<string, unknown>): Pick<
  VolumeStrategyVolume,
  "peakTier" | "peakIntensity" | "peakClimaxEvent" | "peakSource"
> {
  const peakTier = normalizeBookPeakTier(raw.peakTier);
  const peakIntensity = normalizeBookPeakIntensity(raw.peakIntensity)
    ?? (peakTier ? BOOK_PEAK_TIER_DEFAULT_INTENSITY[peakTier] : undefined);
  const peakClimaxEvent = normalizeBookPeakClimaxEvent(raw.peakClimaxEvent);
  const peakSource = normalizeBookPeakSource(raw.peakSource)
    ?? (peakTier || peakClimaxEvent ? "ai" : undefined);
  return {
    ...(peakTier ? { peakTier } : {}),
    ...(peakIntensity != null ? { peakIntensity } : {}),
    ...(peakClimaxEvent ? { peakClimaxEvent } : {}),
    ...(peakSource ? { peakSource } : {}),
  };
}

/**
 * Read-only display fallback for legacy books that have volumes or strategy entries
 * without persisted peak-map tiers yet. Never overwrites AI or author decisions.
 */
export function inferFallbackPeakTierForPosition(index: number, totalVolumes: number): BookPeakTier {
  if (totalVolumes <= 1) return "final_climax";
  if (totalVolumes === 2) return index === 0 ? "buildup" : "final_climax";
  if (totalVolumes === 3) {
    if (index === 0) return "buildup";
    if (index === 1) return "mid_turn";
    return "final_climax";
  }
  if (index === 0) return "buildup";
  if (index === totalVolumes - 1) return "final_climax";
  const midIndex = Math.floor((totalVolumes - 1) / 2);
  if (index === midIndex) return "mid_turn";
  if (totalVolumes >= 5 && index === totalVolumes - 2) return "low_cost";
  return index % 2 === 1 ? "minor_climax" : "buildup";
}

export function formatBookPeakTierLabel(
  tier: BookPeakTier,
  locale: "zh-CN" | "en" = "zh-CN",
): string {
  return locale === "en" ? BOOK_PEAK_TIER_LABELS_EN[tier] : BOOK_PEAK_TIER_LABELS_ZH[tier];
}

export function buildBookPeakMapViews(input: {
  strategyPlan?: VolumeStrategyPlan | null;
  volumes?: readonly Pick<VolumePlan, "sortOrder" | "title" | "climax" | "mainPromise" | "summary">[];
}): BookPeakMapVolumeView[] {
  const volumes = (input.volumes ?? []).slice().sort((a, b) => a.sortOrder - b.sortOrder);
  const volumeByOrder = new Map(volumes.map((item) => [item.sortOrder, item]));
  const strategyVolumes = (input.strategyPlan?.volumes ?? [])
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder);

  if (strategyVolumes.length > 0) {
    const total = strategyVolumes.length;
    return strategyVolumes.map((entry, index) => {
      const matchedVolume = volumeByOrder.get(entry.sortOrder);
      const savedTier = normalizeBookPeakTier(entry.peakTier);
      const tier = savedTier ?? inferFallbackPeakTierForPosition(index, total);
      const intensity = normalizeBookPeakIntensity(entry.peakIntensity)
        ?? BOOK_PEAK_TIER_DEFAULT_INTENSITY[tier];
      const climaxEvent = normalizeBookPeakClimaxEvent(entry.peakClimaxEvent)
        ?? normalizeBookPeakClimaxEvent(matchedVolume?.climax)
        ?? normalizeBookPeakClimaxEvent(entry.coreReward)
        ?? "";
      return {
        sortOrder: entry.sortOrder,
        title: matchedVolume?.title?.trim() || entry.roleLabel,
        roleLabel: entry.roleLabel,
        planningMode: entry.planningMode,
        peakTier: tier,
        peakIntensity: intensity,
        peakClimaxEvent: climaxEvent,
        peakSource: normalizeBookPeakSource(entry.peakSource) ?? "ai",
        isFallbackDisplay: !savedTier,
      };
    });
  }

  if (volumes.length === 0) {
    return [];
  }

  const total = volumes.length;
  return volumes.map((vol, index) => {
    const tier = inferFallbackPeakTierForPosition(index, total);
    const climaxEvent = normalizeBookPeakClimaxEvent(vol.climax)
      ?? normalizeBookPeakClimaxEvent(vol.mainPromise)
      ?? normalizeBookPeakClimaxEvent(vol.summary)
      ?? "";
    return {
      sortOrder: vol.sortOrder || index + 1,
      title: vol.title,
      roleLabel: vol.title,
      planningMode: index < Math.min(total, 3) ? "hard" : "soft",
      peakTier: tier,
      peakIntensity: BOOK_PEAK_TIER_DEFAULT_INTENSITY[tier],
      peakClimaxEvent: climaxEvent,
      peakSource: "ai",
      isFallbackDisplay: true,
    };
  });
}

export function samePeakValues(left: BookPeakMapEntryInput, right: BookPeakMapEntryInput) {
  return left.sortOrder === right.sortOrder && left.peakTier === right.peakTier
    && left.peakIntensity === right.peakIntensity && left.peakSource === right.peakSource
    && left.peakClimaxEvent.trim() === right.peakClimaxEvent.trim();
}

export function buildPeakChanges(base: BookPeakMapVolumeView[], drafts: BookPeakMapEntryInput[]): SaveBookPeakMapInput {
  const changed = drafts.filter((draft, index) => !samePeakValues(base[index], draft));
  return {
    entries: changed,
    expected: base.filter((item) => changed.some((draft) => item.sortOrder === draft.sortOrder)),
  };
}
