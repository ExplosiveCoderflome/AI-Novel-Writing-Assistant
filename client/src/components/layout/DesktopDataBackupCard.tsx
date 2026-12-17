import { useEffect, useState } from "react";
import { Download, FolderOpen, Upload } from "lucide-react";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { APP_RUNTIME } from "@/lib/constants";
import {
  exportDesktopDataBackup,
  getDesktopDataBackupSnapshot,
  importDesktopDataBackup,
  openDesktopDataBackupDirectory,
  type DesktopDataBackupSnapshot,
} from "@/lib/desktop";

function formatBackupBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function DesktopDataBackupCard() {
  useUiTranslation("layout");
  const isDesktop = APP_RUNTIME === "desktop";
  const [snapshot, setSnapshot] = useState<DesktopDataBackupSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [lastExportPath, setLastExportPath] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    setIsLoading(true);
    void getDesktopDataBackupSnapshot()
      .then((next) => {
        if (!cancelled) setSnapshot(next);
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(error instanceof Error ? error.message : uiI18n.t("dataBackupLoadFailed", { ns: "layout" }));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isDesktop]);

  if (!isDesktop) {
    return null;
  }

  const busy = isExporting || isImporting;
  const totalBytes = (snapshot?.databaseBytes ?? 0) + (snapshot?.imageBytes ?? 0);

  const handleExport = async () => {
    try {
      setIsExporting(true);
      const result = await exportDesktopDataBackup();
      if (!result || result.cancelled || !result.filePath) {
        return;
      }
      setLastExportPath(result.filePath);
      toast.success(
        uiI18n.t("dataBackupExportSuccess", {
          ns: "layout",
          filePath: uiTextValue(result.filePath, "template"),
        }),
      );
      const refreshed = await getDesktopDataBackupSnapshot().catch(() => null);
      if (refreshed) setSnapshot(refreshed);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : uiI18n.t("dataBackupExportFailed", { ns: "layout" }));
    } finally {
      setIsExporting(false);
    }
  };

  const handleImport = async () => {
    try {
      setIsImporting(true);
      const result = await importDesktopDataBackup();
      if (!result || result.cancelled) {
        return;
      }
      if (result.scheduled) {
        toast(uiI18n.t("dataBackupImportScheduled", { ns: "layout" }));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : uiI18n.t("dataBackupImportFailed", { ns: "layout" }));
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="pb-3">
        <CardTitle>{uiI18n.t("dataBackupTitle", { ns: "layout" })}</CardTitle>
        <CardDescription className="leading-relaxed">
          {uiI18n.t("dataBackupDescription", { ns: "layout" })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5 rounded-lg bg-muted/40 px-3.5 py-3 text-sm">
          <p className="font-medium text-foreground">
            {isLoading && !snapshot
              ? uiI18n.t("dataBackupLoadingSummary", { ns: "layout" })
              : uiI18n.t("dataBackupCurrentSummary", {
                  ns: "layout",
                  novels: snapshot?.novelCount ?? 0,
                  outlines: snapshot?.outlineCount ?? 0,
                  images: snapshot?.imageFileCount ?? 0,
                  size: formatBackupBytes(totalBytes),
                })}
          </p>
          {snapshot?.backupDirectory ? (
            <p className="break-all text-xs text-muted-foreground">
              {uiI18n.t("dataBackupAutoBackupDir", {
                ns: "layout",
                dir: uiTextValue(snapshot.backupDirectory, "template"),
              })}
            </p>
          ) : null}
          {lastExportPath ? (
            <p className="break-all text-xs text-emerald-700 dark:text-emerald-400">
              {uiI18n.t("dataBackupExportSuccess", {
                ns: "layout",
                filePath: uiTextValue(lastExportPath, "template"),
              })}
            </p>
          ) : null}
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          {uiI18n.t("dataBackupSafetyHint", { ns: "layout" })}
        </p>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            disabled={busy || isLoading || snapshot?.databaseExists === false}
            onClick={() => void handleExport()}
          >
            <Download className="mr-1.5 size-4" aria-hidden="true" />
            {isExporting
              ? uiI18n.t("dataBackupExporting", { ns: "layout" })
              : uiI18n.t("dataBackupExportButton", { ns: "layout" })}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void handleImport()}
          >
            <Upload className="mr-1.5 size-4" aria-hidden="true" />
            {isImporting
              ? uiI18n.t("dataBackupImporting", { ns: "layout" })
              : uiI18n.t("dataBackupImportButton", { ns: "layout" })}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => void openDesktopDataBackupDirectory()}
          >
            <FolderOpen className="mr-1.5 size-4" aria-hidden="true" />
            {uiI18n.t("dataBackupOpenBackupDir", { ns: "layout" })}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
