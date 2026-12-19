const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "issue443-p1-check-redlines-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  AI_NOVEL_RUNTIME: "desktop",
  AI_NOVEL_APP_DATA_DIR: tmpDir,
  DATABASE_URL: `file:${path.join(tmpDir, "p1.db").replaceAll("\\", "/")}`,
});

const { prisma } = require("../../dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("../../dist/db/runtimeMigrations");
const runner = require("../../dist/prompting/core/promptRunner");
const {
  extractRedLineTexts,
  filterRedLinesForStage,
  formatScopedRedLinesForBookEdit,
  parseBookEditRedLinesText,
  parseScopedRedLines,
  resolveRoadmapStageIdForChapter,
  serializeScopedRedLinesForStorage,
} = require("@ai-novel/shared/types/bookContractRedLines");
const { serializeBookGoal } = require("@ai-novel/shared/types/director/bookGoal");
const { normalizeBookContract } = require("../../dist/services/novel/bookContract/domain/normalizeBookContract");
const { BookContractService } = require("../../dist/services/novel/BookContractService");
const { CanonicalStateService } = require("../../dist/services/novel/state/CanonicalStateService");
const { directorBookContractSchema } = require("../../dist/services/novel/director/runtime/novelDirectorSchemas");
const { DirectorBookGoalService } = require("../../dist/app/director/bookGoal/service");
const { buildDerivedStrategyPlanFromVolumes } = require("../../dist/app/director/bookGoal/planningCheck");
const { bookEditScopeKey } = require("../../dist/app/director/bookEditAgent/service");
const { loadBookEditSnapshot, renderBookEditSnapshotText } = require("../../dist/app/director/bookEditAgent/snapshot");
const { executeBookEditOperations } = require("../../dist/app/director/bookEditAgent/applyPlan");
const { readDirectorWorkspace } = require("../../dist/app/director/workspace");
const { buildCommonNovelContext } = require("../../dist/prompting/prompts/novel/volume/shared");
const { volumeStrategyCritiquePrompt } = require("../../dist/prompting/prompts/novel/volume/strategy.prompts");
const { buildCharacterCastContextBlocks } = require("../../dist/prompting/prompts/novel/characterPreparation.contextBlocks");

const ROADMAP = {
  stageScopeMode: "expanding",
  bookBounds: "从宗门杂役院起步，逐步走向王朝丹会与大陆丹道巅峰。",
  openingScope: "宗门杂役院与废弃丹房。",
  futurePossibilities: ["王朝丹师公会", "大陆丹道宗门"],
  changeAxes: ["丹道实力", "势力博弈", "视野格局"],
  stages: [
    { stageId: "stage-1", name: "宗门求生", stageScope: "宗门外门", changeFocus: "自救", triggerAndDecision: "废丹发作", costAndConsequence: "暴露线索", exitEvidence: "扳倒亲传弟子" },
    { stageId: "stage-2", name: "走出山门", stageScope: "王朝丹会", changeFocus: "外部竞争", triggerAndDecision: "离开宗门", costAndConsequence: "失去庇护", exitEvidence: "在丹会扬名" },
    { stageId: "stage-3", name: "丹道登顶", stageScope: "修炼大陆", changeFocus: "开创丹道", triggerAndDecision: "正面决战", costAndConsequence: "残魂消散", exitEvidence: "登顶丹圣" },
  ],
};

before(async () => {
  await ensureRuntimeDatabaseReady();
});

after(async () => {
  await prisma.$disconnect();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("P1-2: scoped red lines parse legacy strings as whole_book, filter deterministically by stage, and round-trip through BookEdit", () => {
  // Legacy plain string JSON reads as whole_book.
  const legacy = parseScopedRedLines(JSON.stringify(["炼丹必须写清材料成本", "不写无脑后宫"]));
  assert.deepEqual(legacy, [
    { text: "炼丹必须写清材料成本", scope: "whole_book" },
    { text: "不写无脑后宫", scope: "whole_book" },
  ]);

  // Scoped schema accepts mixed strings and { text, scope } objects.
  const validated = directorBookContractSchema.parse({
    readingPromise: "稳步逆袭",
    protagonistFantasy: "靠硬核丹道破局",
    coreSellingPoint: "废丹反制",
    chapter3Payoff: "拆解第一颗废丹",
    chapter10Payoff: "第一次反杀欺压者",
    chapter30Payoff: "立足丹房",
    escalationLadder: "杂役 -> 丹堂 -> 大陆丹道",
    relationshipMainline: "主角与残魂从戒备到托付",
    absoluteRedLines: [
      { text: "炼丹必须有材料消耗与失败风险", scope: "whole_book" },
      { text: "反击必须在宗门表面规则内完成", scope: { stageId: "stage-1" } },
      { text: "不得依赖宗门长老庇护", scope: { stageId: "stage-2" } },
    ],
  });
  const normalized = normalizeBookContract(validated);
  assert.equal(normalized.absoluteRedLines.length, 3);
  assert.deepEqual(normalized.scopedAbsoluteRedLines[1].scope, { stageId: "stage-1" });

  // Deterministic stage resolution and filtering.
  assert.equal(resolveRoadmapStageIdForChapter(ROADMAP.stages, 10, 300), "stage-1");
  assert.equal(resolveRoadmapStageIdForChapter(ROADMAP.stages, 150, 300), "stage-2");
  assert.equal(resolveRoadmapStageIdForChapter(ROADMAP.stages, 280, 300), "stage-3");

  const stage1Lines = filterRedLinesForStage(normalized.scopedAbsoluteRedLines, "stage-1").map((item) => item.text);
  assert.deepEqual(stage1Lines, ["炼丹必须有材料消耗与失败风险", "反击必须在宗门表面规则内完成"]);

  const stage2Lines = filterRedLinesForStage(normalized.scopedAbsoluteRedLines, "stage-2").map((item) => item.text);
  assert.deepEqual(stage2Lines, ["炼丹必须有材料消耗与失败风险", "不得依赖宗门长老庇护"]);

  const stage3Lines = filterRedLinesForStage(normalized.scopedAbsoluteRedLines, "stage-3").map((item) => item.text);
  assert.deepEqual(stage3Lines, ["炼丹必须有材料消耗与失败风险"]);

  // Storage keeps plain string[] when all whole_book, structured JSON when stage-scoped.
  assert.deepEqual(JSON.parse(serializeScopedRedLinesForStorage(["仅全书规则"])), ["仅全书规则"]);
  assert.deepEqual(JSON.parse(serializeScopedRedLinesForStorage(normalized.scopedAbsoluteRedLines)), normalized.scopedAbsoluteRedLines);

  // BookEdit text formatting & parsing round-trip.
  const formatted = formatScopedRedLinesForBookEdit(normalized.scopedAbsoluteRedLines);
  assert.match(formatted, /\[whole_book\] 炼丹必须有材料消耗与失败风险/);
  assert.match(formatted, /\[stage:stage-1\] 反击必须在宗门表面规则内完成/);
  const reparsed = parseBookEditRedLinesText(formatted);
  assert.deepEqual(reparsed, normalized.scopedAbsoluteRedLines);
});

test("P1-2 SQLite: CanonicalStateService injects only whole_book + active stage red lines, and BookEdit + workspace consume scopes", async () => {
  const novelId = "novel-scoped-redlines";
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "废丹里爬出个丹圣",
      estimatedChapterCount: 300,
      directorVersion: "v2",
      storyMacroPlan: {
        create: {
          storyInput: "丹道逆袭",
          constraintEngineJson: JSON.stringify({
            constraints: ["丹道有代价"],
            engine: { roadmap: ROADMAP },
          }),
        },
      },
    },
  });

  const contractService = new BookContractService();
  await contractService.upsert(novelId, {
    readingPromise: "丹道破局",
    protagonistFantasy: "靠真实手法反制",
    coreSellingPoint: "废丹逆袭",
    chapter3Payoff: "稳住废丹",
    chapter10Payoff: "反制杂役管事",
    chapter30Payoff: "查清亲传弟子线索",
    escalationLadder: "宗门 -> 王朝 -> 大陆",
    relationshipMainline: "主角与残魂",
    absoluteRedLines: ["炼丹必须有材料成本", "反击必须在宗门规矩内", "王朝篇不得借用旧宗门庇护"],
    scopedAbsoluteRedLines: [
      { text: "炼丹必须有材料成本", scope: "whole_book" },
      { text: "反击必须在宗门规矩内", scope: { stageId: "stage-1" } },
      { text: "王朝篇不得借用旧宗门庇护", scope: { stageId: "stage-2" } },
    ],
  });

  const canonical = new CanonicalStateService();
  const ch15 = await canonical.getSnapshot(novelId, { chapterOrder: 15 });
  assert.deepEqual(ch15.bookContract.hardConstraints, ["炼丹必须有材料成本", "反击必须在宗门规矩内"]);

  const ch160 = await canonical.getSnapshot(novelId, { chapterOrder: 160 });
  assert.deepEqual(ch160.bookContract.hardConstraints, ["炼丹必须有材料成本", "王朝篇不得借用旧宗门庇护"]);

  const ch290 = await canonical.getSnapshot(novelId, { chapterOrder: 290 });
  assert.deepEqual(ch290.bookContract.hardConstraints, ["炼丹必须有材料成本"]);

  const { ChapterEditorWorkspaceService } = require("../../dist/services/novel/chapterEditor/ChapterEditorWorkspaceService");
  const editor = new ChapterEditorWorkspaceService();
  for (const [order, snapshot] of [[15, ch15], [160, ch160], [290, ch290]]) {
    const chapter = await prisma.chapter.create({ data: { novelId, order, title: "正文改写", content: "炉火渐熄。" } });
    const context = await editor.loadContext(novelId, chapter.id);
    assert.deepEqual(context.macroContext.mustKeepConstraints, [
      ...snapshot.bookContract.hardConstraints, "保持当前叙事事实一致", "保持当前叙事视角和人称",
    ]);
  }

  const bookWide = await canonical.getSnapshot(novelId);
  assert.equal(bookWide.bookContract.hardConstraints.length, 3);

  // Workspace projects both plain and scoped red lines.
  const workspace = await readDirectorWorkspace(novelId);
  assert.deepEqual(workspace.materials.story.absoluteRedLines, [
    "炼丹必须有材料成本",
    "反击必须在宗门规矩内",
    "王朝篇不得借用旧宗门庇护",
  ]);
  assert.deepEqual(workspace.materials.story.scopedAbsoluteRedLines[1], {
    text: "反击必须在宗门规矩内",
    scope: { stageId: "stage-1" },
  });

  // BookEdit snapshot formats scope tags and applyPlan preserves parsed scopes on save.
  const snapshot = await loadBookEditSnapshot(novelId, prisma);
  assert.match(snapshot.bookContract.absoluteRedLines, /\[stage:stage-1\] 反击必须在宗门规矩内/);
  assert.match(renderBookEditSnapshotText(snapshot), /\[stage:stage-1\] 反击必须在宗门规矩内/);

  const updatedRedLinesText = "[whole_book] 炼丹必须有材料成本\n[stage:stage-1] 反击必须在宗门规矩内\n[stage:stage-3] 终局不得靠天降外挂";
  const scopeKey = bookEditScopeKey(novelId);
  const turnId = "turn-redlines-1";
  await prisma.agentConversationTurn.create({
    data: {
      id: turnId,
      scopeKey,
      requestText: "补充终局阶段红线",
      replyText: "已为你补充终局阶段红线。",
      status: "completed",
      contextVersion: "v1",
      resultPayloadJson: JSON.stringify({
        planId: "plan-redlines",
        summary: "更新分阶段红线",
        status: "proposed",
        appliedOperationIds: [],
        operations: [
          {
            id: "op-1",
            targetType: "book_contract",
            field: "absoluteRedLines",
            label: "创作红线",
            before: snapshot.bookContract.absoluteRedLines,
            after: updatedRedLinesText,
            reason: "补充终局阶段红线",
          },
        ],
        writtenChapterImpacts: [],
        suggestedActions: [],
      }),
    },
  });
  const applyResult = await executeBookEditOperations({
    novelId,
    turnId,
    scopeKey,
    operationIds: ["op-1"],
  });
  assert.equal(applyResult.appliedIds.length, 1);
  const reloaded = await contractService.getByNovelId(novelId, prisma);
  assert.deepEqual(reloaded.scopedAbsoluteRedLines, [
    { text: "炼丹必须有材料成本", scope: "whole_book" },
    { text: "反击必须在宗门规矩内", scope: { stageId: "stage-1" } },
    { text: "终局不得靠天降外挂", scope: { stageId: "stage-3" } },
  ]);
  assert.deepEqual(extractRedLineTexts(JSON.stringify(reloaded.scopedAbsoluteRedLines)), [
    "炼丹必须有材料成本",
    "反击必须在宗门规矩内",
    "终局不得靠天降外挂",
  ]);

  // Character preparation retains stage scope annotation instead of flattening stage rules into whole-book bans.
  const castBlocks = buildCharacterCastContextBlocks({
    storyInput: "丹道逆袭",
    bookContract: {
      readingPromise: "稳步成长",
      protagonistFantasy: "废丹逆袭",
      coreSellingPoint: "废丹重炼",
      chapter3Payoff: "反杀执事",
      chapter10Payoff: "外门大比",
      chapter30Payoff: "震动宗门",
      escalationLadder: "宗门到大陆",
      relationshipMainline: "师姐同行",
      absoluteRedLines: reloaded.absoluteRedLines,
      scopedAbsoluteRedLines: reloaded.scopedAbsoluteRedLines,
    },
  });
  const castCombined = castBlocks.map((b) => b.content).join("\n");
  assert.match(castCombined, /\[stage:stage-1\] 反击必须在宗门规矩内/);
  assert.match(castCombined, /\[stage:stage-3\] 终局不得靠天降外挂/);
});

