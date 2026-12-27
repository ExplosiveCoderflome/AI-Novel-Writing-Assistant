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

test("classifyDesktopUpdaterError unwraps upstream GitHubProvider feed/latest errors without misclassifying network or 4xx errors", () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const { classifyDesktopUpdaterError, isMissingReleaseManifestError } = exports;

  const feedXmlWithNoise = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    "  <entry>",
    "    <title>v0.9.10</title>",
    "    <link href=\"https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/tag/v0.9.10\"/>",
    "    <content>Fixed timeout and 404 when checking latest.yml in older release</content>",
    "  </entry>",
    "</feed>",
  ].join("\n");

  const wrapped503 = Object.assign(
    new Error(
      `Cannot parse releases feed: Error: Unable to find latest version on GitHub (https://github.com/org/repo/releases/latest): HttpError: 503 Service Unavailable\nXML:\n${feedXmlWithNoise}`,
    ),
    { code: "ERR_UPDATER_INVALID_RELEASE_FEED" },
  );
  assert.equal(classifyDesktopUpdaterError(wrapped503), "network");
  assert.equal(isMissingReleaseManifestError(wrapped503), false);

  const wrapped429 = Object.assign(
    new Error("Cannot parse releases feed: HttpError: 429 Too Many Requests,\nXML:\n<feed/>"),
    { code: "ERR_UPDATER_INVALID_RELEASE_FEED" },
  );
  assert.equal(classifyDesktopUpdaterError(wrapped429), "network");
  assert.equal(isMissingReleaseManifestError(wrapped429), false);

  const wrapped408 = Object.assign(
    new Error("Cannot parse releases feed: HttpError: 408 Request Timeout,\nXML:\n<feed/>"),
    { code: "ERR_UPDATER_INVALID_RELEASE_FEED" },
  );
  assert.equal(classifyDesktopUpdaterError(wrapped408), "network");
  assert.equal(isMissingReleaseManifestError(wrapped408), false);

  const wrappedNetErr = Object.assign(
    new Error("Cannot parse releases feed: Error: net::ERR_CONNECTION_TIMED_OUT,\nXML:\n<feed/>"),
    { code: "ERR_UPDATER_INVALID_RELEASE_FEED" },
  );
  assert.equal(classifyDesktopUpdaterError(wrappedNetErr), "network");
  assert.equal(isMissingReleaseManifestError(wrappedNetErr), false);

  const wrappedLatestTimeout = Object.assign(
    new Error("Unable to find latest version on GitHub: connect ETIMEDOUT 140.82.121.4:443"),
    { code: "ERR_UPDATER_LATEST_VERSION_NOT_FOUND" },
  );
  assert.equal(classifyDesktopUpdaterError(wrappedLatestTimeout), "network");
  assert.equal(isMissingReleaseManifestError(wrappedLatestTimeout), false);

  const wrappedLatestDns = Object.assign(
    new Error("Unable to find latest version on GitHub: net::ERR_NAME_NOT_RESOLVED"),
    { code: "ERR_UPDATER_LATEST_VERSION_NOT_FOUND" },
  );
  assert.equal(classifyDesktopUpdaterError(wrappedLatestDns), "network");
  assert.equal(isMissingReleaseManifestError(wrappedLatestDns), false);

  // Embedded XML containing "timeout" must not flip a genuine 404 manifest-missing error into network.
  const wrapped404WithNoise = Object.assign(
    new Error(
      `Cannot parse releases feed: HttpError: 404 Not Found for latest.yml,\nXML:\n${feedXmlWithNoise}`,
    ),
    { code: "ERR_UPDATER_INVALID_RELEASE_FEED" },
  );
  assert.equal(classifyDesktopUpdaterError(wrapped404WithNoise), "manifest-missing");
  assert.equal(isMissingReleaseManifestError(wrapped404WithNoise), true);

  // Non-404 4xx (without rate limit text) must not be classified as manifest-missing.
  const wrapped403Forbidden = Object.assign(
    new Error("Cannot parse releases feed: HttpError: 403 Forbidden,\nXML:\n<feed/>"),
    { code: "ERR_UPDATER_INVALID_RELEASE_FEED" },
  );
  assert.equal(classifyDesktopUpdaterError(wrapped403Forbidden), "unknown");
  assert.equal(isMissingReleaseManifestError(wrapped403Forbidden), false);

  const httpError502Code = Object.assign(new Error("Bad gateway"), { code: "HTTP_ERROR_502" });
  assert.equal(classifyDesktopUpdaterError(httpError502Code), "network");
});

