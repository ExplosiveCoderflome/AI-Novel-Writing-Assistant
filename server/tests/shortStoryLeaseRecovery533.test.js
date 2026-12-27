const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript-legacy");
const { PrismaClient } = require("@prisma/client");
const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

const moduleRoot = path.resolve(__dirname, "../src/modules/novel/short-story");
const direction = {
  id: "d1", title: "租约恢复测试", premise: "调查失踪档案", coreExperience: "追查真相",
  protagonist: "林明", centralConflict: "线索被篡改", endingPromise: "找回原始档案", styleKeywords: ["紧凑"],
};
const storyPlan = {
  title: "租约恢复测试", targetWordCount: 3000, endingPromise: "找回原始档案",
  segments: [1, 2, 3].map((order) => ({ order, targetWordCount: 1000, purpose: "推进" + order })),
  causalContract: { fixedFacts: ["原始档案藏在地下室"] },
};
let prisma;
let tempDir;
let sequence = 0;

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "short-story-533-"));
  const url = initializeTemporarySqliteDatabase(tempDir, "fixture.db");
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
  await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "AppSetting" ("key" TEXT NOT NULL PRIMARY KEY, "value" TEXT NOT NULL, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)');
  require("../dist/db/prisma").prisma = prisma;
});
test.after(async () => {
  await prisma?.$disconnect();
  if (tempDir) {
    assert.equal(fs.realpathSync(path.dirname(tempDir)), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(tempDir).startsWith("short-story-533-"));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

async function fixture(segment2State = {}) {
  const id = "issue-533-" + ++sequence;
  const novel = await prisma.novel.create({ data: { title: id, narrativeForm: "short_story", targetWordCount: 3000 } });
  const task = await prisma.novelWorkflowTask.create({
    data: { novelId: novel.id, lane: "creation_studio", title: id, status: "running" },
  });
  const intent = await prisma.novelIntentVersion.create({
    data: {
      novelId: novel.id, workflowTaskId: task.id, version: 1, status: "active", source: "initial",
      originalExpression: "原始想法",
      structuredIntentJson: JSON.stringify({ understanding: "追查真相", recommendedTargetWordCount: 3000, directions: [direction] }),
      impactScopeJson: JSON.stringify({ selectedDirectionId: "d1" }),
    },
  });
  const saved = await prisma.shortStoryPlan.create({
    data: {
      novelId: novel.id, intentVersionId: intent.id, status: "writing", targetWordCount: 3000,
      endingPromise: storyPlan.endingPromise, structureJson: JSON.stringify(storyPlan),
      segments: {
        create: [
          { novelId: novel.id, order: 1, targetWordCount: 1000, status: "completed", content: "第一段已完成正文", qualityResultJson: JSON.stringify({ continuitySummary: "第一段摘要：主角拿到钥匙。" }) },
          { novelId: novel.id, order: 2, targetWordCount: 1000, status: "generating", content: "", ...segment2State },
          { novelId: novel.id, order: 3, targetWordCount: 1000, status: "pending", content: "" },
        ],
      },
    },
    include: { segments: { orderBy: { order: "asc" } } },
  });
  return { novel, task, saved };
}

function harness(generate, deps = {}) {
  const calls = [];
  const cache = new Map();
  const scheduled = [];
  const delayed = [];
  const intervalEvents = [];
  const trackedSetInterval = (fn, ms, ...args) => {
    const raw = setInterval(fn, ms, ...args);
    const event = { ms, unrefCalled: false, cleared: false, handle: raw };
    intervalEvents.push(event);
    const wrapped = {
      unref() {
        event.unrefCalled = true;
        return typeof raw.unref === "function" ? raw.unref() : wrapped;
      },
      ref() {
        return typeof raw.ref === "function" ? raw.ref() : wrapped;
      },
    };
    wrapped.__raw = raw;
    return wrapped;
  };
  const trackedClearInterval = (timer) => {
    const event = intervalEvents.find((item) => item.handle === (timer?.__raw ?? timer));
    if (event) event.cleared = true;
    clearInterval(timer?.__raw ?? timer);
  };
  class AppError extends Error { constructor(message, statusCode) { super(message); this.statusCode = statusCode; } }
  class Workflow {
    async markTaskRunning(id, input) {
      return prisma.novelWorkflowTask.update({ where: { id }, data: { status: "running", currentItemKey: input.itemKey, currentItemLabel: input.itemLabel } });
    }
    async markTaskFailed(id, message, input) {
      return prisma.novelWorkflowTask.update({ where: { id }, data: { status: "failed", lastError: message, currentItemKey: input.itemKey, currentItemLabel: input.itemLabel } });
    }
    async recordCheckpoint(id, input) {
      return prisma.novelWorkflowTask.update({
        where: { id },
        data: {
          status: input.checkpointType === "workflow_completed" ? "succeeded" : "waiting_approval",
          checkpointType: input.checkpointType, checkpointSummary: input.checkpointSummary, currentItemLabel: input.itemLabel,
        },
      });
    }
  }
  const prompts = require("../dist/prompting/prompts/shortStory/shortStory.prompts");
  const assets = Object.fromEntries(["shortStoryPlanPrompt", "shortStorySegmentWritePrompt", "shortStoryFullAuditPrompt", "shortStoryPatchRepairPrompt"].map((name) => [name, { id: name }]));
  assets.shortStoryProseBudget = prompts.shortStoryProseBudget;
  assets.shortStoryLengthAssessment = prompts.shortStoryLengthAssessment;
  function load(file) {
    file = path.resolve(file);
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} }; cache.set(file, module);
    const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const requireStub = (id) => {
      if (id.endsWith("/diagnostics/StructuredDiagnosticStore")) return { ...require("../dist/platform/llm/diagnostics/StructuredDiagnosticStore"), latestStructuredDiagnostic: async () => null, canRetryStructuredTask: async () => true };
      if (id.endsWith("/llm/compatibility")) return require("../dist/llm/compatibility");
      if (id.endsWith("/llm/structuredOutput")) return require("../dist/llm/structuredOutput");
      if (id === "@prisma/client" || id.startsWith("@ai-novel/shared/")) return require(id);
      if (id.endsWith("/director/NovelDirectorService")) return { NovelDirectorService: class {} };
      if (id.endsWith("/NovelCreateResourceRecommendationService")) return { novelCreateResourceRecommendationService: { resolveRequired: async () => ({ genreId: null, primaryStoryModeId: null }) } };
      if (id.endsWith("/workflow/novelWorkflow.shared")) return { parseSeedPayload: (raw) => JSON.parse(raw ?? "{}"), resumeTargetToRoute: () => "/create" };
      if (id.endsWith("/creation/creationIntent.prompts")) return { creationIntentInterpretPrompt: { id: "creationIntentInterpretPrompt" } };
      if (id.endsWith("/creation/shortStoryReference.prompts")) return { shortStoryReferenceExtractPrompt: { id: "shortStoryReferenceExtractPrompt" } };
      if (id === "../../writing-platform") return { supportsWritingPlatformForm: () => true, writingPlatformProfileService: { snapshot: async (platform) => ({ platform, profileVersion: 1, label: "测试平台", guidance: {} }) } };
      if (id === "node:crypto" || id === "zod") return require(id);
      if (id.endsWith("/bookAnalysis/shared/bookAnalysis.status")) return require("../dist/services/bookAnalysis/shared/bookAnalysis.status");
      if (id.endsWith("/db/prisma")) return { prisma };
      if (id.endsWith("/production/common")) return require("../dist/modules/production/common");
      if (id === "./shortStoryAuditPolicy") return require("../dist/modules/novel/short-story/application/shortStoryAuditPolicy");
      if (id.endsWith("/middleware/errorHandler")) return { AppError };
      if (id.endsWith("/core/promptRunner")) return {
        runStructuredPrompt: async (input) => {
          calls.push({ asset: input.asset.id, order: input.promptInput.segment?.order, previousContinuity: input.promptInput.previousContinuity });
          return { output: await generate(input) };
        },
      };
      if (id.endsWith("/shortStory/shortStory.prompts")) return assets;
      if (id.endsWith("/workflow/NovelWorkflowService")) {
        return deps.realWorkflow ? require("../dist/services/novel/workflow/NovelWorkflowService") : { NovelWorkflowService: Workflow };
      }
      if (id.endsWith("/storyMode/storyModeProfile")) return { buildStoryModePromptBlock: () => "", parseStoryModeProfileJson: () => null };
      if (id.endsWith("/services/styleEngine/StyleRuntimeResolver")) return { StyleRuntimeResolver: class { async resolve() { return { context: { compiledBlocks: { contract: null } } }; } } };
      if (id.startsWith(".")) {
        let resolved = path.resolve(path.dirname(file), id + ".ts");
        if (!fs.existsSync(resolved)) resolved = path.resolve(path.dirname(file), id, "index.ts");
        return load(resolved);
      }
      throw new Error("Unexpected dependency: " + id);
    };
    vm.runInNewContext(code, { module, exports: module.exports, require: requireStub, console, Date,
      setImmediate: (cb) => scheduled.push(cb), setInterval: trackedSetInterval, clearInterval: trackedClearInterval, setTimeout, clearTimeout }, { filename: file });
    return module.exports;
  }
  const Production = load(path.join(moduleRoot, "application/ShortStoryProductionService.ts")).ShortStoryProductionService;
  const production = new Production(deps);
  if (deps.captureSchedule) {
    production.schedule = (id) => scheduled.push(id);
    production.scheduleDelayed = (id, delayMs) => delayed.push({ id, delayMs });
  }
  return { production, calls, scheduled, delayed, intervalEvents };
}

test("#533 unexpired generating segment waits for lease without skipping to segment 3 or failing task, then finishes after lease expires", async () => {
  const h = harness(async (input) => {
    if (input.asset.id === "shortStoryFullAuditPrompt") return { decision: "accepted", summary: "全篇通过", issues: [] };
    return { content: `第${input.promptInput.segment.order}段正文`, continuitySummary: `第${input.promptInput.segment.order}段摘要：核心线索已推进。` };
  }, { segmentLeaseMs: 300, segmentHeartbeatMs: 100, captureSchedule: true });
  const f = await fixture();

  // Startup recovery delays instead of immediately scheduling while segment 2 lease is active
  await h.production.recoverPending();
  assert.equal(h.scheduled.includes(f.task.id), false);
  assert.ok(h.delayed.some((item) => item.id === f.task.id && item.delayMs > 0));

  // Direct run within lease also stops before segment 3, never fails task, and schedules delayed wake-up
  h.delayed.length = 0;
  await h.production.run(f.task.id);
  assert.equal(h.calls.length, 0, "must not call writer on segment 3 or full audit while segment 2 is still leased");
  const waitingTask = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: f.task.id } });
  assert.equal(waitingTask.status, "queued");
  assert.equal(waitingTask.lastError, null);
  assert.ok(h.delayed.some((item) => item.id === f.task.id));

  // Once the lease expires, running resumes segment 2 then segment 3 in order and succeeds
  await new Promise((resolve) => setTimeout(resolve, 360));
  await h.production.run(f.task.id);
  assert.deepEqual(h.calls.map((c) => `${c.asset}:${c.order ?? ""}`), [
    "shortStorySegmentWritePrompt:2",
    "shortStorySegmentWritePrompt:3",
    "shortStoryFullAuditPrompt:",
  ]);
  assert.equal(h.calls[1].previousContinuity, "第2段摘要：核心线索已推进。");
  const done = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: f.task.id } });
  assert.equal(done.status, "succeeded");
});

