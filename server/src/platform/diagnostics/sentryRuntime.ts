import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/node";
import {
  COMMON_EXCLUDED_SENTRY_INTEGRATIONS,
  classifyDiagnosticError,
  classifyDiagnosticOutcome,
  createSanitizedModelFailureError,
  redactSensitiveText,
  sanitizeDiagnosticRecord,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  type DiagnosticRequestRecord,
  type DiagnosticsStatusSnapshot,
} from "@ai-novel/shared/diagnostics";
import {
  readDesktopTelemetryPreference,
  resolveDiagnosticsConfig,
  writeDesktopTelemetryPreference,
  type DiagnosticsConfig,
} from "../../config/diagnostics";
import { LocalDiagnosticStore, localDiagnosticStore } from "./localDiagnosticStore";

const EXCLUDED_INTEGRATIONS = new Set([
  ...COMMON_EXCLUDED_SENTRY_INTEGRATIONS,
  "Express",
  "Fastify",
  "Hapi",
  "Hono",
  "Koa",
  "Nitro",
  "McpServer",
  "ORPC",
  "AwsLambdaWeb",
]);

export interface LlmOutcomeInput {
  provider?: string | null;
  model?: string | null;
  durationMs: number;
  status: string;
  error?: unknown;
  requestProtocol?: string | null;
  operation?: string | null;
  secrets?: readonly string[];
}

export interface LlmTraceMeta {
  provider?: string | null;
  model?: string | null;
  requestProtocol?: string | null;
  operation?: string | null;
}

export interface LlmSpanCompletionInput {
  status: string;
  durationMs?: number;
  error?: unknown;
  cancelled?: boolean;
}

export interface ManualLlmSpanHandle {
  finish: (outcome: LlmSpanCompletionInput) => void;
  isFinished: () => boolean;
}

export interface ServerExceptionContext {
  route?: string;
  method?: string;
  statusCode?: number;
  secrets?: readonly string[];
}

type SentryNodeClientOptions = ConstructorParameters<typeof Sentry.NodeClient>[0];
type SentryTransport = NonNullable<ReturnType<typeof Sentry.makeNodeTransport>>;
type SentryIntegration = ReturnType<typeof Sentry.getDefaultIntegrations>[number];

const ZERO_PII_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [] as [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
};

export interface ServerSentryRuntimeOptions {
  store?: LocalDiagnosticStore;
  resolveConfig?: () => DiagnosticsConfig;
  readTelemetryPreference?: () => { enabled: boolean };
  writeTelemetryPreference?: (enabled: boolean) => { enabled: boolean };
  transportFactory?: (options: unknown) => SentryTransport;
  useGlobalClient?: boolean;
}

export class ServerSentryRuntime {
  private readonly store: LocalDiagnosticStore;
  private readonly resolveConfigFn: () => DiagnosticsConfig;
  private readonly readPreferenceFn: () => { enabled: boolean };
  private readonly writePreferenceFn: (enabled: boolean) => { enabled: boolean };
  private readonly transportFactory: ((options: unknown) => SentryTransport) | undefined;
  private readonly useGlobalClient: boolean;

  private client: Sentry.NodeClient | null = null;
  private scope: Sentry.Scope | null = null;
  private activeConfig: DiagnosticsConfig | null = null;
  private telemetryEnabledOverride: boolean | null = null;
  private initialized = false;

  constructor(options: ServerSentryRuntimeOptions = {}) {
    this.store = options.store ?? localDiagnosticStore;
    this.resolveConfigFn = options.resolveConfig ?? resolveDiagnosticsConfig;
    this.readPreferenceFn = options.readTelemetryPreference ?? (() => readDesktopTelemetryPreference());
    this.writePreferenceFn = options.writeTelemetryPreference ?? ((enabled) => writeDesktopTelemetryPreference(enabled));
    this.transportFactory = options.transportFactory;
    this.useGlobalClient = options.useGlobalClient ?? true;
  }

