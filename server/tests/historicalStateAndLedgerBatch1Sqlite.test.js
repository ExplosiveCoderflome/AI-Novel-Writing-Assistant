require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { z } = require("zod");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { errorHandler } = require("../dist/middleware/errorHandler.js");
const { registerNovelV1StudioRoutes } = require("../dist/modules/novel/production/http/novelV1StudioRoutes.js");
const {
  buildUnifiedAvoidanceDirective,
  clearDerivedArtifactInvalidation,
  computeProseHash,
  lookupScopedProseEvidence,
  novelContextReader,
  readScopedStoryState,
  analyzeThreeLayerChapterImpact,
} = require("../dist/services/novel/context/index.js");
const { applySecondDraftProposals, undoSecondDraftReceipt } = require("../dist/services/novel/editing/index.js");
const { novelChapterSummaryService } = require("../dist/services/novel/NovelChapterSummaryService.js");
const { characterMindService } = require("../dist/services/novel/characterMind/CharacterMindService.js");
const {
  readConfirmedBookUnderstanding,
  previewBookGoalChangeImpact,
} = require("../dist/services/novel/understanding/index.js");
const { openConflictService } = require("../dist/services/state/OpenConflictService.js");
const { characterDialogueService } = require("../dist/services/novel/characterDialogue/CharacterDialogueService.js");
const { GenerationContextAssembler } = require("../dist/services/novel/runtime/GenerationContextAssembler.js");
const { runIndependentReaderColdRead } = require("../dist/services/novel/reader/IndependentReaderService.js");
const { ChapterEditorWorkspaceService } = require("../dist/services/novel/chapterEditor/ChapterEditorWorkspaceService.js");
const { NovelChapterEditorService } = require("../dist/services/novel/chapterEditor/NovelChapterEditorService.js");
const { prepareChapterPlan } = require("../dist/services/planner/chapter/prepare.js");
const { ragServices } = require("../dist/services/rag/index.js");

