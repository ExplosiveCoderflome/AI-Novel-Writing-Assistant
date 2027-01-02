import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DesktopUiLocale } from "./locale/contract";

const APP_NAME = "AI-Novel-Writing-Assistant-v2";
const PORTABLE_DATA_SUFFIX = "-data";

export interface DesktopRuntimeConfig {
  accessToken?: string;
  mode: "desktop";
  apiBaseUrl: string;
  apiTimeoutMs: number;
  isPackaged: boolean;
  appVersion: string;
  buildChannel?: string;
  buildSha?: string;
  isPortable: boolean;
  updateChannel: string;
  uiLocale?: DesktopUiLocale;
  uiFontSize?: import("./locale").DesktopUiFontSize;
}

function resolvePortableDesktopAppDataDir(): string | null {
  const portableExecutableDir = process.env.PORTABLE_EXECUTABLE_DIR?.trim();
  if (!portableExecutableDir) {
    return null;
  }

  const rawAppName = process.env.PORTABLE_EXECUTABLE_APP_FILENAME?.trim() || APP_NAME;
  // The portable wrapper exposes the package name ("@ai-novel/desktop"), which is not a
  // valid folder name. Keep letters, digits, dots, dashes and underscores.
  const portableAppName = rawAppName.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || APP_NAME;
  return path.join(portableExecutableDir, `${portableAppName}${PORTABLE_DATA_SUFFIX}`);
}

export function isPortableDesktopRuntime(): boolean {
  return resolvePortableDesktopAppDataDir() != null;
}

export function resolveDesktopAppDataDir(): string {
  const configuredDir = process.env.AI_NOVEL_APP_DATA_DIR?.trim();
  if (configuredDir) {
    return path.resolve(configuredDir);
  }

  const portableDataDir = resolvePortableDesktopAppDataDir();
  if (portableDataDir) {
    return portableDataDir;
  }

  const localAppData = process.env.LOCALAPPDATA?.trim();
  if (localAppData) {
    return path.join(localAppData, APP_NAME);
  }

  const appData = process.env.APPDATA?.trim();
  if (appData) {
    return path.join(appData, APP_NAME);
  }

  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", APP_NAME);
  }

  return path.join(os.homedir(), `.${APP_NAME}`);
}

export function resolveDesktopLogsDir(): string {
  return path.join(resolveDesktopAppDataDir(), "logs");
}

export function resolveDesktopMainLogFile(): string {
  return path.join(resolveDesktopLogsDir(), "desktop-main.log");
}

export interface DesktopUpdateFeedConfig {
  owner: string;
  repo: string;
  channel: string;
  releaseType: "release" | "prerelease";
}

const DEFAULT_UPDATE_OWNER = "ExplosiveCoderflome";
const DEFAULT_UPDATE_REPO = "AI-Novel-Writing-Assistant";

function parseSimpleYamlScalar(content: string, key: string): string | null {
  const match = new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, "m").exec(content);
  if (!match) {
    return null;
  }
  const raw = match[1].trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).trim() || null;
  }
  return raw || null;
}

export function readDesktopUpdateFeedConfig(resourcesDir = resolveDesktopResourcesDir()): DesktopUpdateFeedConfig {
  const envChannel = process.env.AI_NOVEL_UPDATE_CHANNEL?.trim().toLowerCase() || "";
  const envOwner = process.env.AI_NOVEL_GITHUB_OWNER?.trim() || "";
  const envRepo = process.env.AI_NOVEL_GITHUB_REPO?.trim() || "";
  let fileContent = "";
  try {
    const configPath = path.join(resourcesDir, "app-update.yml");
    if (fs.existsSync(configPath)) {
      fileContent = fs.readFileSync(configPath, "utf8");
    }
  } catch {
    // Missing or unreadable app-update.yml falls back safely to defaults.
  }

  const fileChannel = parseSimpleYamlScalar(fileContent, "channel")?.toLowerCase() || "";
  const fileReleaseType = parseSimpleYamlScalar(fileContent, "releaseType")?.toLowerCase() || "";
  const fileOwner = parseSimpleYamlScalar(fileContent, "owner") || "";
  const fileRepo = parseSimpleYamlScalar(fileContent, "repo") || "";

  const channel = envChannel
    || fileChannel
    || (fileReleaseType === "release" ? "release" : "beta");
  const releaseType: "release" | "prerelease" = channel === "beta" || fileReleaseType === "prerelease"
    ? (channel === "release" ? "release" : "prerelease")
    : "release";

  return {
    owner: envOwner || fileOwner || DEFAULT_UPDATE_OWNER,
    repo: envRepo || fileRepo || DEFAULT_UPDATE_REPO,
    channel,
    releaseType,
  };
}

export function resolveDesktopUpdateChannel(): string {
  return readDesktopUpdateFeedConfig().channel;
}

export function resolveDesktopRuntimeConfig(options: {
  port: number;
  isPackaged: boolean;
  appVersion: string;
  buildChannel?: string;
  buildSha?: string;
  updateChannel?: string;
}): DesktopRuntimeConfig {
  const buildChannel = options.buildChannel?.trim() || "";
  const buildSha = options.buildSha?.trim() || "";
  return {
    mode: "desktop",
    apiBaseUrl: `http://127.0.0.1:${options.port}/api`,
    apiTimeoutMs: 10 * 60 * 1000,
    isPackaged: options.isPackaged,
    appVersion: options.appVersion,
    ...(buildChannel ? { buildChannel } : {}),
    ...(buildSha ? { buildSha } : {}),
    isPortable: isPortableDesktopRuntime(),
    updateChannel: options.updateChannel ?? resolveDesktopUpdateChannel(),
  };
}

export function resolveRendererDevUrl(): string {
  return process.env.AI_NOVEL_DESKTOP_RENDERER_URL?.trim() || "http://127.0.0.1:5173";
}

export function resolveDesktopResourcesDir(): string {
  const configuredDir = process.env.AI_NOVEL_DESKTOP_RESOURCES_DIR?.trim();
  return configuredDir ? path.resolve(configuredDir) : process.resourcesPath;
}

export function resolveRendererIndexHtml(): string {
  return path.join(resolveDesktopResourcesDir(), "client", "dist", "index.html");
}

export function resolveRendererClientDistDir(): string {
  return path.dirname(resolveRendererIndexHtml());
}

export function resolveDesktopWindowIcon(): string {
  if (process.env.AI_NOVEL_DESKTOP_ICON_PATH?.trim()) {
    return path.resolve(process.env.AI_NOVEL_DESKTOP_ICON_PATH.trim());
  }

  const iconName = process.platform === "darwin" ? "app-icon.icns" : process.platform === "linux" ? "app-icon.png" : "app-icon.ico";
  const packagedIconPath = path.join(resolveDesktopResourcesDir(), "icons", iconName);
  if (fs.existsSync(packagedIconPath)) {
    return packagedIconPath;
  }

  return path.resolve(resolveWorkspaceRoot(), "desktop", "builder", iconName);
}

export function resolvePackagedServerEntry(): string {
  return path.join(
    resolveDesktopResourcesDir(),
    "app.asar",
    "node_modules",
    "@ai-novel",
    "server",
    "dist",
    "app.js",
  );
}

export function resolveWorkspaceRoot(): string {
  return path.resolve(__dirname, "../../..");
}
