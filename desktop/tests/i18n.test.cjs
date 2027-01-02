const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { BackupLimitError } = require("../dist/runtime/dataBackup");
const { DESKTOP_UI_LOCALES, createDesktopLocalePreference, resolveDesktopLocale, resolveDesktopSystemLocale } = require("../dist/runtime/locale");

test("desktop locale aliases follow the shared native contract", () => {
  assert.equal(resolveDesktopLocale("EN_us.UTF-8"), "en");
  assert.equal(resolveDesktopLocale("zh-Hant-TW"), "zh-CN");
  assert.equal(resolveDesktopLocale("POSIX"), null);
  assert.equal(resolveDesktopSystemLocale(["qtz-XA"]), "en");
  assert.equal(resolveDesktopSystemLocale(["C"]), "zh-CN");
});

function temporaryDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "novel-i18n-test-"));
  t.after(() => {
    assert.equal(path.dirname(directory), os.tmpdir());
    assert.ok(path.basename(directory).startsWith("novel-i18n-test-"));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

test("native locale survives restart, rejects unsupported inputs and tolerates unusable preference storage", t => {
  const directory = temporaryDirectory(t);
  const preference = createDesktopLocalePreference(directory);
  assert.equal(preference.get(), "zh-CN");
  assert.equal(preference.set("en"), true);
  assert.equal(createDesktopLocalePreference(directory).get(), "en");
  for (const invalid of [null, {}, "EN", "qtz", "../../other"]) assert.equal(preference.set(invalid), false);
  assert.equal(preference.get(), "en");
  assert.equal(preference.text("importDatabase"), "Import this database");
  assert.equal(preference.set("zh-CN"), true);
  assert.equal(preference.text("importDatabase"), "导入此数据库");
  const blocked = path.join(directory, "blocked");fs.writeFileSync(blocked, "existing fixture");
  const inMemory = createDesktopLocalePreference(blocked);
  assert.equal(inMemory.set("en"), false);
  assert.equal(inMemory.get(), "en");
  assert.equal(fs.readFileSync(blocked, "utf8"), "existing fixture");
  fs.writeFileSync(path.join(directory, "ui-locale.json"), "{broken");
  assert.equal(createDesktopLocalePreference(directory).get(), "zh-CN");
});

test("text size survives restart without freezing the system language or losing a saved language", t => {
  const directory = temporaryDirectory(t);
  const initial = createDesktopLocalePreference(directory);
  assert.equal(initial.getFontSize(), "standard");
  assert.equal(initial.setFontSize("extraLarge"), true);
  const reopened = createDesktopLocalePreference(directory);
  assert.equal(reopened.applySystemLocalesIfUnset(["en-US"]), "en");
  assert.equal(reopened.getFontSize(), "extraLarge");
  assert.equal(reopened.set("zh-CN"), true);
  assert.equal(createDesktopLocalePreference(directory).getFontSize(), "extraLarge");
  assert.equal(reopened.setFontSize("small"), true);
  assert.equal(reopened.setFontSize("huge"), false);
  const saved = createDesktopLocalePreference(directory);
  assert.equal(saved.getFontSize(), "small");
  assert.equal(saved.applySystemLocalesIfUnset(["en-US"]), "zh-CN");
});

test("every registered native dictionary has matching keys, parameters and persistent preferences", t => {
  const { DESKTOP_NATIVE_MESSAGES, DESKTOP_LANGUAGE_TAGS } = require("../dist/runtime/locale/generated");
  const chinese = DESKTOP_NATIVE_MESSAGES["zh-CN"];
  const params = value => [...value.matchAll(/{{(\w+)}}/g)].map(match => match[1]).sort();
  for (const locale of DESKTOP_UI_LOCALES) {
    const messages = DESKTOP_NATIVE_MESSAGES[locale];
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(chinese).sort(), locale);
    for (const key of Object.keys(chinese)) {
      assert.ok(messages[key].trim(), locale + ":" + key);
      assert.deepEqual(params(messages[key]), params(chinese[key]), locale + ":" + key);
    }
    for (const tag of DESKTOP_LANGUAGE_TAGS[locale]) {
      assert.equal(resolveDesktopSystemLocale([tag]), locale);
    }
    const directory = temporaryDirectory(t);
    assert.equal(createDesktopLocalePreference(directory).set(locale), true);
    const reopened = createDesktopLocalePreference(directory);
    assert.equal(reopened.applySystemLocalesIfUnset(["en"]), locale);
    assert.equal(reopened.text("importDatabase"), messages.importDatabase);
    assert.equal(loadSandboxedPreload(locale).exposed.__AI_NOVEL_RUNTIME__.uiLocale, locale);
  }
});

function loadSandboxedPreload(uiLocale, send, uiLocales = DESKTOP_UI_LOCALES) {
  const exposed = {}, calls = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/preload.js"), "utf8"), {
    exports: {}, process: { env: { AI_NOVEL_DESKTOP_RUNTIME: JSON.stringify({ mode: "desktop", uiLocales, uiLocale: "zh-CN", appVersion: "0.8.7" }) } },
    require(name) {
      assert.equal(name, "electron", `Sandboxed preload cannot load ${name}`);
      return {
        contextBridge: { exposeInMainWorld: (key, value) => exposed[key] = value },
        ipcRenderer: {
          send,
          sendSync: channel => ({"desktop:get-ui-locale": uiLocale, "desktop:get-ui-font-size": "large"})[channel],
          invoke: async (...args) => { calls.push(args); return true; },
        },
      };
    },
  });
  return { exposed, calls };
}

