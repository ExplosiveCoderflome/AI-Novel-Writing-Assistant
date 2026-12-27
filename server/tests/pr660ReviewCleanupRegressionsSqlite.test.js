require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const {
  computeProseHash,
} = require("../dist/services/novel/context/index.js");
const {
  mergeStoryBranchSceneToChapter,
  previewStoryBranchMerge,
} = require("../dist/services/novel/branching/index.js");
const {
  resolveChapterPlanPreferenceCharacterIds,
} = require("../dist/services/planner/chapter/prepare.js");
const {
  generateSecondDraftPlan,
} = require("../dist/services/novel/editing/SecondDraftService.js");
const {
  confirmAuthorPreference,
} = require("../dist/services/novel/personalization/index.js");
const {
  resolveCharacterEpistemicBoundariesForWriter,
} = require("../dist/services/novel/runtime/context/chapterV1ContextEnrichment.js");
const {
  validateBookAnalysisSourceNote,
  validateBookAnalysisCharacterAppearanceConsolidate,
} = require("../dist/prompting/prompts/bookAnalysis/bookAnalysisPostValidate.js");
const {
  buildStructuredFallbackTargetOptions,
} = require("../dist/llm/structuredExecutionPlan.js");
const {
  OutlineWorkbenchConversation,
  outlineConversationScope,
} = require("../dist/modules/planning/outline/conversation/OutlineWorkbenchConversation.js");
const {
  deleteAssistantSessionByScope,
  runAssistantSessionCleanup,
} = require("../dist/modules/assistantSessions/retention.js");
const {
  buildAssistantScopeKey,
} = require("../dist/modules/assistantSessions/scopes.js");
const {
  resumeReviewTask,
  recheckAffectedChapters,
  recoverInterruptedReviewTasksOnStartup,
  waitForReviewTaskIdleForTest,
} = require("../dist/services/novel/manuscriptReview/ManuscriptReviewTaskRunner.js");
const {
  buildModelKey,
  resolveEffectiveReviewModelKey,
} = require("../dist/services/novel/manuscriptReview/types.js");
const {
  countDeterministicChapters,
  listAuthorizedReferenceSources,
} = require("../dist/services/novel/learning/sourceIsolation.js");
const {
  cancelLearningSession,
  listLearningSessions,
  promoteRetrospectiveLessonsToPreferences,
  runComparativeStudy,
} = require("../dist/services/novel/learning/BookLearningService.js");
const {
  verifyBackupSnapshotOrThrow,
} = require("../dist/services/novel/snapshot/snapshotRestoreSafety.js");
const {
  buildSnapshotRestoreChecklist,
} = require("../dist/services/novel/snapshot/snapshotRestoreChecklist.js");
const {
  deriveNovelSnapshotCoverage,
} = require("../dist/services/novel/snapshot/snapshotCoverage.js");
const {
  readFinalDeliveryReadiness,
} = require("../dist/app/director/finalReview/deliveryReadiness.js");
const {
  executeGuardedSnapshotRestore,
} = require("../dist/services/novel/snapshot/novelSnapshotRestoreService.js");
const {
  NovelSideEffectWorker,
} = require("../dist/events/sideEffects/NovelSideEffectWorker.js");

