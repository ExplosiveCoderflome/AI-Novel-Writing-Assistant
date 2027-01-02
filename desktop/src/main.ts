// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 ExplosiveCoderflome and contributors
// Additional terms under AGPL-3.0 section 7 apply. See NOTICE.
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, screen, shell } from "electron";
import fs from "node:fs";
import { saveNovelExport } from "./runtime/saveNovelExport";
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
import {
  BackupLimitError,
  createBackupRestoreRelaunchArgs,
  exportDesktopDataBackup,
  extractPendingBackupRestorePath,
  getDesktopDataBackupSnapshot,
  inspectDesktopDataBackup,
  resolveDesktopFullBackupRoot,
  restoreDesktopDataBackupFromPath,
} from "./runtime/dataBackup";
import { appendDesktopLog, cleanupDesktopLogs, logDesktopError } from "./runtime/logging";
import { resolveDesktopServerPort, startDesktopServer, type DesktopServerHandle } from "./runtime/server";
import { configureDesktopAccessToken } from "./runtime/access";
import {
  isPortableDesktopRuntime,
  readDesktopUpdateFeedConfig,
  resolveDesktopAppDataDir,
  resolveDesktopLogsDir,
  resolveDesktopMainLogFile,
  resolveDesktopResourcesDir,
  resolveDesktopRuntimeConfig,
  resolveDesktopUpdateChannel,
  resolveDesktopWindowIcon,
  resolveRendererClientDistDir,
  resolveRendererDevUrl,
  resolveRendererIndexHtml,
} from "./runtime/paths";
import {
  createBootstrapSnapshot,
  desktopBootstrapStore,
  desktopUpdaterStore,
} from "./runtime/state";
import { initializeDesktopUpdater, type DesktopUpdaterController } from "./runtime/updater";
import { createStartupRecoveryController } from "./runtime/startupRecovery";
import { createDesktopLogBundle } from "./runtime/logBundle";
import { createOnboardingTipStore } from "./runtime/preferences/onboardingTips";
import {
  createDebouncedWindowStateSaver,
  createWindowStateStore,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
} from "./runtime/preferences/windowState";
import { createDesktopLocalePreference, DESKTOP_UI_LOCALES } from "./runtime/locale";
import {
  readDesktopLanAccessPreference,
  writeDesktopLanAccessPreference,
} from "./runtime/preferences/lanAccess";
import { createDesktopDiagnosticsController, readDesktopDiagnosticsBuildConfig } from "./runtime/diagnostics";

const APP_USER_MODEL_ID = "com.ai-novel.desktop";
const LIGHT_WINDOW_BACKGROUND = "#ffffff";
const DARK_WINDOW_BACKGROUND = "#0f172a";
const BOOTSTRAP_CHANNEL = "desktop:bootstrap-state-changed";
const UPDATER_CHANNEL = "desktop:updater-state-changed";
const desktopLocale = createDesktopLocalePreference(resolveDesktopAppDataDir());
const nativeText = desktopLocale.text;

async function withBackupLimitMessage<T>(operation: () => T | Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!(error instanceof BackupLimitError)) throw error;
    throw new Error(nativeText(error.reason === "files" ? "backupFileLimit" : "backupSizeLimit"));
  }
}
const windowStateStore = createWindowStateStore(
  path.join(resolveDesktopAppDataDir(), "preferences", "window-state.json"),
);
const desktopDiagnostics = createDesktopDiagnosticsController({
  appVersion: app.getVersion(),
});

function isDarkSystemAppearance(): boolean {
  try {
    return Boolean(nativeTheme?.shouldUseDarkColors);
  } catch {
    return false;
  }
}

function resolveWindowBackgroundColor(): string {
  return isDarkSystemAppearance() ? DARK_WINDOW_BACKGROUND : LIGHT_WINDOW_BACKGROUND;
}

function readActiveDisplayWorkAreas() {
  try {
    return screen?.getAllDisplays?.().map((display) => display.workArea) ?? [];
  } catch {
    return [];
  }
}

let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;
let stopServer: (() => Promise<void>) | null = null;
let desktopServer: DesktopServerHandle | null = null;
let updaterController: DesktopUpdaterController | null = null;
let rendererReady = false;
let appShellReady = false;
let serverHealthy = false;
let mainWindowShown = false;
let mainWindowRestoreMaximized = false;
let bootstrapFailed = false;
let initialUpdateCheckScheduled = false;

