import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DiagnosticRuntimeKind } from "@ai-novel/shared/diagnostics";
import { isDemoSandbox } from "../platform/deployment/demo/config";
import { resolveAppDataRoot, resolveAppRuntimeMode, resolveWorkspaceRoot } from "../runtime/appPaths";

export interface DiagnosticsConfig {
  runtime: DiagnosticRuntimeKind;
  version: string;
  release: string;
  environment: string;
  platform: string;
  osVersion: string;
  sentryDsn: string;
  tracesSampleRate: number;
  testEventToken: string;
}

const DEFAULT_TRACES_SAMPLE_RATE = 0.05;
const PREFERENCE_VERSION = 1;
const PREFERENCE_FILE = "diagnostics.json";

function readPackageVersion(relativePackageJsonPath: string): string | null {
  try {
    const filePath = path.join(resolveWorkspaceRoot(), relativePackageJsonPath);
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && "version" in parsed && typeof parsed.version === "string") {
      return parsed.version.trim() || null;
    }
  } catch {
    // Missing or unreadable package metadata falls back safely.
  }
  return null;
}

function readPackagedDesktopDiagnosticsConfig(): { sentryDsn?: string; release?: string; environment?: string } | null {
  const candidates: string[] = [];
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, "diagnostics-config.json"));
  }
  if (process.env.AI_NOVEL_DESKTOP_RESOURCES_DIR?.trim()) {
    candidates.push(path.join(path.resolve(process.env.AI_NOVEL_DESKTOP_RESOURCES_DIR.trim()), "diagnostics-config.json"));
  }
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) {
        continue;
      }
      const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        return {
          ...(typeof record.sentryDsn === "string" ? { sentryDsn: record.sentryDsn.trim() } : {}),
          ...(typeof record.release === "string" ? { release: record.release.trim() } : {}),
          ...(typeof record.environment === "string" ? { environment: record.environment.trim() } : {}),
        };
      }
    } catch {
      // Ignore unreadable packaged diagnostics config.
    }
  }
  return null;
}

export function resolveDiagnosticsRuntimeKind(): DiagnosticRuntimeKind {
  if (isDemoSandbox()) {
    return "demo";
  }
  return resolveAppRuntimeMode() === "desktop" ? "desktop" : "server";
}

export function resolveAppVersion(runtime = resolveDiagnosticsRuntimeKind()): string {
  const explicit = process.env.AI_NOVEL_APP_VERSION?.trim();
  if (explicit) {
    return explicit;
  }
  if (runtime === "desktop") {
    return readPackageVersion(path.join("desktop", "package.json")) ?? readPackageVersion(path.join("server", "package.json")) ?? "0.0.0";
  }
  return readPackageVersion(path.join("server", "package.json")) ?? "0.0.0";
}

export function resolveAppRelease(runtime = resolveDiagnosticsRuntimeKind(), version = resolveAppVersion(runtime)): string {
  const explicit = process.env.SENTRY_RELEASE?.trim();
  if (explicit) {
    return explicit;
  }
  if (runtime === "desktop") {
    const packaged = readPackagedDesktopDiagnosticsConfig();
    if (packaged?.release) {
      return packaged.release;
    }
  }
  return `anwa-${runtime}@${version}`;
}

export function resolveSentryDsn(runtime = resolveDiagnosticsRuntimeKind()): string {
  if (runtime === "desktop") {
    const envDsn = process.env.AI_NOVEL_DESKTOP_SENTRY_DSN?.trim()
      || process.env.SENTRY_DESKTOP_DSN?.trim();
    if (envDsn) {
      return envDsn;
    }
    const packaged = readPackagedDesktopDiagnosticsConfig();
    return packaged?.sentryDsn ?? "";
  }
  return process.env.SENTRY_DSN?.trim() ?? "";
}

export function resolveSentryEnvironment(runtime = resolveDiagnosticsRuntimeKind()): string {
  const explicit = process.env.SENTRY_ENVIRONMENT?.trim();
  if (explicit) {
    return explicit;
  }
  if (runtime === "desktop") {
    const channel = process.env.AI_NOVEL_UPDATE_CHANNEL?.trim();
    if (channel) {
      return channel;
    }
    const packaged = readPackagedDesktopDiagnosticsConfig();
    if (packaged?.environment) {
      return packaged.environment;
    }
    return "desktop";
  }
  if (runtime === "demo") {
    return "demo";
  }
  return process.env.NODE_ENV?.trim() || "production";
}

export function resolveTracesSampleRate(): number {
  const raw = process.env.SENTRY_TRACES_SAMPLE_RATE?.trim();
  if (!raw) {
    return DEFAULT_TRACES_SAMPLE_RATE;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_TRACES_SAMPLE_RATE;
  }
  return Math.max(0, Math.min(1, parsed));
}

export function resolveSentryTestEventToken(): string {
  return process.env.SENTRY_TEST_EVENT_TOKEN?.trim() ?? "";
}

export function resolveDiagnosticsConfig(): DiagnosticsConfig {
  const runtime = resolveDiagnosticsRuntimeKind();
  const version = resolveAppVersion(runtime);
  return {
    runtime,
    version,
    release: resolveAppRelease(runtime, version),
    environment: resolveSentryEnvironment(runtime),
    platform: `${process.platform}-${process.arch}`,
    osVersion: os.release(),
    sentryDsn: resolveSentryDsn(runtime),
    tracesSampleRate: resolveTracesSampleRate(),
    testEventToken: resolveSentryTestEventToken(),
  };
}

export function resolveDesktopDiagnosticsPreferencePath(appDataDir = resolveAppDataRoot()): string {
  return path.join(appDataDir, "preferences", PREFERENCE_FILE);
}

export function readDesktopTelemetryPreference(appDataDir = resolveAppDataRoot()): { enabled: boolean } {
  try {
    const filePath = resolveDesktopDiagnosticsPreferencePath(appDataDir);
    if (!fs.existsSync(filePath)) {
      return { enabled: false };
    }
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && "enabled" in parsed && typeof parsed.enabled === "boolean") {
      return { enabled: parsed.enabled };
    }
  } catch {
    // Missing or corrupt preference keeps the safe default-off state.
  }
  return { enabled: false };
}

const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const MAX_RENAME_ATTEMPTS = 5;
const RENAME_BACKOFF_BASE_MS = 15;
const RENAME_SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function renamePreferenceWithRetry(tempPath: string, filePath: string): void {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RENAME_ATTEMPTS; attempt += 1) {
    try {
      fs.renameSync(tempPath, filePath);
      return;
    } catch (error) {
      lastError = error;
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (!code || !RETRYABLE_RENAME_CODES.has(code) || attempt === MAX_RENAME_ATTEMPTS) {
        break;
      }
      Atomics.wait(RENAME_SLEEP_ARRAY, 0, 0, RENAME_BACKOFF_BASE_MS * attempt);
    }
  }
  try {
    fs.unlinkSync(tempPath);
  } catch {
    // Ignore cleanup error when propagating the original rename failure.
  }
  throw lastError;
}

export function writeDesktopTelemetryPreference(enabled: boolean, appDataDir = resolveAppDataRoot()): { enabled: boolean } {
  const filePath = resolveDesktopDiagnosticsPreferencePath(appDataDir);
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp`;
  const payload = JSON.stringify({ version: PREFERENCE_VERSION, enabled: Boolean(enabled) }, null, 2);
  fs.writeFileSync(tempPath, `${payload}\n`, "utf8");
  renamePreferenceWithRetry(tempPath, filePath);
  return { enabled: Boolean(enabled) };
}
