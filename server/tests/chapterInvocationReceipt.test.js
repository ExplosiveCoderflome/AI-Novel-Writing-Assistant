require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const modelRouter = require("../dist/llm/modelRouter.js");
const { ChapterWritingGraph } = require("../dist/services/novel/chapterWritingGraph.js");
const {
  CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE,
  recordChapterContextDeliveryReceipt,
  readChapterContextDeliveryReceipt,
} = require("../dist/services/novel/runtime/chapterContextDeliveryReceipt.js");
const {
  ChapterLifecycleService,
  ChapterContentVersionConflictError,
  hashChapterContent,
} = require("../dist/services/novel/runtime/lifecycle/ChapterLifecycleService.js");

const fixture = JSON.parse(
  fs.readFileSync(path.join(__dirname, "evaluations", "fixtures", "rain-mailbox.json"), "utf8"),
);

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function buildRainMailboxContextPackage() {
  const c2 = fixture.sourceChapters.find((item) => item.chapterId === "rain-a-c2");
  const hardRule = fixture.novel.constraints[0].text;
  return {
    chapter: {
      id: fixture.targetChapter.chapterId,
      title: fixture.targetChapter.title,
      order: fixture.targetChapter.order,
      targetWordCount: fixture.targetChapter.targetWordCount,
      expectation: fixture.targetChapter.objective,
    },
    ragContext: `${c2.title}：${c2.excerpt}`,
    continuation: {
      enabled: false,
      sourceType: null,
      sourceId: null,
      sourceTitle: "",
      systemRule: "",
      humanBlock: "",
      antiCopyCorpus: [],
    },
    chapterWriteContext: {
      bookTitle: fixture.novel.title,
      writingLanguage: fixture.novel.writingLanguage,
      productionFoundationPrompt: hardRule,
      chapterMission: {
        chapterOrder: fixture.targetChapter.order,
        chapterTitle: fixture.targetChapter.title,
        objective: fixture.targetChapter.objective,
        expectation: fixture.targetChapter.objective,
        planRole: "transition",
        targetWordCount: fixture.targetChapter.targetWordCount,
        mustAvoid: [hardRule],
        mustAdvance: ["核对旧门牌并保持平静收尾"],
        mustPreserve: [hardRule],
        riskNotes: ["不得将第2章已扔进河里的钥匙重新放回口袋"],
        hookTarget: "平静留白，等待次日去居委会查档案",
      },
      bookContract: {
        title: fixture.novel.title,
        genre: fixture.genre,
        sellingPoint: "温情克制的老街生活流",
        first30ChapterPromise: hardRule,
        narrativePov: "limited-third-person",
        readingPromise: hardRule,
        protagonistFantasy: "在老街日常里拼回记忆碎片",
        coreSellingPoint: "温情克制的老街生活流",
        chapter3Payoff: "",
        chapter10Payoff: "",
        chapter30Payoff: "",
        escalationLadder: "",
        relationshipMainline: "",
        activeMilestonePayoffs: [],
      },
      participants: [
        {
          id: "char-linqing",
          name: "林青",
          role: "主角",
          currentGoal: "辨认老屋门牌并平静决定明日去居委会查旧档案",
          currentState: "第2章已把铜钥匙扔进护城河",
          personality: "克制、细心",
        },
      ],
      openConflictSummaries: [],
      payoffDirectives: [],
      recentChapterSummaries: [`第2章 河边的铁桥：${c2.excerpt}`],
      previousChapterTail: c2.excerpt,
      previousChapterContent: null,
      ragFacts: [`${c2.title}：${c2.excerpt}`],
      characterHardFacts: [
        {
          name: "林青",
          role: "主角",
          currentState: "第2章已把铜钥匙扔进护城河，身上没有钥匙",
          prohibitions: ["不得凭空在口袋里摸出第2章已扔进河里的铜钥匙"],
        },
      ],
      characterBehaviorGuides: [],
      activeRelationStages: [],
      pendingCandidateGuards: [],
      worldRules: [hardRule],
      styleConstraints: [hardRule],
      continuationConstraints: [],
      completedMilestones: [],
      recentScenePatterns: [],
      volumeWindow: null,
      styleContract: null,
      ledgerSummary: null,
      ledgerUrgentItems: [],
      ledgerOverdueItems: [],
      ledgerPendingItems: [],
      characterResourceContext: null,
      characterDynamics: null,
      chapterBoundary: {
        exclusiveEvent: "林青辨认老屋门牌后平静离开",
        entryState: "林青雨中来到老屋门前，口袋里没有钥匙",
        endingState: "林青记下门牌号，决定次日去居委会查档案",
        nextChapterEntryState: "次日清晨前往居委会档案室",
        allowedRevealLevel: 1,
        doNotCross: [hardRule],
        protectedReveals: ["不得提前揭露第20章邮差藏备用钥匙的真相"],
      },
      protectedSecrets: ["第20章邮差藏有备用钥匙"],
      chapterStateGoal: {
        summary: "林青辨认老屋门牌后平静决定次日查旧档案",
        targetConflicts: [],
        targetRelationships: [],
        targetPayoffs: ["保持现实题材安静收尾"],
        stateChanges: ["记下褪色门牌号"],
      },
    },
  };
}

