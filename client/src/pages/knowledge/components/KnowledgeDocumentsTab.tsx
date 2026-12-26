import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState, useRef, useCallback } from "react";
import { Link } from "react-router-dom";
import { CircleAlert, FileText, LoaderCircle, MoreHorizontal, RefreshCw, Upload, X } from "lucide-react";
import type { KnowledgeDocumentStatus, KnowledgeDocumentSummary } from "@ai-novel/shared/types/knowledge";
import {
  AssetLibraryEmptyState,
} from "@/components/assetLibrary";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import OpenInCreativeHubButton from "@/components/creativeHub/OpenInCreativeHubButton";
import SelectField from "@/components/common/SelectField";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { RagJobSummary } from "@/api/knowledge";
import {
  formatRagJobMeta,
  progressDetail,
  progressLabel,
  formatStatus,
  getRagJobProgressPercent,
  getRagJobProgressWidth,
} from "./knowledgeRagUi";

function formatDocumentKind(kind: KnowledgeDocumentSummary["kind"]): string {
  return kind === "analysis_published" ? uiI18n.t("publishedAnalysis", { ns: "interaction" }) : uiI18n.t("uploadedFile", { ns: "interaction" });
}

interface KnowledgeDocumentsTabProps {
  uploadTitle: string;
  onUploadTitleChange: (value: string) => void;
  uploadDialogOpen: boolean;
  onUploadDialogOpenChange: (open: boolean) => void;
  uploadBusy: boolean;
  onUploadFile: (file: File) => Promise<void>;
  keyword: string;
  onKeywordChange: (value: string) => void;
  status: KnowledgeDocumentStatus | "";
  onStatusChange: (value: KnowledgeDocumentStatus | "") => void;
  documents: KnowledgeDocumentSummary[];
  isLoading: boolean;
  errorMessage?: string;
  onRetry: () => void;
  onClearFilters: () => void;
  latestKnowledgeDocumentJobs: Map<string, RagJobSummary>;
  reindexingDocumentId?: string;
  onSelectDocument: (id: string) => void;
  onOpenRecallTest: (id: string) => void;
  onReindexDocument: (id: string) => void;
  onUpdateStatus: (id: string, status: KnowledgeDocumentStatus) => void;
}

