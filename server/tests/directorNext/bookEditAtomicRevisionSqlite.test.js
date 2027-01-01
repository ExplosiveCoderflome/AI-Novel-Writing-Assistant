const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "book-edit-atomic-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { BookContractService } = require("../../dist/services/novel/BookContractService");
const { executeBookEditOperations, drainQueuedBookEdits } = require("../../dist/app/director/bookEditAgent/applyPlan");
const { BookEditAgentService } = require("../../dist/app/director/bookEditAgent/service");
const { enqueueBookEditBatch, readQueuedBookEditBatches } = require("../../dist/app/director/bookEditAgent/deferredQueue");
const { fingerprintBookEditProse } = require("../../dist/app/director/bookEditAgent/snapshot");
const { readExistingAssets } = require("../../dist/app/director/existingAssets");
const { buildVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { persistActiveVolumeWorkspace } = require("../../dist/services/novel/volume/volumeWorkspacePersistence");
const { completePageContractSync, readPageContractSync } = require("../../dist/services/novel/volume/pageContract");
const { generateVolumePlanDocument } = require("../../dist/services/novel/volume/volumeGenerationOrchestrator");
const { prepareChapterContractGeneration, executePreparedChapterContractGeneration } = require("../../dist/services/novel/volume/ChapterExecutionContractService");
const { NovelVolumeService } = require("../../dist/services/novel/volume/NovelVolumeService");
const { candidate, safe } = require("../production/planning/contractFixture.cjs");

test.after(async () => { await prisma.$disconnect(); });

const contract = {
  readingPromise: "旧阅读承诺", protagonistFantasy: "认识船工", coreSellingPoint: "渡口的生活",
  chapter3Payoff: "第三次摆渡", chapter10Payoff: "第十次摆渡", chapter30Payoff: "第三十次摆渡",
  escalationLadder: "从小渡口到海港", relationshipMainline: "与旧友和解", absoluteRedLines: ["留下失踪的线索"],
};

async function seedOperations(novelId, operations, impacts = [], suffix = "") {
  const turnId = `turn-${novelId}${suffix}`;
  const scopeKey = JSON.stringify(["director-book-edit", novelId]);
  const plan = {
    planId: turnId, summary: "试改渡口故事", operations,
    writtenChapterImpacts: impacts, appliedOperationIds: [], status: "proposed",
  };
  await prisma.agentConversationTurn.create({ data: {
    id: turnId, scopeKey, contextVersion: "1", requestText: "改写渡口大纲",
    status: "completed", resultPayloadJson: JSON.stringify(plan),
  } });
  return { novelId, turnId, scopeKey, operationIds: operations.map(op => op.id) };
}

async function readReceipt(turnId) {
  const turn = await prisma.agentConversationTurn.findUniqueOrThrow({ where: { id: turnId } });
  return JSON.parse(turn.resultPayloadJson);
}

test("stale book contract rolls back a mixed selection and a successful retry persists its receipt once", async () => {
  const novelId = "atomic-edit";
  const characterId = "atomic-character";
  await prisma.novel.create({ data: { id: novelId, title: "渡口", directorVersion: "v2" } });
  await prisma.character.create({ data: { id: characterId, novelId, name: "船工", role: "领船", personality: "沉着" } });
  await new BookContractService().upsert(novelId, contract);
  const request = await seedOperations(novelId, [
    { id: "character", targetType: "character", characterId, characterName: "船工",
      field: "personality", label: "性格", before: "沉着", after: "严谨", reason: "更鲜明" },
    { id: "contract", targetType: "book_contract", field: "readingPromise", label: "阅读承诺",
      before: contract.readingPromise, after: "新版阅读承诺", reason: "加强细节" },
  ]);

  await prisma.bookContract.update({ where: { novelId }, data: { readingPromise: "作者先改过" } });
  await assert.rejects(executeBookEditOperations(request), error => error.statusCode === 409);
  assert.equal((await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).personality, "沉着");
  assert.equal((await readReceipt(request.turnId)).status, "proposed");

  await prisma.bookContract.update({ where: { novelId }, data: { readingPromise: contract.readingPromise } });
  await prisma.character.update({ where: { id: characterId }, data: { personality: "作者刚保存的人物性格" } });
  await assert.rejects(executeBookEditOperations(request), error => error.statusCode === 409);
  assert.equal((await prisma.bookContract.findUniqueOrThrow({ where: { novelId } })).readingPromise, contract.readingPromise);
  assert.equal((await readReceipt(request.turnId)).status, "proposed");

  await prisma.character.update({ where: { id: characterId }, data: { personality: "沉着" } });
  const result = await executeBookEditOperations(request);
  assert.deepEqual(result.appliedIds, ["character", "contract"]);
  assert.equal((await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).personality, "严谨");
  assert.equal((await prisma.bookContract.findUniqueOrThrow({ where: { novelId } })).readingPromise, "新版阅读承诺");
  assert.deepEqual((await readReceipt(request.turnId)).appliedOperationIds, ["character", "contract"]);
  assert.deepEqual((await executeBookEditOperations(request)).skippedIds, ["character", "contract"]);
});

test("world edits accept SQLite CURRENT_TIMESTAMP rows, preserve other changes and reject stale proposals", async () => {
  const novelId = "world-atomic";
  const worldId = "world-local";
  await prisma.novel.create({ data: { id: novelId, title: "渡口", directorVersion: "v2" } });
  const original = JSON.stringify({ profile: { summary: "一座渡口", identity: "小镇" } });
  await prisma.$executeRaw`
    INSERT INTO "NovelWorld" ("id", "novelId", "title", "structuredDataJson", "createdAt", "updatedAt")
    VALUES (${worldId}, ${novelId}, '渡口', ${original}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `;
  const world = { targetType: "world", worldId, worldName: "渡口", reason: "扩大故事范围" };
  const summary = { ...world, id: "summary", label: "总览", field: "summary", before: "一座渡口", after: "沿江三城" };
  const request = await seedOperations(novelId, [
    summary, { ...world, id: "identity", label: "定位", field: "identity", before: "小镇", after: "沿江商路" },
  ]);
  const stale = await seedOperations(novelId, [{ ...summary, after: "另一座渡口" }], [], "-stale");
  const readWorld = () => prisma.novelWorld.findUniqueOrThrow({ where: { novelId } });
  assert.deepEqual((await executeBookEditOperations(request)).appliedIds, ["summary", "identity"]);
  assert.deepEqual((await executeBookEditOperations(request)).skippedIds, ["summary", "identity"]);
  await assert.rejects(executeBookEditOperations(stale), error => error.statusCode === 409);
  assert.equal((await readReceipt(stale.turnId)).status, "proposed");

  const add = await seedOperations(novelId, [{
    id: "force", targetType: "world_force", worldId, worldName: "渡口", action: "add",
    name: "船行", summary: "负责沿江货运", reason: "补充水运势力",
  }], [], "-force");
  assert.deepEqual((await executeBookEditOperations(add)).appliedIds, ["force"]);
  const saved = JSON.parse((await readWorld()).structuredDataJson);
  assert.equal(saved.profile.summary, "沿江三城");
  assert.equal(saved.profile.identity, "沿江商路");
  assert.equal(saved.forces.filter(item => item.name === "船行").length, 1);
});

test("world scope edits atomically invalidate stale opening world slice and snapshot exposes cross-stage roadmap", async () => {
  const {
    loadBookEditSnapshot,
    renderBookEditSnapshotText,
  } = require("../../dist/app/director/bookEditAgent/snapshot.js");
  const novelId = "world-cross-stage";
  const worldId = "novel_world_world-cross-stage";
  const staleSlice = JSON.stringify({
    storyId: novelId,
    worldId,
    storyScopeBoundary: "故事应控制在宗门山门之内",
    metadata: { sliceScope: "opening" },
  });
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "杂役不想飞升",
      directorVersion: "v2",
      storyWorldSliceJson: staleSlice,
    },
  });
  await prisma.storyMacroPlan.create({
    data: {
      novelId,
      storyInput: "测试",
      decompositionJson: JSON.stringify({ ending_flavor: "守住初心仍嘴硬只想种田" }),
      constraintEngineJson: JSON.stringify({
        constraints: [],
        engine: {
          mechanics: {
            mode: "custom",
            domain: "修仙境界与灵田手艺",
            ruleSummary: "修为有炼气筑基；种田手艺无等级只论代价。",
          },
          roadmap: {
            stageScopeMode: "expanding",
            bookBounds: "青云宗为起点，后续展开坊市与外宗。",
            openingScope: "青云宗外门灵田",
            futurePossibilities: ["山门外坊市"],
            changeAxes: ["势力格局"],
            stages: [],
          },
        },
      }),
    },
  });
  await prisma.novelWorld.create({
    data: {
      id: worldId,
      novelId,
      title: "青云宗灵田",
      structuredDataJson: JSON.stringify({
        profile: { summary: "青云宗一家独大", identity: "低阶宗门" },
      }),
      storySliceJson: staleSlice,
      storySliceDigest: "stale-digest",
    },
  });

  const snapshot = await loadBookEditSnapshot(novelId, prisma);
  const snapshotText = renderBookEditSnapshotText(snapshot);
  assert.match(snapshotText, /当前世界切片生效范围（?.*opening.*）?：故事应控制在宗门山门之内|当前世界切片生效范围 \(opening\)：故事应控制在宗门山门之内/);
  assert.match(snapshotText, /修仙境界与灵田手艺/);
  assert.match(snapshotText, /青云宗为起点，后续展开坊市与外宗/);

  const request = await seedOperations(novelId, [{
    id: "expand-summary",
    targetType: "world",
    worldId,
    worldName: "青云宗灵田",
    field: "summary",
    label: "世界总览",
    before: "青云宗一家独大",
    after: "青云宗只是起步第一站，山门之外仍有外宗、坊市与魔道格局。",
    reason: "放宽全书舞台",
  }]);
  const applied = await executeBookEditOperations(request);
  assert.deepEqual(applied.appliedIds, ["expand-summary"]);

  const updatedWorld = await prisma.novelWorld.findUniqueOrThrow({ where: { novelId } });
  const updatedNovel = await prisma.novel.findUniqueOrThrow({ where: { id: novelId } });
  assert.equal(updatedWorld.storySliceJson, null);
  assert.equal(updatedWorld.storySliceDigest, null);
  assert.equal(updatedNovel.storyWorldSliceJson, null);
});

