const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const {
  COMMON_EXCLUDED_SENTRY_INTEGRATIONS,
  DIAGNOSTICS_FEEDBACK_LIMITS,
  MAX_GITHUB_ISSUE_URL_LENGTH,
  buildGithubBugIssueUrl,
  classifyDiagnosticError,
  classifyDiagnosticOutcome,
  redactSensitiveText,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeStackFramePath,
  sanitizeUserFeedbackText,
} = require("@ai-novel/shared/diagnostics");
const { LocalDiagnosticStore, ServerSentryRuntime } = require("../dist/platform/diagnostics");
const { attachLLMUsageTracking } = require("../dist/llm/compatibility/invocation");
const { runWithInvocationUsageObserver } = require("../dist/platform/llm/usage");
const { IterableReadableStream } = require("@langchain/core/utils/stream");
const { demoRequestPolicy } = require("../dist/platform/deployment/demo/http");
const {
  normalizeClientIpForRateLimit,
  resetDiagnosticsRateLimits,
  resolveRateLimitKey,
} = require("../dist/routes/diagnostics");
const { prisma } = require("../dist/db/prisma");
const { createApp, resolveTrustProxySetting } = require("../dist/app");

const FAKE_DSN = "https://examplePublicKey@o0.ingest.sentry.io/0";

function createMemoryTransport() {
  const envelopes = [];
  const transportFactory = () => ({
    send: async (envelope) => {
      envelopes.push(envelope);
      return { statusCode: 200 };
    },
    flush: async () => true,
  });
  return { envelopes, transportFactory };
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createTestConfig(overrides = {}) {
  return {
    runtime: "server",
    version: "0.9.10",
    release: "anwa-server@0.9.10",
    environment: "test",
    platform: "linux-x64",
    osVersion: "6.0.0",
    sentryDsn: FAKE_DSN,
    tracesSampleRate: 1,
    testEventToken: "test-verify-token-secret",
    ...overrides,
  };
}

function startJsonServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

test("classifies all 6 diagnostic result categories accurately", () => {
  assert.equal(classifyDiagnosticOutcome("completed").category, "success");

  const timeoutErr = Object.assign(new Error("Request stalled with no response for 90000ms"), { name: "TimeoutError" });
  assert.equal(classifyDiagnosticError(timeoutErr).category, "network_timeout");

  const status504 = Object.assign(new Error("Gateway timeout"), { status: 504 });
  assert.equal(classifyDiagnosticError(status504).category, "network_timeout");

  const resetErr = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } });
  assert.equal(classifyDiagnosticError(resetErr).category, "connection_reset");
  assert.equal(classifyDiagnosticError(resetErr).errorCode, "ECONNRESET");

  const status429 = Object.assign(new Error("Too many requests"), { status: 429 });
  assert.equal(classifyDiagnosticError(status429).category, "provider_4xx");
  assert.equal(classifyDiagnosticError(status429).httpStatus, 429);

  const status401 = Object.assign(new Error("Incorrect API key provided: sk-1234567890abcdef"), { status: 401 });
  assert.equal(classifyDiagnosticError(status401).category, "provider_4xx");

  const status502 = Object.assign(new Error("Bad gateway"), { status: 502 });
  assert.equal(classifyDiagnosticError(status502).category, "provider_5xx");

  const localErr = new SyntaxError("Unexpected token } in JSON");
  assert.equal(classifyDiagnosticError(localErr).category, "local_exception");
  assert.equal(classifyDiagnosticError(localErr).errorCode, "SyntaxError");
});

test("scrubs API keys, auth headers, prompts, novel prose, and OS local paths from Sentry events and breadcrumbs", () => {
  const apiKey = "sk-proj-ULTRA_SECRET_API_KEY_987654321";
  const googleKey = "AIzaSyFAKE_GOOGLE_SECRET_KEY_123456";
  const novelText = "林晚推开青铜古门，看见长夜尽头的星塔正在崩塌。";
  const promptText = "SYSTEM_PROMPT: You are an expert Chinese fantasy novelist.";
  const winPath = "C:\\Users\\AliceSmith\\AppData\\Local\\AI-Novel\\workspace.db";
  const macPath = "/Users/bobmartin/Documents/novel/secret.txt";
  const linuxPath = "/home/charlie/projects/private/data.db";

  const redacted = redactSensitiveText(
    `Authorization: Bearer ${apiKey} google=${googleKey} url=https://api.example.com/v1/chat?key=${apiKey} win=${winPath} mac=${macPath} linux=${linuxPath}`,
    [apiKey],
    500,
  );
  for (const forbidden of [apiKey, googleKey, "AliceSmith", "bobmartin", "charlie", "workspace.db", "secret.txt", "data.db"]) {
    assert.equal(redacted.includes(forbidden), false, `redacted text leaked: ${forbidden}`);
  }
  assert.match(redacted, /\[REDACTED\]/);
  assert.match(redacted, /\[REDACTED_PATH\]/);
  assert.match(redacted, /\[REDACTED_QUERY\]/);

  assert.equal(sanitizeStackFramePath("C:\\Users\\Alice\\repo\\server\\src\\llm\\factory.ts"), "app:///server/src/llm/factory.ts");
  assert.equal(sanitizeStackFramePath("/home/alice/custom/secret.ts"), "[REDACTED_PATH]/secret.ts");
  assert.equal(sanitizeStackFramePath("/Users/alice/app/file.js"), "[REDACTED_PATH]/file.js");

  // Non-diagnostic breadcrumbs are dropped entirely.
  assert.equal(sanitizeSentryBreadcrumb({ category: "console", message: promptText }), null);
  assert.equal(sanitizeSentryBreadcrumb({ category: "http", data: { url: "https://api.deepseek.com?key=secret" } }), null);

  const safeCrumb = sanitizeSentryBreadcrumb({
    category: "llm.request",
    message: `failed ${apiKey}`,
    data: {
      provider: "deepseek",
      model: "deepseek-chat",
      durationMs: 1200,
      category: "network_timeout",
      prompt: promptText,
      content: novelText,
      authorization: `Bearer ${apiKey}`,
    },
  }, [apiKey]);
  assert.ok(safeCrumb);
  const crumbJson = JSON.stringify(safeCrumb);
  for (const forbidden of [apiKey, promptText, novelText, "authorization"]) {
    assert.equal(crumbJson.includes(forbidden), false, `breadcrumb leaked: ${forbidden}`);
  }

  const rawEvent = {
    event_id: "abcdef1234567890abcdef1234567890",
    user: { id: "u-1", email: "user@example.com", ip_address: "1.2.3.4" },
    server_name: "alice-laptop",
    modules: { secretpkg: "1.0.0" },
    request: {
      method: "POST",
      url: `https://api.deepseek.com/v1/chat/completions?apiKey=${apiKey}`,
      headers: { Authorization: `Bearer ${apiKey}`, Cookie: "session=secret" },
      data: { messages: [{ role: "user", content: promptText }], novel: novelText },
    },
    tags: {
      provider: "deepseek",
      model: "deepseek-chat",
      category: "network_timeout",
      prompt_preview: promptText,
      novel_title: novelText,
    },
    extra: {
      durationMs: 4200,
      prompt: promptText,
      content: novelText,
      apiKey,
      localPath: winPath,
    },
    contexts: {
      os: { name: "Windows", version: "11", build: "sensitive-build" },
      runtime: { name: "node", version: "24.0.0" },
      custom_novel: { body: novelText },
    },
    exception: {
      values: [
        {
          type: "Error",
          value: `Failed with Bearer ${apiKey} at ${winPath} and ${macPath} and ${linuxPath}`,
          stacktrace: {
            frames: [
              {
                filename: "C:\\Users\\AliceSmith\\work\\server\\src\\app.ts",
                abs_path: "C:\\Users\\AliceSmith\\work\\server\\src\\app.ts",
                pre_context: [promptText],
                context_line: novelText,
                post_context: [apiKey],
                vars: { apiKey, body: novelText },
              },
            ],
          },
        },
      ],
    },
    breadcrumbs: [
      { category: "console", message: novelText },
      { category: "llm.request", message: "timeout", data: { provider: "deepseek", prompt: promptText } },
    ],
    spans: [
      {
        description: "llm.invoke",
        data: { provider: "deepseek", model: "deepseek-chat", prompt: promptText, responseBody: novelText },
      },
    ],
  };

  const sanitized = sanitizeSentryEvent(rawEvent, [apiKey]);
  const serialized = JSON.stringify(sanitized);
  for (const forbidden of [
    apiKey,
    googleKey,
    promptText,
    novelText,
    "AliceSmith",
    "bobmartin",
    "charlie",
    "alice-laptop",
    "user@example.com",
    "1.2.3.4",
    "session=secret",
    "prompt_preview",
    "custom_novel",
    "pre_context",
    "context_line",
    "responseBody",
  ]) {
    assert.equal(serialized.includes(forbidden), false, `sanitized Sentry event leaked: ${forbidden}`);
  }
  assert.equal(sanitized.tags.provider, "deepseek");
  assert.equal(sanitized.tags.category, "network_timeout");
  assert.equal(sanitized.extra.durationMs, 4200);
  assert.equal(sanitized.breadcrumbs.length, 1);
  assert.equal(sanitized.exception.values[0].stacktrace.frames[0].filename, "app:///server/src/app.ts");
});

