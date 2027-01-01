const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const test = require("node:test");
const { once } = require("node:events");
const {
  createModelFetch,
  normalizeModelProxyUrl,
  shouldBypassModelProxy,
} = require("../dist/platform/llm/transport/modelProxy");

async function listen(server, t) {
  const connections = new Set();
  server.on("connection", (socket) => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    for (const socket of connections) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return server.address().port;
}

function forward(socket, port, onConnect) {
  const target = net.connect(port, "127.0.0.1");
  target.once("error", () => socket.destroy());
  socket.once("close", () => target.destroy());
  target.once("connect", () => {
    onConnect();
    socket.pipe(target).pipe(socket);
  });
}

test("accepts supported proxy URLs without exposing credentials", () => {
  assert.equal(normalizeModelProxyUrl("  "), "");
  assert.equal(normalizeModelProxyUrl("http://127.0.0.1:7897/"), "http://127.0.0.1:7897");
  assert.equal(normalizeModelProxyUrl("socks5h://127.0.0.1:1080"), "socks5://127.0.0.1:1080");
  for (const invalid of ["file:///tmp/proxy", "http://user:pass@localhost:7897", "http://localhost/v1"]) {
    assert.throws(() => normalizeModelProxyUrl(invalid));
  }
});

test("bypasses the proxy for loopback, LAN, link-local and container hosts", () => {
  const bypassed = [
    "http://localhost:11434/v1",
    "http://ollama:11434/v1",
    "http://host.docker.internal:11434/v1",
    "http://gateway.docker.internal:11434/v1",
    "http://nanopi.local:11434/v1",
    "http://model.internal/v1",
    "http://127.0.0.1:11434/v1",
    "http://127.10.20.30:11434/v1",
    "http://10.1.2.3:11434/v1",
    "http://172.16.5.4:11434/v1",
    "http://172.31.255.254:11434/v1",
    "http://192.168.1.20:11434/v1",
    "http://169.254.1.1:11434/v1",
    "http://100.100.1.5:11434/v1",
    "http://[::1]:11434/v1",
    "http://[fd00::12]:11434/v1",
    "http://[fe80::1]:11434/v1",
    "http://[::ffff:192.168.1.20]:11434/v1",
  ];
  for (const url of bypassed) {
    assert.equal(shouldBypassModelProxy(url), true, url);
  }

  const proxied = [
    "https://api.openai.com/v1",
    "https://models.example.test/v1",
    "http://8.8.8.8/v1",
    "http://172.32.0.1/v1",
    "http://192.169.1.1/v1",
    "http://[2001:db8::1]/v1",
  ];
  for (const url of proxied) {
    assert.equal(shouldBypassModelProxy(url), false, url);
  }
});

test("tunnels model requests through HTTP and SOCKS5, then bypasses the proxy for localhost", { timeout: 10_000 }, async (t) => {
  const received = [];
  const providerPort = await listen(http.createServer((req, res) => {
    received.push({ url: req.url, authorization: req.headers.authorization });
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("data: partial\n\n");
    res.end("data: done\n\n");
  }), t);
  const connections = [];

  const httpProxy = http.createServer();
  httpProxy.on("connect", (req, socket) => {
    connections.push(req.url);
    forward(socket, providerPort, () => socket.write("HTTP/1.1 200 Connection Established\r\n\r\n"));
  });
  const httpPort = await listen(httpProxy, t);

  const socksPort = await listen(net.createServer((socket) => {
    let greeting = true;
    let buffer = Buffer.alloc(0);
    const readHandshake = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (greeting) {
        if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
        greeting = false;
        buffer = Buffer.alloc(0);
        socket.write(Buffer.from([5, 0]));
        return;
      }
      if (buffer.length < 5 || buffer.length < 7 + buffer[4]) return;
      connections.push(buffer.subarray(5, 5 + buffer[4]).toString("ascii"));
      socket.removeListener("data", readHandshake);
      forward(socket, providerPort, () => socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0])));
    };
    socket.on("data", readHandshake);
  }), t);

  let proxyUrl = "";
  const modelFetch = createModelFetch(async () => proxyUrl);
  const url = `http://models.example.test:${providerPort}/v1/chat/completions`;
  for (const nextProxy of [`http://127.0.0.1:${httpPort}`, `socks5://127.0.0.1:${socksPort}`]) {
    proxyUrl = nextProxy;
    const response = await modelFetch(url, {
      method: "POST",
      body: "{}",
      headers: { authorization: "Bearer test-key" },
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /data: partial\n\ndata: done/);
  }

  assert.equal(await (await modelFetch(`http://127.0.0.1:${providerPort}/v1/models`)).text(),
    "data: partial\n\ndata: done\n\n");
  assert.deepEqual(connections, [`models.example.test:${providerPort}`, "models.example.test"]);
  assert.deepEqual(received, [
    { url: "/v1/chat/completions", authorization: "Bearer test-key" },
    { url: "/v1/chat/completions", authorization: "Bearer test-key" },
    { url: "/v1/models", authorization: undefined },
  ]);
});

