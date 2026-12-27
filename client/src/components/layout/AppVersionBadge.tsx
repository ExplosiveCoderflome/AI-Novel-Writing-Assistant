import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Download, RefreshCw, RotateCw } from "lucide-react";
import { formatAppDisplayVersion } from "@ai-novel/shared/diagnostics";
import { APP_BUILD_CHANNEL, APP_BUILD_SHA, APP_DISPLAY_VERSION, APP_RUNTIME, APP_VERSION } from "@/lib/constants";
import { useDesktopUpdater } from "@/lib/desktop";
import { cn } from "@/lib/utils";
import DesktopReleaseNotesDialog from "./DesktopReleaseNotesDialog";
import DesktopUpdateDialog from "./DesktopUpdateDialog";
import { getDesktopUpdateBadgeLabel } from "./desktopUpdaterPresentation";

interface AppVersionBadgeProps {
  className?: string;
}

export default function AppVersionBadge({ className }: AppVersionBadgeProps) {
  useUiTranslation("layout");
  const updater = useDesktopUpdater();
  const versionLabel = APP_DISPLAY_VERSION;
  const isDesktop = APP_RUNTIME === "desktop";
  const baseDesktopVersion = updater.currentVersion === "0.0.0" ? APP_VERSION : updater.currentVersion;
  const currentDesktopVersion = formatAppDisplayVersion(baseDesktopVersion, {
    channel: APP_BUILD_CHANNEL || updater.channel,
    sha: APP_BUILD_SHA,
  });

  if (isDesktop) {
    const isAvailable = updater.status === "update-available";
    const isDownloaded = updater.status === "downloaded";
    const isDownloading = updater.status === "downloading";
    const isChecking = updater.status === "checking";
    const label = getDesktopUpdateBadgeLabel(updater, currentDesktopVersion);
    const Icon = isDownloaded ? RotateCw : isAvailable || isDownloading ? Download : isChecking ? RefreshCw : null;

    return (
      <DesktopUpdateDialog
        trigger={(
          <button
            type="button"
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isAvailable || isDownloaded
                ? "border-amber-400/70 bg-amber-100 text-amber-900 hover:bg-amber-200"
                : "border-border/70 bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
              className,
            )}
            title={uiI18n.t("openVersionAndUpdates", {ns: "layout"})}
            aria-label={uiI18n.t("openVersionAndUpdatesLabel", {ns: "layout", label: uiTextValue((label), "template")})}
          >
            {Icon ? <Icon className={cn("h-3 w-3", isChecking && "animate-spin")} aria-hidden="true" /> : null}
            {label}
            {isAvailable || isDownloaded ? <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" /> : null}
          </button>
        )}
      />
    );
  }

  const title = uiI18n.t("presentation.release.title", { ns: "layout" });
  return (
    <DesktopReleaseNotesDialog trigger={(
      <button
        type="button"
        className={cn(
          "shrink-0 rounded-md border border-border/70 bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
        title={title}
        aria-label={`${title} ${versionLabel}`}
      >
        {versionLabel}
      </button>
    )} />
  );
}
