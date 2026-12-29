const test = require("node:test");
const assert = require("node:assert/strict");
// The quality gate runs this file directly, without the integration runner's preload.
if (process.env.ANW_TEST_SKIP_SQLITE_PRELOAD === "1") throw new Error("Creative requirements tests need isolated SQLite");
require("../scripts/testing/sqlite-preload.cjs");
const { prisma } = require("../dist/db/prisma");
test.after(() => prisma.$disconnect());
const runner = require("../dist/prompting/core/promptRunner");
const { buildCreativeRequirements } = require("../dist/prompting/context/creativeRequirements");
const { inspirationSchema, worldSkeletonGenerateSchema } = require("../dist/modules/setup/world/http/worldHttpContext");
const { titleGenerateSchema } = require("../dist/modules/novel/http/novelHttpSchemas");
const { analyzeWorldInspiration } = require("../dist/services/world/worldInspirationService");
const { generateWorldPropertyOptions } = require("../dist/services/world/worldPropertyOptions");
const { generateWorldSkeleton } = require("../dist/services/world/worldSkeletonGeneration");
const { titleGenerationService } = require("../dist/services/title/TitleGenerationService");
const { titleGenerationPrompt } = require("../dist/prompting/prompts/helper/titleGeneration.prompt");
const { worldReferenceInspirationPrompt, worldPropertyOptionsPrompt } = require("../dist/prompting/prompts/world/world.prompts");
const { worldSkeletonGenerationPrompt } = require("../dist/prompting/prompts/world/worldDraft.prompts");

const genreDescription = "现实向，不出现超自然力量。可有传闻，但必须能用现实解释。";
const bookGoalJson = JSON.stringify({
  updatedAt: new Date(0).toISOString(), authorStatement: "旧信串起邻里", authorStatementSource: "author_locked",
  items: [
    { key: "avoid", value: "不写杀人狂追逃", source: "author_locked" },
    { key: "world_reach", value: "只在旧城", source: "author_locked" },
    { key: "final_emotion", value: "释然", source: "ai_suggested" },
    { key: "must_deliver", value: "未决内容", source: "open" },
  ],
});
const render = (asset, input) => asset.render(input, {}).map(m => m.content).join("\n");

test("preserves author boundaries, suggestions, negation and legacy empty inputs", () => {
  assert.equal(buildCreativeRequirements({ bookGoalJson: "{", titleAvoid: " " }), undefined);
  const context = buildCreativeRequirements({ bookGoalJson, genreDescription });
  assert.equal(context.authorStatement, "旧信串起邻里");
  assert.deepEqual(context.lockedGoals, { avoid: "不写杀人狂追逃", world_reach: "只在旧城" });
  assert.deepEqual(context.suggestions, { final_emotion: "释然" });
  assert.equal(context.genreDescription, genreDescription);
  assert.equal(titleGenerateSchema.safeParse({ titleAvoid: "字".repeat(501) }).success, false);
});

test("selected genre survives random concepts, reference options, strict retry and skeleton (#510)", async t => {
  const calls = [];
  const { id: genreId } = await prisma.novelGenre.create({ data: {
    name: "旧城故事", parent: { create: { name: "都市", description: genreDescription } },
  } });
  const stop = new Error("stop before skeleton persistence");
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    calls.push([asset.id, render(asset, promptInput)]);
    if (asset.id === "world.inspiration.concept_card") return { output: {
      worldType: "都市", templateKey: "custom", coreImagery: ["邮筒"], keywords: ["旧城"], tone: "温情", summary: "梅雨中的信箱",
    } };
    if (asset === worldSkeletonGenerationPrompt) throw stop;
    assert.equal(asset, worldPropertyOptionsPrompt);
    const options = Array.from({ length: 5 }, (_, i) => ({
      id: String(i), name: "邮路" + i, description: "投递范围", targetLayer: "society",
    }));
    return { output: { options: promptInput.retryStrict ? options : [] } };
  });
  await analyzeWorldInspiration(inspirationSchema.parse({ mode: "random", genreId, worldType: "都市" }));
  await assert.rejects(generateWorldSkeleton(worldSkeletonGenerateSchema.parse({
    idea: "梅雨中的信箱", genreId, worldType: "都市",
    referenceContext: { mode: "adapt_world", forbiddenElements: ["不要时间回溯"] },
  })), /stop before skeleton/);
  assert.deepEqual(calls.map(([id]) => id), ["world.inspiration.concept_card", "world.property_options.generate",
    "world.property_options.generate", "world.skeleton.generate"]);
  for (const [, message] of calls) assert.ok(message.includes(genreDescription));
  assert.ok(calls.at(-1)[1].includes("不要时间回溯"));
  const requirements = buildCreativeRequirements({ genreDescription });
  for (const isRetry of [false, true]) {
    const ref = render(worldReferenceInspirationPrompt, {
      requirements, referenceMode: "adapt_world", sourceText: "旧信重逢", isRetry,
    });
    assert.ok(ref.includes(genreDescription));
    assert.ok(ref.includes("旧信重逢"));
  }
  assert.ok(render(worldPropertyOptionsPrompt, { requirements, referenceMode: "adapt_world", optionsCount: 4 }).includes(genreDescription));
});

