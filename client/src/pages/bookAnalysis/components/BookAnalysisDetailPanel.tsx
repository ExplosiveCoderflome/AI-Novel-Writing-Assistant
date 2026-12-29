import { bookAnalysisSectionTitle } from "../presentation/sectionTitle";
import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type {
  BookAnalysisDetail,
  BookAnalysisPublishResult,
  BookAnalysisSection,
  BookAnalysisSectionKey,
} from "@ai-novel/shared/types/bookAnalysis";
import type { DocumentChapter, DocumentChapterSplitResult } from "@ai-novel/shared/types/knowledge";
import { resolveChapterSplitNotice } from "./chapterSplitState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertTriangle, ChevronDown, Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import type { AggregatedEvidenceItem, SectionDraft, SectionEvidenceItem } from "../bookAnalysis.types";
import {
  formatDate,
  formatStage,
  formatStatus,
  isBookAnalysisBudgetExceeded,
} from "../bookAnalysis.utils";
import {
  getPreferredBookAnalysisSection,
  isReadableBookAnalysisSection,
  isUnselectedBookAnalysisSection,
  summarizeBookAnalysisSections,
} from "../bookAnalysisWorkspaceViewModel";
import type { BookAnalysisMode } from "../hooks/bookAnalysisWorkspace.types";
import type {
  BookAnalysisChapterHighlightRange,
  BookAnalysisChapterReaderHandle,
} from "../hooks/useBookAnalysisChapterReader";
import BookAnalysisDualPaneLayout from "./BookAnalysisDualPaneLayout";
import BookAnalysisSectionCard from "./BookAnalysisSectionCard";
import SelectControl from "@/components/common/SelectControl";

type ExportFormat = "markdown" | "json";

function formatTokenCount(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "0";
  }
  return formatNumber(Math.max(0, Math.round(value)));
}

function hasMeaningfulStructuredValue(value: unknown): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.some(hasMeaningfulStructuredValue);
  }
  if (value && typeof value === "object") {
    return Object.values(value).some(hasMeaningfulStructuredValue);
  }
  return false;
}

function hasUsableSectionResult(section: BookAnalysisSection): boolean {
  const effectiveContent = section.editedContent ?? section.aiContent ?? "";
  const hasReadableContent = effectiveContent.trim().length > 0;
  return hasReadableContent || hasMeaningfulStructuredValue(section.structuredData);
}

interface NovelOption {
  id: string;
  title: string;
}

interface PendingState {
  regenerate: boolean;
  optimizePreview: boolean;
  saveSection: boolean;
  publish: boolean;
}

interface BookAnalysisDetailPanelProps {
  analysisMode: BookAnalysisMode;
  selectedAnalysis: BookAnalysisDetail;
  novelOptions: NovelOption[];
  documentChapters: DocumentChapter[];
  documentChaptersSplitResult?: DocumentChapterSplitResult;
  sourceVersionContent: string;
  sourceLoading: boolean;
  sourceError: string;
  chaptersLoading: boolean;
  chaptersError: string;
  selectedNovelId: string;
  publishFeedback: string;
  styleProfileFeedback: string;
  lastPublishResult: BookAnalysisPublishResult | null;
  aggregatedEvidence: AggregatedEvidenceItem[];
  optimizingSectionKey: BookAnalysisSection["sectionKey"] | null;
  isDualPane: boolean;
  currentChapterIndex: number | null;
  chapterHighlightRange: BookAnalysisChapterHighlightRange | null;
  chapterReaderRef: RefObject<BookAnalysisChapterReaderHandle | null>;
  rightColumnExtra?: ReactNode;
  pending: PendingState;
  onActiveChapterChange: (chapterIndex: number) => void;
  onSelectChapter: (chapterIndex: number) => void;
  onEvidenceJump: (chapterIndex: number, range: { start: number; end: number }) => void;
  onRetrySource: () => void;
  onRetryChapters: () => void;
  onSelectedNovelChange: (novelId: string) => void;
  onPublish: () => void;
  onRegenerateSection: (section: BookAnalysisSection) => void;
  onOptimizeSection: (section: BookAnalysisSection) => void;
  onApplyOptimizePreview: (section: BookAnalysisSection) => void;
  onCancelOptimizePreview: (section: BookAnalysisSection) => void;
  onSaveSection: (section: BookAnalysisSection) => void;
  onDraftChange: (section: BookAnalysisSection, patch: Partial<SectionDraft>) => void;
  getSectionDraft: (section: BookAnalysisSection) => SectionDraft;
}

