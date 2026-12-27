const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const {
  readDesktopDiagnosticsPreference,
  writeDesktopDiagnosticsPreference,
} = require("../dist/runtime/preferences/diagnostics");
const { createDesktopDiagnosticsController } = require("../dist/runtime/diagnostics");
const { assertSandboxedPreloadSource } = require("../scripts/packaging/verify-preload-sandbox.cjs");

const FAKE_DSN = "https://examplePublicKey@o0.ingest.sentry.io/0";

test("desktop diagnostics preference defaults to OFF, persists toggles, and recovers from corrupt JSON", (t) => {
  const appDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-diag-pref-"));
  t.after(() => fs.rmSync(appDataDir, { recursive: true, force: true }));

  assert.deepEqual(readDesktopDiagnosticsPreference(appDataDir), { enabled: false });
  assert.deepEqual(writeDesktopDiagnosticsPreference({ enabled: true }, appDataDir), { enabled: true });
  assert.deepEqual(readDesktopDiagnosticsPreference(appDataDir), { enabled: true });

  const filePath = path.join(appDataDir, "preferences", "diagnostics.json");
  assert.deepEqual(fs.readdirSync(path.join(appDataDir, "preferences")), ["diagnostics.json"]);
  fs.writeFileSync(filePath, "{invalid-json", "utf8");
  assert.deepEqual(readDesktopDiagnosticsPreference(appDataDir), { enabled: false });
});

test("desktop diagnostics controller never initializes Sentry when disabled, scrubs payloads when enabled, and stops on opt-out", async () => {
  let pref = { enabled: false };
  let initCount = 0;
  let closeCount = 0;
  let capturedOptions = null;
  const capturedEvents = [];

  const fakeSdk = {
    getDefaultIntegrations: () => [
      { name: "OnUncaughtException" },
      { name: "PreloadInjection" },
      { name: "Console" },
      { name: "ContextLines" },
      { name: "LocalVariables" },
      { name: "NodeFetch" },
      { name: "ChildProcess" },
      { name: "RendererEventLoopBlock" },
      { name: "Screenshots" },
      { name: "RendererProfiling" },
      { name: "ElectronBreadcrumbs" },
    ],
    init: (options) => {
      initCount += 1;
      capturedOptions = options;
    },
    captureException: (error, hint) => {
      const rawEvent = {
        exception: {
          values: [
            {
              type: error.name,
              value: error.message,
              stacktrace: {
                frames: [
                  {
                    filename: "C:\\Users\\Alice\\app\\desktop\\src\\main.ts",
                    abs_path: "C:\\Users\\Alice\\app\\desktop\\src\\main.ts",
                    vars: { apiKey: "sk-hidden-secret" },
                  },
                ],
              },
            },
          ],
        },
        tags: hint?.tags ?? {},
        request: { headers: { Authorization: "Bearer sk-hidden-secret" } },
      };
      const processed = capturedOptions.beforeSend(rawEvent);
      if (processed) capturedEvents.push(processed);
      return "evt-1";
    },
    close: async () => {
      closeCount += 1;
      return true;
    },
  };

  const controller = createDesktopDiagnosticsController({
    appVersion: "0.9.10",
    loadBuildConfig: () => ({ sentryDsn: FAKE_DSN, release: "anwa-desktop@0.9.10", environment: "release" }),
    loadPreference: () => pref,
    savePreference: (enabled) => {
      pref = { enabled };
      return pref;
    },
    loadSentrySdk: () => fakeSdk,
  });

  // Default OFF: zero SDK initialization, zero captured events.
  const initial = controller.initialize();
  assert.equal(initial.enabled, false);
  assert.equal(initial.active, false);
  assert.equal(initial.sentryConfigured, true);
  assert.equal(initCount, 0);
  assert.equal(controller.captureMainError("desktop.main.bootstrap", new Error("should not send")), null);
  assert.equal(capturedEvents.length, 0);

  // Opt-in ON: initializes with strict scrubbing & excluded dangerous integrations.
  const enabledSnapshot = await controller.setEnabled(true);
  assert.equal(enabledSnapshot.enabled, true);
  assert.equal(enabledSnapshot.active, true);
  assert.equal(initCount, 1);
  assert.equal(capturedOptions.dataCollection.userInfo, false);
  assert.equal(capturedOptions.dataCollection.httpHeaders, false);
  assert.deepEqual(capturedOptions.dataCollection.httpBodies, []);
  assert.equal(capturedOptions.dataCollection.genAI.inputs, false);
  assert.equal(capturedOptions.includeServerName, false);
  assert.equal(capturedOptions.ipcMode, 0);
  assert.equal(capturedOptions.release, "anwa-desktop@0.9.10");
  const integrationNames = capturedOptions.defaultIntegrations.map((item) => item.name);
  assert.deepEqual(integrationNames, ["OnUncaughtException"]);
  assert.equal(capturedOptions.beforeBreadcrumb({ category: "console", message: "secret prompt" }), null);

  controller.captureMainError(
    "desktop.main.bootstrap",
    new Error("林晚推开青铜古门 Crash Bearer sk-secret-token-12345 at C:\\Users\\Alice\\secret.db"),
  );
  assert.equal(capturedEvents.length, 1);
  const serialized = JSON.stringify(capturedEvents[0]);
  assert.equal(serialized.includes("sk-secret-token-12345"), false);
  assert.equal(serialized.includes("sk-hidden-secret"), false);
  assert.equal(serialized.includes("Alice"), false);
  assert.equal(serialized.includes("Authorization"), false);
  assert.equal(serialized.includes("林晚推开青铜古门"), false);
  assert.match(serialized, /Desktop main error/);

  // Opt-out OFF: closes SDK and stops capturing.
  const disabledSnapshot = await controller.setEnabled(false);
  assert.equal(disabledSnapshot.enabled, false);
  assert.equal(disabledSnapshot.active, false);
  assert.equal(closeCount, 1);
  assert.equal(controller.captureMainError("desktop.main.bootstrap", new Error("after opt out")), null);
  assert.equal(capturedEvents.length, 1);
});

