const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { initializeTemporarySqliteDatabase } = require("../testInfrastructure/tempSqliteDatabase.cjs");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "issue443-peak-map-"));

process.env.DB_PROVIDER = "sqlite";
process.env.DATABASE_URL = initializeTemporarySqliteDatabase(tempDir, "test.db", { autoCleanup: true });
process.env.NODE_ENV = "test";
process.env.AI_NOVEL_RUNTIME = "desktop";

const { prisma } = require("../../dist/db/prisma");
const {
  BOOK_PEAK_TIERS,
  buildBookPeakMapViews,
  buildPeakChanges,
  extractVolumePeakFields,
} = require("@ai-novel/shared/types/director/bookPeakMap");
const { DirectorBookGoalService } = require("../../dist/app/director/bookGoal");
const { readDirectorWorkspaceStatus } = require("../../dist/app/director/workspace/workspaceStatus");
const { readVolumeWorkspace } = require("../../dist/services/novel/volume/read-model");
const {
  buildVolumeWorkspaceDocument,
  normalizeVolumeWorkspaceDocument,
  serializeVolumeWorkspaceDocument,
} = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { mergeStrategyPlan } = require("../../dist/services/novel/volume/volumeGenerationHelpers");
const { createVolumeStrategySchema } = require("../../dist/services/novel/volume/volumeGenerationSchemas");
const {
  buildStrategyContext,
  buildTargetVolumePeakContext,
} = require("../../dist/prompting/prompts/novel/volume/shared");
const {
  buildVolumeBeatSheetContextBlocks,
  buildVolumeChapterDetailContextBlocks,
  buildVolumeStrategyContextBlocks,
  buildVolumeSkeletonContextBlocks,
} = require("../../dist/prompting/prompts/novel/volume/contextBlocks");
const {
  createVolumeStrategyPrompt,
  volumeStrategyCritiquePrompt,
} = require("../../dist/prompting/prompts/novel/volume/strategy.prompts");
const { createVolumeSkeletonPrompt } = require("../../dist/prompting/prompts/novel/volume/skeleton.prompts");
const { volumeBeatSheetPrompt } = require("../../dist/prompting/prompts/novel/volume/beatSheet.prompts");
const {
  volumeChapterExecutionContractPrompt,
  volumeChapterTaskSheetPrompt,
} = require("../../dist/prompting/prompts/novel/volume/chapterDetail.prompts");
const { getRegisteredPromptAsset } = require("../../dist/prompting/registry");