test("preload reads current display preferences and exposes their setters", async () => {
  const { exposed, calls } = loadSandboxedPreload("en");
  assert.equal(exposed.__AI_NOVEL_RUNTIME__.uiLocale, "en");
  assert.equal(exposed.__AI_NOVEL_RUNTIME__.appVersion, "0.8.7");
  assert.equal(await exposed.__AI_NOVEL_DESKTOP__.setUiLocale("zh-CN"), true);
  assert.equal(exposed.__AI_NOVEL_RUNTIME__.uiFontSize, "large");
  assert.equal(await exposed.__AI_NOVEL_DESKTOP__.setUiFontSize("small"), true);
  assert.deepEqual(calls, [["desktop:set-ui-locale", "zh-CN"], ["desktop:set-ui-font-size", "small"]]);
});

test("sandboxed preload keeps the initial language on invalid IPC data", () => {
  assert.equal(loadSandboxedPreload("en", null, null).exposed.__AI_NOVEL_RUNTIME__.uiLocale, "zh-CN");
  for (const value of ["invalid", "constructor", "qtz", null, {}]) {
    const { exposed } = loadSandboxedPreload(value);
    assert.equal(exposed.__AI_NOVEL_RUNTIME__.uiLocale, "zh-CN");
    assert.equal(exposed.__AI_NOVEL_RUNTIME__.uiFontSize, "large");
  }
});

test("sandboxed preload can signal readiness and show the hidden main window", async t => {
  const main = loadMain(temporaryDirectory(t));
  await main.bootstrap();
  const window = main.windows.find(item => item.options.webPreferences?.preload);
  assert.equal(window.options.show, false);
  assert.notEqual(window.options.webPreferences.sandbox, false);
  assert.equal(window.options.webPreferences.nodeIntegration, false);
  assert.equal(window.options.webPreferences.contextIsolation, true);
  const { exposed } = loadSandboxedPreload("zh-CN", channel => main.listeners.get(channel)());
  assert.equal(window.shown, undefined);
  exposed.__AI_NOVEL_DESKTOP__.notifyRendererReady();
  assert.equal(window.shown, true);
  exposed.__AI_NOVEL_DESKTOP__.notifyAppShellReady();
  assert.equal(main.updateSchedules(), 1);
});

