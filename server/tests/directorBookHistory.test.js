const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildDirectorBookHistory,
} = require("../dist/app/director/workspace/bookHistory.js");
const {
  buildSnapshotChapterManifestFromData,
} = require("../dist/services/novel/snapshot/novelSnapshotChapterManifest.js");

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

test("buildDirectorBookHistory produces identical output from prebuilt chapter manifest vs raw snapshotData across edge cases", () => {
  const snapshotData = JSON.stringify({
    outline: "总纲",
    structuredOutline: "{\"arcs\":[]}",
    volumes: [{ id: "vol-1", title: "第一卷", sortOrder: 1, chapters: [] }],
    outlineBinding: { projectId: "op-1", revisionId: "rev-1", revisionVersion: 2 },
    worldSlice: { schemaVersion: 1, hash: "abc123", summary: "世界摘要" },
    chapters: [
      { id: "ch-same", order: 1, title: "第一章", content: "完全相同正文🚀" },
      { id: "ch-trailing-space", order: 2, title: "第二章", content: "正文" },
      { id: "ch-empty", order: 3, title: "   ", content: "" },
      { id: "ch-null", order: 4, title: "", content: null },
      { id: "ch-deleted", order: 5, title: "已删章", content: "旧内容" },
    ],
  });
  const currentChapters = [
    { id: "ch-same", order: 1, title: "第一章", content: "完全相同正文🚀" },
    { id: "ch-trailing-space", order: 2, title: "第二章", content: "正文 " },
    { id: "ch-empty", order: 3, title: "空章标题", content: null },
    { id: "ch-null", order: 4, title: "第四章", content: "" },
    { id: "ch-new", order: 6, title: "新增章", content: "新写的正文" },
  ];
  const createdAt = new Date("2026-12-17T08:00:00.000Z");

  const fromRaw = buildDirectorBookHistory({
    novelId: "novel-parity",
    currentChapters,
    snapshots: [
      {
        id: "snap-p1",
        novelId: "novel-parity",
        label: "版本 A",
        triggerType: "manual",
        createdAt,
        snapshotData,
      },
    ],
  });

  const manifest = buildSnapshotChapterManifestFromData(snapshotData, "manual", "版本 A");
  const fromManifest = buildDirectorBookHistory({
    novelId: "novel-parity",
    currentChapters,
    snapshots: [
      {
        id: "snap-p1",
        novelId: "novel-parity",
        label: "版本 A",
        triggerType: "manual",
        createdAt,
        manifest,
      },
    ],
  });

  assert.deepEqual(fromManifest, fromRaw);
  const snap = fromManifest.snapshots[0];
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-same")?.diffStatus, "same");
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-same")?.snapshotLength, 7);
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-trailing-space")?.diffStatus, "changed");
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-empty")?.diffStatus, "same");
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-empty")?.title, "空章标题");
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-null")?.diffStatus, "same");
  assert.equal(snap.chapters.find((c) => c.chapterId === "ch-deleted")?.diffStatus, "snapshot_only");
  assert.equal(snap.hasVolumePlan, true);
  assert.equal(snap.hasOutlineBinding, true);
  assert.equal(snap.hasWorldSliceChecksum, true);
});