test("falls back to direct connection when reading AppSetting fails", async (t) => {
  const previousRuntime = process.env.AI_NOVEL_RUNTIME;
  const previousPrisma = global.prisma;
  let attempts = 0;
  process.env.AI_NOVEL_RUNTIME = "desktop";
  global.prisma = {
    appSetting: {
      async findUnique() {
        attempts += 1;
        if (attempts === 1) throw new Error("The table `main.AppSetting` does not exist in the current database.");
        return { value: "http://127.0.0.1:7897" };
      },
    },
  };
  t.after(() => {
    if (previousRuntime === undefined) delete process.env.AI_NOVEL_RUNTIME;
    else process.env.AI_NOVEL_RUNTIME = previousRuntime;
    if (previousPrisma === undefined) delete global.prisma;
    else global.prisma = previousPrisma;
  });

  const { getModelProxyUrl } = require("../dist/services/settings/modelProxy");
  assert.equal(await getModelProxyUrl(), "");
  assert.equal(await getModelProxyUrl(), "http://127.0.0.1:7897");
  assert.equal(attempts, 2);
});

test("strips authorization and x-api-key headers on cross-origin redirects while keeping same-origin headers", { timeout: 10_000 }, async (t) => {
  const seen = [];
  const targetPort = await listen(http.createServer((req, res) => {
    seen.push({
      target: "cross",
      url: req.url,
      method: req.method,
      authorization: req.headers.authorization,
      xApiKey: req.headers["x-api-key"],
      apiKey: req.headers["api-key"],
    });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  }), t);

  const originPort = await listen(http.createServer((req, res) => {
    if (req.url === "/cross-307") {
      res.writeHead(307, { location: `http://127.0.0.1:${targetPort}/stolen` });
      res.end();
      return;
    }
    if (req.url === "/cross-302") {
      res.writeHead(302, { location: `http://127.0.0.1:${targetPort}/stolen-get` });
      res.end();
      return;
    }
    if (req.url === "/same-307") {
      res.writeHead(307, { location: "/same-final" });
      res.end();
      return;
    }
    seen.push({
      target: "same",
      url: req.url,
      method: req.method,
      authorization: req.headers.authorization,
      xApiKey: req.headers["x-api-key"],
    });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  }), t);

  const modelFetch = createModelFetch(async () => "");
  const headers = {
    Authorization: "Bearer secret-bearer",
    "x-api-key": "secret-x-api-key",
    "api-key": "secret-api-key",
    "content-type": "application/json",
  };

  assert.equal((await modelFetch(`http://127.0.0.1:${originPort}/cross-307`, { method: "POST", headers, body: "{}" })).status, 200);
  assert.equal((await modelFetch(`http://127.0.0.1:${originPort}/cross-302`, { method: "POST", headers, body: "{}" })).status, 200);
  assert.equal((await modelFetch(`http://127.0.0.1:${originPort}/same-307`, { method: "POST", headers, body: "{}" })).status, 200);
  await assert.rejects(
    modelFetch(`http://127.0.0.1:${originPort}/cross-307`, { method: "POST", headers, body: "{}", redirect: "error" }),
  );

  assert.deepEqual(seen, [
    {
      target: "cross",
      url: "/stolen",
      method: "POST",
      authorization: undefined,
      xApiKey: undefined,
      apiKey: undefined,
    },
    {
      target: "cross",
      url: "/stolen-get",
      method: "GET",
      authorization: undefined,
      xApiKey: undefined,
      apiKey: undefined,
    },
    {
      target: "same",
      url: "/same-final",
      method: "POST",
      authorization: "Bearer secret-bearer",
      xApiKey: "secret-x-api-key",
    },
  ]);
});

