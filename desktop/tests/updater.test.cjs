const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadUpdaterModule({ platform = "win32", env = {}, autoUpdater, store } = {}) {
  const exports = {};
  const logs = [];
  const errors = [];
  let currentSnapshot = null;
  const snapshots = [];

  const localStore = store ?? {
    getSnapshot: () => currentSnapshot,
    setSnapshot: (next) => {
      currentSnapshot = next;
      snapshots.push(next);
    },
  };

  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/runtime/updater.js"), "utf8"), {
    exports,
    process: { platform, arch: "x64", env, resourcesPath: "fixture" },
    setTimeout,
    clearTimeout,
    AbortSignal,
    URL,
    require(name) {
      if (name === "electron-updater") return { autoUpdater };
      if (name === "node:fs") return { existsSync: () => true };
      if (name === "./state") {
        return {
          createUpdaterSnapshot: (value) => ({ updatedAt: "2026-12-27T00:00:00.000Z", ...value }),
          desktopUpdaterStore: localStore,
        };
      }
      if (name === "./logging") {
        return {
          appendDesktopLog: (scope, message) => logs.push({ scope, message }),
          logDesktopError: (scope, error) => errors.push({ scope, error }),
        };
      }
      return require(name);
    },
  });

  return {
    exports,
    logs,
    errors,
    snapshots,
    getSnapshot: () => localStore.getSnapshot(),
  };
}

function createTranslate(locale) {
  const dict = require(`../dist/runtime/locale/${locale}`).default;
  return (key, params) => {
    const template = dict[key];
    if (!params) return template;
    return template.replace(/\{\{(\w+)\}\}/g, (_match, name) => params[name] ?? `{{${name}}}`);
  };
}

function createFakeAutoUpdater() {
  const updater = new EventEmitter();
  updater.feedHistory = [];
  updater.setFeedURL = (config) => {
    updater.feedHistory.push(config);
  };
  updater.downloadUpdate = async () => {
    updater.emit("update-downloaded", { version: "0.9.10" });
  };
  updater.quitAndInstall = () => {};
  return updater;
}

function make404Error(file = "latest.yml", tag = "v0.9.11") {
  const error = new Error(
    `Cannot find ${file} in the latest release artifacts (https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/${tag}/${file}): HttpError: 404`,
  );
  error.code = "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND";
  error.statusCode = 404;
  return error;
}

test("classifyDesktopUpdaterError distinguishes manifest-missing, network, and unknown errors", () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const { classifyDesktopUpdaterError, isMissingReleaseManifestError } = exports;

  assert.equal(classifyDesktopUpdaterError(make404Error()), "manifest-missing");
  assert.equal(isMissingReleaseManifestError(make404Error()), true);

  const latestNotFound = Object.assign(new Error("Unable to find latest version on GitHub"), {
    code: "ERR_UPDATER_LATEST_VERSION_NOT_FOUND",
  });
  assert.equal(classifyDesktopUpdaterError(latestNotFound), "manifest-missing");

  assert.equal(
    classifyDesktopUpdaterError(new Error("HttpError: 404 Not Found for releases/download/v0.9.11/beta.yml")),
    "manifest-missing",
  );
  assert.equal(classifyDesktopUpdaterError(new Error("Missing platform update metadata")), "manifest-missing");

  for (const netError of [
    Object.assign(new Error("net::ERR_INTERNET_DISCONNECTED"), { code: "ERR_INTERNET_DISCONNECTED" }),
    Object.assign(new Error("getaddrinfo ENOTFOUND github.com"), { code: "ENOTFOUND" }),
    Object.assign(new Error("request timeout"), { code: "ETIMEDOUT" }),
    Object.assign(new Error("HttpError: 503 Service Unavailable"), { statusCode: 503 }),
    new Error("TypeError: fetch failed"),
  ]) {
    assert.equal(classifyDesktopUpdaterError(netError), "network");
    assert.equal(isMissingReleaseManifestError(netError), false);
  }

  assert.equal(classifyDesktopUpdaterError(new Error("checksum mismatch")), "unknown");
  assert.equal(isMissingReleaseManifestError(new Error("checksum mismatch")), false);
});

