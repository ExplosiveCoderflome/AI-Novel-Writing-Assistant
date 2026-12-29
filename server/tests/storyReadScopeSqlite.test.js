require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const {
  computeProseHash,
  readScopedStoryState,
  lookupScopedProseEvidence,
  analyzeThreeLayerChapterImpact,
} = require("../dist/services/novel/context/index.js");

async function cleanupNovel(novelId) {
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.chapterSummary.deleteMany({ where: { novelId } });
  await prisma.novelFactEntry.deleteMany({ where: { novelId } });
  await prisma.characterMindSnapshot.deleteMany({ where: { novelId } });
  await prisma.characterTimeline.deleteMany({ where: { novelId } });
  await prisma.character.deleteMany({ where: { novelId } });
  await prisma.bookContract.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("F4 StoryReadScope: 4-perspective isolation, before/after boundary, and zero cross-branch leakage", async () => {
  const novelId = "f4-perspectives-novel";
  await cleanupNovel(novelId);

  const world = await prisma.world.create({
    data: {
      name: "现实老街世界",
      axioms: "禁止超自然力量",
    },
  });
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "梅雨信箱·F4",
      worldId: world.id,
      bookGoalJson: JSON.stringify({
        endingDirection: "作者私密终局：父亲其实假死保护家人",
        forbiddenDirections: ["禁止超自然力量"],
      }),
    },
  });

  const c5 = await prisma.chapter.create({
    data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: "林舟在雨夜以为父亲早已去世。" },
  });
  const c10 = await prisma.chapter.create({
    data: { id: `${novelId}-c10`, novelId, order: 10, title: "第10章", content: "林舟在旧邮局发现一枚十年前的邮戳。" },
  });
  const c20 = await prisma.chapter.create({
    data: { id: `${novelId}-c20`, novelId, order: 20, title: "第20章", content: "林舟终于确认父亲仍然活着。" },
  });

  const hero = await prisma.character.create({
    data: { id: `${novelId}-hero`, novelId, name: "林舟", role: "主角" },
  });
  const villain = await prisma.character.create({
    data: { id: `${novelId}-villain`, novelId, name: "陈先生", role: "反派", currentState: "独知幕后顶替真相" },
  });

  await prisma.characterTimeline.createMany({
    data: [
      { novelId, characterId: hero.id, chapterId: c5.id, chapterOrder: 5, title: "祭奠", content: "林舟深信父亲已故" },
      { novelId, characterId: hero.id, chapterId: c20.id, chapterOrder: 20, title: "揭晓", content: "林舟得知父亲存活" },
      { novelId, characterId: villain.id, chapterId: c5.id, chapterOrder: 5, title: "秘密", content: "反派独知的假死交易" },
    ],
  });
  await prisma.novelFactEntry.createMany({
    data: [
      { novelId, chapterOrder: 5, category: "occurred", text: "雨夜旧邮局出现旧信", source: "auto" },
      { novelId, chapterOrder: 10, category: "occurred", text: "第10章发现十年前邮戳", source: "auto" },
      { novelId, chapterOrder: 20, category: "revealed", text: "第20章父亲存活揭晓", source: "auto" },
    ],
  });

  try {
    // 1. Reader at ch10 (after): strictly prose <= 10, ZERO author/world/character/ch20 spoilers
    const readerAt10 = await readScopedStoryState({
      novelId,
      asOfChapter: 10,
      boundary: "after",
      perspective: "reader",
    });
    assert.equal(readerAt10.effectiveMaxChapterOrder, 10);
    assert.deepEqual(readerAt10.proseChapters.map((c) => c.chapterOrder), [5, 10]);
    assert.equal(readerAt10.authorIntent, undefined);
    assert.equal(readerAt10.worldFacts, undefined);
    assert.equal(readerAt10.storyFacts, undefined);
    assert.equal(readerAt10.characterKnowledge, undefined);
    const readerSerialized = JSON.stringify(readerAt10);
    assert.ok(!readerSerialized.includes("作者私密终局"));
    assert.ok(!readerSerialized.includes("父亲仍然活着"));
    assert.ok(!readerSerialized.includes("假死交易"));

    // 2. Writing ch10 (`boundary: "before"`) for world perspective sees only <= 9
    const worldBefore10 = await readScopedStoryState({
      novelId,
      asOfChapter: 10,
      boundary: "before",
      perspective: "world",
    });
    assert.equal(worldBefore10.effectiveMaxChapterOrder, 9);
    assert.deepEqual(worldBefore10.proseChapters.map((c) => c.chapterOrder), [5]);
    assert.equal(worldBefore10.authorIntent, undefined);
    assert.ok(worldBefore10.storyFacts.occurredFacts.every((f) => f.chapterOrder <= 9));

    // 3. Character perspective: protagonist sees own timeline <= 10, ZERO villain secrets, ZERO ch20 truth
    const heroAt10 = await readScopedStoryState({
      novelId,
      asOfChapter: 10,
      boundary: "after",
      perspective: "character",
      characterId: hero.id,
    });
    assert.equal(heroAt10.authorIntent, undefined);
    assert.equal(heroAt10.characterKnowledge.characters.length, 1);
    const heroSerialized = JSON.stringify(heroAt10.characterKnowledge);
    assert.ok(heroSerialized.includes("深信父亲已故"));
    assert.ok(!heroSerialized.includes("反派独知的假死交易"));
    assert.ok(!heroSerialized.includes("得知父亲存活"));

    // Missing characterId on character perspective is rejected cleanly as incomplete
    const missingChar = await readScopedStoryState({
      novelId,
      asOfChapter: 10,
      boundary: "after",
      perspective: "character",
    });
    assert.equal(missingChar.completeness, "incomplete");

    // 4. Branch isolation: branch A cannot see branch B or pollute mainline
    const branchDrafts = {
      "branch-rescue-fail": [
        { chapterId: "b1-c51", chapterOrder: 51, title: "分支A第51章", content: "救援失败，女主被带走。" },
      ],
      "branch-stay-behind": [
        { chapterId: "b2-c51", chapterOrder: 51, title: "分支B第51章", content: "女主主动留在敌方内部。" },
      ],
    };
    const branchA = await readScopedStoryState(
      { novelId, asOfChapter: 55, boundary: "after", branchId: "branch-rescue-fail", perspective: "reader" },
      { branchDraftChapters: branchDrafts },
    );
    assert.equal(branchA.proseChapters.length, 1);
    assert.ok(branchA.proseChapters[0].content.includes("救援失败"));
    assert.ok(!JSON.stringify(branchA).includes("主动留在敌方内部"), "zero cross-branch pollution");

    const mainlineCheck = await readScopedStoryState({
      novelId,
      asOfChapter: 55,
      boundary: "after",
      perspective: "reader",
    });
    assert.ok(!JSON.stringify(mainlineCheck).includes("救援失败"), "unadopted branch must never leak into mainline");
  } finally {
    await cleanupNovel(novelId);
    await prisma.world.delete({ where: { id: world.id } }).catch(() => {});
  }
});

