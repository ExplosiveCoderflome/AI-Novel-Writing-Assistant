import type { DesktopUpdaterSnapshot } from "@/lib/desktop";
import { i18n } from "@/i18n";

export function formatDesktopVersion(version: string): string {
  const trimmed = version.trim();
  if (!trimmed || trimmed === "0.0.0") {
    return "v0.0.0";
  }
  return trimmed.startsWith("v") ? trimmed : `v${trimmed}`;
}

export function getDesktopUpdaterStatusLabel(status: DesktopUpdaterSnapshot["status"]): string {
  switch (status) {
    case "disabled":
      return i18n.t("presentation.updaterStates.disabled", {ns:"layout"});
    case "idle":
      return i18n.t("presentation.updaterStates.idle", {ns:"layout"});
    case "checking":
      return i18n.t("presentation.updaterStates.checking", {ns:"layout"});
    case "update-available":
      return i18n.t("presentation.updaterStates.update-available", {ns:"layout"});
    case "downloading":
      return i18n.t("presentation.updaterStates.downloading", {ns:"layout"});
    case "downloaded":
      return i18n.t("presentation.updaterStates.downloaded", {ns:"layout"});
    case "not-available":
      return i18n.t("presentation.updaterStates.not-available", {ns:"layout"});
    case "error":
      return i18n.t("presentation.updaterStates.error", {ns:"layout"});
    default:
      return status;
  }
}

export function getDesktopUpdaterHint(updater: DesktopUpdaterSnapshot): string {
  if (!updater.isSupported) {
    if (updater.isPortable) {
      return i18n.t("presentation.updaterHints.portable", {ns:"layout"});
    }
    if (!updater.isPackaged) {
      return i18n.t("presentation.updaterHints.development", {ns:"layout"});
    }
    return i18n.t("presentation.updaterHints.unavailable", {ns:"layout"});
  }

  switch (updater.status) {
    case "idle":
      return i18n.t("presentation.updaterHints.idle", {ns:"layout"});
    case "checking":
      return i18n.t("presentation.updaterHints.checking", {ns:"layout"});
    case "update-available":
      return i18n.t("presentation.updaterHints.available", {ns:"layout", version:updater.availableVersion ? formatDesktopVersion(updater.availableVersion) : i18n.t("newVersion", {ns:"desktop"})});
    case "downloading":
      return i18n.t("presentation.updaterHints.downloading", {ns:"layout"});
    case "downloaded":
      return i18n.t("presentation.updaterHints.downloaded", {ns:"layout"});
    case "not-available":
      return i18n.t("presentation.updaterHints.current", {ns:"layout"});
    case "error":
      if (updater.errorCode === "manifest-missing") {
        return i18n.t("presentation.updaterHints.errorManifestMissing", { ns: "layout" });
      }
      if (updater.errorCode === "network") {
        return i18n.t("presentation.updaterHints.errorNetwork", { ns: "layout" });
      }
      if (updater.errorCode === "unknown") {
        return i18n.t("presentation.updaterHints.errorUnknown", { ns: "layout" });
      }
      return i18n.t("presentation.updaterHints.error", {ns:"layout"});
    default:
      return i18n.t("presentation.updaterHints.default", {ns:"layout"});
  }
}

export function getDesktopUpdaterErrorToastKey(
  errorCode?: DesktopUpdaterSnapshot["errorCode"],
): "updateManifestMissing" | "updateNetworkFailed" | "updateFailed" {
  if (errorCode === "manifest-missing") {
    return "updateManifestMissing";
  }
  if (errorCode === "network") {
    return "updateNetworkFailed";
  }
  return "updateFailed";
}

export function getDesktopInstallModeLabel(updater: DesktopUpdaterSnapshot): string {
  if (updater.isPortable) {
    return i18n.t("presentation.installModes.portable", {ns:"layout"});
  }
  if (!updater.isPackaged) {
    return i18n.t("presentation.installModes.development", {ns:"layout"});
  }
  return i18n.t("presentation.installModes.installed", {ns:"layout"});
}

export function getDesktopChannelLabel(channel: string): string {
  if (channel === "beta") return i18n.t("presentation.channels.beta", { ns: "layout" });
  if (channel === "latest" || channel === "release") return i18n.t("presentation.channels.latest", { ns: "layout" });
  return i18n.t("presentation.channels.other", { ns: "layout", channel });
}

export function getDesktopUpdateBadgeLabel(updater: DesktopUpdaterSnapshot, currentVersion: string): string {
  switch(updater.status) {
    case "downloaded": return i18n.t("presentation.badge.restart", {ns:"layout"});
    case "update-available": return i18n.t("presentation.badge.available", {ns:"layout"});
    case "downloading": return i18n.t("presentation.badge.downloading", {ns:"layout",percent:Math.round(updater.progressPercent ?? 0)});
    case "checking": return i18n.t("presentation.badge.checking", {ns:"layout"});
    default: return currentVersion;
  }
}