test("P1-1 SQLite: whole-book planning consistency check runs read-only with book_goal, derives strategy from volumes when absent, and updates serial structure prompt", async (t) => {
  // Serial structure line explicitly points toward the whole-book goal.
  const commonCtx = buildCommonNovelContext({
    title: "测试长篇",
    description: "简介",
    targetAudience: "读者",
    bookSellingPoint: "卖点",
    competingFeel: null,
    first30ChapterPromise: "前30章承诺",
    commercialTagsJson: null,
    estimatedChapterCount: 240,
    defaultChapterLength: 2800,
    narrativePov: null,
    pacePreference: null,
    emotionIntensity: null,
    genre: { name: "玄幻" },
    characters: [],
  });
  assert.match(commonCtx, /staged continuation toward the whole-book goal/);

  // Critique prompt v5 covers ending delivery, stretched opening antagonist/stage, stage progression, and peak rhythm.
  const renderedSystem = String(volumeStrategyCritiquePrompt.render({}, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  })[0].content);
  assert.equal(volumeStrategyCritiquePrompt.version, "v5");
  assert.match(renderedSystem, /开篇反派与开篇舞台是否被无依据拉长/);
  assert.match(renderedSystem, /逐卷递进抵达终局/);

  // Derived strategy helper builds a valid VolumeStrategyPlan from saved volumes.
  const derived = buildDerivedStrategyPlanFromVolumes([
    { id: "v1", novelId: "n", sortOrder: 1, title: "第一卷 杂役求生", summary: "杂役自救", mainPromise: "稳住废丹", escalationMode: "宗门压迫", protagonistChange: "学会炼丹", climax: "反制管事", openPayoffs: [], status: "active", chapters: [], createdAt: "", updatedAt: "" },
    { id: "v2", novelId: "n", sortOrder: 2, title: "第二卷 宗门内斗", summary: "继续留在宗门", mainPromise: "打脸同门", escalationMode: "宗门压迫", protagonistChange: "实力小涨", climax: "再打管事", openPayoffs: [], status: "active", chapters: [], createdAt: "", updatedAt: "" },
  ]);
  assert.equal(derived.recommendedVolumeCount, 2);
  assert.equal(derived.volumes.length, 2);

  // Database-backed read-only checkPlanningConsistency.
  const novelId = "novel-planning-check";
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "废丹里爬出个丹圣",
      estimatedChapterCount: 300,
      directorVersion: "v2",
      bookGoalJson: serializeBookGoal({
        schemaVersion: 1,
        authorStatement: "最终走出宗门，在整个大陆开创自己的丹道。",
        authorStatementSource: "author_locked",
        scaleLabel: "大陆级",
        scaleWarning: null,
        items: [
          { key: "protagonist_end_state", value: "开创自己的丹道流派", source: "author_locked" },
          { key: "world_reach", value: "从宗门走向大陆各大势力", source: "author_locked" },
        ],
        updatedAt: "2026-12-19T09:00:00.000Z",
      }),
      storyMacroPlan: {
        create: {
          storyInput: "丹道登顶",
          decompositionJson: JSON.stringify({
            selling_point: "扎实丹道逆袭",
            core_conflict: "杂役以丹道破局",
            main_hook: "废丹背后的黑手",
            progression_loop: "化解危机 -> 暴露线索 -> 更高层压迫",
            growth_path: "从废丹杂役成长为开创丹道的一代丹圣",
            major_payoffs: ["扳倒亲传弟子", "丹会扬名", "丹道登顶"],
            ending_flavor: "温暖而悠远的余味",
          }),
          constraintEngineJson: JSON.stringify({
            constraints: ["丹道有代价"],
            engine: {
              premise: "废丹里爬出个丹圣",
              protagonist_core: "被塞废丹的宗门杂役",
              conflict_engine: "丹道自救引来更高层压迫",
              mystery_box: "废丹与残魂的真实来历",
              pressure_roles: ["亲传弟子", "大陆丹道巨擘"],
              growth_path: ["宗门求生", "走出山门", "丹道登顶"],
              phase_model: [{ name: "宗门求生", goal: "活下来并扳倒亲传弟子" }],
              hard_constraints: ["丹道有代价"],
              turning_points: [],
              ending_constraints: { must_have: ["丹道登顶"], must_not_have: [] },
              roadmap: ROADMAP,
            },
          }),
        },
      },
      volumePlans: {
        create: [
          { id: "vp-1", sortOrder: 1, title: "第一卷 废丹房自救", summary: "在杂役院求生", mainPromise: "化解废丹", climax: "反制杂役管事" },
          { id: "vp-2", sortOrder: 2, title: "第二卷 宗门再斗", summary: "仍在杂役院打转", mainPromise: "再斗亲传弟子", climax: "宗门小比" },
        ],
      },
    },
  });

  let capturedCall = null;
  t.mock.method(runner, "runStructuredPrompt", async (call) => {
    capturedCall = call;
    return {
      output: {
        overallRisk: "high",
        summary: "末卷仍停留在宗门开篇舞台，尚未抵达作者锁定的大陆丹道终局。",
        issues: [
          {
            targetRef: "volumes[1]",
            severity: "high",
            title: "末卷未承担作者锁定的终局目标",
            detail: "第二卷仍停留在宗门内部小比，没有走向大陆丹道舞台。",
          },
        ],
        recommendedActions: ["重排后续分卷，让中后段走出宗门并由末卷承担丹道登顶。"],
      },
    };
  });

  const service = new DirectorBookGoalService(prisma);
  const report = await service.checkPlanningConsistency(novelId, {});
  assert.equal(report.overallRisk, "high");
  assert.equal(report.strategySource, "derived_from_volumes");
  assert.equal(report.issues.length, 1);
  assert.equal(capturedCall.asset.id, "novel.volume.strategy.critique");
  assert.equal(capturedCall.asset.version, "v5");
  assert.ok(capturedCall.contextBlocks.some((b) => b.id === "book_goal" && b.required && b.allowSummary === false));
  assert.ok(capturedCall.contextBlocks.some((b) => b.id === "whole_book_direction" && b.required));

  // Verify read-only: volume plans untouched.
  const volumeCountAfter = await prisma.volumePlan.count({ where: { novelId } });
  assert.equal(volumeCountAfter, 2);

  const { planningCheckRevision } = require("@ai-novel/shared/types/director/bookGoal");
  const { readDirectorWorkspaceStatus } = require("../../dist/app/director/workspace/workspaceStatus");
  const baseline = await readDirectorWorkspaceStatus(novelId);
  assert.ok(report.sourceRevision);
  assert.equal(report.sourceRevision, planningCheckRevision(baseline));
  for (const key of ["planningRevision", "chaptersRevision", "materialsRevision"]) {
    assert.notEqual(report.sourceRevision, planningCheckRevision({ ...baseline, [key]: "new" }));
  }
  assert.equal(planningCheckRevision(undefined), null);
  await prisma.novel.update({ where: { id: novelId }, data: { bookGoalJson: null } });
  assert.notEqual(report.sourceRevision, planningCheckRevision(await readDirectorWorkspaceStatus(novelId)));

  // Novel without volumes returns 409 cleanly.
  await prisma.novel.create({
    data: { id: "novel-no-volumes", title: "空书", estimatedChapterCount: 100, directorVersion: "v2" },
  });
  await assert.rejects(
    () => service.checkPlanningConsistency("novel-no-volumes", {}),
    (err) => err.statusCode === 409,
  );
});

