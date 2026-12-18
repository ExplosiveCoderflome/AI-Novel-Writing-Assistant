const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createApiFixture } = require("./isolatedApi.cjs");

test("a failing scenario neither inherits the caller's database and token nor leaves its API running", async t => {
  const parentDatabase = path.join(os.tmpdir(), "anw-must-not-open-" + randomUUID() + ".db");
  const parent = process.env;
  process.env = {
    ...parent,
    DATABASE_URL: "file:" + parentDatabase.replaceAll("\\", "/"),
    AI_NOVEL_ACCESS_TOKEN: "only-in-parent",
    AI_NOVEL_DEPLOYMENT: "demo-sandbox",
  };
  t.after(() => { process.env = parent; });

  const { withServer } = createApiFixture(t);
  const failure = new Error("deliberate scenario failure");
  let origin;
  await assert.rejects(withServer(async url => {
    origin = url;
    const unauthorized = await fetch(url + "/api/novels", {
      headers: { authorization: "Bearer only-in-parent", connection: "close" },
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(unauthorized.status, 401);
    await unauthorized.body.cancel();
    throw failure;
  }), error => error === failure);

  assert.equal(fs.existsSync(parentDatabase), false);
  await assert.rejects(fetch(origin + "/api/health", { signal: AbortSignal.timeout(3000) }),
    error => error.cause?.code === "ECONNREFUSED");
});
