"use strict";

const path = require("node:path");
const fs = require("node:fs");

const DEFAULT_REPORT_URL = "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/new?labels=abuse-report&title=%5BDemo+%E8%BF%9D%E8%A7%84%E5%86%85%E5%AE%B9%E4%B8%BE%E6%8A%A5%5D";

function parseReportUrl(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return DEFAULT_REPORT_URL;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "mailto:") return url.href;
  } catch {}
  throw new Error("DEMO_REPORT_URL must be an https:// or mailto: URL.");
}

function parseNightlyWipeHour(raw) {
  if (raw === undefined || String(raw).trim() === "") return 4;
  const hour = Number(raw);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new Error("DEMO_NIGHTLY_WIPE_HOUR_UTC8 must be an integer between 0 and 23.");
  }
  return hour;
}

const MiB = 1024 * 1024;
const DEFAULT_POLICY = Object.freeze({
  maxSandboxes: 100,
  maxActiveRuntimes: 4,
  maxConcurrentProvisions: 2,
  minFreeBytes: 512 * MiB,
  maxStorageBytes: 2048 * MiB,
  maxSandboxBytes: 128 * MiB,
  idleMs: 600000,
  sessionTtlMs: 86400000,
  creationWindowMs: 60000,
  maxCreatesPerIp: 5,
  maxSpacesPerNetwork: 8,
  maxRuntimesPerNetwork: 2,
  maxBusinessBytes: 4 * MiB,
  requestsPerMinute: 360,
  concurrentRequests: 16,
});

function loadConfig(env = process.env) {
  const rootDir = path.resolve(__dirname, "../..");
  const envFile = path.join(rootDir, "demo/.env");
  if (env === process.env && fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const port = Number(env.DEMO_PORT || 3100);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("DEMO_PORT must be a valid port.");
  const host = env.DEMO_HOST || "127.0.0.1";
  let publicOrigin;
  if (env.DEMO_PUBLIC_ORIGIN) {
    const url = new URL(env.DEMO_PUBLIC_ORIGIN);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("DEMO_PUBLIC_ORIGIN must be an HTTPS origin.");
    }
    publicOrigin = url.origin;
  }
  const local = ["127.0.0.1", "::1", "localhost"].includes(host);
  if (env.DEMO_TRUSTED_PROXY_IP && !require("node:net").isIP(env.DEMO_TRUSTED_PROXY_IP)) {
    throw new Error("DEMO_TRUSTED_PROXY_IP must be one exact proxy IP.");
  }
  const reportUrl = parseReportUrl(env.DEMO_REPORT_URL);
  const nightlyWipeEnabled = env.DEMO_NIGHTLY_WIPE_ENABLED === undefined
    ? true
    : env.DEMO_NIGHTLY_WIPE_ENABLED === "true";
  const nightlyWipeHourUtc8 = parseNightlyWipeHour(env.DEMO_NIGHTLY_WIPE_HOUR_UTC8);
  let expiredPurgeIntervalMs = 15 * 60 * 1000;
  if (env.DEMO_EXPIRED_PURGE_INTERVAL_MS !== undefined && String(env.DEMO_EXPIRED_PURGE_INTERVAL_MS).trim() !== "") {
    const parsedPurgeMs = Number(env.DEMO_EXPIRED_PURGE_INTERVAL_MS);
    if (!Number.isInteger(parsedPurgeMs) || parsedPurgeMs < 1000) {
      throw new Error("DEMO_EXPIRED_PURGE_INTERVAL_MS must be an integer >= 1000.");
    }
    expiredPurgeIntervalMs = parsedPurgeMs;
  }
  return {
    ...DEFAULT_POLICY,
    nightlyWipeEnabled,
    nightlyWipeHourUtc8,
    expiredPurgeIntervalMs,
    reportUrl,
    rootDir,
    dataDir: path.resolve(env.DEMO_DATA_DIR || path.join(rootDir, "demo/.state")),
    templatePath: path.resolve(env.DEMO_TEMPLATE_PATH || path.join(rootDir, "demo/.build/template.sqlite")),
    templateManifestPath: path.resolve(env.DEMO_TEMPLATE_MANIFEST || path.join(rootDir, "demo/.build/template.json")),
    clientDir: path.join(rootDir, "client/dist"),
    serverEntry: path.join(rootDir, "server/dist/app.js"),
    adminPagePath: path.join(rootDir, "demo/public/admin.html"),
    host,
    port,
    publicOrigin,
    trustedProxy: env.DEMO_TRUSTED_PROXY_IP,
    cookieSecure: Boolean(publicOrigin) || (env.DEMO_COOKIE_SECURE === undefined ? !local : env.DEMO_COOKIE_SECURE === "true"),
    adminToken: env.DEMO_ADMIN_TOKEN || "",
    devClientUrl: env.DEMO_DEV_CLIENT_URL || undefined,
    shutdownTimeoutMs: 15000,
  };
}

module.exports = { loadConfig, DEFAULT_POLICY };
