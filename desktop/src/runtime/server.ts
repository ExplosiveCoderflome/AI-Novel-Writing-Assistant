import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { UtilityProcess } from "electron";
import { utilityProcess } from "electron";
import { appendDesktopLog, logDesktopError } from "./logging";
import {
  resolveDesktopAppDataDir,
  resolveDesktopResourcesDir,
  resolvePackagedServerEntry,
  resolveWorkspaceRoot,
} from "./paths";
import { readDesktopDiagnosticsBuildConfig } from "./diagnostics";

type DesktopServerMode = "external" | "managed";

const DESKTOP_SQLITE_DATABASE_URL = "file:./dev.db";

export interface DesktopServerHandle {
  mode: DesktopServerMode;
  port: number;
  host: string;
  lanUrl: string | null;
  stop: () => Promise<void>;
}

interface ManagedDesktopProcess {
  hasExited: () => boolean;
  stop: () => Promise<void>;
}

function resolveServerMode(isPackaged: boolean): DesktopServerMode {
  const rawMode = process.env.AI_NOVEL_DESKTOP_SERVER_MODE?.trim().toLowerCase();
  if (rawMode === "external" || rawMode === "managed") {
    return rawMode;
  }
  return isPackaged ? "managed" : "external";
}

function resolveConfiguredPort(): number | undefined {
  const parsed = Number(process.env.AI_NOVEL_SERVER_PORT ?? process.env.PORT ?? "");
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return undefined;
  }
  return Math.floor(parsed);
}

function resolveExternalServerPort(): number {
  return resolveConfiguredPort() ?? 3000;
}

function resolveDesktopServerHost(lanAccessEnabled: boolean): string {
  return lanAccessEnabled ? "0.0.0.0" : "127.0.0.1";
}

async function resolveManagedServerPort(lanAccessEnabled: boolean): Promise<number> {
  const configuredPort = resolveConfiguredPort();
  if (configuredPort) {
    return configuredPort;
  }

  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, resolveDesktopServerHost(lanAccessEnabled), () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        if (typeof port !== "number" || port <= 0) {
          reject(new Error("Failed to allocate a free loopback port for the desktop server."));
          return;
        }
        resolve(port);
      });
    });
  });
}

export async function resolveDesktopServerPort(options: { isPackaged: boolean; lanAccessEnabled?: boolean }): Promise<number> {
  const mode = resolveServerMode(options.isPackaged);
  return mode === "external" ? resolveExternalServerPort() : resolveManagedServerPort(options.lanAccessEnabled === true);
}

const HEALTH_POLL_DELAYS_MS = [80, 100, 150, 250, 400] as const;

export function resolveHealthPollDelayMs(attempt: number): number {
  const index = Math.max(0, Math.min(HEALTH_POLL_DELAYS_MS.length - 1, Math.floor(attempt)));
  return HEALTH_POLL_DELAYS_MS[index];
}

async function waitForServerHealth(port: number, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const healthUrl = `http://127.0.0.1:${port}/api/health`;
  let attempt = 0;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) });
      if (response.ok) {
        return;
      }
    } catch {
      // Retry until timeout.
    }

    const delayMs = resolveHealthPollDelayMs(attempt);
    attempt += 1;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  throw new Error(`Timed out waiting for server health at ${healthUrl}.`);
}

