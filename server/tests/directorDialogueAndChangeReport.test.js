const test = require("node:test");
const assert = require("node:assert/strict");
const { hashProductionContent, ARTIFACT_CONSUMERS } = require("../dist/modules/production");

const {
  evaluateDialogueInfluenceScope,
} = require("../dist/services/novel/characterDialogue/influenceScope.js");
const {
  buildChapterChangeReport,
} = require("../dist/app/director/workspace/chapterChangeReport.js");
const {
  buildTimelineSyncContentHash,
  MANUAL_CHAPTER_SYNC_TYPE,
  TIMELINE_FINALIZATION_ARTIFACT_TYPE,
  TIMELINE_MANUAL_SYNC_MODE,
} = require("../dist/services/novel/chapterEditor/synchronization/contracts");
const {
  buildChapterArtifactContentHash,
} = require("../dist/services/novel/runtime/artifactSync/contracts");

test("evaluateDialogueInfluenceScope guides user when character is not scheduled in target window", () => {
  const result = evaluateDialogueInfluenceScope({
    characterId: "char-lin",
    characterName: "林晚",
    targetStartChapterOrder: 37,
    targetEndChapterOrder: 39,
    latestCompletedChapterOrder: 36,
    nextUnwrittenChapterOrder: 37,
    chapterSchedules: [
      { chapterOrder: 37, scheduled: false },
      { chapterOrder: 38, scheduled: false },
      { chapterOrder: 39, scheduled: false },
      { chapterOrder: 40, scheduled: false },
      { chapterOrder: 41, scheduled: true },
    ],
    conflictingInfluences: [],
    draftSummary: "林晚暂时隐瞒怀疑，暗中试探男主",
    behaviorGuidance: "表面如常，借递信试探对方反应",
  });

  assert.equal(result.readiness, "character_not_scheduled");
  assert.deepEqual(result.unscheduledChapters, [37, 38, 39]);
  assert.equal(result.nextScheduledChapterOrder, 41);
  assert.deepEqual(result.suggestedWindow, { start: 41, end: 43 });
  assert.ok(result.bookEditPrompt && result.bookEditPrompt.includes("林晚"));
  assert.match(result.guidanceMessage, /第 41 章/);
});

test("evaluateDialogueInfluenceScope rejects passed chapter window and reports overlapping conflicts", () => {
  const passed = evaluateDialogueInfluenceScope({
    characterId: "char-lin",
    characterName: "林晚",
    targetStartChapterOrder: 34,
    targetEndChapterOrder: 36,
    latestCompletedChapterOrder: 36,
    nextUnwrittenChapterOrder: 37,
    chapterSchedules: [{ chapterOrder: 37, scheduled: true }],
    conflictingInfluences: [],
  });
  assert.equal(passed.readiness, "window_passed");
  assert.deepEqual(passed.suggestedWindow, { start: 37, end: 39 });

  const conflict = evaluateDialogueInfluenceScope({
    characterId: "char-lin",
    characterName: "林晚",
    targetStartChapterOrder: 37,
    targetEndChapterOrder: 39,
    latestCompletedChapterOrder: 36,
    nextUnwrittenChapterOrder: 37,
    chapterSchedules: [
      { chapterOrder: 37, scheduled: true },
      { chapterOrder: 38, scheduled: true },
      { chapterOrder: 39, scheduled: true },
    ],
    conflictingInfluences: [
      { id: "inf-1", summary: "当场质问男主", targetStartChapterOrder: 36, targetEndChapterOrder: 38 },
    ],
  });
  assert.equal(conflict.readiness, "ready");
  assert.equal(conflict.conflictingInfluences.length, 1);
  assert.match(conflict.guidanceMessage, /替换/);
});