test("existing book checks use the current finale even with an older strategy, and recommendations read locked goals and recent prose", async (t) => {
  const { buildVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
  const { persistActiveVolumeWorkspace } = require("../../dist/services/novel/volume/volumeWorkspacePersistence");
  const { selectContextBlocks } = require("../../dist/prompting/core/contextSelection");
  const { normalizeBookGoal } = require("@ai-novel/shared/types/director/bookGoal");
  const novelId = "existing-finale";
  const goal = normalizeBookGoal({ items: [
    { key: "avoid", value: "禁止男主飞升", source: "author_locked" },
    { key: "core_relationship_end", value: "师徒永不反目", source: "author_locked" },
  ] });
  await prisma.novel.create({ data: {
    id: novelId, title: "山门", estimatedChapterCount: 420, directorVersion: "v2", bookGoalJson: serializeBookGoal(goal),
    chapters: { create: [1, 2, 3, 4, 5].map((order) => ({
      order, title: "章节" + order, content: order === 5 ? "   " : "原稿第" + order + "章",
    })) },
  } });
  const volumes = Array.from({ length: 8 }, (_, i) => ({
    id: "ending-" + i, novelId, sortOrder: i + 1, title: "第" + (i + 1) + "卷", summary: "寻钥",
    mainPromise: "寻钥", escalationMode: "寻找", climax: "原高潮", openPayoffs: [], chapters: [], status: "active",
  }));
  const strategyPlan = buildDerivedStrategyPlanFromVolumes(volumes);
  volumes[4].summary = "中段分歧";
  volumes[7].summary = "主角飞升";
  volumes[7].climax = "师徒反目";
  const version = await prisma.volumePlanVersion.create({ data: { novelId, version: 1, status: "active", contentJson: "{}" } });
  const doc = buildVolumeWorkspaceDocument({ novelId, volumes, strategyPlan, activeVersionId: version.id });
  await prisma.$transaction(async (tx) => {
    await tx.volumePlanVersion.update({ where: { id: version.id }, data: { contentJson: JSON.stringify(doc) } });
    await persistActiveVolumeWorkspace(tx, novelId, doc, version.id);
  });
  const captured = [];
  t.mock.method(runner, "runStructuredPrompt", async (call) => {
    captured.push(call);
    return { output: { options: [], overallRisk: "high", summary: "需要调整", issues: [], recommendedActions: [] } };
  });
  const service = new DirectorBookGoalService(prisma);
  const model = { provider: "openai", model: "test" };
  const report = await service.checkPlanningConsistency(novelId, model);
  assert.equal(report.strategySource, "saved_strategy");
  const [call] = captured;
  const context = selectContextBlocks(call.contextBlocks, call.asset.contextPolicy);
  const text = context.selectedBlocks.map((block) => block.content).join("\n");
  for (const value of ["原稿第4章", "中段分歧", "主角飞升", "师徒反目", "师徒永不反目"]) assert.ok(text.includes(value), value);
  await service.suggestEndingOptions(novelId, model);
  await prisma.chapter.updateMany({ where: { novelId, order: 4 }, data: { content: "师父已经离世" } });
  await service.suggestEndingOptions(novelId, model);
  const current = captured[2].promptInput.bookContextText;
  assert.notEqual(current, captured[1].promptInput.bookContextText);
  for (const value of ["师父已经离世", "原稿第2章", "主角飞升", "禁止男主飞升", "师徒永不反目", "author_locked", "416"]) assert.ok(current.includes(value), value);
  assert.doesNotMatch(current, /原稿第1章|原稿第4章/);
});

test("ending recommendation messages distinguish open endings, locked exclusions, and changed mid-book drafts", async (t) => {
  const { normalizeBookGoal } = require("@ai-novel/shared/types/director/bookGoal");
  const service = new DirectorBookGoalService(prisma);
  const model = { provider: "openai", model: "test" };
  const messages = [];
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    messages.push(String(asset.render(promptInput, { writingLanguage: "zh-CN" })[1].content));
    return { output: { options: [] } };
  });
  const samples = [
    ["补天舟", 320, "学徒修复九重天航道，已取得残缺星图。", "", ""],
    ["雾钟旅馆", 72, "暴雪夜，旅馆铜钟慢了七分钟。", "失踪案真相揭开", "全程只在旅馆内，不换地图。"],
    ["一席素斋", 12, "师姐撕掉了加盟合同。", "要在十二章内写完百年兴衰", "只写小店，不开分店，不登顶。"],
  ];
  for (const [title, estimatedChapterCount, content, authorStatement, avoid] of samples) {
    const goal = avoid ? normalizeBookGoal({
      authorStatement, authorStatementSource: "author_locked",
      items: [{ key: "avoid", value: avoid, source: "author_locked" }],
    }) : null;
    const novel = await prisma.novel.create({ data: {
      title, estimatedChapterCount, directorVersion: "v2", bookGoalJson: serializeBookGoal(goal),
      chapters: { create: [{ title: "转折", order: 1, content }] },
    } });
    await service.suggestEndingOptions(novel.id, model);
    const text = messages.at(-1);
    assert.ok(text.includes(content));
    assert.ok(text.includes("预计剩余 " + (estimatedChapterCount - 1) + " 章"));
    if (!goal) {
      assert.doesNotMatch(text, /author_locked|作者当前的结局想法/);
      continue;
    }
    assert.ok(text.includes(authorStatement) && text.includes(avoid));
    for (const currentEndingIdea of ["", "留一个悬念"]) {
      await service.suggestEndingOptions(novel.id, { ...model, currentEndingIdea });
      const updated = messages.at(-1);
      assert.ok(updated.includes(avoid) && !updated.includes(authorStatement));
      if (currentEndingIdea) assert.ok(updated.includes(currentEndingIdea));
      else assert.doesNotMatch(updated, /作者当前的结局想法/);
    }
  }
});