test("forking a shared library world in book edit clears stale Novel.storyWorldSliceJson and snapshot boundary", async () => {
  const { loadBookEditSnapshot } = require("../../dist/app/director/bookEditAgent/snapshot");
  const novelId = "world-library-fork-invalidation";
  const libraryWorldId = "lib-world-shared-1";
  const staleSlice = JSON.stringify({
    storyId: novelId,
    worldId: libraryWorldId,
    coreWorldFrame: "旧共享世界观开篇切片",
    appliedRules: [],
    activeForces: [],
    activeLocations: [],
    activeElements: [],
    conflictCandidates: [],
    pressureSources: [],
    mysterySources: [],
    suggestedStoryAxes: [],
    recommendedEntryPoints: [],
    forbiddenCombinations: [],
    storyScopeBoundary: "旧边界：全书不得离开山门",
    metadata: {
      schemaVersion: 1,
      builtAt: "2026-12-13T10:00:00.000Z",
      sourceWorldUpdatedAt: "2026-12-13T10:00:00.000Z",
      storyInputDigest: "old-digest",
      builtFromStructuredData: true,
      builderMode: "story_macro",
      sliceScope: "opening",
    },
  });

  await prisma.world.create({
    data: {
      id: libraryWorldId,
      name: "共享仙侠世界",
      worldType: "修仙",
      description: "共享世界描述",
      structureJson: JSON.stringify({
        profile: { summary: "宗门偏安一隅", identity: "修仙界" },
      }),
    },
  });
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "跨界种田",
      directorVersion: "v2",
      worldId: libraryWorldId,
      storyWorldSliceJson: staleSlice,
    },
  });

  const beforeSnapshot = await loadBookEditSnapshot(novelId, prisma);
  assert.equal(beforeSnapshot.crossStageContext?.worldSliceBoundary, "旧边界：全书不得离开山门");

  const request = await seedOperations(novelId, [{
    id: "fork-expand-summary",
    targetType: "world",
    worldId: libraryWorldId,
    worldName: "共享仙侠世界",
    field: "summary",
    label: "世界总览",
    before: "宗门偏安一隅",
    after: "宗门只是外域起点，九州大陆与海外仙岛并立。",
    reason: "扩展全书舞台格局",
  }]);
  const applied = await executeBookEditOperations(request);
  assert.deepEqual(applied.appliedIds, ["fork-expand-summary"]);

  const forkedWorld = await prisma.novelWorld.findUniqueOrThrow({ where: { novelId } });
  const updatedNovel = await prisma.novel.findUniqueOrThrow({ where: { id: novelId } });
  assert.equal(forkedWorld.sourceType, "library_copy");
  assert.equal(forkedWorld.storySliceJson, null);
  assert.equal(updatedNovel.storyWorldSliceJson, null);

  const afterSnapshot = await loadBookEditSnapshot(novelId, prisma);
  assert.equal(afterSnapshot.crossStageContext?.worldSliceBoundary, null);
});

