import path from "node:path";
import type { BrowserWindow } from "electron";
import type { DesktopUiLocale } from "./locale/contract";
import type { DesktopUpdaterSnapshot } from "./state";
import type { DesktopUpdaterController, ManualUpdateProbeResult } from "./updater";
import { buildGithubReleasesUrl } from "./updater";
import { recoveryDelay, recoverySignal, RECOVERY_FULL_CHECK_MS } from "./recoverySignal";

export const RECOVERY_STATE_CHANNEL = "desktop:recovery-state-changed";
export const DEFAULT_STARTUP_TIMEOUT_MS = 60_000;
export const RECOVERY_RECHECK_INTERVAL_MS = RECOVERY_FULL_CHECK_MS;

export type StartupFailureReason =
  | "preload-error"
  | "renderer-load-failed"
  | "renderer-gone"
  | "startup-timeout"
  | "manual"
  | "bootstrap-error";

export interface StartupRecoveryTexts {
  title: string;
  subtitle: string;
  dataSafe: string;
  reasonSummary: string;
  checkingUpdate: string;
  updateFoundAuto: string;
  updateFoundManual: string;
  downloading: string;
  downloaded: string;
  withdrawn: string;
  noUpdateYet: string;
  updateError: string;
  manualHint: string;
  btnDownloadFix: string;
  btnInstallFix: string;
  btnOpenDownload: string;
  btnManualDownload: string;
  btnRecheck: string;
  btnRestart: string;
  btnOpenData: string;
  btnExportLogs: string;
  btnOpenLogs: string;
  btnExit: string;
  diagnosticToggle: string;
  logExportedTemplate: string;
}

export interface StartupRecoveryState {
  locale: DesktopUiLocale;
  isDark: boolean;
  appVersion: string;
  reason: StartupFailureReason;
  detail: string;
  stage: string;
  logDir: string;
  logFile: string;
  dataDir: string;
  updater: DesktopUpdaterSnapshot;
  manualProbe: ManualUpdateProbeResult | null;
  downloadPageUrl: string;
  autoInstallAfterDownload: boolean;
  texts: StartupRecoveryTexts;
}

export function resolveStartupTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.AI_NOVEL_STARTUP_TIMEOUT_MS?.trim();
  if (!raw) {
    return DEFAULT_STARTUP_TIMEOUT_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1_000) {
    return DEFAULT_STARTUP_TIMEOUT_MS;
  }
  return Math.floor(parsed);
}

export function isTrustedDownloadUrl(url: string, owner: string, repo: string): boolean {
  const root = `https://github.com/${owner}/${repo}/releases/`;
  if (!url.startsWith(root)) return false;
  return /^(?:latest|tag\/v\d+\.\d+\.\d+(?:-[\w.-]+)?|download\/v(\d+\.\d+\.\d+(?:-[\w.-]+)?)\/Biz-Novel-Studio-\1-(?:(?:setup|portable)-x64\.exe|mac-(?:arm64|x64)\.dmg|linux-x86_64\.AppImage))$/.test(url.slice(root.length));
}

