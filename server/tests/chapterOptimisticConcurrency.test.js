import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { initializeTemporarySqliteDatabase } from "./testInfrastructure/tempSqliteDatabase.cjs";
import { planManualChapterUpdate } from "../dist/services/novel/chapterEditor/domain/manualChapterPolicy.js";
import { ManualChapterService } from "../dist/services/novel/chapterEditor/application/ManualChapterService.js";

test("body guards ignore metadata drift but never ignore changed text or a human lock", () => {
  const current = { authorProvenance: "human_edited", content: "一\r\n二", contentHash: "current", updatedAt: new Date(2000) };
  const input = { content: "新稿", expectedContent: "一\n二", expectedUpdatedAt: new Date(1000).toISOString() };
  assert.deepEqual(planManualChapterUpdate(current, input), { kind: "body", content: "新稿" });
  assert.equal(planManualChapterUpdate(current, { ...input, expectedContent: "一 二" }).kind, "stale");
  assert.equal(planManualChapterUpdate(current, { ...input, title: "标题也改了" }).kind, "stale");
  assert.equal(planManualChapterUpdate(current, { title: "标题", expectedUpdatedAt: current.updatedAt.toISOString() }).kind, "versioned");
  const byHash = { content: "新稿", expectedContentHash: "current", expectedUpdatedAt: input.expectedUpdatedAt };
  assert.equal(planManualChapterUpdate(current, byHash).kind, "body");
  assert.equal(planManualChapterUpdate(current, { ...byHash, expectedContent: "旧稿" }).kind, "stale");
  assert.equal(planManualChapterUpdate(current, { ...input, expectedContentHash: "old" }).kind, "stale");
  assert.equal(planManualChapterUpdate(current, { ...byHash, title: "改标题" }).kind, "stale");
  const locked = { ...current, authorProvenance: "human_locked" };
  assert.equal(planManualChapterUpdate(locked, input).kind, "locked");
  assert.equal(planManualChapterUpdate(locked, { title: "只改标题" }).kind, "versioned");
});

test("only committed edits notify the mirror and index, even when the mirror is unavailable", async () => {
  const saved = { id: "chapter", novelId: "book", order: 1, title: "落库标题", content: "正文" };
  const effects = [];
  const conflict = new Error("conflict");
  const service = new ManualChapterService({
    store: {
      async createChapter() { return saved; },
      async updateChapter() { throw conflict; },
      async deleteChapter() { throw conflict; },
    },
    volumes: { async mirrorChapterIntoWorkspace(id, chapter) {
      effects.push(["mirror", id, chapter.title, "content" in chapter]);
      throw new Error("unavailable");
    } },
    queueRagUpsert: (...args) => effects.push(["upsert", ...args]),
    queueRagDelete: (...args) => effects.push(["delete", ...args]),
  });
  await assert.rejects(service.updateChapter("book", "chapter", { content: "迟到稿" }), conflict);
  await assert.rejects(service.deleteChapter("book", "chapter"), conflict);
  assert.deepEqual(effects, []);
  assert.equal(await service.createChapter("book", { order: 1, title: "请求标题" }), saved);
  assert.deepEqual(effects, [["mirror", "book", "落库标题", false], ["upsert", "chapter", "chapter"]]);
});

test("editor commands reject stale versions and guard imported manuscripts once before writing", async () => {
  process.env.DATABASE_URL = initializeTemporarySqliteDatabase(mkdtempSync(path.join(tmpdir(), "chapter-stale-editor-")), "fixture.db", { autoCleanup: true });
  const { NovelCoreCrudService } = await import("../dist/services/novel/novelCoreCrudService.js");
  const { prisma } = await import("../dist/db/prisma.js");
  const originalFindFirst = prisma.chapter.findFirst;
  const originalUpdate = prisma.chapter.update;
  const originalManuscriptProjectFindUnique = prisma.manuscriptProject.findUnique;
  let updateCalls = 0;
  let manuscriptChecks = 0;
  prisma.chapter.findFirst = async () => ({
    id: "chapter-1",
    updatedAt: new Date("2026-10-11T00:00:00.000Z"),
  });
  prisma.chapter.update = async () => {
    updateCalls += 1;
    throw new Error("stale editor was written");
  };
  prisma.manuscriptProject.findUnique = async () => { manuscriptChecks++; return null; };

  try {
    await assert.rejects(
      new NovelCoreCrudService().updateChapter("novel-1", "chapter-1", {
        content: "new content",
        expectedUpdatedAt: "2026-10-11T00:01:00.000Z",
      }),
      (error) => error?.statusCode === 409 && /本章保存版本已变化/.test(error.message),
    );
    assert.equal(updateCalls, 0);
    assert.equal(manuscriptChecks, 1, "one manuscript guard per editor command");
    prisma.manuscriptProject.findUnique = async () => ({ id: "imported" });
    const service = new NovelCoreCrudService();
    for (const command of [
      () => service.createChapter("novel-1", { title: "标题", order: 1 }),
      () => service.updateChapter("novel-1", "chapter-1", { content: "正文" }),
      () => service.deleteChapter("novel-1", "chapter-1"),
      () => service.setChapterProvenance("novel-1", "chapter-1", { locked: true }),
    ]) {
      await assert.rejects(command, error => error.statusCode === 409 && /原稿修订工作区/.test(error.message));
    }
  } finally {
    prisma.chapter.findFirst = originalFindFirst;
    prisma.chapter.update = originalUpdate;
    prisma.manuscriptProject.findUnique = originalManuscriptProjectFindUnique;
    await prisma.$disconnect();
  }
});