test("desktop main initializes diagnostics before app.whenReady() and does not re-initialize after ready", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-main-diag-order-"));
  try {
    let appReady = false;
    let bootstrapCallback = null;
    const events = [];
    const electron = {
      app: {
        runningUnderARM64Translation: false,
        isPackaged: true,
        isReady: () => appReady,
        getPath: () => dir,
        setPath() {},
        setAppUserModelId() {},
        requestSingleInstanceLock: () => true,
        on() {},
        whenReady: () => ({
          then(callback) {
            events.push("whenReady-registered");
            bootstrapCallback = callback;
            return { catch() {} };
          },
        }),
        getVersion: () => "0.9.10",
        exit() {},
        quit() {},
        relaunch() {},
      },
      ipcMain: { handle() {}, on() {} },
      dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showMessageBox: async () => ({ response: 1 }), showSaveDialog: async () => ({ canceled: true }) },
      clipboard: { writeText() {} },
      shell: { openPath: async () => "", openExternal: async () => {} },
      BrowserWindow: class {
        constructor() {
          this.webContents = { on() {}, send() {}, session: { webRequest: { onBeforeSendHeaders() {} } } };
        }
        async loadURL() {}
        async loadFile() {}
        on() {}
        isDestroyed() { return false; }
        show() {}
        isVisible() { return true; }
        hide() {}
        focus() {}
        close() {}
      },
    };
    const stateModule = require.resolve("../dist/runtime/state");
    delete require.cache[stateModule];
    const modules = {
      electron,
      "./runtime/saveNovelExport": { saveNovelExport: async () => ({ cancelled: true }) },
      "./runtime/locale": {
        createDesktopLocalePreference: () => ({
          get: () => "zh-CN",
          set: () => "zh-CN",
          getFontSize: () => "medium",
          setFontSize: () => "medium",
          applySystemLocalesIfUnset() {},
          text: (key) => key,
        }),
      },
      "./runtime/preferences/lanAccess": {
        readDesktopLanAccessPreference: () => ({ enabled: false }),
        writeDesktopLanAccessPreference: (value) => value,
      },
      "./runtime/preferences/onboardingTips": {
        createOnboardingTipStore: () => ({ read: () => [], dismiss: () => [] }),
      },
      "./runtime/preferences/windowState": {
        createDebouncedWindowStateSaver: () => ({ schedule() {}, flush() {} }),
        createWindowStateStore: () => ({ read: () => ({ width: 1200, height: 800, isMaximized: false }), write: () => true }),
        MIN_WINDOW_HEIGHT: 600,
        MIN_WINDOW_WIDTH: 800,
      },
      "./runtime/state": require(stateModule),
      "./runtime/paths": {
        resolveDesktopAppDataDir: () => dir,
        resolveDesktopLogsDir: () => dir,
        resolveDesktopMainLogFile: () => path.join(dir, "desktop-main.log"),
        resolveDesktopWindowIcon: () => "icon.ico",
        resolveDesktopUpdateChannel: () => "beta",
        readDesktopUpdateFeedConfig: () => ({ owner: "ExplosiveCoderflome", repo: "AI-Novel-Writing-Assistant", channel: "beta", releaseType: "prerelease" }),
        isPortableDesktopRuntime: () => false,
        resolveRendererClientDistDir: () => dir,
        resolveRendererIndexHtml: () => "index.html",
        resolveDesktopRuntimeConfig: () => ({ mode: "desktop" }),
      },
      "./runtime/access": { configureDesktopAccessToken: () => undefined },
      "./runtime/logging": { appendDesktopLog() {}, cleanupDesktopLogs() {}, logDesktopError: () => path.join(dir, "err.log") },
      "./runtime/logBundle": { createDesktopLogBundle: () => path.join(dir, "bundle.zip") },
      "./runtime/updater": { initializeDesktopUpdater: () => ({ scheduleInitialCheck() {}, checkForUpdates: async () => {}, downloadUpdate: async () => {}, probeManualUpdate: async () => ({ status: "not-available" }), quitAndInstall() {} }) },
      "./runtime/startupRecovery": {
        createStartupRecoveryController: () => ({
          dispose() {},
          attachMainWindowWatchers() {},
          startWatchdog() {},
          isRecoveryActive: () => false,
          getRecoveryWindow: () => null,
          triggerRecovery: async () => {},
          openDownloadPage: async () => {},
          markRecoveryReady() {},
          getState: () => ({}),
          checkForUpdates: async () => {},
          downloadAndInstallUpdate: async () => {},
          markRendererReady() {},
          markAppShellReady() {},
        }),
      },
      "./runtime/server": {
        resolveDesktopServerPort: async () => 4012,
        startDesktopServer: async () => ({ host: "127.0.0.1", port: 4012, stop: async () => {} }),
      },
      "./runtime/dataImport": { extractPendingDatabaseImportPath: () => null, resolveSuggestedLegacyDatabasePath: () => null, getDesktopDataImportSnapshot: () => ({}), importLegacyDatabaseFromPath() {} },
      "./runtime/dataBackup": {
        BackupLimitError: class BackupLimitError extends Error {},
        extractPendingBackupRestorePath: () => null,
        getDesktopDataBackupSnapshot: () => ({}),
        resolveDesktopFullBackupRoot: () => dir,
        exportDesktopDataBackup: async () => ({}),
        inspectDesktopDataBackup: async () => ({}),
        createBackupRestoreRelaunchArgs: () => [],
        restoreDesktopDataBackupFromPath() {},
      },
      "./runtime/diagnostics": {
        createDesktopDiagnosticsController: () => ({
          initialize: () => {
            events.push(`diagnostics-init:ready=${appReady}`);
            return { enabled: true, sentryConfigured: true, active: true, release: "anwa-desktop@0.9.10", platform: `${process.platform}-${process.arch}` };
          },
          getSnapshot: () => ({ enabled: true, sentryConfigured: true, active: true, release: "anwa-desktop@0.9.10", platform: `${process.platform}-${process.arch}` }),
          setEnabled: async (enabled) => ({ enabled: Boolean(enabled), sentryConfigured: true, active: Boolean(enabled), release: "anwa-desktop@0.9.10", platform: `${process.platform}-${process.arch}` }),
          captureMainError: () => null,
          shutdown: async () => undefined,
        }),
      },
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/main.js"), "utf8"), {
      require: (name) => Object.hasOwn(modules, name) ? modules[name] : require(name),
      exports: {},
      __dirname: path.join(__dirname, "../dist"),
      process: { env: {}, argv: ["desktop.exe"], platform: process.platform, arch: process.arch },
      console: { error() {} },
      setTimeout() {},
    });

    assert.deepEqual(events, ["diagnostics-init:ready=false", "whenReady-registered"]);
    appReady = true;
    await bootstrapCallback();
    assert.deepEqual(events, ["diagnostics-init:ready=false", "whenReady-registered"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("desktop diagnostics controller cleans up partially created client on init failure and allows retry", async () => {
  let pref = { enabled: true };
  let attempt = 0;
  let closeCalls = 0;
  let leakedClient = null;
  const fakeSdk = {
    getDefaultIntegrations: () => [{ name: "EventFilters" }],
    getClient: () => leakedClient,
    init: () => {
      attempt += 1;
      leakedClient = {
        close: async () => {
          closeCalls += 1;
          leakedClient = null;
          return true;
        },
      };
      if (attempt === 1) {
        throw new Error("Simulated init failure after client creation");
      }
    },
    captureException: () => "evt-retry",
    close: async () => {
      closeCalls += 1;
      leakedClient = null;
      return true;
    },
  };

  const controller = createDesktopDiagnosticsController({
    appVersion: "0.9.10",
    loadBuildConfig: () => ({ sentryDsn: FAKE_DSN, release: "anwa-desktop@0.9.10", environment: "release" }),
    loadPreference: () => pref,
    savePreference: (enabled) => {
      pref = { enabled };
      return pref;
    },
    loadSentrySdk: () => fakeSdk,
  });

  const failed = controller.initialize();
  assert.equal(failed.active, false);
  await controller.shutdown();
  assert.equal(closeCalls, 1);
  assert.equal(leakedClient, null);

  const recovered = await controller.setEnabled(true);
  assert.equal(recovered.active, true);
  assert.equal(attempt, 2);
  assert.equal(controller.captureMainError("desktop.main.bootstrap", new Error("retry ok")), "evt-retry");

  await controller.shutdown();
  assert.equal(closeCalls, 2);
});

test("real @sentry/electron/main activates before ready, supports dynamic post-ready OFF->ON->OFF->ON toggles, and never leaks prose", async (t) => {
  const originalLoad = Module._load;
  const originalVersions = process.versions;
  let appReady = false;
  const registeredHandles = new Set();
  const envelopes = [];

  const fakeElectron = {
    app: {
      isReady: () => appReady,
      whenReady: () => Promise.resolve(),
      getAppPath: () => path.resolve(__dirname, ".."),
      getPath: () => os.tmpdir(),
      getName: () => "Biz Novel Studio",
      getVersion: () => "0.9.10",
      getAppMetrics: () => [],
      on() {},
    },
    protocol: {
      registerSchemesAsPrivileged() {
        throw new Error("registerSchemesAsPrivileged must not be called when ipcMode is disabled");
      },
    },
    ipcMain: {
      on() {},
      handle(channel) {
        if (registeredHandles.has(channel)) {
          throw new Error(`Duplicate ipcMain handler: ${channel}`);
        }
        registeredHandles.add(channel);
      },
    },
    session: { defaultSession: {} },
    webContents: { getAllWebContents: () => [] },
    utilityProcess: {},
    dialog: { showErrorBox() {} },
  };

  Object.defineProperty(process, "versions", {
    value: { ...originalVersions, electron: "35.7.5", chrome: "134.0.0" },
    configurable: true,
  });
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "electron") {
      return fakeElectron;
    }
    return originalLoad.apply(this, arguments);
  };

  const sentryMainPath = require.resolve("@sentry/electron/main", { paths: [path.resolve(__dirname, "..")] });
  delete require.cache[sentryMainPath];
  const realSentry = require(sentryMainPath);
  const transport = () => ({
    send: async (envelope) => {
      envelopes.push(envelope);
      return { statusCode: 200 };
    },
    flush: async () => true,
  });

  t.after(async () => {
    try {
      await realSentry.close(500);
    } catch {
      // Ignore cleanup errors.
    }
    Module._load = originalLoad;
    Object.defineProperty(process, "versions", { value: originalVersions, configurable: true });
    delete require.cache[sentryMainPath];
  });

  // Case A: default OFF keeps client uninitialized with zero network sends.
  let prefOff = { enabled: false };
  const offController = createDesktopDiagnosticsController({
    appVersion: "0.9.10",
    loadBuildConfig: () => ({ sentryDsn: FAKE_DSN, release: "anwa-desktop@0.9.10", environment: "release" }),
    loadPreference: () => prefOff,
    savePreference: (enabled) => {
      prefOff = { enabled };
      return prefOff;
    },
    loadSentrySdk: () => realSentry,
    transport,
  });
  const offInit = offController.initialize();
  assert.equal(offInit.active, false);
  assert.equal(realSentry.getClient(), undefined);
  assert.equal(envelopes.length, 0);

  // Case B: startup ON before ready activates cleanly and scrubs prose/prompt/secrets.
  let prefOn = { enabled: true };
  const onController = createDesktopDiagnosticsController({
    appVersion: "0.9.10",
    loadBuildConfig: () => ({ sentryDsn: FAKE_DSN, release: "anwa-desktop@0.9.10", environment: "release" }),
    loadPreference: () => prefOn,
    savePreference: (enabled) => {
      prefOn = { enabled };
      return prefOn;
    },
    loadSentrySdk: () => realSentry,
    transport,
  });
  const onInit = onController.initialize();
  assert.equal(onInit.active, true);
  assert.ok(realSentry.getClient());
  onController.captureMainError(
    "desktop.main.bootstrap",
    new Error("林晚推开青铜古门 SYSTEM_PROMPT: SECRET_PROMPT Bearer sk-real-electron-secret-999"),
  );
  await realSentry.flush(2000);
  assert.equal(envelopes.length, 1);
  const firstSerialized = JSON.stringify(envelopes[0]);
  assert.equal(firstSerialized.includes("林晚推开青铜古门"), false);
  assert.equal(firstSerialized.includes("SECRET_PROMPT"), false);
  assert.equal(firstSerialized.includes("sk-real-electron-secret-999"), false);
  assert.match(firstSerialized, /Desktop main error/);
  await onController.shutdown();
  assert.equal(realSentry.getClient(), undefined);

  // Case C: dynamic toggles after app.isReady() === true succeed cleanly without ready/IPC errors.
  appReady = true;
  const toggledOn1 = await offController.setEnabled(true);
  assert.equal(toggledOn1.active, true);
  assert.ok(realSentry.getClient());
  offController.captureMainError("desktop.main.runtime", new Error("SECRET_NOVEL_LINE_POST_READY"));
  await realSentry.flush(2000);
  assert.equal(envelopes.length, 2);
  assert.equal(JSON.stringify(envelopes[1]).includes("SECRET_NOVEL_LINE_POST_READY"), false);

  const toggledOff = await offController.setEnabled(false);
  assert.equal(toggledOff.active, false);
  assert.equal(realSentry.getClient(), undefined);
  assert.equal(offController.captureMainError("desktop.main.runtime", new Error("must not send")), null);

  const toggledOn2 = await offController.setEnabled(true);
  assert.equal(toggledOn2.active, true);
  assert.ok(realSentry.getClient());
  offController.captureMainError("desktop.main.runtime", new Error("SECRET_NOVEL_LINE_REENABLE"));
  await realSentry.flush(2000);
  assert.equal(envelopes.length, 3);
  assert.equal(JSON.stringify(envelopes[2]).includes("SECRET_NOVEL_LINE_REENABLE"), false);

  // Case D: simulate uncaught event passing through real client's beforeSend.
  const beforeSend = realSentry.getClient().getOptions().beforeSend;
  const uncaughtEvent = beforeSend({
    message: "林晚推开青铜古门 SYSTEM_PROMPT: SECRET_PROMPT_UNCAUGHT sk-secret-uncaught",
    exception: {
      values: [
        {
          type: "Uncaught Novel Prose Error",
          value: "林晚推开青铜古门 SYSTEM_PROMPT: SECRET_PROMPT_UNCAUGHT sk-secret-uncaught",
        },
      ],
    },
    tags: { app_component: "desktop-main" },
  });
  const uncaughtJson = JSON.stringify(uncaughtEvent);
  for (const forbidden of ["林晚推开青铜古门", "SECRET_PROMPT_UNCAUGHT", "sk-secret-uncaught", "Uncaught Novel Prose Error"]) {
    assert.equal(uncaughtJson.includes(forbidden), false, `real electron beforeSend leaked: ${forbidden}`);
  }
  await offController.shutdown();
});