test("server without DSN safely degrades with zero Sentry sends while still exporting sanitized local diagnostics", async (t) => {
  const dir = makeTempDir("anw-diag-nodsn-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new LocalDiagnosticStore({ filePath: path.join(dir, "diag.ndjson"), maxRecords: 50 });
  const { envelopes, transportFactory } = createMemoryTransport();

  const runtime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ sentryDsn: "" }),
    transportFactory,
    useGlobalClient: false,
  });

  const status = runtime.initialize();
  assert.equal(status.sentryConfigured, false);
  assert.equal(status.telemetryActive, false);

  const secretKey = "sk-local-export-secret-99999999";
  runtime.recordLlmOutcome({
    provider: "deepseek",
    model: "deepseek-chat",
    durationMs: 65432,
    status: "failed",
    error: Object.assign(new Error(`timeout with Bearer ${secretKey} at C:\\Users\\Writer\\book.txt`), { code: "ETIMEDOUT" }),
    requestProtocol: "openai-compatible",
    operation: "opening_candidates",
    secrets: [secretKey],
  });

  const testResult = await runtime.sendTestEvent();
  assert.equal(testResult, null);
  assert.equal(envelopes.length, 0);

  const markdown = runtime.exportIssueReport();
  assert.match(markdown, /## AI Novel Writing Assistant - Diagnostics Report/);
  assert.match(markdown, /deepseek/);
  assert.match(markdown, /deepseek-chat/);
  assert.match(markdown, /65432/);
  assert.match(markdown, /`network_timeout`/);
  assert.match(markdown, /ETIMEDOUT/);
  assert.match(markdown, /anwa-server@0\.9\.10/);
  assert.equal(markdown.includes(secretKey), false);
  assert.equal(markdown.includes("Writer"), false);
  assert.equal(markdown.includes("book.txt"), false);

  // Persistence check: new store reads back the sanitized record from disk.
  const reloaded = new LocalDiagnosticStore({ filePath: path.join(dir, "diag.ndjson"), maxRecords: 50 });
  assert.equal(reloaded.getSummary().totalRequests, 1);
  assert.equal(reloaded.getSummary().countsByCategory.network_timeout, 1);
  assert.equal(fs.readFileSync(path.join(dir, "diag.ndjson"), "utf8").includes(secretKey), false);
});

test("server with DSN captures sanitized errors and verification test events with release metadata", async (t) => {
  const dir = makeTempDir("anw-diag-dsn-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new LocalDiagnosticStore({ filePath: path.join(dir, "diag.ndjson") });
  const { envelopes, transportFactory } = createMemoryTransport();

  const runtime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig(),
    transportFactory,
    useGlobalClient: false,
  });
  t.after(() => runtime.shutdown());

  const status = runtime.initialize();
  assert.equal(status.sentryConfigured, true);
  assert.equal(status.telemetryActive, true);

  const secretKey = "sk-never-send-this-secret-112233";
  const prompt = "SECRET_PROMPT_DO_NOT_LEAK_XYZ";
  const novel = "SECRET_NOVEL_CHAPTER_TEXT_ABC";
  runtime.recordLlmOutcome({
    provider: "gemini",
    model: "gemini-2.5-flash",
    durationMs: 12000,
    status: "failed",
    error: Object.assign(new Error(`API error Bearer ${secretKey} ${prompt} ${novel} /home/author/draft.md`), { status: 502 }),
    requestProtocol: "openai-compatible",
    operation: "book_opening",
    secrets: [secretKey],
  });

  const testResult = await runtime.sendTestEvent("unit-test");
  assert.ok(testResult);
  assert.equal(testResult.release, "anwa-server@0.9.10");

  // Verify low-sample tracing captures a transaction with metadata only.
  await runtime.traceLlmOperation(
    { provider: "gemini", model: "gemini-2.5-flash", requestProtocol: "openai-compatible", operation: "book_opening" },
    async () => "ok",
  );

  // Verify captureServerException never leaks raw novel prose or prompt text from error.message.
  const rawNovelError = new Error(`林晚推开青铜古门，看见长夜尽头的星塔正在崩塌。 SYSTEM_PROMPT: SECRET_PROMPT_TEXT Bearer ${secretKey}`);
  runtime.captureServerException(rawNovelError, { route: "/api/novels", method: "POST", statusCode: 500, secrets: [secretKey] });

  await runtime.flush(3000);

  assert.ok(envelopes.length >= 4, `expected at least 4 Sentry envelopes (error + test + trace + server exception), got ${envelopes.length}`);
  const serialized = JSON.stringify(envelopes);
  assert.match(serialized, /anwa-server@0\.9\.10/);
  assert.match(serialized, /gemini-2\.5-flash/);
  assert.match(serialized, /provider_5xx/);
  assert.match(serialized, /diagnostics_test/);
  assert.match(serialized, /"type":"transaction"/);
  assert.match(serialized, /llm\.book_opening/);
  assert.match(serialized, /Server exception/);
  for (const forbidden of [
    secretKey,
    prompt,
    novel,
    "/home/author",
    "draft.md",
    "林晚推开青铜古门",
    "SECRET_PROMPT_TEXT",
  ]) {
    assert.equal(serialized.includes(forbidden), false, `Sentry envelope leaked: ${forbidden}`);
  }
});

test("desktop-mode server strictly enforces default-off opt-in and stops sending on opt-out", async (t) => {
  const dir = makeTempDir("anw-diag-desktop-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let pref = { enabled: false };
  const store = new LocalDiagnosticStore({ filePath: path.join(dir, "diag.ndjson") });
  const { envelopes, transportFactory } = createMemoryTransport();

  const runtime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ runtime: "desktop", release: "anwa-desktop@0.9.10" }),
    readTelemetryPreference: () => pref,
    writeTelemetryPreference: (enabled) => {
      pref = { enabled };
      return pref;
    },
    transportFactory,
    useGlobalClient: false,
  });
  t.after(() => runtime.shutdown());

  // Default OFF: zero requests.
  const initial = runtime.initialize();
  assert.equal(initial.telemetryEnabled, false);
  assert.equal(initial.telemetryActive, false);
  assert.equal(initial.canToggleTelemetry, true);
  runtime.recordLlmOutcome({
    provider: "deepseek",
    model: "deepseek-chat",
    durationMs: 3000,
    status: "failed",
    error: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
  });
  await runtime.flush(1000);
  assert.equal(envelopes.length, 0);
  assert.equal(store.getSummary().totalRequests, 1);

  // Toggle ON: sends sanitized event.
  const enabledStatus = await runtime.setDesktopTelemetryEnabled(true);
  assert.equal(enabledStatus.telemetryActive, true);
  runtime.recordLlmOutcome({
    provider: "deepseek",
    model: "deepseek-reasoner",
    durationMs: 8000,
    status: "failed",
    error: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }),
  });
  await runtime.flush(3000);
  assert.equal(envelopes.length, 1);
  assert.match(JSON.stringify(envelopes[0]), /anwa-desktop@0\.9\.10/);

  // Toggle OFF: stops sending immediately.
  const disabledStatus = await runtime.setDesktopTelemetryEnabled(false);
  assert.equal(disabledStatus.telemetryActive, false);
  runtime.recordLlmOutcome({
    provider: "gemini",
    model: "gemini-2.5-flash",
    durationMs: 5000,
    status: "failed",
    error: Object.assign(new Error("bad gateway"), { status: 502 }),
  });
  await runtime.flush(1000);
  assert.equal(envelopes.length, 1);
  assert.equal(store.getSummary().totalRequests, 3);
});

