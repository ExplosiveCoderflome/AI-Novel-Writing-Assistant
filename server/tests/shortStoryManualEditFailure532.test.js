const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript-legacy");
const { PrismaClient } = require("@prisma/client");
const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

const moduleRoot = path.resolve(__dirname, "../src/modules/novel/short-story");
const direction = { id: "d1", title: "样例", premise: "调查真相", coreExperience: "揭露秘密",
  protagonist: "小林", centralConflict: "证据被隐瞒", endingPromise: "揭开真相", styleKeywords: ["直接"] };
const storyPlan = { title: "样例", targetWordCount: 3000, endingPromise: "揭开真相",
  segments: [1, 2, 3].map((order) => ({ order, targetWordCount: 1000, purpose: "推进" + order })),
  causalContract: { fixedFacts: ["主角持有原始证据"] } };
let prisma;
let tempDir;
let sequence = 0;

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "short-story-532-"));
  const url = initializeTemporarySqliteDatabase(tempDir, "fixture.db", { autoCleanup: true });
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
  await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "AppSetting" ("key" TEXT NOT NULL PRIMARY KEY, "value" TEXT NOT NULL, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)');
  require("../dist/db/prisma").prisma = prisma;
});
test.after(async () => {
  await prisma?.$disconnect();
  if (tempDir) {
    assert.equal(fs.realpathSync(path.dirname(tempDir)), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(tempDir).startsWith("short-story-532-"));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

async function fixture() {
  const id = "issue-532-" + ++sequence;
  const novel = await prisma.novel.create({ data: { title: id, narrativeForm: "short_story", targetWordCount: 3000 } });
  const task = await prisma.novelWorkflowTask.create({ data: { novelId: novel.id, lane: "creation_studio",
    title: id, status: "failed", checkpointType: "direction_confirmed" } });
  const intent = await prisma.novelIntentVersion.create({ data: { novelId: novel.id, workflowTaskId: task.id,
    version: 1, status: "active", source: "initial", originalExpression: "原始想法",
    structuredIntentJson: JSON.stringify({ understanding: "揭开真相", recommendedTargetWordCount: 3000,
      directions: [direction] }), impactScopeJson: JSON.stringify({ selectedDirectionId: "d1" }) } });
  const saved = await prisma.shortStoryPlan.create({ data: { novelId: novel.id, intentVersionId: intent.id,
    status: "completed", targetWordCount: 3000, endingPromise: storyPlan.endingPromise,
    structureJson: JSON.stringify(storyPlan), segments: { create: storyPlan.segments.map((segment) => ({
      novelId: novel.id, order: segment.order, targetWordCount: segment.targetWordCount,
      status: "pending", content: "",
    })) } }, include: { segments: { orderBy: { order: "asc" } } } });
  return { novel, task, saved };
}

function harness(generate) {
  const calls = [];
  const cache = new Map();
  const scheduled = [];
  class AppError extends Error { constructor(message, statusCode) { super(message); this.statusCode = statusCode; } }
  class Workflow {
    async markTaskRunning(id, input) { return prisma.novelWorkflowTask.update({ where: { id }, data: {
      status: "running", currentItemKey: input.itemKey, currentItemLabel: input.itemLabel } }); }
    async markTaskFailed(id, message, input) { return prisma.novelWorkflowTask.update({ where: { id }, data: {
      status: "failed", lastError: message, currentItemKey: input.itemKey, currentItemLabel: input.itemLabel } }); }
    async retryTask(id) { return prisma.novelWorkflowTask.update({ where: { id }, data: { status: "queued", lastError: null } }); }
    async recordCheckpoint(id, input) { return prisma.novelWorkflowTask.update({ where: { id }, data: {
      status: input.checkpointType === "workflow_completed" ? "succeeded" : "waiting_approval",
      checkpointType: input.checkpointType, checkpointSummary: input.checkpointSummary,
      currentItemLabel: input.itemLabel } }); }
  }
  const prompts = require("../dist/prompting/prompts/shortStory/shortStory.prompts");
  const assets = Object.fromEntries(["shortStoryPlanPrompt", "shortStorySegmentWritePrompt", "shortStoryFullAuditPrompt",
    "shortStoryPatchRepairPrompt"].map((name) => [name, { id: name }]));
  assets.shortStoryProseBudget = prompts.shortStoryProseBudget;
  assets.shortStoryLengthAssessment = prompts.shortStoryLengthAssessment;
  function load(file) {
    file = path.resolve(file);
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} }; cache.set(file, module);
    const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const requireStub = (id) => {
      if (id.endsWith("/diagnostics/StructuredDiagnosticStore")) return { ...require("../dist/platform/llm/diagnostics/StructuredDiagnosticStore"), latestStructuredDiagnostic: async () => null, canRetryStructuredTask: async () => true };
      if (id.endsWith("/llm/compatibility")) return require("../dist/llm/compatibility");
      if (id.endsWith("/llm/structuredOutput")) return require("../dist/llm/structuredOutput");
      if (id === "@prisma/client" || id.startsWith("@ai-novel/shared/")) return require(id);
      if (id.endsWith("/director/NovelDirectorService")) return { NovelDirectorService: class {} };
      if (id.endsWith("/NovelCreateResourceRecommendationService")) return { novelCreateResourceRecommendationService: { resolveRequired: async () => ({ genreId: null, primaryStoryModeId: null }) } };
      if (id.endsWith("/workflow/novelWorkflow.shared")) return { parseSeedPayload: (raw) => JSON.parse(raw ?? "{}"), resumeTargetToRoute: () => "/create" };
      if (id.endsWith("/creation/creationIntent.prompts")) return { creationIntentInterpretPrompt: { id: "creationIntentInterpretPrompt" } };
      if (id.endsWith("/creation/shortStoryReference.prompts")) return { shortStoryReferenceExtractPrompt: { id: "shortStoryReferenceExtractPrompt" } };
      if (id === "../../writing-platform") return { supportsWritingPlatformForm: () => true, writingPlatformProfileService: { snapshot: async (platform) => ({ platform, profileVersion: 1, label: "测试平台", guidance: {} }) } };
      if (id === "node:crypto") return require(id);
      if (id.endsWith("/bookAnalysis/shared/bookAnalysis.status")) return require("../dist/services/bookAnalysis/shared/bookAnalysis.status");
      if (id === "zod") return require(id);
      if (id.endsWith("/db/prisma")) return { prisma };
      if (id.endsWith("/production/common")) return require("../dist/modules/production/common");
      if (id === "./shortStoryAuditPolicy") return require("../dist/modules/novel/short-story/application/shortStoryAuditPolicy");
      if (id.endsWith("/middleware/errorHandler")) return { AppError };
      if (id.endsWith("/core/promptRunner")) return { runStructuredPrompt: async (input) => {
        calls.push({
          asset: input.asset.id,
          order: input.promptInput.segment?.order,
          previousContentTail: input.promptInput.previousContentTail,
          previousContinuity: input.promptInput.previousContinuity,
        });
        return { output: await generate(input) };
      } };
      if (id.endsWith("/shortStory/shortStory.prompts")) return assets;
      if (id.endsWith("/workflow/NovelWorkflowService")) return { NovelWorkflowService: Workflow };
      if (id.endsWith("/storyMode/storyModeProfile")) return { buildStoryModePromptBlock: () => "", parseStoryModeProfileJson: () => null };
      if (id.endsWith("/services/styleEngine/StyleRuntimeResolver")) return { StyleRuntimeResolver: class { async resolve() { return { context: { compiledBlocks: { contract: null } } }; } } };
      if (id.startsWith(".")) {
        let resolved = path.resolve(path.dirname(file), id + ".ts");
        if (!fs.existsSync(resolved)) resolved = path.resolve(path.dirname(file), id, "index.ts");
        assert.ok(resolved.startsWith(path.resolve(moduleRoot, "..") + path.sep));
        return load(resolved);
      }
      throw new Error("Unexpected dependency: " + id);
    };
    vm.runInNewContext(code, { module, exports: module.exports, require: requireStub, console, Date,
      setImmediate: (callback) => scheduled.push(callback), setInterval, clearInterval, setTimeout, clearTimeout }, { filename: file });
    return module.exports;
  }
  return {
    studio: new (load(path.join(moduleRoot, "application/ShortStoryStudioService.ts")).ShortStoryStudioService)(),
    production: new (load(path.join(moduleRoot, "application/ShortStoryProductionService.ts")).ShortStoryProductionService)(), calls, scheduled,
  };
}

const rowsFor = (novelId) => prisma.shortStorySegment.findMany({ where: { novelId }, orderBy: { order: "asc" } });

test("manual save wins over a failed writer and retry reuses it through full audit", async () => {
  const f = await fixture();
  let savedManually = false;
  const first = harness(async (input) => {
    if (input.asset.id === "shortStorySegmentWritePrompt" && !savedManually) {
      savedManually = true;
      await first.studio.updateSegment(f.novel.id, f.saved.segments[0].id,
        { expectedVersion: f.saved.segments[0].version, content: "作者保存的第一段" });
      throw new Error("injected writer failure after manual save");
    }
    return { content: "新正文" + input.promptInput.segment.order, continuitySummary: "证据推进并进入下一步调查。" };
  });
  await first.studio.retryProduction(f.novel.id);
  await assert.rejects(first.production.run(f.task.id), /writer failure after manual save/);
  let rows = await rowsFor(f.novel.id);
  assert.equal(rows[0].status, "completed");
  assert.equal(rows[0].content, "作者保存的第一段");
  assert.ok(rows[0].userEditedAt);

  const resumed = harness(async (input) => input.asset.id === "shortStoryFullAuditPrompt"
    ? { decision: "accepted", summary: "完成", issues: [] }
    : input.asset.id === "shortStoryPatchRepairPrompt"
      ? { patches: [], residualQualityDebt: [] }
    : { content: "新正文" + input.promptInput.segment.order, continuitySummary: "证据推进并进入下一步调查。" });
  await resumed.studio.retryProduction(f.novel.id);
  await resumed.production.run(f.task.id);
  rows = await rowsFor(f.novel.id);
  assert.deepEqual(resumed.calls.map((call) => call.asset), [
    "shortStorySegmentWritePrompt", "shortStorySegmentWritePrompt", "shortStoryFullAuditPrompt",
  ]);
  assert.equal(rows[0].status, "completed");
  assert.equal(rows[0].content, "作者保存的第一段");
  assert.deepEqual(rows.slice(1).map((row) => row.content), ["新正文2", "新正文3"]);
  assert.equal((await prisma.novelWorkflowTask.findUnique({ where: { id: f.task.id } })).status, "succeeded");
});

test("historical failed segment with saved manual prose safely heals to completed on retry", async () => {
  const f = await fixture();
  const editedAt = new Date("2026-12-20T08:00:00.000Z");
  await prisma.shortStorySegment.update({
    where: { id: f.saved.segments[0].id },
    data: { status: "completed", content: "已完成的第一段正文" },
  });
  await prisma.shortStorySegment.update({
    where: { id: f.saved.segments[1].id },
    data: {
      status: "failed",
      content: "作者此前已手动保存的第二段正文",
      userEditedAt: editedAt,
      version: 3,
    },
  });
  await prisma.shortStorySegment.update({
    where: { id: f.saved.segments[2].id },
    data: { status: "pending", content: "" },
  });

  const h = harness(async (input) => input.asset.id === "shortStoryFullAuditPrompt"
    ? { decision: "accepted", summary: "历史作品已恢复并通过全篇检查", issues: [] }
    : { content: "新正文" + input.promptInput.segment.order, continuitySummary: "第三段承接人工修改后的第二段并收束真相。" });
  await h.studio.retryProduction(f.novel.id);
  await h.production.run(f.task.id);

  const rows = await rowsFor(f.novel.id);
  assert.deepEqual(h.calls.map((call) => `${call.asset}:${call.order ?? ""}`), [
    "shortStorySegmentWritePrompt:3",
    "shortStoryFullAuditPrompt:",
  ]);
  assert.equal(rows[1].status, "completed");
  assert.equal(rows[1].content, "作者此前已手动保存的第二段正文");
  assert.equal(rows[1].version, 3);
  assert.equal(rows[1].userEditedAt?.toISOString(), editedAt.toISOString());
  assert.equal((await prisma.novelWorkflowTask.findUnique({ where: { id: f.task.id } })).status, "succeeded");
});

test("an unedited generating segment is marked failed after a writer error", async () => {
  const f = await fixture();
  const h = harness((input) => {
    if (input.asset.id === "shortStorySegmentWritePrompt") throw new Error("injected unedited writer failure");
    if (input.asset.id === "shortStoryFullAuditPrompt") return { decision: "accepted", summary: "完成", issues: [] };
    throw new Error("unexpected prompt: " + input.asset.id);
  });
  await h.studio.retryProduction(f.novel.id);
  await assert.rejects(h.production.run(f.task.id), /unedited writer failure/);
  const rows = await rowsFor(f.novel.id);
  assert.equal(rows[0].status, "failed");
  assert.equal(rows[0].userEditedAt, null);
});

test("#532 when manual save intercepts a succeeding writer on segment 2, segment 3 receives the author-saved segment 2 prose", async () => {
  const f = await fixture();
  await prisma.shortStorySegment.update({
    where: { id: f.saved.segments[0].id },
    data: { status: "completed", content: "第一段已完成正文", qualityResultJson: JSON.stringify({ continuitySummary: "第一段摘要：旧线索。" }) },
  });
  let savedDuringSeg2 = false;
  const h = harness(async (input) => {
    if (input.asset.id === "shortStorySegmentWritePrompt" && input.promptInput.segment.order === 2 && !savedDuringSeg2) {
      savedDuringSeg2 = true;
      await h.studio.updateSegment(f.novel.id, f.saved.segments[1].id, {
        expectedVersion: f.saved.segments[1].version,
        content: "作者在第二段生成中保存的新正文",
      });
      return { content: "后台生成的旧第二段", continuitySummary: "后台旧第二段摘要内容。" };
    }
    if (input.asset.id === "shortStoryFullAuditPrompt") {
      return { decision: "accepted", summary: "完成", issues: [] };
    }
    return { content: "第三段续写正文", continuitySummary: "第三段完整摘要内容。" };
  });
  await h.studio.retryProduction(f.novel.id);
  await h.production.run(f.task.id);

  const rows = await rowsFor(f.novel.id);
  assert.deepEqual(rows.map((row) => row.content), [
    "第一段已完成正文",
    "作者在第二段生成中保存的新正文",
    "第三段续写正文",
  ]);
  const seg3Call = h.calls.find((call) => call.asset === "shortStorySegmentWritePrompt" && call.order === 3);
  assert.ok(seg3Call, "segment 3 should be generated");
  assert.equal(seg3Call.previousContentTail, "作者在第二段生成中保存的新正文");
  assert.equal(seg3Call.previousContinuity, "", "stale segment 1 continuity must not leak across manually saved segment 2");
  assert.equal((await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: f.task.id } })).status, "succeeded");
});
