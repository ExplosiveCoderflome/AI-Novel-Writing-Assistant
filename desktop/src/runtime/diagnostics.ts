import fs from "node:fs";
import path from "node:path";
import {
  COMMON_EXCLUDED_SENTRY_INTEGRATIONS,
  classifyDiagnosticError,
  formatDiagnosticsRelease,
  normalizeBuildChannel,
  normalizeBuildSha,
  redactSensitiveText,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
} from "@ai-novel/shared/diagnostics";
import { resolveDesktopAppDataDir, resolveDesktopResourcesDir, resolveDesktopUpdateChannel } from "./paths";
import { readDesktopDiagnosticsPreference, writeDesktopDiagnosticsPreference } from "./preferences/diagnostics";

const EXCLUDED_ELECTRON_INTEGRATIONS = new Set([
  ...COMMON_EXCLUDED_SENTRY_INTEGRATIONS,
  "PreloadInjection",
  "Screenshots",
  "RendererProfiling",
  "RendererEventLoopBlock",
  "ElectronBreadcrumbs",
  "ElectronNet",
  "NetBreadcrumbs",
  "AdditionalContext",
  "MainProcessSession",
  "BrowserWindowSession",
  "SentryMinidump",
]);

/**
 * @sentry/electron@8.6.0 defaults `ipcMode` to `IPCMode.Both` (3), which:
 * 1) calls `configureProtocol()` and throws when `app.isReady()` is already true (breaking post-ready opt-in), and
 * 2) calls `configureClassic()` and registers `ipcMain.handle('sentry-ipc.feedback')` (throwing on OFF->ON re-enable).
 * Because renderer Sentry SDK and `PreloadInjection` are intentionally disabled, disabling both renderer IPC bridges
 * (`ipcMode: 0`) keeps main-process diagnostics working cleanly before and after `app.whenReady()`.
 */
const ELECTRON_IPC_MODE_DISABLED = 0;

export interface DesktopDiagnosticsBuildConfig {
  sentryDsn: string;
  release: string;
  environment: string;
  buildChannel?: string;
  buildSha?: string;
}

export interface DesktopDiagnosticsSnapshot {
  enabled: boolean;
  sentryConfigured: boolean;
  active: boolean;
  release: string;
  platform: string;
}

export interface SentryElectronLike {
  init: (options: Record<string, unknown>) => void;
  getDefaultIntegrations: (options: Record<string, unknown>) => Array<{ name: string }>;
  captureException: (error: unknown, hint?: Record<string, unknown>) => string | undefined;
  getClient?: () => { close?: (timeout?: number) => Promise<boolean> } | undefined;
  flush?: (timeout?: number) => Promise<boolean>;
  close?: (timeout?: number) => Promise<boolean>;
}

export interface DesktopDiagnosticsControllerOptions {
  appVersion: string;
  resourcesDir?: string;
  appDataDir?: string;
  environment?: string;
  loadBuildConfig?: () => DesktopDiagnosticsBuildConfig;
  loadPreference?: () => { enabled: boolean };
  savePreference?: (enabled: boolean) => { enabled: boolean };
  loadSentrySdk?: () => SentryElectronLike;
  transport?: (options: Record<string, unknown>) => unknown;
}

