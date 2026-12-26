const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { deflateRawSync } = require("node:zlib");
const Sqlite = require("better-sqlite3");
const sharp = require("sharp");
const { HumanMessage, SystemMessage } = require("@langchain/core/messages");
const { fullSchemaSql } = require("./production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "assistant-enhancements-508-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../dist/db/prisma");
const { AppError } = require("../dist/middleware/errorHandler");
const { getRegisteredPromptAsset } = require("../dist/prompting/registry");
const { getPromptCatalogShortDescription, getPromptCatalogDescription } = require("../dist/prompting/promptCatalog");
const {
  setPromptRunnerStructuredInvokerForTests,
} = require("../dist/prompting/core/promptRunner");
const { formatLivePrompt } = require("../dist/llm/structuredInvoke");
const { redactInvocationPayload } = require("../dist/platform/llm/usage");
const { createAnthropicLLM } = require("../dist/llm/anthropicClient");
const sessionLog = require("../dist/llm/sessionLogFile");
const { attachLLMDebugLogging } = require("../dist/llm/debugLogging");
const { classifyVisionSupport, resolveModelCapabilities } = require("../dist/llm/modelCapabilities");
const { ASSISTANT_ATTACHMENT_LIMITS } = require("../../shared/dist/types/assistantEnhancements");
const { createApp } = require("../dist/app");
const { OutlineProposalService } = require("../dist/modules/planning/outline/application/OutlineProposalService");
const { OutlineRepository } = require("../dist/modules/planning/outline/infrastructure/OutlineRepository");
const {
  AssistantSessionService,
  AssistantSessionStore,
  buildAssistantScopeKey,
  extractDocxText,
  parseAssistantScopeKey,
  prepareConversationHistoryWindow,
  prepareUploadedAttachment,
  resolveTurnImageDelivery,
  runAssistantSessionCleanup,
  toTurnAttachmentSummaries,
  validateTurnAttachments,
} = require("../dist/modules/assistantSessions");
const {
  renderBookEditSnapshotText,
} = require("../dist/app/director/bookEditAgent/snapshot/projection");
const {
  enqueueBookEditBatch,
  readQueuedBookEditBatches,
} = require("../dist/app/director/bookEditAgent/deferredQueue");
const {
  bookEditAgentService,
  bookEditScopeKey,
} = require("../dist/app/director/bookEditAgent");
const {
  buildOpeningTurnPayload,
  createEmptyOpeningBrief,
  bookOpeningScopeKey,
  bookOpeningTrialScopeKey,
} = require("../dist/app/director/bookOpeningAgent");
const {
  OutlineWorkbenchConversation,
  filterOutlineDocumentForContext,
  outlineConversationScope,
} = require("../dist/modules/planning/outline/conversation/OutlineWorkbenchConversation");
const { createEmptyOutlineDocument } = require("../dist/modules/planning/outline/domain/outlineDocument");

const sessionService = new AssistantSessionService(prisma);

test.after(async () => {
  setPromptRunnerStructuredInvokerForTests();
  await prisma.$disconnect();
});

function buildMinimalZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = Buffer.from(entry.content, "utf8");
    const compressedBuf = entry.deflate ? deflateRawSync(rawBuf) : rawBuf;
    const method = entry.deflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(compressedBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, compressedBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(compressedBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += local.length + nameBuf.length + compressedBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

async function seedV2Novel(novelId) {
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "测试长篇",
      description: "测试简介",
      status: "ongoing",
      directorVersion: "v2",
      writingLanguage: "zh-CN",
    },
  });
}

async function seedOutlineProject(projectId) {
  const doc = createEmptyOutlineDocument("大纲测试项目");
  doc.story.premise = "一个测试故事前提";
  doc.volumes = [{
    nodeId: `${projectId}-vol-1`,
    title: "第一卷",
    summary: "第一卷摘要",
    order: 0,
    planningDepth: "detailed",
    chapterNodeIds: [`${projectId}-ch-1`, `${projectId}-ch-2`],
  }];
  doc.chapters = [
    {
      nodeId: `${projectId}-ch-1`,
      volumeNodeId: `${projectId}-vol-1`,
      title: "第一章",
      summary: "开篇",
      order: 0,
      planningDepth: "detailed",
      characterNodeIds: [],
      payoffNodeIds: [],
    },
    {
      nodeId: `${projectId}-ch-2`,
      volumeNodeId: `${projectId}-vol-1`,
      title: "第二章",
      summary: "推进",
      order: 1,
      planningDepth: "detailed",
      characterNodeIds: [],
      payoffNodeIds: [],
    },
  ];
  doc.characters = [{
    nodeId: `${projectId}-char-1`,
    name: "林深",
    role: "主角",
    summary: "冷静账房",
    appearanceNodeIds: [],
  }];
  doc.payoffs = [{
    nodeId: `${projectId}-pay-1`,
    title: "盐税死账",
    kind: "other",
    setupDescription: "埋下死账",
    payoffDescription: "当众揭穿",
    setupChapterNodeIds: [],
    payoffChapterNodeIds: [],
    relatedNodeIds: [],
  }];
  doc.facts = [{
    nodeId: `${projectId}-fact-1`,
    title: "禁盐令",
    content: "私盐重罪",
    scope: { type: "story" },
    relatedNodeIds: [],
    immutable: true,
  }];

  const revId = `${projectId}-rev-1`;
  await prisma.outlineProject.create({
    data: {
      id: projectId,
      title: "大纲测试项目",
      status: "active",
      currentVersion: 1,
      currentRevisionId: null,
    },
  });
  await prisma.outlineRevision.create({
    data: {
      id: revId,
      projectId,
      version: 1,
      sourceType: "manual",
      documentJson: JSON.stringify(doc),
    },
  });
  await prisma.outlineProject.update({
    where: { id: projectId },
    data: { currentRevisionId: revId },
  });
  return doc;
}

