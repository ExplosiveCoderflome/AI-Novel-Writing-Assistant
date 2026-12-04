import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import type { UiMessage } from "@ai-novel/shared/types/api";
import { localizeMessage } from "@/i18n";
import { UnlockKeyhole } from "lucide-react";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  getChapterExecutionDetailStatus,
  type ChapterDetailBatchSelection,
} from "../../../chapterDetailPlanning.shared";
import type { StructuredTabViewProps } from "../../NovelEditView.types";
import SelectControl from "@/components/common/SelectControl";

const textareaClassName =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type StructuredVolume = StructuredTabViewProps["volumes"][number];
type StructuredChapter = StructuredVolume["chapters"][number];
type BatchMode = "count" | "visible_all" | "volume_all";

interface BatchPlan {
  count: number;
  hint: string;
  hintUiMessage?: UiMessage;
  request: ChapterDetailBatchSelection;
}

function renderChapterDetailStatusBadge(
  status: ReturnType<typeof getChapterExecutionDetailStatus>,
) {
  if (status === "complete") {
    return <Badge variant="secondary">{uiI18n.t("refined", {ns: "novelStructuredChapterDetailCard"})}</Badge>;
  }
  if (status === "partial") {
    return <Badge>{uiI18n.t("refining", {ns: "novelStructuredChapterDetailCard"})}</Badge>;
  }
  return <Badge variant="outline">{uiI18n.t("needsRefinement", {ns: "novelStructuredChapterDetailCard"})}</Badge>;
}

interface StructuredChapterDetailCardProps {
  selectedVolume: StructuredVolume | undefined;
  selectedChapter: StructuredChapter | null;
  visibleChapters: StructuredChapter[];
  selectedChapterBeatLabel?: string | null;
  selectedChapterIndex: number;
  showChapterAdvanced: boolean;
  onToggleAdvanced: () => void;
  isGeneratingChapterDetail: boolean;
  isGeneratingChapterDetailBundle: boolean;
  generatingChapterDetailMode: "purpose" | "boundary" | "task_sheet" | "";
  generatingChapterDetailChapterId: string;
  chapterDetailFailure: StructuredTabViewProps["chapterDetailFailure"];
  onGenerateChapterDetail: StructuredTabViewProps["onGenerateChapterDetail"];
  onGenerateChapterDetailBundle: StructuredTabViewProps["onGenerateChapterDetailBundle"];
  onRetryFailedChapterDetail: StructuredTabViewProps["onRetryFailedChapterDetail"];
  onChapterFieldChange: StructuredTabViewProps["onChapterFieldChange"];
  onChapterNumberChange: StructuredTabViewProps["onChapterNumberChange"];
  onChapterPayoffRefsChange: StructuredTabViewProps["onChapterPayoffRefsChange"];
  onMoveChapter: StructuredTabViewProps["onMoveChapter"];
  onRemoveChapter: StructuredTabViewProps["onRemoveChapter"];
  locked: boolean;
}