test.after(async () => {
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function makeBaseStrategyPlan() {
  return {
    recommendedVolumeCount: 3,
    hardPlannedVolumeCount: 2,
    readerRewardLadder: "开篇立威 -> 中段翻盘 -> 终局问鼎",
    escalationLadder: "外门试炼 -> 宗门大比 -> 大陆终战",
    midpointShift: "主角当众揭开丹圣残魂与宗门旧案",
    notes: "三卷标准递进",
    uncertainties: [],
    volumes: [
      {
        sortOrder: 1,
        planningMode: "hard",
        roleLabel: "外门起势",
        coreReward: "借废丹反杀夺回名额",
        escalationFocus: "宗门规则压迫",
        uncertaintyLevel: "low",
        peakTier: "buildup",
        peakIntensity: 4,
        peakClimaxEvent: "废丹房考核借残丹反压管事",
        peakSource: "ai",
      },
      {
        sortOrder: 2,
        planningMode: "hard",
        roleLabel: "中段破局",
        coreReward: "揭开丹道黑幕并获长老力保",
        escalationFocus: "内门派系反扑",
        uncertaintyLevel: "medium",
        peakTier: "minor_climax",
        peakIntensity: 7,
        peakClimaxEvent: "内门丹斗逆转夺魁",
        peakSource: "ai",
      },
      {
        sortOrder: 3,
        planningMode: "soft",
        roleLabel: "终局兑现",
        coreReward: "揭晓残魂来历并站上丹道巅峰",
        escalationFocus: "大陆丹盟终极博弈",
        uncertaintyLevel: "high",
        peakTier: "final_climax",
        peakIntensity: 10,
        peakClimaxEvent: "大陆丹会终局对决与残魂宿命落幕",
        peakSource: "ai",
      },
    ],
  };
}

test("#443 book peak map schema, legacy normalization, and author-lock preservation during strategy regeneration", () => {
  assert.deepEqual([...BOOK_PEAK_TIERS], [
    "buildup",
    "minor_climax",
    "low_cost",
    "mid_turn",
    "final_climax",
    "epilogue",
  ]);

  const schema = createVolumeStrategySchema({ maxVolumeCount: 6, fixedRecommendedVolumeCount: 3 });
  const parsed = schema.parse(makeBaseStrategyPlan());
  assert.equal(parsed.volumes[0].peakTier, "buildup");
  assert.equal(parsed.volumes[1].peakIntensity, 7);
  assert.equal(parsed.volumes[2].peakClimaxEvent, "大陆丹会终局对决与残魂宿命落幕");

  // Legacy strategy payload without peak fields stays valid and backward compatible
  const legacyStrategy = {
    ...makeBaseStrategyPlan(),
    volumes: makeBaseStrategyPlan().volumes.map(({ peakTier: _t, peakIntensity: _i, peakClimaxEvent: _c, peakSource: _s, ...rest }) => rest),
  };
  const parsedLegacy = schema.parse(legacyStrategy);
  assert.equal(parsedLegacy.volumes.length, 3);
  assert.equal(parsedLegacy.volumes[0].peakTier, undefined);

  // Clamping and default intensity fallback
  const normalizedPeak = extractVolumePeakFields({ peakTier: "mid_turn", peakIntensity: 99, peakClimaxEvent: "  中段大反转  " });
  assert.equal(normalizedPeak.peakTier, "mid_turn");
  assert.equal(normalizedPeak.peakIntensity, 10);
  assert.equal(normalizedPeak.peakClimaxEvent, "中段大反转");
  assert.equal(normalizedPeak.peakSource, "ai");

  // mergeStrategyPlan preserves author-locked volume peak entries across AI regeneration
  const currentDoc = buildVolumeWorkspaceDocument({
    novelId: "novel-lock-test",
    volumes: [],
    strategyPlan: {
      ...makeBaseStrategyPlan(),
      volumes: makeBaseStrategyPlan().volumes.map((item) => (
        item.sortOrder === 2
          ? { ...item, peakTier: "low_cost", peakIntensity: 6, peakClimaxEvent: "主角为护师门自毁丹火", peakSource: "user" }
          : item
      )),
    },
  });
  const merged = mergeStrategyPlan(currentDoc, makeBaseStrategyPlan());
  assert.equal(merged.strategyPlan.volumes[1].peakTier, "low_cost");
  assert.equal(merged.strategyPlan.volumes[1].peakIntensity, 6);
  assert.equal(merged.strategyPlan.volumes[1].peakClimaxEvent, "主角为护师门自毁丹火");
  assert.equal(merged.strategyPlan.volumes[1].peakSource, "user");
  assert.equal(merged.strategyPlan.volumes[0].peakSource, "ai");
});

test("#443 book peak map SQLite persistence updates active VolumePlanVersion, refreshes revision, and protects written prose", async () => {
  const service = new DirectorBookGoalService(prisma);
  const novel = await prisma.novel.create({
    data: {
      title: "峰谷测试作品",
      description: "测试全书卷级峰谷与高潮图落盘",
      estimatedChapterCount: 120,
      directorVersion: "v2",
    },
  });

  const writtenProse = "第一章已写完的正文，任何峰谷调整都不能修改这段内容。";
  const chapter = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 1,
      title: "第一章 废丹起势",
      content: writtenProse,
    },
  });

  const volume1 = await prisma.volumePlan.create({
    data: {
      novelId: novel.id,
      sortOrder: 1,
      title: "第一卷 外门起势",
      summary: "外门蛰伏",
      climax: "废丹考核翻盘",
    },
  });
  const volume2 = await prisma.volumePlan.create({
    data: {
      novelId: novel.id,
      sortOrder: 2,
      title: "第二卷 中段破局",
      summary: "内门风波",
      climax: "丹斗逆转",
    },
  });
  const volume3 = await prisma.volumePlan.create({
    data: {
      novelId: novel.id,
      sortOrder: 3,
      title: "第三卷 终局问鼎",
      summary: "大陆终战",
      climax: "丹盟终局对决",
    },
  });

  const initialDoc = buildVolumeWorkspaceDocument({
    novelId: novel.id,
    volumes: [
      { id: volume1.id, novelId: novel.id, sortOrder: 1, title: volume1.title, summary: volume1.summary, climax: volume1.climax, openPayoffs: [], chapters: [] },
      { id: volume2.id, novelId: novel.id, sortOrder: 2, title: volume2.title, summary: volume2.summary, climax: volume2.climax, openPayoffs: [], chapters: [] },
      { id: volume3.id, novelId: novel.id, sortOrder: 3, title: volume3.title, summary: volume3.summary, climax: volume3.climax, openPayoffs: [], chapters: [] },
    ],
    strategyPlan: makeBaseStrategyPlan(),
    source: "volume",
  });

  await prisma.volumePlanVersion.create({
    data: {
      novelId: novel.id,
      version: 1,
      status: "active",
      diffSummary: "初始分卷策略",
      contentJson: serializeVolumeWorkspaceDocument(initialDoc),
    },
  });

  const beforeStatus = await readDirectorWorkspaceStatus(novel.id);

  const firstView = buildBookPeakMapViews(initialDoc);
  const saved = await service.saveBookPeakMap(novel.id, {
    expected: firstView,
    entries: [
      {
        sortOrder: 1,
        peakTier: "buildup",
        peakIntensity: 4,
        peakClimaxEvent: "废丹房考核借残丹反压管事",
        peakSource: "ai",
      },
      {
        sortOrder: 2,
        peakTier: "mid_turn",
        peakIntensity: 9,
        peakClimaxEvent: "丹道大比当众揭露宗门黑幕，局势彻底失控",
        peakSource: "user",
      },
      {
        sortOrder: 3,
        peakTier: "final_climax",
        peakIntensity: 10,
        peakClimaxEvent: "大陆丹会终局对决与残魂宿命落幕",
        peakSource: "user",
      },
    ],
  });

  assert.equal(saved.updatedCount, 2);
  assert.notEqual(saved.planningRevision, beforeStatus.planningRevision);
  assert.equal(saved.strategyPlan.volumes[1].peakTier, "mid_turn");
  assert.equal(saved.strategyPlan.volumes[1].peakIntensity, 9);
  assert.equal(saved.strategyPlan.volumes[1].peakSource, "user");

  const reloaded = await readVolumeWorkspace(novel.id);
  assert.equal(reloaded.strategyPlan.volumes[1].peakTier, "mid_turn");
  assert.equal(reloaded.strategyPlan.volumes[1].peakClimaxEvent, "丹道大比当众揭露宗门黑幕，局势彻底失控");
  assert.equal(reloaded.strategyPlan.volumes[1].peakSource, "user");
  assert.equal(reloaded.volumes.length, 3);

  // Written prose stays strictly untouched
  const reloadedChapter = await prisma.chapter.findUnique({ where: { id: chapter.id } });
  assert.equal(reloadedChapter.content, writtenProse);

  // Both windows began at firstView. A stale edit to a different volume must preserve locks.
  const otherEdit = buildPeakChanges(firstView, firstView.map((v, i) =>
    i === 0 ? { ...v, peakIntensity: 8, peakSource: "user" } : v));
  assert.deepEqual(otherEdit.entries.map(v => v.sortOrder), [1]);
  const merged = await service.saveBookPeakMap(novel.id, otherEdit);
  assert.equal(merged.strategyPlan.volumes[0].peakIntensity, 8);
  assert.equal(merged.strategyPlan.volumes[1].peakSource, "user");
  await assert.rejects(() => service.saveBookPeakMap(novel.id, {
    expected: firstView, entries: [{ ...firstView[1], peakIntensity: 1 }],
  }), error => error.statusCode === 409 && error.details.code === "BOOK_PEAK_MAP_CONFLICT");
  await assert.rejects(() => service.saveBookPeakMap(novel.id, { entries: otherEdit.entries }));
  assert.equal((await readVolumeWorkspace(novel.id)).strategyPlan.volumes[1].peakIntensity, 9);

  // Hand back volume 2 to AI
  const handedBack = await service.saveBookPeakMap(novel.id, {
    expected: buildBookPeakMapViews(reloaded),
    entries: [
      {
        sortOrder: 2,
        peakTier: "mid_turn",
        peakIntensity: 9,
        peakClimaxEvent: "丹道大比当众揭露宗门黑幕，局势彻底失控",
        peakSource: "ai",
      },
    ],
  });
  assert.equal(handedBack.strategyPlan.volumes[1].peakSource, "ai");

  // Validation errors: duplicate sortOrder and unknown sortOrder
  await assert.rejects(
    () => service.saveBookPeakMap(novel.id, {
      expected: firstView,
      entries: [
        { sortOrder: 1, peakTier: "buildup", peakIntensity: 4, peakClimaxEvent: "A", peakSource: "user" },
        { sortOrder: 1, peakTier: "minor_climax", peakIntensity: 7, peakClimaxEvent: "B", peakSource: "user" },
      ],
    }),
    /重复修改同一卷/,
  );
  await assert.rejects(
    () => service.saveBookPeakMap(novel.id, {
      expected: firstView,
      entries: [
        { sortOrder: 9, peakTier: "final_climax", peakIntensity: 10, peakClimaxEvent: "不存在的卷", peakSource: "user" },
      ],
    }),
    (error) => {
      assert.match(error.message, /不在当前分卷规划范围内/);
      assert.equal(error.statusCode, 400);
      assert.equal(error.details.code, "BOOK_PEAK_MAP_UNKNOWN_VOLUME");
      assert.deepEqual(error.details.uiMessage, {
        key: "serviceErrors:volumeIsOutsideThePlanItsIntensityCantBeSaved",
        params: { value: "9" },
      });
      return true;
    },
  );
});