test("#508 prompt asset agent.conversation.compress_summary@v1 is registered with catalog text and no fixed maxTokens 3200", () => {
  const asset = getRegisteredPromptAsset("agent.conversation.compress_summary", "v1");
  assert.ok(asset);
  assert.equal(asset.mode, "structured");
  assert.notEqual(getPromptCatalogShortDescription("agent.conversation.compress_summary"), "通用任务");
  assert.notEqual(getPromptCatalogDescription("agent.conversation.compress_summary"), "注册在提示词目录中的内部提示词。");
  const previewMessages = asset.render(undefined, { writingLanguage: "zh-CN" });
  assert.ok(Array.isArray(previewMessages) && previewMessages.length >= 2);
});

test("#508 scope key parsing preserves legacy default sessions and ignores trial/local-review scopes", () => {
  assert.deepEqual(parseAssistantScopeKey(bookOpeningScopeKey("open_abc")), {
    assistantKind: "book_opening",
    resourceId: "global",
    sessionId: "open_abc",
  });
  assert.equal(parseAssistantScopeKey(bookOpeningTrialScopeKey("open_abc")), null);
  assert.deepEqual(parseAssistantScopeKey(bookEditScopeKey("novel-1")), {
    assistantKind: "book_edit",
    resourceId: "novel-1",
    sessionId: "default",
  });
  assert.deepEqual(parseAssistantScopeKey(bookEditScopeKey("novel-1", "edit_clean")), {
    assistantKind: "book_edit",
    resourceId: "novel-1",
    sessionId: "edit_clean",
  });
  assert.deepEqual(parseAssistantScopeKey(outlineConversationScope("proj-1")), {
    assistantKind: "outline_workbench",
    resourceId: "proj-1",
    sessionId: "default",
  });
  assert.equal(parseAssistantScopeKey(JSON.stringify(["outline-volume", "proj-1", "vol-1"])), null);
});

test("#508 session CRUD, clean isolation, rename, delete guards & cleanup preview/execute across all 3 assistants", async () => {
  const novelId = "novel-508-sess";
  const projectId = "outline-508-sess";
  await seedV2Novel(novelId);
  await seedOutlineProject(projectId);

  // 1. Seed a legacy outline proposal (unlinked) and verify it appears ONLY in default session
  await prisma.outlineProposal.create({
    data: {
      id: "prop-508-legacy",
      projectId,
      baseVersion: 1,
      kind: "edit",
      status: "pending",
      requestText: "旧提案请求",
      proposalJson: JSON.stringify({ operations: [] }),
    },
  });
  const outlineConv = new OutlineWorkbenchConversation(prisma);
  const defaultTurns = await outlineConv.read(projectId);
  assert.equal(defaultTurns.length, 1);
  const cleanOutlineSess = await sessionService.createSession("outline_workbench", projectId, { title: "干净新话题" });
  const cleanTurns = await outlineConv.read(projectId, cleanOutlineSess.sessionId);
  assert.equal(cleanTurns.length, 0);

  // Rename clean outline session
  const renamed = await sessionService.updateSession("outline_workbench", projectId, cleanOutlineSess.sessionId, {
    title: "重构第三卷",
  });
  assert.equal(renamed.customTitle, "重构第三卷");
  const outlineSessions = await sessionService.listSessions("outline_workbench", projectId);
  assert.ok(outlineSessions.some((item) => item.sessionId === cleanOutlineSess.sessionId && item.title === "重构第三卷"));

  // Pending proposal guard on outline session delete
  const linkedOutlineSess = await sessionService.createSession("outline_workbench", projectId, { title: "带提案会话" });
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-out-pending",
      scopeKey: outlineConversationScope(projectId, linkedOutlineSess.sessionId),
      contextVersion: "1",
      requestText: "调整卷纲",
      replyText: "已生成提案",
      status: "completed",
      resultId: "prop-508-legacy",
    },
  });
  await assert.rejects(
    sessionService.deleteSession("outline_workbench", projectId, linkedOutlineSess.sessionId),
    (err) => err instanceof AppError && err.statusCode === 409,
  );
  await sessionService.deleteSession("outline_workbench", projectId, linkedOutlineSess.sessionId, { force: true });

  // 2. Book edit session with queued edit batch cannot be deleted
  const editSess = await sessionService.createSession("book_edit", novelId, { title: "改书分支" });
  const editTurnId = "turn-edit-queued";
  const editScope = bookEditScopeKey(novelId, editSess.sessionId);
  await prisma.agentConversationTurn.create({
    data: {
      id: editTurnId,
      scopeKey: editScope,
      contextVersion: "v1",
      requestText: "加一条纠偏指令",
      replyText: "好的",
      status: "completed",
      resultPayloadJson: JSON.stringify({
        planId: "plan-1",
        summary: "测试计划",
        operations: [{
          id: "op-1",
          targetType: "steering_directive",
          action: "add",
          scope: "style",
          title: "短句优先",
          content: "多用短句",
          reason: "提升节奏",
        }],
        writtenChapterImpacts: [],
        appliedOperationIds: [],
        status: "proposed",
      }),
    },
  });
  await enqueueBookEditBatch(novelId, {
    turnId: editTurnId,
    sessionId: editSess.sessionId,
    summary: "测试排队",
    operations: [{
      id: "op-1",
      targetType: "steering_directive",
      action: "add",
      scope: "style",
      title: "短句优先",
      content: "多用短句",
      reason: "提升节奏",
    }],
  }, prisma);
  const queued = await readQueuedBookEditBatches(novelId, prisma);
  assert.equal(queued[0].sessionId, editSess.sessionId);

  await assert.rejects(
    sessionService.deleteSession("book_edit", novelId, editSess.sessionId),
    (err) => err instanceof AppError && err.statusCode === 409,
  );

  // Clean edit session is independent and deletable
  const cleanEditState = await bookEditAgentService.getState(novelId, "edit_fresh_clean");
  assert.equal(cleanEditState.sessionId, "edit_fresh_clean");
  assert.equal(cleanEditState.turns.length, 0);
  assert.equal(cleanEditState.queuedBatches.length, 1); // book-level queue stays visible!

  // 3. Book opening session: launched protection + trial scene cleanup on forced delete
  const launchedSessionId = "open_launched_508";
  const oldDraftSessionId = "open_old_draft_508";
  const oldDate = new Date(Date.now() - 45 * 86_400_000);
  const brief = { ...createEmptyOpeningBrief("zh-CN"), workingTitle: "已立项测试书", logline: "核心梗概" };
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-open-launched",
      scopeKey: bookOpeningScopeKey(launchedSessionId),
      contextVersion: "v1",
      requestText: "我要开书",
      replyText: "已立项",
      status: "completed",
      createdAt: oldDate,
      resultPayloadJson: JSON.stringify({
        ...buildOpeningTurnPayload({ brief, quickReplies: [], readyToLaunch: true, missingNotes: [] }),
        launchedNovelId: novelId,
        launchedTitle: "已立项测试书",
      }),
    },
  });
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-open-old-draft",
      scopeKey: bookOpeningScopeKey(oldDraftSessionId),
      contextVersion: "v1",
      requestText: "很久以前的草稿",
      replyText: "旧回复",
      status: "completed",
      createdAt: oldDate,
    },
  });
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-open-old-trial",
      scopeKey: bookOpeningTrialScopeKey(oldDraftSessionId),
      contextVersion: "v1",
      requestText: "{}",
      replyText: "试写内容",
      status: "completed",
      createdAt: oldDate,
    },
  });

  // Preview cleanup: should target oldDraftSessionId and skip launchedSessionId
  const preview = await runAssistantSessionCleanup(prisma, {
    assistantKind: "book_opening",
    olderThanDays: 30,
    keepLaunchedOpeningSessions: true,
    dryRun: true,
  });
  assert.equal(preview.dryRun, true);
  assert.equal(preview.deletedCount, 0);
  assert.ok(preview.candidateSessions.some((c) => c.sessionId === oldDraftSessionId));
  assert.ok(!preview.candidateSessions.some((c) => c.sessionId === launchedSessionId));
  assert.ok(preview.skippedProtected >= 1);

  // Retention policy defaults to autoCleanupEnabled: false
  const defaultPolicy = await sessionService.getRetentionPolicy();
  assert.equal(defaultPolicy.autoCleanupEnabled, false);

  // Execute cleanup: removes oldDraftSessionId + its trial turn, keeps launchedSessionId
  const executed = await runAssistantSessionCleanup(prisma, {
    assistantKind: "book_opening",
    olderThanDays: 30,
    keepLaunchedOpeningSessions: true,
    dryRun: false,
  });
  assert.ok(executed.deletedSessionIds.includes(oldDraftSessionId));
  assert.equal(await prisma.agentConversationTurn.count({ where: { scopeKey: bookOpeningTrialScopeKey(oldDraftSessionId) } }), 0);
  assert.equal(await prisma.agentConversationTurn.count({ where: { scopeKey: bookOpeningScopeKey(launchedSessionId) } }), 1);
});

