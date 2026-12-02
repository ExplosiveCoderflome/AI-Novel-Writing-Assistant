// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 ExplosiveCoderflome and contributors
// Additional terms under AGPL-3.0 section 7 apply. See NOTICE.
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createDatabaseImportRelaunchArgs,
  createSanitizedRelaunchArgs,
  extractPendingDatabaseImportPath,
  getDesktopDataImportSnapshot,
  importLegacyDatabaseFromPath,
  resolveSuggestedLegacyDatabasePath,
} from "./runtime/dataImport";
import { appendDesktopLog, cleanupDesktopLogs, logDesktopError } from "./runtime/logging";
import { resolveDesktopServerPort, startDesktopServer } from "./runtime/server";
import { configureDesktopAccessToken } from "./runtime/access";
import {
  isPortableDesktopRuntime,
  resolveDesktopAppDataDir,
  resolveDesktopLogsDir,
  resolveDesktopRuntimeConfig,
  resolveDesktopUpdateChannel,
  resolveDesktopWindowIcon,
  resolveRendererDevUrl,
  resolveRendererIndexHtml,
} from "./runtime/paths";
import {
  createBootstrapSnapshot,
  desktopBootstrapStore,
  desktopUpdaterStore,
} from "./runtime/state";
import { initializeDesktopUpdater, type DesktopUpdaterController } from "./runtime/updater";
import { createDesktopLogBundle } from "./runtime/logBundle";
import { createOnboardingTipStore } from "./runtime/preferences/onboardingTips";
import { createDesktopLocalePreference } from "./runtime/locale";

const APP_USER_MODEL_ID = "com.ai-novel.desktop";
const MAIN_WINDOW_BACKGROUND = "#08101f";
const BOOTSTRAP_CHANNEL = "desktop:bootstrap-state-changed";
const UPDATER_CHANNEL = "desktop:updater-state-changed";
const desktopLocale = createDesktopLocalePreference(resolveDesktopAppDataDir());
const nativeText = desktopLocale.text;

let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;
let stopServer: (() => Promise<void>) | null = null;
let updaterController: DesktopUpdaterController | null = null;
let rendererReady = false;
let appShellReady = false;
let serverHealthy = false;
let mainWindowShown = false;
let bootstrapFailed = false;
let initialUpdateCheckScheduled = false;

function relaunchApp(extraArgs?: string[]): void {
  app.relaunch({ args: extraArgs ?? createSanitizedRelaunchArgs() });
  app.exit(0);
}

function appendBootstrapStage(stage: string, detail: string): void {
  appendDesktopLog("desktop.bootstrap.stage", `${stage}: ${detail}`);
}

function broadcastToMainWindow(channel: string, payload: unknown): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(channel, payload);
}

function publishBootstrapSnapshot(): void {
  broadcastToMainWindow(BOOTSTRAP_CHANNEL, desktopBootstrapStore.getSnapshot());
}

function publishUpdaterSnapshot(): void {
  broadcastToMainWindow(UPDATER_CHANNEL, desktopUpdaterStore.getSnapshot());
}

function setBootstrapSnapshot(snapshot: ReturnType<typeof createBootstrapSnapshot>): void {
  desktopBootstrapStore.setSnapshot(snapshot);
}

function closeSplashWindow(): void {
  if (!splashWindow || splashWindow.isDestroyed()) {
    splashWindow = null;
    return;
  }

  splashWindow.close();
  splashWindow = null;
}

function initializeDesktopUpdaterController(): void {
  if (updaterController) {
    return;
  }

  updaterController = initializeDesktopUpdater({
    currentVersion: app.getVersion(),
    updateChannel: resolveDesktopUpdateChannel(),
    isPackaged: app.isPackaged,
    isPortable: isPortableDesktopRuntime(),
  });
}

function maybeScheduleUpdateCheck(delayMs?: number): void {
  if (initialUpdateCheckScheduled || !updaterController) {
    return;
  }

  updaterController.scheduleInitialCheck(delayMs);
  initialUpdateCheckScheduled = true;
}

