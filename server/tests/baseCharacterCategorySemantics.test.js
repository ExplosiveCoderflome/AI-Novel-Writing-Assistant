const test = require("node:test");
const assert = require("node:assert/strict");

const {
  baseCharacterSchema,
  generateBaseCharacterSchema,
} = require("../dist/routes/character.js");
const {
  generateBaseCharacterFromAI,
  mergeFinalCharacterPayload,
  resolveGeneratedCharacterCategory,
} = require("../dist/services/character/characterGenerate.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { prisma } = require("../dist/db/prisma.js");
const { characterLibrarySyncService } = require("../dist/services/character/CharacterLibrarySyncService.js");

test("base character create and generate schemas accept omitted category (#504)", () => {
  const manualParsed = baseCharacterSchema.parse({
    name: "沈青禾",
    role: "配角",
    personality: "沉静克制",
    background: "旧书局掌柜",
    development: "从旁观者转为证人",
  });
  assert.equal(manualParsed.category, undefined);
  assert.equal(manualParsed.category?.trim() || manualParsed.role, "配角");

  const generateParsed = generateBaseCharacterSchema.parse({
    description: "一位掌控地下情报网的反派幕后操盘手",
  });
  assert.equal(generateParsed.category, undefined);
});

test("mergeFinalCharacterPayload derives category from constrained storyFunction or AI role instead of forcing protagonist (#504)", () => {
  const fallback = {
    name: "周砚",
    role: "反派",
    personality: "城府极深",
    background: "商会旧部",
    development: "步步紧逼",
    appearance: "青衫折扇",
    weaknesses: "过度多疑",
    interests: "收藏残卷",
    keyEvents: "暗中设局",
    tags: "反派",
    category: "反派",
  };

  const fromModelRole = mergeFinalCharacterPayload(
    { name: "周砚", role: "幕后反派" },
    fallback,
    null,
    undefined,
  );
  assert.equal(fromModelRole.role, "幕后反派");
  assert.equal(fromModelRole.category, "幕后反派");

  const fromConstraint = mergeFinalCharacterPayload(
    { name: "周砚", role: "路人" },
    fallback,
    { storyFunction: "导师" },
    undefined,
  );
  assert.equal(fromConstraint.role, "导师");
  assert.equal(fromConstraint.category, "导师");

  const fromExplicitCategory = mergeFinalCharacterPayload(
    { name: "周砚", role: "配角" },
    fallback,
    null,
    "自定义阵营",
  );
  assert.equal(fromExplicitCategory.category, "自定义阵营");
  assert.equal(resolveGeneratedCharacterCategory({ resolvedRole: "盟友" }), "盟友");
});

test("generateBaseCharacterFromAI sets category to AI-derived role when category is omitted (#504)", async () => {
  const originalCreate = prisma.baseCharacter.create;
  const originalCreateRevision = characterLibrarySyncService.createBaseRevision;
  const createdPayloads = [];
  prisma.baseCharacter.create = async ({ data }) => {
    createdPayloads.push(data);
    return { id: "base-char-test-1", ...data };
  };
  characterLibrarySyncService.createBaseRevision = async () => ({ id: "rev-test-1" });

  let callIndex = 0;
  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
    callIndex += 1;
    if (callIndex === 1) {
      return {
        data: {
          nameSuggestion: "林霜",
          role: "反派",
          personality: "冷峻多谋，从不留余地",
          background: "原刑部主簿，因旧案被逐出京城",
          appearance: "玄色长袍，左眉有浅疤",
          coreConflict: "以复仇之名重塑秩序",
          weaknesses: ["难以信任盟友"],
          keyEventSeeds: ["夜审旧档", "反客为主"],
          tags: ["反派", "权谋"],
        },
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    }
    return {
      data: {
        name: "林霜",
        role: "反派",
        personality: "冷峻多谋，擅长借势反制",
        background: "原刑部主簿，因旧案被逐出京城后暗中掌局",
        development: "从暗处执棋到与主角正面决裂",
        appearance: "玄色长袍，左眉有浅疤",
        weaknesses: "过度执着旧案真相，不信任任何人",
        interests: "整理历年卷宗",
        keyEvents: "夜审旧档；设局逼宫；正面决裂",
        tags: "反派,权谋",
      },
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  try {
    const result = await generateBaseCharacterFromAI({
      description: "一位因旧案黑化的前刑部主簿，长期作为幕后反派与主角博弈",
    });
    assert.equal(createdPayloads.length, 1);
    assert.equal(result.data.role, "反派");
    assert.equal(result.data.category, "反派");
    assert.notEqual(result.data.category, "主角");
  } finally {
    prisma.baseCharacter.create = originalCreate;
    characterLibrarySyncService.createBaseRevision = originalCreateRevision;
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
  }
});
