import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  formatAppDisplayVersion,
  formatDiagnosticsRelease,
  resolveBuildMetadataFromSources,
  type BuildGitMetadata,
  type DiagnosticRuntimeKind,
} from "@ai-novel/shared/diagnostics";
import { isDemoSandbox } from "../platform/deployment/demo/config";
import { resolveAppDataRoot, resolveAppRuntimeMode, resolveWorkspaceRoot } from "../runtime/appPaths";

export interface DiagnosticsConfig {
  runtime: DiagnosticRuntimeKind;
  version: string;
  buildChannel?: string;
  buildSha?: string;
  displayVersion?: string;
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
const gitMetadataCache = new Map<string, BuildGitMetadata>();

export function clearDiagnosticsBuildMetadataCacheForTests(): void {
  gitMetadataCache.clear();
}

function readPackageVersion(relativePackageJsonPath: string, workspaceRoot = resolveWorkspaceRoot()): string | null {
  try {
    const filePath = path.join(workspaceRoot, relativePackageJsonPath);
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

function readGitCommand(workspaceRoot: string, args: string[]): string {
  try {
    return execFileSync("git", args, {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
  } catch {
    return "";
  }
}

function readWorkspaceGitMetadata(workspaceRoot = resolveWorkspaceRoot()): BuildGitMetadata {
  const cached = gitMetadataCache.get(workspaceRoot);
  if (cached) {
    return cached;
  }
  const sha = readGitCommand(workspaceRoot, ["rev-parse", "--short=8", "HEAD"]);
  const branch = readGitCommand(workspaceRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const rawTags = readGitCommand(workspaceRoot, ["tag", "--points-at", "HEAD"]);
  const tags = rawTags ? rawTags.split(/\r?\n/).map((tag) => tag.trim()).filter(Boolean) : [];
  const metadata: BuildGitMetadata = { branch, tags, sha };
  gitMetadataCache.set(workspaceRoot, metadata);
  return metadata;
}

function readDemoBuildCommit(workspaceRoot = resolveWorkspaceRoot()): string | null {
  try {
    const buildJsonPath = path.join(workspaceRoot, "demo", ".build", "build.json");
    if (!fs.existsSync(buildJsonPath)) {
      return null;
    }
    const parsed: unknown = JSON.parse(fs.readFileSync(buildJsonPath, "utf8"));
    if (parsed && typeof parsed === "object" && "appCommit" in parsed && typeof parsed.appCommit === "string") {
      return parsed.appCommit.trim() || null;
    }
  } catch {
    // Missing or unreadable demo build metadata falls back safely.
  }
  return null;
}

interface PackagedDesktopDiagnosticsConfig {
  sentryDsn?: string;
  release?: string;
  environment?: string;
  buildChannel?: string;
  buildSha?: string;
}

function readPackagedDesktopDiagnosticsConfig(): PackagedDesktopDiagnosticsConfig | null {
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
          ...(typeof record.buildChannel === "string" ? { buildChannel: record.buildChannel.trim() } : {}),
          ...(typeof record.buildSha === "string" ? { buildSha: record.buildSha.trim() } : {}),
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

export function resolveAppVersion(
  runtime = resolveDiagnosticsRuntimeKind(),
  options?: { workspaceRoot?: string; env?: NodeJS.ProcessEnv },
): string {
  const env = options?.env ?? process.env;
  const workspaceRoot = options?.workspaceRoot ?? resolveWorkspaceRoot();
  const explicit = env.AI_NOVEL_APP_VERSION?.trim();
  if (explicit) {
    return explicit;
  }
  void runtime;
  // All runtimes (desktop, web server, demo) align with desktop/package.json first,
  // falling back to server/package.json only when desktop/package.json is absent.
  return readPackageVersion(path.join("desktop", "package.json"), workspaceRoot)
    ?? readPackageVersion(path.join("server", "package.json"), workspaceRoot)
    ?? "0.0.0";
}

export function resolveAppBuildMetadata(
  runtime = resolveDiagnosticsRuntimeKind(),
  options?: {
    workspaceRoot?: string;
    env?: NodeJS.ProcessEnv;
    packagedConfig?: PackagedDesktopDiagnosticsConfig | null;
    git?: BuildGitMetadata | null;
  },
): { buildChannel: string; buildSha: string } {
  const env = options?.env ?? process.env;
  const workspaceRoot = options?.workspaceRoot ?? resolveWorkspaceRoot();
  const packaged = runtime === "desktop"
    ? (options?.packagedConfig !== undefined ? options.packagedConfig : readPackagedDesktopDiagnosticsConfig())
    : null;
  const packagedChannel = packaged?.buildChannel || packaged?.environment || undefined;
  const packagedSha = packaged?.buildSha
    || (runtime === "demo" ? (readDemoBuildCommit(workspaceRoot) ?? undefined) : undefined);

  const prelim = resolveBuildMetadataFromSources({
    env,
    packagedChannel,
    packagedSha,
    defaultChannel: runtime === "demo" ? "demo" : undefined,
    git: options?.git !== undefined ? options.git : null,
  });

  if (options?.git !== undefined || (prelim.channel && prelim.sha)) {
    return { buildChannel: prelim.channel, buildSha: prelim.sha };
  }

  const resolved = resolveBuildMetadataFromSources({
    env,
    packagedChannel,
    packagedSha,
    defaultChannel: runtime === "demo" ? "demo" : undefined,
    git: readWorkspaceGitMetadata(workspaceRoot),
  });
  return { buildChannel: resolved.channel, buildSha: resolved.sha };
}

export function resolveAppRelease(
  runtime = resolveDiagnosticsRuntimeKind(),
  version = resolveAppVersion(runtime),
  buildMeta?: { buildChannel?: string; buildSha?: string },
): string {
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
  const meta = buildMeta ?? resolveAppBuildMetadata(runtime);
  return formatDiagnosticsRelease(runtime, version, {
    channel: meta.buildChannel,
    sha: meta.buildSha,
  });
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
  const buildMeta = resolveAppBuildMetadata(runtime);
  const displayVersion = formatAppDisplayVersion(version, {
    channel: buildMeta.buildChannel,
    sha: buildMeta.buildSha,
  });
  return {
    runtime,
    version,
    ...(buildMeta.buildChannel ? { buildChannel: buildMeta.buildChannel } : {}),
    ...(buildMeta.buildSha ? { buildSha: buildMeta.buildSha } : {}),
    displayVersion,
    release: resolveAppRelease(runtime, version, buildMeta),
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