test("a reported conflict or omitted review never passes the constrained prompt", () => {
  const requirements = buildCreativeRequirements({ genreDescription });
  for (const [asset, input] of [[worldPropertyOptionsPrompt, { requirements }], [worldSkeletonGenerationPrompt, { requirements }],
    [titleGenerationPrompt, { context: { requirements } }]]) {
    assert.throws(() => asset.postValidate({}, input), /缺少创作要求/);
    assert.throws(() => asset.postValidate({ requirementConflicts: ["超自然规则"] }, input), /超自然规则/);
  }
  const valid = { options: [], requirementConflicts: [] };
  assert.equal(worldPropertyOptionsPrompt.postValidate(valid, { requirements }), valid);
  assert.doesNotThrow(() => titleGenerationPrompt.postValidate([], { context: {} }));
});

test("novel titles use stored positioning and goals together with temporary preferences (#512)", async t => {
  const novel = await prisma.novel.create({ data: {
    title: "梅雨信箱", genre: { create: { name: "邻里", description: "街坊群像", parent: { create: { name: "都市", description: genreDescription } } } },
    bookGoalJson, competingFeel: "克制不惊悚", bookSellingPoint: "旧信重逢",
    first30ChapterPromise: "拆出铜钥匙", styleTone: "慢热",
  } });
  t.mock.method(require("../dist/llm/factory"), "resolveLLMClientOptions", async () => ({}));
  const messages = [];
  runner.setPromptRunnerStructuredInvokerForTests(async request => {
    messages.push(request.messages.map(m => m.content).join("\n"));
    const data = { titles: [], requirementConflicts: ["不符边界"] };
    return { data, rawContent: JSON.stringify(data), repairUsed: false, repairAttempts: 0, tokenUsage: null };
  });
  t.after(() => runner.setPromptRunnerStructuredInvokerForTests());
  await assert.rejects(titleGenerationService.generateNovelTitles(novel.id,
    titleGenerateSchema.parse({ titleStyle: "生活气息", titleAvoid: "不用凶案" })), /不符边界|创作要求/);
  assert.ok(messages.length > 0);
  for (const message of messages) {
    for (const phrase of [genreDescription, "街坊群像", "生活气息", "不用凶案", "克制不惊悚", "旧信重逢", "拆出铜钥匙",
      "慢热", "旧信串起邻里", "不写杀人狂追逃", "只在旧城"]) assert.ok(message.includes(phrase), phrase);
    assert.doesNotMatch(message, /未决内容|至少 30%/);
  }
});

