import {
  formatAppDisplayVersion,
  normalizeBuildChannel,
  normalizeBuildSha,
} from "@ai-novel/shared/diagnostics";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
type AppRuntimeMode = "web" | "desktop";
type ViteRuntimeEnv = Partial<ImportMetaEnv> & {
  DEV?: boolean;
  VITE_API_BASE_URL?: string;
  VITE_API_TIMEOUT_MS?: string;
  VITE_APP_VERSION?: string;
  VITE_APP_BUILD_CHANNEL?: string;
  VITE_APP_BUILD_SHA?: string;
};
type BrowserLocation = Pick<Location, "protocol" | "hostname" | "origin">;

interface ClientRuntimeConfig {
  mode?: AppRuntimeMode;
  apiBaseUrl?: string;
  apiTimeoutMs?: number | string;
  isPackaged?: boolean;
  appVersion?: string;
  buildChannel?: string;
  buildSha?: string;
  isPortable?: boolean;
  updateChannel?: string;
}

function isLoopbackHost(hostname: string | null | undefined): boolean {
  return Boolean(hostname) && LOOPBACK_HOSTS.has(String(hostname).toLowerCase());
}

function trimTrailingSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

function resolveRuntimeConfig(): ClientRuntimeConfig {
  if (typeof window === "undefined") {
    return {};
  }

  return window.__AI_NOVEL_RUNTIME__ ?? {};
}

function resolveViteEnv(): ViteRuntimeEnv {
  return (import.meta as ImportMeta & { env?: ViteRuntimeEnv }).env ?? {};
}

function resolveAppRuntime(config: ClientRuntimeConfig): AppRuntimeMode {
  return config.mode === "desktop" ? "desktop" : "web";
}

export interface ResolvedAppBuildIdentity {
  version: string;
  channel: string;
  sha: string;
  displayVersion: string;
}

export function resolveAppBuildIdentity(input: {
  runtimeConfig?: ClientRuntimeConfig;
  viteEnv?: ViteRuntimeEnv;
} = {}): ResolvedAppBuildIdentity {
  const config = input.runtimeConfig ?? {};
  const env = input.viteEnv ?? {};
  const version = config.appVersion?.trim() || env.VITE_APP_VERSION?.trim() || "0.0.0";
  const channel = normalizeBuildChannel(config.buildChannel)
    || (config.mode === "desktop" ? normalizeBuildChannel(config.updateChannel) : "")
    || normalizeBuildChannel(env.VITE_APP_BUILD_CHANNEL);
  const sha = normalizeBuildSha(config.buildSha) || normalizeBuildSha(env.VITE_APP_BUILD_SHA);
  const displayVersion = formatAppDisplayVersion(version, { channel, sha });
  return { version, channel, sha, displayVersion };
}

const runtimeConfig = resolveRuntimeConfig();
const viteEnv = resolveViteEnv();
const buildIdentity = resolveAppBuildIdentity({ runtimeConfig, viteEnv });

export const APP_RUNTIME: AppRuntimeMode = resolveAppRuntime(runtimeConfig);
export const APP_RUNTIME_IS_PACKAGED = runtimeConfig.isPackaged === true;
export const APP_VERSION = buildIdentity.version;
export const APP_BUILD_CHANNEL = buildIdentity.channel;
export const APP_BUILD_SHA = buildIdentity.sha;
export const APP_DISPLAY_VERSION = buildIdentity.displayVersion;
export const APP_RUNTIME_IS_PORTABLE = runtimeConfig.isPortable === true;
export const APP_UPDATE_CHANNEL = runtimeConfig.updateChannel?.trim() || "beta";

interface ResolveApiBaseUrlInput {
  runtimeConfig?: ClientRuntimeConfig;
  viteEnv?: ViteRuntimeEnv;
  windowLocation?: BrowserLocation | null;
}

export function resolveApiBaseUrlForEnvironment({
  runtimeConfig: config = {},
  viteEnv: env = {},
  windowLocation = null,
}: ResolveApiBaseUrlInput): string {
  const configuredBaseUrl = config.apiBaseUrl?.trim() || env.VITE_API_BASE_URL?.trim();
  const appRuntime = resolveAppRuntime(config);
  if (!windowLocation) {
    return configuredBaseUrl || "http://localhost:3000/api";
  }

  if (!env.DEV) {
    if (configuredBaseUrl) {
      return configuredBaseUrl;
    }
    return appRuntime === "desktop" ? "http://localhost:3000/api" : "/api";
  }

  if (appRuntime === "web" && !configuredBaseUrl) {
    return "/api";
  }

  const inferredBaseUrl = `${windowLocation.protocol}//${windowLocation.hostname}:3000/api`;
  if (!configuredBaseUrl) {
    return inferredBaseUrl;
  }

  try {
    const parsed = new URL(configuredBaseUrl, windowLocation.origin);
    if (!isLoopbackHost(parsed.hostname) || isLoopbackHost(windowLocation.hostname)) {
      return trimTrailingSlash(parsed.toString());
    }
    parsed.hostname = windowLocation.hostname;
    if (!parsed.port) {
      parsed.port = "3000";
    }
    return trimTrailingSlash(parsed.toString());
  } catch {
    return configuredBaseUrl;
  }
}

function resolveApiBaseUrl(): string {
  return resolveApiBaseUrlForEnvironment({
    runtimeConfig,
    viteEnv,
    windowLocation: typeof window === "undefined" ? null : window.location,
  });
}

// 开发环境优先把 API 指向当前页面所在主机，避免局域网访问时仍被锁到 localhost。
export const API_BASE_URL = resolveApiBaseUrl();

/** Resolve server-owned assets for both web pages and the file:// desktop renderer. */
export function assetUrl(path: string, apiBaseUrl: string = API_BASE_URL): string {
  return `${apiBaseUrl.replace(/\/api\/?$/, "").replace(/\/$/, "")}${path}`;
}

/** Current generated images need a new src after regeneration, including in desktop file pages. */
export function versionedAssetUrl(path: string, version?: string | number, apiBaseUrl: string = API_BASE_URL): string {
  const resolved = path.startsWith("/api/") ? assetUrl(path, apiBaseUrl) : path;
  const [base, hash] = resolved.split("#", 2);
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}v=${encodeURIComponent(String(version ?? "current"))}${hash === undefined ? "" : `#${hash}`}`;
}

const DEFAULT_API_TIMEOUT_MS = 10 * 60 * 1000;

function parseApiTimeoutMs(rawValue: string | number | undefined): number {
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < 1000) {
    return DEFAULT_API_TIMEOUT_MS;
  }
  return Math.floor(parsed);
}

export const API_TIMEOUT_MS = parseApiTimeoutMs(runtimeConfig.apiTimeoutMs ?? viteEnv.VITE_API_TIMEOUT_MS);

/** Stays 15 seconds above the 10 minute world-generation setting so the page does not abort first. */
export const WORLD_GENERATION_CLIENT_TIMEOUT_MS = 10 * 60 * 1000 + 15_000;
