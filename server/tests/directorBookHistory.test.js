const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildDirectorBookHistory,
} = require("../dist/app/director/workspace/bookHistory.js");

test("buildDirectorBookHistory computes chapter coverage, diffs, and missing current chapters without mutating state", () => {
  const result = buildDirectorBookHistory({
    novelId: "novel-1",
    currentChapters: [
      { id: "ch-1", order: 1, title: "第一章", content: "当前第一章正文" },
      { id: "ch-2", order: 2, title: "第二章", content: "当前第二章改写后的正文" },
      { id: "ch-3", order: 3, title: "第三章", content: "后来新写的第三章" },
    ],
    snapshots: [
      {
        id: "snap-1",
        novelId: "novel-1",
        label: "里程碑存档",
        triggerType: "auto_milestone",
        createdAt: new Date("2026-12-12T08:00:00.000Z"),
        snapshotData: JSON.stringify({
          outline: "主线大纲",
          chapters: [
            { id: "ch-1", order: 1, title: "第一章", content: "当前第一章正文" },
            { id: "ch-2", order: 2, title: "第二章", content: "旧版第二章正文" },
            { id: "ch-old", order: 4, title: "已删章节", content: "旧草稿" },
          ],
        }),
      },
    ],
  });

  assert.equal(result.snapshots.length, 1);
  const snap = result.snapshots[0];
  assert.equal(snap.coveredChapterCount, 3);
  assert.deepEqual(snap.coveredChapterRange, { from: 1, to: 4 });
  assert.equal(snap.changedChapterCount, 1);
  assert.equal(snap.missingCurrentChapterCount, 1);
  assert.equal(snap.hasOutlineData, true);
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-1")?.diffStatus, "same");
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-2")?.diffStatus, "changed");
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-old")?.diffStatus, "snapshot_only");
  assert.match(snap.scopeNote, /不含角色状态/);
});
