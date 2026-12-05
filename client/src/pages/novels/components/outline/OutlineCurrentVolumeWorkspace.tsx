import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import TensionCurvePanel, { type TensionCurveSeries } from "@/components/tensionCurve/TensionCurvePanel";
import VolumePayoffOverviewCard from "../VolumePayoffOverviewCard";
import type { OutlineTabViewProps } from "../NovelEditView.types";

type OutlineVolume = OutlineTabViewProps["volumes"][number];

interface OutlineCurrentVolumeWorkspaceProps {
  selectedVolume: OutlineVolume | undefined;
  strategyPlan: OutlineTabViewProps["strategyPlan"];
  volumes: OutlineVolume[];
  onSelectedVolumeChange: (volumeId: string) => void;
  onAddVolume: () => void;
  onRemoveVolume: OutlineTabViewProps["onRemoveVolume"];
  onMoveVolume: OutlineTabViewProps["onMoveVolume"];
  onVolumeFieldChange: OutlineTabViewProps["onVolumeFieldChange"];
  onOpenPayoffsChange: OutlineTabViewProps["onOpenPayoffsChange"];
  onGoToStructuredTab: () => void;
}

export default function OutlineCurrentVolumeWorkspace(props: OutlineCurrentVolumeWorkspaceProps) {
  useUiTranslation("novelOutline");
  const {
    selectedVolume,
    strategyPlan,
    volumes,
    onSelectedVolumeChange,
    onAddVolume,
    onRemoveVolume,
    onMoveVolume,
    onVolumeFieldChange,
    onOpenPayoffsChange,
    onGoToStructuredTab,
  } = props;
  const selectedStrategyVolume = selectedVolume
    ? strategyPlan?.volumes.find((item) => item.sortOrder === selectedVolume.sortOrder) ?? null
    : null;
  const tensionCurveSeries: TensionCurveSeries[] = selectedVolume
    ? [
        {
          id: "conflictLevel",
          label: uiI18n.t("presentation.conflictIntensity", {ns: "novelOutline"}),
          color: "#2563eb",
          points: selectedVolume.chapters.map((chapter) => ({
            id: chapter.id,
            chapterOrder: chapter.chapterOrder,
            title: chapter.title || uiI18n.t("presentation.chapterNumber", {ns: "novelOutline", order: chapter.chapterOrder}),
            value: typeof chapter.conflictLevel === "number" ? chapter.conflictLevel : null,
            source: chapter.conflictLevelSource ?? "ai",
          })),
        },
      ]
    : [];

  if (!selectedVolume) {
    return (
      <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("selectAVolumeOnTheLeftOrGenerateThe", {ns: "novelOutline"})}</div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border/70 bg-[linear-gradient(135deg,hsl(var(--background))_0%,hsl(var(--muted)/0.34)_100%)] p-4">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default"><UiText namespace="novelOutline" messageKey="volumeSortorderNumber" values={{sortOrder: (selectedVolume.sortOrder)}} /></Badge>
              {selectedStrategyVolume ? (
                <Badge variant={selectedStrategyVolume.planningMode === "hard" ? "secondary" : "outline"}>
                  {selectedStrategyVolume.planningMode === "hard" ? uiI18n.t("hardPlanning", {ns: "novelOutline"}) : uiI18n.t("flexiblePlan", {ns: "novelOutline"})}
                </Badge>
              ) : null}
              <Badge variant="outline"><UiText namespace="novelOutline" messageKey="lengthNumberChapters" values={{length: (selectedVolume.chapters.length)}} /></Badge>
            </div>
            <div className="text-lg font-semibold tracking-tight">
              {selectedVolume.title || selectedStrategyVolume?.roleLabel || uiI18n.t("volumeSortorderNumber", {ns: "novelOutline", sortOrder: uiTextValue((selectedVolume.sortOrder), "template")})}
            </div>
            <div className="max-w-4xl text-sm leading-6 text-muted-foreground">
              {selectedVolume.mainPromise || selectedVolume.summary || selectedStrategyVolume?.coreReward || uiI18n.t("defineTheReaderSRewardThenAddAnOpening", {ns: "novelOutline"})}
            </div>
          </div>
          <div className="grid min-w-[220px] grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl border border-border/60 bg-background/75 p-3">
              <div className="text-muted-foreground">{uiI18n.t("pressureSource", {ns: "novelOutline"})}</div>
              <div className="mt-1 line-clamp-2 font-medium">{selectedVolume.primaryPressureSource || uiI18n.t("missing", {ns: "novelOutline"})}</div>
            </div>
            <div className="rounded-xl border border-border/60 bg-background/75 p-3">
              <div className="text-muted-foreground">{uiI18n.t("endPayoff", {ns: "novelOutline"})}</div>
              <div className="mt-1 line-clamp-2 font-medium">{selectedVolume.payoffType || selectedVolume.climax || uiI18n.t("missing", {ns: "novelOutline"})}</div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid items-start gap-3 xl:grid-cols-[320px_minmax(0,1fr)]">
        <Card className="self-start xl:sticky xl:top-4">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-base font-semibold">{uiI18n.t("volumeNavigation", {ns: "novelOutline"})}</div>
                <div className="text-sm text-muted-foreground">{uiI18n.t("useTheTitlesAndSummariesToChooseAVolume", {ns: "novelOutline"})}</div>
              </div>
              <Button size="sm" variant="outline" onClick={onAddVolume}>{uiI18n.t("addVolume", {ns: "novelOutline"})}</Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {volumes.length > 0 ? (
              <div className="max-h-[720px] space-y-2 overflow-y-auto pr-1">
                {volumes.map((volume) => {
                  const strategyVolume = strategyPlan?.volumes.find((item) => item.sortOrder === volume.sortOrder) ?? null;
                  const isSelected = selectedVolume.id === volume.id;
                  return (
                    <button
                      key={volume.id}
                      type="button"
                      onClick={() => onSelectedVolumeChange(volume.id)}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        isSelected
                          ? "border-sky-400/70 bg-sky-50 shadow-sm ring-1 ring-sky-200"
                          : "border-border/70 bg-background hover:border-primary/30 hover:bg-muted/30"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant={isSelected ? "default" : "outline"}><UiText namespace="novelOutline" messageKey="volumeSortorderNumber" values={{sortOrder: (volume.sortOrder)}} /></Badge>
                        {strategyVolume ? (
                          <Badge variant={strategyVolume.planningMode === "hard" ? "secondary" : "outline"}>
                            {strategyVolume.planningMode === "hard" ? uiI18n.t("hardPlanning", {ns: "novelOutline"}) : uiI18n.t("flexiblePlan", {ns: "novelOutline"})}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="mt-2 text-sm font-medium">
                        {volume.title || strategyVolume?.roleLabel || uiI18n.t("volumeSortorderNumber", {ns: "novelOutline", sortOrder: uiTextValue((volume.sortOrder), "template")})}
                      </div>
                      <div className="mt-1 line-clamp-3 text-xs leading-5 text-muted-foreground">
                        {volume.summary || volume.mainPromise || strategyVolume?.coreReward || uiI18n.t("addATitleAndSummaryToHelpIdentifyThis", {ns: "novelOutline"})}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-md border border-dashed p-4 text-xs text-muted-foreground">{uiI18n.t("generateAVolumeStrategyThenGenerateTheBookS", {ns: "novelOutline"})}</div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-3">
          <VolumePayoffOverviewCard selectedVolume={selectedVolume} />
          <TensionCurvePanel
            title={uiI18n.t("volumeTension", {ns: "novelOutline"})}
            subtitle={uiI18n.t("presentation.reviewChapterConflictLevelsRedPointsAreManualAnchors", {ns: "novelOutline"})}
            series={tensionCurveSeries}
            readonly
            compact
          />
          <div className="flex justify-end">
            <Button type="button" size="sm" variant="outline" onClick={onGoToStructuredTab}>{uiI18n.t("editTheCurveInBeatsAndChapters", {ns: "novelOutline"})}</Button>
          </div>
          <Card key={selectedVolume.id} className="overflow-hidden">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant="outline"><UiText namespace="novelOutline" messageKey="volumeSortorderNumber" values={{sortOrder: (selectedVolume.sortOrder)}} /></Badge>
                  {selectedStrategyVolume ? (
                    <Badge variant={selectedStrategyVolume.planningMode === "hard" ? "secondary" : "outline"}>
                      {selectedStrategyVolume.planningMode === "hard" ? uiI18n.t("hardPlanning", {ns: "novelOutline"}) : uiI18n.t("flexiblePlan", {ns: "novelOutline"})}
                    </Badge>
                  ) : null}
                  {selectedStrategyVolume?.roleLabel ? <span className="text-sm text-muted-foreground">{selectedStrategyVolume.roleLabel}</span> : null}
                  <span className="text-sm text-muted-foreground">
                    {selectedVolume.chapters.length > 0
                      ? uiI18n.t("chaptersChapterorderNumberChapterorder2Number", {ns: "novelOutline", chapterOrder: uiTextValue((selectedVolume.chapters[0]?.chapterOrder), "template"), chapterOrder2: uiTextValue((selectedVolume.chapters[selectedVolume.chapters.length - 1]?.chapterOrder), "template")})
                      : uiI18n.t("noChapterPlan", {ns: "novelOutline"})}
                  </span>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => onMoveVolume(selectedVolume.id, -1)} disabled={selectedVolume.sortOrder === 1}>{uiI18n.t("moveUp", {ns: "novelOutline"})}</Button>
                  <Button size="sm" variant="outline" onClick={() => onMoveVolume(selectedVolume.id, 1)} disabled={selectedVolume.sortOrder === volumes.length}>{uiI18n.t("moveDown", {ns: "novelOutline"})}</Button>
                  <Button size="sm" variant="outline" onClick={() => onRemoveVolume(selectedVolume.id)} disabled={volumes.length <= 1}>{uiI18n.t("delete", {ns: "novelOutline"})}</Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <VolumeEditSection
                title={uiI18n.t("volumePurpose", {ns: "novelOutline"})}
                description={uiI18n.t("defineThisVolumeSFirstImpressionPromiseAndCore", {ns: "novelOutline"})}
              >
                <VolumeTextField label={uiI18n.t("volumeTitle", {ns: "novelOutline"})} value={selectedVolume.title} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "title", value)} wide singleLine />
                <VolumeTextField label={uiI18n.t("volumeSummary", {ns: "novelOutline"})} value={selectedVolume.summary ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "summary", value)} />
                <VolumeTextField label={uiI18n.t("openingHook", {ns: "novelOutline"})} value={selectedVolume.openingHook ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "openingHook", value)} />
                <VolumeTextField label={uiI18n.t("mainPromise", {ns: "novelOutline"})} value={selectedVolume.mainPromise ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "mainPromise", value)} />
                <VolumeTextField label={uiI18n.t("coreSellingPoint", {ns: "novelOutline"})} value={selectedVolume.coreSellingPoint ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "coreSellingPoint", value)} />
              </VolumeEditSection>

              <VolumeEditSection
                title={uiI18n.t("sustainedPressure", {ns: "novelOutline"})}
                description={uiI18n.t("planThePressureEscalationAndCharacterChangesThatSustain", {ns: "novelOutline"})}
              >
                <VolumeTextField label={uiI18n.t("mainPressureSource", {ns: "novelOutline"})} value={selectedVolume.primaryPressureSource ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "primaryPressureSource", value)} />
                <VolumeTextField label={uiI18n.t("escalation", {ns: "novelOutline"})} value={selectedVolume.escalationMode ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "escalationMode", value)} />
                <VolumeTextField label={uiI18n.t("protagonistChange", {ns: "novelOutline"})} value={selectedVolume.protagonistChange ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "protagonistChange", value)} />
                <VolumeTextField label={uiI18n.t("midSectionRisks", {ns: "novelOutline"})} value={selectedVolume.midVolumeRisk ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "midVolumeRisk", value)} />
              </VolumeEditSection>

              <VolumeEditSection
                title={uiI18n.t("payoffsAndMomentum", {ns: "novelOutline"})}
                description={uiI18n.t("defineTheEndingRewardUnresolvedPromisesAndMomentumInto", {ns: "novelOutline"})}
              >
                <VolumeTextField label={uiI18n.t("volumeClimax", {ns: "novelOutline"})} value={selectedVolume.climax ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "climax", value)} />
                <VolumeTextField label={uiI18n.t("payoffType", {ns: "novelOutline"})} value={selectedVolume.payoffType ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "payoffType", value)} />
                <VolumeTextField label={uiI18n.t("nextVolumeHook", {ns: "novelOutline"})} value={selectedVolume.nextVolumeHook ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "nextVolumeHook", value)} />
                <VolumeTextField label={uiI18n.t("resetBetweenVolumes", {ns: "novelOutline"})} value={selectedVolume.resetPoint ?? ""} onChange={(value) => onVolumeFieldChange(selectedVolume.id, "resetPoint", value)} />
                <VolumeTextField
                  label={uiI18n.t("unresolvedPayoffs", {ns: "novelOutline"})}
                  value={selectedVolume.openPayoffs.join("\n")}
                  onChange={(value) => onOpenPayoffsChange(selectedVolume.id, value)}
                  placeholder={uiI18n.t("onePerLineOrSeparatedByChineseCommas", {ns: "novelOutline"})}
                  wide
                />
              </VolumeEditSection>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function VolumeEditSection(props: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  useUiTranslation("novelOutline");
  return (
    <section className="rounded-2xl border border-border/60 bg-muted/10 p-3">
      <div className="mb-3 flex flex-col gap-1 border-b border-border/50 pb-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-sm font-semibold text-foreground">{props.title}</div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">{props.description}</div>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">{props.children}</div>
    </section>
  );
}

function VolumeTextField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  wide?: boolean;
  singleLine?: boolean;
}) {
  useUiTranslation("novelOutline");
  return (
    <label className={`space-y-1 text-sm ${props.wide ? "md:col-span-2" : ""}`}>
      <span className="text-xs text-muted-foreground">{props.label}</span>
      {props.singleLine ? (
        <input
          className="w-full rounded-md border bg-background p-2"
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
        />
      ) : (
        <textarea
          className="min-h-[84px] w-full rounded-md border bg-background p-2"
          placeholder={props.placeholder}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
        />
      )}
    </label>
  );
}
