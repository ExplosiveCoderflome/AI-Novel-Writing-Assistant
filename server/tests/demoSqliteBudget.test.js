
"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {DemoSqliteAdapter} = require("../dist/platform/deployment/demo/sqlite");

test("Demo SQLite reconnect applies its writer limit and preserves an existing oversized database", async t => {
  const filename = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "demo-sqlite-limit-")), "fixture.db");
  const previous = process.env.AI_NOVEL_DEMO_DATABASE_BYTES;
  t.after(() => {
    if (previous === undefined) delete process.env.AI_NOVEL_DEMO_DATABASE_BYTES;
    else process.env.AI_NOVEL_DEMO_DATABASE_BYTES = previous;
  });
  const factory = new DemoSqliteAdapter({url: "file:" + filename});
  const query = (db, sql) => db.queryRaw({sql, args: [], argTypes: []});
  process.env.AI_NOVEL_DEMO_DATABASE_BYTES = "65536";
  let db = await factory.connect();
  try {
    await db.executeScript("CREATE TABLE saved (content TEXT); INSERT INTO saved VALUES ('manuscript');");
  } finally {await db.dispose();}
  const size = fs.statSync(filename).size;
  process.env.AI_NOVEL_DEMO_DATABASE_BYTES = "1";
  db = await factory.connect();
  try {
    assert.equal((await query(db, "SELECT content FROM saved")).rows[0][0], "manuscript");
    assert.equal((await query(db, "PRAGMA journal_mode")).rows[0][0], "delete");
    await assert.rejects(async () => db.executeScript("INSERT INTO saved VALUES (zeroblob(65536));"));
    assert.equal(Number((await query(db, "SELECT count(*) FROM saved")).rows[0][0]), 1);
    assert.equal((await query(db, "PRAGMA quick_check")).rows[0][0], "ok");
  } finally {await db.dispose();}
  assert.equal(fs.statSync(filename).size, size);
});
