// TDD red/green suite: Nginx HTTP Basic Auth must not break cookie sessions or first-time login, and explicit Bearer/malformed failures must never fall back.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const { authMiddleware, establishAccessSession, isAccessAuthorized } = require("../dist/middleware/auth");
const healthRouter = require("../dist/routes/health").default;

const ENV_KEY = "AI_NOVEL_ACCESS_TOKEN";
const originalToken = process.env[ENV_KEY];
const validCookie = "ai_novel_access=test-secret";
const basicPayload = Buffer.from("proxy:user").toString("base64");
const basicHeader = `Basic ${basicPayload}`;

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
  app.use(express.json());
  app.use("/api", authMiddleware);
  app.post("/api/access/session", establishAccessSession);
  app.use("/api/health", healthRouter);
  app.get("/api/ping", (_req, res) => res.json({ success: true }));
  app.post("/api/ping", (_req, res) => res.json({ success: true }));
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
    ["multi-space Basic + valid cookie", { Authorization: `Basic   ${basicPayload}`, Cookie: validCookie }, 200],
    ["tab Basic + valid cookie", { Authorization: `Basic\t${basicPayload}`, Cookie: validCookie }, 200],
    ["lowercase basic + valid cookie among other cookies", {
      Authorization: `basic ${basicPayload}`,
      Cookie: `other=1; ${validCookie}; tail=2`,
    }, 200],
    ["empty Authorization header + valid cookie", { Authorization: "", Cookie: validCookie }, 200],
    ["Basic + missing cookie", { Authorization: basicHeader }, 401],
    ["Basic + wrong cookie", { Authorization: basicHeader, Cookie: "ai_novel_access=wrong-token" }, 401],
    ["Basic + malformed percent-encoded cookie", { Authorization: basicHeader, Cookie: "ai_novel_access=%E0%A4%A" }, 401],
    ["wrong Bearer + valid cookie", { Authorization: "Bearer wrong-token", Cookie: validCookie }, 401],
    ["empty Bearer + valid cookie", { Authorization: "Bearer ", Cookie: validCookie }, 401],
    ["Bearer keyword only + valid cookie", { Authorization: "Bearer", Cookie: validCookie }, 401],
    ["Digest + valid cookie", { Authorization: 'Digest username="user", realm="realm"', Cookie: validCookie }, 401],
    ["malformed Token + valid cookie", { Authorization: "Token abc", Cookie: validCookie }, 401],
    ["malformed Basic without value + valid cookie", { Authorization: "Basic", Cookie: validCookie }, 401],
    ["malformed Basic illegal chars + valid cookie", { Authorization: "Basic not-base64!!!", Cookie: validCookie }, 401],
    ["malformed Basic multiple segments + valid cookie", { Authorization: "Basic foo bar", Cookie: validCookie }, 401],
    ["malformed Basic padding only + valid cookie", { Authorization: "Basic ===", Cookie: validCookie }, 401],
    ["composite Basic and wrong Bearer + valid cookie", { Authorization: `${basicHeader}, Bearer wrong`, Cookie: validCookie }, 401],
    ["composite Basic and valid Bearer without cookie", { Authorization: `${basicHeader}, Bearer test-secret` }, 401],
    ["composite Basic and valid Bearer + valid cookie", { Authorization: `${basicHeader}, Bearer test-secret`, Cookie: validCookie }, 401],
    ["BasicX prefix + valid cookie", { Authorization: `BasicX ${basicPayload}`, Cookie: validCookie }, 401],
    ["no Authorization + valid cookie", { Cookie: validCookie }, 200],
    ["valid Bearer without cookie", { Authorization: "Bearer test-secret" }, 200],
    ["multi-space valid Bearer without cookie", { Authorization: "Bearer   test-secret" }, 200],
    ["tab valid Bearer without cookie", { Authorization: "Bearer\ttest-secret" }, 200],
    ["valid Bearer + wrong cookie", { Authorization: "Bearer test-secret", Cookie: "ai_novel_access=wrong-token" }, 200],
    ["lowercase valid bearer", { Authorization: "bearer test-secret" }, 200],
    ["wrong cookie only", { Cookie: "ai_novel_access=wrong-token" }, 401],
  ];
  for (const [name, headers, expected] of cases) {
    assert.equal(await status(headers), expected, name);
  }
});

