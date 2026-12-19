import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Activity, Loader2, Lock, Pencil, Sparkles } from "lucide-react";
import type { VolumePlan, VolumeStrategyPlan } from "@ai-novel/shared/types/novel";
import {
  BOOK_PEAK_TIERS,
  BOOK_PEAK_TIER_DEFAULT_INTENSITY,
  buildBookPeakMapViews,
  type BookPeakMapEntryInput,
  type BookPeakMapVolumeView,
  type BookPeakTier,
} from "@ai-novel/shared/types/director/bookPeakMap";
import { saveDirectorBookPeakMap } from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

interface BookPeakMapSectionProps {
  novelId: string;
  strategyPlan?: VolumeStrategyPlan | null;
  volumes?: readonly Pick<VolumePlan, "sortOrder" | "title" | "climax" | "mainPromise" | "summary">[];
  preview?: boolean;
  compact?: boolean;
}

const TIER_BADGE_CLASSES: Record<BookPeakTier, string> = {
  buildup: "bg-muted text-muted-foreground",
  minor_climax: "bg-primary/10 text-primary",
  low_cost: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  mid_turn: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  final_climax: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  epilogue: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
};

const TIER_BAR_CLASSES: Record<BookPeakTier, string> = {
  buildup: "bg-muted-foreground/45",
  minor_climax: "bg-primary/75",
  low_cost: "bg-amber-500/80",
  mid_turn: "bg-violet-500/80",
  final_climax: "bg-rose-500/85",
  epilogue: "bg-emerald-500/70",
};

export function buildPeakChartPoints(
  items: ReadonlyArray<Pick<BookPeakMapVolumeView, "sortOrder" | "peakIntensity">>,
  width = 560,
  height = 128,
  padX = 28,
  padY = 18,
): Array<{ sortOrder: number; x: number; y: number; intensity: number }> {
  if (items.length === 0) return [];
  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padY * 2);
  return items.map((item, index) => {
    const ratioX = items.length === 1 ? 0.5 : index / (items.length - 1);
    const clamped = Math.min(10, Math.max(1, item.peakIntensity));
    const ratioY = (clamped - 1) / 9;
    return {
      sortOrder: item.sortOrder,
      x: Number((padX + ratioX * innerW).toFixed(1)),
      y: Number((padY + (1 - ratioY) * innerH).toFixed(1)),
      intensity: clamped,
    };
  });
}