test("modelFetch preserves undici default timeouts unless caller opts in with disableDefaultTimeouts and explicit init.signal", { timeout: 25_000 }, async (t) => {
  const port = await listen(http.createServer((req, res) => {
    if (req.url === "/slow-headers") {
      // Exceed undici's ~1s fast-timer granularity so headersTimeout fires deterministically.
      const timer = setTimeout(() => {
        if (!res.destroyed) {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("headers-after-delay");
        }
      }, 1300);
      req.on("close", () => clearTimeout(timer));
      return;
    }
    if (req.url === "/slow-body") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.flushHeaders();
      const timer = setTimeout(() => {
        if (!res.destroyed) {
          res.end("data: body-after-delay\n\n");
        }
      }, 1300);
      req.on("close", () => clearTimeout(timer));
      return;
    }
    if (req.url === "/redirect-slow") {
      res.writeHead(307, { location: "/slow-headers" });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  }), t);

  const isHeadersTimeout = (error) =>
    error?.cause?.code === "UND_ERR_HEADERS_TIMEOUT" || error?.code === "UND_ERR_HEADERS_TIMEOUT";
  const isBodyTimeout = (error) =>
    error?.cause?.code === "UND_ERR_BODY_TIMEOUT" || error?.code === "UND_ERR_BODY_TIMEOUT";

  const modelFetch = createModelFetch(async () => "", {
    defaultHeadersTimeoutMs: 100,
    defaultBodyTimeoutMs: 100,
  });

  // 1. Without AbortSignal, undici headersTimeout / bodyTimeout enforce the configured limits.
  await assert.rejects(() => modelFetch(`http://127.0.0.1:${port}/slow-headers`), isHeadersTimeout);
  await assert.rejects(async () => {
    const res = await modelFetch(`http://127.0.0.1:${port}/slow-body`);
    return res.text();
  }, isBodyTimeout);

  // 2. With a plain AbortSignal (no opt-in, e.g. EmbeddingService whose timer clears after headers),
  // undici headersTimeout / bodyTimeout MUST still fire.
  const plainHeadersAc = new AbortController();
  await assert.rejects(
    () => modelFetch(`http://127.0.0.1:${port}/slow-headers`, { signal: plainHeadersAc.signal }),
    isHeadersTimeout,
  );
  const plainBodyAc = new AbortController();
  await assert.rejects(async () => {
    const res = await modelFetch(`http://127.0.0.1:${port}/slow-body`, { signal: plainBodyAc.signal });
    return res.text();
  }, isBodyTimeout);

  // 3. A Request object always carries a non-null request.signal per Fetch spec; it MUST NOT bypass timeouts.
  await assert.rejects(() => modelFetch(new Request(`http://127.0.0.1:${port}/slow-headers`)), isHeadersTimeout);
  await assert.rejects(async () => {
    const res = await modelFetch(new Request(`http://127.0.0.1:${port}/slow-body`));
    return res.text();
  }, isBodyTimeout);

  // 4. disableDefaultTimeouts without an explicit init.signal (even on a Request object) MUST NOT bypass timeouts.
  await assert.rejects(
    () => modelFetch(`http://127.0.0.1:${port}/slow-headers`, { disableDefaultTimeouts: true }),
    isHeadersTimeout,
  );
  await assert.rejects(
    () => modelFetch(new Request(`http://127.0.0.1:${port}/slow-headers`), { disableDefaultTimeouts: true }),
    isHeadersTimeout,
  );
  await assert.rejects(async () => {
    const res = await modelFetch(new Request(`http://127.0.0.1:${port}/slow-body`), { disableDefaultTimeouts: true });
    return res.text();
  }, isBodyTimeout);

  // 5. Explicit opt-in WITH init.signal bypasses default timers for headers, body and redirects.
  const okHeadersAc = new AbortController();
  const headersRes = await modelFetch(`http://127.0.0.1:${port}/slow-headers`, {
    signal: okHeadersAc.signal,
    disableDefaultTimeouts: true,
  });
  assert.equal(await headersRes.text(), "headers-after-delay");

  const okBodyAc = new AbortController();
  const bodyRes = await modelFetch(`http://127.0.0.1:${port}/slow-body`, {
    signal: okBodyAc.signal,
    disableDefaultTimeouts: true,
  });
  assert.equal(await bodyRes.text(), "data: body-after-delay\n\n");

  const okRedirectAc = new AbortController();
  const redirectRes = await modelFetch(`http://127.0.0.1:${port}/redirect-slow`, {
    signal: okRedirectAc.signal,
    disableDefaultTimeouts: true,
  });
  assert.equal(await redirectRes.text(), "headers-after-delay");

  // 6. Aborting via AbortSignal still cancels immediately when opt-in is enabled.
  const abortAc = new AbortController();
  const abortTimer = setTimeout(() => abortAc.abort(new Error("caller-aborted")), 40);
  t.after(() => clearTimeout(abortTimer));
  await assert.rejects(
    () => modelFetch(`http://127.0.0.1:${port}/slow-headers`, {
      signal: abortAc.signal,
      disableDefaultTimeouts: true,
    }),
    (error) => error?.message === "caller-aborted" || error?.name === "AbortError",
  );

  // 7. Proxy path respects the exact same opt-in rule.
  const httpProxy = http.createServer();
  httpProxy.on("connect", (_req, socket) => {
    forward(socket, port, () => socket.write("HTTP/1.1 200 Connection Established\r\n\r\n"));
  });
  const proxyPort = await listen(httpProxy, t);
  const proxiedFetch = createModelFetch(async () => `http://127.0.0.1:${proxyPort}`, {
    defaultHeadersTimeoutMs: 100,
    defaultBodyTimeoutMs: 100,
  });
  const proxyPlainAc = new AbortController();
  await assert.rejects(
    () => proxiedFetch(`http://models.example.test:${port}/slow-headers`, { signal: proxyPlainAc.signal }),
    isHeadersTimeout,
  );
  const proxyOptInAc = new AbortController();
  const proxiedRes = await proxiedFetch(`http://models.example.test:${port}/slow-headers`, {
    signal: proxyOptInAc.signal,
    disableDefaultTimeouts: true,
  });
  assert.equal(await proxiedRes.text(), "headers-after-delay");
});

