import { useRef, useState } from "react";
import { Download, FileText, Upload } from "lucide-react";
import {
  personalAuthorMemoryExportBundleSchema,
  type PersonalAuthorMemoryExportBundle,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { presentErrorMessage, useTranslation } from "@/i18n";

export interface AuthorMemoryArchiveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isExporting: boolean;
  isImporting: boolean;
  onExport: (format: "json" | "markdown") => void;
  onImport: (payload: { mode: "merge" | "replace"; bundle: PersonalAuthorMemoryExportBundle }) => Promise<unknown>;
}

export function AuthorMemoryArchiveDialog({
  open,
  onOpenChange,
  isExporting,
  isImporting,
  onExport,
  onImport,
}: AuthorMemoryArchiveDialogProps) {
  const { t } = useTranslation("settingsPages");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState("");

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(typeof reader.result === "string" ? reader.result : "");
      setImportError("");
    };
    reader.readAsText(file, "utf-8");
    event.target.value = "";
  };

  const handleImportSubmit = async () => {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(importText);
    } catch {
      setImportError(t("authorMemory.importInvalidJson"));
      return;
    }
    const checked = personalAuthorMemoryExportBundleSchema.safeParse(parsedJson);
    if (!checked.success) {
      setImportError(t("authorMemory.importInvalidSchema"));
      return;
    }
    setImportError("");
    try {
      await onImport({ mode: importMode, bundle: checked.data });
      setImportText("");
      onOpenChange(false);
    } catch (error) {
      setImportError(error instanceof Error ? presentErrorMessage(error) : t("authorMemory.importError"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) setImportError(""); onOpenChange(next); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("authorMemory.archiveDialogTitle")}</DialogTitle>
          <DialogDescription>{t("authorMemory.portabilityNote")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <section className="space-y-2.5">
            <h3 className="text-sm font-semibold text-foreground">{t("authorMemory.exportSectionTitle")}</h3>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={isExporting}
                onClick={() => onExport("json")}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{t("authorMemory.exportJsonAction")}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={isExporting}
                onClick={() => onExport("markdown")}
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                <span>{t("authorMemory.exportMarkdownAction")}</span>
              </Button>
            </div>
          </section>

          <section className="space-y-3 border-t border-border/60 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">{t("authorMemory.importSectionTitle")}</h3>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t("authorMemory.chooseJsonFile")}
                </Button>
              </div>
            </div>

            <Select
              size="sm"
              aria-label={t("authorMemory.importModeLabel")}
              value={importMode}
              onValueChange={(value) => setImportMode(value as "merge" | "replace")}
              options={[
                { value: "merge", label: t("authorMemory.importModeMerge") },
                { value: "replace", label: t("authorMemory.importModeReplace") },
              ]}
            />

            <textarea
              rows={5}
              value={importText}
              aria-label={t("authorMemory.importJsonLabel")}
              placeholder={t("authorMemory.importJsonPlaceholder")}
              onChange={(event) => {
                setImportText(event.target.value);
                setImportError("");
              }}
              className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs leading-5 text-foreground"
            />

            {importError ? <p role="alert" className="text-xs text-destructive">{importError}</p> : null}

            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
                {t("authorMemory.cancelAction")}
              </Button>
              <Button
                type="button"
                size="sm"
                className="gap-1.5"
                disabled={!importText.trim() || isImporting}
                onClick={() => void handleImportSubmit()}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{isImporting ? t("authorMemory.importing") : t("authorMemory.confirmImportAction")}</span>
              </Button>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
