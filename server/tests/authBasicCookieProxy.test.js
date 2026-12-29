// TDD red/green suite: Nginx HTTP Basic Auth must not break cookie sessions, and explicit Bearer failures must never fall back.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const { authMiddleware, isAccessAuthorized } = require("../dist/middleware/auth");

const ENV_KEY = "AI_NOVEL_ACCESS_TOKEN";
const originalToken = process.env[ENV_KEY];
const validCookie = "ai_novel_access=test-secret";
const basicHeader = `Basic ${Buffer.from("proxy:user").toString("base64")}`;

test.before(() => {
  process.env[ENV_KEY] = "test-secret";
});
test.after(() => {
  if (originalToken === undefined) delete process.env[ENV_KEY];
  else process.env[ENV_KEY] = originalToken;
});

let base;
let server;
test.before(async () => {
  const app = express();
  app.use("/api", authMiddleware);
  app.get("/api/ping", (_req, res) => res.json({ success: true }));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => new Promise((resolve) => server.close(resolve)));

async function status(headers) {
  const response = await fetch(`${base}/api/ping`, { headers });
  return response.status;
}

test("Basic proxy authorization falls back to the session cookie without weakening explicit Bearer auth", async () => {
  const cases = [
    ["Basic + valid cookie", { Authorization: basicHeader, Cookie: validCookie }, 200],
    ["lowercase basic + valid cookie among other cookies", {
      Authorization: `basic ${Buffer.from("proxy:user").toString("base64")}`,
      Cookie: `other=1; ${validCookie}; tail=2`,
    }, 200],
    ["Basic + missing cookie", { Authorization: basicHeader }, 401],
    ["Basic + wrong cookie", { Authorization: basicHeader, Cookie: "ai_novel_access=wrong-token" }, 401],
    ["Basic + malformed percent-encoded cookie", { Authorization: basicHeader, Cookie: "ai_novel_access=%E0%A4%A" }, 401],
    ["wrong Bearer + valid cookie", { Authorization: "Bearer wrong-token", Cookie: validCookie }, 401],
    ["empty Bearer + valid cookie", { Authorization: "Bearer ", Cookie: validCookie }, 401],
    ["Bearer keyword only + valid cookie", { Authorization: "Bearer", Cookie: validCookie }, 401],
    ["Digest + valid cookie", { Authorization: 'Digest username="user", realm="realm"', Cookie: validCookie }, 401],
    ["malformed Token + valid cookie", { Authorization: "Token abc", Cookie: validCookie }, 401],
    ["malformed Basic without value + valid cookie", { Authorization: "Basic", Cookie: validCookie }, 401],
    ["BasicX prefix + valid cookie", { Authorization: `BasicX ${Buffer.from("proxy:user").toString("base64")}`, Cookie: validCookie }, 401],
    ["no Authorization + valid cookie", { Cookie: validCookie }, 200],
    ["valid Bearer without cookie", { Authorization: "Bearer test-secret" }, 200],
    ["valid Bearer + wrong cookie", { Authorization: "Bearer test-secret", Cookie: "ai_novel_access=wrong-token" }, 200],
    ["lowercase valid bearer", { Authorization: "bearer test-secret" }, 200],
    ["wrong cookie only", { Cookie: "ai_novel_access=wrong-token" }, 401],
  ];
  for (const [name, headers, expected] of cases) {
    assert.equal(await status(headers), expected, name);
  }
});

test("isAccessAuthorized applies the same precedence rules directly", () => {
  const req = (authorization, cookie) => ({
    get: (name) => (name.toLowerCase() === "authorization" ? authorization : undefined),
    headers: { ...(cookie !== undefined ? { cookie } : {}) },
  });
  assert.equal(isAccessAuthorized(req(basicHeader, validCookie)), true);
  assert.equal(isAccessAuthorized(req(basicHeader, undefined)), false);
  assert.equal(isAccessAuthorized(req(basicHeader, "ai_novel_access=wrong-token")), false);
  assert.equal(isAccessAuthorized(req("Bearer wrong-token", validCookie)), false);
  assert.equal(isAccessAuthorized(req(undefined, validCookie)), true);
  assert.equal(isAccessAuthorized(req("Bearer test-secret", undefined)), true);
  assert.equal(isAccessAuthorized(req("Digest username=\"user\"", validCookie)), false);
});