function relaunchApp(extraArgs?: string[]): void {
  app.relaunch({ args: (extraArgs ?? createSanitizedRelaunchArgs()).filter(arg => arg !== "--startup-recovery") });
  startupRecovery.dispose();
  app.exit(0);
}

function getDesktopLanAccessSnapshot() {
  const preference = readDesktopLanAccessPreference();
  const running = desktopServer?.host === "0.0.0.0";
  return {
    supported: app.isPackaged,
    enabled: preference.enabled,
    running,
    restartRequired: preference.enabled !== running,
    url: running ? desktopServer?.lanUrl ?? null : null,
    accessToken: running ? process.env.AI_NOVEL_ACCESS_TOKEN ?? null : null,
  };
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

  const updateFeed = typeof readDesktopUpdateFeedConfig === "function"
    ? readDesktopUpdateFeedConfig()
    : { owner: "ExplosiveCoderflome", repo: "AI-Novel-Writing-Assistant", channel: resolveDesktopUpdateChannel(), releaseType: "release" as const };
  updaterController = initializeDesktopUpdater({
    currentVersion: app.getVersion(),
    updateChannel: updateFeed.channel,
    isPackaged: app.isPackaged,
    isPortable: isPortableDesktopRuntime(),
    githubOwner: updateFeed.owner,
    githubRepo: updateFeed.repo,
    translate: (key, params) => nativeText(key as Parameters<typeof nativeText>[0], params),
  });
}

// The Intel build can spend over 45 seconds translating the server on Apple Silicon.
const translatedMac = process.platform === "darwin" && app.runningUnderARM64Translation;
const startupRecovery = createStartupRecoveryController({
  timeoutMs: translatedMac && !process.env.AI_NOVEL_STARTUP_TIMEOUT_MS ? 150_000 : undefined,
  BrowserWindowCtor: BrowserWindow,
  preloadPath: path.join(__dirname, "recoveryPreload.js"),
  windowIcon: resolveDesktopWindowIcon(),
  isDarkAppearance: isDarkSystemAppearance,
  getLocale: () => desktopLocale.get(),
  translate: (key, params) => nativeText(key as Parameters<typeof nativeText>[0], params),
  getAppVersion: () => app.getVersion(),
  getBootstrapStage: () => desktopBootstrapStore.getSnapshot().stage,
  getUpdaterSnapshot: () => desktopUpdaterStore.getSnapshot(),
  subscribeUpdater: (listener) => desktopUpdaterStore.subscribe(listener),
  getUpdaterController: () => updaterController,
  ensureUpdaterInitialized: () => initializeDesktopUpdaterController(),
  getPaths: () => ({
    dataDir: resolveDesktopAppDataDir(),
    logDir: resolveDesktopLogsDir(),
    logFile: typeof resolveDesktopMainLogFile === "function"
      ? resolveDesktopMainLogFile()
      : desktopBootstrapStore.getSnapshot().logFile,
  }),
  getUpdateFeed: () => (
    typeof readDesktopUpdateFeedConfig === "function"
      ? readDesktopUpdateFeedConfig()
      : { owner: "ExplosiveCoderflome", repo: "AI-Novel-Writing-Assistant" }
  ),
  openExternalUrl: async (url) => {
    if (typeof shell.openExternal === "function") {
      await shell.openExternal(url);
    }
  },
  onBeforeOpenRecoveryWindow: () => {
    closeSplashWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
      mainWindowShown = false;
    }
  },
  onRecovered: showMainWindowIfReady,
  onClosed: () => app.quit(),
  onFallback: showBootstrapFailureDialog,
  appendLog: appendDesktopLog,
  logError: logDesktopError,
});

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
  maybeScheduleUpdateCheck(4_000);
}

function persistMainWindowState(target: BrowserWindow | null): void {
  if (!target || target.isDestroyed()) {
    return;
  }
  const bounds = typeof target.getNormalBounds === "function"
    ? target.getNormalBounds()
    : typeof target.getBounds === "function"
      ? target.getBounds()
      : null;
  if (!bounds) {
    return;
  }
  const isMaximized = typeof target.isMaximized === "function" ? target.isMaximized() : false;
  windowStateStore.write({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    isMaximized,
  });
}

