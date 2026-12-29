import { useEffect, useState } from "react";
import { Download, ExternalLink, RefreshCw, RotateCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  checkForDesktopUpdates,
  copyDesktopLogPath,
  openDesktopLogsDirectory,
  openDesktopReleasesPage,
  restartDesktopApp,
  quitAndInstallDesktopUpdate,
  bundleDesktopLogs,
  type DesktopBootstrapSnapshot,
  type DesktopUpdaterSnapshot,
  useDesktopUpdater,
} from "@/lib/desktop";
import { formatAppDisplayVersion } from "@ai-novel/shared/diagnostics";
import { APP_BUILD_CHANNEL, APP_BUILD_SHA } from "@/lib/constants";
import { cn } from "@/lib/utils";
import AppLaunchScreen from "./AppLaunchScreen";
import LanguageSelect from "@/components/i18n/LanguageSelect";
import { formatDateTime, i18n, useTranslation } from "@/i18n";

interface DesktopBootstrapShellProps {
  snapshot: DesktopBootstrapSnapshot;
  overlay?: boolean;
  fading?: boolean;
}

const SLOW_START_THRESHOLD_MS = 5000;

function resolveBootstrapProgressPercent(snapshot: DesktopBootstrapSnapshot): number {
  switch (snapshot.state) {
    case "launching":
      return snapshot.stage === "splash-shown" ? 28 : 18;
    case "starting-server":
      return 62;
    case "loading-ui":
      return 90;
    case "ready":
      return 100;
    default:
      return 100;
  }
}

function resolveStateLabel(snapshot: DesktopBootstrapSnapshot): string {
  return i18n.t(`states.${snapshot.state}`, {ns: "desktop"});
}

function resolveStageLabel(snapshot: DesktopBootstrapSnapshot): string {
  switch (snapshot.stage) {
    case "launching":
      return i18n.t("stages.launching", {ns: "desktop"});
    case "app-ready":
      return i18n.t("stages.app-ready", {ns: "desktop"});
    case "splash-shown":
      return i18n.t("stages.splash-shown", {ns: "desktop"});
    case "server-starting":
      return i18n.t("stages.server-starting", {ns: "desktop"});
    case "server-healthy":
      return i18n.t("stages.server-healthy", {ns: "desktop"});
    case "renderer-ready":
      return i18n.t("stages.renderer-ready", {ns: "desktop"});
    case "main-window-shown":
      return i18n.t("stages.main-window-shown", {ns: "desktop"});
    case "error":
      return i18n.t("stages.error", {ns: "desktop"});
    default:
      return snapshot.stage;
  }
}

function resolveProgressHint(snapshot: DesktopBootstrapSnapshot): string {
  return i18n.t(`hints.${snapshot.state}`, {ns: "desktop"});
}

function resolveUpdaterStatusLabel(status: DesktopUpdaterSnapshot["status"]): string {
  return i18n.t(`updateStates.${status}`, {ns: "desktop"});
}

function resolveUpdaterHint(updater: DesktopUpdaterSnapshot, bootstrapState: DesktopBootstrapSnapshot["state"]): string {
  if (!updater.isSupported) {
    if (updater.isPortable) {
      return i18n.t("portableHint", {ns: "desktop"});
    }

    if (!updater.isPackaged) {
      return i18n.t("developmentHint", {ns: "desktop"});
    }

    return updater.message || i18n.t("updateUnavailable", {ns: "desktop"});
  }

  switch (updater.status) {
    case "idle":
      return bootstrapState === "error"
        ? i18n.t("startupRecoveryHint", {ns: "desktop"})
        : i18n.t("updateIdleHint", {ns: "desktop"});
    case "checking":
      return i18n.t("updateCheckingHint", {ns: "desktop"});
    case "update-available":
      return i18n.t("updateAvailableHint", {ns: "desktop", version: updater.availableVersion ?? i18n.t("newVersion", {ns: "desktop"})});
    case "downloading":
      return i18n.t("updateDownloadingHint", {ns: "desktop"});
    case "downloaded":
      return i18n.t("updateDownloadedHint", {ns: "desktop"});
    case "not-available":
      return i18n.t("updateCurrentHint", {ns: "desktop"});
    case "error":
      if (updater.errorCode === "manifest-missing") {
        return i18n.t("updateManifestMissingHint", { ns: "desktop" });
      }
      if (updater.errorCode === "network") {
        return i18n.t("updateNetworkFailedHint", { ns: "desktop" });
      }
      return updater.message || i18n.t("updateFailedHint", {ns: "desktop"});
    default:
      return updater.message;
  }
}

