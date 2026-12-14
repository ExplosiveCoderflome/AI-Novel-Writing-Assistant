import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { WriteGuardSummary } from "@ai-novel/shared/types/writeGuard";
import { WriteGuardSummaryNotice } from "@/components/common/WriteGuardSummaryNotice";
import { polishNovelVolumeChapterTitles } from "@/api/novel/volumes";
import { queryKeys } from "@/api/queryKeys";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { useLLMStore } from "@/store/llmStore";
import { Trash2 } from "lucide-react";
import {
  getChapterExecutionDetailStatus,
  hasChapterExecutionDetail,
} from "../../../chapterDetailPlanning.shared";
import {
  chapterMatchesBeat,
  getBeatExpectedChapterCount,
} from "../plan";
import { formatBeatUiLabel as formatBeatDisplayLabel } from "../presentation";
import type { StructuredTabViewProps } from "../../NovelEditView.types";

type StructuredVolume = StructuredTabViewProps["volumes"][number];
type StructuredChapter = StructuredVolume["chapters"][number];
type StructuredBeatSheet = StructuredTabViewProps["beatSheets"][number];
type StructuredBeat = StructuredBeatSheet["beats"][number];

interface StructuredChapterListCardProps {
  novelId?: string;
  selectedVolume: StructuredVolume;
  selectedBeat: StructuredBeat | null;
  selectedBeatKey: string;
  selectedBeatSheet: StructuredBeatSheet | null;
  selectedVolumeChapters: StructuredChapter[];
  visibleChapters: StructuredChapter[];
  selectedChapter: StructuredChapter | null;
  draftedChapterIds: Set<string>;
  visibleRefinedChapterCount: number;
  selectedVolumeRequiredChapterCount: number;
  selectedVolumeNeedsChapterExpansion: boolean;
  isGeneratingChapterList: boolean;
  chapterListProgress: StructuredTabViewProps["chapterListProgress"];
  generatingChapterListVolumeId: string;
  generatingChapterListBeatKey: string;
  generatingChapterListMode: StructuredTabViewProps["generatingChapterListMode"];
  locked: boolean;
  onGenerateChapterList: StructuredTabViewProps["onGenerateChapterList"];
  onRemoveChapter: StructuredTabViewProps["onRemoveChapter"];
  onSelectBeatKey: (beatKey: string) => void;
  onSelectChapter: (chapterId: string) => void;
}

function renderChapterDetailStatusBadge(chapter: StructuredChapter) {
  const status = getChapterExecutionDetailStatus(chapter);
  if (status === "complete") {
    return <Badge variant="secondary">{uiI18n.t("refined", {ns: "novelStructuredChapterListCard"})}</Badge>;
  }
  if (status === "partial") {
    return <Badge>{uiI18n.t("refining", {ns: "novelStructuredChapterListCard"})}</Badge>;
  }
  return <Badge variant="outline">{uiI18n.t("needsRefinement", {ns: "novelStructuredChapterListCard"})}</Badge>;
}

function isBeatGroupComplete(group: {
  expectedCount: number;
  chapters: StructuredChapter[];
}): boolean {
  if (group.expectedCount <= 0) {
    return group.chapters.length > 0;
  }
  return group.chapters.length === group.expectedCount;
}

function chapterHasDraftContent(chapter: StructuredChapter, draftedChapterIds: Set<string>): boolean {
  return Boolean(
    (chapter.chapterId && draftedChapterIds.has(chapter.chapterId))
    || draftedChapterIds.has(chapter.id),
  );
}