test("F4 Dual-Time & Prose-First Lookup: historical snapshot isolation, hash staleness on Ch 5 edit/undo, and Ch 7 lookup from Ch 80", async () => {
  const novelId = "f4-dual-time-novel";
  await cleanupNovel(novelId);

  const world = await prisma.world.create({
    data: { name: "老城现实", axioms: "严禁超自然力量，所有推理须基于现实物证" },
  });
  await prisma.novel.create({
    data: { id: novelId, title: "双时间线测试书", worldId: world.id },
  });

  const originalCh5 = "第5章原版：林舟冲进火场救下了林母，并在门缝拾到半张旧车票。";
  const editedCh5 = "第5章改版：林舟赶到时晚了一步，未能救下林母，只带走了一把铜钥匙。";
  const ch7Text = "第7章：雨下了一整夜，老邮差把十年前的旧挂号信悄悄塞进了木箱底层，没有告诉任何人。";
  const ch78Text = "第78章：林舟在档案室翻出了当年失火的消防值班记录。";
  const ch79Text = "第79章：母亲留下的笔记本最后一页写着老邮局的编号。";
  const ch80Text = "第80章尚未公开的未来正文：真相全部揭开。";

  const c5 = await prisma.chapter.create({ data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: originalCh5 } });
  await prisma.chapter.createMany({
    data: [
      { id: `${novelId}-c7`, novelId, order: 7, title: "第7章", content: ch7Text },
      { id: `${novelId}-c78`, novelId, order: 78, title: "第78章", content: ch78Text },
      { id: `${novelId}-c79`, novelId, order: 79, title: "第79章", content: ch79Text },
      { id: `${novelId}-c80`, novelId, order: 80, title: "第80章", content: ch80Text },
    ],
  });

  // Save explicit historical snapshot BEFORE editing chapter 5
  const oldSnapshot = await prisma.novelSnapshot.create({
    data: {
      novelId,
      triggerType: "manual",
      label: "before-ch5-edit",
      snapshotData: JSON.stringify({
        chapters: [
          { id: c5.id, order: 5, title: "第5章", content: originalCh5 },
          { id: `${novelId}-c7`, order: 7, title: "第7章", content: ch7Text },
        ],
      }),
    },
  });
  const ch5OldHash = computeProseHash(originalCh5);

  // Author edits chapter 5 after writing up to chapter 80
  await prisma.chapter.update({
    where: { id: c5.id },
    data: { content: editedCh5 },
  });

  try {
    // Reading historical revisionId returns original Ch 5, NEVER latest edited Ch 5
    const historicalRead = await readScopedStoryState({
      novelId,
      asOfChapter: 20,
      boundary: "after",
      revisionId: oldSnapshot.id,
      perspective: "reader",
    });
    assert.equal(historicalRead.completeness, "complete");
    assert.ok(historicalRead.proseChapters[0].content.includes("救下了林母"));
    assert.ok(!historicalRead.proseChapters[0].content.includes("未能救下林母"));

    // Non-existent revisionId returns incomplete and refuses to fake history with latest prose
    const missingRev = await readScopedStoryState({
      novelId,
      asOfChapter: 20,
      boundary: "after",
      revisionId: "non-existent-rev-999",
      perspective: "reader",
    });
    assert.equal(missingRev.completeness, "incomplete");
    assert.equal(missingRev.proseChapters.length, 0);

    // Current mainline detects stale reader memory bound to old Ch 5 hash
    const editedMainline = await readScopedStoryState(
      { novelId, asOfChapter: 20, boundary: "after", perspective: "reader" },
      {
        recordedProjectionHashes: [
          { kind: "reader_memory", chapterOrder: 5, chapterId: c5.id, sourceContentHash: ch5OldHash },
        ],
      },
    );
    assert.equal(editedMainline.staleProjections.length, 1);
    assert.equal(editedMainline.staleProjections[0].kind, "reader_memory");

    // Restoring Ch 5 to original clears staleness
    await prisma.chapter.update({ where: { id: c5.id }, data: { content: originalCh5 } });
    const restoredMainline = await readScopedStoryState(
      { novelId, asOfChapter: 20, boundary: "after", perspective: "reader" },
      {
        recordedProjectionHashes: [
          { kind: "reader_memory", chapterOrder: 5, chapterId: c5.id, sourceContentHash: ch5OldHash },
        ],
      },
    );
    assert.equal(restoredMainline.staleProjections.length, 0);

    // Prose-first lookup when writing Ch 80 (`boundary: "before"`):
    // gets Ch 78-79 full prose + Ch 7 scene excerpt + confirmed hard rules, ZERO Ch 80 spoiler!
    const lookup = await lookupScopedProseEvidence({
      scope: {
        novelId,
        asOfChapter: 80,
        boundary: "before",
        perspective: "world",
      },
      recentFullChapterCount: 2,
      distantSceneQueries: ["十年前的旧挂号信", "不存在的虚构线索"],
      maxTokenBudget: 4000,
      includeHardWorldRules: true,
    });
    assert.ok(lookup.excerpts.some((e) => e.chapterOrder === 78 && e.mode === "recent_full"));
    assert.ok(lookup.excerpts.some((e) => e.chapterOrder === 79 && e.mode === "recent_full"));
    const ch7Hit = lookup.excerpts.find((e) => e.chapterOrder === 7 && e.mode === "distant_excerpt");
    assert.ok(ch7Hit, "must recover distant Ch 7 prose excerpt");
    assert.ok(ch7Hit.text.includes("十年前的旧挂号信"));
    assert.ok(ch7Hit.endOffset > ch7Hit.startOffset);
    assert.ok(!lookup.excerpts.some((e) => e.chapterOrder >= 80), "must never leak Ch 80+ prose");
    assert.ok(lookup.confirmedHardWorldRules.some((r) => r.includes("严禁超自然力量")));
    assert.ok(lookup.missingReasons.some((r) => r.includes("不存在的虚构线索")), "unmatched query must be reported honestly");
  } finally {
    await cleanupNovel(novelId);
    await prisma.world.delete({ where: { id: world.id } }).catch(() => {});
  }
});