test("buildChapterChangeReport projects applied dialogue influences and honestly marks stale manual edits", () => {
  const content = "林晚把茶盏轻轻放回桌面，没有当场拆穿他的谎言，只顺口问起了城东旧宅的钥匙。";
  const now = new Date("2026-12-12T10:00:00.000Z");

  const synced = buildChapterChangeReport({
    novelId: "novel-1",
    chapter: {
      id: "ch-37",
      order: 37,
      title: "试探",
      content,
      humanEditedAt: null,
      updatedAt: now,
    },
    summaryText: "林晚借茶席试探男主，确认对方有所隐瞒。",
    snapshot: {
      summary: "林晚按兵不动。",
      updatedAt: now,
      characterStates: [
        { characterId: "char-lin", characterName: "林晚", summary: "决定暗中查证", emotion: "警觉", currentGoal: "查明真相" },
      ],
      relationStates: [
        { sourceCharacterName: "林晚", targetCharacterName: "顾沉", summary: "表面平静，信任下滑" },
      ],
      foreshadowStates: [],
    },
    checkpoints: [
      ...ARTIFACT_CONSUMERS.map(step => ({ contentHash: hashProductionContent(content), artifactType: "production_kernel@1:" + step, status: "succeeded", sourceStage: "reconcile" })),
    ],
    payoffItems: [
      {
        id: "payoff-1",
        title: "旧宅钥匙",
        summary: "林晚首次追问钥匙去向",
        currentStatus: "setup",
        setupChapterId: "ch-37",
        payoffChapterId: null,
        lastTouchedChapterId: "ch-37",
        evidenceJson: JSON.stringify(["只顺口问起了城东旧宅的钥匙"]),
      },
    ],
    resourceItems: [],
    dialogueInfluences: [
      {
        id: "inf-1",
        characterId: "char-lin",
        characterName: "林晚",
        summary: "暂时隐藏怀疑，用试探确认谎言",
        behaviorGuidance: "不直接揭穿，借旧物套话",
        emotionalGuidance: "克制冷静",
        relationTension: "信任下降",
        status: "applied",
        targetStartChapterOrder: 37,
        targetEndChapterOrder: 39,
        resolvedChapterId: "ch-37",
        resolutionEvidenceJson: JSON.stringify(["没有当场拆穿他的谎言，只顺口问起了城东旧宅的钥匙"]),
      },
    ],
  });

  assert.equal(synced.syncStatus, "complete");
  assert.equal(synced.counts.appliedInfluences, 1);
  assert.equal(synced.counts.newForeshadows, 1);
  assert.equal(synced.highlights.length, 3);
  assert.equal(synced.highlights[0].kind, "dialogue_influence");
  assert.equal(synced.dialogueInfluences[0].appliedInThisChapter, true);
  assert.equal(synced.dialogueInfluences[0].evidenceQuotes.length, 1);

  const staleAfterManualEdit = buildChapterChangeReport({
    novelId: "novel-1",
    chapter: {
      id: "ch-37",
      order: 37,
      title: "试探",
      content: `${content}\n她最终转身离开。`,
      humanEditedAt: new Date("2026-12-12T10:05:00.000Z"),
      updatedAt: new Date("2026-12-12T10:05:00.000Z"),
    },
    summaryText: "旧摘要",
    snapshot: {
      summary: "旧快照",
      updatedAt: now,
      characterStates: [],
      relationStates: [],
      foreshadowStates: [],
    },
    checkpoints: [
      ...ARTIFACT_CONSUMERS.map(step => ({ contentHash: hashProductionContent(content), artifactType: "production_kernel@1:" + step, status: "succeeded", sourceStage: "reconcile" })),
    ],
    payoffItems: [],
    resourceItems: [],
    dialogueInfluences: [
      {
        id: "inf-1",
        characterId: "char-lin",
        characterName: "林晚",
        summary: "暂时隐藏怀疑，用试探确认谎言",
        behaviorGuidance: "不直接揭穿",
        emotionalGuidance: null,
        relationTension: null,
        status: "applied",
        targetStartChapterOrder: 37,
        targetEndChapterOrder: 39,
        resolvedChapterId: "ch-37",
        resolutionEvidenceJson: JSON.stringify(["旧证据不应在未重新同步时冒充生效"]),
      },
    ],
  });

  assert.equal(staleAfterManualEdit.syncStatus, "partial");
  assert.equal(staleAfterManualEdit.dialogueInfluences[0].appliedInThisChapter, false);
  assert.deepEqual(staleAfterManualEdit.dialogueInfluences[0].evidenceQuotes, []);
});

