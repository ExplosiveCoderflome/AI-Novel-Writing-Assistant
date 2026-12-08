const test = require("node:test");
const assert = require("node:assert/strict");
const { ReferenceStyleBindingService, referenceStylePreset } = require("../dist/services/novel/director/reference/ReferenceStyleBindingService.js");
const { referenceStyleBindingStateKey, settlePendingReferenceStyle } = require("../dist/services/styleEngine/bindings/referenceBindingState.js");

const source = {
  documentId: "original-doc", documentVersion: { content: "拆书关联的原始版本" },
  document: { title: "原书", status: "enabled", activeVersion: { content: "当前版本" } },
};

function fixture({ original = source, profiles = [], queue = [], rejectTask = false, existing = [] } = {}) {
  const settings = new Map();
  const bindings = new Map(existing);
  const created = [], bindingsMade = [], enqueued = [], reads = [];
  const lookup = (records, where) => records.filter((row) => Object.entries(where).every(([key, value]) => (
    !["extractedFeaturesJson", "NOT"].includes(key) && (value?.in ? value.in.includes(row[key]) : row[key] === value)
  )));
  const db = {
    appSetting: {
      findUnique: async ({ where: { key } }) => settings.has(key) ? { value: settings.get(key) } : null,
      upsert: async ({ where: { key }, create, update }) => {
        settings.set(key, settings.has(key) ? update.value ?? settings.get(key) : create.value);
        return { value: settings.get(key) };
      },
      updateMany: async ({ where: { key, value }, data }) => {
        const old = settings.get(key);
        if (!old || (typeof value === "string" ? old !== value : old === value.not)) return { count: 0 };
        settings.set(key, data.value);
        return { count: 1 };
      },
    },
    novel: { findUnique: async () => ({ writingMode: "original", referenceBookAnalysisId: "analysis" }) },
    bookAnalysis: { findUnique: async ({ select }) => { reads.push(select); return original; } },
    styleBinding: { findFirst: async ({ where }) => bindings.has(where.targetId) ? { id: bindings.get(where.targetId) } : null },
    styleProfile: {
      findFirst: async ({ where }) => lookup(profiles, where)[0] ?? null,
      findMany: async ({ where }) => {
        const { NOT, extractedFeaturesJson, ...identity } = where;
        return lookup(profiles, identity).filter(row => row.extractedFeaturesJson);
      },
    },
    styleExtractionTask: {
      findFirst: async ({ where }) => lookup(queue, where).at(-1) ?? null,
      findUnique: async ({ where }) => queue.find(row => row.id === where.id) ?? null,
    },
    $transaction: async (run) => run(db),
  };
  const service = new ReferenceStyleBindingService(db, {
    createManualProfile: async input => {
      created.push(input);
      const profile = { ...input, id: "derived", status: "active" };
      profiles.unshift(profile);
      return profile;
    },
  }, {
    createTask: async input => {
      if (rejectTask) throw new Error("queue unavailable");
      enqueued.push(input);
      const task = { ...input, id: input.taskId, status: "queued" };
      queue.push(task);
      return task;
    },
  }, {
    ensureNovelDefault: async (novelId, id, tx) => {
      assert.equal(tx, db);
      if (!bindings.has(novelId)) {
        bindings.set(novelId, id);
        bindingsMade.push([novelId, id]);
      }
    },
  });
  return { service, db, profiles, bindings, bindingsMade, created, enqueued, reads, settings,
    launch: (input = {}) => service.scheduleOrBindForNovel({ novelId: "novel", referenceBookAnalysisId: "analysis", ...input }) };
}

function profile(data) {
  return { status: "active", sourceType: "from_knowledge_document", sourceRefId: "original-doc", antiAiBindings: [], ...data };
}

test("automatic styles reuse only balanced or transfer and leave explicit and existing selections alone", async () => {
  assert.equal(referenceStylePreset("same_genre_skeleton"), "balanced");
  assert.equal(referenceStylePreset("structure_only"), "transfer");
  assert.equal(referenceStylePreset(), "balanced");
  for (const [closenessMode, preset] of [["same_genre_skeleton", "balanced"], ["structure_only", "transfer"]]) {
    const f = fixture({ profiles: [profile({ id: "exact", selectedExtractionPresetKey: preset })], existing: [["manual", "chosen"]] });
    await f.launch({ closenessMode });
    assert.deepEqual(f.bindingsMade, [["novel", "exact"]]);
    assert.deepEqual(f.created, []);
    assert.deepEqual(f.enqueued, []);
    await f.launch({ novelId: "manual", closenessMode });
    await f.launch({ novelId: "explicit", styleProfileId: "chosen" });
    await f.launch({ novelId: "continue", writingMode: "continuation" });
    await f.launch({ novelId: "original", referenceBookAnalysisId: null });
    assert.equal(f.reads.length, 1);
    assert.equal(f.bindings.get("manual"), "chosen");
    assert.deepEqual(f.bindingsMade, [["novel", "exact"]]);
  }
});

