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
