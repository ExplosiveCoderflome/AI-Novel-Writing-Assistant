const test = require("node:test");
const assert = require("node:assert/strict");
const { runStructuredPrompt, streamStructuredPrompt, streamTextPrompt, setPromptRunnerStructuredInvokerForTests, setPromptRunnerLLMFactoryForTests } = require("../dist/prompting/core/promptRunner");
const { prepareEffectivePromptExecution } = require("../dist/prompting/execution");
const { withFrozenNovelWritingLanguage } = require("../dist/prompting/execution/writingLanguage");
const { novelFramingSuggestionPrompt } = require("../dist/prompting/prompts/novel/framing.prompts");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts");
const { promptSlotOverrideService } = require("../dist/prompting/slots/PromptSlotOverrideService");
const { promptTemplateOverrideService } = require("../dist/prompting/templates/PromptTemplateOverrideService");

const original = "作者原文 A-713：灯塔未熄。";
const asWire = messages => messages.map(m => ({ role: m.type, content: m.content }));
const labels = { en: "Authoritative novel writing language: English", "zh-CN": "作品创作语言：简体中文" };

test("both writing languages pass identical schema, raw sources and selected output through the same structured planner", async t => {
  const calls = [];
  const output = { targetAudience: "Readers of maritime mysteries", commercialTags: ["harbor", "tides", "search"],
    competingFeel: "A quiet coastal mystery", bookSellingPoint: "The beacon never sleeps", first30ChapterPromise: "Reveal the keeper's secret" };
  setPromptRunnerStructuredInvokerForTests(async request => {
    calls.push(request);
    return { data: output, rawContent: JSON.stringify(output), repairUsed: false, repairAttempts: 0, tokenUsage: null };
  });
  t.after(() => setPromptRunnerStructuredInvokerForTests());
  for (const writingLanguage of ["en", "zh-CN"]) {
    const request = { asset: novelFramingSuggestionPrompt, promptInput: { inputSummary: original }, options: { writingLanguage } };
    const expected = await prepareEffectivePromptExecution(request);
    const result = await runStructuredPrompt(request);
    const actual = calls.at(-1);
    assert.equal(actual.schema, novelFramingSuggestionPrompt.outputSchema);
    assert.deepEqual(asWire(actual.messages), asWire(expected.messages));
    assert.ok(actual.messages[0].content.includes(labels[writingLanguage]));
    assert.ok(asWire(actual.messages).some(message => String(message.content).includes(original)));
    assert.deepEqual(result.output, output);
  }
  assert.equal(calls.length, 2);
  function withoutWritingRule(call, language) {
    const [system, ...rest] = asWire(call.messages);
    const boundary = system.content.lastIndexOf("\n\n" + labels[language]);
    assert.ok(boundary > 0, "the original system instruction must precede the protected writing rule");
    return [{ ...system, content: system.content.slice(0, boundary) }, ...rest];
  }
  assert.deepEqual(withoutWritingRule(calls[0], "en"), withoutWritingRule(calls[1], "zh-CN"));
});

test("the frozen director language covers preflight and the actual writer stream, including historical runs", async t => {
  const slots = t.mock.method(promptSlotOverrideService, "resolveForRuntime", async () => ({ appendBlocks: [] }));
  t.mock.method(promptTemplateOverrideService, "getActiveCustomTemplate", async () => null);
  const received = [];
  setPromptRunnerLLMFactoryForTests(async () => ({
    async *stream(messages) { received.push(asWire(messages)); yield { content: original }; },
  }));
  t.after(() => setPromptRunnerLLMFactoryForTests());
  const request = {
    asset: chapterWriterPrompt, promptInput: { novelTitle: "原名", chapterTitle: "旧港", chapterOrder: 1 },
    contextBlocks: chapterWriterPrompt.contextPolicy.requiredGroups.map(group => ({
      id: group, group, priority: 100, required: true, estimatedTokens: 20, content: group + ": " + original,
    })), options: { novelId: "frozen-book" },
  };
  for (const snapshot of ["en", undefined]) {
    await withFrozenNovelWritingLanguage("frozen-book", snapshot, async () => {
      const expected = await prepareEffectivePromptExecution(request);
      const streamed = await streamTextPrompt(request);
      for await (const _ of streamed.stream) { }
      assert.equal((await streamed.complete).output, original);
      assert.deepEqual(received.at(-1), asWire(expected.messages));
      assert.ok(received.at(-1)[0].content.includes(labels[snapshot ?? "zh-CN"]));
      assert.ok(JSON.stringify(received.at(-1)).includes(original));
    });
  }
  assert.equal(received.length, 2);
  assert.equal(slots.mock.callCount(), 4);
});

test("the actual second model stream reconstructs missing JSON fields in the selected language without sending the whole source again", async t => {
  const full = { targetAudience: "Readers of maritime mysteries", commercialTags: ["harbor", "tides", "search"],
    competingFeel: "A quiet coastal mystery", bookSellingPoint: "The beacon never sleeps", first30ChapterPromise: "Reveal the keeper's secret" };
  const incomplete = { ...full }; delete incomplete.bookSellingPoint;
  const wire = [];
  const client = data => ({ async *stream(messages) {
    wire.push(asWire(messages));
    yield { content: JSON.stringify(data) };
  } });
  setPromptRunnerLLMFactoryForTests(async () => client(incomplete));
  t.after(() => setPromptRunnerLLMFactoryForTests());
  t.mock.method(require("../dist/llm/factory"), "getLLM", async () => client(full));
  for (const language of ["en", "zh-CN"]) {
    wire.length = 0;
    const result = await streamStructuredPrompt({ asset: novelFramingSuggestionPrompt, promptInput: { inputSummary: original },
      options: { writingLanguage: language, provider: "deepseek", model: "test" } });
    for await (const _ of result.stream) { }
    assert.deepEqual((await result.complete).output, full);
    assert.equal(wire.length, 2);
    assert.ok(wire[0][0].content.includes(labels[language]));
    assert.ok(wire[1][0].content.includes(language === "en" ? "Use English for natural-language text" : "需要补写的自然语言内容使用简体中文"));
    const raw = JSON.stringify(wire[1]);
    assert.ok(raw.includes("bookSellingPoint") && raw.includes(full.first30ChapterPromise));
    assert.equal(raw.includes(original), false);
  }
});

