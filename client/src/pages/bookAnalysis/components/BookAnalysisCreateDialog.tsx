import { useEffect } from "react";
import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {
  BOOK_ANALYSIS_HARD_SINGLE_RUN_CHARS,
  BOOK_ANALYSIS_MAX_BUDGET_TOKENS,
  BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS,
  BOOK_ANALYSIS_MIN_BUDGET_TOKENS,
  BOOK_ANALYSIS_PRESETS,
  type BookAnalysisSectionKey,
  type BookAnalysisPreset,
} from "@ai-novel/shared/types/bookAnalysis";
import { estimateBookAnalysisUsage } from "@ai-novel/shared/utils/bookAnalysisBudget";
import { buildRecommendedSourceRangeForGoal } from "@ai-novel/shared/utils/bookAnalysisCoverage";
import type {
  DocumentChapter,
  DocumentChapterSplitResult,
  KnowledgeDocumentDetail,
  KnowledgeDocumentSummary,
} from "@ai-novel/shared/types/knowledge";
import LLMSelector from "@/components/common/LLMSelector";
import BookAnalysisSourceRangePicker from "./BookAnalysisSourceRangePicker";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { LLMConfigState } from "../bookAnalysis.types";
import type { BookAnalysisMode, BookAnalysisSourceRangeDraft, NovelOption } from "../hooks/bookAnalysisWorkspace.types";
import SelectControl from "@/components/common/SelectControl";

interface BookAnalysisCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  analysisMode: BookAnalysisMode;
  selectedDocumentId: string;
  selectedVersionId: string;
  selectedDiagnosisNovelId: string;
  userFocusInstruction: string;
  selectedSourceRange: BookAnalysisSourceRangeDraft;
  budgetTokens: number | null | undefined;
  analysisPreset: BookAnalysisPreset;
  llmConfig: LLMConfigState;
  documentOptions: KnowledgeDocumentSummary[];
  versionOptions: KnowledgeDocumentDetail["versions"];
  sourceDocument?: KnowledgeDocumentDetail;
  sourceChapters: DocumentChapter[];
  sourceChaptersSplitResult?: DocumentChapterSplitResult;
  sourceChaptersRequested: boolean;
  sourceChaptersLoading: boolean;
  sourceChaptersError: string;
  novelOptions: NovelOption[];
  createPending: boolean;
  createDiagnosisPending: boolean;
  onModeChange: (mode: BookAnalysisMode) => void;
  onSelectDocument: (documentId: string) => void;
  onSelectVersion: (versionId: string) => void;
  onSelectDiagnosisNovel: (novelId: string) => void;
  onUserFocusInstructionChange: (instruction: string) => void;
  onSourceRangeChange: (range: BookAnalysisSourceRangeDraft) => void;
  onBudgetTokensChange: (budgetTokens: number | null | undefined) => void;
  onRequestSourceChapters: () => void;
  onAnalysisPresetChange: (preset: BookAnalysisPreset) => void;
  onLlmConfigChange: (config: LLMConfigState) => void;
  onCreate: () => void;
  onCreateDiagnosis: () => void;
}

function formatCount(value: number): string {
  return formatNumber(value);
}

function getBookAnalysisScaleLabel(charCount: number): { label: string; tone: string } {
  if (charCount >= 300_000) {
    return { label: uiI18n.t("display.largeBook", {ns: "bookAnalysis"}), tone: uiI18n.t("display.largeBookHint", {ns: "bookAnalysis"}) };
  }
  if (charCount >= 100_000) {
    return { label: uiI18n.t("display.mediumBook", {ns: "bookAnalysis"}), tone: uiI18n.t("display.mediumBookHint", {ns: "bookAnalysis"}) };
  }
  return { label: uiI18n.t("display.shortBook", {ns: "bookAnalysis"}), tone: uiI18n.t("display.shortBookHint", {ns: "bookAnalysis"}) };
}

function getPresetSectionTitles(sectionKeys: readonly BookAnalysisSectionKey[]): string {
  return sectionKeys.map((key) => uiI18n.t(`display.sections.${key}`, { ns: "bookAnalysis" }))
    .join(uiI18n.t("display.listSeparator", { ns: "bookAnalysis" }));
}

