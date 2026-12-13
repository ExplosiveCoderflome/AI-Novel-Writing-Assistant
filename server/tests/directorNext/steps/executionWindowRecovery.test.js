const test = require("node:test");
const assert = require("node:assert/strict");
const { createDirectorProductionOptions } = require("../../../dist/app/director/productionComposition");
const {
  AUTO_FILL_ROUTE_CHUNK_CHAPTERS,
  DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE,
  DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE,
  ensureExecutionWindowRoutes,
  executionWindow,
} = require("../../../dist/app/director/productionInputs");
const { AppError } = require("../../../dist/middleware/errorHandler");
const { domain, plan, artifactTypes, artifact, facts, contract: fixtureContract, runningControl } = require("../fixtures");
const { DirectorWorker, FactsLoader } = require("../../../dist/modules/director/application");

const options = createDirectorProductionOptions();
const baseLaunch = {
  storyInput: "主角在旧港追查父亲失踪真相",
  estimatedChapterCount: 20,
  worldMode: "skip",
  targetMode: "opening",
  provider: "openai",
  model: "gpt-5",
  executionRange: { from: 1, to: 10 },
};

function makeContext(range) {
  const contract = options.contractFactory({
    runId: "run-window-test",
    novelId: "novel-1",
    driver: "auto",
    stepIdsInScope: null,
    launchInput: { ...baseLaunch, executionRange: range },
  });
  return {
    runId: contract.runId,
    contract,
    facts: { artifacts: [], debts: [], stopSignal: null },
  };
}

function makeChapters(orders, prefix = "p") {
  return orders.map((chapterOrder, idx) => ({
    id: `${prefix}-${chapterOrder}-${idx}`,
    chapterOrder,
    title: `第${chapterOrder}章`,
  }));
}

test("ensureExecutionWindowRoutes auto-fills missing routes when authorized range exceeds the 5-chapter opening window", async () => {
  const context = makeContext({ from: 1, to: 10 });
  let workspace = {
    novelId: "novel-1",
    volumes: [{ id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters([1, 2, 3, 4, 5]) }],
  };
  const calls = [];
  const result = await ensureExecutionWindowRoutes(context, {
    volumes: { getVolumes: async () => workspace },
    routeService: {
      ensureRouteWindow: async (novelId, from, opts) => {
        calls.push({ novelId, from, min: opts.min, target: opts.target });
        workspace = {
          novelId: "novel-1",
          volumes: [{ id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) }],
        };
        return { availableRouteCount: 10, extended: true };
      },
    },
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { novelId: "novel-1", from: 6, min: 5, target: 5 });
  assert.equal(result.targets.length, 10);
  assert.deepEqual(result.executionRange, { startOrder: 1, endOrder: 10 });
});

