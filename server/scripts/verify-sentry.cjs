"use strict";

require("dotenv/config");
const { serverDiagnosticsRuntime } = require("../dist/platform/diagnostics");

async function main() {
  const status = serverDiagnosticsRuntime.initialize();
  if (!status.sentryConfigured) {
    console.error("[verify-sentry] SENTRY_DSN is not configured. Refusing to send a test event.");
    process.exitCode = 1;
    return;
  }
  if (!status.telemetryActive) {
    console.error(`[verify-sentry] Sentry is inactive for runtime=${status.runtime} (telemetryEnabled=${status.telemetryEnabled}).`);
    process.exitCode = 1;
    return;
  }
  const result = await serverDiagnosticsRuntime.sendTestEvent("cli-verify-sentry");
  if (!result) {
    console.error("[verify-sentry] Failed to send verification event.");
    process.exitCode = 1;
    return;
  }
  console.log("[verify-sentry] Verification event queued:", result);
  await serverDiagnosticsRuntime.shutdown();
}

main().catch((error) => {
  console.error("[verify-sentry] Error:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