test("empty tag 404 falls back to latest complete release without flashing error and restores GitHub feed", async () => {
  const updater = createFakeAutoUpdater();
  let checkCount = 0;
  let downloaded = 0;
  updater.checkForUpdates = async () => {
    checkCount += 1;
    updater.emit("checking-for-update");
    if (checkCount === 1) {
      const error = make404Error("latest.yml", "v0.9.11");
      updater.emit("error", error);
      throw error;
    }
    if (checkCount === 2) {
      updater.emit("update-available", { version: "0.9.10" });
      return;
    }
    updater.emit("update-not-available", { version: "0.9.11" });
  };
  updater.downloadUpdate = async () => {
    downloaded += 1;
    updater.emit("update-downloaded", { version: "0.9.10" });
  };

  const { exports, snapshots, getSnapshot } = loadUpdaterModule({ autoUpdater: updater });
  const controller = exports.initializeDesktopUpdater({
    currentVersion: "0.9.1",
    updateChannel: "release",
    isPackaged: true,
    isPortable: false,
    platform: "win32",
    arch: "x64",
    translate: createTranslate("zh-CN"),
    fetchImpl: async () => ({
      ok: true,
      json: async () => [
        { tag_name: "v0.9.11", draft: false, prerelease: false, assets: [] },
        { tag_name: "v0.9.10", draft: false, prerelease: false, assets: [{ name: "latest.yml" }] },
      ],
    }),
  });

  await controller.checkForUpdates();

  assert.equal(checkCount, 2);
  assert.equal(snapshots.some((item) => item.status === "error"), false);
  assert.equal(getSnapshot().status, "update-available");
  assert.equal(getSnapshot().availableVersion, "0.9.10");
  assert.equal(getSnapshot().errorCode, null);
  assert.equal(
    getSnapshot().releaseUrl,
    "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/tag/v0.9.10",
  );
  assert.deepEqual({ ...updater.feedHistory[0] }, {
    provider: "generic",
    url: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.10/",
    channel: "latest",
    useMultipleRangeRequest: false,
  });

  await controller.downloadUpdate();
  assert.equal(downloaded, 1);
  assert.equal(getSnapshot().status, "downloaded");

  // Simulate another fresh check cycle after resetting status to idle.
  const fresh = createFakeAutoUpdater();
  let freshChecks = 0;
  fresh.checkForUpdates = async () => {
    freshChecks += 1;
    fresh.emit("checking-for-update");
    if (freshChecks === 1) throw make404Error("latest.yml", "v0.9.11");
    if (freshChecks === 2) {
      fresh.emit("update-available", { version: "0.9.10" });
      return;
    }
    fresh.emit("update-not-available", { version: "0.9.11" });
  };
  const freshHarness = loadUpdaterModule({ autoUpdater: fresh });
  const freshController = freshHarness.exports.initializeDesktopUpdater({
    currentVersion: "0.9.1",
    updateChannel: "release",
    isPackaged: true,
    isPortable: false,
    platform: "win32",
    arch: "x64",
    fetchImpl: async () => ({
      ok: true,
      json: async () => [
        { tag_name: "v0.9.11", draft: false, prerelease: false, assets: [] },
        { tag_name: "v0.9.10", draft: false, prerelease: false, assets: [{ name: "latest.yml" }] },
      ],
    }),
  });
  await freshController.checkForUpdates();
  await freshController.checkForUpdates();
  assert.deepEqual({ ...fresh.feedHistory[1] }, {
    provider: "github",
    owner: "ExplosiveCoderflome",
    repo: "AI-Novel-Writing-Assistant",
    releaseType: "release",
  });
});

test("fallback respects staging rollout decisions from autoUpdater", async () => {
  const updater = createFakeAutoUpdater();
  let checks = 0;
  updater.checkForUpdates = async () => {
    checks += 1;
    if (checks === 1) throw make404Error("latest.yml", "v0.9.11");
    // Outside stagingPercentage cohort: autoUpdater emits update-not-available.
    updater.emit("update-not-available", { version: "0.9.10" });
  };

  const { exports, getSnapshot } = loadUpdaterModule({ autoUpdater: updater });
  const controller = exports.initializeDesktopUpdater({
    currentVersion: "0.9.1",
    updateChannel: "release",
    isPackaged: true,
    isPortable: false,
    platform: "win32",
    arch: "x64",
    fetchImpl: async () => ({
      ok: true,
      json: async () => [
        { tag_name: "v0.9.11", draft: false, prerelease: false, assets: [] },
        { tag_name: "v0.9.10", draft: false, prerelease: false, assets: [{ name: "latest.yml" }] },
      ],
    }),
  });

  await controller.checkForUpdates();
  assert.equal(checks, 2);
  assert.equal(getSnapshot().status, "not-available");
  assert.equal(getSnapshot().availableVersion, null);
  assert.equal(getSnapshot().errorCode, null);
});

