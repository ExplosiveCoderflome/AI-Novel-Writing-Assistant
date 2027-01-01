const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const { NOVEL_TITLE_MAX_LENGTH } = require("@ai-novel/shared/types/novel");
const { createApp } = require("../dist/app.js");
const { prisma } = require("../dist/db/prisma.js");
const { NovelCoreCrudService } = require("../dist/services/novel/novelCoreCrudService.js");

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

test("novel create and update routes and CRUD service enforce the shared 120-char title limit (#758)", async () => {
  assert.equal(NOVEL_TITLE_MAX_LENGTH, 120);

  const service = new NovelCoreCrudService();
  await assert.rejects(
    () => service.createNovel({ title: "书".repeat(121) }),
    (error) => error.statusCode === 400
      && error.details?.uiMessage?.key === "serviceErrors:novelTitleTooLong"
      && error.details?.uiMessage?.params?.max === 120,
  );

  const originalFindUnique = prisma.novel.findUnique;
  const originalUpdate = prisma.novel.update;
  prisma.novel.findUnique = async () => ({
    id: "novel-1",
    worldId: null,
    writingMode: "original",
    sourceNovelId: null,
    sourceKnowledgeDocumentId: null,
    continuationBookAnalysisId: null,
    continuationBookAnalysisSections: null,
    referenceBookAnalysisId: null,
    referenceBookAnalysisSections: null,
    primaryStoryModeId: null,
    secondaryStoryModeId: null,
  });
  let updateCalled = false;
  prisma.novel.update = async ({ data }) => {
    updateCalled = true;
    return {
      id: "novel-1",
      title: data.title ?? "旧超长标题".repeat(30),
      description: data.description ?? null,
      primaryStoryMode: null,
      secondaryStoryMode: null,
    };
  };

  const app = createApp();
  const server = http.createServer(app);
  const port = await listen(server);
  try {
    await assert.rejects(
      () => service.updateNovel("novel-1", { title: "名".repeat(121) }),
      (error) => error.statusCode === 400 && error.details?.uiMessage?.key === "serviceErrors:novelTitleTooLong",
    );
    assert.equal(updateCalled, false);

    // Updating non-title fields on an existing legacy novel with a long title still works.
    const nonTitleUpdate = await service.updateNovel("novel-1", { description: "更新简介" });
    assert.equal(updateCalled, true);
    assert.equal(nonTitleUpdate.description, "更新简介");

    const createTooLong = await fetch(`http://127.0.0.1:${port}/api/novels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "字".repeat(121) }),
    });
    assert.equal(createTooLong.status, 400);

    const updateTooLong = await fetch(`http://127.0.0.1:${port}/api/novels/novel-1`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "字".repeat(121) }),
    });
    assert.equal(updateTooLong.status, 400);
  } finally {
    prisma.novel.findUnique = originalFindUnique;
    prisma.novel.update = originalUpdate;
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
