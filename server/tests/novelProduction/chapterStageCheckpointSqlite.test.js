const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("lightweight intra-chapter checkpoints reuse draft and initial acceptance, invalidate on edit, and fail open when corrupted", () => {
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
  let failOnCommit = true;

  function makeDeps() {
    return {
      loadDraftCheckpoint: (n, c, baselineHash) => store.loadDraft(n, c, scope, baselineHash),
      saveDraftCheckpoint: (n, c, baselineHash, payload) => store.saveDraft(n, c, scope, baselineHash, payload),
      loadInitialAcceptanceCheckpoint: (n, c, content) => store.loadInitialAcceptance(n, c, scope, content),
      saveInitialAcceptanceCheckpoint: (n, c, content, evaluation) => store.saveInitialAcceptance(n, c, scope, content, evaluation),
      validateRequest: (input) => ({ ...input }),
      ensureNovelCharacters: async () => {},
      assemble: async () => {
        const ch = await prisma.chapter.findUniqueOrThrow({ where: { id: "c-ckpt" } });
        return {
          novel: { id: "n-ckpt", title: "断点回归" },
          chapter: { id: ch.id, title: ch.title, order: ch.order, content: ch.content, expectation: null },
          contextPackage: { chapter: { order: 1 }, styleContext: null },
        };
      },
      generateDraftFromWriter: async () => {
        writerCalls += 1;
        return { content: "第一次写出的三千字初稿。" };
      },
      saveDraftAndArtifacts: async (n, c, content, state, options) => {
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

  // Run 1: generates draft, passes initial acceptance, then crashes right before commit.
  await assert.rejects(
    () => runChapterStagePipeline({ deps: makeDeps(), novelId: "n-ckpt", chapterId: "c-ckpt" }),
    /simulated crash before commit/,
  );
  assert.equal(writerCalls, 1);
  assert.equal(acceptanceCalls, 1);

  // Run 2 (resume): chapter prose is saved and initial acceptance is cached -> 0 extra writer or acceptance calls!
  failOnCommit = false;
  const resumed = await runChapterStagePipeline({ deps: makeDeps(), novelId: "n-ckpt", chapterId: "c-ckpt" });
  assert.equal(resumed.pass, true);
  assert.equal(writerCalls, 1, "writer must not be called again on resume");
  assert.equal(acceptanceCalls, 1, "initial acceptance must be reused from cache on resume");

  // Run 3: manual edit invalidates acceptance cache automatically via contentHash.
  await prisma.chapter.update({
    where: { id: "c-ckpt" },
    data: { content: "作者手工改写后的全新正文。" },
  });
  const afterEdit = await runChapterStagePipeline({ deps: makeDeps(), novelId: "n-ckpt", chapterId: "c-ckpt" });
  assert.equal(afterEdit.pass, true);
  assert.equal(acceptanceCalls, 2, "edited prose must trigger fresh acceptance");

  // Run 4: corrupted checkpoint metadata fails open instead of bricking the chapter.
  const current = await prisma.chapter.findUniqueOrThrow({ where: { id: "c-ckpt" } });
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
