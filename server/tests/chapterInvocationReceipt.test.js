require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const modelRouter = require("../dist/llm/modelRouter.js");
const { ChapterWritingGraph } = require("../dist/services/novel/chapterWritingGraph.js");
const { attachLLMUsageTracking, runWithCapturedInvocationChain } = require("../dist/llm/compatibility/index.js");
const routeFallbackSettings = require("../dist/llm/routeFallbackSettings.js");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
const { genreTreePrompt } = require("../dist/prompting/prompts/genre/genre.prompts.js");
const { buildChapterWriterContextBlocks } = require("../dist/prompting/prompts/novel/chapterLayeredContext.js");
const { buildChapterChangeReport } = require("../dist/app/director/workspace/chapterChangeReport.js");
const {
  CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE,
  CHAPTER_INVOCATION_RECEIPT_LOG_TYPE,
  recordChapterContextDeliveryReceipt,
  readChapterContextDeliveryReceipt,
  readChapterInvocationReceipts,
  diffChapterInvocationReceipts,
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

function trackMockClient(client) {
  if (typeof client.batch !== "function") {
    client.batch = async () => [];
  }
  return attachLLMUsageTracking(client, {
    provider: "offline_mock",
    model: "rain-mailbox-stub",
  });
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
    if (args?.create?.type === CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE
      || args?.create?.type === CHAPTER_INVOCATION_RECEIPT_LOG_TYPE) {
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

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => trackMockClient({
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

    // 3. F1.3 target assertions: both invocations (writer_draft + writer_extend) are preserved
    // with distinct invocationId, fingerprints & sanitized diff, while legacy summary stays compatible.
    assert.ok(receiptWrites.length >= 2, "expected receipt writes for draft + extend");
    // Wait a tick for summary reconciliation upserts triggered after log upserts.
    await new Promise((resolve) => setImmediate(resolve));
    await Promise.all(receiptWrites);

    const detailed = await readChapterInvocationReceipts(fixture.novel.id, fixture.targetChapter.chapterId);
    assert.equal(detailed.length, 2, "expected 2 detailed invocation receipts (writer_draft + writer_extend)");
    assert.deepEqual(detailed.map((item) => item.stage), ["writer_draft", "writer_extend"]);
    assert.notEqual(detailed[0].invocationId, detailed[1].invocationId);
    assert.ok(detailed[0].chainId, "draft receipt must capture a real chainId");
    assert.equal(detailed[0].chainId, detailed[1].chainId, "draft and extend must share one chain");
    assert.equal(detailed[0].attemptNumber, 1);
    assert.equal(detailed[1].attemptNumber, 2);
    assert.equal(detailed[1].parentInvocationId, detailed[0].invocationId);
    assert.ok(detailed[0].contextFingerprint.length > 0);
    assert.ok(detailed[1].contextFingerprint.length > 0);

    const diff = diffChapterInvocationReceipts(detailed[0], detailed[1]);
    assert.equal(diff.stageChange, "writer_draft -> writer_extend");
    assert.ok(diff.addedMaterialIds.includes("current_draft_excerpt"), "extend must show added current_draft_excerpt");

    const receipt = await readChapterContextDeliveryReceipt(fixture.novel.id, fixture.targetChapter.chapterId);
    assert.ok(receipt, "compatible summary receipt should be persisted in SQLite");
    assert.equal(receipt.promptId, "novel.chapter.writer");
    assert.equal(receipt.stage, "writer_extend");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    modelRouter.resolveModel = origResolveModel;
    prisma.directorNextArtifact.upsert = origUpsert;
  }
});

test("F1.3 target: out-of-order late writer_draft does not overwrite writer_extend summary, deduplicates invocationId, and tracks fallback attempts", async () => {
  await seedRainNovels();

  const gateDraft = createDeferred();
  const draftStarted = createDeferred();
  const origUpsert = prisma.directorNextArtifact.upsert;

  prisma.directorNextArtifact.upsert = async function gatedUpsert(args) {
    if (args?.create?.type === CHAPTER_INVOCATION_RECEIPT_LOG_TYPE && args?.create?.scope?.endsWith(":inv-draft-1")) {
      draftStarted.resolve();
      await gateDraft.promise;
    }
    return origUpsert.call(this, args);
  };

  try {
    const draftWrite = recordChapterContextDeliveryReceipt({
      novelId: fixture.novel.id,
      chapterId: fixture.targetChapter.chapterId,
      invocationId: "inv-draft-1",
      chainId: "chain-rain-c4",
      attemptNumber: 1,
      promptId: "novel.chapter.writer",
      promptVersion: "v12",
      stage: "writer_draft",
      provider: "primary-p",
      model: "primary-m",
      selectedBlocks: [{ id: "rag_key_02", group: "rag_context", content: "RAIN_KEY_02" }],
      droppedBlockIds: [],
      summarizedBlockIds: [],
    });
    await draftStarted.promise;

    const extendWrite = recordChapterContextDeliveryReceipt({
      novelId: fixture.novel.id,
      chapterId: fixture.targetChapter.chapterId,
      invocationId: "inv-extend-1",
      chainId: "chain-rain-c4",
      parentInvocationId: "inv-draft-1",
      attemptNumber: 1,
      promptId: "novel.chapter.writer",
      promptVersion: "v12",
      stage: "writer_extend",
      provider: "primary-p",
      model: "primary-m",
      selectedBlocks: [{ id: "current_draft_excerpt", group: "current_draft_excerpt", content: "tail" }],
      droppedBlockIds: ["rag_key_02"],
      summarizedBlockIds: [],
      allBlockGroupsById: new Map([["rag_key_02", "rag_context"]]),
    });
    await extendWrite;

    // Release delayed draft write after extend has already committed
    gateDraft.resolve();
    await draftWrite;

    // Duplicate completion of same invocationId must be idempotent
    await recordChapterContextDeliveryReceipt({
      novelId: fixture.novel.id,
      chapterId: fixture.targetChapter.chapterId,
      invocationId: "inv-extend-1",
      chainId: "chain-rain-c4",
      parentInvocationId: "inv-draft-1",
      attemptNumber: 1,
      promptId: "novel.chapter.writer",
      promptVersion: "v12",
      stage: "writer_extend",
      provider: "primary-p",
      model: "primary-m",
      selectedBlocks: [{ id: "current_draft_excerpt", group: "current_draft_excerpt", content: "tail" }],
      droppedBlockIds: ["rag_key_02"],
      summarizedBlockIds: [],
      allBlockGroupsById: new Map([["rag_key_02", "rag_context"]]),
    });

    // Controlled fallback attempt (failed attempt + fallback succeeded attempt)
    await recordChapterContextDeliveryReceipt({
      novelId: fixture.novel.id,
      chapterId: fixture.targetChapter.chapterId,
      invocationId: "inv-fallback-fail",
      chainId: "chain-rain-c4",
      attemptNumber: 1,
      promptId: "novel.chapter.writer",
      promptVersion: "v12",
      stage: "writer_extend",
      provider: "primary-p",
      model: "primary-m",
      status: "failed",
      errorSummary: "HTTP 503 Authorization: Bearer secret_token_xyz",
      selectedBlocks: [],
      droppedBlockIds: [],
      summarizedBlockIds: [],
    });
    await recordChapterContextDeliveryReceipt({
      novelId: fixture.novel.id,
      chapterId: fixture.targetChapter.chapterId,
      invocationId: "inv-fallback-ok",
      chainId: "chain-rain-c4",
      parentInvocationId: "inv-fallback-fail",
      attemptNumber: 2,
      promptId: "novel.chapter.writer",
      promptVersion: "v12",
      stage: "writer_extend",
      provider: "fallback-p",
      model: "fallback-m",
      fallbackUsed: true,
      status: "completed",
      selectedBlocks: [{ id: "current_draft_excerpt", group: "current_draft_excerpt", content: "tail" }],
      droppedBlockIds: [],
      summarizedBlockIds: [],
    });

    const summary = await readChapterContextDeliveryReceipt(fixture.novel.id, fixture.targetChapter.chapterId);
    assert.ok(summary);
    assert.equal(summary.stage, "writer_extend", "late writer_draft must NOT overwrite newer writer_extend summary");

    const detailed = await readChapterInvocationReceipts(fixture.novel.id, fixture.targetChapter.chapterId);
    assert.equal(detailed.length, 4, "2 original + 2 fallback attempts (duplicate inv-extend-1 deduplicated)");
    const failedEntry = detailed.find((item) => item.invocationId === "inv-fallback-fail");
    const fallbackEntry = detailed.find((item) => item.invocationId === "inv-fallback-ok");
    assert.equal(failedEntry.status, "failed");
    assert.ok(!failedEntry.errorSummary.includes("secret_token_xyz"), "secret in errorSummary must be redacted");
    assert.equal(fallbackEntry.fallbackUsed, true);
    assert.equal(fallbackEntry.attemptNumber, 2);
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

test("F1.3 Positive: drafting + expansion + fallback retry = 3 transports, same chain, contentHash fingerprints, cache/reject add 0", async () => {
  await seedRainNovels();
  const novelId = fixture.novel.id;
  const chapterId = fixture.targetChapter.chapterId;
  const chainId = "chain-draft-extend-fallback";
  let transportCount = 0;

  const draft = await recordChapterContextDeliveryReceipt({
    novelId,
    chapterId,
    invocationId: "inv-pos-draft",
    chainId,
    attemptNumber: 1,
    promptId: "novel.chapter.writer",
    promptVersion: "v12",
    stage: "writer_draft",
    provider: "primary",
    model: "m1",
    selectedBlocks: [{ id: "rag_key_02", group: "rag_context", content: "A" }],
    droppedBlockIds: [],
    summarizedBlockIds: [],
  });
  transportCount += 1;

  const extend = await recordChapterContextDeliveryReceipt({
    novelId,
    chapterId,
    invocationId: "inv-pos-extend",
    chainId,
    parentInvocationId: "inv-pos-draft",
    attemptNumber: 1,
    promptId: "novel.chapter.writer",
    promptVersion: "v12",
    stage: "writer_extend",
    provider: "primary",
    model: "m1",
    selectedBlocks: [{ id: "rag_key_02", group: "rag_context", content: "B" }],
    droppedBlockIds: [],
    summarizedBlockIds: [],
  });
  transportCount += 1;

  const fallback = await recordChapterContextDeliveryReceipt({
    novelId,
    chapterId,
    invocationId: "inv-pos-fallback",
    chainId,
    parentInvocationId: "inv-pos-extend",
    attemptNumber: 2,
    promptId: "novel.chapter.writer",
    promptVersion: "v12",
    stage: "writer_extend",
    provider: "fallback",
    model: "m2",
    fallbackUsed: true,
    selectedBlocks: [{ id: "rag_key_02", group: "rag_context", content: "B" }],
    droppedBlockIds: [],
    summarizedBlockIds: [],
  });
  transportCount += 1;

  assert.equal(transportCount, 3);
  assert.ok(draft.includedMaterials[0].contentHash);
  assert.ok(extend.includedMaterials[0].contentHash);
  assert.notEqual(draft.includedMaterials[0].contentHash, extend.includedMaterials[0].contentHash, "equal-length A/B must differ by contentHash");
  assert.equal(fallback.includedMaterials[0].contentHash, extend.includedMaterials[0].contentHash);

  const detailed = await readChapterInvocationReceipts(novelId, chapterId);
  const chainEntries = detailed.filter((item) => item.chainId === chainId);
  assert.equal(chainEntries.length, 3, "draft + extend + fallback must share one chain with 3 entries");
  assert.deepEqual(new Set(chainEntries.map((item) => item.chainId)), new Set([chainId]));

  // Cache hit / author-rejected candidate / decision replay must not add transport or receipt rows.
  const beforeReplayCount = (await readChapterInvocationReceipts(novelId, chapterId)).length;
  const { replayChapterDecision } = require("../scripts/writing-eval/replay.cjs");
  const replay = replayChapterDecision({
    content: "author-rejected-candidate",
    runtimePackage: {
      audit: { score: { overall: 90 }, hasBlockingIssues: false, openIssues: [], reports: [] },
      context: { styleContext: null },
      meta: { shouldPauseForAcceptance: false, repairDirectives: [] },
      obligationCoverage: { missing: [] },
    },
    baselinePolicy: { qualityThreshold: 80, autoRepair: false, repairMode: "detect_only", maxRetries: 0, executionCostMode: "balanced" },
  });
  assert.equal(replay.modelCalls, 0);
  assert.equal(replay.officialWrites, 0);
  const afterReplayCount = (await readChapterInvocationReceipts(novelId, chapterId)).length;
  assert.equal(afterReplayCount, beforeReplayCount, "replay / author-reject must not double-bill or add receipts");
});

test("F1.3 chain capture: drafting + expansion + fallback retry share one chain through real transport identity", async () => {
  await seedRainNovels();
  const novelId = fixture.novel.id;
  const chapterId = fixture.targetChapter.chapterId;
  await prisma.directorNextArtifact.deleteMany({
    where: { novelId, type: { in: [CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE, CHAPTER_INVOCATION_RECEIPT_LOG_TYPE] } },
  });

  const origResolveModel = modelRouter.resolveModel;
  modelRouter.resolveModel = async () => ({
    provider: "offline_mock",
    model: "rain-mailbox-stub",
    temperature: 0.7,
    maxTokens: 2048,
    routeMaxTokens: 2048,
  });

  let transportCount = 0;
  promptRunner.setPromptRunnerLLMFactoryForTests(async () => trackMockClient({
    async *stream() {
      transportCount += 1;
      const output = transportCount === 1
        ? fixture.mockTransport.writerDraft.output
        : fixture.mockTransport.writerExtend.output;
      yield { content: output };
    },
    async invoke() {
      transportCount += 1;
      return { content: fixture.mockTransport.writerExtend.output };
    },
  }));

  try {
    const graph = new ChapterWritingGraph({
      enforceOpeningDiversity: async (_novelId, _order, _title, content) => ({
        content,
        rewritten: false,
        maxSimilarity: 0,
      }),
      saveDraftAndArtifacts: async () => {},
      logInfo: () => {},
      logWarn: () => {},
    });
    const result = await graph.createChapterStream({
      novelId,
      novelTitle: fixture.novel.title,
      chapter: {
        id: chapterId,
        title: fixture.targetChapter.title,
        order: fixture.targetChapter.order,
        targetWordCount: fixture.targetChapter.targetWordCount,
      },
      contextPackage: buildRainMailboxContextPackage(),
      options: { provider: "offline_mock", model: "rain-mailbox-stub" },
    });
    let streamedDraft = "";
    for await (const chunk of result.stream) {
      streamedDraft += typeof chunk.content === "string" ? chunk.content : "";
    }
    await result.onDone(streamedDraft);
    await new Promise((resolve) => setImmediate(resolve));

    const afterWriter = await readChapterInvocationReceipts(novelId, chapterId);
    assert.equal(afterWriter.length, 2, "draft + extend must record two real transport receipts");
    const chain = {
      id: afterWriter[1].chainId,
      next: afterWriter[1].attemptNumber,
      parentId: afterWriter[1].invocationId,
    };
    assert.ok(chain.id);

    await runWithCapturedInvocationChain(chain, () => promptRunner.runTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: {
        novelTitle: fixture.novel.title,
        chapterOrder: fixture.targetChapter.order,
        chapterTitle: fixture.targetChapter.title,
        mode: "draft",
      },
      contextBlocks: buildChapterWriterContextBlocks(buildRainMailboxContextPackage().chapterWriteContext),
      options: {
        provider: "offline_mock",
        model: "rain-mailbox-stub",
        novelId,
        chapterId,
        stage: "chapter_repair",
        triggerReason: "fallback_retry",
      },
    }));
    await new Promise((resolve) => setImmediate(resolve));

    const detailed = await readChapterInvocationReceipts(novelId, chapterId);
    assert.equal(transportCount, 3, "drafting + expansion + fallback retry must produce 3 transports");
    assert.equal(detailed.length, 3);
    assert.equal(new Set(detailed.map((item) => item.chainId)).size, 1);
    assert.deepEqual(detailed.map((item) => item.attemptNumber), [1, 2, 3]);
    assert.equal(detailed[2].parentInvocationId, detailed[1].invocationId);
    assert.notEqual(detailed[0].invocationId, detailed[2].invocationId);
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    modelRouter.resolveModel = origResolveModel;
  }
});

test("F1.3 capture: pre-transport failure must not reuse the previous invocation identity", async () => {
  await seedRainNovels();
  const novelId = fixture.novel.id;
  const chapterId = fixture.targetChapter.chapterId;
  await prisma.directorNextArtifact.deleteMany({
    where: { novelId, type: { in: [CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE, CHAPTER_INVOCATION_RECEIPT_LOG_TYPE] } },
  });

  const origResolveModel = modelRouter.resolveModel;
  modelRouter.resolveModel = async () => ({
    provider: "offline_mock",
    model: "rain-mailbox-stub",
    temperature: 0.7,
    maxTokens: 2048,
    routeMaxTokens: 2048,
  });

  let shouldFail = false;
  promptRunner.setPromptRunnerLLMFactoryForTests(async () => {
    if (shouldFail) {
      throw new Error("simulated resolve failure before transport");
    }
    return trackMockClient({
      async *stream() {
        yield { content: fixture.mockTransport.writerDraft.output };
      },
      async invoke() {
        return { content: fixture.mockTransport.writerDraft.output };
      },
    });
  });

  const writerRequest = {
    asset: chapterWriterPrompt,
    promptInput: {
      novelTitle: fixture.novel.title,
      chapterOrder: fixture.targetChapter.order,
      chapterTitle: fixture.targetChapter.title,
      mode: "draft",
    },
    contextBlocks: buildChapterWriterContextBlocks(buildRainMailboxContextPackage().chapterWriteContext),
    options: {
      provider: "offline_mock",
      model: "rain-mailbox-stub",
      novelId,
      chapterId,
      stage: "writer_draft",
      triggerReason: "chapter_initial_draft",
    },
  };

  try {
    await promptRunner.runTextPrompt(writerRequest);
    await new Promise((resolve) => setImmediate(resolve));
    const afterSuccess = await readChapterInvocationReceipts(novelId, chapterId);
    assert.equal(afterSuccess.length, 1);
    const successId = afterSuccess[0].invocationId;
    assert.ok(successId);

    shouldFail = true;
    await assert.rejects(() => promptRunner.runTextPrompt({
      ...writerRequest,
      options: { ...writerRequest.options, stage: "writer_extend", triggerReason: "length_recovery" },
    }), /simulated resolve failure before transport/);
    await new Promise((resolve) => setImmediate(resolve));

    const afterFailure = await readChapterInvocationReceipts(novelId, chapterId);
    assert.equal(afterFailure.length, 2);
    const failed = afterFailure.find((item) => item.status === "failed");
    const succeeded = afterFailure.find((item) => item.status === "completed");
    assert.ok(failed);
    assert.ok(succeeded);
    assert.equal(succeeded.invocationId, successId, "successful receipt must remain addressable");
    assert.notEqual(failed.invocationId, successId, "pre-transport failure must not reuse prior invocationId");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    modelRouter.resolveModel = origResolveModel;
  }
});

test("F1.3 change report sourceRoute points at the registered chapter workspace", () => {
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
  assert.equal(report.nextChapterBasis.actualDelivery.invocationAttempts[0].sourceRoute, "/novels/novel-1/chapters/ch-6");
});

async function waitForUsageRecords(models, expectedCount) {
  const started = Date.now();
  while (Date.now() - started < 3000) {
    const rows = await prisma.llmInvocationUsageRecord.findMany({
      where: { model: { in: models } },
      orderBy: { startedAt: "asc" },
    });
    if (rows.length >= expectedCount) return rows;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return prisma.llmInvocationUsageRecord.findMany({
    where: { model: { in: models } },
    orderBy: { startedAt: "asc" },
  });
}

function trackedLazyFallbackClient(model, streamImpl) {
  const client = {
    model,
    async invoke() {
      return { content: "unused" };
    },
    async batch() {
      return [];
    },
    async stream() {
      return streamImpl();
    },
  };
  return attachLLMUsageTracking(client, { provider: "openai", model });
}

test("F1.3 stream lazy fallback keeps the prompt chain and completed receipt points at the fallback transport", async () => {
  await seedRainNovels();
  const novelId = fixture.novel.id;
  const chapterId = fixture.targetChapter.chapterId;
  await prisma.directorNextArtifact.deleteMany({
    where: { novelId, type: { in: [CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE, CHAPTER_INVOCATION_RECEIPT_LOG_TYPE] } },
  });
  await prisma.llmInvocationUsageRecord.deleteMany({
    where: { model: { in: ["gpt-lazy-primary", "gpt-lazy-backup", "gpt-lazy-struct-primary", "gpt-lazy-struct-backup"] } },
  });

  const previousSettings = await routeFallbackSettings.getRouteFallbackSettings(true);
  await routeFallbackSettings.saveRouteFallbackSettings({
    enabled: true,
    healthCooldown: { enabled: false, failureThreshold: 3, cooldownMs: 60_000 },
    chains: {
      writer: [{ provider: "openai", model: "gpt-lazy-backup", requestProtocol: "openai_compatible" }],
      planner: [{ provider: "openai", model: "gpt-lazy-struct-backup", requestProtocol: "openai_compatible" }],
    },
  });

  const primaryFailure = () => Object.assign(new Error("503 upstream overloaded"), { status: 503 });
  promptRunner.setPromptRunnerLLMFactoryForTests(async (_provider, options = {}) => {
    const model = options.model ?? "gpt-lazy-primary";
    if (model === "gpt-lazy-backup") {
      return trackedLazyFallbackClient(model, async function* () {
        yield { content: fixture.mockTransport.writerDraft.output };
      });
    }
    if (model === "gpt-lazy-struct-backup") {
      return trackedLazyFallbackClient(model, async function* () {
        yield { content: JSON.stringify({ name: "都市", description: "都市题材", children: [] }) };
      });
    }
    return trackedLazyFallbackClient(model, async function* () {
      throw primaryFailure();
    });
  });

  try {
    const handle = await promptRunner.streamTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: {
        novelTitle: fixture.novel.title,
        chapterOrder: fixture.targetChapter.order,
        chapterTitle: fixture.targetChapter.title,
        mode: "draft",
      },
      contextBlocks: buildChapterWriterContextBlocks(buildRainMailboxContextPackage().chapterWriteContext),
      options: {
        provider: "openai",
        model: "gpt-lazy-primary",
        novelId,
        chapterId,
        stage: "writer_draft",
        triggerReason: "chapter_initial_draft",
      },
    });
    let text = "";
    for await (const chunk of handle.stream) {
      text += typeof chunk.content === "string" ? chunk.content : "";
    }
    await handle.complete;
    assert.equal(text, fixture.mockTransport.writerDraft.output);

    const usage = await waitForUsageRecords(["gpt-lazy-primary", "gpt-lazy-backup"], 2);
    assert.equal(usage.length, 2, "streamTextPrompt must record the failed primary and the backup transport");
    const primary = usage.find((row) => row.model === "gpt-lazy-primary");
    const backup = usage.find((row) => row.model === "gpt-lazy-backup");
    assert.ok(primary);
    assert.ok(backup);
    assert.equal(primary.status, "failed");
    assert.equal(backup.status, "completed");
    assert.equal(backup.chainId, primary.chainId, "lazy fallback must stay on the primary prompt chain");
    assert.deepEqual([primary.attemptNumber, backup.attemptNumber], [1, 2]);
    assert.equal(backup.parentInvocationId, primary.id);
    assert.notEqual(backup.chainId, backup.id, "fallback must not start an independent chain");

    await new Promise((resolve) => setImmediate(resolve));
    const receipts = await readChapterInvocationReceipts(novelId, chapterId);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].status, "completed");
    assert.equal(receipts[0].fallbackUsed, true);
    assert.equal(receipts[0].invocationId, backup.id, "completed receipt must point at the fallback transport");
    assert.notEqual(receipts[0].invocationId, primary.id, "completed receipt must not mark the failed primary as completed");
    assert.equal(receipts[0].chainId, primary.chainId);
    assert.equal(receipts[0].attemptNumber, 2);
    assert.equal(receipts[0].parentInvocationId, primary.id);

    const structured = await promptRunner.streamStructuredPrompt({
      asset: genreTreePrompt,
      promptInput: { prompt: "都市异能", retry: false, forceJson: true },
      options: { provider: "openai", model: "gpt-lazy-struct-primary" },
    });
    for await (const _chunk of structured.stream) {
      // Consume the lazy fallback stream.
    }
    await structured.complete;
    const structuredUsage = await waitForUsageRecords(["gpt-lazy-struct-primary", "gpt-lazy-struct-backup"], 3);
    assert.equal(structuredUsage.length, 3);
    const structPrimaryAttempts = structuredUsage.filter((row) => row.model === "gpt-lazy-struct-primary").sort((a, b) => a.attemptNumber - b.attemptNumber);
    assert.equal(structPrimaryAttempts.length, 2);
    const structPrimary = structPrimaryAttempts[0];
    const structPrimaryRetry = structPrimaryAttempts[1];
    const structBackup = structuredUsage.find((row) => row.model === "gpt-lazy-struct-backup");
    assert.ok(structPrimary);
    assert.ok(structPrimaryRetry);
    assert.ok(structBackup);
    assert.equal(structPrimary.status, "failed");
    assert.equal(structPrimaryRetry.status, "failed");
    assert.equal(structBackup.chainId, structPrimary.chainId);
    assert.deepEqual([structPrimary.attemptNumber, structPrimaryRetry.attemptNumber, structBackup.attemptNumber], [1, 2, 3]);
    assert.equal(structPrimaryRetry.parentInvocationId, structPrimary.id);
    assert.equal(structBackup.parentInvocationId, structPrimaryRetry.id);
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    await routeFallbackSettings.saveRouteFallbackSettings({
      enabled: previousSettings.enabled,
      healthCooldown: previousSettings.healthCooldown,
      chains: previousSettings.chains,
    });
    routeFallbackSettings.resetRouteFallbackSettingsCacheForTests();
  }
});