test("uncaught exceptions and top-level messages never leak novel prose or prompt text", () => {
  const novelText = "林晚推开青铜古门，看见长夜尽头的星塔正在崩塌。";
  const promptText = "SYSTEM_PROMPT: You are an expert Chinese fantasy novelist.";
  const apiKey = "sk-uncaught-secret-123456789";

  assert.equal(COMMON_EXCLUDED_SENTRY_INTEGRATIONS.includes("NodeFetch"), true);
  assert.equal(COMMON_EXCLUDED_SENTRY_INTEGRATIONS.includes("ChildProcess"), true);

  const sanitized = sanitizeSentryEvent({
    message: `${promptText} ${novelText} Bearer ${apiKey}`,
    logentry: {
      formatted: `${promptText} ${novelText}`,
      message: `${promptText} %s`,
      params: [novelText, apiKey],
    },
    exception: {
      values: [
        {
          type: "Error with unexpected prose: " + novelText,
          value: `JSON parse failed: ${promptText} ${novelText} Bearer ${apiKey}`,
          mechanism: { type: "onuncaughtexception", handled: false, data: { prompt: promptText, body: novelText } },
          stacktrace: {
            frames: [
              {
                filename: "/home/author/repo/server/src/app.ts",
                function: `parseNovel(${novelText})`,
                raw_function: novelText,
                vars: { promptText, novelText },
              },
            ],
          },
        },
      ],
    },
    tags: {
      app_component: "server",
    },
  }, [apiKey]);

  const serialized = JSON.stringify(sanitized);
  for (const forbidden of [novelText, promptText, apiKey, "raw_function", "parseNovel(", "params"]) {
    assert.equal(serialized.includes(forbidden), false, `uncaught event leaked: ${forbidden}`);
  }
  assert.equal(sanitized.exception.values[0].type, "Error");
  assert.match(sanitized.exception.values[0].value, /^Server exception \(Error: category=local_exception, code=/);
  assert.match(sanitized.message, /^Diagnostic event \(category=local_exception, code=/);
  assert.equal(sanitized.logentry.formatted, sanitized.logentry.message);
  assert.deepEqual(sanitized.exception.values[0].mechanism, { type: "onuncaughtexception", handled: false });
});

test("streaming LLM Sentry span stays open until full consumption, mid-stream error, or cancellation", async (t) => {
  const dir = makeTempDir("anw-diag-stream-span-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new LocalDiagnosticStore({ filePath: path.join(dir, "diag.ndjson") });
  const { envelopes, transportFactory } = createMemoryTransport();
  const runtime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ tracesSampleRate: 1 }),
    transportFactory,
    useGlobalClient: false,
  });
  runtime.initialize();
  t.after(() => runtime.shutdown());

  const originalCreate = prisma.llmInvocationUsageRecord.create;
  prisma.llmInvocationUsageRecord.create = async ({ data }) => data;
  t.after(() => {
    prisma.llmInvocationUsageRecord.create = originalCreate;
  });

  const getTransactions = () => envelopes
    .flatMap((env) => env[1])
    .filter(([header]) => header?.type === "transaction")
    .map(([, payload]) => payload);

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // 1) Normal stream: span must NOT end when stream() resolves, only after last chunk.
  const normalLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        await sleep(20);
        yield { content: "chunk-1" };
        await sleep(20);
        yield { content: "chunk-2", usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } };
      },
    }),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  const streamIter = await normalLlm.stream([]);
  await runtime.flush(1000);
  assert.equal(getTransactions().length, 0, "span must remain open after stream() returns iterator");
  const iterator = streamIter[Symbol.asyncIterator]();
  const first = await iterator.next();
  assert.equal(first.value.content, "chunk-1");
  await runtime.flush(1000);
  assert.equal(getTransactions().length, 0, "span must remain open while chunks are still being consumed");
  const second = await iterator.next();
  assert.equal(second.value.content, "chunk-2");
  const done = await iterator.next();
  assert.equal(done.done, true);
  await runtime.flush(2000);
  assert.equal(getTransactions().length, 1);
  const okTx = getTransactions()[0];
  assert.equal(okTx.contexts.trace.data.category, "success");
  assert.equal(okTx.contexts.trace.status, "ok");
  assert.ok(okTx.contexts.trace.data.durationMs >= 30, `expected full stream duration >= 30ms, got ${okTx.contexts.trace.data.durationMs}`);
  assert.ok((okTx.timestamp - okTx.start_timestamp) * 1000 >= 30);

  // 2) Mid-stream error: span ends on throw with connection_reset status and scrubbed exception.
  const secretNovel = "林晚推开青铜古门秘密段落";
  const errorLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield { content: "partial" };
        await sleep(10);
        throw Object.assign(new Error(`socket hang up ${secretNovel}`), { code: "ECONNRESET" });
      },
    }),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  const errStream = await errorLlm.stream([]);
  await runtime.flush(1000);
  assert.equal(getTransactions().length, 1);
  await assert.rejects(async () => {
    for await (const _chunk of errStream) {
      // consume until failure
    }
  }, /socket hang up/);
  await runtime.flush(2000);
  assert.equal(getTransactions().length, 2);
  const errTx = getTransactions()[1];
  assert.equal(errTx.contexts.trace.data.category, "connection_reset");
  assert.equal(errTx.contexts.trace.data.errorCode, "ECONNRESET");
  assert.notEqual(errTx.contexts.trace.status, "ok");
  assert.equal(JSON.stringify(envelopes).includes(secretNovel), false);

  // 3a) Early break after output -> cancelled partial stream.
  const partialLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield { content: "first" };
        yield { content: "second" };
      },
    }),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  const partialStream = await partialLlm.stream([]);
  for await (const _chunk of partialStream) {
    break;
  }
  await runtime.flush(2000);
  assert.equal(getTransactions().length, 3);
  const partialTx = getTransactions()[2];
  assert.equal(partialTx.contexts.trace.data.category, "connection_reset");
  assert.equal(partialTx.contexts.trace.data.errorCode, "stream_partial");
  assert.equal(partialTx.contexts.trace.status, "cancelled");

  // 3b) Early return before any chunk -> cancelled stream_cancelled.
  const cancelStream = await partialLlm.stream([]);
  const cancelIterator = cancelStream[Symbol.asyncIterator]();
  await cancelIterator.return();
  await runtime.flush(2000);
  assert.equal(getTransactions().length, 4);
  const cancelTx = getTransactions()[3];
  assert.equal(cancelTx.contexts.trace.data.errorCode, "stream_cancelled");
  assert.equal(cancelTx.contexts.trace.status, "cancelled");

  // 4) Initial stream() rejection ends span immediately with failure classification.
  const failInitLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => {
      throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
    },
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);
  await assert.rejects(() => failInitLlm.stream([]), /timeout/);
  await runtime.flush(2000);
  assert.equal(getTransactions().length, 5);
  assert.equal(getTransactions()[4].contexts.trace.data.category, "network_timeout");
  assert.equal(getTransactions()[4].contexts.trace.status, "deadline_exceeded");
});

