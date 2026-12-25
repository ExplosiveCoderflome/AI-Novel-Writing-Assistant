import type { ReactNode } from "react";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, localizeMessage } from "@/i18n";
import type { ChapterQualityDebtDetails } from "@ai-novel/shared/types/chapterQualityLoop";
import { Button } from "@/components/ui/button";
import { AlertTriangle, ArrowLeft, Check, History, Loader2, Lock, LockOpen } from "lucide-react";
import type { ChapterEditorLayoutMode } from "./useChapterEditorLayout";

function formatQualityDebtSource(source: string | null): string {
  if (source === "repair_recheck") return uiI18n.t("presentation.reviewAfterAutomaticRepair", { ns: "chapterEditor" });
  if (source === "pipeline_review") return uiI18n.t("presentation.automaticAiReview", { ns: "chapterEditor" });
  if (source === "manual_review") return uiI18n.t("presentation.manualReview", { ns: "chapterEditor" });
  return uiI18n.t("presentation.historicalQualityRecord", { ns: "chapterEditor" });
}

function formatQualityDebtAttempts(details: ChapterQualityDebtDetails): string {
  if (details.repairAttemptsUsed === null) {
    return uiI18n.t("presentation.automaticRepairAttemptsWereNotRecordedInThisHistory", { ns: "chapterEditor" });
  }
  if (details.repairAttemptsAllowed === 0) {
    return uiI18n.t("presentation.repairAttemptsDisabled", { ns: "chapterEditor", used: details.repairAttemptsUsed });
  }
  return uiI18n.t("presentation.repairAttempts", {
    ns: "chapterEditor",
    used: details.repairAttemptsUsed,
    allowed: details.repairAttemptsAllowed ?? uiI18n.t("unavailable"),
  });
}

interface ChapterQualityNoticeCardProps {
  details: ChapterQualityDebtDetails;
  isDirty: boolean;
  isSaving: boolean;
  isReviewing: boolean;
  onReviewAgain: () => void;
}

