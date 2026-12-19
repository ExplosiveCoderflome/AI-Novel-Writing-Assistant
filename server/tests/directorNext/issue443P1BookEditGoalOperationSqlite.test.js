const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "issue443-p1-book-edit-goal-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  AI_NOVEL_RUNTIME: "desktop",
  AI_NOVEL_APP_DATA_DIR: tmpDir,
  DATABASE_URL: `file:${path.join(tmpDir, "p1-goal-edit.db").replaceAll("\\", "/")}`,
});

const { prisma } = require("../../dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("../../dist/db/runtimeMigrations");
const { parseBookGoalJson, serializeBookGoal } = require("@ai-novel/shared/types/director/bookGoal");
const { normalizeVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { persistActiveVolumeWorkspace } = require("../../dist/services/novel/volume/volumeWorkspacePersistence");
const { extractBookRoadmapFromConstraintEngineJson } = require("../../dist/services/novel/storyMacro/storyMacroPlanSchema");
const { serializeConstraintPayload } = require("../../dist/services/novel/storyMacro/storyMacroPlanPersistence");
const { StoryMacroPlanService } = require("../../dist/services/novel/storyMacro/StoryMacroPlanService");
const { bookEditScopeKey } = require("../../dist/app/director/bookEditAgent/service");
const { loadBookEditSnapshot, resolveRawOutputToBookEditPlan } = require("../../dist/app/director/bookEditAgent/snapshot");
const { executeBookEditOperations } = require("../../dist/app/director/bookEditAgent/applyPlan");
const {
  BOOK_GOAL_REVISION_ARTIFACT_TYPE,
  BOOK_ROADMAP_REVISION_ARTIFACT_TYPE,
} = require("../../dist/app/director/bookEditAgent/executors/bookGoalExecutor");

const INITIAL_GOAL = {
  schemaVersion: 1,
  authorStatement: "原本打算一路飞升诸天万界。",
  authorStatementSource: "author_locked",
  scaleLabel: "诸天级",
  scaleWarning: null,
  items: [
    { key: "protagonist_end_state", value: "飞升上界成为诸天丹帝", source: "author_locked" },
    { key: "final_conflict", value: "跨界清算上界丹盟", source: "ai_suggested", reason: "对应飞升线" },
    { key: "world_reach", value: "跨越宗门、大陆与诸天", source: "author_locked" },
    { key: "core_relationship_end", value: "与苏清瑶携手同行", source: "author_locked" },
    { key: "must_deliver", value: "丹道革新与宗门清算", source: "author_locked" },
    { key: "avoid", value: "不要无脑后宫", source: "author_locked" },
    { key: "final_emotion", value: "留白余韵", source: "open" },
  ],
  updatedAt: "2026-12-19T00:00:00.000Z",
};

const INITIAL_ROADMAP = {
  stageScopeMode: "expanding",
  bookBounds: "从宗门杂役院起步，走向大陆与诸天万界。",
  openingScope: "宗门外门废丹房。",
  futurePossibilities: ["大陆丹域", "诸天上界"],
  changeAxes: ["丹道实力", "势力博弈"],
  stages: [
    {
      stageId: "stage-1",
      name: "宗门求生",
      stageScope: "宗门外门",
      changeFocus: "废丹逆袭自救",
      triggerAndDecision: "废丹反噬逼迫反击",
      costAndConsequence: "得罪外门执事",
      exitEvidence: "站稳宗门炼丹席位",
    },
    {
      stageId: "stage-2",
      name: "大陆丹会",
      stageScope: "中州丹域",
      changeFocus: "扬名大陆",
      triggerAndDecision: "受邀参加丹道大比",
      costAndConsequence: "卷入丹盟高层争斗",
      exitEvidence: "夺得丹道大比魁首",
    },
    {
      stageId: "stage-3",
      name: "飞升诸天",
      stageScope: "诸天上界",
      changeFocus: "跨界争霸",
      triggerAndDecision: "打破界壁飞升",
      costAndConsequence: "与下界旧友分离",
      exitEvidence: "登顶诸天丹帝",
    },
  ],
};

before(async () => {
  await ensureRuntimeDatabaseReady();
});

after(async () => {
  await prisma.$disconnect();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function seedExistingNovel(novelId, options = {}) {
  const { withGoal = true } = options;
  await prisma.novel.create({
    data: {
      id: novelId,
      title: `已有小说调整终局测试-${novelId}`,
      description: "废丹里爬出个丹圣，已写完第 1 章，现准备调整终局方向。",
      directorVersion: "v2",
      writingLanguage: "zh-CN",
      estimatedChapterCount: 120,
      defaultChapterLength: 2800,
      bookGoalJson: withGoal ? serializeBookGoal(INITIAL_GOAL) : null,
    },
  });

  await prisma.storyMacroPlan.create({
    data: {
      novelId,
      storyInput: "丹道逆袭",
      decompositionJson: JSON.stringify({
        selling_point: "废丹逆袭",
        core_conflict: "旧丹道体系与新丹道革新之争",
        main_hook: "丹圣残魂秘密",
        progression_loop: "炼丹破局",
        growth_path: "外门杂役到丹道宗师",
        major_payoffs: ["丹会夺魁"],
        ending_flavor: "克制收束、余味悠长",
      }),
      constraintEngineJson: JSON.stringify({
        mechanics: {
          mode: "ranked",
          domain: "丹道品阶",
          ruleSummary: "一至九品丹师体系，炼丹必有药材与炸炉代价。",
        },
        constraints: ["炼丹必有代价"],
        roadmap: INITIAL_ROADMAP,
      }),
      stateJson: JSON.stringify({ currentPhase: 0, progress: 10, protagonistState: "外门丹徒" }),
    },
  });

  await prisma.bookContract.create({
    data: {
      novelId,
      readingPromise: "一路飞升诸天万界的丹道爽文。",
      protagonistFantasy: "以废丹逆天成帝",
      coreSellingPoint: "废丹重炼",
      chapter3Payoff: "反杀执事",
      chapter10Payoff: "外门大比夺魁",
      chapter30Payoff: "震动宗门",
      escalationLadder: "宗门 -> 大陆 -> 诸天上界",
      relationshipMainline: "与苏清瑶相守相助",
      absoluteRedLinesJson: JSON.stringify(["炼丹必有材料与失败风险"]),
    },
  });

  const ch1 = await prisma.chapter.create({
    data: {
      id: `${novelId}-ch1`,
      novelId,
      order: 1,
      title: "第一章 废丹炉灰",
      content: "夜雨敲打废丹房的破窗，林尘将残渣重新投入黑铁炉中，一缕青烟悄然升起。",
    },
  });

  const doc = normalizeVolumeWorkspaceDocument(novelId, {
    volumes: [
      {
        id: `${novelId}-vol1`,
        novelId,
        sortOrder: 1,
        title: "第一卷 宗门求生",
        summary: "在废丹房里艰难立身。",
        mainPromise: "废丹翻盘",
        escalationMode: "宗门内斗",
        protagonistChange: "从隐忍走向反击",
        climax: "外门大比掀翻执事阴谋",
        nextVolumeHook: "走出山门赴中州丹会",
        status: "active",
        openPayoffs: [],
        chapters: [
          {
            id: `${novelId}-plan1`,
            volumeId: `${novelId}-vol1`,
            chapterId: ch1.id,
            chapterOrder: 1,
            title: "第一章 废丹炉灰",
            summary: "主角在废丹房觉醒残魂记忆。",
            purpose: "立钩子",
            taskSheet: "完成初次炼丹自救",
            mustAvoid: "不要直接暴露残魂",
            payoffRefs: [],
          },
        ],
      },
      {
        id: `${novelId}-vol2`,
        novelId,
        sortOrder: 2,
        title: "第二卷 飞升诸天",
        summary: "强行飞升上界继续打怪。",
        mainPromise: "跨界碾压",
        escalationMode: "诸天争霸",
        protagonistChange: "称霸上界",
        climax: "击碎界壁飞升诸天",
        nextVolumeHook: "新世界开启",
        status: "active",
        openPayoffs: [],
        chapters: [
          {
            id: `${novelId}-plan2`,
            volumeId: `${novelId}-vol2`,
            chapterOrder: 2,
            title: "第二章 远赴中州",
            summary: "主角离开宗门前往中州丹域。",
            purpose: "推进新舞台",
            taskSheet: "启程并结识新盟友",
            mustAvoid: "避免原地拖沓",
            payoffRefs: [],
          },
        ],
      },
    ],
  });

  const version = await prisma.volumePlanVersion.create({
    data: {
      id: `${novelId}-ver1`,
      novelId,
      version: 1,
      status: "active",
      contentJson: JSON.stringify(doc),
    },
  });
  const syncedDoc = { ...doc, activeVersionId: version.id };
  await prisma.volumePlanVersion.update({
    where: { id: version.id },
    data: { contentJson: JSON.stringify(syncedDoc) },
  });
  await prisma.$transaction((tx) => persistActiveVolumeWorkspace(tx, novelId, syncedDoc, version.id));

  return { ch1Id: ch1.id, vol2Id: `${novelId}-vol2`, versionId: version.id };
}

test("BookEditAgent book_goal + book_roadmap resolves dependencies, applies atomically, archives previous versions, and protects written prose", async () => {
  const novelId = "novel-edit-goal-1";
  const { ch1Id, vol2Id, versionId } = await seedExistingNovel(novelId, { withGoal: true });
  const snapshot = await loadBookEditSnapshot(novelId, prisma);

  const rawOutput = {
    replyText: "已为你把终局收束到大陆丹道巅峰，保留第 1 章已写正文与前期宗门阶段，并联动调整后续路线、书级约定与第二卷高潮。",
    planSummary: "调整全书终局为大陆丹道巅峰并同步收束后续路线与未写分卷",
    preservedSummary: [
      { scope: "核心关系与前期阶段", items: ["保留与苏清瑶的关系主线与第一阶段宗门求生"] },
    ],
    operations: [
      {
        targetType: "book_goal",
        field: "authorStatement",
        after: "不要飞升诸天，改写为在大陆丹道大比揭开丹圣来历并重塑大陆丹道秩序后收束。",
        reason: "按你的新想法将终局格局从诸天收束到大陆级。",
        clientOpKey: "goal_stmt",
        scopeClass: "author_explicit",
        recommendedAction: "apply",
      },
      {
        targetType: "book_goal",
        field: "protagonist_end_state",
        after: "成为开创大陆新丹道秩序的一代丹圣",
        source: "author_locked",
        reason: "锁定新的主角终局状态。",
        clientOpKey: "goal_end",
        scopeClass: "author_explicit",
        recommendedAction: "apply",
      },
      {
        // Exact no-op should be filtered out cleanly.
        targetType: "book_goal",
        field: "avoid",
        after: "不要无脑后宫",
        source: "author_locked",
        reason: "保持原有底线",
      },
      {
        targetType: "book_roadmap",
        bookBounds: "从宗门外门起步，最终在大陆丹道大比完成丹道革新并收束全书，不飞升诸天。",
        stages: [
          INITIAL_ROADMAP.stages[0],
          {
            stageId: "stage-2",
            name: "中州丹会与终局革新",
            stageScope: "中州丹域与大陆丹盟总坛",
            changeFocus: "提前收束并正面重塑大陆丹道秩序",
            triggerAndDecision: "在丹道大比揭露丹盟垄断真相",
            costAndConsequence: "与旧丹盟彻底决裂并付出残魂燃尽代价",
            exitEvidence: "确立新丹道体系，丹圣传承尘埃落定",
          },
        ],
        reason: "提前收束第 3 阶段诸天线，保留第 1 阶段宗门求生并把第 2 阶段对齐新终局。",
        clientOpKey: "roadmap_update",
        dependsOn: ["goal_stmt", "goal_end"],
        scopeClass: "book_boundary",
        recommendedAction: "apply",
      },
      {
        targetType: "book_contract",
        field: "escalationLadder",
        after: "宗门外门 -> 中州丹域 -> 大陆丹道巅峰（不飞升诸天）",
        reason: "升级阶梯同步对齐大陆级终局。",
        dependsOn: ["goal_stmt"],
        scopeClass: "book_boundary",
        recommendedAction: "apply",
      },
      {
        targetType: "volume",
        volumeId: vol2Id,
        field: "climax",
        after: "大陆丹道大比终极对决，揭开丹圣残魂来历并重塑丹道秩序",
        reason: "第二卷改为承接新终局，不再写跨界飞升。",
        dependsOn: ["roadmap_update"],
        scopeClass: "ai_provisional",
        recommendedAction: "apply",
      },
    ],
    writtenChapterImpacts: [
      { chapterId: ch1Id, reason: "第 1 章已写正文默认保留，仅需确认开篇未提及上界飞升伏笔。" },
    ],
    suggestedActions: [],
  };

  const plan = resolveRawOutputToBookEditPlan(rawOutput, snapshot, "turn-goal-1", []);
  assert.ok(plan);
  // 5 effective operations (the no-op avoid entry was dropped).
  assert.equal(plan.operations.length, 5);
  assert.deepEqual(
    plan.operations.map((op) => op.targetType),
    ["book_goal", "book_goal", "book_roadmap", "book_contract", "volume"],
  );
  const roadmapOp = plan.operations[2];
  assert.equal(roadmapOp.targetType, "book_roadmap");
  assert.ok(roadmapOp.beforeFingerprint);
  assert.deepEqual(roadmapOp.dependsOn, [plan.operations[0].id, plan.operations[1].id]);
  // Preserved summary must protect written prose and NOT falsely say ending direction was unmodified.
  assert.ok(plan.preservedSummary?.some((entry) => entry.scope.includes("已写正文")));
  assert.ok(!plan.preservedSummary?.some((entry) => entry.basis?.includes("未触动终局方向")));

  const scopeKey = bookEditScopeKey(novelId);
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-goal-1",
      scopeKey,
      contextVersion: "v1",
      requestText: "把终局改到大陆丹道巅峰，不要飞升诸天",
      replyText: rawOutput.replyText,
      status: "completed",
      resultPayloadJson: JSON.stringify(plan),
    },
  });

  const applyResult = await executeBookEditOperations({
    novelId,
    turnId: "turn-goal-1",
    scopeKey,
    operationIds: plan.operations.map((op) => op.id),
  });
  assert.equal(applyResult.appliedIds.length, 5);
  assert.equal(applyResult.plan.status, "applied");

  // 1. BookGoal updated + untouched locked item preserved + old BookGoal archived
  const updatedNovel = await prisma.novel.findUniqueOrThrow({ where: { id: novelId } });
  const savedGoal = parseBookGoalJson(updatedNovel.bookGoalJson);
  assert.ok(savedGoal);
  assert.match(savedGoal.authorStatement, /不要飞升诸天/);
  assert.equal(savedGoal.items.find((item) => item.key === "protagonist_end_state")?.value, "成为开创大陆新丹道秩序的一代丹圣");
  assert.equal(savedGoal.items.find((item) => item.key === "protagonist_end_state")?.source, "author_locked");
  assert.equal(savedGoal.items.find((item) => item.key === "core_relationship_end")?.value, "与苏清瑶携手同行");

  const goalArchives = await prisma.directorNextArtifact.findMany({
    where: { novelId, type: BOOK_GOAL_REVISION_ARTIFACT_TYPE },
  });
  assert.equal(goalArchives.length, 1);
  assert.match(goalArchives[0].contentRef, /飞升上界成为诸天丹帝/);

  // 2. StoryMacroPlan roadmap updated while preserving mechanics/constraints + old roadmap archived
  const macroRow = await prisma.storyMacroPlan.findUniqueOrThrow({ where: { novelId } });
  const parsedEngine = JSON.parse(macroRow.constraintEngineJson);
  assert.equal(parsedEngine.mechanics.domain, "丹道品阶");
  assert.deepEqual(parsedEngine.constraints, ["炼丹必有代价"]);
  const updatedRoadmap = extractBookRoadmapFromConstraintEngineJson(macroRow.constraintEngineJson);
  assert.ok(updatedRoadmap);
  assert.equal(updatedRoadmap.stages.length, 2);
  assert.equal(updatedRoadmap.stages[1].name, "中州丹会与终局革新");

  const roadmapArchives = await prisma.directorNextArtifact.findMany({
    where: { novelId, type: BOOK_ROADMAP_REVISION_ARTIFACT_TYPE },
  });
  assert.equal(roadmapArchives.length, 1);
  assert.match(roadmapArchives[0].contentRef, /飞升诸天/);

  // 3. BookContract updated
  const contract = await prisma.bookContract.findUniqueOrThrow({ where: { novelId } });
  assert.equal(contract.escalationLadder, "宗门外门 -> 中州丹域 -> 大陆丹道巅峰（不飞升诸天）");

  // 4. Unwritten Volume 2 updated + old VolumePlanVersion frozen backup created for review
  const activeVersion = await prisma.volumePlanVersion.findUniqueOrThrow({ where: { id: versionId } });
  assert.equal(activeVersion.status, "active");
  assert.match(activeVersion.contentJson, /大陆丹道大比终极对决/);

  const frozenVersions = await prisma.volumePlanVersion.findMany({
    where: { novelId, status: "frozen" },
  });
  assert.equal(frozenVersions.length, 1);
  assert.match(frozenVersions[0].contentJson, /击碎界壁飞升诸天/);

  // 5. Written Chapter 1 prose stays 100% untouched
  const ch1After = await prisma.chapter.findUniqueOrThrow({ where: { id: ch1Id } });
  assert.equal(ch1After.content, "夜雨敲打废丹房的破窗，林尘将残渣重新投入黑铁炉中，一缕青烟悄然升起。");
});

test("BookEditAgent book_goal works on legacy novels without bookGoalJson and enforces 409 optimistic guards on concurrent edits", async () => {
  const novelId = "novel-edit-goal-legacy";
  await seedExistingNovel(novelId, { withGoal: false });
  const snapshot = await loadBookEditSnapshot(novelId, prisma);
  assert.equal(snapshot.crossStageContext?.bookGoal ?? null, null);

  const rawOutput = {
    replyText: "已为这本老书补设全书目标并同步收束发展路线。",
    planSummary: "首次设置全书目标与路线",
    preservedSummary: [],
    operations: [
      {
        targetType: "book_goal",
        field: "protagonist_end_state",
        after: "守住宗门丹脉并成为掌门大长老",
        source: "author_locked",
        reason: "为老书补设终局目标",
      },
      {
        targetType: "book_roadmap",
        bookBounds: "全程围绕宗门丹脉展开。",
        reason: "收束全书边界",
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  };

  const plan = resolveRawOutputToBookEditPlan(rawOutput, snapshot, "turn-legacy-1", []);
  assert.ok(plan);
  assert.equal(plan.operations.length, 2);
  assert.equal(plan.operations[0].before, "");

  const scopeKey = bookEditScopeKey(novelId);
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-legacy-1",
      scopeKey,
      contextVersion: "v1",
      requestText: "补设全书目标",
      replyText: rawOutput.replyText,
      status: "completed",
      resultPayloadJson: JSON.stringify(plan),
    },
  });

  // Simulate concurrent edit to StoryMacroPlan before applying roadmap op -> must reject 409!
  const macroBefore = await prisma.storyMacroPlan.findUniqueOrThrow({ where: { novelId } });
  const engineBefore = JSON.parse(macroBefore.constraintEngineJson);
  engineBefore.roadmap.bookBounds = "作者刚刚在别处修改的新边界";
  await prisma.storyMacroPlan.update({
    where: { novelId },
    data: { constraintEngineJson: JSON.stringify(engineBefore) },
  });

  await assert.rejects(
    executeBookEditOperations({
      novelId,
      turnId: "turn-legacy-1",
      scopeKey,
      operationIds: [plan.operations[1].id],
    }),
    (err) => err?.statusCode === 409,
  );

  // Applying the book_goal op alone still succeeds cleanly on legacy null bookGoalJson.
  const goalOnly = await executeBookEditOperations({
    novelId,
    turnId: "turn-legacy-1",
    scopeKey,
    operationIds: [plan.operations[0].id],
  });
  assert.equal(goalOnly.appliedIds.length, 1);
  const novelAfter = await prisma.novel.findUniqueOrThrow({ where: { id: novelId } });
  const goalAfter = parseBookGoalJson(novelAfter.bookGoalJson);
  assert.equal(goalAfter?.items.find((item) => item.key === "protagonist_end_state")?.value, "守住宗门丹脉并成为掌门大长老");

  // Re-applying a stale goal op against the now-modified bookGoalJson must reject 409!
  const stalePlan = {
    ...plan,
    planId: "turn-legacy-stale",
    appliedOperationIds: [],
    status: "proposed",
  };
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-legacy-stale",
      scopeKey,
      contextVersion: "v1",
      requestText: "过期方案",
      replyText: "过期",
      status: "completed",
      resultPayloadJson: JSON.stringify(stalePlan),
    },
  });
  await assert.rejects(
    executeBookEditOperations({
      novelId,
      turnId: "turn-legacy-stale",
      scopeKey,
      operationIds: [stalePlan.operations[0].id],
    }),
    (err) => err?.statusCode === 409,
  );
});