test("cross-preset derivation rebuilds rules from structured features without asking the model", async () => {
  const f = fixture({ profiles: [
    profile({ id: "invalid", selectedExtractionPresetKey: "imitate", extractedFeaturesJson: "{}" }),
    profile({ id: "related", selectedExtractionPresetKey: "balanced", extractedFeaturesJson: JSON.stringify([
      { id: "cadence", group: "language", label: "口语停顿", description: "用口语停顿推进对话", transferability: 0.9,
        fingerprintRisk: 0.2, keepRulePatch: { languageRules: { sentenceLength: "短句为主" } } },
      { id: "fingerprint", group: "language", label: "原作口癖", description: "复用独特口癖", transferability: 0.2,
        fingerprintRisk: 0.95, keepRulePatch: { languageRules: { voiceExemplars: ["原文示例"] } } },
    ]) }),
  ] });
  await f.launch({ closenessMode: "structure_only" });
  const [created] = f.created;
  assert.equal(created.name, "《原书》· 仿写写法（写法迁移）");
  assert.equal(created.selectedExtractionPresetKey, "transfer");
  assert.deepEqual(created.languageRules, { sentenceLength: "短句为主" });
  assert.deepEqual(created.extractedFeatures.map(item => [item.selectedDecision, item.enabled]), [["keep", true], ["remove", false]]);
  assert.equal(created.sourceContent, undefined);
  assert.deepEqual(f.enqueued, []);
  assert.deepEqual(f.bindingsMade, [["novel", "derived"]]);
});

test("first opening enqueues a single sample task and the chapter fallback binds an available profile once", async () => {
  const f = fixture();
  await Promise.all([f.launch({ provider: "openai", model: "opening", closenessMode: "structure_only" }),
    f.launch({ novelId: "another", closenessMode: "structure_only" })]);
  assert.equal(f.enqueued.length, 1);
  const [task] = f.enqueued;
  assert.equal(task.sourceType, "from_knowledge_document");
  assert.equal(task.sourceRefId, "original-doc");
  assert.equal(task.sourceProcessingMode, "representative_sample");
  assert.equal(task.presetKey, "transfer");
  assert.equal(task.sourceText, source.documentVersion.content);
  assert.deepEqual(f.bindingsMade, []);
  await f.service.tryBindExistingReadyProfile("novel");
  assert.equal(f.enqueued.length, 1);
  assert.deepEqual(f.bindingsMade, []);
  f.profiles.push(profile({ id: "extracted", selectedExtractionPresetKey: "transfer" }));
  await Promise.all([f.service.tryBindExistingReadyProfile("novel"), f.service.tryBindExistingReadyProfile("novel")]);
  assert.deepEqual(f.bindingsMade, [["novel", "extracted"]]);
  f.bindings.delete("novel");
  await f.service.tryBindExistingReadyProfile("novel");
  await f.launch({ closenessMode: "structure_only" });
  assert.equal(f.bindings.has("novel"), false);
  const latestRead = f.reads.at(-1);
  assert.equal(latestRead.documentVersion, undefined, "writing never fetches the original prose");
});

test("a manual replacement or unlink settles pending work before it can bind", async () => {
  const f = fixture();
  await f.launch();
  f.bindings.set("novel", "manual");
  await settlePendingReferenceStyle(f.db, "novel");
  f.bindings.delete("novel");
  f.profiles.push(profile({ id: "extracted", selectedExtractionPresetKey: "balanced" }));
  await f.service.tryBindExistingReadyProfile("novel");
  assert.equal(f.settings.get(referenceStyleBindingStateKey("novel")), "settled");
  assert.deepEqual(f.bindingsMade, []);
});

test("unavailable source and queue errors only warn", async (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  const missing = fixture({ original: null });
  await missing.launch();
  assert.deepEqual(missing.enqueued, []);
  const failed = fixture({ rejectTask: true });
  await failed.launch();
  await failed.service.tryBindExistingReadyProfile("novel");
  assert.deepEqual(failed.bindingsMade, []);
  assert.equal(warnings.mock.callCount(), 2);
});