export function readDesktopDiagnosticsBuildConfig(
  resourcesDir = resolveDesktopResourcesDir(),
  fallbackVersion = "0.0.0",
  fallbackEnvironment = resolveDesktopUpdateChannel(),
): DesktopDiagnosticsBuildConfig {
  let fileConfig: Partial<DesktopDiagnosticsBuildConfig> = {};
  try {
    const configPath = path.join(resourcesDir, "diagnostics-config.json");
    if (fs.existsSync(configPath)) {
      const parsed: unknown = JSON.parse(fs.readFileSync(configPath, "utf8"));
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        fileConfig = {
          ...(typeof record.sentryDsn === "string" ? { sentryDsn: record.sentryDsn.trim() } : {}),
          ...(typeof record.release === "string" ? { release: record.release.trim() } : {}),
          ...(typeof record.environment === "string" ? { environment: record.environment.trim() } : {}),
          ...(typeof record.buildChannel === "string" ? { buildChannel: record.buildChannel.trim() } : {}),
          ...(typeof record.buildSha === "string" ? { buildSha: record.buildSha.trim() } : {}),
        };
      }
    }
  } catch {
    // Missing or unreadable diagnostics config disables Sentry safely.
  }

  const envDsn = process.env.AI_NOVEL_DESKTOP_SENTRY_DSN?.trim()
    || process.env.SENTRY_DESKTOP_DSN?.trim()
    || "";
  const sentryDsn = envDsn || fileConfig.sentryDsn || "";
  const environment = process.env.SENTRY_ENVIRONMENT?.trim() || fileConfig.environment || fallbackEnvironment;
  const buildChannel = normalizeBuildChannel(
    process.env.AI_NOVEL_BUILD_CHANNEL
    || process.env.AI_NOVEL_RELEASE_CHANNEL
    || process.env.AI_NOVEL_UPDATE_CHANNEL
    || fileConfig.buildChannel
    || fileConfig.environment
    || fallbackEnvironment,
  );
  const buildSha = normalizeBuildSha(
    process.env.AI_NOVEL_BUILD_SHA
    || process.env.GITHUB_SHA
    || fileConfig.buildSha,
  );
  const release = process.env.SENTRY_RELEASE?.trim()
    || fileConfig.release
    || formatDiagnosticsRelease("desktop", fallbackVersion, {
      channel: buildChannel,
      sha: buildSha,
    });

  return { sentryDsn, release, environment, buildChannel, buildSha };
}

function defaultLoadSentrySdk(): SentryElectronLike {
  return require("@sentry/electron/main") as SentryElectronLike;
}

