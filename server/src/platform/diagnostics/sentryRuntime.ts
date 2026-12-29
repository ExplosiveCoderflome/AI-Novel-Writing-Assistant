import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/node";
import {
  COMMON_EXCLUDED_SENTRY_INTEGRATIONS,
  DIAGNOSTICS_FEEDBACK_LIMITS,
  classifyDiagnosticError,
  classifyDiagnosticOutcome,
  createSanitizedModelFailureError,
  formatDiagnosticsCompactSummary,
  redactSensitiveText,
  sanitizeDiagnosticRecord,
  sanitizeDiagnosticToken,
  sanitizeFeedbackContact,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeUserFeedbackText,
  type BugFeedbackSubmitInput,
  type BugFeedbackSubmitResult,
  type DiagnosticRequestRecord,
  type DiagnosticsStatusSnapshot,
  type OneShotDiagnosticSendInput,
  type OneShotDiagnosticSendResult,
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
  cancelled?: boolean;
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

type DeliveryOutcome = "pending" | "delivered" | "failed";

interface EventDeliveryTracker {
  begin: (eventId: string) => void;
  recordEnvelopeResult: (envelope: unknown, delivered: boolean) => void;
  waitForOutcome: (eventId: string, timeoutMs: number) => Promise<boolean>;
  finish: (eventId: string) => void;
}

interface PendingDelivery {
  outcome: DeliveryOutcome;
  resolve: ((delivered: boolean) => void) | null;
  promise: Promise<boolean>;
}

function extractEnvelopeEventIds(envelope: unknown): string[] {
  if (!Array.isArray(envelope)) {
    return [];
  }
  const ids = new Set<string>();
  const header = envelope[0];
  if (header && typeof header === "object" && "event_id" in header && typeof header.event_id === "string") {
    const normalized = header.event_id.trim().toLowerCase();
    if (normalized) {
      ids.add(normalized);
    }
  }
  const items = envelope[1];
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!Array.isArray(item)) {
        continue;
      }
      const payload = item[1];
      if (payload && typeof payload === "object" && "event_id" in payload && typeof payload.event_id === "string") {
        const normalized = payload.event_id.trim().toLowerCase();
        if (normalized) {
          ids.add(normalized);
        }
      }
    }
  }
  return [...ids];
}

