import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, ExternalLink, MessageSquarePlus, Send, ShieldCheck } from "lucide-react";
import { formatNumber, useTranslation } from "@/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import {
  exportDiagnosticsReport,
  getDiagnosticsStatus,
  sendOneShotDiagnostic,
  setDesktopTelemetryEnabled,
} from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { APP_DISPLAY_VERSION, APP_RUNTIME } from "@/lib/constants";
import {
  getDesktopDiagnosticsSnapshot,
  saveDesktopExportFile,
  setDesktopDiagnosticsEnabled,
} from "@/lib/desktop";
import { syncDesktopDiagnosticsPreference } from "@/lib/desktopDiagnosticsToggle";
import { copyTextToClipboard, openGithubBugIssueWithReport } from "@/lib/diagnosticsFeedback";
import { useDiagnosticsFeedback } from "@/components/diagnostics";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";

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
  const { t, i18n } = useTranslation("settingsPages");
  const queryClient = useQueryClient();
  const { openBugFeedback } = useDiagnosticsFeedback();
  const isDesktop = APP_RUNTIME === "desktop";
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isCopying, setIsCopying] = useState(false);
  const [isSendingOnce, setIsSendingOnce] = useState(false);
  const [isOpeningGithub, setIsOpeningGithub] = useState(false);
  const [lastOneShotEventId, setLastOneShotEventId] = useState<string | null>(null);
  const [oneShotUnavailable, setOneShotUnavailable] = useState(false);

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
  const locale = i18n.language === "en" ? "en" : "zh-CN";

  const handleToggle = async (nextEnabled: boolean) => {
    if (!isDesktop || isSaving) {
      return;
    }
    const previousEnabled = telemetryEnabled;
    setIsSaving(true);
    try {
      await syncDesktopDiagnosticsPreference({
        nextEnabled,
        previousEnabled,
        setDesktopMainEnabled: setDesktopDiagnosticsEnabled,
        setLocalServerEnabled: setDesktopTelemetryEnabled,
      });
      toast.success(
        t(nextEnabled ? "diagnosticsTelemetryTurnedOn" : "diagnosticsTelemetryTurnedOff"),
      );
    } catch {
      toast.error(t("diagnosticsToggleFailed"));
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.diagnostics }),
        queryClient.invalidateQueries({ queryKey: ["desktop", "diagnostics"] }),
      ]);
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
      await copyTextToClipboard(markdown);
      toast.success(t("diagnosticsCopySuccess"));
    } catch {
      toast.error(t("diagnosticsCopyFailed"));
    } finally {
      setIsCopying(false);
    }
  };

  const handleSendOnce = async () => {
    if (isSendingOnce) {
      return;
    }
    setIsSendingOnce(true);
    setOneShotUnavailable(false);
    try {
      const response = await sendOneShotDiagnostic({ source: "settings_card" });
      const result = response.data;
      if (result?.sent) {
        setLastOneShotEventId(result.eventId ?? null);
        toast.success(t("diagnosticsSendOnceSuccess"));
      } else if (result?.reason === "sentry_not_configured") {
        setOneShotUnavailable(true);
        toast.info(t("diagnosticsSendOnceUnavailable"));
      } else {
        toast.error(t("diagnosticsSendOnceFailed"));
      }
    } catch {
      toast.error(t("diagnosticsSendOnceFailed"));
    } finally {
      setIsSendingOnce(false);
    }
  };

  const handleOpenGithub = async () => {
    if (isOpeningGithub) {
      return;
    }
    setIsOpeningGithub(true);
    try {
      const result = await openGithubBugIssueWithReport({ locale });
      if (!result.opened) {
        toast.error(t("diagnosticsGithubOpenFailed"));
      } else if (result.copied) {
        toast.success(t("diagnosticsGithubOpenedCopied"));
      } else {
        toast.warning(t("diagnosticsGithubOpenedCopyFailed"));
      }
    } catch {
      toast.error(t("diagnosticsGithubOpenFailed"));
    } finally {
      setIsOpeningGithub(false);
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

        <div className="flex items-start gap-2 rounded-lg bg-primary/5 px-4 py-2.5 text-xs leading-relaxed text-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className={AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}>
            {t("diagnosticsDataPurposeNotice")}
          </span>
        </div>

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
          <span>
            {t("diagnosticsVersionLabel", {
              version: status?.displayVersion || APP_DISPLAY_VERSION,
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
          <Button
            type="button"
            variant="outline"
            disabled={isSendingOnce}
            onClick={() => void handleSendOnce()}
          >
            <Send className="mr-1.5 size-4" aria-hidden="true" />
            {isSendingOnce ? t("diagnosticsSendingOnce") : t("diagnosticsSendOnceButton")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => openBugFeedback({
              source: "settings_card",
              associatedEventId: lastOneShotEventId,
            })}
          >
            <MessageSquarePlus className="mr-1.5 size-4" aria-hidden="true" />
            {t("diagnosticsFeedbackButton")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={isOpeningGithub}
            onClick={() => void handleOpenGithub()}
          >
            <ExternalLink className="mr-1.5 size-4" aria-hidden="true" />
            {isOpeningGithub ? t("diagnosticsGithubOpening") : t("diagnosticsGithubIssueButton")}
          </Button>
        </div>

        {oneShotUnavailable ? (
          <p role="status" className={`rounded-lg bg-muted/40 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
            {t("diagnosticsSendOnceUnavailable")}
          </p>
        ) : null}

        <p className={`text-xs leading-relaxed text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
          {t("diagnosticsSendOnceHint")} {t("diagnosticsExportAlwaysAvailableHint")}
        </p>
      </CardContent>
    </Card>
  );
}
