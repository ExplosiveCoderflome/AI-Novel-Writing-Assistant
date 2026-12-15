const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { performance } = require("node:perf_hooks");
const express = require("express");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "v2-stage1-on-demand-loading-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { errorHandler } = require("../../dist/middleware/errorHandler");
const { mountDirectorNext } = require("../../dist/modules/director/http");
const {
  readDirectorWorkspace,
  readDirectorWorkspaceChapter,
  readDirectorWorkspaceChaptersBatch,
  readDirectorWorkspaceDelta,
  readDirectorWorkspaceStatus,
} = require("../../dist/app/director/workspace");
const { readNovelBookProgress } = require("../../dist/services/novel/catalog/queries/NovelBookProgressQuery");
const {
  ECMASCRIPT_WHITESPACE_CHARS,
  buildSqlHasNonWhitespaceExpr,
  buildSqlTrimmedLengthExpr,
} = require("../../dist/db/sqlWhitespace");
const { Prisma } = require("@prisma/client");
const { seedBookWithVolumes } = require("./issue415VolumeFixture.cjs");

test.after(async () => {
  await prisma.$disconnect();
});

async function withDirectorServer(run) {
  const app = express();
  app.use(express.json());
  mountDirectorNext(app, {
    commandService: { execute: async () => ({ runId: "unused", controlVersion: 0 }) },
    projectionService: { get: async () => ({}) },
    runRepository: {
      findActiveRunIdByNovel: async () => null,
      listRunIds: async () => [],
      getContract: async () => null,
      getControl: async () => null,
    },
    eventLog: { list: async () => [] },
    readWorkspace: readDirectorWorkspace,
    readWorkspaceStatus: readDirectorWorkspaceStatus,
    readWorkspaceDelta: readDirectorWorkspaceDelta,
    readWorkspaceChapter: readDirectorWorkspaceChapter,
    readWorkspaceChaptersBatch: readDirectorWorkspaceChaptersBatch,
  });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/director-next`;
  try {
    return await run(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("T06 parity: summary mode matches full mode across written, blank, whitespace, locked, quality-debt, and review-batch chapters", async () => {
  const { novel, chapters } = await seedBookWithVolumes("t06-parity");
  const debtFlags = JSON.stringify({
    qualityDebt: {
      reason: "结尾悬念待补强",
      detectedAt: "2026-12-15T00:00:00.000Z",
    },
  });

  await prisma.chapter.update({
    where: { id: chapters[0].id },
    data: {
      content: "  第一章：旧城雨夜，主角推开铁门。\n第二段继续展开。  ",
      chapterStatus: "completed",
      generationState: "approved",
      authorProvenance: "human_edited",
      humanEditedAt: new Date("2026-12-15T01:00:00.000Z"),
    },
  });
  await prisma.chapter.update({
    where: { id: chapters[1].id },
    data: {
      content: "   \n\t\u3000\u00a0  ",
      chapterStatus: "unplanned",
      generationState: "planned",
    },
  });
  await prisma.chapter.update({
    where: { id: chapters[2].id },
    data: {
      content: "",
      chapterStatus: "unplanned",
      generationState: "planned",
    },
  });
  const ch4 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 4,
      title: "第四章人工锁定",
      content: "第四章作者定稿正文，不容自动覆盖。",
      chapterStatus: "completed",
      generationState: "approved",
      authorProvenance: "human_locked",
      humanEditedAt: new Date("2026-12-15T02:00:00.000Z"),
    },
  });
  const ch5 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 5,
      title: "第五章质量债",
      content: "第五章已降级定稿，等待后续复查。",
      chapterStatus: "completed",
      generationState: "approved",
      riskFlags: debtFlags,
    },
  });

  const [full, summaryWithCh1, summaryFallbackLatest] = await Promise.all([
    readDirectorWorkspace(novel.id),
    readDirectorWorkspace(novel.id, {
      proseMode: "summary",
      includeChapterIds: [chapters[0].id],
      includeLatestWritten: true,
    }),
    readDirectorWorkspace(novel.id, {
      proseMode: "summary",
      includeLatestWritten: true,
    }),
  ]);

  assert.equal(full.proseMode, "full");
  assert.equal(summaryWithCh1.proseMode, "summary");
  assert.equal(summaryWithCh1.revision.chapterCount, full.revision.chapterCount);
  assert.equal(summaryWithCh1.revision.writtenChapterCount, full.revision.writtenChapterCount);
  assert.equal(summaryWithCh1.revision.totalWordCount, full.revision.totalWordCount);
  assert.deepEqual(summaryWithCh1.bookCompletion, full.bookCompletion);
  assert.equal(summaryWithCh1.materials.openQualityDebtCount, full.materials.openQualityDebtCount);

  // Per-chapter metadata parity
  assert.equal(summaryWithCh1.chapters.length, full.chapters.length);
  for (let i = 0; i < full.chapters.length; i++) {
    const f = full.chapters[i];
    const s = summaryWithCh1.chapters[i];
    assert.equal(s.id, f.id);
    assert.equal(s.order, f.order);
    assert.equal(s.hasContent, f.hasContent);
    assert.equal(s.wordCount, f.wordCount);
    assert.equal(s.status, f.status);
    assert.deepEqual(s.qualityDebt, f.qualityDebt);
    assert.equal(s.authorProvenance, f.authorProvenance);
  }

  // Only ch1 is inline-loaded; ch4 & ch5 are unloaded; ch2 & ch3 are empty
  const byId = new Map(summaryWithCh1.chapters.map((row) => [row.id, row]));
  assert.equal(byId.get(chapters[0].id).contentAvailability, "loaded");
  assert.ok(byId.get(chapters[0].id).content.includes("第一章：旧城雨夜"));
  assert.equal(byId.get(chapters[1].id).contentAvailability, "empty");
  assert.equal(byId.get(chapters[1].id).content, null);
  assert.equal(byId.get(chapters[2].id).contentAvailability, "empty");
  assert.equal(byId.get(chapters[2].id).content, null);
  assert.equal(byId.get(ch4.id).contentAvailability, "unloaded");
  assert.equal(byId.get(ch4.id).content, null);
  assert.equal(byId.get(ch5.id).contentAvailability, "unloaded");
  assert.equal(byId.get(ch5.id).content, null);

  // Fallback latest written loads only ch5 (highest written order)
  const fallbackLoaded = summaryFallbackLatest.chapters.filter((row) => row.contentAvailability === "loaded");
  assert.deepEqual(fallbackLoaded.map((row) => row.id), [ch5.id]);
});

test("T06 SQL dialect & Unicode whitespace parity: PostgreSQL uses CHAR_LENGTH/BTRIM without char(), and full/summary/home agree on special whitespace", async () => {
  // 1. Verify PostgreSQL SQL generation emits valid PG syntax without SQLite-only char()
  const pgLenSql = buildSqlTrimmedLengthExpr(Prisma.raw('"content"'), "postgresql");
  assert.match(pgLenSql.strings.join("?"), /CHAR_LENGTH\(BTRIM\(COALESCE\("content", ''\), \?\)\)/);
  assert.doesNotMatch(pgLenSql.strings.join("?"), /\bchar\(/i);
  assert.equal(pgLenSql.values[0], ECMASCRIPT_WHITESPACE_CHARS);

  const pgHasSql = buildSqlHasNonWhitespaceExpr(Prisma.raw('"content"'), "postgresql");
  assert.match(pgHasSql.strings.join("?"), /CHAR_LENGTH\(BTRIM\(COALESCE\("content", ''\), \?\)\) > 0/);

  const sqliteLenSql = buildSqlTrimmedLengthExpr(Prisma.raw('"content"'), "sqlite");
  assert.match(sqliteLenSql.strings.join("?"), /LENGTH\(TRIM\(COALESCE\("content", ''\), \?\)\)/);
  assert.doesNotMatch(sqliteLenSql.strings.join("?"), /\bchar\(/i);

  // 2. Special Unicode whitespace parity across full workspace, summary workspace, and home progress
  const { novel, chapters } = await seedBookWithVolumes("t06-unicode-ws");
  await prisma.chapter.update({
    where: { id: chapters[0].id },
    data: { content: "\ufeff\u2003真实正文首章\u3000" },
  });
  await prisma.chapter.update({
    where: { id: chapters[1].id },
    data: { content: "\u00a0\u3000\u2003\u2028\u2029\ufeff" },
  });
  await prisma.chapter.update({
    where: { id: chapters[2].id },
    data: { content: " \t\n\r\u1680\u202f\u205f " },
  });

  const [full, summary, progressMap] = await Promise.all([
    readDirectorWorkspace(novel.id),
    readDirectorWorkspace(novel.id, { proseMode: "summary", includeLatestWritten: false }),
    readNovelBookProgress([{
      id: novel.id,
      directorVersion: "v2",
      directorEpoch: 0,
      narrativeForm: "long_novel",
      estimatedChapterCount: 30,
    }], { includeLatestWrittenChapter: true }),
  ]);

  const homeProgress = progressMap.get(novel.id);
  assert.equal(full.revision.writtenChapterCount, 1);
  assert.equal(summary.revision.writtenChapterCount, 1);
  assert.equal(homeProgress.writtenChapters, 1);
  assert.equal(homeProgress.latestWrittenChapterId, chapters[0].id);
  assert.equal(summary.chapters[0].wordCount, full.chapters[0].wordCount);
  assert.equal(summary.chapters[0].wordCount, 6);
  assert.equal(summary.chapters[1].hasContent, false);
  assert.equal(summary.chapters[1].contentAvailability, "empty");
  assert.equal(summary.chapters[2].hasContent, false);
  assert.equal(summary.chapters[2].contentAvailability, "empty");
});

test("T06 HTTP endpoints: single-chapter, batch-range, manuscript isolation, cross-book 404, and validation limits", async () => {
  const { novel: bookA, chapters: chaptersA } = await seedBookWithVolumes("t06-http-a");
  const { novel: bookB, chapters: chaptersB } = await seedBookWithVolumes("t06-http-b");

  await prisma.chapter.update({ where: { id: chaptersA[0].id }, data: { content: "A书第一章正文。" } });
  await prisma.chapter.update({ where: { id: chaptersA[1].id }, data: { content: "A书第二章正文。" } });
  await prisma.chapter.update({ where: { id: chaptersA[2].id }, data: { content: "A书第三章正文。" } });
  await prisma.chapter.update({ where: { id: chaptersB[0].id }, data: { content: "B书第一章正文。" } });

  // Also test ManuscriptProject active vs archived isolation on a dedicated book
  const msBook = await prisma.novel.create({
    data: {
      title: "T06 原稿隔离测试书",
      directorVersion: "v2",
      directorEpoch: 0,
      estimatedChapterCount: 2,
    },
  });
  const msActiveCh = await prisma.chapter.create({
    data: { novelId: msBook.id, order: 1, title: "原稿活跃章", content: "原稿活跃章正文内容。" },
  });
  const msArchivedCh = await prisma.chapter.create({
    data: { novelId: msBook.id, order: 2, title: "原稿归档章", content: "不应暴露的归档正文。" },
  });
  const msProject = await prisma.manuscriptProject.create({
    data: {
      novelId: msBook.id,
      structureVersion: 1,
      units: {
        create: [
          {
            displayOrder: 1,
            originalTitle: "原稿活跃章",
            chapterId: msActiveCh.id,
            status: "active",
            workingRevision: 1,
            contentHash: "ms-active-hash",
            sourceRangesJson: "[]",
          },
          {
            displayOrder: 2,
            originalTitle: "原稿归档章",
            chapterId: msArchivedCh.id,
            status: "archived",
            workingRevision: 1,
            contentHash: "ms-archived-hash",
            sourceRangesJson: "[]",
          },
        ],
      },
    },
  });

  await withDirectorServer(async (baseUrl) => {
    // Legacy default /workspace remains full mode
    const legacyRes = await fetch(`${baseUrl}/novels/${bookA.id}/workspace`);
    assert.equal(legacyRes.status, 200);
    const legacyBody = await legacyRes.json();
    assert.equal(legacyBody.data.proseMode, "full");
    assert.equal(legacyBody.data.chapters.every((row) => row.contentAvailability === "loaded"), true);

    // Summary workspace loads only requested chapter
    const summaryRes = await fetch(
      `${baseUrl}/novels/${bookA.id}/workspace?proseMode=summary&includeChapterIds=${chaptersA[0].id}&includeLatestWritten=1`,
    );
    assert.equal(summaryRes.status, 200);
    const summaryBody = await summaryRes.json();
    assert.equal(summaryBody.data.proseMode, "summary");
    assert.deepEqual(
      summaryBody.data.chapters.filter((row) => row.contentAvailability === "loaded").map((row) => row.id),
      [chaptersA[0].id],
    );

    // Single-chapter endpoint fetches ch2 on demand
    const singleRes = await fetch(`${baseUrl}/novels/${bookA.id}/workspace/chapters/${chaptersA[1].id}`);
    assert.equal(singleRes.status, 200);
    const singleBody = await singleRes.json();
    assert.equal(singleBody.data.id, chaptersA[1].id);
    assert.equal(singleBody.data.contentAvailability, "loaded");
    assert.equal(singleBody.data.content, "A书第二章正文。");
    assert.equal(singleBody.data.activeManuscriptProjectId, null);

    // Cross-book chapter read returns 404
    const crossRes = await fetch(`${baseUrl}/novels/${bookA.id}/workspace/chapters/${chaptersB[0].id}`);
    assert.equal(crossRes.status, 404);

    // Batch range endpoint fetches orders 2..3 only
    const rangeRes = await fetch(`${baseUrl}/novels/${bookA.id}/workspace/chapters?from=2&to=3`);
    assert.equal(rangeRes.status, 200);
    const rangeBody = await rangeRes.json();
    assert.deepEqual(rangeBody.data.chapters.map((row) => row.order), [2, 3]);
    assert.equal(rangeBody.data.chapters.every((row) => row.contentAvailability === "loaded"), true);

    // Batch endpoint rejects > 50 span and missing filters
    const tooWideRes = await fetch(`${baseUrl}/novels/${bookA.id}/workspace/chapters?from=1&to=60`);
    assert.equal(tooWideRes.status, 400);
    const emptyFilterRes = await fetch(`${baseUrl}/novels/${bookA.id}/workspace/chapters`);
    assert.equal(emptyFilterRes.status, 400);

    // Manuscript isolation: summary & single-chapter expose only active unit, archived returns 404
    const msSummaryRes = await fetch(`${baseUrl}/novels/${msBook.id}/workspace?proseMode=summary&includeLatestWritten=0`);
    assert.equal(msSummaryRes.status, 200);
    const msSummaryBody = await msSummaryRes.json();
    assert.equal(msSummaryBody.data.chapters.length, 1);
    assert.equal(msSummaryBody.data.chapters[0].id, msActiveCh.id);
    assert.equal(msSummaryBody.data.chapters[0].contentAvailability, "unloaded");

    const msSingleOk = await fetch(`${baseUrl}/novels/${msBook.id}/workspace/chapters/${msActiveCh.id}`);
    assert.equal(msSingleOk.status, 200);
    const msSingleBody = await msSingleOk.json();
    assert.equal(msSingleBody.data.activeManuscriptProjectId, msProject.id);
    assert.equal(msSingleBody.data.content, "原稿活跃章正文内容。");

    const msArchivedRes = await fetch(`${baseUrl}/novels/${msBook.id}/workspace/chapters/${msArchivedCh.id}`);
    assert.equal(msArchivedRes.status, 404);
  });
});

async function seedSizedBook(prefix, chapterCount, charsPerChapter) {
  const novel = await prisma.novel.create({
    data: {
      title: `${prefix}-${chapterCount}章基准样本`,
      description: "阶段一 T06 按章加载正文性能对比样本。",
      directorVersion: "v2",
      directorEpoch: 0,
      estimatedChapterCount: chapterCount,
    },
  });
  const paragraph = "夜风穿过旧城石巷，林渊攥紧手中残页，听见远处钟楼敲响第三声。".repeat(
    Math.ceil(charsPerChapter / 30),
  ).slice(0, charsPerChapter);

  const rawDb = new Sqlite(database);
  const insert = rawDb.prepare(`
    INSERT INTO "Chapter" ("id", "novelId", "order", "title", "content", "generationState", "chapterStatus", "authorProvenance", "createdAt", "updatedAt")
    VALUES (?, ?, ?, ?, ?, 'approved', 'completed', 'ai_generated', ?, ?)
  `);
  const now = new Date("2026-12-15T06:00:00.000Z").toISOString();
  const tx = rawDb.transaction(() => {
    for (let i = 1; i <= chapterCount; i++) {
      insert.run(
        `${prefix}-ch-${String(i).padStart(4, "0")}`,
        novel.id,
        i,
        `第 ${i} 章 · 节点推进`,
        `第${i}章：${paragraph}`,
        now,
        now,
      );
    }
  });
  tx();
  rawDb.close();
  return novel;
}

test("T06 benchmark: 2,000-chapter long book & 30-chapter small book payload, latency, switch, and 30x unchanged delta", async () => {
  const [longNovel, smallNovel] = await Promise.all([
    seedSizedBook("t06-2000", 2000, 1500),
    seedSizedBook("t06-30", 30, 1200),
  ]);

  await withDirectorServer(async (baseUrl) => {
    // 1. 2,000-chapter full vs summary first-open + single-chapter switch + 30x unchanged delta
    const longFullStart = performance.now();
    const longFullRes = await fetch(`${baseUrl}/novels/${longNovel.id}/workspace`);
    const longFullText = await longFullRes.text();
    const longFullMs = performance.now() - longFullStart;
    const longFullBytes = Buffer.byteLength(longFullText, "utf8");

    const ch800Id = "t06-2000-ch-0800";
    const ch801Id = "t06-2000-ch-0801";

    const longSummaryStart = performance.now();
    const longSummaryRes = await fetch(
      `${baseUrl}/novels/${longNovel.id}/workspace?proseMode=summary&includeChapterIds=${ch800Id}&includeLatestWritten=1`,
    );
    const longSummaryText = await longSummaryRes.text();
    const longSummaryMs = performance.now() - longSummaryStart;
    const longSummaryBytes = Buffer.byteLength(longSummaryText, "utf8");
    const longSummaryJson = JSON.parse(longSummaryText);

    assert.equal(longSummaryJson.data.chapters.length, 2000);
    assert.equal(longSummaryJson.data.revision.writtenChapterCount, 2000);
    assert.deepEqual(
      longSummaryJson.data.chapters.filter((row) => row.contentAvailability === "loaded").map((row) => row.id),
      [ch800Id],
    );
    assert.equal(
      longSummaryJson.data.chapters.filter((row) => row.contentAvailability === "unloaded").length,
      1999,
    );

    const payloadReductionPct = ((longFullBytes - longSummaryBytes) / longFullBytes) * 100;
    assert.ok(
      payloadReductionPct >= 90,
      `Expected >= 90% payload reduction on 2,000-chapter book, got ${payloadReductionPct.toFixed(1)}% (${longSummaryBytes} vs ${longFullBytes})`,
    );

    // Chapter switch (Ch 800 -> Ch 801)
    const switchStart = performance.now();
    const switchRes = await fetch(`${baseUrl}/novels/${longNovel.id}/workspace/chapters/${ch801Id}`);
    const switchText = await switchRes.text();
    const switchMs = performance.now() - switchStart;
    const switchBytes = Buffer.byteLength(switchText, "utf8");
    const switchJson = JSON.parse(switchText);
    assert.equal(switchRes.status, 200);
    assert.equal(switchJson.data.id, ch801Id);
    assert.ok(switchJson.data.content.startsWith("第801章："));
    assert.ok(switchBytes < 32 * 1024, `Expected single-chapter payload < 32 KB, got ${switchBytes}`);

    // 30x unchanged delta refreshes
    const knownRevision = longSummaryJson.data.revision.workspaceRevision;
    const deltaTimes = [];
    let deltaBytes = 0;
    for (let i = 0; i < 30; i++) {
      const start = performance.now();
      const deltaRes = await fetch(
        `${baseUrl}/novels/${longNovel.id}/workspace/delta?knownRevision=${encodeURIComponent(knownRevision)}&proseMode=summary&includeChapterIds=${ch801Id}`,
      );
      const deltaText = await deltaRes.text();
      deltaTimes.push(performance.now() - start);
      deltaBytes = Buffer.byteLength(deltaText, "utf8");
      const deltaJson = JSON.parse(deltaText);
      assert.equal(deltaJson.data.changed, false);
      assert.equal("workspace" in deltaJson.data, false);
    }
    deltaTimes.sort((a, b) => a - b);
    const deltaP95Ms = deltaTimes[Math.min(deltaTimes.length - 1, Math.floor(deltaTimes.length * 0.95))];

    // 2. 30-chapter small book comparison (first open uses 1 HTTP request and returns directory + active chapter)
    const smallFullStart = performance.now();
    const smallFullRes = await fetch(`${baseUrl}/novels/${smallNovel.id}/workspace`);
    const smallFullText = await smallFullRes.text();
    const smallFullMs = performance.now() - smallFullStart;
    const smallFullBytes = Buffer.byteLength(smallFullText, "utf8");

    const smallSummaryStart = performance.now();
    const smallSummaryRes = await fetch(
      `${baseUrl}/novels/${smallNovel.id}/workspace?proseMode=summary&includeLatestWritten=1`,
    );
    const smallSummaryText = await smallSummaryRes.text();
    const smallSummaryMs = performance.now() - smallSummaryStart;
    const smallSummaryBytes = Buffer.byteLength(smallSummaryText, "utf8");
    const smallSummaryJson = JSON.parse(smallSummaryText);

    assert.equal(smallSummaryJson.data.chapters.length, 30);
    assert.deepEqual(
      smallSummaryJson.data.chapters.filter((row) => row.contentAvailability === "loaded").map((row) => row.order),
      [30],
    );
    assert.ok(smallSummaryBytes < smallFullBytes * 0.35, "Expected substantial payload reduction on 30-chapter book too");

    console.log(
      `[T06-BENCHMARK] 2000ch: full=${(longFullBytes / 1024 / 1024).toFixed(3)}MB (${longFullMs.toFixed(1)}ms) -> `
      + `summary+1ch=${(longSummaryBytes / 1024).toFixed(1)}KB (${longSummaryMs.toFixed(1)}ms, -${payloadReductionPct.toFixed(1)}%), `
      + `switch=${(switchBytes / 1024).toFixed(1)}KB (${switchMs.toFixed(1)}ms), `
      + `30x-unchanged-delta=${deltaBytes}B (p95=${deltaP95Ms.toFixed(1)}ms) | `
      + `30ch: full=${(smallFullBytes / 1024).toFixed(1)}KB (${smallFullMs.toFixed(1)}ms) -> `
      + `summary+1ch=${(smallSummaryBytes / 1024).toFixed(1)}KB (${smallSummaryMs.toFixed(1)}ms, 1 HTTP req)`,
    );
  });
});