function showMainWindowIfReady(): void {
  if (startupRecovery.isRecoveryActive() || !mainWindow || mainWindowShown || !rendererReady || mainWindow.isDestroyed()) {
    return;
  }

  if (mainWindowRestoreMaximized && typeof mainWindow.maximize === "function") {
    mainWindow.maximize();
  }
  mainWindow.show();
  if (!mainWindow.isVisible()) {
    void startupRecovery.triggerRecovery("renderer-load-failed", "Main window failed to become visible");
    return;
  }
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
  const updateChannel = resolveDesktopUpdateChannel();
  const diagnosticsBuildConfig = readDesktopDiagnosticsBuildConfig(
    resolveDesktopResourcesDir(),
    app.getVersion(),
    updateChannel,
  );
  const runtimeConfig = resolveDesktopRuntimeConfig({
    port,
    isPackaged: app.isPackaged,
    appVersion: app.getVersion(),
    buildChannel: diagnosticsBuildConfig.buildChannel,
    buildSha: diagnosticsBuildConfig.buildSha,
    updateChannel,
  });
  runtimeConfig.accessToken = configureDesktopAccessToken(app.isPackaged);
  runtimeConfig.uiLocale = desktopLocale.get();
  runtimeConfig.uiFontSize = desktopLocale.getFontSize();
  process.env.AI_NOVEL_DESKTOP_RUNTIME = JSON.stringify({ ...runtimeConfig, uiLocales: DESKTOP_UI_LOCALES });
  const windowIcon = resolveDesktopWindowIcon();
  const savedWindowState = windowStateStore.read(readActiveDisplayWorkAreas());
  mainWindowRestoreMaximized = savedWindowState.isMaximized;

  const window = new BrowserWindow({
    width: savedWindowState.width,
    height: savedWindowState.height,
    ...(typeof savedWindowState.x === "number" ? { x: savedWindowState.x } : {}),
    ...(typeof savedWindowState.y === "number" ? { y: savedWindowState.y } : {}),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: resolveWindowBackgroundColor(),
    icon: windowIcon,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  startupRecovery.attachMainWindowWatchers(window);
  startupRecovery.startWatchdog();

  const windowStateSaver = createDebouncedWindowStateSaver(() => persistMainWindowState(window), 250);
  window.on("resize", () => windowStateSaver.schedule());
  window.on("move", () => windowStateSaver.schedule());
  window.on("maximize", () => windowStateSaver.flush());
  window.on("unmaximize", () => windowStateSaver.flush());
  window.on("close", () => windowStateSaver.flush());

  if (runtimeConfig.accessToken) {
    window.webContents.session.webRequest.onBeforeSendHeaders({ urls: [`${runtimeConfig.apiBaseUrl}/*`] }, (details, callback) => {
      callback({ requestHeaders: { ...details.requestHeaders, Authorization: `Bearer ${runtimeConfig.accessToken}` } });
    });
  }

  window.webContents.on("did-finish-load", () => {
    publishBootstrapSnapshot();
    publishUpdaterSnapshot();
  });

  const loading = process.env.AI_NOVEL_DESKTOP_RENDERER_URL?.trim() || !app.isPackaged
    ? window.loadURL(resolveRendererDevUrl())
    : window.loadFile(resolveRendererIndexHtml());
  void loading.catch(error => {
    if (!window.isDestroyed() && error?.code !== "ERR_ABORTED") {
      void startupRecovery.triggerRecovery("renderer-load-failed", String(error));
    }
  });

  return window;
}

function createSplashHtml(isDark: boolean): string {
  const brandMark = `
    <svg width="56" height="56" viewBox="0 0 96 96" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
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

  const bg = isDark ? DARK_WINDOW_BACKGROUND : LIGHT_WINDOW_BACKGROUND;
  const fg = isDark ? "#f8fafc" : "#0f172a";
  const muted = isDark ? "#94a3b8" : "#64748b";
  const track = isDark ? "rgba(248, 250, 252, 0.14)" : "rgba(15, 23, 42, 0.1)";
  const bar = isDark ? "#f8fafc" : "#0f172a";
  const border = isDark ? "rgba(148, 163, 184, 0.16)" : "rgba(15, 23, 42, 0.08)";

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
          color-scheme: ${isDark ? "dark" : "light"};
          font-family: "IBM Plex Sans", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
        }

        body {
          margin: 0;
          min-height: 100vh;
          display: grid;
          place-items: center;
          background: ${bg};
          color: ${fg};
          border: 1px solid ${border};
          box-sizing: border-box;
        }

        .panel {
          width: 100%;
          max-width: 340px;
          padding: 24px;
          text-align: center;
        }

        .title {
          margin: 18px 0 8px;
          font-size: 18px;
          font-weight: 600;
          letter-spacing: -0.01em;
        }

        .subtitle {
          margin: 0;
          color: ${muted};
          font-size: 13px;
          line-height: 1.6;
        }

        .meter {
          margin: 22px auto 0;
          height: 3px;
          width: 180px;
          border-radius: 999px;
          background: ${track};
          overflow: hidden;
        }

        .meter > span {
          display: block;
          width: 42%;
          height: 100%;
          border-radius: inherit;
          background: ${bar};
          animation: travel 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
          transform-origin: left center;
        }

        @keyframes travel {
          0% { transform: translateX(-100%); }
          55% { transform: translateX(135%); }
          100% { transform: translateX(260%); }
        }

        @media (prefers-reduced-motion: reduce) {
          .meter > span {
            animation: none;
            width: 45%;
            transform: translateX(60%);
          }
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
  const isDark = isDarkSystemAppearance();
  const window = new BrowserWindow({
    width: 420,
    height: 280,
    show: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    alwaysOnTop: true,
    title: "Biz Novel Studio",
    backgroundColor: resolveWindowBackgroundColor(),
    icon: windowIcon,
  });

  const splashUrl = `data:text/html;charset=UTF-8,${encodeURIComponent(createSplashHtml(isDark))}`;
  void window.loadURL(splashUrl).catch(error => logDesktopError("desktop.splash", error));
  return window;
}

function readDesktopSystemLocales(): string[] {
  const locales: string[] = [];
  try {
    const preferred = app.getPreferredSystemLanguages?.();
    if (Array.isArray(preferred)) {
      for (const item of preferred) {
        if (typeof item === "string" && item.trim()) locales.push(item);
      }
    }
  } catch { /* Unavailable before ready or on restricted environments. */ }
  try {
    const primary = app.getLocale?.();
    if (typeof primary === "string" && primary.trim() && !locales.includes(primary)) {
      locales.push(primary);
    }
  } catch { /* Unavailable before ready or on restricted environments. */ }
  return locales;
}

async function bootstrapDesktopApp(): Promise<void> {
  desktopLocale.applySystemLocalesIfUnset(readDesktopSystemLocales());
  if (process.argv.includes("--startup-recovery")) {
    await startupRecovery.triggerRecovery("manual", "--startup-recovery");
    return;
  }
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
  maybeScheduleUpdateCheck(1_500);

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

  const pendingBackupRestorePath = extractPendingBackupRestorePath(process.argv);
  if (pendingBackupRestorePath) {
    appendDesktopLog("desktop.data-backup", `Applying pending full backup restore from ${pendingBackupRestorePath}.`);
    setBootstrapSnapshot(createBootstrapSnapshot({
      state: "launching",
      stage: "splash-shown",
      title: nativeText("restoringBackup"),
      detail: nativeText("restoringBackupDetail"),
      canRetry: false,
    }));
    restoreDesktopDataBackupFromPath(pendingBackupRestorePath);
  }

  const lanAccessPreference = readDesktopLanAccessPreference();
  const port = await resolveDesktopServerPort({
    isPackaged: app.isPackaged,
    lanAccessEnabled: lanAccessPreference.enabled,
  });
  mainWindow = createMainWindow(port);
  mainWindow.on("closed", () => {
    mainWindow = null;
    mainWindowShown = false;
  });

  appendBootstrapStage(
    "server-starting",
    `Starting desktop server on ${lanAccessPreference.enabled ? "the local network" : "127.0.0.1"}:${port}.`,
  );
  updateBootstrapProgress();

  const server = await startDesktopServer({
    isPackaged: app.isPackaged,
    port,
    lanAccessEnabled: lanAccessPreference.enabled,
    clientDistDir: resolveRendererClientDistDir(),
    healthTimeoutMs: translatedMac ? 120_000 : 45_000,
  });
  desktopServer = server;
  stopServer = async () => {
    await server.stop();
    desktopServer = null;
  };
  serverHealthy = true;
  appendBootstrapStage("server-healthy", `Desktop server is healthy on ${server.host}:${server.port}.`);
  updateBootstrapProgress();
}

function focusExistingWindow(): void {
  const targetWindow = startupRecovery.getRecoveryWindow() ?? mainWindow ?? splashWindow;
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
    buttons: [nativeText("recoveryBtnManualDownload"), nativeText("openLogs"), nativeText("recoveryBtnOpenData"), nativeText("copyLogPath"), nativeText("exit")],
    defaultId: 0,
    cancelId: 4,
    noLink: true,
  });

  if (result.response === 0) {
    await startupRecovery.openDownloadPage();
  } else if (result.response === 1) {
    await shell.openPath(logDir);
  } else if (result.response === 2) {
    await shell.openPath(resolveDesktopAppDataDir());
  } else if (result.response === 3) {
    clipboard.writeText(logFilePath);
  }
}

function validateSafeExternalHttpsUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== "string") {
    throw new Error("无效的外部链接。");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error("外部链接长度或格式不受支持。");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("外部链接格式无效。");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("仅允许通过外部浏览器打开 HTTPS 链接。");
  }
  return parsed.toString();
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
  ipcMain.on("desktop:get-ui-font-size", (event) => {
    event.returnValue = desktopLocale.getFontSize();
  });
  ipcMain.handle("desktop:set-ui-font-size", (_event, size: unknown) => desktopLocale.setFontSize(size));
  ipcMain.handle("desktop:get-bootstrap-snapshot", () => desktopBootstrapStore.getSnapshot());
  ipcMain.handle("desktop:get-updater-snapshot", () => desktopUpdaterStore.getSnapshot());
  ipcMain.handle("desktop:get-data-import-snapshot", () => getDesktopDataImportSnapshot());
  ipcMain.handle("desktop:get-data-backup-snapshot", () => getDesktopDataBackupSnapshot());
  ipcMain.handle("desktop:get-lan-access-snapshot", () => getDesktopLanAccessSnapshot());
  ipcMain.handle("desktop:set-lan-access-enabled", (_event, enabled: unknown) => {
    if (typeof enabled !== "boolean") {
      throw new Error("局域网访问开关无效。");
    }
    writeDesktopLanAccessPreference({ enabled });
    return getDesktopLanAccessSnapshot();
  });
  ipcMain.handle("desktop:get-diagnostics-snapshot", () => desktopDiagnostics.getSnapshot());
  ipcMain.handle("desktop:set-diagnostics-enabled", (_event, enabled: unknown) => {
    if (typeof enabled !== "boolean") {
      throw new Error("诊断上报开关无效。");
    }
    return desktopDiagnostics.setEnabled(enabled);
  });
  ipcMain.handle("desktop:open-external-url", async (_event, rawUrl: unknown) => {
    const safeUrl = validateSafeExternalHttpsUrl(rawUrl);
    await shell.openExternal(safeUrl);
    return { opened: true };
  });
  ipcMain.handle("desktop:open-data-backup-directory", () => {
    const dir = resolveDesktopFullBackupRoot();
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });
  ipcMain.handle("desktop:save-export-file", (_event, input: unknown) =>
    saveNovelExport(input, app.getPath("downloads"), options => dialog.showSaveDialog(options)));
  ipcMain.handle("desktop:export-data-backup", async () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const suggestedName = `Biz-Novel-Studio-backup-${stamp}.zip`;
    const result = await dialog.showSaveDialog({
      title: nativeText("saveDataBackupTitle"),
      defaultPath: path.join(app.getPath("downloads"), suggestedName),
      filters: [{ name: nativeText("backupArchive"), extensions: ["zip"] }],
    });
    if (result.canceled || !result.filePath) {
      return { cancelled: true };
    }
    const target = result.filePath;
    const exported = await withBackupLimitMessage(() => exportDesktopDataBackup(target, {
      appVersion: app.getVersion(),
    }));
    return {
      cancelled: false,
      ...exported,
    };
  });
  ipcMain.handle("desktop:import-data-backup", async () => {
    const dialogResult = await dialog.showOpenDialog({
      title: nativeText("selectDataBackupTitle"),
      buttonLabel: nativeText("selectDataBackupButton"),
      defaultPath: app.getPath("downloads"),
      filters: [
        { name: nativeText("backupArchive"), extensions: ["zip"] },
        { name: nativeText("allFiles"), extensions: ["*"] },
      ],
      properties: ["openFile"],
    });
    if (dialogResult.canceled || dialogResult.filePaths.length === 0) {
      return { scheduled: false, cancelled: true };
    }
    const [selectedPath] = dialogResult.filePaths;
    const inspection = await withBackupLimitMessage(() => inspectDesktopDataBackup(selectedPath));
    const backupDirectory = resolveDesktopFullBackupRoot();
    const confirmation = await dialog.showMessageBox({
      type: "warning",
      title: nativeText("restoreBackupTitle"),
      message: nativeText("restoreBackupMessage"),
      detail: nativeText("restoreBackupDetail", {
        sourcePath: inspection.filePath,
        exportedAt: inspection.exportedAt,
        appVersion: inspection.appVersion,
        novelCount: String(inspection.novelCount),
        outlineCount: String(inspection.outlineCount),
        imageCount: String(inspection.imageFileCount),
        backupDirectory,
      }),
      buttons: [nativeText("restoreAndRestart"), nativeText("cancel")],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (confirmation.response !== 0) {
      return { scheduled: false, cancelled: true };
    }
    const relaunchArgs = createBackupRestoreRelaunchArgs(inspection.filePath, process.argv);
    setTimeout(() => {
      relaunchApp(relaunchArgs);
    }, 150);
    return {
      scheduled: true,
      cancelled: false,
      sourcePath: inspection.filePath,
    };
  });
  ipcMain.handle("desktop:check-for-updates", async (_event, approvedVersion) => {
    const snapshot = desktopUpdaterStore.getSnapshot();
    if (approvedVersion && snapshot.status === "update-available" && approvedVersion === snapshot.availableVersion) {
      await updaterController?.downloadUpdate();
    } else {
      await updaterController?.checkForUpdates();
    }
    return desktopUpdaterStore.getSnapshot();
  });
  ipcMain.handle("desktop:quit-and-install", () => {
    updaterController?.quitAndInstall();
    return true;
  });
  ipcMain.handle("desktop:open-releases-page", () => startupRecovery.openDownloadPage());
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
      ...(updater.errorCode ? [`更新错误分类: ${updater.errorCode}`] : []),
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

  ipcMain.on("desktop:recovery-ready", event => startupRecovery.markRecoveryReady((event as { sender: unknown }).sender));
  ipcMain.handle("desktop:recovery-get-state", () => startupRecovery.getState());
  ipcMain.handle("desktop:recovery-check-updates", () => startupRecovery.checkForUpdates());
  ipcMain.handle("desktop:recovery-download-and-install", (_event, version) => startupRecovery.downloadAndInstallUpdate(version));
  ipcMain.handle("desktop:recovery-open-download-page", (_event, url?: unknown) => (
    startupRecovery.openDownloadPage(typeof url === "string" ? url : undefined)
  ));
  ipcMain.handle("desktop:recovery-open-data-directory", () => shell.openPath(resolveDesktopAppDataDir()));
  ipcMain.handle("desktop:recovery-exit-app", () => {
    app.quit();
    return true;
  });

  ipcMain.on("desktop:renderer-ready", () => {
    if (rendererReady) {
      return;
    }
    rendererReady = true;
    startupRecovery.markRendererReady();
    appendBootstrapStage("renderer-ready", "Renderer bootstrap shell is ready.");
    showMainWindowIfReady();
    updateBootstrapProgress();
  });

  ipcMain.on("desktop:app-shell-ready", () => {
    if (appShellReady) {
      return;
    }
    appShellReady = true;
    startupRecovery.markAppShellReady();
    appendBootstrapStage("app-shell-ready", "Renderer application shell is ready.");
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

  const errorMessage = error instanceof Error ? error.message : String(error);
  setBootstrapSnapshot(createBootstrapSnapshot({
    state: "error",
    stage: "error",
    title: nativeText("startupFailed"),
    detail: errorMessage,
  }));

  logDesktopError("desktop.main.bootstrap", error);
  desktopDiagnostics.captureMainError("desktop.main.bootstrap", error);
  await startupRecovery.triggerRecovery("bootstrap-error", errorMessage);
}

app.setPath("userData", resolveDesktopAppDataDir());
app.setAppUserModelId(APP_USER_MODEL_ID);
registerDesktopIpcHandlers();
registerStoreBroadcasts();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  desktopDiagnostics.initialize();
}

app.on("second-instance", () => {
  focusExistingWindow();
});

app.on("window-all-closed", () => {
  if (!startupRecovery.isRecoveryActive() && process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  startupRecovery.dispose();
  void desktopDiagnostics.shutdown();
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
