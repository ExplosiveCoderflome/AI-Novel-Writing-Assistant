require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const {
  INDEPENDENT_READER_DISCLAIMER,
  evaluateReaderMemoryStaleness,
  loadPersistedReaderMemories,
  runIndependentReaderColdRead,
  verifyExactQuoteInProse,
} = require("../dist/services/novel/reader/index.js");

function installChapterReaderStub(prompts) {
  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
    const rendered = messages.map((m) => String(m.content)).join("\n");
    prompts.push(rendered);
    const marker = rendered.match(/CHAPTER_MARK_(\d+)/)?.[1] ?? "0";
    return {
      data: {
        understoodEvents: [`EVENT_FROM_${marker}`],
        openQuestions: [],
        speculationsAndMisunderstandings: [],
        characterImpressions: [],
        memorableMoments: [],
        emotionalShift: "平稳",
        fatigueLevel: 3,
        fatigueReasons: [],
        continueReadingInterest: 70,
        continueReadingReason: "想看下去",
        observations: [],
        editorStructuralNotes: [],
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });
}

async function seedProseNovel(novelId, orders) {
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "缺章试读" } });
  for (const order of orders) {
    await prisma.chapter.create({
      data: {
        id: `${novelId}-c${order}`,
        novelId,
        order,
        title: `章节${order}`,
        content: `CHAPTER_MARK_${order} 的正文。`,
      },
    });
  }
}

function expectUiError(statusCode, key) {
  return (error) => {
    assert.equal(error.statusCode, statusCode);
    assert.equal(error.display?.uiMessage?.key, key);
    return true;
  };
}

