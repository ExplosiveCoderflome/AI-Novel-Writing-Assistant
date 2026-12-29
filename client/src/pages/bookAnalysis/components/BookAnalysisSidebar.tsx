import { bookAnalysisRunState } from "../../../api/bookAnalysisState.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type {
  BookAnalysis,
  BookAnalysisStatus,
} from "@ai-novel/shared/types/bookAnalysis";
import { Loader2, Plus, RefreshCw, Search } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCompactDate, formatStatus } from "../bookAnalysis.utils";
import SelectControl from "@/components/common/SelectControl";
import { TaskRecordActions } from "@/components/taskQueue/TaskRecordActions";

interface BookAnalysisSidebarProps {
  analysisMode: "reference" | "diagnosis";
  keyword: string;
  status: BookAnalysisStatus | "";
  analyses: BookAnalysis[];
  selectedAnalysisId: string;
  loading: boolean;
  errorMessage: string;
  onKeywordChange: (keyword: string) => void;
  onStatusChange: (status: BookAnalysisStatus | "") => void;
  onOpenAnalysis: (analysisId: string, documentId: string) => void;
  onOpenCreateDialog: () => void;
  onRetry: () => void;
}

function statusDotClass(status: BookAnalysisStatus): string {
  if (status === "succeeded") return "bg-success";
  if (status === "failed") return "bg-destructive";
  if (status === "running" || status === "queued") return "bg-primary";
  return "bg-muted-foreground/45";
}

function buildRowMeta(item: BookAnalysis): string {
  const titleNormalized = item.title.trim();
  const docNormalized = item.documentTitle.trim();
  const showDocTitle = Boolean(docNormalized) && !titleNormalized.startsWith(docNormalized);
  const parts = [
    showDocTitle ? docNormalized : "",
    `v${item.documentVersionNumber}`,
  ].filter(Boolean);
  return parts.join(" · ");
}