function loadMain(directory, systemLocaleOptions = {}) {
  const handles = new Map(), listeners = new Map(), messages = [], pickers = [], saves = [], windows = [];
  let bootstrap, failure;let updateSchedules = 0;let pickerCancelled = true;
  const processFixture = {env:{},argv:["desktop.exe"],platform:systemLocaleOptions.translated ? "darwin" : process.platform,arch:process.arch};
  const databasePath = path.join(directory, "中文桌面.db"), sourcePath = path.join(directory, "中文来源.db"), backupDirectory = path.join(directory, "中文备份");
  const electron = {
    app: {
      runningUnderARM64Translation: systemLocaleOptions.translated ?? false,
      isPackaged:true,
      getPath:()=>directory,
      setPath(){},
      setAppUserModelId(){},
      requestSingleInstanceLock:()=>true,
      on(){},
      whenReady:()=>({then(callback){bootstrap=callback;return {catch(callback){failure=callback;}};}}),
      getVersion:()=>"0.8.7",
      ...(systemLocaleOptions.preferredLanguages ? { getPreferredSystemLanguages: () => systemLocaleOptions.preferredLanguages } : {}),
      ...(systemLocaleOptions.locale ? { getLocale: () => systemLocaleOptions.locale } : {}),
      exit(){},
      quit(){},
      relaunch(){throw Error("Unexpected relaunch");},
    },
    ipcMain: {handle:(name,handler)=>handles.set(name,handler),on:(name,handler)=>listeners.set(name,handler)},
    dialog: {showOpenDialog:async options=>{pickers.push(options);return {canceled:pickerCancelled,filePaths:pickerCancelled?[]:[sourcePath]};},showMessageBox:async options=>{messages.push(options);return {response:1};},showSaveDialog:async options=>{saves.push(options);return {canceled:true};}},
    clipboard: {writeText(){}},shell:{openPath:async()=>"",openExternal:async()=>{}},
    BrowserWindow: class {
      constructor(options){
        if (systemLocaleOptions.failRecoveryWindow && String(options?.webPreferences?.preload || "").includes("recoveryPreload")) {
          throw new Error("Recovery window unavailable");
        }
        this.options=options;
        this.webContents={on(){},send(){},session:{webRequest:{onBeforeSendHeaders(){}}}};
        windows.push(this);
      }
      async loadURL(url){this.url=url;}async loadFile(file){this.file=file;}on(){}isDestroyed(){return false;}
      show(){this.shown=true;}isVisible(){return this.shown;}hide(){this.hidden=true;this.shown=false;}focus(){}close(){}
    },
  };
  // Each simulated main process needs its own stores and listeners.
  const stateModule = require.resolve("../dist/runtime/state");
  delete require.cache[stateModule];
  const modules = {
    "electron":electron,
    "./runtime/saveNovelExport":require("../dist/runtime/saveNovelExport"),
    "./runtime/locale":require("../dist/runtime/locale"),
    "./runtime/preferences/lanAccess":{readDesktopLanAccessPreference:()=>({enabled:false})},
    "./runtime/preferences/onboardingTips":require("../dist/runtime/preferences/onboardingTips"),
    "./runtime/preferences/windowState":require("../dist/runtime/preferences/windowState"),
    "./runtime/state":require(stateModule),
    "./runtime/paths":{resolveDesktopAppDataDir:()=>directory,resolveDesktopLogsDir:()=>directory,resolveDesktopMainLogFile:()=>path.join(directory,"desktop-main.log"),resolveDesktopWindowIcon:()=>"icon.ico",resolveDesktopUpdateChannel:()=>"beta",readDesktopUpdateFeedConfig:()=>({owner:"ExplosiveCoderflome",repo:"AI-Novel-Writing-Assistant",channel:"beta",releaseType:"prerelease"}),isPortableDesktopRuntime:()=>false,resolveRendererClientDistDir:()=>directory,resolveRendererIndexHtml:()=>"index.html",resolveDesktopResourcesDir:()=>directory,resolveDesktopRuntimeConfig:()=>({mode:"desktop"})},
    "./runtime/access":{configureDesktopAccessToken:()=>undefined},
    "./runtime/logging":{appendDesktopLog(){},cleanupDesktopLogs(){},logDesktopError:()=>path.join(directory,"中文诊断.log")},
    "./runtime/logBundle":{},
    "./runtime/updater":{initializeDesktopUpdater:()=>({scheduleInitialCheck(){updateSchedules++;},checkForUpdates:async()=>{},downloadUpdate:async()=>{},probeManualUpdate:async()=>({status:"not-available",currentVersion:"0.8.7",availableVersion:null,downloadUrl:"https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest",releaseUrl:"https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"}),quitAndInstall(){}})},
    "./runtime/startupRecovery":require("../dist/runtime/startupRecovery"),
    "./runtime/server":{
      resolveDesktopServerPort:async()=>4012,
      startDesktopServer:async({lanAccessEnabled,clientDistDir,healthTimeoutMs})=>{
        assert.equal(healthTimeoutMs, systemLocaleOptions.translated ? 120_000 : 45_000);
        assert.equal(lanAccessEnabled,false);
        assert.equal(clientDistDir,directory);
        return {host:"127.0.0.1",port:4012,stop:async()=>{}};
      },
    },
    "./runtime/dataImport":{extractPendingDatabaseImportPath:()=>null,resolveSuggestedLegacyDatabasePath:()=>null,getDesktopDataImportSnapshot:()=>({currentDatabasePath:databasePath,backupDirectory}),importLegacyDatabaseFromPath(){throw Error("Unexpected database import");}},
    "./runtime/preferences/lanAccess": {
      readDesktopLanAccessPreference: () => ({ enabled: false }),
      writeDesktopLanAccessPreference: (value) => value,
    },
    "./runtime/diagnostics": {
      readDesktopDiagnosticsBuildConfig: () => ({ sentryDsn: "", release: "anwa-desktop@0.9.10", environment: "beta", buildChannel: "beta", buildSha: "" }),
      createDesktopDiagnosticsController: () => ({
        initialize: () => ({ enabled: false, sentryConfigured: false, active: false, release: "anwa-desktop@0.9.10", platform: `${process.platform}-${process.arch}` }),
        getSnapshot: () => ({ enabled: false, sentryConfigured: false, active: false, release: "anwa-desktop@0.9.10", platform: `${process.platform}-${process.arch}` }),
        setEnabled: async (enabled) => ({ enabled: Boolean(enabled), sentryConfigured: false, active: false, release: "anwa-desktop@0.9.10", platform: `${process.platform}-${process.arch}` }),
        captureMainError: () => null,
        shutdown: async () => undefined,
      }),
    },
    "./runtime/dataBackup": {
      BackupLimitError,
      extractPendingBackupRestorePath: () => null,
      getDesktopDataBackupSnapshot: () => ({
        appDataDir: directory, databasePath, databaseExists: false, databaseBytes: 0, novelCount: 0,
        outlineCount: 0, imageFileCount: 0, imageBytes: 0, dataStorageFileCount: 0, backupDirectory,
      }),
      resolveDesktopFullBackupRoot: () => backupDirectory,
      exportDesktopDataBackup() { throw Error("Unexpected backup export"); },
      inspectDesktopDataBackup() { throw Error("Unexpected backup inspect"); },
      createBackupRestoreRelaunchArgs() { throw Error("Unexpected backup relaunch"); },
      restoreDesktopDataBackupFromPath() { throw Error("Unexpected backup restore"); },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../dist/main.js"),"utf8"),{
    require:name=>Object.hasOwn(modules,name)?modules[name]:require(name),exports:{},__dirname:path.join(__dirname,"../dist"),process:processFixture,
    console:{error(){}},setTimeout(){throw Error("Unexpected relaunch timer");},
  });
  return {
    handles, listeners, messages, pickers, saves, windows, sourcePath, databasePath, backupDirectory, processFixture,
    bootstrap: () => bootstrap(), failure: error => failure(error),
    allowSelection: () => { pickerCancelled = false; }, updateSchedules: () => updateSchedules,
    backup: modules["./runtime/dataBackup"], dialog: electron.dialog,
  };
}