  private getEffectiveTelemetryEnabled(config: DiagnosticsConfig): boolean {
    if (config.runtime !== "desktop") {
      return Boolean(config.sentryDsn);
    }
    if (this.telemetryEnabledOverride !== null) {
      return this.telemetryEnabledOverride;
    }
    return this.readPreferenceFn().enabled;
  }

  private shouldActivate(config: DiagnosticsConfig): boolean {
    if (!config.sentryDsn) {
      return false;
    }
    if (config.runtime === "desktop") {
      return this.getEffectiveTelemetryEnabled(config);
    }
    return true;
  }

  private activateClient(config: DiagnosticsConfig): void {
    if (this.client && this.activeConfig?.sentryDsn === config.sentryDsn && this.activeConfig?.release === config.release) {
      return;
    }
    void this.deactivateClient();
    const filteredIntegrations: SentryIntegration[] = Sentry.getDefaultIntegrations({})
      .filter((integration) => !EXCLUDED_INTEGRATIONS.has(integration.name));

    const clientOptions: SentryNodeClientOptions = {
      dsn: config.sentryDsn,
      release: config.release,
      environment: config.environment,
      tracesSampleRate: config.tracesSampleRate,
      traceLifecycle: "static",
      dataCollection: ZERO_PII_DATA_COLLECTION,
      includeServerName: false,
      maxBreadcrumbs: 30,
      transport: this.transportFactory
        ? (transportOpts) => this.transportFactory!(transportOpts)
        : Sentry.makeNodeTransport,
      beforeSend: (event) => {
        if (!this.client) {
          return null;
        }
        return sanitizeSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
      },
      beforeSendTransaction: (event) => {
        if (!this.client) {
          return null;
        }
        return sanitizeSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
      },
      beforeBreadcrumb: (breadcrumb) => {
        return sanitizeSentryBreadcrumb(breadcrumb as unknown as Record<string, unknown>) as unknown as typeof breadcrumb | null;
      },
      stackParser: Sentry.defaultStackParser,
      integrations: filteredIntegrations,
    };

    const client = new Sentry.NodeClient(clientOptions);
    const scope = new Sentry.Scope();
    scope.setClient(client);
    scope.setTag("runtime", config.runtime);
    scope.setTag("platform", config.platform);
    scope.setTag("app_component", config.runtime === "desktop" ? "desktop-server" : config.runtime);
    client.init();
    if (this.useGlobalClient) {
      Sentry.setCurrentClient(client);
    }
    this.client = client;
    this.scope = scope;
    this.activeConfig = config;
  }

  private async deactivateClient(): Promise<void> {
    const previous = this.client;
    this.client = null;
    this.scope = null;
    this.activeConfig = null;
    if (previous) {
      try {
        await previous.close(2000);
      } catch {
        // Ignore teardown errors when disabling diagnostics.
      }
    }
  }

  initialize(): DiagnosticsStatusSnapshot {
    this.initialized = true;
    const config = this.resolveConfigFn();
    if (this.shouldActivate(config)) {
      this.activateClient(config);
    }
    return this.getStatusSnapshot();
  }

  isActive(): boolean {
    return Boolean(this.client && this.scope && this.activeConfig);
  }

  getStatusSnapshot(): DiagnosticsStatusSnapshot {
    const config = this.resolveConfigFn();
    const telemetryEnabled = this.getEffectiveTelemetryEnabled(config);
    return {
      runtime: config.runtime,
      release: config.release,
      version: config.version,
      platform: config.platform,
      sentryConfigured: Boolean(config.sentryDsn),
      telemetryEnabled,
      telemetryActive: this.isActive() && this.shouldActivate(config),
      canToggleTelemetry: config.runtime === "desktop",
      tracesSampleRate: config.tracesSampleRate,
      summary: this.store.getSummary(),
    };
  }

