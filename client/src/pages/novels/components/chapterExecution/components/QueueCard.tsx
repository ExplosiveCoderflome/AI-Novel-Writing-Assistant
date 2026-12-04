import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber } from "@/i18n";
import type { Chapter } from "@ai-novel/shared/types/novel";
import { Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {chapterStatusDescription,chapterStatusLabel,chapterSuggestedActionLabel,resolveChapterQueuePreview} from "../presentation/labels";
import {canRemoveEmptyManualChapter,resolveDisplayedChapterStatus} from "../domain/chapterState";
import {parseRiskFlags} from "../presentation/risks";
import {type QueueFilterKey,type QueueFilterOption} from "../domain/types";

interface ChapterExecutionQueueCardProps {
  chapters: Chapter[];
  selectedChapterId: string;
  queueFilter: QueueFilterKey;
  queueFilters: QueueFilterOption[];
  streamingChapterId?: string | null;
  streamingPhase?: "streaming" | "finalizing" | "completed" | null;
  repairStreamingChapterId?: string | null;
  onQueueFilterChange: (filter: QueueFilterKey) => void;
  onSelectChapter: (chapterId: string) => void;
  onRemoveChapter: (chapter: Chapter) => void;
  removingChapterId?: string | null;
}

export default function ChapterExecutionQueueCard(props: ChapterExecutionQueueCardProps) {
  useUiTranslation("novelChapterExecution");
  const {
    chapters,
    selectedChapterId,
    queueFilter,
    queueFilters,
    streamingChapterId,
    streamingPhase,
    repairStreamingChapterId,
    onQueueFilterChange,
    onSelectChapter,
    onRemoveChapter,
    removingChapterId,
  } = props;

  return (
    <Card className="flex h-full min-h-0 flex-col overflow-hidden border-border/70 lg:sticky lg:top-4">
      <CardHeader className="gap-3 border-b bg-gradient-to-b from-muted/30 to-background pb-4">
        <div className="space-y-1">
          <CardTitle className="text-base">{uiI18n.t("chapterQueue", {ns: "novelChapterExecution"})}</CardTitle>
          <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("selectAChapterAndCheckItsPreparationWritingAnd", {ns: "novelChapterExecution"})}</p>
        </div>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span><UiText namespace="novelChapterExecution" messageKey="visibleChapters" values={{length: (chapters.length)}} /></span>
          <span><UiText namespace="novelChapterExecution" messageKey="filter" values={{value1: (queueFilters.find((item) => item.key === queueFilter)?.label ?? uiI18n.t("all", {ns: "novelChapterExecution"}))}} /></span>
        </div>
        <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <div className="flex min-w-max gap-2">
            {queueFilters.map((filter) => (
              <Button
                key={filter.key}
                size="sm"
                variant={queueFilter === filter.key ? "default" : "outline"}
                className="h-8 shrink-0 rounded-full px-3 text-xs"
                onClick={() => onQueueFilterChange(filter.key)}
              >
                {filter.label} {formatNumber(filter.count)}
              </Button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col pb-4 pt-4">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {chapters.length === 0 ? (
            <div className="rounded-xl border border-dashed p-4 text-xs leading-6 text-muted-foreground">{uiI18n.t("noChaptersMatchThisFilter", {ns: "novelChapterExecution"})}</div>
          ) : (
            chapters.map((chapter) => {
              const chapterRisks = parseRiskFlags(chapter.riskFlags);
              const isSelected = selectedChapterId === chapter.id;
              const isStreamingTarget = streamingChapterId === chapter.id;
              const isRepairTarget = repairStreamingChapterId === chapter.id;
              const displayedStatus = resolveDisplayedChapterStatus(chapter);
              const canRemove = canRemoveEmptyManualChapter(chapter);
              const isRemoving = removingChapterId === chapter.id;

              return (
                <div
                  key={chapter.id}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    isSelected
                      ? "border-primary bg-primary/5 shadow-sm"
                      : "border-border/70 bg-background hover:border-primary/30 hover:bg-muted/35"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectChapter(chapter.id)}
                    className="w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-2">
                        <div className="text-sm font-semibold leading-6 text-foreground"><UiText namespace="novelChapterExecution" messageKey="chapter" values={{order: (chapter.order), value2: (chapter.title || uiI18n.t("untitledChapter", {ns: "novelChapterExecution"}))}} /></div>
                        <div className="line-clamp-2 text-xs leading-6 text-muted-foreground">
                          {resolveChapterQueuePreview(chapter)}
                        </div>
                      </div>
                      <Badge
                        variant={isSelected ? "default" : "outline"}
                        className="min-w-[60px] shrink-0 justify-center rounded-full px-2 py-1 text-[11px]"
                        title={chapterStatusDescription(displayedStatus)}
                        aria-label={chapterStatusDescription(displayedStatus)}
                      >
                        {chapterStatusLabel(displayedStatus)}
                      </Badge>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {isStreamingTarget ? (
                        <Badge className="rounded-full px-2 py-1 text-[11px]">
                          {streamingPhase === "finalizing" ? uiI18n.t("finalizing", {ns: "novelChapterExecution"}) : uiI18n.t("writing", {ns: "novelChapterExecution"})}
                        </Badge>
                      ) : null}
                      {isRepairTarget ? (
                        <Badge variant="secondary" className="rounded-full px-2 py-1 text-[11px]">{uiI18n.t("revising2", {ns: "novelChapterExecution"})}</Badge>
                      ) : null}
                      {chapterRisks.slice(0, 2).map((risk) => (
                        <Badge key={`${chapter.id}-${risk}`} variant="secondary" className="rounded-full px-2 py-1 text-[11px]">
                          {risk}
                        </Badge>
                      ))}
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-muted/25 p-3 text-[11px] text-muted-foreground">
                      <div>
                        <div>{uiI18n.t("nextStep", {ns: "novelChapterExecution"})}</div>
                        <div className="mt-1 font-medium text-foreground">{chapterSuggestedActionLabel(chapter)}</div>
                      </div>
                      <div>
                        <div>{uiI18n.t("characterCount", {ns: "novelChapterExecution"})}</div>
                        <div className="mt-1 font-medium text-foreground">{formatNumber(chapter.content?.length ?? 0)}</div>
                      </div>
                    </div>
                  </button>
                  {canRemove ? (
                    <div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="mt-3 h-8 w-full justify-center text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        disabled={isRemoving}
                        onClick={() => onRemoveChapter(chapter)}
                      >
                        <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
                        {isRemoving ? uiI18n.t("removing", {ns: "novelChapterExecution"}) : uiI18n.t("removeEmptyChapter", {ns: "novelChapterExecution"})}
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </CardContent>
    </Card>
  );
}
