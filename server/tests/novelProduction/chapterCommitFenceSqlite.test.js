const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("fenced chapter lifecycle saves reject concurrent manual edits and preserve user prose", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "chapter-commit-fence-"));
  const dbPath = path.join(directory, "test.db");
  const script = String.raw`
const assert = require("node:assert/strict");
const { prisma } = require("./dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("./dist/db/runtimeMigrations");
const {
  ChapterLifecycleService,
  ChapterContentVersionConflictError,
  hashChapterContent,
} = require("./dist/services/novel/runtime/lifecycle");

(async () => {
  await ensureRuntimeDatabaseReady();
  await prisma.novel.create({ data: { id: "novel-fence", title: "围栏回归" } });
  const initial = await prisma.chapter.create({
    data: { id: "ch-1", novelId: "novel-fence", order: 1, title: "第一章", content: "" },
  });

  const lifecycle = new ChapterLifecycleService();
  const emptyHash = hashChapterContent("");

  // 1. Matching expectedContentHash succeeds for initial draft commit.
  await lifecycle.saveWorkingContent({
    novelId: "novel-fence",
    chapterId: "ch-1",
    content: "AI生成的初稿正文。",
    generationState: "drafted",
    expectedContentHash: emptyHash,
    expectedUpdatedAt: initial.updatedAt,
  });
  const afterDraft = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-1" } });
  assert.equal(afterDraft.content, "AI生成的初稿正文。");
  const draftHash = hashChapterContent(afterDraft.content);

  // 2. Simulate concurrent author edit in the editor while AI repair is running.
  await prisma.chapter.update({
    where: { id: "ch-1" },
    data: { content: "作者刚刚手动改写的正文。" },
  });

  // 3. Stale AI repair attempt with old draftHash must be rejected with 409 conflict.
  await assert.rejects(
    () => lifecycle.saveWorkingContent({
      novelId: "novel-fence",
      chapterId: "ch-1",
      content: "旧任务产出的修复候选稿。",
      generationState: "repaired",
      expectedContentHash: draftHash,
    }),
    (err) => err instanceof ChapterContentVersionConflictError && err.statusCode === 409,
  );

  // 4. Author's manual prose remains untouched.
  const preserved = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-1" } });
  assert.equal(preserved.content, "作者刚刚手动改写的正文。");

  // 5. Fresh save matching current hash and updatedAt succeeds.
  await lifecycle.saveWorkingContent({
    novelId: "novel-fence",
    chapterId: "ch-1",
    content: "基于作者最新稿的修复稿。",
    generationState: "repaired",
    expectedContentHash: hashChapterContent(preserved.content),
    expectedUpdatedAt: preserved.updatedAt,
  });
  const finalRow = await prisma.chapter.findUniqueOrThrow({ where: { id: "ch-1" } });
  assert.equal(finalRow.content, "基于作者最新稿的修复稿。");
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