test("compiled preload script remains strictly sandbox-safe (electron-only runtime require)", () => {
  const preloadPath = path.join(__dirname, "../dist/preload.js");
  const source = fs.readFileSync(preloadPath, "utf8");
  const modules = assertSandboxedPreloadSource(source, "dist/preload.js");
  assert.deepEqual(modules, ["electron"]);
  assert.match(source, /desktop:get-diagnostics-snapshot/);
  assert.match(source, /desktop:set-diagnostics-enabled/);
  assert.match(source, /desktop:open-external-url/);
});

test("desktop main IPC desktop:open-external-url permits only valid HTTPS URLs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-main-exturl-"));
  try {
    const handlers = new Map();
    const openedUrls = [];
    const electron = {
      app: {
        runningUnderARM64Translation: false,
        isPackaged: true,
        isReady: () => false,
        getPath: () => dir,
        setPath() {},
        setAppUserModelId() {},
        requestSingleInstanceLock: () => false,
        on() {},
        whenReady: () => ({ then() { return { catch() {} }; } }),
        getVersion: () => "0.9.10",
        exit() {},
        quit() {},
        relaunch() {},
      },
      ipcMain: {
        handle(channel, fn) { handlers.set(channel, fn); },
        on() {},
      },
      dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showMessageBox: async () => ({ response: 1 }), showSaveDialog: async () => ({ canceled: true }) },
      clipboard: { writeText() {} },
      shell: {
        openPath: async () => "",
        openExternal: async (url) => { openedUrls.push(url); },
      },
      BrowserWindow: class {},
    };
    const stateModule = require.resolve("../dist/runtime/state");
    delete require.cache[stateModule];
    const modules = {
      electron,
      "./runtime/saveNovelExport": { saveNovelExport: async () => ({ cancelled: true }) },
      "./runtime/locale": {
        createDesktopLocalePreference: () => ({
          get: () => "zh-CN", set: () => "zh-CN", getFontSize: () => "medium", setFontSize: () => "medium",
          applySystemLocalesIfUnset() {}, text: (key) => key,
        }),
      },
      "./runtime/preferences/lanAccess": { readDesktopLanAccessPreference: () => ({ enabled: false }), writeDesktopLanAccessPreference: (v) => v },
      "./runtime/preferences/onboardingTips": { createOnboardingTipStore: () => ({ read: () => [], dismiss: () => [] }) },
      "./runtime/preferences/windowState": {
        createDebouncedWindowStateSaver: () => ({ schedule() {}, flush() {} }),
        createWindowStateStore: () => ({ read: () => ({ width: 1200, height: 800, isMaximized: false }), write: () => true }),
        MIN_WINDOW_HEIGHT: 600, MIN_WINDOW_WIDTH: 800,
      },
      "./runtime/state": require(stateModule),
      "./runtime/paths": {
        resolveDesktopAppDataDir: () => dir, resolveDesktopLogsDir: () => dir,
        resolveDesktopMainLogFile: () => path.join(dir, "desktop-main.log"),
        resolveDesktopWindowIcon: () => "icon.ico", resolveDesktopUpdateChannel: () => "beta",
        readDesktopUpdateFeedConfig: () => ({ owner: "ExplosiveCoderflome", repo: "AI-Novel-Writing-Assistant", channel: "beta", releaseType: "prerelease" }),
        isPortableDesktopRuntime: () => false, resolveRendererClientDistDir: () => dir,
        resolveRendererIndexHtml: () => "index.html", resolveDesktopRuntimeConfig: () => ({ mode: "desktop" }),
      },
      "./runtime/access": { configureDesktopAccessToken: () => undefined },
      "./runtime/logging": { appendDesktopLog() {}, cleanupDesktopLogs() {}, logDesktopError: () => path.join(dir, "err.log") },
      "./runtime/logBundle": { createDesktopLogBundle: () => path.join(dir, "bundle.zip") },
      "./runtime/updater": { initializeDesktopUpdater: () => ({ scheduleInitialCheck() {}, checkForUpdates: async () => {}, downloadUpdate: async () => {}, probeManualUpdate: async () => ({ status: "not-available" }), quitAndInstall() {} }) },
      "./runtime/startupRecovery": {
        createStartupRecoveryController: () => ({
          dispose() {}, attachMainWindowWatchers() {}, startWatchdog() {}, isRecoveryActive: () => false,
          getRecoveryWindow: () => null, triggerRecovery: async () => {}, openDownloadPage: async () => {},
          markRecoveryReady() {}, getState: () => ({}), checkForUpdates: async () => {},
          downloadAndInstallUpdate: async () => {}, markRendererReady() {}, markAppShellReady() {},
        }),
      },
      "./runtime/server": { resolveDesktopServerPort: async () => 4012, startDesktopServer: async () => ({ host: "127.0.0.1", port: 4012, stop: async () => {} }) },
      "./runtime/dataImport": { extractPendingDatabaseImportPath: () => null, resolveSuggestedLegacyDatabasePath: () => null, getDesktopDataImportSnapshot: () => ({}), importLegacyDatabaseFromPath() {} },
      "./runtime/dataBackup": {
        BackupLimitError: class BackupLimitError extends Error {}, extractPendingBackupRestorePath: () => null,
        getDesktopDataBackupSnapshot: () => ({}), resolveDesktopFullBackupRoot: () => dir,
        exportDesktopDataBackup: async () => ({}), inspectDesktopDataBackup: async () => ({}),
        createBackupRestoreRelaunchArgs: () => [], restoreDesktopDataBackupFromPath() {},
      },
      "./runtime/diagnostics": {
        createDesktopDiagnosticsController: () => ({
          initialize: () => ({ enabled: false, sentryConfigured: false, active: false, release: "anwa-desktop@0.9.10", platform: `${process.platform}-${process.arch}` }),
          getSnapshot: () => ({ enabled: false, sentryConfigured: false, active: false, release: "anwa-desktop@0.9.10", platform: `${process.platform}-${process.arch}` }),
          setEnabled: async (enabled) => ({ enabled: Boolean(enabled), sentryConfigured: false, active: false, release: "anwa-desktop@0.9.10", platform: `${process.platform}-${process.arch}` }),
          captureMainError: () => null, shutdown: async () => undefined,
        }),
      },
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/main.js"), "utf8"), {
      require: (name) => Object.hasOwn(modules, name) ? modules[name] : require(name),
      exports: {}, __dirname: path.join(__dirname, "../dist"),
      process: { env: {}, argv: ["desktop.exe"], platform: process.platform, arch: process.arch },
      console: { error() {} }, setTimeout() {}, URL,
    });

    const openExternalHandler = handlers.get("desktop:open-external-url");
    assert.equal(typeof openExternalHandler, "function");

    const ok = await openExternalHandler({}, "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/new?template=bug_report.yml");
    assert.equal(ok.opened, true);
    assert.equal(openedUrls.length, 1);

    for (const badUrl of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "http://example.com/issue",
      "data:text/html,<script>alert(1)</script>",
      `https://example.com/${"a".repeat(2100)}`,
      "https://example.com/a\nb",
      "",
      null,
    ]) {
      await assert.rejects(() => openExternalHandler({}, badUrl));
    }
    assert.equal(openedUrls.length, 1, "Unsafe URLs must never reach shell.openExternal");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
