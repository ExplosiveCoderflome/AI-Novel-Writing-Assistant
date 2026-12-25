require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { z } = require("zod");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { registerNovelV1StudioRoutes } = require("../dist/modules/novel/production/http/novelV1StudioRoutes.js");
const { errorHandler } = require("../dist/middleware/errorHandler.js");
const {
  GenerationContextAssembler,
} = require("../dist/services/novel/runtime/GenerationContextAssembler.js");
const {
  resolveCharacterEpistemicBoundariesForWriter,
} = require("../dist/services/novel/runtime/context/chapterV1ContextEnrichment.js");
const {
  batchContextCache,
} = require("../dist/services/novel/runtime/BatchContextCache.js");
const {
  confirmAuthorPreference,
  revokeAuthorPreference,
} = require("../dist/services/novel/personalization/index.js");
const {
  recordChapterContextDeliveryReceipt,
  readChapterContextDeliveryReceipt,
  readChapterInvocationReceipts,
} = require("../dist/services/novel/runtime/chapterContextDeliveryReceipt.js");
const {
  buildChapterReviewContextBlocks,
  buildChapterWriterContextBlocks,
  getAllContextBlocks,
} = require("../dist/prompting/prompts/novel/chapterLayeredContext.js");
const {
  selectContextBlocks,
} = require("../dist/prompting/core/contextSelection.js");
const {
  chapterWriterPrompt,
} = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
const { ragServices } = require("../dist/services/rag/index.js");

async function cleanupNovel(novelId) {
  await prisma.directorNextArtifact.deleteMany({ where: { novelId } });
  await prisma.payoffLedgerItem.deleteMany({ where: { novelId } });
  await prisma.storyStateSnapshot.deleteMany({ where: { novelId } });
  await prisma.characterForwardAdjustment.deleteMany({ where: { novelId } });
  await prisma.characterMindSnapshot.deleteMany({ where: { novelId } });
  await prisma.characterTimeline.deleteMany({ where: { novelId } });
  await prisma.chapterSummary.deleteMany({ where: { novelId } });
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.storyPlan.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.character.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
  batchContextCache.invalidateNovel?.(novelId);
}