test("#533 long-running segment generation renews its lease heartbeat so another worker does not reclaim it prematurely", async () => {
  const f = await fixture({ status: "pending" });
  const h = harness(async (input) => {
    if (input.asset.id === "shortStorySegmentWritePrompt" && input.promptInput.segment.order === 2) {
      const before = (await prisma.shortStorySegment.findUniqueOrThrow({ where: { id: f.saved.segments[1].id } })).updatedAt;
      // Poll instead of a fixed sleep so full-suite load / delayed timers still
      // observe at least one successful lease renewal before the model returns.
      const deadline = Date.now() + 1500;
      let during = before;
      while (Date.now() < deadline && during.getTime() <= before.getTime()) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        during = (await prisma.shortStorySegment.findUniqueOrThrow({ where: { id: f.saved.segments[1].id } })).updatedAt;
      }
      assert.ok(during.getTime() > before.getTime(), "heartbeat must renew generating segment updatedAt during long model calls");
      return { content: "长耗时生成的第二段正文", continuitySummary: "第二段摘要：主角在地下室找到档案。" };
    }
    if (input.asset.id === "shortStoryFullAuditPrompt") return { decision: "accepted", summary: "通过", issues: [] };
    return { content: "第三段正文", continuitySummary: "第三段摘要：真相大白并圆满收束。" };
  }, { segmentLeaseMs: 800, segmentHeartbeatMs: 40 });

  await h.production.run(f.task.id);
  const done = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: f.task.id } });
  assert.equal(done.status, "succeeded");
  const rows = await prisma.shortStorySegment.findMany({ where: { planId: f.saved.id }, orderBy: { order: "asc" } });
  assert.deepEqual(rows.map((r) => r.content), ["第一段已完成正文", "长耗时生成的第二段正文", "第三段正文"]);
});

