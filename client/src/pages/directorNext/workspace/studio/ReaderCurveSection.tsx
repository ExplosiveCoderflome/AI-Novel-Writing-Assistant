import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertCircle, BookOpenCheck, Loader2, Sparkles } from "lucide-react";
import type { IndependentReaderRunResult, ReaderPersonaType } from "@ai-novel/shared/types/novel";
import { runNovelIndependentReader } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";

interface ReaderCurveSectionProps {
  novelId: string;
  maxReadableChapterOrder: number;
  preview?: boolean;
  onHandoffToBookEdit?: (prompt: string) => void;
  rangePrefill?: {
    fromChapterOrder: number;
    toChapterOrder: number;
    nonce: number;
  } | null;
}

export function ReaderCurveSection({
  novelId,
  maxReadableChapterOrder,
  preview = false,
  onHandoffToBookEdit,
  rangePrefill = null,
}: ReaderCurveSectionProps) {
  const { t } = useTranslation("directorNext");
  const llm = useLLMStore();
  const [persona, setPersona] = useState<ReaderPersonaType>("target_reader");
  const [fromOrder, setFromOrder] = useState(1);
  const [toOrder, setToOrder] = useState(() => Math.max(1, Math.min(maxReadableChapterOrder || 1, 10)));
  const [result, setResult] = useState<IndependentReaderRunResult | null>(null);

  useEffect(() => {
    if (!rangePrefill) return;
    const safeFrom = Math.max(1, Math.min(rangePrefill.fromChapterOrder, maxReadableChapterOrder || 1));
    const safeTo = Math.max(safeFrom, Math.min(rangePrefill.toChapterOrder, maxReadableChapterOrder || safeFrom));
    setFromOrder(safeFrom);
    setToOrder(safeTo);
  }, [rangePrefill?.nonce, maxReadableChapterOrder]);

  const runMutation = useMutation({
    mutationFn: async () => {
      const safeFrom = Math.max(1, Math.min(fromOrder, maxReadableChapterOrder));
      const safeTo = Math.max(safeFrom, Math.min(toOrder, maxReadableChapterOrder));
      const response = await runNovelIndependentReader(novelId, {
        fromChapterOrder: safeFrom,
        toChapterOrder: safeTo,
        persona,
        mode: "cumulative_chapter_read",
        includeCurveDiagnosis: safeTo - safeFrom + 1 >= 3,
        provider: llm.provider,
        model: llm.model,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.reader.runError"));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setResult(data);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.reader.runError"));
    },
  });

  if (maxReadableChapterOrder < 1) {
    return (
      <p className="rounded-lg bg-muted/40 px-4 py-6 text-sm text-muted-foreground">
        {t("readerStudio.reader.noReadableChapters")}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4 rounded-lg bg-muted/35 p-4">
        <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
          <span>{t("readerStudio.reader.personaLabel")}</span>
          <select
            value={persona}
            disabled={preview || runMutation.isPending}
            onChange={(e) => setPersona(e.target.value as ReaderPersonaType)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
          >
            <option value="target_reader">{t("readerStudio.reader.personaTarget")}</option>
            <option value="senior_editor">{t("readerStudio.reader.personaEditor")}</option>
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
          <span>{t("readerStudio.reader.fromChapter")}</span>
          <input
            type="number"
            min={1}
            max={maxReadableChapterOrder}
            value={fromOrder}
            disabled={preview || runMutation.isPending}
            onChange={(e) => setFromOrder(Math.max(1, Number(e.target.value) || 1))}
            className="h-9 w-24 rounded-md border border-input bg-background px-3 text-sm text-foreground tabular-nums"
          />
        </label>

        <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
          <span>{t("readerStudio.reader.toChapter")}</span>
          <input
            type="number"
            min={1}
            max={maxReadableChapterOrder}
            value={toOrder}
            disabled={preview || runMutation.isPending}
            onChange={(e) => setToOrder(Math.max(1, Number(e.target.value) || 1))}
            className="h-9 w-24 rounded-md border border-input bg-background px-3 text-sm text-foreground tabular-nums"
          />
        </label>

        <Button
          type="button"
          size="sm"
          className="h-9 gap-1.5"
          disabled={preview || runMutation.isPending}
          onClick={() => runMutation.mutate()}
        >
          {runMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <BookOpenCheck className="size-4" />}
          <span>{runMutation.isPending ? t("readerStudio.reader.running") : t("readerStudio.reader.runAction")}</span>
        </Button>
      </div>

      {result ? (
        <div className="space-y-6">
          <p className="rounded-md bg-muted/40 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
            {result.disclaimer}
          </p>

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.reader.curveHeading")}</h3>
            {result.curveInsufficientDataReason ? (
              <p className="text-xs text-muted-foreground">{result.curveInsufficientDataReason}</p>
            ) : (
              <div className="h-56 w-full rounded-lg bg-muted/25 p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={result.readingCurve}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="chapterOrder" tick={{ fontSize: 12 }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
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
            )}
          </section>

          {result.dropZones.length > 0 ? (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.reader.dropZonesHeading")}</h3>
              <div className="divide-y divide-border/60 rounded-lg bg-amber-50/50 dark:bg-amber-950/20">
                {result.dropZones.map((zone) => (
                  <div key={`${zone.startChapterOrder}-${zone.endChapterOrder}`} className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <AlertCircle className="size-4 text-amber-600" />
                        <span>
                          {t("readerStudio.reader.dropZoneRange", {
                            start: zone.startChapterOrder,
                            end: zone.endChapterOrder,
                            score: zone.averageInterest,
                          })}
                        </span>
                      </div>
                      {onHandoffToBookEdit && !preview ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => onHandoffToBookEdit(zone.suggestedBookEditBrief)}
                        >
                          <Sparkles className="size-3.5" />
                          <span>{t("readerStudio.reader.handoffToBookEdit")}</span>
                        </Button>
                      ) : null}
                    </div>
                    <ul className="list-disc space-y-1 pl-5 text-xs leading-5 text-muted-foreground">
                      {zone.rootCauses.map((cause, idx) => <li key={idx}>{cause}</li>)}
                    </ul>
                    <p className="text-xs text-foreground/90">{zone.suggestedBookEditBrief}</p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.reader.chapterNotesHeading")}</h3>
            <div className="divide-y divide-border/60">
              {result.chapterMemories.map((mem) => (
                <article key={mem.chapterId} className="space-y-2 py-4 first:pt-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="text-sm font-medium text-foreground">
                      {t("readerStudio.reader.chapterTitleLine", { order: mem.chapterOrder, title: mem.chapterTitle })}
                    </h4>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {t("readerStudio.reader.interestSeries")} {mem.continueReadingInterest}/100 · {t("readerStudio.reader.fatigueSeries")} {mem.fatigueLevel}/10
                    </span>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">{mem.emotionalShift} — {mem.continueReadingReason}</p>
                  {mem.understoodEvents.length > 0 ? (
                    <p className="text-xs leading-5 text-foreground/90">
                      <span className="font-medium">{t("readerStudio.reader.understoodLabel")}{t("readerStudio.punctuation.colon")}</span>
                      {mem.understoodEvents.join(t("readerStudio.punctuation.semicolon"))}
                    </p>
                  ) : null}
                  {mem.openQuestions.length > 0 ? (
                    <p className="text-xs leading-5 text-foreground/90">
                      <span className="font-medium">{t("readerStudio.reader.questionsLabel")}{t("readerStudio.punctuation.colon")}</span>
                      {mem.openQuestions.join(t("readerStudio.punctuation.semicolon"))}
                    </p>
                  ) : null}
                  {mem.speculationsAndMisunderstandings.length > 0 ? (
                    <p className="text-xs leading-5 text-muted-foreground">
                      <span className="font-medium text-foreground/80">{t("readerStudio.reader.speculationsLabel")}{t("readerStudio.punctuation.colon")}</span>
                      {mem.speculationsAndMisunderstandings.join(t("readerStudio.punctuation.semicolon"))}
                    </p>
                  ) : null}
                  {mem.verifiedQuotes.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="text-xs font-medium text-muted-foreground">{t("readerStudio.reader.verifiedQuotesLabel")}{t("readerStudio.punctuation.colon")}</span>
                      {mem.verifiedQuotes.map((q, idx) => (
                        <span key={idx} className="rounded bg-muted/60 px-2 py-0.5 text-xs text-foreground">
                          {t("readerStudio.punctuation.quoteOpen")}{q.exactQuote}{t("readerStudio.punctuation.quoteClose")}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {mem.rejectedUnverifiedQuotes.length > 0 ? (
                    <p className="text-xs text-muted-foreground/80">
                      {t("readerStudio.reader.rejectedQuotesNotice", { count: mem.rejectedUnverifiedQuotes.length })}
                    </p>
                  ) : null}
                </article>
              ))}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