test("P0-1: Ch 30 & Ch 80 writer prompt and delivery receipts include D3 preferences, F4 distant prose evidence, and D2 epistemic boundaries without spoilers or secret leaks", async (t) => {
  const novelId = "p0-1-ch30-ch80-novel";
  await cleanupNovel(novelId);

  const origBuildRag = ragServices.hybridRetrievalService.buildContextBlockWithStatus;
  ragServices.hybridRetrievalService.buildContextBlockWithStatus = async () => ({
    text: "",
    status: "empty",
    hitCount: 0,
  });
  t.after(() => {
    ragServices.hybridRetrievalService.buildContextBlockWithStatus = origBuildRag;
  });

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "长篇接线测试书",
      estimatedChapterCount: 100,
    },
  });

  const hero = await prisma.character.create({
    data: {
      id: `${novelId}-hero`,
      novelId,
      name: "林舟",
      role: "主角",
      aliasesJson: JSON.stringify(["阿木"]),
      currentGoal: "查清旧邮票来历",
    },
  });
  const mother = await prisma.character.create({
    data: {
      id: `${novelId}-mother`,
      novelId,
      name: "周晚",
      role: "配角",
      currentGoal: "守住旧船厂秘密",
    },
  });

  const ch7Content = "雨夜停电时，阿木从木匣底层摸出一枚缺角的青铜钥匙，钥匙柄内侧刻着‘旧船厂丙字七号’，纸条背面留着一句警告。";
  const ch29Content = "林舟坐在车站候车厅，把湿透的信封塞回风衣内袋，决定天亮后去旧货街查证。";
  const ch79Content = "夜雾笼罩江边仓库，林舟核对完账册，手指停在最后一个陌生印记上。";
  const ch35Spoiler = "FUTURE_SPOILER_CH35：真相终于揭开，父亲其实隐居在邻城北岸。";
  const ch85Spoiler = "FUTURE_SPOILER_CH85：幕后黑手就是商会会长陆沉舟本人。";

  await prisma.chapter.createMany({
    data: [
      { id: `${novelId}-c1`, novelId, order: 1, title: "旧事起端", content: "阿木在雨夜听见母亲说父亲十年前已不在人世。" },
      { id: `${novelId}-c7`, novelId, order: 7, title: "旧匣微光", content: ch7Content },
      { id: `${novelId}-c29`, novelId, order: 29, title: "车站雨夜", content: ch29Content },
      {
        id: `${novelId}-c30`,
        novelId,
        order: 30,
        title: "丙字七号",
        content: "",
        expectation: "回调第7章的「青铜钥匙」并推进查证",
        mustAvoid: "禁止提前泄露第35章真相",
      },
      { id: `${novelId}-c35`, novelId, order: 35, title: "未来揭晓", content: ch35Spoiler },
      { id: `${novelId}-c50`, novelId, order: 50, title: "疑窦丛生", content: "林舟在旧账本里发现一笔汇往邻城旧船厂的款项。" },
      { id: `${novelId}-c79`, novelId, order: 79, title: "江雾账册", content: ch79Content },
      {
        id: `${novelId}-c80`,
        novelId,
        order: 80,
        title: "旧钥匙归位",
        content: "",
        expectation: "再次核对「青铜钥匙」上的刻字与来源",
      },
      { id: `${novelId}-c85`, novelId, order: 85, title: "终局剧透", content: ch85Spoiler },
    ],
  });

  // Confirm active preference + revoked preference
  await confirmAuthorPreference({
    novelId,
    dimension: "emotion",
    title: "克制动作表达",
    ruleStatement: "情绪波动优先用具体动作展现，少写直白心理总结。",
    scope: "book",
  });
  const revokedRule = await confirmAuthorPreference({
    novelId,
    dimension: "language",
    title: "已撤销偏好",
    ruleStatement: "REVOKED_PREF_MUST_NOT_APPEAR",
    scope: "book",
  });
  await revokeAuthorPreference(revokedRule.id, { novelId });

  // Payoff ledger item referencing 青铜钥匙
  await prisma.payoffLedgerItem.create({
    data: {
      id: `${novelId}-payoff-key`,
      novelId,
      ledgerKey: "bronze-key",
      title: "青铜钥匙",
      summary: "第7章木匣底层的缺角青铜钥匙",
      scopeType: "book",
      currentStatus: "hinted",
      setupChapterId: `${novelId}-c7`,
    },
  });

  // Real production D2 sources (zero handcrafted CreativeDecision epistemic fixtures):
  // 1) StoryStateSnapshot -> InformationState & CharacterState
  await prisma.storyStateSnapshot.create({
    data: {
      id: `${novelId}-snap-c1`,
      novelId,
      sourceChapterId: `${novelId}-c1`,
      summary: "第1章状态快照",
      characterStates: {
        create: [
          {
            characterId: hero.id,
            knownFactsJson: JSON.stringify([]),
            misbeliefsJson: JSON.stringify(["深信父亲十年前已不在人世"]),
          },
        ],
      },
      informationStates: {
        create: [
          {
            holderType: "character",
            holderRefId: hero.id,
            fact: "父亲下落",
            status: "misbelief",
            summary: "深信父亲十年前已不在人世",
          },
          {
            holderType: "character",
            holderRefId: mother.id,
            fact: "母亲隐情",
            status: "known",
            summary: "MOTHER_PRIVATE_SECRET_KNOWS_FATHER_ALIVE",
          },
        ],
      },
    },
  });
  await prisma.storyStateSnapshot.create({
    data: {
      id: `${novelId}-snap-c7`,
      novelId,
      sourceChapterId: `${novelId}-c7`,
      summary: "第7章状态快照",
      informationStates: {
        create: [
          {
            holderType: "reader",
            holderRefId: null,
            fact: "旧匣青铜钥匙",
            status: "suspects",
            summary: "读者在第7章见过缺角青铜钥匙，怀疑旧船厂另有隐情",
          },
        ],
      },
    },
  });
  await prisma.storyStateSnapshot.create({
    data: {
      id: `${novelId}-snap-c50`,
      novelId,
      sourceChapterId: `${novelId}-c50`,
      summary: "第50章状态快照",
      informationStates: {
        create: [
          {
            holderType: "character",
            holderRefId: hero.id,
            fact: "父亲下落",
            status: "suspects",
            summary: "开始怀疑父亲仍活着，但尚不知母亲早已知情",
          },
        ],
      },
    },
  });
  await prisma.storyStateSnapshot.create({
    data: {
      id: `${novelId}-snap-c85`,
      novelId,
      sourceChapterId: `${novelId}-c85`,
      summary: "第85章状态快照",
      informationStates: {
        create: [
          {
            holderType: "character",
            holderRefId: hero.id,
            fact: "父亲下落",
            status: "known",
            summary: "FUTURE_CH85_HERO_FULL_TRUTH",
          },
        ],
      },
    },
  });

  // 2) Historical CharacterMindSnapshot (only latest Ch 85 is isCurrent: true)
  await prisma.characterMindSnapshot.createMany({
    data: [
      {
        id: `${novelId}-mind-hero-c1`,
        novelId,
        characterId: hero.id,
        sourceChapterId: `${novelId}-c1`,
        sourceType: "artifact_delta",
        currentInterpretation: "父亲早已离世",
        beliefsJson: JSON.stringify([]),
        misbeliefsJson: JSON.stringify(["深信父亲十年前已不在人世"]),
        isCurrent: false,
      },
      {
        id: `${novelId}-mind-hero-c50`,
        novelId,
        characterId: hero.id,
        sourceChapterId: `${novelId}-c50`,
        sourceType: "artifact_delta",
        currentInterpretation: "旧船厂汇款可疑",
        beliefsJson: JSON.stringify(["开始怀疑父亲仍活着，但尚不知母亲早已知情"]),
        misbeliefsJson: JSON.stringify([]),
        isCurrent: false,
      },
      {
        id: `${novelId}-mind-hero-c85`,
        novelId,
        characterId: hero.id,
        sourceChapterId: `${novelId}-c85`,
        sourceType: "artifact_delta",
        currentInterpretation: "终局真相",
        beliefsJson: JSON.stringify(["FUTURE_CH85_HERO_FULL_TRUTH"]),
        misbeliefsJson: JSON.stringify([]),
        isCurrent: true,
      },
      {
        id: `${novelId}-mind-mother-c1`,
        novelId,
        characterId: mother.id,
        sourceChapterId: `${novelId}-c1`,
        sourceType: "artifact_delta",
        currentInterpretation: "守住秘密",
        privateIntent: "MOTHER_PRIVATE_INTENT_SECRET",
        beliefsJson: JSON.stringify(["MOTHER_PRIVATE_SECRET_KNOWS_FATHER_ALIVE"]),
        misbeliefsJson: JSON.stringify([]),
        isCurrent: true,
      },
    ],
  });

  // 3) Real in-story rename record via CharacterForwardAdjustment (mode: "story" rename at Ch 20)
  await prisma.characterForwardAdjustment.create({
    data: {
      id: `${novelId}-rename-hero-ch20`,
      novelId,
      characterId: hero.id,
      revision: 1,
      effectiveFromChapterOrder: 20,
      beforeJson: JSON.stringify({ name: "阿木" }),
      afterJson: JSON.stringify({ name: "林舟" }),
    },
  });
  // A fully reverted rename on mother must NOT produce noisy historical alias labels
  await prisma.characterForwardAdjustment.createMany({
    data: [
      {
        id: `${novelId}-rename-mother-apply`,
        novelId,
        characterId: mother.id,
        revision: 1,
        effectiveFromChapterOrder: 15,
        beforeJson: JSON.stringify({ name: "周晚" }),
        afterJson: JSON.stringify({ name: "周氏" }),
      },
      {
        id: `${novelId}-rename-mother-revert`,
        novelId,
        characterId: mother.id,
        revision: 2,
        effectiveFromChapterOrder: 15,
        beforeJson: JSON.stringify({ name: "周氏" }),
        afterJson: JSON.stringify({ name: "周晚" }),
      },
    ],
  });

  // Chapter plans for Ch 30 and Ch 80 with hero as participant (NOT mother)
  for (const [id, chId, title] of [
    [`${novelId}-p30`, `${novelId}-c30`, "丙字七号"],
    [`${novelId}-p80`, `${novelId}-c80`, "旧钥匙归位"],
  ]) {
    await prisma.storyPlan.create({
      data: {
        id,
        novelId,
        chapterId: chId,
        level: "chapter",
        planRole: "progress",
        title,
        objective: "核对「青铜钥匙」刻字线索",
        participantsJson: JSON.stringify(["林舟"]),
        revealsJson: JSON.stringify([]),
        riskNotesJson: JSON.stringify([]),
        mustAdvanceJson: JSON.stringify(["检查青铜钥匙内侧刻字"]),
        mustPreserveJson: JSON.stringify(["保持克制悬疑"]),
      },
    });
  }

  try {
    const assembler = new GenerationContextAssembler();

    for (const cfg of [
      {
        chapterOrder: 30,
        chapterId: `${novelId}-c30`,
        expectedHeroBelief: "深信父亲十年前已不在人世",
        forbiddenTokens: [
          "开始怀疑父亲仍活着",
          "FUTURE_CH85_HERO_FULL_TRUTH",
          ch35Spoiler,
          ch85Spoiler,
          "MOTHER_PRIVATE_SECRET_KNOWS_FATHER_ALIVE",
          "MOTHER_PRIVATE_INTENT_SECRET",
          "REVOKED_PREF_MUST_NOT_APPEAR",
        ],
      },
      {
        chapterOrder: 80,
        chapterId: `${novelId}-c80`,
        expectedHeroBelief: "开始怀疑父亲仍活着，但尚不知母亲早已知情",
        forbiddenTokens: [
          "FUTURE_CH85_HERO_FULL_TRUTH",
          ch85Spoiler,
          "MOTHER_PRIVATE_SECRET_KNOWS_FATHER_ALIVE",
          "MOTHER_PRIVATE_INTENT_SECRET",
          "REVOKED_PREF_MUST_NOT_APPEAR",
        ],
      },
    ]) {
      const { chapterOrder, chapterId, expectedHeroBelief, forbiddenTokens } = cfg;
      const assembled = await assembler.assemble(novelId, chapterId, {});
      const pkg = assembled.contextPackage;
      assert.ok(pkg.authorPreferences?.some((line) => line.includes("克制动作表达")), `Ch ${chapterOrder} should include confirmed author preference`);
      assert.ok(!pkg.authorPreferences?.some((line) => line.includes("REVOKED_PREF_MUST_NOT_APPEAR")), `Ch ${chapterOrder} must exclude revoked preference`);
      assert.ok(pkg.distantProseEvidence?.some((line) => line.includes("第 7 章") && line.includes("青铜钥匙") && line.includes("旧船厂丙字七号")), `Ch ${chapterOrder} should include Ch 7 distant prose evidence`);
      assert.ok(pkg.characterEpistemicBoundaries?.some((line) => line.includes("林舟") && line.includes(expectedHeroBelief)), `Ch ${chapterOrder} should include hero epistemic boundary`);
      const epistemicJoined = (pkg.characterEpistemicBoundaries ?? []).join("\n");
      assert.equal(
        epistemicJoined.split(expectedHeroBelief).length - 1,
        1,
        `Ch ${chapterOrder} must deduplicate hero belief across InformationState / CharacterState / CharacterMindSnapshot`,
      );
      if (chapterOrder === 80) {
        assert.ok(
          !epistemicJoined.includes("深信父亲十年前已不在人世"),
          "Ch 80 must not re-emit stale Ch 1 misbelief from older CharacterState / CharacterMindSnapshot",
        );
      }

      const allBlocks = getAllContextBlocks(pkg);
      const selection = selectContextBlocks(allBlocks, chapterWriterPrompt.contextPolicy);
      const selectedIds = new Set(selection.selectedBlocks.map((b) => b.id));
      assert.ok(selectedIds.has("author_preferences"), `Ch ${chapterOrder} selection must keep author_preferences`);
      assert.ok(selectedIds.has("distant_prose_evidence"), `Ch ${chapterOrder} selection must keep distant_prose_evidence`);
      assert.ok(selectedIds.has("character_epistemic_boundaries"), `Ch ${chapterOrder} selection must keep character_epistemic_boundaries`);

      const renderedMessages = chapterWriterPrompt.render(
        {
          novelTitle: assembled.novel.title,
          chapterOrder,
          chapterTitle: assembled.chapter.title,
        },
        {
          blocks: selection.selectedBlocks,
          droppedBlockIds: selection.droppedBlockIds,
          summarizedBlockIds: selection.summarizedBlockIds,
          estimatedInputTokens: selection.totalTokens,
        },
      );
      const renderedText = renderedMessages.map((msg) => String(msg.content)).join("\n");
      assert.ok(renderedText.includes("克制动作表达"));
      assert.ok(renderedText.includes("旧船厂丙字七号"));
      assert.ok(renderedText.includes(expectedHeroBelief));
      for (const token of forbiddenTokens) {
        assert.ok(!renderedText.includes(token), `Ch ${chapterOrder} must not leak: ${token}`);
      }

      // Review/acceptance mode must stay completely isolated from P0-1 blocks
      const reviewBlocks = buildChapterReviewContextBlocks(pkg.chapterReviewContext);
      const reviewGroups = new Set(reviewBlocks.map((b) => b.group));
      assert.equal(reviewGroups.has("author_preferences"), false);
      assert.equal(reviewGroups.has("distant_prose_evidence"), false);
      assert.equal(reviewGroups.has("character_epistemic_boundaries"), false);

      // Record call-level delivery receipt and verify persisted labels
      await recordChapterContextDeliveryReceipt({
        novelId,
        chapterId,
        promptId: chapterWriterPrompt.id,
        promptVersion: chapterWriterPrompt.version,
        stage: "writer_draft",
        selectedBlocks: selection.selectedBlocks,
        droppedBlockIds: selection.droppedBlockIds,
        summarizedBlockIds: selection.summarizedBlockIds,
        renderedPromptChars: renderedText.length,
      });

      const summaryReceipt = await readChapterContextDeliveryReceipt(novelId, chapterId);
      const invocationReceipts = await readChapterInvocationReceipts(novelId, chapterId);
      assert.ok(summaryReceipt);
      assert.ok(invocationReceipts.length >= 1);
      for (const receipt of [summaryReceipt, invocationReceipts[0]]) {
        const includedById = new Map(receipt.includedMaterials.map((m) => [m.id, m]));
        assert.equal(includedById.get("author_preferences")?.label, "已确认作者偏好");
        assert.equal(includedById.get("distant_prose_evidence")?.label, "远期关键线索原文回读");
        assert.equal(includedById.get("character_epistemic_boundaries")?.label, "当前章人物认知边界");
      }
    }

    // Historical alias continuity check before Ch 20 rename (Ch 10 uses 阿木, never 林舟)
    await prisma.chapter.create({
      data: {
        id: `${novelId}-c10`,
        novelId,
        order: 10,
        title: "早年章节",
        content: "",
      },
    });
    await prisma.storyPlan.create({
      data: {
        id: `${novelId}-p10`,
        novelId,
        chapterId: `${novelId}-c10`,
        level: "chapter",
        planRole: "progress",
        title: "早年章节",
        objective: "回想木匣旧事",
        participantsJson: JSON.stringify(["林舟"]),
        revealsJson: JSON.stringify([]),
        riskNotesJson: JSON.stringify([]),
        mustAdvanceJson: JSON.stringify(["回忆旧事"]),
        mustPreserveJson: JSON.stringify([]),
      },
    });
    const ch10Assembled = await assembler.assemble(novelId, `${novelId}-c10`, {});
    const ch10Boundaries = ch10Assembled.contextPackage.characterEpistemicBoundaries ?? [];
    const ch10Joined = ch10Boundaries.join("\n");
    assert.ok(
      ch10Boundaries.some((line) => line.includes("第 10 章称呼=阿木")),
      "Ch 10 epistemic boundary must resolve historical alias 阿木 before Ch 20 rename",
    );
    assert.ok(
      !ch10Joined.includes("林舟"),
      "Ch 10 epistemic boundary must not leak future rename 林舟 before Ch 20",
    );

    // Effective rename boundary check AT Ch 20 (created after Ch 30/80 loop so their snapshots stay untouched):
    // Alias resolves at current chapter 20 (林舟), while epistemic facts stay strictly BEFORE Ch 20.
    await prisma.chapter.create({
      data: {
        id: `${novelId}-c20`,
        novelId,
        order: 20,
        title: "改名生效章",
        content: "",
      },
    });
    await prisma.storyPlan.create({
      data: {
        id: `${novelId}-p20`,
        novelId,
        chapterId: `${novelId}-c20`,
        level: "chapter",
        planRole: "progress",
        title: "改名生效章",
        objective: "启用新名字继续追查",
        participantsJson: JSON.stringify(["林舟"]),
        revealsJson: JSON.stringify([]),
        riskNotesJson: JSON.stringify([]),
        mustAdvanceJson: JSON.stringify(["继续查证"]),
        mustPreserveJson: JSON.stringify([]),
      },
    });
    await prisma.storyStateSnapshot.create({
      data: {
        id: `${novelId}-snap-c20`,
        novelId,
        sourceChapterId: `${novelId}-c20`,
        summary: "第20章状态快照",
        informationStates: {
          create: [
            {
              holderType: "character",
              holderRefId: hero.id,
              fact: "第20章当章新线索",
              status: "known",
              summary: "CH20_SAME_CHAPTER_FACT_MUST_NOT_LEAK",
            },
          ],
        },
      },
    });
    const ch20Assembled = await assembler.assemble(novelId, `${novelId}-c20`, {});
    const ch20Boundaries = ch20Assembled.contextPackage.characterEpistemicBoundaries ?? [];
    const ch20Joined = ch20Boundaries.join("\n");
    assert.ok(
      ch20Boundaries.some((line) => line.startsWith("林舟：") && line.includes("第 20 章称呼=林舟")),
      "Ch 20 epistemic boundary must resolve current-chapter alias 林舟 on rename effective chapter",
    );
    assert.ok(
      !ch20Joined.includes("阿木"),
      "Ch 20 epistemic boundary must not report outdated alias 阿木 on rename effective chapter",
    );
    assert.equal(
      ch20Joined.split("深信父亲十年前已不在人世").length - 1,
      1,
      "Ch 20 epistemic boundary must retain Ch 1 pre-chapter belief exactly once",
    );
    assert.ok(
      !ch20Joined.includes("CH20_SAME_CHAPTER_FACT_MUST_NOT_LEAK"),
      "Ch 20 epistemic boundary must keep epistemic facts strictly before Ch 20",
    );

    // Ensure zero CreativeDecision epistemic/alias rows were relied upon
    const orphanCount = await prisma.creativeDecision.count({
      where: {
        novelId,
        category: { in: ["epistemic_fact_matrix", "character_alias_history"] },
      },
    });
    assert.equal(orphanCount, 0);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P2-1: explicit future epistemic fact subjects never leak into earlier chapter prompts", () => {
  const lines = resolveCharacterEpistemicBoundariesForWriter({
    novelId: "p2-1-future-subject",
    chapterOrder: 30,
    participantCharacterIds: ["hero"],
    characters: [{ id: "hero", name: "林舟" }, { id: "villain", name: "陆沉舟" }],
    characterMindRows: [],
    explicitFacts: [
      {
        factId: "future-established-50",
        subject: "FUTURE_SUBJECT_CH50_BETRAYAL",
        worldTruthSummary: "WORLD_TRUTH_CH50",
        establishedAtChapter: 50,
        updates: [
          {
            perspective: "character",
            characterId: "villain",
            effectiveChapter: 50,
            status: "knows_truth",
            beliefSummary: "VILLAIN_CH50_TRUTH",
            evidenceOrigin: "confirmed_archive",
            sourceChapterOrder: 50,
          },
        ],
      },
      {
        factId: "early-established-future-updates",
        subject: "FUTURE_UPDATES_ONLY_SUBJECT_CH55",
        worldTruthSummary: "WORLD_TRUTH_CH55",
        establishedAtChapter: 1,
        updates: [
          {
            perspective: "character",
            characterId: "villain",
            effectiveChapter: 55,
            status: "knows_truth",
            beliefSummary: "VILLAIN_CH55_TRUTH",
            evidenceOrigin: "confirmed_archive",
            sourceChapterOrder: 55,
          },
        ],
      },
      {
        factId: "established-early-known-by-other",
        subject: "早期已发生旧案真相",
        worldTruthSummary: "WORLD_TRUTH_EARLY",
        establishedAtChapter: 1,
        updates: [
          {
            perspective: "character",
            characterId: "villain",
            effectiveChapter: 10,
            status: "knows_truth",
            beliefSummary: "VILLAIN_EARLY_TRUTH",
            evidenceOrigin: "confirmed_archive",
            sourceChapterOrder: 10,
          },
        ],
      },
    ],
  });

  const joined = lines.join("\n");
  assert.ok(!joined.includes("FUTURE_SUBJECT_CH50_BETRAYAL"), "Future establishedAtChapter fact subject must not leak at Ch 30");
  assert.ok(!joined.includes("FUTURE_UPDATES_ONLY_SUBJECT_CH55"), "Fact with only future updates must not leak its subject at Ch 30");
  assert.ok(!joined.includes("WORLD_TRUTH_"));
  assert.ok(!joined.includes("VILLAIN_"));
  assert.ok(joined.includes("早期已发生旧案真相"), "Already-established pre-cutoff secret subject remains guarded");
});

