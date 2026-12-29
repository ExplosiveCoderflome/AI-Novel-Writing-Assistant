const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function runSqliteScenario(name, bodySource) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `chapter-ownership-${name}-`));
  const dbPath = path.join(directory, "test.db");
  const script = String.raw`
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { prisma } = require("./dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("./dist/db/runtimeMigrations");
const {
  createResponseAbortController,
  runWithRequestAbortSignal,
  streamToSSE,
} = require("./dist/llm/streaming");
const {
  ChapterLifecycleService,
  ChapterContentVersionConflictError,
  chapterGenerationAttemptGuard,
  hashChapterContent,
} = require("./dist/services/novel/runtime/lifecycle");
const { ChapterArtifactSyncService } = require("./dist/services/novel/runtime/ChapterArtifactSyncService");
const { ChapterContentFinalizationService } = require("./dist/services/novel/runtime/ChapterContentFinalizationService");
const { ChapterStreamGenerationOrchestrator } = require("./dist/services/novel/runtime/ChapterStreamGenerationOrchestrator");
const { ManualChapterStore } = require("./dist/services/novel/chapterEditor/persistence/ManualChapterStore");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockSseResponse() {
  const frames = [];
  const res = Object.assign(new EventEmitter(), {
    writableEnded: false,
    destroyed: false,
    closed: false,
    frames,
    setHeader() {},
    flushHeaders() {},
    write(chunk) {
      const text = String(chunk);
      for (const line of text.split("\n")) {
        if (line.startsWith("data: ")) {
          try {
            frames.push(JSON.parse(line.slice(6)));
          } catch {}
        }
      }
    },
    end() {
      this.writableEnded = true;
    },
    disconnect() {
      this.destroyed = true;
      this.closed = true;
      this.emit("close");
    },
  });
  return res;
}

function createHarness(hooks = {}) {
  const lifecycle = new ChapterLifecycleService();
  const artifactSync = new ChapterArtifactSyncService(lifecycle);
  const qualityGateService = hooks.qualityGateService ?? {
    runAcceptanceGate: async ({ chapterId, content, persistAssessment }) => {
      if (hooks.onAcceptance) {
        await hooks.onAcceptance({ chapterId, content, persistAssessment });
      }
      const needsRepair = Boolean(hooks.needsRepair?.({ chapterId, content }));
      const assessment = {
        status: needsRepair ? "repairable" : "accepted",
        score: { coherence: 85, pacing: 85, repetition: 85, engagement: 85, voice: 85, overall: 85 },
        summary: needsRepair ? "存在待修复项" : "验收通过",
        blockingIssues: needsRepair ? [{
          severity: "high",
          category: "continuity",
          code: "continuity_conflict",
          evidence: "证据",
          fixSuggestion: "修正",
        }] : [],
        repairDirectives: needsRepair ? [{
          mode: "patch",
          target: "continuity",
          instruction: "修正冲突",
          issueCode: "continuity_conflict",
        }] : [],
        missingObligations: [],
        repairability: needsRepair ? "patchable_obligation_gap" : "none",
        decisionReason: "ok",
        riskTags: [],
        assetSyncRecommendation: { priority: "normal", reason: "ok", requiresFullPayoffReconcile: false },
        continuePolicy: needsRepair ? "repair_once" : "continue",
      };
      return {
        assessment,
        score: assessment.score,
        issues: [],
        auditReports: [],
        styleReviewReport: null,
      };
    },
    persistAcceptanceResult: async ({ novelId, chapterId, content }, result) => {
      if (hooks.onPersistAcceptance) {
        await hooks.onPersistAcceptance({ novelId, chapterId, content, result });
      }
      await prisma.auditReport.deleteMany({ where: { novelId, chapterId } });
      const created = await prisma.auditReport.create({
        data: {
          novelId,
          chapterId,
          auditType: "mode_fit",
          overallScore: result.score.overall,
          summary: content,
          legacyScoreJson: JSON.stringify({ contentHash: hashChapterContent(content) }),
        },
        include: { issues: true },
      });
      return { ...result, auditReports: [created] };
    },
  };

  const finalizer = new ChapterContentFinalizationService({
    qualityGateService,
    artifactSyncService: {
      syncChapterArtifacts: async () => ({ status: "completed", contentHash: "h", completedArtifacts: [] }),
    },
    plannerService: {
      shouldTriggerReplanFromAudit: () => false,
      buildReplanRecommendation: () => ({ recommended: false, reason: "", blockingIssueIds: [], affectedChapterOrders: [] }),
    },
    agentRuntime: { finishChapterGenRun: async () => undefined },
    timelineFinalizer: { finalizeCurrentContent: async () => ({ checkpointWritten: true }) },
    lifecycleService: lifecycle,
  });

  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async (novelId, chapterId, options) => {
        if (hooks.onAssemble) {
          await hooks.onAssemble({ novelId, chapterId, options });
        }
        const chapter = await prisma.chapter.findUniqueOrThrow({ where: { id: chapterId } });
        return {
          novel: { id: novelId, title: "并发专项测试书" },
          chapter: {
            id: chapter.id,
            order: chapter.order,
            title: chapter.title,
            content: chapter.content ?? "",
            status: chapter.chapterStatus ?? "pending_generation",
            updatedAt: chapter.updatedAt,
          },
          contextPackage: {
            chapter: { id: chapter.id, order: chapter.order, title: chapter.title },
            openAuditIssues: [],
            pendingReviewProposalCount: 0,
            nextAction: "write",
          },
        };
      },
    },
    preparationService: {
      prepare: async (novelId, chapterId, request) => {
        if (hooks.onPrepare) {
          await hooks.onPrepare({ novelId, chapterId, options: request });
        }
      },
    },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-trace" },
    contentFinalizationService: finalizer,
    chapterWritingGraph: {
      createChapterStream: async (input) => {
        const tag = input.options.model ?? "default";
        if (hooks.onCreateWriterStream) {
          return hooks.onCreateWriterStream({ input, tag, artifactSync, lifecycle });
        }
        return {
          stream: (async function* () {
            const text = hooks.resolveContent ? await hooks.resolveContent({ input, tag }) : ("正文-" + tag);
            yield { content: text };
          })(),
          onDone: async (fullContent, doneOptions) => {
            await doneOptions?.assertExecutionOwnership?.();
            await artifactSync.saveDraftAndArtifacts(input.novelId, input.chapter.id, fullContent, "drafted", {
              scheduleBackgroundSync: false,
              syncArtifacts: false,
              expectedContentHash: input.options.expectedContentHash,
              ...(input.options.expectedHumanEditedAtIso !== undefined
                ? { expectedHumanEditedAtIso: input.options.expectedHumanEditedAtIso }
                : {}),
              assertExecutionOwnership: doneOptions?.assertExecutionOwnership ?? input.options.assertExecutionOwnership,
              runSerializedWrite: doneOptions?.runSerializedWrite ?? input.options.runSerializedWrite,
            });
            return { finalContent: fullContent };
          },
        };
      },
    },
  });

  async function runStreamRequest(novelId, chapterId, modelTag, res = createMockSseResponse()) {
    const abortHandle = createResponseAbortController(res);
    try {
      const { stream, onDone } = await runWithRequestAbortSignal(abortHandle.signal, () => (
        orchestrator.createChapterStream(novelId, chapterId, { model: modelTag })
      ));
      await streamToSSE(res, stream, onDone, abortHandle.signal);
      return { res, error: null };
    } catch (error) {
      return { res, error };
    } finally {
      abortHandle.dispose();
    }
  }

  return { lifecycle, artifactSync, finalizer, orchestrator, runStreamRequest };
}

(async () => {
  await ensureRuntimeDatabaseReady();
  await prisma.novel.create({ data: { id: "novel-1", title: "并发专项测试书" } });
  ${bodySource}
  assert.equal(chapterGenerationAttemptGuard.getTrackedChapterCount(), 0, "all chapter attempt guard records must be released after completion");
  await prisma.$disconnect();
})().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
`;
  const env = {
    ...process.env,
    AI_NOVEL_RUNTIME: "desktop",
    DATABASE_URL: `file:${dbPath.replace(/\\/g, "/")}`,
  };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ["-e", script], {
    cwd: path.resolve(__dirname, "..", ".."),
    env,
    encoding: "utf8",
    timeout: 60_000,
  });
  try {
    assert.equal(
      result.status,
      0,
      `Scenario ${name} failed (status=${result.status})\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`,
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test("A01/A02/A11: request ordering is fixed at entry; stale preparing requests cannot preempt newer active or completed requests", () => {
  runSqliteScenario("a01-a02-a11", String.raw`
  // A01: A enters first, B finishes prepare first -> A must NOT preempt B
  await prisma.chapter.create({ data: { id: "ch-a01", novelId: "novel-1", order: 1, title: "第一章", content: "", chapterStatus: "pending_generation" } });
  const a01PrepareGate = createDeferred();
  const a01BStreaming = createDeferred();
  const a01BReleaseStream = createDeferred();
  const h01 = createHarness({
    onPrepare: async ({ options }) => {
      if (options.model === "A") await a01PrepareGate.promise;
    },
    resolveContent: async ({ tag }) => {
      if (tag === "B") {
        a01BStreaming.resolve();
        await a01BReleaseStream.promise;
      }
      return "正文-" + tag;
    },
  });
  const reqA01 = h01.runStreamRequest("novel-1", "ch-a01", "A");
  await new Promise((r) => setTimeout(r, 15));
  const reqB01 = h01.runStreamRequest("novel-1", "ch-a01", "B");
  await a01BStreaming.promise;
  // Release A's slow prepare while B is actively generating
  a01PrepareGate.resolve();
  const resA01 = await reqA01;
  assert.ok(resA01.error && resA01.error.code === "CHAPTER_STREAM_SUPERSEDED", "A01: stale A finishing prepare after B must be rejected as superseded");
  a01BReleaseStream.resolve();
  const resB01 = await reqB01;
  assert.equal(resB01.error, null);
  const rowA01 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a01" } });
  assert.equal(rowA01.content, "正文-B");
  assert.equal(rowA01.chapterStatus, "pending_review");

  // A02: B completes and releases ownership BEFORE A finishes prepare -> A must NOT acquire ownership or overwrite B
  await prisma.chapter.create({ data: { id: "ch-a02", novelId: "novel-1", order: 2, title: "第二章", content: "", chapterStatus: "pending_generation" } });
  const a02PrepareGate = createDeferred();
  const h02 = createHarness({
    onPrepare: async ({ options }) => {
      if (options.model === "A") await a02PrepareGate.promise;
    },
  });
  const reqA02 = h02.runStreamRequest("novel-1", "ch-a02", "A");
  await new Promise((r) => setTimeout(r, 15));
  const resB02 = await h02.runStreamRequest("novel-1", "ch-a02", "B");
  assert.equal(resB02.error, null);
  const afterB02 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a02" } });
  assert.equal(afterB02.content, "正文-B");
  // Now let A finish prepare after B has already finished and released ownership
  a02PrepareGate.resolve();
  const resA02 = await reqA02;
  assert.ok(resA02.error && resA02.error.code === "CHAPTER_STREAM_SUPERSEDED", "A02: A must not acquire ownership after newer B already completed");
  const finalA02 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a02" } });
  assert.equal(finalA02.content, "正文-B");
  assert.equal(finalA02.chapterStatus, "pending_review");

  // A11: A, B, C enter sequentially and finish out of order (B first, then C, then A) -> C wins
  await prisma.chapter.create({ data: { id: "ch-a11", novelId: "novel-1", order: 3, title: "第三章", content: "", chapterStatus: "pending_generation" } });
  const gateA = createDeferred();
  const gateC = createDeferred();
  const bInStream = createDeferred();
  const bAllowFinish = createDeferred();
  const h11 = createHarness({
    onPrepare: async ({ options }) => {
      if (options.model === "A") await gateA.promise;
      if (options.model === "C") await gateC.promise;
    },
    resolveContent: async ({ tag }) => {
      if (tag === "B") {
        bInStream.resolve();
        await bAllowFinish.promise;
      }
      return "正文-" + tag;
    },
  });
  const pA = h11.runStreamRequest("novel-1", "ch-a11", "A");
  await new Promise((r) => setTimeout(r, 10));
  const pB = h11.runStreamRequest("novel-1", "ch-a11", "B");
  await new Promise((r) => setTimeout(r, 10));
  const pC = h11.runStreamRequest("novel-1", "ch-a11", "C");
  await bInStream.promise;
  gateC.resolve();
  const rC = await pC;
  assert.equal(rC.error, null);
  bAllowFinish.resolve();
  gateA.resolve();
  await Promise.all([pA, pB]);
  const finalA11 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a11" } });
  assert.equal(finalA11.content, "正文-C");
  assert.equal(finalA11.chapterStatus, "pending_review");
  `);
});

test("A03/A12: stale cancel recovery encountering SQLITE_BUSY or in-flight write cannot overwrite newer request terminal status", () => {
  runSqliteScenario("a03-a12", String.raw`
  // A03: A's cancel recovery hits SQLITE_BUSY -> during retry backoff B succeeds -> A's retry must abort and preserve B's DB state
  await prisma.chapter.create({ data: { id: "ch-a03", novelId: "novel-1", order: 1, title: "第一章", content: "", chapterStatus: "pending_generation" } });
  const aStreaming = createDeferred();
  const aHoldStream = createDeferred();
  const busyTriggered = createDeferred();
  const h03 = createHarness({
    resolveContent: async ({ tag }) => {
      if (tag === "A") {
        aStreaming.resolve();
        await aHoldStream.promise;
      }
      return "正文-" + tag;
    },
  });
  const originalUpdate = prisma.chapter.update.bind(prisma.chapter);
  const originalUpdateMany = prisma.chapter.updateMany.bind(prisma.chapter);
  let injectedBusy = false;
  prisma.chapter.update = async (args) => {
    if (!injectedBusy && args?.where?.id === "ch-a03" && args?.data?.chapterStatus === "pending_generation") {
      injectedBusy = true;
      busyTriggered.resolve();
      const err = new Error("SQLITE_BUSY: database is locked");
      err.code = "P2034";
      throw err;
    }
    return originalUpdate(args);
  };
  prisma.chapter.updateMany = async (args) => {
    if (!injectedBusy && args?.where?.id === "ch-a03" && args?.data?.chapterStatus === "pending_generation") {
      injectedBusy = true;
      busyTriggered.resolve();
      const err = new Error("SQLITE_BUSY: database is locked");
      err.code = "P2034";
      throw err;
    }
    return originalUpdateMany(args);
  };
  const resA = createMockSseResponse();
  const reqA = h03.runStreamRequest("novel-1", "ch-a03", "A", resA);
  await aStreaming.promise;
  resA.disconnect();
  aHoldStream.resolve();
  await busyTriggered.promise;
  // While A's SQLITE_BUSY recovery is waiting to retry, B runs to completion
  const resB = await h03.runStreamRequest("novel-1", "ch-a03", "B");
  assert.equal(resB.error, null);
  await reqA;
  prisma.chapter.update = originalUpdate;
  prisma.chapter.updateMany = originalUpdateMany;
  const rowA03 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a03" } });
  assert.equal(rowA03.content, "正文-B");
  assert.equal(rowA03.chapterStatus, "pending_review", "A03: A's retried cancel recovery must not overwrite B's pending_review");

  // A12: A's status write is already in flight when B activates -> final DB status must reflect B, not A
  await prisma.chapter.create({ data: { id: "ch-a12", novelId: "novel-1", order: 2, title: "第二章", content: "", chapterStatus: "pending_generation" } });
  const a12Streaming = createDeferred();
  const a12HoldStream = createDeferred();
  const a12WriteEntered = createDeferred();
  const a12WriteRelease = createDeferred();
  const h12 = createHarness({
    resolveContent: async ({ tag }) => {
      if (tag === "A") {
        a12Streaming.resolve();
        await a12HoldStream.promise;
      }
      return "正文-" + tag;
    },
  });
  let interceptedA12 = false;
  const origTx = prisma.$transaction.bind(prisma);
  prisma.chapter.update = async (args) => {
    if (!interceptedA12 && args?.where?.id === "ch-a12" && args?.data?.chapterStatus === "pending_generation") {
      interceptedA12 = true;
      a12WriteEntered.resolve();
      await a12WriteRelease.promise;
    }
    return originalUpdate(args);
  };
  prisma.chapter.updateMany = async (args) => {
    if (!interceptedA12 && args?.where?.id === "ch-a12" && args?.data?.chapterStatus === "pending_generation") {
      interceptedA12 = true;
      a12WriteEntered.resolve();
      await a12WriteRelease.promise;
    }
    return originalUpdateMany(args);
  };
  const resA12 = createMockSseResponse();
  const pA12 = h12.runStreamRequest("novel-1", "ch-a12", "A", resA12);
  await a12Streaming.promise;
  resA12.disconnect();
  a12HoldStream.resolve();
  await a12WriteEntered.promise;
  // Now A's status write is mid-flight; start B and release A's in-flight write slightly after
  const pB12 = h12.runStreamRequest("novel-1", "ch-a12", "B");
  await new Promise((r) => setTimeout(r, 30));
  a12WriteRelease.resolve();
  const [outA12, outB12] = await Promise.all([pA12, pB12]);
  prisma.chapter.update = originalUpdate;
  prisma.chapter.updateMany = originalUpdateMany;
  prisma.$transaction = origTx;
  assert.equal(outB12.error, null);
  const rowA12 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a12" } });
  assert.equal(rowA12.content, "正文-B");
  assert.equal(rowA12.chapterStatus, "pending_review", "A12: in-flight status write from A must not overwrite B's final status");
  `);
});

test("A04/A05/A06: stale acceptance, stale empty retry, and concurrent author edit are fenced against DB corruption", () => {
  runSqliteScenario("a04-a05-a06", String.raw`
  // A04: A is in acceptance while B starts and finishes -> A must NOT persist stale auditReport
  await prisma.chapter.create({ data: { id: "ch-a04", novelId: "novel-1", order: 1, title: "第一章", content: "", chapterStatus: "pending_generation" } });
  const aInAcceptance = createDeferred();
  const releaseAAcceptance = createDeferred();
  const h04 = createHarness({
    onAcceptance: async ({ content }) => {
      if (content === "正文-A") {
        aInAcceptance.resolve();
        await releaseAAcceptance.promise;
      }
    },
  });
  const pA04 = h04.runStreamRequest("novel-1", "ch-a04", "A");
  await aInAcceptance.promise;
  const rB04 = await h04.runStreamRequest("novel-1", "ch-a04", "B");
  assert.equal(rB04.error, null);
  releaseAAcceptance.resolve();
  await pA04;
  const rowA04 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a04" } });
  const reportsA04 = await prisma.auditReport.findMany({ where: { chapterId: "ch-a04" } });
  assert.equal(rowA04.content, "正文-B");
  assert.equal(reportsA04.length, 1);
  assert.equal(reportsA04[0].summary, "正文-B", "A04: stale A acceptance must not overwrite B's persisted auditReport");

  // A05: A enters empty-draft retry while B starts and succeeds -> A's retry must NOT overwrite B
  await prisma.chapter.create({ data: { id: "ch-a05", novelId: "novel-1", order: 2, title: "第二章", content: "", chapterStatus: "pending_generation" } });
  const aRetryStarted = createDeferred();
  const aRetryRelease = createDeferred();
  let aCalls = 0;
  const h05 = createHarness({
    onCreateWriterStream: async ({ input, tag, artifactSync }) => {
      if (tag === "A") {
        aCalls += 1;
        const callNo = aCalls;
        return {
          stream: (async function* () {
            if (callNo === 1) {
              yield { content: "" };
            } else {
              aRetryStarted.resolve();
              await aRetryRelease.promise;
              yield { content: "A空稿重试正文" };
            }
          })(),
          onDone: async (fullContent, doneOptions) => {
            await doneOptions?.assertExecutionOwnership?.();
            if (!fullContent.trim()) {
              return { finalContent: "" };
            }
            await artifactSync.saveDraftAndArtifacts(input.novelId, input.chapter.id, fullContent, "drafted", {
              scheduleBackgroundSync: false,
              syncArtifacts: false,
              expectedContentHash: input.options.expectedContentHash,
              ...(input.options.expectedHumanEditedAtIso !== undefined
                ? { expectedHumanEditedAtIso: input.options.expectedHumanEditedAtIso }
                : {}),
              assertExecutionOwnership: doneOptions?.assertExecutionOwnership ?? input.options.assertExecutionOwnership,
              runSerializedWrite: doneOptions?.runSerializedWrite ?? input.options.runSerializedWrite,
            });
            return { finalContent: fullContent };
          },
        };
      }
      return {
        stream: (async function* () { yield { content: "正文-B" }; })(),
        onDone: async (fullContent, doneOptions) => {
          await doneOptions?.assertExecutionOwnership?.();
          await artifactSync.saveDraftAndArtifacts(input.novelId, input.chapter.id, fullContent, "drafted", {
            scheduleBackgroundSync: false,
            syncArtifacts: false,
            expectedContentHash: input.options.expectedContentHash,
            assertExecutionOwnership: doneOptions?.assertExecutionOwnership ?? input.options.assertExecutionOwnership,
          });
          return { finalContent: fullContent };
        },
      };
    },
  });
  const pA05 = h05.runStreamRequest("novel-1", "ch-a05", "A");
  await aRetryStarted.promise;
  const rB05 = await h05.runStreamRequest("novel-1", "ch-a05", "B");
  assert.equal(rB05.error, null);
  aRetryRelease.resolve();
  await pA05;
  const rowA05 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a05" } });
  assert.equal(rowA05.content, "正文-B");
  assert.equal(rowA05.chapterStatus, "pending_review");

  // A06: Author saves prose manually during generation -> author prose preserved and status becomes pending_review
  await prisma.chapter.create({ data: { id: "ch-a06", novelId: "novel-1", order: 3, title: "第三章", content: "原始草稿", chapterStatus: "pending_review" } });
  const h06 = createHarness({
    resolveContent: async () => {
      await prisma.chapter.update({
        where: { id: "ch-a06" },
        data: { content: "作者手工保存的最新正文", authorProvenance: "human_edited", humanEditedAt: new Date() },
      });
      return "AI试图覆盖的正文";
    },
  });
  const rA06 = await h06.runStreamRequest("novel-1", "ch-a06", "A");
  assert.ok(rA06.res.frames.some((f) => f.type === "error"), "A06: writer save conflict should emit error frame");
  const rowA06 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a06" } });
  assert.equal(rowA06.content, "作者手工保存的最新正文");
  assert.equal(rowA06.chapterStatus, "pending_review");
  `);
});

test("A07/A08/A09/A10: failed prepare never cancels A, stale finally never releases B, post-commit disconnect preserves status, and multi-chapter concurrency stays isolated", () => {
  runSqliteScenario("a07-a08-a09-a10", String.raw`
  // A07: B fails during prepare while A is running -> A completes normally and persists its prose
  await prisma.chapter.create({ data: { id: "ch-a07", novelId: "novel-1", order: 1, title: "第一章", content: "", chapterStatus: "pending_generation" } });
  const a07Streaming = createDeferred();
  const a07Release = createDeferred();
  const h07 = createHarness({
    onPrepare: async ({ options }) => {
      if (options.model === "B") {
        throw new Error("B prepare failed");
      }
    },
    resolveContent: async ({ tag }) => {
      if (tag === "A") {
        a07Streaming.resolve();
        await a07Release.promise;
      }
      return "正文-" + tag;
    },
  });
  const pA07 = h07.runStreamRequest("novel-1", "ch-a07", "A");
  await a07Streaming.promise;
  const rB07 = await h07.runStreamRequest("novel-1", "ch-a07", "B");
  assert.ok(rB07.error && /B prepare failed/.test(rB07.error.message));
  a07Release.resolve();
  const rA07 = await pA07;
  assert.equal(rA07.error, null);
  const rowA07 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a07" } });
  assert.equal(rowA07.content, "正文-A");
  assert.equal(rowA07.chapterStatus, "pending_review", "A07: B's failed prepare must not disrupt A");

  // A08: A's finally runs AFTER B acquired ownership -> B's ownership stays intact and B completes
  await prisma.chapter.create({ data: { id: "ch-a08", novelId: "novel-1", order: 2, title: "第二章", content: "", chapterStatus: "pending_generation" } });
  const a08InStream = createDeferred();
  const a08ExitStream = createDeferred();
  const b08InStream = createDeferred();
  const b08ExitStream = createDeferred();
  const h08 = createHarness({
    resolveContent: async ({ tag }) => {
      if (tag === "A") {
        a08InStream.resolve();
        await a08ExitStream.promise;
      }
      if (tag === "B") {
        b08InStream.resolve();
        await b08ExitStream.promise;
      }
      return "正文-" + tag;
    },
  });
  const pA08 = h08.runStreamRequest("novel-1", "ch-a08", "A");
  await a08InStream.promise;
  const pB08 = h08.runStreamRequest("novel-1", "ch-a08", "B");
  await b08InStream.promise;
  // Let A finish and run its cleanup/finally while B is still active
  a08ExitStream.resolve();
  await pA08;
  // Now let B complete — B must still own execution and NOT get SUPERSEDED
  b08ExitStream.resolve();
  const rB08 = await pB08;
  assert.equal(rB08.error, null);
  assert.equal(rB08.res.frames.some((f) => f.type === "error"), false, "A08: A's cleanup must not release B's ownership");
  const rowA08 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a08" } });
  assert.equal(rowA08.content, "正文-B");
  assert.equal(rowA08.chapterStatus, "pending_review");

  // A09: Client disconnects right after needs_repair terminal status is committed -> DB retains needs_repair
  await prisma.chapter.create({ data: { id: "ch-a09", novelId: "novel-1", order: 3, title: "第三章", content: "", chapterStatus: "pending_generation" } });
  const resA09 = createMockSseResponse();
  const h09 = createHarness({
    needsRepair: () => true,
  });
  const origMark = h09.lifecycle.markChapterStatus.bind(h09.lifecycle);
  h09.lifecycle.markChapterStatus = async (cid, status, opts) => {
    const out = await origMark(cid, status, opts);
    if (cid === "ch-a09" && status === "needs_repair") {
      resA09.disconnect();
    }
    return out;
  };
  await h09.runStreamRequest("novel-1", "ch-a09", "A", resA09);
  const rowA09 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a09" } });
  assert.equal(rowA09.content, "正文-A");
  assert.equal(rowA09.chapterStatus, "needs_repair", "A09: post-commit disconnect must not roll back needs_repair");

  // A10: Multiple chapters generate concurrently without interfering with each other
  await prisma.chapter.create({ data: { id: "ch-a10-1", novelId: "novel-1", order: 4, title: "第四章", content: "", chapterStatus: "pending_generation" } });
  await prisma.chapter.create({ data: { id: "ch-a10-2", novelId: "novel-1", order: 5, title: "第五章", content: "", chapterStatus: "pending_generation" } });
  const h10 = createHarness();
  const [r1, r2] = await Promise.all([
    h10.runStreamRequest("novel-1", "ch-a10-1", "CH4"),
    h10.runStreamRequest("novel-1", "ch-a10-2", "CH5"),
  ]);
  assert.equal(r1.error, null);
  assert.equal(r2.error, null);
  const row1 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a10-1" } });
  const row2 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a10-2" } });
  assert.equal(row1.content, "正文-CH4");
  assert.equal(row1.chapterStatus, "pending_review");
  assert.equal(row2.content, "正文-CH5");
  assert.equal(row2.chapterStatus, "pending_review");

  // A13 (P3-1): When B activates while A is actively streaming from upstream LLM,
  // A's upstream signal aborts immediately, A's SSE receives a superseded error frame, and B succeeds cleanly.
  await prisma.chapter.create({ data: { id: "ch-a13", novelId: "novel-1", order: 6, title: "第六章", content: "", chapterStatus: "pending_generation" } });
  const a13Started = createDeferred();
  let a13UpstreamSignalAborted = false;
  const a13UpstreamAbortedDeferred = createDeferred();
  const h13 = createHarness({
    onCreateWriterStream: async ({ input, tag, artifactSync }) => {
      if (tag === "A") {
        const signal = input.options.signal;
        if (signal) {
          if (signal.aborted) {
            a13UpstreamSignalAborted = true;
            a13UpstreamAbortedDeferred.resolve();
          } else {
            signal.addEventListener("abort", () => {
              a13UpstreamSignalAborted = true;
              a13UpstreamAbortedDeferred.resolve();
            }, { once: true });
          }
        }
        return {
          stream: (async function* () {
            yield { content: "A部分草稿" };
            a13Started.resolve();
            // Intentionally wait forever unless aborted / closed
            await new Promise((resolve) => {
              signal?.addEventListener("abort", resolve, { once: true });
            });
            if (signal?.aborted) {
              const err = new Error("upstream aborted");
              err.name = "AbortError";
              throw err;
            }
            yield { content: "永不应到达的尾段" };
          })(),
          onDone: async (fullContent, doneOptions) => {
            await doneOptions?.assertExecutionOwnership?.();
            return { finalContent: fullContent };
          },
        };
      }
      return {
        stream: (async function* () { yield { content: "正文-B13" }; })(),
        onDone: async (fullContent, doneOptions) => {
          await doneOptions?.assertExecutionOwnership?.();
          await artifactSync.saveDraftAndArtifacts(input.novelId, input.chapter.id, fullContent, "drafted", {
            scheduleBackgroundSync: false,
            syncArtifacts: false,
            expectedContentHash: input.options.expectedContentHash,
            assertExecutionOwnership: doneOptions?.assertExecutionOwnership ?? input.options.assertExecutionOwnership,
            runSerializedWrite: doneOptions?.runSerializedWrite ?? input.options.runSerializedWrite,
          });
          return { finalContent: fullContent };
        },
      };
    },
  });
  const pA13 = h13.runStreamRequest("novel-1", "ch-a13", "A");
  await a13Started.promise;
  const rB13 = await h13.runStreamRequest("novel-1", "ch-a13", "B");
  assert.equal(rB13.error, null, "A13: B must succeed cleanly");
  await Promise.race([
    a13UpstreamAbortedDeferred.promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("A13: A's upstream signal was not aborted when B activated")), 2000)),
  ]);
  assert.equal(a13UpstreamSignalAborted, true, "A13: superseded attempt A must receive proactive upstream abort signal");
  const rA13 = await pA13;
  const a13ErrorFrame = rA13.res.frames.find((f) => f.type === "error");
  assert.ok(a13ErrorFrame, "A13: connected client A must still receive a superseded error frame");
  assert.match(a13ErrorFrame.error, /新的生成任务/, "A13: error frame must explain generation was superseded");
  const rowA13 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a13" } });
  assert.equal(rowA13.content, "正文-B13");
  assert.equal(rowA13.chapterStatus, "pending_review");
  `);
});

test("A14/A15/A16 (P1-01 & P2-01): author saves during prepare/assemble are protected, metadata updates do not false-positive, and disconnect/failure with author prose recovers to pending_review", () => {
  runSqliteScenario("a14-a15-a16", String.raw`
  const manualStore = new ManualChapterStore();

  // A14a (P1-01): Empty chapter + author saves via ManualChapterStore during prepare -> AI MUST NOT overwrite
  await prisma.chapter.create({ data: { id: "ch-a14-empty", novelId: "novel-1", order: 1, title: "第一章", content: "", chapterStatus: "pending_generation" } });
  const h14a = createHarness({
    onPrepare: async ({ chapterId }) => {
      await manualStore.updateChapter("novel-1", chapterId, { content: "作者在准备阶段写好的正文" });
    },
  });
  const rA14a = await h14a.runStreamRequest("novel-1", "ch-a14-empty", "A");
  assert.ok(
    (rA14a.error && rA14a.error.name === "ChapterContentVersionConflictError")
    || rA14a.res.frames.some((f) => f.type === "error"),
    "A14a: prepare-phase author save must reject AI overwrite",
  );
  assert.equal(rA14a.res.frames.some((f) => f.type === "done"), false, "A14a: must NOT emit done after author edit");
  const rowA14a = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a14-empty" } });
  assert.equal(rowA14a.content, "作者在准备阶段写好的正文", "A14a: author prose must survive prepare-phase race");
  assert.equal(rowA14a.authorProvenance, "human_edited");

  // A14b (P1-01): Existing-prose chapter + author edits during prepare -> AI MUST NOT overwrite
  await prisma.chapter.create({ data: { id: "ch-a14-exist", novelId: "novel-1", order: 2, title: "第二章", content: "原始旧稿", chapterStatus: "pending_review" } });
  const h14b = createHarness({
    onPrepare: async ({ chapterId }) => {
      await manualStore.updateChapter("novel-1", chapterId, { content: "作者改写后的新正文" });
    },
  });
  const rA14b = await h14b.runStreamRequest("novel-1", "ch-a14-exist", "A");
  assert.ok(
    (rA14b.error && rA14b.error.name === "ChapterContentVersionConflictError")
    || rA14b.res.frames.some((f) => f.type === "error"),
    "A14b: prepare-phase author edit on existing draft must reject AI overwrite",
  );
  assert.equal(rA14b.res.frames.some((f) => f.type === "done"), false);
  const rowA14b = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a14-exist" } });
  assert.equal(rowA14b.content, "作者改写后的新正文");

  // A15a (P1-01): Author saves during assemble BEFORE chapter row is read -> AI MUST NOT overwrite
  await prisma.chapter.create({ data: { id: "ch-a15-assemble", novelId: "novel-1", order: 3, title: "第三章", content: "", chapterStatus: "pending_generation" } });
  const h15a = createHarness({
    onAssemble: async ({ chapterId }) => {
      await manualStore.updateChapter("novel-1", chapterId, { content: "作者在组装阶段写好的正文" });
    },
  });
  const rA15a = await h15a.runStreamRequest("novel-1", "ch-a15-assemble", "A");
  assert.ok(
    (rA15a.error && rA15a.error.name === "ChapterContentVersionConflictError")
    || rA15a.res.frames.some((f) => f.type === "error"),
    "A15a: assemble-phase author save must reject AI overwrite",
  );
  assert.equal(rA15a.res.frames.some((f) => f.type === "done"), false);
  const rowA15a = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a15-assemble" } });
  assert.equal(rowA15a.content, "作者在组装阶段写好的正文");

  // A15b (P1-01): Ordinary metadata update (expectation/taskSheet) during prepare MUST NOT false-positive
  await prisma.chapter.create({ data: { id: "ch-a15-meta", novelId: "novel-1", order: 4, title: "第四章", content: "", chapterStatus: "pending_generation" } });
  const h15b = createHarness({
    onPrepare: async ({ chapterId }) => {
      await prisma.chapter.update({
        where: { id: chapterId },
        data: { expectation: "准备阶段更新的章节预期", taskSheet: "准备阶段生成的任务单" },
      });
    },
  });
  const rA15b = await h15b.runStreamRequest("novel-1", "ch-a15-meta", "META");
  assert.equal(rA15b.error, null, "A15b: ordinary metadata update during prepare must not trigger version conflict");
  assert.equal(rA15b.res.frames.some((f) => f.type === "done"), true);
  const rowA15b = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a15-meta" } });
  assert.equal(rowA15b.content, "正文-META");
  assert.equal(rowA15b.chapterStatus, "pending_review");

  // A16a (P2-01): Empty chapter starts generating -> author saves mid-stream -> client disconnects -> status MUST recover to pending_review
  await prisma.chapter.create({ data: { id: "ch-a16-disc", novelId: "novel-1", order: 5, title: "第五章", content: "", chapterStatus: "pending_generation" } });
  const a16Streaming = createDeferred();
  const a16Hold = createDeferred();
  const h16a = createHarness({
    resolveContent: async ({ tag }) => {
      a16Streaming.resolve();
      await a16Hold.promise;
      return "AI-" + tag;
    },
  });
  const resA16a = createMockSseResponse();
  const pA16a = h16a.runStreamRequest("novel-1", "ch-a16-disc", "A", resA16a);
  await a16Streaming.promise;
  await manualStore.updateChapter("novel-1", "ch-a16-disc", { content: "作者断连前保存的正文" });
  resA16a.disconnect();
  a16Hold.resolve();
  await pA16a;
  const rowA16a = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a16-disc" } });
  assert.equal(rowA16a.content, "作者断连前保存的正文");
  assert.equal(rowA16a.authorProvenance, "human_edited");
  assert.equal(rowA16a.chapterStatus, "pending_review", "A16a: disconnect after mid-stream author save must recover to pending_review, not pending_generation");

  // A16b (P2-01): Empty chapter starts generating -> author saves mid-stream -> model stream throws error -> status MUST recover to pending_review
  await prisma.chapter.create({ data: { id: "ch-a16-err", novelId: "novel-1", order: 6, title: "第六章", content: "", chapterStatus: "pending_generation" } });
  const h16b = createHarness({
    onCreateWriterStream: async () => ({
      stream: (async function* () {
        yield { content: "半截" };
        await manualStore.updateChapter("novel-1", "ch-a16-err", { content: "作者流异常前保存的正文" });
        throw new Error("simulated provider mid-stream crash");
      })(),
      onDone: async () => ({ finalContent: "" }),
    }),
  });
  await h16b.runStreamRequest("novel-1", "ch-a16-err", "A");
  const rowA16b = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a16-err" } });
  assert.equal(rowA16b.content, "作者流异常前保存的正文");
  assert.equal(rowA16b.authorProvenance, "human_edited");
  assert.equal(rowA16b.chapterStatus, "pending_review", "A16b: writer stream failure after mid-stream author save must recover to pending_review, not pending_generation");
  `);
});

test("A17: failed takeover and author clearing prose recover from the current database row", () => {
  runSqliteScenario("handoff-recovery", String.raw`
  const editor = new ManualChapterStore();
  const n = "novel-1";
  for (const [index, scenario] of ["author", "abort", "cleared", "cleared-failure", "terminal"].entries()) {
    const id = "handoff-" + scenario;
    const clear = scenario.startsWith("cleared");
    await prisma.chapter.create({ data: { id, novelId: n, order: index + 1, title: id,
      content: clear ? "旧正文" : "", chapterStatus: clear ? "pending_review" : "pending_generation" } });
    const started = createDeferred();
    const release = createDeferred();
    const a = createHarness({ resolveContent: async () => {
      started.resolve();
      await release.promise;
      if (scenario === "cleared-failure") throw new Error("provider failure");
      return "旧请求正文";
    } });
    const response = createMockSseResponse();
    const pending = a.runStreamRequest(n, id, "A", response);
    await started.promise;
    try {
      if (clear) {
        await editor.updateChapter(n, id, { expectedContent: "旧正文", content: "" });
        if (scenario === "cleared") response.disconnect();
      } else {
        const b = createHarness();
        const resB = createMockSseResponse();
        const mark = b.lifecycle.markChapterStatus.bind(b.lifecycle);
        b.lifecycle.markChapterStatus = async (...args) => {
          if (args[1] === "generating") {
            if (scenario === "author") await editor.updateChapter(n, id, { content: "作者新稿" });
            else {
              if (scenario === "terminal") await mark(id, "needs_repair");
              resB.disconnect();
            }
          }
          return mark(...args);
        };
        const result = await b.runStreamRequest(n, id, "B", resB);
        assert.equal(result.error?.name, scenario === "author" ? "ChapterContentVersionConflictError" : "AbortError");
      }
    } finally {
      release.resolve();
      await pending;
    }
    const row = await prisma.chapter.findUniqueOrThrow({ where: { id } });
    assert.equal(row.content, scenario === "author" ? "作者新稿" : "", scenario);
    assert.equal(row.chapterStatus, scenario === "terminal" ? "needs_repair"
      : scenario === "author" ? "pending_review" : "pending_generation", scenario);
    assert.equal(chapterGenerationAttemptGuard.getTrackedChapterCount(), 0);
  }
  `);
});

test("A18: overlapping prepares can follow a known earlier AI save but never a manual edit", () => {
  runSqliteScenario("overlapping-prepares", String.raw`
  const editor = new ManualChapterStore();
  const n = "novel-1";
  for (const [index, order] of ["ABC", "ACB", "BAC", "BCA", "CAB", "CBA", "edited"].entries()) {
    const id = "order-" + order;
    await prisma.chapter.create({ data: { id, novelId: n, order: index + 1, title: id, content: "" } });
    const gates = {};
    const h = createHarness({ onPrepare: async ({ options }) => {
      gates[options.model].entered.resolve();
      await gates[options.model].leave.promise;
    } });
    for (const tag of "ABC") {
      const g = gates[tag] = { entered: createDeferred(), leave: createDeferred() };
      g.pending = h.runStreamRequest(n, id, tag);
      await g.entered.promise;
    }
    for (const tag of order === "edited" ? "ABC" : order) {
      gates[tag].leave.resolve();
      const result = await gates[tag].pending;
      if (order === "edited" && tag === "A") {
        await editor.updateChapter(n, id, { content: "作者保留" });
        await editor.updateChapter(n, id, { content: "正文-A" });
      }
      if (tag === "C" && order === "edited") assert.equal(result.error?.name, "ChapterContentVersionConflictError");
      if (tag === "C" && order !== "edited") assert.ok(result.res.frames.some(f => f.type === "done"), order);
    }
    const row = await prisma.chapter.findUniqueOrThrow({ where: { id } });
    assert.equal(row.content, order === "edited" ? "正文-A" : "正文-C", order);
    assert.equal(row.chapterStatus, "pending_review");
  }
  `);
});

test("A19: recheckNoChangeRepairResult respects chapterGenerationAttemptGuard before and during recheck", () => {
  runSqliteScenario("repair-no-change-guard", String.raw`
  const { ChapterRepairStreamRuntime } = require("./dist/services/novel/runtime/repair/ChapterRepairStreamRuntime");
  const { isSupersededGenerationError } = require("./dist/services/novel/runtime/lifecycle");

  const lifecycle = new ChapterLifecycleService();
  const baseContextPackage = {
    chapter: { id: "ch-a19", order: 1, title: "A19" },
    openAuditIssues: [],
    pendingReviewProposalCount: 0,
    nextAction: "repair",
  };
  const noopHelpers = { writeFrame() {} };

  // Case 1: Active generation already tracked before recheckNoChangeRepairResult starts.
  await prisma.chapter.create({
    data: { id: "ch-a19-1", novelId: "novel-1", order: 1, title: "A19-1", content: "原稿内容不变", chapterStatus: "generating" },
  });
  const activeAttempt1 = chapterGenerationAttemptGuard.register("ch-a19-1");
  activeAttempt1.activate();
  let finalizeCalls1 = 0;
  let assessCalls1 = 0;
  const runtime1 = new ChapterRepairStreamRuntime({
    auditService: { auditChapter: async () => ({ issues: [] }) },
    artifactSyncService: { syncChapterArtifacts: async () => ({ status: "completed", contentHash: "h", completedArtifacts: [] }) },
    contentFinalizationService: {
      finalizeChapterContent: async () => {
        finalizeCalls1 += 1;
        throw new Error("should not run");
      },
    },
    lifecycleService: lifecycle,
    recordQualityAssessment: async () => {
      assessCalls1 += 1;
    },
  });
  try {
    await assert.rejects(
      () => runtime1.recheckNoChangeRepairResult({
        novelId: "novel-1",
        chapterId: "ch-a19-1",
        chapterOrder: 1,
        options: {},
        content: "原稿内容不变",
        reason: "无需修改",
        expectedContentHash: hashChapterContent("原稿内容不变"),
        contextPackage: { ...baseContextPackage, chapter: { id: "ch-a19-1", order: 1, title: "A19-1" } },
        helpers: noopHelpers,
      }),
      (error) => isSupersededGenerationError(error),
    );
  } finally {
    activeAttempt1.dispose();
  }
  assert.equal(finalizeCalls1, 0, "A19-1: must not call finalizeChapterContent when generation already active");
  assert.equal(assessCalls1, 0, "A19-1: must not record quality assessment when generation already active");
  const row1 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a19-1" } });
  assert.equal(row1.chapterStatus, "generating");

  // Case 2: New generation preempts mid-recheck while DB content hash remains identical.
  await prisma.chapter.create({
    data: { id: "ch-a19-2", novelId: "novel-1", order: 2, title: "A19-2", content: "原稿内容不变", chapterStatus: "needs_repair" },
  });
  let assessCalls2 = 0;
  let newAttempt2 = null;
  const runtime2 = new ChapterRepairStreamRuntime({
    auditService: { auditChapter: async () => ({ issues: [] }) },
    artifactSyncService: { syncChapterArtifacts: async () => ({ status: "completed", contentHash: "h", completedArtifacts: [] }) },
    contentFinalizationService: {
      finalizeChapterContent: async ({ assertExecutionOwnership }) => {
        newAttempt2 = chapterGenerationAttemptGuard.register("ch-a19-2");
        newAttempt2.activate();
        await prisma.chapter.update({
          where: { id: "ch-a19-2" },
          data: { chapterStatus: "generating" },
        });
        await assertExecutionOwnership();
        return {
          needsRepair: false,
          runtimePackage: {
            audit: { score: { coherence: 90, repetition: 90, pacing: 90, voice: 90, engagement: 90, overall: 90 }, reports: [], openIssues: [] },
            replanRecommendation: { recommended: false, reason: "", blockingIssueIds: [], affectedChapterOrders: [] },
          },
        };
      },
      commitFinalizedChapterContent: async () => {
        throw new Error("should not commit when superseded");
      },
    },
    lifecycleService: lifecycle,
    recordQualityAssessment: async () => {
      assessCalls2 += 1;
    },
  });

  await assert.rejects(
    () => runtime2.recheckNoChangeRepairResult({
      novelId: "novel-1",
      chapterId: "ch-a19-2",
      chapterOrder: 2,
      options: {},
      content: "原稿内容不变",
      reason: "无需修改",
      expectedContentHash: hashChapterContent("原稿内容不变"),
      contextPackage: { ...baseContextPackage, chapter: { id: "ch-a19-2", order: 2, title: "A19-2" } },
      helpers: noopHelpers,
    }),
    (error) => isSupersededGenerationError(error),
  );
  assert.equal(assessCalls2, 0, "A19-2: superseded recheck must not record quality assessment");
  assert.equal(await prisma.auditReport.count({ where: { novelId: "novel-1", chapterId: "ch-a19-2" } }), 0);
  const row2 = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-a19-2" } });
  assert.equal(row2.chapterStatus, "generating", "A19-2: must not overwrite new generation's status");
  assert.ok(newAttempt2?.isCurrent(), "A19-2: new attempt must retain ownership");
  newAttempt2.dispose();
  assert.equal(chapterGenerationAttemptGuard.getTrackedChapterCount(), 0);
  `);
});