test("F4 Three-Layer Change Impact: 200-chapter downstream scan separates invalidation, factual conflicts, and motivation review without mutating prose", async () => {
  const novelId = "f4-impact-200ch-novel";
  await cleanupNovel(novelId);

  await prisma.novel.create({
    data: { id: novelId, title: "两百章影响分析样本" },
  });

  // Create 200 chapters: Ch 5 is edited; Ch 12 (trust), Ch 26 (evidence), Ch 48 (clearance), Ch 80 (cooperation) are affected; rest unrelated
  const chapterRows = [];
  for (let order = 1; order <= 200; order += 1) {
    let content = `第${order}章日常过渡：街道平静，未涉及核心案件。`;
    if (order === 5) content = "第5章：林舟未能救下陈姨，青铜钥匙留在火场。";
    if (order === 12) content = "第12章：林舟因为之前的事对陈姨心怀愧疚，两人信任产生裂痕。";
    if (order === 26) content = "第26章：证人当庭交出了第5章留下的青铜钥匙作为关键物证。";
    if (order === 48) content = "第48章：凭着青铜钥匙上的刻痕，林舟终于洗清了当年嫌疑。";
    if (order === 80) content = "第80章：林舟与陈姨重新达成合作，联手追查幕后之人。";
    chapterRows.push({
      id: `${novelId}-c${order}`,
      novelId,
      order,
      title: `第${order}章`,
      content,
    });
  }
  await prisma.chapter.createMany({ data: chapterRows });
  await prisma.chapterSummary.create({
    data: { novelId, chapterId: `${novelId}-c26`, summary: "第26章交出青铜钥匙" },
  });

  try {
    const report = await analyzeThreeLayerChapterImpact({
      novelId,
      sourceChapterId: `${novelId}-c5`,
      sourceChapterOrder: 5,
      previousContent: "第5章原稿：林舟救下陈姨并收好青铜钥匙。",
      nextContent: "第5章新稿：林舟未能救下陈姨，青铜钥匙留在火场。",
      changeKind: "edit",
      changedFactTerms: ["青铜钥匙"],
      affectedCharacterNames: ["陈姨"],
    });

    assert.equal(report.scannedDownstreamChapterCount, 195); // chapters 6..200
    // Layer 1: invalidation covers source Ch 5 + Ch 26 summary + affected reader memories
    assert.ok(report.layer1Invalidation.some((i) => i.artifactKind === "chapter_summary" && i.chapterOrder === 5));
    assert.ok(report.layer1Invalidation.some((i) => i.artifactKind === "chapter_summary" && i.chapterOrder === 26));
    assert.ok(report.layer1Invalidation.some((i) => i.artifactKind === "rag_chunk" && i.chapterOrder === 5));

    // Layer 2: exact factual conflicts at Ch 26 and Ch 48 with sourceQuote
    assert.deepEqual(report.layer2FactualConflicts.map((c) => c.chapterOrder), [26, 48]);
    assert.ok(report.layer2FactualConflicts[0].sourceQuote.includes("青铜钥匙"));

    // Layer 3: motivation review candidates at Ch 12 and Ch 80, strictly needs_review + authorDecisionRequired
    assert.deepEqual(report.layer3MotivationReview.map((m) => m.chapterOrder), [12, 80]);
    assert.ok(report.layer3MotivationReview.every((m) => m.status === "needs_review" && m.authorDecisionRequired === true));

    // Unrelated 191 downstream chapters are untouched
    assert.equal(report.unchangedDownstreamChapterCount, 191);

    // Verify ZERO downstream chapters were silently rewritten in database
    const ch26After = await prisma.chapter.findUnique({ where: { id: `${novelId}-c26` } });
    assert.ok(ch26After.content.includes("证人当庭交出了第5章留下的青铜钥匙"));
  } finally {
    await cleanupNovel(novelId);
  }
});
