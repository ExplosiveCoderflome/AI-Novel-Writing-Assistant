const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "issue-414-beta-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { StoryMacroPlanService } = require("../../dist/services/novel/storyMacro/StoryMacroPlanService");
const { buildConstraintEngine } = require("../../dist/services/novel/storyMacro/storyMacroConstraintEngine");
const { serializeConstraintPayload } = require("../../dist/services/novel/storyMacro/storyMacroPlanPersistence");
const { storyMacroUpdateSchema } = require("../../dist/modules/novel/planning/http/novelStoryMacroRoutes");
const { NovelVolumeService } = require("../../dist/services/novel/volume/NovelVolumeService");
const { buildVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { persistActiveVolumeWorkspace } = require("../../dist/services/novel/volume/volumeWorkspacePersistence");
const promptRunner = require("../../dist/prompting/core/promptRunner");
const {
  extractBookEditCrossStageContext,
  formatBookEditCrossStageLines,
} = require("../../dist/app/director/bookEditAgent/executors/worldCrossStageContext");
const {
  encodeAttributedVoiceQuote,
  extractAttributedVoiceQuotesFromEvidence,
  mergeVerifiedVoiceEvidence,
  stripAttributedVoiceQuoteVersionTag,
} = require("../../dist/services/novel/characterDialogue/voiceContext");
const { CharacterDialogueService } = require("../../dist/services/novel/characterDialogue/CharacterDialogueService");
const { CharacterConversationService } = require("../../dist/services/characterConversation/CharacterConversationService");
const { CharacterInfluenceService } = require("../../dist/services/novel/characterInfluence/CharacterInfluenceService");
const { CharacterMindService } = require("../../dist/services/novel/characterMind/CharacterMindService");
const { characterMindDeltaSchema } = require("../../dist/prompting/prompts/novel/characterMind.promptSchemas");
const { AppError } = require("../../dist/middleware/errorHandler");

test.after(async () => {
  await prisma.$disconnect();
});

function buildCompleteMacroFixtures() {
  const expansion = {
    expanded_premise: "杂役在青云宗灵田藏拙，却因灵谷异变卷入跨宗暗流。",
    protagonist_core: "表面佛系种田、实则精于算计与底线自保的外门杂役。",
    conflict_engine: "每次自保反制都会引来更高层级的盘查与利益博弈。",
    conflict_layers: {
      external: "宗门执事与坊市势力不断加码压榨。",
      internal: "想安稳度日与被迫亮底牌之间的挣扎。",
      relational: "同门盟友与外门管事的试探与拉扯。",
    },
    mystery_box: "灵田地下残阵究竟连接着哪一方失落宗门？",
    emotional_line: "在利益算计里逐步建立彼此托底的羁绊。",
    setpiece_seeds: ["子夜查账反杀", "坊市灵谷暗拍"],
    tone_reference: "轻松反差但代价扎实。",
  };
  const decomposition = {
    selling_point: "种田反差与层层破局",
    core_conflict: "小人物靠算账与种田手艺在修仙宗门夹缝生存并撬动大局",
    main_hook: "半亩枯草为何能换来内门长老的秘令？",
    progression_loop: "被压榨 -> 借规矩反制 -> 撬动更高层资源 -> 暴露新风险",
    growth_path: "外门杂役 -> 灵田管事 -> 坊市话事人",
    major_payoffs: ["子夜反杀周执事", "坊市一战立威"],
    ending_flavor: "守住初心仍嘴硬只想种田",
  };
  const constraints = ["不要无脑秒杀强敌", "不要让配角集体降智"];
  const mechanics = {
    mode: "custom",
    domain: "修仙境界与灵田手艺",
    ruleSummary: "修为有炼气筑基；种田手艺无等级只论地力与代价。",
    appliesTo: "修士走境界体系，灵田经营走资源与规矩博弈。",
    rationale: "避免把种田强行写成数值打怪。",
  };
  const roadmap = {
    stageScopeMode: "expanding",
    bookBounds: "青云宗只是起步第一站，后续展开坊市、外宗与九州格局。",
    openingScope: "青云宗外门灵田",
    futurePossibilities: ["山门外坊市", "跨宗秘境"],
    changeAxes: ["舞台层级", "宗门势力"],
    stages: [
      {
        stageId: "stage-qingyun",
        name: "青云宗藏拙起步",
        stageScope: "青云宗外门灵田",
        changeFocus: "借宗门规矩反制外门盘剥并站稳脚跟",
        triggerAndDecision: "周执事子夜查账逼迫主角交出灵谷",
        costAndConsequence: "暴露部分种田异能引来内门注视",
        exitEvidence: "坐稳灵田管事之位并拿到山门通行牌",
      },
      {
        stageId: "stage-market",
        name: "坊市外泄与跨宗暗流",
        stageScope: "青云山麓坊市与外宗商路",
        changeFocus: "从宗门内部自保转向跨宗资源博弈",
        triggerAndDecision: "灵谷秘密流入坊市引发外宗截杀",
        costAndConsequence: "失去隐身外门的安稳身份",
        exitEvidence: "打破外宗封锁并掌握跨宗商路话语权",
      },
    ],
  };
  return { expansion, decomposition, constraints, mechanics, roadmap };
}

test("P1-1: StoryMacroPlanService.updatePlan preserves mechanics and roadmap across lock/unlock, partial edit, full save, and legacy novels", async () => {
  const service = new StoryMacroPlanService();
  const novelId = "issue414-macro-preserve";
  await prisma.novel.create({ data: { id: novelId, title: "杂役不想飞升", directorVersion: "v2" } });

  const fixture = buildCompleteMacroFixtures();
  const engine = buildConstraintEngine(fixture);
  await prisma.storyMacroPlan.create({
    data: {
      novelId,
      storyInput: "主角从青云宗杂役起步，逐步走向坊市与九州。",
      expansionJson: JSON.stringify(fixture.expansion),
      decompositionJson: JSON.stringify(fixture.decomposition),
      constraintEngineJson: serializeConstraintPayload({ constraints: fixture.constraints, constraintEngine: engine }),
      lockedFieldsJson: JSON.stringify({}),
      issuesJson: JSON.stringify([]),
      stateJson: JSON.stringify({ currentPhase: 0, progress: 10, protagonistState: "外门杂役" }),
    },
  });

  // 1. Locking a field must preserve mechanics, roadmap stages, and phase_model.
  const locked = await service.updatePlan(novelId, { lockedFields: { selling_point: true } });
  assert.deepEqual(locked.constraintEngine?.mechanics, fixture.mechanics);
  assert.deepEqual(locked.constraintEngine?.roadmap, fixture.roadmap);
  assert.deepEqual(
    locked.constraintEngine?.phase_model.map((item) => item.name),
    ["青云宗藏拙起步", "坊市外泄与跨宗暗流"],
  );

  // 2. Unlocking + partial edit preserves mechanics & roadmap.
  await service.updatePlan(novelId, {
    lockedFields: { selling_point: false },
    decomposition: { selling_point: "反差种田与精明算账破局" },
  });

  // 3. Full client save (without mechanics/roadmap in payload) preserves both.
  const clientPayload = storyMacroUpdateSchema.parse({
    storyInput: "主角从青云宗杂役起步，逐步走向坊市与九州。",
    expansion: fixture.expansion,
    decomposition: { ...fixture.decomposition, selling_point: "反差种田与精明算账破局" },
    constraints: fixture.constraints,
    lockedFields: { selling_point: false },
  });
  await service.updatePlan(novelId, clientPayload);

  const reloaded = await service.getPlan(novelId);
  assert.equal(reloaded?.decomposition?.selling_point, "反差种田与精明算账破局");
  assert.deepEqual(reloaded?.constraintEngine?.mechanics, fixture.mechanics);
  assert.deepEqual(reloaded?.constraintEngine?.roadmap, fixture.roadmap);
  assert.deepEqual(
    reloaded?.constraintEngine?.roadmap?.stages.map((stage) => stage.stageId),
    ["stage-qingyun", "stage-market"],
  );
  assert.deepEqual(
    reloaded?.constraintEngine?.phase_model.map((item) => item.name),
    ["青云宗藏拙起步", "坊市外泄与跨宗暗流"],
  );

  // 4. Explicit schema-validated mechanics/roadmap update works.
  const explicitPayload = storyMacroUpdateSchema.parse({
    mechanics: { ...fixture.mechanics, ruleSummary: "修为与灵田经营并行，代价皆可量化。" },
  });
  const updatedExplicit = await service.updatePlan(novelId, explicitPayload);
  assert.equal(updatedExplicit.constraintEngine?.mechanics?.ruleSummary, "修为与灵田经营并行，代价皆可量化。");
  assert.deepEqual(updatedExplicit.constraintEngine?.roadmap, fixture.roadmap);

  // 5. Legacy novel without mechanics/roadmap still saves cleanly.
  const legacyNovelId = "issue414-macro-legacy";
  await prisma.novel.create({ data: { id: legacyNovelId, title: "旧书测试", directorVersion: "v2" } });
  const legacyEngine = buildConstraintEngine({
    expansion: fixture.expansion,
    decomposition: fixture.decomposition,
    constraints: fixture.constraints,
  });
  await prisma.storyMacroPlan.create({
    data: {
      novelId: legacyNovelId,
      storyInput: "旧书简介",
      expansionJson: JSON.stringify(fixture.expansion),
      decompositionJson: JSON.stringify(fixture.decomposition),
      constraintEngineJson: serializeConstraintPayload({ constraints: fixture.constraints, constraintEngine: legacyEngine }),
      lockedFieldsJson: JSON.stringify({}),
      issuesJson: JSON.stringify([]),
      stateJson: JSON.stringify({ currentPhase: 0, progress: 0, protagonistState: "" }),
    },
  });
  const legacySaved = await service.updatePlan(legacyNovelId, { lockedFields: { selling_point: true } });
  assert.equal(legacySaved.constraintEngine?.mechanics, undefined);
  assert.equal(legacySaved.constraintEngine?.roadmap, undefined);
  assert.equal(legacySaved.constraintEngine?.phase_model.length, 5);

  // 6. Incomplete macro plan rejects explicit mechanics/roadmap save with 400 AppError instead of silently dropping them.
  const incompleteNovelId = "issue414-macro-incomplete";
  await prisma.novel.create({ data: { id: incompleteNovelId, title: "未拆解新书", directorVersion: "v2" } });
  await assert.rejects(
    () => service.updatePlan(incompleteNovelId, { mechanics: fixture.mechanics }),
    (err) => err instanceof AppError && err.statusCode === 400,
    "saving mechanics before decomposition is complete must fail loudly with 400",
  );
  await assert.rejects(
    () => service.updatePlan(incompleteNovelId, { roadmap: fixture.roadmap }),
    (err) => err instanceof AppError && err.statusCode === 400,
    "saving roadmap before decomposition is complete must fail loudly with 400",
  );

  // 7. Existing two-stage plan becomes incomplete (ending_flavor cleared): replacing OR clearing roadmap must be rejected with 400
  // so roadmap and phase_model never diverge into a split-brain state.
  await service.updatePlan(novelId, { decomposition: { ending_flavor: "" } });
  await assert.rejects(
    () => service.updatePlan(novelId, {
      roadmap: {
        ...fixture.roadmap,
        stages: [fixture.roadmap.stages[0]],
      },
    }),
    (err) => err instanceof AppError && err.statusCode === 400,
    "replacing roadmap when decomposition is incomplete must be rejected",
  );
  const afterReplaceAttempt = await service.getPlan(novelId);
  assert.equal(afterReplaceAttempt?.constraintEngine?.roadmap?.stages.length, 2);
  assert.equal(afterReplaceAttempt?.constraintEngine?.phase_model.length, 2);

  await assert.rejects(
    () => service.updatePlan(novelId, { roadmap: null }),
    (err) => err instanceof AppError && err.statusCode === 400,
    "clearing roadmap when decomposition is incomplete must be rejected",
  );
  const afterClearAttempt = await service.getPlan(novelId);
  assert.equal(afterClearAttempt?.constraintEngine?.roadmap?.stages.length, 2);
  assert.equal(afterClearAttempt?.constraintEngine?.phase_model.length, 2);

  // 8. regenerateField when decomposition is incomplete preserves existing constraintEngine instead of wiping it to null.
  const originalRun = promptRunner.runStructuredPrompt;
  try {
    promptRunner.runStructuredPrompt = async () => ({
      output: { value: "重新生成的卖点但拆解仍缺终局余味" },
    });
    const regenerated = await service.regenerateField(novelId, "selling_point");
    assert.deepEqual(regenerated.constraintEngine?.mechanics?.ruleSummary, "修为与灵田经营并行，代价皆可量化。");
    assert.equal(regenerated.constraintEngine?.roadmap?.stages.length, 2);
  } finally {
    promptRunner.runStructuredPrompt = originalRun;
  }

  // 9. Deleting/reordering stages reconciles currentPhase by stageId (or clamps if deleted) so book edit expands the right stage.
  const fourStageNovelId = "issue414-macro-stage-reconcile";
  await prisma.novel.create({ data: { id: fourStageNovelId, title: "四阶段重排测试", directorVersion: "v2" } });
  const fourStages = [
    { stageId: "st-1", name: "阶段一", stageScope: "外门杂役院", changeFocus: "站稳脚跟", triggerAndDecision: "接下账本", costAndConsequence: "暴露手艺", exitEvidence: "拿到腰牌" },
    { stageId: "st-2", name: "阶段二", stageScope: "山麓坊市", changeFocus: "打开销路", triggerAndDecision: "公开竞拍", costAndConsequence: "引来觊觎", exitEvidence: "掌控商路" },
    { stageId: "st-3", name: "阶段三", stageScope: "内门主峰", changeFocus: "揭开旧案", triggerAndDecision: "当众举证", costAndConsequence: "与长老决裂", exitEvidence: "宗主彻查" },
    { stageId: "st-4", name: "阶段四", stageScope: "九州灵脉中枢", changeFocus: "重定规矩", triggerAndDecision: "毁掉垄断契约", costAndConsequence: "放弃仙位", exitEvidence: "灵脉重归平衡" },
  ];
  const fourStageRoadmap = { ...fixture.roadmap, stages: fourStages };
  const fourStageEngine = buildConstraintEngine({ ...fixture, roadmap: fourStageRoadmap });
  await prisma.storyMacroPlan.create({
    data: {
      novelId: fourStageNovelId,
      storyInput: "四阶段演进故事",
      expansionJson: JSON.stringify(fixture.expansion),
      decompositionJson: JSON.stringify(fixture.decomposition),
      constraintEngineJson: serializeConstraintPayload({ constraints: fixture.constraints, constraintEngine: fourStageEngine }),
      lockedFieldsJson: JSON.stringify({}),
      issuesJson: JSON.stringify([]),
      stateJson: JSON.stringify({ currentPhase: 3, progress: 80, protagonistState: "直面灵脉中枢" }),
    },
  });
  // Delete stage 1 while currentPhase=3 (st-4) -> remaining 3 stages, currentPhase must remap from 3 to 2 (still st-4).
  const afterDeleteFirst = await service.updatePlan(fourStageNovelId, {
    roadmap: { ...fourStageRoadmap, stages: fourStages.slice(1) },
  });
  assert.equal(afterDeleteFirst.constraintEngine?.roadmap?.stages.length, 3);
  assert.equal(afterDeleteFirst.state.currentPhase, 2);
  const ctxAfterDelete = extractBookEditCrossStageContext({
    storyMacroPlan: {
      constraintEngineJson: serializeConstraintPayload({ constraints: fixture.constraints, constraintEngine: afterDeleteFirst.constraintEngine }),
      stateJson: JSON.stringify(afterDeleteFirst.state),
    },
  });
  const zhAfterDelete = formatBookEditCrossStageLines(ctxAfterDelete, false).join("\n");
  assert.match(zhAfterDelete, /\[st-4\].*舞台：九州灵脉中枢/, "remapped stage st-4 must stay expanded with stageScope");

  // Reorder so st-4 moves to index 0 -> currentPhase tracks st-4 at index 0.
  const afterReorder = await service.updatePlan(fourStageNovelId, {
    roadmap: { ...fourStageRoadmap, stages: [fourStages[3], fourStages[1], fourStages[2]] },
  });
  assert.equal(afterReorder.state.currentPhase, 0);

  // Delete current stage st-4 -> currentPhase clamps within valid bounds (0..1).
  const afterDeleteCurrent = await service.updatePlan(fourStageNovelId, {
    roadmap: { ...fourStageRoadmap, stages: [fourStages[1], fourStages[2]] },
  });
  assert.equal(afterDeleteCurrent.state.currentPhase, 0);
});

async function seedPolishNovel(novelId) {
  const volumeId = `vol-${novelId}`;
  const versionId = `ver-${novelId}`;
  await prisma.novel.create({
    data: { id: novelId, title: "杂役不想飞升", directorVersion: "v2", writingLanguage: "zh-CN" },
  });
  const plans = [
    { id: `plan-${novelId}-1`, chapterId: `chap-${novelId}-1`, chapterOrder: 1, title: "已写首章", summary: "第一章摘要", content: "第一章已有正文。" },
    { id: `plan-${novelId}-2`, chapterId: `chap-${novelId}-2`, chapterOrder: 2, title: "灵田的危机", summary: "第二章原摘要", content: "" },
    { id: `plan-${novelId}-3`, chapterId: `chap-${novelId}-3`, chapterOrder: 3, title: "半夜三声锄头响", summary: "第三章旧摘要", content: "" },
    { id: `plan-${novelId}-4`, chapterId: `chap-${novelId}-4`, chapterOrder: 4, title: "新的变故", summary: "第四章原摘要", content: "" },
  ];
  for (const item of plans) {
    await prisma.chapter.create({
      data: {
        id: item.chapterId,
        novelId,
        order: item.chapterOrder,
        title: item.title,
        content: item.content,
        expectation: item.summary,
      },
    });
  }
  const workspace = buildVolumeWorkspaceDocument({
    novelId,
    activeVersionId: versionId,
    source: "volume",
    volumes: [{
      id: volumeId,
      novelId,
      sortOrder: 1,
      title: "第一卷 灵田起风波",
      status: "active",
      openPayoffs: [],
      chapters: plans.map((item) => ({
        id: item.id,
        volumeId,
        chapterId: item.chapterId,
        chapterOrder: item.chapterOrder,
        title: item.title,
        summary: item.summary,
        payoffRefs: [],
      })),
    }],
  });
  await prisma.volumePlanVersion.create({
    data: { id: versionId, novelId, version: 1, status: "active", contentJson: JSON.stringify(workspace) },
  });
  await prisma.$transaction((tx) => persistActiveVolumeWorkspace(tx, novelId, workspace, versionId));
  return { volumeId, versionId, plans };
}

test("P1-2: polishChapterTitles preserves concurrent chapter edits and prevents outline/prose title split in SQLite", async () => {
  const volumeService = new NovelVolumeService();
  const originalRun = promptRunner.runStructuredPrompt;

  try {
    // Interleaved Scenario A: While chapter 2 polish is in-flight, user edits chapter 3 summary AND manually renames chapter 2.
    const novelA = "issue414-polish-concurrent-edit";
    const { volumeId: volA } = await seedPolishNovel(novelA);

    let releaseLlmA;
    let enteredLlmA;
    const llmStartedA = new Promise((resolve) => { enteredLlmA = resolve; });
    const llmGateA = new Promise((resolve) => { releaseLlmA = resolve; });

    promptRunner.runStructuredPrompt = async () => {
      enteredLlmA();
      await llmGateA;
      return {
        output: {
          chapters: [
            { chapterOrder: 2, needsPolish: true, title: "AI拟定的二章新名" },
          ],
        },
      };
    };

    const polishPromiseA = volumeService.polishChapterTitles(novelA, volA, { chapterOrders: [2] });
    await llmStartedA;

    // Concurrent edit while polish is waiting for LLM:
    const currentWorkspaceA = await volumeService.getVolumes(novelA, { hydrateCanonical: false });
    currentWorkspaceA.volumes[0].chapters.find((c) => c.chapterOrder === 2).title = "作者手改二章标题";
    currentWorkspaceA.volumes[0].chapters.find((c) => c.chapterOrder === 3).summary = "作者刚保存的三章最新摘要";
    await volumeService.updateVolumesWithOptions(novelA, currentWorkspaceA, {
      emitEvent: false,
      syncPayoffLedger: false,
      syncToChapterExecution: false,
    });
    await prisma.chapter.update({
      where: { id: `chap-${novelA}-2` },
      data: { title: "作者手改二章标题" },
    });

    releaseLlmA();
    const resA = await polishPromiseA;

    assert.equal(resA.polishedCount, 0, "skipped concurrent edit must not be counted as polished");
    assert.deepEqual(resA.updatedOrders, []);
    assert.equal(resA.skippedOrders.length, 1);
    assert.equal(resA.skippedOrders[0].chapterOrder, 2);
    assert.equal(resA.skippedOrders[0].reason, "modified_concurrently");

    const latestA = await volumeService.getVolumes(novelA, { hydrateCanonical: false });
    assert.equal(latestA.volumes[0].chapters.find((c) => c.chapterOrder === 2).title, "作者手改二章标题");
    assert.equal(latestA.volumes[0].chapters.find((c) => c.chapterOrder === 3).summary, "作者刚保存的三章最新摘要");
    const chap2A = await prisma.chapter.findUniqueOrThrow({ where: { id: `chap-${novelA}-2` } });
    assert.equal(chap2A.title, "作者手改二章标题");

    // Interleaved Scenario B: Polish chapters 2 & 4; while in-flight, prose is written to chapter 2 AND chapter 3 summary is updated.
    // Chapter 2 must stay untouched on BOTH outline and Chapter (no split), chapter 3 summary must survive, and chapter 4 updates atomically.
    const novelB = "issue414-polish-concurrent-draft";
    const { volumeId: volB } = await seedPolishNovel(novelB);

    let releaseLlmB;
    let enteredLlmB;
    const llmStartedB = new Promise((resolve) => { enteredLlmB = resolve; });
    const llmGateB = new Promise((resolve) => { releaseLlmB = resolve; });

    promptRunner.runStructuredPrompt = async () => {
      enteredLlmB();
      await llmGateB;
      return {
        output: {
          chapters: [
            { chapterOrder: 2, needsPolish: true, title: "AI二章标题不应落盘" },
            { chapterOrder: 4, needsPolish: true, title: "石碑暗裂惊山门" },
          ],
        },
      };
    };

    const polishPromiseB = volumeService.polishChapterTitles(novelB, volB, { chapterOrders: [2, 4] });
    await llmStartedB;

    const currentWorkspaceB = await volumeService.getVolumes(novelB, { hydrateCanonical: false });
    currentWorkspaceB.volumes[0].chapters.find((c) => c.chapterOrder === 3).summary = "并发保存的三章新摘要B";
    await volumeService.updateVolumesWithOptions(novelB, currentWorkspaceB, {
      emitEvent: false,
      syncPayoffLedger: false,
      syncToChapterExecution: false,
    });
    await prisma.chapter.update({
      where: { id: `chap-${novelB}-2` },
      data: { title: "作者二章正文标题", content: "作者在润色等待期间刚写好的第二章正文。" },
    });

    releaseLlmB();
    const resB = await polishPromiseB;

    assert.equal(resB.polishedCount, 1);
    assert.deepEqual(resB.updatedOrders, [4]);
    assert.equal(resB.skippedOrders.length, 1);
    assert.equal(resB.skippedOrders[0].chapterOrder, 2);
    assert.equal(resB.skippedOrders[0].reason, "drafted_concurrently");

    const latestB = await volumeService.getVolumes(novelB, { hydrateCanonical: false });
    assert.equal(latestB.volumes[0].chapters.find((c) => c.chapterOrder === 2).title, "灵田的危机");
    assert.equal(latestB.volumes[0].chapters.find((c) => c.chapterOrder === 3).summary, "并发保存的三章新摘要B");
    assert.equal(latestB.volumes[0].chapters.find((c) => c.chapterOrder === 4).title, "石碑暗裂惊山门");
    const chap2B = await prisma.chapter.findUniqueOrThrow({ where: { id: `chap-${novelB}-2` } });
    assert.equal(chap2B.title, "作者二章正文标题");
    const chap4B = await prisma.chapter.findUniqueOrThrow({ where: { id: `chap-${novelB}-4` } });
    assert.equal(chap4B.title, "石碑暗裂惊山门");

    // Interleaved Scenario C: Active version switches to Version B (same planId/title, different summary) while polish on Version A is in-flight.
    const novelC = "issue414-polish-version-switch";
    const { volumeId: volC, versionId: verCA } = await seedPolishNovel(novelC);

    let releaseLlmC;
    let enteredLlmC;
    const llmStartedC = new Promise((resolve) => { enteredLlmC = resolve; });
    const llmGateC = new Promise((resolve) => { releaseLlmC = resolve; });

    promptRunner.runStructuredPrompt = async () => {
      enteredLlmC();
      await llmGateC;
      return {
        output: {
          chapters: [
            { chapterOrder: 2, needsPolish: true, title: "旧版A润色标题不应污染新版B" },
          ],
        },
      };
    };

    const polishPromiseC = volumeService.polishChapterTitles(novelC, volC, { chapterOrders: [2] });
    await llmStartedC;

    // Switch active volume version to B with different summary for chapter 2 but same planId & title:
    const currentWorkspaceC = await volumeService.getVolumes(novelC, { hydrateCanonical: false });
    const verCB = `ver-${novelC}-b`;
    const workspaceCB = buildVolumeWorkspaceDocument({
      novelId: novelC,
      activeVersionId: verCB,
      source: "volume",
      volumes: currentWorkspaceC.volumes.map((v) => ({
        ...v,
        chapters: v.chapters.map((c) => (
          c.chapterOrder === 2 ? { ...c, summary: "新版B重构后的第二章剧情摘要" } : c
        )),
      })),
    });
    await prisma.$transaction(async (tx) => {
      await tx.volumePlanVersion.update({
        where: { id: verCA },
        data: { status: "frozen" },
      });
      await tx.volumePlanVersion.create({
        data: { id: verCB, novelId: novelC, version: 2, status: "active", contentJson: JSON.stringify(workspaceCB) },
      });
      await persistActiveVolumeWorkspace(tx, novelC, workspaceCB, verCB);
    });

    releaseLlmC();
    const resC = await polishPromiseC;
    assert.equal(resC.polishedCount, 0);
    assert.deepEqual(resC.updatedOrders, []);
    assert.equal(resC.skippedOrders.length, 1);
    assert.equal(resC.skippedOrders[0].chapterOrder, 2);
    assert.equal(resC.skippedOrders[0].reason, "version_switched");

    const latestC = await volumeService.getVolumes(novelC, { hydrateCanonical: false });
    assert.equal(latestC.activeVersionId, verCB);
    assert.equal(latestC.volumes[0].chapters.find((c) => c.chapterOrder === 2).title, "灵田的危机");
    assert.equal(latestC.volumes[0].chapters.find((c) => c.chapterOrder === 2).summary, "新版B重构后的第二章剧情摘要");
    const chap2C = await prisma.chapter.findUniqueOrThrow({ where: { id: `chap-${novelC}-2` } });
    assert.equal(chap2C.title, "灵田的危机");

    // Interleaved Scenario D: Target chapter 2 summary is edited while batch polish for chapters 2 & 4 is in-flight.
    const novelD = "issue414-polish-summary-change";
    const { volumeId: volD } = await seedPolishNovel(novelD);

    let releaseLlmD;
    let enteredLlmD;
    const llmStartedD = new Promise((resolve) => { enteredLlmD = resolve; });
    const llmGateD = new Promise((resolve) => { releaseLlmD = resolve; });

    promptRunner.runStructuredPrompt = async () => {
      enteredLlmD();
      await llmGateD;
      return {
        output: {
          chapters: [
            { chapterOrder: 2, needsPolish: true, title: "基于旧摘要的二章标题不应落盘" },
            { chapterOrder: 4, needsPolish: true, title: "枯井夜鸣起暗潮" },
          ],
        },
      };
    };

    const polishPromiseD = volumeService.polishChapterTitles(novelD, volD, { chapterOrders: [2, 4] });
    await llmStartedD;

    const currentWorkspaceD = await volumeService.getVolumes(novelD, { hydrateCanonical: false });
    currentWorkspaceD.volumes[0].chapters.find((c) => c.chapterOrder === 2).summary = "作者刚改写的第二章全新剧情摘要";
    currentWorkspaceD.volumes[0].chapters.find((c) => c.chapterOrder === 3).summary = "作者同步更新的第三章摘要";
    await volumeService.updateVolumesWithOptions(novelD, currentWorkspaceD, {
      emitEvent: false,
      syncPayoffLedger: false,
      syncToChapterExecution: false,
    });

    releaseLlmD();
    const resD = await polishPromiseD;
    assert.equal(resD.polishedCount, 1);
    assert.deepEqual(resD.updatedOrders, [4]);
    assert.equal(resD.skippedOrders.length, 1);
    assert.equal(resD.skippedOrders[0].chapterOrder, 2);
    assert.equal(resD.skippedOrders[0].reason, "summary_modified_concurrently");

    const latestD = await volumeService.getVolumes(novelD, { hydrateCanonical: false });
    assert.equal(latestD.volumes[0].chapters.find((c) => c.chapterOrder === 2).title, "灵田的危机");
    assert.equal(latestD.volumes[0].chapters.find((c) => c.chapterOrder === 2).summary, "作者刚改写的第二章全新剧情摘要");
    assert.equal(latestD.volumes[0].chapters.find((c) => c.chapterOrder === 3).summary, "作者同步更新的第三章摘要");
    assert.equal(latestD.volumes[0].chapters.find((c) => c.chapterOrder === 4).title, "枯井夜鸣起暗潮");
    const chap2D = await prisma.chapter.findUniqueOrThrow({ where: { id: `chap-${novelD}-2` } });
    assert.equal(chap2D.title, "灵田的危机");
    const chap4D = await prisma.chapter.findUniqueOrThrow({ where: { id: `chap-${novelD}-4` } });
    assert.equal(chap4D.title, "枯井夜鸣起暗潮");

    // Interleaved Scenario E (null -> B): Current version A is frozen (activeVersionId = null), polish starts,
    // draft B (different volume title, same chapter 2 planId/title/summary) is activated while LLM is in-flight.
    const novelE = "issue414-polish-frozen-null-to-b";
    const { volumeId: volE, versionId: verEA } = await seedPolishNovel(novelE);
    const currentWorkspaceE = await volumeService.getVolumes(novelE, { hydrateCanonical: false });
    const verEB = `ver-${novelE}-b`;
    const workspaceEB = buildVolumeWorkspaceDocument({
      novelId: novelE,
      activeVersionId: verEB,
      source: "volume",
      volumes: currentWorkspaceE.volumes.map((v) => ({
        ...v,
        title: "第一卷 风雪夜新卷名",
      })),
    });
    await prisma.$transaction(async (tx) => {
      await tx.volumePlanVersion.create({
        data: { id: verEB, novelId: novelE, version: 2, status: "draft", contentJson: JSON.stringify(workspaceEB) },
      });
      await tx.volumePlanVersion.update({
        where: { id: verEA },
        data: { status: "frozen" },
      });
    });

    let releaseLlmE;
    let enteredLlmE;
    const llmStartedE = new Promise((resolve) => { enteredLlmE = resolve; });
    const llmGateE = new Promise((resolve) => { releaseLlmE = resolve; });

    promptRunner.runStructuredPrompt = async () => {
      enteredLlmE();
      await llmGateE;
      return {
        output: {
          chapters: [
            { chapterOrder: 2, needsPolish: true, title: "灵田雨夜惊雷" },
          ],
        },
      };
    };

    const polishPromiseE = volumeService.polishChapterTitles(novelE, volE, { chapterOrders: [2] });
    await llmStartedE;

    // Activate version B while polish (started with activeVersionId=null) is waiting for LLM:
    await prisma.$transaction(async (tx) => {
      await tx.volumePlanVersion.update({
        where: { id: verEB },
        data: { status: "active" },
      });
      await persistActiveVolumeWorkspace(tx, novelE, workspaceEB, verEB);
    });

    releaseLlmE();
    const resE = await polishPromiseE;
    assert.equal(resE.polishedCount, 0);
    assert.deepEqual(resE.updatedOrders, []);
    assert.equal(resE.skippedOrders.length, 1);
    assert.equal(resE.skippedOrders[0].chapterOrder, 2);
    assert.equal(resE.skippedOrders[0].reason, "version_switched");

    const latestE = await volumeService.getVolumes(novelE, { hydrateCanonical: false });
    assert.equal(latestE.activeVersionId, verEB);
    assert.equal(latestE.volumes[0].title, "第一卷 风雪夜新卷名");
    assert.equal(latestE.volumes[0].chapters.find((c) => c.chapterOrder === 2).title, "灵田的危机");
    const chap2E = await prisma.chapter.findUniqueOrThrow({ where: { id: `chap-${novelE}-2` } });
    assert.equal(chap2E.title, "灵田的危机");
  } finally {
    promptRunner.runStructuredPrompt = originalRun;
  }
});

test("P2-1: Book edit cross-stage roadmap allocates per-stage budget so all 6 stages remain intact in ZH and EN", () => {
  const sixStageRoadmap = {
    stageScopeMode: "expanding",
    bookBounds: "青云宗外门起步，横跨坊市、九州宗门联盟、海外仙岛与上古灵脉中枢的长篇演进格局。",
    openingScope: "青云宗外门灵田与山门执事堂",
    futurePossibilities: ["青云坊市", "外宗秘境", "九州仙盟", "上古灵脉中枢"],
    changeAxes: ["舞台层级", "宗门话语权", "真相揭晓"],
    stages: [
      { stageId: "s1", name: "外门藏拙", stageScope: "青云外门灵田", changeFocus: "借宗门账册与规矩反制外门执事压榨", triggerAndDecision: "子夜查账被迫反杀", costAndConsequence: "引来内门注意", exitEvidence: "拿到外门灵田管事腰牌" },
      { stageId: "s2", name: "坊市暗拍", stageScope: "山麓坊市", changeFocus: "灵谷秘密外泄后在多方商帮中站稳脚跟", triggerAndDecision: "公开竞拍高阶灵谷", costAndConsequence: "彻底暴露行踪", exitEvidence: "拿下坊市灵谷定价权" },
      { stageId: "s3", name: "内门试锋", stageScope: "青云内门主峰", changeFocus: "揭穿内门长老克扣地脉灵气的旧案", triggerAndDecision: "在宗门大比当众呈递账本", costAndConsequence: "与执法堂彻底决裂", exitEvidence: "宗主下令彻查内门旧账" },
      { stageId: "s4", name: "外宗围堵", stageScope: "三宗交界商路", changeFocus: "联手散修与小宗门打破大宗商路封锁", triggerAndDecision: "孤身赴约谈判互市契约", costAndConsequence: "牺牲半数灵田收成", exitEvidence: "签署三宗互市新约" },
      { stageId: "s5", name: "海外寻源", stageScope: "东海孤岛残阵", changeFocus: "查明灵田枯竭与上古残阵反噬的根因", triggerAndDecision: "冒险深入禁海残阵核验碑文", costAndConsequence: "失去护身法器且盟友重伤", exitEvidence: "带回残阵修复图谱" },
      { stageId: "s6", name: "终局定脉", stageScope: "九州灵脉中枢", changeFocus: "重定九州灵气分配规矩并拒绝飞升诱惑", triggerAndDecision: "在仙盟大会当场毁掉垄断契约", costAndConsequence: "放弃最高仙位回归凡尘灵田", exitEvidence: "九州灵脉重归平衡且主角守住初心" },
    ],
  };

  const ctx = extractBookEditCrossStageContext({
    storyMacroPlan: {
      constraintEngineJson: JSON.stringify({ engine: { roadmap: sixStageRoadmap } }),
      stateJson: JSON.stringify({ currentPhase: 5 }),
    },
  });
  // Verify the raw legacy summary indeed exceeds the old 720-char truncation point.
  assert.ok((ctx.macroRoadmapSummary?.length ?? 0) > 720);

  const zhBlock = formatBookEditCrossStageLines(ctx, false).join("\n");
  for (const stage of sixStageRoadmap.stages) {
    assert.match(zhBlock, new RegExp(stage.name), `ZH roadmap must preserve ${stage.name}`);
  }
  assert.match(zhBlock, /\[s1\]/);
  assert.match(zhBlock, /\[s6\]/);
  assert.match(zhBlock, /九州灵脉重归平衡且主角守住初心/, "stage 6 exit evidence must survive");
  assert.match(zhBlock, /在仙盟大会当场毁掉垄断契约/, "focused stage 6 decision must expand");

  const enBlock = formatBookEditCrossStageLines(ctx, true).join("\n");
  assert.match(enBlock, /\[s1\]/);
  assert.match(enBlock, /\[s6\]/);
  assert.match(enBlock, /终局定脉/);
  assert.match(enBlock, /九州灵脉重归平衡且主角守住初心/);

  // Even when currentPhase is Stage 1 (index 0), far-future Stage 6 still retains Decision and Cost in both ZH & EN.
  const ctxStage1 = extractBookEditCrossStageContext({
    storyMacroPlan: {
      constraintEngineJson: JSON.stringify({ engine: { roadmap: sixStageRoadmap } }),
      stateJson: JSON.stringify({ currentPhase: 0 }),
    },
  });
  const zhStage1Block = formatBookEditCrossStageLines(ctxStage1, false).join("\n");
  assert.match(zhStage1Block, /\[s6\]/);
  assert.match(zhStage1Block, /在仙盟大会当场毁掉垄断契约/, "stage 6 decision must survive even when currentPhase=0 (ZH)");
  assert.match(zhStage1Block, /放弃最高仙位回归凡尘灵田/, "stage 6 cost must survive even when currentPhase=0 (ZH)");
  const enStage1Block = formatBookEditCrossStageLines(ctxStage1, true).join("\n");
  assert.match(enStage1Block, /\[s6\]/);
  assert.match(enStage1Block, /Decision: 在仙盟大会当场毁掉垄断契约/, "stage 6 decision must survive even when currentPhase=0 (EN)");
  assert.match(enStage1Block, /Cost: 放弃最高仙位回归凡尘灵田/, "stage 6 cost must survive even when currentPhase=0 (EN)");
});

test("P2-2: Voice quote verification detects speaker replacement, deletes stale quotes, keeps unrelated paragraph edits, and re-attributes cleanly", async () => {
  const quote = "这把钥匙我不会交给任何人。";
  const originalProse = "程秩说：“这把钥匙我不会交给任何人。”\n\n窗外雨声渐大，巷口灯火晃动。";
  const speakerSwappedProse = "顾沉说：“这把钥匙我不会交给任何人。”\n\n窗外雨声渐大，巷口灯火晃动。";
  const quoteDeletedProse = "程秩沉默了很久，转身离开。\n\n窗外雨声渐大，巷口灯火晃动。";
  const unrelatedEditProse = "程秩说：“这把钥匙我不会交给任何人。”\n\n窗外暴雨倾盆，屋檐积水不断滴落。";

  const chengEvidence = mergeVerifiedVoiceEvidence(["程秩在密室表明底线"], [quote], originalProse);
  assert.equal(chengEvidence.length, 2);
  assert.match(chengEvidence[1], /\[v:[0-9a-f]{16}\]$/);
  assert.equal(stripAttributedVoiceQuoteVersionTag(chengEvidence[1]), `原句对白：「${quote}」`);

  // 1. Original prose unchanged -> 1 verified sample.
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(chengEvidence, originalProse), [quote]);
  // 2. Speaker replaced while quote unchanged -> 0 samples (fail-closed until AI re-attributes).
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(chengEvidence, speakerSwappedProse), []);
  // 3. Quote deleted -> 0 samples.
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(chengEvidence, quoteDeletedProse), []);
  // 4. Unrelated paragraph edited -> still 1 verified sample.
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(chengEvidence, unrelatedEditProse), [quote]);

  // End-to-end DB verification via CharacterDialogueService.loadVerifiedVoiceSamples:
  const novelId = "issue414-voice-staleness";
  const chengId = "char-cheng";
  const guId = "char-gu";
  const chapterId = "chap-voice-1";
  await prisma.novel.create({ data: { id: novelId, title: "渡口迷雾", directorVersion: "v2" } });
  await prisma.character.create({ data: { id: chengId, novelId, name: "程秩", role: "主角" } });
  await prisma.character.create({ data: { id: guId, novelId, name: "顾沉", role: "对手" } });
  await prisma.chapter.create({
    data: { id: chapterId, novelId, order: 1, title: "雨夜密钥", content: originalProse },
  });
  await prisma.characterMindSnapshot.create({
    data: {
      novelId,
      characterId: chengId,
      sourceChapterId: chapterId,
      sourceType: "artifact_delta",
      currentInterpretation: "守住钥匙",
      emotionalStance: "戒备",
      evidenceJson: JSON.stringify(chengEvidence),
      confidence: 0.9,
      isCurrent: true,
    },
  });

  const dialogueService = new CharacterDialogueService();
  // Before edit: Cheng gets 1 verified sample.
  let chengSamples = await dialogueService.loadVerifiedVoiceSamples(novelId, chengId, "程秩");
  assert.equal(chengSamples.length, 1);

  // Swap speaker in prose ("程秩说" -> "顾沉说"): Cheng immediately gets 0 samples.
  await prisma.chapter.update({
    where: { id: chapterId },
    data: { content: speakerSwappedProse, humanEditedAt: new Date() },
  });
  chengSamples = await dialogueService.loadVerifiedVoiceSamples(novelId, chengId, "程秩");
  assert.equal(chengSamples.length, 0);

  // After structured AI re-attribution assigns the quote to Gu: Gu gets 1 sample, Cheng stays 0.
  const guEvidence = mergeVerifiedVoiceEvidence(["顾沉宣示占有钥匙"], [quote], speakerSwappedProse);
  await prisma.characterMindSnapshot.create({
    data: {
      novelId,
      characterId: guId,
      sourceChapterId: chapterId,
      sourceType: "artifact_delta",
      currentInterpretation: "掌控钥匙",
      emotionalStance: "强势",
      evidenceJson: JSON.stringify(guEvidence),
      confidence: 0.92,
      isCurrent: true,
    },
  });
  const guSamples = await dialogueService.loadVerifiedVoiceSamples(novelId, guId, "顾沉");
  chengSamples = await dialogueService.loadVerifiedVoiceSamples(novelId, chengId, "程秩");
  assert.equal(guSamples.length, 1);
  assert.equal(guSamples[0].quote, quote);
  assert.equal(chengSamples.length, 0);

  // Legacy unversioned snapshot fails closed when sourceChapter.humanEditedAt > snapshot.updatedAt.
  const legacyEvidence = [encodeAttributedVoiceQuote(quote)];
  assert.deepEqual(
    extractAttributedVoiceQuotesFromEvidence(legacyEvidence, speakerSwappedProse, { rejectUnversioned: true }),
    [],
  );

  // Cross-paragraph speaker attribution ("程秩说：\n\n“……”") with AI attributionExcerpt:
  // anchors only the cited preceding speaker paragraph, so swapping speaker invalidates while editing unrelated paragraphs keeps it valid.
  const crossParaOriginal = "巷口灯火昏暗。\n\n程秩说：\n\n“这把钥匙我不会交给任何人。”\n\n窗外雨声渐大，巷口灯火晃动。";
  const crossParaSpeakerSwapped = "巷口灯火昏暗。\n\n顾沉说：\n\n“这把钥匙我不会交给任何人。”\n\n窗外雨声渐大，巷口灯火晃动。";
  const crossParaUnrelatedEdit = "巷口风雪渐紧。\n\n程秩说：\n\n“这把钥匙我不会交给任何人。”\n\n窗外暴雨倾盆，屋檐积水不断滴落。";
  const crossParaEvidence = mergeVerifiedVoiceEvidence(
    [],
    [{ quote, attributionExcerpt: "程秩说：" }],
    crossParaOriginal,
  );
  assert.equal(crossParaEvidence.length, 1);
  assert.match(crossParaEvidence[0], /\[v:[0-9a-f]{16}-p[0-9a-f]{16}\]$/);
  assert.equal(stripAttributedVoiceQuoteVersionTag(crossParaEvidence[0]), `原句对白：「${quote}」`);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(crossParaEvidence, crossParaOriginal), [quote]);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(crossParaEvidence, crossParaSpeakerSwapped), []);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(crossParaEvidence, crossParaUnrelatedEdit), [quote]);

  // Post-quote next-paragraph speaker attribution ("“……”\n\n程秩说。"):
  // works BOTH with AI attributionExcerpt (precise next-paragraph anchor, unaffected by preceding weather edit)
  // and plain string fallback (conservatively invalidates on next-paragraph speaker swap).
  const postQuote = "钥匙在我手里，天亮前你把账算清。";
  const nextSpeakerOriginal = "窗外下着冷雨。\n\n“钥匙在我手里，天亮前你把账算清。”\n\n程秩说。\n\n楼下传来脚步声。";
  const nextSpeakerSwapped = "窗外下着冷雨。\n\n“钥匙在我手里，天亮前你把账算清。”\n\n顾沉说。\n\n楼下传来脚步声。";
  const nextSpeakerWeatherEdited = "窗外大雪纷飞。\n\n“钥匙在我手里，天亮前你把账算清。”\n\n程秩说。\n\n楼下静得听不见声响。";
  const nextSpeakerAiEvidence = mergeVerifiedVoiceEvidence(
    [],
    [{ quote: postQuote, attributionExcerpt: "程秩说。" }],
    nextSpeakerOriginal,
  );
  assert.equal(nextSpeakerAiEvidence.length, 1);
  assert.match(nextSpeakerAiEvidence[0], /\[v:[0-9a-f]{16}-n[0-9a-f]{16}\]$/);
  assert.equal(stripAttributedVoiceQuoteVersionTag(nextSpeakerAiEvidence[0]), `原句对白：「${postQuote}」`);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(nextSpeakerAiEvidence, nextSpeakerOriginal), [postQuote]);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(nextSpeakerAiEvidence, nextSpeakerSwapped), []);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(nextSpeakerAiEvidence, nextSpeakerWeatherEdited), [postQuote]);

  const nextSpeakerFallbackEvidence = mergeVerifiedVoiceEvidence([], [postQuote], nextSpeakerOriginal);
  assert.equal(nextSpeakerFallbackEvidence.length, 1);
  assert.match(nextSpeakerFallbackEvidence[0], /\[v:[0-9a-f]{16}-b[0-9a-f]{16}-[0-9a-f]{16}\]$/);
  assert.equal(stripAttributedVoiceQuoteVersionTag(nextSpeakerFallbackEvidence[0]), `原句对白：「${postQuote}」`);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(nextSpeakerFallbackEvidence, nextSpeakerSwapped), []);

  // Same-paragraph post-quote speaker ("“……”程秩说。"): editing preceding weather paragraph must NOT invalidate valid sample.
  const inlinePostOriginal = "窗外下着冷雨。\n\n“钥匙在我手里，天亮前你把账算清。”程秩说。\n\n楼下传来脚步声。";
  const inlinePostWeatherEdited = "窗外狂风大作。\n\n“钥匙在我手里，天亮前你把账算清。”程秩说。\n\n楼下传来脚步声。";
  const inlinePostSpeakerSwapped = "窗外下着冷雨。\n\n“钥匙在我手里，天亮前你把账算清。”顾沉说。\n\n楼下传来脚步声。";
  const inlinePostEvidence = mergeVerifiedVoiceEvidence([], [postQuote], inlinePostOriginal);
  assert.equal(inlinePostEvidence.length, 1);
  assert.match(inlinePostEvidence[0], /\[v:[0-9a-f]{16}\]$/);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(inlinePostEvidence, inlinePostWeatherEdited), [postQuote]);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(inlinePostEvidence, inlinePostSpeakerSwapped), []);

  // Hallucinated attributionExcerpt not found adjacent to quote fails closed.
  const hallucinatedEvidence = mergeVerifiedVoiceEvidence(
    [],
    [{ quote: postQuote, attributionExcerpt: "不存在的旁白归属" }],
    nextSpeakerOriginal,
  );
  assert.deepEqual(hallucinatedEvidence, []);

  // Schema accepts both legacy string and structured { quote, attributionExcerpt } entries.
  const parsedDelta = characterMindDeltaSchema.parse({
    characterName: "程秩",
    currentInterpretation: "掌握主动权",
    evidence: ["程秩握住钥匙"],
    spokenQuotes: [
      quote,
      { quote: postQuote, attributionExcerpt: "程秩说。" },
    ],
    confidence: 0.9,
  });
  assert.equal(parsedDelta.spokenQuotes.length, 2);

  // Non-verification / downstream mind evidence readers (CharacterConversationService, CharacterInfluenceService, CharacterMindService)
  // must BOTH strip internal [v:...] tags AND filter out invalidated quotes after speaker replacement, while preserving ordinary evidence.
  const conversationService = new CharacterConversationService();
  const guConvContext = await conversationService.getContext({
    kind: "novel_character",
    id: guId,
    scopeKind: "novel",
    scopeId: novelId,
  });
  assert.ok(guConvContext.projection.evidence.length > 0);
  for (const item of guConvContext.projection.evidence) {
    assert.doesNotMatch(item.detail, /\[v:[0-9a-fpnb-]+]/, "conversation evidence must strip internal [v:...] fingerprint");
  }
  assert.ok(guConvContext.projection.evidence.some((item) => item.detail.includes(quote)), "Gu's valid quote must stay in conversation evidence");

  const chengConvContext = await conversationService.getContext({
    kind: "novel_character",
    id: chengId,
    scopeKind: "novel",
    scopeId: novelId,
  });
  assert.ok(chengConvContext.projection.evidence.some((item) => item.detail.includes("程秩在密室表明底线")), "ordinary mind evidence must stay");
  assert.ok(chengConvContext.projection.evidence.every((item) => !item.detail.includes(quote)), "stale speaker-swapped quote must be filtered from conversation evidence");

  const mindService = new CharacterMindService();
  const chengMind = await mindService.getCurrentMindState(novelId, chengId);
  assert.ok(chengMind?.evidence.includes("程秩在密室表明底线"));
  assert.ok(chengMind?.evidence.every((item) => !item.includes(quote)), "stale speaker-swapped quote must be filtered from CharacterMindService");

  const influenceService = new CharacterInfluenceService();
  const chengInfluenceCtx = await influenceService.loadPromptContext(novelId, chengId);
  assert.match(chengInfluenceCtx.mind, /程秩在密室表明底线/);
  assert.doesNotMatch(chengInfluenceCtx.mind, new RegExp(quote), "stale speaker-swapped quote must not enter CharacterInfluenceService prompt context");

  // Duplicate quote spoken by two characters in the same chapter:
  // plain string spokenQuotes without attributionExcerpt must fail closed instead of binding to the first speaker's paragraph;
  // providing attributionExcerpt uniquely binds to the exact speaker and invalidates when that speaker changes.
  const sharedQuote = "我会回来的。";
  const duplicateQuoteProse = "顾沉说：“我会回来的。”\n\n窗外起风了。\n\n程秩说：“我会回来的。”";
  const duplicateQuoteSecondSwapped = "顾沉说：“我会回来的。”\n\n窗外起风了。\n\n林陌说：“我会回来的。”";
  assert.deepEqual(
    mergeVerifiedVoiceEvidence([], [sharedQuote], duplicateQuoteProse),
    [],
    "ambiguous duplicate quote without attributionExcerpt must fail closed",
  );
  const chengUniqueDupEvidence = mergeVerifiedVoiceEvidence(
    [],
    [{ quote: sharedQuote, attributionExcerpt: "程秩说" }],
    duplicateQuoteProse,
  );
  assert.equal(chengUniqueDupEvidence.length, 1);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(chengUniqueDupEvidence, duplicateQuoteProse), [sharedQuote]);
  assert.deepEqual(extractAttributedVoiceQuotesFromEvidence(chengUniqueDupEvidence, duplicateQuoteSecondSwapped), []);

  // Missing sourceChapter (sourceChapterId = null, e.g. chapter deleted): voice samples AND all mind evidence readers
  // must filter out attributed voice quotes while preserving ordinary mind evidence.
  const orphanNovelId = "issue414-voice-orphan-snapshot";
  const orphanCharId = "char-orphan";
  await prisma.novel.create({ data: { id: orphanNovelId, title: "缺失来源章测试", directorVersion: "v2" } });
  await prisma.character.create({ data: { id: orphanCharId, novelId: orphanNovelId, name: "林陌", role: "配角" } });
  await prisma.characterMindSnapshot.create({
    data: {
      novelId: orphanNovelId,
      characterId: orphanCharId,
      sourceChapterId: null,
      sourceType: "artifact_delta",
      currentInterpretation: "暂时按兵不动",
      emotionalStance: "谨慎",
      evidenceJson: JSON.stringify(["林陌在城门处暂缓行动", ...chengEvidence.slice(1)]),
      confidence: 0.85,
      isCurrent: true,
    },
  });
  assert.deepEqual(await dialogueService.loadVerifiedVoiceSamples(orphanNovelId, orphanCharId, "林陌"), []);
  const orphanConv = await conversationService.getContext({
    kind: "novel_character",
    id: orphanCharId,
    scopeKind: "novel",
    scopeId: orphanNovelId,
  });
  assert.ok(orphanConv.projection.evidence.some((item) => item.detail.includes("林陌在城门处暂缓行动")));
  assert.ok(orphanConv.projection.evidence.every((item) => !item.detail.includes(quote)));
  const orphanMind = await mindService.getCurrentMindState(orphanNovelId, orphanCharId);
  assert.deepEqual(orphanMind?.evidence, ["林陌在城门处暂缓行动"]);
  const orphanInfluence = await influenceService.loadPromptContext(orphanNovelId, orphanCharId);
  assert.match(orphanInfluence.mind, /林陌在城门处暂缓行动/);
  assert.doesNotMatch(orphanInfluence.mind, new RegExp(quote));
});
