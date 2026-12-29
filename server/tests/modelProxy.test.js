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
