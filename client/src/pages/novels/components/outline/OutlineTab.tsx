import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useState } from "react";
import { formatDateTime } from "@/i18n";
import { formatBeatUiLabel, formatRebalanceSeverity } from "../structuredOutline/presentation";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import BookPayoffLedgerCard from "../BookPayoffLedgerCard";
import CollapsibleSummary from "../CollapsibleSummary";
import WorldInjectionHint from "../WorldInjectionHint";
import type { OutlineTabViewProps } from "../NovelEditView.types";
import DirectorTakeoverEntryPanel from "../DirectorTakeoverEntryPanel";
import SelectControl from "@/components/common/SelectControl";
import OutlineCurrentVolumeWorkspace from "./OutlineCurrentVolumeWorkspace";
import OutlineResourceCommitments from "./OutlineResourceCommitments";
import type { VolumeBeatImpactItem } from "@ai-novel/shared/types/novel";

type OutlineWorkspaceTab = "current" | "strategy" | "assets";

function versionStatusLabel(status: "draft" | "active" | "frozen"): string {
  if (status === "active") return uiI18n.t("presentation.active", {ns: "novelOutlineTab"});
  if (status === "frozen") return uiI18n.t("presentation.frozen", {ns: "novelOutlineTab"});
  return uiI18n.t("presentation.draft", {ns: "novelOutlineTab"});
}

function versionStatusVariant(status: "draft" | "active" | "frozen"): "secondary" | "outline" | "default" {
  if (status === "active") return "default";
  if (status === "frozen") return "outline";
  return "secondary";
}

const readinessSteps = [
  {
    key: "canGenerateStrategy",
    get label(){return uiI18n.t("presentation.volumeStrategy", {ns: "novelOutlineTab"});},
    get description(){return uiI18n.t("presentation.reviewTheVolumeCountDetailedOrFlexiblePlanningAnd", {ns: "novelOutlineTab"});},
  },
  {
    key: "canGenerateSkeleton",
    get label(){return uiI18n.t("presentation.volumeOutline", {ns: "novelOutlineTab"});},
    get description(){return uiI18n.t("presentation.confirmEachVolumeSOpeningHookPressureAndPayoff", {ns: "novelOutlineTab"});},
  },
  {
    key: "canGenerateBeatSheet",
    get label(){return uiI18n.t("presentation.beatSheet", {ns: "novelOutlineTab"});},
    get description(){return uiI18n.t("presentation.establishTheVolumeOutlineBeforePlanningIndividualBeats", {ns: "novelOutlineTab"});},
  },
  {
    key: "canGenerateChapterList",
    get label(){return uiI18n.t("presentation.chapterPlan", {ns: "novelOutlineTab"});},
    get description(){return uiI18n.t("presentation.prepareABeatSheetBeforePlanningChapters", {ns: "novelOutlineTab"});},
  },
] as const;

function getNextOutlineAction(readiness: OutlineTabViewProps["readiness"]): string {
  if (!readiness.canGenerateStrategy) return uiI18n.t("presentation.generateAVolumeStrategyFirst", {ns: "novelOutlineTab"});
  if (!readiness.canGenerateSkeleton) return uiI18n.t("presentation.generateTheBookSVolumeOutline", {ns: "novelOutlineTab"});
  if (!readiness.canGenerateBeatSheet) return uiI18n.t("presentation.continueToBeatsAndChapters", {ns: "novelOutlineTab"});
  if (!readiness.canGenerateChapterList) return uiI18n.t("presentation.generateThisVolumeSBeatSheetBeforePlanningChapters", {ns: "novelOutlineTab"});
  return uiI18n.t("presentation.theVolumeStrategyIsReadyContinueToBeatsAnd", {ns: "novelOutlineTab"});
}

function getVolumeScaleProfileLabel(profile: OutlineTabViewProps["volumeCountGuidance"]["volumeScaleProfile"]): string {
  const labels: Record<OutlineTabViewProps["volumeCountGuidance"]["volumeScaleProfile"], string> = {
    short: uiI18n.t("presentation.shortStory", {ns: "novelOutlineTab"}),
    compact: uiI18n.t("presentation.compactNovella", {ns: "novelOutlineTab"}),
    standard: uiI18n.t("presentation.standardNovel", {ns: "novelOutlineTab"}),
    long: uiI18n.t("presentation.longNovel", {ns: "novelOutlineTab"}),
    epic: uiI18n.t("presentation.epicNovel", {ns: "novelOutlineTab"}),
    mega: uiI18n.t("presentation.extendedSerial", {ns: "novelOutlineTab"}),
  };
  return labels[profile] ?? uiI18n.t("presentation.suggestedStructure", {ns: "novelOutlineTab"});
}