export function createStartupWatchdog(options: {
  timeoutMs: number;
  onTimeout: () => void;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
}) {
  const setTimer = options.setTimer ?? setTimeout;
  const clearTimer = options.clearTimer ?? clearTimeout;
  let handle: ReturnType<typeof setTimeout> | null = null;
  let disarmed = false;

  return {
    start() {
      if (disarmed || handle) {
        return;
      }
      handle = setTimer(() => {
        handle = null;
        if (!disarmed) {
          disarmed = true;
          options.onTimeout();
        }
      }, options.timeoutMs);
      if (handle && typeof handle.unref === "function") {
        handle.unref();
      }
    },
    disarm() {
      disarmed = true;
      if (handle) {
        clearTimer(handle);
        handle = null;
      }
    },
    isActive() {
      return handle !== null && !disarmed;
    },
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function createRecoveryHtml(initialState: StartupRecoveryState): string {
  const bg = initialState.isDark ? "#0f172a" : "#f8fafc";
  const surface = initialState.isDark ? "#1e293b" : "#ffffff";
  const mutedSurface = initialState.isDark ? "#162033" : "#f1f5f9";
  const fg = initialState.isDark ? "#f8fafc" : "#0f172a";
  const muted = initialState.isDark ? "#94a3b8" : "#475569";
  const border = initialState.isDark ? "rgba(148, 163, 184, 0.22)" : "rgba(15, 23, 42, 0.12)";
  const accent = initialState.isDark ? "#38bdf8" : "#0284c7";
  const accentHover = initialState.isDark ? "#7dd3fc" : "#0369a1";
  const accentText = initialState.isDark ? "#082f49" : "#ffffff";
  const safeBg = initialState.isDark ? "rgba(16, 185, 129, 0.14)" : "rgba(16, 185, 129, 0.10)";
  const safeFg = initialState.isDark ? "#6ee7b7" : "#065f46";
  const warnBg = initialState.isDark ? "rgba(245, 158, 11, 0.14)" : "rgba(245, 158, 11, 0.10)";
  const warnFg = initialState.isDark ? "#fcd34d" : "#92400e";
  const serializedInitial = JSON.stringify(initialState).replaceAll("<", "\\u003c");

  return `<!DOCTYPE html>
<html lang="${escapeHtml(initialState.locale)}">
  <head>
    <meta charset="UTF-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:"
    />
    <title>${escapeHtml(initialState.texts.title)}</title>
    <style>
      :root {
        color-scheme: ${initialState.isDark ? "dark" : "light"};
        font-family: "IBM Plex Sans", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        background: ${bg};
        color: ${fg};
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
      }
      .shell {
        width: 100%;
        max-width: 580px;
        background: ${surface};
        border: 1px solid ${border};
        border-radius: 16px;
        padding: 28px;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 21px;
        font-weight: 600;
        letter-spacing: -0.01em;
      }
      .subtitle {
        margin: 0 0 14px;
        color: ${muted};
        font-size: 14px;
        line-height: 1.6;
      }
      .banner {
        border-radius: 10px;
        padding: 12px 14px;
        font-size: 13px;
        line-height: 1.55;
        margin-bottom: 14px;
      }
      .banner-safe {
        background: ${safeBg};
        color: ${safeFg};
      }
      .banner-reason {
        background: ${warnBg};
        color: ${warnFg};
      }
      .update-box {
        background: ${mutedSurface};
        border-radius: 12px;
        padding: 16px;
        margin-bottom: 18px;
      }
      .update-status {
        margin: 0 0 12px;
        font-size: 14px;
        line-height: 1.6;
      }
      .progress-track {
        height: 6px;
        border-radius: 999px;
        background: ${border};
        overflow: hidden;
        margin-bottom: 12px;
        display: none;
      }
      .progress-track.visible { display: block; }
      .progress-fill {
        height: 100%;
        width: 0%;
        background: ${accent};
        transition: width 180ms ease;
      }
      .primary-row, .secondary-row {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }
      .secondary-row {
        padding-top: 14px;
        border-top: 1px solid ${border};
      }
      button {
        appearance: none;
        border-radius: 9px;
        font-size: 13px;
        font-weight: 500;
        padding: 9px 14px;
        cursor: pointer;
        border: 1px solid ${border};
        background: transparent;
        color: ${fg};
      }
      button:hover:not(:disabled) {
        background: ${mutedSurface};
      }
      button:disabled {
        opacity: 0.55;
        cursor: default;
      }
      button.primary {
        background: ${accent};
        border-color: ${accent};
        color: ${accentText};
        font-weight: 600;
      }
      button.primary:hover:not(:disabled) {
        background: ${accentHover};
        border-color: ${accentHover};
      }
      .feedback {
        margin: 10px 0 0;
        font-size: 12px;
        color: ${muted};
        word-break: break-all;
        min-height: 18px;
      }
      details {
        margin-top: 14px;
        font-size: 12px;
        color: ${muted};
      }
      summary {
        cursor: pointer;
        user-select: none;
      }
      pre {
        margin: 8px 0 0;
        padding: 10px 12px;
        border-radius: 8px;
        background: ${mutedSurface};
        color: ${fg};
        white-space: pre-wrap;
        word-break: break-word;
        max-height: 140px;
        overflow: auto;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px;
      }
    </style>
  </head>
  <body>
    <main class="shell">
      <h1 id="title">${escapeHtml(initialState.texts.title)}</h1>
      <p id="subtitle" class="subtitle">${escapeHtml(initialState.texts.subtitle)}</p>
      <div id="reasonBanner" class="banner banner-reason">${escapeHtml(initialState.texts.reasonSummary)}</div>
      <div id="safeBanner" class="banner banner-safe">${escapeHtml(initialState.texts.dataSafe)}</div>
      <section class="update-box">
        <p id="updateStatus" class="update-status"></p>
        <div id="progressTrack" class="progress-track"><div id="progressFill" class="progress-fill"></div></div>
        <div id="primaryActions" class="primary-row"></div>
      </section>
      <div class="secondary-row">
        <button id="btnRestart" type="button">${escapeHtml(initialState.texts.btnRestart)}</button>
        <button id="btnOpenData" type="button">${escapeHtml(initialState.texts.btnOpenData)}</button>
        <button id="btnExportLogs" type="button">${escapeHtml(initialState.texts.btnExportLogs)}</button>
        <button id="btnOpenLogs" type="button">${escapeHtml(initialState.texts.btnOpenLogs)}</button>
        <button id="btnExit" type="button">${escapeHtml(initialState.texts.btnExit)}</button>
      </div>
      <p id="feedback" class="feedback"></p>
      <details>
        <summary id="diagnosticToggle">${escapeHtml(initialState.texts.diagnosticToggle)}</summary>
        <pre id="diagnosticPre"></pre>
      </details>
    </main>
    <script>
      (function () {
        const api = window.__AI_NOVEL_RECOVERY__;
        let currentState = ${serializedInitial};

        function format(template, values) {
          return String(template || "").replace(/\\{\\{(\\w+)\\}\\}/g, function (_, key) {
            return Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : "";
          });
        }

        function createButton(label, primary, onClick, disabled) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = label;
          if (primary) btn.className = "primary";
          btn.disabled = Boolean(disabled);
          btn.addEventListener("click", onClick);
          return btn;
        }

        function render(state) {
          currentState = state;
          const t = state.texts;
          const updater = state.updater || {};
          const probe = state.manualProbe;
          const statusEl = document.getElementById("updateStatus");
          const progressTrack = document.getElementById("progressTrack");
          const progressFill = document.getElementById("progressFill");
          const primaryActions = document.getElementById("primaryActions");
          const diagnosticPre = document.getElementById("diagnosticPre");
          primaryActions.textContent = "";
          progressTrack.classList.remove("visible");

          document.getElementById("reasonBanner").textContent = t.reasonSummary;
          const targetVersion = updater.availableVersion || (probe && probe.availableVersion) || "";
          const percent = typeof updater.progressPercent === "number"
            ? Math.max(0, Math.min(100, Math.round(updater.progressPercent)))
            : 0;

          if (updater.status === "downloaded" && updater.canInstall) {
            statusEl.textContent = format(t.downloaded, { targetVersion: targetVersion || state.appVersion });
            progressTrack.classList.add("visible");
            progressFill.style.width = "100%";
            primaryActions.appendChild(createButton(t.btnInstallFix, true, function () {
              api && api.downloadAndInstallUpdate(targetVersion);
            }));
          } else if (updater.status === "downloading") {
            statusEl.textContent = format(t.downloading, { targetVersion: targetVersion || state.appVersion, percent: percent });
            progressTrack.classList.add("visible");
            progressFill.style.width = percent + "%";
            primaryActions.appendChild(createButton(t.btnDownloadFix, true, function () {}, true));
          } else if (updater.isSupported && updater.status === "update-available" && targetVersion) {
            statusEl.textContent = format(t.updateFoundAuto, { targetVersion: targetVersion });
            primaryActions.appendChild(createButton(t.btnDownloadFix, true, function () {
              api && api.downloadAndInstallUpdate(targetVersion);
            }));
            primaryActions.appendChild(createButton(t.btnManualDownload, false, function () {
              api && api.openDownloadPage(state.downloadPageUrl);
            }));
          } else if (probe && probe.status === "available" && targetVersion) {
            statusEl.textContent = format(t.updateFoundManual, { targetVersion: targetVersion });
            primaryActions.appendChild(createButton(t.btnOpenDownload + " v" + targetVersion, true, function () {
              api && api.openDownloadPage(probe.downloadUrl || state.downloadPageUrl);
            }));
            primaryActions.appendChild(createButton(t.btnRecheck, false, function () {
              api && api.checkForUpdates();
            }));
          } else if (updater.status === "checking") {
            statusEl.textContent = t.checkingUpdate;
            primaryActions.appendChild(createButton(t.btnRecheck, false, function () {}, true));
            primaryActions.appendChild(createButton(t.btnManualDownload, false, function () {
              api && api.openDownloadPage(state.downloadPageUrl);
            }));
          } else if (probe && probe.status === "withdrawn") {
            statusEl.textContent = t.withdrawn;
            primaryActions.appendChild(createButton(t.btnRecheck, true, function () { api.checkForUpdates(); }));
          } else if (updater.status === "error" || (probe && probe.status === "error")) {
            statusEl.textContent = t.updateError;
            primaryActions.appendChild(createButton(t.btnManualDownload, true, function () {
              api && api.openDownloadPage(state.downloadPageUrl);
            }));
            primaryActions.appendChild(createButton(t.btnRecheck, false, function () {
              api && api.checkForUpdates();
            }));
          } else if (!updater.isSupported && !probe) {
            statusEl.textContent = t.manualHint;
            primaryActions.appendChild(createButton(t.btnManualDownload, true, function () {
              api && api.openDownloadPage(state.downloadPageUrl);
            }));
            primaryActions.appendChild(createButton(t.btnRecheck, false, function () {
              api && api.checkForUpdates();
            }));
          } else {
            statusEl.textContent = format(t.noUpdateYet, { version: state.appVersion });
            primaryActions.appendChild(createButton(t.btnRecheck, true, function () {
              api && api.checkForUpdates();
            }));
            primaryActions.appendChild(createButton(t.btnManualDownload, false, function () {
              api && api.openDownloadPage(state.downloadPageUrl);
            }));
          }

          diagnosticPre.textContent = [
            "Version: v" + state.appVersion,
            "Reason: " + state.reason,
            "Stage: " + state.stage,
            "Detail: " + state.detail,
            "Data: " + state.dataDir,
            "Log: " + state.logFile,
          ].join("\\n");
        }

        document.getElementById("btnRestart").addEventListener("click", function () { api && api.restartApp(); });
        document.getElementById("btnOpenData").addEventListener("click", function () { api && api.openDataDirectory(); });
        document.getElementById("btnOpenLogs").addEventListener("click", function () { api && api.openLogsDirectory(); });
        document.getElementById("btnExit").addEventListener("click", function () { api && api.exitApp(); });
        document.getElementById("btnExportLogs").addEventListener("click", async function () {
          if (!api) return;
          const savedPath = await api.bundleLogs();
          if (savedPath) {
            document.getElementById("feedback").textContent = format(currentState.texts.logExportedTemplate, { path: savedPath });
          }
        });

        render(currentState);
        if (api) {
          api.subscribe(render);
          api.getState().then(function (latest) { render(latest); api.ready(); }).catch(console.error);
        }
      })();
    </script>
  </body>
</html>`;
}

export interface StartupRecoveryDeps {
  BrowserWindowCtor: typeof BrowserWindow;
  preloadPath: string;
  windowIcon: string;
  isDarkAppearance: () => boolean;
  getLocale: () => DesktopUiLocale;
  translate: (key: string, params?: Record<string, string | number>) => string;
  getAppVersion: () => string;
  getBootstrapStage: () => string;
  getUpdaterSnapshot: () => DesktopUpdaterSnapshot;
  subscribeUpdater: (listener: (snapshot: DesktopUpdaterSnapshot) => void) => () => void;
  getUpdaterController: () => DesktopUpdaterController | null;
  ensureUpdaterInitialized: () => void;
  getPaths: () => { dataDir: string; logDir: string; logFile: string };
  getUpdateFeed: () => { owner: string; repo: string };
  openExternalUrl: (url: string) => Promise<void>;
  onBeforeOpenRecoveryWindow: () => void;
  onRecovered: () => void;
  onClosed: () => void;
  onFallback: (error: Error) => Promise<void>;
  bridgeTimeoutMs?: number;
  appendLog: (scope: string, message: string) => void;
  logError: (scope: string, error: unknown) => string;
  timeoutMs?: number;
  recheckIntervalMs?: number;
}

export function createStartupRecoveryController(deps: StartupRecoveryDeps) {
  let recoveryWindow: BrowserWindow | null = null;
  let activeReason: StartupFailureReason | null = null;
  let activeDetail = "";
  let manualProbe: ManualUpdateProbeResult | null = null;
  let autoInstallAfterDownload = false;
  let recheckTimer: ReturnType<typeof setTimeout> | null = null;
  let openedAt = 0;
  let lastFullCheck = 0;
  let signalFailures = 0;
  let unsubscribeUpdater: (() => void) | null = null;
  let bridgeTimer: ReturnType<typeof setTimeout> | null = null;
  let visibilityRetry: ReturnType<typeof setTimeout> | null = null;
  let fallbackActive = false;
  let disposed = false;
  let checking: Promise<StartupRecoveryState> | null = null;
  let installing = false;
  let rendererReady = false;
  let appShellReady = false;

  const watchdog = createStartupWatchdog({
    timeoutMs: deps.timeoutMs ?? resolveStartupTimeoutMs(),
    onTimeout: () => {
      if (rendererReady && appShellReady) {
        return;
      }
      deps.appendLog(
        "desktop.main.startup-timeout",
        `Main workspace did not finish starting within ${deps.timeoutMs ?? resolveStartupTimeoutMs()}ms (rendererReady=${rendererReady}, appShellReady=${appShellReady}).`,
      );
      void triggerRecovery(
        "startup-timeout",
        `Startup timed out (rendererReady=${rendererReady}, appShellReady=${appShellReady}).`,
      );
    },
  });

  function resolveReasonSummary(reason: StartupFailureReason): string {
    switch (reason) {
      case "manual":
        return deps.translate("recoveryManualStart");
      case "preload-error":
        return deps.translate("recoveryReasonPreload");
      case "renderer-load-failed":
        return deps.translate("recoveryReasonLoadFailed");
      case "renderer-gone":
        return deps.translate("recoveryReasonRendererGone");
      case "startup-timeout":
        return deps.translate("recoveryReasonTimeout");
      default:
        return deps.translate("recoveryReasonBootstrap");
    }
  }

  function recoverySnapshot(): DesktopUpdaterSnapshot {
    const current = deps.getUpdaterSnapshot();
    if (manualProbe && current.status === "downloaded") {
      return { ...current, status: "not-available", canInstall: false, availableVersion: null };
    }
    return current;
  }

  function buildState(): StartupRecoveryState {
    const version = deps.getAppVersion();
    const feed = deps.getUpdateFeed();
    const downloadPageUrl = manualProbe?.downloadUrl || buildGithubReleasesUrl(feed.owner, feed.repo);
    const reason = activeReason ?? "bootstrap-error";
    return {
      locale: deps.getLocale(),
      isDark: deps.isDarkAppearance(),
      appVersion: version,
      reason,
      detail: activeDetail,
      stage: deps.getBootstrapStage(),
      ...deps.getPaths(),
      updater: recoverySnapshot(),
      manualProbe,
      downloadPageUrl,
      autoInstallAfterDownload,
      texts: {
        title: deps.translate("recoveryTitle"),
        subtitle: reason === "manual" ? `v${version}` : deps.translate("recoverySubtitle", { version }),
        dataSafe: deps.translate("recoveryDataSafe"),
        reasonSummary: resolveReasonSummary(reason),
        checkingUpdate: deps.translate("recoveryCheckingUpdate"),
        updateFoundAuto: deps.translate("recoveryUpdateFoundAuto", { targetVersion: "{{targetVersion}}" }),
        updateFoundManual: deps.translate("recoveryUpdateFoundManual", { targetVersion: "{{targetVersion}}" }),
        downloading: deps.translate("recoveryDownloading", { targetVersion: "{{targetVersion}}", percent: "{{percent}}" }),
        downloaded: deps.translate("recoveryDownloaded", { targetVersion: "{{targetVersion}}" }),
        withdrawn: deps.translate("recoveryWithdrawn"),
        noUpdateYet: deps.translate("recoveryNoUpdateYet", { version }),
        updateError: deps.translate("recoveryUpdateError"),
        manualHint: deps.translate("recoveryManualHint"),
        btnDownloadFix: deps.translate("recoveryBtnDownloadFix"),
        btnInstallFix: deps.translate("recoveryBtnInstallFix"),
        btnOpenDownload: deps.translate("recoveryBtnOpenDownload"),
        btnManualDownload: deps.translate("recoveryBtnManualDownload"),
        btnRecheck: deps.translate("recoveryBtnRecheck"),
        btnRestart: deps.translate("recoveryBtnRestart"),
        btnOpenData: deps.translate("recoveryBtnOpenData"),
        btnExportLogs: deps.translate("recoveryBtnExportLogs"),
        btnOpenLogs: deps.translate("recoveryBtnOpenLogs"),
        btnExit: deps.translate("recoveryBtnExit"),
        diagnosticToggle: deps.translate("recoveryDiagnosticToggle"),
        logExportedTemplate: deps.translate("recoveryLogExported", { path: "{{path}}" }),
      },
    };
  }

  function broadcastState(): void {
    if (!recoveryWindow || recoveryWindow.isDestroyed()) {
      return;
    }
    try {
      recoveryWindow.webContents.send(RECOVERY_STATE_CHANNEL, buildState());
    } catch (error) {
      void showFallback(error);
    }
  }

  function stopRecheckTimer(): void {
    if (recheckTimer) {
      clearTimeout(recheckTimer);
      recheckTimer = null;
    }
  }

  function clearBridgeTimer(): void {
    if (bridgeTimer) clearTimeout(bridgeTimer);
    bridgeTimer = null;
  }

  function releaseWindow(): void {
    clearBridgeTimer();
    if (visibilityRetry) clearTimeout(visibilityRetry);
    visibilityRetry = null;
    stopRecheckTimer();
    unsubscribeUpdater?.();
    unsubscribeUpdater = null;
    autoInstallAfterDownload = false;
    checking = null;
    manualProbe = null;
    const window = recoveryWindow;
    recoveryWindow = null;
    if (window && !window.isDestroyed()) window.close();
  }

  async function showFallback(error: unknown): Promise<void> {
    if (disposed || fallbackActive || !activeReason) return;
    fallbackActive = true;
    deps.logError("desktop.main.startup-recovery-fallback", error);
    releaseWindow();
    try {
      await deps.onFallback(new Error(`${activeDetail}\n${String(error)}`));
    } catch (dialogError) {
      deps.logError("desktop.main.recovery-dialog", dialogError);
    } finally {
      if (!disposed && activeReason) deps.onClosed();
    }
  }

  function finishStartup(): void {
    if (!rendererReady || !appShellReady || disposed) return;
    watchdog.disarm();
    if (activeReason !== "startup-timeout") return;
    activeReason = null;
    activeDetail = "";
    releaseWindow();
    deps.onRecovered();
  }

  async function refresh(window: BrowserWindow): Promise<StartupRecoveryState> {
    const controller = deps.getUpdaterController();
    if (controller && deps.getUpdaterSnapshot().status === "downloaded") {
      const latest = await controller.probeManualUpdate();
      if (window === recoveryWindow) {
        manualProbe = latest.status === "available" && latest.availableVersion === deps.getUpdaterSnapshot().availableVersion
          ? null : latest;
        broadcastState();
      }
      return buildState();
    }
    manualProbe = null;
    if (controller) {
      if (deps.getUpdaterSnapshot().isSupported) {
        try {
          await controller.checkForUpdates();
        } catch (error) {
          deps.logError("desktop.recovery.check-updates", error);
        }
      }
      const snapshot = deps.getUpdaterSnapshot();
      if (window === recoveryWindow && (!snapshot.isSupported || ["error", "not-available", "idle"].includes(snapshot.status))) {
        const result = await controller.probeManualUpdate();
        // A manual probe may explain a withdrawal, but must not override the native rollout decision.
        if (window === recoveryWindow && (snapshot.status !== "not-available" || !snapshot.isSupported || result.status === "withdrawn")) {
          manualProbe = result;
        }
      }
    }
    broadcastState();
    return buildState();
  }

  function checkForUpdates(): Promise<StartupRecoveryState> {
    if (checking) return checking;
    const window = recoveryWindow;
    if (!window || autoInstallAfterDownload) return Promise.resolve(buildState());
    lastFullCheck = Date.now();
    checking = refresh(window).finally(() => {
      if (recoveryWindow === window) checking = null;
    });
    return checking;
  }

  function backgroundCheck(): void {
    void checkForUpdates().catch(error => deps.logError("desktop.recovery.refresh", error));
  }

  function startRecheckTimer(): void {
    const window = recoveryWindow;
    if (!window || recheckTimer || window.isDestroyed()) return;
    const snapshot = deps.getUpdaterSnapshot();
    const now = Date.now();
    const fast = snapshot.channel === "release" && snapshot.isPackaged && !snapshot.availableVersion
      && manualProbe?.status !== "available" && process.env.AI_NOVEL_DESKTOP_DISABLE_UPDATER !== "true";
    const delay = deps.recheckIntervalMs ?? recoveryDelay(now - openedAt, now - lastFullCheck, signalFailures, fast);
    recheckTimer = setTimeout(async () => {
      recheckTimer = null;
      if (window !== recoveryWindow || window.isDestroyed()) return;
      try {
        if (checking || installing || autoInstallAfterDownload || deps.getUpdaterSnapshot().status === "downloading") return;
        if (deps.recheckIntervalMs || Date.now() - lastFullCheck >= RECOVERY_FULL_CHECK_MS) {
          await checkForUpdates();
        } else if (fast) {
          const priorCheck = lastFullCheck;
          const signal = await recoverySignal(deps.getUpdateFeed(), deps.getAppVersion());
          if (window !== recoveryWindow || lastFullCheck !== priorCheck) return;
          signalFailures = signal === "unavailable" ? signalFailures + 1 : 0;
          if (signal === "newer") await checkForUpdates();
        }
      } catch (error) {
        deps.logError("desktop.recovery.refresh", error);
      } finally {
        if (window === recoveryWindow) startRecheckTimer();
      }
    }, Math.max(1_000, delay));
    recheckTimer.unref();
  }

  async function triggerRecovery(reason: StartupFailureReason, detail: string): Promise<boolean> {
    if (disposed || fallbackActive) return false;
    if (activeReason) {
      if (activeReason === "startup-timeout" && reason !== "startup-timeout") {
        activeReason = reason;
        activeDetail = detail;
        broadcastState();
      }
      return true;
    }
    watchdog.disarm();
    activeReason = reason;
    activeDetail = detail;
    try {
      await openRecoveryWindow();
      return !fallbackActive && !!recoveryWindow;
    } catch (error) {
      await showFallback(error);
      return false;
    }
  }

  async function openRecoveryWindow(): Promise<void> {
    const scope = activeReason === "manual" ? "desktop.main.manual-recovery" : "desktop.main.startup-recovery";
    deps.appendLog(scope, `Opening recovery window (${activeReason}): ${activeDetail}`);
    deps.onBeforeOpenRecoveryWindow();
    deps.ensureUpdaterInitialized();
    unsubscribeUpdater = deps.subscribeUpdater(snapshot => {
      if (snapshot.status === "error") {
        autoInstallAfterDownload = false;
        installing = false;
      }
      broadcastState();
    });
    const initialState = buildState();
    const window = new deps.BrowserWindowCtor({
      width: 640,
      height: 580,
      minWidth: 520,
      minHeight: 460,
      show: false,
      autoHideMenuBar: true,
      title: initialState.texts.title,
      backgroundColor: initialState.isDark ? "#0f172a" : "#f8fafc",
      icon: deps.windowIcon,
      webPreferences: {
        preload: path.resolve(deps.preloadPath),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    recoveryWindow = window;
    window.on("closed", () => {
      if (window !== recoveryWindow) return;
      recoveryWindow = null;
      releaseWindow();
      if (!disposed && !installing) deps.onClosed();
    });
    const failed = (error: unknown) => {
      if (window === recoveryWindow) void showFallback(error);
    };
    window.webContents.on("preload-error", (_event, _file, error) => failed(error));
    window.webContents.on("did-fail-load", (_event, code, description, _url, mainFrame) => {
      if (mainFrame) failed(new Error(`${code}: ${description}`));
    });
    window.webContents.on("render-process-gone", (_event, details) => failed(new Error(details.reason)));
    bridgeTimer = setTimeout(() => failed(new Error("Recovery page did not respond")), deps.bridgeTimeoutMs ?? 10_000);
    bridgeTimer.unref();
    const htmlUrl = `data:text/html;charset=UTF-8,${encodeURIComponent(createRecoveryHtml(initialState))}`;
    await window.loadURL(htmlUrl);
    if (window !== recoveryWindow) return;
    openedAt = Date.now();
    signalFailures = 0;
    backgroundCheck();
    startRecheckTimer();
  }

  function markRecoveryReady(sender: unknown): void {
    if (!recoveryWindow || sender !== recoveryWindow.webContents || !bridgeTimer) return;
    clearBridgeTimer();
    showRecoveryWindow(recoveryWindow, true);
  }

  function showRecoveryWindow(window: BrowserWindow, retry: boolean): void {
    if (window !== recoveryWindow || window.isDestroyed()) return;
    try {
      window.show();
      if (!window.isVisible()) {
        // Windows may honor the launcher's initial show state on the first call only.
        if (!retry) throw new Error("Recovery window failed to become visible");
        visibilityRetry = setTimeout(() => showRecoveryWindow(window, false), 250);
        return;
      }
      window.focus();
      deps.appendLog("desktop.recovery.ready", `Recovery window visible (${activeReason}).`);
      broadcastState();
    } catch (error) {
      void showFallback(error);
    }
  }

  async function downloadAndInstallUpdate(version: unknown): Promise<StartupRecoveryState> {
    const window = recoveryWindow;
    const controller = deps.getUpdaterController();
    const snapshot = deps.getUpdaterSnapshot();
    if (!window || !controller || installing || autoInstallAfterDownload || checking) return buildState();
    if (!snapshot.isSupported) {
      await openDownloadPage(manualProbe?.downloadUrl);
      return buildState();
    }
    if (!version || version !== snapshot.availableVersion || !["update-available", "downloaded"].includes(snapshot.status)) {
      return buildState();
    }
    autoInstallAfterDownload = true;
    try {
      if (snapshot.status === "update-available") await controller.downloadUpdate();
      const downloaded = deps.getUpdaterSnapshot();
      if (window === recoveryWindow && autoInstallAfterDownload && downloaded.status === "downloaded"
          && downloaded.canInstall && downloaded.availableVersion === version) {
        // A release can be withdrawn during a long download. Only install the approved version.
        const latest = await controller.probeManualUpdate();
        if (window !== recoveryWindow || !autoInstallAfterDownload) return buildState();
        if (latest.status !== "available" || latest.availableVersion !== version) {
          manualProbe = latest;
          deps.appendLog("desktop.recovery.install", `Skipped stale or unconfirmed update ${version}: ${latest.status}`);
        } else {
          installing = true;
          controller.quitAndInstall();
        }
      }
    } catch (error) {
      installing = false;
      deps.logError("desktop.recovery.download-update", error);
    } finally {
      autoInstallAfterDownload = false;
      broadcastState();
    }
    return buildState();
  }

  async function openDownloadPage(requestedUrl?: string): Promise<string> {
    const feed = deps.getUpdateFeed();
    const fallbackUrl = buildGithubReleasesUrl(feed.owner, feed.repo);
    const candidate = requestedUrl && requestedUrl === manualProbe?.downloadUrl
      && manualProbe.status === "available" && isTrustedDownloadUrl(requestedUrl, feed.owner, feed.repo)
      ? requestedUrl : fallbackUrl;
    await deps.openExternalUrl(candidate);
    return candidate;
  }

  function attachMainWindowWatchers(window: BrowserWindow): void {
    window.webContents.on("preload-error", (_event, preloadFile, error) => {
      const message = error instanceof Error ? error.message : String(error);
      deps.logError("desktop.main.preload-error", new Error(`Preload failed (${preloadFile}): ${message}`));
      void triggerRecovery("preload-error", `${preloadFile}: ${message}`);
    });
    window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) {
        return;
      }
      const message = `code=${errorCode} (${errorDescription}) url=${validatedURL}`;
      deps.logError("desktop.main.renderer-load-failed", new Error(message));
      void triggerRecovery("renderer-load-failed", message);
    });
    window.webContents.on("render-process-gone", (_event, details) => {
      if (details?.reason === "clean-exit") {
        return;
      }
      if (rendererReady && appShellReady) {
        return;
      }
      const message = `reason=${details?.reason ?? "unknown"} exitCode=${details?.exitCode ?? -1}`;
      deps.logError("desktop.main.renderer-gone", new Error(message));
      void triggerRecovery("renderer-gone", message);
    });
  }

  return {
    attachMainWindowWatchers,
    startWatchdog() {
      watchdog.start();
    },
    markRendererReady() {
      rendererReady = true;
      finishStartup();
    },
    markAppShellReady() {
      appShellReady = true;
      finishStartup();
    },
    markRecoveryReady,
    triggerRecovery,
    getState: buildState,
    checkForUpdates,
    downloadAndInstallUpdate,
    openDownloadPage,
    isRecoveryActive: () => activeReason !== null,
    getRecoveryWindow: () => recoveryWindow,
    dispose() {
      disposed = true;
      activeReason = null;
      watchdog.disarm();
      releaseWindow();
    },
  };
}
