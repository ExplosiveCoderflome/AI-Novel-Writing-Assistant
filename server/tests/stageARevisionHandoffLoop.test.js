require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { z } = require("zod");
const { prisma } = require("../dist/db/prisma.js");
const { registerNovelV1StudioRoutes } = require("../dist/modules/novel/production/http/novelV1StudioRoutes.js");
const editing = require("../dist/services/novel/editing/index.js");
const { secondDraftPlanPrompt } = require("../dist/prompting/prompts/novel/editing/secondDraft.prompts.js");

async function cleanupNovel(novelId) {
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("Stage A (A2/A3/A6): enqueue reader issue preserves active plan, deduplicates, and supports full lifecycle via HTTP", async (t) => {
  const novelId = "stage-a-handoff-loop";
  const ch1 = `${novelId}-ch1`;
  const ch2 = `${novelId}-ch2`;
  await cleanupNovel(novelId);
  t.after(async () => {
    await cleanupNovel(novelId);
  });

  await prisma.novel.create({ data: { id: novelId, title: "Stage A 联调测试书" } });
  await prisma.chapter.createMany({
    data: [
      { id: ch1, novelId, order: 1, title: "第一章 借粮", content: "何雨柱摸了摸粮本，冷冷地看着门外。秦淮茹愣住了。" },
      { id: ch2, novelId, order: 2, title: "第二章 交锋", content: "院里人议论纷纷，何雨柱不紧不慢地关上了门。" },
    ],
  });

  // Mount real Express router for HTTP end-to-end validation
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelV1StudioRoutes({ router, idParamsSchema: z.object({ id: z.string().min(1) }) });
  app.use("/novels", router);
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({ success: false, error: err.message });
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // 1. Seed an existing multi-chapter plan first
  const seeded = await editing.persistSecondDraftPendingSession({
    novelId,
    plan: {
      planId: "plan-multi-1",
      novelId,
      summary: "原有跨章精修计划",
      passesExecuted: ["continuity", "language"],
      skippedPasses: [],
      rejectedUnverifiedCount: 0,
      createdAt: "2026-12-28T09:00:00Z",
      proposals: [{
        proposalId: "p-existing-1",
        pass: "language",
        priority: "p1",
        chapterId: ch2,
        chapterOrder: 2,
        chapterTitle: "第二章 交锋",
        sourceContentHash: "h2",
        isWholeChapterRewrite: false,
        targetQuote: "何雨柱不紧不慢地关上了门。",
        replacementText: "何雨柱反手带上木门。",
        quoteVerified: true,
        quoteOccurrencesCount: 1,
        reason: "动作更利落",
        dependsOnChapterOrders: [],
        status: "pending",
        source: "second_draft_scan",
      }],
    },
    fromChapterOrder: 1,
    toChapterOrder: 2,
  });
  assert.equal(seeded.plan.proposals.length, 1);

  // 2. Enqueue a reader issue via HTTP POST /:id/v1/second-draft/session/issues
  const res1 = await fetch(`${baseUrl}/novels/${novelId}/v1/second-draft/session/issues`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chapterId: ch1,
      chapterOrder: 1,
      source: "independent_reader",
      reason: "主角重生契机交代太隐晦，读者产生困惑",
      readerFeedback: "疑问：何雨柱怎么重生的？",
      targetQuote: "何雨柱摸了摸粮本",
      affectedChapterOrders: [1, 2],
    }),
  });
  assert.equal(res1.status, 201);
  const body1 = await res1.json();
  assert.equal(body1.success, true);
  assert.equal(body1.data.deduplicated, false);
  assert.equal(body1.data.proposal.source, "independent_reader");
  assert.equal(body1.data.proposal.quoteVerified, true);
  assert.equal(body1.data.proposal.handoff.readerFeedback, "疑问：何雨柱怎么重生的？");
  assert.deepEqual(body1.data.proposal.handoff.affectedChapterOrders, [1, 2]);
  // Existing multi-chapter plan proposal MUST still be preserved!
  assert.equal(body1.data.session.plan.proposals.length, 2);
  assert.ok(body1.data.session.plan.proposals.some((p) => p.proposalId === "p-existing-1"));

  const readerIssueId = body1.data.proposal.proposalId;

  // 3. Re-enqueuing the same issue deduplicates cleanly
  const resDup = await fetch(`${baseUrl}/novels/${novelId}/v1/second-draft/session/issues`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chapterId: ch1,
      chapterOrder: 1,
      source: "independent_reader",
      reason: "主角重生契机交代太隐晦，读者产生困惑",
      readerFeedback: "疑问：何雨柱怎么重生的？",
      targetQuote: "何雨柱摸了摸粮本",
    }),
  });
  const bodyDup = await resDup.json();
  assert.equal(bodyDup.data.deduplicated, true);
  assert.equal(bodyDup.data.session.plan.proposals.length, 2);

  // 4. Lifecycle transitions: pending -> handed_off -> modified_unverified -> confirmed_keep
  let session = body1.data.session;
  for (const nextStatus of ["handed_off", "modified_unverified", "confirmed_keep"]) {
    const putRes = await fetch(`${baseUrl}/novels/${novelId}/v1/second-draft/session`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        proposalStatuses: { [readerIssueId]: nextStatus },
        expectedSessionId: session.sessionId,
        expectedPlanId: session.plan.planId,
        expectedUpdatedAt: session.updatedAt,
      }),
    });
    assert.equal(putRes.status, 200);
    const putBody = await putRes.json();
    assert.equal(putBody.success, true);
    assert.equal(putBody.data.proposalStatuses[readerIssueId], nextStatus);
    session = putBody.data;
  }
});

