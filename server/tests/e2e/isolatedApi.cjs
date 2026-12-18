const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Only the child imports production code. No inherited Prisma client, .env, API keys or test preloads.
async function serve() {
  assert.ok(process.send, "Run this fixture through createApiFixture");
  const root = process.cwd();
  assert.equal(process.env.AI_NOVEL_APP_DATA_DIR, root);
  assert.equal(process.env.DATABASE_URL, databaseUrl(root));
  // No outbound connections from the API, including background jobs. Incoming HTTP still uses real sockets.
  require("node:net").Socket.prototype.connect = () => { throw new Error("Outbound connections disabled in API tests"); };
  const { startServer } = require("../../dist/app");
  const { prisma } = require("../../dist/db/prisma");
  const api = await startServer({ host: "127.0.0.1", port: 0, allowLan: false });
  try {
    if (process.env.FIXTURE_BOOK_ID) {
      await prisma.novel.create({ data: { id: process.env.FIXTURE_BOOK_ID, title: "隔离验收", directorVersion: "v2" } });
    }
    if (process.connected) {
      const stopped = once(process, "disconnect");
      process.send({ port: api.port });
      await stopped;
    }
  } finally {
    await api.close();
    await prisma.$disconnect();
  }
}

function databaseUrl(root) {
  return "file:" + path.join(root, "acceptance.db").replaceAll("\\", "/");
}

function createApiFixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "anw-api-"));
  const bookId = randomUUID();
  const token = randomUUID();
  let firstBoot = true;
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("anw-api-"));
    fs.rmSync(root, { recursive: true, maxRetries: 3 });
  });

  async function withServer(scenario) {
    const child = fork(__filename, [], {
      execArgv: [], cwd: root, silent: true,
      env: {
        SystemRoot: process.env.SystemRoot, HOME: root, USERPROFILE: root, TEMP: root, TMP: root, TMPDIR: root,
        NODE_ENV: "test", AI_NOVEL_RUNTIME: "desktop", AI_NOVEL_APP_DATA_DIR: root,
        DATABASE_URL: databaseUrl(root), DOTENV_CONFIG_PATH: path.join(root, ".env"),
        ALLOW_LAN: "false", AI_NOVEL_ACCESS_TOKEN: token,
        ...(firstBoot ? { FIXTURE_BOOK_ID: bookId } : {}),
      },
    });
    let logs = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8").on("data", chunk => { logs = (logs + chunk).slice(-6000); });
    }
    // With fork + parent-initiated IPC disconnect, waiting for stdio close can hang on Windows.
    const exited = once(child, "exit");
    const deadline = setTimeout(() => child.kill("SIGKILL"), 90_000);
    try {
      const [{ port }] = await Promise.race([
        once(child, "message"),
        exited.then(() => { throw new Error("API exited before readiness:\n" + logs); }),
      ]);
      assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
      firstBoot = false;
      return await scenario("http://127.0.0.1:" + port, token);
    } finally {
      if (child.connected) child.disconnect();
      const shutdown = setTimeout(() => child.kill("SIGKILL"), 10_000);
      const [code, signal] = await exited
        .finally(() => { clearTimeout(deadline); clearTimeout(shutdown); });
      assert.equal(code, 0, "API process failed (" + (signal ?? code) + "):\n" + logs);
    }
  }
  return { bookId, withServer };
}

if (require.main === module) {
  serve().catch(error => { console.error(error); process.exit(1); });
}
module.exports = { createApiFixture };
