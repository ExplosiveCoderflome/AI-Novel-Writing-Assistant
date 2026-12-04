import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ReactNode } from "react";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { StructuredTabViewProps } from "../../NovelEditView.types";
import { formatBeatUiLabel as formatBeatDisplayLabel } from "../presentation";

type StructuredVolume = StructuredTabViewProps["volumes"][number];
type StructuredChapter = StructuredVolume["chapters"][number];
type StructuredBeatSheet = StructuredTabViewProps["beatSheets"][number];
type StructuredBeat = StructuredBeatSheet["beats"][number];

interface StructuredBeatSheetCardProps {
  selectedVolume: StructuredVolume;
  selectedVolumeChapters: StructuredChapter[];
  selectedBeatSheet: StructuredBeatSheet | null;
  selectedBeat: StructuredBeat | null;
  visibleChapters: StructuredChapter[];
  refinedChapterCount: number;
  visibleRefinedChapterCount: number;
  readiness: StructuredTabViewProps["readiness"];
  isGeneratingBeatSheet: boolean;
  onGenerateBeatSheet: StructuredTabViewProps["onGenerateBeatSheet"];
  chapterListPanel?: ReactNode;
  chapterDetailPanel?: ReactNode;
}

function renderMetric(label: string, value: string) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/80 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-base font-semibold text-foreground">{value}</div>
    </div>
  );
}