test("a constrained workshop can return a consistent tone without forcing crime or high concept (#512)", async t => {
  t.mock.method(require("../dist/llm/factory"), "resolveLLMClientOptions", async () => ({}));
  const titles = ["旧街来信", "当雨落在长巷", "我在邮局等你"].map(title => ({
    title, style: "literary", angle: "雨季重逢", clickRate: 80, reason: "雨中旧城的温情",
  }));
  const calls = [];
  runner.setPromptRunnerStructuredInvokerForTests(async request => {
    calls.push(request.messages.map(m => m.content).join("\n"));
    const data = { titles, requirementConflicts: [] };
    return { data, rawContent: JSON.stringify(data), repairUsed: false, repairAttempts: 0, tokenUsage: null };
  });
  t.after(() => runner.setPromptRunnerStructuredInvokerForTests());
  for (const mode of ["brief", "adapt"]) {
    const result = await titleGenerationService.generateTitleIdeas({
      mode, brief: "旧信和街坊", referenceTitle: "邻里的故事", count: 3,
      titleStyle: "只用文艺风", titleAvoid: "不要惊悚", writingLanguage: "zh-CN",
    });
    assert.equal(result.titles.length, 3);
    assert.ok(result.titles.every(t => t.style === "literary"));
  }
  assert.equal(calls.length, 2);
  for (const call of calls) assert.match(call, /只用文艺风.*不要惊悚/);
});

test("world skeleton retries only a missing or conflicting creative check, at most once", async t => {
  t.mock.method(require("../dist/llm/factory"), "resolveLLMClientOptions", async () => ({}));
  t.after(() => runner.setPromptRunnerStructuredInvokerForTests());
  for (const [conflicts, expectedCalls, error] of [
    [undefined, 2, /缺少创作要求/],
    [["违背题材"], 2, /违背题材/],
    [[], 1, /核心规则数量/],
  ]) {
    const messages = [];
    runner.setPromptRunnerStructuredInvokerForTests(async request => {
      messages.push(request.messages.map(m => m.content).join("\n"));
      const data = { requirementConflicts: conflicts, structuredData: { rules: { axioms: [] } } };
      return { data, rawContent: JSON.stringify(data), repairUsed: false, repairAttempts: 0, tokenUsage: null };
    });
    await assert.rejects(generateWorldSkeleton({ idea: "梅雨中的信箱", genreDescription }), error);
    assert.equal(messages.length, expectedCalls);
    assert.match(messages[0], /assessment, requirementConflicts/);
    for (const message of messages) assert.ok(message.includes(genreDescription));
  }
});

test("world properties share one strict retry for missing checks, conflicts and too few options", async t => {
  t.mock.method(require("../dist/llm/factory"), "resolveLLMClientOptions", async () => ({}));
  t.after(() => runner.setPromptRunnerStructuredInvokerForTests());
  const input = {
    requirements: buildCreativeRequirements({ genreDescription }), optionsCount: 4,
    worldType: "都市", templateName: "旧城", templateDescription: "邻里故事", classicElements: [], pitfalls: [],
    conceptSummary: "邮局", coreImagery: ["信封"], keywords: ["邮筒"], tone: "温情", sourcePrompt: "旧信重逢",
  };
  const options = Array.from({ length: 4 }, (_, i) => ({
    id: String(i), name: "邮路" + i, description: "投递范围", targetLayer: "society",
  }));
  const valid = { options, requirementConflicts: [] };
  const conflict = { options, requirementConflicts: ["不可出现魔法"] };
  for (const [first, second, expectedError] of [
    [{ options }, valid],
    [conflict, valid],
    [conflict, { options }, /缺少创作要求/],
    [{ options: [], requirementConflicts: [] }, conflict, /不可出现魔法/],
    [new Error("transport failure"), null, /transport failure/],
  ]) {
    const messages = [];
    runner.setPromptRunnerStructuredInvokerForTests(async request => {
      const data = messages.length ? second : first;
      messages.push(request.messages.map(m => m.content).join("\n"));
      if (data instanceof Error) throw data;
      return { data, rawContent: JSON.stringify(data), repairUsed: false, repairAttempts: 0, tokenUsage: null };
    });
    const result = generateWorldPropertyOptions(input);
    if (expectedError) await assert.rejects(result, expectedError);
    else assert.equal((await result).length, 4);
    assert.equal(messages.length, second ? 2 : 1);
    assert.doesNotMatch(messages[0], /本次必须严格返回 JSON/);
    if (second) assert.match(messages[1], /本次必须严格返回 JSON/);
    for (const message of messages) assert.ok(message.includes(genreDescription));
  }
});
