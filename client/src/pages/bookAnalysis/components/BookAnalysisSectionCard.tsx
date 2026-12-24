import { presentLabel, presentationFallback } from "@/i18n/presentation/labels";
import { bookAnalysisSectionTitle } from "../presentation/sectionTitle";
import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {
  BOOK_ANALYSIS_STRUCTURED_FIELD_LABELS,
  type BookAnalysisSection,
} from "@ai-novel/shared/types/bookAnalysis";
import { getManualBookAnalysisContent } from "@ai-novel/shared/utils/bookAnalysisContent";
import type { DocumentChapter } from "@ai-novel/shared/types/knowledge";
import { ChevronDown, LocateFixed } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import MarkdownViewer, {
  extractMarkdownH2Headings,
} from "@/components/common/MarkdownViewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { SectionDraft, SectionEvidenceItem } from "../bookAnalysis.types";
import { formatStatus } from "../bookAnalysis.utils";
import { isUnselectedBookAnalysisSection } from "../bookAnalysisWorkspaceViewModel";
import type { BookAnalysisMode } from "../hooks/bookAnalysisWorkspace.types";
import BookAnalysisStructuredSummary from "./BookAnalysisStructuredSummary";

interface BookAnalysisSectionCardProps {
  analysisMode: BookAnalysisMode;
  section: BookAnalysisSection;
  draft: SectionDraft;
  readingMode: "summary" | "full";
  canOperate: boolean;
  isAnalysisBusy?: boolean;
  isRegenerating: boolean;
  isOptimizing: boolean;
  isSaving: boolean;
  hasResultAnomaly: boolean;
  evidenceItems: SectionEvidenceItem[];
  selectedEvidenceKey: string;
  selectedEvidence: SectionEvidenceItem | null;
  selectedEvidenceChapter: DocumentChapter | null;
  selectedChapterContent: string;
  isDualPane: boolean;
  currentChapterIndex: number | null;
  onSelectEvidence: (evidenceKey: string) => void;
  onDraftChange: (section: BookAnalysisSection, patch: Partial<SectionDraft>) => void;
  onRegenerate: (section: BookAnalysisSection) => void;
  onOptimize: (section: BookAnalysisSection) => void;
  onApplyOptimizePreview: (section: BookAnalysisSection) => void;
  onCancelOptimizePreview: (section: BookAnalysisSection) => void;
  onSave: (section: BookAnalysisSection) => void;
}

function formatEvidenceBinding(item: SectionEvidenceItem): string {
  if (!item.fieldKey) {
    return item.label;
  }
  const label = presentLabel(BOOK_ANALYSIS_STRUCTURED_FIELD_LABELS, item.fieldKey, item.label || presentationFallback("field"));
  return item.fieldIndex === undefined ? label : `${label} #${item.fieldIndex + 1}`;
}