export default function StructuredBeatSheetCard(props: StructuredBeatSheetCardProps) {
  useUiTranslation("novelStructuredBeatSheetCard");
  const {
    selectedVolume,
    selectedVolumeChapters,
    selectedBeatSheet,
    selectedBeat,
    visibleChapters,
    refinedChapterCount,
    visibleRefinedChapterCount,
    readiness,
    isGeneratingBeatSheet,
    onGenerateBeatSheet,
    chapterListPanel,
    chapterDetailPanel,
  } = props;

  const hasExistingBeatSheet = Boolean(selectedBeatSheet);
  const volumeTitle = selectedVolume.title?.trim() || uiI18n.t("presentation.volumeNumber", {ns: "novelStructuredBeatSheetCard", order: selectedVolume.sortOrder});
  const volumeSummary = selectedVolume.mainPromise?.trim()
    || selectedVolume.summary?.trim()
    || uiI18n.t("presentation.selectABeatBelowThenRefineItsChapters", {ns: "novelStructuredBeatSheetCard"});
  const generateButtonLabel = isGeneratingBeatSheet
    ? (hasExistingBeatSheet ? uiI18n.t("presentation.regenerating", {ns: "novelStructuredBeatSheetCard"}) : uiI18n.t("presentation.generating", {ns: "novelStructuredBeatSheetCard"}))
    : (hasExistingBeatSheet ? uiI18n.t("presentation.regenerateThisVolumeSBeatSheet", {ns: "novelStructuredBeatSheetCard"}) : uiI18n.t("presentation.generateThisVolumeSBeatSheet", {ns: "novelStructuredBeatSheetCard"}));

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <CardTitle className="text-base">{uiI18n.t("currentVolumeBeats", {ns: "novelStructuredBeatSheetCard"})}</CardTitle>
            <div className="text-sm text-muted-foreground">{uiI18n.t("reviewTheFocusedBeatThenUseChapterNavigationTo", {ns: "novelStructuredBeatSheetCard"})}</div>
          </div>
          <AiButton
            variant="outline"
            onClick={() => onGenerateBeatSheet(selectedVolume.id)}
            disabled={isGeneratingBeatSheet || !readiness.canGenerateBeatSheet}
          >
            {generateButtonLabel}
          </AiButton>
        </div>
      </CardHeader>
      <CardContent>
        {selectedBeatSheet ? (
          <div className="grid gap-4 xl:grid-cols-[minmax(320px,420px)_minmax(0,1fr)] xl:items-start">
            {chapterListPanel ? <div className="min-w-0">{chapterListPanel}</div> : <div />}

            <div className="min-w-0 space-y-4">
              <div className="rounded-2xl border border-border/70 bg-muted/20 p-4 lg:p-5">
                {selectedBeat ? (
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">{uiI18n.t("focusedBeat", {ns: "novelStructuredBeatSheetCard"})}</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge>{formatBeatDisplayLabel(selectedBeat)}</Badge>
                        <Badge variant="secondary">{selectedBeat.chapterSpanHint}</Badge>
                        <Badge variant="outline"><UiText namespace="novelStructuredBeatSheetCard" messageKey="lengthNumberChapters" values={{length: (visibleChapters.length)}} /></Badge>
                        <Badge variant="outline"><UiText namespace="novelStructuredBeatSheetCard" messageKey="visiblerefinedchaptercountNumberValue2NumberRefined" values={{visibleRefinedChapterCount: (visibleRefinedChapterCount), value2: (Math.max(visibleChapters.length, 1))}} /></Badge>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border/70 bg-background/90 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("whatThisBeatAdvances", {ns: "novelStructuredBeatSheetCard"})}</div>
                      <div className="mt-2 text-sm leading-7 text-foreground">{selectedBeat.summary}</div>
                    </div>

                    <div className="space-y-2">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("mustDeliverThisBeat", {ns: "novelStructuredBeatSheetCard"})}</div>
                      {selectedBeat.mustDeliver.length > 0 ? (
                        <ol className="space-y-2 rounded-xl border border-border/70 bg-background/90 p-4">
                          {selectedBeat.mustDeliver.map((item, index) => (
                            <li
                              key={`${selectedBeat.key}-deliverable-${index}`}
                              className="flex items-start gap-3 text-sm text-foreground"
                            >
                              <span className="mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/10 px-1.5 text-xs font-semibold text-primary">
                                {index + 1}
                              </span>
                              <span className="leading-6">{item}</span>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <div className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">{uiI18n.t("addSpecificPayoffGoalsToThisBeatBeforeContinuing", {ns: "novelStructuredBeatSheetCard"})}</div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">{uiI18n.t("volumeOverview", {ns: "novelStructuredBeatSheetCard"})}</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge>{volumeTitle}</Badge>
                        <Badge variant="outline"><UiText namespace="novelStructuredBeatSheetCard" messageKey="lengthNumberChapters" values={{length: (selectedVolumeChapters.length)}} /></Badge>
                        <Badge variant="outline"><UiText namespace="novelStructuredBeatSheetCard" messageKey="lengthNumberBeats" values={{length: (selectedBeatSheet.beats.length)}} /></Badge>
                        <Badge variant="outline"><UiText namespace="novelStructuredBeatSheetCard" messageKey="refinedchaptercountNumberValue2NumberRefined" values={{refinedChapterCount: (refinedChapterCount), value2: (Math.max(selectedVolumeChapters.length, 1))}} /></Badge>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border/70 bg-background/90 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("thisVolumeSCorePromise", {ns: "novelStructuredBeatSheetCard"})}</div>
                      <div className="mt-2 text-sm leading-7 text-foreground">{volumeSummary}</div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      {renderMetric(uiI18n.t("presentation.chapterCount", {ns: "novelStructuredBeatSheetCard"}), uiI18n.t("lengthNumberChapters", {ns: "novelStructuredBeatSheetCard", length: selectedVolumeChapters.length}))}
                      {renderMetric(uiI18n.t("presentation.beatCount", {ns: "novelStructuredBeatSheetCard"}), uiI18n.t("lengthNumberBeats", {ns: "novelStructuredBeatSheetCard", length: selectedBeatSheet.beats.length}))}
                      {renderMetric(uiI18n.t("presentation.refinedChapters", {ns: "novelStructuredBeatSheetCard"}), uiI18n.t("lengthNumberChapters", {ns: "novelStructuredBeatSheetCard", length: refinedChapterCount}))}
                    </div>
                  </div>
                )}
              </div>

              {chapterDetailPanel}
            </div>
          </div>
        ) : (
          <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{uiI18n.t("generateABeatSheetForThisVolumeFirst", {ns: "novelStructuredBeatSheetCard"})}</div>
        )}
      </CardContent>
    </Card>
  );
}
