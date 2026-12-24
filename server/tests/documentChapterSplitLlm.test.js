const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { withExecutionSignal } = require("../dist/platform/runtime/execution/index.js");
const { DocumentChapterService } = require("../dist/services/knowledge/DocumentChapterService.js");

async function withService(runPrompt, work) {
  const original = {
    findUnique: prisma.knowledgeDocumentVersion.findUnique,
    findMany: prisma.documentChapter.findMany,
    transaction: prisma.$transaction,
    run: promptRunner.runStructuredPrompt,
  };
  const rows = [];
  const content = "没有任何章节标题的长文本。".repeat(60);
  prisma.knowledgeDocumentVersion.findUnique = async () => ({ id: "v1", documentId: "d1", content });
  prisma.documentChapter.findMany = async () => rows.map((row, i) => ({
    id: `c${i}`, ...row, summary: null, createdAt: new Date(0), updatedAt: new Date(0),
  }));
  prisma.$transaction = async (cb) => cb({
    documentChapter: {
      deleteMany: async () => ({ count: 0 }),
      createMany: async ({ data }) => { rows.push(...data); return { count: data.length }; },
    },
  });
  promptRunner.runStructuredPrompt = runPrompt;
  try {
    return await work(new DocumentChapterService(), rows);
  } finally {
    prisma.knowledgeDocumentVersion.findUnique = original.findUnique;
    prisma.documentChapter.findMany = original.findMany;
    prisma.$transaction = original.transaction;
    promptRunner.runStructuredPrompt = original.run;
  }
}

test("LLM chapter split does not hardcode a provider and carries attribution", async () => {
  let captured;
  await withService(async (input) => {
    captured = input.options;
    return { output: { chapters: [] } };
  }, async (service) => {
    await service.rebuildChaptersForVersion("v1", "d1");
  });
  assert.ok(captured);
  assert.equal(captured.provider, undefined);
  assert.ok(captured.stage);
  assert.ok(captured.entrypoint);
  assert.ok(captured.timeoutMs > 0);
});

test("LLM chapter split rethrows cancellation instead of saving a single chapter", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  await withService(async () => {
    controller.abort(reason);
    throw reason;
  }, async (service, rows) => {
    await assert.rejects(
      withExecutionSignal(controller.signal, () => service.rebuildChaptersForVersion("v1", "d1")),
      /cancelled/,
    );
    assert.equal(rows.length, 0);
  });
});

test("LLM chapter split falls back to a single chapter and warns on ordinary failures", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    await withService(async () => { throw new Error("no channel"); }, async (service) => {
      const result = await service.rebuildChaptersForVersion("v1", "d1");
      assert.equal(result.splitter, "single");
    });
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnings.length, 1);
  assert.match(JSON.stringify(warnings[0]), /no channel/);
});