export default function BookAnalysisDetailPanel(props: BookAnalysisDetailPanelProps) {
  useUiTranslation("bookAnalysis");
  const {
    analysisMode,
    selectedAnalysis,
    novelOptions,
    documentChapters,
    documentChaptersSplitResult,
    sourceVersionContent,
    sourceLoading,
    sourceError,
    chaptersLoading,
    chaptersError,
    selectedNovelId,
    publishFeedback,
    styleProfileFeedback,
    lastPublishResult,
    aggregatedEvidence,
    optimizingSectionKey,
    isDualPane,
    currentChapterIndex,
    chapterHighlightRange,
    chapterReaderRef,
    rightColumnExtra,
    pending,
    onActiveChapterChange,
    onSelectChapter,
    onEvidenceJump,
    onRetrySource,
    onRetryChapters,
    onSelectedNovelChange,
    onPublish,
    onRegenerateSection,
    onOptimizeSection,
    onApplyOptimizePreview,
    onCancelOptimizePreview,
    onSaveSection,
    onDraftChange,
    getSectionDraft,
  } = props;
  const [selectedEvidenceKey, setSelectedEvidenceKey] = useState("");
  const [readingMode, setReadingMode] = useState<"summary" | "full">("full");
  const [activeSectionKey, setActiveSectionKey] = useState<BookAnalysisSectionKey | "">("");
  const previousAnalysisIdRef = useRef<string | null>(null);
  const previousAnalysisStatusRef = useRef<BookAnalysisDetail["status"] | null>(null);

  const evidenceEntries = useMemo<SectionEvidenceItem[]>(
    () => aggregatedEvidence.map((item, index) => ({
      ...item,
      evidenceKey: `${item.sectionKey}-${index}`,
    })),
    [aggregatedEvidence],
  );

  const evidenceBySection = useMemo(() => {
    const groups = new Map<BookAnalysisSectionKey, SectionEvidenceItem[]>();
    for (const item of evidenceEntries) {
      const next = groups.get(item.sectionKey) ?? [];
      next.push(item);
      groups.set(item.sectionKey, next);
    }
    return groups;
  }, [evidenceEntries]);

  const selectedEvidence = useMemo(() => {
    if (!selectedEvidenceKey) {
      return null;
    }
    return evidenceEntries.find((item) => item.evidenceKey === selectedEvidenceKey) ?? null;
  }, [evidenceEntries, selectedEvidenceKey]);

  const selectedEvidenceChapter = useMemo(() => {
    if (!selectedEvidence || selectedEvidence.chapterIndex === undefined) {
      return null;
    }
    return documentChapters.find((chapter) => chapter.chapterIndex === selectedEvidence.chapterIndex) ?? null;
  }, [documentChapters, selectedEvidence]);

  const selectedChapterContent = selectedEvidenceChapter && sourceVersionContent
    ? sourceVersionContent.slice(selectedEvidenceChapter.startOffset, selectedEvidenceChapter.endOffset)
    : "";

  const handleSelectEvidence = (evidenceKey: string) => {
    const item = evidenceEntries.find((entry) => entry.evidenceKey === evidenceKey);
    const willSelect = selectedEvidenceKey !== evidenceKey;
    setSelectedEvidenceKey(willSelect ? evidenceKey : "");
    if (
      willSelect &&
      isDualPane &&
      item?.chapterIndex !== undefined &&
      item.excerptOffsetRange
    ) {
      onEvidenceJump(item.chapterIndex, item.excerptOffsetRange);
    }
  };

  const sectionStats = useMemo(
    () => summarizeBookAnalysisSections(selectedAnalysis),
    [selectedAnalysis],
  );

  const invalidSucceededSections = useMemo(() => {
    return selectedAnalysis.sections.filter(
      (section) => !section.frozen && section.status === "succeeded" && !hasUsableSectionResult(section),
    );
  }, [selectedAnalysis]);
  const invalidSucceededSectionIds = useMemo(
    () => new Set(invalidSucceededSections.map((section) => section.id)),
    [invalidSucceededSections],
  );

  useEffect(() => {
    const analysisChanged = previousAnalysisIdRef.current !== selectedAnalysis.id;
    const previousStatus = previousAnalysisStatusRef.current;
    const generationJustFinished = !analysisChanged
      && (previousStatus === "queued" || previousStatus === "running")
      && selectedAnalysis.status !== "queued"
      && selectedAnalysis.status !== "running";
    previousAnalysisIdRef.current = selectedAnalysis.id;
    previousAnalysisStatusRef.current = selectedAnalysis.status;
    if (analysisChanged) {
      setSelectedEvidenceKey("");
    }
    if (!selectedAnalysis.sections.length) {
      setActiveSectionKey("");
      return;
    }
    const activeSection = selectedAnalysis.sections.find((section) => section.sectionKey === activeSectionKey);
    if (analysisChanged || !activeSection || (generationJustFinished && !isReadableBookAnalysisSection(activeSection))) {
      const preferred = getPreferredBookAnalysisSection(selectedAnalysis.sections);
      setActiveSectionKey((preferred?.sectionKey ?? selectedAnalysis.sections[0].sectionKey) as BookAnalysisSectionKey);
    }
  }, [activeSectionKey, selectedAnalysis]);

  const activeTabValue =
    activeSectionKey || (selectedAnalysis.sections[0]?.sectionKey as BookAnalysisSectionKey | undefined) || "overview";
  const budgetTokens = selectedAnalysis.budgetTokens ?? null;
  const usedTokens = selectedAnalysis.usedTokens ?? 0;
  const budgetUsageRatio = budgetTokens ? Math.min(1, usedTokens / budgetTokens) : 0;
  const budgetExceeded = isBookAnalysisBudgetExceeded(selectedAnalysis.lastError);
  const chapterSplitNotice = useMemo(
    () => resolveChapterSplitNotice(documentChaptersSplitResult),
    [documentChaptersSplitResult],
  );

  return (
    <div className="space-y-3">

      {selectedAnalysis.lastError ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {budgetExceeded
            ? uiI18n.t("budgetExhaustedTaskStopped", {ns: "bookAnalysis", value1: uiTextValue((formatTokenCount(usedTokens)), "template"), value2: uiTextValue((formatTokenCount(budgetTokens)), "template")})
            : uiI18n.t("lastErrorLabel", {ns: "bookAnalysis", lastError: uiTextValue((selectedAnalysis.lastError), "template")})}
        </div>
      ) : null}

      {sourceLoading || chaptersLoading ? (
        <div className="flex items-center gap-2 rounded-md border border-info/25 bg-info/5 p-3 text-sm text-muted-foreground" aria-live="polite">
          <Loader2 className="h-4 w-4 animate-spin text-info" aria-hidden="true" />
          {uiI18n.t("loadingSourceReadingPosition", {ns: "bookAnalysis"})}</div>
      ) : null}

      {sourceError || chaptersError ? (
        <div className="flex flex-col gap-3 rounded-md border border-warning/30 bg-warning/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between" role="status">
          <div className="flex min-w-0 items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <div>
              <div className="font-medium text-foreground">{uiI18n.t("sourceComparisonUnavailable", {ns: "bookAnalysis"})}</div>
              <div className="mt-1 text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="generatedResultsPreserved" values={{value1: (chaptersError || sourceError)}} /></div>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={chaptersError ? onRetryChapters : onRetrySource}
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {uiI18n.t("retrySourceLoading", {ns: "bookAnalysis"})}</Button>
        </div>
      ) : null}

      {!sourceError && !chaptersError && chapterSplitNotice?.tone === "warning" ? (
        <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-foreground" role="status">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
          <span>{uiI18n.t(chapterSplitNotice.messageKey, { ns: "bookAnalysis", count: chapterSplitNotice.values?.count ?? 0 })}</span>
        </div>
      ) : null}

      {invalidSucceededSections.length > 0 ? (
        <div className="rounded-md border border-warning/30 bg-warning/5 p-3 text-sm text-warning" role="alert">
          <div className="font-medium">{uiI18n.t("resultGenerationError", {ns: "bookAnalysis"})}</div>
          <div className="mt-1"><UiText namespace="bookAnalysis" messageKey="sectionNoReadableContent" values={{value1: (invalidSucceededSections.map(bookAnalysisSectionTitle).join(uiI18n.t("display.listSeparator", {ns: "bookAnalysis"})))}} /></div>
        </div>
      ) : null}

      <BookAnalysisDualPaneLayout
        enabled={isDualPane && !sourceError && !chaptersError}
        chapters={documentChapters}
        sourceVersionContent={sourceVersionContent}
        readerRef={chapterReaderRef}
        currentChapterIndex={currentChapterIndex}
        highlightRange={chapterHighlightRange}
        onActiveChapterChange={onActiveChapterChange}
        onSelectChapter={onSelectChapter}
      >
        <div className="space-y-4">
          <details className="group rounded-2xl bg-muted/25 px-4 py-3 sm:px-5">
            <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-foreground">{uiI18n.t("analysisInfoAndPublish", {ns: "bookAnalysis"})}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="sectionReadabilitySummary" values={{readableExpected: (sectionStats.readableExpected), expected: (sectionStats.expected), value3: (sectionStats.unselected > 0 ? uiI18n.t("unselectedSectionsSuffix", {ns: "bookAnalysis", unselected: uiTextValue((sectionStats.unselected), "template")}) : ""), value4: (sectionStats.frozenReadable > 0 ? uiI18n.t("frozenResultsSuffix", {ns: "bookAnalysis", frozenReadable: uiTextValue((sectionStats.frozenReadable), "template")}) : "")}} /></div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <span>{uiI18n.t("expand", {ns: "bookAnalysis"})}</span>
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
                </span>
              </div>
            </summary>
            <div className="mt-3 space-y-3">
              {!selectedAnalysis.isCurrentVersion ? (
                <div className="rounded-md border border-warning/30 bg-warning/5 p-3 text-sm text-foreground"><UiText namespace="bookAnalysis" messageKey="analysisBasedOnOldVersion" values={{currentDocumentVersionNumber: (selectedAnalysis.currentDocumentVersionNumber)}} /></div>
              ) : null}
              {styleProfileFeedback ? (
                <div className="rounded-md border border-primary/20 bg-primary/5 p-3 text-sm text-muted-foreground">
                  {styleProfileFeedback}
                </div>
              ) : null}
              <div className="rounded-xl bg-muted/25 p-4 text-sm">
                <div className="mb-2 font-medium">{uiI18n.t("publishToNovelKnowledgeBase", {ns: "bookAnalysis"})}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <SelectControl
                    className="h-9 min-w-[220px] rounded-md border bg-background px-2 text-sm"
                    value={selectedNovelId}
                    onChange={(event) => onSelectedNovelChange(event.target.value)}
                  >
                    <option value="">{uiI18n.t("selectTargetNovel", {ns: "bookAnalysis"})}</option>
                    {novelOptions.map((novel) => (
                      <option key={novel.id} value={novel.id}>
                        {novel.title}
                      </option>
                    ))}
                  </SelectControl>
                  <Button
                    size="sm"
                    onClick={onPublish}
                    disabled={!selectedNovelId || pending.publish || selectedAnalysis.status === "archived"}
                  >{uiI18n.t("publishAndBind", {ns: "bookAnalysis"})}</Button>
                </div>
                {publishFeedback ? <div className="mt-2 text-xs text-muted-foreground">{publishFeedback}</div> : null}
                {lastPublishResult ? (
                  <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="publishTimeLabel" values={{value1: (formatDate(lastPublishResult.publishedAt))}} /></div>
                ) : null}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-xl bg-muted/20 p-4 text-sm">
                  <div className="font-medium">{uiI18n.t("summaryLabel", {ns: "bookAnalysis"})}</div>
                  <div className="mt-2 whitespace-pre-wrap text-muted-foreground">
                    {selectedAnalysis.summary?.trim() || uiI18n.t("summaryPlaceholder", {ns: "bookAnalysis"})}
                  </div>
                </div>
                <div className="rounded-xl bg-muted/20 p-4 text-sm">
                  <div className="font-medium">{uiI18n.t("runMetadata", {ns: "bookAnalysis"})}</div>
                  <div className="mt-2 space-y-1 text-muted-foreground">
                    <div><UiText namespace="bookAnalysis" messageKey="providerLabel" values={{value1: (selectedAnalysis.provider ?? "deepseek")}} /></div>
                    <div><UiText namespace="bookAnalysis" messageKey="analysisModelSummary" values={{value1: (selectedAnalysis.model || uiI18n.t("defaultValue", {ns: "bookAnalysis"}))}} /></div>
                    <div><UiText namespace="bookAnalysis" messageKey="analysisTemperatureSummary" values={{value1: (selectedAnalysis.temperature ?? uiI18n.t("defaultValue", {ns: "bookAnalysis"}))}} /></div>
                    <div><UiText namespace="bookAnalysis" messageKey="analysisMaximumTokensSummary" values={{value1: (selectedAnalysis.maxTokens ?? uiI18n.t("defaultValue", {ns: "bookAnalysis"}))}} /></div>
                    <div><UiText namespace="bookAnalysis" messageKey="analysisBudgetUsageSummary" values={{value1: (budgetTokens
                        ? `${formatTokenCount(usedTokens)} / ${formatTokenCount(budgetTokens)} tokens`
                        : uiI18n.t("unlimited", {ns: "bookAnalysis"}))}} /></div>
                    {budgetTokens ? (
                      <div
                        className="h-1.5 overflow-hidden rounded-full bg-muted"
                        role="progressbar"
                        aria-label={uiI18n.t("analysisBudgetProgress", {ns: "bookAnalysis"})}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(budgetUsageRatio * 100)}
                      >
                        <div
                          className={`h-full rounded-full ${budgetExceeded ? "bg-destructive" : "bg-primary"}`}
                          style={{ width: `${Math.round(budgetUsageRatio * 100)}%` }}
                        />
                      </div>
                    ) : null}
                    <div><UiText namespace="bookAnalysis" messageKey="analysisSourceRangeSummary" values={{value1: (selectedAnalysis.sourceRange?.label ?? uiI18n.t("fullTextLabel", {ns: "bookAnalysis"}))}} /></div>
                    <div><UiText namespace="bookAnalysis" messageKey="currentStageLabel" values={{value1: (formatStage(selectedAnalysis.currentStage))}} /></div>
                    <div><UiText namespace="bookAnalysis" messageKey="analysisCurrentSectionSummary" values={{value1: (selectedAnalysis.currentItemLabel ?? uiI18n.t("noneValue", {ns: "bookAnalysis"}))}} /></div>
                    <div><UiText namespace="bookAnalysis" messageKey="lastHeartbeatLabel" values={{value1: (formatDate(selectedAnalysis.heartbeatAt))}} /></div>
                    <div><UiText namespace="bookAnalysis" messageKey="lastRunLabel" values={{value1: (formatDate(selectedAnalysis.lastRunAt))}} /></div>
                    <div><UiText namespace="bookAnalysis" messageKey="createdAtLabel" values={{value1: (formatDate(selectedAnalysis.createdAt))}} /></div>
                  </div>
                </div>
              </div>
            </div>
          </details>

          <section className="space-y-4 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-foreground">{uiI18n.t("analysisContentTitle", {ns: "bookAnalysis"})}</h2>
                <Badge variant="secondary" className="border-0 bg-muted/65 font-normal text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="readableCountBadge" values={{readableExpected: (sectionStats.readableExpected), expected: (sectionStats.expected)}} /></Badge>
                {sectionStats.unselected > 0 ? <Badge variant="secondary" className="border-0 bg-muted/45 font-normal text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="unselectedCountBadge" values={{unselected: (sectionStats.unselected)}} /></Badge> : null}
                {sectionStats.frozenReadable > 0 ? <Badge variant="secondary" className="border-0 bg-muted/45 font-normal text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="frozenResultsBadge" values={{frozenReadable: (sectionStats.frozenReadable)}} /></Badge> : null}
              </div>
              <div className="inline-flex rounded-lg bg-muted/50 p-0.5">
                <button
                  type="button"
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    readingMode === "summary"
                      ? "bg-background text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setReadingMode("summary")}
                >{uiI18n.t("keyHighlightsTab", {ns: "bookAnalysis"})}</button>
                <button
                  type="button"
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    readingMode === "full"
                      ? "bg-background text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setReadingMode("full")}
                >{uiI18n.t("fullReadingTab", {ns: "bookAnalysis"})}</button>
              </div>
            </div>
            <div className="space-y-5">
              {selectedAnalysis.sections.length === 0 ? (
                <div className="rounded-xl bg-warning/5 px-5 py-8 text-center">
                  <AlertTriangle className="mx-auto h-5 w-5 text-warning" aria-hidden="true" />
                  <div className="mt-3 text-sm font-medium text-foreground">{uiI18n.t("noDisplayableSections", {ns: "bookAnalysis"})}</div>
                  <p className="mx-auto mt-1 max-w-xl text-sm leading-6 text-muted-foreground">{uiI18n.t("noReadableContentReturned", {ns: "bookAnalysis"})}</p>
                </div>
              ) : (
              <Tabs
                value={activeTabValue}
                onValueChange={(value) => setActiveSectionKey(value as BookAnalysisSectionKey)}
                className="space-y-4"
              >
                <TabsList className="flex h-auto w-full flex-wrap justify-start gap-x-5 gap-y-1 rounded-none border-b border-border/50 bg-transparent p-0">
                  {selectedAnalysis.sections.map((section) => {
                    const isUnselected = section.frozen && isUnselectedBookAnalysisSection(section);
                    const isAnomaly = invalidSucceededSectionIds.has(section.id);
                    const dotClass = isUnselected
                      ? "bg-muted-foreground/30"
                      : isAnomaly
                        ? "bg-warning"
                        : section.status === "succeeded"
                          ? "bg-success"
                          : section.status === "failed"
                            ? "bg-destructive"
                            : section.status === "running"
                              ? "bg-primary"
                              : "bg-muted-foreground/40";
                    const statusLabel = section.frozen
                      ? isUnselected ? uiI18n.t("notSelectedThisRun", {ns: "bookAnalysis"}) : uiI18n.t("frozenStatus", {ns: "bookAnalysis"})
                      : isAnomaly ? uiI18n.t("abnormalResultStatus", {ns: "bookAnalysis"}) : formatStatus(section.status);
                    const showStatusSuffix = isUnselected || isAnomaly || section.frozen || section.status !== "succeeded";
                    return (
                      <TabsTrigger
                        key={section.sectionKey}
                        value={section.sectionKey}
                        title={`${bookAnalysisSectionTitle(section)} · ${statusLabel}`}
                        className="gap-1.5 rounded-none border-b-2 border-transparent bg-transparent px-0.5 pb-2.5 pt-1.5 text-sm font-normal text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:shadow-none"
                      >
                        <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
                        <span>{bookAnalysisSectionTitle(section)}</span>
                        {showStatusSuffix ? (
                          <span className="text-[11px] font-normal text-muted-foreground/80">{statusLabel}</span>
                        ) : null}
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
                {selectedAnalysis.sections.map((section) => {
                  const sectionEvidence = evidenceBySection.get(section.sectionKey as BookAnalysisSectionKey) ?? [];
                  const isSelectedEvidenceInSection = selectedEvidence?.sectionKey === section.sectionKey;
                  return (
                    <TabsContent key={section.id} value={section.sectionKey} className="mt-0">
                      <BookAnalysisSectionCard
                        analysisMode={analysisMode}
                        section={section}
                        draft={getSectionDraft(section)}
                        readingMode={readingMode}
                        canOperate={selectedAnalysis.status !== "archived"}
                        isAnalysisBusy={selectedAnalysis.status === "queued" || selectedAnalysis.status === "running"}
                        isRegenerating={pending.regenerate}
                        isOptimizing={pending.optimizePreview && optimizingSectionKey === section.sectionKey}
                        isSaving={pending.saveSection}
                        hasResultAnomaly={invalidSucceededSectionIds.has(section.id)}
                        evidenceItems={sectionEvidence}
                        selectedEvidenceKey={selectedEvidenceKey}
                        selectedEvidence={isSelectedEvidenceInSection ? selectedEvidence : null}
                        selectedEvidenceChapter={isSelectedEvidenceInSection ? selectedEvidenceChapter : null}
                        selectedChapterContent={isSelectedEvidenceInSection ? selectedChapterContent : ""}
                        isDualPane={isDualPane}
                        currentChapterIndex={isDualPane ? currentChapterIndex : null}
                        onSelectEvidence={handleSelectEvidence}
                        onDraftChange={onDraftChange}
                        onRegenerate={onRegenerateSection}
                        onOptimize={onOptimizeSection}
                        onApplyOptimizePreview={onApplyOptimizePreview}
                        onCancelOptimizePreview={onCancelOptimizePreview}
                        onSave={onSaveSection}
                      />
                    </TabsContent>
                  );
                })}
              </Tabs>
              )}
            </div>
          </section>
          {rightColumnExtra}
        </div>
      </BookAnalysisDualPaneLayout>
    </div>
  );
}
