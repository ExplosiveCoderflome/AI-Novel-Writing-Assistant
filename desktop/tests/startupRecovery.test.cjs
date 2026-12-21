const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createDesktopLocalePreference } = require("../dist/runtime/locale");
const { createUpdaterSnapshot, desktopUpdaterStore } = require("../dist/runtime/state");
const {
  createRecoveryHtml,
  createStartupRecoveryController,
  createStartupWatchdog,
  isTrustedDownloadUrl,
  resolveStartupTimeoutMs,
} = require("../dist/runtime/startupRecovery");
const {
  compareSemver,
  pickPlatformReleaseAsset,
  probeGithubReleaseUpdate,
} = require("../dist/runtime/updater");

test("recovery preload stays strictly sandbox-compatible and exposes recovery bridge", async () => {
  const exposed = {};
  const invoked = [];
  const listeners = new Map();
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/recoveryPreload.js"), "utf8"), {
    exports: {},
    require(name) {
      assert.equal(name, "electron", `Sandboxed recovery preload cannot load ${name}`);
      return {
        contextBridge: { exposeInMainWorld: (key, value) => { exposed[key] = value; } },
        ipcRenderer: {
          invoke: async (...args) => { invoked.push(args); return { ok: true }; },
          on: (channel, fn) => listeners.set(channel, fn),
          removeListener: (channel) => listeners.delete(channel),
        },
      };
    },
  });

  const api = exposed.__AI_NOVEL_RECOVERY__;
  assert.ok(api, "recovery preload must expose __AI_NOVEL_RECOVERY__");
  await api.getState();
  await api.checkForUpdates();
  await api.downloadAndInstallUpdate();
  await api.openDownloadPage("https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest");
  await api.restartApp();
  await api.openDataDirectory();
  await api.openLogsDirectory();
  await api.bundleLogs();
  await api.exitApp();

  const received = [];
  const unsubscribe = api.subscribe((state) => received.push(state));
  listeners.get("desktop:recovery-state-changed")(null, { reason: "preload-error" });
  unsubscribe();
  assert.equal(listeners.size, 0);
  assert.deepEqual(received, [{ reason: "preload-error" }]);
  assert.deepEqual(invoked.map((item) => item[0]), [
    "desktop:recovery-get-state",
    "desktop:recovery-check-updates",
    "desktop:recovery-download-and-install",
    "desktop:recovery-open-download-page",
    "desktop:restart-app",
    "desktop:recovery-open-data-directory",
    "desktop:open-logs-directory",
    "desktop:bundle-logs",
    "desktop:recovery-exit-app",
  ]);
});