test("wrapped ERR_UPDATER_INVALID_RELEASE_FEED with 503/timeout does not trigger fallback", async () => {
  for (const [locale, pattern] of [["zh-CN", /网络|连接/], ["en", /network|reach/i]]) {
    let fetchCalls = 0;
    const updater = createFakeAutoUpdater();
    updater.checkForUpdates = async () => {
      const error = Object.assign(
        new Error(
          "Cannot parse releases feed: Error: Unable to find latest version on GitHub: HttpError: 503 Service Unavailable,\nXML:\n<feed><entry><content>latest.yml 404</content></entry></feed>",
        ),
        { code: "ERR_UPDATER_INVALID_RELEASE_FEED" },
      );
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
    assert.match(getSnapshot().message, pattern);
  }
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

test("fallback respects staging rollout decisions from autoUpdater with neutral bilingual copy", async () => {
  for (const [locale, expectedPattern, forbiddenPattern] of [
    ["zh-CN", /暂无适用于此设备的可用更新/, /最新完整版本/],
    ["en", /No update is currently available for this device/i, /latest complete version/i],
  ]) {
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
      translate: createTranslate(locale),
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
    assert.match(getSnapshot().message, expectedPattern);
    assert.doesNotMatch(getSnapshot().message, forbiddenPattern);
  }
});

test("fallback reports neutral message when on latest complete release and never downgrades newer builds", async () => {
  for (const currentVersion of ["0.9.10", "0.9.11"]) {
    for (const [locale, expectedPattern, forbiddenPattern] of [
      ["zh-CN", /暂无适用于此设备的可用更新/, /最新完整版本/],
      ["en", /No update is currently available for this device/i, /latest complete version/i],
    ]) {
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
        translate: createTranslate(locale),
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
      assert.match(getSnapshot().message, expectedPattern);
      assert.doesNotMatch(getSnapshot().message, forbiddenPattern);
    }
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

function buildAtomFeed(entries) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    ...entries.map(
      ({ tag, content = "" }) =>
        `<entry><title>${tag}</title><link rel="alternate" type="text/html" href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/tag/${tag}"/><content type="html">${content}</content></entry>`,
    ),
    "</feed>",
  ].join("\n");
}

test("API 403 rate limit walks releases.atom when /releases/latest lacks manifest (including 405->GET fallback)", async () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const probedUrls = [];
  const atomXml = buildAtomFeed([
    { tag: "v0.9.12-beta.1" },
    { tag: "v0.9.11", content: '<a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/tag/v9.9.9">noise</a>' },
    { tag: "v0.9.10" },
    { tag: "v0.9.9" },
  ]);

  const candidate = await exports.findLatestCompleteGithubRelease({
    updateChannel: "release",
    platform: "win32",
    arch: "x64",
    fetchImpl: async (url, init) => {
      const method = init?.method ?? "GET";
      if (url.startsWith("https://api.github.com/")) {
        return { ok: false, status: 403, json: async () => ({}) };
      }
      if (url.endsWith("/releases/latest")) {
        return { ok: true, status: 200, json: async () => ({ tag_name: "v0.9.11" }) };
      }
      if (url.endsWith("/releases.atom")) {
        return { ok: true, status: 200, text: async () => atomXml };
      }
      probedUrls.push(`${method} ${url}`);
      if (url.endsWith("/download/v0.9.11/latest.yml")) {
        return { ok: false, status: 404 };
      }
      if (url.endsWith("/download/v0.9.10/latest.yml")) {
        return method === "HEAD" ? { ok: false, status: 405 } : { ok: true, status: 200 };
      }
      return { ok: false, status: 404 };
    },
  });

  assert.equal(candidate.version, "0.9.10");
  assert.equal(candidate.manifestFile, "latest.yml");
  assert.equal(candidate.manifestChannel, "latest");
  assert.deepEqual(probedUrls, [
    "HEAD https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.11/latest.yml",
    "HEAD https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.10/latest.yml",
    "GET https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.10/latest.yml",
  ]);
});

test("API 403 rate limit on beta channel walks releases.atom in SemVer order and checks beta platform manifests", async () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const probedUrls = [];
  const atomXml = buildAtomFeed([
    { tag: "v0.9.12-alpha.1" },
    { tag: "v0.9.12-beta.2" },
    { tag: "v0.9.12-beta.10" },
    { tag: "v0.9.12-beta.9" },
    { tag: "v0.9.11" },
  ]);

  const candidate = await exports.findLatestCompleteGithubRelease({
    updateChannel: "beta",
    platform: "linux",
    arch: "x64",
    fetchImpl: async (url, init) => {
      const method = init?.method ?? "GET";
      if (url.startsWith("https://api.github.com/")) {
        return { ok: false, status: 403, json: async () => ({}) };
      }
      if (url.endsWith("/releases.atom")) {
        return { ok: true, status: 200, text: async () => atomXml };
      }
      probedUrls.push(`${method} ${url}`);
      if (url.endsWith("/download/v0.9.12-beta.9/beta-linux.yml")) {
        return { ok: true, status: 200 };
      }
      return { ok: false, status: 404 };
    },
  });

  assert.equal(candidate.version, "0.9.12-beta.9");
  assert.equal(candidate.manifestFile, "beta-linux.yml");
  assert.equal(candidate.manifestChannel, "beta");
  assert.deepEqual(probedUrls, [
    "HEAD https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.12-beta.10/beta-linux.yml",
    "HEAD https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.12-beta.10/latest-linux.yml",
    "HEAD https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.12-beta.9/beta-linux.yml",
  ]);
});

test("release channel Atom fallback caps candidates at /releases/latest to skip stable-tagged beta prereleases", async () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const atomXml = buildAtomFeed([
    { tag: "v0.9.12" },
    { tag: "v0.9.11" },
    { tag: "v0.9.10" },
  ]);

  const probedUrls = [];
  const candidate = await exports.findLatestCompleteGithubRelease({
    updateChannel: "release",
    platform: "win32",
    arch: "x64",
    fetchImpl: async (url, init) => {
      const method = init?.method ?? "GET";
      if (url.startsWith("https://api.github.com/")) {
        return { ok: false, status: 403, json: async () => ({}) };
      }
      if (url.endsWith("/releases/latest")) {
        return { ok: true, status: 200, json: async () => ({ tag_name: "v0.9.11", draft: false, prerelease: false }) };
      }
      if (url.endsWith("/releases.atom")) {
        return { ok: true, status: 200, text: async () => atomXml };
      }
      probedUrls.push(`${method} ${url}`);
      if (url.endsWith("/download/v0.9.12/latest.yml") || url.endsWith("/download/v0.9.10/latest.yml")) {
        return { ok: true, status: 200 };
      }
      return { ok: false, status: 404 };
    },
  });

  assert.equal(candidate.version, "0.9.10");
  assert.equal(candidate.manifestFile, "latest.yml");
  assert.equal(candidate.manifestChannel, "latest");
  assert.deepEqual(probedUrls, [
    "HEAD https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.11/latest.yml",
    "HEAD https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.10/latest.yml",
  ]);

  // When no release <= /releases/latest has a manifest, return null without probing v0.9.12.
  const onlyBetaProbed = [];
  const noStableCandidate = await exports.findLatestCompleteGithubRelease({
    updateChannel: "release",
    platform: "win32",
    arch: "x64",
    fetchImpl: async (url, init) => {
      const method = init?.method ?? "GET";
      if (url.startsWith("https://api.github.com/")) {
        return { ok: false, status: 403, json: async () => ({}) };
      }
      if (url.endsWith("/releases/latest")) {
        return { ok: true, status: 200, json: async () => ({ tag_name: "v0.9.11", draft: false, prerelease: false }) };
      }
      if (url.endsWith("/releases.atom")) {
        return { ok: true, status: 200, text: async () => atomXml };
      }
      onlyBetaProbed.push(`${method} ${url}`);
      if (url.endsWith("/download/v0.9.12/latest.yml")) {
        return { ok: true, status: 200 };
      }
      return { ok: false, status: 404 };
    },
  });

  assert.equal(noStableCandidate, null);
  assert.deepEqual(onlyBetaProbed, [
    "HEAD https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.11/latest.yml",
    "HEAD https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.10/latest.yml",
  ]);
});

test("release channel does not walk releases.atom when /releases/latest fails or hits non-404 probe error", async () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const atomXml = buildAtomFeed([{ tag: "v0.9.12" }, { tag: "v0.9.11" }]);

  // Subcase A: /releases/latest returns 404 (e.g. only prereleases exist).
  let atomFetchedWhenLatest404 = false;
  const resultLatest404 = await exports.findLatestCompleteGithubRelease({
    updateChannel: "release",
    platform: "win32",
    arch: "x64",
    fetchImpl: async (url) => {
      if (url.startsWith("https://api.github.com/")) {
        return { ok: false, status: 403, json: async () => ({}) };
      }
      if (url.endsWith("/releases/latest")) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      if (url.endsWith("/releases.atom")) {
        atomFetchedWhenLatest404 = true;
        return { ok: true, status: 200, text: async () => atomXml };
      }
      if (url.endsWith("/download/v0.9.12/latest.yml")) {
        return { ok: true, status: 200 };
      }
      return { ok: false, status: 404 };
    },
  });
  assert.equal(resultLatest404, null);
  assert.equal(atomFetchedWhenLatest404, false);

  // Subcase B: /releases/latest succeeds but probing its manifest returns 503.
  let atomFetchedWhenProbe503 = false;
  const resultProbe503 = await exports.findLatestCompleteGithubRelease({
    updateChannel: "release",
    platform: "win32",
    arch: "x64",
    fetchImpl: async (url) => {
      if (url.startsWith("https://api.github.com/")) {
        return { ok: false, status: 403, json: async () => ({}) };
      }
      if (url.endsWith("/releases/latest")) {
        return { ok: true, status: 200, json: async () => ({ tag_name: "v0.9.11", draft: false, prerelease: false }) };
      }
      if (url.endsWith("/download/v0.9.11/latest.yml")) {
        return { ok: false, status: 503 };
      }
      if (url.endsWith("/releases.atom")) {
        atomFetchedWhenProbe503 = true;
        return { ok: true, status: 200, text: async () => atomXml };
      }
      if (url.endsWith("/download/v0.9.12/latest.yml")) {
        return { ok: true, status: 200 };
      }
      return { ok: false, status: 404 };
    },
  });
  assert.equal(resultProbe503, null);
  assert.equal(atomFetchedWhenProbe503, false);
});