test("kernel sync checks exact prose and separates extraction, writes and timeline failures", () => {
  const content = "  旧巷里，\n灯还亮着。";
  const row = (step, status = "succeeded", prose = content) => ({
    contentHash: hashProductionContent(prose), artifactType: "production_kernel@1:" + step, status, sourceStage: "reconcile",
  });
  const report = (...checkpoints) => buildChapterChangeReport({
    novelId: "novel-1", chapter: { id: "ch", order: 1, title: "旧巷", content, updatedAt: new Date() },
    summaryText: null, snapshot: null, checkpoints, payoffItems: [], resourceItems: [], dialogueInfluences: [],
  });
  const writes = ARTIFACT_CONSUMERS.map(step => row(step));
  assert.equal(report(row("summary_facts")).syncStatus, "partial");
  assert.equal(report(...writes.slice(1), row("summary_facts", "succeeded", "旧稿")).syncStatus, "partial");
  assert.equal(report(...writes, row("payoff_full_reconcile")).syncStatus, "partial");
  assert.equal(report(...writes, row("payoff_full_reconcile"), row("payoff_full_commit")).syncStatus, "complete");
  const missingTimeline = report(...writes, row("timeline_extraction"));
  assert.equal(missingTimeline.syncStatus, "partial");
  assert.deepEqual(missingTimeline.retrySync.retryableSteps, ["timeline_sync"]);
  assert.equal(report(...writes, row("timeline_extraction"), row("timeline_boundary")).syncStatus, "complete");
  const synced = report(...writes, row("timeline_boundary"), row("prepare:model:ignored", "running"));
  assert.equal(synced.syncStatus, "complete");
  assert.equal(synced.evidenceFreshness.syncedContentHash, buildChapterArtifactContentHash(content));
  assert.equal(report(row("extraction"), row("payoff_full_reconcile")).syncStatus, "partial");
  assert.equal(report(row("summary_facts", "succeeded", content.trim())).syncStatus, "partial");
  assert.equal(report(row("state_snapshot", "running")).syncStatus, "syncing");
  for (const step of [...ARTIFACT_CONSUMERS, "payoff_full_commit"]) {
    const failure = report(row(step, "failed"));
    assert.deepEqual(failure.retrySync.retryableSteps, ["artifact_sync"]);
    assert.equal(failure.syncSteps.find(s => s.key === "artifact_sync").status, "failed");
  }
  assert.equal(report(...writes, row("timeline_extraction", "running")).syncStatus, "syncing");
  assert.deepEqual(report(...writes, row("timeline_extraction"), row("timeline_boundary", "failed")).retrySync.retryableSteps, ["timeline_sync"]);
});

test("buildChapterChangeReport handles pending/superseded checkpoints and cross-chapter setup foreshadows", () => {
  const now = new Date("2026-12-12T10:00:00.000Z");
  const content = "林晚推开档案室的门，翻开了上一章留下的旧账册。";
  const contentHash = buildChapterArtifactContentHash(content);

  const pendingReport = buildChapterChangeReport({
    novelId: "novel-1",
    chapter: { id: "ch-38", order: 38, title: "旧账", content, humanEditedAt: null, updatedAt: now },
    summaryText: "翻查旧账",
    snapshot: null,
    checkpoints: [
      { contentHash, artifactType: "manual_chapter_sync@1", status: "pending", sourceStage: "manual_sync" },
    ],
    payoffItems: [],
    resourceItems: [],
    dialogueInfluences: [],
  });
  assert.equal(pendingReport.syncStatus, "syncing");

  const supersededReport = buildChapterChangeReport({
    novelId: "novel-1",
    chapter: { id: "ch-38", order: 38, title: "旧账", content, humanEditedAt: null, updatedAt: now },
    summaryText: "翻查旧账",
    snapshot: null,
    checkpoints: [
      { contentHash: hashProductionContent(content), artifactType: "production_kernel@1:state_snapshot", status: "superseded", sourceStage: "reconcile" },
    ],
    payoffItems: [
      {
        id: "payoff-earlier",
        title: "城东旧宅钥匙",
        summary: "第 12 章埋下，本章再次触及",
        currentStatus: "setup",
        setupChapterId: "ch-12",
        payoffChapterId: null,
        lastTouchedChapterId: "ch-38",
        evidenceJson: JSON.stringify(["翻开了上一章留下的旧账册"]),
      },
    ],
    resourceItems: [],
    dialogueInfluences: [
      {
        id: "inf-2",
        characterId: "char-lin",
        characterName: "林晚",
        summary: "暗中查证账册",
        behaviorGuidance: "不声张，私下翻查",
        emotionalGuidance: null,
        relationTension: null,
        status: "applied",
        targetStartChapterOrder: 38,
        targetEndChapterOrder: 40,
        resolvedChapterId: "ch-38",
        resolutionEvidenceJson: JSON.stringify(["翻开了上一章留下的旧账册"]),
      },
    ],
  });

  assert.equal(supersededReport.syncStatus, "partial");
  assert.equal(supersededReport.dialogueInfluences[0].appliedInThisChapter, false);
  assert.deepEqual(supersededReport.dialogueInfluences[0].evidenceQuotes, []);
  assert.equal(supersededReport.foreshadowChanges.length, 1);
  assert.equal(supersededReport.foreshadowChanges[0].kind, "updated");
  assert.equal(supersededReport.counts.newForeshadows, 0);
});

