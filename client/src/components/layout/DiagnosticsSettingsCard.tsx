import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, ShieldCheck } from "lucide-react";
import { formatNumber, useTranslation } from "@/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import {
  exportDiagnosticsReport,
  getDiagnosticsStatus,
  setDesktopTelemetryEnabled,
} from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { APP_RUNTIME } from "@/lib/constants";
import {
  getDesktopDiagnosticsSnapshot,
  saveDesktopExportFile,
  setDesktopDiagnosticsEnabled,
} from "@/lib/desktop";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";

async function copyPlainText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback for non-secure LAN contexts.
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  if (!ok) {
    throw new Error("copy_failed");
  }
}

function downloadMarkdownFile(content: string, fileName: string): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildExportFileName(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `ai-novel-diagnostics-${stamp}.md`;
}

export default function DiagnosticsSettingsCard() {
  const { t } = useTranslation("settingsPages");
  const queryClient = useQueryClient();
  const isDesktop = APP_RUNTIME === "desktop";
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isCopying, setIsCopying] = useState(false);

  const statusQuery = useQuery({
    queryKey: queryKeys.settings.diagnostics,
    queryFn: getDiagnosticsStatus,
    refetchOnWindowFocus: false,
  });

  const desktopQuery = useQuery({
    queryKey: ["desktop", "diagnostics"] as const,
    queryFn: getDesktopDiagnosticsSnapshot,
    enabled: isDesktop,
    refetchOnWindowFocus: false,
  });

  const status = statusQuery.data?.data;
  const desktopSnapshot = desktopQuery.data ?? null;
  const telemetryEnabled = isDesktop
    ? Boolean(desktopSnapshot?.enabled ?? status?.telemetryEnabled ?? false)
    : Boolean(status?.telemetryEnabled ?? false);
  const sentryConfigured = Boolean(desktopSnapshot?.sentryConfigured || status?.sentryConfigured);
  const summary = status?.summary;

  const handleToggle = async (nextEnabled: boolean) => {
    if (!isDesktop || isSaving) {
      return;
    }
    setIsSaving(true);
    try {
      await Promise.all([
        setDesktopDiagnosticsEnabled(nextEnabled),
        setDesktopTelemetryEnabled(nextEnabled),
      ]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.diagnostics }),
        queryClient.invalidateQueries({ queryKey: ["desktop", "diagnostics"] }),
      ]);
      toast.success(
        t(nextEnabled ? "diagnosticsTelemetryTurnedOn" : "diagnosticsTelemetryTurnedOff"),
      );
    } catch {
      toast.error(t("diagnosticsToggleFailed"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleExport = async () => {
    if (isExporting) {
      return;
    }
    setIsExporting(true);
    try {
      const markdown = await exportDiagnosticsReport();
      const fileName = buildExportFileName();
      if (isDesktop) {
        const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
        const result = await saveDesktopExportFile(blob, fileName);
        if (result?.cancelled) {
          return;
        }
        if (!result) {
          downloadMarkdownFile(markdown, fileName);
        }
      } else {
        downloadMarkdownFile(markdown, fileName);
      }
      toast.success(t("diagnosticsExportSuccess"));
    } catch {
      toast.error(t("diagnosticsExportFailed"));
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopy = async () => {
    if (isCopying) {
      return;
    }
    setIsCopying(true);
    try {
      const markdown = await exportDiagnosticsReport();
      await copyPlainText(markdown);
      toast.success(t("diagnosticsCopySuccess"));
    } catch {
      toast.error(t("diagnosticsCopyFailed"));
    } finally {
      setIsCopying(false);
    }
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              {t("diagnosticsTitle")}
            </CardTitle>
            <CardDescription className={AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}>
              {t("diagnosticsDescription")}
            </CardDescription>
          </div>
          <Badge variant={telemetryEnabled && sentryConfigured ? "default" : "outline"}>
            {isDesktop
              ? t(telemetryEnabled ? "diagnosticsStatusOn" : "diagnosticsStatusOff")
              : t(sentryConfigured ? "diagnosticsServerConfigured" : "diagnosticsServerNotConfigured")}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {isDesktop ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg bg-muted/40 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-medium text-foreground">
                {t("diagnosticsOptInLabel")}
              </p>
              <p className={`text-xs leading-relaxed text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
                {sentryConfigured
                  ? t("diagnosticsOptInHint")
                  : t("diagnosticsDsnUnavailableHint")}
              </p>
            </div>
            <Switch
              checked={telemetryEnabled}
              disabled={isSaving || statusQuery.isLoading}
              aria-label={t("diagnosticsOptInLabel")}
              onCheckedChange={(checked) => void handleToggle(checked)}
            />
          </div>
        ) : (
          <div className="rounded-lg bg-muted/40 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            {sentryConfigured
              ? t("diagnosticsWebReportingHint")
              : t("diagnosticsServerNotConfiguredHint")}
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1.5 rounded-lg bg-muted/40 px-4 py-3 text-xs leading-relaxed">
            <p className="font-medium text-foreground">{t("diagnosticsReportedTitle")}</p>
            <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
              <li>{t("diagnosticsReportedItem1")}</li>
              <li>{t("diagnosticsReportedItem2")}</li>
              <li>{t("diagnosticsReportedItem3")}</li>
            </ul>
          </div>
          <div className="space-y-1.5 rounded-lg bg-muted/40 px-4 py-3 text-xs leading-relaxed">
            <p className="font-medium text-foreground">{t("diagnosticsNeverReportedTitle")}</p>
            <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
              <li>{t("diagnosticsNeverReportedItem1")}</li>
              <li>{t("diagnosticsNeverReportedItem2")}</li>
              <li>{t("diagnosticsNeverReportedItem3")}</li>
            </ul>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t pt-3 text-xs text-muted-foreground">
          <span>
            {t("diagnosticsTotalRequests", {
              quantity: formatNumber(summary?.totalRequests ?? 0),
            })}
          </span>
          <span>
            {t("diagnosticsFailureCount", {
              quantity: formatNumber(summary?.failureCount ?? 0),
            })}
          </span>
          {status?.release ? (
            <span>
              {t("diagnosticsReleaseLabel", { release: status.release })}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            disabled={isExporting}
            onClick={() => void handleExport()}
          >
            <Download className="mr-1.5 size-4" aria-hidden="true" />
            {isExporting ? t("diagnosticsExporting") : t("diagnosticsExportButton")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isCopying}
            onClick={() => void handleCopy()}
          >
            <Copy className="mr-1.5 size-4" aria-hidden="true" />
            {isCopying ? t("diagnosticsCopying") : t("diagnosticsCopyButton")}
          </Button>
        </div>

        <p className={`text-xs leading-relaxed text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
          {t("diagnosticsExportAlwaysAvailableHint")}
        </p>
      </CardContent>
    </Card>
  );
}