test("backup export and import translate only file and size limits in the current language", async t => {
  const directory = temporaryDirectory(t);
  const main = loadMain(directory);
  await main.bootstrap();
  const exportBackup = main.handles.get("desktop:export-data-backup");
  const importBackup = main.handles.get("desktop:import-data-backup");
  assert.equal((await exportBackup()).cancelled, true);
  assert.equal((await importBackup()).cancelled, true);

  const filePath = path.join(directory, "backup.zip");
  main.dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  main.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  let failure;
  main.backup.exportDesktopDataBackup = async () => { throw failure; };
  main.backup.inspectDesktopDataBackup = () => { throw failure; };
  for (const locale of DESKTOP_UI_LOCALES) {
    assert.equal(main.handles.get("desktop:set-ui-locale")(null, locale), true);
    const messages = require(`../dist/runtime/locale/${locale}`).default;
    for (const [reason, key] of [["files", "backupFileLimit"], ["size", "backupSizeLimit"]]) {
      failure = new BackupLimitError(reason);
      await assert.rejects(exportBackup(), { message: messages[key] });
      await assert.rejects(importBackup(), { message: messages[key] });
    }
  }
  failure = new Error("Archive unavailable");
  await assert.rejects(exportBackup(), error => error === failure);
  await assert.rejects(importBackup(), error => error === failure);
  assert.equal(main.messages.length, 0);
});