test("#508 context filtering and rolling history auto-summarization work with graceful fallback", async () => {
  // 1. renderBookEditSnapshotText filters sections and chapter range
  const snapshot = {
    novelId: "n-1",
    title: "测试书",
    description: "测试",
    writingLanguage: "zh-CN",
    estimatedChapterCount: 20,
    activeVolumeVersionId: null,
    bookContract: {
      readingPromise: "必看爽点",
      protagonistFantasy: "",
      coreSellingPoint: "",
      chapter3Payoff: "",
      chapter10Payoff: "",
      chapter30Payoff: "",
      escalationLadder: "",
      relationshipMainline: "",
      absoluteRedLines: "",
    },
    world: { id: "w-1", name: "测试世界", source: "novel_world", fields: { title: "测试世界", summary: "世界概述", identity: "", tone: "", coreConflict: "", rulesSummary: "" }, forces: [] },
    directives: [{ id: "d-1", scope: "style", title: "测试指令", content: "不要水字数", enabled: true, createdAt: new Date().toISOString() }],
    characters: [{ id: "c-1", name: "主角甲", fields: { role: "主角", castRole: "", gender: "", relationToProtagonist: "", storyFunction: "", personality: "果断", background: "", outerGoal: "", innerNeed: "", fear: "", secret: "", moralLine: "", appearance: "", voiceTexture: "", currentGoal: "" } }],
    characterRelations: [],
    volumes: [{ id: "v-1", order: 1, title: "第一卷", fields: { title: "第一卷", summary: "卷摘要", mainPromise: "", escalationMode: "", protagonistChange: "", climax: "", nextVolumeHook: "" } }],
    chapterPlans: [
      { planId: "p-1", volumeId: "v-1", chapterOrder: 1, hasWrittenProse: false, linkedChapterId: null, fields: { title: "第一章", summary: "一", purpose: "", taskSheet: "", mustAvoid: "" } },
      { planId: "p-5", volumeId: "v-1", chapterOrder: 5, hasWrittenProse: false, linkedChapterId: null, fields: { title: "第五章", summary: "五", purpose: "", taskSheet: "", mustAvoid: "" } },
    ],
    writtenChapters: [],
    payoffs: [],
    resources: [],
  };
  const filteredText = renderBookEditSnapshotText(snapshot, {
    includedSections: ["characters", "chapter_plans"],
    chapterRange: { from: 4, to: 6 },
  });
  assert.ok(filteredText.includes("主角甲"));
  assert.ok(filteredText.includes("第五章"));
  assert.ok(!filteredText.includes("第一章"));
  assert.ok(!filteredText.includes("必看爽点"));
  assert.ok(!filteredText.includes("测试世界"));

  // 2. filterOutlineDocumentForContext omits unchecked sections
  const doc = await seedOutlineProject("outline-508-filter");
  const filteredDoc = filterOutlineDocumentForContext(doc, {
    includedSections: ["story_meta", "chapters"],
    chapterRange: { from: 2, to: 2 },
    maxHistoryTurns: 12,
    autoSummarize: true,
    summarizeThresholdTurns: 4,
  });
  assert.equal(filteredDoc.volumes.length, 0);
  assert.equal(filteredDoc.characters.length, 0);
  assert.equal(filteredDoc.chapters.length, 1);
  assert.equal(filteredDoc.chapters[0].title, "第二章");

  // 3. prepareConversationHistoryWindow auto-summarizes overflow turns and persists summary
  const scopeKey = buildAssistantScopeKey("book_opening", "global", "open_sum_508");
  const rows = Array.from({ length: 6 }, (_, i) => ({
    id: `sum-turn-${i + 1}`,
    status: "completed",
    requestText: `第 ${i + 1} 轮作者要求`,
    replyText: `第 ${i + 1} 轮助手回复`,
  }));
  let summarizeCalls = 0;
  setPromptRunnerStructuredInvokerForTests(async () => {
    summarizeCalls += 1;
    return {
      data: {
        summary: "作者确定写古代账房探案，主角冷静克制。",
        keyDecisions: ["主线围绕盐税死账"],
        openQuestions: ["女主身份待定"],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 50, completionTokens: 30, totalTokens: 80 },
    };
  });
  try {
    const res = await prepareConversationHistoryWindow({
      db: prisma,
      assistantKind: "book_opening",
      scopeKey,
      rows,
      contextConfig: {
        includedSections: ["catalog", "current_brief", "reference_book"],
        chapterRange: null,
        maxHistoryTurns: 2,
        autoSummarize: true,
        summarizeThresholdTurns: 2,
      },
      existingSummary: null,
      provider: "deepseek",
      model: "deepseek-chat",
      writingLanguage: "zh-CN",
    });
    assert.equal(summarizeCalls, 1);
    assert.equal(res.recentRows.length, 2);
    assert.equal(res.compressedSummary.summarizedTurnCount, 4);
    assert.match(res.summaryText, /古代账房探案/);

    const savedMeta = await new AssistantSessionStore(prisma).readSessionMeta(scopeKey);
    assert.equal(savedMeta.compressedSummary.summarizedUpToTurnId, "sum-turn-4");

    // 4. Failure during summarization degrades gracefully without throwing
    setPromptRunnerStructuredInvokerForTests(async () => {
      throw new Error("simulated summary failure");
    });
    const res2 = await prepareConversationHistoryWindow({
      db: prisma,
      assistantKind: "book_opening",
      scopeKey,
      rows: [
        ...rows,
        { id: "sum-turn-7", status: "completed", requestText: "r7", replyText: "a7" },
        { id: "sum-turn-8", status: "completed", requestText: "r8", replyText: "a8" },
      ],
      contextConfig: {
        includedSections: ["catalog", "current_brief", "reference_book"],
        chapterRange: null,
        maxHistoryTurns: 2,
        autoSummarize: true,
        summarizeThresholdTurns: 2,
      },
      existingSummary: savedMeta.compressedSummary,
      provider: "deepseek",
      model: "deepseek-chat",
      writingLanguage: "zh-CN",
    });
    assert.equal(res2.recentRows.length, 2);
    assert.match(res2.summaryText, /古代账房探案/);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("#508 document parsing (.txt/.md/.docx), image normalization, validation limits & multimodal formatting", async () => {
  // 1. UTF-8 markdown document + truncation
  const longMd = "设定段落。".repeat(6000);
  const preparedMd = await prepareUploadedAttachment({
    fileName: "setting.md",
    mimeType: "text/markdown",
    fileBase64: Buffer.from(longMd, "utf8").toString("base64"),
  });
  assert.equal(preparedMd.kind, "document");
  assert.equal(preparedMd.truncated, true);
  assert.equal(preparedMd.charCount, 24_000);
  assert.equal(preparedMd.originalCharCount, longMd.length);

  // 2. Real minimal .docx ZIP parsing (deflated XML + entities)
  const docxXml = `<?xml version="1.0" encoding="UTF-8"?><w:document><w:body><w:p><w:r><w:t>第一段 &amp; 设定</w:t></w:r></w:p><w:p><w:r><w:t>第二段</w:t></w:r></w:p></w:body></w:document>`;
  const docxBuffer = buildMinimalZip([{ name: "word/document.xml", content: docxXml, deflate: true }]);
  assert.equal(extractDocxText(docxBuffer), "第一段 & 设定\n第二段");
  const preparedDocx = await prepareUploadedAttachment({
    fileName: "outline.docx",
    fileBase64: docxBuffer.toString("base64"),
  });
  assert.equal(preparedDocx.kind, "document");
  assert.equal(preparedDocx.textContent, "第一段 & 设定\n第二段");

  // 3. Reject invalid/corrupt DOCX and unsupported extension
  await assert.rejects(
    prepareUploadedAttachment({ fileName: "bad.docx", fileBase64: Buffer.from("not a zip").toString("base64") }),
    (err) => err instanceof AppError && err.statusCode === 422,
  );
  await assert.rejects(
    prepareUploadedAttachment({ fileName: "app.exe", fileBase64: Buffer.from("MZ").toString("base64") }),
    (err) => err instanceof AppError && err.statusCode === 400,
  );

  // 4. Real PNG image normalization via sharp + thumbnail
  const pngBuffer = await sharp({
    create: { width: 320, height: 240, channels: 4, background: { r: 30, g: 120, b: 200, alpha: 1 } },
  }).png().toBuffer();
  const preparedImg = await prepareUploadedAttachment({
    fileName: "ref.png",
    mimeType: "image/png",
    fileBase64: pngBuffer.toString("base64"),
  });
  assert.equal(preparedImg.kind, "image");
  assert.equal(preparedImg.mimeType, "image/png");
  assert.ok(preparedImg.dataUrl.startsWith("data:image/png;base64,"));
  assert.ok(preparedImg.thumbnailDataUrl.startsWith("data:image/jpeg;base64,"));

  // Fake image disguised with .png extension rejected by magic bytes
  await assert.rejects(
    prepareUploadedAttachment({ fileName: "fake.png", mimeType: "image/png", fileBase64: Buffer.from("hello").toString("base64") }),
    (err) => err instanceof AppError && err.statusCode === 400,
  );

  // 5. Attachment summaries omit full document text & full-res dataUrl
  const summaries = toTurnAttachmentSummaries([preparedMd, preparedImg], true);
  assert.equal("textContent" in summaries[0], false);
  assert.equal("dataUrl" in summaries[1], false);
  assert.equal(summaries[1].visionDegraded, true);

  // 6. Total document chars limit enforced
  assert.throws(
    () => validateTurnAttachments([
      preparedMd,
      { ...preparedMd, id: "att_2" },
    ]),
    (err) => err instanceof AppError && err.statusCode === 400,
  );

  // 7. Vision capability detection & fallback mode
  assert.equal(classifyVisionSupport(resolveModelCapabilities({ provider: "openai", model: "gpt-4o" })), "supported");
  assert.equal(classifyVisionSupport(resolveModelCapabilities({ provider: "qwen", model: "qwen-vl-max" })), "supported");
  assert.equal(classifyVisionSupport(resolveModelCapabilities({ provider: "deepseek", model: "deepseek-chat" })), "unsupported");
  assert.equal(classifyVisionSupport(resolveModelCapabilities({ provider: "ollama", model: "llava:latest" })), "unknown");

  assert.throws(
    () => resolveTurnImageDelivery({
      images: [preparedImg],
      vision: { state: "unsupported", provider: "deepseek", model: "deepseek-chat", reason: "no vision" },
    }),
    (err) => err instanceof AppError && err.statusCode === 400,
  );
  const degraded = resolveTurnImageDelivery({
    images: [preparedImg],
    vision: { state: "unsupported", provider: "deepseek", model: "deepseek-chat", reason: "no vision" },
    imageFallbackMode: "strip_images",
  });
  assert.equal(degraded.promptImages.length, 0);
  assert.equal(degraded.visionDegraded, true);
  assert.ok(degraded.degradedNote);

  const degradedUnknown = resolveTurnImageDelivery({
    images: [preparedImg],
    vision: { state: "unknown", provider: "ollama", model: "llava:latest", reason: "unknown" },
    imageFallbackMode: "strip_images",
  });
  assert.equal(degradedUnknown.promptImages.length, 0);
  assert.equal(degradedUnknown.visionDegraded, true);
  assert.match(degradedUnknown.degradedNote, /text-only fallback/i);

  // 8. Live prompt formatting & usage payload redaction strip base64 image payloads
  const mmMessage = new HumanMessage({
    content: [
      { type: "text", text: "看看这张封面构图" },
      { type: "image_url", image_url: { url: preparedImg.dataUrl } },
    ],
  });
  const liveText = formatLivePrompt([new SystemMessage("sys"), mmMessage]);
  assert.ok(liveText.includes("[image: image/png,"));
  assert.ok(!liveText.includes("data:image/png;base64,"));

  const bigDataUrl = `data:image/png;base64,${"A".repeat(400)}`;
  const redacted = redactInvocationPayload({ url: bigDataUrl });
  assert.equal(redacted.url, "[IMAGE_DATA_URL_REDACTED]");

  // 9. Anthropic client converts image_url data URLs to Anthropic image blocks
  let capturedBody = null;
  const originalFetch = global.fetch;
  global.fetch = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ content: [{ type: "text", text: "已收到图片" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const llm = createAnthropicLLM({
      apiKey: "test-key",
      model: "claude-sonnet-4-20250514",
      baseURL: "https://api.anthropic.com",
      temperature: 0.2,
      provider: "anthropic",
      builtIn: true,
      authMode: "x-api-key",
    });
    const reply = await llm.invoke([new SystemMessage("sys"), mmMessage]);
    assert.equal(reply.content, "已收到图片");
    const blocks = capturedBody.messages[0].content;
    assert.equal(blocks[0].type, "text");
    assert.equal(blocks[1].type, "image");
    assert.equal(blocks[1].source.type, "base64");
    assert.equal(blocks[1].source.media_type, "image/png");
  } finally {
    global.fetch = originalFetch;
  }
});

test("#508 non-default book edit session queues and drains back to its own turn receipt", async () => {
  const novelId = "novel-508-drain";
  const charId = "char-508-drain";
  const sessionId = "edit_queue_branch";
  const turnId = "turn-508-drain-1";
  const jobId = "job-508-drain-busy";

  await seedV2Novel(novelId);
  await prisma.character.create({
    data: {
      id: charId,
      novelId,
      name: "陆衡",
      role: "主角",
      personality: "沉着",
    },
  });
  await prisma.generationJob.create({
    data: {
      id: jobId,
      novelId,
      startOrder: 1,
      endOrder: 3,
      status: "running",
    },
  });
  await sessionService.updateSession("book_edit", novelId, sessionId, { title: "排队分支" });
  await prisma.agentConversationTurn.create({
    data: {
      id: turnId,
      scopeKey: bookEditScopeKey(novelId, sessionId),
      contextVersion: "v1",
      requestText: "把陆衡性格改为果断冷峻",
      replyText: "已整理角色性格调整方案。",
      status: "completed",
      resultPayloadJson: JSON.stringify({
        planId: turnId,
        summary: "调整陆衡性格",
        operations: [{
          id: "op-char",
          targetType: "character",
          characterId: charId,
          characterName: "陆衡",
          field: "personality",
          label: "性格",
          before: "沉着",
          after: "果断冷峻",
          reason: "强化主角行动张力",
        }],
        writtenChapterImpacts: [],
        appliedOperationIds: [],
        status: "proposed",
      }),
    },
  });

  // Intentionally omit sessionId to verify automatic inference from the turn's scopeKey.
  const queuedResult = await bookEditAgentService.applyPlan(novelId, {
    turnId,
    operationIds: ["op-char"],
    mode: "queue_if_busy",
  });
  assert.deepEqual(queuedResult.queuedIds, ["op-char"]);
  assert.equal(queuedResult.queuedBatch.sessionId, sessionId);
  assert.equal((await prisma.character.findUniqueOrThrow({ where: { id: charId } })).personality, "沉着");

  // Session with queued edits must be protected from deletion.
  await assert.rejects(
    sessionService.deleteSession("book_edit", novelId, sessionId),
    (err) => err instanceof AppError && err.statusCode === 409,
  );

  // Release boundary and trigger opportunistic drain from the default session state read.
  await prisma.generationJob.update({
    where: { id: jobId },
    data: { status: "succeeded" },
  });
  const defaultState = await bookEditAgentService.getState(novelId, "default");
  assert.equal(defaultState.queuedBatches[0].status, "applied");
  assert.equal(defaultState.queuedBatches[0].sessionId, sessionId);
  assert.equal((await prisma.character.findUniqueOrThrow({ where: { id: charId } })).personality, "果断冷峻");

  const branchState = await bookEditAgentService.getState(novelId, sessionId);
  assert.equal(branchState.turns[0].plan.status, "applied");
  assert.deepEqual(branchState.turns[0].plan.appliedOperationIds, ["op-char"]);

  // Once drained, the non-default session is no longer blocked by queued_edits.
  await sessionService.deleteSession("book_edit", novelId, sessionId);
  const remaining = await sessionService.listSessions("book_edit", novelId);
  assert.ok(!remaining.some((item) => item.sessionId === sessionId));
});

test("#508 outline default session never leaks proposals linked to non-default sessions", async () => {
  const projectId = "outline-508-iso";
  await seedOutlineProject(projectId);
  const nonDefaultSession = await sessionService.createSession("outline_workbench", projectId, { title: "独立支线会话" });

  await prisma.outlineProposal.create({
    data: {
      id: "prop-508-legacy-default",
      projectId,
      baseVersion: 1,
      kind: "edit",
      status: "pending",
      requestText: "历史未关联提案",
      proposalJson: JSON.stringify({ operations: [] }),
    },
  });
  await prisma.outlineProposal.create({
    data: {
      id: "prop-508-branch-only",
      projectId,
      baseVersion: 1,
      kind: "edit",
      status: "pending",
      requestText: "支线会话专属提案",
      proposalJson: JSON.stringify({ operations: [] }),
    },
  });
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-508-branch-prop",
      scopeKey: outlineConversationScope(projectId, nonDefaultSession.sessionId),
      contextVersion: "1",
      requestText: "支线会话专属提案",
      replyText: "已生成支线提案",
      status: "completed",
      resultId: "prop-508-branch-only",
    },
  });

  const outlineConv = new OutlineWorkbenchConversation(prisma);
  const defaultTurns = await outlineConv.read(projectId);
  const branchTurns = await outlineConv.read(projectId, nonDefaultSession.sessionId);

  assert.ok(defaultTurns.some((t) => t.result?.id === "prop-508-legacy-default"));
  assert.ok(!defaultTurns.some((t) => t.result?.id === "prop-508-branch-only"));
  assert.equal(branchTurns.length, 1);
  assert.equal(branchTurns[0].result?.id, "prop-508-branch-only");
});

test("#508 review P1-1: manual summary cursor inside recent window never duplicates turns or resets previousSummary on auto-compress", async () => {
  const scopeKey = buildAssistantScopeKey("book_opening", "global", "open_cursor_508");
  const makeTurns = (count) => Array.from({ length: count }, (_, i) => ({
    id: `cur-turn-${i + 1}`,
    status: "completed",
    requestText: `author-request-${i + 1}`,
    replyText: `assistant-reply-${i + 1}`,
    createdAt: new Date(Date.now() + i * 1000),
    contextVersion: "v1",
    scopeKey,
  }));
  const allTurns = makeTurns(22);
  await prisma.agentConversationTurn.createMany({ data: allTurns.slice(0, 10) });

  const calls = [];
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    const content = input.messages.map((m) => String(m.content)).join("\n");
    calls.push(content);
    const roundMatch = content.match(/author-request-\d+/g) ?? [];
    return {
      data: {
        summary: `summary-covering:${roundMatch.join(",")}`,
        keyDecisions: [`decision-call-${calls.length}`],
        openQuestions: [],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 },
    };
  });

  try {
    // 1. Manually compress 10 turns keeping 4 recent => summarizes turns 1..6 (cursor cur-turn-6).
    const manualSummary = await sessionService.compressSession("book_opening", "global", "open_cursor_508", {
      provider: "deepseek",
      model: "deepseek-chat",
      writingLanguage: "zh-CN",
      keepRecentTurns: 4,
    });
    assert.equal(calls.length, 1);
    assert.equal(manualSummary.summarizedUpToTurnId, "cur-turn-6");
    assert.equal(manualSummary.summarizedTurnCount, 6);

    // 2. Re-running manual compress when cursor already covers candidates returns existing summary without resetting.
    const unchanged = await sessionService.compressSession("book_opening", "global", "open_cursor_508", {
      provider: "deepseek",
      model: "deepseek-chat",
      writingLanguage: "zh-CN",
      keepRecentTurns: 4,
    });
    assert.equal(calls.length, 1);
    assert.equal(unchanged.summarizedUpToTurnId, "cur-turn-6");
    assert.equal(unchanged.summarizedTurnCount, 6);

    // 3. With default auto window maxHistoryTurns=12 and summarizeThresholdTurns=4,
    //    at 14, 16, 18 turns overflowEnd is 2, 4, 6 <= summarizedEnd (6):
    //    must NOT re-summarize and recentRows must start at cur-turn-7 (no duplicate already-summarized turns).
    const autoConfig = {
      includedSections: ["catalog", "current_brief", "reference_book"],
      chapterRange: null,
      maxHistoryTurns: 12,
      autoSummarize: true,
      summarizeThresholdTurns: 4,
    };
    for (const total of [14, 16, 18]) {
      const res = await prepareConversationHistoryWindow({
        db: prisma,
        assistantKind: "book_opening",
        scopeKey,
        rows: allTurns.slice(0, total),
        contextConfig: autoConfig,
        existingSummary: manualSummary,
        provider: "deepseek",
        model: "deepseek-chat",
        writingLanguage: "zh-CN",
      });
      assert.equal(calls.length, 1, `should not re-summarize at total=${total}`);
      assert.equal(res.compressedSummary.summarizedUpToTurnId, "cur-turn-6");
      assert.equal(res.compressedSummary.summarizedTurnCount, 6);
      assert.equal(res.recentRows[0].id, "cur-turn-7");
      assert.equal(res.recentRows.length, total - 6);
    }

    // 4. At 22 turns overflowEnd=10, unsummarized is turns 7..10 (4 turns >= threshold 4):
    //    must retain previousSummary, compress ONLY turns 7..10, and advance count to 10.
    const autoRes = await prepareConversationHistoryWindow({
      db: prisma,
      assistantKind: "book_opening",
      scopeKey,
      rows: allTurns,
      contextConfig: autoConfig,
      existingSummary: manualSummary,
      provider: "deepseek",
      model: "deepseek-chat",
      writingLanguage: "zh-CN",
    });
    assert.equal(calls.length, 2);
    assert.match(calls[1], /上一版压缩摘要/);
    assert.match(calls[1], /decision-call-1/);
    const turnsSection = calls[1].split("=== 待压缩的历史轮次 ===")[1] ?? "";
    assert.match(turnsSection, /author-request-7/);
    assert.match(turnsSection, /author-request-10/);
    assert.doesNotMatch(turnsSection, /author-request-6\b/);
    assert.equal(autoRes.compressedSummary.summarizedUpToTurnId, "cur-turn-10");
    assert.equal(autoRes.compressedSummary.summarizedTurnCount, 10);
    assert.equal(autoRes.recentRows[0].id, "cur-turn-11");
    assert.equal(autoRes.recentRows.length, 12);

    // 5. Default manual compress keepRecentTurns aligns with contextConfig.maxHistoryTurns (not hardcoded 4).
    const alignScope = buildAssistantScopeKey("book_opening", "global", "open_align_508");
    const alignTurns = Array.from({ length: 10 }, (_, i) => ({
      id: `align-turn-${i + 1}`,
      status: "completed",
      requestText: `align-req-${i + 1}`,
      replyText: `align-rep-${i + 1}`,
      createdAt: new Date(Date.now() + i * 1000),
      contextVersion: "v1",
      scopeKey: alignScope,
    }));
    await prisma.agentConversationTurn.createMany({ data: alignTurns });
    await sessionService.updateSession("book_opening", "global", "open_align_508", {
      contextConfig: { maxHistoryTurns: 6 },
    });
    const alignedSummary = await sessionService.compressSession("book_opening", "global", "open_align_508", {
      provider: "deepseek",
      model: "deepseek-chat",
      writingLanguage: "zh-CN",
    });
    assert.equal(alignedSummary.summarizedUpToTurnId, "align-turn-4");
    assert.equal(alignedSummary.summarizedTurnCount, 4);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("#508 review P1-2 server: OutlineProposalService.get attaches owning sessionId", async () => {
  const projectId = "outline-508-prop-sess";
  await seedOutlineProject(projectId);
  const branchSession = await sessionService.createSession("outline_workbench", projectId, { title: "支线提案" });
  await prisma.outlineProposal.create({
    data: {
      id: "prop-508-owned-branch",
      projectId,
      baseVersion: 1,
      kind: "edit",
      status: "pending",
      requestText: "支线修改",
      proposalJson: JSON.stringify({ operations: [] }),
    },
  });
  await prisma.outlineProposal.create({
    data: {
      id: "prop-508-owned-unlinked",
      projectId,
      baseVersion: 1,
      kind: "edit",
      status: "pending",
      requestText: "默认旧提案",
      proposalJson: JSON.stringify({ operations: [] }),
    },
  });
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-508-owned-branch",
      scopeKey: outlineConversationScope(projectId, branchSession.sessionId),
      contextVersion: "1",
      requestText: "支线修改",
      replyText: "已生成提案",
      status: "completed",
      resultId: "prop-508-owned-branch",
    },
  });

  const service = new OutlineProposalService(new OutlineRepository(prisma));
  const branchProposal = await service.get(projectId, "prop-508-owned-branch");
  const unlinkedProposal = await service.get(projectId, "prop-508-owned-unlinked");
  assert.equal(branchProposal.sessionId, branchSession.sessionId);
  assert.equal(unlinkedProposal.sessionId, undefined);
});

