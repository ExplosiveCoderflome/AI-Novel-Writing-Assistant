import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, formatNumber } from "@/i18n";
import type { ReactNode } from "react";
import type { Chapter, ChapterEditorDiagnosticCard, ChapterEditorWorkspaceResponse } from "@ai-novel/shared/types/novel";
import { Lock, LockOpen, PanelLeftClose } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChapterEditorDiagnosticList } from "./diagnostics";

interface ChapterEditorSidebarProps {
  chapter: Chapter;
  workspace: ChapterEditorWorkspaceResponse | null;
  workspaceStatus: "loading" | "ready" | "error";
  wordCount: number;
  saveStatusLabel: string;
  provenanceLabel?: string | null;
  isLocked?: boolean;
  isTogglingLock?: boolean;
  isDirty: boolean;
  isSaving: boolean;
  selectedDiagnosticId: string | null;
  onBack?: () => void;
  backLabel?: string;
  onToggleLock?: () => void;
  onOpenChapterVersions?: () => void;
  onOpenVersionHistory?: () => void;
  onRefreshWorkspace?: () => void;
  isRefreshingWorkspace?: boolean;
  onSave: () => void;
  onFocusDiagnostic: (card: ChapterEditorDiagnosticCard) => void;
  onRunDiagnostic: (card: ChapterEditorDiagnosticCard) => void;
  onResolveDiagnostic: (card: ChapterEditorDiagnosticCard) => void;
  isResolvingDiagnostic?: boolean;
  diagnosticsDisabled?: boolean;
  onCollapse?: () => void;
  qualityNotice?: ReactNode;
}

function MetaChip({ label, highlight = false }: { label: string; highlight?: boolean }) {
  useUiTranslation("chapterEditor");
  return (
    <span className={highlight ? "rounded-full bg-primary/10 px-2 py-1 text-xs font-medium text-primary" : "rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground"}>
      {label}
    </span>
  );
}