test("semver comparison, platform asset picker, and GitHub release probe work for manual recovery", async () => {
  assert.equal(compareSemver("0.9.6", "0.9.5"), 1);
  assert.equal(compareSemver("0.9.5", "0.9.5"), 0);
  assert.equal(compareSemver("0.9.5-beta.1", "0.9.5"), -1);

  const assets = [
    { name: "Biz-Novel-Studio-0.9.6-setup-x64.exe", browser_download_url: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.6/Biz-Novel-Studio-0.9.6-setup-x64.exe" },
    { name: "Biz-Novel-Studio-0.9.6-portable-x64.exe", browser_download_url: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.6/Biz-Novel-Studio-0.9.6-portable-x64.exe" },
    { name: "Biz-Novel-Studio-0.9.6-mac-arm64.dmg", browser_download_url: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.6/Biz-Novel-Studio-0.9.6-mac-arm64.dmg" },
    { name: "Biz-Novel-Studio-0.9.6-mac-x64.dmg", browser_download_url: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.6/Biz-Novel-Studio-0.9.6-mac-x64.dmg" },
    { name: "Biz-Novel-Studio-0.9.6-linux-x86_64.AppImage", browser_download_url: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.6/Biz-Novel-Studio-0.9.6-linux-x86_64.AppImage" },
  ];
  assert.match(pickPlatformReleaseAsset(assets, { version: "0.9.6", platform: "win32", arch: "x64", isPortable: false }), /setup-x64\.exe$/);
  assert.match(pickPlatformReleaseAsset(assets, { version: "0.9.6", platform: "win32", arch: "x64", isPortable: true }), /portable-x64\.exe$/);
  assert.match(pickPlatformReleaseAsset(assets, { version: "0.9.6", platform: "darwin", arch: "arm64", isPortable: false }), /mac-arm64\.dmg$/);
  assert.match(pickPlatformReleaseAsset(assets, { version: "0.9.6", platform: "darwin", arch: "x64", isPortable: false }), /mac-x64\.dmg$/);
  assert.match(pickPlatformReleaseAsset(assets, { version: "0.9.6", platform: "linux", arch: "x64", isPortable: false }), /\.AppImage$/);

  const probe = await probeGithubReleaseUpdate({
    currentVersion: "0.9.5",
    updateChannel: "release",
    isPortable: false,
    platform: "darwin",
    arch: "arm64",
    fetchImpl: async url => url.endsWith("/latest-mac.yml") ? { ok: true, text: async () => "version: 0.9.6" } : ({
      ok: true,
      json: async () => ({
        tag_name: "v0.9.6",
        html_url: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/tag/v0.9.6",
        assets: [...assets, { name: "latest-mac.yml" }],
      }),
    }),
  });
  assert.equal(probe.status, "available");
  assert.equal(probe.availableVersion, "0.9.6");
  assert.match(probe.downloadUrl, /mac-arm64\.dmg$/);

  const upToDate = await probeGithubReleaseUpdate({
    currentVersion: "0.9.6",
    updateChannel: "release",
    isPortable: false,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        tag_name: "v0.9.6",
        html_url: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/tag/v0.9.6",
        assets,
      }),
    }),
  });
  assert.equal(upToDate.status, "not-available");
  assert.equal(upToDate.availableVersion, null);

  const failed = await probeGithubReleaseUpdate({
    currentVersion: "0.9.5",
    updateChannel: "release",
    isPortable: false,
    fetchImpl: async () => { throw new Error("network down"); },
  });
  assert.equal(failed.status, "error");
  assert.match(failed.downloadUrl, /github\.com\/ExplosiveCoderflome\/AI-Novel-Writing-Assistant\/releases\/latest$/);
});

test("download URL validator allows only official GitHub release hosts", () => {
  assert.equal(
    isTrustedDownloadUrl("https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest", "ExplosiveCoderflome", "AI-Novel-Writing-Assistant"),
    true,
  );
  assert.equal(
    isTrustedDownloadUrl("https://objects.githubusercontent.com/some-release-asset", "ExplosiveCoderflome", "AI-Novel-Writing-Assistant"),
    false,
  );
  assert.equal(
    isTrustedDownloadUrl("https://evil.example.com/Biz-Novel-Studio.exe", "ExplosiveCoderflome", "AI-Novel-Writing-Assistant"),
    false,
  );
  assert.equal(
    isTrustedDownloadUrl("file:///C:/Windows/System32/cmd.exe", "ExplosiveCoderflome", "AI-Novel-Writing-Assistant"),
    false,
  );
});

test("startup watchdog fires on timeout unless both renderer and app shell become ready", () => {
  assert.equal(resolveStartupTimeoutMs({ AI_NOVEL_STARTUP_TIMEOUT_MS: "5000" }), 5000);
  assert.equal(resolveStartupTimeoutMs({ AI_NOVEL_STARTUP_TIMEOUT_MS: "10" }), 60000);

  let callback = null;
  let cleared = false;
  let timedOut = 0;
  const watchdog = createStartupWatchdog({
    timeoutMs: 12000,
    onTimeout: () => { timedOut += 1; },
    setTimer: (fn) => { callback = fn; return { unref() {} }; },
    clearTimer: () => { cleared = true; },
  });
  watchdog.start();
  assert.equal(watchdog.isActive(), true);
  watchdog.disarm();
  assert.equal(cleared, true);
  assert.equal(watchdog.isActive(), false);
  callback();
  assert.equal(timedOut, 0);

  let secondCallback = null;
  const second = createStartupWatchdog({
    timeoutMs: 12000,
    onTimeout: () => { timedOut += 1; },
    setTimer: (fn) => { secondCallback = fn; return { unref() {} }; },
    clearTimer: () => {},
  });
  second.start();
  secondCallback();
  assert.equal(timedOut, 1);
});

function createFakeWindowHarness() {
  const created = [];
  class FakeBrowserWindow {
    constructor(options) {
      this.options = options;
      this.events = new Map();
      this.webEvents = new Map();
      this.sent = [];
      this.destroyed = false;
      this.shown = false;
      this.hidden = false;
      this.webContents = {
        on: (event, fn) => { this.webEvents.set(event, fn); return this.webContents; },
        send: (channel, payload) => { this.sent.push({ channel, payload }); },
        session: { webRequest: { onBeforeSendHeaders() {} } },
      };
      created.push(this);
    }
    on(event, fn) { this.events.set(event, fn); return this; }
    async loadURL(url) { this.url = url; }
    show() { this.shown = true; }
    hide() { this.hidden = true; }
    focus() { this.focused = true; }
    close() { this.destroyed = true; this.events.get("closed")?.(); }
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.shown; }
  }
  return { FakeBrowserWindow, created };
}