test("fallback reports up to date when on latest complete release and never downgrades newer builds", async () => {
  for (const currentVersion of ["0.9.10", "0.9.11"]) {
    const updater = createFakeAutoUpdater();
    updater.checkForUpdates = async () => {
      throw make404Error("latest.yml", "v0.9.12");
    };

    const { exports, getSnapshot } = loadUpdaterModule({ autoUpdater: updater });
    const controller = exports.initializeDesktopUpdater({
      currentVersion,
      updateChannel: "release",
      isPackaged: true,
      isPortable: false,
      platform: "win32",
      arch: "x64",
      translate: createTranslate("zh-CN"),
      fetchImpl: async () => ({
        ok: true,
        json: async () => [
          { tag_name: "v0.9.12", draft: false, prerelease: false, assets: [] },
          { tag_name: "v0.9.10", draft: false, prerelease: false, assets: [{ name: "latest.yml" }] },
        ],
      }),
    });

    await controller.checkForUpdates();
    assert.equal(updater.feedHistory.length, 0);
    assert.equal(getSnapshot().status, "not-available");
    assert.equal(getSnapshot().availableVersion, null);
    assert.equal(getSnapshot().errorCode, null);
    assert.match(getSnapshot().message, /最新完整版本/);
  }
});

test("channel isolation skips prereleases on release channel and skips alpha on beta channel", async () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const { findLatestCompleteGithubRelease } = exports;
  const releases = [
    { tag_name: "v0.9.12-beta.1", draft: false, prerelease: true, assets: [{ name: "latest.yml" }, { name: "beta.yml" }] },
    { tag_name: "v0.9.11-alpha.1", draft: false, prerelease: true, assets: [{ name: "beta.yml" }] },
    { tag_name: "v0.9.11-beta.2", draft: false, prerelease: true, assets: [{ name: "beta.yml" }] },
    { tag_name: "v0.9.10", draft: false, prerelease: false, assets: [{ name: "latest.yml" }] },
  ];
  const fetchImpl = async () => ({ ok: true, json: async () => releases });

  const stable = await findLatestCompleteGithubRelease({
    updateChannel: "release",
    platform: "win32",
    arch: "x64",
    fetchImpl,
  });
  assert.equal(stable.version, "0.9.10");
  assert.equal(stable.manifestChannel, "latest");

  const beta = await findLatestCompleteGithubRelease({
    updateChannel: "beta",
    platform: "win32",
    arch: "x64",
    fetchImpl,
  });
  assert.equal(beta.version, "0.9.12-beta.1");
  assert.equal(beta.manifestChannel, "beta");

  const betaOnlyAlpha = await findLatestCompleteGithubRelease({
    updateChannel: "beta",
    platform: "win32",
    arch: "x64",
    fetchImpl: async () => ({
      ok: true,
      json: async () => [
        { tag_name: "v0.9.12-alpha.1", draft: false, prerelease: true, assets: [{ name: "beta.yml" }] },
        { tag_name: "v0.9.11-beta.2", draft: false, prerelease: true, assets: [{ name: "beta.yml" }] },
      ],
    }),
  });
  assert.equal(betaOnlyAlpha.version, "0.9.11-beta.2");
  assert.equal(betaOnlyAlpha.manifestChannel, "beta");
});

test("API 403 rate limit falls back to /releases/latest JSON plus HEAD latest.yml", async () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const calls = [];
  const candidate = await exports.findLatestCompleteGithubRelease({
    updateChannel: "release",
    platform: "win32",
    arch: "x64",
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.startsWith("https://api.github.com/")) {
        return { ok: false, status: 403, json: async () => ({}) };
      }
      if (url.endsWith("/releases/latest")) {
        return { ok: true, status: 200, json: async () => ({ tag_name: "v0.9.10" }) };
      }
      if (url.endsWith("/releases/download/v0.9.10/latest.yml") && init?.method === "HEAD") {
        return { ok: true, status: 200 };
      }
      return { ok: false, status: 404 };
    },
  });

  assert.equal(candidate.version, "0.9.10");
  assert.equal(candidate.manifestFile, "latest.yml");
  assert.equal(candidate.manifestChannel, "latest");
  assert.equal(calls.length, 3);
});

