const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const express = require("express");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "v2-stage1-home-overview-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { errorHandler } = require("../../dist/middleware/errorHandler");
const { readNovelHomeOverview } = require("../../dist/services/novel/catalog");
const { registerNovelBaseRoutes } = require("../../dist/modules/novel/setup/http/novelBaseRoutes");

test.after(async () => {
  await prisma.$disconnect();
});

async function createV2Book(options) {
  const novel = await prisma.novel.create({
    data: {
      id: options.id,
      title: options.title,
      directorVersion: options.directorVersion ?? "v2",
      directorEpoch: options.directorEpoch ?? 0,
      narrativeForm: options.narrativeForm ?? "long_novel",
      estimatedChapterCount: options.estimatedChapterCount ?? 30,
      resourceReadyScore: options.resourceReadyScore ?? null,
      updatedAt: options.updatedAt ?? new Date(),
    },
  });
  return novel;
}

async function createDirectorRun(options) {
  await prisma.directorNextRun.create({
    data: {
      id: options.runId,
      novelId: options.novelId,
      driver: "assisted",
      planVersion: "v1",
      contractJson: JSON.stringify({ executionEpoch: options.executionEpoch ?? 0 }),
      control: {
        create: {
          novelId: options.novelId,
          status: options.status,
          pauseJson: options.pause ? JSON.stringify(options.pause) : null,
          gateJson: options.gate ? JSON.stringify(options.gate) : null,
          failureReason: options.failureReason ?? null,
        },
      },
    },
  });
}

test("T04: empty shelf returns zeroed summary and null primaryNovel without errors", async () => {
  const overview = await readNovelHomeOverview();
  assert.equal(overview.summary.totalNovels, 0);
  assert.equal(overview.summary.attentionCount, 0);
  assert.equal(overview.summary.totalWrittenChapters, 0);
  assert.equal(overview.primaryNovel, null);
  assert.deepEqual(overview.attentionNovels, []);
  assert.deepEqual(overview.recentNovels, []);
  assert.equal(overview.hasRunningWorkflow, false);
});

test("T04: single book tracks exact written chapters and latestWrittenChapterId skipping blank chapters", async () => {
  const book = await createV2Book({
    id: "t04-single-book",
    title: "单书测试",
    resourceReadyScore: 84,
  });
  const ch1 = await prisma.chapter.create({
    data: { novelId: book.id, order: 1, title: "第一章", content: "第一章正文内容。" },
  });
  const ch2 = await prisma.chapter.create({
    data: { novelId: book.id, order: 2, title: "第二章", content: "第二章最新正文内容。" },
  });
  await prisma.chapter.create({
    data: { novelId: book.id, order: 3, title: "第三章占位", content: "   \n\t  " },
  });

  const overview = await readNovelHomeOverview();
  assert.equal(overview.summary.totalNovels, 1);
  assert.equal(overview.summary.totalWrittenChapters, 2);
  assert.equal(overview.summary.averageResourceReadyScore, 84);
  assert.equal(overview.primaryNovel?.id, book.id);
  assert.equal(overview.primaryNovel?.bookProgress?.writtenChapters, 2);
  assert.equal(overview.primaryNovel?.bookProgress?.latestWrittenChapterId, ch2.id);
  assert.equal(overview.primaryNovel?.bookProgress?.latestWrittenChapterOrder, 2);
  assert.notEqual(overview.primaryNovel?.bookProgress?.latestWrittenChapterId, ch1.id);
  assert.equal(overview.primaryNovel?.workspaceSourceRoute, `/lab/director/${book.id}`);
  assert.ok(!overview.primaryNovel?.workspaceSourceRoute?.includes("directorTaskId"));
});