test("generateFromNovelTheme produces a non-stale opening slice and hydrates legacy opening slices without marking stale", async (t) => {
  const { NovelWorldInstanceService } = require("../../dist/services/novel/worldContext/NovelWorldInstanceService.js");
  const { NovelWorldSliceService } = require("../../dist/services/novel/storyWorldSlice/NovelWorldSliceService.js");
  const novelThemeWorldGeneration = require("../../dist/services/novel/worldContext/novelThemeWorldGeneration.js");

  const novelId = "world-generate-non-stale";
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "杂役种田记",
      description: "  主角从青云宗杂役起步，逐步走向更大世界。  ",
      directorVersion: "v2",
    },
  });
  await prisma.storyMacroPlan.create({
    data: {
      novelId,
      storyInput: "  主角从青云宗杂役起步，逐步走向更大世界。  ",
    },
  });

  t.mock.method(novelThemeWorldGeneration, "runNovelThemeWorldGeneration", async () => ({
    output: {
      title: "青云外门与九州界",
      coverSummary: "青云宗为起步舞台，外域尚待展开。",
      worldType: "修仙",
      structuredData: {
        profile: {
          summary: "青云宗外门为起点，山门外仍有广阔宗门格局。",
          identity: "修仙界",
          tone: "轻松克制",
          themes: ["种田", "成长"],
          coreConflict: "杂役在宗门规矩与外域变局中自保升级",
        },
        rules: {
          summary: "灵气与贡献度决定宗门资源分配。",
          axioms: [{
            id: "rule-spirit",
            name: "灵田产出守恒",
            summary: "灵植生长受灵气与人力制约。",
            cost: "透支地力会导致灵田枯竭。",
            boundary: "前期仅覆盖青云宗外门灵田。",
            enforcement: "外门执事定期核查收成。",
          }],
          taboo: ["不得私毁灵脉"],
          sharedConsequences: ["欠缴灵谷会被罚去苦役"],
        },
        factions: [],
        forces: [{
          id: "force-qingyun",
          name: "青云宗外门执事堂",
          type: "sect",
          summary: "管理外门灵田与杂役调派。",
          baseOfPower: "宗门贡献体系",
          currentObjective: "稳住灵谷上缴份额",
          pressure: "按季考核灵田收成",
          leader: "周执事",
          narrativeRole: "开篇主要规矩压力源",
        }],
        locations: [{
          id: "loc-field",
          name: "青云宗外门灵田",
          terrain: "valley",
          summary: "主角开篇驻守的杂役田地。",
          narrativeFunction: "承载开篇种田与摩擦冲突",
          risk: "灵气波动易引发减产",
          entryConstraint: "需外门杂役腰牌",
          exitCost: "擅离会扣减贡献",
          controllingForceIds: ["force-qingyun"],
        }],
        relations: { forceRelations: [], locationControls: [] },
      },
    },
    meta: {
      invocation: { promptId: "world.theme.generate", promptVersion: "v1" },
      provider: "openai",
      model: "fixture",
    },
  }));

  const worldService = new NovelWorldInstanceService();
  const sliceService = new NovelWorldSliceService();
  await worldService.generateFromNovelTheme({ novelId, openingOnly: true });

  const view = await sliceService.getWorldSliceView(novelId);
  assert.equal(view.hasWorld, true);
  assert.equal(view.worldId, `novel_world_${novelId}`);
  assert.equal(view.isStale, false);
  assert.equal(view.slice?.worldId, `novel_world_${novelId}`);
  assert.equal(view.slice?.metadata.sliceScope, "opening");

  // Simulate a legacy slice stored before sliceScope was introduced: read-side infers opening without becoming stale.
  const legacySlice = structuredClone(view.slice);
  delete legacySlice.metadata.sliceScope;
  await prisma.$executeRaw`
    UPDATE "NovelWorld"
    SET "storySliceJson" = ${JSON.stringify(legacySlice)}
    WHERE "novelId" = ${novelId}
  `;
  const legacyView = await sliceService.getWorldSliceView(novelId);
  assert.equal(legacyView.isStale, false);
  assert.equal(legacyView.slice?.metadata.sliceScope, "opening");
});