test("buildDirectorBookHistory scales cleanly to 1000 chapters x 30 manifest snapshots", () => {
  const chapterCount = 1000;
  const currentChapters = Array.from({ length: chapterCount }, (_, index) => ({
    id: `ch-${index + 1}`,
    order: index + 1,
    title: `第 ${index + 1} 章`,
    content: `当前第 ${index + 1} 章正文内容`,
  }));

  const basePayload = {
    outline: "千章长篇大纲",
    chapters: currentChapters.map((chapter, index) => ({
      id: chapter.id,
      order: chapter.order,
      title: chapter.title,
      content: index < 10 ? `历史版本第 ${index + 1} 章正文` : chapter.content,
    })),
  };
  const sharedManifest = buildSnapshotChapterManifestFromData(JSON.stringify(basePayload), "auto_milestone", "里程碑");
  const snapshots = Array.from({ length: 30 }, (_, index) => ({
    id: `snap-${index + 1}`,
    novelId: "novel-1000",
    label: `里程碑 ${index + 1}`,
    triggerType: "auto_milestone",
    createdAt: new Date(Date.UTC(2026, 11, 17, 0, index, 0)),
    manifest: sharedManifest,
  }));

  const projection = buildDirectorBookHistory({
    novelId: "novel-1000",
    currentChapters,
    snapshots,
  });

  assert.equal(projection.currentChapterCount, 1000);
  assert.equal(projection.snapshots.length, 30);
  assert.equal(projection.snapshots[0].chapterEntryCount, 1000);
  assert.equal(projection.snapshots[0].coveredChapterCount, 1000);
  assert.deepEqual(projection.snapshots[0].coveredChapterRange, { from: 1, to: 1000 });
  assert.equal(projection.snapshots[0].changedChapterCount, 10);
  assert.equal(projection.snapshots[0].missingCurrentChapterCount, 0);
});

test("buildDirectorBookHistory treats schema v2 snapshots without volumes/bindings/worldSlice as non-legacy", () => {
  const snapshotData = JSON.stringify({
    meta: { schemaVersion: 2, source: "manual" },
    outline: "轻量 v2 大纲",
    chapters: [{ id: "ch-1", order: 1, title: "第一章", content: "正文" }],
  });
  const manifest = buildSnapshotChapterManifestFromData(snapshotData, "manual", "轻量 v2");
  assert.equal(manifest.schemaVersion, 2);

  const result = buildDirectorBookHistory({
    novelId: "novel-v2-minimal",
    currentChapters: [{ id: "ch-1", order: 1, title: "第一章", content: "正文" }],
    snapshots: [
      {
        id: "snap-v2-min",
        novelId: "novel-v2-minimal",
        label: "轻量 v2",
        triggerType: "manual",
        createdAt: new Date("2026-12-26T00:00:00.000Z"),
        manifest,
      },
    ],
  });

  const snap = result.snapshots[0];
  assert.equal(snap.schemaVersion, 2);
  assert.equal(snap.isLegacySnapshot, false);
  const planningItem = snap.restoreChecklist.find((item) => item.key === "planning");
  assert.ok(planningItem);
  assert.doesNotMatch(planningItem.legacyCaveat ?? "", /早期快照/);
});