test("preload-error immediately opens sandboxed recovery window and completes one-click auto-repair", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-recovery-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const locale = createDesktopLocalePreference(dir);
  const { FakeBrowserWindow, created } = createFakeWindowHarness();
  let beforeOpenCalls = 0;
  let checkCalls = 0;
  let downloadCalls = 0;
  let quitAndInstallCalls = 0;
  const externalUrls = [];

  const setUpdaterState = (overrides) => {
    desktopUpdaterStore.setSnapshot(createUpdaterSnapshot({
      status: "idle",
      message: "",
      currentVersion: "0.9.5",
      availableVersion: null,
      progressPercent: null,
      bytesPerSecond: null,
      channel: "release",
      isPortable: false,
      isPackaged: true,
      isSupported: true,
      canInstall: false,
      lastCheckedAt: null,
      ...overrides,
    }));
  };
  setUpdaterState({});

  const fakeUpdater = {
    async checkForUpdates() {
      checkCalls += 1;
      setUpdaterState({ status: "update-available", availableVersion: "0.9.6" });
    },
    async downloadUpdate() {
      downloadCalls += 1;
      setUpdaterState({ status: "downloading", availableVersion: "0.9.6", progressPercent: 45 });
      setUpdaterState({ status: "downloaded", availableVersion: "0.9.6", progressPercent: 100, canInstall: true });
    },
    async probeManualUpdate() {
      return {
        status: "available",
        currentVersion: "0.9.5",
        availableVersion: "0.9.6",
        downloadUrl: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/tag/v0.9.6",
        releaseUrl: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/tag/v0.9.6",
      };
    },
    quitAndInstall() { quitAndInstallCalls += 1; },
    scheduleInitialCheck() {},
  };

  const controller = createStartupRecoveryController({
    BrowserWindowCtor: FakeBrowserWindow,
    preloadPath: path.join(__dirname, "../dist/recoveryPreload.js"),
    windowIcon: "icon.ico",
    isDarkAppearance: () => false,
    getLocale: () => locale.get(),
    translate: (key, params) => locale.text(key, params),
    getAppVersion: () => "0.9.5",
    getBootstrapStage: () => "server-healthy",
    getUpdaterSnapshot: () => desktopUpdaterStore.getSnapshot(),
    subscribeUpdater: (listener) => desktopUpdaterStore.subscribe(listener),
    getUpdaterController: () => fakeUpdater,
    ensureUpdaterInitialized: () => {},
    getPaths: () => ({ dataDir: dir, logDir: path.join(dir, "logs"), logFile: path.join(dir, "logs", "desktop-main.log") }),
    getUpdateFeed: () => ({ owner: "ExplosiveCoderflome", repo: "AI-Novel-Writing-Assistant" }),
    openExternalUrl: async (url) => { externalUrls.push(url); },
    onBeforeOpenRecoveryWindow: () => { beforeOpenCalls += 1; },
    appendLog() {},
    logError: () => path.join(dir, "logs", "desktop-main.log"),
    timeoutMs: 60_000,
    recheckIntervalMs: 60_000,
  });
  t.after(() => controller.dispose());

  const mainWindow = new FakeBrowserWindow({ show: false });
  controller.attachMainWindowWatchers(mainWindow);
  mainWindow.webEvents.get("preload-error")(null, "preload.js", new Error("module not found: ./runtime/locale/contract"));
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(beforeOpenCalls, 1);
  assert.equal(controller.isRecoveryActive(), true);
  assert.equal(checkCalls, 1);
  const recoveryWindow = controller.getRecoveryWindow();
  assert.ok(recoveryWindow);
  assert.equal(recoveryWindow.options.webPreferences.sandbox, true);
  assert.equal(recoveryWindow.options.webPreferences.contextIsolation, true);
  assert.equal(recoveryWindow.options.webPreferences.nodeIntegration, false);
  assert.match(decodeURIComponent(recoveryWindow.url), /软件启动遇到问题/);
  assert.match(decodeURIComponent(recoveryWindow.url), /v0\.9\.5/);

  await controller.downloadAndInstallUpdate("0.9.6");
  assert.equal(downloadCalls, 1);
  assert.equal(quitAndInstallCalls, 1);

  // Untrusted URLs are rejected and fall back to the official GitHub Releases URL.
  const opened = await controller.openDownloadPage("https://malicious.example.com/fake.exe");
  assert.equal(opened, "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest");
  assert.deepEqual(externalUrls, ["https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"]);
});