async function cleanupNovel(novelId) {
  await prisma.directorNextArtifact.deleteMany({ where: { novelId } });
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.openConflict.deleteMany({ where: { novelId } });
  await prisma.payoffLedgerItem.deleteMany({ where: { novelId } });
  await prisma.bookContract.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("D1 Quote Verification: accepts exact prose substrings with all repeated occurrences and rejects paraphrased/hallucinated quotes", () => {
  const prose = "雨夜里她进了门，把伞靠在墙角。片刻后她又想起什么，回头确认她进了门时门锁没响。";

  // Repeated exact quote locates BOTH exact occurrences cleanly
  const exact = verifyExactQuoteInProse({
    chapterId: "ch-1",
    chapterOrder: 1,
    prose,
    exactQuote: "她进了门",
  });
  assert.equal(exact.verified, true);
  assert.equal(exact.occurrences.length, 2);
  assert.equal(prose.slice(exact.occurrences[0].from, exact.occurrences[0].to), "她进了门");
  assert.equal(prose.slice(exact.occurrences[1].from, exact.occurrences[1].to), "她进了门");

  // Hallucinated detail ("她用丢失的钥匙开了门") is deterministically rejected
  const hallucinated = verifyExactQuoteInProse({
    chapterId: "ch-1",
    chapterOrder: 1,
    prose,
    exactQuote: "她用丢失的钥匙开了门",
  });
  assert.equal(hallucinated.verified, false);
  assert.deepEqual(hallucinated.occurrences, []);
  assert.ok(hallucinated.rejectionReason.includes("拒绝"));
});

test("D1 Independent Reader: zero-spoiler invariance when Ch 20 changes, Ch 2 edit marks Ch 3 stale, dual personas, drop zones, and zero DB side effects", async () => {
  const novelId = "d1-reader-novel";
  await cleanupNovel(novelId);

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "梅雨信箱·独立读者",
      bookGoalJson: JSON.stringify({
        endingDirection: "绝密作者终局_SECRET_ALPHA",
      }),
    },
  });
  await prisma.bookContract.create({
    data: {
      novelId,
      readingPromise: "内部读者合同_CONTRACT_SECRET",
      coreSellingPoint: "内部卖点",
      protagonistFantasy: "内部爽点",
      chapter3Payoff: "内部第3章回报",
      chapter10Payoff: "内部第10章回报",
      chapter30Payoff: "内部第30章回报",
      escalationLadder: "内部升级线",
      relationshipMainline: "内部关系主线",
      absoluteRedLinesJson: JSON.stringify(["内部红线"]),
    },
  });

  const c1 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c1`,
      novelId,
      order: 1,
      title: "雨夜来信",
      content: "梅雨落了整晚，她进了门，桌上摆着一封没有署名的旧信。",
      taskSheet: "绝密任务单_TASK_SECRET",
      sceneCards: "绝密场景卡_SCENE_SECRET",
    },
  });
  const c2 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c2`,
      novelId,
      order: 2,
      title: "老邮局档案",
      content: "林舟去老邮局查档案，邮局老员工欲言又止地合上了登记簿。",
    },
  });
  const c3 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c3`,
      novelId,
      order: 3,
      title: "再次查询档案",
      content: "林舟第二天又回到档案室重复翻找同一本登记簿，没有新发现。",
    },
  });
  const c20 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c20`,
      novelId,
      order: 20,
      title: "终极真相",
      content: "第20章剧透：邮局老员工其实就是失踪十年的父亲_CH20_SPOILER_V1。",
    },
  });

  const capturedPromptsRunA = [];
  const capturedPromptsRunB = [];
  let activeCapture = capturedPromptsRunA;

  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
    const rendered = messages.map((m) => String(m.content)).join("\n");
    activeCapture.push(rendered);

    // Return curve diagnosis output when curve prompt is invoked
    if (rendered.includes("独立读感曲线分析助手")) {
      return {
        data: {
          overallSummary: "第2至3章连续查档案导致阅读疲劳上升。",
          dropZones: [
            {
              startChapterOrder: 2,
              endChapterOrder: 3,
              severity: "medium",
              rootCauses: ["连续两章重复查询同一本登记簿，缺少新信息增量"],
              suggestedBookEditBrief: "合并第2、3章重复查询过程，在第3章给主角一个有代价的主动选择",
              evidenceQuotes: [
                { chapterOrder: 3, exactQuote: "重复翻找同一本登记簿" },
                { chapterOrder: 1, exactQuote: "脑补出来的假引句" },
              ],
            },
          ],
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    }

    const isCh1 = rendered.includes("第 1 章");
    const isCh3 = rendered.includes("第 3 章");
    return {
      data: {
        understoodEvents: [isCh1 ? "主角在雨夜收到一封无署名旧信" : "主角在老邮局查询登记簿"],
        openQuestions: ["十年前那封信是谁寄出的？"],
        speculationsAndMisunderstandings: ["老员工可能隐瞒了什么"],
        characterImpressions: [{ name: "林舟", impression: "谨慎执着", likability: "positive" }],
        memorableMoments: [
          {
            summary: isCh1 ? "雨夜旧信开场" : "重复翻档案",
            exactQuote: isCh1 ? "她进了门" : (isCh3 ? "重复翻找同一本登记簿" : "邮局老员工欲言又止"),
          },
        ],
        emotionalShift: isCh3 ? "从好奇转为略感疲惫" : "产生悬疑好奇",
        fatigueLevel: isCh3 ? 7 : 2,
        fatigueReasons: isCh3 ? ["重复翻找同一本登记簿，无信息增量"] : [],
        continueReadingInterest: isCh3 ? 48 : 82,
        continueReadingReason: "想知道无署名旧信的来历",
        observations: [
          { kind: "observed", statement: "主角进了门看到旧信", exactQuote: isCh1 ? "她进了门" : null },
          // Deliberately include a hallucinated quote on Ch 1 to verify deterministic rejection
          ...(isCh1 ? [{ kind: "speculated", statement: "猜测她用钥匙开门", exactQuote: "她用丢失的钥匙开了门" }] : []),
        ],
        editorStructuralNotes: rendered.includes("senior_editor") ? ["建议合并第2-3章重复查档"] : [],
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  try {
    // Run A: Ch 1-3 cold read + curve diagnosis
    const runA = await runIndependentReaderColdRead({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 3,
      persona: "target_reader",
      mode: "d1_mini_cold_read",
      includeCurveDiagnosis: true,
    });

    assert.equal(runA.strictZeroPlanningInput, true);
    assert.equal(runA.disclaimer, INDEPENDENT_READER_DISCLAIMER);
    assert.equal(runA.disclaimerUiMessage.key, "serviceErrors:independentReaderDisclaimer");
    assert.equal(runA.continuityBlocked, false);
    assert.equal(runA.chapterMemories.length, 3);
    assert.equal(runA.readingCurve.length, 3);
    assert.equal(runA.dropZones.length, 1);
    assert.equal(runA.dropZones[0].verifiedQuotes.length, 1, "fabricated dropZone quote must be filtered out");
    assert.equal(runA.dropZones[0].verifiedQuotes[0].exactQuote, "重复翻找同一本登记簿");

    // Verify hallucinated Ch 1 quote was rejected while exact quote passed
    assert.ok(runA.chapterMemories[0].verifiedQuotes.some((q) => q.exactQuote === "她进了门"));
    assert.ok(runA.chapterMemories[0].rejectedUnverifiedQuotes.some((q) => q.exactQuote === "她用丢失的钥匙开了门"));

    // Verify ZERO spoilers/contracts/taskSheets/Ch20 entered ANY reader prompt!
    const allRunAPrompts = capturedPromptsRunA.join("\n");
    assert.ok(!allRunAPrompts.includes("SECRET_ALPHA"));
    assert.ok(!allRunAPrompts.includes("CONTRACT_SECRET"));
    assert.ok(!allRunAPrompts.includes("TASK_SECRET"));
    assert.ok(!allRunAPrompts.includes("SCENE_SECRET"));
    assert.ok(!allRunAPrompts.includes("CH20_SPOILER_V1"));

    // Mutate Ch 20 truth completely -> re-running Ch 1-3 must send BIT-FOR-BIT IDENTICAL reader prompts!
    await prisma.chapter.update({
      where: { id: c20.id },
      data: { content: "第20章全新剧透：父亲其实去了海外_CH20_SPOILER_V2。" },
    });
    activeCapture = capturedPromptsRunB;
    await runIndependentReaderColdRead({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 3,
      persona: "target_reader",
      mode: "d1_mini_cold_read",
      includeCurveDiagnosis: false,
    });
    assert.deepEqual(
      capturedPromptsRunB,
      capturedPromptsRunA.slice(0, 3),
      "mutating Ch 20 truth must leave Ch 1-3 reader effective inputs bit-for-bit identical",
    );

    // Mutate Ch 2 prose -> existing Ch 2 & Ch 3 memories MUST be marked stale while Ch 1 remains fresh!
    const editedC2Prose = "林舟在老邮局意外发现了邮戳背后的暗记。";
    await prisma.chapter.update({ where: { id: c2.id }, data: { content: editedC2Prose } });
    const staleChecked = evaluateReaderMemoryStaleness(runA.chapterMemories, {
      1: runA.chapterMemories[0].sourceContentHash,
      2: "changed-hash-c2",
      3: runA.chapterMemories[2].sourceContentHash,
    });
    assert.equal(staleChecked[0].stale, false);
    assert.equal(staleChecked[1].stale, true);
    assert.equal(staleChecked[2].stale, true, "editing Ch 2 must mark downstream Ch 3 cumulative reader memory stale");

    // Senior editor persona works independently
    const editorRun = await runIndependentReaderColdRead({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 1,
      persona: "senior_editor",
    });
    assert.equal(editorRun.persona, "senior_editor");
    assert.ok(editorRun.curveInsufficientDataReason, "< 3 chapters must not fabricate a reading curve");
    assert.deepEqual(editorRun.curveInsufficientDataReasonUiMessage, {
      key: "serviceErrors:readerCurveInsufficientData",
      params: { chapterCount: 1 },
    });

    // Verify ZERO DB side effects (chapters, conflicts, payoffs untouched by reader run)
    const c1After = await prisma.chapter.findUnique({ where: { id: c1.id } });
    assert.equal(c1After.content, "梅雨落了整晚，她进了门，桌上摆着一封没有署名的旧信。");
    assert.equal(await prisma.openConflict.count({ where: { novelId } }), 0);
    assert.equal(await prisma.payoffLedgerItem.count({ where: { novelId } }), 0);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("D1 continuity: a missing chapter stops inheritance and only a standalone read can reach past the gap", async () => {
  const novelId = "d1-reader-gap-novel";
  await seedProseNovel(novelId, [1, 2, 3, 5]);
  const prompts = [];
  installChapterReaderStub(prompts);

  try {
    const run = await runIndependentReaderColdRead({ novelId, fromChapterOrder: 1, toChapterOrder: 5 });
    assert.deepEqual(run.chapterMemories.map((m) => m.chapterOrder), [1, 2, 3]);
    assert.equal(run.continuityBlocked, true);
    assert.deepEqual(run.missingChapterOrders, [4]);
    assert.deepEqual(run.continuityWarningUiMessage, {
      key: "serviceErrors:readerContinuityMissingChapters",
      params: { missingChapters: "4", blockedChapterOrder: 5 },
    });
    assert.ok(run.continuityWarning.includes("第 4 章"));
    assert.equal(prompts.length, 3, "chapter 5 must not be sent with chapter 3 memory");
    assert.ok(!prompts.join("\n").includes("CHAPTER_MARK_5"));

    const trailing = await runIndependentReaderColdRead({ novelId, fromChapterOrder: 1, toChapterOrder: 4 });
    assert.deepEqual(trailing.chapterMemories.map((m) => m.chapterOrder), [1, 2, 3]);
    assert.equal(trailing.continuityBlocked, true);
    assert.deepEqual(trailing.missingChapterOrders, [4]);
    assert.equal(trailing.blockedChapterOrder, undefined);
    assert.deepEqual(trailing.continuityWarningUiMessage, {
      key: "serviceErrors:readerContinuityTrailingMissingChapters",
      params: { missingChapters: "4" },
    });
    assert.ok(!prompts.join("\n").includes("CHAPTER_MARK_5"), "a trailing gap must not read past the requested range");

    const promptsBeforeDirect = prompts.length;
    const direct = await runIndependentReaderColdRead({ novelId, fromChapterOrder: 5, toChapterOrder: 5 });
    assert.equal(direct.continuityBlocked, true);
    assert.equal(direct.blockedChapterOrder, 5);
    assert.deepEqual(direct.missingChapterOrders, [4]);
    assert.equal(direct.chapterMemories.length, 0);
    assert.equal(prompts.length, promptsBeforeDirect);

    const standalone = await runIndependentReaderColdRead({
      novelId,
      fromChapterOrder: 5,
      toChapterOrder: 5,
      standaloneMode: true,
    });
    assert.equal(standalone.standaloneMode, true);
    assert.equal(standalone.continuityBlocked, false);
    assert.equal(standalone.chapterMemories[0].standalone, true);
    assert.equal(standalone.chapterMemories[0].previousChapterContentHash, null);
    assert.ok(!prompts.at(-1).includes("EVENT_FROM_3"), "standalone read must not inherit prior memory");

    await assert.rejects(
      runIndependentReaderColdRead({ novelId, fromChapterOrder: 1, toChapterOrder: 3, allowStandaloneSingleChapter: true }),
      expectUiError(400, "serviceErrors:readerStandaloneSingleChapterOnly"),
    );

    const unwritten = await runIndependentReaderColdRead({ novelId, fromChapterOrder: 9, toChapterOrder: 9 });
    assert.equal(unwritten.chapterMemories.length, 0);
    assert.ok(unwritten.continuityWarningUiMessage.key.startsWith("serviceErrors:reader"));
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("D1-mini only reads chapters 1-10", async () => {
  const novelId = "d1-reader-mini-range-novel";
  await seedProseNovel(novelId, [1]);
  const prompts = [];
  installChapterReaderStub(prompts);

  try {
    for (const [fromChapterOrder, toChapterOrder] of [[1, 11], [11, 12]]) {
      await assert.rejects(
        runIndependentReaderColdRead({ novelId, fromChapterOrder, toChapterOrder, mode: "d1_mini_cold_read" }),
        expectUiError(400, "serviceErrors:readerMiniColdReadRangeExceeded"),
      );
    }
    assert.equal(prompts.length, 0);
    const boundary = await runIndependentReaderColdRead({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 10,
      mode: "d1_mini_cold_read",
    });
    assert.equal(boundary.chapterMemories.length, 1);
    assert.equal(boundary.continuityBlocked, true);
    assert.deepEqual(boundary.missingChapterOrders, [2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal(boundary.continuityWarningUiMessage.key, "serviceErrors:readerContinuityTrailingMissingChapters");
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("D1 reading memory is saved, goes stale after an earlier edit, and is only inherited while fresh", async () => {
  const novelId = "d1-reader-memory-novel";
  await seedProseNovel(novelId, [1, 2, 3]);
  const prompts = [];
  installChapterReaderStub(prompts);
  const persona = "target_reader";

  try {
    await runIndependentReaderColdRead({ novelId, fromChapterOrder: 1, toChapterOrder: 3 });
    const rows = await prisma.directorNextArtifact.findMany({
      where: { novelId, type: "independent_reader_memory" },
      orderBy: { scope: "asc" },
    });
    assert.deepEqual(rows.map((row) => row.scope), [1, 2, 3].map((n) => `${persona}:${novelId}-c${n}`));
    assert.ok(rows.every((row) => row.status === "confirmed"));
    assert.equal((await loadPersistedReaderMemories({ novelId, persona })).filter((m) => m.stale).length, 0);
    assert.equal((await loadPersistedReaderMemories({ novelId, persona: "senior_editor" })).length, 0);

    const continued = await runIndependentReaderColdRead({ novelId, fromChapterOrder: 3, toChapterOrder: 3 });
    assert.equal(continued.inheritedMemoryChapterOrder, 2);
    assert.ok(prompts.at(-1).includes("EVENT_FROM_2"));

    await prisma.chapter.update({
      where: { id: `${novelId}-c1` },
      data: { content: "CHAPTER_MARK_1 改过的正文。" },
    });
    const afterEdit = await loadPersistedReaderMemories({ novelId, persona });
    assert.deepEqual(afterEdit.map((m) => m.stale), [true, true, true]);
    assert.equal(afterEdit[0].staleReasonUiMessage.key, "serviceErrors:readerMemoryChapterChanged");
    assert.deepEqual(afterEdit[2].staleReasonUiMessage, {
      key: "serviceErrors:readerMemoryUpstreamChanged",
      params: { chapterOrder: 3 },
    });

    const notInherited = await runIndependentReaderColdRead({ novelId, fromChapterOrder: 3, toChapterOrder: 3 });
    assert.equal(notInherited.inheritedMemoryChapterOrder, undefined);
    assert.ok(!prompts.at(-1).includes("EVENT_FROM_2"), "stale memory must not be inherited");
    assert.deepEqual(notInherited.staleChapterOrders, [1, 2]);

    const reread = await runIndependentReaderColdRead({ novelId, fromChapterOrder: 1, toChapterOrder: 3 });
    assert.deepEqual(reread.staleChapterOrders, []);

    await prisma.chapter.update({
      where: { id: `${novelId}-c1` },
      data: { content: "CHAPTER_MARK_1 再次改过的正文。" },
    });
    const standaloneAfterEdit = await runIndependentReaderColdRead({
      novelId,
      fromChapterOrder: 3,
      toChapterOrder: 3,
      standaloneMode: true,
    });
    assert.ok(
      standaloneAfterEdit.staleChapterOrders.includes(3),
      "standalone read must not hide the stale cumulative memory of the same chapter",
    );

    await prisma.novelSnapshot.create({
      data: {
        id: `${novelId}-snap`,
        novelId,
        triggerType: "manual",
        snapshotData: JSON.stringify({
          chapters: [{ id: `${novelId}-c1`, order: 1, title: "旧版", content: "CHAPTER_MARK_1 旧版正文。" }],
        }),
      },
    });
    const savedBefore = await prisma.directorNextArtifact.findMany({ where: { novelId }, orderBy: { id: "asc" } });
    const historical = await runIndependentReaderColdRead({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 1,
      revisionId: `${novelId}-snap`,
    });
    assert.equal(historical.revisionId, `${novelId}-snap`);
    assert.ok(prompts.at(-1).includes("旧版正文"));
    assert.deepEqual(
      await prisma.directorNextArtifact.findMany({ where: { novelId }, orderBy: { id: "asc" } }),
      savedBefore,
      "historical reads must not write reading memory",
    );

    await assert.rejects(
      runIndependentReaderColdRead({ novelId, toChapterOrder: 1, revisionId: "no-such-snapshot" }),
      expectUiError(404, "serviceErrors:historicalSnapshotNotFound"),
    );
    await assert.rejects(
      runIndependentReaderColdRead({ novelId, toChapterOrder: 1, branchId: "branch-x" }),
      expectUiError(400, "serviceErrors:readerBranchDraftUnavailable"),
    );
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});