test("concurrent return() while next() is pending never records cancelled streams as completed or success", async (t) => {
  const dir = makeTempDir("anw-diag-stream-cancel-race-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new LocalDiagnosticStore({ filePath: path.join(dir, "diag.ndjson") });
  const { envelopes, transportFactory } = createMemoryTransport();
  const runtime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ tracesSampleRate: 1 }),
    transportFactory,
    useGlobalClient: false,
  });
  runtime.initialize();
  t.after(() => runtime.shutdown());

  const originalCreate = prisma.llmInvocationUsageRecord.create;
  prisma.llmInvocationUsageRecord.create = async ({ data }) => data;
  t.after(() => {
    prisma.llmInvocationUsageRecord.create = originalCreate;
  });

  const getTransactions = () => envelopes
    .flatMap((env) => env[1])
    .filter(([header]) => header?.type === "transaction")
    .map(([, payload]) => payload);

  const createPendingIterableStream = (initialChunks = []) => {
    let index = 0;
    return new IterableReadableStream({
      pull(controller) {
        if (index < initialChunks.length) {
          controller.enqueue(initialChunks[index++]);
        }
        // Otherwise stay pending until reader.cancel() resolves reader.read() with { done: true }.
      },
      cancel() {
        // Resolve after cancel finishes (simulates LangChain IterableReadableStream.return()).
      },
    });
  };

  // Helper that explicitly simulates rawIterator.return() resolving a pending next() with { done: true }
  // BEFORE return() itself finishes.
  const createEarlyDoneIteratorStream = (initialChunks = []) => ({
    [Symbol.asyncIterator]() {
      let index = 0;
      let resolvePending = null;
      return {
        next() {
          if (index < initialChunks.length) {
            return Promise.resolve({ value: initialChunks[index++], done: false });
          }
          return new Promise((resolve) => {
            resolvePending = resolve;
          });
        },
        async return() {
          resolvePending?.({ value: undefined, done: true });
          resolvePending = null;
          await new Promise((resolve) => setTimeout(resolve, 10));
          return { value: undefined, done: true };
        },
      };
    },
  });

  // 1) Concurrent return() with NO output -> failed / local_exception / stream_cancelled.
  const noOutputRecords = [];
  const noOutputLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => createPendingIterableStream(),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  await runWithInvocationUsageObserver((record) => noOutputRecords.push(record), async () => {
    const iter = (await noOutputLlm.stream([]))[Symbol.asyncIterator]();
    const pendingNext = iter.next();
    await new Promise((resolve) => setImmediate(resolve));
    const returnPromise = iter.return();
    const [nextStep, returnStep] = await Promise.all([pendingNext, returnPromise]);
    assert.equal(nextStep.done, true);
    assert.equal(returnStep.done, true);
  });
  assert.equal(noOutputRecords.length, 1);
  assert.equal(noOutputRecords[0].status, "failed");

  // 2) Concurrent return() with prior output -> partial / connection_reset / stream_partial.
  const partialRecords = [];
  const partialLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => createEarlyDoneIteratorStream([{ content: "hello" }]),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  await runWithInvocationUsageObserver((record) => partialRecords.push(record), async () => {
    const iter = (await partialLlm.stream([]))[Symbol.asyncIterator]();
    const first = await iter.next();
    assert.equal(first.value.content, "hello");
    const pendingNext = iter.next();
    await new Promise((resolve) => setImmediate(resolve));
    const returnPromise = iter.return();
    const [nextStep, returnStep] = await Promise.all([pendingNext, returnPromise]);
    assert.equal(nextStep.done, true);
    assert.equal(returnStep.done, true);
  });
  assert.equal(partialRecords.length, 1);
  assert.equal(partialRecords[0].status, "partial");

  // 3a) Concurrent return() with timeout AbortSignal reason and NO output -> failed / network_timeout / ETIMEDOUT / deadline_exceeded.
  const timeoutNoOutputRecords = [];
  const timeoutNoOutputController = new AbortController();
  const timeoutNoOutputLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => createPendingIterableStream(),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  await runWithInvocationUsageObserver((record) => timeoutNoOutputRecords.push(record), async () => {
    const iter = (await timeoutNoOutputLlm.stream([], { signal: timeoutNoOutputController.signal }))[Symbol.asyncIterator]();
    const pendingNext = iter.next();
    await new Promise((resolve) => setImmediate(resolve));
    timeoutNoOutputController.abort(Object.assign(new Error("request timed out"), { code: "ETIMEDOUT" }));
    const returnPromise = iter.return();
    await Promise.all([pendingNext, returnPromise]);
  });
  assert.equal(timeoutNoOutputRecords.length, 1);
  assert.equal(timeoutNoOutputRecords[0].status, "failed");

  // 3b) Concurrent return() with timeout AbortSignal reason and prior output -> partial / network_timeout / ETIMEDOUT / deadline_exceeded.
  const timeoutPartialRecords = [];
  const timeoutPartialController = new AbortController();
  const timeoutPartialLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => createPendingIterableStream([{ content: "chunk-a" }]),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  await runWithInvocationUsageObserver((record) => timeoutPartialRecords.push(record), async () => {
    const iter = (await timeoutPartialLlm.stream([], { signal: timeoutPartialController.signal }))[Symbol.asyncIterator]();
    const first = await iter.next();
    assert.equal(first.value.content, "chunk-a");
    const pendingNext = iter.next();
    await new Promise((resolve) => setImmediate(resolve));
    timeoutPartialController.abort(Object.assign(new Error("request timed out"), { code: "ETIMEDOUT" }));
    const returnPromise = iter.return();
    await Promise.all([pendingNext, returnPromise]);
  });
  assert.equal(timeoutPartialRecords.length, 1);
  assert.equal(timeoutPartialRecords[0].status, "partial");

  // 4) Natural completion of IterableReadableStream still records completed / success / ok.
  const completedRecords = [];
  const completedLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => new IterableReadableStream({
      start(controller) {
        controller.enqueue({ content: "done-1" });
        controller.enqueue({ content: "done-2", usage_metadata: { input_tokens: 4, output_tokens: 2, total_tokens: 6 } });
        controller.close();
      },
    }),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  await runWithInvocationUsageObserver((record) => completedRecords.push(record), async () => {
    const chunks = [];
    for await (const chunk of await completedLlm.stream([])) {
      chunks.push(chunk.content);
    }
    assert.deepEqual(chunks, ["done-1", "done-2"]);
  });
  assert.equal(completedRecords.length, 1);
  assert.equal(completedRecords[0].status, "completed");

  const diagRecords = store.listRecent(10).reverse();
  assert.equal(diagRecords.length, 5);
  assert.equal(diagRecords[0].category, "local_exception");
  assert.equal(diagRecords[0].errorCode, "stream_cancelled");
  assert.equal(diagRecords[1].category, "connection_reset");
  assert.equal(diagRecords[1].errorCode, "stream_partial");
  assert.equal(diagRecords[2].category, "network_timeout");
  assert.equal(diagRecords[2].errorCode, "ETIMEDOUT");
  assert.equal(diagRecords[3].category, "network_timeout");
  assert.equal(diagRecords[3].errorCode, "ETIMEDOUT");
  assert.equal(diagRecords[4].category, "success");
  assert.equal(diagRecords[4].errorCode, null);

  await runtime.flush(2000);
  const txs = getTransactions();
  assert.equal(txs.length, 5);
  assert.equal(txs[0].contexts.trace.status, "cancelled");
  assert.equal(txs[0].contexts.trace.data.category, "local_exception");
  assert.equal(txs[0].contexts.trace.data.errorCode, "stream_cancelled");
  assert.equal(txs[1].contexts.trace.status, "cancelled");
  assert.equal(txs[1].contexts.trace.data.category, "connection_reset");
  assert.equal(txs[1].contexts.trace.data.errorCode, "stream_partial");
  assert.equal(txs[2].contexts.trace.status, "deadline_exceeded");
  assert.equal(txs[2].contexts.trace.data.category, "network_timeout");
  assert.equal(txs[2].contexts.trace.data.errorCode, "ETIMEDOUT");
  assert.equal(txs[3].contexts.trace.status, "deadline_exceeded");
  assert.equal(txs[3].contexts.trace.data.category, "network_timeout");
  assert.equal(txs[3].contexts.trace.data.errorCode, "ETIMEDOUT");
  assert.equal(txs[4].contexts.trace.status, "ok");
  assert.equal(txs[4].contexts.trace.data.category, "success");
});

