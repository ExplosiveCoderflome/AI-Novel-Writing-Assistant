import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber } from "@/i18n";
import { useEffect, useState } from "react";
import { BookOpenText, MessageCircleMore, Sparkles, WandSparkles } from "lucide-react";
import type { BookAnalysis } from "@ai-novel/shared/types/bookAnalysis";
import type { KnowledgeDocumentDetail, KnowledgeDocumentSummary } from "@ai-novel/shared/types/knowledge";
import type { StyleExtractionSourceProcessingMode, StyleTemplate } from "@ai-novel/shared/types/styleEngine";
import type { UnifiedTaskDetail } from "@ai-novel/shared/types/task";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TaskRecordActions } from "@/components/taskQueue/TaskRecordActions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  WritingFormulaCreateFormState,
  WritingFormulaMaterialSource,
} from "../useWritingFormulaCreateFlow";

const EXTRACTION_PRESET_OPTIONS = [
  {
    key: "imitate",
    get label(){return uiI18n.t("presentation.stayCloseToTheSource", {ns: "writingFormula"});},
    get summary(){return uiI18n.t("presentation.retainDistinctiveStyleAndExpressionHabitsForImitationPractice", {ns: "writingFormula"});},
  },
  {
    key: "balanced",
    get label(){return uiI18n.t("presentation.preserveTheMainReadingExperience", {ns: "writingFormula"});},
    get summary(){return uiI18n.t("presentation.preserveTheFeelAndPacingWhileSofteningDistinctiveFingerprints", {ns: "writingFormula"});},
  },
  {
    key: "transfer",
    get label(){return uiI18n.t("presentation.transferReusableStructureOnly", {ns: "writingFormula"});},
    get summary(){return uiI18n.t("presentation.retainReusableRhythmStructureAndDialogueLogicForLong", {ns: "writingFormula"});},
  },
] as const;

const MATERIAL_SOURCE_OPTIONS: Array<{
  key: WritingFormulaMaterialSource;
  label: string;
  summary: string;
}> = [
  {
    key: "direct_text",
    get label(){return uiI18n.t("presentation.pasteTextDirectly", {ns: "writingFormula"});},
    get summary(){return uiI18n.t("presentation.extractAStyleFromAnExistingPassageOrChapter", {ns: "writingFormula"});},
  },
  {
    key: "knowledge_document",
    get label(){return uiI18n.t("presentation.knowledgeBaseSource", {ns: "writingFormula"});},
    get summary(){return uiI18n.t("presentation.chooseAnActiveKnowledgeBaseVersionTheSystemFreezes", {ns: "writingFormula"});},
  },
  {
    key: "book_analysis",
    get label(){return uiI18n.t("presentation.bookAnalysis", {ns: "writingFormula"});},
    get summary(){return uiI18n.t("presentation.generateAStyleDirectlyFromABookAnalysisS", {ns: "writingFormula"});},
  },
];

const KNOWLEDGE_SOURCE_PROCESSING_OPTIONS: Array<{
  key: StyleExtractionSourceProcessingMode;
  label: string;
  summary: string;
  badge?: string;
}> = [
  {
    key: "representative_sample",
    get label(){return uiI18n.t("presentation.smartSampling", {ns: "writingFormula"});},
    get summary(){return uiI18n.t("presentation.sampleTheOpeningMiddleLaterSectionsAndEndingFor", {ns: "writingFormula"});},
    get badge(){return uiI18n.t("presentation.recommended", {ns: "writingFormula"});},
  },
  {
    key: "full_text",
    get label(){return uiI18n.t("presentation.fullTextExtraction", {ns: "writingFormula"});},
    get summary(){return uiI18n.t("presentation.sendTheFullActiveVersionToTheModelBest", {ns: "writingFormula"});},
  },
];

function formatTaskStatus(task: UnifiedTaskDetail | null): string {
  if (!task) {
    return uiI18n.t("presentation.noTask", {ns: "writingFormula"});
  }
  if (task.status === "queued") {
    return uiI18n.t("presentation.queued", {ns: "writingFormula"});
  }
  if (task.status === "running") {
    return uiI18n.t("presentation.processing", {ns: "writingFormula"});
  }
  if (task.status === "succeeded") {
    return uiI18n.t("presentation.completed", {ns: "writingFormula"});
  }
  if (task.status === "failed") {
    return uiI18n.t("presentation.failed", {ns: "writingFormula"});
  }
  if (task.status === "cancelled") {
    return uiI18n.t("presentation.cancelled", {ns: "writingFormula"});
  }
  return uiI18n.t("presentation.awaitingApproval", {ns: "writingFormula"});
}

