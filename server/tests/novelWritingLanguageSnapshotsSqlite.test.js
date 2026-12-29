const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

function interceptModel(t, respond) {
  const { setPromptRunnerStructuredInvokerForTests } = require("../dist/prompting/core/promptRunner");
  const calls = [];
  setPromptRunnerStructuredInvokerForTests(async request => {
    const asset = request.label.split("@")[0];
    const instruction = request.messages[0].content;
    const language = instruction.includes("Authoritative novel writing language: English") ? "en"
      : instruction.includes("作品创作语言：简体中文") ? "zh-CN" : null;
    calls.push({ asset, language });
    const data = await respond(asset);
    return { data, rawContent: JSON.stringify(data), repairUsed: false, repairAttempts: 0, tokenUsage: null };
  });
  t.after(() => setPromptRunnerStructuredInvokerForTests());
  return calls;
}

test("work and task writing languages survive persistence and recovery", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "novel-writing-snapshots-"));
  Object.assign(process.env, {
    NODE_ENV: "test", AI_NOVEL_RUNTIME: "desktop", AI_NOVEL_APP_DATA_DIR: directory,
    DATABASE_URL: initializeTemporarySqliteDatabase(directory, "books.sqlite", { autoCleanup: true }),
  });
  const { prisma } = require("../dist/db/prisma");
  t.after(() => prisma.$disconnect());

  await t.test("a new V2 run reads the book, and a successor inherits the saved run including the historical default", async () => {
    const { createDirectorProductionOptions } = require("../dist/app/director/productionComposition");
    const { PrismaRunRepository } = require("../dist/modules/director/infrastructure");
    const options = createDirectorProductionOptions();
    const runs = new PrismaRunRepository(prisma);
    const book = await prisma.novel.create({ data: { title: "Original title 原名", directorVersion: "v2", writingLanguage: "en" } });
    const prepare = async (runId, previousRun) => {
      const contract = options.contractFactory({
        runId, novelId: book.id, driver: "auto", stepIdsInScope: null,
        launchInput: { storyInput: "Original premise 原文", estimatedChapterCount: 3, targetMode: "opening",
          worldMode: "skip", model: "fixture", provider: "openai", chapterTokenLimit: 200000 },
      });
      const artifacts = await options.prepareOpen(contract, previousRun);
      return { contract, seed: artifacts.find((item) => item.type === "novel_seed") };
    };
    const first = await prepare("first");
    assert.equal(first.contract.launchInput.writingLanguage, "en");
    await runs.open(first.contract);
    const saved = await runs.getContract("first");
    await prisma.novel.update({ where: { id: book.id }, data: { writingLanguage: "zh-CN" } });
    const successor = await prepare("successor", saved);
    assert.equal(successor.contract.launchInput.writingLanguage, "en");
    assert.equal(successor.seed.contentHash, first.seed.contentHash);
    const independent = await prepare("independent");
    assert.equal(independent.contract.launchInput.writingLanguage, "zh-CN");
    assert.notEqual(independent.seed.contentHash, first.seed.contentHash);
    delete saved.launchInput.writingLanguage;
    await prisma.novel.update({ where: { id: book.id }, data: { writingLanguage: "en" } });
    assert.equal((await prepare("from-old-run", saved)).contract.launchInput.writingLanguage, "zh-CN");
  });

  await t.test("V1 candidate and confirmation snapshots retain the pre-book choice and resolve historical runs", () => {
    const { buildWorkflowSeedPayload, buildDirectorWorkflowSeedPayload } = require("../dist/services/novel/director/runtime/novelDirectorHelpers");
    const { readDirectorTaskState, serializeDirectorTaskState } = require("../dist/services/novel/director/state/DirectorStateReader");
    const selection = { idea: "Premise 原意", writingLanguage: "en", candidate: { id: "choice", workingTitle: "原名" } };
    const opening = buildWorkflowSeedPayload(selection);
    assert.equal(opening.basicForm.writingLanguage, "en");
    const saved = readDirectorTaskState({ seedPayloadJson: JSON.stringify(buildDirectorWorkflowSeedPayload(selection, "book")) });
    assert.equal(saved.launch.writingLanguage, "en");
    const reloaded = readDirectorTaskState({ seedPayloadJson: serializeDirectorTaskState(saved) });
    assert.equal(reloaded.launch.directorInput.writingLanguage, "en");
    assert.equal(reloaded.launch.directorInput.candidate.workingTitle, "原名");
    const historical = readDirectorTaskState({ seedPayloadJson: JSON.stringify({ directorInput: { idea: "old" } }) });
    assert.equal(historical.launch.directorInput.writingLanguage, "zh-CN");
  });

  await t.test("a queued opening command records the language before its first model call", async () => {
    const { DirectorCommandService } = require("../dist/services/novel/director/commands/DirectorCommandService");
    const commands = new DirectorCommandService();
    const accepted = await commands.enqueueGenerateCandidatesCommand({ idea: "原始 idea", count: 2, writingLanguage: "en" });
    const command = await commands.getCommandById(accepted.commandId);
    const firstTask = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: command.taskId } });
    assert.equal(JSON.parse(command.payloadJson).candidatesRequest.writingLanguage, "en");
    assert.equal(JSON.parse(firstTask.seedPayloadJson).writingLanguage, "en");
    await prisma.directorRunCommand.update({ where: { id: command.id }, data: { status: "succeeded" } });
    const next = await commands.enqueueRefineCandidatesCommand({
      workflowTaskId: command.taskId, idea: "原始 idea", previousBatches: [], presets: [], feedback: "Refine",
    });
    const refinement = await commands.getCommandById(next.commandId);
    assert.equal(JSON.parse(refinement.payloadJson).refinementRequest.writingLanguage, "en");
  });

  await t.test("Creation Studio uses the stored language for a resumed confirmation", async (t) => {
    const { CreationStudioService } = require("../dist/modules/novel/creation-studio/application/CreationStudioService");
    const { shortStoryProductionService } = require("../dist/modules/novel/short-story/application/ShortStoryProductionService");
    const { ShortStoryStudioService } = require("../dist/modules/novel/short-story/application/ShortStoryStudioService");
    const queued = t.mock.method(shortStoryProductionService, "schedule", () => {});
    const genre = await prisma.novelGenre.create({ data: { name: "Genre" } });
    const mode = await prisma.novelStoryMode.create({ data: { name: "Mode", profileJson: "{}" } });
    const direction = { id: "selected", title: "Borrowed 原名", premise: "原文 premise", styleKeywords: [], coreExperience: "Mystery" };
    const task = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", status: "waiting_approval", title: "task" } });
    const idea = "Keep this idea 原文";
    const intent = await prisma.novelIntentVersion.create({ data: {
      workflowTaskId: task.id, version: 1, originalExpression: idea,
      structuredIntentJson: JSON.stringify({ directions: [direction], productionFoundation: { genre, primaryStoryMode: mode } }),
    } });
    await prisma.novelWorkflowTask.update({ where: { id: task.id }, data: {
      seedPayloadJson: JSON.stringify({ idea, writingLanguage: "en", currentIntentVersionId: intent.id }),
    } });
    const studio = new CreationStudioService();
    assert.equal((await studio.getProjection(task.id)).writingLanguage, "en");
    const request = { directionId: direction.id, narrativeForm: "short_story", targetWordCount: 5000,
      idempotencyKey: "resumed-confirm", writingPlatform: "zhihu_story" };
    const confirmation = await studio.confirm(task.id, request);
    assert.equal((await studio.confirm(task.id, request)).novelId, confirmation.novelId);
    assert.equal(queued.mock.callCount(), 1);
    const short = await new ShortStoryStudioService().getProjection(confirmation.novelId);
    assert.equal(short.novel.writingLanguage, "en");
    assert.equal(short.novel.title, direction.title);
    assert.equal((await studio.getProjection(task.id)).writingLanguage, "en");

    // One saved segment survives a failure. The author changes the book before retrying.
    const { ShortStoryProductionService } = require("../dist/modules/novel/short-story/application/ShortStoryProductionService");
    const production = new ShortStoryProductionService({ v2Enabled: () => false });
    const story = new ShortStoryStudioService();
    const novelId = confirmation.novelId;
    // Each saved or generated English segment must contain 2,500 words.
    const original = "A ".repeat(2500).trim();
    const segments = [1, 2].map(order => ({ order, targetWordCount: 2500, purpose: "Investigate" }));
    await prisma.shortStoryPlan.create({ data: { novelId, intentVersionId: intent.id, status: "writing", targetWordCount: 5000,
      endingPromise: "Solve it", structureJson: JSON.stringify({ title: direction.title, targetWordCount: 5000, endingPromise: "Solve it", segments }),
      segments: { create: segments.map(({ order, targetWordCount }) => ({ novelId, order, targetWordCount,
        status: order === 1 ? "completed" : "failed", content: order === 1 ? original : "" })) } } });
    await prisma.novelWorkflowTask.update({ where: { id: task.id }, data: { status: "failed" } });
    await prisma.novel.update({ where: { id: novelId }, data: { writingLanguage: "zh-CN" } });
    let failPatch = true;
    const calls = interceptModel(t, asset => {
      if (asset === "novel.short_story.segment.write") return { content: "B ".repeat(2500).trim(), continuitySummary: "The clue is found." };
      if (asset === "novel.short_story.full.audit") return { decision: "accepted", summary: "The story is complete.", issues: [] };
      if (asset === "novel.short_story.revision.impact") return { understoodGoal: "Revise the clue", affectedSegmentOrders: [2],
        changesEnding: false, changesScale: false, changesCoreIntent: false, recommendedTargetWordCount: 5000,
        recommendedStrategy: "local_patch", summary: "Revise only the last segment.", revisedDirection: direction };
      if (asset === "novel.short_story.patch.repair") {
        if (failPatch) throw new Error("fixture interrupts the revision");
        return { patches: [{ segmentOrder: 2, content: "改".repeat(2500) }], residualQualityDebt: [] };
      }
      throw new Error("Unexpected model call " + asset);
    });
    await story.retryProduction(novelId);
    await production.run(task.id);
    assert.deepEqual(calls.map(call => call.language), ["en", "en"]);
    assert.equal((await prisma.shortStorySegment.findFirstOrThrow({ where: { novelId, order: 1 } })).content, original);

    const revision = await story.previewRevision(novelId, "保留第一段");
    await story.applyRevision(novelId, revision.intentVersionId);
    await assert.rejects(production.run(task.id), /fixture interrupts/);
    await prisma.novel.update({ where: { id: novelId }, data: { writingLanguage: "en" } });
    failPatch = false;
    await story.retryProduction(novelId);
    await production.run(task.id);
    assert.deepEqual(calls.slice(2).map(call => call.language), ["zh-CN", "zh-CN", "zh-CN"]);
    const another = await story.previewRevision(novelId, "Adjust the clue again");
    assert.equal(calls.at(-1).language, "en");
    await story.applyRevision(novelId, another.intentVersionId);
    const oldJob = await prisma.shortStoryRevisionJob.findUniqueOrThrow({ where: { id: another.intentVersionId } });
    const oldBaseline = JSON.parse(oldJob.baselineJson);
    delete oldBaseline.writingLanguage;
    await prisma.shortStoryRevisionJob.update({ where: { id: oldJob.id }, data: { baselineJson: JSON.stringify(oldBaseline) } });
    failPatch = true;
    await assert.rejects(production.run(task.id), /fixture interrupts/);
    assert.equal(calls.at(-1).language, "zh-CN");
  });

  await t.test("a retried manual chapter batch uses its persisted language on a V2 book", async t => {
    const { NovelCorePipelineService } = require("../dist/services/novel/novelCorePipelineService");
    const { NovelPipelineExecutor } = require("../dist/services/novel/production/NovelPipelineExecutor");
    const { prepareEffectivePromptExecution } = require("../dist/prompting/execution");
    const { novelFramingSuggestionPrompt } = require("../dist/prompting/prompts/novel/framing.prompts");
    const book = await prisma.novel.create({ data: { title: "Manual batch", directorVersion: "v2", writingLanguage: "en",
      chapters: { create: { title: "Origin", order: 1 } }, characters: { create: { name: "Alex", role: "Lead" } } } });
    const pipeline = new NovelCorePipelineService();
    t.mock.method(pipeline, "schedulePipelineExecution", () => {});
    const options = { startOrder: 1, endOrder: 1, autoRepair: false, autoReview: false, maxRetries: 0 };
    const job = await pipeline.startPipelineJob(book.id, options);
    assert.equal(JSON.parse(job.payload).writingLanguage, "en");
    await prisma.generationJob.update({ where: { id: job.id }, data: { status: "failed" } });
    await prisma.novel.update({ where: { id: book.id }, data: { writingLanguage: "zh-CN" } });
    const next = await pipeline.retryPipelineJob(job.id);
    assert.equal(JSON.parse(next.payload).writingLanguage, "en");
    let message;
    const executor = new NovelPipelineExecutor({ async runPipelineChapter(novelId) {
      const request = await prepareEffectivePromptExecution({ asset: novelFramingSuggestionPrompt,
        promptInput: { inputSummary: "原文" }, options: { novelId } });
      message = request.messages[0].content;
      throw new Error("fixture stops after the model boundary");
    } });
    await executor.execute(next.id, book.id, options);
    assert.match(message, /Authoritative novel writing language: English/);
    const { writingLanguage, ...historical } = JSON.parse(next.payload);
    await prisma.generationJob.update({ where: { id: next.id }, data: { status: "failed", payload: JSON.stringify(historical) } });
    await prisma.novel.update({ where: { id: book.id }, data: { writingLanguage: "en" } });
    const old = await pipeline.retryPipelineJob(next.id);
    assert.equal(JSON.parse(old.payload).writingLanguage, "zh-CN");
  });

  for (const form of ["long_novel", "short_story"]) {
    await t.test(`manuscript ${form} stores English for future writing and preserves imported source bytes`, async t => {
      const { ManuscriptImportService } = require("../dist/modules/novel/manuscript/application/ManuscriptImportService");
      const service = new ManuscriptImportService();
      const text = "第一章 雨\r\nRain on a window. 原文";
      const uploaded = await service.create({ bytes: Buffer.from(text), title: "原稿", narrativeForm: form, requestKey: "import-" + form });
      const split = await service.split(uploaded.sessionId, 1, uploaded.sourceHash, "rules");
      const partition = await service.partition(uploaded.sessionId, split.version, uploaded.sourceHash,
        split.units.map((unit) => ({ ...unit, needsReview: false })));
      const args = [uploaded.sessionId, partition.version, uploaded.sourceHash, partition.coverage.coverageHash, "Original 原名", "confirm-" + form];
      const result = await service.confirm(...args, "en");
      const stored = await prisma.novel.findUniqueOrThrow({ where: { id: result.novelId }, include: { chapters: true, shortStorySegments: true } });
      assert.equal(stored.writingLanguage, "en");
      const bodies = form === "long_novel" ? stored.chapters : stored.shortStorySegments;
      assert.equal(bodies.map((item) => item.content).join(""), text);
      assert.equal((await service.confirm(...args, "en")).novelId, stored.id);
      await assert.rejects(() => service.confirm(...args, "zh-CN"), /IMPORT_ALREADY_CONFIRMED/);
      if (form === "long_novel") {
        const { ManuscriptBaselineService, registerManuscriptBaselineTask } = require("../dist/modules/novel/manuscript/application/ManuscriptBaselineService");
        const { ManuscriptTaskService } = require("../dist/modules/novel/manuscript/application/ManuscriptTasks");
        registerManuscriptBaselineTask();
        const worker = new ManuscriptTaskService();
        const calls = interceptModel(t, asset => {
          if (asset === "manuscript.chapter.extract") return { summary: "Rain", characters: [], facts: [], unresolved: [], evidence: [{ quote: "原文" }] };
          if (asset === "manuscript.outline.merge") return { summary: "Rain", theme: "Memory", tone: "Quiet", endingDirection: "Rain" };
          if (asset === "manuscript.outline.verify") return { warnings: [] };
          throw new Error("Unexpected model call " + asset);
        });
        const proposal = await new ManuscriptBaselineService().preview(result.projectId, { requestKey: "outline",
          sourceHash: uploaded.sourceHash, expectedStructureVersion: 1, maxRequests: 1 });
        await worker.execute(proposal.id);
        const row = () => prisma.manuscriptRevisionProposal.findUniqueOrThrow({ where: { id: proposal.id } });
        assert.equal((await row()).status, "failed");
        await prisma.novel.update({ where: { id: stored.id }, data: { writingLanguage: "zh-CN" } });
        await worker.retry(result.projectId, proposal.id, 10);
        await worker.execute(proposal.id);
        assert.equal((await row()).status, "pending");
        assert.deepEqual(calls.map(call => call.language), ["en", "en", "en"]);
        assert.equal(JSON.parse((await row()).operationsJson).extractions[0].evidence[0].quote, "原文");
        await prisma.novel.update({ where: { id: stored.id }, data: { writingLanguage: "en" } });
        const historical = await new ManuscriptBaselineService().preview(result.projectId, { requestKey: "legacy-outline",
          sourceHash: uploaded.sourceHash, expectedStructureVersion: 1, maxRequests: 1 });
        const oldRow = await prisma.manuscriptRevisionProposal.findUniqueOrThrow({ where: { id: historical.id } });
        const { snapshot } = JSON.parse(oldRow.dependenciesJson);
        await prisma.manuscriptRevisionProposal.update({ where: { id: historical.id }, data: { dependenciesJson: JSON.stringify({ snapshot }) } });
        await worker.execute(historical.id);
        assert.equal(calls.at(-1).language, "zh-CN");
      }
    });
  }
});
