import { useEffect, useState } from "react";
import { APP_RUNTIME } from "./constants";

export type DesktopBootstrapState = "launching" | "starting-server" | "loading-ui" | "ready" | "error";
export type DesktopUpdaterStatus =
  | "disabled"
  | "idle"
  | "checking"
  | "update-available"
  | "downloading"
  | "downloaded"
  | "not-available"
  | "error";

export interface DesktopBootstrapSnapshot {
  state: DesktopBootstrapState;
  stage: string;
  title: string;
  detail: string;
  logDir: string;
  logFile: string;
  updatedAt: string;
  canRetry: boolean;
}

export type DesktopUpdaterErrorCode = "manifest-missing" | "network" | "unknown";

export interface DesktopUpdaterSnapshot {
  status: DesktopUpdaterStatus;
  message: string;
  currentVersion: string;
  availableVersion: string | null;
  progressPercent: number | null;
  bytesPerSecond: number | null;
  channel: string;
  isPortable: boolean;
  isPackaged: boolean;
  isSupported: boolean;
  canInstall: boolean;
  errorCode?: DesktopUpdaterErrorCode | null;
  releaseUrl?: string | null;
  updatedAt: string;
  lastCheckedAt: string | null;
}

export interface DesktopDataImportSnapshot {
  currentDatabasePath: string;
  currentDatabaseLikelyFresh: boolean;
  suggestedSourcePath: string | null;
  suggestedSourceLabel: string | null;
  backupDirectory: string;
}

export interface DesktopDataImportResult {
  scheduled: boolean;
  cancelled: boolean;
  sourcePath?: string;
}

export interface DesktopDataBackupSnapshot {
  appDataDir: string;
  databasePath: string;
  databaseExists: boolean;
  databaseBytes: number;
  novelCount: number;
  outlineCount: number;
  imageFileCount: number;
  imageBytes: number;
  dataStorageFileCount: number;
  backupDirectory: string;
}

export interface DesktopDataBackupExportResult {
  cancelled: boolean;
  filePath?: string;
  archiveBytes?: number;
  exportedAt?: string;
  novelCount?: number;
  outlineCount?: number;
  imageFileCount?: number;
  dataStorageFileCount?: number;
}

export interface DesktopDataBackupImportResult {
  scheduled: boolean;
  cancelled: boolean;
  sourcePath?: string;
}

export interface DesktopLanAccessSnapshot {
  supported: boolean;
  enabled: boolean;
  running: boolean;
  restartRequired: boolean;
  url: string | null;
  accessToken: string | null;
}

export interface DesktopDiagnosticsSnapshot {
  enabled: boolean;
  sentryConfigured: boolean;
  active: boolean;
  release: string;
  platform: string;
}

const DEFAULT_BOOTSTRAP_SNAPSHOT: DesktopBootstrapSnapshot = {
  state: "launching",
  stage: "launching",
  title: "正在启动桌面工作区",
  detail: "正在准备桌面本地运行时。",
  logDir: "",
  logFile: "",
  updatedAt: "",
  canRetry: false,
};

export const DEFAULT_DESKTOP_RELEASES_URL =
  "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest";

const DEFAULT_UPDATER_SNAPSHOT: DesktopUpdaterSnapshot = {
  status: "disabled",
  message: "当前运行环境无法使用桌面版更新。",
  currentVersion: "0.0.0",
  availableVersion: null,
  progressPercent: null,
  bytesPerSecond: null,
  channel: "beta",
  isPortable: false,
  isPackaged: false,
  isSupported: false,
  canInstall: false,
  errorCode: null,
  releaseUrl: null,
  updatedAt: "",
  lastCheckedAt: null,
};

function getDesktopBridge() {
  if (typeof window === "undefined" || APP_RUNTIME !== "desktop") {
    return null;
  }

  return window.__AI_NOVEL_DESKTOP__ ?? null;
}

export async function saveDesktopExportFile(blob: Blob, fileName: string) {
  const bridge = getDesktopBridge();
  if (!bridge?.saveExportFile) return null;
  const content = new Uint8Array(await blob.arrayBuffer());
  return bridge.saveExportFile({ content, fileName });
}

export function notifyDesktopRendererReady(): void {
  getDesktopBridge()?.notifyRendererReady?.();
}

export function notifyDesktopAppShellReady(): void {
  getDesktopBridge()?.notifyAppShellReady?.();
}

export async function checkForDesktopUpdates(approvedVersion?: string | null): Promise<void> {
  await getDesktopBridge()?.checkForUpdates?.(approvedVersion);
}

export async function getDesktopUpdaterSnapshot(): Promise<DesktopUpdaterSnapshot | null> {
  return getDesktopBridge()?.getUpdaterSnapshot?.() ?? null;
}