test("iterator throw(error) records error-classified span status instead of cancelled while preserving non-completed status", async (t) => {
  const dir = makeTempDir("anw-diag-stream-throw-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new LocalDiagnosticStore({ filePath: path.join(dir, "diag.ndjson") });
  const { envelopes, transportFactory } = createMemoryTransport();
  const runtime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ tracesSampleRate: 1 }),
    transportFactory,
    useGlobalClient: false,
  });
  runtime.initialize();
  t.after(() => runtime.shutdown());

  const originalCreate = prisma.llmInvocationUsageRecord.create;
  prisma.llmInvocationUsageRecord.create = async ({ data }) => data;
  t.after(() => {
    prisma.llmInvocationUsageRecord.create = originalCreate;
  });

  const getTransactions = () => envelopes
    .flatMap((env) => env[1])
    .filter(([header]) => header?.type === "transaction")
    .map(([, payload]) => payload);

  // 1) throw(HTTP 503) with no output -> failed / provider_5xx / model_service_unavailable / span status "unavailable".
  const err503Records = [];
  const err503Llm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => ({
      [Symbol.asyncIterator]() {
        return {
          async next() {
            return { value: { content: "unused" }, done: false };
          },
          async throw(error) {
            throw error;
          },
        };
      },
    }),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  await runWithInvocationUsageObserver((record) => err503Records.push(record), async () => {
    const iter = (await err503Llm.stream([]))[Symbol.asyncIterator]();
    await assert.rejects(
      () => iter.throw(Object.assign(new Error("service unavailable"), { status: 503 })),
      /service unavailable/,
    );
  });
  assert.equal(err503Records.length, 1);
  assert.equal(err503Records[0].status, "failed");

  // 2) throw(ECONNRESET) after partial output -> partial / connection_reset / ECONNRESET / span status "internal_error".
  const resetRecords = [];
  const resetLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => ({
      [Symbol.asyncIterator]() {
        let emitted = false;
        return {
          async next() {
            if (!emitted) {
              emitted = true;
              return { value: { content: "partial-chunk" }, done: false };
            }
            return { value: undefined, done: true };
          },
          async throw(error) {
            throw error;
          },
        };
      },
    }),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  await runWithInvocationUsageObserver((record) => resetRecords.push(record), async () => {
    const iter = (await resetLlm.stream([]))[Symbol.asyncIterator]();
    const first = await iter.next();
    assert.equal(first.value.content, "partial-chunk");
    await assert.rejects(
      () => iter.throw(Object.assign(new Error("socket hang up"), { code: "ECONNRESET" })),
      /socket hang up/,
    );
  });
  assert.equal(resetRecords.length, 1);
  assert.equal(resetRecords[0].status, "partial");

  // 3) Concurrent throw(HTTP 429) while next() is pending (raw throw resolves pending next with done: true first)
  // -> failed (never completed) / provider_4xx / model_rate_limited / span status "resource_exhausted".
  const race429Records = [];
  const race429Llm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => ({
      [Symbol.asyncIterator]() {
        let resolvePending = null;
        return {
          next() {
            return new Promise((resolve) => {
              resolvePending = resolve;
            });
          },
          async throw(error) {
            resolvePending?.({ value: undefined, done: true });
            resolvePending = null;
            await new Promise((resolve) => setTimeout(resolve, 10));
            throw error;
          },
        };
      },
    }),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  await runWithInvocationUsageObserver((record) => race429Records.push(record), async () => {
    const iter = (await race429Llm.stream([]))[Symbol.asyncIterator]();
    const pendingNext = iter.next();
    await new Promise((resolve) => setImmediate(resolve));
    const throwPromise = iter.throw(Object.assign(new Error("rate limit exceeded"), { status: 429 }));
    const [nextRes] = await Promise.all([
      pendingNext,
      assert.rejects(() => throwPromise, /rate limit exceeded/),
    ]);
    assert.equal(nextRes.done, true);
  });
  assert.equal(race429Records.length, 1);
  assert.equal(race429Records[0].status, "failed");

  // 4) throw(ETIMEDOUT) -> failed / network_timeout / ETIMEDOUT / span status "deadline_exceeded".
  const timeoutRecords = [];
  const timeoutLlm = attachLLMUsageTracking({
    invoke: async () => ({ content: "unused" }),
    batch: async () => [],
    stream: async () => ({
      [Symbol.asyncIterator]() {
        return {
          async next() {
            return { value: { content: "unused" }, done: false };
          },
          async throw(error) {
            throw error;
          },
        };
      },
    }),
  }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible", promptMeta: { stage: "chapter_draft" } }, [], runtime);

  await runWithInvocationUsageObserver((record) => timeoutRecords.push(record), async () => {
    const iter = (await timeoutLlm.stream([]))[Symbol.asyncIterator]();
    await assert.rejects(
      () => iter.throw(Object.assign(new Error("request timed out"), { code: "ETIMEDOUT" })),
      /request timed out/,
    );
  });
  assert.equal(timeoutRecords.length, 1);
  assert.equal(timeoutRecords[0].status, "failed");

  const diagRecords = store.listRecent(10).reverse();
  assert.equal(diagRecords.length, 4);
  assert.equal(diagRecords[0].category, "provider_5xx");
  assert.equal(diagRecords[0].httpStatus, 503);
  assert.equal(diagRecords[0].errorCode, "model_service_unavailable");
  assert.equal(diagRecords[1].category, "connection_reset");
  assert.equal(diagRecords[1].httpStatus, null);
  assert.equal(diagRecords[1].errorCode, "ECONNRESET");
  assert.equal(diagRecords[2].category, "provider_4xx");
  assert.equal(diagRecords[2].httpStatus, 429);
  assert.equal(diagRecords[2].errorCode, "model_rate_limited");
  assert.equal(diagRecords[3].category, "network_timeout");
  assert.equal(diagRecords[3].httpStatus, null);
  assert.equal(diagRecords[3].errorCode, "ETIMEDOUT");

  await runtime.flush(2000);
  const txs = getTransactions();
  assert.equal(txs.length, 4);
  assert.equal(txs[0].contexts.trace.status, "unavailable");
  assert.equal(txs[0].contexts.trace.data.category, "provider_5xx");
  assert.equal(txs[0].contexts.trace.data.httpStatus, 503);
  assert.equal(txs[0].contexts.trace.data.errorCode, "model_service_unavailable");
  assert.equal(txs[1].contexts.trace.status, "internal_error");
  assert.equal(txs[1].contexts.trace.data.category, "connection_reset");
  assert.equal(txs[1].contexts.trace.data.errorCode, "ECONNRESET");
  assert.equal(txs[2].contexts.trace.status, "resource_exhausted");
  assert.equal(txs[2].contexts.trace.data.category, "provider_4xx");
  assert.equal(txs[2].contexts.trace.data.httpStatus, 429);
  assert.equal(txs[2].contexts.trace.data.errorCode, "model_rate_limited");
  assert.equal(txs[3].contexts.trace.status, "deadline_exceeded");
  assert.equal(txs[3].contexts.trace.data.category, "network_timeout");
  assert.equal(txs[3].contexts.trace.data.errorCode, "ETIMEDOUT");
});

