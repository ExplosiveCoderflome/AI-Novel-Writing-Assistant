const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "issue-443-book-overview-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { readDirectorWorkspace, readDirectorWorkspaceStatus } = require("../../dist/app/director/workspace");
const {
  bookContractInput,
  extractExplicitEndingDirection,
} = require("../../dist/app/director/productionInputs");
const {
  buildDirectorBookContractContextBlocks,
} = require("../../dist/prompting/prompts/novel/planningContextBlocks");
const { serializeConstraintPayload } = require("../../dist/services/novel/storyMacro/storyMacroPlanPersistence");

test.after(async () => {
  await prisma.$disconnect();
});

test("#443 P0-1: readDirectorWorkspace projects full book info, roadmap, and endingFlavor without mutating legacy books", async () => {
  const genre = await prisma.novelGenre.create({ data: { name: "玄幻" } });
  const primaryMode = await prisma.novelStoryMode.create({ data: { name: "升级成长", profileJson: "{}" } });
  const secondaryMode = await prisma.novelStoryMode.create({ data: { name: "规则反制", profileJson: "{}" } });

  const novel = await prisma.novel.create({
    data: {
      title: "废丹里爬出个丹圣",
      description: "杂役周鸣靠丹道从废弃丹房一路走向天下。",
      bookSellingPoint: "以丹道细节与规则内反制撬动生存空间。",
      targetAudience: "玄幻男频读者",
      estimatedChapterCount: 420,
      defaultChapterLength: 2800,
      narrativePov: "third_person",
      writingLanguage: "zh-CN",
      directorVersion: "v2",
      genreId: genre.id,
      primaryStoryModeId: primaryMode.id,
      secondaryStoryModeId: secondaryMode.id,
    },
  });

  await prisma.storyMacroPlan.create({
    data: {
      novelId: novel.id,
      storyInput: "测试开书输入",
      decompositionJson: JSON.stringify({
        selling_point: "丹道自救",
        core_conflict: "废丹续命与暴露风险",
        main_hook: "丹炉唤醒残魂",
        progression_loop: "化解危机并引来更高压迫",
        growth_path: "从杂役走向一代丹圣",
        major_payoffs: ["公开反制"],
        ending_flavor: "温暖而悠远的余味",
      }),
      constraintEngineJson: serializeConstraintPayload({
        constraints: ["不改已写正文"],
        constraintEngine: {
        premise: "丹道逆袭",
        conflict_axis: "自救与暴露",
        mystery_box: "废丹真相",
        pressure_source: "亲传弟子及幕后势力",
        growth_path: "杂役到丹圣",
        phase_model: [],
        hard_constraints: [],
        turning_points: [],
        roadmap: {
          stageScopeMode: "expanding",
          bookBounds: "从宗门杂役院出发，逐步走向更广阔的丹道世界。",
          openingScope: "宗门废弃丹房",
          futurePossibilities: ["王朝丹会", "远古丹遗迹"],
          changeAxes: ["丹道能力", "地位", "认知"],
          stages: [
            {
              stageId: "stage-1",
              name: "绝境求生",
              stageScope: "杂役院与废弃丹房",
              changeFocus: "稳住废丹",
              triggerAndDecision: "废丹发作",
              costAndConsequence: "留下痕迹",
              exitEvidence: "第一次压毒成功",
            },
            {
              stageId: "stage-2",
              name: "走出山门",
              stageScope: "王朝与大宗门",
              changeFocus: "脱离庇护",
              triggerAndDecision: "亲传摊牌",
              costAndConsequence: "卷入更大漩涡",
              exitEvidence: "立足外域",
            },
            {
              stageId: "stage-3",
              name: "丹道登顶",
              stageScope: "整个修炼世界",
              changeFocus: "开创丹道",
              triggerAndDecision: "终局对决",
              costAndConsequence: "付出代价",
              exitEvidence: "真相大白并登顶",
            },
          ],
        },
        },
      }),
      stateJson: JSON.stringify({
        currentPhase: 1,
        progress: 35,
        protagonistState: "初入外门",
      }),
    },
  });

  const ws = await readDirectorWorkspace(novel.id, { proseMode: "summary" });
  assert.equal(ws.novel.genreName, "玄幻");
  assert.equal(ws.novel.primaryStoryModeName, "升级成长");
  assert.equal(ws.novel.secondaryStoryModeName, "规则反制");
  assert.equal(ws.novel.targetAudience, "玄幻男频读者");
  assert.equal(ws.novel.estimatedChapterCount, 420);
  assert.equal(ws.novel.defaultChapterLength, 2800);
  assert.equal(ws.novel.narrativePov, "third_person");
  assert.equal(ws.novel.writingLanguage, "zh-CN");
  assert.equal(ws.novel.bookSellingPoint, "以丹道细节与规则内反制撬动生存空间。");
  assert.equal(ws.materials.endingFlavor, "温暖而悠远的余味");
  assert.equal(ws.materials.macroCurrentPhase, 1);
  assert.ok(ws.materials.roadmap);
  assert.equal(ws.materials.roadmap.stageScopeMode, "expanding");
  assert.equal(ws.materials.roadmap.stages.length, 3);
  assert.equal(ws.materials.roadmap.stages[2].name, "丹道登顶");
  const storedEngine = JSON.parse((await prisma.storyMacroPlan.findUniqueOrThrow({ where: { novelId: novel.id } })).constraintEngineJson);
  assert.equal(storedEngine.roadmap, undefined, "production payload must not put roadmap at the top level");
  assert.equal(storedEngine.engine.roadmap.stages.length, 3);
  assert.deepEqual(storedEngine.constraints, ["不改已写正文"]);

  const topLevelNovel = await prisma.novel.create({
    data: { title: "顶层路线兼容", directorVersion: "v2" },
  });
  await prisma.storyMacroPlan.create({
    data: {
      novelId: topLevelNovel.id,
      storyInput: "旧档顶层路线",
      constraintEngineJson: JSON.stringify({
        roadmap: {
          stageScopeMode: "fixed_stage",
          bookBounds: "整本书发生在同一间旅馆",
          openingScope: "旅馆大堂",
          futurePossibilities: [],
          changeAxes: [],
          stages: [],
        },
      }),
      stateJson: JSON.stringify({ currentPhase: 0, progress: 0, protagonistState: "" }),
    },
  });
  const topLevelWs = await readDirectorWorkspace(topLevelNovel.id, { proseMode: "summary" });
  assert.equal(topLevelWs.materials.roadmap?.stageScopeMode, "fixed_stage");
  assert.equal(topLevelWs.materials.roadmap?.bookBounds, "整本书发生在同一间旅馆");

  // Updating basic novel metadata must invalidate workspaceRevision immediately.
  const revBefore = await readDirectorWorkspaceStatus(novel.id);
  await prisma.novel.update({
    where: { id: novel.id },
    data: { targetAudience: "玄幻与谋略双偏好读者", narrativePov: "first_person" },
  });
  const revAfter = await readDirectorWorkspaceStatus(novel.id);
  assert.notEqual(revAfter.workspaceRevision, revBefore.workspaceRevision);

  // Legacy novel without storyMacroPlan or genre stays read-only and returns null roadmap/endingFlavor.
  const legacyNovel = await prisma.novel.create({
    data: { title: "旧书无路线", directorVersion: "v2" },
  });
  const legacyWs = await readDirectorWorkspace(legacyNovel.id, { proseMode: "summary" });
  assert.equal(legacyWs.novel.genreName, null);
  assert.equal(legacyWs.materials.roadmap, null);
  assert.equal(legacyWs.materials.macroCurrentPhase, null);
  assert.equal(legacyWs.materials.endingFlavor, null);
  assert.equal(await prisma.storyMacroPlan.count({ where: { novelId: legacyNovel.id } }), 0);
});