test("recovery window probes manual release download when auto-updater is disabled (Mac / portable)", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-recovery-manual-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const locale = createDesktopLocalePreference(dir);
  locale.set("en");
  const { FakeBrowserWindow } = createFakeWindowHarness();
  const externalUrls = [];

  desktopUpdaterStore.setSnapshot(createUpdaterSnapshot({
    status: "disabled",
    message: "Mac 版请下载新版安装包后手动安装。",
    currentVersion: "0.9.5",
    availableVersion: null,
    progressPercent: null,
    bytesPerSecond: null,
    channel: "release",
    isPortable: false,
    isPackaged: true,
    isSupported: false,
    canInstall: false,
    lastCheckedAt: null,
  }));

  const macUrl = "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.6/Biz-Novel-Studio-0.9.6-mac-arm64.dmg";
  const controller = createStartupRecoveryController({
    BrowserWindowCtor: FakeBrowserWindow,
    preloadPath: path.join(__dirname, "../dist/recoveryPreload.js"),
    windowIcon: "icon.icns",
    isDarkAppearance: () => true,
    getLocale: () => locale.get(),
    translate: (key, params) => locale.text(key, params),
    getAppVersion: () => "0.9.5",
    getBootstrapStage: () => "server-healthy",
    getUpdaterSnapshot: () => desktopUpdaterStore.getSnapshot(),
    subscribeUpdater: (listener) => desktopUpdaterStore.subscribe(listener),
    getUpdaterController: () => ({
      checkForUpdates: async () => {},
      downloadUpdate: async () => {},
      probeManualUpdate: async () => ({
        status: "available",
        currentVersion: "0.9.5",
        availableVersion: "0.9.6",
        downloadUrl: macUrl,
        releaseUrl: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/tag/v0.9.6",
      }),
      quitAndInstall() {},
      scheduleInitialCheck() {},
    }),
    ensureUpdaterInitialized: () => {},
    getPaths: () => ({ dataDir: dir, logDir: path.join(dir, "logs"), logFile: path.join(dir, "logs", "desktop-main.log") }),
    getUpdateFeed: () => ({ owner: "ExplosiveCoderflome", repo: "AI-Novel-Writing-Assistant" }),
    openExternalUrl: async (url) => { externalUrls.push(url); },
    onBeforeOpenRecoveryWindow: () => {},
    appendLog() {},
    logError: () => path.join(dir, "logs", "desktop-main.log"),
    timeoutMs: 60_000,
    recheckIntervalMs: 60_000,
  });
  t.after(() => controller.dispose());

  await controller.triggerRecovery("startup-timeout", "Timed out waiting for renderer");
  await new Promise((resolve) => setTimeout(resolve, 25));

  const state = controller.getState();
  assert.equal(state.manualProbe.status, "available");
  assert.equal(state.manualProbe.availableVersion, "0.9.6");
  assert.equal(state.downloadPageUrl, macUrl);
  const html = createRecoveryHtml(state);
  assert.match(html, /Startup encountered a problem/);
  assert.match(html, /Back up your manuscripts/);

  await controller.downloadAndInstallUpdate("0.9.6");
  assert.deepEqual(externalUrls, [macUrl]);
});