test("#533 expired generating segment is still immediately reclaimed and finished on recovery", async () => {
  const f = await fixture({ updatedAt: new Date(Date.now() - 10 * 60 * 1000) });
  const h = harness(async (input) => {
    if (input.asset.id === "shortStoryFullAuditPrompt") return { decision: "accepted", summary: "通过", issues: [] };
    return { content: `回收后第${input.promptInput.segment.order}段`, continuitySummary: `第${input.promptInput.segment.order}段摘要：回收并续写完成。` };
  }, { segmentLeaseMs: 5 * 60 * 1000, captureSchedule: true });

  await h.production.recoverPending();
  assert.ok(h.scheduled.includes(f.task.id));
  assert.equal(h.delayed.some((item) => item.id === f.task.id), false);

  await h.production.run(f.task.id);
  const done = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: f.task.id } });
  assert.equal(done.status, "succeeded");
});

test("#533 stale worker returning success or error after B reclaims and completes cannot overwrite prose or fail task", async () => {
  for (const staleFails of [false, true]) {
    const f = await fixture({ status: "pending" });
    let releaseStaleA;
    let staleAEntered;
    const staleAEnteredPromise = new Promise((resolve) => { staleAEntered = resolve; });
    const staleAGate = new Promise((resolve, reject) => {
      releaseStaleA = staleFails ? () => reject(new Error("stale worker A timeout")) : () => resolve();
    });

    // Worker A has heartbeat disabled (longer than lease) to simulate a stalled process whose lease expires
    const workerA = harness(async (input) => {
      if (input.asset.id === "shortStorySegmentWritePrompt" && input.promptInput.segment.order === 2) {
        staleAEntered();
        await staleAGate;
        return { content: "过期旧请求A的正文", continuitySummary: "过期旧请求A的摘要内容。" };
      }
      if (input.asset.id === "shortStoryFullAuditPrompt") return { decision: "accepted", summary: "通过", issues: [] };
      return { content: `旧A第${input.promptInput.segment.order}段`, continuitySummary: "旧A后续摘要内容。" };
    }, { segmentLeaseMs: 80, segmentHeartbeatMs: 60_000 });

    const workerB = harness(async (input) => {
      if (input.asset.id === "shortStoryFullAuditPrompt") return { decision: "accepted", summary: "B全篇通过", issues: [] };
      return { content: `新任务B第${input.promptInput.segment.order}段`, continuitySummary: `新任务B第${input.promptInput.segment.order}段摘要内容。` };
    }, { segmentLeaseMs: 80, segmentHeartbeatMs: 30 });

    const runA = workerA.production.run(f.task.id);
    await staleAEnteredPromise;

    // Wait for A's lease to expire, then Worker B reclaims segment 2 and completes the story
    await new Promise((resolve) => setTimeout(resolve, 120));
    await workerB.production.run(f.task.id);

    const afterBTask = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: f.task.id } });
    assert.equal(afterBTask.status, "succeeded");

    // Now unblock stale Worker A (either returning stale prose or throwing error)
    releaseStaleA();
    await runA;

    const finalTask = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: f.task.id } });
    assert.equal(finalTask.status, "succeeded", `stale worker (fails=${staleFails}) must never flip succeeded task to failed`);
    const rows = await prisma.shortStorySegment.findMany({ where: { planId: f.saved.id }, orderBy: { order: "asc" } });
    assert.deepEqual(rows.map((r) => r.content), ["第一段已完成正文", "新任务B第2段", "新任务B第3段"]);
    assert.deepEqual(rows.map((r) => r.status), ["completed", "completed", "completed"]);
    assert.equal(workerA.calls.filter((c) => c.order === 3).length, 0, "fenced worker A must stop and never generate segment 3");
  }
});