test("#443 book peak map supports legacy volumes-only books, strategy-only books, and rejects empty books", async () => {
  const service = new DirectorBookGoalService(prisma);

  // Empty novel with no strategy and no volumes -> 409
  const emptyNovel = await prisma.novel.create({
    data: { title: "空作品", directorVersion: "v2" },
  });
  await assert.rejects(
    () => service.saveBookPeakMap(emptyNovel.id, {
      expected: buildBookPeakMapViews({ strategyPlan: makeBaseStrategyPlan() }),
      entries: [{ sortOrder: 1, peakTier: "buildup", peakIntensity: 4, peakClimaxEvent: "试探", peakSource: "user" }],
    }),
    /还没有生成分卷规划/,
  );

  // Legacy novel with VolumePlan rows but no VolumePlanVersion -> derives strategyPlan and saves version 1
  const legacyNovel = await prisma.novel.create({
    data: { title: "老书无策略版本", directorVersion: "v2" },
  });
  await prisma.volumePlan.createMany({
    data: [
      { novelId: legacyNovel.id, sortOrder: 1, title: "第一卷 入门", summary: "拜师学艺", climax: "首战告捷" },
      { novelId: legacyNovel.id, sortOrder: 2, title: "第二卷 决战", summary: "终局之战", climax: "宗门决战" },
    ],
  });

  const legacySaved = await service.saveBookPeakMap(legacyNovel.id, {
    expected: buildBookPeakMapViews(await readVolumeWorkspace(legacyNovel.id)),
    entries: [
      { sortOrder: 1, peakTier: "buildup", peakIntensity: 4, peakClimaxEvent: "入门大比崭露头角", peakSource: "user" },
      { sortOrder: 2, peakTier: "final_climax", peakIntensity: 10, peakClimaxEvent: "宗门总决战定鼎乾坤", peakSource: "user" },
    ],
  });
  assert.equal(legacySaved.strategyPlan.volumes.length, 2);
  assert.equal(legacySaved.strategyPlan.volumes[1].peakClimaxEvent, "宗门总决战定鼎乾坤");

  const reloadedLegacy = await readVolumeWorkspace(legacyNovel.id);
  assert.equal(reloadedLegacy.strategyPlan.volumes[0].peakSource, "user");
  assert.equal(reloadedLegacy.volumes.length, 2);

  // Strategy-only activeVersion (before skeleton creates volumes) keeps strategyPlan across read/write
  const strategyOnlyNovel = await prisma.novel.create({
    data: { title: "仅生成策略的新书", directorVersion: "v2" },
  });
  const strategyOnlyDoc = buildVolumeWorkspaceDocument({
    novelId: strategyOnlyNovel.id,
    volumes: [],
    strategyPlan: makeBaseStrategyPlan(),
    source: "volume",
  });
  await prisma.volumePlanVersion.create({
    data: {
      novelId: strategyOnlyNovel.id,
      version: 1,
      status: "active",
      diffSummary: "分卷策略初稿",
      contentJson: serializeVolumeWorkspaceDocument(strategyOnlyDoc),
    },
  });

  const strategyOnlySaved = await service.saveBookPeakMap(strategyOnlyNovel.id, {
    expected: buildBookPeakMapViews(strategyOnlyDoc),
    entries: [
      { sortOrder: 2, peakTier: "low_cost", peakIntensity: 5, peakClimaxEvent: "中段惨胜付出惨痛代价", peakSource: "user" },
    ],
  });
  assert.equal(strategyOnlySaved.strategyPlan.volumes[1].peakTier, "low_cost");
  const reloadedStrategyOnly = await readVolumeWorkspace(strategyOnlyNovel.id);
  assert.ok(reloadedStrategyOnly.strategyPlan);
  assert.equal(reloadedStrategyOnly.strategyPlan.volumes[1].peakTier, "low_cost");
  assert.equal(reloadedStrategyOnly.strategyPlan.volumes[1].peakSource, "user");
});

