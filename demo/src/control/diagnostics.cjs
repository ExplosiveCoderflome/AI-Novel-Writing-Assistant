"use strict";

const { createRequire } = require("node:module");
const path = require("node:path");

const FALLBACK_COMMON_EXCLUDED_INTEGRATIONS = [
  "Console",
  "ContextLines",
  "LocalVariablesAsync",
  "LocalVariables",
  "RequestData",
  "Http",
  "NodeFetch",
  "ChildProcess",
  "WorkerThreads",
  "Modules",
  "ProcessSession",
  "ConversationId",
];

const FRAMEWORK_EXCLUDED_INTEGRATIONS = [
  "Express",
  "Fastify",
  "Hapi",
  "Hono",
  "Koa",
  "Nitro",
  "McpServer",
  "ORPC",
  "AwsLambdaWeb",
];

function buildExcludedIntegrations(diagnostics) {
  const common = Array.isArray(diagnostics?.COMMON_EXCLUDED_SENTRY_INTEGRATIONS)
    ? diagnostics.COMMON_EXCLUDED_SENTRY_INTEGRATIONS
    : FALLBACK_COMMON_EXCLUDED_INTEGRATIONS;
  return new Set([...common, ...FRAMEWORK_EXCLUDED_INTEGRATIONS]);
}

let state = null;

function resolveServerRequire(config) {
  const anchor = config?.serverEntry || path.resolve(__dirname, "../../../server/dist/app.js");
  return createRequire(anchor);
}

function parseSampleRate(raw) {
  if (raw === undefined || String(raw).trim() === "") return 0.05;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 0.05;
  return Math.max(0, Math.min(1, parsed));
}

function resolveVersion(config) {
  try {
    const pkg = require(path.join(config?.rootDir || path.resolve(__dirname, "../../.."), "server/package.json"));
    if (pkg && typeof pkg.version === "string" && pkg.version.trim()) return pkg.version.trim();
  } catch {
    // Keep fallback version when running in a stripped runtime layout.
  }
  return "0.0.0";
}

function initDemoSentry(config, options = {}) {
  const env = options.env ?? process.env;
  const dsn = typeof env.SENTRY_DSN === "string" ? env.SENTRY_DSN.trim() : "";
  if (!dsn) {
    state = null;
    return { configured: false, release: null, environment: null };
  }
  try {
    const req = resolveServerRequire(config);
    const Sentry = options.sentry ?? req("@sentry/node");
    const diagnostics = options.diagnostics ?? req("@ai-novel/shared/diagnostics");
    const version = resolveVersion(config);
    const release = (env.SENTRY_RELEASE && env.SENTRY_RELEASE.trim()) || `anwa-demo@${version}`;
    const environment = (env.SENTRY_ENVIRONMENT && env.SENTRY_ENVIRONMENT.trim()) || "demo";
    const tracesSampleRate = parseSampleRate(env.SENTRY_TRACES_SAMPLE_RATE);

    const excludedIntegrations = buildExcludedIntegrations(diagnostics);
    const filteredIntegrations = Sentry.getDefaultIntegrations({})
      .filter((integration) => !excludedIntegrations.has(integration.name));

    const client = new Sentry.NodeClient({
      dsn,
      release,
      environment,
      tracesSampleRate,
      traceLifecycle: "static",
      includeServerName: false,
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
      maxBreadcrumbs: 30,
      transport: options.transportFactory
        ? (transportOpts) => options.transportFactory(transportOpts)
        : Sentry.makeNodeTransport,
      beforeSend: (event) => diagnostics.sanitizeSentryEvent(event),
      beforeSendTransaction: (event) => diagnostics.sanitizeSentryEvent(event),
      beforeBreadcrumb: (breadcrumb) => diagnostics.sanitizeSentryBreadcrumb(breadcrumb),
      stackParser: Sentry.defaultStackParser,
      integrations: filteredIntegrations,
    });

    const scope = new Sentry.Scope();
    scope.setClient(client);
    scope.setTag("runtime", "demo");
    scope.setTag("platform", `${process.platform}-${process.arch}`);
    scope.setTag("app_component", "demo-gateway");
    client.init();

    state = { client, scope, diagnostics, release, environment };
    return { configured: true, release, environment };
  } catch (error) {
    console.warn("[demo] sentry initialization skipped:", error instanceof Error ? error.message : String(error));
    state = null;
    return { configured: false, release: null, environment: null };
  }
}

function captureDemoGatewayError(error, context = {}) {
  if (!state) return null;
  try {
    const classification = state.diagnostics.classifyDiagnosticError(error);
    const rawName = error instanceof Error ? error.name : "Error";
    const safeName = state.diagnostics.redactSensitiveText(rawName, [], 80) || "Error";
    const safeCode = classification.errorCode ?? "unknown";
    const safeStatus = context.statusCode ?? classification.httpStatus ?? "unknown";
    const sanitizedError = new Error(
      `Demo gateway error (${safeName}: category=${classification.category}, code=${safeCode}, status=${safeStatus})`,
    );
    sanitizedError.name = safeName;
    if (error instanceof Error && error.stack) sanitizedError.stack = error.stack;
    const scope = state.scope.clone();
    scope.setTag("category", classification.category);
    scope.setTag("result_category", classification.category);
    if (classification.errorCode) scope.setTag("error_code", classification.errorCode);
    if (classification.httpStatus !== null) scope.setTag("http_status", String(classification.httpStatus));
    scope.setExtras({
      category: classification.category,
      httpStatus: classification.httpStatus,
      errorCode: classification.errorCode,
      release: state.release,
      platform: `${process.platform}-${process.arch}`,
      runtime: "demo",
      ...(context.method ? { method: state.diagnostics.redactSensitiveText(String(context.method), [], 16) } : {}),
      ...(typeof context.statusCode === "number" ? { statusCode: context.statusCode } : {}),
    });
    return state.client.captureException(sanitizedError, undefined, scope) ?? null;
  } catch {
    return null;
  }
}

async function sendDemoSentryTestEvent() {
  if (!state) return null;
  const scope = state.scope.clone();
  scope.setTag("diagnostics_test", "true");
  scope.setTag("category", "local_exception");
  scope.setTag("operation", "demo-admin-sentry-test");
  scope.setExtras({
    testEvent: true,
    triggeredAt: new Date().toISOString(),
    release: state.release,
    platform: `${process.platform}-${process.arch}`,
    runtime: "demo",
  });
  const eventId = state.client.captureMessage("Sentry diagnostics verification event (demo-gateway)", "info", undefined, scope) ?? null;
  await state.client.flush(3000);
  return { eventId, release: state.release, environment: state.environment };
}

async function closeDemoSentry() {
  const active = state;
  state = null;
  if (!active) return;
  try {
    await active.client.close(2000);
  } catch {
    // Ignore shutdown errors.
  }
}

module.exports = {
  initDemoSentry,
  captureDemoGatewayError,
  sendDemoSentryTestEvent,
  closeDemoSentry,
};
