const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  clearDiagnosticsBuildMetadataCacheForTests,
  resolveAppBuildMetadata,
  resolveAppRelease,
  resolveAppVersion,
  resolveDiagnosticsConfig,
} = require("../dist/config/diagnostics");
const { LocalDiagnosticStore, ServerSentryRuntime } = require("../dist/platform/diagnostics");

const repoRoot = path.resolve(__dirname, "../..");
const desktopVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, "desktop/package.json"), "utf8")).version;
const serverVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, "server/package.json"), "utf8")).version;

function withEnv(overrides, fn) {
  const keys = [
    "AI_NOVEL_APP_VERSION",
    "AI_NOVEL_RUNTIME",
    "AI_NOVEL_BUILD_CHANNEL",
    "AI_NOVEL_RELEASE_CHANNEL",
    "AI_NOVEL_UPDATE_CHANNEL",
    "AI_NOVEL_BUILD_SHA",
    "GITHUB_SHA",
    "GITHUB_REF",
    "GITHUB_REF_NAME",
    "GITHUB_REF_TYPE",
    "SENTRY_RELEASE",
    "SENTRY_DSN",
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) {
    if (Object.hasOwn(overrides, key)) {
      if (overrides[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = overrides[key];
      }
    } else {
      delete process.env[key];
    }
  }
  clearDiagnosticsBuildMetadataCacheForTests();
  try {
    return fn();
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
    clearDiagnosticsBuildMetadataCacheForTests();
  }
}

test("web server diagnostics version aligns with desktop/package.json instead of server/package.json", () => {
  assert.notEqual(desktopVersion, serverVersion, "sanity: test expects distinct desktop vs server package versions");

  withEnv({ AI_NOVEL_RUNTIME: "web" }, () => {
    assert.equal(resolveAppVersion("server"), desktopVersion);
  });

  withEnv({ AI_NOVEL_RUNTIME: "web", AI_NOVEL_APP_VERSION: "1.2.3" }, () => {
    assert.equal(resolveAppVersion("server"), "1.2.3");
  });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "anw-diag-ver-fallback-"));
  try {
    fs.mkdirSync(path.join(tmpRoot, "server"), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, "server", "package.json"), JSON.stringify({ version: "0.1.0" }));
    assert.equal(resolveAppVersion("server", { workspaceRoot: tmpRoot, env: {} }), "0.1.0");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("server diagnostics config separates beta and release build identities and exposes them in status/export", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-diag-identity-"));
  try {
    withEnv(
      {
        AI_NOVEL_RUNTIME: "web",
        AI_NOVEL_BUILD_CHANNEL: "beta",
        AI_NOVEL_BUILD_SHA: "2ee2deb62f7493bba93de5a32e3b2da27fc56dee",
      },
      () => {
        const config = resolveDiagnosticsConfig();
        assert.equal(config.runtime, "server");
        assert.equal(config.version, desktopVersion);
        assert.equal(config.buildChannel, "beta");
        assert.equal(config.buildSha, "2ee2deb6");
        assert.equal(config.displayVersion, `v${desktopVersion} (beta · 2ee2deb6)`);
        assert.equal(config.release, `anwa-server@${desktopVersion}-beta+2ee2deb6`);

        const store = new LocalDiagnosticStore({ filePath: path.join(dir, "beta.ndjson") });
        const runtime = new ServerSentryRuntime({ store, useGlobalClient: false });
        const snapshot = runtime.getStatusSnapshot();
        assert.equal(snapshot.version, desktopVersion);
        assert.equal(snapshot.buildChannel, "beta");
        assert.equal(snapshot.buildSha, "2ee2deb6");
        assert.equal(snapshot.displayVersion, `v${desktopVersion} (beta · 2ee2deb6)`);
        assert.equal(snapshot.release, `anwa-server@${desktopVersion}-beta+2ee2deb6`);

        const report = runtime.exportIssueReport();
        assert.ok(report.includes(`- Version: \`v${desktopVersion} (beta · 2ee2deb6)\``));
        assert.ok(report.includes(`- Release: \`anwa-server@${desktopVersion}-beta+2ee2deb6\``));
      },
    );

    withEnv(
      {
        AI_NOVEL_RUNTIME: "web",
        AI_NOVEL_BUILD_CHANNEL: "release",
        AI_NOVEL_BUILD_SHA: "2ee2deb62f7493bba93de5a32e3b2da27fc56dee",
      },
      () => {
        const config = resolveDiagnosticsConfig();
        assert.equal(config.version, desktopVersion);
        assert.equal(config.buildChannel, "release");
        assert.equal(config.buildSha, "2ee2deb6");
        assert.equal(config.displayVersion, `v${desktopVersion}`);
        assert.equal(config.release, `anwa-server@${desktopVersion}`);
        assert.equal(
          resolveAppRelease("server", desktopVersion, resolveAppBuildMetadata("server")),
          `anwa-server@${desktopVersion}`,
        );
      },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