test("buildChapterChangeReport ignores non-sync pipeline checkpoints and accurately reports active sync & pending character confirmation", () => {
  const now = new Date("2026-12-20T10:49:40.000Z");
  const content = "那袋面压在肩上，勒得锁骨生疼。何雨柱把面袋顺着案板腿滑下去。";
  const contentHash = buildChapterArtifactContentHash(content);

  const nonSyncCheckpoints = [
    { contentHash: "6c1ca724335ea92d", artifactType: "chapter_page_contract", syncMode: "planning", status: "succeeded", sourceStage: null, updatedAt: now },
    { contentHash: "59a52e284911988f", artifactType: "chapter_execution_continuity:v1", syncMode: "planning", status: "succeeded", sourceStage: null, updatedAt: now },
    { contentHash: "e3b0c44298fc1c14", artifactType: "chapter_pipeline_draft_cache:v1", syncMode: "director_v2:run-1", status: "succeeded", sourceStage: "chapter_draft_cache", updatedAt: now },
    { contentHash: "0d3ce80f423c66ab", artifactType: "quality_gate_acceptance", syncMode: "request_v2_abc", status: "succeeded", sourceStage: "acceptance", updatedAt: now },
    { contentHash: "c068ede96fd64cc2", artifactType: "chapter_pipeline_acceptance_cache:v1", syncMode: "director_v2:run-1", status: "succeeded", sourceStage: "chapter_acceptance_cache", updatedAt: now },
    { contentHash, artifactType: "chapter_pipeline_finalization:v1", syncMode: "director_v2:run-1", status: "succeeded", sourceStage: "chapter_finalization", updatedAt: now },
    { contentHash: "chapter", artifactType: "manual_chapter_sync_lease:v1", syncMode: "manual", status: "idle", sourceStage: null, updatedAt: now },
  ];

  // Case 1: Active auto-director run has just saved draft/repaired prose and not started artifact sync yet.
  const activeRunReport = buildChapterChangeReport({
    novelId: "novel-1",
    chapter: { id: "ch-5", order: 5, title: "后厨报到", content, humanEditedAt: null, updatedAt: now },
    summaryText: null,
    snapshot: null,
    checkpoints: nonSyncCheckpoints,
    activeDirectorRunId: "run-1",
    isDirectorRunActive: true,
    payoffItems: [],
    resourceItems: [],
    dialogueInfluences: [],
  });

  const activeArtifactStep = activeRunReport.syncSteps.find((s) => s.key === "artifact_sync");
  assert.equal(activeRunReport.syncStatus, "syncing");
  assert.equal(activeRunReport.evidenceFreshness.status, "syncing");
  assert.equal(activeArtifactStep.status, "syncing");
  assert.equal(activeArtifactStep.retryable, false);
  assert.equal(activeRunReport.retrySync.canRetry, false);
  assert.doesNotMatch(activeArtifactStep.reason ?? "", /手动更新|已过期/);
  assert.doesNotMatch(activeRunReport.evidenceFreshness.reason ?? "", /不一致|已失效/);

  // Case 2: No active director run and never synced yet -> must NOT falsely claim manual edit or stale old version.
  const neverSyncedIdleReport = buildChapterChangeReport({
    novelId: "novel-1",
    chapter: { id: "ch-5", order: 5, title: "后厨报到", content, humanEditedAt: null, updatedAt: now },
    summaryText: null,
    snapshot: null,
    checkpoints: nonSyncCheckpoints,
    activeDirectorRunId: "run-1",
    isDirectorRunActive: false,
    payoffItems: [],
    resourceItems: [],
    dialogueInfluences: [],
  });

  const idleArtifactStep = neverSyncedIdleReport.syncSteps.find((s) => s.key === "artifact_sync");
  assert.equal(neverSyncedIdleReport.syncStatus, "partial");
  assert.equal(idleArtifactStep.status, "stale");
  assert.equal(idleArtifactStep.retryable, true);
  assert.doesNotMatch(idleArtifactStep.reason ?? "", /手动更新|旧版/);
  assert.doesNotMatch(neverSyncedIdleReport.evidenceFreshness.reason ?? "", /不一致|旧版/);
  assert.doesNotMatch(neverSyncedIdleReport.nextChapterBasis.predictedItems[0].detail, /正文已修改/);

  // Case 3: Paused waiting for author to confirm newly discovered characters in assisted mode.
  const pendingReviewReport = buildChapterChangeReport({
    novelId: "novel-1",
    chapter: { id: "ch-5", order: 5, title: "后厨报到", content, humanEditedAt: null, updatedAt: now },
    summaryText: null,
    snapshot: null,
    checkpoints: [
      ...nonSyncCheckpoints,
      { contentHash, artifactType: "artifact_delta_extraction:v1", syncMode: "adaptive", status: "succeeded", sourceStage: "chapter_execution", updatedAt: now },
      {
        contentHash,
        artifactType: "director_v2_character_candidates:run-1",
        syncMode: "identity",
        status: "succeeded",
        sourceStage: "0",
        metadataJson: JSON.stringify({
          schemaVersion: 1,
          id: "rev-ch5",
          blocking: true,
          items: [
            { id: "cand-1", name: "小赵", status: "pending" },
            { id: "cand-2", name: "老孙头", status: "pending" },
            { id: "cand-3", name: "老周", status: "pending" },
          ],
        }),
        updatedAt: now,
      },
      {
        contentHash,
        artifactType: "artifact_delta_recoverable:v1",
        syncMode: "adaptive",
        status: "failed",
        sourceStage: "chapter_execution",
        metadataJson: JSON.stringify({ reason: "本章正文已保存，请确认本章人物后继续；可选择新增、关联已有角色或忽略。" }),
        updatedAt: now,
      },
    ],
    activeDirectorRunId: "run-1",
    isDirectorRunActive: false,
    payoffItems: [],
    resourceItems: [],
    dialogueInfluences: [],
  });

  const pendingArtifactStep = pendingReviewReport.syncSteps.find((s) => s.key === "artifact_sync");
  assert.equal(pendingReviewReport.syncStatus, "partial");
  assert.match(pendingReviewReport.syncStatusMessage, /右侧导演台.*小赵、老孙头、老周/);
  assert.equal(pendingArtifactStep.status, "stale");
  assert.equal(pendingArtifactStep.retryable, false);
  assert.match(pendingArtifactStep.reason ?? "", /小赵、老孙头、老周/);
  assert.equal(pendingReviewReport.retrySync.canRetry, false);
  assert.match(pendingReviewReport.evidenceFreshness.reason ?? "", /右侧导演台确认/);
  assert.match(pendingReviewReport.nextChapterBasis.predictedItems[0].title, /待确认人物/);
});