export function ChapterQualityNoticeCard(props: ChapterQualityNoticeCardProps) {
  const { details, isDirty, isSaving, isReviewing, onReviewAgain } = props;
  return (
    <section aria-label={uiI18n.t("chapterQualityNotices", { ns: "chapterEditor" })} className="space-y-3 rounded-xl bg-amber-50 px-3 py-3 text-sm text-amber-950">
      <div className="flex items-center gap-2 font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
        {uiI18n.t("theManuscriptRemainsUsable", { ns: "chapterEditor" })}
      </div>
      <details className="text-xs leading-5 text-amber-900/80">
        <summary className="cursor-pointer font-medium">{uiI18n.t("qualityNeedsAttentionViewDetails", { ns: "chapterEditor" })}</summary>
        <div className="mt-2 space-y-1">
          <p>{localizeMessage(details.reasonUiMessage, details.reason) || uiI18n.t("aiReviewFoundLocalIssues", { ns: "chapterEditor" })}</p>
          <p><UiText namespace="chapterEditor" messageKey="sourceLabel" values={{ value1: formatQualityDebtSource(details.source) }} /></p>
          <p><UiText namespace="chapterEditor" messageKey="automaticRepair" values={{ value1: formatQualityDebtAttempts(details) }} /></p>
        </div>
      </details>
      {isDirty ? <p className="text-xs font-medium">{uiI18n.t("saveTheManuscriptBeforeAskingAiToReviewIt", { ns: "chapterEditor" })}</p> : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="w-full border-amber-300 bg-white/70 hover:bg-white"
        disabled={isDirty || isSaving || isReviewing}
        onClick={onReviewAgain}
      >
        {isReviewing ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {uiI18n.t("reviewAgainToConfirm", { ns: "chapterEditor" })}
      </Button>
    </section>
  );
}

interface ChapterEditorTopBarProps {
  headerExtra?: ReactNode;
  backLabel?: string;
  onBack?: () => void;
  chapterOrder: number;
  chapterTitle?: string | null;
  wordCount: number;
  headerSaveLabel: string;
  chapterProvenanceText?: string | null;
  isChapterLocked: boolean;
  isTogglingLock: boolean;
  isDirty: boolean;
  isSaving: boolean;
  hasQualityDebt: boolean;
  effectiveLayout: ChapterEditorLayoutMode;
  diagnosticCount: number;
  onOpenQualityNotice: () => void;
  onSwitchToStandardLayout: () => void;
  onOpenVersionDrawer: () => void;
  onToggleLock: () => void;
  onSave: () => void;
}

export function ChapterEditorTopBar(props: ChapterEditorTopBarProps) {
  const { t } = useUiTranslation(["chapterEditor", "directorNext", "common"]);
  const {
    headerExtra,
    backLabel,
    onBack,
    chapterOrder,
    chapterTitle,
    wordCount,
    headerSaveLabel,
    chapterProvenanceText,
    isChapterLocked,
    isTogglingLock,
    isDirty,
    isSaving,
    hasQualityDebt,
    effectiveLayout,
    diagnosticCount,
    onOpenQualityNotice,
    onSwitchToStandardLayout,
    onOpenVersionDrawer,
    onToggleLock,
    onSave,
  } = props;

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-background px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        {headerExtra}
        {onBack ? (
          <Button size="sm" variant="ghost" className="h-8 shrink-0 gap-1.5 px-2.5 text-muted-foreground hover:text-foreground" onClick={onBack}>
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{backLabel ?? uiI18n.t("backToChapterProduction", { ns: "chapterEditor" })}</span>
          </Button>
        ) : null}
        <span className="h-4 w-px shrink-0 bg-border/70" aria-hidden="true" />
        <h2 className="truncate text-sm font-semibold text-foreground">
          <UiText namespace="chapterEditor" messageKey="chapter" values={{ order: chapterOrder, value2: chapterTitle?.trim() || uiI18n.t("untitledChapter", { ns: "chapterEditor" }) }} />
        </h2>
        <span className="hidden shrink-0 text-xs text-muted-foreground md:inline">
          <UiText namespace="chapterEditor" messageKey="characters" values={{ wordCount, headerSaveLabel }} />
        </span>
        {chapterProvenanceText ? (
          <span className={`hidden shrink-0 text-xs lg:inline ${isChapterLocked ? "font-medium text-primary" : "text-muted-foreground/80"}`}>
            · {chapterProvenanceText}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {hasQualityDebt ? (
          <Button size="sm" variant="ghost" className="h-8 px-2.5 text-xs text-amber-700 hover:text-amber-800" onClick={onOpenQualityNotice}>
            <AlertTriangle className="mr-1 size-3.5" aria-hidden="true" />
            {uiI18n.t("qualityNeedsAttention", { ns: "chapterEditor" })}
          </Button>
        ) : null}
        {effectiveLayout !== "standard" && diagnosticCount > 0 ? (
          <Button size="sm" variant="ghost" className="h-8 px-2.5 text-xs" onClick={onSwitchToStandardLayout}>
            <UiText namespace="chapterEditor" messageKey="issuesToAddressUseTheStandardLayoutToReview" values={{ length: diagnosticCount }} />
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground" onClick={onOpenVersionDrawer}>
          <History className="size-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">{uiI18n.t("viewChapterVersions", { ns: "chapterEditor" })}</span>
        </Button>
        <Button
          size="sm"
          variant={isChapterLocked ? "outline" : "ghost"}
          className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
          onClick={onToggleLock}
          disabled={isDirty || isTogglingLock || isSaving}
          title={isDirty ? t("saveBeforeLockChange") : undefined}
        >
          {isChapterLocked ? <LockOpen className="size-3.5" aria-hidden="true" /> : <Lock className="size-3.5" aria-hidden="true" />}
          <span className="hidden sm:inline">
            {isTogglingLock ? t("updatingLock") : isChapterLocked ? t("proseUnlock", { ns: "directorNext" }) : t("proseFinalizeAndLock", { ns: "directorNext" })}
          </span>
        </Button>
        {isChapterLocked ? (
          <span className="inline-flex h-8 items-center rounded-md bg-muted/60 px-2.5 text-xs text-muted-foreground">
            {t("locked")}
          </span>
        ) : isDirty || isSaving ? (
          <Button
            size="sm"
            className="h-8 px-3 text-xs"
            onClick={onSave}
            disabled={isSaving}
            title={uiI18n.t("saveManuscriptCtrlCmdS", { ns: "chapterEditor" })}
            aria-keyshortcuts="Control+S Meta+S"
          >
            {isSaving ? uiI18n.t("savingEllipsis", { ns: "chapterEditor" }) : uiI18n.t("saveCtrlCmdS", { ns: "chapterEditor" })}
          </Button>
        ) : (
          <span className="inline-flex h-8 items-center gap-1 px-2 text-xs text-muted-foreground" aria-live="polite">
            <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
            <span>{headerSaveLabel}</span>
          </span>
        )}
      </div>
    </header>
  );
}
