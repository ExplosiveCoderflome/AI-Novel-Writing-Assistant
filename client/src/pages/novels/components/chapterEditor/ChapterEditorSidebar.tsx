import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, formatNumber } from "@/i18n";
import type { ReactNode } from "react";
import type { Chapter, ChapterEditorDiagnosticCard, ChapterEditorWorkspaceResponse } from "@ai-novel/shared/types/novel";
import { Lock, LockOpen, PanelLeftClose, RefreshCw } from "lucide-react";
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
  showHeaderActions?: boolean;
}

export default function ChapterEditorSidebar(props: ChapterEditorSidebarProps) {
  const { t } = useUiTranslation(["chapterEditor", "directorNext"]);
  const { chapter, workspace } = props;
  const macro = workspace?.macroContext;
  const loading = props.workspaceStatus === "loading";
  const issueCount = workspace?.diagnosticCards.length ?? 0;
  const showHeaderActions = props.showHeaderActions ?? true;

  return (
    <div className="flex h-full min-h-0 flex-col bg-muted/10">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-xs font-medium text-foreground">
            {uiI18n.t("chapterInformation", { ns: "chapterEditor" })}
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground">
            {loading
              ? uiI18n.t("aiIsAnalyzing", { ns: "chapterEditor" })
              : t("pendingIssueCount", { count: issueCount })}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {props.onRefreshWorkspace ? (
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              title={props.isRefreshingWorkspace ? uiI18n.t("analyzing", { ns: "chapterEditor" }) : uiI18n.t("analyzeChapterAgain", { ns: "chapterEditor" })}
              disabled={props.isRefreshingWorkspace || props.diagnosticsDisabled}
              onClick={props.onRefreshWorkspace}
            >
              <RefreshCw className={`size-3.5 ${props.isRefreshingWorkspace ? "animate-spin" : ""}`} aria-hidden="true" />
            </Button>
          ) : null}
          {props.onCollapse ? (
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              title={uiI18n.t("collapseLeftSidebar", { ns: "chapterEditor" })}
              onClick={props.onCollapse}
            >
              <PanelLeftClose className="size-3.5" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3.5">
        {showHeaderActions ? (
          <section className="space-y-3 border-b border-border/50 pb-4">
            <h2 className="text-base font-semibold leading-6 text-foreground">
              <UiText
                namespace="chapterEditor"
                messageKey="chapter"
                values={{ order: chapter.order, value2: chapter.title?.trim() || uiI18n.t("untitledChapter", { ns: "chapterEditor" }) }}
              />
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <span>{t("characters3", { value1: formatNumber(props.wordCount) })}</span>
              {props.saveStatusLabel ? <span>· {props.saveStatusLabel}</span> : null}
              {props.provenanceLabel ? <span>· {props.provenanceLabel}</span> : null}
            </div>
            <div className="grid gap-1.5">
              <Button
                size="sm"
                onClick={props.onSave}
                disabled={props.isLocked || !props.isDirty || props.isSaving}
                title={props.isLocked ? t("proseUnlockThisFinalizedChapterBeforeEditing", { ns: "directorNext" }) : uiI18n.t("saveManuscriptCtrlCmdS", { ns: "chapterEditor" })}
                aria-keyshortcuts="Control+S Meta+S"
              >
                {props.isSaving ? uiI18n.t("savingEllipsis", { ns: "chapterEditor" }) : uiI18n.t("saveCtrlCmdS", { ns: "chapterEditor" })}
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
            </div>
          </section>
        ) : null}

        {props.isLocked ? (
          <p role="status" className="rounded-lg bg-muted/50 px-3 py-2 text-xs leading-5 text-muted-foreground">
            {t("proseThisChapterIsFinalizedAndLockedAutomaticWritinga49830", { ns: "directorNext" })}
          </p>
        ) : null}

        {props.qualityNotice}

        <details className="space-y-2">
          <summary className="cursor-pointer select-none text-xs font-medium text-foreground/90">
            {uiI18n.t("chapterGoalsAndContext", { ns: "chapterEditor" })}
            {loading ? (
              <span className="ml-2 font-normal text-muted-foreground">
                {uiI18n.t("analyzing2", { ns: "chapterEditor" })}
              </span>
            ) : null}
          </summary>
          <div className="space-y-2.5 pt-2 text-xs leading-5 text-muted-foreground">
            <p>
              {macro?.chapterMission || (loading
                ? uiI18n.t("aiIsOrganizingTheChapterGoalsYouCanKeep", { ns: "chapterEditor" })
                : uiI18n.t("selectAPassageInThisChapterToRevise", { ns: "chapterEditor" }))}
            </p>
            {macro ? (
              <div className="space-y-2">
                <div>
                  <div className="font-medium text-foreground/90">{uiI18n.t("positionInVolume", { ns: "chapterEditor" })}</div>
                  {macro.volumeTitle} · {macro.volumePositionLabel} · {macro.volumePhaseLabel}
                </div>
                <div>
                  <div className="font-medium text-foreground/90">{uiI18n.t("pacingSuggestions", { ns: "chapterEditor" })}</div>
                  {macro.paceDirective}
                </div>
                <div>
                  <div className="font-medium text-foreground/90">{uiI18n.t("continuity", { ns: "chapterEditor" })}</div>
                  <p><UiText namespace="chapterEditor" messageKey="previousChapter" values={{ previousChapterBridge: macro.previousChapterBridge }} /></p>
                  <p><UiText namespace="chapterEditor" messageKey="nextChapter" values={{ nextChapterBridge: macro.nextChapterBridge }} /></p>
                </div>
              </div>
            ) : (
              <p>
                {loading
                  ? uiI18n.t("analyzingChapterContext", { ns: "chapterEditor" })
                  : uiI18n.t("chapterContextIsUnavailableYouCanContinueEditingManually", { ns: "chapterEditor" })}
              </p>
            )}
            {workspace?.chapterMeta.styleSummary ? (
              <p><UiText namespace="chapterEditor" messageKey="writingStyle" values={{ styleSummary: workspace.chapterMeta.styleSummary }} /></p>
            ) : null}
          </div>
        </details>

        <ChapterEditorDiagnosticList
          workspace={workspace}
          status={props.workspaceStatus}
          selectedId={props.selectedDiagnosticId}
          disabled={props.diagnosticsDisabled ?? false}
          isDirty={props.isDirty}
          isResolving={props.isResolvingDiagnostic ?? false}
          onFocus={props.onFocusDiagnostic}
          onRun={props.onRunDiagnostic}
          onResolve={props.onResolveDiagnostic}
        />
      </div>
    </div>
  );
}