test("desktop startup and renderer reload pick up the latest text size", async t => {
  const directory = temporaryDirectory(t);
  const main = loadMain(directory);
  await main.bootstrap();
  assert.equal(main.handles.get("desktop:set-ui-font-size")(null, "large"), true);
  const event = {};
  main.listeners.get("desktop:get-ui-font-size")(event);
  assert.equal(event.returnValue, "large");
  const restarted = loadMain(directory);
  await restarted.bootstrap();
  assert.equal(JSON.parse(restarted.processFixture.env.AI_NOVEL_DESKTOP_RUNTIME).uiFontSize, "large");
});

test("real native startup and dialogs follow the chosen language without changing import paths, cancel behavior or updater activity", async t => {
  const directory=temporaryDirectory(t);createDesktopLocalePreference(directory).set("en");
  const main=loadMain(directory);
  await main.bootstrap();
  assert.match(decodeURIComponent(main.windows[0].url), /<html lang="en">/);
  assert.match(decodeURIComponent(main.windows[0].url), /preparing your local writing engine/);
  assert.deepEqual(JSON.parse(main.processFixture.env.AI_NOVEL_DESKTOP_RUNTIME).uiLocales, DESKTOP_UI_LOCALES);
  assert.equal(JSON.parse(main.processFixture.env.AI_NOVEL_DESKTOP_RUNTIME).uiLocale,"en");
  const readEvent={};main.listeners.get("desktop:get-ui-locale")(readEvent);assert.equal(readEvent.returnValue,"en");
  assert.equal(main.handles.get("desktop:set-ui-locale")(null,"qtz"),false);
  const cancelled=await main.handles.get("desktop:import-legacy-database")(null,{});
  assert.equal(cancelled.cancelled,true);assert.equal(cancelled.scheduled,false);
  assert.equal(main.pickers[0].title,"Select the old web database");
  main.allowSelection();
  const declined=await main.handles.get("desktop:import-legacy-database")(null,{});
  assert.equal(declined.cancelled,true);assert.equal(declined.scheduled,false);
  const confirmation=main.messages.at(-1);
  assert.equal(confirmation.buttons.join("|"),"Import and restart|Cancel");
  assert.equal(confirmation.cancelId,1);
  for(const value of [main.sourcePath,main.databasePath,main.backupDirectory])assert.ok(confirmation.detail.includes(value));
  assert.equal(fs.existsSync(main.databasePath),false);
  await main.handles.get("desktop:bundle-logs")();assert.equal(main.saves.at(-1).title,"Save desktop log bundle");
  const schedules=main.updateSchedules();
  assert.equal(main.handles.get("desktop:set-ui-locale")(null,"zh-CN"),true);
  await main.handles.get("desktop:bundle-logs")();assert.equal(main.saves.at(-1).title,"保存桌面日志包");
  await main.handles.get("desktop:import-legacy-database")(null,{});assert.equal(main.messages.at(-1).buttons.join("|"),"导入并重启|取消");
  assert.equal(main.updateSchedules(),schedules);
  await main.failure(new Error("中文原始诊断"));
  const recoveryWindow = main.windows.find(item => String(item.options.webPreferences?.preload || "").includes("recoveryPreload"));
  assert.ok(recoveryWindow, "Bootstrap failure should open the localized native recovery window");
  assert.equal(recoveryWindow.options.webPreferences.sandbox, true);
  assert.match(decodeURIComponent(recoveryWindow.url), /<html lang="zh-CN">/);
  assert.match(decodeURIComponent(recoveryWindow.url), /软件启动遇到问题/);
  assert.match(decodeURIComponent(recoveryWindow.url), /中文原始诊断/);

  const fallbackMain = loadMain(directory, { failRecoveryWindow: true });
  await fallbackMain.failure(new Error("中文原始诊断"));
  assert.equal(fallbackMain.messages.at(-1).title,"AI 小说创作工作台启动失败");
  assert.ok(fallbackMain.messages.at(-1).detail.includes("中文原始诊断"));
  assert.equal(fallbackMain.messages.at(-1).cancelId,4);
  assert.match(fallbackMain.messages.at(-1).buttons.join(" "),/手动打开下载页.*打开数据目录/);
});