test("beta channel Atom fallback still picks stable-tagged beta prerelease above /releases/latest", async () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const atomXml = buildAtomFeed([
    { tag: "v0.9.12" },
    { tag: "v0.9.11" },
  ]);

  const candidate = await exports.findLatestCompleteGithubRelease({
    updateChannel: "beta",
    platform: "win32",
    arch: "x64",
    fetchImpl: async (url) => {
      if (url.startsWith("https://api.github.com/")) {
        return { ok: false, status: 403, json: async () => ({}) };
      }
      if (url.endsWith("/releases.atom")) {
        return { ok: true, status: 200, text: async () => atomXml };
      }
      if (url.endsWith("/download/v0.9.12/latest.yml") || url.endsWith("/download/v0.9.11/latest.yml")) {
        return { ok: true, status: 200 };
      }
      return { ok: false, status: 404 };
    },
  });

  assert.equal(candidate.version, "0.9.12");
  assert.equal(candidate.manifestFile, "latest.yml");
  assert.equal(candidate.manifestChannel, "latest");
});

test("initializeDesktopUpdater on release channel under API 403 never offers stable-tagged beta prerelease", async () => {
  const atomXml = buildAtomFeed([
    { tag: "v0.9.12" },
    { tag: "v0.9.11" },
    { tag: "v0.9.10" },
  ]);
  const makeFetch = () => async (url) => {
    if (url.startsWith("https://api.github.com/")) {
      return { ok: false, status: 403, json: async () => ({}) };
    }
    if (url.endsWith("/releases/latest")) {
      return { ok: true, status: 200, json: async () => ({ tag_name: "v0.9.11", draft: false, prerelease: false }) };
    }
    if (url.endsWith("/releases.atom")) {
      return { ok: true, status: 200, text: async () => atomXml };
    }
    if (url.endsWith("/download/v0.9.12/latest.yml") || url.endsWith("/download/v0.9.10/latest.yml")) {
      return { ok: true, status: 200 };
    }
    return { ok: false, status: 404 };
  };

  // On v0.9.10: must stay not-available and never switch feed or offer v0.9.12.
  const currentUpdater = createFakeAutoUpdater();
  currentUpdater.checkForUpdates = async () => {
    throw make404Error("latest.yml", "v0.9.11");
  };
  const currentHarness = loadUpdaterModule({ autoUpdater: currentUpdater });
  const currentController = currentHarness.exports.initializeDesktopUpdater({
    currentVersion: "0.9.10",
    updateChannel: "release",
    isPackaged: true,
    isPortable: false,
    platform: "win32",
    arch: "x64",
    translate: createTranslate("zh-CN"),
    fetchImpl: makeFetch(),
  });
  await currentController.checkForUpdates();
  assert.equal(currentUpdater.feedHistory.length, 0);
  assert.equal(currentHarness.getSnapshot().status, "not-available");
  assert.equal(currentHarness.getSnapshot().availableVersion, null);
  assert.match(currentHarness.getSnapshot().message, /暂无适用于此设备的可用更新/);

  // On v0.9.9: must fall back to v0.9.10 (channel: latest), never v0.9.12.
  const olderUpdater = createFakeAutoUpdater();
  let olderChecks = 0;
  olderUpdater.checkForUpdates = async () => {
    olderChecks += 1;
    if (olderChecks === 1) throw make404Error("latest.yml", "v0.9.11");
    olderUpdater.emit("update-available", { version: "0.9.10" });
  };
  const olderHarness = loadUpdaterModule({ autoUpdater: olderUpdater });
  const olderController = olderHarness.exports.initializeDesktopUpdater({
    currentVersion: "0.9.9",
    updateChannel: "release",
    isPackaged: true,
    isPortable: false,
    platform: "win32",
    arch: "x64",
    translate: createTranslate("zh-CN"),
    fetchImpl: makeFetch(),
  });
  await olderController.checkForUpdates();
  assert.equal(olderChecks, 2);
  assert.equal(olderHarness.getSnapshot().status, "update-available");
  assert.equal(olderHarness.getSnapshot().availableVersion, "0.9.10");
  assert.deepEqual({ ...olderUpdater.feedHistory[0] }, {
    provider: "generic",
    url: "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.10/",
    channel: "latest",
    useMultipleRangeRequest: false,
  });
});

