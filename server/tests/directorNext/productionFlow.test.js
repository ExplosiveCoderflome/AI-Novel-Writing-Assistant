const test = require("node:test");
const assert = require("node:assert/strict");
const { projectDirectorProductionFlow } = require("../../dist/app/director/workspace/productionFlow.js");
const { contract, runningControl } = require("./fixtures");

function baseInput(overrides = {}) {
  return {
    novelId: "novel-1",
    estimatedChapterCount: 10,
    hasDescription: true,
    hasStoryMacro: true,
    hasBookContract: true,
    worldMode: "generate",
    worldName: "霜城纪元",
    hasWorldData: true,
    characterCount: 5,
    volumeCount: 2,
    beatCount: 4,
    planCount: 6,
    plans: [
      { id: "p1", volumeId: "v1", chapterOrder: 1, title: "雨夜来客", taskSheet: "推进主线", sceneCards: "[]" },
      { id: "p2", volumeId: "v1", chapterOrder: 2, title: "旧账未清", taskSheet: "埋下伏笔", sceneCards: "[]" },
    ],
    chapters: [
      {
        id: "c1",
        order: 1,
        title: "雨夜来客",
        content: "夜雨敲窗，灯火微摇。",
        taskSheet: "推进主线",
        sceneCards: "[]",
        generationState: "approved",
        chapterStatus: "completed",
        riskFlags: null,
      },
      {
        id: "c2",
        order: 2,
        title: "旧账未清",
        content: null,
        taskSheet: "埋下伏笔",
        sceneCards: "[]",
        generationState: "planned",
        chapterStatus: "unplanned",
        riskFlags: null,
      },
    ],
    finalCheckCount: 0,
    run: null,
    artifacts: [
      { type: "story_macro", scope: "book", version: 1, status: "confirmed", protectedUserContent: false },
      { type: "book_contract", scope: "book", version: 1, status: "confirmed", protectedUserContent: false },
      { type: "world_skeleton", scope: "book", version: 1, status: "confirmed", protectedUserContent: false },
      { type: "character_cast", scope: "book", version: 2, status: "user_edited", protectedUserContent: true },
      { type: "volume_strategy", scope: "book", version: 1, status: "confirmed", protectedUserContent: false },
      { type: "volume_beat_sheet", scope: "volume:v1", version: 1, status: "confirmed", protectedUserContent: false },
      { type: "volume_chapter_list", scope: "volume:v1", version: 1, status: "confirmed", protectedUserContent: false },
    ],
    invocations: [
      {
        id: "inv-story",
        promptId: "novel.story_macro.decomposition",
        promptVersion: "v2",
        stage: "story_macro",
        chapterId: null,
        provider: "openai",
        model: "gpt-test",
        status: "completed",
        durationMs: 2200,
        promptTokens: 800,
        completionTokens: 400,
        totalTokens: 1200,
        startedAt: "2026-12-05T10:00:00.000Z",
        hasPayload: true,
      },
      {
        id: "inv-c1-draft",
        promptId: "novel.chapter.writer",
        promptVersion: "v5",
        stage: "chapter_draft",
        chapterId: "c1",
        provider: "openai",
        model: "gpt-test",
        status: "completed",
        durationMs: 6500,
        promptTokens: 3000,
        completionTokens: 1500,
        totalTokens: 4500,
        startedAt: "2026-12-05T10:05:00.000Z",
        hasPayload: true,
      },
      {
        id: "inv-c1-review-1",
        promptId: "novel.chapter.acceptance_assessment",
        promptVersion: "v3",
        stage: "chapter_review",
        chapterId: "c1",
        provider: "openai",
        model: "gpt-test",
        status: "completed",
        durationMs: 1800,
        promptTokens: 1200,
        completionTokens: 300,
        totalTokens: 1500,
        startedAt: "2026-12-05T10:06:00.000Z",
        hasPayload: true,
      },
      {
        id: "inv-c1-repair",
        promptId: "novel.review.patch",
        promptVersion: "v2",
        stage: "chapter_repair",
        chapterId: "c1",
        provider: "openai",
        model: "gpt-test",
        status: "completed",
        durationMs: 2100,
        promptTokens: 1000,
        completionTokens: 400,
        totalTokens: 1400,
        startedAt: "2026-12-05T10:07:00.000Z",
        hasPayload: true,
      },
      {
        id: "inv-c1-review-2",
        promptId: "novel.chapter.acceptance_assessment",
        promptVersion: "v3",
        stage: "chapter_review",
        chapterId: "c1",
        provider: "openai",
        model: "gpt-test",
        status: "completed",
        durationMs: 1600,
        promptTokens: 1100,
        completionTokens: 250,
        totalTokens: 1350,
        startedAt: "2026-12-05T10:08:00.000Z",
        hasPayload: true,
      },
    ],
    now: new Date("2026-12-05T12:00:00.000Z"),
    ...overrides,
  };
}