test("PR #459 P1 fix: book_roadmap writes into production { constraints, engine: { roadmap } } shape and fixed_stage preservedSummary respects roadmap/goal boundary edits", async () => {
  const novelId = "novel-edit-goal-prod-shape";
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "生产形状路线更新测试",
      description: "验证 constraintEngineJson 生产格式 { constraints, engine: { roadmap } } 写入与读取一致。",
      directorVersion: "v2",
      writingLanguage: "zh-CN",
      estimatedChapterCount: 100,
      defaultChapterLength: 2800,
      bookGoalJson: serializeBookGoal(INITIAL_GOAL),
    },
  });

  const fixedRoadmap = {
    ...INITIAL_ROADMAP,
    stageScopeMode: "fixed_stage",
    bookBounds: "全程固定在宗门废丹房内。",
  };
  const prodEngine = {
    premise: "废丹逆袭",
    protagonist_core: "外门杂役",
    conflict_engine: "宗门博弈",
    conflict_layers: { external: "执事压迫", internal: "守心", relational: "同门猜忌" },
    mystery_box: "残魂来历",
    emotional_line: "隐忍破局",
    setpiece_seeds: ["丹房试炉"],
    tone_reference: "克制",
    selling_point: "废丹翻盘",
    core_conflict: "旧规与新法",
    main_hook: "残魂秘密",
    progression_loop: "炼丹破局",
    growth_path: "丹徒到丹师",
    major_payoffs: ["公审翻盘"],
    ending_flavor: "克制余味",
    phase_model: [],
    mechanics: {
      mode: "ranked",
      domain: "丹道品阶",
      ruleSummary: "一至九品丹师体系，炼丹必有药材与炸炉代价。",
    },
    roadmap: fixedRoadmap,
  };

  await prisma.storyMacroPlan.create({
    data: {
      novelId,
      storyInput: "丹道逆袭",
      decompositionJson: JSON.stringify({
        selling_point: "废丹翻盘",
        core_conflict: "旧规与新法",
        main_hook: "残魂秘密",
        progression_loop: "炼丹破局",
        growth_path: "丹徒到丹师",
        major_payoffs: ["公审翻盘"],
        ending_flavor: "克制余味",
      }),
      constraintEngineJson: serializeConstraintPayload({
        constraints: ["炼丹必有代价"],
        constraintEngine: prodEngine,
      }),
      stateJson: JSON.stringify({ currentPhase: 0, progress: 10, protagonistState: "外门丹徒" }),
    },
  });

  const snapshot = await loadBookEditSnapshot(novelId, prisma);
  assert.equal(snapshot.crossStageContext?.macroRoadmap?.stageScopeMode, "fixed_stage");

  const rawOutput = {
    replyText: "按你的明确要求，已将舞台从固定单舞台放开为开放递进并扩展到中州丹域。",
    planSummary: "放开固定单舞台并更新发展路线",
    preservedSummary: [],
    operations: [
      {
        targetType: "book_roadmap",
        stageScopeMode: "expanding",
        bookBounds: "从宗门废丹房起步，中期走出宗门进入中州丹域收束。",
        stages: [
          fixedRoadmap.stages[0],
          {
            stageId: "stage-2",
            name: "中州丹域终局",
            stageScope: "中州丹域",
            changeFocus: "走出宗门正面重塑丹道秩序",
            triggerAndDecision: "受邀参加丹道大比",
            costAndConsequence: "脱离宗门庇护",
            exitEvidence: "夺魁并确立新丹道规矩",
          },
        ],
        reason: "按作者明确要求放开单舞台限制。",
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  };

  const plan = resolveRawOutputToBookEditPlan(rawOutput, snapshot, "turn-prod-shape-1", []);
  assert.ok(plan);
  // Fixed-stage preservedSummary must NOT contradict an explicit book_roadmap boundary change!
  assert.ok(
    !(plan.preservedSummary ?? []).some((entry) => entry.scope.includes("固定单舞台")),
    "preservedSummary should not claim fixed_stage is untouched when book_roadmap edits stageScopeMode/bookBounds",
  );

  const scopeKey = bookEditScopeKey(novelId);
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn-prod-shape-1",
      scopeKey,
      contextVersion: "v1",
      requestText: "放开单舞台，中期走出宗门去中州丹域",
      replyText: rawOutput.replyText,
      status: "completed",
      resultPayloadJson: JSON.stringify(plan),
    },
  });

  const applied = await executeBookEditOperations({
    novelId,
    turnId: "turn-prod-shape-1",
    scopeKey,
    operationIds: plan.operations.map((op) => op.id),
  });
  assert.equal(applied.appliedIds.length, 1);

  // Verify ALL production readers see the updated roadmap inside engine.roadmap!
  const macroRow = await prisma.storyMacroPlan.findUniqueOrThrow({ where: { novelId } });
  const rawPayload = JSON.parse(macroRow.constraintEngineJson);
  assert.equal(rawPayload.roadmap, undefined, "production payload must not leave a shadow top-level roadmap");
  assert.deepEqual(rawPayload.constraints, ["炼丹必有代价"]);
  assert.equal(rawPayload.engine.mechanics.domain, "丹道品阶");
  assert.equal(rawPayload.engine.roadmap.stageScopeMode, "expanding");

  const extracted = extractBookRoadmapFromConstraintEngineJson(macroRow.constraintEngineJson);
  assert.equal(extracted?.stageScopeMode, "expanding");
  assert.equal(extracted?.stages.length, 2);
  assert.equal(extracted?.stages[1].name, "中州丹域终局");

  const servicePlan = await new StoryMacroPlanService().getPlan(novelId);
  assert.equal(servicePlan?.constraintEngine?.roadmap?.stageScopeMode, "expanding");
  assert.equal(servicePlan?.constraintEngine?.roadmap?.stages[1].name, "中州丹域终局");

  const reloadedSnapshot = await loadBookEditSnapshot(novelId, prisma);
  assert.equal(reloadedSnapshot.crossStageContext?.macroRoadmap?.stageScopeMode, "expanding");
  assert.equal(reloadedSnapshot.crossStageContext?.macroRoadmap?.stages[1].name, "中州丹域终局");

  // Previous fixed_stage roadmap must be archived untouched.
  const archives = await prisma.directorNextArtifact.findMany({
    where: { novelId, type: BOOK_ROADMAP_REVISION_ARTIFACT_TYPE },
  });
  assert.equal(archives.length, 1);
  assert.match(archives[0].contentRef, /fixed_stage/);
});