export default function BookAnalysisSidebar(props: BookAnalysisSidebarProps) {
  useUiTranslation("bookAnalysis");
  const {
    analysisMode,
    keyword,
    status,
    analyses,
    selectedAnalysisId,
    loading,
    errorMessage,
    onKeywordChange,
    onStatusChange,
    onOpenAnalysis,
    onOpenCreateDialog,
    onRetry,
  } = props;

  return (
    <aside className="rounded-2xl bg-muted/25 p-3">
      <div className="space-y-3 pb-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {uiI18n.t("analysisList", { ns: "bookAnalysis" })}
            </h2>
            <span className="rounded-full bg-muted/80 px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
              {analyses.length}
            </span>
          </div>
          <Button type="button" size="sm" className="h-8 rounded-lg px-2.5 text-xs shadow-none" onClick={onOpenCreateDialog}>
            <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            {uiI18n.t("newBookAnalysis", { ns: "bookAnalysis" })}
          </Button>
        </div>

        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/70" aria-hidden="true" />
            <Input
              className="h-9 rounded-lg border-border/50 bg-background pl-8 text-xs shadow-none"
              value={keyword}
              onChange={(event) => onKeywordChange(event.target.value)}
              placeholder={uiI18n.t("searchTitleOrKeyword", { ns: "bookAnalysis" })}
            />
          </div>
          <SelectControl
            className="h-9 w-full rounded-lg border border-border/50 bg-background px-2.5 text-xs shadow-none"
            value={status}
            onChange={(event) => onStatusChange(event.target.value as BookAnalysisStatus | "")}
          >
            <option value="">{uiI18n.t("allStatuses", { ns: "bookAnalysis" })}</option>
            <option value="draft">{uiI18n.t("statusDraft", { ns: "bookAnalysis" })}</option>
            <option value="queued">{uiI18n.t("scanStatusQueued", { ns: "bookAnalysis" })}</option>
            <option value="running">{uiI18n.t("statusRunning", { ns: "bookAnalysis" })}</option>
            <option value="succeeded">{uiI18n.t("statusSucceeded", { ns: "bookAnalysis" })}</option>
            <option value="failed">{uiI18n.t("statusFailed", { ns: "bookAnalysis" })}</option>
            <option value="cancelled">{uiI18n.t("statusCancelled", { ns: "bookAnalysis" })}</option>
            <option value="archived">{uiI18n.t("statusArchived", { ns: "bookAnalysis" })}</option>
          </SelectControl>
        </div>
      </div>

      <div className="max-h-[calc(100vh-14rem)] space-y-1 overflow-y-auto border-t border-border/40 pt-2.5 pr-0.5">
        {loading ? (
          <div className="flex items-center gap-2 rounded-lg px-3 py-4 text-xs text-muted-foreground" aria-live="polite">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            {uiI18n.t("loadingBookAnalysis", { ns: "bookAnalysis" })}
          </div>
        ) : null}

        {!loading && errorMessage ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive" role="alert">
            <div>{errorMessage}</div>
            <Button type="button" size="sm" variant="outline" className="mt-2.5 h-8 text-xs" onClick={onRetry}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {uiI18n.t("reload", { ns: "bookAnalysis" })}
            </Button>
          </div>
        ) : null}

        {!loading && !errorMessage ? analyses.map((item) => {
          const itemSearchParams = new URLSearchParams({
            analysisId: item.id,
            documentId: item.documentId,
          });
          if (analysisMode === "diagnosis") {
            itemSearchParams.set("mode", "diagnosis");
          }
          const isSelected = item.id === selectedAnalysisId;
          const isPendingRecovery = bookAnalysisRunState(item) === "paused";
          const isActiveTask = !isPendingRecovery && (item.status === "queued" || item.status === "running");
          const showProgress = item.status !== "succeeded";
          const rowMeta = buildRowMeta(item);
          return (
            <div key={item.id} className="group relative">
              <Link
                to={{ pathname: "/book-analysis", search: itemSearchParams.toString() }}
                className={`relative block w-full rounded-xl px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-primary/40 ${
                  isSelected
                    ? "bg-background text-foreground shadow-[inset_2px_0_0_hsl(var(--primary))]"
                    : "text-foreground/90 hover:bg-background/60"
                }`}
                onClick={() => onOpenAnalysis(item.id, item.documentId)}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className={`truncate text-sm leading-5 ${isSelected ? "font-semibold" : "font-medium"}`} title={item.title}>
                      {item.title}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 pt-0.5 text-[11px] text-muted-foreground">
                    <span className={`inline-block h-1.5 w-1.5 rounded-full ${isPendingRecovery ? "bg-warning" : statusDotClass(item.status)}`} aria-hidden="true" />
                    <span>{isPendingRecovery ? uiI18n.t("statusPendingRecovery", { ns: "bookAnalysis" }) : formatStatus(item.status)}</span>
                  </div>
                </div>

                <div className="mt-1 flex items-center gap-1.5 pr-8 text-[11px] text-muted-foreground">
                  <span className="truncate">{rowMeta}</span>
                  {item.publishedDocumentId ? (
                    <Badge variant="secondary" className="h-4 shrink-0 border-0 bg-muted/80 px-1.5 text-[10px] font-normal">
                      {uiI18n.t("published", { ns: "bookAnalysis" })}
                    </Badge>
                  ) : null}
                </div>

                {item.sourceRange ? (
                  <div className="mt-0.5 truncate pr-8 text-[11px] text-muted-foreground/85">
                    <UiText
                      namespace="bookAnalysis"
                      messageKey="sidebarSourceRangeSummary"
                      values={{ value1: (item.sourceRange.label ?? uiI18n.t("selectedChapters", { ns: "bookAnalysis" })) }}
                    />
                  </div>
                ) : null}

                <div className="mt-1.5 flex items-center gap-1.5 pr-8 text-[11px] tabular-nums text-muted-foreground/80">
                  {showProgress ? <span>{Math.round(item.progress * 100)}%</span> : null}
                  {showProgress ? <span aria-hidden="true">·</span> : null}
                  <span>{formatCompactDate(item.updatedAt)}</span>
                </div>

                {item.lastError ? (
                  <div className="mt-1 line-clamp-2 pr-8 text-[11px] text-destructive">{item.lastError}</div>
                ) : null}
              </Link>

              <div
                className={`absolute bottom-2 right-2 transition-opacity ${
                  isActiveTask
                    ? "pointer-events-auto opacity-100"
                    : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
                }`}
              >
                <TaskRecordActions kind="book_analysis" id={item.id} status={item.status} title={item.title} allowStop compact />
              </div>
            </div>
          );
        }) : null}

        {!loading && !errorMessage && analyses.length === 0 ? (
          <div className="rounded-lg px-3 py-5 text-center text-xs leading-5 text-muted-foreground">
            {keyword.trim() || status
              ? uiI18n.t("noMatchingAnalysis", { ns: "bookAnalysis" })
              : uiI18n.t("noAnalysisYet", { ns: "bookAnalysis" })}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