async function seedRainNovels() {
  await prisma.directorNextArtifact.deleteMany({
    where: { novelId: { in: [fixture.novel.id, fixture.crossBookControl.novelId] } },
  });
  await prisma.chapter.deleteMany({
    where: { novelId: { in: [fixture.novel.id, fixture.crossBookControl.novelId] } },
  });
  await prisma.novel.deleteMany({
    where: { id: { in: [fixture.novel.id, fixture.crossBookControl.novelId] } },
  });

  await prisma.novel.create({
    data: {
      id: fixture.novel.id,
      title: fixture.novel.title,
      writingLanguage: fixture.novel.writingLanguage,
    },
  });
  await prisma.chapter.createMany({
    data: [
      {
        id: fixture.targetChapter.chapterId,
        novelId: fixture.novel.id,
        title: fixture.targetChapter.title,
        order: fixture.targetChapter.order,
        targetWordCount: fixture.targetChapter.targetWordCount,
        content: "",
      },
      {
        id: fixture.targetChapter.siblingChapterId,
        novelId: fixture.novel.id,
        title: "第5章 居委会档案室",
        order: 5,
        targetWordCount: 600,
        content: "",
      },
    ],
  });

  await prisma.novel.create({
    data: {
      id: fixture.crossBookControl.novelId,
      title: fixture.crossBookControl.title,
      writingLanguage: "zh-CN",
    },
  });
  await prisma.chapter.create({
    data: {
      id: fixture.crossBookControl.chapterId,
      novelId: fixture.crossBookControl.novelId,
      title: "第4章 晴日信件",
      order: fixture.crossBookControl.chapterOrder,
      targetWordCount: 600,
      content: fixture.crossBookControl.marker,
    },
  });
}

function flattenMessages(messages) {
  return (messages ?? [])
    .map((m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? "")))
    .join("\n---\n");
}