test("all 16 checklist items, planning versions, and run checkpoints carry structured uiMessages matching schema", () => {
  const {
    directorBookHistoryProjectionSchema,
  } = require("@ai-novel/shared/types/director/bookHistory");
  const {
    buildSnapshotRestoreChecklist,
  } = require("../dist/services/novel/snapshot/snapshotRestoreChecklist.js");
  const { SERVER_RESTARTED_DIRECTOR_PAUSE_REASON } = require("../dist/modules/director");

  const coverage = {
    chapterEntryCount: 2,
    writtenChapterCount: 1,
    emptyChapterCount: 1,
    hasOutline: true,
    hasStructuredOutline: false,
    volumeCount: 1,
    hasVolumePlan: true,
    hasOutlineBinding: true,
    hasWorldSliceChecksum: true,
    restorableItems: [],
    referenceOnlyItems: [],
    notIncludedItems: [],
    scopeSummary: "",
    scopeNote: "",
  };
  const emptyCoverage = {
    ...coverage,
    chapterEntryCount: 0,
    writtenChapterCount: 0,
    emptyChapterCount: 0,
    hasOutline: false,
    volumeCount: 0,
    hasVolumePlan: false,
    hasOutlineBinding: false,
    hasWorldSliceChecksum: false,
  };

  for (const [schemaVersion, cov, targetMode] of [
    [1, emptyCoverage, "history"],
    [2, coverage, "preview"],
    [2, coverage, "new_copy"],
  ]) {
    const checklist = buildSnapshotRestoreChecklist({
      coverage: cov,
      schemaVersion,
      changedChapterCount: 1,
      changedProseCount: 1,
      hasExistingFinalApproval: true,
      willAdvanceDirectorEpoch: true,
      targetMode,
    });
    assert.equal(checklist.length, 16);
    for (const item of checklist) {
      assert.ok(item.detailUiMessage?.key, `missing detailUiMessage for ${item.key} (${targetMode})`);
      if (item.legacyCaveat) {
        assert.ok(item.legacyCaveatUiMessage?.key, `missing legacyCaveatUiMessage for ${item.key} (${targetMode})`);
      }
    }
  }

  const projection = buildDirectorBookHistory({
    novelId: "novel-i18n",
    currentChapters: [{ id: "ch-1", order: 1, title: "Ch 1", content: "prose" }],
    snapshots: [
      {
        id: "snap-1",
        novelId: "novel-i18n",
        label: "v1",
        triggerType: "manual",
        createdAt: new Date("2026-12-26T00:00:00.000Z"),
        snapshotData: JSON.stringify({
          outline: "outline",
          chapters: [{ id: "ch-1", order: 1, title: "Ch 1", content: "prose" }],
        }),
      },
    ],
    planningVersions: [
      {
        id: "plan-1",
        version: 1,
        status: "active",
        source: "volume_planning",
        diffSummary: null,
        volumeCount: 1,
        chapterPlanCount: 3,
        affectedChapterRange: { from: 1, to: 3 },
        createdAt: "2026-12-26T00:00:00.000Z",
        updatedAt: "2026-12-26T00:00:00.000Z",
        restorableItems: ["分卷结构"],
        missingItems: ["章节正文"],
        restorableItemUiMessages: [{ key: "directorNext:historyAndCurve.planningRestorableVolumeStructure" }],
        missingItemUiMessages: [{ key: "directorNext:historyAndCurve.planningMissingChapterProse" }],
      },
    ],
    runCheckpoints: [
      {
        runId: "run-1",
        driver: "auto",
        status: "paused",
        source: "director_v2_run",
        pauseKind: "manual",
        pauseReason: SERVER_RESTARTED_DIRECTOR_PAUSE_REASON,
        cursorStepId: "chapter_batch",
        checkpointSummary: "暂停原因：服务重启后已安全暂停，等待作者确认继续",
        checkpointSummaryUiMessages: [{ key: "directorNext:historyAndCurve.checkpointPartPausedServerRestart" }],
        affectedChapterRange: null,
        createdAt: "2026-12-26T00:00:00.000Z",
        updatedAt: "2026-12-26T00:00:00.000Z",
        isCurrentEpoch: true,
        restorableItems: ["步骤检查点与运行记录（仅在导演台恢复）"],
        missingItems: ["完整历史正文副本（需通过作品快照取回）"],
        restorableItemUiMessages: [{ key: "directorNext:historyAndCurve.checkpointRestorableCurrent" }],
        missingItemUiMessages: [{ key: "directorNext:historyAndCurve.checkpointMissingFullProse" }],
      },
    ],
  });

  const parsed = directorBookHistoryProjectionSchema.parse(projection);
  assert.equal(parsed.snapshots[0].restoreChecklist.length, 16);
  for (const item of parsed.snapshots[0].restoreChecklist) {
    assert.ok(item.detailUiMessage?.key);
  }
  assert.equal(parsed.planningVersions[0].restorableItemUiMessages[0].key, "directorNext:historyAndCurve.planningRestorableVolumeStructure");
  assert.equal(parsed.runCheckpoints[0].checkpointSummaryUiMessages[0].key, "directorNext:historyAndCurve.checkpointPartPausedServerRestart");
});
