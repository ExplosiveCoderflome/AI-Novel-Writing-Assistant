import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { Download, ExternalLink, RefreshCw, RotateCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {
  checkForDesktopUpdates,
  bundleDesktopLogs,
  getDesktopUpdaterSnapshot,
  openDesktopReleasesPage,
  quitAndInstallDesktopUpdate,
  type DesktopUpdaterSnapshot,
} from "@/lib/desktop";
import { formatAppDisplayVersion } from "@ai-novel/shared/diagnostics";
import { APP_BUILD_CHANNEL, APP_BUILD_SHA } from "@/lib/constants";
import { cn } from "@/lib/utils";
import {
  formatDesktopVersion,
  getDesktopChannelLabel,
  getDesktopInstallModeLabel,
  getDesktopUpdaterErrorToastKey,
  getDesktopUpdaterHint,
  getDesktopUpdaterStatusLabel,
} from "./desktopUpdaterPresentation";

interface DesktopUpdatePanelProps {
  updater: DesktopUpdaterSnapshot;
  showEnvironment?: boolean;
}

function formatCheckedAt(value: string | null): string {
  if (!value) {
    return uiI18n.t("neverChecked", { ns: "interaction" });
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return uiI18n.t("recentlyChecked", { ns: "interaction" });
  }
  return parsed.toLocaleString(uiI18n.resolvedLanguage, { hour12: false });
}

export default function DesktopUpdatePanel({ updater, showEnvironment = true }: DesktopUpdatePanelProps) {
  useUiTranslation("layout");
  const [isBusy, setIsBusy] = useState(false);
  const showDownloadButton = updater.status === "update-available";
  const showInstallButton = updater.status === "downloaded";
  const showCheckButton = updater.status !== "downloading" && !showDownloadButton && !showInstallButton;

  const runAction = async (action: "check" | "install") => {
    setIsBusy(true);
    try {
      if (action === "install") {
        await quitAndInstallDesktopUpdate();
      } else {
        await checkForDesktopUpdates(updater.status === "update-available" ? updater.availableVersion : null);
      }
    } catch {
      if (action === "install") {
        toast.error(uiI18n.t("restartFailed", { ns: "interaction" }));
      } else {
        const latestSnapshot = await getDesktopUpdaterSnapshot().catch(() => null);
        toast.error(uiI18n.t(getDesktopUpdaterErrorToastKey(latestSnapshot?.errorCode ?? updater.errorCode), { ns: "interaction" }));
      }
    } finally {
      setIsBusy(false);
    }
  };

  const openReleasesPage = async () => {
    try {
      await openDesktopReleasesPage(updater.releaseUrl);
    } catch {
      toast.error(uiI18n.t("openReleasesFailed", { ns: "interaction" }));
    }
  };

  const exportLogs = async () => {
    try {
      const filePath = await bundleDesktopLogs();
      if (filePath) toast.success(uiI18n.t("logsSaved", { ns: "interaction" }));
    } catch {
      toast.error(uiI18n.t("logsFailed", { ns: "interaction" }));
    }
  };

  return (
    <div className="space-y-4">
      {showEnvironment ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{getDesktopInstallModeLabel(updater)}</Badge>
          <Badge variant="outline">{getDesktopChannelLabel(updater.channel)}</Badge>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-muted/25 p-3">
          <div className="text-xs text-muted-foreground">{uiI18n.t("localVersion", {ns: "layout"})}</div>
          <div className="mt-1 font-semibold">
            {formatAppDisplayVersion(updater.currentVersion, {
              channel: APP_BUILD_CHANNEL || updater.channel,
              sha: APP_BUILD_SHA,
            })}
          </div>
        </div>
        <div className="rounded-xl border bg-muted/25 p-3">
          <div className="text-xs text-muted-foreground">{uiI18n.t("updateStatus", {ns: "layout"})}</div>
          <div className="mt-1 font-semibold">{getDesktopUpdaterStatusLabel(updater.status)}</div>
        </div>
        <div className="rounded-xl border bg-muted/25 p-3">
          <div className="text-xs text-muted-foreground">{uiI18n.t("availableVersion", {ns: "layout"})}</div>
          <div className="mt-1 font-semibold">
            {updater.availableVersion ? formatDesktopVersion(updater.availableVersion) : "—"}
          </div>
        </div>
      </div>

      <div className="rounded-xl border bg-muted/20 p-4">
        <p className="text-sm leading-6 text-muted-foreground">{getDesktopUpdaterHint(updater)}</p>
        {typeof updater.progressPercent === "number" ? (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{uiI18n.t("downloadProgress", {ns: "layout"})}</span>
              <span>{Math.round(updater.progressPercent)}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{ width: `${Math.max(0, Math.min(100, updater.progressPercent))}%` }}
              />
            </div>
          </div>
        ) : null}
        <div className="mt-3 text-xs text-muted-foreground"><UiText namespace="layout" messageKey="checkTime" values={{value1: (formatCheckedAt(updater.lastCheckedAt))}} /></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" onClick={() => void exportLogs()}>{uiI18n.t("downloadRecentLogs", {ns: "layout"})}</Button>
        {showCheckButton ? (
          <Button
            type="button"
            variant={updater.status === "error" ? "default" : "outline"}
            disabled={isBusy || updater.status === "checking" || !updater.isSupported}
            onClick={() => void runAction("check")}
          >
            <RefreshCw className={cn("h-4 w-4", updater.status === "checking" && "animate-spin")} aria-hidden="true" />
            {updater.status === "checking"
              ? uiI18n.t("checking", {ns: "layout"})
              : updater.status === "error" || updater.status === "not-available"
                ? uiI18n.t("recheck", {ns: "layout"})
                : uiI18n.t("checkForUpdates", {ns: "layout"})}
          </Button>
        ) : null}
        {showDownloadButton ? (
          <Button type="button" disabled={isBusy} onClick={() => void runAction("check")}>
            <Download className="h-4 w-4" aria-hidden="true" />
            {uiI18n.t("downloadUpdate", {ns: "layout"})}</Button>
        ) : null}
        {showInstallButton ? (
          <Button type="button" disabled={isBusy || !updater.canInstall} onClick={() => void runAction("install")}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            {uiI18n.t("saveAndRestartInstall", {ns: "layout"})}</Button>
        ) : null}
        {updater.status === "error" ? (
          <Button type="button" variant="outline" disabled={isBusy} onClick={() => void openReleasesPage()}>
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            {uiI18n.t("openGithubReleases", { ns: "layout" })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
