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

test("surfaces paused runs even when control.cursorStepId is cleared on pause", () => {
  const pausedStepResult = projectDirectorProductionFlow(baseInput({
    run: {
      runId: "run-paused-beats",
      contract: contract({ novelId: "novel-1", driver: "auto" }),
      control: runningControl({
        status: "paused",
        cursorStepId: null,
        pause: { kind: "manual_recovery", reason: "execution_retry_budget_exhausted" },
      }),
      activeChapterOrder: null,
      activeChapterPhase: null,
      pausedCursorStepId: "volume_beat_sheet",
    },
  }));

  assert.equal(pausedStepResult.activeStepId, "beats");
  assert.equal(pausedStepResult.activeStageId, "volumes");
  assert.equal(pausedStepResult.nodes.beats.status, "paused");
  assert.match(pausedStepResult.nodes.beats.statusReason, /自动重试/);

  const pausedDraftResult = projectDirectorProductionFlow(baseInput({
    run: {
      runId: "run-paused-draft",
      contract: contract({ novelId: "novel-1", driver: "auto", chapterRange: { from: 2, to: 4 } }),
      control: runningControl({
        status: "paused",
        cursorStepId: null,
        pause: { kind: "manual_recovery", reason: "chapter_token_budget_paused" },
      }),
      activeChapterOrder: 2,
      activeChapterPhase: null,
      pausedCursorStepId: "chapter_batch",
    },
  }));

  assert.equal(pausedDraftResult.activeStepId, "draft");
  assert.equal(pausedDraftResult.activeStageId, "writing");
  assert.equal(pausedDraftResult.nodes.draft.status, "paused");
  assert.match(pausedDraftResult.nodes.draft.statusReason, /用量保护上限/);

  const pausedAfterDraftResult = projectDirectorProductionFlow(baseInput({
    chapters: [
      {
        id: "c2",
        order: 2,
        title: "旧账未清",
        content: "已保存的初稿正文。",
        taskSheet: "埋下伏笔",
        sceneCards: "[]",
        generationState: "reviewing",
        chapterStatus: "draft",
        riskFlags: null,
      },
    ],
    run: {
      runId: "run-paused-review",
      contract: contract({ novelId: "novel-1", driver: "auto", chapterRange: { from: 2, to: 2 } }),
      control: runningControl({
        status: "paused",
        cursorStepId: null,
        pause: { kind: "manual_recovery", reason: "quality_first_manual_pause" },
      }),
      activeChapterOrder: 2,
      activeChapterPhase: null,
      pausedCursorStepId: "chapter_batch",
    },
  }));

  assert.equal(pausedAfterDraftResult.activeStepId, "review");
  assert.equal(pausedAfterDraftResult.nodes.review.status, "paused");
  assert.match(pausedAfterDraftResult.nodes.review.statusReason, /质量优先策略/);

  const inferredPausedResult = projectDirectorProductionFlow(baseInput({
    hasStoryMacro: false,
    artifacts: [],
    run: {
      runId: "run-paused-inferred",
      contract: contract({ novelId: "novel-1", driver: "auto" }),
      control: runningControl({
        status: "paused",
        cursorStepId: null,
        pause: { kind: "safety", reason: "manual_check_required" },
      }),
      activeChapterOrder: null,
      activeChapterPhase: null,
    },
  }));

  assert.equal(inferredPausedResult.activeStepId, "story");
  assert.equal(inferredPausedResult.nodes.story.status, "paused");
});

test("uses full-book invocationTotals for header totals and localizes subtitles for English UI", () => {
  const result = projectDirectorProductionFlow(baseInput({
    requestedChapterId: "c1",
    locale: "en",
    invocationTotals: {
      totalInvocations: 612,
      totalTokens: 1_240_500,
    },
  }));

  assert.equal(result.summary.totalInvocations, 612);
  assert.equal(result.summary.totalTokens, 1_240_500);
  assert.equal(result.nodes.story.outputSummary, "Story spine and arc plan saved");
  assert.equal(result.nodes.cast.outputSummary, "5 characters drafted");
  assert.match(result.nodes.draft.outputSummary, /^Ch\. 1 · \d+ chars$/);
  for (const node of Object.values(result.nodes)) {
    if (node.outputSummary && !node.outputSummary.includes("霜城纪元")) {
      assert.doesNotMatch(node.outputSummary, /\p{Script=Han}/u);
    }
    if (node.statusReason) {
      assert.doesNotMatch(node.statusReason, /\p{Script=Han}/u);
    }
  }
});

