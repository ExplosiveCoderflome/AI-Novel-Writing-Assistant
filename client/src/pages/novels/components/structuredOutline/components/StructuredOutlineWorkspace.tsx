import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { reconcileSyncConfirmation, syncConfirmationSignature, type SyncConfirmation } from "../../../volumePlan.utils";
import AiButton from "@/components/common/AiButton";
import TensionCurvePanel, { type TensionCurveSeries, type TensionCurveViewportOption } from "@/components/tensionCurve/TensionCurvePanel";
import { TensionCurveEditDialog } from "@/components/tensionCurve/TensionCurveEditDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  getStructuredOutlineWorkspaceDefaults,
  useStructuredOutlineWorkspaceStore,
} from "../../../stores/useStructuredOutlineWorkspaceStore";
import { hasChapterExecutionDetail } from "../../../chapterDetailPlanning.shared";
import { findBeatSheet } from "../../../volumePlan.utils";
import StructuredBeatSheetCard from "./StructuredBeatSheetCard";
import StructuredChapterListCard from "./StructuredChapterListCard";
import StructuredChapterDetailCard from "./StructuredChapterDetailCard";
import WorldInjectionHint from "../../WorldInjectionHint";
import {
  chapterMatchesBeat,
  findChapterBeat,
  getBeatSheetRequiredChapterCount,
} from "../plan";
import { formatBeatUiLabel as formatBeatDisplayLabel, formatRebalanceDirection, formatRebalanceSeverity } from "../presentation";
import type { StructuredTabViewProps } from "../../NovelEditView.types";

type StructuredVolume = StructuredTabViewProps["volumes"][number];
type StructuredChapter = StructuredVolume["chapters"][number];
type StructuredBeat = StructuredTabViewProps["beatSheets"][number]["beats"][number];

function actionLabel(action: StructuredTabViewProps["syncPreview"]["items"][number]["action"]) {
  if (action === "create") return uiI18n.t("presentation.create", {ns: "novelStructuredOutlineWorkspace"});
  if (action === "update") return uiI18n.t("presentation.update", {ns: "novelStructuredOutlineWorkspace"});
  if (action === "move") return uiI18n.t("presentation.move", {ns: "novelStructuredOutlineWorkspace"});
  if (action === "keep") return uiI18n.t("presentation.keep", {ns: "novelStructuredOutlineWorkspace"});
  if (action === "delete") return uiI18n.t("presentation.delete", {ns: "novelStructuredOutlineWorkspace"});
  return uiI18n.t("presentation.removalCandidate", {ns: "novelStructuredOutlineWorkspace"});
}

function getWorkspaceGuidance(params: {
  locked: boolean;
  selectedBeat: StructuredBeat | null;
  selectedChapter: StructuredChapter | null;
  visibleChapterCount: number;
  totalChapterCount: number;
}): string {
  const { locked, selectedBeat, selectedChapter, visibleChapterCount, totalChapterCount } = params;
  if (locked) {
    return uiI18n.t("presentation.generateABeatSheetToAlignTheVolumeS", {ns: "novelStructuredOutlineWorkspace"});
  }
  if (selectedBeat) {
    const beatLabel = formatBeatDisplayLabel(selectedBeat);
    return selectedChapter
      ? uiI18n.t("presentation.focusedChapterGuidance", {ns: "novelStructuredOutlineWorkspace", beat: beatLabel, count: visibleChapterCount, order: selectedChapter.chapterOrder})
      : uiI18n.t("presentation.focusedBeatGuidance", {ns: "novelStructuredOutlineWorkspace", beat: beatLabel, count: visibleChapterCount});
  }
  return uiI18n.t("presentation.allChaptersGuidance", {ns: "novelStructuredOutlineWorkspace", count: totalChapterCount});
}

function chapterMatchesSelection(chapter: StructuredChapter, selectedId: string): boolean {
  return chapter.id === selectedId || chapter.chapterId === selectedId;
}

