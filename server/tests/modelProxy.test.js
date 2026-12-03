const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const test = require("node:test");
const { once } = require("node:events");
const { createModelFetch, normalizeModelProxyUrl } = require("../dist/platform/llm/transport/modelProxy");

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