for (const mode of ["immediate", "queue_if_busy", "legacy"]) {
  test("book edits respect a later source-only lock: " + mode, async () => {
    const novelId = "lock-" + mode;
    await seedExistingNovel(novelId);
    const turnId = "turn-" + mode;
    const scopeKey = bookEditScopeKey(novelId);
    const snapshot = await loadBookEditSnapshot(novelId, prisma);
    const plan = resolveRawOutputToBookEditPlan({
      replyText: "修改终局", planSummary: "调整终局", preservedSummary: [],
      operations: [{ targetType: "book_goal", field: "final_conflict", after: "师徒在山门比试", source: "ai_suggested", reason: "调整终局" }],
      writtenChapterImpacts: [], suggestedActions: [],
    }, snapshot, turnId, []);
    const op = plan.operations[0];
    assert.equal(op.beforeSource, "ai_suggested");
    if (mode === "legacy") delete op.beforeSource;
    await prisma.agentConversationTurn.create({
      data: { id: turnId, scopeKey, contextVersion: "v1", requestText: "改终局", replyText: "预览", status: "completed", resultPayloadJson: JSON.stringify(plan) },
    });
    const request = { novelId, turnId, scopeKey, operationIds: [op.id] };
    if (mode === "queue_if_busy") {
      await prisma.generationJob.create({
        data: { id: novelId, novelId, startOrder: 1, endOrder: 2, status: "running", payload: "{}" },
      });
      await executeBookEditOperations({ ...request, mode });
    }
    const { DirectorBookGoalService } = require("../../dist/app/director/bookGoal/service");
    const service = new DirectorBookGoalService();
    const item = (goal) => goal.items.find((entry) => entry.key === "final_conflict");
    const stored = await service.saveBookGoal(novelId, {
      expectedItem: item(await service.getBookGoal(novelId)), source: "author_locked",
    });
    if (mode === "queue_if_busy") {
      await prisma.generationJob.update({ where: { id: novelId }, data: { status: "succeeded" } });
      const { drainQueuedBookEdits } = require("../../dist/app/director/bookEditAgent/applyPlan");
      const drained = await drainQueuedBookEdits(novelId);
      assert.equal(drained.failedBatchIds.length, 1);
    } else {
      await assert.rejects(executeBookEditOperations(request), (err) => err.statusCode === 409);
    }
    assert.deepEqual(await service.getBookGoal(novelId), stored);
  });
}