test("a queued material edit applies once and saves both receipts", async () => {
  const novelId = "atomic-queue";
  await prisma.novel.create({ data: { id: novelId, title: "渡口", directorVersion: "v2" } });
  await new BookContractService().upsert(novelId, contract);
  const operations = [{ id: "contract", targetType: "book_contract", field: "readingPromise", label: "阅读承诺",
    before: contract.readingPromise, after: "排队修改", reason: "补充目标" }];
  const request = await seedOperations(novelId, operations);
  const { batch } = await enqueueBookEditBatch(novelId, { turnId: request.turnId, summary: "排队修改", operations });
  const result = await drainQueuedBookEdits(novelId);
  assert.deepEqual(result.appliedBatchIds, [batch.id]);
  assert.equal((await readQueuedBookEditBatches(novelId))[0].status, "applied");
  assert.equal((await readReceipt(request.turnId)).status, "applied");
  assert.equal((await prisma.bookContract.findUniqueOrThrow({ where: { novelId } })).readingPromise, "排队修改");
  assert.deepEqual((await drainQueuedBookEdits(novelId)).appliedBatchIds, []);
});

test("revising a written outline preserves its prose and supports review with the original execution receipt", async (t) => {
  const {createHash} = require("node:crypto");
  const {pageContractHash} = require("../../dist/services/novel/volume/pageContract");
  const {GenerationContextAssembler} = require("../../dist/services/novel/runtime/GenerationContextAssembler");
  const {assembleChapterAuditContextPackage} = require("../../dist/services/novel/runtime/repair/chapterAuditContext");
  const {plannerService} = require("../../dist/services/planner/PlannerService");
  const novelId = "chapter-stale";
  await prisma.novel.create({ data: { id: novelId, title: "渡口", directorVersion: "v2" } });
  const validSceneCards = JSON.stringify({
    targetWordCount: 2500,
    lengthBudget: { targetWordCount: 2500, softMinWordCount: 2125, softMaxWordCount: 2875, hardMaxWordCount: 3125 },
    scenes: [
      { key: "s1", title: "启程", purpose: "抵达渡口", mustAdvance: ["到达渡口"], mustPreserve: ["线索未泄"], entryState: "准备出发", exitState: "到达渡口", forbiddenExpansion: [], targetWordCount: 800 },
      { key: "s2", title: "遇阻", purpose: "面对盘查", mustAdvance: ["应付盘查"], mustPreserve: ["身份隐蔽"], entryState: "到达渡口", exitState: "顺利登船", forbiddenExpansion: [], targetWordCount: 900 },
      { key: "s3", title: "开船", purpose: "渡江留钩", mustAdvance: ["离开码头"], mustPreserve: ["压力延续"], entryState: "顺利登船", exitState: "船离码头", forbiddenExpansion: [], targetWordCount: 800 },
    ],
  });
  const plans = [1, 2].map(chapterOrder => ({
    id: `plan-${chapterOrder}`, chapterId: `chapter-${chapterOrder}`, volumeId: "volume", chapterOrder,
    title: `第${chapterOrder}章`, summary: "走到渡口", purpose: "乘船",
    exclusiveEvent: `第${chapterOrder}章渡口突围`, endingState: "登船离岸",
    nextChapterEntryState: "江面起雾", conflictLevel: 65, revealLevel: 40,
    mustAvoid: "不得提前暴露幕后人", taskSheet: "原任务",
    sceneCards: validSceneCards, targetWordCount: 2500, payoffRefs: [],
  }));
  for (const item of plans) {
    await prisma.chapter.create({ data: {
      id: item.chapterId, novelId, order: item.chapterOrder, title: item.title,
      content: item.chapterOrder === 1 ? "第一章作者已保存的正文" : "", taskSheet: item.taskSheet, sceneCards: item.sceneCards,
      targetWordCount: item.targetWordCount, conflictLevel: item.conflictLevel,
      revealLevel: item.revealLevel, mustAvoid: item.mustAvoid,
    } });
  }
  const workspace = buildVolumeWorkspaceDocument({ novelId, activeVersionId: "version", source: "volume",
    volumes: [{ id: "volume", novelId, sortOrder: 1, title: "第一卷", status: "active", openPayoffs: [], chapters: plans }] });
  await prisma.volumePlanVersion.create({ data: {
    id: "version", novelId, version: 1, status: "active", contentJson: JSON.stringify(workspace),
  } });
  await prisma.$transaction(tx => persistActiveVolumeWorkspace(tx, novelId, workspace, "version"));
  const nextRun = { novelId, chapterRange: { from: 2, to: 2 },
    modelConfig: { route: "openai", model: "fixture" },
    launchInput: { targetVolumeId: "volume", storyInput: "渡口的一段故事", worldMode: "skip", estimatedChapterCount: 2 } };
  const assets = await readExistingAssets(nextRun);
  assert(assets.some(asset => asset.type === "chapter_task_sheet"));
  const {savedExecutionContract} = require("../../dist/modules/director");
  const savedForTakeover = await prisma.chapter.findUniqueOrThrow({where: {id: "chapter-2"}});
  assert.deepEqual(assets.find(asset => asset.type === "chapter_execution_contract")?.content, [savedExecutionContract(savedForTakeover)]);
  const written = await prisma.chapter.findUniqueOrThrow({ where: { id: "chapter-1" } });
  const runId = "written-outline-approval";
  await prisma.directorNextRun.create({data: {id: runId, novelId, driver: "assisted", planVersion: "v1",
    contractJson: JSON.stringify({chapterRange: {from: 1, to: 1}})}});
  await prisma.directorNextArtifact.create({data: {id: runId, novelId, producedByRunId: runId,
    type: "chapter_task_sheet", scope: "chapters:1-1", status: "confirmed", version: 1, contentRef: "plan-1", protectedUserContent: true}});
  const receipt = await prisma.chapterArtifactSyncCheckpoint.create({data: {
    novelId, chapterId: written.id, artifactType: "chapter_page_contract", syncMode: "planning", status: "succeeded",
    contentHash: pageContractHash(plans[0]), metadataJson: JSON.stringify({executionHash: createHash("sha256")
      .update(JSON.stringify([written.taskSheet, written.sceneCards])).digest("hex")}),
  }});
  const operations = plans.map(item => ({
    id: item.id, targetType: "chapter_plan", planId: item.id, volumeId: item.volumeId,
    chapterOrder: item.chapterOrder, chapterTitle: item.title, label: "概要",
    field: "summary", before: item.summary, after: "先去药铺再到渡口", reason: "重排线索",
  }));
  const impact = { chapterId: written.id, chapterOrder: written.order, chapterTitle: written.title,
    reason: "核对旧正文", proseFingerprint: fingerprintBookEditProse(written.content) };
  await executeBookEditOperations(await seedOperations(novelId, operations, [impact]));
  assert.deepEqual(await prisma.chapter.findUniqueOrThrow({ where: { id: "chapter-1" } }), written);
  assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-1" } })).summary, "先去药铺再到渡口");
  assert.deepEqual(await readPageContractSync(prisma, novelId, "chapter-1"), receipt);
  const assembler = new GenerationContextAssembler();
  const reachedPlanner = new Error("reached planner without running a model");
  const planner = t.mock.method(plannerService, "getChapterPlan", async () => { throw reachedPlanner; });
  await assert.rejects(assembler.assemble(novelId, written.id, {}), error => error.statusCode === 409);
  assert.equal(planner.mock.callCount(), 0);
  await assert.rejects(assembleChapterAuditContextPackage({novelId, chapterId: written.id, options: {}, operation: "review", assembler}),
    error => error.cause === reachedPlanner);
  assert.equal(planner.mock.callCount(), 1);
  assert.equal((await readPageContractSync(prisma, novelId, "chapter-2")).status, "stale");
  const second = await prisma.chapter.findUniqueOrThrow({ where: { id: "chapter-2" } });
  assert.equal(second.taskSheet, "原任务");
  assert.equal(second.sceneCards, validSceneCards);
  assert(!(await readExistingAssets(nextRun)).some(asset => ["chapter_task_sheet", "chapter_execution_contract"].includes(asset.type)));
});