test("first-launch desktop startup follows OS language while keeping Chinese OS and saved preferences unaffected", async t => {
  // 1. Fresh install on English OS starts splash & renderer runtime in English.
  const enDir = temporaryDirectory(t);
  const enMain = loadMain(enDir, { preferredLanguages: ["en-US"], locale: "en-US" });
  await enMain.bootstrap();
  assert.match(decodeURIComponent(enMain.windows[0].url), /<html lang="en">/);
  assert.equal(JSON.parse(enMain.processFixture.env.AI_NOVEL_DESKTOP_RUNTIME).uiLocale, "en");
  const enEvent = {}; enMain.listeners.get("desktop:get-ui-locale")(enEvent);
  assert.equal(enEvent.returnValue, "en");

  // 2. Fresh install on Chinese OS (even with English secondary) stays Chinese.
  const zhDir = temporaryDirectory(t);
  const zhMain = loadMain(zhDir, { preferredLanguages: ["zh-Hans-CN", "en-US"], locale: "zh-CN" });
  await zhMain.bootstrap();
  assert.match(decodeURIComponent(zhMain.windows[0].url), /<html lang="zh-CN">/);
  assert.equal(JSON.parse(zhMain.processFixture.env.AI_NOVEL_DESKTOP_RUNTIME).uiLocale, "zh-CN");

  // 3. Existing user with saved zh-CN preference on an English OS stays in Chinese.
  const savedZhDir = temporaryDirectory(t);
  createDesktopLocalePreference(savedZhDir).set("zh-CN");
  const savedZhMain = loadMain(savedZhDir, { preferredLanguages: ["en-US"], locale: "en-US" });
  await savedZhMain.bootstrap();
  assert.match(decodeURIComponent(savedZhMain.windows[0].url), /<html lang="zh-CN">/);
  assert.equal(JSON.parse(savedZhMain.processFixture.env.AI_NOVEL_DESKTOP_RUNTIME).uiLocale, "zh-CN");

  // 4. Undetectable POSIX locale falls back safely to zh-CN.
  const posixDir = temporaryDirectory(t);
  const posixMain = loadMain(posixDir, { preferredLanguages: ["C"], locale: "POSIX" });
  await posixMain.bootstrap();
  assert.equal(JSON.parse(posixMain.processFixture.env.AI_NOVEL_DESKTOP_RUNTIME).uiLocale, "zh-CN");
});

test("translated Intel builds give the local service time to finish starting", async t => {
  const main = loadMain(temporaryDirectory(t), { translated: true });
  await main.bootstrap();
});