test("projects live step statuses, protected artifacts, and chapter-scoped repair/verify invocations", () => {
  const result = projectDirectorProductionFlow(baseInput({ requestedChapterId: "c1" }));

  assert.equal(result.selectedChapter?.chapterId, "c1");
  assert.equal(result.nodes.story.status, "completed");
  assert.equal(result.nodes.story.invocationCount, 1);
  assert.equal(result.nodes.story.totalTokens, 1200);

  assert.equal(result.nodes.cast.status, "completed");
  assert.equal(result.nodes.cast.protectedUserContent, true);
  assert.equal(result.nodes.cast.artifactStatus, "user_edited");

  assert.equal(result.nodes.draft.status, "completed");
  assert.equal(result.nodes.draft.invocationCount, 1);
  assert.equal(result.nodes.repair.status, "completed");
  assert.equal(result.nodes.repair.invocationCount, 1);
  assert.equal(result.nodes.verify.status, "completed");
  assert.equal(result.nodes.verify.invocationCount, 1);
  assert.equal(result.nodes.verify.latestInvocation?.id, "inv-c1-review-2");

  assert.equal(result.summary.totalInvocations, 5);
  assert.equal(result.summary.totalTokens, 9950);
  assert.equal(result.summary.completedChapters, 1);
});

test("maps waiting_gate, world reuse/skip branch, and live chapter_batch sub-phases accurately", () => {
  const gateResult = projectDirectorProductionFlow(baseInput({
    worldMode: "reuse",
    run: {
      runId: "run-gate",
      contract: contract({ novelId: "novel-1", driver: "assisted" }),
      control: runningControl({
        status: "waiting_gate",
        cursorStepId: null,
        gate: { id: "g1", artifactTypes: ["volume_strategy"] },
      }),
      activeChapterOrder: null,
      activeChapterPhase: null,
    },
  }));

  assert.equal(gateResult.activeStepId, "skeleton");
  assert.equal(gateResult.activeStageId, "volumes");
  assert.equal(gateResult.nodes.world.status, "skipped");
  assert.equal(gateResult.nodes["reuse-world"].status, "completed");
  assert.equal(gateResult.nodes.skeleton.status, "waiting_gate");
  assert.equal(gateResult.nodes.skeleton.reviewRoute, "/lab/director/novel-1?review=volume_strategy");

  const runningResult = projectDirectorProductionFlow(baseInput({
    run: {
      runId: "run-live",
      contract: contract({ novelId: "novel-1", driver: "auto", chapterRange: { from: 2, to: 4 } }),
      control: runningControl({ status: "running", cursorStepId: "chapter_batch" }),
      activeChapterOrder: 2,
      activeChapterPhase: "generating_chapters",
    },
  }));

  assert.equal(runningResult.activeStepId, "draft");
  assert.equal(runningResult.activeStageId, "writing");
  assert.equal(runningResult.selectedChapter?.order, 2);
  assert.equal(runningResult.nodes.draft.status, "running");
  assert.equal(runningResult.nodes.draft.invocationCount, 0);
});

test("marks chapters with quality debt as attention without blocking book progress", () => {
  const debtFlags = JSON.stringify({
    qualityLoop: {
      terminalAction: "defer_and_continue",
      overallStatus: "risk",
      reason: "中段节奏偏缓，建议后续润色",
    },
  });
  const result = projectDirectorProductionFlow(baseInput({
    requestedChapterId: "c1",
    chapters: [
      {
        id: "c1",
        order: 1,
        title: "雨夜来客",
        content: "夜雨敲窗，灯火微摇。",
        taskSheet: "推进主线",
        sceneCards: "[]",
        generationState: "approved",
        chapterStatus: "completed",
        riskFlags: debtFlags,
      },
    ],
  }));

  assert.equal(result.nodes.review.status, "attention");
  assert.equal(result.nodes.save.status, "attention");
  assert.equal(result.summary.qualityDebtCount, 1);
  assert.equal(result.summary.completedChapters, 1);
});