export default function BookAnalysisCreateDialog(props: BookAnalysisCreateDialogProps) {
  useUiTranslation("bookAnalysis");
  const {
    open,
    onOpenChange,
    analysisMode,
    selectedDocumentId,
    selectedVersionId,
    selectedDiagnosisNovelId,
    userFocusInstruction,
    selectedSourceRange,
    budgetTokens,
    analysisPreset,
    llmConfig,
    documentOptions,
    versionOptions,
    sourceDocument,
    sourceChapters,
    sourceChaptersSplitResult,
    sourceChaptersRequested,
    sourceChaptersLoading,
    sourceChaptersError,
    novelOptions,
    createPending,
    createDiagnosisPending,
    onModeChange,
    onSelectDocument,
    onSelectVersion,
    onSelectDiagnosisNovel,
    onUserFocusInstructionChange,
    onSourceRangeChange,
    onBudgetTokensChange,
    onRequestSourceChapters,
    onAnalysisPresetChange,
    onLlmConfigChange,
    onCreate,
    onCreateDiagnosis,
  } = props;

  const isDiagnosisMode = analysisMode === "diagnosis";
  const selectedSourceVersion = sourceDocument?.versions.find((version) => version.id === selectedVersionId)
    ?? sourceDocument?.versions.find((version) => version.isActive)
    ?? sourceDocument?.versions[0];
  const sourceCharCount = selectedSourceVersion?.charCount ?? selectedSourceVersion?.content.length ?? 0;
  const sortedSourceChapters = [...sourceChapters].sort((a, b) => a.chapterIndex - b.chapterIndex);
  const rangeStartChapter = selectedSourceRange
    ? sortedSourceChapters.find((chapter) => chapter.chapterIndex === selectedSourceRange.startChapterIndex)
    : null;
  const rangeEndChapter = selectedSourceRange
    ? sortedSourceChapters.find((chapter) => chapter.chapterIndex === selectedSourceRange.endChapterIndex)
    : null;
  const selectedRangeCharCount = rangeStartChapter && rangeEndChapter
    ? Math.max(0, rangeEndChapter.endOffset - rangeStartChapter.startOffset)
    : sourceCharCount;
  const effectiveSourceCharCount = selectedSourceRange ? selectedRangeCharCount : sourceCharCount;
  const sourceRangeValid = !selectedSourceRange || Boolean(rangeStartChapter && rangeEndChapter && selectedRangeCharCount > 0);
  const hardSingleRunLimitChars = BOOK_ANALYSIS_HARD_SINGLE_RUN_CHARS;
  const exceedsSingleRunLimit = !isDiagnosisMode && effectiveSourceCharCount > BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS;
  const exceedsHardSingleRunLimit = !isDiagnosisMode && effectiveSourceCharCount > hardSingleRunLimitChars;
  const recommendedAdaptationRange = buildRecommendedSourceRangeForGoal(sortedSourceChapters, "adaptation");
  const recommendedContinuationRange = buildRecommendedSourceRangeForGoal(sortedSourceChapters, "continuation");
  const selectedPreset = BOOK_ANALYSIS_PRESETS.find((preset) => preset.key === analysisPreset) ?? BOOK_ANALYSIS_PRESETS[1];
  const estimatedSectionCount = selectedPreset.sectionKeys.length;
  const usageEstimate = estimateBookAnalysisUsage({
    sourceCharCount: effectiveSourceCharCount,
    sectionCount: estimatedSectionCount,
  });
  const estimatedSegmentCount = usageEstimate.estimatedSegmentCount;
  const estimatedLlmCalls = usageEstimate.estimatedLlmCalls;
  const isUnlimitedBudget = budgetTokens === null;
  const scale = getBookAnalysisScaleLabel(effectiveSourceCharCount);

  useEffect(() => {
    if (
      open
      && !isDiagnosisMode
      && Boolean(selectedDocumentId)
      && sourceCharCount > BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS
      && !sourceChaptersRequested
    ) {
      onRequestSourceChapters();
    }
  }, [isDiagnosisMode, onRequestSourceChapters, open, selectedDocumentId, sourceCharCount, sourceChaptersRequested]);

  const canSubmit = isDiagnosisMode
    ? Boolean(selectedDiagnosisNovelId) && !createDiagnosisPending
    : Boolean(selectedDocumentId) && sourceRangeValid && !exceedsHardSingleRunLimit && !createPending;
  const submitting = isDiagnosisMode ? createDiagnosisPending : createPending;
  const submitLabel = isDiagnosisMode
    ? (createDiagnosisPending ? uiI18n.t("display.creatingDiagnosis", {ns: "bookAnalysis"}) : uiI18n.t("display.createDiagnosis", {ns: "bookAnalysis"}))
    : (createPending ? uiI18n.t("display.creatingBook", {ns: "bookAnalysis"}) : uiI18n.t("display.createBook", {ns: "bookAnalysis"}));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        title={uiI18n.t("newBookAnalysis_e23fec", {ns: "bookAnalysis"})}
        description={uiI18n.t("createAnalysisDescription", {ns: "bookAnalysis"})}
        className="max-w-4xl"
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>{uiI18n.t("cancel", {ns: "bookAnalysis"})}</Button>
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={isDiagnosisMode ? onCreateDiagnosis : onCreate}
            >
              {submitLabel}
            </Button>
          </div>
        }
      >
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted/20 p-1">
              <Button
                type="button"
                size="sm"
                variant={analysisMode === "reference" ? "default" : "ghost"}
                onClick={() => onModeChange("reference")}
              >{uiI18n.t("referenceWork", {ns: "bookAnalysis"})}</Button>
              <Button
                type="button"
                size="sm"
                variant={isDiagnosisMode ? "default" : "ghost"}
                onClick={() => onModeChange("diagnosis")}
              >{uiI18n.t("diagnoseManuscript", {ns: "bookAnalysis"})}</Button>
            </div>

            {isDiagnosisMode ? (
              <div className="space-y-2">
                <div className="text-sm font-medium">{uiI18n.t("novelToDiagnose", {ns: "bookAnalysis"})}</div>
                <SelectControl
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                  value={selectedDiagnosisNovelId}
                  onChange={(event) => onSelectDiagnosisNovel(event.target.value)}
                >
                  <option value="">{uiI18n.t("selectNovel", {ns: "bookAnalysis"})}</option>
                  {novelOptions.map((novel) => (
                    <option key={novel.id} value={novel.id}>
                      {novel.title}
                    </option>
                  ))}
                </SelectControl>
                <div className="rounded-md border bg-muted/20 p-3 text-xs leading-5 text-muted-foreground">{uiI18n.t("diagnosisExportNote", {ns: "bookAnalysis"})}</div>
              </div>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("knowledgeDocument", {ns: "bookAnalysis"})}</div>
                  <SelectControl
                    className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                    value={selectedDocumentId}
                    onChange={(event) => onSelectDocument(event.target.value)}
                  >
                    <option value="">{uiI18n.t("selectDocument", {ns: "bookAnalysis"})}</option>
                    {documentOptions.map((document) => (
                      <option key={document.id} value={document.id}>
                        {document.title}
                      </option>
                    ))}
                  </SelectControl>
                </div>
                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("documentVersion", {ns: "bookAnalysis"})}</div>
                  <SelectControl
                    className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                    value={selectedVersionId}
                    onChange={(event) => onSelectVersion(event.target.value)}
                    disabled={!selectedDocumentId}
                  >
                    <option value="">{uiI18n.t("useActiveVersion", {ns: "bookAnalysis"})}</option>
                    {versionOptions.map((version) => (
                      <option key={version.id} value={version.id}>
                        v{version.versionNumber} {version.isActive ? uiI18n.t("currentSuffix", {ns: "bookAnalysis"}) : ""}
                      </option>
                    ))}
                  </SelectControl>
                </div>
              </div>
                <BookAnalysisSourceRangePicker
                  selectedRange={selectedSourceRange}
                  sourceChapters={sourceChapters}
                  sourceChaptersSplitResult={sourceChaptersSplitResult}
                  sourceCharCount={sourceCharCount}
                  sourceSelected={Boolean(selectedDocumentId)}
                  chaptersRequested={sourceChaptersRequested}
                  chaptersLoading={sourceChaptersLoading}
                  chaptersError={sourceChaptersError}
                  onRangeChange={onSourceRangeChange}
                  onRequestChapters={onRequestSourceChapters}
                />
                {exceedsSingleRunLimit ? (
                  <div className="space-y-2 rounded-lg bg-warning/10 px-3 py-2.5 text-xs leading-5">
                    <div className="font-medium text-foreground">
                      <UiText namespace="bookAnalysis" messageKey="longBookRangeGuideTitle" values={{ limit: formatCount(BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS) }} />
                    </div>
                    <div className="text-muted-foreground">
                      {uiI18n.t("longBookRangeGuideBody", { ns: "bookAnalysis" })}
                    </div>
                    {sourceChaptersLoading ? (
                      <div className="text-muted-foreground">
                        {uiI18n.t("loadingChaptersForRangeGuide", { ns: "bookAnalysis" })}
                      </div>
                    ) : (recommendedAdaptationRange || recommendedContinuationRange) ? (
                      <div className="flex flex-wrap gap-2 pt-0.5">
                        {recommendedAdaptationRange ? (
                          <Button
                            type="button"
                            size="sm"
                            variant={analysisPreset === "adaptation" ? "default" : "secondary"}
                            className="h-7 px-2.5 text-xs"
                            onClick={() => onSourceRangeChange(recommendedAdaptationRange)}
                          >
                            {uiI18n.t("applyAdaptationOpeningRange", { ns: "bookAnalysis" })}
                          </Button>
                        ) : null}
                        {recommendedContinuationRange ? (
                          <Button
                            type="button"
                            size="sm"
                            variant={analysisPreset === "continuation" ? "default" : "secondary"}
                            className="h-7 px-2.5 text-xs"
                            onClick={() => onSourceRangeChange(recommendedContinuationRange)}
                          >
                            {uiI18n.t("applyContinuationEndingRange", { ns: "bookAnalysis" })}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("model", {ns: "bookAnalysis"})}</div>
              <LLMSelector
                value={llmConfig}
                onChange={(next) =>
                  onLlmConfigChange({
                    provider: next.provider,
                    model: next.model,
                    temperature: next.temperature ?? llmConfig.temperature,
                    maxTokens: next.maxTokens ?? llmConfig.maxTokens,
                  })
                }
                showParameters
              />
              <div className="space-y-2 rounded-md border bg-muted/20 p-3">
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_200px] sm:items-center">
                  <div>
                    <div className="text-sm font-medium">{uiI18n.t("budgetLimit", {ns: "bookAnalysis"})}</div>
                    <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("budgetLimitHint", {ns: "bookAnalysis"})}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={BOOK_ANALYSIS_MIN_BUDGET_TOKENS}
                      max={BOOK_ANALYSIS_MAX_BUDGET_TOKENS}
                      step={10000}
                      disabled={isUnlimitedBudget}
                      placeholder={formatNumber(usageEstimate.recommendedBudgetTokens)}
                      value={typeof budgetTokens === "number" ? budgetTokens : ""}
                      onChange={(event) => {
                        if (!event.target.value) {
                          onBudgetTokensChange(undefined);
                          return;
                        }
                        const next = Number(event.target.value);
                        onBudgetTokensChange(
                          Number.isFinite(next)
                            ? Math.max(BOOK_ANALYSIS_MIN_BUDGET_TOKENS, Math.min(BOOK_ANALYSIS_MAX_BUDGET_TOKENS, Math.floor(next)))
                            : undefined,
                        );
                      }}
                      className="text-right font-mono tabular-nums"
                    />
                    <span className="shrink-0 text-xs text-muted-foreground">tokens</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  {!isDiagnosisMode && usageEstimate.estimatedTokensMid > 0 ? (
                    <span>
                      <UiText
                        namespace="bookAnalysis"
                        messageKey="budgetRecommendedNote"
                        values={{
                          low: formatCount(usageEstimate.estimatedTokensLow),
                          high: formatCount(usageEstimate.estimatedTokensHigh),
                          recommended: formatCount(usageEstimate.recommendedBudgetTokens),
                        }}
                      />
                    </span>
                  ) : <span />}
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-foreground">
                    <input
                      type="checkbox"
                      checked={isUnlimitedBudget}
                      onChange={(event) => onBudgetTokensChange(event.target.checked ? null : undefined)}
                      className="h-3.5 w-3.5 accent-primary"
                    />
                    <span>{uiI18n.t("budgetUnlimitedToggle", { ns: "bookAnalysis" })}</span>
                  </label>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("analysisDimensions", {ns: "bookAnalysis"})}</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {BOOK_ANALYSIS_PRESETS.map((preset) => {
                  const selected = preset.key === analysisPreset;
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      className={`rounded-md border p-3 text-left transition-colors ${
                        selected ? "border-primary bg-primary/5" : "hover:bg-muted/30"
                      }`}
                      onClick={() => onAnalysisPresetChange(preset.key)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-sm font-medium">{uiI18n.t(`display.presetTitles.${preset.key}`, {ns: "bookAnalysis"})}</div>
                        <div className="text-xs text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="itemCount" values={{length: (preset.sectionKeys.length)}} /></div>
                      </div>
                      <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t(`display.presetNotes.${preset.key}`, {ns: "bookAnalysis"})}</div>
                      <div className="mt-2 text-xs leading-5 text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="includesValue" values={{value1: (getPresetSectionTitles(preset.sectionKeys))}} /></div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("analysisFocus", {ns: "bookAnalysis"})}</div>
              <textarea
                className="min-h-[92px] w-full rounded-md border bg-background p-3 text-sm"
                value={userFocusInstruction}
                onChange={(event) => onUserFocusInstructionChange(event.target.value)}
                placeholder={isDiagnosisMode
                  ? uiI18n.t("diagnosisFocusPlaceholder", {ns: "bookAnalysis"})
                  : uiI18n.t("referenceFocusPlaceholder", {ns: "bookAnalysis"})}
              />
            </div>
          </div>

          <aside className="space-y-3">
            <div className="rounded-md border border-warning/30 bg-warning/5 p-3 text-xs leading-5 text-foreground">
              {isDiagnosisMode
                ? uiI18n.t("diagnosisTokenNote", {ns: "bookAnalysis"})
                : uiI18n.t("bookAnalysisTokenUsageWarning", {ns: "bookAnalysis"})}
            </div>

            {!isDiagnosisMode && selectedSourceVersion ? (
              <div className="rounded-md border bg-muted/20 p-3 text-xs leading-5 text-muted-foreground">
                <div className="font-medium text-foreground"><UiText namespace="bookAnalysis" messageKey="analysisScaleLabel" values={{label: (scale.label)}} /></div>
                <div className="mt-1"><UiText namespace="bookAnalysis" messageKey="analysisScaleEstimate" values={{value1: (formatCount(effectiveSourceCharCount)), estimatedSegmentCount: (estimatedSegmentCount), estimatedLlmCalls: (estimatedLlmCalls)}} /></div>
                <div className="mt-1">{scale.tone}</div>
                {usageEstimate.usesHierarchicalMerge ? (
                  <div className="mt-1 text-foreground">
                    <UiText
                      namespace="bookAnalysis"
                      messageKey="hierarchicalMergeEnabledHint"
                      values={{ reduceCalls: usageEstimate.estimatedReduceCalls }}
                    />
                  </div>
                ) : null}
                <div className="mt-1">{uiI18n.t("maxSegmentsPerAnalysisWarning", {ns: "bookAnalysis"})}</div>
              </div>
            ) : null}

            {!isDiagnosisMode && sourceDocument ? (
              <div className="rounded-md border bg-muted/20 p-3 text-xs text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="versionAndAnalysisCount" values={{length: (sourceDocument.versions.length), bookAnalysisCount: (sourceDocument.bookAnalysisCount)}} /></div>
            ) : null}
          </aside>
        </div>
      </AppDialogContent>
    </Dialog>
  );
}
