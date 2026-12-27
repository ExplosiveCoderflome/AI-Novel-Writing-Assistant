import { contextBridge, ipcRenderer } from "electron";
import type { DesktopUiLocale } from "./runtime/locale/contract";

// Sandboxed preload cannot require local modules. Keep this list checked against the generated locale type.
const UI_LOCALES = { "zh-CN": true, en: true } satisfies Record<DesktopUiLocale, true>;
const BOOTSTRAP_CHANNEL = "desktop:bootstrap-state-changed";
const UPDATER_CHANNEL = "desktop:updater-state-changed";

function readRuntimeConfig(): unknown {
  const rawConfig = process.env.AI_NOVEL_DESKTOP_RUNTIME?.trim();
  if (!rawConfig) {
    return {};
  }

  try {
    const config: unknown = JSON.parse(rawConfig);
    if (config && typeof config === "object" && "mode" in config && config.mode === "desktop") {
      try {
        // Both handlers read in-memory preferences only, including on renderer reload.
        const uiLocale: unknown = ipcRenderer.sendSync("desktop:get-ui-locale");
        const uiFontSize: unknown = ipcRenderer.sendSync("desktop:get-ui-font-size");
        return {
          ...config,
          ...(typeof uiLocale === "string" && Object.hasOwn(UI_LOCALES, uiLocale) ? { uiLocale } : {}),
          uiFontSize,
        };
      } catch { /* Keep the initial runtime preference if native IPC is unavailable. */ }
    }
    return config;
  } catch {
    return {};
  }
}

contextBridge.exposeInMainWorld("__AI_NOVEL_RUNTIME__", readRuntimeConfig());
contextBridge.exposeInMainWorld("__AI_NOVEL_DESKTOP__", {
  getDismissedOnboardingTips: (): Promise<string[]> => ipcRenderer.invoke("desktop:get-dismissed-onboarding-tips"),
  dismissOnboardingTip: (storageKey: string): Promise<string[]> => ipcRenderer.invoke("desktop:dismiss-onboarding-tip", storageKey),
  setUiLocale: (locale: DesktopUiLocale) => ipcRenderer.invoke("desktop:set-ui-locale", locale),
  setUiFontSize: (size: import("./runtime/locale").DesktopUiFontSize) => ipcRenderer.invoke("desktop:set-ui-font-size", size),
  getBootstrapSnapshot: () => ipcRenderer.invoke("desktop:get-bootstrap-snapshot"),
  getDataImportSnapshot: () => ipcRenderer.invoke("desktop:get-data-import-snapshot"),
  subscribeBootstrapState: (listener: (snapshot: unknown) => void) => {
    const wrappedListener = (_event: unknown, snapshot: unknown) => {
      listener(snapshot);
    };
    ipcRenderer.on(BOOTSTRAP_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(BOOTSTRAP_CHANNEL, wrappedListener);
    };
  },
  notifyRendererReady: () => {
    ipcRenderer.send("desktop:renderer-ready");
  },
  notifyAppShellReady: () => {
    ipcRenderer.send("desktop:app-shell-ready");
  },
  getUpdaterSnapshot: () => ipcRenderer.invoke("desktop:get-updater-snapshot"),
  getLanAccessSnapshot: () => ipcRenderer.invoke("desktop:get-lan-access-snapshot"),
  setLanAccessEnabled: (enabled: boolean) => ipcRenderer.invoke("desktop:set-lan-access-enabled", enabled),
  getDiagnosticsSnapshot: () => ipcRenderer.invoke("desktop:get-diagnostics-snapshot"),
  setDiagnosticsEnabled: (enabled: boolean) => ipcRenderer.invoke("desktop:set-diagnostics-enabled", enabled),
  openExternalUrl: (url: string) => ipcRenderer.invoke("desktop:open-external-url", url),
  subscribeUpdaterStatus: (listener: (snapshot: unknown) => void) => {
    const wrappedListener = (_event: unknown, snapshot: unknown) => {
      listener(snapshot);
    };
    ipcRenderer.on(UPDATER_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(UPDATER_CHANNEL, wrappedListener);
    };
  },
  checkForUpdates: (approvedVersion?: string | null) => ipcRenderer.invoke("desktop:check-for-updates", approvedVersion),
  openReleasesPage: () => ipcRenderer.invoke("desktop:open-releases-page"),
  quitAndInstall: () => ipcRenderer.invoke("desktop:quit-and-install"),
  openLogsDirectory: () => ipcRenderer.invoke("desktop:open-logs-directory"),
  copyLogPath: () => ipcRenderer.invoke("desktop:copy-log-path"),
  bundleLogs: () => ipcRenderer.invoke("desktop:bundle-logs"),
  restartApp: () => ipcRenderer.invoke("desktop:restart-app"),
  importLegacyDatabase: (options?: { preferSuggested?: boolean }) =>
    ipcRenderer.invoke("desktop:import-legacy-database", options),
  getDataBackupSnapshot: () => ipcRenderer.invoke("desktop:get-data-backup-snapshot"),
  saveExportFile: (input: { content: Uint8Array; fileName: string }) => ipcRenderer.invoke("desktop:save-export-file", input),
  exportDataBackup: () => ipcRenderer.invoke("desktop:export-data-backup"),
  importDataBackup: () => ipcRenderer.invoke("desktop:import-data-backup"),
  openDataBackupDirectory: () => ipcRenderer.invoke("desktop:open-data-backup-directory"),
});
