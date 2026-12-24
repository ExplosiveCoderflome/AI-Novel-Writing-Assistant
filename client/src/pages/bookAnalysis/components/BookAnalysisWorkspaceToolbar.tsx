import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { BookAnalysisDetail } from "@ai-novel/shared/types/bookAnalysis";
import { Columns2, Pencil, WandSparkles } from "lucide-react";
import { Link } from "react-router-dom";
import OpenInCreativeHubButton from "@/components/creativeHub/OpenInCreativeHubButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatStatus, isBookAnalysisBudgetExceeded } from "../bookAnalysis.utils";
import { shouldResumeBookAnalysisSection } from "../bookAnalysisWorkspaceViewModel";

type ExportFormat = "markdown" | "json";

function formatTokenCount(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "0";
  }
  return formatNumber(Math.max(0, Math.round(value)));
}

interface ToolbarPendingState {
  copy: boolean;
  rebuild: boolean;
  resume: boolean;
  archive: boolean;
  publish: boolean;
  createStyleProfile: boolean;
  updateBudget: boolean;
  resumeWithBudget: boolean;
}

interface BookAnalysisWorkspaceToolbarProps {
  selectedAnalysis: BookAnalysisDetail;
  selectedNovelId: string;
  dualPaneAvailable: boolean;
  isDualPane: boolean;
  pending: ToolbarPendingState;
  onCopy: () => void;
  onRebuild: (analysisId: string, regenerateCompleted?: boolean) => void;
  onResume: (analysisId: string) => void;
  onArchive: (analysisId: string) => void;
  onPublish: () => void;
  onCreateStyleProfile: () => void;
  onCreateFromReference: () => void;
  onDownload: (format: ExportFormat) => void;
  onDualPaneChange: (enabled: boolean) => void;
  onOpenBudgetAdjust: () => void;
  onOpenBudgetResume: () => void;
}

