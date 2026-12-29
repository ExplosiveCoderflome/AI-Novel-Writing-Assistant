import { i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { useEffect, useMemo, useRef, useState } from "react";
import { ListChecks, Plus, RefreshCw } from "lucide-react";
import {
  WorkspaceHeader,
  WorkspaceNextAction,
  WorkspaceStateNotice,
} from "@/components/workspace";
import { Button } from "@/components/ui/button";
import ReferenceNovelStartDialog from "@/pages/novels/components/ReferenceNovelStartDialog";
import BookAnalysisBudgetAdjustDialog from "./components/BookAnalysisBudgetAdjustDialog";
import BookAnalysisChapterMicroPanel from "./components/BookAnalysisChapterMicroPanel";
import BookAnalysisCharacterPanel from "./components/BookAnalysisCharacterPanel";
import BookAnalysisCreateDialog from "./components/BookAnalysisCreateDialog";
import BookAnalysisDiagnosisTipBanner from "./components/BookAnalysisDiagnosisTipBanner";
import BookAnalysisDetailPanel from "./components/BookAnalysisDetailPanel";
import BookAnalysisSidebar from "./components/BookAnalysisSidebar";
import BookAnalysisWorkbenchViewTabs from "./components/BookAnalysisWorkbenchViewTabs";
import BookAnalysisWorkspaceToolbar from "./components/BookAnalysisWorkspaceToolbar";
import { useBookAnalysisActiveView } from "./hooks/useBookAnalysisActiveView";
import { useBookAnalysisChapterReader } from "./hooks/useBookAnalysisChapterReader";
import { useBookAnalysisDualPanePreference } from "./hooks/useBookAnalysisDualPanePreference";
import { useBookAnalysisWorkspace } from "./hooks/useBookAnalysisWorkspace";
import { resolveBookAnalysisNextAction } from "./bookAnalysisWorkspaceViewModel";

export default function BookAnalysisPage() {
  useUiTranslation("bookAnalysis");
  const workspace = useBookAnalysisWorkspace();
  const dualPanePreference = useBookAnalysisDualPanePreference();
  const chapterReader = useBookAnalysisChapterReader();
  const { activeView, setActiveView } = useBookAnalysisActiveView();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [budgetDialogMode, setBudgetDialogMode] = useState<"adjust" | "resume" | null>(null);
  const [referenceCreateOpen, setReferenceCreateOpen] = useState(false);
  const pendingResultFocusIdRef = useRef("");

  const { generatedCharacterCount, candidateCharacterCount } = useMemo(() => {
    let generated = 0;
    let candidate = 0;
    for (const character of workspace.characters) {
      if (character.status === "generated") {
        generated += 1;
      } else {
        candidate += 1;
      }
    }
    return { generatedCharacterCount: generated, candidateCharacterCount: candidate };
  }, [workspace.characters]);

  const handleCreate = async () => {
    try {
      await workspace.createAnalysis();
      setCreateDialogOpen(false);
    } catch {
      // 保持弹窗打开，用户可在错误提示后重试
    }
  };

  const handleCreateDiagnosis = async () => {
    try {
      await workspace.createDiagnosisAnalysis();
      setCreateDialogOpen(false);
    } catch {
      // 保持弹窗打开
    }
  };

  const handleBudgetSubmit = async (nextBudgetTokens: number | null) => {
    if (budgetDialogMode === "resume") {
      if (typeof nextBudgetTokens !== "number" || !Number.isFinite(nextBudgetTokens)) {
        return;
      }
      await workspace.resumeWithBudget(nextBudgetTokens);
      return;
    }
    await workspace.updateBudget(nextBudgetTokens);
  };

  const characterPanelNode = workspace.selectedAnalysis ? (
    <BookAnalysisCharacterPanel
      analysisId={workspace.selectedAnalysis.id}
      characters={workspace.characters}
      disabled={workspace.selectedAnalysis.status === "archived"}
      isLoading={workspace.pending.loadCharacters}
      pending={{
        generate: workspace.pending.generateCharacters,
        identify: workspace.pending.identifyCharacters,
        generateProfile: workspace.pending.generateCharacterProfile,
        generateAll: workspace.pending.generateAllCandidates,
        generatingIds: workspace.pending.generatingCharacterIds,
        create: workspace.pending.createCharacter,
        update: workspace.pending.updateCharacter,
        delete: workspace.pending.deleteCharacter,
      }}
      onIdentify={workspace.identifyCharacters}
      onGenerateProfile={workspace.generateCharacterProfile}
      onGenerateAll={workspace.generateAllCandidates}
      batchSummary={workspace.characterBatchSummary}
      onDismissBatchSummary={workspace.dismissCharacterBatchSummary}
      onCreate={workspace.createCharacter}
      onUpdate={workspace.updateCharacter}
      onDelete={workspace.deleteCharacter}
    />
  ) : null;

  const sectionsViewDualPaneAvailable = activeView === "sections" && dualPanePreference.dualPaneAvailable;
  const nextAction = useMemo(
    () => resolveBookAnalysisNextAction({
      analysis: workspace.selectedAnalysis,
      analysesCount: workspace.analyses.length,
    }, (key, params) => localizeMessage({ key: `bookAnalysis:display.${key}`, params }) || undefined),
    [workspace.analyses.length, workspace.selectedAnalysis, uiI18n.resolvedLanguage],
  );

  const scrollToResults = () => {
    window.requestAnimationFrame(() => {
      document.getElementById("book-analysis-results")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const focusResults = () => {
    if (workspace.selectedAnalysis?.id) {
      pendingResultFocusIdRef.current = workspace.selectedAnalysis.id;
    }
    setActiveView("sections");
    if (activeView === "sections") {
      pendingResultFocusIdRef.current = "";
      scrollToResults();
    }
  };

  useEffect(() => {
    const pendingAnalysisId = pendingResultFocusIdRef.current;
    if (
      !pendingAnalysisId
      || activeView !== "sections"
      || workspace.selectedAnalysis?.id !== pendingAnalysisId
    ) {
      return;
    }
    pendingResultFocusIdRef.current = "";
    scrollToResults();
  }, [activeView, workspace.selectedAnalysis?.id]);

  const handlePrimaryAction = () => {
    if (nextAction.action === "create") {
      setCreateDialogOpen(true);
      return;
    }
    if (nextAction.action === "view_results") {
      focusResults();
      return;
    }
    if (nextAction.action === "resume_recovery" && workspace.selectedAnalysis) {
      workspace.resumePendingAnalysis(workspace.selectedAnalysis.id);
      return;
    }
    if (nextAction.action === "resume_budget") {
      setBudgetDialogMode("resume");
      return;
    }
    if (nextAction.action === "rebuild" && workspace.selectedAnalysis) {
      workspace.rebuildAnalysis(workspace.selectedAnalysis.id);
      return;
    }
    if (nextAction.action === "copy") {
      void workspace.copySelectedAnalysis();
    }
  };

  return (
    <div className="space-y-6 pb-10">
      {workspace.selectedAnalysis ? (
        <>
          <BookAnalysisBudgetAdjustDialog
            open={budgetDialogMode !== null}
            mode={budgetDialogMode ?? "adjust"}
            analysis={workspace.selectedAnalysis}
            pending={budgetDialogMode === "resume" ? workspace.pending.resumeWithBudget : workspace.pending.updateBudget}
            onOpenChange={(open) => setBudgetDialogMode(open ? (budgetDialogMode ?? "adjust") : null)}
            onSubmit={handleBudgetSubmit}
          />
          <ReferenceNovelStartDialog
            open={referenceCreateOpen}
            fixedAnalysis={workspace.selectedAnalysis}
            onOpenChange={setReferenceCreateOpen}
          />
        </>
      ) : null}
      {!workspace.selectedAnalysisId ? (
        <WorkspaceHeader
          className="rounded-2xl border-b-0 bg-muted/25 px-5 py-5 sm:px-6"
          title={uiI18n.t("bookAnalysisTitle", {ns: "bookAnalysis"})}
          description={uiI18n.t("bookAnalysisDescription", {ns: "bookAnalysis"})}
          actions={(
            <Button type="button" variant="outline" onClick={() => setCreateDialogOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {uiI18n.t("newBookAnalysis", {ns: "bookAnalysis"})}</Button>
          )}
        />
      ) : null}

      {workspace.selectedAnalysisId && workspace.queryState.detailLoading ? (
        <WorkspaceStateNotice
          loading
          tone="info"
          title={uiI18n.t("loadingAnalysisResult", {ns: "bookAnalysis"})}
          description={uiI18n.t("loadingResultDescription", {ns: "bookAnalysis"})}
        />
      ) : workspace.selectedAnalysisId && workspace.queryState.detailError ? (
        <WorkspaceStateNotice
          tone="danger"
          title={uiI18n.t("cannotReadAnalysisResult", {ns: "bookAnalysis"})}
          description={uiI18n.t("detailErrorNotice", {ns: "bookAnalysis", detailError: uiTextValue((workspace.queryState.detailError), "template")})}
          action={(
            <Button type="button" size="sm" variant="outline" onClick={workspace.retryDetail}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {uiI18n.t("retryDetails", {ns: "bookAnalysis"})}</Button>
          )}
        />
      ) : !workspace.selectedAnalysisId && workspace.queryState.analysesLoading ? (
        <WorkspaceStateNotice
          loading
          tone="info"
          title={uiI18n.t("loadingAnalysisList", {ns: "bookAnalysis"})}
          description={uiI18n.t("loadingListDescription", {ns: "bookAnalysis"})}
        />
      ) : !workspace.selectedAnalysisId && workspace.queryState.analysesError ? (
        <WorkspaceStateNotice
          tone="danger"
          title={uiI18n.t("cannotReadAnalysisList", {ns: "bookAnalysis"})}
          description={uiI18n.t("analysesErrorNotice", {ns: "bookAnalysis", analysesError: uiTextValue((workspace.queryState.analysesError), "template")})}
          action={(
            <Button type="button" size="sm" variant="outline" onClick={workspace.retryAnalyses}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {uiI18n.t("reload", {ns: "bookAnalysis"})}</Button>
          )}
        />
      ) : nextAction.tone !== "success" ? (
        <WorkspaceNextAction
          className="rounded-xl border-transparent px-4 py-3.5"
          tone={nextAction.tone}
          icon={nextAction.action === "view_results" ? ListChecks : undefined}
          title={nextAction.title}
          description={nextAction.description}
          action={nextAction.action && nextAction.action !== "select" && nextAction.actionLabel ? (
            <Button
              type="button"
              size="sm"
              onClick={handlePrimaryAction}
              disabled={workspace.pending.rebuild || workspace.pending.resume || workspace.pending.copy || workspace.pending.resumeWithBudget}
            >
              {nextAction.actionLabel}
            </Button>
          ) : null}
        />
      ) : null}
      <WorkspaceColumns layoutId="book-analysis" className="grid gap-6 xl:workspace-split" gap={24} minCenter={560}
        left={{ label: uiI18n.t("display.resizeList", {ns: "bookAnalysis"}), initial: "252px", min: 160 }}>
        <div className="order-2 min-w-0 xl:order-1 xl:sticky xl:top-4 xl:self-start">
          <BookAnalysisSidebar
            analysisMode={workspace.analysisMode}
            keyword={workspace.keyword}
            status={workspace.status}
            analyses={workspace.analyses}
            selectedAnalysisId={workspace.selectedAnalysisId}
            loading={workspace.queryState.analysesLoading}
            errorMessage={workspace.queryState.analysesError}
            onKeywordChange={workspace.setKeyword}
            onStatusChange={workspace.setStatus}
            onOpenAnalysis={(analysisId) => {
              pendingResultFocusIdRef.current = analysisId;
              setActiveView("sections");
            }}
            onOpenCreateDialog={() => setCreateDialogOpen(true)}
            onRetry={workspace.retryAnalyses}
          />
        </div>

        <div className="order-1 min-w-0 space-y-5 xl:order-2">
          {workspace.analysisMode === "diagnosis" && workspace.selectedAnalysis ? (
            <BookAnalysisDiagnosisTipBanner documentTitle={workspace.selectedAnalysis.documentTitle} />
          ) : null}
          {workspace.selectedAnalysis ? (
            <>
              <BookAnalysisWorkspaceToolbar
                selectedAnalysis={workspace.selectedAnalysis}
                selectedNovelId={workspace.selectedNovelId}
                dualPaneAvailable={sectionsViewDualPaneAvailable}
                isDualPane={dualPanePreference.dualPaneEnabled}
                pending={{
                  copy: workspace.pending.copy,
                  rebuild: workspace.pending.rebuild,
                  resume: workspace.pending.resume,
                  archive: workspace.pending.archive,
                  publish: workspace.pending.publish,
                  createStyleProfile: workspace.pending.createStyleProfile,
                  updateBudget: workspace.pending.updateBudget,
                  resumeWithBudget: workspace.pending.resumeWithBudget,
                }}
                onCopy={() => void workspace.copySelectedAnalysis()}
                onRebuild={workspace.rebuildAnalysis}
                onResume={workspace.resumePendingAnalysis}
                onArchive={workspace.archiveAnalysis}
                onPublish={() => void workspace.publishSelectedAnalysis()}
                onCreateStyleProfile={() => void workspace.createStyleProfileFromAnalysis()}
                onCreateFromReference={() => setReferenceCreateOpen(true)}
                onDownload={(format) => void workspace.downloadSelectedAnalysis(format)}
                onDualPaneChange={dualPanePreference.setDualPaneEnabled}
                onOpenBudgetAdjust={() => setBudgetDialogMode("adjust")}
                onOpenBudgetResume={() => setBudgetDialogMode("resume")}
              />
              <BookAnalysisWorkbenchViewTabs
                activeView={activeView}
                onActiveViewChange={setActiveView}
                generatedCharacterCount={generatedCharacterCount}
                candidateCharacterCount={candidateCharacterCount}
              />
              {activeView === "sections" ? (
                <div id="book-analysis-results" className="scroll-mt-4">
                  <BookAnalysisDetailPanel
                    analysisMode={workspace.analysisMode}
                    selectedAnalysis={workspace.selectedAnalysis}
                    novelOptions={workspace.novelOptions}
                    documentChapters={workspace.documentChapters}
                    documentChaptersSplitResult={workspace.documentChaptersSplitResult}
                    sourceVersionContent={workspace.sourceVersionContent}
                    sourceLoading={workspace.queryState.sourceLoading}
                    sourceError={workspace.queryState.sourceError}
                    chaptersLoading={workspace.queryState.chaptersLoading}
                    chaptersError={workspace.queryState.chaptersError}
                    selectedNovelId={workspace.selectedNovelId}
                    publishFeedback={workspace.publishFeedback}
                    styleProfileFeedback={workspace.styleProfileFeedback}
                    lastPublishResult={workspace.lastPublishResult}
                    aggregatedEvidence={workspace.aggregatedEvidence}
                    optimizingSectionKey={workspace.optimizingSectionKey}
                    isDualPane={dualPanePreference.dualPaneEnabled}
                    currentChapterIndex={chapterReader.currentChapterIndex}
                    chapterHighlightRange={chapterReader.highlightRange}
                    chapterReaderRef={chapterReader.readerRef}
                    rightColumnExtra={dualPanePreference.dualPaneEnabled ? characterPanelNode : null}
                    pending={{
                      regenerate: workspace.pending.regenerate,
                      optimizePreview: workspace.pending.optimizePreview,
                      saveSection: workspace.pending.saveSection,
                      publish: workspace.pending.publish,
                    }}
                    onActiveChapterChange={chapterReader.setCurrentChapterIndex}
                    onSelectChapter={chapterReader.scrollToChapter}
                    onEvidenceJump={chapterReader.scrollToEvidence}
                    onRetrySource={workspace.retrySource}
                    onRetryChapters={workspace.retryChapters}
                    onSelectedNovelChange={workspace.setSelectedNovelId}
                    onPublish={() => void workspace.publishSelectedAnalysis()}
                    onRegenerateSection={(section) => workspace.regenerateSection(section.sectionKey)}
                    onOptimizeSection={(section) => void workspace.optimizeSectionPreview(section)}
                    onApplyOptimizePreview={workspace.applySectionOptimizePreview}
                    onCancelOptimizePreview={workspace.clearSectionOptimizePreview}
                    onSaveSection={workspace.saveSection}
                    onDraftChange={workspace.updateSectionDraft}
                    getSectionDraft={workspace.getSectionDraft}
                  />
                </div>
              ) : activeView === "chapters" ? (
                <BookAnalysisChapterMicroPanel
                  analysisId={workspace.selectedAnalysis.id}
                  chapters={workspace.documentChapters}
                  disabled={workspace.selectedAnalysis.status === "archived"}
                />
              ) : (
                characterPanelNode
              )}
            </>
          ) : (
            <WorkspaceStateNotice
              tone="neutral"
              title={workspace.analyses.length > 0 ? uiI18n.t("selectAnalysis", {ns: "bookAnalysis"}) : uiI18n.t("noAnalysisResults", {ns: "bookAnalysis"})}
              description={workspace.analyses.length > 0
                ? uiI18n.t("selectAnalysisHint", {ns: "bookAnalysis"})
                : uiI18n.t("newAnalysisHint", {ns: "bookAnalysis"})}
              action={workspace.analyses.length === 0 ? (
                <Button type="button" size="sm" onClick={() => setCreateDialogOpen(true)}>{uiI18n.t("newBookAnalysis", {ns: "bookAnalysis"})}</Button>
              ) : null}
            />
          )}
        </div>
      </WorkspaceColumns>

      <BookAnalysisCreateDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        analysisMode={workspace.analysisMode}
        selectedDocumentId={workspace.selectedDocumentId}
        selectedVersionId={workspace.selectedVersionId}
        selectedDiagnosisNovelId={workspace.selectedDiagnosisNovelId}
        userFocusInstruction={workspace.userFocusInstruction}
        selectedSourceRange={workspace.selectedSourceRange}
        budgetTokens={workspace.budgetTokens}
        analysisPreset={workspace.analysisPreset}
        llmConfig={workspace.llmConfig}
        documentOptions={workspace.documentOptions}
        versionOptions={workspace.versionOptions}
        sourceDocument={workspace.sourceDocument}
        sourceChapters={workspace.sourceChapters}
        sourceChaptersSplitResult={workspace.sourceChaptersSplitResult}
        sourceChaptersRequested={workspace.sourceChaptersRequested}
        sourceChaptersLoading={workspace.sourceChaptersLoading}
        sourceChaptersError={workspace.sourceChaptersError}
        novelOptions={workspace.novelOptions}
        createPending={workspace.pending.create}
        createDiagnosisPending={workspace.pending.createDiagnosis}
        onModeChange={workspace.setAnalysisMode}
        onSelectDocument={workspace.selectDocument}
        onSelectVersion={workspace.selectVersion}
        onSelectDiagnosisNovel={workspace.setSelectedDiagnosisNovelId}
        onUserFocusInstructionChange={workspace.setUserFocusInstruction}
        onSourceRangeChange={workspace.setSelectedSourceRange}
        onBudgetTokensChange={workspace.setBudgetTokens}
        onRequestSourceChapters={workspace.requestSourceChapters}
        onAnalysisPresetChange={workspace.setAnalysisPreset}
        onLlmConfigChange={workspace.setLlmConfig}
        onCreate={handleCreate}
        onCreateDiagnosis={handleCreateDiagnosis}
      />
    </div>
  );
}