test("#443 P0-1: bookContractInput does not mislabel ending_flavor as endingDirection", async () => {
  assert.equal(extractExplicitEndingDirection("暂定书名：测试\n结局方向：走出宗门丹道登顶\n前30章：站稳脚跟"), "走出宗门丹道登顶");
  assert.equal(extractExplicitEndingDirection("Working Title: Test\nEnding Direction: Ascend beyond the sect"), "Ascend beyond the sect");
  assert.equal(extractExplicitEndingDirection("暂定书名：测试\n核心设定：无显式结局行"), "");
  assert.equal(
    extractExplicitEndingDirection("结局方向：公开丹会掀翻亲传弟子并获得宗门正式位置（AI 暂定参考，非作者硬锁定）"),
    "",
  );
  assert.equal(
    extractExplicitEndingDirection("Ending Direction: Public alchemy trial (tentative AI suggestion, adjustable)"),
    "",
  );
  assert.equal(
    extractExplicitEndingDirection("结局方向：公开丹会（AI 暂定参考，非作者硬锁定）\n结局方向：作者要留在宗门"),
    "作者要留在宗门",
  );

  const novel = await prisma.novel.create({
    data: {
      title: "结局语义隔离测试",
      description: "一个小账房查案的故事。",
      directorVersion: "v2",
      estimatedChapterCount: 120,
    },
  });
  const fakeMacro = {
    storyInput: "暂定书名：结局语义隔离测试",
    expansion: { expanded_premise: "前提", protagonist_core: "主角", conflict_engine: "冲突", mystery_box: "悬念", emotional_line: "情感" },
    decomposition: {
      selling_point: "数字推理",
      core_conflict: "查账破案",
      main_hook: "死账异常",
      progression_loop: "核账反杀",
      growth_path: "从小账房到钦差",
      major_payoffs: ["公堂对质"],
      ending_flavor: "清冷克制、余韵悠长",
    },
    constraints: [],
    constraintEngine: null,
    issues: [],
    lockedFields: {},
    state: { currentPhase: 0, progress: 0, protagonistState: "" },
  };
  const macroServiceStub = { getPlan: async () => fakeMacro };

  const withoutExplicit = await bookContractInput(
    {
      contract: {
        novelId: novel.id,
        modelConfig: { route: "openai", model: "gpt-test" },
        launchInput: { storyInput: "暂定书名：结局语义隔离测试\n核心设定：算账查案", estimatedChapterCount: 120 },
      },
    },
    macroServiceStub,
  );
  assert.equal(withoutExplicit.candidate.endingDirection, "");
  const blocksWithout = buildDirectorBookContractContextBlocks(withoutExplicit);
  const directionBlock = blocksWithout.find((b) => b.id === "book_direction");
  const wholeBookBlock = blocksWithout.find((b) => b.id === "whole_book_direction");
  assert.doesNotMatch(directionBlock.content, /ending direction:/);
  assert.match(wholeBookBlock.content, /ending flavor: 清冷克制、余韵悠长/);

  const withExplicit = await bookContractInput(
    {
      contract: {
        novelId: novel.id,
        modelConfig: { route: "openai", model: "gpt-test" },
        launchInput: {
          storyInput: "暂定书名：结局语义隔离测试\n结局方向：揭开盐税总案并辞官归隐",
          estimatedChapterCount: 120,
        },
      },
    },
    macroServiceStub,
  );
  assert.equal(withExplicit.candidate.endingDirection, "揭开盐税总案并辞官归隐");
  const blocksWith = buildDirectorBookContractContextBlocks(withExplicit);
  assert.match(blocksWith.find((b) => b.id === "book_direction").content, /ending direction: 揭开盐税总案并辞官归隐/);
});