test("chapter re-preparation keeps an approved task but regenerates a stale task after a summary edit", async () => {
  const novelId = "approved-task";
  const volumeId = "approved-task-volume";
  const versionId = "approved-task-version";
  const acceptedTask = "按作者采纳的任务，在钟楼核对纸条来历，结尾保留查验登记簿的入口。";
  const generatedTask = "模型重新生成任务，核对纸条并寻找登记簿。";
  await prisma.novel.create({data: {id: novelId, title: "钟楼来信", directorVersion: "v2"}});
  const chapters = [1, 2].map(chapterOrder => ({
    ...candidate({novelId, volumeId, chapterId: `approved-task-chapter-${chapterOrder}`, chapterOrder}),
    id: `approved-task-plan-${chapterOrder}`, title: `第${chapterOrder}章`,
  }));
  for (const chapter of chapters) await prisma.chapter.create({data: {
    id: chapter.chapterId, novelId, order: chapter.chapterOrder, title: chapter.title, content: "",
    taskSheet: chapter.taskSheet, sceneCards: chapter.sceneCards,
  }});
  const workspace = buildVolumeWorkspaceDocument({novelId, activeVersionId: versionId, source: "volume",
    volumes: [{id: volumeId, novelId, sortOrder: 1, title: "卷", status: "active", openPayoffs: [], chapters}],
    beatSheets: [{volumeId, volumeSortOrder: 1, status: "generated", beats: [{key: "opening", label: "开篇",
      title: "钟楼来信", summary: "核查线索。", chapterSpanHint: "1-2", mustDeliver: ["确定纸条来源"]}]}],
  });
  await prisma.volumePlanVersion.create({data: {id: versionId, novelId, version: 1, status: "active",
    contentJson: JSON.stringify(workspace)}});
  await prisma.$transaction(tx => persistActiveVolumeWorkspace(tx, novelId, workspace, versionId));
  const operations = chapters.map((chapter, index) => ({
    id: chapter.id, targetType: "chapter_plan", planId: chapter.id, volumeId, chapterOrder: chapter.chapterOrder,
    chapterTitle: chapter.title, field: index === 0 ? "taskSheet" : "summary", label: index === 0 ? "任务单" : "概要",
    before: index === 0 ? chapter.taskSheet : chapter.summary,
    after: index === 0 ? acceptedTask : "主角先到旧邮局核查证据，再决定是否前往钟楼。", reason: "补明行动",
  }));
  await executeBookEditOperations(await seedOperations(novelId, operations));
  await executeBookEditOperations(await seedOperations(novelId, [{
    ...operations[0], id: "approved-task-later-summary", field: "summary", label: "概要",
    before: chapters[0].summary, after: "主角在钟楼里仔细检查纸条。",
  }], [], "-later-summary"));
  const active = JSON.parse((await prisma.volumePlanVersion.findUniqueOrThrow({where: {id: versionId}})).contentJson);
  for (const [index, plan] of active.volumes[0].chapters.entries()) {
    assert.equal((await readPageContractSync(prisma, novelId, chapters[index].chapterId)).status, "stale");
    await assert.rejects(completePageContractSync(prisma, novelId, plan), error => error.statusCode === 409);
  }
  const requests = [];
  const chapterContractPorts = {
    invokePrompt: async request => {
      requests.push(request.promptInput);
      const output = candidate({taskSheet: generatedTask});
      const scenes = JSON.parse(output.sceneCards).scenes;
      scenes[0].title = "重新准备的核查场景";
      return {output: {...output, sceneCards: scenes}};
    }, semanticAssessor: async () => safe,
  };
  const storyMacroPlanService = {getPlan: async () => null};
  const generationOptions = {chapterContractPorts, chapterTaskSheetQualityMode: "full_book_autopilot"};
  const prepared = await prepareChapterContractGeneration({novelId, workspace: active, targetVolumeId: volumeId,
    targetChapterId: chapters[0].id, options: {}, db: prisma, storyMacroPlanService});
  const native = await executePreparedChapterContractGeneration(JSON.parse(JSON.stringify(prepared)), generationOptions);
  assert.equal(native.volumes[0].chapters[0].taskSheet, acceptedTask);
  let draft = active;
  for (const chapter of chapters) draft = await generateVolumePlanDocument({novelId, workspace: draft, storyMacroPlanService,
    options: {...generationOptions, scope: "chapter_detail", detailMode: "task_sheet",
      targetVolumeId: volumeId, targetChapterId: chapter.id}});
  assert.equal(requests.length, 3);
  assert.match(requests[0].guidance, /作者本次采纳/);
  assert.ok(requests[1].guidance.includes(acceptedTask));
  assert.equal(requests[2].guidance, undefined);
  const service = new NovelVolumeService();
  const result = await service.syncVolumeChaptersWithOptions(novelId, {
    volumes: draft.volumes, executionContractChapterRange: {startOrder: 1, endOrder: 2},
  }, {emitEvent: false, syncPayoffLedger: false, hydrateCanonical: false});
  assert.equal(result.warnings, undefined);
  for (const [index, chapter] of chapters.entries()) {
    const saved = await prisma.chapter.findUniqueOrThrow({where: {id: chapter.chapterId}});
    assert.equal(saved.taskSheet, index === 0 ? acceptedTask : generatedTask);
    assert.match(saved.sceneCards, /重新准备的核查场景/);
    assert.equal((await readPageContractSync(prisma, novelId, chapter.chapterId)).status, "succeeded");
  }
});