test("#533 stale worker returning while B is still actively generating cannot steal or fail B's segment", async () => {
  for (const staleFails of [false, true]) {
    const f = await fixture({ status: "pending" });
    let staleAEntered;
    let releaseStaleA;
    let bEntered;
    let releaseB;
    const staleAEnteredPromise = new Promise((resolve) => { staleAEntered = resolve; });
    const bEnteredPromise = new Promise((resolve) => { bEntered = resolve; });
    const staleAGate = new Promise((resolve, reject) => {
      releaseStaleA = staleFails ? () => reject(new Error("stale A error during B")) : () => resolve();
    });
    const bGate = new Promise((resolve) => { releaseB = resolve; });

    const workerA = harness(async (input) => {
      if (input.asset.id === "shortStorySegmentWritePrompt" && input.promptInput.segment.order === 2) {
        staleAEntered();
        await staleAGate;
        return { content: "过期A抢写正文", continuitySummary: "过期A抢写摘要内容。" };
      }
      return { content: "不应执行", continuitySummary: "不应执行摘要内容。" };
    }, { segmentLeaseMs: 80, segmentHeartbeatMs: 60_000 });

    const workerB = harness(async (input) => {
      if (input.asset.id === "shortStorySegmentWritePrompt" && input.promptInput.segment.order === 2) {
        bEntered();
        await bGate;
        return { content: "B正常完成第二段", continuitySummary: "B第二段完整摘要内容。" };
      }
      if (input.asset.id === "shortStoryFullAuditPrompt") return { decision: "accepted", summary: "通过", issues: [] };
      return { content: "B正常完成第三段", continuitySummary: "B第三段完整摘要内容。" };
    }, { segmentLeaseMs: 200, segmentHeartbeatMs: 50 });

    const runA = workerA.production.run(f.task.id);
    await staleAEnteredPromise;
    await new Promise((resolve) => setTimeout(resolve, 120));

    const runB = workerB.production.run(f.task.id);
    await bEnteredPromise;

    // Stale A resolves/rejects while B is still mid-generation on segment 2
    releaseStaleA();
    await runA;

    const midSeg2 = await prisma.shortStorySegment.findUniqueOrThrow({ where: { id: f.saved.segments[1].id } });
    assert.equal(midSeg2.status, "generating", "stale A must not overwrite or fail B's active generating segment");
    assert.ok(midSeg2.leaseToken);

    releaseB();
    await runB;

    const rows = await prisma.shortStorySegment.findMany({ where: { planId: f.saved.id }, orderBy: { order: "asc" } });
    assert.deepEqual(rows.map((r) => r.content), ["第一段已完成正文", "B正常完成第二段", "B正常完成第三段"]);
    assert.equal((await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: f.task.id } })).status, "succeeded");
  }
});