async function waitForServerHealthOrExit(
  port: number,
  processHandle: ManagedDesktopProcess,
  timeoutMs = 45_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const healthUrl = `http://127.0.0.1:${port}/api/health`;

  while (Date.now() < deadline) {
    if (processHandle.hasExited()) {
      throw new Error(`Desktop server exited before becoming healthy at ${healthUrl}.`);
    }

    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) });
      if (response.ok) {
        return;
      }
    } catch {
      // Retry until timeout.
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Timed out waiting for server health at ${healthUrl}.`);
}

function toPnpmCommand(): string {
  return process.platform === "win32" ? "pnpm.cmd" : "pnpm";
}

function buildManagedServerCommand(): {
  command: string;
  args: string[];
  cwd: string;
} {
  const explicitEntry = process.env.AI_NOVEL_SERVER_ENTRY?.trim();
  if (explicitEntry) {
    return {
      command: process.execPath,
      args: [path.resolve(explicitEntry)],
      cwd: resolveWorkspaceRoot(),
    };
  }

  return {
    command: toPnpmCommand(),
    args: ["--filter", "@ai-novel/server", "start"],
    cwd: resolveWorkspaceRoot(),
  };
}

function stopChildProcess(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.killed) {
      resolve();
      return;
    }

    child.once("exit", () => resolve());
    child.kill();
  });
}

function stopUtilityChildProcess(child: UtilityProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.pid == null) {
      resolve();
      return;
    }

    child.once("exit", () => resolve());
    child.kill();
  });
}

function appendProcessOutput(
  stream: NodeJS.ReadableStream | null,
  source: string,
  level: "info" | "error",
): void {
  if (!stream) {
    return;
  }

  stream.on("data", (chunk) => {
    const message = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    const lines = message
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean);
    for (const line of lines) {
      appendDesktopLog(source, line, level);
    }
  });
}

function readDesktopPackageVersion(): string {
  try {
    const pkg = require(path.resolve(__dirname, "../../package.json")) as { version?: unknown };
    if (typeof pkg?.version === "string" && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // Fallback below when package metadata is unavailable.
  }
  return "0.0.0";
}

function buildDiagnosticsEnv(): Record<string, string> {
  const resourcesDir = resolveDesktopResourcesDir();
  const buildConfig = readDesktopDiagnosticsBuildConfig(resourcesDir, readDesktopPackageVersion());
  const env: Record<string, string> = {
    AI_NOVEL_DESKTOP_RESOURCES_DIR: resourcesDir,
    AI_NOVEL_APP_VERSION: process.env.AI_NOVEL_APP_VERSION?.trim() || readDesktopPackageVersion(),
    AI_NOVEL_UPDATE_CHANNEL: process.env.AI_NOVEL_UPDATE_CHANNEL?.trim() || buildConfig.environment,
  };
  const buildChannel = process.env.AI_NOVEL_BUILD_CHANNEL?.trim() || buildConfig.buildChannel || "";
  if (buildChannel) {
    env.AI_NOVEL_BUILD_CHANNEL = buildChannel;
  }
  const buildSha = process.env.AI_NOVEL_BUILD_SHA?.trim() || buildConfig.buildSha || "";
  if (buildSha) {
    env.AI_NOVEL_BUILD_SHA = buildSha;
  }
  if (buildConfig.sentryDsn) {
    env.AI_NOVEL_DESKTOP_SENTRY_DSN = buildConfig.sentryDsn;
  }
  if (buildConfig.release) {
    env.SENTRY_RELEASE = buildConfig.release;
  }
  return env;
}

function startWorkspaceManagedServer(port: number, lanAccessEnabled = false, clientDistDir?: string): ManagedDesktopProcess {
  const appDataDir = resolveDesktopAppDataDir();
  const { command, args, cwd } = buildManagedServerCommand();
  const child = spawn(command, args, {
    cwd,
    env: {
      ...process.env,
      ...buildDiagnosticsEnv(),
      AI_NOVEL_RUNTIME: "desktop",
      DIRECTOR_NEXT_ENABLED: process.env.DIRECTOR_NEXT_ENABLED ?? "true",
      AI_NOVEL_APP_DATA_DIR: appDataDir,
      PORT: String(port),
      HOST: resolveDesktopServerHost(lanAccessEnabled),
      ALLOW_LAN: String(lanAccessEnabled),
      ...(clientDistDir ? { AI_NOVEL_CLIENT_DIST_DIR: clientDistDir } : {}),
    },
    stdio: "pipe",
    windowsHide: true,
  });

  appendProcessOutput(child.stdout, "desktop.server.stdout", "info");
  appendProcessOutput(child.stderr, "desktop.server.stderr", "error");
  child.on("error", (error) => {
    logDesktopError("desktop.server.process", error);
  });
  child.on("exit", (code, signal) => {
    appendDesktopLog(
      "desktop.server.process",
      `Workspace-managed desktop server exited with code=${code ?? "null"} signal=${signal ?? "none"}.`,
      code === 0 ? "info" : "warn",
    );
  });

  return {
    hasExited: () => child.exitCode !== null || child.killed,
    stop: async () => stopChildProcess(child),
  };
}

function startPackagedManagedServer(port: number, lanAccessEnabled = false, clientDistDir?: string): ManagedDesktopProcess {
  const child = utilityProcess.fork(resolvePackagedServerEntry(), [], {
    cwd: resolveDesktopResourcesDir(),
    env: {
      ...process.env,
      ...buildDiagnosticsEnv(),
      NODE_ENV: "production",
      AI_NOVEL_RUNTIME: "desktop",
      DIRECTOR_NEXT_ENABLED: process.env.DIRECTOR_NEXT_ENABLED ?? "true",
      AI_NOVEL_DESKTOP_PACKAGED: "true",
      AI_NOVEL_APP_DATA_DIR: resolveDesktopAppDataDir(),
      AI_NOVEL_DATABASE_MODE: "sqlite",
      DATABASE_URL: DESKTOP_SQLITE_DATABASE_URL,
      PORT: String(port),
      HOST: resolveDesktopServerHost(lanAccessEnabled),
      ALLOW_LAN: String(lanAccessEnabled),
      ...(clientDistDir ? { AI_NOVEL_CLIENT_DIST_DIR: clientDistDir } : {}),
    },
    stdio: "pipe",
    serviceName: "AI Novel Local Server",
  });

  let hasExited = false;
  child.on("spawn", () => {
    appendDesktopLog("desktop.server.process", `Packaged desktop server spawned with pid=${child.pid ?? "unknown"}.`);
  });
  child.on("error", (error) => {
    logDesktopError("desktop.server.process", error);
  });
  child.on("exit", (code) => {
    hasExited = true;
    appendDesktopLog(
      "desktop.server.process",
      `Packaged desktop server exited with code=${code}.`,
      code === 0 ? "info" : "warn",
    );
  });
  appendProcessOutput(child.stdout, "desktop.server.stdout", "info");
  appendProcessOutput(child.stderr, "desktop.server.stderr", "error");

  return {
    hasExited: () => hasExited,
    stop: async () => stopUtilityChildProcess(child),
  };
}

function getLanIp(): string | null {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const address of list ?? []) {
      if (address.family === "IPv4" && !address.internal && address.address) {
        return address.address;
      }
    }
  }
  return null;
}

async function startManagedServer(
  port: number,
  isPackaged: boolean,
  lanAccessEnabled = false,
  clientDistDir?: string,
  healthTimeoutMs = 45_000,
): Promise<DesktopServerHandle> {
  const managedProcess = isPackaged
    ? startPackagedManagedServer(port, lanAccessEnabled, clientDistDir)
    : startWorkspaceManagedServer(port, lanAccessEnabled, clientDistDir);

  try {
    await waitForServerHealthOrExit(port, managedProcess, healthTimeoutMs);
    appendDesktopLog("desktop.server.process", `Desktop server is healthy at http://${resolveDesktopServerHost(lanAccessEnabled)}:${port}/api/health.`);
  } catch (error) {
    await managedProcess.stop();
    throw error;
  }

  const lanIp = lanAccessEnabled ? getLanIp() : null;
  return {
    mode: "managed",
    port,
    host: resolveDesktopServerHost(lanAccessEnabled),
    lanUrl: lanIp ? `http://${lanIp}:${port}` : null,
    stop: async () => managedProcess.stop(),
  };
}

export async function startDesktopServer(options: {
  isPackaged: boolean;
  port?: number;
  lanAccessEnabled?: boolean;
  clientDistDir?: string;
  healthTimeoutMs?: number;
}): Promise<DesktopServerHandle> {
  const mode = resolveServerMode(options.isPackaged);
  const lanAccessEnabled = options.lanAccessEnabled === true;

  if (mode === "external") {
    const port = options.port ?? resolveExternalServerPort();
    await waitForServerHealth(port, 45_000);
    return {
      mode,
      port,
      host: "127.0.0.1",
      lanUrl: null,
      stop: async () => undefined,
    };
  }

  const port = options.port ?? await resolveManagedServerPort(lanAccessEnabled);
  return startManagedServer(port, options.isPackaged, lanAccessEnabled, options.clientDistDir, options.healthTimeoutMs);
}