test("each pre-book inspiration endpoint forwards the chosen language, and state extraction resolves the saved book", async t => {
  const { novelDirectorIdeaInspirationService: inspiration } = require("../dist/services/novel/director/idea/NovelDirectorIdeaInspirationService");
  const { novelDirectorIdeaConstellationService: constellation } = require("../dist/services/novel/director/idea/NovelDirectorIdeaConstellationService");
  const { extractSnapshotWithAI } = require("../dist/services/state/stateSnapshotExtraction");
  const { prisma } = require("../dist/db/prisma");
  const reads = [];
  const originalFind = prisma.novel.findUnique;
  prisma.novel.findUnique = async ({ where }) => { reads.push(where.id); return { writingLanguage: "en" }; };
  t.after(() => { prisma.novel.findUnique = originalFind; });
  const calls = [];
  const stop = new Error("Captured request before inference");
  setPromptRunnerStructuredInvokerForTests(async request => {
    calls.push(request);
    if (request.label.startsWith("state.")) return { data: { summary: "The light remains." },
      rawContent: '{"summary":"The light remains."}', repairUsed: false, repairAttempts: 0, tokenUsage: null };
    throw stop;
  });
  t.after(() => setPromptRunnerStructuredInvokerForTests());
  for (const writingLanguage of ["en", "zh-CN"]) {
    const input = { writingLanguage, selectedOptions: [{ category: "protagonist", label: original, hint: "Keep this fact." }] };
    for (const invoke of [() => inspiration.generate(input), () => constellation.generateOptions(input), () => constellation.compose(input)]) {
      const before = calls.length;
      await assert.rejects(invoke);
      assert.ok(calls.length > before);
      for (const request of calls.slice(before)) assert.ok(request.messages[0].content.includes(labels[writingLanguage]));
    }
  }
  assert.deepEqual(reads, []);
  const snapshot = await extractSnapshotWithAI({ novelId: "english-novel", chapter: { id: "ch", title: original, order: 1, expectation: null },
    content: original, characters: [], summaryRow: null, factRows: [], timelineRows: [], previousSnapshot: null, options: {} });
  assert.equal(snapshot.summary, "The light remains.");
  assert.deepEqual(reads, ["english-novel"]);
  assert.ok(calls.at(-1).messages[0].content.includes(labels.en));
  assert.ok(calls.at(-1).messages.some(message => String(message.content).includes(original)));
});

test("legacy task language remains frozen across book edits and malformed historical seed payloads", async t => {
  const { resolveNovelWritingLanguage } = require("../dist/prompting/execution/writingLanguage");
  const { prisma } = require("../dist/db/prisma");
  const findTask = prisma.novelWorkflowTask.findUnique;
  const findBook = prisma.novel.findUnique;
  let seed = '{"directorInput":{"writingLanguage":"en"}}';
  prisma.novelWorkflowTask.findUnique = async () => ({ lane: "auto_director", novelId: "n", seedPayloadJson: seed });
  prisma.novel.findUnique = async () => { throw Error("Frozen task must not consult current book language"); };
  t.after(() => { prisma.novelWorkflowTask.findUnique = findTask; prisma.novel.findUnique = findBook; });
  assert.equal(await resolveNovelWritingLanguage({ novelId: "n", taskId: "t", writingLanguage: "zh-CN" }), "en");
  for (seed of [null, "broken", "null", "[]", "{}"])
    assert.equal(await resolveNovelWritingLanguage({ novelId: "n", taskId: "t", writingLanguage: "en" }), "zh-CN");
});

test("English book titles use structured hook variety and skip the Chinese sentence-pattern gate", async t => {
  const { titleGenerationService } = require("../dist/services/title/TitleGenerationService");
  t.mock.method(require("../dist/llm/factory"), "resolveLLMClientOptions", async () => ({}));
  const names = ["Salt on the Window", "The Last Keeper", "Borrowed Skies", "A Winter Debt", "The Narrow Bridge", "Dawn Watch"];
  const hooks = ["identity_gap", "abnormal_situation", "power_mutation", "rule_hook", "direct_conflict", "high_concept"];
  const styles = ["literary", "conflict", "suspense", "high_concept"];
  const titles = names.map((title, i) => ({ title, clickRate: 88, hookType: hooks[i], style: styles[i % styles.length], angle: "missing key", reason: "The tide will return." }));
  let attempts = 0;
  setPromptRunnerStructuredInvokerForTests(async request => {
    attempts++;
    assert.ok(request.messages[0].content.includes("distinct hookType"));
    return { data: { titles }, rawContent: JSON.stringify({ titles }), repairUsed: false, repairAttempts: 0, tokenUsage: null };
  });
  t.after(() => setPromptRunnerStructuredInvokerForTests());
  const batch = await titleGenerationService.generateTitleIdeas({ mode: "brief", brief: original, count: names.length, writingLanguage: "en" });
  assert.equal(attempts, 1);
  assert.deepEqual(batch.titles.map(item => item.title), names);
});
