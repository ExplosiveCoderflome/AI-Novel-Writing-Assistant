const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("lightweight intra-chapter checkpoints reuse draft and initial acceptance, invalidate on edit/context/model drift, and fail open on malformed rows", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "chapter-stage-checkpoint-"));
  const dbPath = path.join(directory, "test.db");
  const script = String.raw`
const assert = require("node:assert/strict");
const { prisma } = require("./dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("./dist/db/runtimeMigrations");
const { ChapterPipelineStageCheckpointStore } = require("./dist/services/novel/runtime/artifactSync");
const { runChapterStagePipeline } = require("./dist/services/novel/runtime/pipeline");
const { ChapterLifecycleService, hashChapterContent } = require("./dist/services/novel/runtime/lifecycle");

(async () => {
  await ensureRuntimeDatabaseReady();
  await prisma.novel.create({ data: { id: "n-ckpt", title: "断点回归" } });
  await prisma.chapter.create({
    data: { id: "c-ckpt", novelId: "n-ckpt", order: 1, title: "第一章", content: "" },
  });

  const store = new ChapterPipelineStageCheckpointStore();
  const lifecycle = new ChapterLifecycleService();
  const scope = "run-1";
  let writerCalls = 0;
  let acceptanceCalls = 0;
  let failOnDraftSave = true;
  let failOnCommit = true;
  let currentMission = "初版任务单";

  function makeDeps() {
    return {
      loadDraftCheckpoint: (n, c, baselineHash) => store.loadDraft(n, c, scope, baselineHash),
      saveDraftCheckpoint: (n, c, baselineHash, payload) => store.saveDraft(n, c, scope, baselineHash, payload),
      loadInitialAcceptanceCheckpoint: (n, c, content, fingerprint) => store.loadInitialAcceptance(n, c, scope, content, fingerprint),
      saveInitialAcceptanceCheckpoint: (n, c, content, evaluation, fingerprint) => store.saveInitialAcceptance(n, c, scope, content, evaluation, fingerprint),
      validateRequest: (input) => ({ ...input }),
      ensureNovelCharacters: async () => {},
      assemble: async () => {
        const ch = await prisma.chapter.findUniqueOrThrow({ where: { id: "c-ckpt" } });
        return {
          novel: { id: "n-ckpt", title: "断点回归" },
          chapter: { id: ch.id, title: ch.title, order: ch.order, content: ch.content, expectation: null },
          contextPackage: {
            chapter: { order: 1 },
            styleContext: null,
            chapterWriteContext: {
              chapterMission: { summary: currentMission },
              obligationContract: { mustHitNow: ["推进主线"] },
              previousChapterTail: "上一章结尾。",
            },
          },
        };
      },
      generateDraftFromWriter: async () => {
        writerCalls += 1;
        return { content: "第一次写出的三千字初稿。" };
      },
      saveDraftAndArtifacts: async (n, c, content, state, options) => {
        if (failOnDraftSave) throw new Error("simulated crash before saving draft");
        await lifecycle.saveWorkingContent({
          novelId: n,
          chapterId: c,
          content,
          generationState: state,
          expectedContentHash: options?.expectedContentHash,
        });
      },
      finalizeChapterContent: async ({ content }) => {
        acceptanceCalls += 1;
        return {
          finalContent: content,
          needsRepair: false,
          runtimePackage: {
            novelId: "n-ckpt",
            chapterId: "c-ckpt",
            context: { styleContext: null },
            audit: {
              score: { coherence: 88, pacing: 85, repetition: 86, engagement: 84, voice: 85, overall: 86 },
              hasBlockingIssues: false,
              openIssues: [],
              reports: [],
            },
            meta: { acceptanceStatus: "accepted", continuePolicy: "continue", riskTags: [], repairDirectives: [] },
            timelineCheck: { status: "passed" },
          },
        };
      },
      commitFinalizedChapterContent: async () => {
        if (failOnCommit) throw new Error("simulated crash before commit");
      },
      syncFinalChapterArtifacts: async (_n, _c, content) => ({
        status: "completed",
        contentHash: content,
        completedArtifacts: ["artifact_delta"],
      }),
      markChapterGenerationState: async () => {},
      markChapterNeedsRepair: async () => {},
    };
  }

  // Run 0: generates draft, persists draft checkpoint, then crashes before writing Chapter.content.
  await assert.rejects(
    () => runChapterStagePipeline({
      deps: makeDeps(),
      novelId: "n-ckpt",
      chapterId: "c-ckpt",
      options: { provider: "deepseek", model: "deepseek-chat" },
    }),
    /simulated crash before saving draft/,
  );
  assert.equal(writerCalls, 1);
  assert.equal(acceptanceCalls, 0);
  const afterCrash0 = await prisma.chapter.findUniqueOrThrow({ where: { id: "c-ckpt" } });
  assert.equal(afterCrash0.content, "", "chapter content must still be empty so Run 1 genuinely executes draft stage");

  // Run 1: chapter is still empty, hits draft checkpoint without re-calling writer, saves draft, runs acceptance, then crashes before commit.
  failOnDraftSave = false;
  await assert.rejects(
    () => runChapterStagePipeline({
      deps: makeDeps(),
      novelId: "n-ckpt",
      chapterId: "c-ckpt",
      options: { provider: "deepseek", model: "deepseek-chat" },
    }),
    /simulated crash before commit/,
  );
  assert.equal(writerCalls, 1, "draft checkpoint must be reused while chapter content is still empty");
  assert.equal(acceptanceCalls, 1);

  // Run 2 (resume with same model & context): skips writer and reuses initial acceptance cache.
  failOnCommit = false;
  const resumed = await runChapterStagePipeline({
    deps: makeDeps(),
    novelId: "n-ckpt",
    chapterId: "c-ckpt",
    options: { provider: "deepseek", model: "deepseek-chat" },
  });
  assert.equal(resumed.pass, true);
  assert.equal(writerCalls, 1, "writer must not be called again on resume");
  assert.equal(acceptanceCalls, 1, "initial acceptance must be reused from cache on resume");

  // Run 3: editing plan/mission invalidates acceptance cache even though prose did not change.
  currentMission = "修改后的任务单";
  const afterPlanEdit = await runChapterStagePipeline({
    deps: makeDeps(),
    novelId: "n-ckpt",
    chapterId: "c-ckpt",
    options: { provider: "deepseek", model: "deepseek-chat" },
  });
  assert.equal(afterPlanEdit.pass, true);
  assert.equal(acceptanceCalls, 2, "plan/context change must invalidate cached initial acceptance");

  // Run 4: switching model invalidates acceptance cache even with same prose and mission.
  const afterModelSwitch = await runChapterStagePipeline({
    deps: makeDeps(),
    novelId: "n-ckpt",
    chapterId: "c-ckpt",
    options: { provider: "openai", model: "gpt-5-mini" },
  });
  assert.equal(afterModelSwitch.pass, true);
  assert.equal(acceptanceCalls, 3, "model switch must invalidate cached initial acceptance");

  // Run 5: parseable JSON that lacks required audit.score/openIssues degrades cleanly to cache miss.
  const current = await prisma.chapter.findUniqueOrThrow({ where: { id: "c-ckpt" } });
  await prisma.chapterArtifactSyncCheckpoint.updateMany({
    where: { novelId: "n-ckpt", chapterId: "c-ckpt", artifactType: "chapter_pipeline_acceptance_cache:v1" },
    data: {
      metadataJson: JSON.stringify({
        schemaVersion: 1,
        evaluation: {
          finalContent: current.content,
          runtimePackage: { audit: {}, context: {} },
          needsRepair: false,
        },
      }),
    },
  });
  assert.equal(await store.loadInitialAcceptance("n-ckpt", "c-ckpt", scope, current.content), null);

  // Run 6: unparseable JSON fails open instead of bricking the chapter.
  const emptyBaselineHash = hashChapterContent("");
  await prisma.chapterArtifactSyncCheckpoint.updateMany({
    where: { novelId: "n-ckpt", chapterId: "c-ckpt" },
    data: { metadataJson: "{broken-json" },
  });
  assert.equal(await store.loadDraft("n-ckpt", "c-ckpt", scope, emptyBaselineHash), null);
  assert.equal(await store.loadInitialAcceptance("n-ckpt", "c-ckpt", scope, current.content), null);

  await prisma.$disconnect();
})().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
`;
  try {
    const result = spawnSync(process.execPath, ["-e", script], {
      cwd: path.resolve(__dirname, "../.."),
      encoding: "utf8",
      env: {
        ...process.env,
        AI_NOVEL_RUNTIME: "desktop",
        AI_NOVEL_APP_DATA_DIR: directory,
        DATABASE_URL: `file:${dbPath.replace(/\\/g, "/")}`,
        NODE_ENV: "test",
        RAG_ENABLED: "false",
      },
      timeout: 60000,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