export function BookPeakMapSection({
  novelId,
  strategyPlan,
  volumes,
  preview = false,
  compact = false,
}: BookPeakMapSectionProps) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();

  const views = useMemo(
    () => buildBookPeakMapViews({ strategyPlan, volumes }),
    [strategyPlan, volumes],
  );
  const hasFallbackOnly = useMemo(
    () => views.some((item) => item.isFallbackDisplay),
    [views],
  );

  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<BookPeakMapEntryInput[]>([]);

  useEffect(() => {
    if (editing) return;
    setDrafts(views.map((item) => ({
      sortOrder: item.sortOrder,
      peakTier: item.peakTier,
      peakIntensity: item.peakIntensity,
      peakClimaxEvent: item.peakClimaxEvent,
      peakSource: item.peakSource,
    })));
  }, [editing, views]);

  const activeItems = useMemo<BookPeakMapVolumeView[]>(() => {
    if (!editing || drafts.length !== views.length) return views;
    return views.map((view, index) => {
      const draft = drafts[index];
      return {
        ...view,
        peakTier: draft.peakTier,
        peakIntensity: draft.peakIntensity,
        peakClimaxEvent: draft.peakClimaxEvent,
        peakSource: draft.peakSource,
      };
    });
  }, [editing, drafts, views]);

  const chartWidth = 560;
  const chartHeight = 124;
  const chartPoints = useMemo(
    () => buildPeakChartPoints(activeItems, chartWidth, chartHeight),
    [activeItems],
  );
  const polylinePoints = useMemo(
    () => chartPoints.map((point) => `${point.x},${point.y}`).join(" "),
    [chartPoints],
  );
  const areaPath = useMemo(() => {
    if (chartPoints.length === 0) return "";
    const first = chartPoints[0];
    const last = chartPoints[chartPoints.length - 1];
    const baseY = chartHeight - 14;
    const segments = chartPoints.map((point) => `L ${point.x} ${point.y}`).join(" ");
    return `M ${first.x} ${baseY} ${segments} L ${last.x} ${baseY} Z`;
  }, [chartPoints]);

  const saveMutation = useMutation({
    mutationFn: async (entries: BookPeakMapEntryInput[]) => {
      const response = await saveDirectorBookPeakMap(novelId, { entries });
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOverview.peakMapSaveFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: async () => {
      setEditing(false);
      toast.success(uiI18n.t("bookOverview.peakMapSaveSuccess", { ns: "directorNext" }));
      await queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("bookOverview.peakMapSaveFailed", { ns: "directorNext" }));
    },
  });

  function updateDraft(index: number, patch: Partial<BookPeakMapEntryInput>) {
    setDrafts((current) => current.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  }

  function handleStartEdit() {
    setDrafts(views.map((item) => ({
      sortOrder: item.sortOrder,
      peakTier: item.peakTier,
      peakIntensity: item.peakIntensity,
      peakClimaxEvent: item.peakClimaxEvent,
      peakSource: item.peakSource,
    })));
    setEditing(true);
  }

  return (
    <section className={compact ? "space-y-4 border-t border-border/40 py-4" : "space-y-4 border-t border-border/50 pt-6"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="size-4 text-muted-foreground" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-foreground">
              {uiI18n.t("bookOverview.sectionPeakMap", { ns: "directorNext" })}
            </h3>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {uiI18n.t("bookOverview.peakMapSubtitle", { ns: "directorNext" })}
          </p>
        </div>

        {!preview && views.length > 0 && !editing ? (
          <Button size="sm" variant="outline" onClick={handleStartEdit}>
            <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
            {uiI18n.t("bookOverview.peakMapEditCta", { ns: "directorNext" })}
          </Button>
        ) : null}
      </div>

      {views.length === 0 ? (
        <p className="rounded-xl bg-muted/20 p-4 text-xs leading-6 text-muted-foreground">
          {uiI18n.t("bookOverview.peakMapEmpty", { ns: "directorNext" })}
        </p>
      ) : (
        <div className="space-y-4">
          {hasFallbackOnly && !editing ? (
            <p className="rounded-lg bg-muted/25 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
              {uiI18n.t("bookOverview.peakMapFallbackHint", { ns: "directorNext" })}
            </p>
          ) : null}

          {/* Book-wide peak/valley SVG curve */}
          <div className="rounded-xl bg-muted/20 px-4 py-3">
            <svg
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="h-28 w-full overflow-visible"
              role="img"
              aria-label={uiI18n.t("bookOverview.peakMapChartAria", { ns: "directorNext" })}
            >
              {[18, 56, 94].map((lineY) => (
                <line
                  key={lineY}
                  x1={20}
                  x2={chartWidth - 20}
                  y1={lineY}
                  y2={lineY}
                  className="stroke-border/50"
                  strokeDasharray="3 4"
                  strokeWidth={1}
                />
              ))}
              {areaPath ? (
                <path d={areaPath} className="fill-primary/10" />
              ) : null}
              {chartPoints.length > 1 ? (
                <polyline
                  fill="none"
                  points={polylinePoints}
                  className="stroke-primary"
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}
              {chartPoints.map((point, index) => {
                const item = activeItems[index];
                const locked = item?.peakSource === "user";
                return (
                  <g key={point.sortOrder}>
                    <circle
                      cx={point.x}
                      cy={point.y}
                      r={locked ? 5.5 : 4.25}
                      className={locked ? "fill-primary stroke-background" : "fill-background stroke-primary"}
                      strokeWidth={2}
                    />
                    <text
                      x={point.x}
                      y={chartHeight - 1}
                      textAnchor="middle"
                      className="fill-muted-foreground text-[10px]"
                    >
                      {`V${point.sortOrder}`}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Per-volume list / inline editor */}
          <ol className="divide-y divide-border/50">
            {activeItems.map((item, index) => {
              const tierLabel = uiI18n.t(`bookOverview.peakTier_${item.peakTier}`, { ns: "directorNext" });
              const sourceLabel = uiI18n.t(`bookOverview.peakMapSource_${item.peakSource}`, { ns: "directorNext" });
              return (
                <li key={item.sortOrder} className="py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        {uiI18n.t("bookOverview.peakMapVolumeLabel", { ns: "directorNext", order: item.sortOrder })}
                      </span>
                      <span className="truncate text-sm font-medium text-foreground">{item.title}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${TIER_BADGE_CLASSES[item.peakTier]}`}>
                        {tierLabel}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground">
                        {item.peakSource === "user"
                          ? <Lock className="size-3 text-primary" aria-hidden="true" />
                          : <Sparkles className="size-3 text-muted-foreground" aria-hidden="true" />}
                        {sourceLabel}
                      </span>
                      <span className="w-12 text-right text-xs font-medium tabular-nums text-foreground">
                        {uiI18n.t("bookOverview.peakMapIntensityValue", { ns: "directorNext", value: item.peakIntensity })}
                      </span>
                    </div>
                  </div>

                  {!editing ? (
                    <div className="mt-2 space-y-2">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/60">
                        <div
                          className={`h-full rounded-full transition-all ${TIER_BAR_CLASSES[item.peakTier]}`}
                          style={{ width: `${Math.min(100, Math.max(10, item.peakIntensity * 10))}%` }}
                        />
                      </div>
                      <p className="text-xs leading-6 text-foreground/85">
                        <span className="font-medium text-muted-foreground">
                          {uiI18n.t("bookOverview.peakMapClimaxLabel", { ns: "directorNext" })}
                          {uiI18n.resolvedLanguage === "en" ? ": " : "："}
                        </span>
                        {item.peakClimaxEvent || uiI18n.t("bookOverview.peakMapClimaxEmpty", { ns: "directorNext" })}
                      </p>
                    </div>
                  ) : (
                    <div className="mt-3 grid gap-3 sm:grid-cols-12">
                      <label className="space-y-1 sm:col-span-4">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {uiI18n.t("bookOverview.peakMapTierLabel", { ns: "directorNext" })}
                        </span>
                        <select
                          aria-label={`${uiI18n.t("bookOverview.peakMapVolumeLabel", { ns: "directorNext", order: item.sortOrder })} ${uiI18n.t("bookOverview.peakMapTierLabel", { ns: "directorNext" })}`}
                          className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          value={item.peakTier}
                          onChange={(event) => {
                            const nextTier = event.target.value as BookPeakTier;
                            updateDraft(index, {
                              peakTier: nextTier,
                              peakIntensity: BOOK_PEAK_TIER_DEFAULT_INTENSITY[nextTier],
                              peakSource: "user",
                            });
                          }}
                        >
                          {BOOK_PEAK_TIERS.map((tier) => (
                            <option key={tier} value={tier}>
                              {uiI18n.t(`bookOverview.peakTier_${tier}`, { ns: "directorNext" })}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1 sm:col-span-4">
                        <span className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                          <span>{uiI18n.t("bookOverview.peakMapIntensityLabel", { ns: "directorNext" })}</span>
                          <span className="tabular-nums text-foreground">{item.peakIntensity}/10</span>
                        </span>
                        <input
                          type="range"
                          min={1}
                          max={10}
                          step={1}
                          aria-label={`${uiI18n.t("bookOverview.peakMapVolumeLabel", { ns: "directorNext", order: item.sortOrder })} ${uiI18n.t("bookOverview.peakMapIntensityLabel", { ns: "directorNext" })}`}
                          className="h-9 w-full accent-primary"
                          value={item.peakIntensity}
                          onChange={(event) => {
                            updateDraft(index, {
                              peakIntensity: Number(event.target.value),
                              peakSource: "user",
                            });
                          }}
                        />
                      </label>

                      <div className="flex items-end justify-end sm:col-span-4">
                        <Button
                          type="button"
                          size="sm"
                          variant={item.peakSource === "user" ? "secondary" : "outline"}
                          onClick={() => updateDraft(index, {
                            peakSource: item.peakSource === "user" ? "ai" : "user",
                          })}
                        >
                          {item.peakSource === "user"
                            ? uiI18n.t("bookOverview.peakMapHandBackCta", { ns: "directorNext" })
                            : uiI18n.t("bookOverview.peakMapLockCta", { ns: "directorNext" })}
                        </Button>
                      </div>

                      <label className="space-y-1 sm:col-span-12">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {uiI18n.t("bookOverview.peakMapClimaxLabel", { ns: "directorNext" })}
                        </span>
                        <Input
                          value={item.peakClimaxEvent}
                          maxLength={120}
                          placeholder={uiI18n.t("bookOverview.peakMapClimaxPlaceholder", { ns: "directorNext" })}
                          onChange={(event) => updateDraft(index, {
                            peakClimaxEvent: event.target.value,
                            peakSource: "user",
                          })}
                        />
                      </label>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>

          {editing ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/20 px-4 py-3">
              <p className="text-xs leading-5 text-muted-foreground">
                {uiI18n.t("bookOverview.peakMapScopeNotice", { ns: "directorNext" })}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={saveMutation.isPending}
                  onClick={() => setEditing(false)}
                >
                  {uiI18n.t("bookOverview.cancelEdit", { ns: "directorNext" })}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(drafts)}
                >
                  {saveMutation.isPending ? (
                    <>
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
                      {uiI18n.t("bookOverview.peakMapSaving", { ns: "directorNext" })}
                    </>
                  ) : uiI18n.t("bookOverview.peakMapSaveCta", { ns: "directorNext" })}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
