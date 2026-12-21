const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("chapter provenance tracks manual edits, locks against overwrite, and projects to workspace", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "chapter-provenance-"));
  const script = String.raw`
const assert = require("node:assert/strict");
const { prisma } = require("./dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("./dist/db/runtimeMigrations");
const rag = require("./dist/services/novel/novelCoreSupport");
rag.queueRagUpsert = () => {};
rag.queueRagDelete = () => {};
const { NovelCoreCrudService } = require("./dist/services/novel/novelCoreCrudService");
const { readDirectorWorkspace } = require("./dist/app/director/workspace");
const { ProductionChapterLifecycleService, PrismaUnitProgressStore, hashProductionContent } = require("./dist/modules/production");
const { ProtectedProductionContentError } = require("./dist/modules/production/common");

(async () => {
  await ensureRuntimeDatabaseReady();
  await prisma.novel.create({ data: { id: "book-1", title: "测试书", estimatedChapterCount: 3 } });
  const aiChapter = await prisma.chapter.create({
    data: { id: "ch-1", novelId: "book-1", order: 1, title: "第一章", content: "AI 初稿", generationState: "approved", chapterStatus: "completed" },
  });
  const uneditedChapter = await prisma.chapter.create({
    data: { id: "ch-2", novelId: "book-1", order: 2, title: "第二章", content: "第二章 AI 正文", generationState: "drafted", chapterStatus: "completed" },
  });
  assert.equal(aiChapter.authorProvenance, "ai_generated");
  assert.equal(aiChapter.humanEditedAt, null);

  const service = new NovelCoreCrudService();
  service.volumeService.mirrorChapterIntoWorkspace = async () => {};

  const edited = await service.updateChapter("book-1", "ch-1", {
    content: "人工修改后的正文",
    expectedContent: "AI 初稿",
    expectedUpdatedAt: aiChapter.updatedAt.toISOString(),
  });
  assert.equal(edited.authorProvenance, "human_edited");
  assert.ok(edited.humanEditedAt instanceof Date);

  const locked = await service.setChapterProvenance("book-1", "ch-1", {
    locked: true,
    expectedUpdatedAt: edited.updatedAt.toISOString(),
  });
  assert.equal(locked.authorProvenance, "human_locked");

  await assert.rejects(
    () => service.setChapterProvenance("book-1", "ch-1", {
      locked: false,
      expectedUpdatedAt: edited.updatedAt.toISOString(),
    }),
    (error) => error && error.statusCode === 409,
  );

  await assert.rejects(
    () => service.updateChapter("book-1", "ch-1", {
      content: "试图直接改写已锁定章",
      expectedContent: "人工修改后的正文",
      expectedUpdatedAt: locked.updatedAt.toISOString(),
    }),
    (error) => error && error.statusCode === 409,
  );

  const lifecycle = new ProductionChapterLifecycleService();
  const unitRun = {
    id: "unit-run-1",
    ownerKey: "owner-1",
    novelId: "book-1",
    chapterId: "ch-1",
    version: 1,
    activeStage: "commit",
    activeRequestKey: "req-1",
    progress: {
      unit: { novelId: "book-1", chapterId: "ch-1", order: 1 },
      completed: ["prepare", "draft"],
      selected: "original",
      selectedContentHash: hashProductionContent("AI 试图覆盖的正文"),
    },
    artifacts: {},
    snapshots: {},
  };
  await assert.rejects(
    () => prisma.$transaction((tx) => lifecycle.commit(tx, unitRun, {
      content: "AI 试图覆盖的正文",
      expected: { content: locked.content, updatedAt: locked.updatedAt.toISOString() },
      generationState: "drafted",
      chapterStatus: "completed",
    })),
    (error) => error instanceof ProtectedProductionContentError,
  );

  const lockedAi = await service.setChapterProvenance("book-1", "ch-2", {
    locked: true,
    expectedUpdatedAt: uneditedChapter.updatedAt.toISOString(),
  });
  assert.equal(lockedAi.authorProvenance, "human_locked");

  const workspace = await readDirectorWorkspace("book-1");
  const wsCh1 = workspace.chapters.find((row) => row.id === "ch-1");
  const wsCh2 = workspace.chapters.find((row) => row.id === "ch-2");
  assert.equal(wsCh1.authorProvenance, "human_locked");
  assert.ok(wsCh1.humanEditedAt);
  assert.equal(wsCh2.authorProvenance, "human_locked");

  const unlockedEdited = await service.setChapterProvenance("book-1", "ch-1", {
    locked: false,
    expectedUpdatedAt: locked.updatedAt.toISOString(),
  });
  assert.equal(unlockedEdited.authorProvenance, "human_edited");

  const unlockedAi = await service.setChapterProvenance("book-1", "ch-2", {
    locked: false,
    expectedUpdatedAt: lockedAi.updatedAt.toISOString(),
  });
  assert.equal(unlockedAi.authorProvenance, "ai_generated");

  // Explicitly confirmed adoption is a separate workflow from an ordinary save.
  const { saveManualChapterContent } = require("./dist/services/novel/chapterEditor/persistence/ManualChapterStore");
  const protectedRow = await service.setChapterProvenance("book-1", "ch-1", { locked: true });
  const adopted = await prisma.$transaction(tx => saveManualChapterContent(tx, protectedRow, "确认采用的修改"));
  assert.equal(adopted.content, "确认采用的修改");
  assert.equal(adopted.authorProvenance, "human_locked");

  // #490: background metadata sync writing expectation must not break locking
  // when the chapter body content baseline still matches, and fact writer preserves updatedAt.
  const unlockedForSync = await service.setChapterProvenance("book-1", "ch-1", {
    locked: false,
    expectedContent: "确认采用的修改",
  });
  assert.equal(unlockedForSync.authorProvenance, "human_edited");
  const savedUpdatedAtBeforeSync = unlockedForSync.updatedAt;
  const { ChapterArtifactFactWriter } = require("./dist/services/novel/runtime/artifactSync/facts/ChapterArtifactFactWriter");
  const { buildChapterArtifactContentHash } = require("./dist/services/novel/runtime/artifactSync/ChapterArtifactContentVersion");
  const writer = new ChapterArtifactFactWriter(() => {});
  await writer.persist({
    novelId: "book-1",
    chapterId: "ch-1",
    chapterOrder: 1,
    content: "确认采用的修改",
    expectedContentHash: buildChapterArtifactContentHash("确认采用的修改"),
    artifactSyncPolicy: "director_v2",
    output: { summary: "后台同步生成的摘要", concreteFacts: [], stateDeltas: { characterStates: [] } },
  });
  const afterFactSync = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-1" } });
  assert.equal(afterFactSync.expectation, "后台同步生成的摘要");
  assert.equal(afterFactSync.updatedAt.getTime(), savedUpdatedAtBeforeSync.getTime());

  // Simulate an author saving while a real SQLite summary request is awaiting its model.
  const runner = require("./dist/prompting/core/promptRunner");
  const { NovelChapterSummaryService } = require("./dist/services/novel/NovelChapterSummaryService");
  const summaries = new NovelChapterSummaryService();
  summaries.queueRagUpsert = () => {};
  const originalPrompt = runner.runStructuredPrompt;
  const where = { id: "ch-2" };
  const readChapter = () => prisma.chapter.findUniqueOrThrow({ where });
  const readSummary = () => prisma.chapterSummary.findUniqueOrThrow({ where: { chapterId: "ch-2" } });
  try {
    runner.runStructuredPrompt = async () => ({ output: { summary: "有效摘要", concreteFacts: [] } });
    const before = await readChapter();
    await summaries.generateChapterSummary("book-1", "ch-2");
    assert.equal((await readChapter()).updatedAt.getTime(), before.updatedAt.getTime());
    assert.equal((await readChapter()).expectation, "有效摘要");
    assert.equal((await readSummary()).summary, "有效摘要");
    for (const change of [{ updatedAt: new Date(before.updatedAt.getTime() + 5000) }, { content: "保存后的新正文" }]) {
      const prior = await readChapter();
      const next = { updatedAt: prior.updatedAt, ...change };
      runner.runStructuredPrompt = async () => {
        await prisma.chapter.update({ where, data: next });
        return { output: { summary: "过期摘要", concreteFacts: [] } };
      };
      await assert.rejects(summaries.generateChapterSummary("book-1", "ch-2"), error =>
        error.statusCode === 409 && error.details?.uiMessage?.key === "serviceErrors:chapterSummaryVersionChanged");
      const current = await readChapter();
      assert.equal(current.content, next.content ?? prior.content);
      assert.equal(current.updatedAt.getTime(), next.updatedAt.getTime());
      assert.equal(current.expectation, "有效摘要");
      assert.equal((await readSummary()).summary, "有效摘要");
    }
  } finally {
    runner.runStructuredPrompt = originalPrompt;
  }

  // Even if another metadata writer bumps updatedAt, locking with matching expectedContent succeeds.
  const drifted = await prisma.chapter.update({
    where: { id: "ch-1" },
    data: { expectation: "其他元数据变更", updatedAt: new Date(savedUpdatedAtBeforeSync.getTime() + 5000) },
  });
  assert.notEqual(drifted.updatedAt.getTime(), savedUpdatedAtBeforeSync.getTime());
  const lockedAfterDrift = await service.setChapterProvenance("book-1", "ch-1", {
    locked: true,
    expectedUpdatedAt: savedUpdatedAtBeforeSync.toISOString(),
    expectedContent: "确认采用的修改",
  });
  assert.equal(lockedAfterDrift.authorProvenance, "human_locked");

  // If the actual body changed, locking with stale expectedContent still rejects with 409.
  await assert.rejects(
    () => service.setChapterProvenance("book-1", "ch-1", {
      locked: false,
      expectedContent: "旧正文内容",
    }),
    (error) => error && error.statusCode === 409,
  );

  // #491: deleteChapter & updateChapter return typed 404/409 AppErrors instead of bare 500 Errors.
  await assert.rejects(
    () => service.updateChapter("book-1", "missing-chapter", { content: "x" }),
    (error) => error && error.statusCode === 404,
  );
  await assert.rejects(
    () => service.deleteChapter("book-1", "missing-chapter"),
    (error) => error && error.statusCode === 404,
  );
  await assert.rejects(
    () => service.deleteChapter("book-1", "ch-1"),
    (error) => error && error.statusCode === 409 && /空白手动章节/.test(error.message),
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
`;
  const serverDir = path.resolve(__dirname, "../..");
  const dbPath = path.join(directory, "test.sqlite").replace(/\\/g, "/");
  const run = spawnSync(process.execPath, ["-e", script], {
    cwd: serverDir,
    encoding: "utf8",
    env: {
      ...process.env,
      NODE_ENV: "test",
      AI_NOVEL_RUNTIME: "desktop",
      AI_NOVEL_APP_DATA_DIR: directory,
      DATABASE_URL: `file:${dbPath}`,
    },
    timeout: 120_000,
  });
  try {
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
