const test = require("node:test");
const assert = require("node:assert/strict");

const {
  evaluateWriteGuard,
  summarizeWriteGuardOutcomes,
} = require("../dist/services/novel/writeGuard");
const {
  mergeRegeneratedWorkspaceWithLatest,
} = require("../dist/services/novel/volume/volumeRegenerationGuard");

function buildWorkspace(overrides = {}) {
  return {
    novelId: "novel-1",
    workspaceVersion: "v2",
    volumes: [
      {
        id: "vol-1",
        novelId: "novel-1",
        sortOrder: 1,
        title: "第一卷",
        summary: "原卷简介",
        openingHook: null,
        mainPromise: "原主线承诺",
        primaryPressureSource: null,
        coreSellingPoint: null,
        escalationMode: null,
        protagonistChange: null,
        midVolumeRisk: null,
        climax: null,
        payoffType: null,
        nextVolumeHook: null,
        resetPoint: null,
        openPayoffs: [],
        status: "active",
        sourceVersionId: "ver-1",
        chapters: [
          {
            id: "plan-1",
            volumeId: "vol-1",
            chapterId: "chap-1",
            chapterOrder: 1,
            title: "原第一章标题",
            summary: "原第一章摘要",
            purpose: "铺垫",
            conflictLevel: 40,
            conflictLevelSource: "ai",
            revealLevel: null,
            targetWordCount: 3000,
            mustAvoid: null,
            taskSheet: "原任务单",
            sceneCards: null,
            payoffRefs: [],
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
          {
            id: "plan-2",
            volumeId: "vol-1",
            chapterId: "chap-2",
            chapterOrder: 2,
            title: "原第二章标题",
            summary: "原第二章摘要",
            purpose: "推进",
            conflictLevel: 50,
            conflictLevelSource: "ai",
            revealLevel: null,
            targetWordCount: 3000,
            mustAvoid: null,
            taskSheet: "原二章任务单",
            sceneCards: null,
            payoffRefs: [],
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    ],
    strategyPlan: null,
    critiqueReport: null,
    beatSheets: [],
    rebalanceDecisions: [],
    readiness: {
      canGenerateStrategy: true,
      canGenerateSkeleton: true,
      canGenerateBeatSheet: true,
      canGenerateChapterList: true,
      blockingReasons: [],
    },
    derivedOutline: "",
    derivedStructuredOutline: "",
    source: "volume",
    activeVersionId: "ver-1",
    ...overrides,
  };
}

test("evaluateWriteGuard enforces version, manual lock, prose protection, concurrent edits, and noop rules", () => {
  const switched = evaluateWriteGuard({
    targetType: "chapter_plan",
    targetId: "plan-1",
    field: "title",
    sourceVersion: "ver-1",
    currentVersion: "ver-2",
    expectedValue: "旧标题",
    currentValue: "旧标题",
    nextValue: "新标题",
  });
  assert.equal(switched.decision, "skip");
  assert.equal(switched.reason, "version_switched");
  assert.equal(switched.canRegenerate, true);

  const locked = evaluateWriteGuard({
    targetType: "chapter_prose",
    targetId: "chap-1",
    field: "content",
    manualLock: true,
    conflictMode: "conflict",
  });
  assert.equal(locked.decision, "conflict");
  assert.equal(locked.reason, "manual_locked");
  assert.equal(locked.manualLocked, true);
  assert.equal(locked.canRegenerate, false);

  const concurrent = evaluateWriteGuard({
    targetType: "chapter_plan",
    targetId: "plan-1",
    field: "title",
    expectedValue: "原标题",
    currentValue: "作者手改标题",
    nextValue: "AI 建议标题",
  });
  assert.equal(concurrent.decision, "skip");
  assert.equal(concurrent.reason, "field_modified_concurrently");
  assert.equal(concurrent.currentValue, "作者手改标题");
  assert.equal(concurrent.proposedValue, "AI 建议标题");

  const noop = evaluateWriteGuard({
    targetType: "chapter_plan",
    targetId: "plan-1",
    field: "title",
    expectedValue: "相同标题",
    currentValue: "相同标题",
    nextValue: "相同标题",
  });
  assert.equal(noop.decision, "skip");
  assert.equal(noop.reason, "duplicate_or_noop");

  const ok = evaluateWriteGuard({
    targetType: "chapter_plan",
    targetId: "plan-1",
    field: "title",
    sourceVersion: "ver-1",
    currentVersion: "ver-1",
    expectedValue: "原标题",
    currentValue: "原标题",
    nextValue: "AI 新标题",
  });
  assert.equal(ok.decision, "apply");
  assert.equal(ok.reason, "ok");

  const summary = summarizeWriteGuardOutcomes("title_polish", [switched, locked, concurrent, noop, ok]);
  assert.equal(summary.appliedCount, 1);
  assert.equal(summary.skippedCount, 3);
  assert.equal(summary.conflictCount, 1);
});

test("mergeRegeneratedWorkspaceWithLatest preserves concurrent author edits, prose, and version switches", () => {
  const baseline = buildWorkspace();
  const latest = buildWorkspace();
  // Author edited chapter 1 title & volume summary while regeneration was in flight.
  latest.volumes[0].summary = "作者等待期间手改的卷简介";
  latest.volumes[0].chapters[0].title = "作者手改第一章";
  // Chapter 2 was drafted concurrently while regeneration was in flight.
  const draftedChapterIds = new Set(["chap-2"]);

  const generated = buildWorkspace();
  generated.volumes[0].chapters[0].title = "AI 重生成第一章";
  generated.volumes[0].chapters[0].taskSheet = "AI 更新的任务单";
  generated.volumes[0].chapters[1].title = "AI 重生成第二章";
  generated.volumes[0].chapters[1].summary = "AI 重生成第二章摘要";

  const merged = mergeRegeneratedWorkspaceWithLatest({
    baselineWorkspace: baseline,
    latestWorkspace: latest,
    generatedWorkspace: generated,
    baselineActiveVersionId: "ver-1",
    latestActiveVersionId: "ver-1",
    draftedChapterIds,
    draftedChapterOrders: new Set([2]),
    preservedChapterFields: new Map(),
  });

  assert.equal(merged.versionSwitched, false);
  // Unrelated author edit to volume summary is preserved.
  assert.equal(merged.workspace.volumes[0].summary, "作者等待期间手改的卷简介");
  // Concurrent edit to chapter 1 title is preserved, while non-conflicting taskSheet applies.
  assert.equal(merged.workspace.volumes[0].chapters[0].title, "作者手改第一章");
  assert.equal(merged.workspace.volumes[0].chapters[0].taskSheet, "AI 更新的任务单");
  // Drafted chapter 2 title & summary are protected.
  assert.equal(merged.workspace.volumes[0].chapters[1].title, "原第二章标题");
  assert.equal(merged.workspace.volumes[0].chapters[1].summary, "原第二章摘要");
  assert.equal(merged.writeGuardSummary.appliedCount, 1);
  assert.equal(merged.writeGuardSummary.skippedCount, 3);

  // Version switched blocks overwrite completely.
  const switched = mergeRegeneratedWorkspaceWithLatest({
    baselineWorkspace: baseline,
    latestWorkspace: latest,
    generatedWorkspace: generated,
    baselineActiveVersionId: "ver-1",
    latestActiveVersionId: "ver-2",
    draftedChapterIds: new Set(),
    draftedChapterOrders: new Set(),
    preservedChapterFields: new Map(),
  });
  assert.equal(switched.versionSwitched, true);
  assert.equal(switched.hasApplicableChanges, false);
  assert.equal(switched.writeGuardSummary.items[0].reason, "version_switched");
});
