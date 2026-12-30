import { AlertCircle, ChevronUp, Sparkles, TrendingUp } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type {
  ReadingCurvePoint,
  ReadingFatigueDropZone,
} from "@ai-novel/shared/types/novel";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";

export interface ChapterReadingCurveBannerProps {
  readingCurve: ReadingCurvePoint[];
  dropZones: ReadingFatigueDropZone[];
  activeChapterId: string;
  activeChapterOrder: number;
  preview?: boolean;
  onSelectChapter: (chapterId: string, chapterOrder: number) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
  onCollapse: () => void;
}

/**
 * Compact collapsible cross-chapter reading curve strip docked above ChapterReader
 * when the author is in companion Reader Review mode. Clicking any chapter point
 * switches both the manuscript and the right-hand reader notes in lockstep.
 */
export function ChapterReadingCurveBanner({
  readingCurve,
  dropZones,
  activeChapterId,
  activeChapterOrder,
  preview = false,
  onSelectChapter,
  onHandoffToBookEdit,
  onCollapse,
}: ChapterReadingCurveBannerProps) {
  const { t } = useTranslation("directorNext");

  if (readingCurve.length === 0) return null;

  return (
    <section
      aria-label={t("readerStudio.reader.curveHeading")}
      className="shrink-0 border-b border-border/60 bg-muted/20 px-4 py-3 sm:px-6"
    >
      <div className="mx-auto max-w-4xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <TrendingUp className="size-3.5 text-primary" aria-hidden="true" />
            <span>{t("readerStudio.inspector.proseCurveTitle", { count: readingCurve.length })}</span>
            <span className="font-normal text-muted-foreground">
              {t("readerStudio.inspector.proseCurveHint")}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={onCollapse}
          >
            <ChevronUp className="size-3.5" aria-hidden="true" />
            <span>{t("readerStudio.inspector.collapseCurve")}</span>
          </Button>
        </div>

        {readingCurve.length >= 3 ? (
          <div className="h-36 w-full rounded-lg bg-background/80 p-2">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={readingCurve}
                onClick={(state) => {
                  const idx = typeof state?.activeTooltipIndex === "number" ? state.activeTooltipIndex : -1;
                  const point = idx >= 0 ? readingCurve[idx] : null;
                  if (point) {
                    onSelectChapter(point.chapterId, point.chapterOrder);
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="chapterOrder" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} width={30} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="interestScore"
                  name={t("readerStudio.reader.interestSeries")}
                  stroke="hsl(var(--primary))"
                  fill="hsl(var(--primary) / 0.16)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : null}

        {/* Interactive chapter jump chips for precise 1-click chapter switching */}
        <div className="flex flex-wrap items-center gap-1.5">
          {readingCurve.map((point) => {
            const isCurrent = point.chapterId === activeChapterId || point.chapterOrder === activeChapterOrder;
            return (
              <button
                key={point.chapterId}
                type="button"
                onClick={() => onSelectChapter(point.chapterId, point.chapterOrder)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors ${
                  isCurrent
                    ? "bg-primary text-primary-foreground font-medium"
                    : "bg-background/80 text-foreground/85 hover:bg-muted"
                }`}
              >
                <span>{t("readerStudio.inspector.chapterShortLabel", { order: point.chapterOrder })}</span>
                <span className={`tabular-nums ${isCurrent ? "text-primary-foreground/85" : "text-muted-foreground"}`}>
                  {point.interestScore}
                </span>
              </button>
            );
          })}
        </div>

        {dropZones.length > 0 ? (
          <div className="space-y-1.5 rounded-lg bg-amber-500/8 px-3 py-2 text-xs">
            {dropZones.map((zone) => (
              <div
                key={`${zone.startChapterOrder}-${zone.endChapterOrder}`}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex min-w-0 items-center gap-1.5 text-foreground">
                  <AlertCircle className="size-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                  <span className="font-medium">
                    {t("readerStudio.reader.dropZoneRange", {
                      start: zone.startChapterOrder,
                      end: zone.endChapterOrder,
                      score: zone.averageInterest,
                    })}
                  </span>
                  {zone.rootCauses[0] ? (
                    <span className="truncate text-muted-foreground">— {zone.rootCauses[0]}</span>
                  ) : null}
                </div>
                {onHandoffToBookEdit && !preview ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 gap-1 px-2 text-xs text-primary hover:bg-primary/10"
                    onClick={() => onHandoffToBookEdit(zone.suggestedBookEditBrief)}
                  >
                    <Sparkles className="size-3" aria-hidden="true" />
                    <span>{t("readerStudio.reader.handoffToBookEdit")}</span>
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