  async setDesktopTelemetryEnabled(enabled: boolean): Promise<DiagnosticsStatusSnapshot> {
    const config = this.resolveConfigFn();
    const persisted = this.writePreferenceFn(Boolean(enabled));
    this.telemetryEnabledOverride = persisted.enabled;
    if (config.runtime === "desktop") {
      if (persisted.enabled && config.sentryDsn) {
        this.activateClient(config);
      } else {
        await this.deactivateClient();
      }
    }
    return this.getStatusSnapshot();
  }

  recordLlmOutcome(input: LlmOutcomeInput): DiagnosticRequestRecord {
    const config = this.activeConfig ?? this.resolveConfigFn();
    const classification = classifyDiagnosticOutcome(input.status, input.error);
    const secrets = input.secrets ?? [];
    const record = this.store.record({
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      provider: input.provider ?? "unknown",
      model: input.model ?? "unknown",
      durationMs: input.durationMs,
      category: classification.category,
      httpStatus: classification.httpStatus,
      errorCode: classification.errorCode,
      requestProtocol: input.requestProtocol ?? null,
      operation: input.operation ?? "llm",
      release: config.release,
      platform: config.platform,
      runtime: config.runtime,
    }, secrets);

    if (!this.isActive() || !this.scope || !this.client) {
      return record;
    }

    try {
      this.scope.addBreadcrumb({
        type: "info",
        category: "llm.request",
        level: record.category === "success" ? "info" : "warning",
        message: `llm ${record.category} ${record.provider}/${record.model}`,
        data: {
          provider: record.provider,
          model: record.model,
          durationMs: record.durationMs,
          category: record.category,
          httpStatus: record.httpStatus,
          errorCode: record.errorCode,
          requestProtocol: record.requestProtocol,
          operation: record.operation,
        },
      });

      if (record.category !== "success") {
        const syntheticError = createSanitizedModelFailureError(record);
        const eventScope = this.scope.clone();
        eventScope.setTag("provider", record.provider);
        eventScope.setTag("model", record.model);
        eventScope.setTag("category", record.category);
        eventScope.setTag("result_category", record.category);
        if (record.httpStatus !== null) {
          eventScope.setTag("http_status", String(record.httpStatus));
        }
        if (record.errorCode) {
          eventScope.setTag("error_code", record.errorCode);
        }
        if (record.requestProtocol) {
          eventScope.setTag("request_protocol", record.requestProtocol);
        }
        if (record.operation) {
          eventScope.setTag("operation", record.operation);
        }
        eventScope.setExtras({
          durationMs: record.durationMs,
          provider: record.provider,
          model: record.model,
          category: record.category,
          httpStatus: record.httpStatus,
          errorCode: record.errorCode,
          requestProtocol: record.requestProtocol,
          operation: record.operation,
          release: record.release,
          platform: record.platform,
          runtime: record.runtime,
        });
        eventScope.setContext("diagnostics", {
          provider: record.provider,
          model: record.model,
          durationMs: record.durationMs,
          category: record.category,
          httpStatus: record.httpStatus,
          errorCode: record.errorCode,
          requestProtocol: record.requestProtocol,
          operation: record.operation,
          release: record.release,
          platform: record.platform,
          runtime: record.runtime,
        });
        this.client.captureException(syntheticError, { event_id: record.id.replace(/-/g, "") }, eventScope);
      }
    } catch {
      // Telemetry failures must never affect the user request lifecycle.
    }

    return record;
  }

  async traceLlmOperation<T>(meta: LlmTraceMeta, fn: () => Promise<T>): Promise<T> {
    if (!this.isActive() || !this.activeConfig || !this.client || !this.scope) {
      return fn();
    }
    const config = this.activeConfig;
    const scope = this.scope.clone();
    const provider = redactSensitiveText(meta.provider ?? "unknown", [], 64) || "unknown";
    const model = redactSensitiveText(meta.model ?? "unknown", [], 96) || "unknown";
    const operation = redactSensitiveText(meta.operation ?? "llm.request", [], 64) || "llm.request";
    const protocol = meta.requestProtocol ? redactSensitiveText(meta.requestProtocol, [], 48) : "unknown";

    return Sentry.withScope(scope, () => Sentry.startSpan(
      {
        name: `llm.${operation}`,
        op: "llm.request",
        forceTransaction: true,
        attributes: {
          provider,
          model,
          requestProtocol: protocol,
          operation,
          runtime: config.runtime,
          platform: config.platform,
        },
      },
      fn,
    ));
  }