export default function BookAnalysisWorkspaceToolbar(props: BookAnalysisWorkspaceToolbarProps) {
  useUiTranslation("bookAnalysis");
  const {
    selectedAnalysis,
    selectedNovelId,
    dualPaneAvailable,
    isDualPane,
    pending,
    onCopy,
    onRebuild,
    onResume,
    onArchive,
    onPublish,
    onCreateStyleProfile,
    onCreateFromReference,
    onDownload,
    onDualPaneChange,
    onOpenBudgetAdjust,
    onOpenBudgetResume,
  } = props;

  const budgetTokens = selectedAnalysis.budgetTokens ?? null;
  const usedTokens = selectedAnalysis.usedTokens ?? 0;
  const budgetExceeded = isBookAnalysisBudgetExceeded(selectedAnalysis.lastError);
  const manualRecoveryAvailable = Boolean(selectedAnalysis.pendingManualRecovery)
    && (selectedAnalysis.status === "queued" || selectedAnalysis.status === "running");
  const budgetResumeAvailable =
    budgetExceeded && (selectedAnalysis.status === "failed" || selectedAnalysis.status === "cancelled");
  const canAdjustBudget = selectedAnalysis.status !== "archived";
  const canRebuild = !pending.rebuild && !["queued", "running", "archived"].includes(selectedAnalysis.status);

  return (
    <div className="overflow-hidden rounded-2xl bg-muted/25">
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold tracking-normal text-foreground">{uiI18n.t("resultTools", {ns: "bookAnalysis"})}</h2>
            <Badge variant="secondary" className="border-0 bg-muted/70 font-normal">
              <span
                className={`mr-1.5 h-1.5 w-1.5 rounded-full ${
                  manualRecoveryAvailable
                    ? "bg-warning"
                    : selectedAnalysis.status === "succeeded"
                      ? "bg-success"
                      : "bg-muted-foreground/50"
                }`}
              />
              {manualRecoveryAvailable
                ? uiI18n.t("statusPendingRecovery", { ns: "bookAnalysis" })
                : formatStatus(selectedAnalysis.status)}
            </Badge>
            {selectedAnalysis.publishedDocumentId ? <Badge variant="secondary" className="border-0 font-normal">{uiI18n.t("published", {ns: "bookAnalysis"})}</Badge> : null}
            <Badge variant={budgetExceeded ? "destructive" : "secondary"} className="border-0 font-normal"><UiText namespace="bookAnalysis" messageKey="toolbarBudgetUsageSummary" values={{value1: (budgetTokens
                ? `${formatTokenCount(usedTokens)}/${formatTokenCount(budgetTokens)}`
                : uiI18n.t("usedOverUnlimited", {ns: "bookAnalysis", value1: uiTextValue((formatTokenCount(usedTokens)), "template")}))}} /></Badge>
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("resultToolsHint", {ns: "bookAnalysis"})}</p>
        </div>
        <div className="mobile-full-actions flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            onClick={onCreateFromReference}
            disabled={selectedAnalysis.status !== "succeeded" || pending.createStyleProfile}
          >
            <WandSparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {uiI18n.t("writeFollowingThisBook", {ns: "bookAnalysis"})}</Button>
          {manualRecoveryAvailable ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onResume(selectedAnalysis.id)}
              disabled={pending.resume || selectedAnalysis.status === "archived"}
            >
              {pending.resume
                ? uiI18n.t("submitting", { ns: "bookAnalysis" })
                : uiI18n.t("resumePausedAnalysis", { ns: "bookAnalysis" })}
            </Button>
          ) : null}
          {budgetResumeAvailable ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onOpenBudgetResume}
              disabled={pending.resumeWithBudget || selectedAnalysis.status === "archived"}
            >
              {pending.resumeWithBudget ? uiI18n.t("submitting", {ns: "bookAnalysis"}) : uiI18n.t("expandBudgetAndResume", {ns: "bookAnalysis"})}
            </Button>
          ) : null}
          {dualPaneAvailable ? (
            <Button
              type="button"
              size="sm"
              variant={isDualPane ? "secondary" : "outline"}
              onClick={() => onDualPaneChange(!isDualPane)}
              title={isDualPane ? uiI18n.t("closeDualPane", {ns: "bookAnalysis"}) : uiI18n.t("openDualPane", {ns: "bookAnalysis"})}
            >
              <Columns2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {isDualPane ? uiI18n.t("closeDualPaneShort", {ns: "bookAnalysis"}) : uiI18n.t("originalDualPane", {ns: "bookAnalysis"})}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            onClick={onPublish}
            disabled={!selectedNovelId || pending.publish || selectedAnalysis.status === "archived"}
            title={!selectedNovelId ? uiI18n.t("selectTargetNovelHint", {ns: "bookAnalysis"}) : uiI18n.t("publishToNovelKnowledgeBase", {ns: "bookAnalysis"})}
          >
            {pending.publish ? uiI18n.t("publishing", {ns: "bookAnalysis"}) : uiI18n.t("publishToKnowledgeBase", {ns: "bookAnalysis"})}
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link to={`/tasks?kind=book_analysis&id=${selectedAnalysis.id}`}>{uiI18n.t("taskDetails", {ns: "bookAnalysis"})}</Link>
          </Button>
          <OpenInCreativeHubButton
            bindings={{
              bookAnalysisId: selectedAnalysis.id,
              knowledgeDocumentIds: selectedAnalysis.documentId ? [selectedAnalysis.documentId] : [],
            }}
            label={uiI18n.t("creationHubReferences", {ns: "bookAnalysis"})}
          />
        </div>
      </div>

      <details className="border-t border-border/35 px-5 py-3">
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground">{uiI18n.t("moreMaintenanceActions", {ns: "bookAnalysis"})}</summary>
        <div className="mobile-full-actions mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onCopy} disabled={pending.copy}>{uiI18n.t("copyAnalysis", {ns: "bookAnalysis"})}</Button>
          {selectedAnalysis.sections.some(shouldResumeBookAnalysisSection) ? (
            <Button size="sm" variant="outline" onClick={() => onRebuild(selectedAnalysis.id)} disabled={!canRebuild}>{uiI18n.t("resumeIncompleteSections", {ns: "bookAnalysis"})}</Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            onClick={() => onRebuild(selectedAnalysis.id, true)}
            disabled={!canRebuild}
          >{uiI18n.t("regenerateAllSections", {ns: "bookAnalysis"})}</Button>
          {canAdjustBudget ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onOpenBudgetAdjust}
              disabled={pending.updateBudget || pending.resumeWithBudget}
            >
              <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {uiI18n.t("adjustBudget", {ns: "bookAnalysis"})}</Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => onDownload("markdown")}>{uiI18n.t("exportMarkdown", {ns: "bookAnalysis"})}</Button>
          <Button size="sm" variant="outline" onClick={() => onDownload("json")}>{uiI18n.t("exportJson", {ns: "bookAnalysis"})}</Button>
          <Button
            size="sm"
            variant="outline"
            onClick={onCreateStyleProfile}
            disabled={pending.createStyleProfile || selectedAnalysis.status === "archived"}
          >
            {pending.createStyleProfile ? uiI18n.t("generatingStyle", {ns: "bookAnalysis"}) : uiI18n.t("generateStyle", {ns: "bookAnalysis"})}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onArchive(selectedAnalysis.id)}
            disabled={pending.archive || selectedAnalysis.status === "archived"}
          >{uiI18n.t("archive", {ns: "bookAnalysis"})}</Button>
        </div>
      </details>
    </div>
  );
}
