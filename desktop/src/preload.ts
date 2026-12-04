import { contextBridge, ipcRenderer } from "electron";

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
        // The handler reads one in-memory value; no disk or service work blocks preload.
        const uiLocale: unknown = ipcRenderer.sendSync("desktop:get-ui-locale");
        if (uiLocale === "en" || uiLocale === "zh-CN") return { ...config, uiLocale };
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
  setUiLocale: (locale: "zh-CN" | "en") => ipcRenderer.invoke("desktop:set-ui-locale", locale),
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
  subscribeUpdaterStatus: (listener: (snapshot: unknown) => void) => {
    const wrappedListener = (_event: unknown, snapshot: unknown) => {
      listener(snapshot);
    };
    ipcRenderer.on(UPDATER_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(UPDATER_CHANNEL, wrappedListener);
    };
  },
  checkForUpdates: () => ipcRenderer.invoke("desktop:check-for-updates"),
  quitAndInstall: () => ipcRenderer.invoke("desktop:quit-and-install"),
  openLogsDirectory: () => ipcRenderer.invoke("desktop:open-logs-directory"),
  copyLogPath: () => ipcRenderer.invoke("desktop:copy-log-path"),
  bundleLogs: () => ipcRenderer.invoke("desktop:bundle-logs"),
  restartApp: () => ipcRenderer.invoke("desktop:restart-app"),
  importLegacyDatabase: (options?: { preferSuggested?: boolean }) =>
    ipcRenderer.invoke("desktop:import-legacy-database", options),
});
