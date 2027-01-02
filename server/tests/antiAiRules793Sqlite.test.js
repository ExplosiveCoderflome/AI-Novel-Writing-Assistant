require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { prisma } = require("../dist/db/prisma");
const { AntiAiRuleService } = require("../dist/services/styleEngine/AntiAiRuleService");
const { StyleRuntimeResolver } = require("../dist/services/styleEngine/StyleRuntimeResolver");
const { StyleProfileService } = require("../dist/services/styleEngine/StyleProfileService");
const { ensureStyleEngineSeedData } = require("../dist/services/styleEngine/StyleEngineSeedService");
const prompts = require("../dist/prompting/core/promptRunner");
const { applyAcceptanceStyleContext } = require("../dist/services/novel/runtime/acceptance");
const { runtimeCompiledStylePromptBlocksSchema } = require("@ai-novel/shared/types/chapterRuntime/styleSchemas");

let server;
let url;
const patterns = Array.from({ length: 14 }, (_, i) => "cue-" + i);
const fields = { name: "Custom rule", description: "Use a concrete action", type: "risk", severity: "medium",
  autoRewrite: true, detectPatterns: patterns, promptInstruction: "Old instruction", rewriteSuggestion: "Old advice" };
async function call(path, body, expected = 200, method = "POST") {
  const response = await fetch(url + path, { method, headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const value = await response.json();
  assert.equal(response.status, expected, JSON.stringify(value).slice(0, 350));
  return value;
}
test.before(async () => {
  await ensureStyleEngineSeedData();
  server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port + "/api";
});
test.after(async () => {
  server?.close();
  await prisma.$disconnect();
});

test("#795 clearing optional text persists null and toggles leave omitted fields alone", async () => {
  const created = await call("/anti-ai-rules", { ...fields, key: "clear-text" }, 201);
  const path = "/anti-ai-rules/" + created.data.id;
  const toggled = await call(path, { enabled: false }, 200, "PUT");
  assert.equal(toggled.data.promptInstruction, fields.promptInstruction);
  assert.equal(toggled.data.rewriteSuggestion, fields.rewriteSuggestion);
  const cleared = await call(path, { promptInstruction: null, rewriteSuggestion: "   ", detectPatterns: [] }, 200, "PUT");
  assert.equal(cleared.data.promptInstruction, null);
  assert.equal(cleared.data.rewriteSuggestion, null);
  assert.deepEqual(cleared.data.detectPatterns, []);
  const stored = await prisma.antiAiRule.findUnique({ where: { id: created.data.id } });
  assert.equal(stored.promptInstruction, null);
  assert.equal(stored.rewriteSuggestion, null);
  const blank = await call("/anti-ai-rules", { ...fields, key: "blank-text", promptInstruction: " ", rewriteSuggestion: null }, 201);
  assert.equal(blank.data.promptInstruction, null);
  assert.equal(blank.data.rewriteSuggestion, null);
});

test("#796 duplicate create and missing update are localized conflicts, never server errors", async () => {
  const rule = { ...fields, key: "unique-id" };
  await call("/anti-ai-rules", rule, 201);
  assert.equal((await call("/anti-ai-rules", rule, 409)).uiMessage.key, "serviceErrors:antiAiRuleKeyTaken");
  assert.equal((await call("/anti-ai-rules/missing", { enabled: false }, 404, "PUT")).uiMessage.key,
    "serviceErrors:antiAiRuleNotFound");
});

test("#796 built-in keys survive legacy edits, direct updates and AI draft optimization", async () => {
  const rule = await prisma.antiAiRule.findFirstOrThrow({ where: { key: { startsWith: "en-" } } });
  const path = "/anti-ai-rules/" + rule.id;
  const saved = await call(path, { key: "different", name: "Edited name" }, 200, "PUT");
  assert.equal(saved.data.key, rule.key);
  assert.equal(saved.data.name, "Edited name");
  await call(path, { key: "rename-only" }, 400, "PUT");
  const svc = new AntiAiRuleService();
  assert.equal((await svc.updateRule(rule.id, { key: "different", enabled: true })).key, rule.key);
  assert.equal(await svc.resolveDraftKey({ mode: "improve", currentRule: rule }), rule.key);
});

test("#793 and #794 English profile previews match effective rules and preserve all cues through acceptance", async (t) => {
  const rule = await new AntiAiRuleService().createRule({ ...fields, key: "neutral-custom", globalBaselineEnabled: true });
  await prisma.antiAiRule.update({ where: { id: rule.id }, data: { promptInstruction: "  " } });
  const profile = { id: "custom-profile", name: "Test", narrativeRules: {}, languageRules: {},
    characterRules: {}, rhythmRules: {}, sourceRefId: null, antiAiRules: [] };
  t.mock.method(StyleProfileService.prototype, "getProfileById", async () => profile);
  const input = { styleProfileId: profile.id, writingLanguage: "en" };
  const effective = (await call("/anti-ai-rules/effective?writingLanguage=en", null, 200, "GET")).data;
  const expected = effective.effectiveRules.map(item => item.rule.id).sort();
  assert.ok(expected.includes(rule.id));
  const resolver = new StyleRuntimeResolver();
  const direct = await resolver.resolve(input);
  assert.deepEqual(direct.antiAiRules.map(item => item.id).sort(), expected);
  const ids = async args => (await resolver.resolve(args)).antiAiRules.map(item => item.id).sort();
  assert.notDeepEqual(await ids({ styleProfileId: profile.id }), expected);
  await prisma.novel.create({ data: { id: "english-novel", title: "Test", writingLanguage: "en" } });
  assert.deepEqual(await ids({ ...input, writingLanguage: "zh-CN", novelId: "english-novel" }), expected);
  const scoped = { novelId: "english-novel", writingLanguage: "zh-CN" };
  assert.deepEqual(await ids(scoped), expected);
  const novelEffective = (await call("/anti-ai-rules/effective?novelId=english-novel&writingLanguage=zh-CN", null, 200, "GET")).data;
  assert.deepEqual(novelEffective.effectiveRules.map(item => item.rule.id).sort(), expected);
  const compiledBlocks = runtimeCompiledStylePromptBlocksSchema.parse(direct.context.compiledBlocks);
  const blocks = applyAcceptanceStyleContext({ postGenerationStyleReviewEnabled: true, styleContext: { compiledBlocks } }, []);
  assert.deepEqual(compiledBlocks.contract.meta.antiAiRulePolicies.find(item => item.id === rule.id).detectPatterns, patterns);
  assert.match(JSON.stringify(blocks), /cue-13/);
  const captured = [];
  t.mock.method(prompts, "runTextPrompt", async request => { captured.push(request); return { output: "He paused." }; });
  t.mock.method(prompts, "runStructuredPrompt", async request => {
    captured.push(request);
    if (request.asset.id === "style.rewrite") return { output: { strategy: "patch_first", summary: "No edits",
      requiresFullRewrite: false, patches: [] } };
    return { output: { riskScore: 40, summary: "Check", violations: [{ ruleId: rule.id, ruleName: rule.name,
      ruleType: "risk", layer: "surface", excerpt: "He paused.", canAutoRewrite: true, suggestion: "Tighten." }] } };
  });
  const trial = await call("/style-profiles/custom-profile/test-write", { mode: "generate", topic: "The arrival", writingLanguage: "en" });
  assert.deepEqual(trial.data.compiledBlocks.appliedRuleIds.sort(), expected);
  const body = { ...input, content: "He paused. He waited.", trustedReport: { violations: [] } };
  const checked = await call("/style-detection/check", body);
  assert.deepEqual(checked.data.appliedRuleIds.sort(), expected);
  await call("/style-detection/rewrite", body);
  assert.deepEqual(captured.map(item => item.asset.id), ["style.generate", "style.detection", "style.detection", "style.rewrite"]);
  for (const request of captured) assert.equal(request.options.writingLanguage, "en");
  const catalog = captured[1].promptInput.antiRuleCatalogText;
  assert.match(catalog, /Use a concrete action/);
  for (const cue of patterns) assert.ok(catalog.includes(cue));
  assert.deepEqual(captured[2].promptInput.allowedRuleIds.slice().sort(), expected);
  assert.match(captured[3].promptInput.styleContractText, /cue-13/);
  const rendered = captured[0].asset.render(captured[0].promptInput, { writingLanguage: "en" });
  assert.match(rendered.map(item => item.content).join(" "), /English/);
  assert.doesNotMatch(rendered[0].content, /所有内容必须使用简体中文/);
  assert.match(rendered[1].content, /The arrival/);
  const revise = { ...captured[0].promptInput, mode: "rewrite", sourceText: "Keep this line." };
  for (const writingLanguage of ["zh-CN", "en"]) {
    const messages = captured[0].asset.render(revise, { writingLanguage });
    assert.match(messages[1].content, /Keep this line/);
    assert.doesNotMatch(messages[1].content, /The arrival/);
    assert.match(messages[0].content, writingLanguage === "en" ? /English/ : /简体中文/);
  }
  await call("/style-detection/check", { ...body, writingLanguage: "invalid" }, 400);
});

test("#793 preview rules fall back to the description and keep every reference without matching text locally", () => {
  const { buildAntiAiRuleCatalogText, buildAntiAiRuleDirectiveText } = require("../dist/services/styleEngine/antiAiPreviewRules");
  for (const render of [buildAntiAiRuleCatalogText, buildAntiAiRuleDirectiveText]) {
    const text = render([{ ...fields, id: "manual", promptInstruction: "  " }]);
    assert.ok(text.includes(fields.description));
    assert.ok(text.includes("cue-13"));
  }
});

test("#794 empty scope and explicit rule identities keep language and rewrite permission", async t => {
  const empty = await call("/style-detection/check", { content: "Text", writingLanguage: "en" });
  assert.match(empty.data.summary, /not checked/);
  const svc = new AntiAiRuleService();
  const allowed = await svc.createRule({ ...fields, key: "allowed-id" });
  const denied = await svc.createRule({ ...fields, key: "denied-id", autoRewrite: false });
  t.mock.method(prompts, "runStructuredPrompt", async () => ({ output: {
    riskScore: 40, summary: "Review", violations: [{ ruleId: denied.id, ruleName: allowed.name,
      ruleType: "risk", layer: "surface", excerpt: "Text", canAutoRewrite: true, suggestion: "Tighten." }],
  } }));
  const checked = await call("/style-detection/check", { content: "Text", writingLanguage: "en",
    previewAntiAiRuleIds: [allowed.id, denied.id] });
  assert.equal(checked.data.violations[0].ruleId, denied.id);
  assert.equal(checked.data.canAutoRewrite, false);
});
