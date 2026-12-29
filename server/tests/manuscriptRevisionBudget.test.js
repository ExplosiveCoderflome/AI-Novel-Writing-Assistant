const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manuscript-revision-budget-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  AI_NOVEL_RUNTIME: "desktop",
  AI_NOVEL_APP_DATA_DIR: dir,
  DATABASE_URL: `file:${path.join(dir, "budget.db")}`,
});

const runnerPath = require.resolve("../dist/prompting/core/promptRunner");
let calls = [];
function mockOutput({ asset, promptInput: p }) {
  switch (asset.id) {
    case "manuscript.chapter.extract":
      return {
        summary: p.sourceText.slice(0, 24),
        characters: [],
        facts: [],
        unresolved: [],
        evidence: [{ quote: p.sourceText.slice(0, Math.min(8, p.sourceText.length)) }],
      };
    case "manuscript.outline.merge":
      return { summary: "基线摘要", theme: "测试题材", tone: "克制", endingDirection: "原稿结局" };
    case "manuscript.outline.verify":
      return { warnings: [] };
    case "manuscript.chapter.diagnose":
      return { diagnosticCards: [] };
    case "novel.chapter_editor.rewrite_candidates":
      return {
        candidates: [1, 2].map((index) => ({
          label: `候选${index}`,
          content: `${p.selectedText.slice(0, 12)}修订${index}。`,
          summary: "保留事实",
          rationale: "调整表达",
          riskNotes: [],
          semanticTags: [],
        })),
      };
    default:
      throw Error(`UNEXPECTED_PROMPT_ASSET:${asset.id}`);
  }
}
require.cache[runnerPath] = {
  id: runnerPath,
  filename: runnerPath,
  loaded: true,
  exports: {
    runStructuredPrompt: async (request) => {
      calls.push(request);
      return { output: request.asset.outputSchema.parse(mockOutput(request)) };
    },
  },
};

