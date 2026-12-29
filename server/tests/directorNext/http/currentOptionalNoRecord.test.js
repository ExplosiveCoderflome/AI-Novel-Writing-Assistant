const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const { mountDirectorNext } = require("../../../dist/modules/director/http");
const { errorHandler } = require("../../../dist/middleware/errorHandler");

async function withServer(deps, run) {
  const app = express();
  app.use(express.json());
  mountDirectorNext(app, deps);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    return await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

function deps(overrides = {}) {
  return {
    commandService: {
      execute: async () => ({ runId: "run-1", controlVersion: 0, commandId: "cmd-1", replayed: false }),
    },
    projectionService: {
      get: async (runId) => ({ runId, novelId: "novel-1", mode: "running", driver: "auto", headline: "正在推进创作", detail: null, progress: { done: 1, total: 4, source: "artifact_ledger" }, debts: { count: 0, chapterOrders: [] }, availableActions: [], sourceRoute: "/novels/novel-1/edit", sourceTrace: { controlStatus: "running", controlVersion: 0, pauseKind: null, planVersion: "p1" } }),
    },
    runRepository: {
      findActiveRunIdByNovel: async () => "run-1",
      listRunIds: async () => ["run-1"],
    },
    eventLog: { list: async () => [{ seq: 1, type: "run_opened", payload: {}, createdAt: new Date("2026-10-01T00:00:00.000Z") }] },
    ...overrides,
  };
}

function novelWithoutRun() {
  return deps({
    runRepository: { findActiveRunIdByNovel: async () => null, listRunIds: async () => [] },
  });
}

async function get(base, path) {
  const response = await fetch(base + path);
  return { status: response.status, body: await response.json() };
}

test("current lookup answers 200 with null data when optional is requested for a novel without any run", async () => {
  await withServer(novelWithoutRun(), async (base) => {
    for (const flag of ["1", "true"]) {
      const { status, body } = await get(base, `/api/director-next/novels/novel-1/current?optional=${flag}`);
      assert.equal(status, 200, `optional=${flag} should not surface a 404 for a fresh novel`);
      assert.deepEqual(body, { success: true, data: null, message: "当前没有进行中的创作。" });
    }
  });
});

test("current lookup keeps the 404 contract when optional is absent", async () => {
  await withServer(novelWithoutRun(), async (base) => {
    const { status, body } = await get(base, "/api/director-next/novels/novel-1/current");
    assert.equal(status, 404);
    assert.equal(body.success, false);
    assert.equal(body.error, "这本小说没有创作记录。");
    assert.equal(body.uiMessage.key, "serviceErrors:routeNoBookHistory");
  });
});

test("optional lookup still returns the projection when the novel has a run", async () => {
  await withServer(deps(), async (base) => {
    const { status, body } = await get(base, "/api/director-next/novels/novel-1/current?optional=1");
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.runId, "run-1");
    assert.equal(body.message, "当前创作已加载。");
  });
});

test("current lookup still validates the novel id with the optional flag", async () => {
  await withServer(novelWithoutRun(), async (base) => {
    const { status } = await get(base, "/api/director-next/novels/%20/current?optional=1");
    assert.equal(status, 400);
  });
});
