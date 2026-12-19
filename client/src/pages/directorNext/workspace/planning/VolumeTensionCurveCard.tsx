import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { VolumeTensionCurveReviewItem } from "@ai-novel/shared/types/director/volumeTensionCurve";
import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import type { VolumeBeat, VolumeChapterPlan, VolumePlan } from "@ai-novel/shared/types/novel";
import { saveDirectorVolumeTensionCurve } from "@/api/directorNext";
import { queryKeys } from "@/api/queryKeys";
import { TensionCurveEditDialog } from "@/components/tensionCurve/TensionCurveEditDialog";
import TensionCurvePanel from "@/components/tensionCurve/TensionCurvePanel";
import type { TensionCurvePoint } from "@/components/tensionCurve/tensionCurveTypes";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, presentErrorMessage, useTranslation as useUiTranslation } from "@/i18n";
import type { Selection } from "../model";
import { chapterSelection, type PlannedChapter } from "../planning.ts";
import {
  applyTensionCurvePointEdit,
  buildVolumeTensionCurveChanges,
  buildVolumeTensionCurveModel,
  handBackTensionCurvePoints,
  toEditableConflictSeries,
} from "./volumeTensionCurve";

function rewardLabel(level: string | null): string | null {
  if (level === "setup") return uiI18n.t("historyAndCurve.tensionRewardSetup", { ns: "directorNext" });
  if (level === "partial") return uiI18n.t("historyAndCurve.tensionRewardPartial", { ns: "directorNext" });
  if (level === "major") return uiI18n.t("historyAndCurve.tensionRewardMajor", { ns: "directorNext" });
  return level;
}