function createEventDeliveryTracker(): EventDeliveryTracker {
  const outcomes = new Map<string, PendingDelivery>();
  return {
    begin(eventId: string) {
      let resolveFn: ((delivered: boolean) => void) | null = null;
      const promise = new Promise<boolean>((resolve) => {
        resolveFn = resolve;
      });
      outcomes.set(eventId.toLowerCase(), {
        outcome: "pending",
        resolve: resolveFn,
        promise,
      });
    },
    recordEnvelopeResult(envelope: unknown, delivered: boolean) {
      const eventIds = extractEnvelopeEventIds(envelope);
      for (const id of eventIds) {
        const entry = outcomes.get(id);
        if (!entry || entry.outcome !== "pending") {
          continue;
        }
        entry.outcome = delivered ? "delivered" : "failed";
        const resolve = entry.resolve;
        entry.resolve = null;
        resolve?.(delivered);
      }
    },
    waitForOutcome(eventId: string, timeoutMs: number): Promise<boolean> {
      const entry = outcomes.get(eventId.toLowerCase());
      if (!entry) {
        return Promise.resolve(false);
      }
      if (entry.outcome !== "pending") {
        return Promise.resolve(entry.outcome === "delivered");
      }
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          resolve(false);
        }, timeoutMs);
        timer.unref?.();
        void entry.promise.then((delivered) => {
          clearTimeout(timer);
          resolve(delivered);
        });
      });
    },
    finish(eventId: string) {
      const key = eventId.toLowerCase();
      const entry = outcomes.get(key);
      if (entry?.resolve) {
        entry.resolve(false);
        entry.resolve = null;
      }
      outcomes.delete(key);
    },
  };
}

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
  private clientDeliveryTracker: EventDeliveryTracker | null = null;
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

  private wrapTransportWithDeliveryTracker(
    tracker: EventDeliveryTracker,
  ): (options: Parameters<typeof Sentry.makeNodeTransport>[0]) => SentryTransport {
    const baseFactory = this.transportFactory
      ? (transportOpts: unknown) => this.transportFactory!(transportOpts)
      : Sentry.makeNodeTransport;
    return (transportOpts) => {
      const inner = baseFactory(transportOpts);
      return {
        send: async (envelope) => {
          try {
            const response = await inner.send(envelope);
            const delivered = Boolean(
              response
              && typeof response.statusCode === "number"
              && response.statusCode >= 200
              && response.statusCode < 300,
            );
            tracker.recordEnvelopeResult(envelope, delivered);
            return response;
          } catch (error) {
            tracker.recordEnvelopeResult(envelope, false);
            throw error;
          }
        },
        flush: (timeout) => inner.flush(timeout),
      };
    };
  }

  private createEphemeralClient(config: DiagnosticsConfig): {
    client: Sentry.NodeClient;
    scope: Sentry.Scope;
    deliveryTracker: EventDeliveryTracker;
  } {
    const deliveryTracker = createEventDeliveryTracker();
    const client = new Sentry.NodeClient({
      dsn: config.sentryDsn,
      release: config.release,
      environment: config.environment,
      tracesSampleRate: 0,
      dataCollection: ZERO_PII_DATA_COLLECTION,
      includeServerName: false,
      maxBreadcrumbs: 0,
      transport: this.wrapTransportWithDeliveryTracker(deliveryTracker),
      beforeSend: (event) => sanitizeSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event,
      stackParser: Sentry.defaultStackParser,
      integrations: [],
    });
    // @sentry/node captureFeedback bypasses beforeSend, so sanitize via event processor.
    client.addEventProcessor((event) => {
      if (event.type === "feedback") {
        return sanitizeSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
      }
      return event;
    });
    const scope = new Sentry.Scope();
    scope.setClient(client);
    scope.setTag("runtime", config.runtime);
    scope.setTag("platform", config.platform);
    scope.setTag("app_component", config.runtime === "desktop" ? "desktop-server" : config.runtime);
    client.init();
    return { client, scope, deliveryTracker };
  }

  private activateClient(config: DiagnosticsConfig): void {
    if (this.client && this.activeConfig?.sentryDsn === config.sentryDsn && this.activeConfig?.release === config.release) {
      return;
    }
    void this.deactivateClient();
    const filteredIntegrations: SentryIntegration[] = Sentry.getDefaultIntegrations({})
      .filter((integration) => !EXCLUDED_INTEGRATIONS.has(integration.name));
    const deliveryTracker = createEventDeliveryTracker();

    const clientOptions: SentryNodeClientOptions = {
      dsn: config.sentryDsn,
      release: config.release,
      environment: config.environment,
      tracesSampleRate: config.tracesSampleRate,
      traceLifecycle: "static",
      dataCollection: ZERO_PII_DATA_COLLECTION,
      includeServerName: false,
      maxBreadcrumbs: 30,
      transport: this.wrapTransportWithDeliveryTracker(deliveryTracker),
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
    client.addEventProcessor((event) => {
      if (event.type === "feedback") {
        if (!this.client) {
          return null;
        }
        return sanitizeSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
      }
      return event;
    });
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
    this.clientDeliveryTracker = deliveryTracker;
    this.scope = scope;
    this.activeConfig = config;
  }

  private async deactivateClient(): Promise<void> {
    const previous = this.client;
    this.client = null;
    this.clientDeliveryTracker = null;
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
      ...(config.buildChannel ? { buildChannel: config.buildChannel } : {}),
      ...(config.buildSha ? { buildSha: config.buildSha } : {}),
      ...(config.displayVersion ? { displayVersion: config.displayVersion } : {}),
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
    const classification = input.cancelled && input.error == null && input.status !== "partial"
      ? { category: "local_exception" as const, httpStatus: null, errorCode: "stream_cancelled" }
      : classifyDiagnosticOutcome(input.status, input.error);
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
            } else if (classification.category === "network_timeout") {
              capturedSpan.setStatus({ code: 2, message: "deadline_exceeded" });
            } else if (outcome.cancelled) {
              capturedSpan.setStatus({ code: 2, message: "cancelled" });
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

  async sendOneShotDiagnostic(input: OneShotDiagnosticSendInput = {}): Promise<OneShotDiagnosticSendResult> {
    const config = this.resolveConfigFn();
    const telemetryEnabled = this.getEffectiveTelemetryEnabled(config);
    if (!config.sentryDsn) {
      return {
        sent: false,
        reason: "sentry_not_configured",
        eventId: null,
        release: config.release,
        environment: config.environment,
        telemetryEnabled,
      };
    }

    const recent = this.store.listRecent(20);
    const summary = this.store.getSummary();
    const latestFailure = recent.find((item) => item.category !== "success") ?? recent[0] ?? null;

    const provider = sanitizeDiagnosticToken(input.provider ?? latestFailure?.provider, "unknown", 64);
    const model = sanitizeDiagnosticToken(input.model ?? latestFailure?.model, "unknown", 96);
    const category = input.category ?? latestFailure?.category ?? "local_exception";
    const httpStatus = typeof input.httpStatus === "number"
      && Number.isInteger(input.httpStatus)
      && input.httpStatus >= 100
      && input.httpStatus <= 599
      ? input.httpStatus
      : latestFailure?.httpStatus ?? null;
    const errorCode = input.errorCode
      ? sanitizeDiagnosticToken(input.errorCode, "unknown", 64)
      : latestFailure?.errorCode ?? null;
    const requestProtocol = input.requestProtocol
      ? sanitizeDiagnosticToken(input.requestProtocol, "unknown", 48)
      : latestFailure?.requestProtocol ?? null;
    const operation = sanitizeDiagnosticToken(input.operation ?? latestFailure?.operation ?? "manual_one_shot", "manual_one_shot", 64);
    const source = sanitizeDiagnosticToken(input.source ?? "error_guidance", "error_guidance", 64);
    const durationMs = latestFailure ? Math.max(0, Math.round(latestFailure.durationMs)) : 0;

    const record: DiagnosticRequestRecord = sanitizeDiagnosticRecord({
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      provider,
      model,
      durationMs,
      category,
      httpStatus,
      errorCode,
      requestProtocol,
      operation,
      release: config.release,
      platform: config.platform,
      runtime: config.runtime,
    });

    const useActiveClient = Boolean(this.isActive() && this.client && this.scope && this.clientDeliveryTracker);
    const ephemeral = useActiveClient ? null : this.createEphemeralClient(config);
    const targetClient = useActiveClient ? this.client! : ephemeral!.client;
    const deliveryTracker = useActiveClient ? this.clientDeliveryTracker! : ephemeral!.deliveryTracker;
    const targetScope = (useActiveClient ? this.scope! : ephemeral!.scope).clone();

    targetScope.setTag("one_shot_diagnostic", "true");
    targetScope.setTag("user_initiated", "true");
    targetScope.setTag("feedback_source", source);
    targetScope.setTag("provider", record.provider);
    targetScope.setTag("model", record.model);
    targetScope.setTag("category", record.category);
    targetScope.setTag("result_category", record.category);
    if (record.httpStatus !== null) {
      targetScope.setTag("http_status", String(record.httpStatus));
    }
    if (record.errorCode) {
      targetScope.setTag("error_code", record.errorCode);
    }
    if (record.requestProtocol) {
      targetScope.setTag("request_protocol", record.requestProtocol);
    }
    if (record.operation) {
      targetScope.setTag("operation", record.operation);
    }
    targetScope.setExtras({
      oneShot: true,
      userInitiated: true,
      source,
      durationMs: record.durationMs,
      provider: record.provider,
      model: record.model,
      category: record.category,
      httpStatus: record.httpStatus,
      errorCode: record.errorCode,
      requestProtocol: record.requestProtocol,
      operation: record.operation,
      release: config.release,
      platform: config.platform,
      runtime: config.runtime,
      totalRequests: summary.totalRequests,
      recentFailureCount: summary.failureCount,
      triggeredAt: record.timestamp,
    });
    targetScope.setContext("diagnostics", {
      oneShot: true,
      userInitiated: true,
      source,
      durationMs: record.durationMs,
      provider: record.provider,
      model: record.model,
      category: record.category,
      httpStatus: record.httpStatus,
      errorCode: record.errorCode,
      requestProtocol: record.requestProtocol,
      operation: record.operation,
      release: config.release,
      platform: config.platform,
      runtime: config.runtime,
      totalRequests: summary.totalRequests,
      recentFailureCount: summary.failureCount,
    });

    const plannedEventId = randomUUID().replace(/-/g, "");
    deliveryTracker.begin(plannedEventId);
    try {
      const syntheticError = createSanitizedModelFailureError(record);
      const eventId = targetClient.captureException(syntheticError, { event_id: plannedEventId }, targetScope) ?? null;
      const delivered = Boolean(eventId && await deliveryTracker.waitForOutcome(plannedEventId, 3000));
      if (!delivered) {
        return {
          sent: false,
          reason: "send_failed",
          eventId: null,
          release: config.release,
          environment: config.environment,
          telemetryEnabled,
        };
      }
      return {
        sent: true,
        eventId,
        release: config.release,
        environment: config.environment,
        telemetryEnabled,
      };
    } catch {
      return {
        sent: false,
        reason: "send_failed",
        eventId: null,
        release: config.release,
        environment: config.environment,
        telemetryEnabled,
      };
    } finally {
      deliveryTracker.finish(plannedEventId);
      if (ephemeral) {
        try {
          await ephemeral.client.close(1000);
        } catch {
          // Ignore ephemeral teardown errors.
        }
      }
    }
  }

  async submitBugFeedback(input: BugFeedbackSubmitInput): Promise<BugFeedbackSubmitResult> {
    const config = this.resolveConfigFn();
    const includeSummary = input.includeDiagnosticsSummary !== false;
    if (!config.sentryDsn) {
      return {
        sent: false,
        reason: "sentry_not_configured",
        eventId: null,
        release: config.release,
        environment: config.environment,
        includedDiagnosticsSummary: includeSummary,
      };
    }

    const description = sanitizeUserFeedbackText(input.description, DIAGNOSTICS_FEEDBACK_LIMITS.maxDescriptionLength);
    const contact = sanitizeFeedbackContact(input.contact);
    const source = sanitizeDiagnosticToken(input.source ?? "in_app_bug_form", "in_app_bug_form", 64);
    const associatedEventId = typeof input.associatedEventId === "string"
      && /^[0-9a-f]{32}$/i.test(input.associatedEventId.trim())
      ? input.associatedEventId.trim().toLowerCase()
      : undefined;

    const summary = this.store.getSummary();
    const compactSummary = includeSummary
      ? formatDiagnosticsCompactSummary({
        meta: {
          generatedAt: new Date().toISOString(),
          release: config.release,
          version: config.version,
          ...(config.buildChannel ? { buildChannel: config.buildChannel } : {}),
          ...(config.buildSha ? { buildSha: config.buildSha } : {}),
          ...(config.displayVersion ? { displayVersion: config.displayVersion } : {}),
          runtime: config.runtime,
          platform: config.platform,
          osVersion: config.osVersion,
          telemetryEnabled: this.getEffectiveTelemetryEnabled(config),
          sentryConfigured: true,
        },
        records: this.store.listRecent(100),
      })
      : "";

    const composedMessage = compactSummary
      ? `${description}\n\n[Diagnostics Metadata]\n${compactSummary}`
      : description;

    const useActiveClient = Boolean(this.isActive() && this.client && this.scope && this.clientDeliveryTracker);
    const ephemeral = useActiveClient ? null : this.createEphemeralClient(config);
    const targetClient = useActiveClient ? this.client! : ephemeral!.client;
    const deliveryTracker = useActiveClient ? this.clientDeliveryTracker! : ephemeral!.deliveryTracker;
    const targetScope = (useActiveClient ? this.scope! : ephemeral!.scope).clone();

    targetScope.setTag("user_initiated", "true");
    targetScope.setTag("feedback_source", source);
    targetScope.setExtras({
      userInitiated: true,
      source,
      release: config.release,
      platform: config.platform,
      runtime: config.runtime,
      includedDiagnosticsSummary: includeSummary,
      ...(includeSummary ? {
        totalRequests: summary.totalRequests,
        recentFailureCount: summary.failureCount,
        diagnosticsSummary: compactSummary,
      } : {}),
      triggeredAt: new Date().toISOString(),
    });
    if (includeSummary) {
      targetScope.setContext("diagnostics", {
        release: config.release,
        platform: config.platform,
        runtime: config.runtime,
        totalRequests: summary.totalRequests,
        recentFailureCount: summary.failureCount,
        diagnosticsSummary: compactSummary,
      });
    }

    const plannedEventId = randomUUID().replace(/-/g, "");
    deliveryTracker.begin(plannedEventId);
    try {
      const eventId = Sentry.captureFeedback(
        {
          message: composedMessage,
          ...(contact.email ? { email: contact.email } : {}),
          ...(contact.name ? { name: contact.name } : {}),
          source,
          ...(associatedEventId ? { associatedEventId } : {}),
        },
        { event_id: plannedEventId },
        targetScope,
      ) ?? null;
      const delivered = Boolean(eventId && await deliveryTracker.waitForOutcome(plannedEventId, 3000));
      if (!delivered) {
        return {
          sent: false,
          reason: "send_failed",
          eventId: null,
          release: config.release,
          environment: config.environment,
          includedDiagnosticsSummary: includeSummary,
        };
      }
      return {
        sent: true,
        eventId,
        release: config.release,
        environment: config.environment,
        includedDiagnosticsSummary: includeSummary,
      };
    } catch {
      return {
        sent: false,
        reason: "send_failed",
        eventId: null,
        release: config.release,
        environment: config.environment,
        includedDiagnosticsSummary: includeSummary,
      };
    } finally {
      deliveryTracker.finish(plannedEventId);
      if (ephemeral) {
        try {
          await ephemeral.client.close(1000);
        } catch {
          // Ignore ephemeral teardown errors.
        }
      }
    }
  }

  exportIssueReport(): string {
    const config = this.resolveConfigFn();
    return this.store.exportMarkdown({
      generatedAt: new Date().toISOString(),
      release: config.release,
      version: config.version,
      ...(config.buildChannel ? { buildChannel: config.buildChannel } : {}),
      ...(config.buildSha ? { buildSha: config.buildSha } : {}),
      ...(config.displayVersion ? { displayVersion: config.displayVersion } : {}),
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
