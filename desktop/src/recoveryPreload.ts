import { contextBridge, ipcRenderer } from "electron";

// Sandboxed recovery preload must never require local modules so it stays usable
// even if the main renderer or main preload fails to load.
const RECOVERY_STATE_CHANNEL = "desktop:recovery-state-changed";

contextBridge.exposeInMainWorld("__AI_NOVEL_RECOVERY__", {
  ready: () => ipcRenderer.send("desktop:recovery-ready"),
  getState: () => ipcRenderer.invoke("desktop:recovery-get-state"),
  subscribe: (listener: (state: unknown) => void) => {
    const wrapped = (_event: unknown, state: unknown) => {
      listener(state);
    };
    ipcRenderer.on(RECOVERY_STATE_CHANNEL, wrapped);
    return () => {
      ipcRenderer.removeListener(RECOVERY_STATE_CHANNEL, wrapped);
    };
  },
  checkForUpdates: () => ipcRenderer.invoke("desktop:recovery-check-updates"),
  downloadAndInstallUpdate: (version: string) => ipcRenderer.invoke("desktop:recovery-download-and-install", version),
  openDownloadPage: (url?: string) => ipcRenderer.invoke("desktop:recovery-open-download-page", url),
  restartApp: () => ipcRenderer.invoke("desktop:restart-app"),
  openDataDirectory: () => ipcRenderer.invoke("desktop:recovery-open-data-directory"),
  openLogsDirectory: () => ipcRenderer.invoke("desktop:open-logs-directory"),
  bundleLogs: () => ipcRenderer.invoke("desktop:bundle-logs"),
  exitApp: () => ipcRenderer.invoke("desktop:recovery-exit-app"),
});
