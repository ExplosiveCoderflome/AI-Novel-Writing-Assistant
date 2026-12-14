const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCharacterCastContextBlocks,
  buildSupplementalCharacterContextBlocks,
} = require("../dist/prompting/prompts/novel/characterPreparation.contextBlocks.js");
const { selectContextBlocks } = require("../dist/prompting/core/contextSelection.js");
const {
  characterCastAutoPrompt,
  characterCastOptionPrompt,
  characterCastAutoRepairPrompt,
  characterCastOptionRepairPrompt,
  supplementalCharacterPrompt,
} = require("../dist/prompting/prompts/novel/characterPreparation.prompts.js");
const {
  characterCastAutoMembersPrompt,
} = require("../dist/prompting/prompts/novel/characterPreparation.autoFallback.prompts.js");

test("character cast context includes world focus hints", () => {
  const blocks = buildCharacterCastContextBlocks({
    projectTitle: "星核边境",
    storyInput: "边境少年卷入星核配额争夺。",
    worldStage: "活跃势力：星皇朝廷、天机阁",
    worldFocusHints: {
      preferFaction: "天机阁",
      forceCompliance: true,
    },
  });
  const worldBlock = blocks.find((block) => block.id === "character_cast_world_stage");
  assert.ok(worldBlock);
  assert.match(worldBlock.content, /天机阁/);
  assert.match(worldBlock.content, /必须进行世界规则合规检查/);
});

test("supplemental character context includes world focus hints", () => {
  const blocks = buildSupplementalCharacterContextBlocks({
    projectTitle: "星核边境",
    modeLabel: "auto",
    targetRoleLabel: "auto",
    requestedCountText: "生成 1 个候选角色。",
    worldStage: "本书舞台：北境冰原",
    worldFocusHints: {
      forceCompliance: true,
    },
  });
  const worldBlock = blocks.find((block) => block.id === "supplemental_character_world_stage");
  assert.ok(worldBlock);
  assert.match(worldBlock.content, /北境冰原/);
  assert.match(worldBlock.content, /身份、能力来源、阵营归属、地点和禁忌搭配/);
});

test("character cast prompts keep positive budgets and render world, mechanics, and red lines into final messages", () => {
  const prompts = [
    characterCastAutoPrompt,
    characterCastOptionPrompt,
    characterCastAutoMembersPrompt,
    characterCastAutoRepairPrompt,
    characterCastOptionRepairPrompt,
    supplementalCharacterPrompt,
  ];
  for (const prompt of prompts) {
    assert.ok(prompt.contextPolicy.maxTokensBudget >= 6000, `${prompt.id} must have a positive token budget`);
    assert.ok(
      (prompt.contextPolicy.requiredGroups ?? []).includes("essential_constraints"),
      `${prompt.id} must require essential_constraints`,
    );
  }

  const blocks = buildCharacterCastContextBlocks({
    projectTitle: "杂役不想飞升",
    estimatedChapterCount: 90,
    storyInput: "一个只想种田苟命的杂役弟子，总被迫接大活。",
    genreName: "仙侠修真",
    mechanicsDecisionText: "修为存在炼气/筑基等境界；种田手艺不设等级只论代价。",
    worldRules: "灵田产出归宗门，私藏即罪；异象外泄引来巡查。",
    worldStage: "青云宗只是第一站，山门之外仍有外宗、坊市与魔道格局。",
    bookContract: {
      readingPromise: "每三章一次被迫出手反差爽感",
      protagonistFantasy: "最怂姿态守最硬底牌",
      coreSellingPoint: "苟命杂役×被迫热血",
      chapter3Payoff: "第一次被迫出手",
      chapter10Payoff: "第一次露底牌",
      chapter30Payoff: "中段旧秘展开",
      escalationLadder: "青云宗→坊市→外宗→魔道",
      relationshipMainline: "主角与灵田绑定驱动关系升级",
      absoluteRedLines: ["主角不得主动追求飞升或权力"],
    },
    storyDecomposition: "{\"selling_point\":\"苟命杂役\"}",
    constraintEngine: "{\"premise\":\"灵田惹祸\"}",
    existingCharacterNames: ["陈禾"],
  });

  const normalSelection = selectContextBlocks(blocks, characterCastAutoPrompt.contextPolicy);
  assert.deepEqual(normalSelection.droppedBlockIds, []);
  const renderedMessages = characterCastAutoPrompt.render({}, {
    blocks: normalSelection.selectedBlocks,
    droppedBlockIds: normalSelection.droppedBlockIds,
    summarizedBlockIds: normalSelection.summarizedBlockIds,
    estimatedTokens: normalSelection.estimatedTokens,
  });
  const humanText = String(renderedMessages[1].content);
  assert.match(humanText, /修为存在炼气\/筑基等境界/);
  assert.match(humanText, /青云宗只是第一站/);
  assert.match(humanText, /主角不得主动追求飞升或权力/);
  assert.match(humanText, /陈禾/);

  // Tight budget must still preserve essential constraints in final rendered prompt
  const tightSelection = selectContextBlocks(blocks, {
    ...characterCastAutoPrompt.contextPolicy,
    maxTokensBudget: 600,
  });
  const tightRendered = characterCastAutoPrompt.render({}, {
    blocks: tightSelection.selectedBlocks,
    droppedBlockIds: tightSelection.droppedBlockIds,
    summarizedBlockIds: tightSelection.summarizedBlockIds,
    estimatedTokens: tightSelection.estimatedTokens,
  });
  const tightHuman = String(tightRendered[1].content);
  assert.match(tightHuman, /必需硬约束/);
  assert.match(tightHuman, /修为存在炼气\/筑基等境界/);
  assert.match(tightHuman, /主角不得主动追求飞升或权力/);
});