test("F0.3 baseline: rain-mailbox triggers writer_draft + writer_extend on mock transport and records current receipt overwrite", async () => {
  await seedRainNovels();

  const capturedCalls = [];
  const receiptWrites = [];
  const origResolveModel = modelRouter.resolveModel;
  const origUpsert = prisma.directorNextArtifact.upsert;

  // Track real async SQLite receipt writes so we wait deterministically without fixed sleeps.
  prisma.directorNextArtifact.upsert = function wrappedUpsert(args) {
    const p = origUpsert.call(this, args);
    if (args?.create?.type === CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE) {
      receiptWrites.push(p);
    }
    return p;
  };

  modelRouter.resolveModel = async () => ({
    provider: "offline_mock",
    model: "rain-mailbox-stub",
    temperature: 0.7,
    maxTokens: 2048,
    routeMaxTokens: 2048,
  });

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => ({
    async *stream(messages) {
      const idx = capturedCalls.length;
      const text = flattenMessages(messages);
      const output = idx === 0
        ? fixture.mockTransport.writerDraft.output
        : fixture.mockTransport.writerExtend.output;
      capturedCalls.push({ kind: "stream", idx, text, output });
      yield { content: output };
    },
    async invoke(messages) {
      const idx = capturedCalls.length;
      const text = flattenMessages(messages);
      const output = idx === 0
        ? fixture.mockTransport.writerDraft.output
        : fixture.mockTransport.writerExtend.output;
      capturedCalls.push({ kind: "invoke", idx, text, output });
      return { content: output };
    },
  }));

  const savedDrafts = [];
  try {
    const graph = new ChapterWritingGraph({
      enforceOpeningDiversity: async (_novelId, _order, _title, content) => ({
        content,
        rewritten: false,
        maxSimilarity: 0,
      }),
      saveDraftAndArtifacts: async (_novelId, _chapterId, content, state) => {
        savedDrafts.push({ content, state });
      },
      logInfo: () => {},
      logWarn: () => {},
    });

    const contextPackage = buildRainMailboxContextPackage();
    const result = await graph.createChapterStream({
      novelId: fixture.novel.id,
      novelTitle: fixture.novel.title,
      chapter: {
        id: fixture.targetChapter.chapterId,
        title: fixture.targetChapter.title,
        order: fixture.targetChapter.order,
        targetWordCount: fixture.targetChapter.targetWordCount,
      },
      contextPackage,
      options: { provider: "offline_mock", model: "rain-mailbox-stub" },
    });

    let streamedDraft = "";
    for await (const chunk of result.stream) {
      streamedDraft += typeof chunk.content === "string" ? chunk.content : "";
    }
    const done = await result.onDone(streamedDraft);
    await Promise.all(receiptWrites);

    // 1. Exactly 2 real transport calls: writer_draft + writer_extend on novel.chapter.writer
    assert.equal(capturedCalls.length, 2, "expected 2 transport invocations (writer_draft + writer_extend)");
    assert.ok(capturedCalls[0].text.includes("RAIN_KEY_02"), "writer_draft must receive RAIN_KEY_02 source excerpt");
    assert.ok(capturedCalls[0].text.includes("禁止") || capturedCalls[0].text.includes("严禁"), "hard rule must survive in writer_draft");
    assert.ok(!capturedCalls[0].text.includes("RAIN_SECRET_20"), "future marker RAIN_SECRET_20 must not enter writer_draft");
    assert.ok(!capturedCalls[1].text.includes("RAIN_SECRET_20"), "future marker RAIN_SECRET_20 must not enter writer_extend");
    assert.ok(!capturedCalls[0].text.includes(fixture.crossBookControl.marker), "cross-book marker must never enter rain-a");

    // 2. Extended draft actually merged both parts
    assert.ok(done.finalContent.includes("铜钥匙"), "merged output should include extended content");
    assert.equal(savedDrafts.length, 1);

    // 3. Baseline observation on 29e155a5: 2 receipt upserts target the same single row,
    // so readChapterContextDeliveryReceipt only retains the latest stage (writer_extend).
    // PR 4 (F1.3) will upgrade this to retain per-invocation receipts while preserving this summary API.
    assert.equal(receiptWrites.length, 2, "expected 2 async receipt writes for draft + extend");
    const receipt = await readChapterContextDeliveryReceipt(fixture.novel.id, fixture.targetChapter.chapterId);
    assert.ok(receipt, "receipt should be persisted in SQLite");
    assert.equal(receipt.promptId, "novel.chapter.writer");
    assert.equal(receipt.stage, "writer_extend");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    modelRouter.resolveModel = origResolveModel;
    prisma.directorNextArtifact.upsert = origUpsert;
  }
});