test("T04: 15-book shelf surfaces 13th+ books across waiting_recovery, failed, waiting_confirmation, manual_paused without auto-resuming", async () => {
  // Clean previous single-book fixture
  await prisma.novel.deleteMany({});

  const baseTime = Date.parse("2026-12-15T10:00:00.000Z");

  // Create 12 newer idle/writing books (positions 1..12 by updatedAt desc)
  for (let i = 1; i <= 12; i += 1) {
    const id = `t04-recent-${String(i).padStart(2, "0")}`;
    const book = await createV2Book({
      id,
      title: `近期作品 ${i}`,
      resourceReadyScore: 70,
      updatedAt: new Date(baseTime - i * 60_000),
    });
    await prisma.chapter.create({
      data: { novelId: book.id, order: 1, title: "第一章", content: `作品 ${i} 正文` },
    });
    if (i === 1) {
      await createDirectorRun({
        runId: `run-${id}`,
        novelId: id,
        status: "running",
      });
    }
  }

  // Book #13 (older than top 12): waiting_recovery (V2 retry budget pause)
  const book13 = await createV2Book({
    id: "t04-book-13-recovery",
    title: "第十三本·待恢复",
    resourceReadyScore: 80,
    updatedAt: new Date(baseTime - 13 * 60_000),
  });
  await createDirectorRun({
    runId: "run-book-13",
    novelId: book13.id,
    status: "paused",
    pause: { kind: "manual_recovery", reason: "execution_retry_budget_exhausted" },
  });

  // Book #14 (older than top 12): manual_paused (user_requested_pause)
  const book14 = await createV2Book({
    id: "t04-book-14-manual-paused",
    title: "第十四本·主动暂停",
    resourceReadyScore: 90,
    updatedAt: new Date(baseTime - 14 * 60_000),
  });
  await createDirectorRun({
    runId: "run-book-14",
    novelId: book14.id,
    status: "paused",
    pause: { kind: "manual_recovery", reason: "user_requested_pause" },
  });

  // Book #15 (older than top 12): waiting_confirmation (waiting_gate)
  const book15 = await createV2Book({
    id: "t04-book-15-confirm",
    title: "第十五本·待确认",
    resourceReadyScore: 60,
    updatedAt: new Date(baseTime - 15 * 60_000),
  });
  await createDirectorRun({
    runId: "run-book-15",
    novelId: book15.id,
    status: "waiting_gate",
    gate: { kind: "chapter_task_sheet" },
  });

  // Book #16 (older than top 12): failed
  const book16 = await createV2Book({
    id: "t04-book-16-failed",
    title: "第十六本·失败",
    resourceReadyScore: 50,
    updatedAt: new Date(baseTime - 16 * 60_000),
  });
  await createDirectorRun({
    runId: "run-book-16",
    novelId: book16.id,
    status: "failed",
    failureReason: "provider_timeout",
  });

  // Book #17 (V1 book with stale-epoch task that must NOT leak as active attention)
  const book17 = await createV2Book({
    id: "t04-book-17-v1-stale",
    title: "第十七本·旧代次不串用",
    directorVersion: "v1",
    directorEpoch: 2,
    updatedAt: new Date(baseTime - 17 * 60_000),
  });
  await prisma.novelWorkflowTask.create({
    data: {
      id: "stale-v1-task-epoch-0",
      novelId: book17.id,
      directorVersion: "v1",
      directorEpoch: 0,
      lane: "auto_director",
      title: "旧代次失败任务",
      status: "failed",
      pendingManualRecovery: true,
    },
  });

  // Query via HTTP route GET /api/novels/home-overview to verify routing precedence over /:id
  const app = express();
  const router = express.Router();
  registerNovelBaseRoutes({
    router,
    novelService: {
      listNovels: async () => { throw new Error("not used"); },
      createNovel: async () => { throw new Error("not used"); },
      getNovelById: async () => { throw new Error("must not hit /:id for /home-overview"); },
      updateNovel: async () => { throw new Error("not used"); },
      deleteNovel: async () => { throw new Error("not used"); },
    },
  });
  app.use("/api/novels", router);
  app.use(errorHandler);

  const server = app.listen(0);
  await once(server, "listening");
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/novels/home-overview`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    const overview = body.data;

    // Full-shelf stats cover all 17 books, not just top 12
    assert.equal(overview.summary.totalNovels, 17);
    assert.equal(overview.summary.runningCount, 1);
    assert.equal(overview.summary.waitingRecoveryCount, 1);
    assert.equal(overview.summary.failedCount, 1);
    assert.equal(overview.summary.waitingConfirmationCount, 1);
    assert.equal(overview.summary.manualPausedCount, 1);
    assert.equal(overview.summary.attentionCount, 4);
    assert.equal(overview.summary.totalWrittenChapters, 12);
    assert.equal(overview.hasRunningWorkflow, true);

    // Book #13 (waiting_recovery) wins primaryNovel even though it is outside top 12!
    assert.equal(overview.primaryNovel?.id, book13.id);
    assert.equal(overview.primaryNovel?.attentionCategory, "waiting_recovery");
    assert.equal(overview.primaryNovel?.workspaceSourceRoute, `/lab/director/${book13.id}`);

    // Remaining 3 attention books (#16 failed, #15 waiting_confirmation, #14 manual_paused) all appear with distinct categories
    const attentionById = new Map(overview.attentionNovels.map((item) => [item.id, item]));
    assert.equal(attentionById.size, 3);
    assert.equal(attentionById.get(book16.id)?.attentionCategory, "failed");
    assert.equal(attentionById.get(book15.id)?.attentionCategory, "waiting_confirmation");
    assert.equal(attentionById.get(book14.id)?.attentionCategory, "manual_paused");

    // Stale-epoch V1 task on Book #17 did NOT leak into attentionNovels
    assert.equal(attentionById.has(book17.id), false);

    // Opening Home MUST NOT auto-resume manual_paused or waiting_recovery runs
    const control13 = await prisma.directorNextRunControl.findUnique({ where: { runId: "run-book-13" } });
    const control14 = await prisma.directorNextRunControl.findUnique({ where: { runId: "run-book-14" } });
    assert.equal(control13?.status, "paused");
    assert.equal(control14?.status, "paused");
  } finally {
    server.close();
  }
});