export default function ChapterEditorSidebar(props: ChapterEditorSidebarProps) {
  const { t } = useUiTranslation(["chapterEditor", "directorNext"]);
  const { chapter, workspace } = props;
  const macro = workspace?.macroContext;
  const loading = props.workspaceStatus === "loading";
  return (
    <div className="flex h-full min-h-0 flex-col gap-5 overflow-y-auto px-3 py-2">
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          {props.onBack ? <Button size="sm" variant="outline" onClick={props.onBack}>{props.backLabel ?? uiI18n.t("backToChapterProduction", {ns: "chapterEditor"})}</Button> : <span />}
          {props.onCollapse ? (
            <Button size="icon" variant="ghost" className="h-8 w-8" title={uiI18n.t("collapseLeftSidebar", {ns: "chapterEditor"})} onClick={props.onCollapse}>
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
        <h2 className="text-lg font-semibold leading-7"><UiText namespace="chapterEditor" messageKey="chapter" values={{order: (chapter.order), value2: (chapter.title?.trim() || uiI18n.t("untitledChapter", {ns: "chapterEditor"}))}} /></h2>
        <div className="flex flex-wrap gap-2">
          <MetaChip label={t("characters3", { value1: formatNumber(props.wordCount) })} />
          <MetaChip label={props.saveStatusLabel} />
          {props.provenanceLabel ? <MetaChip label={props.provenanceLabel} highlight={props.isLocked} /> : null}
          <MetaChip label={loading ? uiI18n.t("aiIsAnalyzing", {ns: "chapterEditor"}) : t("pendingIssueCount", { count: workspace?.diagnosticCards.length ?? 0 })} />
        </div>
        {props.isLocked ? (
          <p role="status" className="text-xs leading-5 text-muted-foreground">
            {t("proseThisChapterIsFinalizedAndLockedAutomaticWritinga49830", { ns: "directorNext" })}
          </p>
        ) : null}
        <div className="grid gap-2">
          <Button size="sm" onClick={props.onSave} disabled={props.isLocked || !props.isDirty || props.isSaving} title={props.isLocked ? t("proseUnlockThisFinalizedChapterBeforeEditing", { ns: "directorNext" }) : uiI18n.t("saveManuscriptCtrlCmdS", {ns: "chapterEditor"})} aria-keyshortcuts="Control+S Meta+S">
            {props.isSaving ? uiI18n.t("savingEllipsis", {ns: "chapterEditor"}) : uiI18n.t("saveCtrlCmdS", {ns: "chapterEditor"})}
          </Button>
          {props.onToggleLock ? (
            <Button
              size="sm"
              variant={props.isLocked ? "outline" : "ghost"}
              disabled={props.isTogglingLock || props.isDirty || props.diagnosticsDisabled}
              title={props.isDirty ? t("resolveDraftBeforeLockChange") : undefined}
              onClick={props.onToggleLock}
            >
              {props.isLocked ? <LockOpen aria-hidden="true" className="mr-1.5 size-3.5" /> : <Lock aria-hidden="true" className="mr-1.5 size-3.5" />}
              {props.isTogglingLock ? t("updatingLock") : props.isLocked ? t("proseUnlock", { ns: "directorNext" }) : t("proseFinalizeAndLock", { ns: "directorNext" })}
            </Button>
          ) : null}
          {props.onOpenChapterVersions ? <Button size="sm" variant="outline" onClick={props.onOpenChapterVersions}>{uiI18n.t("viewChapterVersions", {ns: "chapterEditor"})}</Button>
            : props.onOpenVersionHistory ? <Button size="sm" variant="outline" onClick={props.onOpenVersionHistory}>{uiI18n.t("versions", {ns: "chapterEditor"})}</Button> : null}
          {props.onRefreshWorkspace ? <Button size="sm" variant="ghost" onClick={props.onRefreshWorkspace} disabled={props.isRefreshingWorkspace || props.diagnosticsDisabled}>
            {props.isRefreshingWorkspace ? uiI18n.t("analyzing", {ns: "chapterEditor"}) : uiI18n.t("analyzeChapterAgain", {ns: "chapterEditor"})}
          </Button> : null}
        </div>
      </section>
      {props.qualityNotice}
      <details className="border-t border-border/50 pt-5">
        <summary className="cursor-pointer text-sm font-medium">
          {uiI18n.t("chapterGoalsAndContext", {ns: "chapterEditor"})}{loading ? <span className="ml-2 text-xs font-normal text-muted-foreground">{uiI18n.t("analyzing2", {ns: "chapterEditor"})}</span> : null}
        </summary>
        <div className="mt-3 space-y-3">
          <p className="text-sm leading-6 text-muted-foreground">{macro?.chapterMission || (loading ? uiI18n.t("aiIsOrganizingTheChapterGoalsYouCanKeep", {ns: "chapterEditor"}) : uiI18n.t("selectAPassageInThisChapterToRevise", {ns: "chapterEditor"}))}</p>
          <div className="space-y-3 text-sm leading-6 text-muted-foreground">
            {macro ? <>
              <div><div className="font-medium text-foreground">{uiI18n.t("positionInVolume", {ns: "chapterEditor"})}</div>{macro.volumeTitle} · {macro.volumePositionLabel} · {macro.volumePhaseLabel}</div>
              <div><div className="font-medium text-foreground">{uiI18n.t("pacingSuggestions", {ns: "chapterEditor"})}</div>{macro.paceDirective}</div>
              <div><div className="font-medium text-foreground">{uiI18n.t("continuity", {ns: "chapterEditor"})}</div><p><UiText namespace="chapterEditor" messageKey="previousChapter" values={{previousChapterBridge: (macro.previousChapterBridge)}} /></p><p><UiText namespace="chapterEditor" messageKey="nextChapter" values={{nextChapterBridge: (macro.nextChapterBridge)}} /></p></div>
            </> : <p>{loading ? uiI18n.t("analyzingChapterContext", {ns: "chapterEditor"}) : uiI18n.t("chapterContextIsUnavailableYouCanContinueEditingManually", {ns: "chapterEditor"})}</p>}
            {workspace?.chapterMeta.styleSummary ? <p><UiText namespace="chapterEditor" messageKey="writingStyle" values={{styleSummary: (workspace.chapterMeta.styleSummary)}} /></p> : null}
          </div>
        </div>
      </details>
      <ChapterEditorDiagnosticList workspace={workspace} status={props.workspaceStatus} selectedId={props.selectedDiagnosticId}
        disabled={props.diagnosticsDisabled ?? false} isDirty={props.isDirty} isResolving={props.isResolvingDiagnostic ?? false}
        onFocus={props.onFocusDiagnostic} onRun={props.onRunDiagnostic} onResolve={props.onResolveDiagnostic} />
    </div>
  );
}