test("HTTP health, export, and protected sentry-test endpoints enforce security and never expose DSN", async (t) => {
  const prevDsn = process.env.SENTRY_DSN;
  const prevToken = process.env.SENTRY_TEST_EVENT_TOKEN;
  const prevAccessToken = process.env.AI_NOVEL_ACCESS_TOKEN;
  delete process.env.SENTRY_DSN;
  delete process.env.SENTRY_TEST_EVENT_TOKEN;
  delete process.env.AI_NOVEL_ACCESS_TOKEN;
  t.after(() => {
    if (prevDsn === undefined) delete process.env.SENTRY_DSN; else process.env.SENTRY_DSN = prevDsn;
    if (prevToken === undefined) delete process.env.SENTRY_TEST_EVENT_TOKEN; else process.env.SENTRY_TEST_EVENT_TOKEN = prevToken;
    if (prevAccessToken === undefined) delete process.env.AI_NOVEL_ACCESS_TOKEN; else process.env.AI_NOVEL_ACCESS_TOKEN = prevAccessToken;
  });

  const server = await startJsonServer(createApp());
  t.after(() => server.close());

  const healthRes = await fetch(`${server.url}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.success, true);
  assert.equal(health.data.status, "ok");
  assert.equal(typeof health.data.release, "string");
  assert.equal(typeof health.data.uptimeSeconds, "number");
  assert.equal(health.data.sentryConfigured, false);
  assert.equal("sentryDsn" in health.data, false);

  const exportRes = await fetch(`${server.url}/api/diagnostics/export`);
  assert.equal(exportRes.status, 200);
  assert.match(exportRes.headers.get("content-type") ?? "", /text\/markdown/);
  const markdown = await exportRes.text();
  assert.match(markdown, /Diagnostics Report/);

  // Without SENTRY_TEST_EVENT_TOKEN, test endpoint is disabled (403).
  const disabledRes = await fetch(`${server.url}/api/diagnostics/sentry-test`, { method: "POST" });
  assert.equal(disabledRes.status, 403);

  // With token configured: wrong token -> 401; right token without DSN -> 503.
  process.env.SENTRY_TEST_EVENT_TOKEN = "very-secret-test-token";
  const unauthRes = await fetch(`${server.url}/api/diagnostics/sentry-test`, {
    method: "POST",
    headers: { "X-Diagnostics-Token": "wrong-token" },
  });
  assert.equal(unauthRes.status, 401);

  const noDsnRes = await fetch(`${server.url}/api/diagnostics/sentry-test`, {
    method: "POST",
    headers: { "X-Diagnostics-Token": "very-secret-test-token" },
  });
  assert.equal(noDsnRes.status, 503);
});

test("one-shot active diagnostic send works when desktop telemetry is OFF without mutating preference or leaking secrets", async (t) => {
  const dir = makeTempDir("anw-oneshot-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  let persistedPref = { enabled: false };
  let writePrefCalls = 0;
  const { envelopes, transportFactory } = createMemoryTransport();
  const store = new LocalDiagnosticStore({ filePath: path.join(dir, "req.ndjson") });
  const runtime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ runtime: "desktop", release: "anwa-desktop@0.9.10" }),
    readTelemetryPreference: () => persistedPref,
    writeTelemetryPreference: (enabled) => {
      writePrefCalls += 1;
      persistedPref = { enabled };
      return persistedPref;
    },
    transportFactory,
    useGlobalClient: false,
  });

  t.after(() => runtime.shutdown());

  const initialStatus = runtime.initialize();
  assert.equal(initialStatus.telemetryEnabled, false);
  assert.equal(initialStatus.telemetryActive, false);

  runtime.recordLlmOutcome({
    provider: "deepseek",
    model: "deepseek-chat",
    durationMs: 4200,
    status: "failed",
    requestProtocol: "openai_compatible",
    operation: "chapter_draft",
    error: Object.assign(new Error("林晚推开青铜古门 sk-secret-1234567890 C:\\Users\\Alice\\ws.db"), { status: 502 }),
    secrets: ["sk-secret-1234567890"],
  });
  assert.equal(envelopes.length, 0, "default OFF desktop must not auto-send on error");

  const oneShotResult = await runtime.sendOneShotDiagnostic({
    source: "api_error_toast",
    provider: "deepseek",
    model: "deepseek-chat",
  });
  assert.equal(oneShotResult.sent, true);
  assert.ok(oneShotResult.eventId);
  assert.equal(oneShotResult.telemetryEnabled, false);
  assert.equal(persistedPref.enabled, false);
  assert.equal(writePrefCalls, 0);
  assert.equal(runtime.isActive(), false);
  assert.equal(runtime.getStatusSnapshot().telemetryEnabled, false);
  assert.equal(envelopes.length, 1);

  const payloadJson = JSON.stringify(envelopes[0]);
  assert.equal(payloadJson.includes("sk-secret-1234567890"), false);
  assert.equal(payloadJson.includes("林晚推开青铜古门"), false);
  assert.equal(payloadJson.includes("Alice"), false);
  assert.match(payloadJson, /one_shot_diagnostic/);
  assert.match(payloadJson, /deepseek-chat/);

  // Graceful fallback when DSN is not configured.
  const noDsnRuntime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ runtime: "desktop", sentryDsn: "" }),
    readTelemetryPreference: () => ({ enabled: false }),
    transportFactory,
    useGlobalClient: false,
  });
  const missingResult = await noDsnRuntime.sendOneShotDiagnostic({ source: "settings_card" });
  assert.equal(missingResult.sent, false);
  assert.equal(missingResult.reason, "sentry_not_configured");
  assert.equal(missingResult.telemetryEnabled, false);
  assert.equal(envelopes.length, 1);
});

test("in-app bug feedback sends sanitized Sentry feedback envelope even when telemetry is OFF and honors summary toggle", async (t) => {
  const dir = makeTempDir("anw-feedback-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  let persistedPref = { enabled: false };
  const { envelopes, transportFactory } = createMemoryTransport();
  const store = new LocalDiagnosticStore({ filePath: path.join(dir, "req.ndjson") });
  const runtime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ runtime: "desktop", release: "anwa-desktop@0.9.10" }),
    readTelemetryPreference: () => persistedPref,
    writeTelemetryPreference: (enabled) => {
      persistedPref = { enabled };
      return persistedPref;
    },
    transportFactory,
    useGlobalClient: false,
  });
  t.after(() => runtime.shutdown());

  runtime.initialize();
  runtime.recordLlmOutcome({
    provider: "openai",
    model: "gpt-4o-mini",
    durationMs: 1234,
    status: "failed",
    requestProtocol: "openai_compatible",
    operation: "outline_plan",
    error: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
  });

  const secretKey = "sk-proj-FEEDBACK_SECRET_KEY_123456";
  const fakeDsn = "https://abc123def456@o123456.ingest.sentry.io/999999";
  const winPath = "C:\\Users\\AliceSmith\\AppData\\Local\\secret.db";
  const linuxPath = "/home/bobsmith/novel/draft.txt";

  // 1) With summary attached
  const withSummary = await runtime.submitBugFeedback({
    description: `Generating outline failed. Bearer ${secretKey} dsn=${fakeDsn} win=${winPath} linux=${linuxPath}`,
    contact: "author@example.com",
    includeDiagnosticsSummary: true,
    source: "error_guidance",
  });
  assert.equal(withSummary.sent, true);
  assert.equal(withSummary.includedDiagnosticsSummary, true);
  assert.equal(persistedPref.enabled, false);
  assert.equal(runtime.isActive(), false);
  assert.equal(envelopes.length, 1);

  const feedbackItem = envelopes[0][1][0];
  assert.equal(feedbackItem[0].type, "feedback");
  const feedbackEvent = feedbackItem[1];
  assert.equal(feedbackEvent.type, "feedback");
  assert.equal(feedbackEvent.server_name, undefined);
  assert.equal(feedbackEvent.user, undefined);
  assert.equal(feedbackEvent.contexts.feedback.contact_email, "author@example.com");
  assert.match(feedbackEvent.contexts.feedback.message, /\[Diagnostics Metadata\]/);
  assert.match(feedbackEvent.contexts.feedback.message, /gpt-4o-mini/);
  const jsonWithSummary = JSON.stringify(feedbackEvent);
  for (const forbidden of [secretKey, fakeDsn, "AliceSmith", "bobsmith", "secret.db", "draft.txt"]) {
    assert.equal(jsonWithSummary.includes(forbidden), false, `feedback envelope leaked: ${forbidden}`);
  }

  // 2) Without summary attached
  const withoutSummary = await runtime.submitBugFeedback({
    description: "Settings toggle button flickers when clicked quickly.",
    includeDiagnosticsSummary: false,
    source: "settings_card",
  });
  assert.equal(withoutSummary.sent, true);
  assert.equal(withoutSummary.includedDiagnosticsSummary, false);
  const secondEvent = envelopes[1][1][0][1];
  assert.equal(secondEvent.contexts.feedback.message.includes("[Diagnostics Metadata]"), false);
  assert.equal(secondEvent.contexts.diagnostics, undefined);

  // 3) Unconfigured DSN degrades gracefully
  const noDsnRuntime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ sentryDsn: "" }),
    transportFactory,
    useGlobalClient: false,
  });
  const unconfigured = await noDsnRuntime.submitBugFeedback({
    description: "Testing unconfigured DSN fallback behavior.",
  });
  assert.equal(unconfigured.sent, false);
  assert.equal(unconfigured.reason, "sentry_not_configured");
});

test("HTTP /api/diagnostics/send-once and /api/diagnostics/feedback enforce validation, body size limits, rate limits, and DSN-free fallback", async (t) => {
  const prevDsn = process.env.SENTRY_DSN;
  const prevAccessToken = process.env.AI_NOVEL_ACCESS_TOKEN;
  delete process.env.SENTRY_DSN;
  delete process.env.AI_NOVEL_ACCESS_TOKEN;
  resetDiagnosticsRateLimits();
  t.after(() => {
    resetDiagnosticsRateLimits();
    if (prevDsn === undefined) delete process.env.SENTRY_DSN; else process.env.SENTRY_DSN = prevDsn;
    if (prevAccessToken === undefined) delete process.env.AI_NOVEL_ACCESS_TOKEN; else process.env.AI_NOVEL_ACCESS_TOKEN = prevAccessToken;
  });

  const server = await startJsonServer(createApp());
  t.after(() => server.close());

  // Validation: too short description -> 400
  const tooShortRes = await fetch(`${server.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ description: "hi" }),
  });
  assert.equal(tooShortRes.status, 400);

  // Oversized body (>16KB) -> 413
  const hugePayload = JSON.stringify({
    description: "x".repeat(DIAGNOSTICS_FEEDBACK_LIMITS.maxRequestBodyBytes + 1024),
  });
  const oversizedRes = await fetch(`${server.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: hugePayload,
  });
  assert.equal(oversizedRes.status, 413);

  // Feedback rate limit: 3 allowed, 4th -> 429 with Retry-After
  for (let i = 0; i < 3; i += 1) {
    const res = await fetch(`${server.url}/api/diagnostics/feedback`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ description: `Valid feedback report #${i + 1}`, includeDiagnosticsSummary: true }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.sent, false);
    assert.equal(body.data.reason, "sentry_not_configured");
  }
  const limitedFeedbackRes = await fetch(`${server.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ description: "Fourth feedback should be rate limited" }),
  });
  assert.equal(limitedFeedbackRes.status, 429);
  assert.ok(Number(limitedFeedbackRes.headers.get("retry-after")) >= 1);

  // One-shot rate limit: 5 allowed, 6th -> 429 with Retry-After
  for (let i = 0; i < 5; i += 1) {
    const res = await fetch(`${server.url}/api/diagnostics/send-once`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "error_guidance", provider: "deepseek", model: "deepseek-chat" }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.sent, false);
    assert.equal(body.data.reason, "sentry_not_configured");
  }
  const limitedSendOnceRes = await fetch(`${server.url}/api/diagnostics/send-once`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ source: "error_guidance" }),
  });
  assert.equal(limitedSendOnceRes.status, 429);
  assert.ok(Number(limitedSendOnceRes.headers.get("retry-after")) >= 1);
});

test("GitHub issue URL builder keeps URL length bounded, redacts secrets, and never embeds full reports", () => {
  const secret = "sk-proj-URL_SECRET_TOKEN_99999999";
  const url = buildGithubBugIssueUrl({
    title: `Crash with Bearer ${secret} ${"A".repeat(300)}`,
    version: "0.9.10",
    runtime: "desktop",
    platform: "win32-x64",
    summaryHint: `Long hint ${"B".repeat(500)} C:\\Users\\Alice\\file.db`,
    locale: "zh-CN",
  });
  assert.ok(url.startsWith("https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/new?"));
  assert.ok(url.length <= MAX_GITHUB_ISSUE_URL_LENGTH, `URL too long: ${url.length}`);
  assert.equal(url.includes(secret), false);
  assert.equal(url.includes("Alice"), false);

  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get("template"), "bug_report.yml");
  assert.equal(parsed.searchParams.get("labels"), "bug");
  assert.equal(parsed.searchParams.get("version"), "v0.9.10");
  assert.equal(parsed.searchParams.get("platform"), "Windows desktop 桌面版");

  const scrubbed = sanitizeUserFeedbackText(`Line 1\n\n\nLine 2 sk-abc1234567890`);
  assert.match(scrubbed, /Line 1\n\nLine 2/);
  assert.equal(scrubbed.includes("sk-abc1234567890"), false);
});

test("demoRequestPolicy allows POST /diagnostics/send-once and /diagnostics/feedback even in read-only mode", (t) => {
  const prevReadOnly = process.env.AI_NOVEL_DEMO_READ_ONLY;
  const prevProvider = process.env.AI_NOVEL_DEMO_PROVIDER;
  const prevModel = process.env.AI_NOVEL_DEMO_MODEL;
  process.env.AI_NOVEL_DEMO_READ_ONLY = "true";
  delete process.env.AI_NOVEL_DEMO_PROVIDER;
  delete process.env.AI_NOVEL_DEMO_MODEL;
  t.after(() => {
    if (prevReadOnly === undefined) delete process.env.AI_NOVEL_DEMO_READ_ONLY; else process.env.AI_NOVEL_DEMO_READ_ONLY = prevReadOnly;
    if (prevProvider === undefined) delete process.env.AI_NOVEL_DEMO_PROVIDER; else process.env.AI_NOVEL_DEMO_PROVIDER = prevProvider;
    if (prevModel === undefined) delete process.env.AI_NOVEL_DEMO_MODEL; else process.env.AI_NOVEL_DEMO_MODEL = prevModel;
  });

  for (const [reqPath, body] of [
    ["/diagnostics/send-once", { source: "api_error_toast", provider: "deepseek", model: "deepseek-chat" }],
    ["/diagnostics/feedback", { description: "Demo feedback test message", includeDiagnosticsSummary: true }],
  ]) {
    let calledNext = false;
    let statusCode = null;
    const req = { method: "POST", path: reqPath, body, query: {} };
    const res = {
      status(code) { statusCode = code; return this; },
      json() { return this; },
      end() { return this; },
    };
    demoRequestPolicy(req, res, () => { calledNext = true; });
    assert.equal(calledNext, true, `demoRequestPolicy should allow POST ${reqPath}`);
    assert.equal(statusCode, null);
  }
});

test("reverse-proxy rate limit keys isolate clients behind trusted proxy, prevent spoofing, and normalize IPv6", async (t) => {
  const prevTrustProxy = process.env.TRUST_PROXY;
  const prevDsn = process.env.SENTRY_DSN;
  const prevAccessToken = process.env.AI_NOVEL_ACCESS_TOKEN;
  delete process.env.TRUST_PROXY;
  delete process.env.SENTRY_DSN;
  delete process.env.AI_NOVEL_ACCESS_TOKEN;
  resetDiagnosticsRateLimits();
  t.after(() => {
    resetDiagnosticsRateLimits();
    if (prevTrustProxy === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = prevTrustProxy;
    if (prevDsn === undefined) delete process.env.SENTRY_DSN; else process.env.SENTRY_DSN = prevDsn;
    if (prevAccessToken === undefined) delete process.env.AI_NOVEL_ACCESS_TOKEN; else process.env.AI_NOVEL_ACCESS_TOKEN = prevAccessToken;
  });

  assert.equal(resolveTrustProxySetting(undefined, false), "loopback");
  assert.equal(resolveTrustProxySetting(undefined, true), false);
  assert.equal(resolveTrustProxySetting("false", false), false);
  assert.equal(resolveTrustProxySetting("0", false), false);
  assert.equal(resolveTrustProxySetting("true", false), true);
  assert.equal(resolveTrustProxySetting("1", false), 1);
  assert.equal(resolveTrustProxySetting("loopback, uniquelocal", false), "loopback, uniquelocal");

  assert.equal(normalizeClientIpForRateLimit("203.0.113.10"), "203.0.113.10");
  assert.equal(normalizeClientIpForRateLimit("::ffff:203.0.113.10"), "203.0.113.10");
  assert.equal(normalizeClientIpForRateLimit("::1"), "::1");
  assert.equal(
    normalizeClientIpForRateLimit("2001:db8:0:1::10"),
    normalizeClientIpForRateLimit("2001:db8:0:1::abcd"),
  );
  assert.equal(normalizeClientIpForRateLimit("not-an-ip"), null);

  // Untrusted public peer must ignore both X-Forwarded-For and X-Real-IP.
  const untrustedKey = resolveRateLimitKey({
    ip: "198.51.100.99",
    socket: { remoteAddress: "198.51.100.99" },
    app: { get: (name) => (name === "trust proxy fn" ? (addr) => addr === "127.0.0.1" : undefined) },
    get: (name) => {
      const lower = name.toLowerCase();
      if (lower === "x-forwarded-for") return "";
      if (lower === "x-real-ip") return "203.0.113.7";
      return undefined;
    },
  });
  assert.equal(untrustedKey, "198.51.100.99");

  // Invalid X-Forwarded-For falls back to normalized peer IP.
  const invalidHeaderKey = resolveRateLimitKey({
    ip: "not-an-ip",
    socket: { remoteAddress: "::ffff:127.0.0.1" },
    app: { get: (name) => (name === "trust proxy fn" ? () => true : undefined) },
    get: (name) => (name.toLowerCase() === "x-forwarded-for" ? "not-an-ip" : undefined),
  });
  assert.equal(invalidHeaderKey, "127.0.0.1");

  // 1) Default TRUST_PROXY="loopback": clients behind local reverse proxy get independent buckets.
  const server = await startJsonServer(createApp());
  t.after(() => server.close());

  for (let i = 0; i < 3; i += 1) {
    const res = await fetch(`${server.url}/api/diagnostics/feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ description: `Client A feedback #${i + 1}` }),
    });
    assert.equal(res.status, 200);
  }
  const clientALimited = await fetch(`${server.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
    body: JSON.stringify({ description: "Client A fourth feedback" }),
  });
  assert.equal(clientALimited.status, 429);

  // Spoofing leftmost X-Forwarded-For cannot bypass Client A's limit.
  const spoofedLeftmost = await fetch(`${server.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "1.2.3.4, 203.0.113.10" },
    body: JSON.stringify({ description: "Client A spoofed leftmost XFF" }),
  });
  assert.equal(spoofedLeftmost.status, 429);

  // Client B behind the same reverse proxy still has full feedback quota.
  const clientBOk = await fetch(`${server.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.20" },
    body: JSON.stringify({ description: "Client B first feedback" }),
  });
  assert.equal(clientBOk.status, 200);

  // Send-once also isolates clients behind local reverse proxy.
  for (let i = 0; i < 5; i += 1) {
    const res = await fetch(`${server.url}/api/diagnostics/send-once`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ source: "error_guidance" }),
    });
    assert.equal(res.status, 200);
  }
  const clientASendOnceLimited = await fetch(`${server.url}/api/diagnostics/send-once`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
    body: JSON.stringify({ source: "error_guidance" }),
  });
  assert.equal(clientASendOnceLimited.status, 429);
  const clientBSendOnceOk = await fetch(`${server.url}/api/diagnostics/send-once`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.20" },
    body: JSON.stringify({ source: "error_guidance" }),
  });
  assert.equal(clientBSendOnceOk.status, 200);

  // X-Real-IP fallback when X-Forwarded-For is absent from trusted loopback proxy.
  resetDiagnosticsRateLimits();
  for (let i = 0; i < 3; i += 1) {
    const res = await fetch(`${server.url}/api/diagnostics/feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "203.0.113.55" },
      body: JSON.stringify({ description: `Real-IP client feedback #${i + 1}` }),
    });
    assert.equal(res.status, 200);
  }
  const realIpLimited = await fetch(`${server.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "203.0.113.55" },
    body: JSON.stringify({ description: "Real-IP client fourth feedback" }),
  });
  assert.equal(realIpLimited.status, 429);
  const realIpOther = await fetch(`${server.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "203.0.113.66" },
    body: JSON.stringify({ description: "Another Real-IP client feedback" }),
  });
  assert.equal(realIpOther.status, 200);

  // 2) TRUST_PROXY=false ignores both X-Forwarded-For and X-Real-IP.
  process.env.TRUST_PROXY = "false";
  resetDiagnosticsRateLimits();
  const directServer = await startJsonServer(createApp());
  t.after(() => directServer.close());
  for (let i = 0; i < 3; i += 1) {
    const res = await fetch(`${directServer.url}/api/diagnostics/feedback`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `203.0.113.${i + 1}`,
        "x-real-ip": `198.51.100.${i + 1}`,
      },
      body: JSON.stringify({ description: `Direct mode feedback #${i + 1}` }),
    });
    assert.equal(res.status, 200);
  }
  const directLimited = await fetch(`${directServer.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "203.0.113.250",
      "x-real-ip": "198.51.100.250",
    },
    body: JSON.stringify({ description: "Direct mode spoofed fourth feedback" }),
  });
  assert.equal(directLimited.status, 429);
});

test("sanitizeUserFeedbackText and redactSensitiveText scrub quoted and escaped JSON secret keys without masking token counts", async (t) => {
  const secrets = [
    "custom-json-api-key-9988",
    "my-super-secret-password-7766",
    "custom-opaque-token-5544",
    "custom-signing-secret-3322",
    "single-quoted-key-1122",
    "single-quoted-pass-3344",
    "single-quoted-tok-5566",
    "single-quoted-sec-7788",
    "escaped-val-quote-9900",
    "client-secret-value-4455",
    "escaped-json-key-6677",
    "escaped-json-pass-8899",
  ];

  const doubleQuoted = `{"apiKey": "${secrets[0]}", "password": "${secrets[1]}", "token": "${secrets[2]}", "secret": "${secrets[3]}", "model": "gpt-4o", "max_tokens": 16, "total_tokens": 500}`;
  const singleQuoted = `{'apiKey': '${secrets[4]}', 'password': '${secrets[5]}', 'token': '${secrets[6]}', 'secret': '${secrets[7]}'}`;
  const spacedAndEscapedValue = `{"api_key" : "val with \\"quoted\\" ${secrets[8]}", "clientSecret": "${secrets[9]}"}`;
  const escapedJson = `{\\"apiKey\\": \\"${secrets[10]}\\", \\"password\\": \\"${secrets[11]}\\"}`;
  const combined = [doubleQuoted, singleQuoted, spacedAndEscapedValue, escapedJson].join("\n");

  for (const scrubbed of [
    sanitizeUserFeedbackText(combined, 4000),
    redactSensitiveText(combined, [], 4000),
  ]) {
    for (const secret of secrets) {
      assert.equal(scrubbed.includes(secret), false, `secret leaked: ${secret}\noutput: ${scrubbed}`);
    }
    assert.match(scrubbed, /"model": "gpt-4o"/);
    assert.match(scrubbed, /"max_tokens": 16/);
    assert.match(scrubbed, /"total_tokens": 500/);
    assert.match(scrubbed, /\[REDACTED\]/);
  }

  // End-to-end check: submitBugFeedback emits sanitized envelope with zero custom JSON secrets.
  const dir = makeTempDir("anw-feedback-json-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { envelopes, transportFactory } = createMemoryTransport();
  const runtime = new ServerSentryRuntime({
    store: new LocalDiagnosticStore({ filePath: path.join(dir, "req.ndjson") }),
    resolveConfig: () => createTestConfig({ runtime: "server" }),
    transportFactory,
    useGlobalClient: false,
  });
  runtime.initialize();
  t.after(() => runtime.shutdown());

  const res = await runtime.submitBugFeedback({
    description: `Config snippet: ${doubleQuoted} ${singleQuoted}`,
    includeDiagnosticsSummary: false,
    source: "in_app_bug_form",
  });
  assert.equal(res.sent, true);
  assert.equal(envelopes.length, 1);
  const serialized = JSON.stringify(envelopes[0]);
  for (const secret of secrets.slice(0, 8)) {
    assert.equal(serialized.includes(secret), false, `feedback envelope leaked JSON secret: ${secret}`);
  }
  assert.match(serialized, /max_tokens/);
});

test("persistent and ephemeral Sentry clients report real transport delivery failures (4xx/5xx/network/empty) instead of false sent:true", async (t) => {
  const dir = makeTempDir("anw-transport-delivery-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const store = new LocalDiagnosticStore({ filePath: path.join(dir, "req.ndjson") });
  let nextBehavior = () => Promise.resolve({ statusCode: 200 });
  const persistentRuntime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ runtime: "server" }),
    transportFactory: () => ({
      send: (envelope) => nextBehavior(envelope),
      flush: async () => true,
    }),
    useGlobalClient: false,
  });
  persistentRuntime.initialize();
  t.after(() => persistentRuntime.shutdown());

  for (const [label, behavior] of [
    ["HTTP 400", () => Promise.resolve({ statusCode: 400 })],
    ["HTTP 429", () => Promise.resolve({ statusCode: 429 })],
    ["HTTP 500", () => Promise.resolve({ statusCode: 500 })],
    ["HTTP 502", () => Promise.resolve({ statusCode: 502 })],
    ["network reject", () => Promise.reject(new Error("ECONNREFUSED"))],
    ["empty backoff response", () => Promise.resolve({})],
  ]) {
    nextBehavior = behavior;
    const oneShot = await persistentRuntime.sendOneShotDiagnostic({
      source: "error_guidance",
      operation: `delivery_check_${label.replace(/[^a-z0-9]+/gi, "_").toLowerCase()}`,
    });
    assert.equal(oneShot.sent, false, `persistent sendOneShot should fail on ${label}`);
    assert.equal(oneShot.reason, "send_failed", `persistent sendOneShot reason on ${label}`);
    assert.equal(oneShot.eventId, null, `persistent sendOneShot eventId on ${label}`);

    const feedback = await persistentRuntime.submitBugFeedback({
      description: `Testing persistent client failure: ${label}`,
      includeDiagnosticsSummary: false,
    });
    assert.equal(feedback.sent, false, `persistent submitBugFeedback should fail on ${label}`);
    assert.equal(feedback.reason, "send_failed", `persistent submitBugFeedback reason on ${label}`);
    assert.equal(feedback.eventId, null, `persistent submitBugFeedback eventId on ${label}`);
  }

  // HTTP 200 succeeds on the same persistent client.
  nextBehavior = () => Promise.resolve({ statusCode: 200 });
  const okOneShot = await persistentRuntime.sendOneShotDiagnostic({ source: "error_guidance", operation: "delivery_check_ok" });
  assert.equal(okOneShot.sent, true);
  assert.match(okOneShot.eventId ?? "", /^[0-9a-f]{32}$/);
  const okFeedback = await persistentRuntime.submitBugFeedback({
    description: "Testing persistent client success after failures",
    includeDiagnosticsSummary: false,
  });
  assert.equal(okFeedback.sent, true);
  assert.match(okFeedback.eventId ?? "", /^[0-9a-f]{32}$/);

  // Concurrent isolation on the persistent client: first fails (500), second succeeds (200).
  let sendCount = 0;
  nextBehavior = async (envelope) => {
    sendCount += 1;
    const current = sendCount;
    const eventId = envelope?.[0]?.event_id;
    await new Promise((resolve) => setTimeout(resolve, current === 1 ? 30 : 5));
    if (current === 1) {
      return { statusCode: 500 };
    }
    assert.ok(eventId);
    return { statusCode: 200 };
  };
  const [firstConcurrent, secondConcurrent] = await Promise.all([
    persistentRuntime.sendOneShotDiagnostic({ source: "concurrent_fail", operation: "concurrent_op_1" }),
    persistentRuntime.sendOneShotDiagnostic({ source: "concurrent_ok", operation: "concurrent_op_2" }),
  ]);
  assert.equal(firstConcurrent.sent, false);
  assert.equal(firstConcurrent.reason, "send_failed");
  assert.equal(secondConcurrent.sent, true);
  assert.match(secondConcurrent.eventId ?? "", /^[0-9a-f]{32}$/);

  // Ephemeral client path (desktop default OFF): 500 / network error -> send_failed, preference stays OFF.
  let persistedPref = { enabled: false };
  let ephemeralBehavior = () => Promise.resolve({ statusCode: 500 });
  const ephemeralRuntime = new ServerSentryRuntime({
    store,
    resolveConfig: () => createTestConfig({ runtime: "desktop", release: "anwa-desktop@0.9.10" }),
    readTelemetryPreference: () => persistedPref,
    writeTelemetryPreference: (enabled) => {
      persistedPref = { enabled };
      return persistedPref;
    },
    transportFactory: () => ({
      send: (envelope) => ephemeralBehavior(envelope),
      flush: async () => true,
    }),
    useGlobalClient: false,
  });
  t.after(() => ephemeralRuntime.shutdown());

  const eph500 = await ephemeralRuntime.sendOneShotDiagnostic({ source: "error_guidance" });
  assert.equal(eph500.sent, false);
  assert.equal(eph500.reason, "send_failed");
  assert.equal(eph500.telemetryEnabled, false);
  assert.equal(persistedPref.enabled, false);

  ephemeralBehavior = () => Promise.reject(new Error("ETIMEDOUT"));
  const ephNetwork = await ephemeralRuntime.submitBugFeedback({
    description: "Testing ephemeral network failure",
    includeDiagnosticsSummary: false,
  });
  assert.equal(ephNetwork.sent, false);
  assert.equal(ephNetwork.reason, "send_failed");
  assert.equal(persistedPref.enabled, false);
});