test("manual replan recovery authorizes only its paused chapter that has no live executor", async () => {
  const novelId = "legacy-replan";
  const runId = "paused-legacy-run";
  const jobId = "paused-legacy-job";
  const scope = { runId, novelId, chapterRange: { from: 1, to: 2 } };
  await prisma.novel.create({ data: { id: novelId, title: "冬夜渡口", directorVersion: "v2" } });
  const plans = [1, 2].map(chapterOrder => ({
    id: `replan-plan-${chapterOrder}`, chapterId: `replan-chapter-${chapterOrder}`, volumeId: "legacy-volume", chapterOrder,
    title: `第${chapterOrder}章`, summary: "离开渡口", purpose: "寻找证人", payoffRefs: [],
  }));
  for (const item of plans) {
    await prisma.chapter.create({ data: {
      id: item.chapterId, novelId, order: item.chapterOrder, title: item.title,
      content: item.chapterOrder === 1 ? "原有第一章" : "",
    } });
  }
  const workspace = buildVolumeWorkspaceDocument({ novelId, activeVersionId: "legacy-version", source: "volume",
    volumes: [{ id: "legacy-volume", novelId, sortOrder: 1, title: "卷", status: "active", openPayoffs: [], chapters: plans }] });
  await prisma.volumePlanVersion.create({ data: {
    id: "legacy-version", novelId, version: 1, status: "active", contentJson: JSON.stringify(workspace),
  } });
  await prisma.$transaction(tx => persistActiveVolumeWorkspace(tx, novelId, workspace, "legacy-version"));
  await prisma.directorNextRun.create({ data: { id: runId, novelId, driver: "assisted", planVersion: "v1",
    contractJson: JSON.stringify(scope),
    control: { create: { novelId, status: "paused", pauseJson: JSON.stringify({ kind: "replan", reason: "补一条线索" }) } },
  } });
  await prisma.directorNextEvent.create({ data: { id: "paused-job-link", runId, seq: 1,
    type: "chapter_batch_job", payloadJson: JSON.stringify({ jobId }) } });
  await prisma.generationJob.create({ data: {
    id: jobId, novelId, startOrder: 1, endOrder: 2, status: "queued", pendingManualRecovery: true,
    payload: JSON.stringify({ directorNext: { runId, decisions: [] }, replanAlertDetails: ["第2章需要书级重规划（补线索）"] }),
  } });

  const operations = plans.map(item => ({
    id: item.id, targetType: "chapter_plan", planId: item.id, volumeId: item.volumeId,
    chapterOrder: item.chapterOrder, chapterTitle: item.title, label: "概要",
    field: "summary", before: item.summary, after: "证人请他们留下", reason: "补线索",
  }));
  const request = await seedOperations(novelId, operations);
  await assert.rejects(executeBookEditOperations(request), error => error.statusCode === 409);
  await assert.rejects(executeBookEditOperations({ ...request, operationIds: [plans[0].id] }), error => error.statusCode === 409);
  const service = new BookEditAgentService();
  const mixed = await service.applyPlan(novelId, { turnId: request.turnId, operationIds: request.operationIds, mode: "queue_if_busy" });
  assert.deepEqual(mixed.appliedIds, []);
  assert.deepEqual(mixed.queuedIds, request.operationIds);
  await prisma.generationJob.update({ where: { id: jobId }, data: {
    executionOwner: "test-executor", executionLeaseExpiresAt: new Date(Date.now() + 60_000),
  } });
  await assert.rejects(executeBookEditOperations({ ...request, operationIds: [plans[1].id] }), error => error.statusCode === 409);
  await prisma.generationJob.update({ where: { id: jobId }, data: { executionOwner: null, executionLeaseExpiresAt: null } });

  const fromGenericDrawer = await service.applyPlan(novelId, { turnId: request.turnId, operationIds: [plans[1].id], mode: "queue_if_busy" });
  assert.deepEqual(fromGenericDrawer.appliedIds, [plans[1].id]);
  assert.deepEqual(fromGenericDrawer.queuedIds, []);
  assert.equal(fromGenericDrawer.queuedBatches.find(batch => batch.id === mixed.queuedBatch.id).status, "queued");
  const result = await service.applyPlan(novelId, { turnId: request.turnId, operationIds: [plans[1].id], mode: "immediate" });
  assert.deepEqual(result.skippedIds, [plans[1].id]);
  assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: plans[0].id } })).summary, plans[0].summary);
  assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: plans[1].id } })).summary, "证人请他们留下");
  assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: plans[0].chapterId } })).content, "原有第一章");
  const { readLegacyPausedReplan } = require("../../dist/app/director/recovery/legacyReplan");
  const job = await prisma.generationJob.findUniqueOrThrow({ where: { id: jobId } });
  assert.equal((await readLegacyPausedReplan(prisma, scope, job)).routeSaved, true);
});

