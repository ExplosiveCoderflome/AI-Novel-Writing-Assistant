const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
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

test("compiled preload script remains strictly sandbox-safe (electron-only runtime require)", () => {
  const preloadPath = path.join(__dirname, "../dist/preload.js");
  const source = fs.readFileSync(preloadPath, "utf8");
  const modules = assertSandboxedPreloadSource(source, "dist/preload.js");
  assert.deepEqual(modules, ["electron"]);
  assert.match(source, /desktop:get-diagnostics-snapshot/);
  assert.match(source, /desktop:set-diagnostics-enabled/);
});