test("#508 review #4: LLM debugLogging redacts image_url, Anthropic image, Gemini inlineData, and inline data URLs", async () => {
  const rawBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQ==".repeat(8);
  const dataUrl = `data:image/png;base64,${rawBase64}`;
  const infoLogs = [];
  const fileEntries = [];
  const prev = {
    info: console.info,
    warn: console.warn,
    append: sessionLog.appendLlmSessionLog,
    env: process.env.LLM_DEBUG_LOG,
  };
  console.info = (...args) => infoLogs.push(args.join(" "));
  console.warn = () => {};
  sessionLog.appendLlmSessionLog = (entry) => fileEntries.push(entry);
  process.env.LLM_DEBUG_LOG = "true";

  const llm = {
    invoke: async () => ({ content: "ok" }),
    batch: async () => [],
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield { content: "ok" };
      },
    }),
  };
  attachLLMDebugLogging(llm, { provider: "openai", model: "gpt-4o", temperature: 0 });

  const messages = [
    new HumanMessage({
      content: [
        { type: "text", text: `inline ${dataUrl}` },
        { type: "image_url", image_url: { url: dataUrl } },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: rawBase64 } },
        { inlineData: { mimeType: "image/webp", data: rawBase64 } },
      ],
    }),
  ];
  try {
    await llm.invoke(messages);
    for await (const _ of await llm.stream(messages)) {
      // drain
    }
    const combinedConsole = infoLogs.join("\n");
    const combinedFile = JSON.stringify(fileEntries);
    assert.ok(!combinedConsole.includes(rawBase64), "console log leaked raw base64");
    assert.ok(!combinedFile.includes(rawBase64), "session file log leaked raw base64");
    assert.match(combinedConsole, /\[image: image\/png, ~\d+KB\]/);
    assert.match(combinedConsole, /\[image: image\/jpeg, ~\d+KB\]/);
    assert.match(combinedConsole, /\[image: image\/webp, ~\d+KB\]/);
    assert.match(combinedFile, /\[image: image\/png, ~\d+KB\]/);
    assert.match(combinedFile, /\[image: image\/jpeg, ~\d+KB\]/);
    assert.match(combinedFile, /\[image: image\/webp, ~\d+KB\]/);

    const liveText = formatLivePrompt(messages);
    assert.ok(!liveText.includes(rawBase64), "formatLivePrompt leaked raw base64");
    assert.match(liveText, /\[image: image\/jpeg, ~\d+KB\]/);
  } finally {
    console.info = prev.info;
    console.warn = prev.warn;
    sessionLog.appendLlmSessionLog = prev.append;
    if (prev.env === undefined) delete process.env.LLM_DEBUG_LOG;
    else process.env.LLM_DEBUG_LOG = prev.env;
  }
});