async function cleanupNovel(novelId) {
  await prisma.chapterArtifactSyncCheckpoint.deleteMany({ where: { novelId } });
  await prisma.characterDialogueTurn.deleteMany({ where: { session: { novelId } } });
  await prisma.characterDialogueInfluence.deleteMany({ where: { novelId } });
  await prisma.characterDialogueSession.deleteMany({ where: { novelId } });
  await prisma.characterResourceEvent.deleteMany({ where: { novelId } });
  await prisma.characterResourceLedgerItem.deleteMany({ where: { novelId } });
  await prisma.characterRelationStage.deleteMany({ where: { novelId } });
  await prisma.characterRelation.deleteMany({ where: { novelId } });
  await prisma.relationState.deleteMany({ where: { snapshot: { novelId } } });
  await prisma.characterState.deleteMany({ where: { snapshot: { novelId } } });
  await prisma.informationState.deleteMany({ where: { snapshot: { novelId } } });
  await prisma.storyStateSnapshot.deleteMany({ where: { novelId } });
  await prisma.characterForwardAdjustment.deleteMany({ where: { novelId } });
  await prisma.characterMindSnapshot.deleteMany({ where: { novelId } });
  await prisma.characterTimeline.deleteMany({ where: { novelId } });
  await prisma.chapterSummary.deleteMany({ where: { novelId } });
  await prisma.openConflict.deleteMany({ where: { novelId } });
  await prisma.payoffLedgerItem.deleteMany({ where: { novelId } });
  await prisma.timelineHook.deleteMany({ where: { novelId } });
  await prisma.novelFactEntry.deleteMany({ where: { novelId } });
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.storyPlan.deleteMany({ where: { novelId } });
  await prisma.bookContract.deleteMany({ where: { novelId } });
  await prisma.character.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("Batch1 F2: payoffs, openConflicts, and timelineHooks never leak future resolution into earlier chapters", async () => {
  const novelId = "b1-f2-narrative-timeline";
  await cleanupNovel(novelId);

  await prisma.novel.create({ data: { id: novelId, title: "伏笔与冲突时间线测试" } });
  const c1 = await prisma.chapter.create({ data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "埋设旧信。" } });
  const c5 = await prisma.chapter.create({ data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: "回收旧信。" } });
  const c6 = await prisma.chapter.create({ data: { id: `${novelId}-c6`, novelId, order: 6, title: "第6章", content: "新冲突。" } });

  await prisma.payoffLedgerItem.createMany({
    data: [
      {
        novelId,
        ledgerKey: "old-letter",
        title: "旧信伏笔",
        summary: "第1章埋设，第5章回收",
        scopeType: "book",
        currentStatus: "paid_off",
        setupChapterId: c1.id,
        payoffChapterId: c5.id,
      },
      {
        novelId,
        ledgerKey: "missing-payoff-order",
        title: "缺回收章伏笔",
        summary: "已回收但缺回收章序",
        scopeType: "book",
        currentStatus: "paid_off",
        setupChapterId: c1.id,
        payoffChapterId: null,
      },
    ],
  });

  await prisma.openConflict.createMany({
    data: [
      {
        novelId,
        chapterId: c1.id,
        sourceType: "state_diff",
        conflictType: "state",
        conflictKey: "c1-resolved-at-c5",
        title: "第1章起第5章解冲突",
        summary: "早期开放、后期解决",
        status: "resolved",
        lastSeenChapterOrder: 5,
      },
      {
        novelId,
        chapterId: c6.id,
        sourceType: "state_diff",
        conflictType: "state",
        conflictKey: "c6-future",
        title: "第6章未来冲突",
        summary: "尚未发生",
        status: "open",
        lastSeenChapterOrder: 6,
      },
    ],
  });

  await prisma.timelineHook.create({
    data: {
      novelId,
      createdInChapterId: c1.id,
      createdInChapterIndex: 1,
      resolvedInChapterId: c5.id,
      resolvedInChapterIndex: 5,
      title: "旧邮戳钩子",
      description: "第5章才揭晓",
      status: "resolved",
      priority: "high",
    },
  });

  try {
    const atCh1 = await novelContextReader.readNarrativeState({ novelId, asOfChapter: 1 });
    // Payoff ch1->ch5 must NOT be in paidOff at ch1
    assert.equal(atCh1.data.payoffs.paidOff.length, 0);
    assert.ok(atCh1.data.payoffs.surfaced.some((p) => p.ledgerKey === "old-letter"));
    // Paid off without payoffChapterId must NOT leak into paidOff and must mark historicalGap
    const gapPayoff = atCh1.data.payoffs.surfaced.find((p) => p.ledgerKey === "missing-payoff-order");
    assert.ok(gapPayoff);
    assert.equal(gapPayoff.historicalGap, true);
    assert.ok(atCh1.missingReasonUiMessages?.some((m) => m.key === "serviceErrors:historicalPayoffChapterMissing"));

    // Conflict opened ch1 & resolved ch5 must appear open at ch1; ch6 conflict hidden
    assert.equal(atCh1.data.openConflicts.length, 1);
    assert.equal(atCh1.data.openConflicts[0].title, "第1章起第5章解冲突");
    assert.equal(atCh1.data.openConflicts[0].status, "open");
    assert.equal(atCh1.data.openConflicts[0].resolvedAfterCutoff, true);
    assert.equal(atCh1.data.openConflicts[0].resolvedChapterOrder, 5);

    // TimelineHook resolved at ch5 must appear open at ch1
    assert.equal(atCh1.data.timelineHooks.length, 1);
    assert.equal(atCh1.data.timelineHooks[0].status, "open");

    const atCh5 = await novelContextReader.readNarrativeState({ novelId, asOfChapter: 5 });
    assert.ok(atCh5.data.payoffs.paidOff.some((p) => p.ledgerKey === "old-letter"));
    assert.equal(atCh5.data.openConflicts.length, 0);
    assert.equal(atCh5.data.timelineHooks[0].status, "resolved");

    // Verify openConflictService records resolution chapter order
    await openConflictService.syncFromStateDiff({
      novelId,
      chapterId: c1.id,
      chapterOrder: 1,
      trackedConflictKeys: ["sync-test-key"],
      conflicts: [{
        conflictKey: "sync-test-key",
        conflictType: "state",
        title: "同步测试冲突",
        summary: "第1章开启",
        severity: "medium",
        evidence: ["ev1"],
        affectedCharacterIds: [],
        resolutionHint: "check",
      }],
    });
    await openConflictService.syncFromStateDiff({
      novelId,
      chapterId: c5.id,
      chapterOrder: 5,
      trackedConflictKeys: ["sync-test-key"],
      conflicts: [],
    });
    const atCh2 = await novelContextReader.readNarrativeState({ novelId, asOfChapter: 2 });
    assert.ok(atCh2.data.openConflicts.some((c) => c.title === "同步测试冲突" && c.resolvedChapterOrder === 5));
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 F4: readCharacterKnowledge blocks future card mutations, null-source mind snapshots, live relations, and resolves historical renames", async () => {
  const novelId = "b1-f4-char-history";
  await cleanupNovel(novelId);

  await prisma.novel.create({ data: { id: novelId, title: "人物历史视角测试" } });
  const c1 = await prisma.chapter.create({ data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "阿木在老邮局。" } });
  const c5 = await prisma.chapter.create({ data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: "得知旧案。" } });
  await prisma.chapter.create({ data: { id: `${novelId}-c10`, novelId, order: 10, title: "第10章", content: "林舟正式改名。" } });

  const hero = await prisma.character.create({
    data: {
      id: `${novelId}-hero`,
      novelId,
      name: "林舟",
      role: "主角",
      aliasesJson: JSON.stringify(["阿木", "林舟"]),
      currentState: "FUTURE_LIVE_STATE_已得知真相",
      currentGoal: "FUTURE_LIVE_GOAL_复仇",
    },
  });
  const other = await prisma.character.create({
    data: { id: `${novelId}-other`, novelId, name: "周晚", role: "配角" },
  });

  // Unanchored mind snapshot (sourceChapterId: null) containing future secret
  await prisma.characterMindSnapshot.create({
    data: {
      novelId,
      characterId: hero.id,
      sourceChapterId: null,
      sourceType: "manual",
      currentInterpretation: "NULL_SOURCE_FUTURE_SECRET",
      privateIntent: "NULL_SOURCE_PRIVATE_INTENT",
      isCurrent: true,
    },
  });
  // Live CharacterRelation (should NOT leak when no historical relation stage exists <= cutoff)
  await prisma.characterRelation.create({
    data: {
      novelId,
      sourceCharacterId: hero.id,
      targetCharacterId: other.id,
      surfaceRelation: "LIVE_FUTURE_ALLY",
    },
  });
  // In-story rename at ch10: 阿木 -> 林舟
  await prisma.characterForwardAdjustment.create({
    data: {
      novelId,
      characterId: hero.id,
      revision: 1,
      effectiveFromChapterOrder: 10,
      beforeJson: JSON.stringify({ name: "阿木" }),
      afterJson: JSON.stringify({ name: "林舟" }),
    },
  });

  try {
    // No historical snapshots at ch1 -> explicit historicalGap, ZERO live future leakage
    const ch1Gap = await novelContextReader.readCharacterKnowledge({ novelId, characterId: hero.id, asOfChapter: 1 });
    const entry1 = ch1Gap.data.characters[0];
    assert.equal(ch1Gap.completeness, "partial");
    assert.equal(entry1.name, "阿木");
    assert.ok(!entry1.aliases.includes("林舟"), "future canonical name must be stripped from historical aliases");
    assert.equal(entry1.currentState, null);
    assert.equal(entry1.currentGoal, null);
    assert.deepEqual(entry1.mindBeliefs, []);
    assert.deepEqual(entry1.relations, []);
    assert.equal(entry1.historicalGap, true);
    assert.ok(entry1.historicalGapFields?.includes("currentState"));
    assert.ok(entry1.historicalGapFields?.includes("currentGoal"));
    assert.ok(entry1.historicalGapFields?.includes("relations"));
    assert.ok(ch1Gap.missingReasonUiMessages?.some((m) => m.key === "serviceErrors:historicalCharacterStateMissing"));
    assert.ok(!JSON.stringify(entry1).includes("FUTURE_LIVE_"));
    assert.ok(!JSON.stringify(entry1).includes("NULL_SOURCE_"));
    assert.ok(!JSON.stringify(entry1).includes("LIVE_FUTURE_ALLY"));

    // Now add explicit Ch 1 and Ch 5 historical snapshots & relation stages
    await prisma.storyStateSnapshot.create({
      data: {
        novelId,
        sourceChapterId: c1.id,
        summary: "第1章快照",
        characterStates: {
          create: [{ characterId: hero.id, currentGoal: "寻找旧邮戳", summary: "在老邮局平静生活" }],
        },
      },
    });
    await prisma.storyStateSnapshot.create({
      data: {
        novelId,
        sourceChapterId: c5.id,
        summary: "第5章快照",
        characterStates: {
          create: [{ characterId: hero.id, currentGoal: "查明旧案真相", summary: "发现可疑信件" }],
        },
      },
    });
    await prisma.characterRelationStage.createMany({
      data: [
        {
          novelId,
          sourceCharacterId: hero.id,
          targetCharacterId: other.id,
          chapterId: c1.id,
          chapterOrder: 1,
          stageLabel: "陌生邻居",
          stageSummary: "尚未熟悉",
          sourceType: "chapter_extract",
          isCurrent: false,
        },
        {
          novelId,
          sourceCharacterId: hero.id,
          targetCharacterId: other.id,
          chapterId: c5.id,
          chapterOrder: 5,
          stageLabel: "暂且同盟",
          stageSummary: "因旧信暂时合作",
          sourceType: "chapter_extract",
          isCurrent: true,
        },
      ],
    });

    const ch1Snap = await novelContextReader.readCharacterKnowledge({ novelId, characterId: hero.id, asOfChapter: 1 });
    assert.equal(ch1Snap.data.characters[0].name, "阿木");
    assert.equal(ch1Snap.data.characters[0].currentGoal, "寻找旧邮戳");
    assert.equal(ch1Snap.data.characters[0].currentState, "在老邮局平静生活");
    assert.equal(ch1Snap.data.characters[0].relations[0].relationType, "陌生邻居");
    assert.equal(ch1Snap.data.characters[0].historicalGap, false);

    const ch5Snap = await novelContextReader.readCharacterKnowledge({ novelId, characterId: hero.id, asOfChapter: 5 });
    assert.equal(ch5Snap.data.characters[0].name, "阿木");
    assert.equal(ch5Snap.data.characters[0].currentGoal, "查明旧案真相");
    assert.equal(ch5Snap.data.characters[0].relations[0].relationType, "暂且同盟");

    const ch10Snap = await novelContextReader.readCharacterKnowledge({ novelId, characterId: hero.id, asOfChapter: 10 });
    assert.equal(ch10Snap.data.characters[0].name, "林舟");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 F2/F4: resource ledger reconstructs historical state from events and marks historical_gap without events", async () => {
  const novelId = "b1-f4-resource-ledger";
  await cleanupNovel(novelId);

  await prisma.novel.create({ data: { id: novelId, title: "资源台账历史一致性测试" } });
  const c1 = await prisma.chapter.create({ data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "阿木取得青铜钥匙。" } });
  const c5 = await prisma.chapter.create({ data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: "钥匙转交给周晚。" } });

  const hero = await prisma.character.create({ data: { id: `${novelId}-hero`, novelId, name: "林舟", role: "主角" } });
  const other = await prisma.character.create({ data: { id: `${novelId}-other`, novelId, name: "周晚", role: "配角" } });
  await prisma.characterForwardAdjustment.create({
    data: {
      novelId,
      characterId: hero.id,
      revision: 1,
      effectiveFromChapterOrder: 10,
      beforeJson: JSON.stringify({ name: "阿木" }),
      afterJson: JSON.stringify({ name: "林舟" }),
    },
  });

  // Resource 1: has full event history (ch1 acquired by hero -> ch5 transferred to other)
  const keyWithEvents = await prisma.characterResourceLedgerItem.create({
    data: {
      novelId,
      resourceKey: "bronze-key",
      name: "青铜钥匙",
      summary: "已转交给周晚保管",
      resourceType: "physical_item",
      narrativeFunction: "key",
      ownerType: "character",
      holderCharacterId: other.id,
      holderCharacterName: "周晚",
      status: "transferred",
      introducedChapterId: c1.id,
      introducedChapterOrder: 1,
      lastTouchedChapterId: c5.id,
      lastTouchedChapterOrder: 5,
    },
  });
  await prisma.characterResourceEvent.createMany({
    data: [
      {
        novelId,
        resourceId: keyWithEvents.id,
        chapterId: c1.id,
        chapterOrder: 1,
        eventType: "acquired",
        toHolderCharacterId: hero.id,
        summary: "阿木在木匣底部拾得青铜钥匙",
      },
      {
        novelId,
        resourceId: keyWithEvents.id,
        chapterId: c5.id,
        chapterOrder: 5,
        eventType: "transferred",
        fromHolderCharacterId: hero.id,
        toHolderCharacterId: other.id,
        summary: "钥匙交给周晚保管",
      },
    ],
  });

  // Resource 2: mutated at ch5 WITHOUT any event log
  await prisma.characterResourceLedgerItem.create({
    data: {
      novelId,
      resourceKey: "mystery-token",
      name: "无日志令牌",
      summary: "FUTURE_LOST_SUMMARY",
      resourceType: "credential",
      narrativeFunction: "proof",
      ownerType: "character",
      holderCharacterId: other.id,
      holderCharacterName: "周晚",
      status: "lost",
      introducedChapterId: c1.id,
      introducedChapterOrder: 1,
      lastTouchedChapterId: c5.id,
      lastTouchedChapterOrder: 5,
    },
  });

  try {
    const atCh1 = await novelContextReader.readStoryFacts({ novelId, asOfChapter: 1 });
    const key1 = atCh1.data.resources.find((r) => r.name === "青铜钥匙");
    assert.ok(key1);
    assert.equal(key1.historicalStateSource, "reconstructed_from_events");
    assert.equal(key1.status, "available");
    assert.equal(key1.holderName, "阿木", "must resolve historical alias for resource holder");
    assert.equal(key1.historicalGap, false);
    assert.ok(key1.summary.includes("木匣底部拾得"));

    const token1 = atCh1.data.resources.find((r) => r.name === "无日志令牌");
    assert.ok(token1);
    assert.equal(token1.historicalStateSource, "historical_gap");
    assert.equal(token1.status, "historical_unknown");
    assert.equal(token1.holderName, null);
    assert.equal(token1.summary, "");
    assert.equal(token1.historicalGap, true);
    assert.ok(token1.historicalGapUiMessage?.key === "serviceErrors:historicalResourceStateMissing");
    assert.ok(atCh1.missingReasonUiMessages?.some((m) => m.key === "serviceErrors:historicalResourceStateMissing"));

    const atCh5 = await novelContextReader.readStoryFacts({ novelId, asOfChapter: 5 });
    const key5 = atCh5.data.resources.find((r) => r.name === "青铜钥匙");
    assert.equal(key5.status, "transferred");
    assert.equal(key5.holderName, "周晚");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 F2: structured prohibitions work for English and Chinese without Chinese regex", async () => {
  const novelId = "b1-f2-english-prohibitions";
  await cleanupNovel(novelId);

  const world = await prisma.world.create({
    data: {
      name: "Grounded Harbor City",
      worldType: "Realist Mystery",
      structureJson: JSON.stringify({
        rules: { taboo: ["No supernatural powers or magic allowed."] },
        bindingSupport: { forbiddenCombinations: ["No ghost detective twists"] },
      }),
    },
  });
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "Rainy Pier",
      writingLanguage: "en",
      worldId: world.id,
      bookGoalJson: JSON.stringify({
        forbiddenDirections: ["No unexplained psychic visions"],
      }),
    },
  });

  try {
    const [intentRes, worldRes] = await Promise.all([
      novelContextReader.readCreativeIntent({ novelId }),
      novelContextReader.readWorldFacts({ novelId }),
    ]);
    assert.equal("hasSupernaturalProhibition" in worldRes.data, false);
    assert.ok(worldRes.data.forbiddenDirections.includes("No supernatural powers or magic allowed."));
    assert.ok(worldRes.data.forbiddenDirections.includes("No ghost detective twists"));
    assert.ok(worldRes.data.forbiddenDirections.includes("No unexplained psychic visions"));
    assert.ok(worldRes.data.structuredProhibitions?.some((p) => p.source === "world_taboo" && p.text.includes("No supernatural")));
    assert.ok(worldRes.data.structuredProhibitions?.some((p) => p.source === "world_forbidden_combination" && p.text.includes("ghost detective")));

    const directive = buildUnifiedAvoidanceDirective(intentRes.data, worldRes.data);
    assert.ok(directive.includes("No supernatural powers or magic allowed."));
    assert.ok(directive.includes("No unexplained psychic visions"));
    assert.ok(!directive.includes("严禁出现超自然力量、灵异或修仙设定"), "must not inject hardcoded Chinese regex string");
  } finally {
    await cleanupNovel(novelId);
    await prisma.world.delete({ where: { id: world.id } }).catch(() => {});
  }
});

