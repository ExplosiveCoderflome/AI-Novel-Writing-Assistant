const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

test("book-scoped style, character and planning calls send the saved writing language to the model", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "book-prompt-language-"));
  process.env.DATABASE_URL = initializeTemporarySqliteDatabase(directory, "books.sqlite", { autoCleanup: true });
  const { prisma } = require("../dist/db/prisma");
  const { setPromptRunnerStructuredInvokerForTests } = require("../dist/prompting/core/promptRunner");
  const { promptTemplateOverrideService } = require("../dist/prompting/templates/PromptTemplateOverrideService");
  const { StyleDetectionService } = require("../dist/services/styleEngine/StyleDetectionService");
  const { StyleRewriteService } = require("../dist/services/styleEngine/StyleRewriteService");
  const { StyleRuntimeResolver } = require("../dist/services/styleEngine/StyleRuntimeResolver");
  const { CharacterLibrarySyncService } = require("../dist/services/character/CharacterLibrarySyncService");
  const { generateVolumeProjection, extractChapterDynamics } = require("../dist/services/novel/dynamics/characterDynamicsLlm");
  const { ReplanWindowDecisionService } = require("../dist/services/planner/ReplanWindowDecisionService");
  const { invokePlannerLLM } = require("../dist/services/planner/plannerLlm");

  const chapterId = "chapter-1", original = "灯塔 keeper: do not translate this.";
  const { id: novelId } = await prisma.novel.create({ data: { title: original, writingLanguage: "en" } });
  const { id: characterId } = await prisma.character.create({ data: { novelId, name: original, role: "keeper" } });
  t.mock.method(promptTemplateOverrideService, "getActiveCustomTemplate", async () => null);
  t.mock.method(StyleRuntimeResolver.prototype, "resolve", async () => ({
    context: {}, antiAiRules: [{ id: "rule", name: "Repetition", description: "Remove repeated lines." }],
  }));
  const requests = [];
  const reachedModel = new Error("Captured the model request");
  setPromptRunnerStructuredInvokerForTests(async request => { requests.push(request); throw reachedModel; });
  t.after(() => setPromptRunnerStructuredInvokerForTests());
  t.after(() => prisma.$disconnect());

  async function check(promptId, operation) {
    const before = requests.length;
    await assert.rejects(operation, error => error === reachedModel);
    assert.equal(requests.length, before + 1);
    const { promptMeta, messages } = requests.at(-1);
    assert.equal(promptMeta.promptId, promptId);
    assert.equal(promptMeta.novelId, novelId);
    assert.match(messages[0].content, /Authoritative novel writing language: English/);
    assert.doesNotMatch(messages[0].content, /所有内容必须使用简体中文|summary 必须用简洁中文/);
    assert.ok(messages.some(message => String(message.content).includes(original)));
  }

  await check("style.detection", () => new StyleDetectionService().check({ novelId, chapterId, content: original }));
  t.mock.method(StyleDetectionService.prototype, "check", async () => ({
    violations: [{ ruleName: "Repetition", excerpt: original, layer: "surface", canAutoRewrite: true }],
  }));
  await check("style.rewrite", () => new StyleRewriteService().rewrite({
    novelId, chapterId, content: original, issues: [], factContextText: original,
  }));
  await check("novel.characterDynamics.volumeProjection", () => generateVolumeProjection({
    id: novelId, title: original, characters: [], characterRelations: [], characterCastOptions: [],
    volumePlans: [{ sortOrder: 1, title: original, chapters: [] }],
  }));
  await check("novel.characterDynamics.chapterExtract", () => extractChapterDynamics({
    novelId, chapterId, novelTitle: original, rosterLines: [], relationLines: [],
    chapterOrder: 1, chapterTitle: "Arrival", chapterContent: original,
  }));
  await check("character.sync.classify", () => new CharacterLibrarySyncService()
    .previewNovelCharacterToLibrary({ novelId, characterId }));
  await check("planner.book.plan", () => invokePlannerLLM({
    novelId, options: {}, scopeLabel: original, planLevel: "book", contextBlocks: [],
  }));
  await check("planner.replan.window_decision", () => new ReplanWindowDecisionService().decide({
    novelId, reason: original, triggerType: "manual", targetChapterOrder: 1, availableChapterOrders: [1],
    sourceIssueIds: [], auditReports: [], ledgerSummary: null, snapshot: null,
    nextAction: null, chapterStateGoal: null, protectedSecrets: [],
  }));
});