export function VolumeTensionCurveCard({
  novelId,
  volume,
  rows,
  beats,
  viewportKey,
  onViewportChange,
  showRevealCurve,
  onShowRevealCurve,
  onSelect,
  reviewItems,
  onReviewItems,
}: {
  novelId: string;
  volume: VolumePlan;
  rows: PlannedChapter[];
  beats: VolumeBeat[];
  viewportKey: string;
  onViewportChange: (key: string) => void;
  showRevealCurve: boolean;
  onShowRevealCurve: (value: boolean) => void;
  onSelect: (item: Selection) => void;
  reviewItems: VolumeTensionCurveReviewItem[] | null;
  onReviewItems: (items: VolumeTensionCurveReviewItem[] | null) => void;
}) {
  const { i18n } = useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [baseline, setBaseline] = useState<TensionCurvePoint[] | null>(null);
  const [draft, setDraft] = useState<TensionCurvePoint[] | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<string | undefined>();
  const plans = useMemo(
    () => rows.map((row) => row.plan).filter((plan): plan is VolumeChapterPlan => Boolean(plan)),
    [rows],
  );
  const lockedChapterIds = useMemo(() => new Set(
    rows.filter((row) => row.plan && hasChapterProse(row.chapter)).map((row) => row.plan!.id),
  ), [rows]);
  const model = useMemo(() => {
    if (!plans.length) return null;
    return buildVolumeTensionCurveModel({
      chapters: plans,
      beats,
      includeRevealSeries: showRevealCurve,
      lockedChapterIds,
      labels: {
        conflict: uiI18n.t("historyAndCurve.conflictSeriesLabel", { ns: "directorNext" }),
        reveal: uiI18n.t("historyAndCurve.revealSeriesLabel", { ns: "directorNext" }),
        wholeVolume: uiI18n.t("historyAndCurve.wholeVolumeScope", { ns: "directorNext" }),
      },
    });
  }, [beats, i18n.language, lockedChapterIds, plans, showRevealCurve]);

  const editSeries = useMemo(() => {
    if (!model) return [];
    return toEditableConflictSeries(model.series).map((series) => (
      series.id === "conflictLevel" && draft ? { ...series, points: draft } : series
    ));
  }, [draft, model]);
  const conflictPoints = draft ?? model?.series.find((series) => series.id === "conflictLevel")?.points ?? [];
  const pendingChangeCount = baseline && draft ? buildVolumeTensionCurveChanges(baseline, draft).length : 0;

  if (!model) return null;
  const curve = model;

  function openEditor() {
    if (open) return;
    const points = curve.series.find((series) => series.id === "conflictLevel")?.points ?? [];
    setBaseline(points);
    setDraft(points);
    setOpen(true);
  }

  function closeEditor() {
    setOpen(false);
    setBaseline(null);
    setDraft(null);
    setSaveFailed(false);
  }

  function refreshPlanning() {
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.volumeWorkspace(novelId) }),
    ]);
  }

  async function commitClose(): Promise<boolean> {
    if (saving) return false;
    const changes = baseline && draft ? buildVolumeTensionCurveChanges(baseline, draft) : [];
    if (changes.length === 0) {
      closeEditor();
      return true;
    }
    setSaving(true);
    try {
      const response = await saveDirectorVolumeTensionCurve(novelId, volume.id, { changes });
      await refreshPlanning();
      const items = response.data?.reviewItems ?? [];
      onReviewItems(items.length > 0 ? items : null);
      if (items.length === 0) {
        toast.success(uiI18n.t("historyAndCurve.tensionSavedNoReview", { ns: "directorNext" }));
      }
      closeEditor();
      return true;
    } catch (error) {
      setSaveFailed(true);
      toast.error(presentErrorMessage(error instanceof Error ? error : new Error(String(error))));
      return false;
    } finally {
      setSaving(false);
    }
  }

  function openReviewedChapter(item: VolumeTensionCurveReviewItem) {
    const row = rows.find((entry) => entry.plan?.id === item.chapterPlanId);
    if (row) {
      onSelect(chapterSelection(row));
      return;
    }
    onSelect(item.chapterId ? { kind: "chapter", id: item.chapterId } : { kind: "plan", id: item.chapterPlanId });
  }

  const hasCurve = model.hasConflictValues || model.hasRevealValues;
  return (
    <section className="mt-6 space-y-2.5">
      {hasCurve ? (
        <>
          {model.hasRevealValues ? (
            <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
              <span>{uiI18n.t("historyAndCurve.toggleRevealSeries", { ns: "directorNext" })}</span>
              <Switch
                checked={showRevealCurve}
                onCheckedChange={onShowRevealCurve}
                aria-label={uiI18n.t("historyAndCurve.toggleRevealSeries", { ns: "directorNext" })}
                className="h-5 w-9"
              />
            </div>
          ) : null}
          <TensionCurvePanel
            title={uiI18n.t("historyAndCurve.plannedCurveTitle", { ns: "directorNext" })}
            subtitle={uiI18n.t("historyAndCurve.plannedCurveSubtitle", { ns: "directorNext" })}
            series={model.series}
            viewportOptions={model.viewportOptions}
            selectedViewportKey={viewportKey}
            onViewportChange={onViewportChange}
            readonly
            compact
            onRequestEdit={openEditor}
          />
        </>
      ) : (
        <p className="rounded-lg bg-muted/25 px-3.5 py-2.5 text-xs text-muted-foreground">
          {uiI18n.t("historyAndCurve.noPlannedCurveData", { ns: "directorNext" })}
        </p>
      )}
      {reviewItems && reviewItems.length > 0 ? (
        <div className="rounded-md bg-amber-50 px-3.5 py-3 text-sm text-amber-950">
          <div className="flex items-start justify-between gap-3">
            <p className="leading-6">{uiI18n.t("historyAndCurve.tensionReviewTitle", { ns: "directorNext" })}</p>
            <Button type="button" size="sm" variant="ghost" className="h-8 shrink-0 px-2 text-xs" onClick={() => onReviewItems(null)}>
              {uiI18n.t("historyAndCurve.dismissTensionReview", { ns: "directorNext" })}
            </Button>
          </div>
          <ul className="mt-2 space-y-1">
            {reviewItems.map((item) => {
              const reward = item.kind === "reader_experience_contract" ? rewardLabel(item.rewardLevel) : null;
              const label = uiI18n.t(
                item.kind === "chapter_outline" ? "historyAndCurve.tensionReviewOutline" : "historyAndCurve.tensionReviewContract",
                { ns: "directorNext", chapterOrder: item.chapterOrder, title: item.title },
              );
              return (
                <li key={`${item.kind}:${item.chapterPlanId}`}>
                  <button
                    type="button"
                    className="text-left leading-6 hover:underline"
                    aria-label={uiI18n.t("historyAndCurve.openTensionReviewChapter", { ns: "directorNext" })}
                    onClick={() => openReviewedChapter(item)}
                  >
                    {label}
                    {reward ? <span className="text-amber-800"> · {uiI18n.t("historyAndCurve.tensionReviewReward", { ns: "directorNext", rewardLevel: reward })}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <TensionCurveEditDialog
        open={open}
        onOpenChange={(next) => {
          if (next) openEditor();
          else void commitClose();
        }}
        title={uiI18n.t("editTensionCurve", { ns: "tensionCurve" })}
        description={uiI18n.t("historyAndCurve.editPlannedCurveDescription", { ns: "directorNext" })}
        series={editSeries}
        viewportOptions={model.viewportOptions}
        selectedViewportKey={viewportKey}
        onViewportChange={onViewportChange}
        strategyVolume={{
          roleLabel: volume.title,
          coreReward: volume.mainPromise,
          escalationFocus: volume.primaryPressureSource ?? volume.climax,
        }}
        beats={beats.map((beat) => ({
          key: beat.key,
          label: beat.title || beat.label,
          chapterSpanHint: beat.chapterSpanHint,
          summary: beat.summary,
          mustDeliver: beat.mustDeliver,
        }))}
        chapters={plans.map((plan) => {
          const point = conflictPoints.find((item) => item.id === plan.id);
          return {
            id: plan.id,
            chapterId: plan.chapterId,
            chapterOrder: plan.chapterOrder,
            beatKey: plan.beatKey,
            title: plan.title,
            summary: plan.summary,
            purpose: plan.purpose,
            exclusiveEvent: plan.exclusiveEvent,
            conflictLevel: point ? point.value : plan.conflictLevel,
            conflictLevelSource: point ? point.source ?? null : plan.conflictLevelSource ?? null,
            locked: lockedChapterIds.has(plan.id),
          };
        })}
        selectedChapterId={selectedChapterId}
        onSelectChapter={setSelectedChapterId}
        onOpenChapterDetail={(chapterId) => {
          void commitClose().then((saved) => {
            if (!saved) return;
            const row = rows.find((entry) => entry.plan?.id === chapterId);
            if (row) onSelect(chapterSelection(row));
          });
        }}
        onPointChange={(seriesId, pointId, value) => {
          if (seriesId !== "conflictLevel" || !baseline) return;
          setDraft((current) => applyTensionCurvePointEdit(current ?? baseline, pointId, value));
        }}
        onPointRelease={(seriesId, pointId) => {
          if (seriesId !== "conflictLevel" || !baseline) return;
          setDraft((current) => handBackTensionCurvePoints(current ?? baseline, baseline, new Set([pointId])));
        }}
        onPointReleaseMany={(seriesId, points) => {
          if (seriesId !== "conflictLevel" || !baseline) return;
          setDraft((current) => handBackTensionCurvePoints(
            current ?? baseline,
            baseline,
            new Set(points.map((point) => point.pointId)),
          ));
        }}
        confirmLabel={saving
          ? uiI18n.t("savingTensionCurve", { ns: "tensionCurve" })
          : pendingChangeCount > 0
            ? uiI18n.t("saveAndFinish", { ns: "tensionCurve" })
            : uiI18n.t("finishEditing", { ns: "tensionCurve" })}
        discardAction={saveFailed ? {
          label: uiI18n.t("historyAndCurve.discardTensionDraft", { ns: "directorNext" }),
          onClick: () => {
            closeEditor();
            void refreshPlanning();
          },
        } : undefined}
        confirmPending={saving}
      />
    </section>
  );
}