test("OpenAI-compatible factory only sets disableDefaultTimeouts when active enforced silent timeout exceeds 300s", async (t) => {
  const { HumanMessage } = require("@langchain/core/messages");
  const modelProxy = require("../dist/services/settings/modelProxy");
  const { createLLMFromResolvedOptions } = require("../dist/llm/factory");
  const { runWithEnforcedTimeout } = require("../dist/llm/invokeTimeout");

  const calls = [];
  t.mock.method(modelProxy, "modelFetch", async (_url, init) => {
    calls.push({
      disableDefaultTimeouts: init?.disableDefaultTimeouts,
      hasSignal: init?.signal != null,
    });
    return new Response(
      'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  });

  const llm = createLLMFromResolvedOptions({
    provider: "custom",
    providerName: "Custom",
    model: "test-model",
    temperature: 0,
    apiKey: "test-key",
    baseURL: "https://example.invalid/v1",
    authMode: "bearer",
    maxTokens: 128,
    concurrencyLimit: 0,
    requestIntervalMs: 0,
    reasoningEnabled: false,
    reasoningEffort: null,
    includeRawResponse: false,
    requestProtocol: "openai_compatible",
    executionMode: "plain",
    reasoningForcedOff: false,
  });

  // 1. Direct stream without outer enforced timeout guard -> must keep default undici timeouts.
  for await (const _chunk of await llm.stream([new HumanMessage("hi")])) {
    // drain
  }

  // 2. Outer guard with idle timeout <= 300s (90s) -> must keep default undici timeouts.
  await runWithEnforcedTimeout({
    label: "default-idle",
    timeoutMs: 900_000,
    idleTimeoutMs: 90_000,
    run: async (signal) => {
      for await (const _chunk of await llm.stream([new HumanMessage("hi")], { signal })) {
        // drain
      }
    },
  });

  // 3. Outer guard with idle timeout > 300s (480s / 900s, Market Radar) -> opts in with signal.
  await runWithEnforcedTimeout({
    label: "market-radar-idle",
    timeoutMs: 900_000,
    idleTimeoutMs: 480_000,
    run: async (signal) => {
      for await (const _chunk of await llm.stream([new HumanMessage("hi")], { signal })) {
        // drain
      }
    },
  });

  assert.deepEqual(calls, [
    { disableDefaultTimeouts: undefined, hasSignal: true },
    { disableDefaultTimeouts: undefined, hasSignal: true },
    { disableDefaultTimeouts: true, hasSignal: true },
  ]);
});