  startManualLlmSpan(meta: LlmTraceMeta): ManualLlmSpanHandle {
    const startedAtMs = Date.now();
    let finished = false;
    if (!this.isActive() || !this.activeConfig || !this.client || !this.scope) {
      return {
        finish: () => {
          finished = true;
        },
        isFinished: () => finished,
      };
    }

    const config = this.activeConfig;
    const scope = this.scope.clone();
    const provider = redactSensitiveText(meta.provider ?? "unknown", [], 64) || "unknown";
    const model = redactSensitiveText(meta.model ?? "unknown", [], 96) || "unknown";
    const operation = redactSensitiveText(meta.operation ?? "llm.stream", [], 64) || "llm.stream";
    const protocol = meta.requestProtocol ? redactSensitiveText(meta.requestProtocol, [], 48) : "unknown";

    let capturedSpan: ReturnType<typeof Sentry.getActiveSpan> | undefined;
    let endSpan: (() => void) | undefined;
    try {
      Sentry.withScope(scope, () => {
        Sentry.startSpanManual(
          {
            name: `llm.${operation}`,
            op: "llm.request",
            forceTransaction: true,
            attributes: {
              provider,
              model,
              requestProtocol: protocol,
              operation,
              runtime: config.runtime,
              platform: config.platform,
            },
          },
          (span, end) => {
            capturedSpan = span;
            endSpan = end;
          },
        );
      });
    } catch {
      return {
        finish: () => {
          finished = true;
        },
        isFinished: () => finished,
      };
    }

    return {
      finish: (outcome: LlmSpanCompletionInput) => {
        if (finished) {
          return;
        }
        finished = true;
        try {
          if (capturedSpan) {
            const durationMs = outcome.durationMs !== undefined && Number.isFinite(outcome.durationMs)
              ? Math.max(0, Math.round(outcome.durationMs))
              : Math.max(0, Date.now() - startedAtMs);
            const classification = outcome.cancelled && outcome.error == null && outcome.status !== "partial"
              ? { category: "local_exception" as const, httpStatus: null, errorCode: "stream_cancelled" }
              : classifyDiagnosticOutcome(outcome.status, outcome.error);
            capturedSpan.setAttribute("durationMs", durationMs);
            capturedSpan.setAttribute("category", classification.category);
            if (classification.httpStatus !== null) {
              capturedSpan.setAttribute("httpStatus", classification.httpStatus);
            }
            if (classification.errorCode) {
              capturedSpan.setAttribute("errorCode", classification.errorCode);
            }
            if (classification.category === "success") {
              capturedSpan.setStatus({ code: 1 });
            } else if (outcome.cancelled && outcome.error == null) {
              capturedSpan.setStatus({ code: 2, message: "cancelled" });
            } else if (classification.category === "network_timeout") {
              capturedSpan.setStatus({ code: 2, message: "deadline_exceeded" });
            } else if (classification.httpStatus !== null) {
              Sentry.setHttpStatus(capturedSpan, classification.httpStatus);
            } else {
              capturedSpan.setStatus({ code: 2, message: "internal_error" });
            }
          }
        } catch {
          // Telemetry errors must never interfere with stream finalization.
        } finally {
          try {
            endSpan?.();
          } catch {
            // Ignore span end failures.
          }
        }
      },
      isFinished: () => finished,
    };
  }