function getBeatImpactStatusLabel(status: VolumeBeatImpactItem["status"]): string {
  if (status === "locked_with_draft") return uiI18n.t("presentation.lockedByExistingDraft", {ns: "novelOutlineTab"});
  if (status === "pending") return uiI18n.t("presentation.notGenerated", {ns: "novelOutlineTab"});
  return uiI18n.t("presentation.readyForUnwrittenBeats", {ns: "novelOutlineTab"});
}

function getBeatImpactStatusVariant(status: VolumeBeatImpactItem["status"]): "secondary" | "outline" | "default" {
  if (status === "locked_with_draft") return "secondary";
  if (status === "pending") return "outline";
  return "default";
}

function formatBeatChapterOrders(chapterOrders: number[]): string {
  if (chapterOrders.length === 0) {
    return uiI18n.t("presentation.chaptersNotGenerated", {ns: "novelOutlineTab"});
  }
  const sorted = chapterOrders.slice().sort((left, right) => left - right);
  return sorted[0] === sorted[sorted.length - 1]
    ? uiI18n.t("presentation.chapterNumber", {ns: "novelOutlineTab", order: sorted[0]})
    : uiI18n.t("presentation.chapterRange", {ns: "novelOutlineTab", start: sorted[0], end: sorted[sorted.length - 1]});
}