test("B-1 / NB-6: mergeStoryBranchSceneToChapter rejects historical/mismatched targets and stale target hashes", async () => {
  const novelId = "pr660-b1-branch";
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
  try {
    await prisma.novel.create({ data: { id: novelId, title: "分支合入守卫书" } });
    const c1 = await prisma.chapter.create({ data: { id: `${novelId}-c1`, novelId, order: 1, title: "第一章", content: "第一章正文" } });
    const c2 = await prisma.chapter.create({ data: { id: `${novelId}-c2`, novelId, order: 2, title: "第二章", content: "第二章正文" } });
    const c3 = await prisma.chapter.create({ data: { id: `${novelId}-c3`, novelId, order: 3, title: "第三章", content: "第三章正文" } });
    const c4 = await prisma.chapter.create({ data: { id: `${novelId}-c4`, novelId, order: 4, title: "第四章", content: "第四章正文" } });

    const session = {
      sessionId: "sess-b1",
      novelId,
      forkAfterChapterOrder: 2,
      forkChapterId: c2.id,
      baselineChapterHash: computeProseHash(c2.content),
      authorQuestion: "第2章后分叉会怎样？",
      comparisonSummary: "对比",
      routes: [{
        branchId: "sess-b1:a",
        routeKey: "a",
        label: "路线 A",
        summary: "摘要",
        advantages: ["收益"],
        risksAndCosts: ["风险"],
        requiredEarlierSetups: [],
        futureChapterProjections: [{ chapterOrder: 3, beatSummary: "第3章推进" }],
        endingImpact: "变化",
        trialSceneDraft: "分叉试写正文",
      }],
      status: "draft",
      mainlineUntouched: true,
      createdAt: new Date().toISOString(),
    };

    const preview = await previewStoryBranchMerge({
      novelId,
      session,
      branchId: "sess-b1:a",
      mode: "single_trial_scene",
    });
    assert.equal(preview.baselineValid, true);
    assert.equal(preview.targetChapterId, c3.id);
    assert.equal(preview.targetChapterOrder, 3);
    assert.equal(preview.targetChapterHash, computeProseHash(c3.content));

    // Reject merging into historical chapter <= forkAfterChapterOrder
    const historical = await mergeStoryBranchSceneToChapter({
      novelId,
      session,
      branchId: "sess-b1:a",
      targetChapterId: c1.id,
      mode: "single_trial_scene",
    });
    assert.equal(historical.merged, false);

    // Previewing a historical chapter must not advertise it as a valid merge target
    const historicalPreview = await previewStoryBranchMerge({
      novelId,
      session,
      branchId: "sess-b1:a",
      mode: "single_trial_scene",
      targetChapterId: c1.id,
    });
    assert.equal(historicalPreview.targetChapterId, undefined);
    assert.deepEqual(historicalPreview.targetChapterOrders, [3]);

    // PR #677 NB-1: previewing another future chapter (chapter 4) aligns targetChapterOrders with targetChapterId
    const previewC4 = await previewStoryBranchMerge({
      novelId,
      session,
      branchId: "sess-b1:a",
      mode: "single_trial_scene",
      targetChapterId: c4.id,
    });
    assert.equal(previewC4.baselineValid, true);
    assert.deepEqual(previewC4.targetChapterOrders, [4]);
    assert.equal(previewC4.targetChapterId, c4.id);
    assert.equal(previewC4.targetChapterOrder, 4);
    assert.equal(previewC4.targetChapterHash, computeProseHash(c4.content));

    // Reject stale expectedTargetChapterHash (including chapter 3's hash when targeting chapter 4)
    const staleTarget = await mergeStoryBranchSceneToChapter({
      novelId,
      session,
      branchId: "sess-b1:a",
      targetChapterId: c3.id,
      mode: "single_trial_scene",
      expectedTargetChapterHash: "deadbeef",
    });
    assert.equal(staleTarget.merged, false);

    const mismatchedHashC4 = await mergeStoryBranchSceneToChapter({
      novelId,
      session,
      branchId: "sess-b1:a",
      targetChapterId: c4.id,
      mode: "single_trial_scene",
      expectedTargetChapterHash: preview.targetChapterHash,
    });
    assert.equal(mismatchedHashC4.merged, false);

    // Accept merging single trial scene into selected future chapter 4 with its previewed hash
    const okC4 = await mergeStoryBranchSceneToChapter({
      novelId,
      session,
      branchId: "sess-b1:a",
      targetChapterId: c4.id,
      mode: "single_trial_scene",
      expectedTargetChapterHash: previewC4.targetChapterHash,
    });
    assert.equal(okC4.merged, true);
    assert.equal(okC4.mergedChapterOrder, 4);
    assert.equal((await prisma.chapter.findUnique({ where: { id: c4.id } })).content, "分叉试写正文");
    assert.equal((await prisma.chapter.findUnique({ where: { id: c3.id } })).content, "第三章正文");

    // Accept valid target chapter 3 with matching hash
    const ok = await mergeStoryBranchSceneToChapter({
      novelId,
      session,
      branchId: "sess-b1:a",
      targetChapterId: c3.id,
      mode: "single_trial_scene",
      expectedTargetChapterHash: preview.targetChapterHash,
    });
    assert.equal(ok.merged, true);
    assert.equal((await prisma.chapter.findUnique({ where: { id: c3.id } })).content, "分叉试写正文");
    assert.equal((await prisma.chapter.findUnique({ where: { id: c4.id } })).content, "分叉试写正文");
  } finally {
    await prisma.novelSnapshot.deleteMany({ where: { novelId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
});

test("B-4: deleting outline session (non-default or default) tombstones its proposals so they do not resurface", async () => {
  const projectId = "pr660-b4-outline";
  await prisma.outlineProposal.deleteMany({ where: { projectId } });
  await prisma.agentConversationTurn.deleteMany({ where: { scopeKey: { contains: projectId } } });
  await prisma.appSetting.deleteMany({ where: { key: { contains: projectId } } });
  await prisma.outlineProject.deleteMany({ where: { id: projectId } });

  try {
    await prisma.outlineProject.create({
      data: { id: projectId, title: "会话删除测试大纲", status: "active", currentVersion: 1 },
    });
    const pNonDefault = await prisma.outlineProposal.create({
      data: {
        id: `${projectId}-p1`,
        projectId,
        baseVersion: 1,
        kind: "edit",
        status: "pending",
        requestText: "非默认会话提案原文",
        proposalJson: JSON.stringify({ operations: [] }),
      },
    });
    const pDefault = await prisma.outlineProposal.create({
      data: {
        id: `${projectId}-p2`,
        projectId,
        baseVersion: 1,
        kind: "edit",
        status: "applied",
        requestText: "默认会话提案原文",
        proposalJson: JSON.stringify({ operations: [] }),
      },
    });

    const nonDefaultScope = buildAssistantScopeKey("outline_workbench", projectId, "outline_branch_x");
    const defaultScope = outlineConversationScope(projectId);
    await prisma.agentConversationTurn.create({
      data: {
        id: `${projectId}-turn-1`,
        scopeKey: nonDefaultScope,
        requestText: "非默认会话提案原文",
        contextVersion: "1",
        status: "completed",
        resultId: pNonDefault.id,
      },
    });
    await prisma.agentConversationTurn.create({
      data: {
        id: `${projectId}-turn-2`,
        scopeKey: defaultScope,
        requestText: "默认会话提案原文",
        contextVersion: "1",
        status: "completed",
        resultId: pDefault.id,
      },
    });

    // Force-delete non-default session containing pending proposal
    await deleteAssistantSessionByScope(prisma, "outline_workbench", projectId, "outline_branch_x", { force: true });

    const conv = new OutlineWorkbenchConversation(prisma);
    const afterNonDefaultDelete = await conv.read(projectId);
    assert.equal(
      afterNonDefaultDelete.some((turn) => turn.id === pNonDefault.id || turn.result?.id === pNonDefault.id),
      false,
      "deleted non-default session proposal must NOT resurface in default session",
    );
    assert.equal(
      afterNonDefaultDelete.some((turn) => turn.result?.id === pDefault.id),
      true,
    );

    // Delete default session itself
    await deleteAssistantSessionByScope(prisma, "outline_workbench", projectId, "default", { force: true });
    const afterDefaultDelete = await conv.read(projectId);
    assert.equal(afterDefaultDelete.length, 0, "deleted default session proposals must NOT resurface");
  } finally {
    await prisma.outlineProposal.deleteMany({ where: { projectId } });
    await prisma.agentConversationTurn.deleteMany({ where: { scopeKey: { contains: projectId } } });
    await prisma.appSetting.deleteMany({ where: { key: { contains: projectId } } });
    await prisma.outlineProject.deleteMany({ where: { id: projectId } });
  }
});

test("B-5 / NB-44 / NB-45: resumeReviewTask resets failed chapters; recheck blocks concurrent cancel; startup recovery respects cutoff", async () => {
  const novelId = "pr660-b5-review";
  await prisma.manuscriptReviewTaskChapter.deleteMany({ where: { novelId } });
  await prisma.manuscriptReviewTask.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });

  try {
    await prisma.novel.create({ data: { id: novelId, title: "审查恢复测试书" } });
    const ch1 = await prisma.chapter.create({
      data: { id: `${novelId}-c1`, novelId, order: 1, title: "第一章", content: "林青站在老街桥头看着雨水落进河里。" },
    });

    const { computeChapterReviewSourceHash } = require("../dist/services/novel/manuscriptReview/types.js");
    const ch1SourceHash = computeChapterReviewSourceHash({
      novelId,
      chapterId: ch1.id,
      title: ch1.title,
      content: ch1.content,
    });
    const failedTask = await prisma.manuscriptReviewTask.create({
      data: {
        novelId,
        kind: "focused_review",
        status: "failed",
        sourcePage: "studio",
        manuscriptVersion: "v1",
        planFingerprint: "fp1",
        modelKey: "deepseek::deepseek-chat",
        userRequest: "检查人物动机",
        targetChapterIdsJson: JSON.stringify([ch1.id]),
        lastError: "simulated error",
        chapters: {
          create: [{
            novelId,
            chapterId: ch1.id,
            chapterOrder: 1,
            chapterTitle: "第一章",
            sourceHash: ch1SourceHash,
            cacheKey: "ck1",
            status: "failed",
            errorMessage: "old failure",
          }],
        },
      },
    });

    promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ label }) => {
      if (String(label ?? "").includes("focused_chapter_evidence")) {
        return {
          data: {
            evidenceStatus: "matched",
            summary: "证据充分",
            observations: [{
              paragraph: 1,
              quote: "林青站在老街桥头看着雨水落进河里。",
              observation: "正常推进",
              dimension: "character_motivation",
              groupKey: "g1",
              severity: "low",
              characterNames: ["林青"],
              suggestion: "保持当前节奏",
            }],
            insufficientReason: null,
          },
          tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {},
        };
      }
      return {
        data: {
          conclusion: "恢复检查通过",
          coverageNote: "已检查1章",
          groups: [],
        },
        tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {},
      };
    });

    await resumeReviewTask(novelId, failedTask.id);
    await waitForReviewTaskIdleForTest(failedTask.id);

    const resumed = await prisma.manuscriptReviewTask.findUniqueOrThrow({
      where: { id: failedTask.id },
      include: { chapters: true },
    });
    assert.equal(resumed.status, "completed", `expected completed, got ${resumed.status}: ${resumed.lastError} / ch=${resumed.chapters[0].status}:${resumed.chapters[0].errorMessage}`);
    assert.equal(resumed.chapters[0].status, "checked");
    assert.equal(resumed.chapters[0].errorMessage, null);

    // NB-45: cancelled task cannot be rechecked
    const cancelledTask = await prisma.manuscriptReviewTask.create({
      data: {
        novelId,
        kind: "focused_review",
        status: "cancelled",
        sourcePage: "studio",
        manuscriptVersion: "v1",
        planFingerprint: "fp2",
        modelKey: "deepseek::deepseek-chat",
        userRequest: "已取消",
        targetChapterIdsJson: JSON.stringify([ch1.id]),
        chapters: {
          create: [{
            novelId,
            chapterId: ch1.id,
            chapterOrder: 1,
            chapterTitle: "第一章",
            sourceHash: "h2",
            cacheKey: "ck2",
            status: "failed",
          }],
        },
      },
    });
    await assert.rejects(() => recheckAffectedChapters(novelId, cancelledTask.id), /已取消/);

    // NB-44: recoverInterruptedReviewTasksOnStartup respects startedAt cutoff
    const oldRunning = await prisma.manuscriptReviewTask.create({
      data: {
        novelId,
        kind: "focused_review",
        status: "running",
        sourcePage: "studio",
        manuscriptVersion: "v1",
        planFingerprint: "fp3",
        modelKey: "deepseek::deepseek-chat",
        targetChapterIdsJson: JSON.stringify([ch1.id]),
      },
    });
    const cutoff = new Date(Date.now() + 1_000);
    const newRunning = await prisma.manuscriptReviewTask.create({
      data: {
        novelId,
        kind: "focused_review",
        status: "running",
        sourcePage: "studio",
        manuscriptVersion: "v1",
        planFingerprint: "fp4",
        modelKey: "deepseek::deepseek-chat",
        targetChapterIdsJson: JSON.stringify([ch1.id]),
      },
    });
    await prisma.$executeRawUnsafe(
      "UPDATE ManuscriptReviewTask SET updatedAt = ? WHERE id = ?",
      new Date(cutoff.getTime() + 60_000).toISOString(),
      newRunning.id,
    );
    await recoverInterruptedReviewTasksOnStartup({ startedAt: cutoff });
    assert.equal((await prisma.manuscriptReviewTask.findUniqueOrThrow({ where: { id: oldRunning.id } })).status, "paused");
    assert.equal((await prisma.manuscriptReviewTask.findUniqueOrThrow({ where: { id: newRunning.id } })).status, "running");
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.manuscriptReviewTaskChapter.deleteMany({ where: { novelId } });
    await prisma.manuscriptReviewTask.deleteMany({ where: { novelId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
});

test("NB-19: resolveChapterPlanPreferenceCharacterIds guards against full-volume backfill", () => {
  const characters = [
    { id: "c-hero", name: "林舟", aliasesJson: JSON.stringify(["阿木"]) },
    { id: "c-villain", name: "陆沉", aliasesJson: JSON.stringify([]) },
  ];
  const dynamics = {
    characters: [
      { characterId: "c-hero", plannedChapterOrders: [1, 2, 3] },
      { characterId: "c-villain", plannedChapterOrders: [1, 2, 3] },
    ],
  };
  const resolved = resolveChapterPlanPreferenceCharacterIds({
    chapterOrder: 2,
    characters,
    characterDynamicsOverview: dynamics,
    volumeChapterOrders: [1, 2, 3],
    chapterMentionText: "阿木在雨夜独自核对账册",
  });
  assert.deepEqual(resolved, ["c-hero"], "unmentioned backfilled character must NOT trigger character-scoped preferences");
});

test("NB-20: generateSecondDraftPlan passes single readable chapter order for once preferences", async () => {
  const novelId = "pr660-nb20-sd";
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
  try {
    await prisma.novel.create({ data: { id: novelId, title: "二稿单章偏好书" } });
    await prisma.chapter.createMany({
      data: [
        { id: `${novelId}-c1`, novelId, order: 1, title: "空章", content: "" },
        { id: `${novelId}-c2`, novelId, order: 2, title: "正文二", content: "他推开旧木门，雨声灌进来。" },
      ],
    });
    await confirmAuthorPreference({
      novelId,
      dimension: "language",
      title: "本章专属短句偏好",
      ruleStatement: "UNIQUE_ONCE_RULE_CH2",
      scope: "once",
      chapterOrder: 2,
    });
    let capturedPrefs = [];
    promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
      capturedPrefs = messages.map((m) => String(m.content)).join("\n");
      return { data: { summary: "ok", proposals: [] }, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} };
    });
    await generateSecondDraftPlan({ novelId, fromChapterOrder: 1, toChapterOrder: 2, passes: ["language"] });
    assert.match(capturedPrefs, /UNIQUE_ONCE_RULE_CH2/);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.creativeDecision.deleteMany({ where: { novelId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
});

test("NB-21 / NB-30: null-source CharacterMindSnapshot is excluded from resolveCharacterEpistemicBoundariesForWriter", () => {
  const result = resolveCharacterEpistemicBoundariesForWriter({
    novelId: "nb21-novel",
    chapterOrder: 3,
    participantCharacterIds: ["c1"],
    characters: [{ id: "c1", name: "林舟" }],
    informationStateRows: [],
    characterStateRows: [],
    characterMindRows: [{
      characterId: "c1",
      beliefsJson: JSON.stringify(["FUTURE_SPOILER_FROM_NULL_SOURCE"]),
      misbeliefsJson: JSON.stringify([]),
      privateIntent: "FUTURE_SECRET_INTENT",
      updatedAt: new Date(),
      sourceChapter: null,
    }],
  });
  assert.ok(!JSON.stringify(result).includes("FUTURE_SPOILER_FROM_NULL_SOURCE"));
  assert.ok(!JSON.stringify(result).includes("FUTURE_SECRET_INTENT"));
});

test("NB-23 / NB-24: bookAnalysis post-validation soft-warns thin segments and ignores natural no-appearance captions", () => {
  const prevMode = process.env.BOOK_ANALYSIS_POST_VALIDATE_MODE;
  process.env.BOOK_ANALYSIS_POST_VALIDATE_MODE = "enforce";
  try {
    // Thin announcement segment with valid summary & empty arrays soft-warns instead of throwing
    const thinOut = validateBookAnalysisSourceNote(
      { summary: "本章为作者请假公告说明。", themes: [], plotSignals: [], characterSignals: [], styleSignals: [], worldSignals: [], evidence: [] },
      { segmentLabel: "请假条", segmentContent: "今天请假一天，明天双更。" },
    );
    assert.equal(thinOut.summary, "本章为作者请假公告说明。");

    // Rich segment with empty arrays still enforces hard error
    assert.throws(() => validateBookAnalysisSourceNote(
      { summary: "本章讲述了主角在山谷中激战强敌。", themes: [], plotSignals: [], characterSignals: [], styleSignals: [], worldSignals: [], evidence: [] },
      { segmentLabel: "第一章", segmentContent: "正".repeat(300) },
    ));

    // Appearance snapshot with natural absence caption & empty structure is treated as non-substantive
    const consolidated = validateBookAnalysisCharacterAppearanceConsolidate(
      { consolidatedAppearance: {}, variantPolicy: "" },
      { characterName: "路人甲", snapshotsText: "## 第1章\n摘要：本章未提及外貌描写。\n结构：{}" },
    );
    assert.deepEqual(consolidated.consolidatedAppearance, {});
  } finally {
    if (prevMode === undefined) delete process.env.BOOK_ANALYSIS_POST_VALIDATE_MODE;
    else process.env.BOOK_ANALYSIS_POST_VALIDATE_MODE = prevMode;
  }
});

test("NB-27: buildStructuredFallbackTargetOptions preserves explicit reasoningEffort: null", () => {
  const opts = buildStructuredFallbackTargetOptions({
    fallback: {
      enabled: true,
      provider: "openai",
      model: "gpt-5",
      temperature: 0.3,
      retryCount: 0,
      maxTokens: null,
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
      reasoningEffort: null,
    },
  });
  assert.strictEqual(opts.reasoningEffort, null);
});

test("NB-31: NovelSideEffectWorker does not sweep expired jobs on every idle tick", async () => {
  let sweeps = 0;
  const worker = new NovelSideEffectWorker(
    {
      recoverExpiredRunningJobs: async () => { sweeps += 1; return 0; },
      leaseNext: async () => null,
    },
    {},
    { leaseMs: 60_000, pollMs: 5_000 },
  );
  await worker.tick();
  await worker.tick();
  await worker.tick();
  assert.equal(sweeps, 1, "idle ticks within sweepIntervalMs must only sweep once");
});

test("NB-33 / NB-34 / NB-35 / NB-36: snapshot safety, fencing before failure, readiness closure, new_copy checklist", async () => {
  const novelId = "pr660-nb33-delivery";
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.volumePlan.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });

  try {
    await prisma.novel.create({
      data: { id: novelId, title: "快照安全书", directorVersion: "v2", directorEpoch: 1, estimatedChapterCount: 1 },
    });
    const ch1 = await prisma.chapter.create({
      data: { id: `${novelId}-c1`, novelId, order: 1, title: "第一章", content: "完整正文内容", chapterStatus: "pending_review", generationState: "drafted" },
    });

    // NB-35: readiness blocks when chapter prose exists but is not closed (matching projectBookCompletion)
    const readiness = await readFinalDeliveryReadiness(prisma, novelId);
    assert.equal(readiness.canStartFinalReview, false);
    assert.ok(readiness.blockingErrors.some((e) => e.code === "incomplete_chapter_closure"));

    // NB-34: verifyBackupSnapshotOrThrow catches missing volumes & mismatched content hash
    const badBackup = await prisma.novelSnapshot.create({
      data: {
        novelId,
        triggerType: "manual",
        label: "bad-backup",
        snapshotData: JSON.stringify({ chapters: [{ id: ch1.id, order: 1, title: "第一章", content: "被破坏正文" }] }),
      },
    });
    await assert.rejects(() => verifyBackupSnapshotOrThrow({
      novelId,
      backupId: badBackup.id,
      expectedChapterCount: 1,
      expectedChapters: [{ id: ch1.id, contentHash: "expected-different-hash" }],
      hashContent: (s) => s,
    }));
    await assert.rejects(() => verifyBackupSnapshotOrThrow({
      novelId,
      backupId: badBackup.id,
      expectedChapterCount: 1,
      expectedVolumeCount: 1,
    }));

    // NB-33: mid-restore failure in restoreVolumes still advances directorEpoch after chapter mutation
    const targetSnap = await prisma.novelSnapshot.create({
      data: {
        novelId,
        triggerType: "manual",
        label: "target",
        snapshotData: JSON.stringify({
          chapters: [{ id: ch1.id, order: 1, title: "第一章", content: "旧正文" }],
          volumes: [{ id: "v1", sortOrder: 1, title: "第一卷", chapters: [] }],
        }),
      },
    });
    await assert.rejects(() => executeGuardedSnapshotRestore({
      novelId,
      snapshotId: targetSnap.id,
      options: { restoreVolumePlan: true, forceRestoreVolumePlan: true },
      createBackupSnapshot: async (_nid, label) => prisma.novelSnapshot.create({
        data: {
          novelId,
          triggerType: "manual",
          label,
          snapshotData: JSON.stringify({ chapters: [{ id: ch1.id, order: 1, title: "第一章", content: "完整正文内容" }] }),
        },
      }),
      restoreVolumes: async () => { throw new Error("volume write boom"); },
      loadNovelById: async () => prisma.novel.findUnique({ where: { id: novelId } }),
    }), /volume write boom/);
    const afterFail = await prisma.novel.findUniqueOrThrow({ where: { id: novelId } });
    assert.ok(afterFail.directorEpoch > 1, "directorEpoch must advance even if restoreVolumes throws mid-restore");

    // NB-36: new_copy checklist wording clearly says unrecorded layers are NOT inherited
    const coverage = deriveNovelSnapshotCoverage({ chapters: [{ id: ch1.id, order: 1, title: "第一章", content: "正文" }] });
    const copyChecklist = buildSnapshotRestoreChecklist({ coverage, schemaVersion: 2, targetMode: "new_copy" });
    for (const key of ["characters_and_relations", "world", "events", "resources", "foreshadowing", "preferences", "confirmed_impacts"]) {
      const item = copyChecklist.find((entry) => entry.key === key);
      assert.ok(item && item.detail.includes("不会继承"), `${key} in new_copy must state it is not inherited`);
    }
  } finally {
    await prisma.novelSnapshot.deleteMany({ where: { novelId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.volumePlan.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
});

test("NB-39: cleanup keeps at least keepLatestCount sessions even when older than olderThanDays", async () => {
  const projectId = "pr660-nb39-cleanup";
  await prisma.agentConversationTurn.deleteMany({ where: { scopeKey: { contains: projectId } } });
  try {
    const oldDate = new Date(Date.now() - 40 * 86_400_000);
    await prisma.agentConversationTurn.create({
      data: {
        id: `${projectId}-turn-old`,
        scopeKey: buildAssistantScopeKey("outline_workbench", projectId, "outline_only_old"),
        requestText: "唯一一个40天前的会话",
        contextVersion: "1",
        status: "completed",
        createdAt: oldDate,
      },
    });
    const res = await runAssistantSessionCleanup(prisma, {
      assistantKind: "outline_workbench",
      resourceId: projectId,
      olderThanDays: 30,
      keepLatestCount: 10,
      dryRun: true,
    });
    assert.equal(res.candidateSessions.length, 0, "sole old session must be preserved when keepLatestCount=10");
  } finally {
    await prisma.agentConversationTurn.deleteMany({ where: { scopeKey: { contains: projectId } } });
  }
});

test("NB-46 / NB-47 / NB-50 / NB-51: transactional retro promote, in-flight learning cancel, volume headings not counted as chapters, unsplit honest subtitle", async () => {
  const novelId = "pr660-nb46-51";
  const docId = `${novelId}-doc`;
  const verId = `${novelId}-ver`;
  await prisma.bookLearningRetrospective.deleteMany({ where: { novelId } });
  await prisma.bookLearningSession.deleteMany({ where: { novelId } });
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.knowledgeDocument.deleteMany({ where: { id: docId } });
  await prisma.knowledgeDocumentVersion.deleteMany({ where: { id: verId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });

  try {
    // NB-50: volume headings ("第一卷") must not inflate chapter count
    assert.equal(countDeterministicChapters("第一卷 风起\n第一章 启程\n第二章 遇雨\n"), 2);

    await prisma.novel.create({ data: { id: novelId, title: "拆书学习回归书" } });
    await prisma.chapter.create({ data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "林舟在桥头听雨。" } });
    await prisma.knowledgeDocument.create({
      data: { id: docId, title: "无标题参考文", fileName: "unsplit.txt", kind: "user_upload", status: "enabled" },
    });
    await prisma.knowledgeDocumentVersion.create({
      data: { id: verId, documentId: docId, versionNumber: 1, content: "这是一篇没有分章标题的纯文本。", contentHash: "hash-nb51", charCount: 16 },
    });
    await prisma.knowledgeDocument.update({ where: { id: docId }, data: { activeVersionId: verId } });

    const sources = await listAuthorizedReferenceSources(novelId);
    const foundDoc = sources.find((s) => s.sourceRefId === docId);
    assert.ok(foundDoc);
    assert.equal(foundDoc.chapterCount, 0);
    assert.doesNotMatch(foundDoc.subtitle ?? "", /支持按原文直读/);

    // NB-46: promoteRetrospectiveLessonsToPreferences is transactional & idempotent
    const retro = await prisma.bookLearningRetrospective.create({
      data: {
        novelId,
        keptWhat: "保留克制对话",
        whyChanged: "增强张力",
        outcome: "improved",
        outcomeSummary: "有效",
        lessonsJson: JSON.stringify([{
          lessonId: "l1",
          dimension: "dialogue",
          title: "少解释多动作",
          ruleStatement: "人物情绪用动作表达",
          scope: "book",
          selected: true,
          promotedRuleId: null,
        }]),
        promotedRuleIdsJson: JSON.stringify([]),
      },
    });
    const firstPromote = await promoteRetrospectiveLessonsToPreferences({ novelId, retrospectiveId: retro.id, selectedLessonIds: ["l1"] });
    const secondPromote = await promoteRetrospectiveLessonsToPreferences({ novelId, retrospectiveId: retro.id, selectedLessonIds: ["l1"] });
    assert.equal(firstPromote.promotedRules.length, 1);
    assert.equal(secondPromote.promotedRules.length, 0);

    // NB-47: async comparative study returns running session and cancel aborts it cleanly
    let sawAbort = false;
    let markEntered;
    const enteredInvoker = new Promise((resolve) => { markEntered = resolve; });
    let markAborted;
    const abortedInvoker = new Promise((resolve) => { markAborted = resolve; });
    const docSplitId = `${novelId}-doc2`;
    const verSplitId = `${novelId}-ver2`;
    await prisma.knowledgeDocument.create({ data: { id: docSplitId, title: "分章参考", fileName: "split.txt", kind: "user_upload", status: "enabled" } });
    await prisma.knowledgeDocumentVersion.create({
      data: { id: verSplitId, documentId: docSplitId, versionNumber: 1, content: "第一章 起\n参考内容", contentHash: "hash-nb47", charCount: 12 },
    });
    await prisma.knowledgeDocument.update({ where: { id: docSplitId }, data: { activeVersionId: verSplitId } });
    promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ signal }) => new Promise((_resolve, reject) => {
      markEntered();
      if (signal) {
        if (signal.aborted) {
          sawAbort = true;
          markAborted();
          reject(new Error("aborted"));
          return;
        }
        signal.addEventListener("abort", () => {
          sawAbort = true;
          markAborted();
          reject(new Error("aborted"));
        }, { once: true });
      }
    }));
    const started = await runComparativeStudy({
      novelId,
      sourceType: "knowledge_document",
      sourceRefId: docSplitId,
      fromChapterOrder: 1,
      toChapterOrder: 1,
      async: true,
    });
    assert.equal(started.status, "running");
    await enteredInvoker;
    const cancelled = await cancelLearningSession(novelId, started.id);
    await abortedInvoker;
    assert.equal(cancelled.status, "cancelled");
    assert.equal(sawAbort, true, "cancelling an in-flight comparative study must abort its AbortSignal");
    await prisma.knowledgeDocument.deleteMany({ where: { id: docSplitId } });
    await prisma.knowledgeDocumentVersion.deleteMany({ where: { id: verSplitId } });
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.bookLearningRetrospective.deleteMany({ where: { novelId } });
    await prisma.bookLearningSession.deleteMany({ where: { novelId } });
    await prisma.creativeDecision.deleteMany({ where: { novelId } });
    await prisma.appSetting.deleteMany({ where: { key: { contains: verId } } });
    await prisma.knowledgeDocument.deleteMany({ where: { id: docId } });
    await prisma.knowledgeDocumentVersion.deleteMany({ where: { id: verId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
});

test("NB-43: buildModelKey & resolveEffectiveReviewModelKey keep explicit models", async () => {
  assert.equal(buildModelKey("openai", "gpt-5"), "openai::gpt-5");
  const explicit = await resolveEffectiveReviewModelKey({ taskType: "review", provider: "openai", model: "gpt-5" });
  assert.equal(explicit.modelKey, "openai::gpt-5");
});

test("NB-26: terminal production errors stop structured fallback traversal", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { isTerminalFallbackError } = require("../dist/llm/fallbackEligibility.js");
  const {
    ProductionBudgetExceededError,
    ProductionVersionConflictError,
  } = require("../dist/modules/production/common/index.js");
  const { ProductionSnapshotConflictError } = require("../dist/modules/production/index.js");

  assert.equal(isTerminalFallbackError(new ProductionBudgetExceededError("budget_exceeded")), true);
  assert.equal(isTerminalFallbackError(new ProductionVersionConflictError("version conflict")), true);
  assert.equal(isTerminalFallbackError(new ProductionSnapshotConflictError("snapshot conflict")), true);

  const src = fs.readFileSync(path.resolve(__dirname, "../src/llm/structuredInvoke.ts"), "utf8");
  assert.match(src, /isTerminalFallbackError\(primaryError,\s*input\.signal\)/);
});

test("NB-38: outline initial/chapter/volume review prompts preserve document and image attachments", () => {
  const { outlineInitialGeneratePrompt } = require("../dist/prompting/prompts/outline/outline.prompts.js");
  const { outlineChapterReviewPrompt } = require("../dist/prompting/prompts/outline/chapterReview.prompt.js");
  const { outlineVolumeReviewPrompt } = require("../dist/prompting/prompts/outline/volumeReview.prompt.js");

  const docAttachments = [{ fileName: "notes.txt", charCount: 12, textContent: "ATTACHMENT_DOC_MARKER" }];
  const imageAttachments = [{ id: "img-1", mimeType: "image/png", name: "cover.png", dataUrl: "data:image/png;base64,AA==" }];
  const emptyDoc = { story: {}, volumes: [], chapters: [], characters: [], payoffs: [], facts: [] };

  const initialMessages = outlineInitialGeneratePrompt.render({
    idea: "测试开书",
    rough: true,
    conversationSummary: "SUMMARY_MARKER",
    documentAttachments: docAttachments,
    imageAttachments,
  });
  const chapterMessages = outlineChapterReviewPrompt.render({
    chapter: { nodeId: "c1", volumeNodeId: "v1", title: "第一章", summary: "梗概" },
    document: emptyDoc,
    requestText: "参考附件调整",
    baseVersion: 1,
    history: [],
    priorProposal: null,
    documentAttachments: docAttachments,
    imageAttachments,
  });
  const volumeMessages = outlineVolumeReviewPrompt.render({
    volume: { nodeId: "v1", title: "第一卷", summary: "卷梗概", chapterNodeIds: [] },
    document: emptyDoc,
    requestText: "参考附件调整",
    baseVersion: 1,
    history: [],
    priorProposal: null,
    documentAttachments: docAttachments,
    imageAttachments,
  });

  for (const [label, messages] of [
    ["initial", initialMessages],
    ["chapterReview", chapterMessages],
    ["volumeReview", volumeMessages],
  ]) {
    const serialized = JSON.stringify(messages);
    assert.ok(serialized.includes("ATTACHMENT_DOC_MARKER"), `${label} must include documentAttachments`);
    assert.ok(serialized.includes("image_url"), `${label} must include multimodal image_url block`);
  }
  assert.ok(JSON.stringify(initialMessages).includes("SUMMARY_MARKER"));
});

test("NB-52: real startServer pauses pre-existing running DirectorNext run and review task before listening", async () => {
  const { execFileSync } = require("node:child_process");
  const path = require("node:path");
  const novelId = "pr660-nb52-startup";
  const runId = "pr660-nb52-run";
  const reviewId = "pr660-nb52-review";

  await prisma.manuscriptReviewTaskChapter.deleteMany({ where: { novelId } });
  await prisma.manuscriptReviewTask.deleteMany({ where: { novelId } });
  await prisma.directorNextEvent.deleteMany({ where: { runId } });
  await prisma.directorNextRunControl.deleteMany({ where: { runId } });
  await prisma.directorNextRun.deleteMany({ where: { id: runId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });

  try {
    await prisma.novel.create({
      data: { id: novelId, title: "启动暂停接线测试书", directorVersion: "v2", directorEpoch: 1 },
    });
    const ch = await prisma.chapter.create({
      data: { id: `${novelId}-c1`, novelId, order: 1, title: "第一章", content: "正文" },
    });
    await prisma.directorNextRun.create({
      data: {
        id: runId,
        novelId,
        driver: "auto",
        planVersion: "v1",
        contractJson: JSON.stringify({ executionEpoch: 1, stepIdsInScope: ["chapter_batch"] }),
      },
    });
    await prisma.directorNextRunControl.create({
      data: {
        runId,
        novelId,
        status: "running",
        version: 2,
        cursorStepId: "chapter_batch",
        leaseOwner: "dead-worker",
        leaseExpiresAt: new Date(Date.now() - 60_000),
        heartbeatAt: new Date(Date.now() - 60_000),
      },
    });
    await prisma.manuscriptReviewTask.create({
      data: {
        id: reviewId,
        novelId,
        kind: "focused_review",
        status: "running",
        sourcePage: "studio",
        manuscriptVersion: "v1",
        planFingerprint: "fp-nb52",
        modelKey: "deepseek::deepseek-chat",
        targetChapterIdsJson: JSON.stringify([ch.id]),
      },
    });

    const script = [
      `const { startServer } = require(${JSON.stringify(path.resolve(__dirname, "../dist/app.js"))});`,
      "(async () => {",
      "  const started = await startServer({ port: 0, host: '127.0.0.1', allowLan: false });",
      "  await started.close();",
      "  process.exit(0);",
      "})().catch((err) => { console.error(err); process.exit(1); });",
    ].join("\n");

    execFileSync(process.execPath, ["-e", script], {
      cwd: path.resolve(__dirname, ".."),
      env: { ...process.env, NODE_ENV: "test", DIRECTOR_NEXT_ENABLED: "true" },
      stdio: "pipe",
      timeout: 30_000,
    });

    const runAfter = await prisma.directorNextRunControl.findUniqueOrThrow({ where: { runId } });
    assert.equal(runAfter.status, "paused");
    assert.equal(runAfter.leaseOwner, null);
    assert.deepEqual(JSON.parse(runAfter.pauseJson), {
      kind: "manual_recovery",
      reason: "server_restarted",
    });

    const reviewAfter = await prisma.manuscriptReviewTask.findUniqueOrThrow({ where: { id: reviewId } });
    assert.equal(reviewAfter.status, "paused");
  } finally {
    await prisma.manuscriptReviewTaskChapter.deleteMany({ where: { novelId } });
    await prisma.manuscriptReviewTask.deleteMany({ where: { novelId } });
    await prisma.directorNextEvent.deleteMany({ where: { runId } });
    await prisma.directorNextRunControl.deleteMany({ where: { runId } });
    await prisma.directorNextRun.deleteMany({ where: { id: runId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
});

test("PR #677 P1 / NB-2: delivery readiness ignores inactive manuscript chapters and populates gap orders", async () => {
  const novelId = "pr677-p1-manuscript-readiness";
  const projectId = `${novelId}-proj`;
  await prisma.manuscriptUnit.deleteMany({ where: { projectId } });
  await prisma.manuscriptProject.deleteMany({ where: { id: projectId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });

  try {
    await prisma.novel.create({
      data: {
        id: novelId,
        title: "归档章节完稿核对书",
        directorVersion: "v2",
        directorEpoch: 0,
        estimatedChapterCount: 2,
      },
    });
    const c1 = await prisma.chapter.create({
      data: {
        id: `${novelId}-c1`,
        novelId,
        order: 1,
        title: "第一章",
        content: "第一章完整正文内容。",
        chapterStatus: "completed",
        generationState: "approved",
      },
    });
    const c2 = await prisma.chapter.create({
      data: {
        id: `${novelId}-c2`,
        novelId,
        order: 2,
        title: "第二章",
        content: "第二章完整正文内容。",
        chapterStatus: "completed",
        generationState: "approved",
      },
    });
    const archived = await prisma.chapter.create({
      data: {
        id: `${novelId}-archived`,
        novelId,
        order: -1,
        title: "已停用合并来源章",
        content: "已停用章节的原始旧正文。",
        chapterStatus: "pending_review",
        generationState: "drafted",
      },
    });
    await prisma.manuscriptProject.create({
      data: { id: projectId, novelId, narrativeForm: "long_novel", status: "active" },
    });
    await prisma.manuscriptUnit.createMany({
      data: [
        { id: `${projectId}-u1`, projectId, chapterId: c1.id, originalTitle: "第一章", displayOrder: 1, status: "active" },
        { id: `${projectId}-u2`, projectId, chapterId: c2.id, originalTitle: "第二章", displayOrder: 2, status: "active" },
        { id: `${projectId}-u-arch`, projectId, chapterId: archived.id, originalTitle: "已停用合并来源章", displayOrder: -1, status: "inactive" },
      ],
    });

    // P1: inactive/archived manuscript unit (negative order, unclosed status) must NOT block readiness
    const cleanReadiness = await readFinalDeliveryReadiness(prisma, novelId);
    assert.equal(cleanReadiness.canStartFinalReview, true, `unexpected blockingErrors: ${JSON.stringify(cleanReadiness.blockingErrors)}`);
    assert.equal(cleanReadiness.blockingErrors.length, 0);

    // NB-2: a real underlying order gap among ACTIVE chapters must emit chapter_order_gap with affectedChapterOrders populated
    await prisma.chapter.update({ where: { id: c2.id }, data: { order: 3 } });
    const gappedReadiness = await readFinalDeliveryReadiness(prisma, novelId);
    assert.equal(gappedReadiness.canStartFinalReview, false);
    const gapErrors = gappedReadiness.blockingErrors.filter((item) => item.code === "chapter_order_gap");
    assert.equal(gapErrors.length, 1);
    assert.deepEqual(gapErrors[0].affectedChapterOrders, [2]);
    assert.deepEqual(gapErrors[0].detailUiMessage, {
      key: "directorNext:deliveryIssues.chapter_order_gap.detail",
      params: { orders: "2", count: 1 },
    });
  } finally {
    await prisma.manuscriptUnit.deleteMany({ where: { projectId } });
    await prisma.manuscriptProject.deleteMany({ where: { id: projectId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
});

test("PR #677 NB-3: async comparative study persists failure details when model invocation fails", async () => {
  const novelId = "pr677-nb3-learning-fail";
  const docId = `${novelId}-doc`;
  const verId = `${novelId}-ver`;
  await prisma.bookLearningSession.deleteMany({ where: { novelId } });
  await prisma.knowledgeDocument.deleteMany({ where: { id: docId } });
  await prisma.knowledgeDocumentVersion.deleteMany({ where: { id: verId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });

  try {
    await prisma.novel.create({ data: { id: novelId, title: "拆书学习失败持久化书" } });
    await prisma.chapter.create({
      data: { id: `${novelId}-c1`, novelId, order: 1, title: "第一章", content: "林舟站在桥头看雨。" },
    });
    await prisma.knowledgeDocument.create({
      data: { id: docId, title: "分章参考文", fileName: "ref.txt", kind: "user_upload", status: "enabled" },
    });
    await prisma.knowledgeDocumentVersion.create({
      data: { id: verId, documentId: docId, versionNumber: 1, content: "第一章 起\n参考正文。", contentHash: "hash-nb3-fail", charCount: 12 },
    });
    await prisma.knowledgeDocument.update({ where: { id: docId }, data: { activeVersionId: verId } });

    promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
      throw new Error("model upstream timeout");
    });

    const started = await runComparativeStudy({
      novelId,
      sourceType: "knowledge_document",
      sourceRefId: docId,
      fromChapterOrder: 1,
      toChapterOrder: 1,
      async: true,
    });
    assert.equal(started.status, "running");

    let failed = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const list = await listLearningSessions(novelId);
      const found = list.find((item) => item.id === started.id);
      if (found && found.status !== "running") {
        failed = found;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    assert.ok(failed, "async comparative study should settle out of running state");
    assert.equal(failed.status, "failed");
    assert.equal(failed.result, null);
    assert.ok(typeof failed.errorMessage === "string" && failed.errorMessage.trim().length > 0, "errorMessage must be persisted and exposed");
    assert.match(failed.errorMessage, /timeout|超时/i);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.bookLearningSession.deleteMany({ where: { novelId } });
    await prisma.knowledgeDocument.deleteMany({ where: { id: docId } });
    await prisma.knowledgeDocumentVersion.deleteMany({ where: { id: verId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
});