  captureServerException(error: unknown, context: ServerExceptionContext = {}): string | null {
    if (!this.isActive() || !this.scope || !this.client) {
      return null;
    }
    const config = this.activeConfig!;
    const secrets = context.secrets ?? [];
    const classification = classifyDiagnosticError(error);
    const safeRoute = context.route ? redactSensitiveText(context.route, secrets, 120) : undefined;
    const safeMethod = context.method ? redactSensitiveText(context.method, secrets, 16) : undefined;
    const rawName = error instanceof Error ? error.name : "Error";
    const safeName = redactSensitiveText(rawName, secrets, 80) || "Error";
    const safeCode = classification.errorCode ?? "unknown";
    const safeStatus = context.statusCode ?? classification.httpStatus ?? "unknown";
    const sanitizedError = new Error(
      `Server exception (${safeName}: category=${classification.category}, code=${safeCode}, status=${safeStatus})`,
    );
    sanitizedError.name = safeName;
    if (error instanceof Error && error.stack) {
      sanitizedError.stack = error.stack;
    }

    try {
      const eventScope = this.scope.clone();
      eventScope.setTag("category", classification.category);
      eventScope.setTag("result_category", classification.category);
      if (classification.errorCode) {
        eventScope.setTag("error_code", classification.errorCode);
      }
      if (classification.httpStatus !== null) {
        eventScope.setTag("http_status", String(classification.httpStatus));
      }
      eventScope.setExtras({
        category: classification.category,
        httpStatus: classification.httpStatus,
        errorCode: classification.errorCode,
        release: config.release,
        platform: config.platform,
        runtime: config.runtime,
        ...(safeRoute ? { route: safeRoute } : {}),
        ...(safeMethod ? { method: safeMethod } : {}),
        ...(typeof context.statusCode === "number" ? { statusCode: context.statusCode } : {}),
      });
      return this.client.captureException(sanitizedError, undefined, eventScope) ?? null;
    } catch {
      return null;
    }
  }

  async sendTestEvent(source = "manual-verification"): Promise<{ eventId: string | null; release: string; environment: string } | null> {
    if (!this.initialized) {
      this.initialize();
    }
    if (!this.isActive() || !this.scope || !this.client || !this.activeConfig) {
      return null;
    }
    const config = this.activeConfig;
    const eventScope = this.scope.clone();
    eventScope.setTag("diagnostics_test", "true");
    eventScope.setTag("category", "local_exception");
    eventScope.setTag("operation", redactSensitiveText(source, [], 64) || "manual-verification");
    eventScope.setExtras({
      testEvent: true,
      triggeredAt: new Date().toISOString(),
      release: config.release,
      platform: config.platform,
      runtime: config.runtime,
    });
    const eventId = this.client.captureMessage(
      `Sentry diagnostics verification event (${config.runtime})`,
      "info",
      undefined,
      eventScope,
    ) ?? null;
    await this.flush(3000);
    return {
      eventId,
      release: config.release,
      environment: config.environment,
    };
  }

  exportIssueReport(): string {
    const config = this.resolveConfigFn();
    return this.store.exportMarkdown({
      generatedAt: new Date().toISOString(),
      release: config.release,
      version: config.version,
      runtime: config.runtime,
      platform: config.platform,
      osVersion: config.osVersion,
      telemetryEnabled: this.getEffectiveTelemetryEnabled(config),
      sentryConfigured: Boolean(config.sentryDsn),
    });
  }

  listRecent(limit = 100): DiagnosticRequestRecord[] {
    return this.store.listRecent(limit).map((item) => sanitizeDiagnosticRecord(item));
  }

  async flush(timeoutMs = 2000): Promise<boolean> {
    if (!this.client) {
      return true;
    }
    try {
      return await this.client.flush(timeoutMs);
    } catch {
      return false;
    }
  }

  async shutdown(): Promise<void> {
    await this.deactivateClient();
    this.initialized = false;
  }
}

export const serverDiagnosticsRuntime = new ServerSentryRuntime();