test("PR #663 review fixes: alias resolves at current chapter boundary (Ch 1/19/20) and beliefs deduplicate across sources", () => {
  const renameAdjustments = [
    {
      characterId: "hero",
      revision: 1,
      effectiveFromChapterOrder: 20,
      beforeJson: JSON.stringify({ name: "阿木" }),
      afterJson: JSON.stringify({ name: "林舟" }),
    },
  ];
  const characters = [{ id: "hero", name: "林舟" }];

  // Ch 1: must resolve 阿木 (not fall back to canonicalName 林舟 when effectiveMaxOrder = 0)
  const ch1Lines = resolveCharacterEpistemicBoundariesForWriter({
    novelId: "alias-boundary-test",
    chapterOrder: 1,
    participantCharacterIds: ["hero"],
    characters,
    characterMindRows: [],
    characterForwardAdjustments: renameAdjustments,
  });
  const ch1Joined = ch1Lines.join("\n");
  assert.ok(ch1Lines.some((line) => line.startsWith("阿木：") && line.includes("第 1 章称呼=阿木")));
  assert.ok(!ch1Joined.includes("林舟"), "Ch 1 must not leak Ch 20 rename 林舟");

  // Ch 19: last chapter before rename still resolves 阿木
  const ch19Lines = resolveCharacterEpistemicBoundariesForWriter({
    novelId: "alias-boundary-test",
    chapterOrder: 19,
    participantCharacterIds: ["hero"],
    characters,
    characterMindRows: [],
    characterForwardAdjustments: renameAdjustments,
  });
  assert.ok(ch19Lines.some((line) => line.startsWith("阿木：") && line.includes("第 19 章称呼=阿木")));
  assert.ok(!ch19Lines.join("\n").includes("林舟"));

  // Ch 20: rename effective chapter resolves 林舟 while keeping epistemic facts strictly before Ch 20
  const ch20Lines = resolveCharacterEpistemicBoundariesForWriter({
    novelId: "alias-boundary-test",
    chapterOrder: 20,
    participantCharacterIds: ["hero"],
    characters,
    characterMindRows: [
      {
        characterId: "hero",
        privateIntent: null,
        beliefsJson: JSON.stringify(["CH20_MIND_MUST_NOT_LEAK"]),
        misbeliefsJson: JSON.stringify(["深信父亲十年前已不在人世。"]),
        sourceChapter: { order: 1 },
      },
      {
        characterId: "hero",
        privateIntent: null,
        beliefsJson: JSON.stringify(["CH20_SAME_CHAPTER_BELIEF"]),
        misbeliefsJson: JSON.stringify([]),
        sourceChapter: { order: 20 },
      },
    ],
    informationStateRows: [
      {
        holderType: "character",
        holderRefId: "hero",
        fact: "父亲下落",
        status: "misbelief",
        summary: "深信父亲十年前已不在人世",
        sourceChapterOrder: 1,
      },
      {
        holderType: "character",
        holderRefId: "hero",
        fact: "当章真相",
        status: "known",
        summary: "CH20_INFO_STATE_MUST_NOT_LEAK",
        sourceChapterOrder: 20,
      },
    ],
    characterStateRows: [
      {
        characterId: "hero",
        knownFactsJson: JSON.stringify(["父亲下落：深信父亲十年前已不在人世", "手里握有缺角青铜钥匙"]),
        misbeliefsJson: JSON.stringify(["深信父亲十年前已不在人世"]),
        sourceChapterOrder: 1,
      },
    ],
    characterForwardAdjustments: renameAdjustments,
    explicitFacts: [
      {
        factId: "explicit-dup",
        subject: "重复显式认知",
        worldTruthSummary: "",
        establishedAtChapter: 1,
        updates: [
          {
            perspective: "character",
            characterId: "hero",
            effectiveChapter: 1,
            status: "knows_truth",
            beliefSummary: "已知旧邮票来自北岸。",
            evidenceOrigin: "confirmed_archive",
            sourceChapterOrder: 1,
          },
        ],
      },
    ],
  });
  const ch20Joined = ch20Lines.join("\n");
  assert.ok(ch20Lines.some((line) => line.startsWith("林舟：") && line.includes("第 20 章称呼=林舟")));
  assert.ok(!ch20Joined.includes("阿木"));
  assert.ok(!ch20Joined.includes("CH20_INFO_STATE_MUST_NOT_LEAK"));
  assert.ok(!ch20Joined.includes("CH20_SAME_CHAPTER_BELIEF"));
  assert.equal(
    ch20Joined.split("深信父亲十年前已不在人世").length - 1,
    1,
    "Raw summary, trailing punctuation variant, and factKey：summary variant must deduplicate to one entry",
  );
  assert.ok(
    ch20Joined.includes("手里握有缺角青铜钥匙"),
    "Distinct belief from CharacterState must still be preserved",
  );
  assert.ok(
    ch20Joined.includes("已知旧邮票来自北岸"),
    "Explicit character belief must be preserved",
  );
  assert.equal(
    ch20Joined.split("已知旧邮票来自北岸").length - 1,
    1,
  );
});