test("director peak edits use persisted volume titles when the active document only has strategy", async () => {
  const { readDirectorWorkspace } = require("../../dist/app/director/workspace");
  const { id: novelId } = await prisma.novel.create({
    data: { title: "分卷策略与已有分卷", directorVersion: "v2" },
  });
  const plan = makeBaseStrategyPlan();
  const doc = buildVolumeWorkspaceDocument({ novelId, volumes: [], strategyPlan: plan, source: "empty" });
  await prisma.volumePlanVersion.create({
    data: { novelId, version: 1, status: "active", contentJson: serializeVolumeWorkspaceDocument(doc) },
  });
  await prisma.volumePlan.create({
    data: { novelId, sortOrder: 1, title: "第一卷 旧事", climax: "获胜" },
  });
  const workspace = await readDirectorWorkspace(novelId, { proseMode: "summary" });
  const views = buildBookPeakMapViews(workspace.planning);
  assert.equal(views[0].title, "第一卷 旧事");
  assert.deepEqual(views, buildBookPeakMapViews(await readVolumeWorkspace(novelId)));
  const service = new DirectorBookGoalService(prisma);
  const input = buildPeakChanges(views, views.map((row, i) =>
    i === 0 ? { ...row, peakIntensity: 9, peakSource: "user" } : row));
  const result = await service.saveBookPeakMap(novelId, input);
  assert.equal(result.strategyPlan.volumes[0].peakIntensity, 9);
  await assert.rejects(() => service.saveBookPeakMap(novelId, input), error => error.statusCode === 409);
});