const { prisma } = require("../dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("../dist/db/runtimeMigrations");
const basePath = "../dist/modules/novel/manuscript/application/";
const { ManuscriptImportService } = require(basePath + "ManuscriptImportService");
const { ManuscriptBaselineService, registerManuscriptBaselineTask } = require(basePath + "ManuscriptBaselineService");
const { ManuscriptRevisionService, registerManuscriptRevisionTasks, buildManuscriptRevisionContext } = require(basePath + "ManuscriptRevisionService");
const { ManuscriptWorkspaceService, takeManuscriptSnapshot } = require(basePath + "ManuscriptWorkspaceService");
const { ManuscriptTaskService } = require(basePath + "ManuscriptTasks");

const imports = new ManuscriptImportService();
const baselines = new ManuscriptBaselineService();
const revisions = new ManuscriptRevisionService();
const workspace = new ManuscriptWorkspaceService();
const tasks = new ManuscriptTaskService();
let sequence = 0;
const key = () => `revision-budget-${++sequence}`;

test.before(async () => {
  await ensureRuntimeDatabaseReady();
  registerManuscriptBaselineTask();
  registerManuscriptRevisionTasks();
});
test.beforeEach(() => { calls = []; });
test.after(async () => {
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function fixture(parts) {
  const text = parts.join("");
  const imported = await imports.create({
    bytes: Buffer.from(text),
    title: key(),
    narrativeForm: "long_novel",
    requestKey: key(),
  });
  let start = 0;
  const units = parts.map((part, index) => {
    const unit = {
      draftId: `unit-${index}`,
      title: `第${index + 1}章`,
      role: "body",
      needsReview: false,
      range: { start, end: start + part.length },
    };
    start += part.length;
    return unit;
  });
  const partition = await imports.partition(imported.sessionId, 1, imported.sourceHash, units);
  const book = await imports.confirm(
    imported.sessionId,
    partition.version,
    imported.sourceHash,
    partition.coverage.coverageHash,
    key(),
    key(),
  );
  return { ...imported, ...book, text, parts, units: (await workspace.get(imported.projectId)).units };
}

async function base(f, index = 0) {
  const snapshot = await takeManuscriptSnapshot(prisma, f.projectId, f.units[index].id);
  return {
    expectedStructureVersion: snapshot.structureVersion,
    baseUnitRevision: snapshot.unitRevision,
    baseContentHash: snapshot.contentHash,
    baselineOutlineRevisionId: snapshot.baselineRevisionId,
    baseWorkingOutlineRevisionId: snapshot.workingRevisionId,
    requestKey: key(),
  };
}

async function ready(parts) {
  const f = await fixture(parts);
  const proposal = await baselines.preview(f.projectId, {
    sourceHash: f.sourceHash,
    expectedStructureVersion: 1,
    requestKey: key(),
  });
  if (proposal.status === "generating") await tasks.execute(proposal.id);
  const view = await workspace.proposal(f.projectId, proposal.id);
  await baselines.confirm(f.projectId, {
    proposalId: view.id,
    candidateRevisionId: view.candidateRevisionId,
    sourceHash: f.sourceHash,
    coverageHash: view.coverageHash,
    expectedStructureVersion: 1,
    requestKey: key(),
  });
  return f;
}

test("原稿上下文完整保留 12000 字章尾内容，不再过早截断在 8000", async () => {
  const tail = "章尾哨兵";
  const body = "x".repeat(12000 - tail.length) + tail;
  assert.equal(body.length, 12000);
  const f = await ready([body]);
  const context = await buildManuscriptRevisionContext(f.projectId, f.units[0].id);
  assert.equal(context.source.excerpted, false);
  assert.equal(context.source.originalText.length, body.length);
  assert.ok(context.source.originalText.includes(tail));
});

test("非空白字符恰好 12000 字的整章（含额外空白换行）通过原稿修订入口并生成候选", async () => {
  const body = `${"x".repeat(12000)}\n`;
  assert.equal(body.replace(/\s+/g, "").length, 12000);
  assert.ok(body.length > 12000);
  const f = await ready([body]);
  const proposal = await revisions.rewrite(f.projectId, f.units[0].id, {
    ...(await base(f, 0)),
    operation: "polish",
    instruction: "保留事实调整表达",
  });
  await tasks.execute(proposal.id);
  const result = await workspace.proposal(f.projectId, proposal.id);
  assert.equal(result.status, "pending", `rewrite task failed: ${JSON.stringify(result)}`);
  assert.ok(calls.some((request) => request.asset.id === "novel.chapter_editor.rewrite_candidates"));
});

test("12001 个非空白字符的整章被原稿修订入口拒绝，合法选区仍放行", async () => {
  const body = "x".repeat(12001);
  const f = await ready([body]);
  const rejectedInput = {
    ...(await base(f, 0)),
    operation: "polish",
    instruction: "保留事实调整表达",
  };
  await assert.rejects(
    () => revisions.rewrite(f.projectId, f.units[0].id, rejectedInput),
    /MANUSCRIPT_CHAPTER_TOO_LONG/,
  );
  const selection = { from: 0, to: 100, text: body.slice(0, 100) };
  const proposal = await revisions.rewrite(f.projectId, f.units[0].id, {
    ...(await base(f, 0)),
    operation: "polish",
    instruction: "保留事实调整表达",
    selection,
  });
  await tasks.execute(proposal.id);
  const result = await workspace.proposal(f.projectId, proposal.id);
  assert.equal(result.status, "pending", `selection rewrite failed: ${JSON.stringify(result)}`);
});

test("含段间空白与 CRLF 的 12000 非空白字符章节在上下文中完整保留且不误标截断", async () => {
  const tail = "章尾哨兵";
  const core = "x".repeat(12000 - tail.length) + tail;
  const body = `${core.slice(0, 4000)}\r\n\r\n${core.slice(4000, 8000)}\r\n  \r\n${core.slice(8000)}\r\n`;
  assert.equal(body.replace(/\s+/g, "").length, 12000);
  assert.ok(body.length > 12000);
  const f = await ready([body]);
  const context = await buildManuscriptRevisionContext(f.projectId, f.units[0].id);
  assert.equal(context.source.excerpted, false);
  assert.equal(context.source.originalText, body);
  assert.ok(context.source.originalText.endsWith(`${tail}\r\n`));
});

test("超过 12000 非空白字符且边界含代理对表情时安全截断不拆裂字符", async () => {
  const body = "x".repeat(11999) + "😀" + "后文";
  const f = await ready([body]);
  const context = await buildManuscriptRevisionContext(f.projectId, f.units[0].id);
  assert.equal(context.source.excerpted, true);
  const nonWsCount = context.source.originalText.replace(/\s+/g, "").length;
  assert.ok(nonWsCount <= 12000);
  assert.equal(nonWsCount, 11999);
  const lastCode = context.source.originalText.charCodeAt(context.source.originalText.length - 1);
  assert.ok(!(lastCode >= 0xd800 && lastCode <= 0xdbff), "truncated text must not end with lone high surrogate");
});

test("原稿 HTTP 错误与导入互斥校验返回结构化 uiMessage", async () => {
  const express = require("express");
  const { manuscriptRouter, manuscriptErrorHandler } = require("../dist/modules/novel/manuscript/http/manuscriptRoutes");
  const { errorHandler } = require("../dist/middleware/errorHandler");
  const app = express().use(express.json());
  app.get("/__test/too-long", (_req, _res, next) => next(new Error("MANUSCRIPT_CHAPTER_TOO_LONG")));
  app.get("/__test/source-invalid", (_req, _res, next) => next(new Error("MANUSCRIPT_SOURCE_INVALID")));
  app.use("/manuscripts", manuscriptRouter);
  app.use(manuscriptErrorHandler);
  app.use(errorHandler);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const tooLongRes = await fetch(`${baseUrl}/__test/too-long`);
    assert.equal(tooLongRes.status, 422);
    const tooLongBody = await tooLongRes.json();
    assert.equal(tooLongBody.code, "MANUSCRIPT_CHAPTER_TOO_LONG");
    assert.deepEqual(tooLongBody.uiMessage, {
      key: "serviceErrors:manuscriptChapterTooLong",
      params: { limit: 12000 },
    });

    const invalidRes = await fetch(`${baseUrl}/__test/source-invalid`);
    assert.equal(invalidRes.status, 422);
    const invalidBody = await invalidRes.json();
    assert.equal(invalidBody.code, "MANUSCRIPT_SOURCE_INVALID");
    assert.deepEqual(invalidBody.uiMessage, {
      key: "serviceErrors:manuscriptSourceInvalid",
    });

    const conflictRes = await fetch(`${baseUrl}/manuscripts/imports`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "测试原稿",
        narrativeForm: "long_novel",
        pastedText: "正文",
        fileBase64: Buffer.from("正文").toString("base64"),
        requestKey: "exclusive-check",
      }),
    });
    assert.equal(conflictRes.status, 400);
    const conflictBody = await conflictRes.json();
    assert.equal(conflictBody.code, "VALIDATION_ERROR");
    assert.equal(conflictBody.uiDetails[0].key, "validation:manuscript.importSourceExclusive");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
