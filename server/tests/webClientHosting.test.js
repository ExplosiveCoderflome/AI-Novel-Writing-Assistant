const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { mountWebClient } = require("../dist/platform/deployment/webClient.js");

function listen(app) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Test server did not expose a TCP address."));
        return;
      }
      resolve({ server, url: `http://127.0.0.1:${address.port}` });
    });
  });
}

test("optional Web client hosting serves SPA routes while leaving API routes to the API pipeline", async (t) => {
  const clientDistDir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-web-client-"));
  t.after(() => fs.rmSync(clientDistDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(clientDistDir, "assets"));
  const packaged = '<!doctype html><html><head><title>LAN UI</title><script type="module" src="./assets/app.js"></script></head></html>';
  fs.writeFileSync(path.join(clientDistDir, "index.html"), packaged, "utf8");
  fs.writeFileSync(path.join(clientDistDir, "assets", "app.js"), "console.log('lan-ui')", "utf8");

  const previousClientDistDir = process.env.AI_NOVEL_CLIENT_DIST_DIR;
  process.env.AI_NOVEL_CLIENT_DIST_DIR = clientDistDir;
  t.after(() => {
    if (previousClientDistDir === undefined) delete process.env.AI_NOVEL_CLIENT_DIST_DIR;
    else process.env.AI_NOVEL_CLIENT_DIST_DIR = previousClientDistDir;
  });

  const app = express();
  app.get("/api/ping", (_req, res) => res.json({ ok: true }));
  assert.equal(mountWebClient(app), true);
  app.use((_req, res) => res.status(404).json({ ok: false }));
  const { server, url } = await listen(app);
  t.after(() => new Promise((resolve) => server.close(() => resolve())));

  const root = await fetch(`${url}/`);
  assert.equal(root.status, 200);
  assert.match(await root.text(), /LAN UI/);

  const nested = await fetch(`${url}/novels/demo/editor`);
  assert.equal(nested.status, 200);
  const page = await nested.text();
  assert.match(page, /LAN UI/);
  const base = new URL(page.match(/<base href="([^"]+)"/)[1], nested.url);
  const script = new URL(page.match(/src="([^"]+)"/)[1], base);
  assert.equal(script.pathname, "/assets/app.js");
  assert.match(await (await fetch(script)).text(), /console.log/);
  assert.equal(fs.readFileSync(path.join(clientDistDir, "index.html"), "utf8"), packaged);
  assert.equal((await fetch(url + "/assets/missing.js")).status, 404);

  const asset = await fetch(`${url}/assets/app.js`);
  assert.equal(asset.status, 200);
  assert.match(await asset.text(), /lan-ui/);

  const api = await fetch(`${url}/api/ping`);
  assert.equal(api.status, 200);
  assert.deepEqual(await api.json(), { ok: true });

  const missingApi = await fetch(`${url}/api/missing`);
  assert.equal(missingApi.status, 404);
  assert.deepEqual(await missingApi.json(), { ok: false });
});
