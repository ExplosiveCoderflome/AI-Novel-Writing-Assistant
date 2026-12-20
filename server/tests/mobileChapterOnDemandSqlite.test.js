const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const express = require("express");
const Sqlite = require("better-sqlite3");
const { z } = require("zod");
const { fullSchemaSql } = require("./production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "mobile-chapter-on-demand-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../dist/db/prisma");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getSharedNovelServices } = require("../dist/services/novel/application/sharedNovelServices");
const { registerNovelChapterRoutes } = require("../dist/modules/novel/production/http/novelChapterRoutes");

test.after(async () => {
  await prisma.$disconnect();
});

async function withChapterServer(run) {
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelChapterRoutes({
    router,
    novelService: getSharedNovelServices(),
    idParamsSchema: z.object({ id: z.string().trim().min(1) }),
    chapterParamsSchema: z.object({ id: z.string().trim().min(1), chapterId: z.string().trim().min(1) }),
    chapterSchema: z.object({ title: z.string(), order: z.number() }),
    updateChapterSchema: z.object({
      content: z.string().optional(),
      expectedUpdatedAt: z.string().optional(),
      expectedContent: z.string().nullable().optional(),
    }),
    chapterProvenanceSchema: z.object({ locked: z.boolean() }),
    chapterExecutionContractSchema: z.object({}).passthrough(),
  });
  app.use("/api/novels", router);
  app.use(errorHandler);

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/novels`;
  try {
    return await run(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("catalog infers legacy director ownership only for unassigned long novels", async () => {
  const { id } = await prisma.novel.create({ data: { title: "旧书", directorVersion: null } });
  await withChapterServer(async (baseUrl) => {
    const version = async () => (await (await fetch(`${baseUrl}/${id}/chapter-catalog`)).json()).data.directorVersion;
    assert.equal(await version(), "v1");
    await prisma.directorNextRun.create({ data: {
      id: "legacy-run", novelId: id, driver: "test", planVersion: "1", contractJson: "{}",
    } });
    assert.equal(await version(), "v2");
    await prisma.novel.update({ where: { id }, data: { directorVersion: "v1" } });
    assert.equal(await version(), "v1");
    await prisma.novel.update({ where: { id }, data: { directorVersion: null, narrativeForm: "short_story" } });
    assert.equal(await version(), null);
  });
});

test("long-form chapter catalog omits all chapter prose and single-chapter read/save preserves optimistic baseline", async () => {
  const novel = await prisma.novel.create({
    data: {
      title: "长篇按章加载样书",
      directorVersion: "v2",
      estimatedChapterCount: 25,
    },
  });

  const chapters = [];
  for (let order = 1; order <= 25; order += 1) {
    const isWritten = order <= 20;
    const content = isWritten
      ? `UNIQUE_PROSE_MARKER_CH_${order}：这是第 ${order} 章的完整正文内容。`
      : order === 21 ? "   \n\t  " : "";
    const row = await prisma.chapter.create({
      data: {
        novelId: novel.id,
        order,
        title: `第${order}章标题`,
        content,
      },
    });
    chapters.push(row);
  }

  await withChapterServer(async (baseUrl) => {
    // 1. Lightweight catalog returns metadata only with ZERO chapter prose
    const catalogRes = await fetch(`${baseUrl}/${novel.id}/chapter-catalog`);
    assert.equal(catalogRes.status, 200);
    const catalogText = await catalogRes.text();
    assert.doesNotMatch(catalogText, /UNIQUE_PROSE_MARKER_CH_/);
    const catalogBody = JSON.parse(catalogText);
    assert.equal(catalogBody.success, true);
    assert.equal(catalogBody.data.id, novel.id);
    assert.equal(catalogBody.data.canEditChapters, true);
    assert.equal(catalogBody.data.directorVersion, "v2");
    assert.equal(catalogBody.data.estimatedChapterCount, 25);
    assert.equal(catalogBody.data.writtenChapterCount, 20);
    assert.equal(catalogBody.data.chapters.length, 25);
    for (let i = 0; i < 25; i += 1) {
      const item = catalogBody.data.chapters[i];
      assert.equal(item.order, i + 1);
      assert.equal("content" in item, false);
      assert.equal(item.hasContent, i < 20);
    }

    // 2. Single-chapter read returns ONLY chapter 12's prose
    const target = chapters[11];
    const chapterRes = await fetch(`${baseUrl}/${novel.id}/chapters/${target.id}`);
    assert.equal(chapterRes.status, 200);
    const chapterText = await chapterRes.text();
    assert.match(chapterText, /UNIQUE_PROSE_MARKER_CH_12/);
    assert.doesNotMatch(chapterText, /UNIQUE_PROSE_MARKER_CH_11/);
    assert.doesNotMatch(chapterText, /UNIQUE_PROSE_MARKER_CH_13/);
    const chapterBody = JSON.parse(chapterText);
    assert.equal(chapterBody.data.id, target.id);
    assert.equal(chapterBody.data.order, 12);

    // 3. Saving chapter 12 reuses expectedUpdatedAt + expectedContent baseline and rejects stale saves
    const saveRes = await fetch(`${baseUrl}/${novel.id}/chapters/${target.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        content: "UNIQUE_PROSE_MARKER_CH_12：手机端小改正文。",
        expectedUpdatedAt: chapterBody.data.updatedAt,
        expectedContent: chapterBody.data.content,
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedBody = JSON.parse(await saveRes.text());
    assert.equal(savedBody.data.content, "UNIQUE_PROSE_MARKER_CH_12：手机端小改正文。");

    const staleRes = await fetch(`${baseUrl}/${novel.id}/chapters/${target.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        content: "陈旧覆盖尝试",
        expectedUpdatedAt: chapterBody.data.updatedAt,
        expectedContent: chapterBody.data.content,
      }),
    });
    assert.equal(staleRes.status, 409);
    const staleBody = await staleRes.json();
    assert.equal(staleBody.uiMessage?.key, "serviceErrors:theSavedChapterChangedReviewTheNewTextBeforeMerging");
  });
});

test("chapter catalog and single-chapter read respect active manuscript unit scope and displayOrder", async () => {
  const novel = await prisma.novel.create({
    data: {
      title: "原稿隔离样书",
      directorVersion: "v1",
    },
  });
  const chA = await prisma.chapter.create({
    data: { novelId: novel.id, order: 1, title: "原稿甲", content: "MANUSCRIPT_ALPHA_PROSE" },
  });
  const chB = await prisma.chapter.create({
    data: { novelId: novel.id, order: 2, title: "原稿乙", content: "MANUSCRIPT_BETA_PROSE" },
  });
  const chArchived = await prisma.chapter.create({
    data: { novelId: novel.id, order: 3, title: "已归档", content: "ARCHIVED_PROSE_SECRET" },
  });

  const project = await prisma.manuscriptProject.create({
    data: { novelId: novel.id, status: "active" },
  });
  await prisma.manuscriptUnit.createMany({
    data: [
      { projectId: project.id, chapterId: chB.id, originalTitle: "原稿乙", displayOrder: 1, status: "active" },
      { projectId: project.id, chapterId: chA.id, originalTitle: "原稿甲", displayOrder: 2, status: "active" },
      { projectId: project.id, chapterId: chArchived.id, originalTitle: "已归档", displayOrder: 3, status: "archived" },
    ],
  });

  await withChapterServer(async (baseUrl) => {
    const catalogRes = await fetch(`${baseUrl}/${novel.id}/chapter-catalog`);
    assert.equal(catalogRes.status, 200);
    const catalogText = await catalogRes.text();
    assert.doesNotMatch(catalogText, /MANUSCRIPT_ALPHA_PROSE|MANUSCRIPT_BETA_PROSE|ARCHIVED_PROSE_SECRET/);
    const catalog = JSON.parse(catalogText).data;
    assert.equal(catalog.canEditChapters, false);
    assert.deepEqual(
      catalog.chapters.map((item) => ({ id: item.id, order: item.order, hasContent: item.hasContent })),
      [
        { id: chB.id, order: 1, hasContent: true },
        { id: chA.id, order: 2, hasContent: true },
      ],
    );

    const activeRes = await fetch(`${baseUrl}/${novel.id}/chapters/${chA.id}`);
    assert.equal(activeRes.status, 200);
    const activeData = (await activeRes.json()).data;
    assert.equal(activeData.id, chA.id);
    assert.equal(activeData.order, 2);
    assert.equal(activeData.content, "MANUSCRIPT_ALPHA_PROSE");

    const archivedRes = await fetch(`${baseUrl}/${novel.id}/chapters/${chArchived.id}`);
    assert.equal(archivedRes.status, 404);
    assert.equal((await archivedRes.json()).uiMessage?.key, "serviceErrors:chapterNotFound");

    const missingNovelRes = await fetch(`${baseUrl}/non-existent-novel/chapter-catalog`);
    assert.equal(missingNovelRes.status, 404);
    assert.equal((await missingNovelRes.json()).uiMessage?.key, "serviceErrors:bookNotFound");
  });
});