test("manifest-missing error when no complete release exists sets bilingual message and errorCode", async () => {
  for (const [locale, pattern] of [["zh-CN", /更新清单|同步/], ["en", /manifest|syncing/i]]) {
    const updater = createFakeAutoUpdater();
    updater.checkForUpdates = async () => {
      const error = make404Error("latest.yml", "v0.9.11");
      updater.emit("error", error);
      throw error;
    };
    const { exports, getSnapshot } = loadUpdaterModule({ autoUpdater: updater });
    const controller = exports.initializeDesktopUpdater({
      currentVersion: "0.9.1",
      updateChannel: "release",
      isPackaged: true,
      isPortable: false,
      platform: "win32",
      arch: "x64",
      translate: createTranslate(locale),
      fetchImpl: async () => ({ ok: true, json: async () => [] }),
    });

    await assert.rejects(controller.checkForUpdates());
    assert.equal(getSnapshot().status, "error");
    assert.equal(getSnapshot().errorCode, "manifest-missing");
    assert.equal(
      getSnapshot().releaseUrl,
      "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest",
    );
    assert.match(getSnapshot().message, pattern);
  }
});

test("network errors do not trigger fallback and report bilingual network errorCode", async () => {
  for (const [locale, pattern] of [["zh-CN", /网络|连接/], ["en", /network|reach/i]]) {
    let fetchCalls = 0;
    const updater = createFakeAutoUpdater();
    updater.checkForUpdates = async () => {
      const error = Object.assign(new Error("net::ERR_INTERNET_DISCONNECTED"), {
        code: "ERR_INTERNET_DISCONNECTED",
      });
      updater.emit("error", error);
      throw error;
    };
    const { exports, getSnapshot } = loadUpdaterModule({ autoUpdater: updater });
    const controller = exports.initializeDesktopUpdater({
      currentVersion: "0.9.1",
      updateChannel: "release",
      isPackaged: true,
      isPortable: false,
      platform: "win32",
      arch: "x64",
      translate: createTranslate(locale),
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: true, json: async () => [] };
      },
    });

    await assert.rejects(controller.checkForUpdates());
    assert.equal(fetchCalls, 0);
    assert.equal(getSnapshot().status, "error");
    assert.equal(getSnapshot().errorCode, "network");
    assert.equal(
      getSnapshot().releaseUrl,
      "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest",
    );
    assert.match(getSnapshot().message, pattern);
  }
});

test("probeGithubReleaseUpdate skips incomplete top tag while enforcing rollout cohort", async () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const baseFetch = async (url) => {
    if (url.startsWith("https://api.github.com/")) {
      return {
        ok: true,
        json: async () => [
          { tag_name: "v0.9.11", draft: false, prerelease: false, assets: [] },
          { tag_name: "v0.9.10", draft: false, prerelease: false, assets: [{ name: "latest.yml" }] },
        ],
      };
    }
    return {
      ok: url.endsWith("/download/v0.9.10/latest.yml"),
      text: async () => "version: 0.9.10\nstagingPercentage: 25",
    };
  };

  const allowed = await exports.probeGithubReleaseUpdate({
    currentVersion: "0.9.1",
    updateChannel: "release",
    isPortable: false,
    platform: "win32",
    arch: "x64",
    fetchImpl: baseFetch,
    matchesRollout: async (info) => info.version === "0.9.10",
  });
  assert.equal(allowed.status, "available");
  assert.equal(allowed.availableVersion, "0.9.10");

  const blocked = await exports.probeGithubReleaseUpdate({
    currentVersion: "0.9.1",
    updateChannel: "release",
    isPortable: false,
    platform: "win32",
    arch: "x64",
    fetchImpl: baseFetch,
    matchesRollout: async () => false,
  });
  assert.equal(blocked.status, "not-available");
  assert.equal(blocked.availableVersion, null);
});

test("sandboxed preload exposes openReleasesPage and invokes desktop:open-releases-page", async () => {
  const exposed = {};
  const calls = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/preload.js"), "utf8"), {
    exports: {},
    process: { env: { AI_NOVEL_DESKTOP_RUNTIME: JSON.stringify({ mode: "desktop", appVersion: "0.9.11" }) } },
    require(name) {
      assert.equal(name, "electron", `Sandboxed preload cannot load ${name}`);
      return {
        contextBridge: { exposeInMainWorld: (key, value) => { exposed[key] = value; } },
        ipcRenderer: {
          send() {},
          sendSync: (channel) => ({ "desktop:get-ui-locale": "zh-CN", "desktop:get-ui-font-size": "standard" })[channel],
          invoke: async (...args) => { calls.push(args); return true; },
        },
      };
    },
  });

  assert.equal(typeof exposed.__AI_NOVEL_DESKTOP__.openReleasesPage, "function");
  await exposed.__AI_NOVEL_DESKTOP__.openReleasesPage();
  assert.deepEqual(calls, [["desktop:open-releases-page"]]);
});