test("#443 book peak map flows into strategy, critique, skeleton, beat sheet, and chapter detail rewardLevel prompts", () => {
  // Verify all updated prompt versions are registered
  assert.ok(getRegisteredPromptAsset("novel.volume.strategy", "v5"));
  assert.ok(getRegisteredPromptAsset("novel.volume.strategy.critique", "v5"));
  assert.ok(getRegisteredPromptAsset("novel.volume.skeleton", "v6"));
  assert.ok(getRegisteredPromptAsset("novel.volume.beat_sheet", "v4"));
  assert.ok(getRegisteredPromptAsset("novel.volume.chapter_task_sheet", "v6"));
  assert.ok(getRegisteredPromptAsset("novel.volume.chapter_execution_contract", "v6"));

  const strategyPlan = makeBaseStrategyPlan();
  strategyPlan.volumes[1] = {
    ...strategyPlan.volumes[1],
    peakTier: "mid_turn",
    peakIntensity: 9,
    peakClimaxEvent: "丹道大比当众揭露宗门黑幕",
    peakSource: "user",
  };

  // 1. buildStrategyContext carries peak tier, intensity, climax event, and [author_locked]
  const strategyText = buildStrategyContext(strategyPlan);
  assert.match(strategyText, /peak tier \[author_locked\]: 中段大转折 \(mid_turn\) \| intensity=9\/10/);
  assert.match(strategyText, /peak climax event \[author_locked\]: 丹道大比当众揭露宗门黑幕/);
  assert.match(strategyText, /peak tier \[ai_suggested\]: 终局大高潮 \(final_climax\) \| intensity=10\/10/);

  const baseNovel = {
    id: "n-1",
    title: "丹道长篇",
    description: "废丹逆袭",
    targetAudience: "男频",
    bookSellingPoint: "丹道反制",
    first30ChapterPromise: "借丹翻身",
    narrativePov: "third_person",
    pacePreference: "balanced",
    emotionIntensity: "medium",
    commercialTagsJson: "[]",
    writingLanguage: "zh-CN",
    characters: [],
  };
  const targetVolume = {
    id: "vol-2",
    novelId: "n-1",
    sortOrder: 2,
    title: "第二卷 中段破局",
    summary: "内门风波",
    climax: "丹道大比揭幕",
    openPayoffs: [],
    chapters: [
      {
        id: "ch-21",
        volumeId: "vol-2",
        chapterOrder: 21,
        title: "第21章 丹会黑幕",
        summary: "揭露内门长老克扣丹材",
        payoffRefs: [],
      },
    ],
  };
  const workspace = {
    novelId: "n-1",
    volumes: [targetVolume],
    strategyPlan,
    critiqueReport: null,
    beatSheets: [],
    rebalanceDecisions: [],
    source: "volume",
    activeVersionId: "ver-1",
  };

  // 2. Strategy prompt carries author-locked peak anchors in existing_volume_window & instructs peakTier output
  const strategyBlocks = buildVolumeStrategyContextBlocks({
    novel: baseNovel,
    workspace,
    storyMacroPlan: null,
    volumeCountGuidance: {
      chapterBudget: 120,
      targetChapterRange: { min: 30, max: 50, ideal: 40 },
      allowedVolumeCountRange: { min: 1, max: 6 },
      decisionVolumeCountRange: { min: 3, max: 4 },
      volumeScaleProfile: "standard",
      volumeCountRationale: "三卷递进",
      recommendedVolumeCount: 3,
      systemRecommendedVolumeCount: 3,
      hardPlannedVolumeRange: { min: 1, max: 3 },
    },
  });
  const existingWindow = strategyBlocks.find((b) => b.id === "existing_volume_window");
  assert.match(existingWindow.content, /Author-locked volume peak anchors/);
  assert.match(existingWindow.content, /丹道大比当众揭露宗门黑幕/);

  const strategyRendered = createVolumeStrategyPrompt().render({}, { blocks: strategyBlocks, selectedBlockIds: strategyBlocks.map((b) => b.id), droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 100 });
  assert.match(String(strategyRendered[0].content), /peakTier/);
  assert.match(String(strategyRendered[0].content), /peakClimaxEvent/);

  // 3. Critique & Skeleton prompts consume strategy_context and instruct peak alignment
  const critiqueRendered = volumeStrategyCritiquePrompt.render({}, { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0 });
  assert.match(String(critiqueRendered[0].content), /全书卷级峰谷与高潮起伏/);

  const skeletonBlocks = buildVolumeSkeletonContextBlocks({
    novel: baseNovel,
    workspace,
    storyMacroPlan: null,
    strategyPlan,
    volumeCountGuidance: {
      chapterBudget: 120,
      targetChapterRange: { min: 30, max: 50, ideal: 40 },
      allowedVolumeCountRange: { min: 1, max: 6 },
      decisionVolumeCountRange: { min: 3, max: 4 },
      volumeScaleProfile: "standard",
      volumeCountRationale: "三卷递进",
      recommendedVolumeCount: 3,
      systemRecommendedVolumeCount: 3,
      hardPlannedVolumeRange: { min: 1, max: 3 },
    },
    chapterBudget: 120,
  });
  assert.match(skeletonBlocks.find((b) => b.id === "strategy_context").content, /中段大转折/);
  const skeletonRendered = createVolumeSkeletonPrompt(3).render({}, { blocks: skeletonBlocks, selectedBlockIds: skeletonBlocks.map((b) => b.id), droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 100 });
  assert.match(String(skeletonRendered[0].content), /peakClimaxEvent/);

  // 4. Beat sheet & Chapter detail receive target volume's peak position inside required target_volume block
  const targetPeakText = buildTargetVolumePeakContext(strategyPlan, targetVolume);
  assert.match(targetPeakText, /Volume peak position/);
  assert.match(targetPeakText, /中段大转折 \(mid_turn\)/);

  const beatBlocks = buildVolumeBeatSheetContextBlocks({
    novel: baseNovel,
    workspace,
    storyMacroPlan: null,
    strategyPlan,
    targetVolume,
    targetChapterCount: 30,
  });
  assert.match(beatBlocks.find((b) => b.id === "target_volume").content, /Volume peak position/);
  const beatRendered = volumeBeatSheetPrompt.render(
    { targetChapterCount: 30 },
    { blocks: beatBlocks, selectedBlockIds: beatBlocks.map((b) => b.id), droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 100 },
  );
  assert.match(String(beatRendered[0].content), /峰谷定位/);

  const detailBlocks = buildVolumeChapterDetailContextBlocks({
    novel: baseNovel,
    workspace,
    storyMacroPlan: null,
    strategyPlan,
    targetVolume,
    targetBeatSheet: null,
    targetChapter: targetVolume.chapters[0],
    detailMode: "task_sheet",
  });
  assert.match(detailBlocks.find((b) => b.id === "target_volume").content, /丹道大比当众揭露宗门黑幕/);

  const taskSheetRendered = volumeChapterTaskSheetPrompt.render(
    { detailMode: "task_sheet" },
    { blocks: detailBlocks, selectedBlockIds: detailBlocks.map((b) => b.id), droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 100 },
  );
  assert.match(String(taskSheetRendered[0].content), /rewardLevel.*peakTier/s);

  const execContractRendered = volumeChapterExecutionContractPrompt.render(
    { detailMode: "task_sheet" },
    { blocks: detailBlocks, selectedBlockIds: detailBlocks.map((b) => b.id), droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 100 },
  );
  assert.match(String(execContractRendered[0].content), /rewardLevel.*peakTier/s);

  // 5. buildBookPeakMapViews handles both persisted strategy and fallback legacy volumes
  const views = buildBookPeakMapViews({ strategyPlan, volumes: [targetVolume] });
  assert.equal(views.length, 3);
  assert.equal(views[1].peakSource, "user");
  assert.equal(views[1].isFallbackDisplay, false);

  const fallbackViews = buildBookPeakMapViews({ strategyPlan: null, volumes: [targetVolume] });
  assert.equal(fallbackViews.length, 1);
  assert.equal(fallbackViews[0].isFallbackDisplay, true);
  assert.equal(fallbackViews[0].peakTier, "final_climax");
});