export function createDesktopDiagnosticsController(options: DesktopDiagnosticsControllerOptions) {
  const loadBuildConfig = options.loadBuildConfig ?? (() => readDesktopDiagnosticsBuildConfig(
    options.resourcesDir ?? resolveDesktopResourcesDir(),
    options.appVersion,
    options.environment ?? resolveDesktopUpdateChannel(),
  ));
  const loadPreference = options.loadPreference ?? (() => readDesktopDiagnosticsPreference(
    options.appDataDir ?? resolveDesktopAppDataDir(),
  ));
  const savePreference = options.savePreference ?? ((enabled: boolean) => writeDesktopDiagnosticsPreference(
    { enabled },
    options.appDataDir ?? resolveDesktopAppDataDir(),
  ));
  const loadSentrySdk = options.loadSentrySdk ?? defaultLoadSentrySdk;

  let active = false;
  let sdk: SentryElectronLike | null = null;
  let initializedOnce = false;
  let pendingCleanup: Promise<void> | null = null;
  let enabled = loadPreference().enabled === true;

  function scheduleClientCleanup(current: SentryElectronLike | null): Promise<void> | null {
    if (!current) {
      return null;
    }
    const closeFn = typeof current.close === "function"
      ? () => current.close!(1500)
      : (() => {
        const client = current.getClient?.();
        return typeof client?.close === "function" ? () => client.close!(1500) : null;
      })();
    if (!closeFn) {
      return null;
    }
    const promise = Promise.resolve()
      .then(() => closeFn())
      .then(
        () => undefined,
        () => undefined,
      );
    pendingCleanup = promise;
    return promise;
  }

  function activateIfAllowed(): void {
    const config = loadBuildConfig();
    if (!enabled || !config.sentryDsn) {
      active = false;
      return;
    }
    if (active && initializedOnce && sdk) {
      return;
    }
    let sentry: SentryElectronLike | null = sdk;
    try {
      sentry = sdk ?? loadSentrySdk();
      sdk = sentry;
      const defaultIntegrations = sentry
        .getDefaultIntegrations({ dsn: config.sentryDsn })
        .filter((integration) => !EXCLUDED_ELECTRON_INTEGRATIONS.has(integration.name));

      sentry.init({
        dsn: config.sentryDsn,
        release: config.release,
        environment: config.environment,
        ipcMode: ELECTRON_IPC_MODE_DISABLED,
        initialScope: {
          tags: {
            app_component: "desktop-main",
            runtime: "desktop",
            platform: `${process.platform}-${process.arch}`,
          },
        },
        ...(options.transport ? { transport: options.transport } : {}),
        dataCollection: {
          userInfo: false,
          cookies: false,
          httpHeaders: false,
          httpBodies: [],
          urlQueryParams: false,
          graphQL: { document: false, variables: false },
          genAI: { inputs: false, outputs: false },
          mcp: { inputs: false, outputs: false },
          databaseQueryData: false,
          queues: false,
          stackFrameVariables: false,
          frameContextLines: 0,
        },
        includeServerName: false,
        tracesSampleRate: 0.05,
        traceLifecycle: "static",
        maxBreadcrumbs: 30,
        defaultIntegrations,
        integrations: [],
        beforeSend: (event: Record<string, unknown>) => {
          if (!enabled || !active) {
            return null;
          }
          return sanitizeSentryEvent(event);
        },
        beforeSendTransaction: (event: Record<string, unknown>) => {
          if (!enabled || !active) {
            return null;
          }
          return sanitizeSentryEvent(event);
        },
        beforeBreadcrumb: (breadcrumb: Record<string, unknown>) => {
          if (!enabled || !active) {
            return null;
          }
          return sanitizeSentryBreadcrumb(breadcrumb);
        },
      });
      initializedOnce = true;
      active = true;
    } catch {
      active = false;
      initializedOnce = false;
      scheduleClientCleanup(sentry);
    }
  }

  async function flushPendingCleanup(): Promise<void> {
    if (pendingCleanup) {
      const cleanup = pendingCleanup;
      pendingCleanup = null;
      await cleanup;
    }
  }

  async function deactivate(): Promise<void> {
    await flushPendingCleanup();
    active = false;
    const current = sdk;
    if (current && (initializedOnce || Boolean(current.getClient?.()))) {
      const cleanup = scheduleClientCleanup(current);
      if (cleanup) {
        await cleanup;
      }
      pendingCleanup = null;
    }
    initializedOnce = false;
  }

  function getSnapshot(): DesktopDiagnosticsSnapshot {
    const config = loadBuildConfig();
    return {
      enabled,
      sentryConfigured: Boolean(config.sentryDsn),
      active: active && enabled && Boolean(config.sentryDsn),
      release: config.release,
      platform: `${process.platform}-${process.arch}`,
    };
  }

  return {
    initialize(): DesktopDiagnosticsSnapshot {
      // Strictly opt-in: never touch @sentry/electron or network when disabled.
      if (enabled) {
        activateIfAllowed();
      }
      return getSnapshot();
    },
    getSnapshot,
    async setEnabled(nextEnabled: boolean): Promise<DesktopDiagnosticsSnapshot> {
      await flushPendingCleanup();
      const persisted = savePreference(Boolean(nextEnabled));
      enabled = persisted.enabled;
      if (enabled) {
        activateIfAllowed();
        await flushPendingCleanup();
      } else {
        await deactivate();
      }
      return getSnapshot();
    },
    captureMainError(source: string, error: unknown): string | null {
      if (!enabled || !active || !sdk) {
        return null;
      }
      try {
        const classification = classifyDiagnosticError(error);
        const rawName = error instanceof Error ? error.name : "Error";
        const safeName = redactSensitiveText(rawName, [], 80) || "Error";
        const safeSource = redactSensitiveText(source, [], 64) || "desktop-main";
        const safeCode = classification.errorCode ?? "unknown";
        const sanitizedError = new Error(
          `Desktop main error (${safeName}: source=${safeSource}, category=${classification.category}, code=${safeCode})`,
        );
        sanitizedError.name = safeName;
        if (error instanceof Error && error.stack) {
          sanitizedError.stack = error.stack;
        }
        return sdk.captureException(sanitizedError, {
          tags: {
            app_component: "desktop-main",
            runtime: "desktop",
            platform: `${process.platform}-${process.arch}`,
            category: classification.category,
            result_category: classification.category,
            ...(classification.errorCode ? { error_code: classification.errorCode } : {}),
            operation: safeSource,
          },
        }) ?? null;
      } catch {
        return null;
      }
    },
    async shutdown(): Promise<void> {
      await deactivate();
    },
  };
}