test("a chapter-plan preview cannot apply after new prose or a different revised draft was saved", async () => {
  const novelId = "reviewed-prose";
  const chapterId = "reviewed-chapter";
  await prisma.novel.create({ data: { id: novelId, title: "隔夜信", directorVersion: "v2" } });
  await prisma.chapter.create({ data: { id: chapterId, novelId, order: 1, title: "取信", content: "" } });
  const workspace = buildVolumeWorkspaceDocument({ novelId, activeVersionId: "prose-version", source: "volume",
    volumes: [{ id: "prose-volume", novelId, sortOrder: 1, title: "卷", status: "active", openPayoffs: [],
      chapters: [{ id: "prose-plan", chapterId, volumeId: "prose-volume", chapterOrder: 1, title: "取信",
        summary: "等信", taskSheet: "先去邮局", payoffRefs: [] }] }] });
  await prisma.volumePlanVersion.create({ data: { id: "prose-version", novelId, version: 1,
    status: "active", contentJson: JSON.stringify(workspace) } });
  await prisma.$transaction(tx => persistActiveVolumeWorkspace(tx, novelId, workspace, "prose-version"));
  const operation = { id: "prose-edit", targetType: "chapter_plan", planId: "prose-plan", volumeId: "prose-volume",
    chapterOrder: 1, chapterTitle: "取信", label: "概要", field: "summary",
    before: "等信", after: "路上取信", reason: "换路径" };

  const early = await seedOperations(novelId, [operation]);
  await prisma.chapter.update({ where: { id: chapterId }, data: { content: "后来写好的正文" } });
  await assert.rejects(executeBookEditOperations(early), error => error.statusCode === 409);
  assert.equal((await readReceipt(early.turnId)).status, "proposed");

  const impact = { chapterId, chapterOrder: 1, chapterTitle: "取信", reason: "核对相应正文",
    proseFingerprint: fingerprintBookEditProse("后来写好的正文") };
  const afterDraft = await seedOperations(novelId, [operation], [impact], "-draft");
  await prisma.chapter.update({ where: { id: chapterId }, data: { content: "又保存了一次正文修订" } });
  await assert.rejects(executeBookEditOperations(afterDraft), error => error.statusCode === 409);
  assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "prose-plan" } })).summary, "等信");
  assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapterId } })).content, "又保存了一次正文修订");
});