test("manual recovery rejects wrong architectures, install types, repositories and withdrawn builds", async () => {
  const root = "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases";
  const asset = suffix => {
    const name = `Biz-Novel-Studio-0.9.6-${suffix}`;
    return { name, browser_download_url: `${root}/download/v0.9.6/${name}` };
  };
  const options = { platform: "win32", arch: "x64", version: "0.9.6", isPortable: false };
  const setup = asset("setup-x64.exe");
  assert.equal(pickPlatformReleaseAsset([setup], { ...options, isPortable: true }), null);
  assert.equal(pickPlatformReleaseAsset([setup], { ...options, version: "0.9.7" }), null);
  assert.equal(pickPlatformReleaseAsset([asset("mac-arm64.dmg")], { ...options, platform: "darwin" }), null);
  assert.equal(pickPlatformReleaseAsset([asset("linux-x86_64.AppImage")], { ...options, platform: "linux", arch: "arm64" }), null);
  assert.equal(pickPlatformReleaseAsset([{ ...setup, browser_download_url: setup.browser_download_url.replace("ExplosiveCoderflome", "other") }], options), null);
  for (const suffix of ["evil", "/download/v0.9.5/" + setup.name, "/latest?evil", "/latest/../latest"]) {
    assert.equal(isTrustedDownloadUrl(root + suffix, "ExplosiveCoderflome", "AI-Novel-Writing-Assistant"), false);
  }
  const probe = data => probeGithubReleaseUpdate({ ...options, currentVersion: "0.9.5", updateChannel: "release",
    fetchImpl: async () => ({ ok: true, json: async () => data }) });
  assert.equal((await probe({ tag_name: "v0.9.4" })).status, "withdrawn");
  assert.equal((await probe({ tag_name: "v0.9.6", draft: true })).status, "error");
  assert.equal((await probe({ tag_name: "v0.9.6", prerelease: true })).status, "error");
  assert.equal((await probe({ tag_name: "v0.9.6", html_url: "https://github.com/other/repo", assets: [] })).downloadUrl, `${root}/latest`);
});

test("manual recovery follows channel, draft visibility and the native rollout cohort", async () => {
  const probe = (channel, eligible, yaml, prerelease = true) => probeGithubReleaseUpdate({
    currentVersion: "0.9.5", updateChannel: channel, platform: "win32", isPortable: true,
    matchesRollout: async info => eligible && info.stagingPercentage === 20,
    fetchImpl: async url => url.startsWith("https://api.github.com/") ? {
      ok: true, json: async () => [
        { tag_name: "v0.9.7", draft: true },
        { tag_name: "v0.9.6", prerelease, assets: [{ name: "latest.yml" }] },
      ],
    } : { ok: url.endsWith("/download/v0.9.6/latest.yml"), text: async () => yaml },
  });
  const staged = "version: 0.9.6\nstagingPercentage: 20";
  assert.equal((await probe("beta", true, staged)).availableVersion, "0.9.6");
  assert.equal((await probe("release", true, staged)).status, "error");
  assert.equal((await probe("release", false, staged, false)).status, "not-available");
  assert.equal((await probe("beta", false, staged)).availableVersion, null);
  assert.equal((await probe("beta", true, "version: 0.9.7")).status, "error");
  assert.equal((await probe("beta", true, "version: 0.9.6\nstagingPercentage: bad")).status, "error");
});

test("scheduled checks never approve downloads and overlapping checks share one request", async () => {
  const updater = new (require("node:events").EventEmitter)();
  let checks = 0, downloads = 0, installs = 0, scheduled;
  updater.checkForUpdates = async () => {
    checks++;
    updater.emit("checking-for-update");
    updater.emit("update-available", { version: "0.9.6" });
  };
  updater.downloadUpdate = async () => { downloads++; updater.emit("update-downloaded", { version: "0.9.6" }); };
  updater.quitAndInstall = () => { installs++; };
  const exports = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/runtime/updater.js"), "utf8"), {
    exports, process: { platform: "win32", env: {}, resourcesPath: "fixture" },
    setTimeout(fn) { scheduled = fn; return { unref() {} }; },
    require(name) {
      if (name === "electron-updater") return { autoUpdater: updater };
      if (name === "node:fs") return { existsSync: () => true };
      if (name === "./state") return { desktopUpdaterStore, createUpdaterSnapshot };
      if (name === "./logging") return { appendDesktopLog() {}, logDesktopError() {} };
      return require(name);
    },
  });
  const controller = exports.initializeDesktopUpdater({ currentVersion: "0.9.5", isPackaged: true, isPortable: false, updateChannel: "release" });
  controller.scheduleInitialCheck(1500);
  await Promise.all([controller.checkForUpdates(), controller.checkForUpdates()]);
  assert.equal(checks, 1);
  scheduled();
  await controller.checkForUpdates();
  assert.equal(checks, 2);
  assert.equal(downloads, 0);
  controller.quitAndInstall();
  assert.equal(installs, 0);
  await Promise.all([controller.downloadUpdate(), controller.downloadUpdate()]);
  controller.quitAndInstall();
  controller.quitAndInstall();
  assert.equal(downloads, 1);
  assert.equal(installs, 1);
});