test("#533 a superseded writer cannot follow a later manual edit into another review", async () => {
  for (const afterCompletion of [true, false]) {
    const f = await fixture({ status: "pending" });
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const reviewing = Promise.withResolvers(), finish = Promise.withResolvers();
    const deps = { realWorkflow: true, segmentHeartbeatMs: 60_000 };
    const a = harness(async input => {
      if (input.asset.id === "shortStoryFullAuditPrompt") return { decision: "replan_required", summary: "过期审校", issues: [] };
      entered.resolve();
      await release.promise;
      return { content: "过期片段", continuitySummary: "旧请求返回的摘要不应进入下一段。" };
    }, deps);
    const b = harness(async input => {
      if (input.asset.id === "shortStoryFullAuditPrompt") {
        reviewing.resolve();
        await finish.promise;
        return { decision: "accepted", summary: "当前审校", issues: [] };
      }
      return { content: "新片段" + input.promptInput.segment.order, continuitySummary: "当前请求完成后的连续性摘要。" };
    }, deps);
    const old = a.production.run(f.task.id);
    await entered.promise;
    const where = { id: f.saved.segments[1].id };
    await prisma.shortStorySegment.update({ where, data: { leaseExpiresAt: new Date(0) } });
    const current = b.production.run(f.task.id);
    try {
      await Promise.race([reviewing.promise, current.then(() => assert.fail("B did not reach review"))]);
      if (afterCompletion) {
        finish.resolve();
        await current;
      }
      const row = await prisma.shortStorySegment.findUniqueOrThrow({ where });
      const { ShortStoryStudioService } = require("../dist/modules/novel/short-story/application/ShortStoryStudioService");
      await new ShortStoryStudioService().updateSegment(f.novel.id, row.id, {
        expectedVersion: row.version, content: "作者接管后保存的第二段正文",
      });
      const taskWhere = { where: { id: f.task.id } };
      const before = await prisma.novelWorkflowTask.findUniqueOrThrow(taskWhere);
      release.resolve();
      await old;
      assert.deepEqual(a.calls.map(call => call.order), [2]);
      assert.deepEqual(await prisma.novelWorkflowTask.findUniqueOrThrow(taskWhere), before);
      assert.equal((await prisma.shortStorySegment.findUniqueOrThrow({ where })).content, "作者接管后保存的第二段正文");
    } finally {
      finish.resolve();
      release.resolve();
      await Promise.all([old, current]);
    }
  }
});