test("/api/health reports accessAuthorized consistently under proxy Basic Auth", async () => {
  const cases = [
    ["Basic + valid cookie", { Authorization: basicHeader, Cookie: validCookie }, true],
    ["Basic without cookie", { Authorization: basicHeader }, false],
    ["malformed Basic + valid cookie", { Authorization: "Basic not-base64!!!", Cookie: validCookie }, false],
    ["wrong Bearer + valid cookie", { Authorization: "Bearer wrong-token", Cookie: validCookie }, false],
  ];
  for (const [name, headers, expected] of cases) {
    const response = await fetch(`${base}/api/health`, { headers });
    assert.equal(response.status, 200, name);
    const body = await response.json();
    assert.equal(body.data.accessAuthorized, expected, name);
  }
});

test("first-time login via POST /api/access/session JSON body works behind proxy Basic Auth without weakening precedence", async () => {
  // First-time login behind reverse proxy Basic Auth (no cookie yet)
  const login = await fetch(`${base}/api/access/session`, {
    method: "POST",
    headers: { Authorization: basicHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ token: "test-secret" }),
  });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("set-cookie");
  assert.ok(setCookie);
  assert.match(setCookie, /^ai_novel_access=test-secret;/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Path=\/api/);
  const cookiePair = setCookie.split(";")[0];

  const pingAfterLogin = await fetch(`${base}/api/ping`, {
    headers: { Authorization: basicHeader, Cookie: cookiePair },
  });
  assert.equal(pingAfterLogin.status, 200);

  const healthAfterLogin = await fetch(`${base}/api/health`, {
    headers: { Authorization: basicHeader, Cookie: cookiePair },
  });
  assert.equal(healthAfterLogin.status, 200);
  assert.equal((await healthAfterLogin.json()).data.accessAuthorized, true);

  // Direct non-proxy login with JSON body
  const directLogin = await fetch(`${base}/api/access/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: "test-secret" }),
  });
  assert.equal(directLogin.status, 200);
  assert.match(directLogin.headers.get("set-cookie") ?? "", /^ai_novel_access=test-secret;/);

  // Legacy Bearer login compatibility
  const bearerLogin = await fetch(`${base}/api/access/session`, {
    method: "POST",
    headers: { Authorization: "Bearer test-secret" },
  });
  assert.equal(bearerLogin.status, 200);
  assert.match(bearerLogin.headers.get("set-cookie") ?? "", /^ai_novel_access=test-secret;/);

  // Session refresh with Basic + valid cookie and no body
  const refresh = await fetch(`${base}/api/access/session`, {
    method: "POST",
    headers: { Authorization: basicHeader, Cookie: validCookie },
  });
  assert.equal(refresh.status, 200);

  // Wrong body token must fail and never set a cookie, even with a valid cookie
  for (const [name, cookie] of [["without cookie", undefined], ["with valid cookie", validCookie]]) {
    const res = await fetch(`${base}/api/access/session`, {
      method: "POST",
      headers: {
        Authorization: basicHeader,
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify({ token: "wrong" }),
    });
    assert.equal(res.status, 401, `wrong body token ${name}`);
    assert.equal(res.headers.get("set-cookie"), null, `no set-cookie for wrong body token ${name}`);
  }

  // Empty, whitespace, or non-string body tokens must fail even with a valid cookie
  for (const badToken of ["", "   ", 123, null]) {
    const res = await fetch(`${base}/api/access/session`, {
      method: "POST",
      headers: { Authorization: basicHeader, Cookie: validCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ token: badToken }),
    });
    assert.equal(res.status, 401, `invalid body token ${JSON.stringify(badToken)}`);
  }

  // Explicit wrong Bearer must never fall back to a valid JSON body token
  const wrongBearer = await fetch(`${base}/api/access/session`, {
    method: "POST",
    headers: { Authorization: "Bearer wrong-token", "Content-Type": "application/json" },
    body: JSON.stringify({ token: "test-secret" }),
  });
  assert.equal(wrongBearer.status, 401);

  // Malformed or composite Basic must never fall back to a valid JSON body token
  for (const badBasic of ["Basic not-base64!!!", `${basicHeader}, Bearer wrong`]) {
    const res = await fetch(`${base}/api/access/session`, {
      method: "POST",
      headers: { Authorization: badBasic, "Content-Type": "application/json" },
      body: JSON.stringify({ token: "test-secret" }),
    });
    assert.equal(res.status, 401, `bad Basic ${badBasic} with valid body token`);
  }

  // Non-session endpoint must never accept a JSON body token
  const nonSession = await fetch(`${base}/api/ping`, {
    method: "POST",
    headers: { Authorization: basicHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ token: "test-secret" }),
  });
  assert.equal(nonSession.status, 401);

  // Non-JSON Content-Type on session endpoint must not authenticate via unparsed text body
  const nonJson = await fetch(`${base}/api/access/session`, {
    method: "POST",
    headers: { Authorization: basicHeader, "Content-Type": "text/plain" },
    body: JSON.stringify({ token: "test-secret" }),
  });
  assert.equal(nonJson.status, 401);
});

test("isAccessAuthorized applies the same precedence and whitespace rules directly", () => {
  const req = (authorization, cookie, extras = {}) => ({
    get: (name) => (name.toLowerCase() === "authorization" ? authorization : undefined),
    headers: { ...(cookie !== undefined ? { cookie } : {}) },
    ...extras,
  });
  assert.equal(isAccessAuthorized(req(basicHeader, validCookie)), true);
  assert.equal(isAccessAuthorized(req(basicHeader, undefined)), false);
  assert.equal(isAccessAuthorized(req(basicHeader, "ai_novel_access=wrong-token")), false);
  assert.equal(isAccessAuthorized(req("Bearer wrong-token", validCookie)), false);
  assert.equal(isAccessAuthorized(req("Bearer ", validCookie)), false);
  assert.equal(isAccessAuthorized(req("Basic ", validCookie)), false);
  assert.equal(isAccessAuthorized(req("  Bearer test-secret  ", undefined)), true);
  assert.equal(isAccessAuthorized(req(`  Basic ${basicPayload}  `, validCookie)), true);
  assert.equal(isAccessAuthorized(req("Bearer   test-secret", undefined)), true);
  assert.equal(isAccessAuthorized(req("Bearer\ttest-secret", undefined)), true);
  assert.equal(isAccessAuthorized(req("Bearer test-secret\nfoo", undefined)), false);
  assert.equal(isAccessAuthorized(req("   ", validCookie)), true);
  assert.equal(isAccessAuthorized(req("", validCookie)), true);
  assert.equal(isAccessAuthorized(req("Basic not-base64!!!", validCookie)), false);
  assert.equal(isAccessAuthorized(req("Basic foo bar", validCookie)), false);
  assert.equal(isAccessAuthorized(req("Basic ===", validCookie)), false);
  assert.equal(isAccessAuthorized(req(`${basicHeader}, Bearer wrong`, validCookie)), false);
  assert.equal(isAccessAuthorized(req(undefined, validCookie)), true);
  assert.equal(isAccessAuthorized(req("Bearer test-secret", undefined)), true);
  assert.equal(isAccessAuthorized(req("Digest username=\"user\"", validCookie)), false);
});