function recoveryHarness(t, options = {}) {
  const { FakeBrowserWindow } = createFakeWindowHarness();
  const calls = { fallback: 0, closed: 0, restored: 0, subscriptions: 0, installed: 0 };
  let snapshot = { currentVersion: "0.9.5", isSupported: true, status: "update-available", availableVersion: "0.9.6" };
  let notify;
  const publish = state => { snapshot = { ...snapshot, ...state }; notify?.(snapshot); };
  const updater = {
    async checkForUpdates() {},
    async downloadUpdate() { publish({ status: "downloaded", canInstall: true }); },
    async probeManualUpdate() { return { status: "withdrawn", availableVersion: null }; },
    quitAndInstall() { calls.installed++; },
  };
  const controller = createStartupRecoveryController({
    BrowserWindowCtor: FakeBrowserWindow, preloadPath: "recoveryPreload.js", windowIcon: "icon.ico",
    isDarkAppearance: () => false, getLocale: () => "en", translate: key => key,
    getAppVersion: () => "0.9.5", getBootstrapStage: () => "server-starting",
    getUpdaterSnapshot: () => snapshot, getUpdaterController: () => updater,
    subscribeUpdater(listener) { calls.subscriptions++; notify = listener; return () => { calls.subscriptions--; notify = null; }; },
    ensureUpdaterInitialized() {}, getPaths: () => ({ dataDir: "test", logDir: "test", logFile: "test.log" }),
    getUpdateFeed: () => ({ owner: "owner", repo: "repo" }), onBeforeOpenRecoveryWindow() {},
    onFallback: async () => { calls.fallback++; }, onClosed: () => { calls.closed++; }, onRecovered: () => { calls.restored++; },
    appendLog() {}, logError() {}, ...options,
  });
  t.after(() => controller.dispose());
  return { controller, calls, publish, updater };
}

test("manual fallback cannot override a negative native check but can explain a withdrawal", async t => {
  const { controller, updater, publish } = recoveryHarness(t);
  publish({ status: "not-available", availableVersion: null });
  updater.probeManualUpdate = async () => ({ status: "available", availableVersion: "0.9.6" });
  await controller.triggerRecovery("startup-timeout", "slow server");
  await controller.checkForUpdates();
  assert.equal(controller.getState().manualProbe, null);
  updater.probeManualUpdate = async () => ({ status: "withdrawn", availableVersion: null });
  await controller.checkForUpdates();
  assert.equal(controller.getState().manualProbe.status, "withdrawn");
});

test("late startup restores workspace and clears subscriptions and install intent", async t => {
  const { controller, calls, updater, publish } = recoveryHarness(t);
  await controller.triggerRecovery("startup-timeout", "slow server");
  const recovery = controller.getRecoveryWindow();
  controller.markRecoveryReady({});
  assert.equal(recovery.shown, false);
  controller.markRecoveryReady(recovery.webContents);
  assert.equal(recovery.shown, true);
  const download = Promise.withResolvers();
  updater.downloadUpdate = () => download.promise;
  const approved = controller.downloadAndInstallUpdate("0.9.6");
  controller.markRendererReady();
  assert.equal(controller.isRecoveryActive(), true);
  controller.markAppShellReady();
  publish({ status: "downloaded", canInstall: true });
  download.resolve();
  await approved;
  assert.equal(controller.isRecoveryActive(), false);
  assert.equal(recovery.destroyed, true);
  assert.equal(controller.getState().autoInstallAfterDownload, false);
  assert.deepEqual(calls, { fallback: 0, closed: 0, restored: 1, subscriptions: 0, installed: 0 });
});