export default function KnowledgeDocumentsTab({
  uploadTitle,
  onUploadTitleChange,
  uploadDialogOpen,
  onUploadDialogOpenChange,
  uploadBusy,
  onUploadFile,
  keyword,
  onKeywordChange,
  status,
  onStatusChange,
  documents,
  isLoading,
  errorMessage,
  onRetry,
  onClearFilters,
  latestKnowledgeDocumentJobs,
  reindexingDocumentId,
  onSelectDocument,
  onOpenRecallTest,
  onReindexDocument,
  onUpdateStatus,
}: KnowledgeDocumentsTabProps) {
  useUiTranslation("knowledge");
  const [dragOver, setDragOver] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.type === "text/plain" || file.name.endsWith(".txt"))) {
      setSelectedFile(file);
    }
  }, []);

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) setSelectedFile(file);
  }, []);

  const handleConfirmUpload = async () => {
    if (!selectedFile) return;
    await handleUploadFile(selectedFile);
    setSelectedFile(null);
  };

  const handleDialogOpenChange = (open: boolean) => {
    onUploadDialogOpenChange(open);
    if (!open) setSelectedFile(null);
  };
  const statusOptions = [
    { value: "", label: uiI18n.t("filterUnarchived", { ns: "interaction" }) },
    { value: "enabled", label: uiI18n.t("filterEnabled", { ns: "interaction" }) },
    { value: "disabled", label: uiI18n.t("filterDisabled", { ns: "interaction" }) },
    { value: "archived", label: uiI18n.t("filterArchived", { ns: "interaction" }) },
  ] as const;

  const confirmArchiveDocument = (document: KnowledgeDocumentSummary) => {
    const confirmed = window.confirm(
      uiI18n.t("archiveDocument", { ns: "interaction", title: document.title }),
    );
    if (!confirmed) {
      return;
    }
    onUpdateStatus(document.id, "archived");
  };

  const handleUploadFile = async (file: File) => {
    await onUploadFile(file);
    onUploadDialogOpenChange(false);
  };

  const renderDocumentRow = (document: KnowledgeDocumentSummary) => {
    const documentJob = latestKnowledgeDocumentJobs.get(document.id);
    const displayIndexStatus = documentJob && (documentJob.status === "queued" || documentJob.status === "running")
      ? documentJob.status
      : document.status === "archived"
        ? "idle"
      : document.latestIndexStatus;

    return (
      <article
        key={document.id}
        className="flex min-h-64 flex-col rounded-2xl border border-border/35 bg-card/70 p-5 transition-all hover:border-border/65 hover:shadow-[0_12px_32px_rgba(15,23,42,0.035)]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/[0.07] text-primary">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="truncate text-base font-semibold tracking-tight">{document.title}</div>
              <div className="truncate text-xs text-muted-foreground">{document.fileName}</div>
              <div className="text-xs text-muted-foreground"><UiText namespace="knowledge" messageKey="versionSummary" values={{activeVersionNumber: (document.activeVersionNumber), versionCount: (document.versionCount), value3: (formatDocumentKind(document.kind))}} /></div>
              {document.bookAnalysisCount > 0 ? (
                <div className="text-xs text-muted-foreground"><UiText namespace="knowledge" messageKey="linkedBookAnalysisCount" values={{bookAnalysisCount: (document.bookAnalysisCount)}} /></div>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="secondary" className="border-0 bg-muted/60 font-normal">{formatStatus(document.status)}</Badge>
            <Badge
              variant="secondary"
              className={`border-0 font-normal ${displayIndexStatus === "succeeded" ? "bg-success/10 text-success" : displayIndexStatus === "failed" ? "bg-destructive/10 text-destructive" : "bg-muted/60"}`}
            >
              {formatStatus(displayIndexStatus)}
            </Badge>
          </div>
        </div>
        <div className="mt-4 flex-1">
            {documentJob?.progress && (documentJob.status === "queued" || documentJob.status === "running") ? (
              <div className="rounded-xl bg-info/5 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium">{progressLabel(documentJob.progress)}</span>
                  <span>{getRagJobProgressPercent(documentJob)}%</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: getRagJobProgressWidth(documentJob) }}
                  />
                </div>
                {documentJob.progress.detail ? (
                  <div className="mt-2 text-xs text-muted-foreground">{progressDetail(documentJob.progress)}</div>
                ) : null}
                <div className="mt-1 text-xs text-muted-foreground">{formatRagJobMeta(documentJob)}</div>
              </div>
            ) : null}
            {document.latestIndexStatus === "failed" && document.latestIndexError ? (
              <div className="rounded-xl bg-destructive/[0.055] px-3 py-2 text-xs leading-5 text-destructive">{document.latestIndexError}</div>
            ) : null}
            {document.status === "enabled" && (!displayIndexStatus || displayIndexStatus === "idle") ? (
              <p className="text-xs leading-5 text-muted-foreground">
                {uiI18n.t("documentDirectReadReady", { ns: "knowledge" })}
              </p>
            ) : null}
        </div>
        <div className="mt-5 flex flex-wrap gap-2 border-t border-border/30 pt-4">
          <Button size="sm" variant="secondary" className="rounded-full" onClick={() => onSelectDocument(document.id)}>{uiI18n.t("viewMaterials", {ns: "knowledge"})}</Button>
          {document.status === "archived" ? (
            <Button
              size="sm"
              variant="outline"
              className="rounded-full"
              onClick={() => onUpdateStatus(document.id, "enabled")}
            >{uiI18n.t("restoreEnable", {ns: "knowledge"})}</Button>
          ) : (
            <>
              <OpenInCreativeHubButton
                bindings={{ knowledgeDocumentIds: [document.id] }}
                label={uiI18n.t("continueWriting", {ns: "knowledge"})}
                variant="outline"
                className="rounded-full"
              />
            </>
          )}
        </div>
        {document.status !== "archived" ? (
          <details className="group mt-3">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs text-muted-foreground marker:hidden">
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              {uiI18n.t("moreActions", {ns: "knowledge"})}</summary>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button asChild size="sm" variant="ghost" className="rounded-full">
                <Link to={`/book-analysis?documentId=${document.id}`}>{uiI18n.t("newBookAnalysis", {ns: "knowledge"})}</Link>
              </Button>
              {document.kind === "analysis_published" && document.sourceAnalysisId ? (
                <Button asChild size="sm" variant="ghost" className="rounded-full">
                  <Link to={`/book-analysis?analysisId=${document.sourceAnalysisId}`}>{uiI18n.t("viewSourceBookAnalysis", {ns: "knowledge"})}</Link>
                </Button>
              ) : null}
              {document.latestIndexStatus === "succeeded" ? (
                <Button size="sm" variant="ghost" className="rounded-full" onClick={() => onOpenRecallTest(document.id)}>{uiI18n.t("recallTest", {ns: "knowledge"})}</Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                className="rounded-full"
                onClick={() => onReindexDocument(document.id)}
                disabled={reindexingDocumentId === document.id}
              >
                {reindexingDocumentId === document.id ? uiI18n.t("addingToQueueEllipsis", {ns: "knowledge"}) : uiI18n.t("rebuildIndex", {ns: "knowledge"})}
              </Button>
              {document.status === "enabled" ? (
                <Button size="sm" variant="ghost" className="rounded-full" onClick={() => onUpdateStatus(document.id, "disabled")}>{uiI18n.t("disableAction", {ns: "knowledge"})}</Button>
              ) : document.status === "disabled" ? (
                <Button size="sm" variant="ghost" className="rounded-full" onClick={() => onUpdateStatus(document.id, "enabled")}>{uiI18n.t("enableAction", {ns: "knowledge"})}</Button>
              ) : null}
              <Button size="sm" variant="ghost" className="rounded-full text-muted-foreground hover:text-destructive" onClick={() => confirmArchiveDocument(document)}>{uiI18n.t("archiveAction", {ns: "knowledge"})}</Button>
            </div>
          </details>
        ) : null}
      </article>
    );
  };

  const hasFilters = Boolean(keyword.trim() || status);

  const renderDocuments = () => {
    if (isLoading) {
      return (
        <div className="flex min-h-40 items-center justify-center rounded-md border border-dashed border-border px-5 py-8 text-center" role="status">
          <div>
            <LoaderCircle className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-foreground">{uiI18n.t("loadingWritingMaterials", {ns: "knowledge"})}</p>
            <p className="mt-1 text-sm text-muted-foreground">{uiI18n.t("confirmingVersionAndIndexStatus", {ns: "knowledge"})}</p>
          </div>
        </div>
      );
    }

    if (errorMessage) {
      return (
        <AssetLibraryEmptyState
          icon={CircleAlert}
          title={uiI18n.t("materialsLoadFailed", {ns: "knowledge"})}
          description={uiI18n.t("reloadDoesNotModifyMaterials", {ns: "knowledge", errorMessage: uiTextValue((errorMessage), "template")})}
          action={(
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>
              <RefreshCw className="h-4 w-4" />
              {uiI18n.t("reloadAction", {ns: "knowledge"})}</Button>
          )}
        />
      );
    }

    if (documents.length === 0) {
      return (
        <AssetLibraryEmptyState
          icon={FileText}
          title={hasFilters ? uiI18n.t("noMatchingMaterials", {ns: "knowledge"}) : uiI18n.t("noWritingMaterialsYet", {ns: "knowledge"})}
          description={hasFilters
            ? uiI18n.t("adjustFiltersHint", {ns: "knowledge"})
            : uiI18n.t("uploadTxtIndexHint", {ns: "knowledge"})}
          action={hasFilters ? (
            <Button type="button" size="sm" variant="outline" onClick={onClearFilters}>{uiI18n.t("clearFilters", {ns: "knowledge"})}</Button>
          ) : (
            <Button type="button" size="sm" onClick={() => onUploadDialogOpenChange(true)}>
              <Upload className="h-4 w-4" />
              {uiI18n.t("uploadFirstDocument", {ns: "knowledge"})}</Button>
          )}
        />
      );
    }

    return <div className="grid gap-4 xl:grid-cols-2">{documents.map(renderDocumentRow)}</div>;
  };

  return (
    <>
      <section className="scroll-mt-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-foreground">{uiI18n.t("documentShelf", {ns: "knowledge"})}</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("documentShelfDescription", {ns: "knowledge"})}</p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => onUploadDialogOpenChange(true)}>
            <Upload className="mr-2 h-4 w-4" />
            {uiI18n.t("uploadDocument", {ns: "knowledge"})}</Button>
        </div>
        <div id="knowledge-documents" className="mt-5 space-y-4 scroll-mt-5">
          <div className="grid gap-2 rounded-2xl bg-muted/20 p-3 md:grid-cols-[1fr_180px]">
            <Input
              value={keyword}
              onChange={(event) => onKeywordChange(event.target.value)}
              placeholder={uiI18n.t("searchByTitleOrFilename", {ns: "knowledge"})}
            />
            <SelectField
              value={status}
              onValueChange={(value) => onStatusChange(value as KnowledgeDocumentStatus | "")}
              options={statusOptions.map((option) => ({ ...option }))}
              placeholder={uiI18n.t("filterByStatus", {ns: "knowledge"})}
              className="space-y-0"
              triggerClassName="h-10"
            />
          </div>
          {renderDocuments()}
        </div>
      </section>

      <Dialog open={uploadDialogOpen} onOpenChange={handleDialogOpenChange}>
        <AppDialogContent
          className="max-w-lg"
          title={uiI18n.t("uploadDocumentDialogTitle", {ns: "knowledge"})}
          description={uiI18n.t("uploadDocumentDialogDescription", {ns: "knowledge"})}
        >
          <div className="space-y-4">
            <Input
              value={uploadTitle}
              onChange={(event) => onUploadTitleChange(event.target.value)}
              placeholder={uiI18n.t("optionalTitlePlaceholder", {ns: "knowledge"})}
            />

            {/* 拖拽上传区域 */}
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => !selectedFile && fileInputRef.current?.click()}
              onKeyDown={(event) => {
                if (!selectedFile && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              role={selectedFile ? undefined : "button"}
              tabIndex={selectedFile ? undefined : 0}
              aria-label={selectedFile ? undefined : uiI18n.t("selectTxtFileToUpload", {ns: "knowledge"})}
              className={[
                "relative flex flex-col items-center justify-center gap-3 rounded-md border-2 border-dashed p-8 text-center transition-all",
                dragOver
                  ? "border-primary bg-primary/5 scale-[1.01]"
                  : selectedFile
                    ? "border-primary/40 bg-primary/5"
                    : "border-muted-foreground/25 bg-muted/30 hover:border-primary/40 hover:bg-muted/50 cursor-pointer",
              ].join(" ")}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,text/plain"
                className="hidden"
                onChange={handleFileSelect}
                disabled={uploadBusy}
              />

              {selectedFile ? (
                <>
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                    <FileText className="h-6 w-6 text-primary" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-foreground">{selectedFile.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {(selectedFile.size / 1024).toFixed(1)} KB
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setSelectedFile(null); }}
                    className="absolute right-3 top-3 rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label={uiI18n.t("removeSelectedFile", {ns: "knowledge"})}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </>
              ) : (
                <>
                  <div className={[
                    "flex h-12 w-12 items-center justify-center rounded-full transition-colors",
                    dragOver ? "bg-primary/15" : "bg-muted",
                  ].join(" ")}>
                    <Upload className={["h-6 w-6 transition-colors", dragOver ? "text-primary" : "text-muted-foreground"].join(" ")} />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium">
                      {dragOver ? uiI18n.t("releaseToUpload", {ns: "knowledge"}) : uiI18n.t("dragOrClickToSelect", {ns: "knowledge"})}
                    </p>
                    <p className="text-xs text-muted-foreground">{uiI18n.t("txtFilesOnly", {ns: "knowledge"})}</p>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground leading-5">{uiI18n.t("sameTitleCreatesNewVersion", {ns: "knowledge"})}</p>
              <Button
                type="button"
                size="sm"
                disabled={!selectedFile || uploadBusy}
                onClick={() => void handleConfirmUpload()}
              >
                {uploadBusy ? uiI18n.t("uploading", {ns: "knowledge"}) : uiI18n.t("confirmUpload", {ns: "knowledge"})}
              </Button>
            </div>
          </div>
        </AppDialogContent>
      </Dialog>
    </>
  );
}