test("timeline sync reports expired lease and missing side-effect jobs as failed and retryable", () => {
  const content = "林晚合上账册，决定连夜核对城东旧宅的钥匙去向。";
  const now = new Date("2026-12-26T01:00:00.000Z");
  const proseHash = buildChapterArtifactContentHash(content);
  const timelineHash = buildTimelineSyncContentHash(content);
  const baseInput = {
    novelId: "novel-1",
    chapter: {
      id: "ch-41",
      order: 41,
      title: "核对",
      content,
      humanEditedAt: now,
      updatedAt: now,
    },
    summaryText: null,
    snapshot: null,
    checkpoints: [
      {
        contentHash: proseHash,
        artifactType: MANUAL_CHAPTER_SYNC_TYPE,
        syncMode: "manual",
        status: "succeeded",
        sourceStage: "chapter_save",
        updatedAt: now,
      },
      {
        contentHash: timelineHash,
        artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE,
        syncMode: TIMELINE_MANUAL_SYNC_MODE,
        status: "pending",
        sourceStage: "chapter_save",
        metadataJson: JSON.stringify({ jobKey: "chapter.timelineFinalization:ch-41:rev-1" }),
        updatedAt: now,
      },
    ],
    payoffItems: [],
    resourceItems: [],
    dialogueInfluences: [],
  };

  const expired = buildChapterChangeReport({
    ...baseInput,
    timelineSyncJob: {
      status: "running",
      lastError: null,
      leaseExpiresAt: new Date(now.getTime() - 5_000),
      updatedAt: now,
    },
  });
  const expiredStep = expired.syncSteps.find((s) => s.key === "timeline_sync");
  assert.equal(expiredStep.status, "failed");
  assert.equal(expiredStep.retryable, true);
  assert.match(expiredStep.reason ?? "", /已中断/);
  assert.ok(expired.retrySync.retryableSteps.includes("timeline_sync"));

  const missing = buildChapterChangeReport({
    ...baseInput,
    timelineSyncJob: null,
    timelineSyncJobMissing: true,
  });
  const missingStep = missing.syncSteps.find((s) => s.key === "timeline_sync");
  assert.equal(missingStep.status, "failed");
  assert.equal(missingStep.retryable, true);
  assert.match(missingStep.reason ?? "", /已中断/);
  assert.ok(missing.retrySync.retryableSteps.includes("timeline_sync"));
});

