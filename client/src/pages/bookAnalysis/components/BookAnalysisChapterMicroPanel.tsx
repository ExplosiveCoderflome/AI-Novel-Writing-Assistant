import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Microscope, RefreshCw } from "lucide-react";
import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type { BookAnalysisChapterMicroResult } from "@ai-novel/shared/types/bookAnalysis";
import type { DocumentChapter } from "@ai-novel/shared/types/knowledge";
import { analyzeBookAnalysisChapterMicro, listBookAnalysisChapterMicro } from "@/api/bookAnalysis";
import { Button } from "@/components/ui/button";

interface BookAnalysisChapterMicroPanelProps {
  analysisId: string;
  chapters: DocumentChapter[];
  disabled?: boolean;
}

const MAX_SELECTED_CHAPTERS = 3;

export default function BookAnalysisChapterMicroPanel({
  analysisId,
  chapters,
  disabled = false,
}: BookAnalysisChapterMicroPanelProps) {
  useUiTranslation("bookAnalysis");
  const queryClient = useQueryClient();
  const sortedChapters = useMemo(
    () => [...chapters].sort((a, b) => a.chapterIndex - b.chapterIndex),
    [chapters],
  );
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [reanalyzingIndex, setReanalyzingIndex] = useState<number | null>(null);

  const microQueryKey = ["book-analysis", analysisId, "chapter-micro"] as const;
  const microQuery = useQuery({
    queryKey: microQueryKey,
    queryFn: () => listBookAnalysisChapterMicro(analysisId),
    enabled: Boolean(analysisId),
  });

  const analyzeMutation = useMutation({
    mutationFn: (payload: { chapterIndices: number[]; regenerate?: boolean }) =>
      analyzeBookAnalysisChapterMicro(analysisId, payload),
    onSuccess: (response) => {
      queryClient.setQueryData(microQueryKey, response);
      void queryClient.invalidateQueries({ queryKey: ["book-analysis", analysisId] });
      setReanalyzingIndex(null);
    },
    onError: () => {
      setReanalyzingIndex(null);
    },
  });

  const microList: BookAnalysisChapterMicroResult[] = microQuery.data?.data ?? [];
  const analyzedSet = useMemo(
    () => new Set(microList.map((item) => item.chapterIndex)),
    [microList],
  );

  const toggleChapter = (chapterIndex: number) => {
    setSelectedIndices((current) => {
      if (current.includes(chapterIndex)) {
        return current.filter((item) => item !== chapterIndex);
      }
      if (current.length >= MAX_SELECTED_CHAPTERS) {
        return [...current.slice(1), chapterIndex];
      }
      return [...current, chapterIndex].sort((a, b) => a - b);
    });
  };

  const pickFirstThree = () => {
    setSelectedIndices(sortedChapters.slice(0, MAX_SELECTED_CHAPTERS).map((chapter) => chapter.chapterIndex));
  };

  const pickEnding = () => {
    const last = sortedChapters.at(-1);
    if (last) {
      setSelectedIndices([last.chapterIndex]);
    }
  };

  const handleAnalyzeSelected = () => {
    if (selectedIndices.length === 0 || analyzeMutation.isPending || disabled) {
      return;
    }
    analyzeMutation.mutate({ chapterIndices: selectedIndices, regenerate: false });
  };

  const handleReanalyze = (chapterIndex: number) => {
    if (analyzeMutation.isPending || disabled) {
      return;
    }
    setReanalyzingIndex(chapterIndex);
    analyzeMutation.mutate({ chapterIndices: [chapterIndex], regenerate: true });
  };

  return (
    <section className="space-y-5">
      <div className="space-y-4 rounded-2xl bg-muted/25 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {uiI18n.t("chapterMicroTitle", { ns: "bookAnalysis" })}
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-muted-foreground">
              {uiI18n.t("chapterMicroDescription", { ns: "bookAnalysis" })}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {sortedChapters.length > 0 ? (
              <>
                <Button type="button" size="sm" variant="secondary" disabled={disabled || analyzeMutation.isPending} onClick={pickFirstThree}>
                  {uiI18n.t("chapterMicroPickFirstThree", { ns: "bookAnalysis" })}
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={disabled || analyzeMutation.isPending} onClick={pickEnding}>
                  {uiI18n.t("chapterMicroPickEnding", { ns: "bookAnalysis" })}
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {sortedChapters.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {uiI18n.t("chapterMicroNoChapters", { ns: "bookAnalysis" })}
          </p>
        ) : (
          <div className="space-y-3">
            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto pr-1">
              {sortedChapters.map((chapter) => {
                const selected = selectedIndices.includes(chapter.chapterIndex);
                const analyzed = analyzedSet.has(chapter.chapterIndex);
                return (
                  <button
                    key={chapter.id}
                    type="button"
                    disabled={disabled || analyzeMutation.isPending}
                    onClick={() => toggleChapter(chapter.chapterIndex)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                      selected
                        ? "bg-primary/10 font-medium text-primary ring-1 ring-primary/35"
                        : "bg-background/85 text-foreground hover:bg-background"
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${analyzed ? "bg-success" : "bg-muted-foreground/35"}`} aria-hidden="true" />
                    <span className="max-w-[180px] truncate">
                      {uiI18n.t("chapterNumber", { ns: "bookAnalysis", value1: chapter.chapterIndex + 1 })} · {chapter.title}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/40 pt-3">
              <span className="text-xs tabular-nums text-muted-foreground">
                <UiText namespace="bookAnalysis" messageKey="chapterMicroSelectedCount" values={{ count: selectedIndices.length }} />
              </span>
              <Button
                type="button"
                size="sm"
                disabled={disabled || selectedIndices.length === 0 || analyzeMutation.isPending}
                onClick={handleAnalyzeSelected}
              >
                {analyzeMutation.isPending && reanalyzingIndex === null ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Microscope className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                )}
                {analyzeMutation.isPending && reanalyzingIndex === null
                  ? uiI18n.t("chapterMicroRunning", { ns: "bookAnalysis" })
                  : uiI18n.t("chapterMicroStart", { ns: "bookAnalysis" })}
              </Button>
            </div>
          </div>
        )}

        {analyzeMutation.isError ? (
          <p role="alert" className="text-xs text-destructive">
            {analyzeMutation.error instanceof Error ? analyzeMutation.error.message : uiI18n.t("display.detailLoadError", { ns: "bookAnalysis" })}
          </p>
        ) : null}
      </div>

      {microQuery.isLoading ? (
        <div className="flex items-center gap-2 px-1 py-4 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {uiI18n.t("loadingBookAnalysis", { ns: "bookAnalysis" })}
        </div>
      ) : microList.length === 0 ? (
        <div className="rounded-2xl bg-muted/15 px-5 py-8 text-center text-xs leading-6 text-muted-foreground">
          {uiI18n.t("chapterMicroEmpty", { ns: "bookAnalysis" })}
        </div>
      ) : (
        <div className="space-y-6">
          {microList.map((item) => (
            <article key={item.chapterIndex} className="space-y-4 border-t border-border/50 pt-5 first:border-t-0 first:pt-0">
              <header className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <h3 className="text-base font-semibold text-foreground">
                    {uiI18n.t("chapterNumber", { ns: "bookAnalysis", value1: item.chapterIndex + 1 })} · {item.chapterTitle}
                  </h3>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    <UiText namespace="bookAnalysis" messageKey="characterCountLabel" values={{ charCount: formatNumber(item.charCount) }} />
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disabled || analyzeMutation.isPending}
                  onClick={() => handleReanalyze(item.chapterIndex)}
                >
                  {analyzeMutation.isPending && reanalyzingIndex === item.chapterIndex ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {uiI18n.t("chapterMicroReanalyze", { ns: "bookAnalysis" })}
                </Button>
              </header>

              <div className="rounded-xl bg-muted/25 px-4 py-3">
                <div className="text-xs font-medium text-muted-foreground">
                  {uiI18n.t("chapterMicroOpening300", { ns: "bookAnalysis" })}
                </div>
                <p className="mt-1.5 max-w-[76ch] text-sm leading-7 text-foreground">{item.openingHook300}</p>
              </div>

              {item.conflictCycle.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("chapterMicroConflictCycle", { ns: "bookAnalysis" })}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {item.conflictCycle.map((step, index) => (
                      <span key={`${step}-${index}`} className="rounded-lg bg-muted/40 px-3 py-1.5 text-xs leading-5 text-foreground">
                        {step}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="space-y-2.5">
                <div className="text-xs font-medium text-muted-foreground">
                  {uiI18n.t("chapterMicroScenes", { ns: "bookAnalysis" })}
                </div>
                <div className="divide-y divide-border/40 rounded-xl bg-muted/15 px-4">
                  {item.scenes.map((scene, index) => (
                    <div key={`${scene.sceneLabel}-${index}`} className="space-y-1.5 py-3">
                      <div className="text-sm font-medium text-foreground">{scene.sceneLabel}</div>
                      <div className="grid gap-2 text-xs leading-6 sm:grid-cols-2">
                        <div>
                          <span className="font-medium text-muted-foreground">{uiI18n.t("chapterMicroSceneGoal", { ns: "bookAnalysis" })}：</span>
                          <span className="text-foreground/90">{scene.goal}</span>
                        </div>
                        <div>
                          <span className="font-medium text-muted-foreground">{uiI18n.t("chapterMicroSceneConflict", { ns: "bookAnalysis" })}：</span>
                          <span className="text-foreground/90">{scene.conflict}</span>
                        </div>
                        <div>
                          <span className="font-medium text-muted-foreground">{uiI18n.t("chapterMicroSceneTurn", { ns: "bookAnalysis" })}：</span>
                          <span className="text-foreground/90">{scene.turnOrPayoff}</span>
                        </div>
                        <div>
                          <span className="font-medium text-muted-foreground">{uiI18n.t("chapterMicroSceneTechnique", { ns: "bookAnalysis" })}：</span>
                          <span className="text-foreground/90">{scene.technique}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {(item.infoRevealCraft.length > 0 || item.dialogueAndSubtext.length > 0) ? (
                <div className="grid gap-4 md:grid-cols-2">
                  {item.infoRevealCraft.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-muted-foreground">
                        {uiI18n.t("chapterMicroInfoReveal", { ns: "bookAnalysis" })}
                      </div>
                      <ul className="space-y-1.5">
                        {item.infoRevealCraft.map((line, index) => (
                          <li key={index} className="flex items-start gap-2 text-[13px] leading-6 text-foreground/90">
                            <span className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {item.dialogueAndSubtext.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-muted-foreground">
                        {uiI18n.t("chapterMicroDialogue", { ns: "bookAnalysis" })}
                      </div>
                      <ul className="space-y-1.5">
                        {item.dialogueAndSubtext.map((line, index) => (
                          <li key={index} className="flex items-start gap-2 text-[13px] leading-6 text-foreground/90">
                            <span className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="grid gap-4 rounded-xl bg-muted/25 p-4 md:grid-cols-2">
                <div>
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("chapterMicroEndingHook", { ns: "bookAnalysis" })}
                  </div>
                  <p className="mt-1.5 text-[13px] leading-6 text-foreground">{item.endingHookFormula}</p>
                </div>
                <div>
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("chapterMicroTakeaways", { ns: "bookAnalysis" })}
                  </div>
                  <ul className="mt-1.5 space-y-1.5">
                    {item.reusableTakeaways.map((takeaway, index) => (
                      <li key={index} className="flex items-start gap-2 text-[13px] leading-6 text-foreground">
                        <span className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-success" aria-hidden="true" />
                        <span>{takeaway}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