test("Stage A (A3): secondDraftPlanPrompt injects non-stale independent reader feedback highlights", () => {
  const messages = secondDraftPlanPrompt.render({
    bookTitle: "梅雨信箱",
    passes: ["structure", "language"],
    hardForbiddenRules: ["严禁超自然力量"],
    authorPreferences: ["用动作表达情绪"],
    readerFeedbackHighlights: [{
      chapterOrder: 3,
      interestScore: 54,
      fatigueLevel: 7,
      emotionalShift: "略显拖沓",
      openQuestions: ["老员工为何隐瞒信件？"],
      speculations: ["猜测：老员工在保护某个人"],
    }],
    chapters: [{ order: 3, title: "第三章", content: "雨一直下。" }],
  });

  const humanText = String(messages[1].content);
  assert.match(humanText, /已有独立试读反馈/);
  assert.match(humanText, /第 3 章（兴趣 54\/100，疲劳 7\/10/);
  assert.match(humanText, /老员工为何隐瞒信件/);
  assert.match(humanText, /猜测：老员工在保护某个人/);
});

test("Stage A (A2): fresh enqueue persists bilingual summaryUiMessage", async (t) => {
  const novelId = "stage-a-fresh-enqueue-summary";
  const ch1 = `${novelId}-ch1`;
  await cleanupNovel(novelId);
  t.after(async () => {
    await cleanupNovel(novelId);
  });

  await prisma.novel.create({ data: { id: novelId, title: "Stage A summary i18n" } });
  await prisma.chapter.create({
    data: {
      id: ch1,
      novelId,
      order: 1,
      title: "第一章",
      content: "何雨柱摸了摸粮本，冷冷地看着门外。",
    },
  });

  const result = await editing.enqueueRevisionIssueIntoSecondDraftSession({
    novelId,
    issue: {
      chapterId: ch1,
      chapterOrder: 1,
      source: "independent_reader",
      reason: "读者对重生契机产生困惑",
      readerFeedback: "他怎么突然重生了？",
    },
  });

  assert.equal(result.deduplicated, false);
  assert.equal(
    result.session.plan.summaryUiMessage?.key,
    "serviceErrors:secondDraftEnqueuedIssuePlanSummary",
  );
  assert.match(result.session.plan.summary, /精修问题清单|Queued revision issues/i);
});

