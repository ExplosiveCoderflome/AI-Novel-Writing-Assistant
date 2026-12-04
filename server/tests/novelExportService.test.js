const test = require("node:test");
const assert = require("node:assert/strict");

const { NovelExportService } = require("../dist/modules/export/novelExport.service.js");
const { prisma } = require("../dist/db/prisma.js");

test("buildExportContent uses novel title plus timestamp as export filename", async () => {
  const originalFindUnique = prisma.novel.findUnique;

  prisma.novel.findUnique = async () => ({
    title: "霓虹档案 / Neon Archive",
    description: "都市异能悬疑",
    narrativeForm: "long_novel",
    shortStorySegments: [],
    chapters: [
      {
        order: 1,
        title: "误入局中",
        content: "第一章正文",
      },
    ],
  });

  try {
    const service = new NovelExportService();
    const result = await service.buildExportContent("novel_export_demo", "txt");

    assert.match(result.fileName, /^霓虹档案 _ Neon Archive-\d{8}-\d{6}\.txt$/);
    assert.equal(result.contentType, "text/plain; charset=utf-8");
    assert.match(result.content, /第一章正文/);
  } finally {
    prisma.novel.findUnique = originalFindUnique;
  }
});

test("saved prose backup remains readable without final approval while formal delivery keeps its gate", async (t) => {
  const originalFindUnique = prisma.novel.findUnique;
  t.after(() => { prisma.novel.findUnique = originalFindUnique; });
  let reads = 0;
  const novel = {
    title: "访客的手稿", description: null, narrativeForm: "long_novel",
    directorVersion: "v2", directorEpoch: 0, estimatedChapterCount: 1,
    manuscriptProject: null, finalReviewApproval: null, shortStorySegments: [],
    chapters: [{ id: "c1", order: 1, title: "开篇", content: "已保存的第一章", chapterStatus: "completed", generationState: "approved", riskFlags: null },
      { id: "c2", order: 2, title: "未写", content: "", chapterStatus: "planned", generationState: "idle", riskFlags: null }],
  };
  prisma.novel.findUnique = async () => { reads++; return novel; };
  const service = new NovelExportService();
  const backup = await service.buildSavedDraftExport("visitor-book");
  assert.match(backup.fileName, /已保存正文备份.*\.txt$/);
  assert.match(backup.content, /【已保存正文备份】/);
  assert.match(backup.content, /已保存的第一章/);
  assert.doesNotMatch(backup.content, /第2章|本章暂无内容/);
  assert.equal(reads, 1);
  novel.chapters = novel.chapters.slice(0, 1);
  await assert.rejects(service.buildExportContent("visitor-book", "txt"), error => error.status === 409 || error.statusCode === 409);
});

test("saved prose backup reads short story segments without inventing chapter content", async (t) => {
  const originalFindUnique = prisma.novel.findUnique;
  t.after(() => { prisma.novel.findUnique = originalFindUnique; });
  prisma.novel.findUnique = async () => ({
    title: "短篇手稿", description: null, narrativeForm: "short_story", manuscriptProject: null,
    chapters: [], shortStorySegments: [{ order: 1, content: "开头正文" }, { order: 2, content: "结尾正文" }],
  });
  const backup = await new NovelExportService().buildSavedDraftExport("short-story");
  assert.match(backup.content, /开头正文\n\n结尾正文/);
  assert.doesNotMatch(backup.content, /暂无章节/);
});