function updateBootstrapProgress(): void {
  if (bootstrapFailed) {
    return;
  }

  if (!serverHealthy) {
    setBootstrapSnapshot(createBootstrapSnapshot({
      state: "starting-server",
      stage: "server-starting",
      title: nativeText("startingEngine"),
      detail: rendererReady
        ? nativeText("waitingForEngine")
        : nativeText("preparingData"),
    }));
    return;
  }

  if (!appShellReady) {
    setBootstrapSnapshot(createBootstrapSnapshot({
      state: "loading-ui",
      stage: "server-healthy",
      title: nativeText("loadingWorkspace"),
      detail: nativeText("loadingWorkspaceDetail"),
    }));
    return;
  }

  setBootstrapSnapshot(createBootstrapSnapshot({
    state: "ready",
    stage: "main-window-shown",
    title: nativeText("workspaceReady"),
    detail: nativeText("workspaceReadyDetail"),
    canRetry: false,
  }));
  maybeScheduleUpdateCheck();
}

function showMainWindowIfReady(): void {
  if (!mainWindow || mainWindowShown || !rendererReady || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.show();
  mainWindow.focus();
  mainWindowShown = true;
  appendBootstrapStage(
    "main-window-shown",
    serverHealthy
      ? "主窗口已经显示。"
      : "主窗口已经显示，本地服务仍在继续启动中。",
  );
  closeSplashWindow();
  updateBootstrapProgress();
}

function createMainWindow(port: number): BrowserWindow {
  const runtimeConfig = resolveDesktopRuntimeConfig({
    port,
    isPackaged: app.isPackaged,
    appVersion: app.getVersion(),
    updateChannel: resolveDesktopUpdateChannel(),
  });
  runtimeConfig.accessToken = configureDesktopAccessToken(app.isPackaged);
  runtimeConfig.uiLocale = desktopLocale.get();
  process.env.AI_NOVEL_DESKTOP_RUNTIME = JSON.stringify(runtimeConfig);
  const windowIcon = resolveDesktopWindowIcon();

  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: MAIN_WINDOW_BACKGROUND,
    icon: windowIcon,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (runtimeConfig.accessToken) {
    window.webContents.session.webRequest.onBeforeSendHeaders({ urls: [`${runtimeConfig.apiBaseUrl}/*`] }, (details, callback) => {
      callback({ requestHeaders: { ...details.requestHeaders, Authorization: `Bearer ${runtimeConfig.accessToken}` } });
    });
  }

  window.webContents.on("did-finish-load", () => {
    publishBootstrapSnapshot();
    publishUpdaterSnapshot();
  });

  if (process.env.AI_NOVEL_DESKTOP_RENDERER_URL?.trim()) {
    void window.loadURL(resolveRendererDevUrl());
  } else if (!app.isPackaged) {
    void window.loadURL(resolveRendererDevUrl());
  } else {
    void window.loadFile(resolveRendererIndexHtml());
  }

  return window;
}

function createSplashHtml(): string {
  const brandMark = `
    <svg width="96" height="96" viewBox="0 0 96 96" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="desktopBrandGradient" x1="14" y1="12" x2="82" y2="84" gradientUnits="userSpaceOnUse">
          <stop stop-color="#1A5F7A" />
          <stop offset="1" stop-color="#122033" />
        </linearGradient>
      </defs>
      <rect x="8" y="8" width="80" height="80" rx="24" fill="url(#desktopBrandGradient)" />
      <path d="M48 18L67 37L48 78L29 37L48 18Z" fill="#F7F3EA" />
      <circle cx="48" cy="44" r="6" fill="#133246" />
      <path d="M38 59L48 67L58 59" stroke="#133246" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="69" cy="28" r="4.5" fill="#76E5FF" />
      <path d="M63 34L57 39" stroke="#76E5FF" stroke-width="4" stroke-linecap="round" />
      <circle cx="28" cy="65" r="3.5" fill="#F6B24C" />
      <path d="M34 60L39 54" stroke="#F6B24C" stroke-width="4" stroke-linecap="round" />
    </svg>
  `;

  return `<!DOCTYPE html>
  <html lang="${desktopLocale.get()}">
    <head>
      <meta charset="UTF-8" />
      <meta
        http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"
      />
      <title>${nativeText("appTitle")}</title>
      <style>
        :root {
          color-scheme: dark;
          font-family: "Segoe UI", "Microsoft YaHei UI", sans-serif;
        }

        body {
          margin: 0;
          min-height: 100vh;
          display: grid;
          place-items: center;
          background:
            radial-gradient(circle at top left, rgba(59, 130, 246, 0.18), transparent 42%),
            radial-gradient(circle at bottom right, rgba(245, 158, 11, 0.15), transparent 38%),
            linear-gradient(145deg, #08101f 0%, #122033 55%, #101d2e 100%);
          color: #f8fafc;
        }

        .panel {
          width: 100%;
          max-width: 420px;
          padding: 28px 32px;
          border-radius: 28px;
          background: rgba(7, 12, 24, 0.72);
          border: 1px solid rgba(148, 163, 184, 0.16);
          box-shadow: 0 20px 80px rgba(2, 6, 23, 0.45);
          text-align: center;
        }

        .title {
          margin: 18px 0 8px;
          font-size: 24px;
          font-weight: 700;
          letter-spacing: 0.01em;
        }

        .subtitle {
          margin: 0;
          color: rgba(226, 232, 240, 0.82);
          font-size: 14px;
          line-height: 1.6;
        }

        .meter {
          margin-top: 24px;
          height: 8px;
          width: 100%;
          border-radius: 999px;
          background: rgba(148, 163, 184, 0.18);
          overflow: hidden;
        }

        .meter > span {
          display: block;
          width: 44%;
          height: 100%;
          border-radius: inherit;
          background: linear-gradient(90deg, #76e5ff 0%, #f6b24c 100%);
          animation: travel 1.4s ease-in-out infinite;
          transform-origin: left center;
        }

        @keyframes travel {
          0% { transform: translateX(-85%); }
          50% { transform: translateX(120%); }
          100% { transform: translateX(230%); }
        }
      </style>
    </head>
    <body>
      <main class="panel">
        ${brandMark}
        <div class="title">${nativeText("appTitle")}</div>
        <p class="subtitle">${nativeText("splashDescription")}</p>
        <div class="meter"><span></span></div>
      </main>
    </body>
  </html>`;
}

function createSplashWindow(): BrowserWindow {
  const windowIcon = resolveDesktopWindowIcon();
  const window = new BrowserWindow({
    width: 500,
    height: 360,
    show: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    alwaysOnTop: true,
    title: "Biz Novel Studio",
    backgroundColor: MAIN_WINDOW_BACKGROUND,
    icon: windowIcon,
  });

  const splashUrl = `data:text/html;charset=UTF-8,${encodeURIComponent(createSplashHtml())}`;
  void window.loadURL(splashUrl);
  return window;
}

async function bootstrapDesktopApp(): Promise<void> {
  appendBootstrapStage("app-ready", "Electron app reported ready.");
  cleanupDesktopLogs();
  setBootstrapSnapshot(createBootstrapSnapshot({
    state: "launching",
    stage: "app-ready",
    title: nativeText("startingWorkspace"),
    detail: nativeText("openingWorkspace"),
    canRetry: false,
  }));

  splashWindow = createSplashWindow();
  appendBootstrapStage("splash-shown", "Startup splash is visible.");
  setBootstrapSnapshot(createBootstrapSnapshot({
    state: "launching",
    stage: "splash-shown",
    title: nativeText("startupVisible"),
    detail: nativeText("preparingResources"),
    canRetry: false,
  }));
  initializeDesktopUpdaterController();
  maybeScheduleUpdateCheck(1_000);

  const pendingImportPath = extractPendingDatabaseImportPath(process.argv);
  if (pendingImportPath) {
    appendDesktopLog("desktop.data-import", `Applying pending legacy database import from ${pendingImportPath}.`);
    setBootstrapSnapshot(createBootstrapSnapshot({
      state: "launching",
      stage: "splash-shown",
      title: nativeText("importingData"),
      detail: nativeText("importingDataDetail"),
      canRetry: false,
    }));
    importLegacyDatabaseFromPath(pendingImportPath);
  }

  const port = await resolveDesktopServerPort({ isPackaged: app.isPackaged });
  mainWindow = createMainWindow(port);
  mainWindow.on("closed", () => {
    mainWindow = null;
    mainWindowShown = false;
  });

  appendBootstrapStage("server-starting", `Starting desktop server on 127.0.0.1:${port}.`);
  updateBootstrapProgress();

  const server = await startDesktopServer({ isPackaged: app.isPackaged, port });
  stopServer = server.stop;
  serverHealthy = true;
  appendBootstrapStage("server-healthy", `Desktop server is healthy on 127.0.0.1:${server.port}.`);
  updateBootstrapProgress();
}

function focusExistingWindow(): void {
  const targetWindow = mainWindow ?? splashWindow;
  if (!targetWindow || targetWindow.isDestroyed()) {
    return;
  }

  if (targetWindow.isMinimized()) {
    targetWindow.restore();
  }
  targetWindow.show();
  targetWindow.focus();
}

async function showBootstrapFailureDialog(error: unknown): Promise<void> {
  const logFilePath = logDesktopError("desktop.main.bootstrap", error);
  const logDir = resolveDesktopLogsDir();
  const errorMessage = error instanceof Error ? error.message : String(error);
  const result = await dialog.showMessageBox({
    type: "error",
    title: nativeText("failureTitle"),
    message: nativeText("failureMessage"),
    detail: nativeText("failureDetail", {error: errorMessage, logDir, logFile: logFilePath}),
    buttons: [nativeText("openLogs"), nativeText("copyLogPath"), nativeText("exit")],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });

  if (result.response === 0) {
    await shell.openPath(logDir);
    return;
  }

  if (result.response === 1) {
    clipboard.writeText(logFilePath);
  }
}

function registerDesktopIpcHandlers(): void {
  const onboardingTips = createOnboardingTipStore(
    path.join(resolveDesktopAppDataDir(), "preferences", "onboarding-tips.json"),
  );
  ipcMain.handle("desktop:get-dismissed-onboarding-tips", () => onboardingTips.read());
  ipcMain.handle("desktop:dismiss-onboarding-tip", (_event, storageKey: unknown) => onboardingTips.dismiss(storageKey));
  ipcMain.on("desktop:get-ui-locale", (event: unknown) => {
    (event as { returnValue: unknown }).returnValue = desktopLocale.get();
  });
  ipcMain.handle("desktop:set-ui-locale", (_event, locale: unknown) => desktopLocale.set(locale));
  ipcMain.handle("desktop:get-bootstrap-snapshot", () => desktopBootstrapStore.getSnapshot());
  ipcMain.handle("desktop:get-updater-snapshot", () => desktopUpdaterStore.getSnapshot());
  ipcMain.handle("desktop:get-data-import-snapshot", () => getDesktopDataImportSnapshot());
  ipcMain.handle("desktop:check-for-updates", async () => {
    await updaterController?.checkForUpdates();
    return desktopUpdaterStore.getSnapshot();
  });
  ipcMain.handle("desktop:quit-and-install", () => {
    updaterController?.quitAndInstall();
    return true;
  });
  ipcMain.handle("desktop:open-logs-directory", () => shell.openPath(resolveDesktopLogsDir()));
  ipcMain.handle("desktop:copy-log-path", () => {
    const logPath = desktopBootstrapStore.getSnapshot().logFile;
    clipboard.writeText(logPath);
    return logPath;
  });
  ipcMain.handle("desktop:bundle-logs", async () => {
    const suggestedName = `Biz-Novel-Studio-logs-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;
    const result = await dialog.showSaveDialog({
      title: nativeText("saveLogBundle"),
      defaultPath: path.join(app.getPath("downloads"), suggestedName),
      filters: [{ name: nativeText("logArchive"), extensions: ["zip"] }],
    });
    if (result.canceled || !result.filePath) return null;
    const bootstrap = desktopBootstrapStore.getSnapshot();
    const updater = desktopUpdaterStore.getSnapshot();
    const summary = [
      "AI 小说创作工作台近期日志包摘要",
      `生成时间: ${new Date().toISOString()}`,
      `应用版本: ${app.getVersion()}`,
      `平台: ${process.platform} ${process.arch}`,
      `系统: ${os.release()}`,
      `更新通道: ${updater.channel}`,
      `更新状态: ${updater.status}`,
      `启动状态: ${bootstrap.state}`,
      `启动阶段: ${bootstrap.stage}`,
      `启动说明: ${bootstrap.detail}`,
    ].join("\n");
    const tempPath = createDesktopLogBundle(summary);
    try {
      await fs.promises.copyFile(tempPath, result.filePath);
      appendDesktopLog("desktop.logs.bundle", `Saved log bundle to ${result.filePath}.`);
      return result.filePath;
    } finally {
      await fs.promises.rm(tempPath, { force: true });
    }
  });
  ipcMain.handle("desktop:restart-app", () => {
    relaunchApp();
    return true;
  });
  ipcMain.handle("desktop:import-legacy-database", async (_event, options?: { preferSuggested?: boolean }) => {
    const suggestedSourcePath = resolveSuggestedLegacyDatabasePath();
    let sourcePath = options?.preferSuggested && suggestedSourcePath
      ? suggestedSourcePath
      : null;

    if (!sourcePath) {
      const importSnapshot = getDesktopDataImportSnapshot();
      const dialogResult = await dialog.showOpenDialog({
        title: nativeText("selectDatabase"),
        buttonLabel: nativeText("importDatabase"),
        defaultPath: suggestedSourcePath ?? path.dirname(importSnapshot.currentDatabasePath),
        filters: [
          { name: nativeText("sqliteDatabases"), extensions: ["db", "sqlite", "sqlite3"] },
          { name: nativeText("allFiles"), extensions: ["*"] },
        ],
        properties: ["openFile"],
      });

      if (dialogResult.canceled || dialogResult.filePaths.length === 0) {
        return {
          scheduled: false,
          cancelled: true,
        };
      }

      [sourcePath] = dialogResult.filePaths;
    }

    const importSnapshot = getDesktopDataImportSnapshot();
    const confirmation = await dialog.showMessageBox({
      type: "warning",
      title: nativeText("importTitle"),
      message: nativeText("importMessage"),
      detail: nativeText("importDetail", {sourcePath, databasePath: importSnapshot.currentDatabasePath, backupDirectory: importSnapshot.backupDirectory}),
      buttons: [nativeText("importAndRestart"), nativeText("cancel")],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });

    if (confirmation.response !== 0) {
      return {
        scheduled: false,
        cancelled: true,
      };
    }

    const relaunchArgs = createDatabaseImportRelaunchArgs(sourcePath, process.argv);
    setTimeout(() => {
      relaunchApp(relaunchArgs);
    }, 150);

    return {
      scheduled: true,
      cancelled: false,
      sourcePath,
    };
  });

  ipcMain.on("desktop:renderer-ready", () => {
    if (rendererReady) {
      return;
    }
    rendererReady = true;
    appendBootstrapStage("renderer-ready", "Renderer bootstrap shell is ready.");
    showMainWindowIfReady();
    updateBootstrapProgress();
  });

  ipcMain.on("desktop:app-shell-ready", () => {
    if (appShellReady) {
      return;
    }
    appShellReady = true;
    updateBootstrapProgress();
  });
}

function registerStoreBroadcasts(): void {
  desktopBootstrapStore.subscribe(() => {
    publishBootstrapSnapshot();
  });
  desktopUpdaterStore.subscribe(() => {
    publishUpdaterSnapshot();
  });
}

async function handleBootstrapFailure(error: unknown): Promise<void> {
  bootstrapFailed = true;
  initializeDesktopUpdaterController();
  maybeScheduleUpdateCheck(0);
  const errorMessage = error instanceof Error ? error.message : String(error);
  setBootstrapSnapshot(createBootstrapSnapshot({
    state: "error",
    stage: "error",
    title: nativeText("startupFailed"),
    detail: errorMessage,
  }));

  if (rendererReady && mainWindow && !mainWindow.isDestroyed()) {
    showMainWindowIfReady();
    closeSplashWindow();
    return;
  }

  closeSplashWindow();
  await showBootstrapFailureDialog(error);
  app.exit(1);
}

app.setPath("userData", resolveDesktopAppDataDir());
app.setAppUserModelId(APP_USER_MODEL_ID);
registerDesktopIpcHandlers();
registerStoreBroadcasts();

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

app.on("second-instance", () => {
  focusExistingWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  if (stopServer) {
    void stopServer();
  }
});

app.whenReady()
  .then(() => bootstrapDesktopApp())
  .catch(async (error) => {
    console.error("[desktop] bootstrap failed.", error);
    await handleBootstrapFailure(error);
  });
