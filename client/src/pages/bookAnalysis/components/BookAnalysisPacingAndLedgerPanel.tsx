import { useState } from "react";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type {
  BookAnalysisForeshadowingItem,
  BookAnalysisPacingBeat,
} from "@ai-novel/shared/types/bookAnalysis";

export function BookAnalysisPacingCurve({ beats }: { beats: BookAnalysisPacingBeat[] }) {
  useUiTranslation("bookAnalysis");
  const [selectedIndex, setSelectedIndex] = useState(0);
  if (beats.length === 0) {
    return null;
  }
  const activeIndex = Math.min(selectedIndex, beats.length - 1);
  const activeBeat = beats[activeIndex];

  return (
    <div className="mt-2.5 space-y-3">
      <div className="flex items-end gap-2 overflow-x-auto pb-1 pt-2">
        {beats.map((beat, index) => {
          const selected = index === activeIndex;
          const heightPercent = Math.max(20, Math.min(100, beat.tensionScore * 20));
          const barClass = beat.tensionScore >= 5
            ? "bg-primary"
            : beat.tensionScore >= 4
              ? "bg-primary/75"
              : beat.tensionScore >= 3
                ? "bg-primary/50"
                : "bg-muted-foreground/30";
          return (
            <button
              key={`${beat.segmentLabel}-${index}`}
              type="button"
              onClick={() => setSelectedIndex(index)}
              className={`group flex min-w-[60px] flex-1 flex-col items-center gap-1.5 rounded-lg px-1.5 py-2 text-center transition-colors ${
                selected ? "bg-background ring-1 ring-primary/30" : "hover:bg-background/60"
              }`}
              title={`${beat.segmentLabel} · ${beat.emotionTone}`}
            >
              <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                {beat.tensionScore}
              </span>
              <div className="flex h-16 w-full max-w-[28px] items-end rounded-md bg-muted/60 p-0.5">
                <div
                  className={`w-full rounded-sm transition-all ${barClass}`}
                  style={{ height: `${heightPercent}%` }}
                />
              </div>
              <span className={`line-clamp-1 w-full text-[11px] ${selected ? "font-medium text-foreground" : "text-muted-foreground"}`}>
                {beat.segmentLabel}
              </span>
            </button>
          );
        })}
      </div>

      {activeBeat ? (
        <div className="rounded-xl bg-background/85 px-3.5 py-3 text-xs leading-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-foreground">{activeBeat.segmentLabel}</span>
            <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
              <UiText namespace="bookAnalysis" messageKey="pacingTensionScore" values={{ score: activeBeat.tensionScore }} />
            </span>
            <span className="rounded-md bg-muted/70 px-2 py-0.5 text-[11px] text-foreground">
              {activeBeat.emotionTone}
            </span>
            {activeBeat.payoffType ? (
              <span className="rounded-md bg-success/15 px-2 py-0.5 text-[11px] text-success">
                {activeBeat.payoffType}
              </span>
            ) : null}
          </div>
          <p className="mt-1.5 text-[13px] leading-6 text-foreground/90">{activeBeat.summary}</p>
        </div>
      ) : null}
      <p className="text-[11px] text-muted-foreground">{uiI18n.t("pacingCurveHint", { ns: "bookAnalysis" })}</p>
    </div>
  );
}

export function BookAnalysisForeshadowingLedger({ items }: { items: BookAnalysisForeshadowingItem[] }) {
  useUiTranslation("bookAnalysis");
  if (items.length === 0) {
    return null;
  }

  return (
    <ul className="mt-2.5 divide-y divide-border/35 rounded-xl bg-background/80 px-3.5">
      {items.map((item, index) => {
        const resolved = item.status === "resolved";
        return (
          <li key={`${item.clue}-${index}`} className="py-2.5 first:pt-3 last:pb-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <span className="min-w-0 flex-1 text-[13px] leading-6 text-foreground">{item.clue}</span>
              <span
                className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                  resolved
                    ? "bg-success/15 text-success"
                    : "bg-warning/15 text-warning"
                }`}
              >
                {resolved
                  ? uiI18n.t("foreshadowingResolved", { ns: "bookAnalysis" })
                  : uiI18n.t("foreshadowingUnresolved", { ns: "bookAnalysis" })}
              </span>
            </div>
            {item.plantedAt || item.resolvedAt || item.note ? (
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                {item.plantedAt ? (
                  <span>
                    <UiText namespace="bookAnalysis" messageKey="foreshadowingPlantedAt" values={{ value: item.plantedAt }} />
                  </span>
                ) : null}
                {item.resolvedAt ? (
                  <span>
                    <UiText namespace="bookAnalysis" messageKey="foreshadowingResolvedAt" values={{ value: item.resolvedAt }} />
                  </span>
                ) : null}
                {item.note ? <span>{item.note}</span> : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