test("same-turn character_create and character_relation persist castRole, gender, and real relations atomically", async () => {
  const { loadBookEditSnapshot, resolveRawOutputToBookEditPlan } = require("../../dist/app/director/bookEditAgent/snapshot");
  const { bookEditAgentOutputSchema } = require("../../dist/prompting/prompts/novel/director/bookEditAgent.prompt");
  const novelId = "char-create-relations-atomic";
  const leadId = "lead-character-1";
  await prisma.novel.create({ data: { id: novelId, title: "四合院风波", directorVersion: "v2" } });
  await prisma.character.create({
    data: { id: leadId, novelId, name: "何雨柱", role: "主角", castRole: "protagonist", gender: "male" },
  });

  const snapshot = await loadBookEditSnapshot(novelId, prisma);
  const raw = bookEditAgentOutputSchema.parse({
    replyText: "已新增两大人物并补齐关系连线。",
    planSummary: "新增一大爷与贾张氏并建立关系",
    operations: [
      {
        targetType: "character_create",
        clientOpKey: "new_yi",
        name: "一大爷",
        role: "院里管事大爷",
        castRole: "pressure_source",
        gender: "male",
        relationToProtagonist: "用人情和规矩拿捏主角",
        storyFunction: "道德施压源",
        reason: "新增关键施压角色",
      },
      {
        targetType: "character_create",
        clientOpKey: "new_jia",
        name: "贾张氏",
        role: "邻里泼辣老太",
        castRole: "foil",
        gender: "female",
        relationToProtagonist: "经常找茬占便宜",
        storyFunction: "日常冲突源",
        reason: "新增邻里摩擦角色",
      },
      {
        targetType: "character_relation",
        action: "add",
        sourceCharacterId: leadId,
        targetCharacterId: "new_yi",
        surfaceRelation: "邻里长辈与小辈",
        hiddenTension: "养老算计与暗中防备",
        dynamicLabel: "表面礼敬暗里提防",
        reason: "建立主角与一大爷的关系线",
      },
      {
        targetType: "character_relation",
        action: "add",
        sourceCharacterId: "new_yi",
        targetCharacterId: "new_jia",
        surfaceRelation: "同院照应",
        hiddenTension: "互相借势维系院内权威",
        dynamicLabel: "利益同盟",
        reason: "建立两位新角色之间的关系线",
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  });

  const plan = resolveRawOutputToBookEditPlan(raw, snapshot, "turn-char-rel-atomic");
  assert.ok(plan);
  assert.equal(plan.operations.length, 4);
  const [opYi, opJia, opRelLeadYi, opRelYiJia] = plan.operations;

  const seeded = await seedOperations(novelId, plan.operations, [], "-char-rel");

  // 1) Trying to apply a relation without its prerequisite character_create is rejected cleanly with 409 (no raw FK crash)
  await assert.rejects(
    executeBookEditOperations({ ...seeded, operationIds: [opRelLeadYi.id] }),
    error => error.statusCode === 409,
  );
  await assert.rejects(
    executeBookEditOperations({ ...seeded, operationIds: [opRelLeadYi.id], allowMissingDependencies: true }),
    error => error.statusCode === 409 && error.details?.uiMessage?.key === "serviceErrors:createCharacterBeforeApplyingRelation",
  );

  // 2) Apply first character + existing↔new relation in one transaction
  const firstApply = await executeBookEditOperations({
    ...seeded,
    operationIds: [opYi.id, opRelLeadYi.id],
  });
  assert.deepEqual(firstApply.appliedIds, [opYi.id, opRelLeadYi.id]);

  const savedYi = await prisma.character.findFirstOrThrow({ where: { novelId, name: "一大爷" } });
  assert.equal(savedYi.castRole, "pressure_source");
  assert.equal(savedYi.gender, "male");
  assert.equal(savedYi.relationToProtagonist, "用人情和规矩拿捏主角");

  const leadYiRel = await prisma.characterRelation.findFirstOrThrow({
    where: { novelId, sourceCharacterId: leadId, targetCharacterId: savedYi.id },
  });
  assert.equal(leadYiRel.surfaceRelation, "邻里长辈与小辈");

  // 3) Partial apply second character + new↔new relation (first character already created in DB)
  const secondApply = await executeBookEditOperations({
    ...seeded,
    operationIds: [opJia.id, opRelYiJia.id],
  });
  assert.deepEqual(secondApply.appliedIds, [opJia.id, opRelYiJia.id]);

  const savedJia = await prisma.character.findFirstOrThrow({ where: { novelId, name: "贾张氏" } });
  assert.equal(savedJia.castRole, "foil");
  assert.equal(savedJia.gender, "female");

  const yiJiaRel = await prisma.characterRelation.findFirstOrThrow({
    where: { novelId, sourceCharacterId: savedYi.id, targetCharacterId: savedJia.id },
  });
  assert.equal(yiJiaRel.dynamicLabel, "利益同盟");

  // 4) Existing unclassified character can have castRole and gender updated via character op
  const unclassified = await prisma.character.create({
    data: { id: "unclassified-char", novelId, name: "刘海中", role: "二大爷" },
  });
  const fixPlan = await seedOperations(novelId, [
    {
      id: "fix-role",
      targetType: "character",
      characterId: unclassified.id,
      characterName: "刘海中",
      field: "castRole",
      label: "角色分类",
      before: "",
      after: "pressure_source",
      reason: "补全角色分类",
    },
    {
      id: "fix-gender",
      targetType: "character",
      characterId: unclassified.id,
      characterName: "刘海中",
      field: "gender",
      label: "性别",
      before: "unknown",
      after: "male",
      reason: "补全性别",
    },
  ], [], "-fix-existing");
  const fixed = await executeBookEditOperations(fixPlan);
  assert.deepEqual(fixed.appliedIds, ["fix-role", "fix-gender"]);
  const updatedLiu = await prisma.character.findUniqueOrThrow({ where: { id: unclassified.id } });
  assert.equal(updatedLiu.castRole, "pressure_source");
  assert.equal(updatedLiu.gender, "male");
});