test("F0.3 baseline: controlled out-of-order receipt completion demonstrates late-writer overwrite risk", async () => {
  await seedRainNovels();

  const gateDraft = createDeferred();
  const draftStarted = createDeferred();
  const origUpsert = prisma.directorNextArtifact.upsert;
  let callIndex = 0;

  prisma.directorNextArtifact.upsert = async function gatedUpsert(args) {
    const current = callIndex++;
    if (current === 0) {
      draftStarted.resolve();
      await gateDraft.promise;
    }
    return origUpsert.call(this, args);
  };

  try {
    const draftWrite = recordChapterContextDeliveryReceipt({
      novelId: fixture.novel.id,
      chapterId: fixture.targetChapter.chapterId,
      promptId: "novel.chapter.writer",
      promptVersion: "v1",
      stage: "writer_draft",
      selectedBlocks: [{ id: "rag_key_02", group: "rag_context", content: "RAIN_KEY_02" }],
      droppedBlockIds: [],
      summarizedBlockIds: [],
    });
    await draftStarted.promise;

    const extendWrite = recordChapterContextDeliveryReceipt({
      novelId: fixture.novel.id,
      chapterId: fixture.targetChapter.chapterId,
      promptId: "novel.chapter.writer",
      promptVersion: "v1",
      stage: "writer_extend",
      selectedBlocks: [{ id: "current_draft_excerpt", group: "current_draft_excerpt", content: "tail" }],
      droppedBlockIds: ["rag_key_02"],
      summarizedBlockIds: [],
      allBlockGroupsById: new Map([["rag_key_02", "rag_context"]]),
    });
    await extendWrite;

    // Release delayed draft write after extend has already committed
    gateDraft.resolve();
    await draftWrite;

    const receipt = await readChapterContextDeliveryReceipt(fixture.novel.id, fixture.targetChapter.chapterId);
    assert.ok(receipt);
    // Baseline fact before F1.3 fix: late-arriving writer_draft overwrites writer_extend on single-row upsert.
    assert.equal(receipt.stage, "writer_draft");
  } finally {
    prisma.directorNextArtifact.upsert = origUpsert;
  }
});