export default function BookAnalysisSectionCard(props: BookAnalysisSectionCardProps) {
  useUiTranslation("bookAnalysis");
  const {
    analysisMode,
    section,
    draft,
    readingMode,
    canOperate,
    isAnalysisBusy = false,
    isRegenerating,
    isOptimizing,
    isSaving,
    hasResultAnomaly,
    evidenceItems,
    selectedEvidenceKey,
    selectedEvidence,
    selectedEvidenceChapter,
    selectedChapterContent,
    isDualPane,
    currentChapterIndex,
    onSelectEvidence,
    onDraftChange,
    onRegenerate,
    onOptimize,
    onApplyOptimizePreview,
    onCancelOptimizePreview,
    onSave,
  } = props;
  const canRegenerate = canOperate && !isAnalysisBusy && !draft.frozen && !section.frozen && !isRegenerating;
  const canOptimize = canOperate
    && !draft.frozen
    && !section.frozen
    && !isOptimizing
    && draft.optimizeInstruction.trim().length > 0;
  const hasContent = draft.editedContent.trim().length > 0;
  const manualContent = getManualBookAnalysisContent(section);
  const aiContent = section.aiContent ?? "";
  const hasDraftChanges = draft.editedContent !== (section.editedContent?.trim() ? section.editedContent : aiContent);
  const compareWithAi = Boolean(aiContent.trim() && (manualContent || hasDraftChanges));
  const aiAppliedToDraft = draft.editedContent === aiContent;
  const [seenAiContent, setSeenAiContent] = useState(aiContent);
  useEffect(() => {
    if (!compareWithAi) {
      setSeenAiContent(aiContent);
    }
  }, [aiContent, compareWithAi]);
  const unselectedSection = isUnselectedBookAnalysisSection(section) && !hasContent;
  const frozenChangePending = draft.frozen !== section.frozen;
  const headingIdPrefix = `ba-heading-${section.sectionKey}`;
  const manuscriptHeadings = useMemo(
    () => (hasContent ? extractMarkdownH2Headings(draft.editedContent, headingIdPrefix) : []),
    [draft.editedContent, hasContent, headingIdPrefix],
  );
  const manuscriptCharCount = useMemo(
    () => draft.editedContent.replace(/\s+/g, "").length,
    [draft.editedContent],
  );
  const scrollToHeading = (headingId: string) => {
    const element = document.getElementById(headingId);
    element?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const contentBlock = hasContent ? (
    <MarkdownViewer
      content={draft.editedContent}
      headingIdPrefix={headingIdPrefix}
      className="w-full"
    />
  ) : (
    <div className="text-sm text-muted-foreground">
      {unselectedSection
        ? uiI18n.t("sectionSkippedMessage", {ns: "bookAnalysis"})
        : uiI18n.t("sectionNoContentMessage", {ns: "bookAnalysis"})}
    </div>
  );

  return (
    <Card id={`book-analysis-section-${section.sectionKey}`} className="scroll-mt-28 rounded-2xl border-0 bg-transparent shadow-none">
      <CardHeader className="px-1 pb-4 pt-2 sm:px-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CardTitle>{bookAnalysisSectionTitle(section)}</CardTitle>
            <Badge variant="secondary" className="border-0 bg-muted/65 font-normal">
              <span className={`mr-1.5 h-1.5 w-1.5 rounded-full ${section.status === "succeeded" ? "bg-success" : "bg-muted-foreground/50"}`} />
              {unselectedSection ? uiI18n.t("notSelectedThisRun", {ns: "bookAnalysis"}) : hasResultAnomaly ? uiI18n.t("abnormalResultStatus", {ns: "bookAnalysis"}) : formatStatus(section.status)}
            </Badge>
            {draft.frozen && !unselectedSection ? <Badge variant="secondary" className="border-0 font-normal">{uiI18n.t("frozenStatus", {ns: "bookAnalysis"})}</Badge> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!canRegenerate}
              onClick={() => onRegenerate(section)}
            >{uiI18n.t("regenerateAction", {ns: "bookAnalysis"})}</Button>
            <Button size="sm" disabled={!canOperate || isSaving} onClick={() => onSave(section)}>{uiI18n.t("save", {ns: "bookAnalysis"})}</Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6 px-1 pb-2 sm:px-2">
        {!manualContent ? (
          <BookAnalysisStructuredSummary
            section={section}
            analysisMode={analysisMode}
            evidenceItems={evidenceItems}
            currentChapterIndex={currentChapterIndex}
          />
        ) : null}

        {evidenceItems.length > 0 ? (
          <div className="space-y-3 border-t border-border/45 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium text-foreground">{uiI18n.t("sectionEvidenceTitle", {ns: "bookAnalysis"})}</div>
              <span className="text-xs tabular-nums text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="evidenceCountBadge" values={{length: (evidenceItems.length)}} /></span>
            </div>
            <div className="flex flex-wrap gap-2">
              {evidenceItems.map((item) => {
                const selected = selectedEvidenceKey === item.evidenceKey;
                return (
                  <button
                    key={item.evidenceKey}
                    type="button"
                    className={`rounded-lg px-2.5 py-1.5 text-left text-xs leading-5 transition-colors ${
                      selected
                        ? "bg-primary/10 text-primary ring-1 ring-primary/30"
                        : "bg-muted/35 text-foreground hover:bg-muted/65"
                    }`}
                    onClick={() => onSelectEvidence(item.evidenceKey)}
                    title={item.excerpt}
                  >
                    {item.fieldKey ? (
                      <>
                        <span className="font-medium">{formatEvidenceBinding(item)}</span>
                        <span className="ml-1 text-muted-foreground">[{item.sourceLabel}]</span>
                      </>
                    ) : (
                      <span className={selected ? "font-medium" : "font-medium text-muted-foreground"}>
                        {formatEvidenceBinding(item)}
                        <span className="ml-1 opacity-70">[{item.sourceLabel}]</span>
                      </span>
                    )}
                    {item.chapterIndex !== undefined && item.excerptOffsetRange ? (
                      <span className="ml-2 inline-flex items-center gap-0.5 text-[11px] text-primary/80">
                        <LocateFixed className="h-3 w-3" />
                        {uiI18n.t("sourceTextLabel", {ns: "bookAnalysis"})}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {selectedEvidence ? (
              <div className="rounded-xl bg-muted/25 p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-medium text-foreground">{selectedEvidence.label}</div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {selectedEvidence.fieldKey
                        ? `${formatEvidenceBinding(selectedEvidence)} | ${selectedEvidence.sourceLabel}`
                        : selectedEvidence.sourceLabel}
                    </div>
                  </div>
                  {selectedEvidence.chapterIndex !== undefined ? (
                    <Badge variant="outline"><UiText namespace="bookAnalysis" messageKey="chapterNumber" values={{value1: (selectedEvidence.chapterIndex + 1)}} /></Badge>
                  ) : null}
                </div>
                <div className="mt-2 whitespace-pre-wrap leading-6 text-muted-foreground">{selectedEvidence.excerpt}</div>
                {!isDualPane && selectedEvidenceChapter && selectedEvidence.excerptOffsetRange ? (
                  <div className="mt-3">
                    <div className="mb-2 text-xs font-medium text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="sourceLocationTitle" values={{title: (selectedEvidenceChapter.title)}} /></div>
                    <HighlightedChapterExcerpt
                      chapterContent={selectedChapterContent}
                      chapterStartOffset={selectedEvidenceChapter.startOffset}
                      range={selectedEvidence.excerptOffsetRange}
                    />
                  </div>
                ) : isDualPane && selectedEvidenceChapter && selectedEvidence.excerptOffsetRange ? (
                  <div className="mt-2 text-xs text-muted-foreground">{uiI18n.t("evidenceLocatedInChapter", {ns: "bookAnalysis"})}</div>
                ) : (
                  <div className="mt-2 text-xs text-muted-foreground">{uiI18n.t("evidenceNoChapterLocation", {ns: "bookAnalysis"})}</div>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {readingMode === "full" || manualContent || hasDraftChanges ? (
          <div className="space-y-4 border-t border-border/45 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-foreground">
                  {hasDraftChanges ? uiI18n.t("manuscriptDraft", {ns: "bookAnalysis"}) : manualContent ? uiI18n.t("manuallyEditedManuscript", {ns: "bookAnalysis"}) : uiI18n.t("analysisManuscript", {ns: "bookAnalysis"})}
                </span>
                {hasContent ? (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    <UiText namespace="bookAnalysis" messageKey="characterCountLabel" values={{ charCount: formatNumber(manuscriptCharCount) }} />
                  </span>
                ) : null}
              </div>
              {manuscriptHeadings.length >= 2 ? (
                <nav className="flex flex-wrap items-center gap-1" aria-label={uiI18n.t("analysisManuscript", { ns: "bookAnalysis" })}>
                  {manuscriptHeadings.map((heading) => (
                    <button
                      key={heading.id}
                      type="button"
                      className="rounded-md px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                      onClick={() => scrollToHeading(heading.id)}
                    >
                      {heading.text}
                    </button>
                  ))}
                </nav>
              ) : null}
            </div>
            <div className="min-h-[200px] px-0.5 py-1">
              {contentBlock}
            </div>
          </div>
        ) : (
          <details className="group border-t border-border/45 pt-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-2">
                <span>{uiI18n.t("viewFullManuscript", {ns: "bookAnalysis"})}</span>
                {hasContent ? (
                  <span className="text-xs font-normal tabular-nums text-muted-foreground">
                    <UiText namespace="bookAnalysis" messageKey="characterCountLabel" values={{ charCount: formatNumber(manuscriptCharCount) }} />
                  </span>
                ) : null}
              </span>
              <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
            </summary>
            <div className="mt-4 min-h-[160px] px-0.5">
              {contentBlock}
            </div>
          </details>
        )}

        {compareWithAi ? (
          <details
            className="rounded-2xl bg-muted/15 p-4"
            onToggle={(event) => { if (event.currentTarget.open) setSeenAiContent(aiContent); }}
          >
            <summary className="cursor-pointer text-sm font-medium">
              {uiI18n.t("compareAiVersion", {ns: "bookAnalysis"})}{section.status === "succeeded" && aiContent !== seenAiContent ? (
                <span className="ml-2 text-xs text-primary">{uiI18n.t("newGenerationResult", {ns: "bookAnalysis"})}</span>
              ) : null}
            </summary>
            <div className="mt-3 grid gap-4 lg:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <h4 className="text-sm font-medium">{aiAppliedToDraft ? uiI18n.t("savedManuscript", {ns: "bookAnalysis"}) : uiI18n.t("currentManuscript", {ns: "bookAnalysis"})}</h4>
                <div className="max-h-96 overflow-auto">
                  <MarkdownViewer content={aiAppliedToDraft ? manualContent ?? "" : draft.editedContent} />
                </div>
              </div>
              <div className="min-w-0 space-y-2">
                <h4 className="text-sm font-medium">{uiI18n.t("aiGeneratedVersion", {ns: "bookAnalysis"})}</h4>
                <div className="max-h-96 overflow-auto">
                  <MarkdownViewer content={aiContent} />
                </div>
              </div>
            </div>
            {canOperate ? (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isSaving || aiAppliedToDraft}
                  onClick={() => onDraftChange(section, { editedContent: aiContent })}
                >{uiI18n.t("applyAiVersion", {ns: "bookAnalysis"})}</Button>
                <span className="text-xs text-muted-foreground">{aiAppliedToDraft ? uiI18n.t("clickSaveToApplyAi", {ns: "bookAnalysis"}) : uiI18n.t("fillDraftSaveToApply", {ns: "bookAnalysis"})}</span>
              </div>
            ) : null}
          </details>
        ) : null}

        <details className="rounded-2xl border border-border/40 bg-muted/10 p-4">
          <summary className="cursor-pointer text-sm font-medium">{canOperate ? uiI18n.t("editAndOptimize", {ns: "bookAnalysis"}) : uiI18n.t("archivedContentAndNotes", {ns: "bookAnalysis"})}</summary>
          <div className="mt-3 space-y-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.frozen}
                disabled={!canOperate}
                onChange={(event) => onDraftChange(section, { frozen: event.target.checked })}
              />
              {uiI18n.t("skipAutoRerunKeepContent", {ns: "bookAnalysis"})}</label>

            {draft.frozen || frozenChangePending ? (
              <div className="rounded-md border border-warning/30 bg-warning/5 p-2 text-xs text-foreground">
                {frozenChangePending
                  ? draft.frozen
                    ? uiI18n.t("skipSettingUnsaved", {ns: "bookAnalysis"})
                    : uiI18n.t("unskipSettingUnsaved", {ns: "bookAnalysis"})
                  : unselectedSection
                    ? uiI18n.t("sectionExcludedFromGeneration", {ns: "bookAnalysis"})
                    : uiI18n.t("contentFrozen", {ns: "bookAnalysis"})}
              </div>
            ) : null}

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("sectionSpecialFocus", {ns: "bookAnalysis"})}</div>
              <textarea
                className="min-h-[90px] w-full rounded-md border bg-background p-3 text-sm"
                value={draft.focusInstruction}
                disabled={!canOperate}
                onChange={(event) => onDraftChange(section, { focusInstruction: event.target.value })}
                placeholder={uiI18n.t("specialFocusPlaceholder", {ns: "bookAnalysis"})}
              />
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("editManuscript", {ns: "bookAnalysis"})}</div>
              <textarea
                className="min-h-[220px] w-full rounded-md border bg-background p-3 text-sm"
                value={draft.editedContent}
                disabled={!canOperate}
                onChange={(event) => onDraftChange(section, { editedContent: event.target.value })}
                placeholder={uiI18n.t("editSectionDraftPlaceholder", {ns: "bookAnalysis"})}
              />
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("aiOptimizeCorrect", {ns: "bookAnalysis"})}</div>
              <textarea
                className="min-h-[90px] w-full rounded-md border bg-background p-2 text-sm"
                value={draft.optimizeInstruction}
                disabled={!canOperate}
                onChange={(event) => onDraftChange(section, { optimizeInstruction: event.target.value })}
                placeholder={uiI18n.t("optimizePromptPlaceholder", {ns: "bookAnalysis"})}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canOptimize}
                  onClick={() => onOptimize(section)}
                >
                  {isOptimizing ? uiI18n.t("generatingPreview", {ns: "bookAnalysis"}) : uiI18n.t("generateOptimizePreview", {ns: "bookAnalysis"})}
                </Button>
              </div>
            </div>

            {draft.optimizePreview.trim() ? (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("optimizationPreview", {ns: "bookAnalysis"})}</div>
                <div className="max-h-[320px] overflow-auto rounded-md border bg-muted/20 p-4">
                  <MarkdownViewer content={draft.optimizePreview} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={!canOperate} onClick={() => onApplyOptimizePreview(section)}>{uiI18n.t("applyToCurrentDraft", {ns: "bookAnalysis"})}</Button>
                  <Button size="sm" variant="outline" disabled={!canOperate} onClick={() => onCancelOptimizePreview(section)}>{uiI18n.t("cancelPreview", {ns: "bookAnalysis"})}</Button>
                </div>
              </div>
            ) : null}

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("notes", {ns: "bookAnalysis"})}</div>
              <textarea
                className="min-h-[120px] w-full rounded-md border bg-background p-3 text-sm"
                value={draft.notes}
                disabled={!canOperate}
                onChange={(event) => onDraftChange(section, { notes: event.target.value })}
                placeholder={uiI18n.t("notesPlaceholder", {ns: "bookAnalysis"})}
              />
            </div>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}

function HighlightedChapterExcerpt(props: {
  chapterContent: string;
  chapterStartOffset: number;
  range: { start: number; end: number };
}) {
  useUiTranslation("bookAnalysis");
  const relativeStart = Math.max(0, props.range.start - props.chapterStartOffset);
  const relativeEnd = Math.min(props.chapterContent.length, Math.max(relativeStart, props.range.end - props.chapterStartOffset));
  const previewStart = Math.max(0, relativeStart - 360);
  const previewEnd = Math.min(props.chapterContent.length, relativeEnd + 360);
  const before = props.chapterContent.slice(previewStart, relativeStart);
  const highlight = props.chapterContent.slice(relativeStart, relativeEnd);
  const after = props.chapterContent.slice(relativeEnd, previewEnd);

  return (
    <div className="max-h-[320px] overflow-auto rounded-md border bg-muted/20 p-3 leading-7 whitespace-pre-wrap">
      {previewStart > 0 ? <span className="text-muted-foreground">...</span> : null}
      <span>{before}</span>
      <mark className="rounded bg-warning/20 px-1 text-foreground">{highlight}</mark>
      <span>{after}</span>
      {previewEnd < props.chapterContent.length ? <span className="text-muted-foreground">...</span> : null}
    </div>
  );
}