test("Unbound-outline regression: novel without outline binding, preferences, clues, or epistemic facts injects zero P0-1 optional blocks", async (t) => {
  const novelId = "p0-1-unbound-regression";
  await cleanupNovel(novelId);

  const origBuildRag = ragServices.hybridRetrievalService.buildContextBlockWithStatus;
  ragServices.hybridRetrievalService.buildContextBlockWithStatus = async () => ({
    text: "",
    status: "empty",
    hitCount: 0,
  });
  t.after(() => {
    ragServices.hybridRetrievalService.buildContextBlockWithStatus = origBuildRag;
  });

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "无大纲自由写作回归书",
    },
  });
  const ch1 = await prisma.chapter.create({
    data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "开头一段平常的故事。" },
  });
  const ch2 = await prisma.chapter.create({
    data: { id: `${novelId}-c2`, novelId, order: 2, title: "第2章", content: "" },
  });

  try {
    const assembler = new GenerationContextAssembler();
    const assembled = await assembler.assemble(novelId, ch2.id, {});
    const pkg = assembled.contextPackage;
    assert.equal(pkg.authorPreferences, undefined);
    assert.equal(pkg.distantProseEvidence, undefined);
    assert.equal(pkg.characterEpistemicBoundaries, undefined);

    const blocks = buildChapterWriterContextBlocks(pkg.chapterWriteContext);
    const groups = new Set(blocks.map((b) => b.group));
    assert.equal(groups.has("author_preferences"), false);
    assert.equal(groups.has("distant_prose_evidence"), false);
    assert.equal(groups.has("character_epistemic_boundaries"), false);
    assert.equal(groups.has("chapter_mission"), true);
    assert.ok(pkg.previousChapterContent?.includes("开头一段平常的故事"));
    assert.ok(ch1.id);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P0-2 & P0-3 HTTP routes: edit-signal gating, confirm/revoke next-chapter effect, and read-only historical change-impact analysis", async () => {
  const novelId = "p0-2-p0-3-http-novel";
  await cleanupNovel(novelId);

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "改稿偏好与三层影响测试书",
    },
  });
  const char = await prisma.character.create({
    data: {
      id: `${novelId}-lin`,
      novelId,
      name: "林岚",
      role: "主角",
    },
  });
  const ch1 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c1`,
      novelId,
      order: 1,
      title: "旧钥匙",
      content: "林岚在桌抽屉里找到了那把青铜钥匙，决定先瞒着所有人。",
    },
  });
  const ch2Original = "林岚把青铜钥匙压在枕头底下，一整夜不敢闭眼。";
  const ch3Original = "清晨时分，林岚握着青铜钥匙走进老茶馆试探掌柜。";
  const ch2 = await prisma.chapter.create({
    data: { id: `${novelId}-c2`, novelId, order: 2, title: "枕下寒光", content: ch2Original },
  });
  const ch3 = await prisma.chapter.create({
    data: { id: `${novelId}-c3`, novelId, order: 3, title: "茶馆试探", content: ch3Original },
  });
  await prisma.payoffLedgerItem.create({
    data: {
      id: `${novelId}-payoff-key`,
      novelId,
      ledgerKey: "bronze-key-impact",
      title: "青铜钥匙",
      summary: "抽屉里的青铜钥匙",
      scopeType: "book",
      currentStatus: "hinted",
      setupChapterId: ch1.id,
    },
  });

  const origInvoker = promptRunner.setPromptRunnerStructuredInvokerForTests;
  let proposeModelCalls = 0;
  origInvoker(async () => {
    proposeModelCalls += 1;
    return {
      data: {
        candidates: [{
          dimension: "emotion",
          title: "多写动作少写总结",
          ruleStatement: "人物不安时优先通过具体肢体动作体现。",
          recommendedScope: "book",
          supportingExamples: [
            { beforeText: "她心里很紧张。", afterText: "她把茶杯转了半圈。", chapterOrder: 1 },
            { beforeText: "他觉得非常不安。", afterText: "他反复按亮又熄灭手机。", chapterOrder: 2 },
          ],
          possibleExceptionHint: null,
        }],
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelV1StudioRoutes({
    router,
    idParamsSchema: z.object({ id: z.string().trim().min(1) }),
  });
  app.use("/api/novels", router);
  app.use(errorHandler);

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // P0-2: Single edit, identical no-op edit, passive retention, and model_auto_repair NEVER propose
    const singleRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences/propose`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        observations: [
          { observationId: "s1", chapterOrder: 1, signalSource: "active_edit", beforeText: "她心里很紧张。", afterText: "她把茶杯转了半圈。" },
          { observationId: "noop", chapterOrder: 1, signalSource: "active_edit", beforeText: "完全相同的句子。", afterText: "完全相同的句子。" },
          { observationId: "p1", chapterOrder: 1, signalSource: "passive_retention", beforeText: "原文保留", afterText: "原文保留" },
          { observationId: "m1", chapterOrder: 2, signalSource: "model_auto_repair", beforeText: "自动修前", afterText: "自动修后" },
        ],
      }),
    });
    const singleJson = await singleRes.json();
    assert.equal(singleRes.status, 200);
    assert.equal(singleJson.data.eligibleActiveCount, 1);
    assert.equal(singleJson.data.candidates.length, 0);
    assert.equal(proposeModelCalls, 0);

    // P0-2: 2 substantive active edits trigger proposal
    const twoRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences/propose`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        observations: [
          { observationId: "a1", chapterOrder: 1, signalSource: "active_edit", beforeText: "她心里很紧张。", afterText: "她把茶杯转了半圈。" },
          { observationId: "a2", chapterOrder: 2, signalSource: "active_edit", beforeText: "他觉得非常不安。", afterText: "他反复按亮又熄灭手机。" },
        ],
      }),
    });
    const twoJson = await twoRes.json();
    assert.equal(twoRes.status, 200);
    assert.equal(twoJson.data.candidates.length, 1);
    assert.equal(proposeModelCalls, 1);

    // Confirm -> takes effect immediately in next chapter assembly; revoke -> zero residual
    const confirmRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dimension: "emotion",
        title: "多写动作少写总结",
        ruleStatement: "人物不安时优先通过具体肢体动作体现。",
        scope: "book",
        examples: [{ beforeText: "她心里很紧张。", afterText: "她把茶杯转了半圈。", chapterOrder: 1 }],
      }),
    });
    assert.equal(confirmRes.status, 201);
    const confirmedRule = (await confirmRes.json()).data;

    const assembler = new GenerationContextAssembler();
    const withPref = await assembler.assemble(novelId, ch3.id, {});
    assert.ok(withPref.contextPackage.authorPreferences?.some((line) => line.includes("多写动作少写总结")));

    const revokeRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences/${confirmedRule.id}`, {
      method: "DELETE",
    });
    assert.equal(revokeRes.status, 200);

    const afterRevoke = await assembler.assemble(novelId, ch3.id, {});
    assert.equal(afterRevoke.contextPackage.authorPreferences, undefined);

    // P1-2: `once` preference confirmed after editing Ch 2 targets NEXT chapter (Ch 3 = 2 + 1), NOT Ch 2 or Ch 4
    const ch4 = await prisma.chapter.create({
      data: { id: `${novelId}-c4`, novelId, order: 4, title: "第四章", content: "" },
    });
    const onceConfirmRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dimension: "dialogue",
        title: "下一章对白收紧",
        ruleStatement: "下一章减少寒暄对白，直切核心试探。",
        scope: "once",
        chapterOrder: 3, // client normalizes edited ch2 -> 2 + 1 = 3
      }),
    });
    assert.equal(onceConfirmRes.status, 201);
    const onceRule = (await onceConfirmRes.json()).data;

    const ch2OnceCheck = await assembler.assemble(novelId, ch2.id, {});
    assert.equal(ch2OnceCheck.contextPackage.authorPreferences, undefined, "Saved old Ch 2 must NOT match next-chapter once rule");

    const ch3OnceCheck = await assembler.assemble(novelId, ch3.id, {});
    assert.ok(
      ch3OnceCheck.contextPackage.authorPreferences?.some((line) => line.includes("下一章对白收紧")),
      "Next chapter Ch 3 MUST match once rule confirmed after editing Ch 2",
    );

    const ch4OnceCheck = await assembler.assemble(novelId, ch4.id, {});
    assert.equal(ch4OnceCheck.contextPackage.authorPreferences, undefined, "Following chapter Ch 4 must NOT match Ch 3 once rule");

    await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences/${onceRule.id}`, { method: "DELETE" });
    await prisma.chapter.delete({ where: { id: ch4.id } });

    // P0-3: Final chapter (ch3) does NOT trigger historical change impact
    const finalImpactRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/chapters/${ch3.id}/change-impact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        previousContent: ch3Original,
        nextContent: "清晨时分，林岚空着手走进老茶馆试探掌柜。",
      }),
    });
    const finalImpactJson = await finalImpactRes.json();
    assert.equal(finalImpactRes.status, 200);
    assert.equal(finalImpactJson.data.isHistoricalChapter, false);
    assert.equal(finalImpactJson.data.triggered, false);
    assert.equal(finalImpactJson.data.report, null);

    // P0-3: Historical chapter (ch1) triggers three-layer impact with exact quote/offset and NEVER rewrites downstream chapters
    const histRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/chapters/${ch1.id}/change-impact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        previousContent: ch1.content,
        nextContent: "林岚在桌抽屉里只找到一张空白字条，什么金属物件也没看见。",
        changeKind: "edit",
      }),
    });
    const histJson = await histRes.json();
    assert.equal(histRes.status, 200);
    assert.equal(histJson.data.isHistoricalChapter, true);
    assert.equal(histJson.data.triggered, true);
    const report = histJson.data.report;
    assert.ok(report.layer1Invalidation.length >= 1);
    assert.ok(report.layer2FactualConflicts.some((c) => c.chapterOrder === 2 && c.matchedTerm === "青铜钥匙" && c.sourceQuote.includes("青铜钥匙") && c.endOffset > c.startOffset));
    assert.ok(report.layer2FactualConflicts.some((c) => c.chapterOrder === 3 && c.matchedTerm === "青铜钥匙" && c.sourceQuote.includes("青铜钥匙")));
    assert.ok(report.layer3MotivationReview.some((m) => m.chapterOrder === 2 && m.status === "needs_review" && m.authorDecisionRequired === true && m.relatedCharacters.includes("林岚")));

    // Verify downstream prose is strictly byte-for-byte untouched
    const [ch2After, ch3After] = await Promise.all([
      prisma.chapter.findUnique({ where: { id: ch2.id }, select: { content: true } }),
      prisma.chapter.findUnique({ where: { id: ch3.id }, select: { content: true } }),
    ]);
    assert.equal(ch2After.content, ch2Original);
    assert.equal(ch3After.content, ch3Original);
    assert.ok(char.id);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await cleanupNovel(novelId);
  }
});