test("F0.3 + F0.4 counterexamples: manual edit protection, sibling chapter/cross-book isolation, legacy receipt, and diagnostic write failure", async () => {
  await seedRainNovels();

  // 1. Human edit r2 must not be overwritten by stale AI write carrying r1 content hash
  const lifecycle = new ChapterLifecycleService();
  const r1Content = `${fixture.mockTransport.writerDraft.output}\n\n${fixture.mockTransport.writerExtend.output}`;
  await lifecycle.saveWorkingContent({
    novelId: fixture.novel.id,
    chapterId: fixture.targetChapter.chapterId,
    content: r1Content,
    generationState: "drafted",
  });
  const r1Hash = hashChapterContent(r1Content);

  // Author edits chapter to r2
  const editedAt = new Date();
  await prisma.chapter.update({
    where: { id: fixture.targetChapter.chapterId },
    data: {
      content: fixture.authorManualEdit.content,
      authorProvenance: "human_edited",
      humanEditedAt: editedAt,
    },
  });

  await assert.rejects(
    lifecycle.saveWorkingContent({
      novelId: fixture.novel.id,
      chapterId: fixture.targetChapter.chapterId,
      content: "迟到的旧候选稿",
      generationState: "repaired",
      expectedContentHash: r1Hash,
    }),
    (err) => err instanceof ChapterContentVersionConflictError,
  );
  const persistedChapter = await prisma.chapter.findUnique({ where: { id: fixture.targetChapter.chapterId } });
  assert.equal(persistedChapter.content, fixture.authorManualEdit.content, "human-edited r2 must remain authoritative");

  // 2. Counterexample A & B: same-book sibling chapter & different-book same chapter order are isolated
  await recordChapterContextDeliveryReceipt({
    novelId: fixture.novel.id,
    chapterId: fixture.targetChapter.chapterId,
    promptId: "novel.chapter.writer",
    promptVersion: "v1",
    stage: "writer_draft",
    selectedBlocks: [{ id: "c4_only", group: "rag_context", content: "RAIN_KEY_02" }],
    droppedBlockIds: [],
    summarizedBlockIds: [],
  });
  await recordChapterContextDeliveryReceipt({
    novelId: fixture.novel.id,
    chapterId: fixture.targetChapter.siblingChapterId,
    promptId: "novel.chapter.writer",
    promptVersion: "v1",
    stage: "writer_draft",
    selectedBlocks: [{ id: "c5_only", group: "rag_context", content: "SIBLING_C5" }],
    droppedBlockIds: [],
    summarizedBlockIds: [],
  });
  await recordChapterContextDeliveryReceipt({
    novelId: fixture.crossBookControl.novelId,
    chapterId: fixture.crossBookControl.chapterId,
    promptId: "novel.chapter.writer",
    promptVersion: "v1",
    stage: "writer_draft",
    selectedBlocks: [{ id: "b4_only", group: "rag_context", content: fixture.crossBookControl.marker }],
    droppedBlockIds: [],
    summarizedBlockIds: [],
  });

  const c4Receipt = await readChapterContextDeliveryReceipt(fixture.novel.id, fixture.targetChapter.chapterId);
  const c5Receipt = await readChapterContextDeliveryReceipt(fixture.novel.id, fixture.targetChapter.siblingChapterId);
  const b4Receipt = await readChapterContextDeliveryReceipt(fixture.crossBookControl.novelId, fixture.crossBookControl.chapterId);
  assert.deepEqual(c4Receipt.includedMaterials.map((m) => m.id), ["c4_only"]);
  assert.deepEqual(c5Receipt.includedMaterials.map((m) => m.id), ["c5_only"]);
  assert.deepEqual(b4Receipt.includedMaterials.map((m) => m.id), ["b4_only"]);

  // 3. Counterexample C: legacy receipt missing optional fields still parses safely
  const legacyId = `${fixture.novel.id}:${CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE}:${fixture.targetChapter.siblingChapterId}`;
  await prisma.directorNextArtifact.update({
    where: { id: legacyId },
    data: {
      contentRef: JSON.stringify({ chapterId: fixture.targetChapter.siblingChapterId }),
    },
  });
  const legacyRead = await readChapterContextDeliveryReceipt(fixture.novel.id, fixture.targetChapter.siblingChapterId);
  assert.ok(legacyRead);
  assert.equal(legacyRead.promptId, "novel.chapter.writer");
  assert.equal(legacyRead.promptVersion, "v1");
  assert.equal(legacyRead.stage, null);
  assert.deepEqual(legacyRead.includedMaterials, []);
  assert.deepEqual(legacyRead.omittedMaterials, []);

  // 4. Diagnostic write failure must not roll back saved chapter prose
  const origUpsert = prisma.directorNextArtifact.upsert;
  prisma.directorNextArtifact.upsert = async () => {
    throw new Error("simulated diagnostic storage failure");
  };
  try {
    await assert.rejects(
      recordChapterContextDeliveryReceipt({
        novelId: fixture.novel.id,
        chapterId: fixture.targetChapter.chapterId,
        promptId: "novel.chapter.writer",
        promptVersion: "v1",
        stage: "writer_draft",
        selectedBlocks: [],
        droppedBlockIds: [],
        summarizedBlockIds: [],
      }),
      /simulated diagnostic storage failure/,
    );
    const afterFailure = await prisma.chapter.findUnique({ where: { id: fixture.targetChapter.chapterId } });
    assert.equal(afterFailure.content, fixture.authorManualEdit.content, "diagnostic write failure must never roll back prose");
  } finally {
    prisma.directorNextArtifact.upsert = origUpsert;
  }
});
