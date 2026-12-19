const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma } = require("../dist/db/prisma");
const { auditService } = require("../dist/services/audit/AuditService");
const { NovelCoreReviewService } = require("../dist/services/novel/novelCoreReviewService");
const { ragServices } = require("../dist/services/rag");
const runner = require("../dist/prompting/core/promptRunner");
const context = require("../dist/services/audit/auditPromptContext");

test("focused review rejects empty manuscripts before invoking a model", async (t) => {
  const find = prisma.chapter.findFirst;
  t.after(() => { prisma.chapter.findFirst = find; });
  prisma.chapter.findFirst = async () => ({ content: "  " });
  await assert.rejects(new NovelCoreReviewService().reviewChapter("n", "c", { focusRequest: "check voice" }),
    (error) => error.details?.code === "FOCUSED_REVIEW_EMPTY");
});

test("failed or incomplete focused reviews never return rule scores", async (t) => {
  const find = prisma.novel.findUnique;
  t.after(() => { prisma.novel.findUnique = find; });
  prisma.novel.findUnique = async () => null;
  t.mock.method(ragServices.hybridRetrievalService, "buildContextBlock", async () => "");
  t.mock.method(context, "resolveAuditChapterContextBlocks", async () => []);
  const call = t.mock.method(runner, "runStructuredPrompt", async () => { throw new Error("timeout"); });
  const invoke = (focusRequest) => auditService.invokeAuditLLM("n", "book", "title", "The bell rang.", ["plot"], { focusRequest });
  await assert.rejects(invoke("check voice"), /timeout/);
  assert.ok(Number.isFinite((await invoke(undefined)).score.overall));
  for (const score of [undefined, {}, { overall: 70 }]) {
    call.mock.mockImplementation(async () => ({ output: { score, issues: [] } }));
    await assert.rejects(invoke("check voice"), (error) => error.details?.code === "FOCUSED_REVIEW_INCOMPLETE");
  }
  const score = { coherence: 0, repetition: 80, pacing: 65, voice: 90, engagement: 75, overall: 62 };
  call.mock.mockImplementation(async () => ({ output: { score, issues: [] } }));
  assert.deepEqual(await invoke("check voice"), { score, issues: [] });
});