export default function StructuredChapterDetailCard(props: StructuredChapterDetailCardProps) {
  useUiTranslation("novelStructuredChapterDetailCard");
  const {
    selectedVolume,
    selectedChapter,
    visibleChapters,
    selectedChapterBeatLabel,
    selectedChapterIndex,
    showChapterAdvanced,
    onToggleAdvanced,
    isGeneratingChapterDetail,
    isGeneratingChapterDetailBundle,
    generatingChapterDetailMode,
    generatingChapterDetailChapterId,
    chapterDetailFailure,
    onGenerateChapterDetail,
    onGenerateChapterDetailBundle,
    onRetryFailedChapterDetail,
    onChapterFieldChange,
    onChapterNumberChange,
    onChapterPayoffRefsChange,
    onMoveChapter,
    onRemoveChapter,
    locked,
  } = props;

  const [batchMode, setBatchMode] = useState<BatchMode>("count");
  const [batchCount, setBatchCount] = useState(3);

  const volumeChapters = selectedVolume?.chapters ?? [];
  const remainingChapters = selectedChapterIndex >= 0 ? volumeChapters.slice(selectedChapterIndex) : [];
  const hasVisibleBatch = visibleChapters.length > 1 && visibleChapters.length < volumeChapters.length;
  const hasVolumeBatch = volumeChapters.length > 1;
  const hasCountBatch = remainingChapters.length > 1;
  const chapterDetailStatus = selectedChapter ? getChapterExecutionDetailStatus(selectedChapter) : "empty";

  useEffect(() => {
    if (hasCountBatch) {
      setBatchCount((current) => Math.min(Math.max(current, 2), remainingChapters.length));
      return;
    }
    setBatchCount(1);
  }, [hasCountBatch, remainingChapters.length]);

  useEffect(() => {
    if (batchMode === "count" && !hasCountBatch) {
      if (hasVisibleBatch) {
        setBatchMode("visible_all");
        return;
      }
      if (hasVolumeBatch) {
        setBatchMode("volume_all");
      }
      return;
    }
    if (batchMode === "visible_all" && !hasVisibleBatch) {
      setBatchMode(hasCountBatch ? "count" : "volume_all");
      return;
    }
    if (batchMode === "volume_all" && !hasVolumeBatch) {
      setBatchMode("count");
    }
  }, [batchMode, hasCountBatch, hasVisibleBatch, hasVolumeBatch]);

  const batchPlan = useMemo<BatchPlan | null>((): BatchPlan | null => {
    if (!selectedVolume || !selectedChapter) {
      return null;
    }
    if (batchMode === "visible_all" && hasVisibleBatch) {
      return {
        count: visibleChapters.length,
        hint: `会按照当前节奏筛选，一次补齐当前可见的 ${visibleChapters.length} 章。`,
        hintUiMessage: {key: "novelStructuredChapterDetailCard:presentation.visibleBatchHint", params: {count: visibleChapters.length}},
        request: {
          chapterIds: visibleChapters.map((chapter) => chapter.id),
          label: `当前可见的 ${visibleChapters.length} 章`,
        },
      };
    }
    if (batchMode === "volume_all" && hasVolumeBatch) {
      return {
        count: volumeChapters.length,
        hint: `会从第 1 章到第 ${volumeChapters.length} 章，连续补齐当前卷全部章节的细化资产。`,
        hintUiMessage: {key: "novelStructuredChapterDetailCard:presentation.volumeBatchHint", params: {count: volumeChapters.length}},
        request: {
          chapterIds: volumeChapters.map((chapter) => chapter.id),
          label: `本卷全部 ${volumeChapters.length} 章`,
        },
      };
    }
    if (!hasCountBatch) {
      return null;
    }
    const count = Math.min(Math.max(batchCount, 2), remainingChapters.length);
    return {
      count,
      hint: `会从第${selectedChapter.chapterOrder}章开始，顺次细化接下来的 ${count} 章。`,
      hintUiMessage: {key: "novelStructuredChapterDetailCard:presentation.countBatchHint", params: {order: selectedChapter.chapterOrder, count}},
      request: {
        chapterIds: remainingChapters.slice(0, count).map((chapter) => chapter.id),
        label: `从第${selectedChapter.chapterOrder}章起连续 ${count} 章`,
      },
    };
  }, [
    batchCount,
    batchMode,
    hasCountBatch,
    hasVisibleBatch,
    hasVolumeBatch,
    remainingChapters,
    selectedChapter,
    selectedVolume,
    visibleChapters,
    volumeChapters,
  ]);

  const currentBundleRunning = Boolean(
    selectedChapter
    && isGeneratingChapterDetailBundle
    && generatingChapterDetailChapterId === selectedChapter.id,
  );

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base leading-none">{uiI18n.t("currentChapterDetails", {ns: "novelStructuredChapterDetailCard"})}</CardTitle>
              {selectedChapter ? (
                <>
                  <Badge variant="outline"><UiText namespace="novelStructuredChapterDetailCard" messageKey="chapterNumber" values={{chapterOrder: (selectedChapter.chapterOrder)}} /></Badge>
                  {selectedChapterBeatLabel ? <Badge variant="secondary">{selectedChapterBeatLabel}</Badge> : null}
                  {renderChapterDetailStatusBadge(chapterDetailStatus)}
                </>
              ) : null}
            </div>
            <div className="text-sm text-muted-foreground">
              {selectedChapter
                ? uiI18n.t("addATitleSummaryPurposeAndTaskSheetThese", {ns: "novelStructuredChapterDetailCard"})
                : uiI18n.t("selectAChapterOnTheLeftToRefineIt", {ns: "novelStructuredChapterDetailCard"})}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {selectedVolume && selectedChapter ? (
              <AiButton
                size="sm"
                onClick={() => onGenerateChapterDetailBundle(selectedVolume.id, selectedChapter.id)}
                disabled={isGeneratingChapterDetail || locked}
              >
                {currentBundleRunning ? uiI18n.t("refiningThisChapter", {ns: "novelStructuredChapterDetailCard"}) : uiI18n.t("refineThisChapter", {ns: "novelStructuredChapterDetailCard"})}
              </AiButton>
            ) : null}
            <Button size="sm" variant="outline" onClick={onToggleAdvanced}>
              {showChapterAdvanced ? uiI18n.t("hideAdvancedSettings", {ns: "novelStructuredChapterDetailCard"}) : uiI18n.t("showAdvancedSettings", {ns: "novelStructuredChapterDetailCard"})}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {chapterDetailFailure ? (
          <div className="flex flex-col gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="font-medium"><UiText namespace="novelStructuredChapterDetailCard" messageKey="chapterChapterorderNumberValue2Incomplete" values={{chapterOrder: (chapterDetailFailure.chapterOrder), value2: (chapterDetailFailure.mode === "purpose" ? uiI18n.t("chapterGoal", {ns: "novelStructuredChapterDetailCard"}) : chapterDetailFailure.mode === "boundary" ? uiI18n.t("executionBoundaries", {ns: "novelStructuredChapterDetailCard"}) : uiI18n.t("taskSheet", {ns: "novelStructuredChapterDetailCard"}))}} /></div>
              <div className="text-xs text-muted-foreground">{uiI18n.t("completedDetailsAreSavedContinueTheRemainingWorkHere", {ns: "novelStructuredChapterDetailCard"})}</div>
            </div>
            {onRetryFailedChapterDetail ? (
              <AiButton size="sm" onClick={onRetryFailedChapterDetail} disabled={isGeneratingChapterDetail || locked}>{uiI18n.t("continueFromTheFailedStep", {ns: "novelStructuredChapterDetailCard"})}</AiButton>
            ) : null}
          </div>
        ) : null}
        {selectedVolume && selectedChapter ? (
          <>
            <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div className="space-y-1">
                  <div className="text-sm font-medium">{uiI18n.t("batchRefinement", {ns: "novelStructuredChapterDetailCard"})}</div>
                  <div className="text-xs leading-6 text-muted-foreground">{uiI18n.t("refineANumberOfChaptersFromTheCurrentOne", {ns: "novelStructuredChapterDetailCard"})}</div>
                </div>
                <AiButton
                  size="sm"
                  variant="secondary"
                  onClick={() => onGenerateChapterDetailBundle(selectedVolume.id, batchPlan?.request ?? { chapterIds: [] })}
                  disabled={isGeneratingChapterDetail || locked || !batchPlan}
                >
                  {isGeneratingChapterDetailBundle ? uiI18n.t("refiningChapters", {ns: "novelStructuredChapterDetailCard"}) : batchPlan
                    ? uiI18n.t("presentation.refineBatchCount", {ns: "novelStructuredChapterDetailCard", count: batchPlan.count})
                    : uiI18n.t("batchRefinement", {ns: "novelStructuredChapterDetailCard"})}
                </AiButton>
              </div>

              <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_160px]">
                <label className="space-y-2 text-sm">
                  <span className="text-xs text-muted-foreground">{uiI18n.t("scope", {ns: "novelStructuredChapterDetailCard"})}</span>
                  <SelectControl
                    className="w-full rounded-xl border bg-background px-3 py-2 text-sm text-foreground"
                    value={batchMode}
                    onChange={(event) => setBatchMode(event.target.value as BatchMode)}
                  >
                    <option value="count" disabled={!hasCountBatch}>{uiI18n.t("consecutiveChaptersFromHere", {ns: "novelStructuredChapterDetailCard"})}</option>
                    {hasVisibleBatch ? <option value="visible_all">{uiI18n.t("visibleChapters", {ns: "novelStructuredChapterDetailCard"})}</option> : null}
                    {hasVolumeBatch ? <option value="volume_all">{uiI18n.t("allChaptersInThisVolume", {ns: "novelStructuredChapterDetailCard"})}</option> : null}
                  </SelectControl>
                </label>
                <label className="space-y-2 text-sm">
                  <span className="text-xs text-muted-foreground">{batchMode === "count" ? uiI18n.t("chapterCount", {ns: "novelStructuredChapterDetailCard"}) : uiI18n.t("selectedScope", {ns: "novelStructuredChapterDetailCard"})}</span>
                  {batchMode === "count" ? (
                    <Input
                      type="number"
                      min={hasCountBatch ? 2 : 1}
                      max={Math.max(remainingChapters.length, 1)}
                      value={batchCount}
                      onChange={(event) => setBatchCount(Number(event.target.value || 0))}
                      disabled={!hasCountBatch}
                    />
                  ) : (
                    <div className="rounded-xl border border-border/70 bg-background px-3 py-2 text-sm text-foreground">
                      {batchPlan ? uiI18n.t("characterChapterCountLabel", {ns: "novelStructuredChapterDetailCard", valueCount: uiTextValue((batchPlan.count), "template")}) : uiI18n.t("unavailableStatus", {ns: "novelStructuredChapterDetailCard"})}
                    </div>
                  )}
                </label>
              </div>

              <div className="mt-2 text-xs leading-6 text-muted-foreground">
                {locked
                  ? uiI18n.t("generateThisVolumeSBeatSheetBeforeRefiningChapters", {ns: "novelStructuredChapterDetailCard"})
                  : localizeMessage(batchPlan?.hintUiMessage, batchPlan?.hint ?? uiI18n.t("thisVolumeHasOneChapterRefineTheCurrentChapter", {ns: "novelStructuredChapterDetailCard"}))}
              </div>
            </div>

            <label className="space-y-2 text-sm">
              <span className="text-xs text-muted-foreground">{uiI18n.t("chapterTitle", {ns: "novelStructuredChapterDetailCard"})}</span>
              <Input
                value={selectedChapter.title}
                onChange={(event) => onChapterFieldChange(selectedVolume.id, selectedChapter.id, "title", event.target.value)}
              />
            </label>

            <label className="space-y-2 text-sm">
              <span className="text-xs text-muted-foreground">{uiI18n.t("chapterSummary", {ns: "novelStructuredChapterDetailCard"})}</span>
              <textarea
                className={cn(textareaClassName, "min-h-[130px]")}
                value={selectedChapter.summary}
                onChange={(event) => onChapterFieldChange(selectedVolume.id, selectedChapter.id, "summary", event.target.value)}
              />
            </label>

            <label className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{uiI18n.t("chapterGoal", {ns: "novelStructuredChapterDetailCard"})}</span>
                <AiButton
                  size="sm"
                  variant="outline"
                  onClick={() => onGenerateChapterDetail(selectedVolume.id, selectedChapter.id, "purpose")}
                  disabled={isGeneratingChapterDetail || locked}
                >
                  {isGeneratingChapterDetail && generatingChapterDetailMode === "purpose" && generatingChapterDetailChapterId === selectedChapter.id ? uiI18n.t("refining_18a98d", {ns: "novelStructuredChapterDetailCard"}) : uiI18n.t("refineWithAi", {ns: "novelStructuredChapterDetailCard"})}
                </AiButton>
              </div>
              <textarea
                className={cn(textareaClassName, "min-h-[110px]")}
                value={selectedChapter.purpose ?? ""}
                onChange={(event) => onChapterFieldChange(selectedVolume.id, selectedChapter.id, "purpose", event.target.value)}
              />
            </label>

            <label className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{uiI18n.t("taskSheet", {ns: "novelStructuredChapterDetailCard"})}</span>
                <AiButton
                  size="sm"
                  variant="outline"
                  onClick={() => onGenerateChapterDetail(selectedVolume.id, selectedChapter.id, "task_sheet")}
                  disabled={isGeneratingChapterDetail || locked}
                >
                  {isGeneratingChapterDetail && generatingChapterDetailMode === "task_sheet" && generatingChapterDetailChapterId === selectedChapter.id ? uiI18n.t("refining_18a98d", {ns: "novelStructuredChapterDetailCard"}) : uiI18n.t("refineWithAi", {ns: "novelStructuredChapterDetailCard"})}
                </AiButton>
              </div>
              <textarea
                className={cn(textareaClassName, "min-h-[130px]")}
                value={selectedChapter.taskSheet ?? ""}
                onChange={(event) => onChapterFieldChange(selectedVolume.id, selectedChapter.id, "taskSheet", event.target.value)}
              />
            </label>

            {showChapterAdvanced ? (
              <div className="space-y-4 rounded-xl border border-border/70 bg-muted/20 p-4">
                <div className="text-sm font-medium">{uiI18n.t("advancedSettings", {ns: "novelStructuredChapterDetailCard"})}</div>
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">{uiI18n.t("conflictLevel", {ns: "novelStructuredChapterDetailCard"})}</span>
                      {selectedChapter.conflictLevelSource === "user" && typeof selectedChapter.conflictLevel === "number" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          title={uiI18n.t("releaseTheAnchorForAiOptimization", {ns: "novelStructuredChapterDetailCard"})}
                          onClick={() => {
                            const conflictLevel = selectedChapter.conflictLevel;
                            if (typeof conflictLevel !== "number") {
                              return;
                            }
                            onChapterNumberChange(selectedVolume.id, selectedChapter.id, "conflictLevel", conflictLevel, {
                              conflictLevelSource: "ai",
                            });
                          }}
                        >
                          <UnlockKeyhole className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          {uiI18n.t("releaseToAi", {ns: "novelStructuredChapterDetailCard"})}</Button>
                      ) : null}
                    </div>
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      value={selectedChapter.conflictLevel ?? ""}
                      onChange={(event) => {
                        const nextValue = event.target.value ? Number(event.target.value) : null;
                        onChapterNumberChange(selectedVolume.id, selectedChapter.id, "conflictLevel", nextValue, nextValue == null ? {} : {
                          conflictLevelSource: "user",
                        });
                      }}
                    />
                  </label>
                  <label className="space-y-2 text-sm">
                    <span className="text-xs text-muted-foreground">{uiI18n.t("revealLevel", {ns: "novelStructuredChapterDetailCard"})}</span>
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      value={selectedChapter.revealLevel ?? ""}
                      onChange={(event) => onChapterNumberChange(selectedVolume.id, selectedChapter.id, "revealLevel", event.target.value ? Number(event.target.value) : null)}
                    />
                  </label>
                  <label className="space-y-2 text-sm">
                    <span className="text-xs text-muted-foreground">{uiI18n.t("targetWordCountLabel", {ns: "novelStructuredChapterDetailCard"})}</span>
                    <Input
                      type="number"
                      min={200}
                      step={100}
                      value={selectedChapter.targetWordCount ?? ""}
                      onChange={(event) => onChapterNumberChange(selectedVolume.id, selectedChapter.id, "targetWordCount", event.target.value ? Number(event.target.value) : null)}
                    />
                  </label>
                </div>

                <label className="space-y-2 text-sm">
                  <span className="text-xs text-muted-foreground">{uiI18n.t("thingsToAvoid", {ns: "novelStructuredChapterDetailCard"})}</span>
                  <textarea
                    className={cn(textareaClassName, "min-h-[100px]")}
                    value={selectedChapter.mustAvoid ?? ""}
                    onChange={(event) => onChapterFieldChange(selectedVolume.id, selectedChapter.id, "mustAvoid", event.target.value)}
                  />
                </label>

                <label className="space-y-2 text-sm">
                  <span className="text-xs text-muted-foreground">{uiI18n.t("payoffLinks", {ns: "novelStructuredChapterDetailCard"})}</span>
                  <textarea
                    className={cn(textareaClassName, "min-h-[100px]")}
                    value={selectedChapter.payoffRefs.join("\n")}
                    onChange={(event) => onChapterPayoffRefsChange(selectedVolume.id, selectedChapter.id, event.target.value)}
                  />
                </label>

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => onMoveChapter(selectedVolume.id, selectedChapter.id, -1)} disabled={selectedChapterIndex <= 0}>{uiI18n.t("moveUp", {ns: "novelStructuredChapterDetailCard"})}</Button>
                  <Button size="sm" variant="outline" onClick={() => onMoveChapter(selectedVolume.id, selectedChapter.id, 1)} disabled={selectedChapterIndex < 0 || selectedChapterIndex >= selectedVolume.chapters.length - 1}>{uiI18n.t("moveDown", {ns: "novelStructuredChapterDetailCard"})}</Button>
                  <Button size="sm" variant="outline" onClick={() => onRemoveChapter(selectedVolume.id, selectedChapter.id)} disabled={selectedVolume.chapters.length <= 1}>{uiI18n.t("delete", {ns: "novelStructuredChapterDetailCard"})}</Button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">{uiI18n.t("openAdvancedSettingsToEditConflictRevealsCharacterCount", {ns: "novelStructuredChapterDetailCard"})}</div>
            )}
          </>
        ) : (
          <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("selectAChapterOnTheLeftToBegin", {ns: "novelStructuredChapterDetailCard"})}</div>
        )}
      </CardContent>
    </Card>
  );
}