test("withdrawn downloads, failed downloads and stale approvals cannot restart the app", async t => {
  const { controller, calls, updater, publish } = recoveryHarness(t);
  await controller.triggerRecovery("preload-error", "broken");
  await controller.downloadAndInstallUpdate("0.9.7");
  assert.equal(controller.getState().updater.status, "update-available");
  await controller.downloadAndInstallUpdate("0.9.6");
  assert.equal(controller.getState().manualProbe.status, "withdrawn");
  assert.equal(controller.getState().updater.canInstall, false);
  publish({ status: "update-available", canInstall: false });
  updater.downloadUpdate = async () => { throw Error("offline"); };
  await controller.downloadAndInstallUpdate("0.9.6");
  publish({ status: "downloaded", canInstall: true });
  assert.equal(calls.installed, 0);
  controller.getRecoveryWindow().close();
  assert.equal(calls.closed, 1);
  assert.equal(calls.subscriptions, 0);
});

for (const reason of ["preload-error", "did-fail-load", "render-process-gone", "load-rejection", "bridge-timeout"]) {
  test(`recovery ${reason} leads to a single system fallback`, async t => {
    const { FakeBrowserWindow } = createFakeWindowHarness();
    if (reason === "load-rejection") FakeBrowserWindow.prototype.loadURL = async () => { throw Error("broken page"); };
    const { controller, calls } = recoveryHarness(t, { BrowserWindowCtor: FakeBrowserWindow, bridgeTimeoutMs: 10 });
    await controller.triggerRecovery("preload-error", "broken");
    const window = controller.getRecoveryWindow();
    if (reason === "bridge-timeout") await new Promise(resolve => setTimeout(resolve, 30));
    else if (window) window.webEvents.get(reason)(null, { reason: "crashed" }, Error("broken"), "", true);
    await controller.triggerRecovery("bootstrap-error", "duplicate");
    assert.equal(calls.fallback, 1);
    assert.equal(calls.closed, 1);
    assert.equal(calls.subscriptions, 0);
    assert.equal(controller.getRecoveryWindow(), null);
  });
}


test("a launcher hiding the first window gets one retry and only a visible recovery page passes", async t => {
  const logs = [];
  const { controller, calls } = recoveryHarness(t, { appendLog: scope => logs.push(scope) });
  await controller.triggerRecovery("manual", "--startup-recovery");
  const recovery = controller.getRecoveryWindow();
  let attempts = 0;
  recovery.show = () => { recovery.shown = ++attempts > 1; };
  controller.markRecoveryReady(recovery.webContents);
  assert.equal(logs.includes("desktop.recovery.ready"), false);
  await new Promise(resolve => setTimeout(resolve, 320));
  assert.equal(attempts, 2);
  assert.equal(logs.includes("desktop.recovery.ready"), true);
  assert.equal(calls.fallback, 0);
});


test("stable recovery follows official version hints only and backs off without losing full checks", async () => {
  const { recoveryDelay, recoverySignal } = require("../dist/runtime/recoverySignal");
  const feed = { owner: "example", repo: "app" };
  const probe = (location, status = 302) => recoverySignal(feed, "1.2.3", async (url, init) => {
    assert.equal(url, "https://github.com/example/app/releases/latest");
    assert.equal(init.method, "HEAD");
    assert.equal(init.redirect, "manual");
    return new Response(null, { status, headers: { location } });
  });
  assert.equal(await probe("/example/app/releases/tag/v1.2.4"), "newer");
  assert.equal(await probe("/example/app/releases/tag/v1.2.2"), "unchanged");
  assert.equal(await probe("/other/app/releases/tag/v9.9.9"), "unavailable");
  assert.equal(await probe("https://example.org/example/app/releases/tag/v9.9.9"), "unavailable");
  assert.equal(await probe("/example/app/releases/tag/v1.2.4-beta.1"), "unavailable");
  assert.equal(await probe("/example/app/releases/tag/v1.2.4", 429), "unavailable");
  assert.equal(recoveryDelay(0, 0, 0, true), 30000);
  assert.equal(recoveryDelay(30000, 30000, 1, true), 60000);
  assert.equal(recoveryDelay(90000, 90000, 2, true), 90000);
  assert.equal(recoveryDelay(1800000, 0, 0, true), 180000);
  assert.equal(recoveryDelay(0, 0, 0, false), 180000);
});