test("ensureExecutionWindowRoutes bridges zero-match gap from last planned chapter to requested range", async () => {
  const context = makeContext({ from: 6, to: 8 });
  let workspace = {
    novelId: "novel-1",
    volumes: [{ id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters([1, 2, 3]) }],
  };
  const calls = [];
  const result = await ensureExecutionWindowRoutes(context, {
    volumes: { getVolumes: async () => workspace },
    routeService: {
      ensureRouteWindow: async (novelId, from, opts) => {
        calls.push({ novelId, from, min: opts.min, target: opts.target });
        workspace = {
          novelId: "novel-1",
          volumes: [{ id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters([1, 2, 3, 4, 5, 6, 7, 8]) }],
        };
        return { availableRouteCount: 5, extended: true };
      },
    },
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { novelId: "novel-1", from: 4, min: 5, target: 5 });
  assert.equal(result.targets.length, 3);
  assert.deepEqual(result.executionRange, { startOrder: 6, endOrder: 8 });
});

test("ensureExecutionWindowRoutes reports exact missing chapter ranges and guidance when auto-fill cannot complete", async () => {
  const context = makeContext({ from: 6, to: 8 });
  const workspace = {
    novelId: "novel-1",
    volumes: [{ id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters([1, 2, 3]) }],
  };
  await assert.rejects(
    () => ensureExecutionWindowRoutes(context, {
      volumes: { getVolumes: async () => workspace },
      routeService: {
        ensureRouteWindow: async () => {
          throw new AppError("未补出所需的连续章节路线，已保留原有规划，请从保存进度重试。", 422, {
            code: DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE,
          });
        },
      },
    }),
    (error) => {
      assert.equal(error.statusCode, 422);
      assert.equal(error.details?.code, DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE);
      assert.deepEqual(error.details?.missingOrders, [6, 7, 8]);
      assert.match(error.message, /授权范围缺少唯一的章节路线/);
      assert.match(error.message, /第 6—8 章/);
      assert.match(error.message, /节奏 \/ 拆章/);
      return true;
    },
  );
});

test("executionWindow and ensureExecutionWindowRoutes report duplicate chapter orders with conflicting volume names without auto-filling", async () => {
  const context = makeContext({ from: 1, to: 4 });
  const crossVolumeWorkspace = {
    novelId: "novel-1",
    volumes: [
      { id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters([1, 2, 3], "v1") },
      { id: "v2", sortOrder: 2, title: "入局", chapters: makeChapters([3, 4], "v2") },
    ],
  };
  let routeCalls = 0;
  await assert.rejects(
    () => ensureExecutionWindowRoutes(context, {
      volumes: { getVolumes: async () => crossVolumeWorkspace },
      routeService: {
        ensureRouteWindow: async () => {
          routeCalls += 1;
          return { availableRouteCount: 4, extended: false };
        },
      },
    }),
    (error) => {
      assert.equal(error.statusCode, 422);
      assert.equal(error.details?.code, DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE);
      assert.match(error.message, /授权范围缺少唯一的章节路线/);
      assert.match(error.message, /第 3 章/);
      assert.match(error.message, /第 1 卷《起风》/);
      assert.match(error.message, /第 2 卷《入局》/);
      assert.match(error.message, /节奏 \/ 拆章/);
      return true;
    },
  );
  assert.equal(routeCalls, 0);

  const sameVolumeWorkspace = {
    novelId: "novel-1",
    volumes: [
      { id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters([1, 2, 2, 3, 4], "v1") },
    ],
  };
  assert.throws(
    () => executionWindow(context, sameVolumeWorkspace),
    (error) => {
      assert.equal(error.statusCode, 422);
      assert.equal(error.details?.code, DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE);
      assert.match(error.message, /第 2 章/);
      assert.match(error.message, /重复出现 2 次/);
      return true;
    },
  );
});

test("worker persists structured route failure code and paused projection exposes chapter-routes navigation action", async () => {
  const events = [];
  let control = runningControl({ status: "running", cursorStepId: "chapter_detail_bundle", version: 2 });
  const runContract = fixtureContract({ novelId: "novel-42", runId: "run-route-pause" });
  const missingError = Object.assign(
    new Error("授权范围缺少唯一的章节路线：第 6—10 章尚未生成章节路线。请前往本书「节奏 / 拆章」规划页补齐对应章节路线后再继续。"),
    { statusCode: 422, details: { code: DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE } },
  );

  const worker = new DirectorWorker({
    runRepository: {
      listLeaseCandidates: async () => [runContract.runId],
      acquireLease: async () => true,
      heartbeat: async () => true,
      getContract: async () => runContract,
      getControl: async () => control,
      transition: async (_runId, action, version) => {
        if (action.type === "pause") {
          control = { ...control, status: "paused", pause: action.pause, version: version + 1 };
        }
        return control;
      },
    },
    executor: {
      runOnce: async () => {
        throw missingError;
      },
    },
    runtime: {
      workerId: () => "test-worker",
      nextId: () => "lease-1",
      now: () => new Date("2026-12-13T12:00:00Z"),
      leaseExpiresAt: (at) => new Date(at.getTime() + 60_000),
    },
    eventLog: {
      list: async () => events,
      append: async (event) => {
        events.push(event);
      },
    },
    recoveryPolicy: { maxAttempts: () => 0 },
  });

  await worker.tick();
  assert.equal(control.status, "paused");
  assert.equal(control.pause?.reason, "execution_retry_budget_exhausted");

  const loader = new FactsLoader({
    runRepository: {
      getContract: async () => runContract,
      getControl: async () => control,
    },
    artifactLedger: { listByNovel: async () => [artifact("novel_seed")] },
    qualityDebtRepository: { listByNovel: async () => [] },
    eventLog: { list: async () => events },
  });
  const loaded = await loader.load(runContract.runId);
  assert.equal(loaded.executionFailureCode, DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE);

  const missingView = domain.project({
    contract: loaded.contract,
    control: loaded.control,
    plan,
    facts: loaded.facts,
    executionFailure: loaded.executionFailure,
    executionFailureCode: loaded.executionFailureCode,
    artifactTypes,
    sourceRoute: "/lab/director/novel-42",
  });
  assert.match(missingView.headline, /缺少章节路线/);
  assert.match(missingView.detail, /第 6—10 章/);
  assert.match(missingView.nextActionGuidance, /节奏 \/ 拆章/);
  const navAction = missingView.availableActions.find((action) => action.id === "open_chapter_routes");
  assert.ok(navAction);
  assert.equal(navAction.kind, "navigate");
  assert.equal(navAction.primary, true);
  assert.equal(navAction.target, "/novels/novel-42/edit?stage=structured");
  assert.ok(missingView.availableActions.some((action) => action.command === "resume"));
  assert.ok(missingView.availableActions.some((action) => action.command === "cancel"));

  const duplicateView = domain.project({
    contract: runContract,
    control,
    plan,
    facts: facts([artifact("novel_seed")]),
    executionFailure: "授权范围缺少唯一的章节路线：第 3 章在「第 1 卷《起风》、第 2 卷《入局》」中重复出现。",
    executionFailureCode: DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE,
    artifactTypes,
    sourceRoute: "/lab/director/novel-42",
  });
  assert.match(duplicateView.headline, /重复章序/);
  assert.match(duplicateView.nextActionGuidance, /清理冲突的重复章序/);
  assert.ok(duplicateView.availableActions.some((action) => action.target === "/novels/novel-42/edit?stage=structured"));
});

test("registered chapter_detail_bundle step triggers route auto-fill before building chapter targets", async () => {
  const { NovelVolumeService } = require("../../../dist/services/novel/volume/NovelVolumeService");
  const { ChapterRouteWindowService } = require("../../../dist/services/novel/planning/ChapterRouteWindowService");
  const originals = {
    getVolumes: NovelVolumeService.prototype.getVolumes,
    generateVolumes: NovelVolumeService.prototype.generateVolumes,
    ensureRouteWindow: ChapterRouteWindowService.prototype.ensureRouteWindow,
  };
  const context = makeContext({ from: 1, to: 7 });
  let workspace = {
    novelId: "novel-1",
    volumes: [{ id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters([1, 2, 3, 4, 5]) }],
  };
  const ensureCalls = [];
  const detailCalls = [];
  NovelVolumeService.prototype.getVolumes = async () => workspace;
  ChapterRouteWindowService.prototype.ensureRouteWindow = async (novelId, from, opts) => {
    ensureCalls.push({ novelId, from, min: opts.min, target: opts.target });
    workspace = {
      novelId: "novel-1",
      volumes: [{ id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters([1, 2, 3, 4, 5, 6, 7]) }],
    };
    return { availableRouteCount: 7, extended: true };
  };
  NovelVolumeService.prototype.generateVolumes = async (_novelId, input) => {
    detailCalls.push(input.targetChapterId);
    throw new Error("detail-step-reached");
  };
  try {
    await assert.rejects(
      () => options.stepRegistry.get("chapter_detail_bundle")(context),
      /detail-step-reached/,
    );
    assert.equal(ensureCalls.length, 1);
    assert.deepEqual(ensureCalls[0], { novelId: "novel-1", from: 6, min: 2, target: 2 });
    assert.equal(detailCalls.length, 1);
    assert.equal(detailCalls[0], "p-1-0");
  } finally {
    NovelVolumeService.prototype.getVolumes = originals.getVolumes;
    NovelVolumeService.prototype.generateVolumes = originals.generateVolumes;
    ChapterRouteWindowService.prototype.ensureRouteWindow = originals.ensureRouteWindow;
  }
});

test("ensureExecutionWindowRoutes chunks long full-book route auto-fill, stops on no progress, and preserves DB duplicate chapter orders", async () => {
  const fullBookContract = options.contractFactory({
    runId: "run-full-book-80",
    novelId: "novel-1",
    driver: "auto",
    stepIdsInScope: null,
    launchInput: { ...baseLaunch, estimatedChapterCount: 80, executionRange: { from: 1, to: 80 } },
  });
  const fullBookContext = { runId: fullBookContract.runId, contract: fullBookContract, facts: { artifacts: [], debts: [], stopSignal: null } };
  let plannedCount = 5;
  const makePlannedWorkspace = (count) => ({
    novelId: "novel-1",
    volumes: [{ id: "v1", sortOrder: 1, title: "起风", chapters: makeChapters(Array.from({ length: count }, (_, i) => i + 1)) }],
  });
  const chunkCalls = [];
  const fullResult = await ensureExecutionWindowRoutes(fullBookContext, {
    volumes: { getVolumes: async () => makePlannedWorkspace(plannedCount) },
    routeService: {
      ensureRouteWindow: async (novelId, from, opts) => {
        chunkCalls.push({ novelId, from, min: opts.min, target: opts.target });
        plannedCount = Math.min(80, from + opts.target - 1);
        return { availableRouteCount: opts.target, extended: true };
      },
    },
  });
  assert.equal(AUTO_FILL_ROUTE_CHUNK_CHAPTERS, 30);
  assert.deepEqual(chunkCalls, [
    { novelId: "novel-1", from: 6, min: 30, target: 30 },
    { novelId: "novel-1", from: 36, min: 30, target: 30 },
    { novelId: "novel-1", from: 66, min: 15, target: 15 },
  ]);
  assert.equal(fullResult.targets.length, 80);
  assert.deepEqual(fullResult.executionRange, { startOrder: 1, endOrder: 80 });

  // No-progress chunk must stop immediately rather than looping forever.
  const stalledWorkspace = makePlannedWorkspace(3);
  let stalledCalls = 0;
  await assert.rejects(
    () => ensureExecutionWindowRoutes(fullBookContext, {
      volumes: { getVolumes: async () => stalledWorkspace },
      routeService: {
        ensureRouteWindow: async () => {
          stalledCalls += 1;
          return { availableRouteCount: 0, extended: false };
        },
      },
    }),
    (error) => {
      assert.equal(error.statusCode, 422);
      assert.equal(error.details?.code, DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE);
      assert.match(error.message, /第 4—80 章/);
      return true;
    },
  );
  assert.equal(stalledCalls, 1);

  const dupContext = makeContext({ from: 4, to: 6 });
  await assert.rejects(
    () => ensureExecutionWindowRoutes(dupContext, {
      volumes: { getVolumes: async () => stalledWorkspace },
      routeService: {
        ensureRouteWindow: async () => {
          throw new AppError(
            "小说存在重复章序（第 3 章），不能自动补齐路线。请前往本书「节奏 / 拆章」规划页清理重复章序后再继续。",
            422,
            { code: DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE, duplicateOrders: [3] },
          );
        },
      },
    }),
    (error) => {
      assert.equal(error.statusCode, 422);
      assert.equal(error.details?.code, DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE);
      assert.deepEqual(error.details?.duplicateOrders, [3]);
      assert.match(error.message, /^授权范围缺少唯一的章节路线：/);
      assert.match(error.message, /第 3 章/);
      assert.match(error.message, /重复章序/);
      return true;
    },
  );
});