export default function OutlineTab(props: OutlineTabViewProps) {
  useUiTranslation("novelOutlineTab");
  const {
    worldInjectionSummary,
    hasCharacters,
    hasUnsavedVolumeDraft,
    generationNotice,
    readiness,
    volumeCountGuidance,
    customVolumeCountEnabled,
    customVolumeCountInput,
    onCustomVolumeCountEnabledChange,
    onCustomVolumeCountInputChange,
    onApplyCustomVolumeCount,
    onRestoreSystemRecommendedVolumeCount,
    strategyPlan,
    critiqueReport,
    isGeneratingStrategy,
    onGenerateStrategy,
    isCritiquingStrategy,
    onCritiqueStrategy,
    isGeneratingSkeleton,
    onGenerateSkeleton,
    onGoToCharacterTab,
    onGoToStructuredTab,
    latestStateSnapshot,
    payoffLedger,
    characterResources = [],
    draftText,
    volumes,
    onVolumeFieldChange,
    onOpenPayoffsChange,
    onAddVolume,
    onRemoveVolume,
    onMoveVolume,
    onSave,
    isSaving,
    volumeMessage,
    volumeVersions,
    selectedVersionId,
    onSelectedVersionChange,
    onCreateDraftVersion,
    isCreatingDraftVersion,
    onLoadSelectedVersionToDraft,
    onActivateVersion,
    isActivatingVersion,
    onFreezeVersion,
    isFreezingVersion,
    onLoadVersionDiff,
    isLoadingVersionDiff,
    diffResult,
    onAnalyzeDraftImpact,
    isAnalyzingDraftImpact,
    onAnalyzeVersionImpact,
    isAnalyzingVersionImpact,
    impactResult,
  } = props;

  const selectedVersion = volumeVersions.find((item) => item.id === selectedVersionId);
  const completedReadinessCount = readinessSteps.filter((item) => readiness[item.key]).length;
  const readinessProgress = Math.round((completedReadinessCount / Math.max(readinessSteps.length, 1)) * 100);
  const nextOutlineAction = getNextOutlineAction(readiness);
  const outlineStageReady = completedReadinessCount === readinessSteps.length;
  const [selectedVolumeId, setSelectedVolumeId] = useState(volumes[0]?.id ?? "");
  const [workspaceTab, setWorkspaceTab] = useState<OutlineWorkspaceTab>("current");
  const volumeCountModeLabel = volumeCountGuidance.userPreferredVolumeCount != null
    ? uiI18n.t("presentation.fixedVolumeCount", {ns: "novelOutlineTab", count: volumeCountGuidance.userPreferredVolumeCount})
    : volumeCountGuidance.respectedExistingVolumeCount != null
      ? uiI18n.t("presentation.draftVolumeCount", {ns: "novelOutlineTab", count: volumeCountGuidance.respectedExistingVolumeCount})
      : uiI18n.t("presentation.recommendedVolumeCount", {ns: "novelOutlineTab", count: volumeCountGuidance.systemRecommendedVolumeCount});
  const volumeScaleProfileLabel = getVolumeScaleProfileLabel(volumeCountGuidance.volumeScaleProfile);

  useEffect(() => {
    if (!volumes.some((volume) => volume.id === selectedVolumeId)) {
      setSelectedVolumeId(volumes[0]?.id ?? "");
    }
  }, [selectedVolumeId, volumes]);

  const selectedVolume = volumes.find((volume) => volume.id === selectedVolumeId) ?? volumes[0];

  return (
    <div className="space-y-5">
      <DirectorTakeoverEntryPanel
        title={uiI18n.t("continueFromVolumeStrategy", {ns: "novelOutlineTab"})}
        description={uiI18n.t("aiChecksTheVolumeStrategyAndOutlineThenFills", {ns: "novelOutlineTab"})}
        entry={props.directorTakeoverEntry}
      />
      <section className="overflow-hidden rounded-2xl border border-border/70 bg-background shadow-sm">
      <div className="border-b border-border/60 bg-[linear-gradient(135deg,hsl(var(--background))_0%,hsl(var(--muted)/0.38)_100%)] px-5 py-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight">{uiI18n.t("volumeStrategy", {ns: "novelOutlineTab"})}</h2>
              <Badge variant={outlineStageReady ? "default" : "outline"}><UiText namespace="novelOutlineTab" messageKey="completedreadinesscountNumberLengthNumberReady" values={{completedReadinessCount: (completedReadinessCount), length: (readinessSteps.length)}} /></Badge>
              {hasUnsavedVolumeDraft ? <Badge variant="secondary">{uiI18n.t("unsavedDraftIncluded", {ns: "novelOutlineTab"})}</Badge> : null}
            </div>
            <div className="max-w-3xl text-sm leading-6 text-muted-foreground">{uiI18n.t("planHowTheVolumesAdvanceTheBookThenReview", {ns: "novelOutlineTab"})}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <AiButton variant="outline" onClick={onGenerateStrategy} disabled={isGeneratingStrategy}>
              {isGeneratingStrategy ? uiI18n.t("generatingStatus_51d362", {ns: "novelOutlineTab"}) : uiI18n.t("generateVolumeStrategy", {ns: "novelOutlineTab"})}
            </AiButton>
            <AiButton variant="outline" onClick={onCritiqueStrategy} disabled={isCritiquingStrategy || !strategyPlan}>
              {isCritiquingStrategy ? uiI18n.t("reviewing", {ns: "novelOutlineTab"}) : uiI18n.t("reviewVolumeStrategyWithAi", {ns: "novelOutlineTab"})}
            </AiButton>
            <AiButton onClick={onGenerateSkeleton} disabled={isGeneratingSkeleton || !readiness.canGenerateSkeleton}>
              {isGeneratingSkeleton ? uiI18n.t("generatingStatus_51d362", {ns: "novelOutlineTab"}) : volumes.length > 0 ? uiI18n.t("regenerateTheVolumeOutline", {ns: "novelOutlineTab"}) : uiI18n.t("generateTheVolumeOutline", {ns: "novelOutlineTab"})}
            </AiButton>
            <Button variant="secondary" onClick={onSave} disabled={isSaving}>
              {isSaving ? uiI18n.t("savingEllipsis", {ns: "novelOutlineTab"}) : uiI18n.t("saveVolumeWorkspace", {ns: "novelOutlineTab"})}
            </Button>
          </div>
        </div>
      </div>
      <div className="space-y-5 p-5">
        <WorldInjectionHint worldInjectionSummary={worldInjectionSummary} />
        {!hasCharacters ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
            <span>{uiI18n.t("addCharactersBeforeGeneratingTheVolumeStrategyAndOutline", {ns: "novelOutlineTab"})}</span>
            <Button size="sm" variant="outline" onClick={onGoToCharacterTab}>{uiI18n.t("openCharacterManagement", {ns: "novelOutlineTab"})}</Button>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
          <span>{generationNotice}</span>
          {hasUnsavedVolumeDraft ? <Badge variant="secondary">{uiI18n.t("unsavedDraftIncluded", {ns: "novelOutlineTab"})}</Badge> : null}
        </div>
        <div className="grid items-start gap-3 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="space-y-3">
            <Card className="self-start border-0 bg-muted/15 shadow-none">
              <CardHeader className="pb-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <CardTitle className="text-base">{uiI18n.t("stageReadiness", {ns: "novelOutlineTab"})}</CardTitle>
                  <Badge variant={outlineStageReady ? "default" : "outline"}><UiText namespace="novelOutlineTab" messageKey="completedreadinesscountNumberLengthNumberReady" values={{completedReadinessCount: (completedReadinessCount), length: (readinessSteps.length)}} /></Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="rounded-xl bg-background/70 p-3">
                  <div className="text-xs text-muted-foreground">{uiI18n.t("recommendedNextStep", {ns: "novelOutlineTab"})}</div>
                  <div className="mt-1 font-medium text-foreground">{nextOutlineAction}</div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${readinessProgress}%` }}
                    />
                  </div>
                  <div className="mt-2 text-xs text-muted-foreground">
                    {outlineStageReady
                      ? uiI18n.t("theVolumeStrategyIsReadyToContinue", {ns: "novelOutlineTab"})
                      : readiness.blockingReasons.length > 0
                        ? uiI18n.t("lengthNumberBlockingConditionsNeedAttention", {ns: "novelOutlineTab", length: uiTextValue((readiness.blockingReasons.length), "template")})
                        : uiI18n.t("youCanContinueThisStage", {ns: "novelOutlineTab"})}
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {readinessSteps.map((item) => (
                    <div key={item.key} className="rounded-xl bg-background/70 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-medium text-foreground">{item.label}</div>
                        <Badge variant={readiness[item.key] ? "default" : "outline"}>
                          {readiness[item.key] ? uiI18n.t("statusReady", {ns: "novelOutlineTab"}) : uiI18n.t("notReady", {ns: "novelOutlineTab"})}
                        </Badge>
                      </div>
                      <div className="mt-1 text-xs leading-5 text-muted-foreground">{item.description}</div>
                    </div>
                  ))}
                </div>

                {readiness.blockingReasons.length > 0 ? (
                  <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
                    {readiness.blockingReasons.map((reason) => <div key={reason}>{reason}</div>)}
                  </div>
                ) : (
                  <div className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800">{uiI18n.t("theWorkspaceIsReadyToContinue", {ns: "novelOutlineTab"})}</div>
                )}
                {volumeMessage ? <div className="text-xs text-muted-foreground">{volumeMessage}</div> : null}
              </CardContent>
            </Card>

            <details className="group border-t border-border/60 pt-4">
              <summary className="cursor-pointer list-none">
                <CollapsibleSummary
                  title={uiI18n.t("volumeCountAndStrategyReview", {ns: "novelOutlineTab"})}
                  description={uiI18n.t("expandToReviewTheStrategyOrAdjustTheNumber", {ns: "novelOutlineTab"})}
                  meta={<Badge variant="outline">{volumeCountModeLabel}</Badge>}
                />
              </summary>

              <div className="mt-4 space-y-3">
                <Card className="self-start border-0 bg-muted/15 shadow-none">
                  <CardHeader className="pb-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <CardTitle className="text-base">{uiI18n.t("recommendedVolumeCount", {ns: "novelOutlineTab"})}</CardTitle>
                      <Badge variant="outline">{volumeCountModeLabel}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl bg-background/70 p-3">
                        <div className="text-xs text-muted-foreground">{uiI18n.t("chapterBudget", {ns: "novelOutlineTab"})}</div>
                        <div className="mt-1 text-lg font-semibold text-foreground"><UiText namespace="novelOutlineTab" messageKey="chapterbudgetNumberChapters" values={{chapterBudget: (volumeCountGuidance.chapterBudget)}} /></div>
                      </div>
                      <div className="rounded-xl bg-background/70 p-3">
                        <div className="text-xs text-muted-foreground">{uiI18n.t("suggestedRange", {ns: "novelOutlineTab"})}</div>
                        <div className="mt-1 text-lg font-semibold text-foreground"><UiText namespace="novelOutlineTab" messageKey="minNumberMaxNumberVolumes" values={{min: (volumeCountGuidance.decisionVolumeCountRange.min), max: (volumeCountGuidance.decisionVolumeCountRange.max)}} /></div>
                      </div>
                      <div className="rounded-xl bg-background/70 p-3">
                        <div className="text-xs text-muted-foreground">{uiI18n.t("recommendedVolumes", {ns: "novelOutlineTab"})}</div>
                        <div className="mt-1 text-lg font-semibold text-foreground"><UiText namespace="novelOutlineTab" messageKey="systemrecommendedvolumecountNumberVolumes" values={{systemRecommendedVolumeCount: (volumeCountGuidance.systemRecommendedVolumeCount)}} /></div>
                      </div>
                      <div className="rounded-xl bg-background/70 p-3">
                        <div className="text-xs text-muted-foreground">{uiI18n.t("detailedPlanningRange", {ns: "novelOutlineTab"})}</div>
                        <div className="mt-1 text-lg font-semibold text-foreground"><UiText namespace="novelOutlineTab" messageKey="minNumberMaxNumberVolumes" values={{min: (volumeCountGuidance.hardPlannedVolumeRange.min), max: (volumeCountGuidance.hardPlannedVolumeRange.max)}} /></div>
                      </div>
                    </div>

                    <div className="rounded-xl bg-background/70 p-3 text-xs leading-6 text-muted-foreground"><UiText namespace="novelOutlineTab" messageKey="structureVolumescaleprofilelabelVolumecountrationaleTheChapterBudgetUsesMinNumber" values={{volumeScaleProfileLabel: (volumeScaleProfileLabel), volumeCountRationale: (volumeCountGuidance.volumeCountRationale), min: (volumeCountGuidance.targetChapterRange.min), max: (volumeCountGuidance.targetChapterRange.max)}} /></div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant={customVolumeCountEnabled ? "default" : "outline"}
                        onClick={() => onCustomVolumeCountEnabledChange(!customVolumeCountEnabled)}
                      >
                        {customVolumeCountEnabled ? uiI18n.t("hideCustomVolumeCount", {ns: "novelOutlineTab"}) : uiI18n.t("customVolumeCount", {ns: "novelOutlineTab"})}
                      </Button>
                      <Button size="sm" variant="outline" onClick={onRestoreSystemRecommendedVolumeCount}>{uiI18n.t("restoreRecommendation", {ns: "novelOutlineTab"})}</Button>
                    </div>

                    {customVolumeCountEnabled ? (
                      <div className="rounded-xl bg-background/70 p-3">
                        <div className="grid gap-3 sm:grid-cols-[minmax(0,180px)_auto_auto] sm:items-end">
                          <label className="space-y-1 text-sm">
                            <span className="text-xs text-muted-foreground">{uiI18n.t("fixedVolumeCount", {ns: "novelOutlineTab"})}</span>
                            <input
                              type="number"
                              min={volumeCountGuidance.allowedVolumeCountRange.min}
                              max={volumeCountGuidance.allowedVolumeCountRange.max}
                              className="w-full rounded-md border bg-background p-2"
                              value={customVolumeCountInput}
                              onChange={(event) => onCustomVolumeCountInputChange(event.target.value)}
                            />
                          </label>
                          <Button size="sm" onClick={onApplyCustomVolumeCount}>{uiI18n.t("applyFixedVolumeCount", {ns: "novelOutlineTab"})}</Button>
                          <div className="text-xs text-muted-foreground"><UiText namespace="novelOutlineTab" messageKey="allowedMinNumberMaxNumberVolumesAFixedCount" values={{min: (volumeCountGuidance.allowedVolumeCountRange.min), max: (volumeCountGuidance.allowedVolumeCountRange.max)}} /></div>
                        </div>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>

                {critiqueReport ? (
                  <Card className="self-start border-0 bg-muted/15 shadow-none">
                    <CardHeader className="pb-3">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-base">{uiI18n.t("volumeStrategyReview", {ns: "novelOutlineTab"})}</CardTitle>
                        <Badge variant={critiqueReport.overallRisk === "high" ? "secondary" : critiqueReport.overallRisk === "medium" ? "outline" : "default"}><UiText namespace="novelOutlineTab" messageKey="riskOverallrisk" values={{overallRisk: (formatRebalanceSeverity(critiqueReport.overallRisk))}} /></Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <div className="rounded-md border p-3 text-xs text-muted-foreground">{critiqueReport.summary}</div>
                      {critiqueReport.issues.length > 0 ? (
                        <div className="space-y-2">
                          {critiqueReport.issues.map((issue) => (
                            <div key={`${issue.targetRef}-${issue.title}`} className="rounded-md border p-3 text-xs">
                              <div className="flex items-center gap-2">
                                <Badge variant="outline">{issue.targetRef}</Badge>
                                <Badge variant={issue.severity === "high" ? "secondary" : issue.severity === "medium" ? "outline" : "default"}>
                                  {formatRebalanceSeverity(issue.severity)}
                                </Badge>
                              </div>
                              <div className="mt-2 font-medium">{issue.title}</div>
                              <div className="mt-1 text-muted-foreground">{issue.detail}</div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                ) : null}
              </div>
            </details>
          </div>

          <details className="group border-t border-border/60 pt-4">
            <summary className="cursor-pointer list-none">
              <CollapsibleSummary
                title={uiI18n.t("textPreviewVersionsAndImpact", {ns: "novelOutlineTab"})}
                description={uiI18n.t("expandToInspectTheGeneratedTextCompareVersionsAnd", {ns: "novelOutlineTab"})}
              />
            </summary>

            <div className="mt-4 space-y-3">
              <Card className="self-start border-0 bg-muted/15 shadow-none">
                <CardHeader>
                  <CardTitle className="text-base">{uiI18n.t("generatedTextPreview", {ns: "novelOutlineTab"})}</CardTitle>
                </CardHeader>
                <CardContent>
                  <textarea className="min-h-[220px] w-full rounded-md border bg-muted/20 p-3 text-sm" readOnly value={draftText} />
                </CardContent>
              </Card>

              <Card className="self-start border-0 bg-muted/15 shadow-none">
                <CardHeader>
                  <CardTitle className="text-base">{uiI18n.t("versions", {ns: "novelOutlineTab"})}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  {volumeVersions.length > 0 ? (
                    <>
                      <SelectControl className="w-full rounded-md border bg-background p-2 text-sm" value={selectedVersionId} onChange={(event) => onSelectedVersionChange(event.target.value)}>
                        {volumeVersions.map((version) => (
                          <option key={version.id} value={version.id}>
                            V{version.version} · {versionStatusLabel(version.status)}
                          </option>
                        ))}
                      </SelectControl>
                      {selectedVersion ? (
                        <div className="rounded-md border p-2">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">V{selectedVersion.version}</span>
                            <Badge variant={versionStatusVariant(selectedVersion.status)}>
                              {versionStatusLabel(selectedVersion.status)}
                            </Badge>
                          </div>
                          <div className="text-xs text-muted-foreground"><UiText namespace="novelOutlineTab" messageKey="createdAtLabel" values={{value1: (formatDateTime(selectedVersion.createdAt))}} /></div>
                          <div className="mt-1 line-clamp-4 text-xs text-muted-foreground">{selectedVersion.diffSummary || uiI18n.t("noChangeSummary", {ns: "novelOutlineTab"})}</div>
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div className="text-xs text-muted-foreground">{uiI18n.t("saveADraftVersionToStartVersionHistory", {ns: "novelOutlineTab"})}</div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={onCreateDraftVersion} disabled={isCreatingDraftVersion || volumes.length === 0}>
                      {isCreatingDraftVersion ? uiI18n.t("savingEllipsis", {ns: "novelOutlineTab"}) : uiI18n.t("saveAsDraftVersion", {ns: "novelOutlineTab"})}
                    </Button>
                    <Button variant="outline" onClick={onLoadSelectedVersionToDraft} disabled={!selectedVersionId}>{uiI18n.t("replaceCurrentDraft", {ns: "novelOutlineTab"})}</Button>
                    <Button variant="secondary" onClick={onActivateVersion} disabled={isActivatingVersion || !selectedVersionId}>
                      {isActivatingVersion ? uiI18n.t("activating", {ns: "novelOutlineTab"}) : uiI18n.t("activateVersion", {ns: "novelOutlineTab"})}
                    </Button>
                    <Button variant="outline" onClick={onFreezeVersion} disabled={isFreezingVersion || !selectedVersionId}>
                      {isFreezingVersion ? uiI18n.t("freezing", {ns: "novelOutlineTab"}) : uiI18n.t("freezeThisVersion", {ns: "novelOutlineTab"})}
                    </Button>
                    <Button variant="outline" onClick={onLoadVersionDiff} disabled={isLoadingVersionDiff || !selectedVersionId}>
                      {isLoadingVersionDiff ? uiI18n.t("loadingStatus_9dc082", {ns: "novelOutlineTab"}) : uiI18n.t("viewVersionDifferences", {ns: "novelOutlineTab"})}
                    </Button>
                  </div>
                  {diffResult ? (
                    <div className="rounded-md border p-2 text-xs">
                      <div className="font-medium"><UiText namespace="novelOutlineTab" messageKey="differencesForVVersionNumber" values={{version: (diffResult.version)}} /></div>
                      <div className="text-muted-foreground"><UiText namespace="novelOutlineTab" messageKey="changedVolumesChangedvolumecountNumberAffectedChaptersChangedchaptercountNumberChanged" values={{changedVolumeCount: (diffResult.changedVolumeCount), changedChapterCount: (diffResult.changedChapterCount), changedLines: (diffResult.changedLines)}} /></div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>

              <Card className="self-start border-0 bg-muted/15 shadow-none">
                <CardHeader>
                  <CardTitle className="text-base">{uiI18n.t("impactAnalysis", {ns: "novelOutlineTab"})}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex flex-wrap gap-2">
                    <AiButton variant="outline" onClick={onAnalyzeDraftImpact} disabled={isAnalyzingDraftImpact || volumes.length === 0}>
                      {isAnalyzingDraftImpact ? uiI18n.t("analyzing", {ns: "novelOutlineTab"}) : uiI18n.t("analyzeCurrentDraft", {ns: "novelOutlineTab"})}
                    </AiButton>
                    <AiButton variant="outline" onClick={onAnalyzeVersionImpact} disabled={isAnalyzingVersionImpact || !selectedVersionId}>
                      {isAnalyzingVersionImpact ? uiI18n.t("analyzing", {ns: "novelOutlineTab"}) : uiI18n.t("analyzeCurrentVersion", {ns: "novelOutlineTab"})}
                    </AiButton>
                  </div>
                  {impactResult ? (
                    <div className="space-y-3 rounded-md border p-3 text-xs">
                      <div className="font-medium">{uiI18n.t("volumeImpactPreview", {ns: "novelOutlineTab"})}</div>
                      <div className="text-muted-foreground"><UiText namespace="novelOutlineTab" messageKey="affectedVolumesAffectedvolumecountNumberAffectedChaptersAffectedchaptercountNumberChanged" values={{affectedVolumeCount: (impactResult.affectedVolumeCount), affectedChapterCount: (impactResult.affectedChapterCount), changedLines: (impactResult.changedLines)}} /></div>
                      {impactResult.affectedBeats && impactResult.affectedBeats.length > 0 ? (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {impactResult.defaultImpactAction ? <Badge variant="default">{impactResult.defaultImpactAction}</Badge> : null}
                            {typeof impactResult.staleBeatCount === "number" ? <Badge variant="outline"><UiText namespace="novelOutlineTab" messageKey="unwrittenBeatsStalebeatcountNumber" values={{staleBeatCount: (impactResult.staleBeatCount)}} /></Badge> : null}
                            {typeof impactResult.lockedBeatCount === "number" && impactResult.lockedBeatCount > 0 ? (
                              <Badge variant="secondary"><UiText namespace="novelOutlineTab" messageKey="lockedBeatsLockedbeatcountNumber" values={{lockedBeatCount: (impactResult.lockedBeatCount)}} /></Badge>
                            ) : null}
                          </div>
                          <div className="space-y-2">
                            {impactResult.affectedBeats.slice(0, 8).map((beat) => (
                              <div key={`${beat.volumeId}-${beat.beatKey}`} className="rounded-md bg-background/70 p-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium"><UiText namespace="novelOutlineTab" messageKey="volumeVolumeorderNumberBeatlabelValue3" values={{volumeOrder: (beat.volumeOrder), beatLabel: (formatBeatUiLabel({key: beat.beatKey, label: beat.beatLabel, title: beat.beatTitle})), value3: ""}} /></span>
                                  <Badge variant={getBeatImpactStatusVariant(beat.status)}>
                                    {getBeatImpactStatusLabel(beat.status)}
                                  </Badge>
                                </div>
                                <div className="mt-1 text-muted-foreground">{formatBeatChapterOrders(beat.chapterOrders)}</div>
                              </div>
                            ))}
                          </div>
                          {impactResult.advancedImpactActions && impactResult.advancedImpactActions.length > 0 ? (
                            <div className="text-muted-foreground"><UiText namespace="novelOutlineTab" messageKey="advancedActionsValue1" values={{value1: (impactResult.advancedImpactActions.join(" / "))}} /></div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">{uiI18n.t("reviewTheVolumeImpactBeforeActivatingAVersion", {ns: "novelOutlineTab"})}</div>
                  )}
                </CardContent>
              </Card>
            </div>
          </details>
        </div>

        <Tabs value={workspaceTab} onValueChange={(value) => setWorkspaceTab(value as OutlineWorkspaceTab)} className="space-y-4">
          <TabsList className="h-auto flex-wrap justify-start bg-muted/60 p-1">
            <TabsTrigger value="current">{uiI18n.t("currentVolume", {ns: "novelOutlineTab"})}</TabsTrigger>
            <TabsTrigger value="strategy">{uiI18n.t("strategyOverview", {ns: "novelOutlineTab"})}</TabsTrigger>
            <TabsTrigger value="assets">{uiI18n.t("resourceConstraints", {ns: "novelOutlineTab"})}</TabsTrigger>
          </TabsList>

        <TabsContent value="strategy" className="mt-0 space-y-4">
        <Card className="border-0 bg-muted/15 shadow-none">
          <CardHeader className="pb-3">
            <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <CardTitle className="text-base">{uiI18n.t("volumeStrategySummary", {ns: "novelOutlineTab"})}</CardTitle>
                <div className="text-sm text-muted-foreground">{uiI18n.t("reviewRewardsAndEscalationAcrossTheBookThenChoose", {ns: "novelOutlineTab"})}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {strategyPlan ? (
                  <>
                    <Badge variant="outline"><UiText namespace="novelOutlineTab" messageKey="recommendedRecommendedvolumecountNumberVolumes" values={{recommendedVolumeCount: (strategyPlan.recommendedVolumeCount)}} /></Badge>
                    <Badge variant="secondary"><UiText namespace="novelOutlineTab" messageKey="detailedPlanHardplannedvolumecountNumberVolumes" values={{hardPlannedVolumeCount: (strategyPlan.hardPlannedVolumeCount)}} /></Badge>
                  </>
                ) : null}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {strategyPlan ? (
              <>
                <div className="grid gap-3 xl:grid-cols-3">
                  <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("readerRewardProgression", {ns: "novelOutlineTab"})}</div>
                    <div className="mt-2 text-sm leading-6 text-foreground">{strategyPlan.readerRewardLadder}</div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("escalationProgression", {ns: "novelOutlineTab"})}</div>
                    <div className="mt-2 text-sm leading-6 text-foreground">{strategyPlan.escalationLadder}</div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("midpointTurn", {ns: "novelOutlineTab"})}</div>
                    <div className="mt-2 text-sm leading-6 text-foreground">{strategyPlan.midpointShift}</div>
                  </div>
                </div>
                <div className="rounded-xl border border-border/70 p-4 text-sm text-muted-foreground">
                  <div className="text-xs">{uiI18n.t("volumeProgressionOverview", {ns: "novelOutlineTab"})}</div>
                  <div className="mt-2 leading-6">
                    {strategyPlan.volumes
                      .map((volume) => uiI18n.t("presentation.volumeSummary", {ns: "novelOutlineTab", order: volume.sortOrder, role: volume.roleLabel, reward: volume.coreReward}))
                      .join("；")}
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded-md border border-dashed p-4 text-xs text-muted-foreground">{uiI18n.t("generateAVolumeStrategyToBegin", {ns: "novelOutlineTab"})}</div>
            )}
          </CardContent>
        </Card>
        </TabsContent>

        <TabsContent value="assets" className="mt-0 space-y-4">
        <BookPayoffLedgerCard
          latestStateSnapshot={latestStateSnapshot}
          payoffLedger={payoffLedger}
        />

        <OutlineResourceCommitments
          selectedVolume={selectedVolume}
          resources={characterResources}
        />
        </TabsContent>

        <TabsContent value="current" className="mt-0">
          <OutlineCurrentVolumeWorkspace
            selectedVolume={selectedVolume}
            strategyPlan={strategyPlan}
            volumes={volumes}
            onSelectedVolumeChange={setSelectedVolumeId}
            onAddVolume={onAddVolume}
            onRemoveVolume={onRemoveVolume}
            onMoveVolume={onMoveVolume}
            onVolumeFieldChange={onVolumeFieldChange}
            onOpenPayoffsChange={onOpenPayoffsChange}
            onGoToStructuredTab={onGoToStructuredTab}
          />
        </TabsContent>
        </Tabs>
      </div>
      </section>
    </div>
  );
}