test("Batch1 F4: proseEvidenceLookup finds multiple hits per chapter + semantic expansion, and changeImpact persists invalidation + AI causal review", async (t) => {
  const novelId = "b1-f4-lookup-and-impact";
  await cleanupNovel(novelId);

  await prisma.novel.create({ data: { id: novelId, title: "远期检索与持久化标脏" } });
  const padding = "街灯安静亮着，雨丝落在窗棂上，一切如常。".repeat(25);
  const c5 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c5`,
      novelId,
      order: 5,
      title: "第5章",
      content: `前段：阿木在柜台发现青铜钥匙。${padding}后段：离开邮局前，阿木又把黄铜小匙锁进了铁盒。${padding}末尾：阿木再次核对青铜钥匙的编号。`,
    },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c12`, novelId, order: 12, title: "第12章", content: "林舟对周晚产生动摇，想起第5章旧事。" },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c15`, novelId, order: 15, title: "第15章", content: "路边茶摊里刚好也有人叫周晚，完全无关。" },
  });
  const c20 = await prisma.chapter.create({
    data: { id: `${novelId}-c20`, novelId, order: 20, title: "第20章", content: "完全无关的过渡章。" },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c30`, novelId, order: 30, title: "第30章", content: "最新一章正文。" },
  });

  t.after(() => {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
  });

  try {
    // 1. Multiple hits in same distant chapter + semantic expansion
    promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ label }) => {
      if (String(label ?? "").startsWith("novel.context.prose_query_expand@")) {
        return {
          data: {
            expandedClues: [{ originalQuery: "青铜钥匙", candidates: ["黄铜小匙"] }],
          },
          tokenUsage: null,
          repairUsed: false,
          repairAttempts: 0,
          diagnostics: {},
        };
      }
      if (String(label ?? "").startsWith("novel.context.change_impact_causal@")) {
        return {
          data: {
            assessments: [
              {
                chapterOrder: 12,
                isAffected: true,
                causalReason: "林舟在第12章的信任动摇直接依赖第5章旧事。",
                certainty: "high",
                suggestedAction: "复核林舟在第12章的心理前提",
                relatedCharacters: ["林舟", "周晚"],
              },
              {
                chapterOrder: 15,
                isAffected: false,
                causalReason: "路边同名无关语境。",
                certainty: "high",
                suggestedAction: "无需修改",
                relatedCharacters: [],
              },
            ],
          },
          tokenUsage: null,
          repairUsed: false,
          repairAttempts: 0,
          diagnostics: {},
        };
      }
      throw new Error(`Unexpected prompt label: ${label}`);
    });

    const lookup = await lookupScopedProseEvidence({
      scope: { novelId, asOfChapter: 30, boundary: "before", perspective: "reader" },
      recentFullChapterCount: 1,
      distantSceneQueries: ["青铜钥匙"],
      maxMatchesPerChapter: 4,
      enableSemanticExpansion: true,
    });
    const literalHits = lookup.excerpts.filter((e) => e.chapterOrder === 5 && e.matchSource === "literal");
    const semanticHits = lookup.excerpts.filter((e) => e.chapterOrder === 5 && e.matchSource === "semantic_expansion");
    assert.equal(literalHits.length, 2, "must extract BOTH distinct literal scenes in Ch 5");
    assert.notEqual(literalHits[0].startOffset, literalHits[1].startOffset);
    assert.equal(semanticHits.length, 1, "semantic expansion must locate paraphrased 黄铜小匙");
    assert.ok(lookup.expandedQueries?.includes("黄铜小匙"));

    // 2. Three-layer impact with persisted invalidation + AI causal review
    const report = await analyzeThreeLayerChapterImpact({
      novelId,
      sourceChapterId: c5.id,
      sourceChapterOrder: 5,
      previousContent: "原稿：阿木把钥匙交给周晚。",
      nextContent: "新稿：阿木把钥匙扔进江里。",
      changeKind: "edit",
      affectedCharacterNames: ["周晚"],
      persistInvalidation: true,
      enableSemanticCausalAssessment: true,
    });
    assert.ok((report.persistedInvalidationCount ?? 0) >= 3);
    assert.equal(report.layer3MotivationReview.length, 1);
    assert.equal(report.layer3MotivationReview[0].chapterOrder, 12);
    assert.equal(report.layer3MotivationReview[0].assessmentSource, "ai_causal_review");
    assert.equal(report.layer3MotivationReview[0].authorDecisionRequired, true);

    // Persisted invalidations visible via readScopedStoryState; unrelated ch20 untouched
    const scopedState = await readScopedStoryState({ novelId, asOfChapter: 25, boundary: "after", perspective: "reader" });
    assert.ok(scopedState.staleProjections.some((s) => s.persisted && s.chapterOrder === 5));
    assert.ok(scopedState.staleProjections.some((s) => s.persisted && s.chapterOrder === 12));
    assert.ok(!scopedState.staleProjections.some((s) => s.chapterOrder === 20));
    assert.ok(!scopedState.staleProjections.some((s) => s.chapterOrder === 15), "AI-excluded irrelevant chapter must not be marked stale");

    // Clearing invalidations marks them recomputed
    const cleared = await clearDerivedArtifactInvalidation({ novelId, chapterIds: [c5.id] });
    assert.ok(cleared >= 1);
    const afterClear = await readScopedStoryState({ novelId, asOfChapter: 25, boundary: "after", perspective: "reader" });
    assert.ok(!afterClear.staleProjections.some((s) => s.persisted && s.chapterOrder === 5));
    // Verify ch20 prose untouched
    assert.equal((await prisma.chapter.findUnique({ where: { id: c20.id } })).content, "完全无关的过渡章。");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 D2: goal-change impact preview HTTP + 5-entry father-faked-death epistemic matrix at Ch 10", async (t) => {
  const novelId = "b1-d2-five-entries";
  await cleanupNovel(novelId);

  const origBuildRag = ragServices.hybridRetrievalService.buildContextBlockWithStatus;
  ragServices.hybridRetrievalService.buildContextBlockWithStatus = async () => ({
    text: "",
    status: "empty",
    hitCount: 0,
  });
  t.after(() => {
    ragServices.hybridRetrievalService.buildContextBlockWithStatus = origBuildRag;
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
  });

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "梅雨信箱·五入口隔离测试",
      styleTone: "克制现实",
      bookGoalJson: JSON.stringify({
        coreConflict: "过去与现实和解",
        endingDirection: "母子在老邮局门口释怀",
        forbiddenDirections: ["严禁超自然力量"],
      }),
    },
  });
  const hero = await prisma.character.create({
    data: {
      id: `${novelId}-hero`,
      novelId,
      name: "林舟",
      role: "主角",
      aliasesJson: JSON.stringify(["阿木", "林舟"]),
      currentGoal: "FUTURE_CH50_GOAL_与父亲重逢",
      currentState: "FUTURE_CH50_STATE_得知父亲假死保护家人",
    },
  });
  const mother = await prisma.character.create({
    data: {
      id: `${novelId}-mother`,
      novelId,
      name: "周晚",
      role: "配角",
      currentGoal: "MOTHER_PRIVATE_SECRET_隐瞒父亲仍然活着",
    },
  });
  await prisma.characterForwardAdjustment.create({
    data: {
      novelId,
      characterId: hero.id,
      revision: 1,
      effectiveFromChapterOrder: 20,
      beforeJson: JSON.stringify({
        name: "阿木",
        currentGoal: "查清旧邮票来历",
        currentState: "平静生活",
      }),
      afterJson: JSON.stringify({
        name: "林舟",
        currentGoal: "FUTURE_CH50_GOAL_与父亲重逢",
        currentState: "FUTURE_CH50_STATE_得知父亲假死保护家人",
      }),
    },
  });
  await prisma.characterForwardAdjustment.create({
    data: {
      novelId,
      characterId: mother.id,
      revision: 1,
      effectiveFromChapterOrder: 20,
      beforeJson: JSON.stringify({
        currentGoal: "照顾阿木的日常生活",
        currentState: "表面平静",
      }),
      afterJson: JSON.stringify({
        currentGoal: "MOTHER_PRIVATE_SECRET_隐瞒父亲仍然活着",
        currentState: "准备坦白",
      }),
    },
  });

  const c1 = await prisma.chapter.create({
    data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "阿木一直以为父亲十年前已经去世。" },
  });
  const c9 = await prisma.chapter.create({
    data: { id: `${novelId}-c9`, novelId, order: 9, title: "第9章", content: "阿木在雨夜旧邮局捡到一枚奇怪的旧邮戳，里面写着灵异传闻。" },
  });
  const c10 = await prisma.chapter.create({
    data: { id: `${novelId}-c10`, novelId, order: 10, title: "第10章", content: "阿木决定去旧货街问清楚邮戳的来历。" },
  });
  const c20 = await prisma.chapter.create({
    data: { id: `${novelId}-c20`, novelId, order: 20, title: "第20章", content: "FUTURE_CH20_SPOILER：林舟得知父亲仍然活着。" },
  });

  await prisma.chapterSummary.createMany({
    data: [
      { novelId, chapterId: c1.id, summary: "阿木相信父亲已故。" },
      { novelId, chapterId: c9.id, summary: "阿木发现旧邮戳。" },
      { novelId, chapterId: c20.id, summary: "FUTURE_CH20_SUMMARY：父亲仍然活着。" },
    ],
  });
  await prisma.payoffLedgerItem.create({
    data: {
      novelId,
      ledgerKey: "old-stamp",
      title: "旧邮戳伏笔",
      summary: "待回收",
      scopeType: "book",
      currentStatus: "hinted",
      setupChapterId: c9.id,
    },
  });

  // Historical snapshots at Ch 1 and future Ch 20
  await prisma.storyStateSnapshot.create({
    data: {
      novelId,
      sourceChapterId: c1.id,
      summary: "第1章状态：阿木以为父亲已故。",
      characterStates: {
        create: [{
          characterId: hero.id,
          currentGoal: "查清旧邮票来历",
          summary: "平静生活",
          misbeliefsJson: JSON.stringify(["深信父亲十年前已身亡"]),
        }],
      },
      informationStates: {
        create: [
          { holderType: "character", holderRefId: hero.id, fact: "父亲生死", status: "misbelief", summary: "深信父亲十年前已身亡" },
          // Keep the mother-private token off snapshot summaries so current-chapter writer
          // assembly (author omniscient) is not forced to carry the isolation probe marker.
          // The live-card + forward-adjustment pair above still poisons non-historical reads.
          { holderType: "character", holderRefId: mother.id, fact: "母亲隐情", status: "known", summary: "她知道父亲其实还活着" },
        ],
      },
    },
  });
  await prisma.storyStateSnapshot.create({
    data: {
      novelId,
      sourceChapterId: c20.id,
      summary: "FUTURE_CH20_SNAPSHOT：父亲假死真相揭晓。",
      characterStates: {
        create: [{
          characterId: hero.id,
          currentGoal: "FUTURE_CH20_GOAL",
          summary: "已知晓父亲假死",
          knownFactsJson: JSON.stringify(["FUTURE_CH20_父亲仍然活着"]),
        }],
      },
    },
  });
  await prisma.characterMindSnapshot.createMany({
    data: [
      {
        novelId,
        characterId: hero.id,
        sourceChapterId: c1.id,
        sourceType: "artifact_delta",
        currentInterpretation: "父亲早已不在",
        misbeliefsJson: JSON.stringify(["深信父亲十年前已身亡"]),
        isCurrent: false,
      },
      {
        novelId,
        characterId: hero.id,
        sourceChapterId: c20.id,
        sourceType: "artifact_delta",
        currentInterpretation: "FUTURE_CH20_父亲仍然活着",
        beliefsJson: JSON.stringify(["FUTURE_CH20_父亲仍然活着"]),
        isCurrent: true,
      },
    ],
  });

  // 0. D2 Understanding & Goal-Change Preview HTTP
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelV1StudioRoutes({ router, idParamsSchema: z.object({ id: z.string().trim().min(1) }) });
  app.use("/api/novels", router);
  app.use(errorHandler);
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const undRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/understanding?asOfChapter=10`);
    assert.equal(undRes.status, 200);
    const undData = (await undRes.json()).data;
    assert.equal(undData.asOfChapter, 10);
    assert.equal(undData.currentStoryPosition.latestWrittenChapterOrder, 10);
    assert.ok(Array.isArray(undData.adoptedDomains) && undData.adoptedDomains.length === 3);
    assert.ok(undData.missingReasonUiMessages?.length > 0);

    const previewRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/understanding/goal-change-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nextEndingDirection: "独自远行告别过去",
        nextForbiddenDirections: ["严禁超自然力量", "灵异传闻"],
      }),
    });
    assert.equal(previewRes.status, 200);
    const previewData = (await previewRes.json()).data;
    assert.ok(previewData.changedFields.some((f) => f.field === "endingDirection"));
    assert.ok(previewData.affectedWrittenChapters.some((c) => c.chapterOrder === 9 && c.impactKind === "new_forbidden_violation_candidate"));
    assert.ok(previewData.affectedPayoffs.some((p) => p.title === "旧邮戳伏笔"));
    assert.equal((await prisma.chapter.findUnique({ where: { id: c9.id } })).content.includes("灵异传闻"), true);

    const capturedByEntry = {};
    promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ label, messages }) => {
      const promptId = String(label ?? "").split("@")[0];
      const text = messages.map((m) => String(m.content)).join("\n");
      capturedByEntry[promptId] = (capturedByEntry[promptId] ?? "") + "\n" + text;
      if (promptId === "novel.character.conversation.reply" || promptId === "character.conversation.reply") {
        return { data: { characterReply: "我父亲十年前就不在了。", uncertainty: null }, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} };
      }
      if (promptId === "novel.character.conversation.influence_eval" || promptId === "character.conversation.influence_eval") {
        return { data: { shouldPropose: false, draft: null }, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} };
      }
      if (promptId === "novel.reader.chapter_cold_read") {
        return {
          data: {
            understoodEvents: ["阿木以为父亲去世"],
            openQuestions: ["邮戳从哪来"],
            speculationsAndMisunderstandings: [],
            characterImpressions: [],
            memorableMoments: [],
            emotionalShift: "克制",
            fatigueLevel: 1,
            fatigueReasons: [],
            continueReadingInterest: 80,
            continueReadingReason: "悬念自然",
            observations: [],
            editorStructuralNotes: [],
          },
          tokenUsage: null,
          repairUsed: false,
          repairAttempts: 0,
          diagnostics: {},
        };
      }
      if (promptId === "novel.chapter_editor.user_intent") {
        return {
          data: {
            editGoal: "保持克制",
            toneShift: "不变",
            paceAdjustment: "不变",
            conflictAdjustment: "不变",
            emotionAdjustment: "不变",
            strength: "light",
            mustPreserve: ["阿木认知"],
            mustAvoid: ["剧透"],
            reasoningSummary: "ok",
          },
          tokenUsage: null,
          repairUsed: false,
          repairAttempts: 0,
          diagnostics: {},
        };
      }
      if (promptId === "novel.chapter_editor.rewrite_candidates") {
        return {
          data: {
            candidates: [
              { label: "克制版", summary: "ok", rationale: "ok", content: "阿木决定去旧货街查证。" },
              { label: "留白版", summary: "ok", rationale: "ok", content: "阿木把旧邮戳收进抽屉，决定明天再去旧货街。" },
            ],
          },
          tokenUsage: null,
          repairUsed: false,
          repairAttempts: 0,
          diagnostics: {},
        };
      }
      return { data: {}, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} };
    });

    const forbiddenSecrets = [
      "FUTURE_CH20_",
      "FUTURE_CH50_",
      "MOTHER_PRIVATE_SECRET",
    ];
    const assertClean = (entryName, payload) => {
      for (const secret of forbiddenSecrets) {
        assert.ok(!payload.includes(secret), `${entryName} leaked secret ${secret}`);
      }
    };

    // Entry 1: Character Dialogue with asOfChapter: 10
    const session = await characterDialogueService.startSession(novelId, hero.id);
    await characterDialogueService.sendTurn(novelId, hero.id, session.id, "你父亲还活着吗？", {
      asOfChapter: 10,
      deferInfluenceEvaluation: true,
    });
    const dialoguePrompt = capturedByEntry["character.conversation.reply"] ?? "";
    assert.ok(dialoguePrompt.length > 0, "dialogue prompt must be captured");
    assertClean("dialogue", dialoguePrompt);
    assert.ok(dialoguePrompt.includes("阿木"), "dialogue at ch10 must use historical name 阿木");
    assert.ok(!dialoguePrompt.includes("林舟"), "dialogue at ch10 must not use future name 林舟");

    // Entry 2: Chapter Planning for Ch 10
    const planPrep = await prepareChapterPlan(novelId, c10.id, {}, {
      db: prisma,
      readBookPlan: async () => null,
      listArcPlans: async () => [],
      resolveStyleSummary: async () => "",
      readPayoff: async () => ({ summary: { totalCount: 0, pendingCount: 0, urgentCount: 0, overdueCount: 0, paidOffCount: 0, failedCount: 0, updatedAt: null }, items: [], updatedAt: null }),
      readDynamics: async () => null,
      buildStateContext: async () => ({
        snapshot: {
          characters: [
            {
              characterId: hero.id,
              name: "阿木",
              currentGoal: "查清旧邮票来历",
              currentState: "平静生活",
              forwardAdjustment: { name: "阿木" },
            },
            {
              characterId: mother.id,
              name: "周晚",
              // Historical planner digest must not inherit live future-card secrets.
              currentGoal: "照顾阿木的日常生活",
              currentState: "表面平静",
            },
          ],
          narrative: {
            currentChapterId: c10.id,
            currentChapterOrder: 10,
            currentChapterGoal: "查清旧邮票来历",
            openConflicts: [],
            pendingPayoffs: [],
            urgentPayoffs: [],
            overduePayoffs: [],
            publicKnowledge: [],
            hiddenKnowledge: [],
            suspenseThreads: [],
          },
        },
        chapterStateGoal: null,
        protectedSecrets: [],
        recentTimeline: [],
      }),
    });
    const planText = JSON.stringify(planPrep.request.contextBlocks);
    assertClean("planner", planText);
    assert.ok(!planText.includes("FUTURE_CH20_SUMMARY"), "planner must not include future ch20 chapterSummary");
    assert.ok(planText.includes("阿木"));

    // Entry 3: Prose Writer via GenerationContextAssembler for Ch 10
    const { batchContextCache } = require("../dist/services/novel/runtime/BatchContextCache.js");
    batchContextCache.invalidate(novelId);
    const assembler = new GenerationContextAssembler();
    const writerCtx = await assembler.assemble(novelId, c10.id, {});
    const writerText = JSON.stringify(writerCtx);
    assertClean("writer", writerText);

    // Entry 4: Independent Reader Cold Read up to Ch 10
    await runIndependentReaderColdRead({ novelId, fromChapterOrder: 10, toChapterOrder: 10, persona: "target_reader" });
    const readerPrompt = capturedByEntry["novel.reader.chapter_cold_read"] ?? "";
    assertClean("cold_read", readerPrompt);
    assert.ok(!readerPrompt.includes("旧邮戳"), "single ch10 cold read must not receive behind-the-scenes ledger");

    // Entry 5: Old Chapter Revision (ChapterEditorWorkspaceService + NovelChapterEditorService) on Ch 10
    const wsCtx = await new ChapterEditorWorkspaceService().loadContext(novelId, c10.id);
    const wsText = JSON.stringify(wsCtx.latestStateSnapshot);
    assertClean("old_chapter_revision_snapshot", wsText);
    await new NovelChapterEditorService().previewAiRevision(novelId, c10.id, {
      scope: "chapter",
      source: "preset",
      presetOperation: "polish",
      constraints: { keepFacts: true, keepPov: true, noUnauthorizedSetting: true, preserveCoreInfo: true },
    });
    const editorPrompt = capturedByEntry["novel.chapter_editor.rewrite_candidates"] ?? "";
    assertClean("old_chapter_revision_prompt", editorPrompt);
  } finally {
    server.close();
    await cleanupNovel(novelId);
  }
});

test("Batch1 F4 dual-manuscript: Ch 100 rewrite of Ch 5 preserves historical revisionId isolation and rename timeline", async () => {
  const novelId = "b1-f4-dual-manuscript-rename";
  await cleanupNovel(novelId);

  await prisma.novel.create({ data: { id: novelId, title: "双稿本改名对照书", estimatedChapterCount: 100 } });
  const c5 = await prisma.chapter.create({
    data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: "阿木救下了林母。" },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c20`, novelId, order: 20, title: "第20章", content: "林舟回忆起第5章旧事。" },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c100`, novelId, order: 100, title: "第100章", content: "尾声前夜。" },
  });
  const hero = await prisma.character.create({
    data: { id: `${novelId}-hero`, novelId, name: "林舟", role: "主角", aliasesJson: JSON.stringify(["阿木", "林舟"]) },
  });
  await prisma.characterForwardAdjustment.create({
    data: {
      novelId,
      characterId: hero.id,
      revision: 1,
      effectiveFromChapterOrder: 10,
      beforeJson: JSON.stringify({ name: "阿木" }),
      afterJson: JSON.stringify({ name: "林舟" }),
    },
  });

  const oldSnapshot = await prisma.novelSnapshot.create({
    data: {
      novelId,
      triggerType: "manual",
      label: "before-ch5-rewrite",
      snapshotData: JSON.stringify({
        chapters: [
          { id: c5.id, order: 5, title: "第5章", content: "阿木救下了林母。" },
          { id: `${novelId}-c20`, order: 20, title: "第20章", content: "林舟回忆起第5章旧事。" },
        ],
      }),
    },
  });

  await prisma.chapter.update({
    where: { id: c5.id },
    data: { content: "阿木未能救下林母。" },
  });

  try {
    const revRead = await readScopedStoryState({
      novelId,
      asOfChapter: 20,
      boundary: "after",
      revisionId: oldSnapshot.id,
      perspective: "reader",
    });
    const mainRead = await readScopedStoryState({
      novelId,
      asOfChapter: 20,
      boundary: "after",
      perspective: "reader",
    });

    const revCh5 = revRead.proseChapters.find((ch) => ch.chapterOrder === 5);
    const mainCh5 = mainRead.proseChapters.find((ch) => ch.chapterOrder === 5);
    assert.ok(revCh5 && revCh5.content.includes("阿木救下了林母"));
    assert.ok(!revCh5.content.includes("未能救下"));
    assert.ok(mainCh5 && mainCh5.content.includes("阿木未能救下林母"));

    const charAt5 = await novelContextReader.readCharacterKnowledge({ novelId, characterId: hero.id, asOfChapter: 5 });
    const charAt20 = await novelContextReader.readCharacterKnowledge({ novelId, characterId: hero.id, asOfChapter: 20 });
    assert.equal(charAt5.data.characters[0].name, "阿木");
    assert.equal(charAt20.data.characters[0].name, "林舟");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 regression: unbound-outline novel with empty ledgers reads cleanly without errors", async () => {
  const novelId = "b1-unbound-empty-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "空白无大纲测试书" } });
  try {
    const understanding = await readConfirmedBookUnderstanding(novelId);
    assert.equal(understanding.title, "空白无大纲测试书");
    assert.equal(understanding.currentStoryPosition.latestWrittenChapterOrder, 0);
    assert.ok(understanding.adoptedDomains?.length === 3);
    const preview = await previewBookGoalChangeImpact({ novelId, nextEndingDirection: "开放结局" });
    assert.equal(preview.writtenChapterCount, 0);
    assert.equal(preview.affectedWrittenChapters.length, 0);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 regression: unbound-outline full auto-writing keeps default summary selection when no historical forward adjustments", async () => {
  const novelId = "b1-unbound-outline-summary-default";
  await cleanupNovel(novelId);
  await prisma.novel.create({
    data: { id: novelId, title: "未绑定大纲摘要默认选择书", estimatedChapterCount: 20 },
  });
  const chapters = [];
  for (const order of [1, 2, 3, 4, 5, 6]) {
    chapters.push(await prisma.chapter.create({
      data: {
        id: `${novelId}-c${order}`,
        novelId,
        order,
        title: `第${order}章`,
        content: `第${order}章正文。`,
      },
    }));
  }
  // createdAt-desc default path should prefer these four; chapter-order scoping would prefer 5/4/3/2
  const summaryRows = [
    { chapterId: chapters[5].id, summary: "DEFAULT_SUMMARY_CH6" },
    { chapterId: chapters[0].id, summary: "DEFAULT_SUMMARY_CH1" },
    { chapterId: chapters[4].id, summary: "DEFAULT_SUMMARY_CH5" },
    { chapterId: chapters[1].id, summary: "DEFAULT_SUMMARY_CH2" },
  ];
  for (const row of summaryRows) {
    await prisma.chapterSummary.create({
      data: { novelId, chapterId: row.chapterId, summary: row.summary },
    });
  }
  // Older leftover summaries that scoped lt-order selection would otherwise surface
  await prisma.chapterSummary.create({
    data: { novelId, chapterId: chapters[2].id, summary: "SCOPED_ONLY_CH3", createdAt: new Date("2020-01-01T00:00:00Z") },
  });
  await prisma.chapterSummary.create({
    data: { novelId, chapterId: chapters[3].id, summary: "SCOPED_ONLY_CH4", createdAt: new Date("2020-01-02T00:00:00Z") },
  });

  try {
    const planPrep = await prepareChapterPlan(novelId, chapters[5].id, {}, {
      db: prisma,
      readBookPlan: async () => null,
      listArcPlans: async () => [],
      resolveStyleSummary: async () => "",
      readPayoff: async () => ({
        summary: { totalCount: 0, pendingCount: 0, urgentCount: 0, overdueCount: 0, paidOffCount: 0, failedCount: 0, updatedAt: null },
        items: [],
        updatedAt: null,
      }),
      readDynamics: async () => null,
      buildStateContext: async () => ({
        snapshot: {
          characters: [],
          narrative: {
            currentChapterId: chapters[5].id,
            currentChapterOrder: 6,
            currentChapterGoal: null,
            openConflicts: [],
            pendingPayoffs: [],
            urgentPayoffs: [],
            overduePayoffs: [],
            publicKnowledge: [],
            hiddenKnowledge: [],
            suspenseThreads: [],
          },
        },
        chapterStateGoal: null,
        protectedSecrets: [],
        recentTimeline: [],
      }),
    });
    const recentBlock = planPrep.request.contextBlocks.find((b) => b.id === "recent_summaries");
    assert.ok(recentBlock, "recent_summaries context block must exist");
    const joined = String(recentBlock.content);
    assert.ok(joined.includes("DEFAULT_SUMMARY_CH6"), "default createdAt summary selection must keep ch6");
    assert.ok(joined.includes("DEFAULT_SUMMARY_CH1"), "default createdAt summary selection must keep ch1");
    assert.ok(!joined.includes("SCOPED_ONLY_CH3"), "unbound path must not switch to chapter-order scoping");
    assert.ok(!joined.includes("SCOPED_ONLY_CH4"), "unbound path must not switch to chapter-order scoping");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 regression: goal-change preview compares book-goal forbidden list only", async () => {
  const novelId = "b1-goal-preview-forbidden-domain";
  await cleanupNovel(novelId);
  const world = await prisma.world.create({
    data: {
      name: "禁区口径对照世界",
      worldType: "现实悬疑",
      structureJson: JSON.stringify({
        rules: { taboo: ["世界观禁忌：不得出现超自然力量"] },
      }),
    },
  });
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "禁区口径对照书",
      worldId: world.id,
      estimatedChapterCount: 30,
      bookGoalJson: JSON.stringify({
        endingDirection: "母子释怀",
        forbiddenDirections: ["严禁超自然力量"],
      }),
    },
  });
  await prisma.bookContract.create({
    data: {
      novelId,
      readingPromise: "克制写实",
      coreSellingPoint: "旧案追查",
      protagonistFantasy: "理性翻案",
      chapter3Payoff: "旧单据",
      chapter10Payoff: "离开码头",
      chapter30Payoff: "当庭对质",
      escalationLadder: "线索到对质",
      relationshipMainline: "互信建立",
      absoluteRedLinesJson: JSON.stringify([
        { text: "开篇阶段主角不得离开旧码头片区", scope: { stageId: "stage_1" } },
      ]),
    },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "阿木在旧邮局整理信件。" },
  });

  try {
    const unchanged = await previewBookGoalChangeImpact({
      novelId,
      nextForbiddenDirections: ["严禁超自然力量"],
    });
    assert.equal(
      unchanged.changedFields.some((field) => field.field === "forbiddenDirections"),
      false,
      "world taboos and stage red lines must not be treated as book-goal forbidden changes",
    );
    assert.equal(unchanged.changedFields.length, 0);

    const changed = await previewBookGoalChangeImpact({
      novelId,
      nextForbiddenDirections: ["严禁超自然力量", "灵异传闻"],
    });
    const forbiddenChange = changed.changedFields.find((field) => field.field === "forbiddenDirections");
    assert.ok(forbiddenChange);
    assert.equal(forbiddenChange.before, "严禁超自然力量");
    assert.equal(forbiddenChange.after, "严禁超自然力量；灵异传闻");
  } finally {
    await cleanupNovel(novelId);
    await prisma.world.deleteMany({ where: { id: world.id } });
  }
});

test("Batch1 regression: recent prose window skips trailing empty outline chapters", async () => {
  const novelId = "b1-prose-recent-empty-window";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "空章近期窗口书" } });
  await prisma.chapter.create({
    data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "第1章已写正文。" },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c2`, novelId, order: 2, title: "第2章", content: "第2章已写正文。" },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c3`, novelId, order: 3, title: "第3章", content: "第3章已写正文。" },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c4`, novelId, order: 4, title: "第4章", content: "" },
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: "   " },
  });

  try {
    const lookup = await lookupScopedProseEvidence({
      scope: { novelId, asOfChapter: 5, boundary: "after", perspective: "reader" },
    });
    const recentOrders = lookup.excerpts
      .filter((excerpt) => excerpt.mode === "recent_full")
      .map((excerpt) => excerpt.chapterOrder)
      .sort((a, b) => a - b);
    assert.deepEqual(recentOrders, [2, 3], "default recentFullChapterCount=2 must use the latest written chapters");
    assert.ok(lookup.excerpts.every((excerpt) => excerpt.chapterOrder <= 3));

    await prisma.chapter.updateMany({
      where: { novelId },
      data: { content: "" },
    });
    const emptyLookup = await lookupScopedProseEvidence({
      scope: { novelId, asOfChapter: 5, boundary: "after", perspective: "reader" },
    });
    assert.equal(emptyLookup.excerpts.length, 0);
    assert.notEqual(emptyLookup.completeness, "complete");
    assert.ok(emptyLookup.missingReasons.some((reason) => reason.includes("尚无已保存正文")));
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 regression: second-draft undo and derived recompute clear persisted stale markers", async (t) => {
  const novelId = "b1-stale-lifecycle";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "标脏生命周期书" } });
  const orig = "阿木把钥匙交给周晚，雨还在下。";
  const c5 = await prisma.chapter.create({
    data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: orig, authorProvenance: "ai_generated" },
  });
  const c12 = await prisma.chapter.create({
    data: { id: `${novelId}-c12`, novelId, order: 12, title: "第12章", content: "林舟想起第5章交出的钥匙。" },
  });
  await prisma.chapterSummary.create({
    data: { novelId, chapterId: c5.id, summary: "第5章交出钥匙" },
  });
  await prisma.chapterSummary.create({
    data: { novelId, chapterId: c12.id, summary: "第12章回想起钥匙" },
  });
  const heroine = await prisma.character.create({
    data: { id: `${novelId}-heroine`, novelId, name: "周晚", role: "配角" },
  });
  await prisma.characterMindSnapshot.create({
    data: {
      novelId,
      characterId: heroine.id,
      sourceChapterId: c5.id,
      sourceType: "artifact_delta",
      currentInterpretation: "暂时收下钥匙",
      evidenceJson: JSON.stringify(["阿木把钥匙交给周晚"]),
      isCurrent: true,
    },
  });

  t.after(() => {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
  });

  try {
    const applied = await applySecondDraftProposals({
      novelId,
      proposals: [{
        proposalId: "b1-stale-apply",
        pass: "language",
        priority: "p0",
        chapterId: c5.id,
        chapterOrder: 5,
        chapterTitle: "第5章",
        sourceContentHash: computeProseHash(orig),
        isWholeChapterRewrite: false,
        targetQuote: "阿木把钥匙交给周晚",
        replacementText: "阿木把钥匙留在柜台上",
        quoteVerified: true,
        quoteOccurrencesCount: 1,
        reason: "动作收紧",
        dependsOnChapterOrders: [],
        status: "pending",
      }],
    });
    assert.deepEqual(applied.appliedIds, ["b1-stale-apply"]);
    assert.ok(applied.undoReceipt);
    const afterApply = await readScopedStoryState({
      novelId, asOfChapter: 12, boundary: "after", perspective: "reader",
    });
    assert.ok(afterApply.staleProjections.some((item) => item.persisted && item.chapterOrder === 5));

    const undone = await undoSecondDraftReceipt({ novelId, receipt: applied.undoReceipt });
    assert.deepEqual(undone.restoredProposalIds, ["b1-stale-apply"]);
    const afterUndo = await readScopedStoryState({
      novelId, asOfChapter: 12, boundary: "after", perspective: "reader",
    });
    assert.equal(
      afterUndo.staleProjections.some((item) => item.persisted),
      false,
      "undo must clear persisted stale markers caused by the restored chapter",
    );

    await analyzeThreeLayerChapterImpact({
      novelId,
      sourceChapterId: c5.id,
      sourceChapterOrder: 5,
      previousContent: orig,
      nextContent: "阿木把钥匙留在柜台上，雨还在下。",
      changeKind: "edit",
      persistInvalidation: true,
    });
    const afterReinvalidate = await readScopedStoryState({
      novelId, asOfChapter: 12, boundary: "after", perspective: "reader",
    });
    assert.ok(afterReinvalidate.staleProjections.some((item) => (
      item.persisted && item.kind === "chapter_summary" && item.chapterOrder === 5
    )));
    assert.ok(afterReinvalidate.staleProjections.some((item) => (
      item.persisted && item.kind === "character_mind_snapshot" && item.chapterOrder === 5
    )));

    promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
      data: { summary: "第5章钥匙仍在柜台", concreteFacts: [] },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    }));
    await novelChapterSummaryService.generateChapterSummary(novelId, c5.id);
    await characterMindService.applyChapterMindDeltas({
      novelId,
      chapterId: c5.id,
      expectedChapterContent: orig,
      deltas: [{
        characterName: "周晚",
        currentInterpretation: "钥匙仍在自己手里",
        evidence: ["阿木把钥匙交给周晚"],
        confidence: 0.8,
        beliefs: [],
        misbeliefs: [],
      }],
    });

    const afterRecompute = await readScopedStoryState({
      novelId, asOfChapter: 12, boundary: "after", perspective: "reader",
    });
    assert.equal(
      afterRecompute.staleProjections.some((item) => (
        item.persisted && item.kind === "chapter_summary" && item.chapterOrder === 5
      )),
      false,
      "summary recompute must clear the chapter_summary stale marker",
    );
    assert.equal(
      afterRecompute.staleProjections.some((item) => (
        item.persisted && item.kind === "character_mind_snapshot" && item.chapterOrder === 5
      )),
      false,
      "mind snapshot recompute must clear the character_mind_snapshot stale marker",
    );
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 regression: refreshing chapter 6 mind snapshot leaves chapter 5 stale marker", async () => {
  const novelId = "b1-mind-clear-written-chapter-only";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "角色认知按写入章收口书" } });
  const c5Content = "第5章正文。";
  const c6Content = "第6章正文。";
  const c5 = await prisma.chapter.create({
    data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: c5Content },
  });
  const c6 = await prisma.chapter.create({
    data: { id: `${novelId}-c6`, novelId, order: 6, title: "第6章", content: c6Content },
  });
  const heroine = await prisma.character.create({
    data: { id: `${novelId}-heroine`, novelId, name: "周晚", role: "配角" },
  });
  await prisma.characterMindSnapshot.create({
    data: {
      novelId,
      characterId: heroine.id,
      sourceChapterId: c5.id,
      sourceType: "artifact_delta",
      currentInterpretation: "第5章时的判断",
      evidenceJson: JSON.stringify(["第5章正文"]),
      isCurrent: true,
    },
  });

  try {
    await analyzeThreeLayerChapterImpact({
      novelId,
      sourceChapterId: c5.id,
      sourceChapterOrder: 5,
      previousContent: c5Content,
      nextContent: "第5章改写后的正文。",
      changeKind: "edit",
      persistInvalidation: true,
    });
    const afterInvalidate = await readScopedStoryState({
      novelId, asOfChapter: 6, boundary: "after", perspective: "reader",
    });
    assert.ok(afterInvalidate.staleProjections.some((item) => (
      item.persisted && item.kind === "character_mind_snapshot" && item.chapterOrder === 5
    )));

    await characterMindService.applyChapterMindDeltas({
      novelId,
      chapterId: c6.id,
      expectedChapterContent: c6Content,
      deltas: [{
        characterName: "周晚",
        currentInterpretation: "第6章时的新判断",
        evidence: ["第6章正文"],
        confidence: 0.8,
        beliefs: [],
        misbeliefs: [],
      }],
    });

    const afterChapter6 = await readScopedStoryState({
      novelId, asOfChapter: 6, boundary: "after", perspective: "reader",
    });
    assert.ok(
      afterChapter6.staleProjections.some((item) => (
        item.persisted && item.kind === "character_mind_snapshot" && item.chapterOrder === 5
      )),
      "writing a chapter 6 mind snapshot must not mark chapter 5 character_mind_snapshot as recomputed",
    );
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 regression: goal-change preview counts all affected chapters and marks truncation", async () => {
  const novelId = "b1-goal-preview-truncation";
  await cleanupNovel(novelId);
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "长篇目标预览书",
      bookGoalJson: JSON.stringify({ endingDirection: "旧结局" }),
    },
  });
  for (let order = 1; order <= 12; order += 1) {
    await prisma.chapter.create({
      data: {
        id: `${novelId}-c${order}`,
        novelId,
        order,
        title: `第${order}章`,
        content: `第${order}章已写正文。`,
      },
    });
  }

  try {
    const preview = await previewBookGoalChangeImpact({
      novelId,
      nextEndingDirection: "新结局方向",
    });
    assert.equal(preview.writtenChapterCount, 12);
    assert.equal(preview.affectedWrittenChapterCount, 12);
    assert.equal(preview.affectedWrittenChapters.length, 10);
    assert.equal(preview.affectedWrittenChaptersTruncated, true);
    assert.match(preview.impactSummary, /标记 12 章待复核/);
    assert.match(preview.impactSummary, /列表仅展示前 10 章/);
    assert.equal(preview.impactSummaryUiMessage.key, "serviceErrors:understandingGoalChangeSummaryTruncated");
    assert.equal(preview.impactSummaryUiMessage.params.affectedChapterCount, 12);
    assert.equal(preview.impactSummaryUiMessage.params.sampleCount, 10);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch1 regression: historical dialogue retry and HTTP keep asOfChapter and omit live profile fields", async (t) => {
  const novelId = "b1-historical-dialogue-retry";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "历史对话截止书" } });
  const hero = await prisma.character.create({
    data: {
      id: `${novelId}-hero`,
      novelId,
      name: "林舟",
      role: "主角",
      identityLabel: "FUTURE_IDENTITY_帝国继承人",
      factionLabel: "FUTURE_FACTION_暗廷",
      stanceLabel: "FUTURE_STANCE_决裂",
      personality: "FUTURE_PERSONALITY_冷酷多疑",
    },
  });
  const mother = await prisma.character.create({
    data: { id: `${novelId}-mother`, novelId, name: "未来母亲名", role: "配角" },
  });
  await prisma.characterForwardAdjustment.create({
    data: {
      novelId,
      characterId: hero.id,
      revision: 1,
      effectiveFromChapterOrder: 20,
      beforeJson: JSON.stringify({ name: "阿木" }),
      afterJson: JSON.stringify({ name: "林舟" }),
    },
  });
  await prisma.characterForwardAdjustment.create({
    data: {
      novelId,
      characterId: mother.id,
      revision: 1,
      effectiveFromChapterOrder: 20,
      beforeJson: JSON.stringify({ name: "林母" }),
      afterJson: JSON.stringify({ name: "未来母亲名" }),
    },
  });
  const c5 = await prisma.chapter.create({
    data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: "阿木在旧邮局帮林母整理信件。" },
  });
  await prisma.characterRelationStage.create({
    data: {
      novelId,
      sourceCharacterId: mother.id,
      targetCharacterId: hero.id,
      chapterId: c5.id,
      chapterOrder: 5,
      stageLabel: "母子相依",
      stageSummary: "尚未揭开旧事",
      sourceType: "chapter_extract",
      isCurrent: true,
    },
  });

  const captured = [];
  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ label, messages }) => {
    const promptId = String(label ?? "").split("@")[0];
    const text = messages.map((m) => String(m.content)).join("\n");
    captured.push({ promptId, text });
    if (promptId === "character.conversation.reply") {
      return { data: { characterReply: "我还不知道父亲的事。", uncertainty: null }, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} };
    }
    if (promptId === "character.conversation.influence") {
      return { data: { shouldPropose: false, draft: null }, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} };
    }
    return { data: {}, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} };
  });
  t.after(() => {
    promptRunner.setPromptRunnerStructuredInvokerForTests(null);
  });

  const assertHistoricalPrompt = (text, label) => {
    assert.ok(text.includes("阿木"), `${label} must use historical name`);
    assert.ok(!text.includes("林舟"), `${label} must not leak future name`);
    assert.ok(!text.includes("未来母亲名"), `${label} must not leak future relation name`);
    assert.ok(!text.includes("FUTURE_IDENTITY_帝国继承人"), `${label} must not leak live identity`);
    assert.ok(!text.includes("FUTURE_FACTION_暗廷"), `${label} must not leak live faction`);
    assert.ok(!text.includes("FUTURE_STANCE_决裂"), `${label} must not leak live stance`);
    assert.ok(!text.includes("FUTURE_PERSONALITY_冷酷多疑"), `${label} must not leak live personality`);
    assert.ok(text.includes("缺少历史档案记录"), `${label} must mark missing historical profile`);
  };

  try {
    const session = await characterDialogueService.startSession(novelId, hero.id);
    await characterDialogueService.sendTurn(novelId, hero.id, session.id, "你还记得旧邮局吗？", {
      asOfChapter: 10,
      deferInfluenceEvaluation: true,
    });
    const replyPrompt = captured.find((item) => item.promptId === "character.conversation.reply")?.text ?? "";
    assertHistoricalPrompt(replyPrompt, "sendTurn");
    assert.ok(replyPrompt.includes("林母"), "incoming historical relation must restore the earlier mother name");

    captured.length = 0;
    await characterDialogueService.retryInfluenceEvaluation(novelId, hero.id, session.id, { asOfChapter: 10 });
    const retryPrompt = captured.find((item) => item.promptId === "character.conversation.influence")?.text ?? "";
    assert.ok(retryPrompt.length > 0, "retry must rebuild historical prompt context");
    assertHistoricalPrompt(retryPrompt, "retry");

    const { registerNovelCharacterDialogueRoutes } = require("../dist/modules/novel/characters/http/novelCharacterDialogueRoutes.js");
    const forwarded = [];
    const app = express();
    app.use(express.json());
    const router = express.Router();
    registerNovelCharacterDialogueRoutes({
      router,
      novelService: {
        getActiveCharacterDialogueSession: async () => null,
        startCharacterDialogueSession: async () => ({}),
        sendCharacterDialogueTurn: async (...args) => {
          forwarded.push(args);
          return { ok: true };
        },
        activateCharacterDialogueInfluence: async () => ({}),
        dismissCharacterDialogueInfluence: async () => ({}),
      },
    });
    app.use("/api/novels", router);
    app.use(errorHandler);
    const server = app.listen(0);
    t.after(() => server.close());
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const turnRes = await fetch(`${baseUrl}/api/novels/${novelId}/characters/${hero.id}/dialogue-sessions/${session.id}/turns`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "继续说", asOfChapter: 10 }),
    });
    assert.equal(turnRes.status, 200);
    assert.equal(forwarded.length, 1);
    assert.deepEqual(forwarded[0][4], { asOfChapter: 10 });
  } finally {
    await cleanupNovel(novelId);
  }
});