test("#533 a superseded full audit cannot change a newer checkpoint or saved audit", async () => {
  const f = await fixture({ status: "completed", content: "第二段已完成" });
  await prisma.shortStorySegment.update({ where: { id: f.saved.segments[2].id }, data: { status: "completed", content: "第三段已完成" } });
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const a = harness(async () => {
    entered.resolve();
    await release.promise;
    return { decision: "replan_required", summary: "过期审校", issues: [] };
  }, { realWorkflow: true });
  const b = harness(async () => ({ decision: "accepted", summary: "当前审校", issues: [] }), { realWorkflow: true });
  const old = a.production.run(f.task.id);
  await entered.promise;
  try {
    await b.production.run(f.task.id);
  } finally {
    release.resolve();
    await old;
  }
  const result = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: f.task.id } });
  assert.equal(result.status, "succeeded");
  assert.equal(result.checkpointType, "workflow_completed");
  const saved = await prisma.shortStoryPlan.findUniqueOrThrow({ where: { id: f.saved.id } });
  assert.equal(JSON.parse(saved.auditResultJson).summary, "当前审校");
});

test("#533 regression (NB-28): segment heartbeat stays ref'd during generation and is cleared afterwards", async () => {
  const f = await fixture({ status: "pending" });
  const h = harness(async (input) => {
    if (input.asset.id === "shortStoryFullAuditPrompt") return { decision: "accepted", summary: "通过", issues: [] };
    return { content: `第${input.promptInput.segment.order}段正文`, continuitySummary: `第${input.promptInput.segment.order}段摘要。` };
  }, { segmentLeaseMs: 2_000, segmentHeartbeatMs: 500 });

  await h.production.run(f.task.id);
  assert.ok(h.intervalEvents.length >= 1, "segment generation must register a heartbeat interval");
  for (const evt of h.intervalEvents) {
    assert.equal(evt.unrefCalled, false, "heartbeat interval must NOT call .unref() during generation");
    assert.equal(evt.cleared, true, "heartbeat interval must be cleared after generation finishes");
  }
});