export async function openDesktopReleasesPage(fallbackUrl?: string | null): Promise<void> {
  const bridge = getDesktopBridge();
  if (bridge?.openReleasesPage) {
    await bridge.openReleasesPage();
    return;
  }
  if (typeof window !== "undefined") {
    window.open(fallbackUrl?.trim() || DEFAULT_DESKTOP_RELEASES_URL, "_blank", "noopener,noreferrer");
  }
}

export async function quitAndInstallDesktopUpdate(): Promise<void> {
  await getDesktopBridge()?.quitAndInstall?.();
}

export async function openDesktopLogsDirectory(): Promise<void> {
  await getDesktopBridge()?.openLogsDirectory?.();
}

export async function copyDesktopLogPath(): Promise<string | undefined> {
  return getDesktopBridge()?.copyLogPath?.();
}

export async function bundleDesktopLogs(): Promise<string | null> {
  return getDesktopBridge()?.bundleLogs?.() ?? null;
}

export async function restartDesktopApp(): Promise<void> {
  await getDesktopBridge()?.restartApp?.();
}

export async function getDesktopDataImportSnapshot(): Promise<DesktopDataImportSnapshot | null> {
  return getDesktopBridge()?.getDataImportSnapshot?.() ?? null;
}

export async function importDesktopLegacyDatabase(options?: { preferSuggested?: boolean }): Promise<DesktopDataImportResult | null> {
  return getDesktopBridge()?.importLegacyDatabase?.(options) ?? null;
}

export async function getDesktopDataBackupSnapshot(): Promise<DesktopDataBackupSnapshot | null> {
  return getDesktopBridge()?.getDataBackupSnapshot?.() ?? null;
}

export async function exportDesktopDataBackup(): Promise<DesktopDataBackupExportResult | null> {
  return getDesktopBridge()?.exportDataBackup?.() ?? null;
}

export async function importDesktopDataBackup(): Promise<DesktopDataBackupImportResult | null> {
  return getDesktopBridge()?.importDataBackup?.() ?? null;
}

export async function openDesktopDataBackupDirectory(): Promise<void> {
  await getDesktopBridge()?.openDataBackupDirectory?.();
}

export async function getDesktopLanAccessSnapshot(): Promise<DesktopLanAccessSnapshot | null> {
  return getDesktopBridge()?.getLanAccessSnapshot?.() ?? null;
}

export async function setDesktopLanAccessEnabled(enabled: boolean): Promise<DesktopLanAccessSnapshot | null> {
  return getDesktopBridge()?.setLanAccessEnabled?.(enabled) ?? null;
}

export async function getDesktopDiagnosticsSnapshot(): Promise<DesktopDiagnosticsSnapshot | null> {
  return getDesktopBridge()?.getDiagnosticsSnapshot?.() ?? null;
}

export async function setDesktopDiagnosticsEnabled(enabled: boolean): Promise<DesktopDiagnosticsSnapshot | null> {
  return getDesktopBridge()?.setDiagnosticsEnabled?.(enabled) ?? null;
}

export async function openDesktopExternalUrl(url: string): Promise<boolean> {
  const bridge = getDesktopBridge();
  if (!bridge?.openExternalUrl) {
    return false;
  }
  const result = await bridge.openExternalUrl(url);
  return Boolean(result?.opened);
}

export function useDesktopBootstrap(): DesktopBootstrapSnapshot {
  const [snapshot, setSnapshot] = useState<DesktopBootstrapSnapshot>(DEFAULT_BOOTSTRAP_SNAPSHOT);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.getBootstrapSnapshot) {
      return undefined;
    }

    let cancelled = false;

    void bridge.getBootstrapSnapshot().then((nextSnapshot) => {
      if (!cancelled && nextSnapshot) {
        setSnapshot(nextSnapshot);
      }
    });

    const unsubscribe = bridge.subscribeBootstrapState?.((nextSnapshot) => {
      if (!cancelled && nextSnapshot) {
        setSnapshot(nextSnapshot);
      }
    });

    return () => {
      cancelled = true;
      if (typeof unsubscribe === "function") {
        unsubscribe();
      }
    };
  }, []);

  return snapshot;
}

export function useDesktopUpdater(): DesktopUpdaterSnapshot {
  const [snapshot, setSnapshot] = useState<DesktopUpdaterSnapshot>(DEFAULT_UPDATER_SNAPSHOT);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.getUpdaterSnapshot) {
      return undefined;
    }

    let cancelled = false;

    void bridge.getUpdaterSnapshot().then((nextSnapshot) => {
      if (!cancelled && nextSnapshot) {
        setSnapshot(nextSnapshot);
      }
    });

    const unsubscribe = bridge.subscribeUpdaterStatus?.((nextSnapshot) => {
      if (!cancelled && nextSnapshot) {
        setSnapshot(nextSnapshot);
      }
    });

    return () => {
      cancelled = true;
      if (typeof unsubscribe === "function") {
        unsubscribe();
      }
    };
  }, []);

  return snapshot;
}