test("buildChapterChangeReport invocation sourceRoute uses the registered chapter workspace path", () => {
  const now = new Date("2026-12-12T10:00:00.000Z");
  const report = buildChapterChangeReport({
    novelId: "novel-1",
    chapter: { id: "ch-5", order: 5, title: "后厨报到", content: "正文", humanEditedAt: null, updatedAt: now },
    summaryText: null,
    snapshot: null,
    checkpoints: [],
    payoffItems: [],
    resourceItems: [],
    dialogueInfluences: [],
    nextChapter: {
      id: "ch-6",
      order: 6,
      title: "夜班",
      hasProse: true,
      taskSheet: null,
      updatedAt: now,
    },
    nextChapterInvocationReceipts: [{
      invocationId: "inv-1",
      chainId: "chain-1",
      parentInvocationId: null,
      attemptNumber: 1,
      chapterId: "ch-6",
      promptId: "novel.chapter.writer",
      promptVersion: "v12",
      stage: "writer_draft",
      recordedAt: now.toISOString(),
      includedMaterials: [],
      omittedMaterials: [],
      triggerReason: "chapter_initial_draft",
      provider: "p1",
      model: "m1",
      fallbackUsed: false,
      status: "completed",
      contextFingerprint: "fp",
      inputFingerprint: "ifp",
      renderedPromptChars: 10,
      errorSummary: null,
    }],
  });
  assert.equal(
    report.nextChapterBasis.actualDelivery.invocationAttempts[0].sourceRoute,
    "/novels/novel-1/chapters/ch-6",
  );
  assert.doesNotMatch(
    report.nextChapterBasis.actualDelivery.invocationAttempts[0].sourceRoute,
    /\/workspace/,
  );
  const routerSource = require("node:fs").readFileSync(
    require("node:path").resolve(__dirname, "../../client/src/router/index.tsx"),
    "utf8",
  );
  assert.match(routerSource, /path:\s*"novels\/:id\/chapters\/:chapterId"/);
  assert.match(
    report.nextChapterBasis.actualDelivery.invocationAttempts[0].sourceRoute,
    /^\/novels\/[^/]+\/chapters\/[^/]+$/,
  );
});