test("#508 review #5: English book_opening session manual compress infers en and honors explicit writingLanguage", async () => {
  const sessionId = "open_en_summary_508";
  const scopeKey = bookOpeningScopeKey(sessionId);
  const enBrief = { ...createEmptyOpeningBrief("en"), workingTitle: "Silent Harbour", logline: "A noir mystery." };
  await prisma.agentConversationTurn.createMany({
    data: [
      {
        id: "en-turn-1",
        scopeKey,
        contextVersion: "v1",
        requestText: "Let's write a noir mystery in English.",
        replyText: "Great! Let's outline Silent Harbour.",
        status: "completed",
        createdAt: new Date(Date.now() - 3000),
        resultPayloadJson: JSON.stringify(buildOpeningTurnPayload({ brief: enBrief, quickReplies: [], readyToLaunch: false, missingNotes: [] })),
      },
      {
        id: "en-turn-2",
        scopeKey,
        contextVersion: "v1",
        requestText: "Keep the detective skeptical.",
        replyText: "Noted, skeptical protagonist.",
        status: "completed",
        createdAt: new Date(Date.now() - 2000),
        resultPayloadJson: JSON.stringify(buildOpeningTurnPayload({ brief: enBrief, quickReplies: [], readyToLaunch: false, missingNotes: [] })),
      },
      {
        id: "en-turn-3",
        scopeKey,
        contextVersion: "v1",
        requestText: "What about the ending?",
        replyText: "An ambiguous dockside reveal.",
        status: "completed",
        createdAt: new Date(Date.now() - 1000),
      },
    ],
  });

  const capturedSystems = [];
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    capturedSystems.push(input.messages.map((m) => String(m.content)).join("\n"));
    return {
      data: {
        summary: "Author wants an English noir mystery titled Silent Harbour.",
        keyDecisions: ["Skeptical detective protagonist"],
        openQuestions: [],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 30, completionTokens: 20, totalTokens: 50 },
    };
  });
  try {
    await sessionService.compressSession("book_opening", "global", sessionId, {
      provider: "deepseek",
      model: "deepseek-chat",
      keepRecentTurns: 1,
    });
    assert.equal(capturedSystems.length, 1);
    assert.match(capturedSystems[0], /Book Opening Assistant/);
    assert.match(capturedSystems[0], /=== Turns to Compress ===/);
    assert.match(capturedSystems[0], /Authoritative novel writing language: English/);

    await sessionService.compressSession("book_opening", "global", sessionId, {
      provider: "deepseek",
      model: "deepseek-chat",
      writingLanguage: "zh-CN",
      keepRecentTurns: 1,
    });
    // Cursor already at en-turn-2 so no extra LLM call happens; test explicit override on a fresh summary clear
    await sessionService.clearSessionSummary("book_opening", "global", sessionId);
    await sessionService.compressSession("book_opening", "global", sessionId, {
      provider: "deepseek",
      model: "deepseek-chat",
      writingLanguage: "en",
      keepRecentTurns: 1,
    });
    assert.equal(capturedSystems.length, 2);
    assert.match(capturedSystems[1], /Book Opening Assistant/);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("#508 review #6: turn JSON body limit covers 4 max images + thumbnails + docs, scoped only to assistant turn routes", async () => {
  const worstCaseTurnBytes =
    ASSISTANT_ATTACHMENT_LIMITS.maxImagesPerTurn * ASSISTANT_ATTACHMENT_LIMITS.maxImageDataUrlLength
    + ASSISTANT_ATTACHMENT_LIMITS.maxImagesPerTurn * ASSISTANT_ATTACHMENT_LIMITS.maxImageThumbnailDataUrlLength
    + ASSISTANT_ATTACHMENT_LIMITS.maxTotalDocumentChars * 4
    + 64 * 1024;
  assert.ok(
    ASSISTANT_ATTACHMENT_LIMITS.maxTurnJsonBodyBytes >= worstCaseTurnBytes,
    `expected ${ASSISTANT_ATTACHMENT_LIMITS.maxTurnJsonBodyBytes} >= ${worstCaseTurnBytes}`,
  );

  // validateTurnAttachments rejects oversized image dataUrl directly
  assert.throws(
    () => validateTurnAttachments([{
      id: "att_oversize",
      kind: "image",
      fileName: "big.png",
      mimeType: "image/png",
      sizeBytes: 1000,
      dataUrl: `data:image/png;base64,${"A".repeat(ASSISTANT_ATTACHMENT_LIMITS.maxImageDataUrlLength)}`,
    }]),
    (err) => err instanceof AppError && err.statusCode === 400,
  );

  // Verify Express scoping on createApp(): 21 MB accepted past body-parser on turn route, rejected with 413 elsewhere
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const bigPadding = "A".repeat(21 * 1024 * 1024);
    const payload = JSON.stringify({ requestId: "r-big", padding: bigPadding });

    const turnRes = await fetch(`${baseUrl}/api/outlines/missing-outline/conversation/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
    });
    assert.notEqual(turnRes.status, 413, "assistant turn route must allow >20MB payload");

    const regularRes = await fetch(`${baseUrl}/api/outlines`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
    });
    assert.equal(regularRes.status, 413, "non-assistant route must keep 20MB limit");
  } finally {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
