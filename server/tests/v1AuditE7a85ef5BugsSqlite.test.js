require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { z } = require("zod");
const { prisma } = require("../dist/db/prisma.js");
const { registerNovelV1StudioRoutes } = require("../dist/modules/novel/production/http/novelV1StudioRoutes.js");
const editing = require("../dist/services/novel/editing/index.js");
const ctx = require("../dist/services/novel/context/index.js");
const reader = require("../dist/services/novel/reader/index.js");
const receipt = require("../dist/services/novel/runtime/chapterContextDeliveryReceipt.js");
const planGuard = require("../dist/services/novel/runtime/executionPlanGuard.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");

async function cleanupNovel(novelId) {
  await prisma.chapterSummary.deleteMany({ where: { novelId } });
  await prisma.chapterArtifactSyncCheckpoint.deleteMany({ where: { novelId } });
  await prisma.directorNextArtifact.deleteMany({ where: { novelId } });
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

function mkProposal(chapterId, id, from, to, content, opts = {}) {
  return {
    proposalId: id,
    pass: "language",
    priority: "p0",
    chapterId,
    chapterOrder: opts.chapterOrder ?? 1,
    chapterTitle: opts.chapterTitle ?? "第1章",
    sourceContentHash: ctx.computeProseHash(content),
    ...(opts.includeExactHash === false ? {} : { sourceExactContentHash: ctx.computeExactProseHash(content) }),
    targetQuote: from,
    replacementText: to,
    isWholeChapterRewrite: Boolean(opts.isWholeChapterRewrite),
    quoteVerified: true,
    quoteOccurrencesCount: 1,
    reason: "audit-regression",
    status: "pending",
    dependsOnChapterOrders: [],
  };
}

test("P0-1 D7 partial undo preserves stale invalidation; stacked batches & recomputed-then-undone stay stale; clean full undo clears", async () => {
  const novelId = "audit-fix-p0-1";
  const ch1 = `${novelId}-ch1`;
  const ch2 = `${novelId}-ch2`;
  const original = "First river. Second hill.";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "P0-1 Undo Stale" } });
  await prisma.chapter.createMany({
    data: [
      { id: ch1, novelId, order: 1, title: "第1章", content: original },
      { id: ch2, novelId, order: 2, title: "第2章", content: "Later text." },
    ],
  });

  const staleCount = () => prisma.chapterArtifactSyncCheckpoint.count({ where: { novelId, status: "stale" } });

  try {
    // 1. Two edits on same chapter -> partial undo of first must KEEP stale > 0; full undo clears to 0
    const batch1 = await editing.applySecondDraftProposals({
      novelId,
      proposals: [
        mkProposal(ch1, "a", "river", "lake", original),
        mkProposal(ch1, "b", "hill", "valley", original),
      ],
    });
    assert.deepEqual(batch1.appliedIds, ["a", "b"]);
    const afterApplyStale = await staleCount();
    assert.ok(afterApplyStale >= 3, `expected >= 3 stale markers, got ${afterApplyStale}`);

    const partial = await editing.undoSecondDraftReceipt({
      novelId,
      receipt: batch1.undoReceipt,
      proposalId: "a",
    });
    assert.deepEqual(partial.restoredProposalIds, ["a"]);
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1 } })).content, "First river. Second valley.");
    assert.ok((await staleCount()) >= 3, "partial undo with remaining active edit MUST NOT clear stale markers");

    const full = await editing.undoSecondDraftReceipt({ novelId, receipt: batch1.undoReceipt });
    assert.deepEqual(full.restoredProposalIds, ["b"]);
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1 } })).content, original);
    assert.equal(await staleCount(), 0, "clean full undo back to original baseline should clear stale markers");

    // 2. Stacked batches (B1 then B2): undoing B2 back to B1 MUST keep stale > 0 because B1 is still active
    const b1 = await editing.applySecondDraftProposals({
      novelId,
      proposals: [mkProposal(ch1, "b1", "river", "creek", original)],
    });
    const afterB1Text = (await prisma.chapter.findUnique({ where: { id: ch1 } })).content;
    const b2 = await editing.applySecondDraftProposals({
      novelId,
      proposals: [mkProposal(ch1, "b2", "hill", "ridge", afterB1Text)],
    });
    await editing.undoSecondDraftReceipt({ novelId, receipt: b2.undoReceipt });
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1 } })).content, afterB1Text);
    assert.ok((await staleCount()) > 0, "undoing stacked batch B2 while B1 remains active MUST keep stale > 0");
    await editing.undoSecondDraftReceipt({ novelId, receipt: b1.undoReceipt });
    assert.equal(await staleCount(), 0);

    // 3. Recomputed ONLY Ch 1's chapter_summary after edit (downstream Ch 2's chapter_summary,
    //    plus Ch 1's reader_memory & rag_chunk were NOT recomputed), then full undo ->
    //    ONLY Ch 1's chapter_summary MUST be re-marked stale, while un-recomputed Ch 2 chapter_summary,
    //    reader_memory & rag_chunk MUST be cleared cleanly!
    await prisma.chapterSummary.create({
      data: {
        novelId,
        chapterId: ch2,
        summary: "Downstream ch2 summary",
      },
    });
    const b3 = await editing.applySecondDraftProposals({
      novelId,
      proposals: [mkProposal(ch1, "b3", "river", "ocean", original)],
    });
    const staleBeforeRecompute = await prisma.chapterArtifactSyncCheckpoint.findMany({
      where: { novelId, status: "stale", artifactType: "derived_invalidation:chapter_summary" },
      select: { chapterId: true },
    });
    assert.deepEqual(
      staleBeforeRecompute.map((r) => r.chapterId).sort(),
      [ch1, ch2].sort(),
      "editing Ch 1 must mark both Ch 1 and downstream Ch 2 chapter_summary stale",
    );
    await ctx.clearDerivedArtifactInvalidation({
      novelId,
      chapterIds: [ch1],
      artifactKinds: ["chapter_summary"],
    });
    const staleBeforeUndo = await prisma.chapterArtifactSyncCheckpoint.findMany({
      where: { novelId, status: "stale" },
      select: { chapterId: true, artifactType: true },
    });
    assert.equal(staleBeforeUndo.some((r) => r.chapterId === ch1 && r.artifactType.endsWith(":chapter_summary")), false);
    assert.equal(staleBeforeUndo.some((r) => r.chapterId === ch2 && r.artifactType.endsWith(":chapter_summary")), true);
    assert.ok(staleBeforeUndo.length >= 3, "other un-recomputed kinds and downstream Ch 2 summary remain stale before undo");

    await editing.undoSecondDraftReceipt({ novelId, receipt: b3.undoReceipt });
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1 } })).content, original);
    const staleAfterUndo = await prisma.chapterArtifactSyncCheckpoint.findMany({
      where: { novelId, status: "stale" },
      select: { chapterId: true, artifactType: true, sourceType: true },
    });
    assert.equal(
      staleAfterUndo.some((r) => r.chapterId === ch1 && r.artifactType === "derived_invalidation:chapter_summary"),
      true,
      "recomputed Ch 1 chapter_summary MUST be re-marked stale after undoing prose back to original",
    );
    assert.equal(
      staleAfterUndo.some((r) => r.chapterId === ch2 && r.artifactType === "derived_invalidation:chapter_summary"),
      false,
      "un-recomputed downstream Ch 2 chapter_summary MUST be cleared cleanly on full undo",
    );
    assert.equal(
      staleAfterUndo.some((r) => r.artifactType === "derived_invalidation:reader_memory" || r.artifactType === "derived_invalidation:rag_chunk"),
      false,
      "un-recomputed reader_memory/rag_chunk should be cleared cleanly on full undo",
    );
    await prisma.chapterSummary.deleteMany({ where: { novelId } });

    // 4. Pre-existing unrelated stale marker (different contentHash) MUST be preserved on clean full undo
    await prisma.chapterArtifactSyncCheckpoint.deleteMany({ where: { novelId } });
    await prisma.chapterArtifactSyncCheckpoint.create({
      data: {
        novelId,
        chapterId: ch1,
        contentHash: "earlier-other-hash",
        artifactType: "derived_invalidation:rag_chunk",
        syncMode: "stale",
        status: "stale",
        sourceType: "change_impact_edit",
        sourceStage: "chapter_1",
        metadataJson: JSON.stringify({ sourceChapterId: ch1, artifactKind: "rag_chunk" }),
      },
    });
    const b4 = await editing.applySecondDraftProposals({
      novelId,
      proposals: [mkProposal(ch1, "b4", "river", "stream", original)],
    });
    await editing.undoSecondDraftReceipt({ novelId, receipt: b4.undoReceipt });
    const remainingPreExisting = await prisma.chapterArtifactSyncCheckpoint.findMany({
      where: { novelId, status: "stale", contentHash: "earlier-other-hash" },
    });
    assert.equal(remainingPreExisting.length, 1, "pre-existing unrelated stale marker must never be cleared");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P0-2 D7 multi-window session concurrency rejects stale window updates and preserves newer exclusions", async () => {
  const novelId = "audit-fix-p0-2";
  const ch1 = `${novelId}-ch1`;
  const original = "First river. Second hill.";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "P0-2 Session Guard" } });
  await prisma.chapter.create({ data: { id: ch1, novelId, order: 1, title: "第1章", content: original } });

  const mkPlan = (planId, proposal) => ({
    novelId,
    planId,
    summary: "test",
    proposals: [proposal],
    passesExecuted: ["language"],
    skippedPasses: [],
    rejectedUnverifiedCount: 0,
    createdAt: new Date().toISOString(),
  });

  try {
    const winA = await editing.persistSecondDraftPendingSession({
      novelId,
      plan: mkPlan("plan-A", mkProposal(ch1, "iA", "river", "lake", original)),
    });
    const winB = await editing.persistSecondDraftPendingSession({
      novelId,
      plan: mkPlan("plan-B", mkProposal(ch1, "iB", "hill", "valley", original)),
      excludedProposalIds: ["iB"],
    });

    // Old window A omits expectedSessionId but sends iA -> MUST reject 409 because iA is not in plan-B
    await assert.rejects(
      () => editing.updateSecondDraftPendingSession({ novelId, excludedProposalIds: ["iA"] }),
      (err) => err?.statusCode === 409,
    );

    // Old window A sends its stale expectedSessionId / expectedPlanId -> MUST reject 409
    await assert.rejects(
      () => editing.updateSecondDraftPendingSession({
        novelId,
        excludedProposalIds: [],
        expectedSessionId: winA.sessionId,
        expectedPlanId: winA.plan.planId,
        expectedUpdatedAt: winA.updatedAt,
      }),
      (err) => err?.statusCode === 409,
    );

    // Old window A attempts to clear newer session -> MUST reject 409
    await assert.rejects(
      () => editing.clearSecondDraftPendingSession(novelId, {
        expectedSessionId: winA.sessionId,
        expectedPlanId: winA.plan.planId,
      }),
      (err) => err?.statusCode === 409,
    );

    // Verify Window B's exclusion [iB] & skipped status remained completely untouched!
    const rereadB = await editing.readSecondDraftPendingSession(novelId);
    assert.equal(rereadB.plan.planId, "plan-B");
    assert.deepEqual(rereadB.excludedProposalIds, ["iB"]);
    assert.equal(rereadB.proposalStatuses.iB, "skipped");

    // Window B updating with matching expectedSessionId / planId / updatedAt succeeds cleanly
    const updatedB = await editing.updateSecondDraftPendingSession({
      novelId,
      excludedProposalIds: [],
      expectedSessionId: winB.sessionId,
      expectedPlanId: winB.plan.planId,
      expectedUpdatedAt: winB.updatedAt,
    });
    assert.deepEqual(updatedB.excludedProposalIds, []);
    assert.equal(updatedB.proposalStatuses.iB, "pending");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P1-1 D7 whole-chapter rewrite & apply reject whitespace, indentation, CRLF, and lock changes", async () => {
  const novelId = "audit-fix-p1-1";
  const ch1 = `${novelId}-ch1`;
  const original = "First river.\nSecond hill.";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "P1-1 Exact Hash" } });
  await prisma.chapter.create({ data: { id: ch1, novelId, order: 1, title: "第1章", content: original } });

  try {
    // Prepare both service candidate (with sourceExactContentHash) and legacy synthetic rewrite (without sourceExactContentHash)
    const prepared = await editing.prepareSafeChapterRewriteCandidate({
      novelId,
      chapterId: ch1,
      candidateContent: "Prior rewrite.",
      reason: "test",
    });
    assert.equal(prepared.ok, true);
    const legacyRewriteProp = mkProposal(ch1, "legacy-rw", original, "Legacy rewrite.", original, {
      isWholeChapterRewrite: true,
      includeExactHash: false,
    });

    // 1. Leading fullwidth indentation + trailing blank lines -> BOTH must be rejected
    const indented = `\u3000\u3000${original}\n\n`;
    await prisma.chapter.update({ where: { id: ch1 }, data: { content: indented, authorProvenance: "human_edited" } });
    const r1 = await editing.applySecondDraftProposals({ novelId, proposals: [prepared.proposal] });
    assert.deepEqual(r1.appliedIds, []);
    assert.equal(r1.failedItems.length, 1);

    const r2 = await editing.applySecondDraftProposals({ novelId, proposals: [legacyRewriteProp] });
    assert.deepEqual(r2.appliedIds, []);
    assert.equal(r2.failedItems.length, 1);
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1 } })).content, indented);

    // 2. CRLF line-ending change -> rejected
    const crlf = original.replace(/\n/g, "\r\n");
    await prisma.chapter.update({ where: { id: ch1 }, data: { content: crlf } });
    const r3 = await editing.applySecondDraftProposals({ novelId, proposals: [prepared.proposal] });
    assert.deepEqual(r3.appliedIds, []);

    // 3. Human lock -> rejected even on exact original prose
    await prisma.chapter.update({ where: { id: ch1 }, data: { content: original, authorProvenance: "human_locked" } });
    const r4 = await editing.applySecondDraftProposals({ novelId, proposals: [prepared.proposal] });
    assert.deepEqual(r4.appliedIds, []);

    // 4. Exact unmodified unlocked prose -> succeeds, and formatting edit after apply blocks blind undo
    await prisma.chapter.update({ where: { id: ch1 }, data: { content: original, authorProvenance: "ai_generated" } });
    const ok = await editing.applySecondDraftProposals({ novelId, proposals: [prepared.proposal] });
    assert.deepEqual(ok.appliedIds, [prepared.proposal.proposalId]);
    await prisma.chapter.update({ where: { id: ch1 }, data: { content: `\u3000\u3000Prior rewrite.\n\n` } });
    const undoBlocked = await editing.undoSecondDraftReceipt({ novelId, receipt: ok.undoReceipt });
    assert.deepEqual(undoBlocked.restoredProposalIds, []);
    assert.equal(undoBlocked.blockedItems.length, 1);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P1-2 D1 concurrent chapter edit during cold-read marks immediate response stale & late read never clobbers fresher memory", async () => {
  const novelId = "audit-fix-p1-2";
  const ch1 = `${novelId}-ch1`;
  const ch2 = `${novelId}-ch2`;
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "P1-2 Reader Concurrency" } });
  await prisma.chapter.createMany({
    data: [
      { id: ch1, novelId, order: 1, title: "第1章", content: "Original chapter 1 prose." },
      { id: ch2, novelId, order: 2, title: "第2章", content: "Original chapter 2 prose." },
    ],
  });

  try {
    // 1. Edit Ch 1 while reader LLM is in flight -> immediate response & curve & persisted memories all show stale=true
    promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
      await prisma.chapter.update({ where: { id: ch1 }, data: { content: "Author changed Ch 1 mid-read." } });
      return {
        data: {
          understoodEvents: ["Read old Ch 1"],
          openQuestions: [],
          speculationsAndMisunderstandings: [],
          characterImpressions: [],
          memorableMoments: [],
          emotionalShift: "平稳",
          fatigueLevel: 2,
          fatigueReasons: [],
          continueReadingInterest: 75,
          continueReadingReason: "ok",
          observations: [],
          editorStructuralNotes: [],
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    });

    const reading = await reader.runIndependentReaderColdRead({
      novelId,
      toChapterOrder: 1,
      persona: "target_reader",
      includeCurveDiagnosis: false,
    });
    const saved = await reader.loadPersistedReaderMemories({ novelId, persona: "target_reader" });
    assert.deepEqual(reading.staleChapterOrders, [1]);
    assert.deepEqual(reading.chapterMemories.map((m) => m.stale), [true]);
    assert.deepEqual(reading.readingCurve.map((p) => p.stale), [true]);
    assert.deepEqual(saved.map((m) => m.stale), [true]);

    // 2. Fresh read on new Ch 1 persists fresh memory; late stale read must NOT clobber it!
    promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
      data: {
        understoodEvents: ["Fresh read of updated Ch 1"],
        openQuestions: [],
        speculationsAndMisunderstandings: [],
        characterImpressions: [],
        memorableMoments: [],
        emotionalShift: "清晰",
        fatigueLevel: 1,
        fatigueReasons: [],
        continueReadingInterest: 88,
        continueReadingReason: "fresh",
        observations: [],
        editorStructuralNotes: [],
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    }));
    const freshReading = await reader.runIndependentReaderColdRead({
      novelId,
      toChapterOrder: 1,
      persona: "target_reader",
      includeCurveDiagnosis: false,
    });
    assert.deepEqual(freshReading.staleChapterOrders, []);
    assert.deepEqual(freshReading.chapterMemories.map((m) => m.stale), [false]);

    // Simulate late slow request returning old Ch 1 reading AFTER fresh read already persisted
    const { persistReaderMemories } = require("../dist/services/novel/reader/readerMemoryStore.js");
    await persistReaderMemories(novelId, [reading.chapterMemories[0]], {
      currentHashesByOrder: { 1: ctx.computeProseHash("Author changed Ch 1 mid-read.") },
    });
    const afterLate = await reader.loadPersistedReaderMemories({ novelId, persona: "target_reader" });
    assert.equal(afterLate[0].stale, false);
    assert.deepEqual(afterLate[0].understoodEvents, ["Fresh read of updated Ch 1"]);

    // 3. Edit Ch 1 while reading Ch 2 -> Ch 2 immediately marked stale in response
    let callCount = 0;
    promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
      callCount += 1;
      if (callCount === 1) {
        await prisma.chapter.update({ where: { id: ch1 }, data: { content: "Ch 1 changed while reading Ch 2." } });
      }
      return {
        data: {
          understoodEvents: ["Read Ch 2"],
          openQuestions: [],
          speculationsAndMisunderstandings: [],
          characterImpressions: [],
          memorableMoments: [],
          emotionalShift: "平稳",
          fatigueLevel: 2,
          fatigueReasons: [],
          continueReadingInterest: 72,
          continueReadingReason: "ok",
          observations: [],
          editorStructuralNotes: [],
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    });
    const ch2Read = await reader.runIndependentReaderColdRead({
      novelId,
      fromChapterOrder: 2,
      toChapterOrder: 2,
      persona: "target_reader",
      includeCurveDiagnosis: false,
    });
    assert.ok(ch2Read.staleChapterOrders.includes(2));
    assert.equal(ch2Read.chapterMemories[0].stale, true);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("P1-3 F4 rejects mixing mainline historical snapshot with experimental branch while allowing valid reads", async () => {
  const novelId = "audit-fix-p1-3";
  const ch1 = `${novelId}-ch1`;
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "P1-3 Snapshot Branch Isolation" } });
  await prisma.chapter.create({ data: { id: ch1, novelId, order: 1, title: "第1章", content: "CURRENT_MAINLINE" } });

  try {
    const snap = await prisma.novelSnapshot.create({
      data: {
        novelId,
        triggerType: "manual",
        label: "mainline-history",
        snapshotData: JSON.stringify({
          chapters: [{ id: ch1, order: 1, title: "old1", content: "HISTORICAL_MAINLINE" }],
        }),
      },
    });

    // 1. Valid mainline snapshot read
    const mainHist = await ctx.readScopedStoryState({
      novelId,
      asOfChapter: 1,
      boundary: "after",
      perspective: "reader",
      revisionId: snap.id,
    });
    assert.equal(mainHist.completeness, "complete");
    assert.equal(mainHist.proseChapters[0].content, "HISTORICAL_MAINLINE");
    assert.equal(mainHist.proseChapters[0].branchId, "main");

    // 2. Valid experimental branch read
    const validBranch = await ctx.readScopedStoryState(
      { novelId, asOfChapter: 1, boundary: "after", perspective: "reader", branchId: "experiment" },
      { branchDraftChapters: { experiment: [{ chapterId: "b-1", chapterOrder: 1, title: "B1", content: "BRANCH_PROSE" }] } },
    );
    assert.equal(validBranch.completeness, "complete");
    assert.equal(validBranch.proseChapters[0].content, "BRANCH_PROSE");
    assert.equal(validBranch.proseChapters[0].branchId, "experiment");

    // 3. Mismatch: mainline snapshot + experimental branchId -> MUST return incomplete with 0 chapters
    const mismatch = await ctx.readScopedStoryState({
      novelId,
      asOfChapter: 1,
      boundary: "after",
      perspective: "reader",
      revisionId: snap.id,
      branchId: "experiment",
    });
    assert.equal(mismatch.completeness, "incomplete");
    assert.equal(mismatch.proseChapters.length, 0);
    assert.ok(mismatch.missingReasons.length >= 1);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P1-4 F1 chapter delivery receipt summary stays scoped to latest run and inputFingerprint tracks renderedPromptHash", async () => {
  const novelId = "audit-fix-p1-4";
  const ch1 = `${novelId}-ch1`;
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "P1-4 Receipt Rounds" } });
  await prisma.chapter.create({ data: { id: ch1, novelId, order: 1, title: "第1章", content: "Body." } });

  try {
    // Run 1: writer_draft -> writer_extend; Run 2: fresh writer_draft (no extend needed)
    const entries = [
      { stage: "writer_draft", invocationId: "i0", chainId: "run1", t: 1767200000000, hash: "hash-a" },
      { stage: "writer_extend", invocationId: "i1", chainId: "run1", t: 1767200010000, hash: "hash-b" },
      { stage: "writer_draft", invocationId: "i2", chainId: "run2", t: 1767200020000, hash: "hash-c" },
    ];
    for (const item of entries) {
      await receipt.recordChapterContextDeliveryReceipt({
        novelId,
        chapterId: ch1,
        promptId: "novel.chapter.writer",
        promptVersion: "v1",
        stage: item.stage,
        invocationId: item.invocationId,
        chainId: item.chainId,
        recordedAt: new Date(item.t).toISOString(),
        renderedPromptChars: 100,
        renderedPromptHash: item.hash,
        selectedBlocks: [{ id: `mat-${item.invocationId}`, group: "rag", content: `token-${item.invocationId}` }],
        droppedBlockIds: [],
        summarizedBlockIds: [],
      });
    }

    const summaryAfterRun2 = await receipt.readChapterContextDeliveryReceipt(novelId, ch1);
    assert.equal(summaryAfterRun2.stage, "writer_draft");
    assert.equal(summaryAfterRun2.includedMaterials[0].id, "mat-i2");

    // Late-arriving older event from run1 must NOT overwrite run2 summary
    await receipt.recordChapterContextDeliveryReceipt({
      novelId,
      chapterId: ch1,
      promptId: "novel.chapter.writer",
      promptVersion: "v1",
      stage: "writer_extend",
      invocationId: "i1-late",
      chainId: "run1",
      recordedAt: new Date(1767200015000).toISOString(),
      renderedPromptChars: 100,
      renderedPromptHash: "hash-b2",
      selectedBlocks: [{ id: "mat-late", group: "rag", content: "token-late" }],
      droppedBlockIds: [],
      summarizedBlockIds: [],
    });
    const summaryAfterLate = await receipt.readChapterContextDeliveryReceipt(novelId, ch1);
    assert.equal(summaryAfterLate.stage, "writer_draft");
    assert.equal(summaryAfterLate.includedMaterials[0].id, "mat-i2");

    // Equal-length template substitution with identical contextBlocks produces distinct inputFingerprint
    const rA = await receipt.recordChapterContextDeliveryReceipt({
      novelId,
      chapterId: ch1,
      promptId: "novel.chapter.writer",
      promptVersion: "v1",
      stage: "writer_draft",
      invocationId: "eq-a",
      chainId: "run3",
      recordedAt: new Date(1767200030000).toISOString(),
      renderedPromptChars: 100,
      renderedPromptHash: "template-hash-alpha",
      selectedBlocks: [{ id: "same", group: "rag", content: "same-content" }],
      droppedBlockIds: [],
      summarizedBlockIds: [],
    });
    const rB = await receipt.recordChapterContextDeliveryReceipt({
      novelId,
      chapterId: ch1,
      promptId: "novel.chapter.writer",
      promptVersion: "v1",
      stage: "writer_draft",
      invocationId: "eq-b",
      chainId: "run3",
      recordedAt: new Date(1767200031000).toISOString(),
      renderedPromptChars: 100,
      renderedPromptHash: "template-hash-betax",
      selectedBlocks: [{ id: "same", group: "rag", content: "same-content" }],
      droppedBlockIds: [],
      summarizedBlockIds: [],
    });
    assert.equal(rA.contextFingerprint, rB.contextFingerprint);
    assert.notEqual(rA.inputFingerprint, rB.inputFingerprint);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P1-5 F5 executionPlanGuard rejects zero budget and never mutates shared default plan across books", () => {
  const beforeDefault = { ...planGuard.STANDARD_CHAPTER_EXECUTION_PLAN.budget };
  assert.equal(beforeDefault.maxTotalChapterTokens, 60000);
  assert.equal(beforeDefault.maxModelCalls, 6);

  // 1. Null plan + zero budget -> MUST reject with approved=false and budget 0/0, leaving default untouched
  const zeroGuard = planGuard.validateAndNormalizeChapterExecutionPlan(null, {
    novelId: "book-zero",
    chapterId: "c1",
    chapterOrder: 1,
    directorVersion: "v2",
    expectedDirectorVersion: "v2",
    directorEpoch: 1,
    expectedDirectorEpoch: 1,
    isManualLocked: false,
    hasHumanEdits: false,
    authorizedTokenCap: 0,
    authorizedModelCallCap: 0,
  });
  assert.equal(zeroGuard.approved, false);
  assert.equal(zeroGuard.effectivePlan.budget.maxTotalChapterTokens, 0);
  assert.equal(zeroGuard.effectivePlan.budget.maxModelCalls, 0);
  assert.deepEqual(planGuard.STANDARD_CHAPTER_EXECUTION_PLAN.budget, beforeDefault);

  // 2. Book A with small budget followed by Book B with standard budget -> zero cross-book pollution
  const smallBook = planGuard.validateAndNormalizeChapterExecutionPlan(null, {
    novelId: "book-small",
    chapterId: "c1",
    chapterOrder: 1,
    directorVersion: "v2",
    expectedDirectorVersion: "v2",
    directorEpoch: 1,
    expectedDirectorEpoch: 1,
    isManualLocked: false,
    hasHumanEdits: false,
    authorizedTokenCap: 8000,
    authorizedModelCallCap: 2,
  });
  assert.equal(smallBook.approved, true);
  assert.equal(smallBook.effectivePlan.budget.maxTotalChapterTokens, 8000);
  assert.equal(smallBook.effectivePlan.budget.maxModelCalls, 2);

  const stdBook = planGuard.validateAndNormalizeChapterExecutionPlan(null, {
    novelId: "book-std",
    chapterId: "c1",
    chapterOrder: 1,
    directorVersion: "v2",
    expectedDirectorVersion: "v2",
    directorEpoch: 1,
    expectedDirectorEpoch: 1,
    isManualLocked: false,
    hasHumanEdits: false,
    authorizedTokenCap: 60000,
    authorizedModelCallCap: 6,
  });
  assert.equal(stdBook.approved, true);
  assert.equal(stdBook.effectivePlan.budget.maxTotalChapterTokens, 60000);
  assert.equal(stdBook.effectivePlan.budget.maxModelCalls, 6);
  assert.deepEqual(planGuard.STANDARD_CHAPTER_EXECUTION_PLAN.budget, beforeDefault);
});

test("Review P2 HTTP route preserves optional sourceExactContentHash through Zod validation on /v1/second-draft/apply", async () => {
  const novelId = "audit-fix-http-exact-hash";
  const ch1 = `${novelId}-ch1`;
  const original = "First river.\nSecond hill.";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "HTTP Exact Hash" } });
  await prisma.chapter.create({ data: { id: ch1, novelId, order: 1, title: "第1章", content: original } });

  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelV1StudioRoutes({ router, idParamsSchema: z.object({ id: z.string().trim().min(1) }) });
  app.use("/api/novels", router);
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({ success: false, error: err.message });
  });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const proposalWithExactHash = mkProposal(ch1, "p-exact", "river", "lake", original);
    assert.ok(proposalWithExactHash.sourceExactContentHash);

    // Author adds leading indentation and blank lines after proposal was generated
    await prisma.chapter.update({ where: { id: ch1 }, data: { content: `\u3000\u3000${original}\n\n` } });

    const res = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proposals: [proposalWithExactHash] }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.deepEqual(json.data.appliedIds, [], "sourceExactContentHash must survive HTTP Zod validation and reject formatting drift");
    assert.equal(json.data.failedItems.length, 1);
  } finally {
    server.close();
    await cleanupNovel(novelId);
  }
});
