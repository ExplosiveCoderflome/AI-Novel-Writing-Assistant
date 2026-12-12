const test = require("node:test");
const assert = require("node:assert/strict");

const {
  evaluateDialogueInfluenceScope,
} = require("../dist/services/novel/characterDialogue/influenceScope.js");
const {
  buildChapterChangeReport,
} = require("../dist/app/director/workspace/chapterChangeReport.js");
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
  const contentHash = buildChapterArtifactContentHash(content);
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
      { contentHash, artifactType: "production_kernel@1:reconcile", status: "succeeded", sourceStage: "reconcile" },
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
      { contentHash, artifactType: "production_kernel@1:reconcile", status: "succeeded", sourceStage: "reconcile" },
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
      { contentHash, artifactType: "production_kernel@1:reconcile", status: "superseded", sourceStage: "reconcile" },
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