test("Stage A (A3): generateSecondDraftPlan preserves external handoff issues and injects reader memories", async (t) => {
  const novelId = "stage-a-generate-preserve-reader";
  const ch1 = `${novelId}-ch1`;
  const prose = "何雨柱摸了摸粮本，冷冷地看着门外。秦淮茹愣住了。";
  const promptRunner = require("../dist/prompting/core/promptRunner.js");
  const { persistReaderMemories } = require("../dist/services/novel/reader/readerMemoryStore.js");
  const { computeProseHash } = require("../dist/services/novel/context/index.js");

  await cleanupNovel(novelId);
  await prisma.directorNextArtifact.deleteMany({ where: { novelId } }).catch(() => undefined);
  t.after(async () => {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.directorNextArtifact.deleteMany({ where: { novelId } }).catch(() => undefined);
    await cleanupNovel(novelId);
  });

  await prisma.novel.create({ data: { id: novelId, title: "Stage A plan preserve" } });
  await prisma.chapter.create({
    data: {
      id: ch1,
      novelId,
      order: 1,
      title: "第一章 试读保留",
      content: prose,
    },
  });

  const enqueued = await editing.enqueueRevisionIssueIntoSecondDraftSession({
    novelId,
    issue: {
      chapterId: ch1,
      chapterOrder: 1,
      source: "independent_reader",
      reason: "作者手动加入的外部试读问题",
      readerFeedback: "疑问：粮本为何突然出现？",
      targetQuote: "何雨柱摸了摸粮本",
    },
  });
  const externalId = enqueued.proposal.proposalId;

  await persistReaderMemories(novelId, [{
    chapterId: ch1,
    chapterOrder: 1,
    chapterTitle: "第一章 试读保留",
    sourceContentHash: computeProseHash(prose),
    previousChapterContentHash: null,
    persona: "target_reader",
    stale: false,
    understoodEvents: ["摸粮本"],
    openQuestions: ["粮本从哪来？"],
    speculationsAndMisunderstandings: ["猜测：粮本是旧日伏笔"],
    characterImpressions: [],
    memorableMoments: [],
    emotionalShift: "略紧张",
    fatigueLevel: 6,
    fatigueReasons: [],
    continueReadingInterest: 58,
    continueReadingReason: "想弄清粮本真相",
    observations: [],
    editorStructuralNotes: [],
    verifiedQuotes: [],
    rejectedUnverifiedQuotes: [],
  }]);

  let capturedPrompt = "";
  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
    capturedPrompt = messages.map((message) => String(message.content ?? "")).join("\n");
    return {
      data: {
        summary: "扫描轮次发现一处语言问题。",
        proposals: [{
          pass: "language",
          priority: "p1",
          chapterOrder: 1,
          targetQuote: "秦淮茹愣住了。",
          replacementText: "秦淮茹停在门槛上。",
          reason: "用停顿动作替代抽象愣住",
          dependsOnChapterOrders: [],
        }],
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  const plan = await editing.generateSecondDraftPlan({
    novelId,
    fromChapterOrder: 1,
    toChapterOrder: 1,
    passes: ["language"],
  });

  assert.ok(plan.proposals.some((item) => item.proposalId === externalId), "external handoff issue must be preserved");
  assert.ok(plan.proposals.some((item) => item.source === "second_draft_scan"), "scan proposals must still be generated");
  assert.match(capturedPrompt, /已有独立试读反馈/);
  assert.match(capturedPrompt, /兴趣 58\/100，疲劳 6\/10/);
  assert.match(capturedPrompt, /粮本从哪来/);
  assert.match(capturedPrompt, /猜测：粮本是旧日伏笔/);
});

test("Stage A (A6): manual/inline chapter prose save auto-marks open issues modified_unverified without clobbering resolved or other chapters", async (t) => {
  const novelId = "stage-a6-manual-save-sync";
  const ch1 = `${novelId}-ch1`;
  const ch2 = `${novelId}-ch2`;
  const { ManualChapterStore } = require("../dist/services/novel/chapterEditor/persistence/ManualChapterStore.js");
  const store = new ManualChapterStore();

  await cleanupNovel(novelId);
  t.after(async () => {
    await cleanupNovel(novelId);
  });

  await prisma.novel.create({ data: { id: novelId, title: "Stage A6 manual save" } });
  await prisma.chapter.createMany({
    data: [
      { id: ch1, novelId, order: 1, title: "第一章", content: "原文第一段，主角犹豫着没有推门。" },
      { id: ch2, novelId, order: 2, title: "第二章", content: "第二章原文，暂未修改。" },
    ],
  });

  const pPending = await editing.enqueueRevisionIssueIntoSecondDraftSession({
    novelId,
    issue: {
      chapterId: ch1,
      chapterOrder: 1,
      source: "independent_reader",
      reason: "开头冲突不够干脆",
      targetQuote: "主角犹豫着没有推门",
    },
  });
  const pHandedOff = await editing.enqueueRevisionIssueIntoSecondDraftSession({
    novelId,
    issue: {
      chapterId: ch1,
      chapterOrder: 1,
      source: "independent_reader",
      reason: "已转交精修的节奏问题",
    },
  });
  const pKeep = await editing.enqueueRevisionIssueIntoSecondDraftSession({
    novelId,
    issue: {
      chapterId: ch1,
      chapterOrder: 1,
      source: "independent_reader",
      reason: "作者已确认有意保留的伏笔留白",
    },
  });
  const pOtherChapter = await editing.enqueueRevisionIssueIntoSecondDraftSession({
    novelId,
    issue: {
      chapterId: ch2,
      chapterOrder: 2,
      source: "independent_reader",
      reason: "第二章的待修问题",
    },
  });

  await editing.updateSecondDraftPendingSession({
    novelId,
    proposalStatuses: {
      [pHandedOff.proposal.proposalId]: "handed_off",
      [pKeep.proposal.proposalId]: "confirmed_keep",
    },
  });

  // Title-only metadata edit must NOT mark prose issues as modified_unverified
  await store.updateChapter(novelId, ch1, { title: "第一章 改标题" });
  const afterTitleOnly = await editing.readSecondDraftPendingSession(novelId);
  assert.equal(afterTitleOnly.proposalStatuses[pPending.proposal.proposalId], "pending");
  assert.equal(afterTitleOnly.proposalStatuses[pHandedOff.proposal.proposalId], "handed_off");

  // Actual prose edit via inline/editor save marks pending & handed_off on ch1 as modified_unverified
  await store.updateChapter(novelId, ch1, { content: "改稿第一段，主角一把推开了院门。" });
  const afterProseSave = await editing.readSecondDraftPendingSession(novelId);
  assert.equal(afterProseSave.proposalStatuses[pPending.proposal.proposalId], "modified_unverified");
  assert.equal(afterProseSave.proposalStatuses[pHandedOff.proposal.proposalId], "modified_unverified");
  assert.equal(afterProseSave.proposalStatuses[pKeep.proposal.proposalId], "confirmed_keep");
  assert.equal(afterProseSave.proposalStatuses[pOtherChapter.proposal.proposalId], "pending");
});

test("Stage A (A6): whole-chapter safe rewrite marks open issues modified_unverified and undo does not falsely re-mark", async (t) => {
  const novelId = "stage-a6-safe-rewrite-sync";
  const ch1 = `${novelId}-ch1`;
  const origProse = "旧稿全文，主角在门外站了半天。";
  const rewrittenProse = "重塑后的新稿全文，主角推门而入直面众人。";

  await cleanupNovel(novelId);
  t.after(async () => {
    await cleanupNovel(novelId);
  });

  await prisma.novel.create({ data: { id: novelId, title: "Stage A6 safe rewrite" } });
  await prisma.chapter.create({
    data: { id: ch1, novelId, order: 1, title: "第一章", content: origProse },
  });

  const enqueued = await editing.enqueueRevisionIssueIntoSecondDraftSession({
    novelId,
    issue: {
      chapterId: ch1,
      chapterOrder: 1,
      source: "independent_reader",
      reason: "整章节奏拖沓，需要重写推进",
    },
  });

  const prepared = await editing.prepareSafeChapterRewriteCandidate({
    novelId,
    chapterId: ch1,
    candidateContent: rewrittenProse,
    reason: "整章安全重写",
  });
  assert.equal(prepared.ok, true);

  const applied = await editing.applySecondDraftProposals({
    novelId,
    proposals: [prepared.proposal],
  });
  assert.equal(applied.appliedIds.length, 1);
  assert.ok(applied.undoReceipt);

  const afterApply = await editing.readSecondDraftPendingSession(novelId);
  assert.equal(afterApply.proposalStatuses[enqueued.proposal.proposalId], "modified_unverified");

  // Reset status back to pending, then undo the safe rewrite: undo must NOT falsely mark modified_unverified
  await editing.updateSecondDraftPendingSession({
    novelId,
    proposalStatuses: { [enqueued.proposal.proposalId]: "pending" },
  });
  const undone = await editing.undoSecondDraftReceipt({
    novelId,
    receipt: applied.undoReceipt,
  });
  assert.equal(undone.restoredProposalIds.length, 1);

  const afterUndo = await editing.readSecondDraftPendingSession(novelId);
  assert.equal(afterUndo.proposalStatuses[enqueued.proposal.proposalId], "pending");
});