export default function StructuredChapterListCard(props: StructuredChapterListCardProps) {
  useUiTranslation("novelStructuredChapterListCard");
  const {
    novelId,
    selectedVolume,
    selectedBeat,
    selectedBeatKey,
    selectedBeatSheet,
    selectedVolumeChapters,
    visibleChapters,
    selectedChapter,
    draftedChapterIds,
    visibleRefinedChapterCount,
    selectedVolumeRequiredChapterCount,
    selectedVolumeNeedsChapterExpansion,
    isGeneratingChapterList,
    chapterListProgress,
    generatingChapterListVolumeId,
    generatingChapterListBeatKey,
    generatingChapterListMode,
    locked,
    onGenerateChapterList,
    onRemoveChapter,
    onSelectBeatKey,
    onSelectChapter,
  } = props;

  const queryClient = useQueryClient();
  const llm = useLLMStore();
  const [polishGuardSummary, setPolishGuardSummary] = useState<WriteGuardSummary | null>(null);
  const polishableChapters = (selectedBeatKey === "all" ? selectedVolumeChapters : visibleChapters)
    .filter((chapter) => !chapterHasDraftContent(chapter, draftedChapterIds));
  const polishTitlesMutation = useMutation({
    mutationFn: async (overrideChapterOrders?: number[]) => {
      if (!novelId) {
        throw new Error(uiI18n.t("polishChapterTitlesFailed", { ns: "novelStructuredChapterListCard" }));
      }
      const response = await polishNovelVolumeChapterTitles(novelId, selectedVolume.id, {
        provider: llm.provider || undefined,
        model: llm.model || undefined,
        temperature: llm.temperature,
        chapterOrders: overrideChapterOrders ?? (selectedBeatKey === "all"
          ? undefined
          : polishableChapters.map((chapter) => chapter.chapterOrder)),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("polishChapterTitlesFailed", { ns: "novelStructuredChapterListCard" }));
      }
      return response.data;
    },
    onSuccess: async (result) => {
      const skippedCount = result.skippedOrders?.length ?? 0;
      if (result.writeGuardSummary && result.writeGuardSummary.items.length > 0) {
        setPolishGuardSummary(result.writeGuardSummary);
      } else {
        setPolishGuardSummary(null);
      }
      if (novelId && (result.polishedCount > 0 || skippedCount > 0)) {
        queryClient.setQueryData(queryKeys.novels.volumeWorkspace(novelId), {
          success: true,
          message: "Volume workspace updated.",
          data: result.workspace,
        });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.novels.detail(novelId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapters(novelId) }),
        ]);
      }
      toast.success(
        result.polishedCount > 0
          ? (skippedCount > 0
            ? uiI18n.t("polishChapterTitlesPartial", {
              ns: "novelStructuredChapterListCard",
              count: result.polishedCount,
              skipped: skippedCount,
            })
            : uiI18n.t("polishChapterTitlesDone", { ns: "novelStructuredChapterListCard", count: result.polishedCount }))
          : (skippedCount > 0
            ? uiI18n.t("polishChapterTitlesSkippedAll", { ns: "novelStructuredChapterListCard" })
            : uiI18n.t("polishChapterTitlesUnchanged", { ns: "novelStructuredChapterListCard" })),
      );
    },
    onError: (error) => {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : uiI18n.t("polishChapterTitlesFailed", { ns: "novelStructuredChapterListCard" }),
      );
    },
  });

  const isGeneratingCurrentVolume = isGeneratingChapterList && generatingChapterListVolumeId === selectedVolume.id;
  const matchedChapterIds = new Set<string>();
  const beatGroups = (selectedBeatSheet?.beats ?? []).map((beat) => {
    const chapters = selectedVolumeChapters.filter((chapter) => {
      const matches = chapterMatchesBeat(chapter, beat, selectedVolumeChapters);
      if (matches) {
        matchedChapterIds.add(chapter.id);
      }
      return matches;
    });
    return {
      key: beat.key,
      label: formatBeatDisplayLabel(beat),
      chapterSpanHint: beat.chapterSpanHint,
      expectedCount: getBeatExpectedChapterCount(beat),
      chapters,
      hasDraftContent: chapters.some((chapter) => chapterHasDraftContent(chapter, draftedChapterIds)),
      refinedCount: chapters.filter((chapter) => hasChapterExecutionDetail(chapter)).length,
    };
  });
  const unmatchedChapters = selectedVolumeChapters.filter((chapter) => !matchedChapterIds.has(chapter.id));
  const selectedBeatGroup = selectedBeatKey === "all"
    ? null
    : beatGroups.find((group) => group.key === selectedBeatKey) ?? null;
  const nextChapterListGroup = selectedBeatGroup && !isBeatGroupComplete(selectedBeatGroup)
    ? selectedBeatGroup
    : beatGroups.find((group) => !isBeatGroupComplete(group)) ?? null;
  const isGeneratingNextChapterListGroup = Boolean(
    nextChapterListGroup
    && isGeneratingCurrentVolume
    && generatingChapterListMode === "single_beat"
    && generatingChapterListBeatKey === nextChapterListGroup.key,
  );
  const isGeneratingFullVolume = isGeneratingCurrentVolume && generatingChapterListMode === "full_volume";

  function renderBeatStatusBadge(group: typeof beatGroups[number]) {
    const isGeneratingGroup = isGeneratingCurrentVolume
      && (generatingChapterListMode === "full_volume" || generatingChapterListBeatKey === group.key);
    if (isGeneratingGroup) {
      return <Badge>{uiI18n.t("generatingStatus", {ns: "novelStructuredChapterListCard"})}</Badge>;
    }
    if (group.hasDraftContent) {
      return <Badge variant="secondary">{uiI18n.t("lockedByExistingDraft", {ns: "novelStructuredChapterListCard"})}</Badge>;
    }
    if (group.chapters.length === 0) {
      return <Badge variant="outline">{uiI18n.t("pendingGeneration", {ns: "novelStructuredChapterListCard"})}</Badge>;
    }
    if (group.expectedCount > 0 && group.chapters.length !== group.expectedCount) {
      return <Badge variant="outline">{uiI18n.t("retryNeeded", {ns: "novelStructuredChapterListCard"})}</Badge>;
    }
    return <Badge variant="secondary">{uiI18n.t("generated", {ns: "novelStructuredChapterListCard"})}</Badge>;
  }

  return (
    <Card className="border-border/70 bg-background/90">
      <CardHeader className="pb-3">
        <div className="space-y-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <CardTitle className="text-base leading-none">{uiI18n.t("beatAndChapterNavigation", {ns: "novelStructuredChapterListCard"})}</CardTitle>
              <div className="mt-1 text-sm text-muted-foreground">
                {selectedBeat
                  ? uiI18n.t("focusedOnValue1SelectABeatHeaderOrChoose", {ns: "novelStructuredChapterListCard", value1: uiTextValue((formatBeatDisplayLabel(selectedBeat)), "template")})
                  : uiI18n.t("chaptersAreGroupedByBeatSelectABeatHeader", {ns: "novelStructuredChapterListCard"})}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <AiButton
                onClick={() => {
                  if (!nextChapterListGroup) {
                    return;
                  }
                  onGenerateChapterList(selectedVolume.id, {
                    generationMode: "single_beat",
                    targetBeatKey: nextChapterListGroup.key,
                  });
                }}
                disabled={isGeneratingChapterList || locked || !nextChapterListGroup}
              >
                {isGeneratingNextChapterListGroup ? uiI18n.t("generatingStatus_51d362", {ns: "novelStructuredChapterListCard"}) : nextChapterListGroup ? uiI18n.t("generateChaptersForTheNextBeat", {ns: "novelStructuredChapterListCard"}) : uiI18n.t("allBeatsHaveChapters", {ns: "novelStructuredChapterListCard"})}
              </AiButton>
              <AiButton
                variant="outline"
                onClick={() => onGenerateChapterList(selectedVolume.id, { generationMode: "full_volume" })}
                disabled={isGeneratingChapterList || polishTitlesMutation.isPending || locked}
              >
                {isGeneratingFullVolume ? uiI18n.t("generatingTheWholeVolume", {ns: "novelStructuredChapterListCard"}) : uiI18n.t("advancedGenerateAllChapterTitles", {ns: "novelStructuredChapterListCard"})}
              </AiButton>
              {novelId && selectedVolumeChapters.length > 0 ? (
                <AiButton
                  variant="outline"
                  onClick={() => polishTitlesMutation.mutate(undefined)}
                  disabled={isGeneratingChapterList || polishTitlesMutation.isPending || locked || polishableChapters.length === 0}
                >
                  {polishTitlesMutation.isPending
                    ? uiI18n.t("polishingChapterTitles", {ns: "novelStructuredChapterListCard"})
                    : selectedBeatKey === "all"
                      ? uiI18n.t("polishUnwrittenTitles", {ns: "novelStructuredChapterListCard"})
                      : uiI18n.t("polishBeatUnwrittenTitles", {ns: "novelStructuredChapterListCard"})}
                </AiButton>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            <button
              type="button"
              onClick={() => onSelectBeatKey("all")}
              className={cn(
                "rounded-full border px-3 py-1.5 transition-colors",
                selectedBeatKey === "all" ? "border-primary/50 bg-primary/5 text-foreground" : "border-border/70 hover:border-primary/30",
              )}
            >{uiI18n.t("allBeats", {ns: "novelStructuredChapterListCard"})}</button>
            <Badge variant="outline"><UiText namespace="novelStructuredChapterListCard" messageKey="showingLengthNumberLength2NumberChapters" values={{length: (visibleChapters.length), length2: (selectedVolumeChapters.length)}} /></Badge>
            <Badge variant="outline"><UiText namespace="novelStructuredChapterListCard" messageKey="visiblerefinedchaptercountNumberValue2NumberRefined" values={{visibleRefinedChapterCount: (visibleRefinedChapterCount), value2: (Math.max(visibleChapters.length, 1))}} /></Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        {polishGuardSummary ? (
          <WriteGuardSummaryNotice
            summary={polishGuardSummary}
            regenerating={polishTitlesMutation.isPending}
            onRegenerate={(items) => {
              const targetIds = new Set(items.map((item) => item.targetId));
              const retryOrders = selectedVolumeChapters
                .filter((chapter) => targetIds.has(chapter.id) && !chapterHasDraftContent(chapter, draftedChapterIds))
                .map((chapter) => chapter.chapterOrder);
              if (retryOrders.length > 0) {
                polishTitlesMutation.mutate(retryOrders);
              }
            }}
            onDismiss={() => setPolishGuardSummary(null)}
          />
        ) : null}
        {isGeneratingCurrentVolume ? (
          <div className="space-y-2 text-sm" role="status" aria-live="polite">
            <div>{chapterListProgress?.label ?? uiI18n.t("preparingChapterPlanningContext", {ns: "novelStructuredChapterListCard"})}</div>
            {chapterListProgress ? (
              <>
                <progress
                  className="h-2 w-full accent-primary"
                  aria-label={uiI18n.t("chapterSplitProgress", {ns: "novelStructuredChapterListCard"})}
                  value={chapterListProgress.completedChapters}
                  max={chapterListProgress.totalChapters}
                />
                <div className="text-xs text-muted-foreground"><UiText namespace="novelStructuredChapterListCard" messageKey="chapterListGenerationSummary" values={{completedChapters: (chapterListProgress.completedChapters), totalChapters: (chapterListProgress.totalChapters), value3: (chapterListProgress.completedChapters === chapterListProgress.totalChapters ? uiI18n.t("validatingSavingChapterList", {ns: "novelStructuredChapterListCard"}) : uiI18n.t("progressUpdatesPerBeat", {ns: "novelStructuredChapterListCard"}))}} /></div>
              </>
            ) : null}
          </div>
        ) : null}
        {selectedVolumeNeedsChapterExpansion ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-800"><UiText namespace="novelStructuredChapterListCard" messageKey="lengthNumberSelectedvolumerequiredchaptercountNumberChaptersArePlannedRefineOr" values={{length: (selectedVolumeChapters.length), selectedVolumeRequiredChapterCount: (selectedVolumeRequiredChapterCount)}} /></div>
        ) : null}

        {selectedVolumeChapters.length > 0 ? (
          <>
            <div className="structured-chapter-navigation-list space-y-3 xl:max-h-[calc(100vh-12rem)] xl:overflow-y-auto xl:pr-1">
              {beatGroups.map((group) => {
                const active = selectedBeatKey === group.key;
                const expanded = selectedBeatKey === "all" || active;
                return (
                  <div key={group.key} className="rounded-xl border border-border/70 bg-background/80 p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <button
                        type="button"
                        onClick={() => onSelectBeatKey(active ? "all" : group.key)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={active ? "default" : "outline"}>{group.label}</Badge>
                            <Badge variant="secondary">{group.chapterSpanHint}</Badge>
                            {renderBeatStatusBadge(group)}
                          </div>
                          <span className="text-xs text-muted-foreground"><UiText namespace="novelStructuredChapterListCard" messageKey="lengthNumberValue2NumberChaptersRefinedcountNumberRefined" values={{length: (group.chapters.length), value2: (Math.max(group.expectedCount, group.chapters.length, 1)), refinedCount: (group.refinedCount)}} /></span>
                        </div>
                      </button>
                      {active && selectedVolumeChapters.length > 0 ? (
                        <AiButton
                          size="sm"
                          variant="outline"
                          onClick={() => onGenerateChapterList(selectedVolume.id, {
                            generationMode: "single_beat",
                            targetBeatKey: group.key,
                          })}
                          disabled={isGeneratingChapterList || locked}
                        >
                          {isGeneratingCurrentVolume && generatingChapterListMode === "single_beat" && generatingChapterListBeatKey === group.key
                            ? uiI18n.t("regenerating", {ns: "novelStructuredChapterListCard"})
                            : group.chapters.length > 0 ? uiI18n.t("regenerateThisBeatSChapters", {ns: "novelStructuredChapterListCard"}) : uiI18n.t("generateThisBeatSChapters", {ns: "novelStructuredChapterListCard"})}
                        </AiButton>
                      ) : null}
                    </div>

                    {expanded ? (
                      <div className="mt-3 space-y-2 border-l border-border/70 pl-3">
                        {group.chapters.length > 0 ? group.chapters.map((chapter) => {
                          const isSelected = selectedChapter?.id === chapter.id;
                          return (
                            <button
                              key={chapter.id}
                              type="button"
                              onClick={() => {
                                onSelectBeatKey(group.key);
                                onSelectChapter(chapter.id);
                              }}
                              className={cn(
                                "w-full rounded-xl border p-3 text-left transition-colors",
                                isSelected ? "border-primary/50 bg-primary/5 shadow-sm" : "border-border/70 hover:border-primary/30",
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <Badge variant={isSelected ? "default" : "outline"}><UiText namespace="novelStructuredChapterListCard" messageKey="chapterNumber" values={{chapterOrder: (chapter.chapterOrder)}} /></Badge>
                                {renderChapterDetailStatusBadge(chapter)}
                              </div>
                              <div className="mt-2 text-sm font-medium">{chapter.title || uiI18n.t("chapterNumber", {ns: "novelStructuredChapterListCard", chapterOrder: uiTextValue((chapter.chapterOrder), "template")})}</div>
                            </button>
                          );
                        }) : (
                          <div className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">{uiI18n.t("noChaptersAreLinkedToThisBeatYet", {ns: "novelStructuredChapterListCard"})}</div>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {unmatchedChapters.length > 0 ? (
                <div className="rounded-xl border border-dashed p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">{uiI18n.t("outsideTheBeatGroups", {ns: "novelStructuredChapterListCard"})}</Badge>
                      <Badge variant="secondary"><UiText namespace="novelStructuredChapterListCard" messageKey="lengthNumberChapters" values={{length: (unmatchedChapters.length)}} /></Badge>
                    </div>
                    <span className="text-xs text-muted-foreground">{uiI18n.t("theseChaptersAreNotAssignedToABeat", {ns: "novelStructuredChapterListCard"})}</span>
                  </div>
                  <div className="mt-3 space-y-2">
                    {unmatchedChapters.map((chapter) => {
                      const isSelected = selectedChapter?.id === chapter.id;
                      const title = chapter.title || uiI18n.t("presentation.chapterNumber", {ns: "novelStructuredChapterListCard", order: chapter.chapterOrder});
                      return (
                        <div
                          key={chapter.id}
                          className={cn(
                            "flex items-start gap-2 rounded-xl border p-3 transition-colors",
                            isSelected ? "border-primary/50 bg-primary/5 shadow-sm" : "border-border/70 hover:border-primary/30",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectChapter(chapter.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <Badge variant={isSelected ? "default" : "outline"}><UiText namespace="novelStructuredChapterListCard" messageKey="chapterNumber" values={{chapterOrder: (chapter.chapterOrder)}} /></Badge>
                              {renderChapterDetailStatusBadge(chapter)}
                            </div>
                            <div className="mt-2 text-sm font-medium">{title}</div>
                          </button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                            disabled={locked || selectedVolume.chapters.length <= 1}
                            title={uiI18n.t("removeThisUnassignedChapter", {ns: "novelStructuredChapterListCard"})}
                            onClick={() => {
                              const confirmed = window.confirm(uiI18n.t("presentation.confirmRemoveChapter", {ns: "novelStructuredChapterListCard", title}));
                              if (!confirmed) {
                                return;
                              }
                              onRemoveChapter(selectedVolume.id, chapter.id);
                            }}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            <span className="sr-only">{uiI18n.t("removeThisUnassignedChapter", {ns: "novelStructuredChapterListCard"})}</span>
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            {visibleChapters.length === 0 && selectedBeat ? (
              <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                {selectedVolumeNeedsChapterExpansion ? (
                  <div className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-800"><UiText namespace="novelStructuredChapterListCard" messageKey="noChaptersExistForTheFocusedSpanChapterspanhintGenerate" values={{chapterSpanHint: (selectedBeat.chapterSpanHint)}} /></div>
                ) : null}
                {uiI18n.t("generateChaptersForThisBeatThenRefineAndWrite", {ns: "novelStructuredChapterListCard"})}</div>
            ) : null}
          </>
        ) : (
          <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            {selectedVolumeRequiredChapterCount > 0 ? (
              <div className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-800"><UiText namespace="novelStructuredChapterListCard" messageKey="thisBeatSheetCoversAboutSelectedvolumerequiredchaptercountNumberChaptersGenerate" values={{selectedVolumeRequiredChapterCount: (selectedVolumeRequiredChapterCount)}} /></div>
            ) : null}
            {uiI18n.t("noChapterListYetGenerateTheNextBeatS", {ns: "novelStructuredChapterListCard"})}</div>
        )}
      </CardContent>
    </Card>
  );
}