function pausedStoryReason(reason, { locale, executionFailureCode } = {}) {
  const result = projectDirectorProductionFlow(baseInput({
    ...(locale ? { locale } : {}),
    run: {
      runId: `run-pause-${locale ?? "zh"}-${reason}`,
      contract: contract({ novelId: "novel-1", driver: "auto" }),
      control: runningControl({
        status: "paused",
        cursorStepId: "story_macro",
        pause: { kind: "manual_recovery", reason },
      }),
      activeChapterOrder: null,
      activeChapterPhase: null,
      ...(executionFailureCode ? { executionFailureCode } : {}),
    },
  }));
  assert.equal(result.nodes.story.status, "paused");
  return result.nodes.story.statusReason ?? "";
}

test("translates internal machine pause reason codes into author-facing zh-CN and en guidance", () => {
  const mapped = [
    ["execution_retry_budget_exhausted", /自动重试/, /automatic retries/i, /创作工作台/, /writing workspace/i],
    ["generation_output_unusable", /可用正文/, /usable draft/i],
    ["rejection_budget_exhausted", /创作保护检查/, /writing safeguards/i],
    ["protected_content", /作者修改/, /protected author edits/i],
    ["quality_first_pause", /质量优先策略/, /quality-first review/i],
    ["quality_first_manual_pause", /质量优先策略/, /quality-first review/i],
    ["chapter_token_budget_paused", /用量保护上限/, /per-chapter token safety guard/i],
    ["user_requested_pause", /已按你的要求暂停/, /at your request/i],
    ["no_runnable_step", /没有可继续自动执行的步骤/, /No runnable step/i],
    ["manual_check_required", /等待核对后恢复/, /awaiting review and recovery/i],
    ["runtime_paused", /等待核对后恢复/, /awaiting review and recovery/i],
  ];
  for (const [code, zhPattern, enPattern, zhHint, enHint] of mapped) {
    const zhReason = pausedStoryReason(code);
    const enReason = pausedStoryReason(code, { locale: "en" });
    assert.doesNotMatch(zhReason, new RegExp(code));
    assert.match(zhReason, zhPattern);
    assert.doesNotMatch(zhReason, /模型|点击继续重试/);
    if (zhHint) assert.match(zhReason, zhHint);
    assert.doesNotMatch(enReason, new RegExp(code, "i"));
    assert.doesNotMatch(enReason, /\p{Script=Han}/u);
    assert.doesNotMatch(enReason, /guard checks|model settings/i);
    assert.match(enReason, enPattern);
    if (enHint) assert.match(enReason, enHint);
  }

  const duplicate = pausedStoryReason("execution_retry_budget_exhausted", {
    executionFailureCode: "DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE",
  });
  assert.match(duplicate, /重复章序/);
  assert.match(duplicate, /节奏 \/ 拆章/);
  assert.doesNotMatch(duplicate, /模型|自动重试/);
  const duplicateEn = pausedStoryReason("execution_retry_budget_exhausted", {
    locale: "en",
    executionFailureCode: "DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE",
  });
  assert.match(duplicateEn, /duplicate chapter numbers/i);
  assert.doesNotMatch(duplicateEn, /\p{Script=Han}/u);
  assert.doesNotMatch(duplicateEn, /model settings|automatic retries/i);

  const missing = pausedStoryReason("execution_retry_budget_exhausted", {
    executionFailureCode: "DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE",
  });
  assert.match(missing, /缺少章节路线/);
  assert.doesNotMatch(missing, /模型/);
  const missingEn = pausedStoryReason("execution_retry_budget_exhausted", {
    locale: "en",
    executionFailureCode: "DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE",
  });
  assert.match(missingEn, /missing chapter routes/i);
  assert.doesNotMatch(missingEn, /\p{Script=Han}/u);

  const genericPause = {
    zh: "当前步骤已暂停，等待恢复。",
    en: "Paused at this step, awaiting recovery.",
  };
  for (const code of [
    "runtime.token_budget_exceeded",
    "budget_exceeded",
    "requires_unmet",
    "DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE",
    "invalid_director_stop_signal",
    "invalid director stop signal event at seq 7",
    "",
    "   ",
  ]) {
    assert.equal(pausedStoryReason(code), genericPause.zh);
    assert.equal(pausedStoryReason(code, { locale: "en" }), genericPause.en);
  }

  assert.equal(pausedStoryReason("请先核对大纲设定再继续"), "请先核对大纲设定再继续");
  assert.equal(
    pausedStoryReason("Please review the outline before continuing.", { locale: "en" }),
    "Please review the outline before continuing.",
  );
  assert.equal(
    pausedStoryReason("请先处理 execution_retry_budget_exhausted 之后再继续"),
    "请先处理 execution_retry_budget_exhausted 之后再继续",
  );
  const restartedZh = pausedStoryReason("server_restarted");
  assert.match(restartedZh, /服务重启/);
  assert.match(restartedZh, /额度/);
  const restartedEn = pausedStoryReason("server_restarted", { locale: "en" });
  assert.match(restartedEn, /server restarted/i);
  assert.doesNotMatch(restartedEn, /\p{Script=Han}/u);
});