function formatCharCount(value: number | null | undefined): string {
  const count = value ?? 0;
  return uiI18n.t("presentation.characterCount", { ns: "writingFormula", count, quantity: formatNumber(count) });
}

function formatKnowledgeStatus(status: KnowledgeDocumentSummary["status"]): string {
  if (status === "enabled") {
    return uiI18n.t("presentation.available", {ns: "writingFormula"});
  }
  if (status === "disabled") {
    return uiI18n.t("presentation.disabled", {ns: "writingFormula"});
  }
  return uiI18n.t("presentation.archived", {ns: "writingFormula"});
}

interface WritingFormulaCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: WritingFormulaCreateFormState;
  onFormChange: (patch: Partial<WritingFormulaCreateFormState>) => void;
  templates: StyleTemplate[];
  createManualPending: boolean;
  createFromBriefPending: boolean;
  createFromTemplatePending: boolean;
  extractTaskSubmitting: boolean;
  activeExtractionTask: UnifiedTaskDetail | null;
  knowledgeDocuments: KnowledgeDocumentSummary[];
  knowledgeDocumentsLoading: boolean;
  selectedKnowledgeDocument: KnowledgeDocumentDetail | null;
  selectedKnowledgeDocumentLoading: boolean;
  bookAnalyses: BookAnalysis[];
  bookAnalysesLoading: boolean;
  selectedPresetKey: "imitate" | "balanced" | "transfer";
  onCreateManual: () => void;
  onCreateFromBrief: () => void;
  onCreateFromTemplate: (templateId: string) => void;
  onPresetChange: (value: "imitate" | "balanced" | "transfer") => void;
  onSubmitExtractionTask: () => void;
  onOpenTaskCenter?: (task: UnifiedTaskDetail) => void;
}