test("compareSemver follows SemVer 2.0.0 prerelease precedence including numeric identifiers", () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const { compareSemver } = exports;

  assert.equal(compareSemver("0.9.12-beta.10", "0.9.12-beta.2"), 1);
  assert.equal(compareSemver("0.9.12-beta.2", "0.9.12-beta.10"), -1);
  assert.equal(compareSemver("0.9.12-beta.1", "0.9.12-beta"), 1);
  assert.equal(compareSemver("0.9.12-beta.1", "0.9.12-beta.alpha"), -1);
  assert.equal(compareSemver("0.9.12-alpha.1", "0.9.12-beta.1"), -1);
  assert.equal(compareSemver("0.9.12-beta.10", "0.9.12"), -1);
  assert.equal(compareSemver("0.9.12-beta.10", "0.9.12-beta.10"), 0);
});

test("beta fallback picks beta.10 over beta.2 and refuses to downgrade from beta.10 to beta.2", async () => {
  const { exports } = loadUpdaterModule({ autoUpdater: createFakeAutoUpdater() });
  const selected = await exports.findLatestCompleteGithubRelease({
    updateChannel: "beta",
    platform: "win32",
    arch: "x64",
    fetchImpl: async () => ({
      ok: true,
      json: async () => [
        { tag_name: "v0.9.12-beta.2", draft: false, prerelease: true, assets: [{ name: "beta.yml" }] },
        { tag_name: "v0.9.12-beta.10", draft: false, prerelease: true, assets: [{ name: "beta.yml" }] },
      ],
    }),
  });
  assert.equal(selected.version, "0.9.12-beta.10");

  const updater = createFakeAutoUpdater();
  updater.checkForUpdates = async () => {
    throw make404Error("beta.yml", "v0.9.12-beta.11");
  };
  const harness = loadUpdaterModule({ autoUpdater: updater });
  const controller = harness.exports.initializeDesktopUpdater({
    currentVersion: "0.9.12-beta.10",
    updateChannel: "beta",
    isPackaged: true,
    isPortable: false,
    platform: "win32",
    arch: "x64",
    translate: createTranslate("zh-CN"),
    fetchImpl: async () => ({
      ok: true,
      json: async () => [
        { tag_name: "v0.9.12-beta.11", draft: false, prerelease: true, assets: [] },
        { tag_name: "v0.9.12-beta.2", draft: false, prerelease: true, assets: [{ name: "beta.yml" }] },
      ],
    }),
  });
  await controller.checkForUpdates();
  assert.equal(updater.feedHistory.length, 0);
  assert.equal(harness.getSnapshot().status, "not-available");
  assert.equal(harness.getSnapshot().availableVersion, null);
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