function formatSnapshotTime(value: string): string {
  if (!value) {
    return "-";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return formatDateTime(parsed, {
    hour12: false,
  });
}

function DesktopBootstrapUpdatePanel({ snapshot }: { snapshot: DesktopBootstrapSnapshot }) {
  const { t } = useTranslation(["desktop", "common"]);
  const updater = useDesktopUpdater();
  const [isBusy, setIsBusy] = useState(false);
  const isPromptingUpdate = updater.status === "update-available" || updater.status === "downloaded";
  const isCheckingOrDownloading = updater.status === "checking" || updater.status === "downloading";
  const showDownloadButton = updater.status === "update-available";
  const showInstallButton = updater.status === "downloaded";
  const showCheckButton = updater.isSupported && !showDownloadButton && !showInstallButton && updater.status !== "downloading";

  const runUpdaterAction = async (action: "check" | "install") => {
    setIsBusy(true);
    try {
      if (action === "install") {
        await quitAndInstallDesktopUpdate();
      } else {
        await checkForDesktopUpdates(updater.status === "update-available" ? updater.availableVersion : null);
      }
    } catch (error) {
      console.error("[desktop] updater action failed.", error);
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      className={cn(
        "rounded-2xl p-4 text-left",
        isPromptingUpdate
          ? "border border-warning/40 bg-warning/10"
          : "bg-muted/35",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground">{t("versionCheck")}</div>
        <Badge
          variant="outline"
          className={cn(
            "border-border bg-muted/60 text-foreground",
            isPromptingUpdate ? "border-warning/50 bg-warning/10 text-warning" : null,
          )}
        >
          {resolveUpdaterStatusLabel(updater.status)}
        </Badge>
      </div>

      <div className="mt-3 grid gap-2 text-sm text-muted-foreground">
        <div className="flex items-center justify-between gap-3">
          <span>{t("currentVersion")}</span>
          <span className="font-medium text-foreground">
            {formatAppDisplayVersion(updater.currentVersion, {
              channel: APP_BUILD_CHANNEL || updater.channel,
              sha: APP_BUILD_SHA,
            })}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span>{t("availableVersion")}</span>
          <span className="font-medium text-foreground">{updater.availableVersion ?? "-"}</span>
        </div>
        <div className="flex items-center justify-between gap-3 text-muted-foreground">
          <span>{t("checkedAt")}</span>
          <span className="font-medium text-foreground">{formatSnapshotTime(updater.lastCheckedAt ?? "")}</span>
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-border/60 bg-muted/35 px-4 py-3 text-sm leading-6 text-muted-foreground">
        {resolveUpdaterHint(updater, snapshot.state)}
        {typeof updater.progressPercent === "number" ? <> {t("downloadProgress", {percent: Math.round(updater.progressPercent)})}</> : null}
      </div>

      <div className="mt-4 flex flex-wrap gap-3">
        {showCheckButton ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="border-border bg-background text-foreground hover:bg-muted"
            disabled={isBusy || updater.status === "checking"}
            onClick={() => void runUpdaterAction("check")}
          >
            <RefreshCw className={cn("h-4 w-4", updater.status === "checking" ? "animate-spin" : null)} aria-hidden="true" />
            {updater.status === "checking" ? t("updateStates.checking") : updater.status === "error" || updater.status === "not-available" ? t("common:recheck") : t("checkUpdates")}
          </Button>
        ) : null}
        {showDownloadButton ? (
          <Button
            type="button"
            size="sm"
            className="bg-warning text-warning-foreground hover:bg-warning/90"
            disabled={isBusy || isCheckingOrDownloading}
            onClick={() => void runUpdaterAction("check")}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {t("downloadUpdate")}
          </Button>
        ) : null}
        {showInstallButton ? (
          <Button
            type="button"
            size="sm"
            className="bg-primary text-primary-foreground hover:bg-primary/90"
            disabled={isBusy || !updater.canInstall}
            onClick={() => void runUpdaterAction("install")}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            {t("restartInstall")}
          </Button>
        ) : null}
        {updater.status === "error" ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="border-border bg-background text-foreground hover:bg-muted"
            disabled={isBusy}
            onClick={() => void openDesktopReleasesPage(updater.releaseUrl)}
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            {t("openGithubReleases")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export default function DesktopBootstrapShell({ snapshot, overlay = false, fading = false }: DesktopBootstrapShellProps) {
  const { t } = useTranslation(["desktop", "navigation"]);
  const [isSlowStart, setIsSlowStart] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const isError = snapshot.state === "error";

  useEffect(() => {
    if (isError || snapshot.state === "ready") {
      return;
    }
    const timer = window.setTimeout(() => {
      setIsSlowStart(true);
    }, SLOW_START_THRESHOLD_MS);
    return () => window.clearTimeout(timer);
  }, [isError, snapshot.state]);

  const diagnosticsExpanded = isError || showDiagnostics;

  return (
    <AppLaunchScreen
      title={t(`titles.${snapshot.state}`)}
      description={isError ? snapshot.detail : resolveProgressHint(snapshot)}
      stageLabel={!isError ? resolveStageLabel(snapshot) : undefined}
      progressPercent={resolveBootstrapProgressPercent(snapshot)}
      tone={isError ? "error" : "default"}
      overlay={overlay}
      fading={fading}
      topRight={diagnosticsExpanded || isSlowStart ? <LanguageSelect compact /> : undefined}
      footer={isError ? (
        <>
          {snapshot.canRetry ? (
            <Button size="sm" onClick={() => void restartDesktopApp()}>{t("restart")}</Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={() => void bundleDesktopLogs()}>{t("downloadLogs")}</Button>
          <Button variant="outline" size="sm" onClick={() => void openDesktopLogsDirectory()}>{t("openLogs")}</Button>
          <Button variant="outline" size="sm" onClick={() => void copyDesktopLogPath()}>{t("copyLogPath")}</Button>
        </>
      ) : isSlowStart && !showDiagnostics ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => setShowDiagnostics(true)}>
          {t("showDiagnostics")}
        </Button>
      ) : undefined}
    >
      {isSlowStart && !isError ? (
        <p className="text-xs leading-5 text-muted-foreground">
          {t("slowStartupNotice")}
        </p>
      ) : null}

      {diagnosticsExpanded ? (
        <div className="mt-4 space-y-3 text-left">
          <div className="rounded-2xl bg-muted/35 p-4 text-xs leading-5 text-muted-foreground">
            <div className="flex items-center justify-between gap-2 text-foreground">
              <span className="font-medium">{t("startupStatus")}</span>
              <span>{resolveStateLabel(snapshot)} · {resolveStageLabel(snapshot)}</span>
            </div>
            <p className="mt-2 break-words">{snapshot.title} · {snapshot.detail}</p>
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
              <span>{t("updatedAt")}</span>
              <span className="tabular-nums">{formatSnapshotTime(snapshot.updatedAt)}</span>
            </div>
            {!isError ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => void bundleDesktopLogs()}>{t("downloadLogs")}</Button>
                <Button variant="outline" size="sm" onClick={() => void openDesktopLogsDirectory()}>{t("openLogs")}</Button>
                <Button variant="outline" size="sm" onClick={() => void copyDesktopLogPath()}>{t("copyLogPath")}</Button>
              </div>
            ) : null}
          </div>

          <DesktopBootstrapUpdatePanel snapshot={snapshot} />
        </div>
      ) : null}
    </AppLaunchScreen>
  );
}