export default function WritingFormulaCreateDialog(props: WritingFormulaCreateDialogProps) {
  useUiTranslation("writingFormula");
  const {
    open,
    onOpenChange,
    form,
    onFormChange,
    templates,
    createManualPending,
    createFromBriefPending,
    createFromTemplatePending,
    extractTaskSubmitting,
    activeExtractionTask,
    knowledgeDocuments,
    knowledgeDocumentsLoading,
    selectedKnowledgeDocument,
    selectedKnowledgeDocumentLoading,
    bookAnalyses,
    bookAnalysesLoading,
    selectedPresetKey,
    onCreateManual,
    onCreateFromBrief,
    onCreateFromTemplate,
    onPresetChange,
    onSubmitExtractionTask,
    onOpenTaskCenter,
  } = props;
  const [activeTab, setActiveTab] = useState<"quick_start" | "blank" | "extract">("quick_start");

  useEffect(() => {
    if (open && activeExtractionTask) {
      setActiveTab("extract");
    }
  }, [activeExtractionTask, open]);

  const extractionTaskIsActive = activeExtractionTask?.status === "queued" || activeExtractionTask?.status === "running";
  const selectedPreset = EXTRACTION_PRESET_OPTIONS.find((item) => item.key === selectedPresetKey) ?? EXTRACTION_PRESET_OPTIONS[1];
  const activeKnowledgeVersion = selectedKnowledgeDocument?.versions.find((version) => version.isActive) ?? null;
  const selectedBookAnalysis = bookAnalyses.find((analysis) => analysis.id === form.bookAnalysisId) ?? null;
  const knowledgeDocumentReady = Boolean(
    selectedKnowledgeDocument
      && selectedKnowledgeDocument.status !== "archived"
      && activeKnowledgeVersion
      && activeKnowledgeVersion.content.trim(),
  );
  const bookAnalysisReady = Boolean(form.bookAnalysisId);
  const materialSubmitDisabled = extractTaskSubmitting
    || (form.materialSource !== "book_analysis" && extractionTaskIsActive)
    || !form.extractName.trim()
    || (form.materialSource === "direct_text" && !form.extractSourceText.trim())
    || (form.materialSource === "knowledge_document" && !knowledgeDocumentReady)
    || (form.materialSource === "book_analysis" && !bookAnalysisReady);
  const materialSubmitLabel = form.materialSource === "book_analysis"
    ? uiI18n.t("presentation.createStyleFromBookAnalysis", {ns: "writingFormula"})
    : form.materialSource === "knowledge_document"
      ? uiI18n.t("presentation.extractFromKnowledgeBaseSourceAndSave", {ns: "writingFormula"})
      : uiI18n.t("presentation.submitExtractionTaskAndSaveAutomatically", {ns: "writingFormula"});

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="writing-formula-theme flex h-[min(780px,92vh)] max-w-5xl flex-col overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-slate-100 bg-[linear-gradient(135deg,rgba(248,250,252,0.95),rgba(255,255,255,0.98))] px-6 py-5 pr-14">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-slate-950 text-white"><WandSparkles className="size-5" /></div>
            <div>
              <DialogTitle>{uiI18n.t("startWithAReadingExperience", {ns: "writingFormula"})}</DialogTitle>
          <DialogDescription>{uiI18n.t("chooseAStartingPointToCreateAStyleYou", {ns: "writingFormula"})}</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="flex min-h-0 flex-1 flex-col space-y-4 px-6 pb-6 pt-4">
          <TabsList className="grid h-auto w-full shrink-0 grid-cols-3 rounded-2xl bg-slate-100/80 p-1">
            <TabsTrigger value="quick_start" className="gap-1.5 rounded-xl py-2.5"><BookOpenText className="size-4" />{uiI18n.t("startFromATemplate", {ns: "writingFormula"})}</TabsTrigger>
            <TabsTrigger value="blank" className="gap-1.5 rounded-xl py-2.5"><MessageCircleMore className="size-4" />{uiI18n.t("describeAnIdea", {ns: "writingFormula"})}</TabsTrigger>
            <TabsTrigger value="extract" className="gap-1.5 rounded-xl py-2.5"><Sparkles className="size-4" />{uiI18n.t("learnFromSourceMaterial", {ns: "writingFormula"})}</TabsTrigger>
          </TabsList>

          <TabsContent value="quick_start" className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            <div className="rounded-2xl border border-sky-100 bg-sky-50/60 p-4 text-sm leading-6 text-slate-700">{uiI18n.t("chooseAStyleCloseToYourIdeaAdjustThe", {ns: "writingFormula"})}</div>
            <div className="grid gap-3 pr-1 md:grid-cols-2">
              {templates.map((template) => (
                <div key={template.id} className="rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-slate-400 hover:shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-base font-semibold text-foreground">{template.name}</div>
                      <div className="mt-1 text-xs text-muted-foreground">{template.category}</div>
                    </div>
                    <Badge variant="outline">{uiI18n.t("template", {ns: "writingFormula"})}</Badge>
                  </div>
                  <div className="mt-3 text-sm leading-6 text-muted-foreground">{template.description}</div>
                  {template.tags.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {template.tags.slice(0, 4).map((tag) => (
                        <Badge key={`${template.id}-${tag}`} variant="secondary">{tag}</Badge>
                      ))}
                    </div>
                  ) : null}
                  {template.applicableGenres.length > 0 ? (
                    <div className="mt-3 text-xs text-muted-foreground"><UiText namespace="writingFormula" messageKey="suitableFor" values={{value1: (template.applicableGenres.join(" / "))}} /></div>
                  ) : null}
                  <Button
                    size="sm"
                    className="mt-4 w-full"
                    onClick={() => onCreateFromTemplate(template.id)}
                    disabled={createFromTemplatePending}
                  >
                    {createFromTemplatePending ? uiI18n.t("creatingCharacter", {ns: "writingFormula"}) : uiI18n.t("createFromThisStyle", {ns: "writingFormula"})}
                  </Button>
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="blank" className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            <div className="rounded-2xl border border-sky-100 bg-sky-50/60 p-4 text-sm leading-6 text-slate-700">{uiI18n.t("describeTheExperienceYouWantReadersToHaveAnd", {ns: "writingFormula"})}</div>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="order-2 rounded-2xl border border-slate-200 bg-white p-4 lg:order-1">
                <div className="mb-3">
                  <div className="text-sm font-medium text-foreground">{uiI18n.t("startFromABlankStyle", {ns: "writingFormula"})}</div>
                  <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("createAnEmptyStyleWhenYouKnowWhichRules", {ns: "writingFormula"})}</div>
                </div>
                <div className="space-y-3">
                  <input
                    className="w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("eGFastPacedUrbanFictionWithIntenseConflict", {ns: "writingFormula"})}
                    value={form.manualName}
                    onChange={(event) => onFormChange({ manualName: event.target.value })}
                  />
                  <Button
                    className="w-full"
                    onClick={onCreateManual}
                    disabled={!form.manualName.trim() || createManualPending}
                  >
                    {createManualPending ? uiI18n.t("creatingCharacter", {ns: "writingFormula"}) : uiI18n.t("createBlankStyle", {ns: "writingFormula"})}
                  </Button>
                </div>
              </div>

              <div className="order-1 rounded-2xl border border-slate-950 bg-[linear-gradient(135deg,rgba(15,23,42,0.04),rgba(240,249,255,0.86))] p-4 lg:order-2">
                <div className="mb-3">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground"><Sparkles className="size-4 text-sky-700" />{uiI18n.t("buildAStyleWithAi", {ns: "writingFormula"})}</div>
                  <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("describeTheFeelYouWantAndLetAiFill", {ns: "writingFormula"})}</div>
                </div>
                <div className="space-y-3">
                  <input
                    className="w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("styleNameOptional", {ns: "writingFormula"})}
                    value={form.briefName}
                    onChange={(event) => onFormChange({ briefName: event.target.value })}
                  />
                  <input
                    className="w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("categoryOptional", {ns: "writingFormula"})}
                    value={form.briefCategory}
                    onChange={(event) => onFormChange({ briefCategory: event.target.value })}
                  />
                  <textarea
                    className="min-h-[180px] w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("eGFastProgressionFrequentConflictDirectDialogueAnd", {ns: "writingFormula"})}
                    value={form.briefPrompt}
                    onChange={(event) => onFormChange({ briefPrompt: event.target.value })}
                  />
                  <Button
                    className="w-full"
                    onClick={onCreateFromBrief}
                    disabled={!form.briefPrompt.trim() || createFromBriefPending}
                  >
                    {createFromBriefPending ? uiI18n.t("generatingWithAi", {ns: "writingFormula"}) : uiI18n.t("generateAStyleWithAi", {ns: "writingFormula"})}
                  </Button>
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="extract" className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            <div className="rounded-lg border bg-muted/20 p-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("createAStyleFromMaterialTextAndKnowledgeBase", {ns: "writingFormula"})}</div>
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(320px,0.95fr)]">
              <div className="space-y-4 rounded-lg border p-4">
                <div className={form.materialSource === "book_analysis" ? "grid gap-3" : "grid gap-3 md:grid-cols-2"}>
                  <input
                    className="rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("styleName", {ns: "writingFormula"})}
                    value={form.extractName}
                    onChange={(event) => onFormChange({ extractName: event.target.value })}
                  />
                  {form.materialSource !== "book_analysis" ? (
                    <input
                      className="rounded-md border p-2 text-sm"
                      placeholder={uiI18n.t("categoryOptional", {ns: "writingFormula"})}
                      value={form.extractCategory}
                      onChange={(event) => onFormChange({ extractCategory: event.target.value })}
                    />
                  ) : null}
                </div>

                <div className="grid gap-3 md:grid-cols-3">
                  {MATERIAL_SOURCE_OPTIONS.map((option) => {
                    const active = option.key === form.materialSource;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        className={`rounded-2xl border px-3 py-3 text-left transition ${
                          active
                            ? "border-slate-950 bg-slate-950 text-white shadow"
                            : "border-slate-200 bg-white hover:border-slate-400"
                        }`}
                        onClick={() => onFormChange({ materialSource: option.key })}
                      >
                        <div className="text-sm font-semibold">{option.label}</div>
                        <div className={`mt-1 text-xs leading-5 ${active ? "text-slate-200" : "text-slate-500"}`}>
                          {option.summary}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {form.materialSource === "direct_text" ? (
                  <textarea
                    className="min-h-[260px] w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("pasteReferenceProseToLearnFromPreferablyAtLeast", {ns: "writingFormula"})}
                    value={form.extractSourceText}
                    onChange={(event) => onFormChange({ extractSourceText: event.target.value })}
                  />
                ) : null}

                {form.materialSource === "knowledge_document" ? (
                  <div className="space-y-3">
                    <input
                      className="w-full rounded-md border p-2 text-sm"
                      placeholder={uiI18n.t("searchKnowledgeBaseDocumentTitlesOrFileNames", {ns: "writingFormula"})}
                      value={form.knowledgeSearchKeyword}
                      onChange={(event) => onFormChange({ knowledgeSearchKeyword: event.target.value })}
                    />
                    <div className="grid max-h-[220px] gap-2 overflow-y-auto pr-1">
                      {knowledgeDocumentsLoading && knowledgeDocuments.length === 0 ? (
                        <div className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">{uiI18n.t("searchingKnowledgeBaseDocuments", {ns: "writingFormula"})}</div>
                      ) : null}
                      {!knowledgeDocumentsLoading && knowledgeDocuments.length === 0 ? (
                        <div className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">{uiI18n.t("noUsableKnowledgeBaseDocumentsFoundUploadSourceText", {ns: "writingFormula"})}</div>
                      ) : null}
                      {knowledgeDocuments.map((document) => {
                        const selected = document.id === form.knowledgeDocumentId;
                        return (
                          <button
                            key={document.id}
                            type="button"
                            className={`rounded-xl border px-3 py-3 text-left transition ${
                              selected ? "border-slate-950 bg-slate-50" : "border-slate-200 bg-white hover:border-slate-400"
                            }`}
                            disabled={document.status === "archived"}
                            onClick={() => onFormChange({
                              knowledgeDocumentId: document.id,
                              knowledgeDocumentTitle: document.title,
                              extractName: form.extractName.trim() ? form.extractName : `${document.title}写法`,
                            })}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <div className="text-sm font-medium text-slate-950">{document.title}</div>
                                <div className="mt-1 text-xs leading-5 text-slate-500">{document.fileName}</div>
                              </div>
                              <Badge variant={selected ? "default" : "outline"}>
                                {selected ? uiI18n.t("selected", {ns: "writingFormula"}) : formatKnowledgeStatus(document.status)}
                              </Badge>
                            </div>
                            <div className="mt-2 text-xs leading-5 text-slate-500"><UiText namespace="writingFormula" messageKey="activeVersionVVersionsBookAnalyses" values={{activeVersionNumber: (document.activeVersionNumber), versionCount: (document.versionCount), bookAnalysisCount: (document.bookAnalysisCount)}} /></div>
                          </button>
                        );
                      })}
                    </div>
                    <div className="space-y-2 rounded-xl border bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-medium text-slate-950">{uiI18n.t("sourceProcessing", {ns: "writingFormula"})}</div>
                        {activeKnowledgeVersion ? (
                          <div className="text-xs text-slate-500"><UiText namespace="writingFormula" messageKey="sourceSnapshot" values={{value1: (formatCharCount(activeKnowledgeVersion.charCount))}} /></div>
                        ) : null}
                      </div>
                      <div className="grid gap-2 md:grid-cols-2">
                        {KNOWLEDGE_SOURCE_PROCESSING_OPTIONS.map((option) => {
                          const active = option.key === form.knowledgeSourceProcessingMode;
                          return (
                            <button
                              key={option.key}
                              type="button"
                              className={`rounded-xl border px-3 py-3 text-left transition ${
                                active
                                  ? "border-slate-950 bg-slate-950 text-white"
                                  : "border-slate-200 bg-white hover:border-slate-400"
                              }`}
                              onClick={() => onFormChange({ knowledgeSourceProcessingMode: option.key })}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="text-sm font-semibold">{option.label}</div>
                                {option.badge ? (
                                  <Badge variant={active ? "secondary" : "outline"}>{option.badge}</Badge>
                                ) : null}
                              </div>
                              <div className={`mt-1 text-xs leading-5 ${active ? "text-slate-200" : "text-slate-500"}`}>
                                {option.summary}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      {form.knowledgeSourceProcessingMode === "representative_sample" ? (
                        <div className="text-xs leading-5 text-slate-500">{uiI18n.t("theStyleRetainsAFullSourcePreviewTheModel", {ns: "writingFormula"})}</div>
                      ) : (
                        <div className="text-xs leading-5 text-amber-700">{uiI18n.t("fullTextExtractionSendsTheEntireActiveVersionTo", {ns: "writingFormula"})}</div>
                      )}
                    </div>
                    <div className="rounded-xl border bg-slate-50/80 p-3 text-sm leading-6 text-slate-700">
                      {selectedKnowledgeDocumentLoading ? (
                        uiI18n.t("loadingTheSelectedDocumentSActiveVersion", {ns: "writingFormula"})
                      ) : selectedKnowledgeDocument ? (
                        <>
                          <div className="font-medium text-slate-950">{selectedKnowledgeDocument.title}</div>
                          {activeKnowledgeVersion ? (
                            <div className="mt-1 text-xs text-slate-500"><UiText namespace="writingFormula" messageKey="activeVersionV" values={{versionNumber: (activeKnowledgeVersion.versionNumber), value2: (formatCharCount(activeKnowledgeVersion.charCount))}} /></div>
                          ) : (
                            <div className="mt-1 text-xs text-amber-700">{uiI18n.t("theSelectedDocumentHasNoActiveVersionAndCannot", {ns: "writingFormula"})}</div>
                          )}
                          {activeKnowledgeVersion && !activeKnowledgeVersion.content.trim() ? (
                            <div className="mt-1 text-xs text-amber-700">{uiI18n.t("theActiveVersionIsEmptyAndCannotBeSubmitted", {ns: "writingFormula"})}</div>
                          ) : null}
                        </>
                      ) : (
                        uiI18n.t("chooseAKnowledgeBaseDocumentToReadItsActive", {ns: "writingFormula"})
                      )}
                    </div>
                  </div>
                ) : null}

                {form.materialSource === "book_analysis" ? (
                  <div className="space-y-3">
                    <input
                      className="w-full rounded-md border p-2 text-sm"
                      placeholder={uiI18n.t("searchBookAnalysisTitlesOrSourceDocuments", {ns: "writingFormula"})}
                      value={form.bookAnalysisSearchKeyword}
                      onChange={(event) => onFormChange({ bookAnalysisSearchKeyword: event.target.value })}
                    />
                    <div className="grid max-h-[290px] gap-2 overflow-y-auto pr-1">
                      {bookAnalysesLoading && bookAnalyses.length === 0 ? (
                        <div className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">{uiI18n.t("searchingBookAnalyses", {ns: "writingFormula"})}</div>
                      ) : null}
                      {!bookAnalysesLoading && bookAnalyses.length === 0 ? (
                        <div className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">{uiI18n.t("noUsableBookAnalysesFoundCompleteAnAnalysisTo", {ns: "writingFormula"})}</div>
                      ) : null}
                      {bookAnalyses.map((analysis) => {
                        const selected = analysis.id === form.bookAnalysisId;
                        return (
                          <button
                            key={analysis.id}
                            type="button"
                            className={`rounded-xl border px-3 py-3 text-left transition ${
                              selected ? "border-slate-950 bg-slate-50" : "border-slate-200 bg-white hover:border-slate-400"
                            }`}
                            onClick={() => onFormChange({
                              bookAnalysisId: analysis.id,
                              bookAnalysisTitle: analysis.title,
                              extractName: form.extractName.trim() ? form.extractName : `${analysis.title}写法`,
                            })}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <div className="text-sm font-medium text-slate-950">{analysis.title}</div>
                                <div className="mt-1 text-xs leading-5 text-slate-500">{analysis.documentTitle}</div>
                              </div>
                              <Badge variant={selected ? "default" : "outline"}>
                                {selected ? uiI18n.t("selected", {ns: "writingFormula"}) : uiI18n.t("readyToGenerate", {ns: "writingFormula"})}
                              </Badge>
                            </div>
                            <div className="mt-2 text-xs leading-5 text-slate-500"><UiText namespace="writingFormula" messageKey="sourceVersionV" values={{documentVersionNumber: (analysis.documentVersionNumber), value2: (analysis.summary || uiI18n.t("generateAStyleFromThisBookAnalysis", {ns: "writingFormula"}))}} /></div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                <div className="sticky bottom-0 -mx-4 border-t bg-white/95 px-4 py-3 backdrop-blur">
                  <Button
                    className="w-full"
                    onClick={onSubmitExtractionTask}
                    disabled={materialSubmitDisabled}
                  >
                    {extractTaskSubmitting
                      ? form.materialSource === "book_analysis" ? uiI18n.t("generatingStatus_51d362", {ns: "writingFormula"}) : uiI18n.t("submittingTask", {ns: "writingFormula"})
                      : extractionTaskIsActive && form.materialSource !== "book_analysis"
                        ? uiI18n.t("backgroundTaskRunning", {ns: "writingFormula"})
                        : materialSubmitLabel}
                  </Button>
                </div>
              </div>

              <div className="space-y-4 rounded-lg border p-4">
                {form.materialSource === "book_analysis" ? (
                  <>
                    <div>
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("generateFromBookAnalysis", {ns: "writingFormula"})}</div>
                      <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("generateDirectlyFromTheStyleAndTechniqueSectionsOf", {ns: "writingFormula"})}</div>
                    </div>
                    <div className="rounded-xl border bg-slate-50/80 p-4 text-sm leading-6 text-slate-700">
                      {selectedBookAnalysis ? (
                        <>
                          <div className="font-medium text-slate-950">{selectedBookAnalysis.title}</div>
                          <div className="mt-1 text-xs text-slate-500"><UiText namespace="writingFormula" messageKey="sourceDocumentV" values={{documentTitle: (selectedBookAnalysis.documentTitle), documentVersionNumber: (selectedBookAnalysis.documentVersionNumber)}} /></div>
                          {selectedBookAnalysis.summary ? (
                            <div className="mt-3 text-xs leading-6 text-slate-600">{selectedBookAnalysis.summary}</div>
                          ) : null}
                        </>
                      ) : (
                        uiI18n.t("chooseABookAnalysisToGenerateAStyleFrom", {ns: "writingFormula"})
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("retentionStrategy", {ns: "writingFormula"})}</div>
                      <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("chooseHowMuchOfTheSourceSDistinctiveStyle", {ns: "writingFormula"})}</div>
                    </div>
                    <div className="grid gap-3">
                      {EXTRACTION_PRESET_OPTIONS.map((preset) => {
                        const active = preset.key === selectedPresetKey;
                        return (
                          <button
                            key={preset.key}
                            type="button"
                            className={`rounded-2xl border px-4 py-4 text-left transition ${
                              active
                                ? "border-slate-950 bg-slate-950 text-white shadow-lg"
                                : "border-slate-200 bg-white hover:border-slate-400"
                            }`}
                            onClick={() => onPresetChange(preset.key)}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="text-base font-semibold">{preset.label}</div>
                              {active ? <Badge variant="secondary" className="bg-white/10 text-white">{uiI18n.t("selectedStrategy", {ns: "writingFormula"})}</Badge> : null}
                            </div>
                            <div className={`mt-2 text-sm leading-6 ${active ? "text-slate-200" : "text-slate-600"}`}>
                              {preset.summary}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    <div className="rounded-xl border bg-amber-50/80 p-3 text-xs leading-6 text-amber-900"><UiText namespace="writingFormula" messageKey="submitABackgroundTaskUsingTheStyleIsSaved" values={{label: (selectedPreset.label)}} /></div>
                    {activeExtractionTask ? (
                      <div className="rounded-xl border bg-slate-50/80 p-4 text-sm text-slate-700">
                        <div className="flex items-center justify-between gap-3">
                          <div className="font-medium text-slate-900">{uiI18n.t("backgroundTask", {ns: "writingFormula"})}</div>
                          <Badge variant={extractionTaskIsActive ? "secondary" : "outline"}>
                            {formatTaskStatus(activeExtractionTask)}
                          </Badge>
                        </div>
                        <div className="mt-3 space-y-2 text-xs leading-5 text-slate-600">
                          <div><UiText namespace="writingFormula" messageKey="task" values={{title: (activeExtractionTask.title)}} /></div>
                          <TaskRecordActions kind="style_extraction" id={activeExtractionTask.id} status={activeExtractionTask.status} title={activeExtractionTask.title} allowStop allowDelete={false} />
                          <div><UiText namespace="writingFormula" messageKey="stage" values={{value1: (activeExtractionTask.currentStage ?? uiI18n.t("waitingToStart", {ns: "writingFormula"}))}} /></div>
                          <div><UiText namespace="writingFormula" messageKey="progress" values={{value1: (Math.round(activeExtractionTask.progress * 100))}} /></div>
                          {activeExtractionTask.failureSummary ? (
                            <div className="text-rose-600"><UiText namespace="writingFormula" messageKey="error" values={{failureSummary: (activeExtractionTask.failureSummary)}} /></div>
                          ) : null}
                        </div>
                        {onOpenTaskCenter ? (
                          <Button
                            type="button"
                            variant="outline"
                            className="mt-4 w-full"
                            onClick={() => onOpenTaskCenter(activeExtractionTask)}
                          >{uiI18n.t("viewRunRecord", {ns: "writingFormula"})}</Button>
                        ) : null}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed p-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("extractionRetentionAndSavingRunInTheBackgroundYou", {ns: "writingFormula"})}</div>
                    )}
                  </>
                )}
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
