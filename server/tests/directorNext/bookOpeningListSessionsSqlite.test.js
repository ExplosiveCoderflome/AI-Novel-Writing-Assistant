const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { require: loadTypeScript } = require("tsx/cjs/api");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "opening-list-sessions-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = loadTypeScript("../../src/db/prisma.ts", __filename);
const {
  BOOK_OPENING_LIST_SESSIONS_LIMIT,
  BookOpeningAgentService,
  bookOpeningScopeKey,
} = loadTypeScript("../../src/app/director/bookOpeningAgent/service.ts", __filename);

let clock = Date.UTC(2026, 0, 1);

async function seedSession(sessionId, turns) {
  for (let turn = 1; turn <= turns; turn += 1) {
    clock += 1000;
    await prisma.agentConversationTurn.create({
      data: {
        id: `${sessionId}_turn_${turn}`,
        scopeKey: bookOpeningScopeKey(sessionId),
        requestText: `${sessionId} 第 ${turn} 轮`,
        replyText: "好的",
        status: "completed",
        contextVersion: "ctx",
        createdAt: new Date(clock),
      },
    });
  }
}

test.after(async () => {
  await prisma.$disconnect();
});

test("listSessions keeps the 30 most recent sessions and counts all of their turns", async () => {
  await prisma.agentConversationTurn.deleteMany({});
  assert.equal(BOOK_OPENING_LIST_SESSIONS_LIMIT, 30);
  const totalSeeded = BOOK_OPENING_LIST_SESSIONS_LIMIT + 5;
  for (let index = 1; index <= totalSeeded; index += 1) {
    await seedSession(`s${String(index).padStart(2, "0")}`, 12);
  }
  const sessions = await new BookOpeningAgentService(prisma).listSessions();
  assert.equal(sessions.length, BOOK_OPENING_LIST_SESSIONS_LIMIT);
  assert.equal(sessions[0].sessionId, `s${String(totalSeeded).padStart(2, "0")}`);
  assert.equal(sessions[BOOK_OPENING_LIST_SESSIONS_LIMIT - 1].sessionId, "s06");
  assert.ok(sessions.every(session => session.turnCount === 12));
});

test("listSessions reports the full turn count of a long session next to short ones", async () => {
  await prisma.agentConversationTurn.deleteMany({});
  await seedSession("short-a", 1);
  await seedSession("short-b", 1);
  await seedSession("long", 150);
  const sessions = await new BookOpeningAgentService(prisma).listSessions();
  assert.deepEqual(sessions.map(session => session.sessionId), ["long", "short-b", "short-a"]);
  assert.equal(sessions[0].turnCount, 150);
});