export default function StructuredOutlineWorkspace(props: StructuredTabViewProps) {
  useUiTranslation("novelStructuredOutlineWorkspace");
  const {
    novelId,
    directorTakeoverEntry,
    worldInjectionSummary,
    hasCharacters,
    hasUnsavedVolumeDraft,
    generationNotice,
    readiness,
    strategyPlan,
    beatSheets,
    rebalanceDecisions,
    isGeneratingBeatSheet,
    onGenerateBeatSheet,
    isGeneratingChapterList,
    chapterListProgress,
    generatingChapterListVolumeId,
    generatingChapterListBeatKey,
    generatingChapterListMode,
    onGenerateChapterList,
    isGeneratingChapterDetail,
    isGeneratingChapterDetailBundle,
    generatingChapterDetailMode,
    generatingChapterDetailChapterId,
    chapterDetailFailure,
    onGenerateChapterDetail,
    onGenerateChapterDetailBundle,
    onRetryFailedChapterDetail,
    onGoToCharacterTab,
    volumes,
    chapters: executionChapters,
    draftText,
    syncPreview,
    syncOptions,
    onSyncOptionsChange,
    onApplySync,
    isApplyingSync,
    syncMessage,
    onChapterFieldChange,
    onChapterNumberChange,
    onChapterPayoffRefsChange,
    onRemoveChapter,
    onMoveChapter,
    onApplyBatch,
    onSave,
    isSaving,
  } = props;

  const workspaceId = novelId || "draft-structured-outline";
  const defaultVolumeId = volumes[0]?.id ?? "";
  const defaultChapterId = volumes[0]?.chapters[0]?.id ?? "";
  const ensureWorkspace = useStructuredOutlineWorkspaceStore((state) => state.ensureWorkspace);
  const patchWorkspace = useStructuredOutlineWorkspaceStore((state) => state.patchWorkspace);
  const selectedVolumeId = useStructuredOutlineWorkspaceStore(
    (state) => state.workspaces[workspaceId]?.selectedVolumeId ?? defaultVolumeId,
  );
  const selectedChapterId = useStructuredOutlineWorkspaceStore(
    (state) => state.workspaces[workspaceId]?.selectedChapterId ?? defaultChapterId,
  );
  const selectedBeatKey = useStructuredOutlineWorkspaceStore(
    (state) => state.workspaces[workspaceId]?.selectedBeatKey ?? "all",
  );
  const showChapterAdvanced = useStructuredOutlineWorkspaceStore(
    (state) => state.workspaces[workspaceId]?.showChapterAdvanced ?? false,
  );
  const showRebalancePanel = useStructuredOutlineWorkspaceStore(
    (state) => state.workspaces[workspaceId]?.showRebalancePanel ?? false,
  );
  const showSyncPanel = useStructuredOutlineWorkspaceStore(
    (state) => state.workspaces[workspaceId]?.showSyncPanel ?? false,
  );
  const showSyncPreview = useStructuredOutlineWorkspaceStore(
    (state) => state.workspaces[workspaceId]?.showSyncPreview ?? false,
  );
  const showJsonPreview = useStructuredOutlineWorkspaceStore(
    (state) => state.workspaces[workspaceId]?.showJsonPreview ?? false,
  );
  const [tensionCurveDialogOpen, setTensionCurveDialogOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<SyncConfirmation>(null);
  const destructiveTargets = syncPreview.destructiveTargets ?? [];
  const signature = syncConfirmationSignature(workspaceId, syncOptions, destructiveTargets);
  const currentConfirmation = reconcileSyncConfirmation(confirmation, signature);
  const isDestructiveConfirmationStale = currentConfirmation === "stale";
  const isDestructiveConfirmed = !signature || (!!currentConfirmation && !isDestructiveConfirmationStale);

  // Invalidate permanently even if a later refresh returns the original list.
  useEffect(() => {
    setConfirmation((previous) => reconcileSyncConfirmation(previous, signature));
  }, [signature]);

  const destructivePreviewItems = useMemo(() => {
    const targets = new Map(syncPreview.destructiveTargets?.map((target) => [target.chapterId, target]));
    return syncPreview.items.flatMap((item) => {
      const target = item.chapterId && targets.get(item.chapterId);
      return target ? [{ ...item, chapterOrder: target.expectedOrder, nextTitle: item.previousTitle ?? item.nextTitle }] : [];
    });
  }, [syncPreview.destructiveTargets, syncPreview.items]);

  useEffect(() => {
    ensureWorkspace(
      workspaceId,
      getStructuredOutlineWorkspaceDefaults(defaultVolumeId, defaultChapterId),
    );
  }, [defaultChapterId, defaultVolumeId, ensureWorkspace, workspaceId]);

  useEffect(() => {
    if (!volumes.some((volume) => volume.id === selectedVolumeId)) {
      patchWorkspace(workspaceId, {
        selectedVolumeId: defaultVolumeId,
        selectedBeatKey: "all",
        selectedChapterId: defaultChapterId,
      });
    }
  }, [defaultChapterId, defaultVolumeId, patchWorkspace, selectedVolumeId, volumes, workspaceId]);

  const selectedVolume = volumes.find((volume) => volume.id === selectedVolumeId) ?? volumes[0];
  const selectedStrategyVolume = selectedVolume
    ? strategyPlan?.volumes.find((item) => item.sortOrder === selectedVolume.sortOrder) ?? null
    : null;
  const selectedBeatSheet = selectedVolume ? findBeatSheet(beatSheets, selectedVolume.id) : null;
  const selectedBeat = selectedBeatKey === "all"
    ? null
    : selectedBeatSheet?.beats.find((beat) => beat.key === selectedBeatKey) ?? null;
  const selectedVolumeChapters = selectedVolume?.chapters ?? [];
  const selectedVolumeRequiredChapterCount = getBeatSheetRequiredChapterCount(selectedBeatSheet);
  const selectedVolumeNeedsChapterExpansion = selectedVolumeRequiredChapterCount > selectedVolumeChapters.length;
  const visibleChapters = selectedBeat
    ? selectedVolumeChapters.filter((chapter) => chapterMatchesBeat(chapter, selectedBeat, selectedVolumeChapters))
    : selectedVolumeChapters;
  const selectedChapter = visibleChapters.find((chapter) => chapterMatchesSelection(chapter, selectedChapterId))
    ?? selectedVolumeChapters.find((chapter) => chapterMatchesSelection(chapter, selectedChapterId))
    ?? visibleChapters[0]
    ?? selectedVolumeChapters[0]
    ?? null;
  const selectedChapterIndex = selectedVolume && selectedChapter
    ? selectedVolume.chapters.findIndex((chapter) => chapter.id === selectedChapter.id)
    : -1;
  const selectedChapterBeat = selectedChapter ? findChapterBeat(selectedChapter, selectedBeatSheet, selectedVolumeChapters) : null;
  const selectedRebalance = selectedVolume
    ? rebalanceDecisions.filter((decision) => decision.anchorVolumeId === selectedVolume.id)
    : [];
  const locked = !selectedBeatSheet;
  const refinedChapterCount = selectedVolumeChapters.filter((chapter) => hasChapterExecutionDetail(chapter)).length;
  const visibleRefinedChapterCount = visibleChapters.filter((chapter) => hasChapterExecutionDetail(chapter)).length;
  const draftedChapterIds = new Set(
    executionChapters
      .filter((chapter) => Boolean(chapter.content?.trim()))
      .map((chapter) => chapter.id),
  );
  const allPlannedChapters = volumes.flatMap((volume) => volume.chapters);
  const linkedChapterCount = allPlannedChapters.filter((chapter) => Boolean(chapter.chapterId)).length;
  const hasMissingChapterLinks = allPlannedChapters.length > 0 && linkedChapterCount < allPlannedChapters.length;
  const executionChapterCount = executionChapters.length;
  const workspaceGuidance = getWorkspaceGuidance({
    locked,
    selectedBeat,
    selectedChapter,
    visibleChapterCount: visibleChapters.length,
    totalChapterCount: selectedVolumeChapters.length,
  });
  const tensionCurveViewportOptions: TensionCurveViewportOption[] = [
    { key: "all", label: uiI18n.t("presentation.wholeVolume", {ns: "novelStructuredOutlineWorkspace"}) },
    ...(selectedBeatSheet?.beats.map((beat) => ({ key: beat.key, label: formatBeatDisplayLabel(beat) })) ?? []),
  ];
  const tensionCurveSeries: TensionCurveSeries[] = selectedVolume
    ? [{
      id: "conflictLevel",
      label: uiI18n.t("presentation.conflictIntensity", {ns: "novelStructuredOutlineWorkspace"}),
      color: "#2563eb",
      editable: true,
      points: selectedVolumeChapters.map((chapter) => ({
        id: chapter.id,
        chapterOrder: chapter.chapterOrder,
        title: chapter.title || uiI18n.t("presentation.chapterNumber", {ns: "novelStructuredOutlineWorkspace", order: chapter.chapterOrder}),
        value: typeof chapter.conflictLevel === "number" ? chapter.conflictLevel : null,
        source: chapter.conflictLevelSource ?? "ai",
        beatKey: findChapterBeat(chapter, selectedBeatSheet, selectedVolumeChapters)?.key ?? null,
      })),
    }]
    : [];

  useEffect(() => {
    const beatKeys = new Set(selectedBeatSheet?.beats.map((beat) => beat.key) ?? []);
    if (selectedBeatKey !== "all" && !beatKeys.has(selectedBeatKey)) {
      patchWorkspace(workspaceId, { selectedBeatKey: "all" });
    }
  }, [patchWorkspace, selectedBeatKey, selectedBeatSheet, workspaceId]);

  useEffect(() => {
    if (!selectedChapter) {
      patchWorkspace(workspaceId, {
        selectedChapterId: visibleChapters[0]?.id ?? selectedVolumeChapters[0]?.id ?? "",
      });
      return;
    }
    if (selectedBeat && !visibleChapters.some((chapter) => chapter.id === selectedChapter.id)) {
      patchWorkspace(workspaceId, { selectedChapterId: visibleChapters[0]?.id ?? "" });
      return;
    }
    if (!selectedVolumeChapters.some((chapter) => chapter.id === selectedChapter.id)) {
      patchWorkspace(workspaceId, { selectedChapterId: selectedVolumeChapters[0]?.id ?? "" });
    }
  }, [patchWorkspace, selectedBeat, selectedChapter, selectedVolumeChapters, visibleChapters, workspaceId]);

  if (volumes.length === 0) {
    return (
      <Card className="border-0 bg-transparent shadow-none">
        <CardHeader><CardTitle>{uiI18n.t("beatsAndChapterPlanning", {ns: "novelStructuredOutlineWorkspace"})}</CardTitle></CardHeader>
        <CardContent className="space-y-4 px-0">
          <WorldInjectionHint worldInjectionSummary={worldInjectionSummary} />
          {!hasCharacters ? (
            <div className="flex items-center justify-between gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
              <span>{uiI18n.t("addCharactersBeforePlanningBeatsAndChapters", {ns: "novelStructuredOutlineWorkspace"})}</span>
              <Button size="sm" variant="outline" onClick={onGoToCharacterTab}>{uiI18n.t("openCharacterManagement", {ns: "novelStructuredOutlineWorkspace"})}</Button>
            </div>
          ) : null}
          <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("generateAVolumeStrategyAndOutlineInThePrevious", {ns: "novelStructuredOutlineWorkspace"})}</div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-0 bg-transparent shadow-none">
      <CardHeader className="flex flex-col gap-4 rounded-2xl bg-muted/20 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <CardTitle>{uiI18n.t("beatsAndChapterPlanning", {ns: "novelStructuredOutlineWorkspace"})}</CardTitle>
          <div className="text-sm text-muted-foreground">{uiI18n.t("chooseAVolumeReviewItsBeatsAndSelectA", {ns: "novelStructuredOutlineWorkspace"})}</div>
        </div>
        <Button variant="secondary" onClick={onSave} disabled={isSaving}>
          {isSaving ? uiI18n.t("savingEllipsis", {ns: "novelStructuredOutlineWorkspace"}) : uiI18n.t("saveVolumeWorkspace", {ns: "novelStructuredOutlineWorkspace"})}
        </Button>
      </CardHeader>
      <CardContent className="space-y-5 px-0 pt-5">
        <WorldInjectionHint worldInjectionSummary={worldInjectionSummary} />

        {directorTakeoverEntry ? (
          <div className="flex flex-col gap-3 rounded-2xl bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="text-sm font-medium text-foreground">{uiI18n.t("letAiContinueThisProject", {ns: "novelStructuredOutlineWorkspace"})}</div>
              <div className="text-sm text-muted-foreground">{uiI18n.t("openAiDirectorHereToContinueBeatPlanningChapters", {ns: "novelStructuredOutlineWorkspace"})}</div>
            </div>
            <div className="shrink-0">
              {directorTakeoverEntry}
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
          <span>{generationNotice}</span>
          {hasUnsavedVolumeDraft ? <Badge variant="secondary">{uiI18n.t("unsavedDraftIncluded", {ns: "novelStructuredOutlineWorkspace"})}</Badge> : null}
          <Badge variant="outline"><UiText namespace="novelStructuredOutlineWorkspace" messageKey="currentVolumeSortorderNumber" values={{sortOrder: (selectedVolume.sortOrder)}} /></Badge>
          <Badge variant="outline"><UiText namespace="novelStructuredOutlineWorkspace" messageKey="lengthNumberChapters" values={{length: (selectedVolumeChapters.length)}} /></Badge>
          <Badge variant="outline"><UiText namespace="novelStructuredOutlineWorkspace" messageKey="refinedchaptercountNumberValue2NumberRefined" values={{refinedChapterCount: (refinedChapterCount), value2: (Math.max(selectedVolumeChapters.length, 1))}} /></Badge>
        </div>

        <div className="rounded-2xl bg-primary/5 px-4 py-3 text-sm text-foreground">
          {workspaceGuidance}
        </div>

        <TensionCurvePanel
          title={uiI18n.t("tensionCurve", {ns: "novelStructuredOutlineWorkspace"})}
          subtitle={uiI18n.t("presentation.reviewTheVolumeSConflictCurveManualAnchorsGuide", {ns: "novelStructuredOutlineWorkspace"})}
          series={tensionCurveSeries}
          viewportOptions={tensionCurveViewportOptions}
          selectedViewportKey={selectedBeatKey}
          onViewportChange={(key) => patchWorkspace(workspaceId, { selectedBeatKey: key })}
          onRequestEdit={() => setTensionCurveDialogOpen(true)}
        />

        <TensionCurveEditDialog
          open={tensionCurveDialogOpen}
          onOpenChange={setTensionCurveDialogOpen}
          title={uiI18n.t("editTensionCurve", {ns: "novelStructuredOutlineWorkspace"})}
          description={uiI18n.t("reviewTheVolumeGoalsAndBeatDeliverablesThenDrag", {ns: "novelStructuredOutlineWorkspace"})}
          series={tensionCurveSeries}
          viewportOptions={tensionCurveViewportOptions}
          selectedViewportKey={selectedBeatKey}
          onViewportChange={(key) => patchWorkspace(workspaceId, { selectedBeatKey: key })}
          strategyVolume={selectedStrategyVolume}
          beats={selectedBeatSheet?.beats ?? []}
          chapters={selectedVolumeChapters.map((chapter) => ({
            id: chapter.id,
            chapterId: chapter.chapterId,
            chapterOrder: chapter.chapterOrder,
            beatKey: findChapterBeat(chapter, selectedBeatSheet, selectedVolumeChapters)?.key ?? null,
            title: chapter.title || uiI18n.t("presentation.chapterNumber", {ns: "novelStructuredOutlineWorkspace", order: chapter.chapterOrder}),
            summary: chapter.summary,
            purpose: chapter.purpose,
            exclusiveEvent: chapter.exclusiveEvent,
            conflictLevel: chapter.conflictLevel,
            conflictLevelSource: chapter.conflictLevelSource ?? "ai",
          }))}
          selectedChapterId={selectedChapter?.id ?? selectedChapterId}
          onSelectChapter={(chapterId) => patchWorkspace(workspaceId, { selectedChapterId: chapterId })}
          onOpenChapterDetail={(chapterId) => {
            patchWorkspace(workspaceId, { selectedChapterId: chapterId });
            setTensionCurveDialogOpen(false);
          }}
          onPointChange={(seriesId, chapterId, value) => {
            if (!selectedVolume || seriesId !== "conflictLevel") {
              return;
            }
            onChapterNumberChange(selectedVolume.id, chapterId, "conflictLevel", value, {
              conflictLevelSource: "user",
            });
          }}
          onPointRelease={(seriesId, chapterId, value) => {
            if (!selectedVolume || seriesId !== "conflictLevel") {
              return;
            }
            onChapterNumberChange(selectedVolume.id, chapterId, "conflictLevel", value, {
              conflictLevelSource: "ai",
            });
          }}
          onPointReleaseMany={(seriesId, points) => {
            if (!selectedVolume || seriesId !== "conflictLevel") {
              return;
            }
            points.forEach((point) => {
              onChapterNumberChange(selectedVolume.id, point.pointId, "conflictLevel", point.value, {
                conflictLevelSource: "ai",
              });
            });
          }}
        />

        {!strategyPlan ? <div className="rounded-2xl bg-amber-50 px-4 py-3 text-xs text-amber-800">{uiI18n.t("generateAVolumeStrategyInThePreviousStepBefore", {ns: "novelStructuredOutlineWorkspace"})}</div> : null}
        {syncMessage ? <div className="text-xs text-muted-foreground">{syncMessage}</div> : null}
        {locked ? <div className="rounded-2xl bg-amber-50 px-4 py-3 text-xs text-amber-800">{uiI18n.t("generateThisVolumeSBeatSheetToUnlockChapter", {ns: "novelStructuredOutlineWorkspace"})}</div> : null}

        <Card className="border-0 bg-muted/15 shadow-none">
          <CardHeader className="pb-3">
            <div className="flex flex-col gap-1">
              <CardTitle className="text-base">{uiI18n.t("selectedVolume", {ns: "novelStructuredOutlineWorkspace"})}</CardTitle>
              <div className="text-sm text-muted-foreground">{uiI18n.t("chooseAVolumeToViewItsBeatsAndChapters", {ns: "novelStructuredOutlineWorkspace"})}</div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="structured-volume-picker grid grid-cols-1 gap-2 md:flex md:gap-3 md:overflow-x-auto md:pb-1">
              {volumes.map((volume) => {
                const volumeBeatSheet = findBeatSheet(beatSheets, volume.id);
                const isSelected = selectedVolume.id === volume.id;
                const doneCount = volume.chapters.filter((chapter) => hasChapterExecutionDetail(chapter)).length;
                return (
                  <button
                    key={volume.id}
                    type="button"
                    onClick={() => {
                      patchWorkspace(workspaceId, {
                        selectedVolumeId: volume.id,
                        selectedBeatKey: "all",
                        selectedChapterId: volume.chapters[0]?.id ?? "",
                      });
                    }}
                    className={cn(
                      "w-full min-w-0 rounded-xl p-3 text-left transition-colors md:min-w-[220px] md:shrink-0 md:rounded-2xl",
                      isSelected ? "bg-primary/5 shadow-sm ring-1 ring-primary/15" : "bg-background/70 hover:bg-background",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant={isSelected ? "default" : "outline"}><UiText namespace="novelStructuredOutlineWorkspace" messageKey="volumeSortorderNumber" values={{sortOrder: (volume.sortOrder)}} /></Badge>
                      {volumeBeatSheet ? <Badge variant="secondary">{uiI18n.t("beatSheetReady", {ns: "novelStructuredOutlineWorkspace"})}</Badge> : <Badge variant="outline">{uiI18n.t("noBeatSheet", {ns: "novelStructuredOutlineWorkspace"})}</Badge>}
                    </div>
                    <div className="mt-2 line-clamp-1 text-sm font-medium">{volume.title || uiI18n.t("volumeSortorderNumber", {ns: "novelStructuredOutlineWorkspace", sortOrder: uiTextValue((volume.sortOrder), "template")})}</div>
                    <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {volume.mainPromise || volume.summary || uiI18n.t("addThisVolumeSCorePromiseFirst", {ns: "novelStructuredOutlineWorkspace"})}
                    </div>
                    <div className="mt-2 text-[11px] text-muted-foreground"><UiText namespace="novelStructuredOutlineWorkspace" messageKey="lengthNumberChaptersDonecountNumberRefined" values={{length: (volume.chapters.length), doneCount: (doneCount)}} /></div>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {selectedRebalance.length > 0 ? (
          <div className="space-y-3">
            <div className="flex flex-col gap-3 rounded-2xl bg-muted/20 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm"><UiText namespace="novelStructuredOutlineWorkspace" messageKey="lengthNumberSuggestionsAreAvailableToImproveTransitionsBetween" values={{length: (selectedRebalance.length)}} /></div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => patchWorkspace(workspaceId, { showRebalancePanel: !showRebalancePanel })}
              >
                {showRebalancePanel ? uiI18n.t("hideSuggestions", {ns: "novelStructuredOutlineWorkspace"}) : uiI18n.t("viewSuggestion", {ns: "novelStructuredOutlineWorkspace"})}
              </Button>
            </div>
            {showRebalancePanel ? (
              <div className="grid gap-3 lg:grid-cols-2">
                {selectedRebalance.map((decision) => (
                  <div
                    key={`${decision.anchorVolumeId}-${decision.affectedVolumeId}-${decision.summary}`}
                    className="rounded-xl bg-muted/15 p-3 text-sm"
                  >
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{formatRebalanceDirection(decision.direction)}</Badge>
                      <Badge
                        variant={
                          decision.severity === "high"
                            ? "secondary"
                            : decision.severity === "medium"
                              ? "outline"
                              : "default"
                        }
                      >
                        {formatRebalanceSeverity(decision.severity)}
                      </Badge>
                    </div>
                    <div className="mt-2">{decision.summary}</div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-4">
          <StructuredBeatSheetCard
            selectedVolume={selectedVolume}
            selectedVolumeChapters={selectedVolumeChapters}
            selectedBeatSheet={selectedBeatSheet}
            selectedBeat={selectedBeat}
            visibleChapters={visibleChapters}
            refinedChapterCount={refinedChapterCount}
            visibleRefinedChapterCount={visibleRefinedChapterCount}
            readiness={readiness}
            isGeneratingBeatSheet={isGeneratingBeatSheet}
            onGenerateBeatSheet={onGenerateBeatSheet}
            chapterListPanel={(
              <StructuredChapterListCard
                novelId={novelId}
                selectedVolume={selectedVolume}
                selectedBeat={selectedBeat}
                selectedBeatKey={selectedBeatKey}
                selectedBeatSheet={selectedBeatSheet}
                selectedVolumeChapters={selectedVolumeChapters}
                visibleChapters={visibleChapters}
                selectedChapter={selectedChapter}
                draftedChapterIds={draftedChapterIds}
                visibleRefinedChapterCount={visibleRefinedChapterCount}
                selectedVolumeRequiredChapterCount={selectedVolumeRequiredChapterCount}
                selectedVolumeNeedsChapterExpansion={selectedVolumeNeedsChapterExpansion}
                isGeneratingChapterList={isGeneratingChapterList}
                chapterListProgress={chapterListProgress}
                generatingChapterListVolumeId={generatingChapterListVolumeId}
                generatingChapterListBeatKey={generatingChapterListBeatKey}
                generatingChapterListMode={generatingChapterListMode}
                locked={locked}
                onGenerateChapterList={onGenerateChapterList}
                onRemoveChapter={onRemoveChapter}
                onSelectBeatKey={(beatKey) => patchWorkspace(workspaceId, { selectedBeatKey: beatKey })}
                onSelectChapter={(chapterId) => patchWorkspace(workspaceId, { selectedChapterId: chapterId })}
              />
            )}
            chapterDetailPanel={(
              <StructuredChapterDetailCard
                selectedVolume={selectedVolume}
                selectedChapter={selectedChapter}
                visibleChapters={visibleChapters}
                selectedChapterBeatLabel={selectedChapterBeat ? formatBeatDisplayLabel(selectedChapterBeat) : null}
                selectedChapterIndex={selectedChapterIndex}
                showChapterAdvanced={showChapterAdvanced}
                onToggleAdvanced={() => patchWorkspace(workspaceId, { showChapterAdvanced: !showChapterAdvanced })}
                isGeneratingChapterDetail={isGeneratingChapterDetail}
                isGeneratingChapterDetailBundle={isGeneratingChapterDetailBundle}
                generatingChapterDetailMode={generatingChapterDetailMode}
                generatingChapterDetailChapterId={generatingChapterDetailChapterId}
                chapterDetailFailure={chapterDetailFailure}
                onGenerateChapterDetail={onGenerateChapterDetail}
                onGenerateChapterDetailBundle={onGenerateChapterDetailBundle}
                onRetryFailedChapterDetail={onRetryFailedChapterDetail}
                onChapterFieldChange={onChapterFieldChange}
                onChapterNumberChange={onChapterNumberChange}
                onChapterPayoffRefsChange={onChapterPayoffRefsChange}
                onMoveChapter={onMoveChapter}
                onRemoveChapter={onRemoveChapter}
                locked={locked}
              />
            )}
          />

          <div className="space-y-4">
            <Card className="border-0 bg-muted/15 shadow-none">
              <CardHeader className="pb-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <CardTitle className="text-base">{uiI18n.t("chapterExecutionLinks", {ns: "novelStructuredOutlineWorkspace"})}</CardTitle>
                    <div className="text-sm text-muted-foreground">{uiI18n.t("expandToInspectHowPlannedChaptersConnectToThe", {ns: "novelStructuredOutlineWorkspace"})}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={hasMissingChapterLinks ? "outline" : "secondary"}><UiText namespace="novelStructuredOutlineWorkspace" messageKey="linkedchaptercountNumberValue2NumberLinked" values={{linkedChapterCount: (linkedChapterCount), value2: (Math.max(allPlannedChapters.length, 1))}} /></Badge>
                    <Badge variant="outline"><UiText namespace="novelStructuredOutlineWorkspace" messageKey="executionchaptercountNumberChaptersInTheWritingQueue" values={{executionChapterCount: (executionChapterCount)}} /></Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => patchWorkspace(workspaceId, { showSyncPanel: !showSyncPanel })}
                    >
                      {showSyncPanel ? uiI18n.t("hideDiagnostics", {ns: "novelStructuredOutlineWorkspace"}) : uiI18n.t("inspectLinks", {ns: "novelStructuredOutlineWorkspace"})}
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {showSyncPanel ? (
                  <>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                      <label className="flex items-center gap-2 rounded-full border border-border/70 px-3 py-1.5">
                        <input type="checkbox" checked={syncOptions.preserveContent} onChange={(event) => onSyncOptionsChange({ preserveContent: event.target.checked })} />
                        {uiI18n.t("keepExistingDrafts", {ns: "novelStructuredOutlineWorkspace"})}</label>
                      <label className="flex items-center gap-2 rounded-full border border-border/70 px-3 py-1.5">
                        <input type="checkbox" checked={syncOptions.applyDeletes} onChange={(event) => onSyncOptionsChange({ applyDeletes: event.target.checked })} />
                        {uiI18n.t("removeChaptersOutsideTheVolumeOutlineWhenSyncing", {ns: "novelStructuredOutlineWorkspace"})}</label>
                    </div>

                    {destructiveTargets.length > 0 ? (
                      <div className="space-y-2.5 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
                        <div className="font-medium text-foreground">
                          {uiI18n.t("destructiveSyncReviewTitle", {
                            ns: "novelStructuredOutlineWorkspace",
                            count: destructiveTargets.length,
                          })}
                        </div>
                        {isDestructiveConfirmationStale ? (
                          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-destructive">
                            {uiI18n.t("destructiveSyncStaleNotice", { ns: "novelStructuredOutlineWorkspace" })}
                          </div>
                        ) : null}
                        <div className="max-h-40 space-y-1.5 overflow-auto">
                          {destructivePreviewItems.map((item) => (
                            <div
                              key={`destructive-${item.action}-${item.chapterId ?? item.chapterOrder}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/80 px-2.5 py-1.5"
                            >
                              <span className="font-medium">
                                <UiText
                                  namespace="novelStructuredOutlineWorkspace"
                                  messageKey="chapterChapterorderNumberNexttitle"
                                  values={{ chapterOrder: item.chapterOrder, nextTitle: item.nextTitle }}
                                />
                              </span>
                              <div className="flex items-center gap-1.5">
                                <Badge variant="outline">
                                  {item.hasContent
                                    ? uiI18n.t("destructiveSyncHasDraftBadge", { ns: "novelStructuredOutlineWorkspace" })
                                    : uiI18n.t("destructiveSyncEmptyDraftBadge", { ns: "novelStructuredOutlineWorkspace" })}
                                </Badge>
                                <Badge variant="secondary">
                                  {item.action === "delete"
                                    ? uiI18n.t("destructiveSyncActionDelete", { ns: "novelStructuredOutlineWorkspace" })
                                    : uiI18n.t("destructiveSyncActionClear", { ns: "novelStructuredOutlineWorkspace" })}
                                </Badge>
                              </div>
                            </div>
                          ))}
                        </div>
                        <label className="flex cursor-pointer items-center gap-2 pt-0.5 font-medium text-foreground">
                          <input
                            type="checkbox"
                            checked={isDestructiveConfirmed}
                            disabled={isApplyingSync}
                            onChange={(event) => setConfirmation(event.target.checked
                              ? { signature, targets: destructiveTargets.map((target) => ({ ...target })) }
                              : null)}
                          />
                          <span>
                            {uiI18n.t("destructiveSyncConfirmCheckbox", { ns: "novelStructuredOutlineWorkspace" })}
                          </span>
                        </label>
                      </div>
                    ) : null}

                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" onClick={() => onApplyBatch({ conflictLevel: 60 })}>{uiI18n.t("setAllConflictLevelsTo", {ns: "novelStructuredOutlineWorkspace"})}</Button>
                      <Button size="sm" variant="outline" onClick={() => onApplyBatch({ targetWordCount: 2500 })}>{uiI18n.t("setAllTargetsToCharacters", {ns: "novelStructuredOutlineWorkspace"})}</Button>
                      <AiButton size="sm" onClick={() => onApplyBatch({ generateTaskSheet: true })}>{uiI18n.t("addTaskSheetsInBatches", {ns: "novelStructuredOutlineWorkspace"})}</AiButton>
                      <Button
                        onClick={() => {
                          if (destructiveTargets.length > 0) {
                            if (!currentConfirmation || currentConfirmation === "stale") return;
                            setConfirmation(null);
                            onApplySync({ ...syncOptions, confirmedDestructiveTargets: currentConfirmation.targets });
                            return;
                          }
                          onApplySync(syncOptions);
                        }}
                        disabled={isApplyingSync || !isDestructiveConfirmed}
                      >
                        {isApplyingSync ? uiI18n.t("repairing", {ns: "novelStructuredOutlineWorkspace"}) : uiI18n.t("repairChapterLinks", {ns: "novelStructuredOutlineWorkspace"})}
                      </Button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={() => patchWorkspace(workspaceId, { showSyncPreview: !showSyncPreview })}
                      >
                        {showSyncPreview ? uiI18n.t("hideLinkDifferences", {ns: "novelStructuredOutlineWorkspace"}) : uiI18n.t("viewLinkDifferences", {ns: "novelStructuredOutlineWorkspace"})}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => patchWorkspace(workspaceId, { showJsonPreview: !showJsonPreview })}
                      >
                        {showJsonPreview ? uiI18n.t("hideJson", {ns: "novelStructuredOutlineWorkspace"}) : uiI18n.t("viewJson", {ns: "novelStructuredOutlineWorkspace"})}
                      </Button>
                    </div>

                    {showSyncPreview ? (
                      <div className="structured-sync-preview-list space-y-2 rounded-xl border border-border/70 bg-muted/20 p-3 text-xs md:max-h-64 md:overflow-auto">
                        {syncPreview.items.map((item) => (
                          <div
                            key={`${item.action}-${item.chapterOrder}-${item.nextTitle}`}
                            className="rounded-lg border border-border/70 bg-background/80 p-2.5"
                          >
                            <div className="font-medium"><UiText namespace="novelStructuredOutlineWorkspace" messageKey="chapterChapterorderNumberNexttitle" values={{chapterOrder: (item.chapterOrder), nextTitle: (item.nextTitle)}} /></div>
                            <div className="text-muted-foreground"><UiText namespace="novelStructuredOutlineWorkspace" messageKey="fieldsValue1" values={{value1: (item.changedFields.join("、") || uiI18n.t("none", {ns: "novelStructuredOutlineWorkspace"}))}} /></div>
                            <Badge
                              className="mt-2"
                              variant={
                                item.action === "delete" || item.action === "delete_candidate"
                                  ? "secondary"
                                  : item.action === "create"
                                    ? "default"
                                    : "outline"
                              }
                            >
                              {actionLabel(item.action)}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {showJsonPreview ? (
                      <textarea className="min-h-[280px] w-full rounded-md border bg-muted/20 p-3 text-sm" readOnly value={draftText} />
                    ) : null}
                  </>
                ) : (
                  <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{uiI18n.t("chooseAndRefineChaptersAboveExpandDiagnosticsForBatch", {ns: "novelStructuredOutlineWorkspace"})}</div>
                )}
              </CardContent>
            </Card>
          </div>
          </div>
      </CardContent>
    </Card>
  );
}
