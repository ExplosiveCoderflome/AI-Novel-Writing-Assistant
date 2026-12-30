const test = require("node:test");
const assert = require("node:assert/strict");
const { StyleProfileService } = require("../dist/services/styleEngine/StyleProfileService");
const { StyleCompiler } = require("../dist/services/styleEngine/StyleCompiler");
const { collectRuleHighlights } = require("../dist/services/styleEngine/StyleRecommendationService");
const { buildStyleMetadataDigest } = require("../dist/services/styleEngine/styleCreation");
const { buildWriterStyleContractText } = require("../dist/services/styleEngine/styleContractText");
const { ruleText, withRuleSummary } = require("../dist/services/styleEngine/ruleText");
const { getRegisteredPromptAsset } = require("../dist/prompting/registry");
const runner = require("../dist/prompting/core/promptRunner");

const group = { 应该怎么写: "采用办差与行军动线挂载法", 应该避免什么: "避免脱离即时生存危机", 优先保留什么: "后方政治暗箭" };
const profile = {
  narrativeRules: { 推进方式: group, 信息释放: { 载体: "军报" } },
  characterRules: { 行为: { 反应: "拔刀" } },
  languageRules: { 用词: [{ 声音: "急促" }] },
  rhythmRules: { summary: "原摘要", 停顿: { 节点: "鸣金" } },
};

function hasLoneSurrogate(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

test("拆书与简报生成四区均使用已注册单 SystemMessage 资产且无固定 maxTokens", async (t) => {
  const captured = [];
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput, options }) => {
    const rendered = asset.render(promptInput);
    captured.push({ asset, rendered, options });
    return { output: structuredClone(profile) };
  });

  const service = new StyleProfileService();
  const bookResult = await service.generateStructuredStyle(
    { analysisTitle: "测试历史风格样本", name: "测试历史军政写法", sourceText: "片段" },
    {},
  );
  const briefResult = await service.generateStructuredStyleFromBrief(
    { brief: "克制硬朗的行军推进写法", name: "测试简报写法" },
    {},
  );

  assert.equal(captured.length, 2);
  const expectedAssets = [
    ["style.profile.from_book_analysis", "v4"],
    ["style.profile.from_brief", "v3"],
  ];
  for (const [index, [id, version]] of expectedAssets.entries()) {
    const entry = captured[index];
    assert.equal(entry.asset.id, id);
    assert.equal(entry.asset.version, version);
    assert.equal(getRegisteredPromptAsset(id, version), entry.asset);
    assert.equal(entry.rendered.length, 2);
    assert.equal(entry.rendered[0]._getType?.(), "system");
    assert.equal(entry.rendered[1]._getType?.(), "human");
    assert.equal(entry.options?.maxTokens, undefined);
    assert.match(String(entry.rendered[0].content), /summary/);
  }

  for (const result of [bookResult, briefResult]) {
    for (const [key, rules] of Object.entries(profile)) {
      assert.ok(result[key].summary?.trim(), key);
      for (const field in rules) {
        assert.deepEqual(result[key][field], rules[field], `${key}.${field}`);
      }
    }
    assert.equal(result.rhythmRules.summary, "原摘要");
  }
});

test("旧资产经编译到正文合同保留所有分组内容", () => {
  const { contract } = new StyleCompiler().compile({ styleProfile: profile, antiAiRules: [] });
  const text = buildWriterStyleContractText(contract);
  for (const term of ["推进方式", ...Object.keys(group), ...Object.values(group), "军报", "拔刀", "急促", "鸣金"]) {
    assert.ok(text.includes(term), term);
  }
  assert.doesNotMatch(text, /object Object/);
});

test("写法元数据摘要展开嵌套规则字段", () => {
  const digest = buildStyleMetadataDigest({ ruleSet: profile });
  for (const term of ["推进方式", "办差与行军动线挂载法", "军报", "拔刀", "急促", "鸣金"]) {
    assert.ok(digest.includes(term), term);
  }
  assert.doesNotMatch(digest, /object Object/);
});

test("嵌套规则编译对循环、DAG 共享引用、深嵌套与空值边界安全", () => {
  const loop = {};
  loop.self = loop;
  const shared = { 动作: "拔刀" };
  let readableDeep = { 末梢: "深层值" };
  for (let depth = 0; depth < 4; depth += 1) readableDeep = { 层: readableDeep };
  let tooDeep = { 末梢: "超深值" };
  for (let depth = 0; depth < 40; depth += 1) tooDeep = { 层: tooDeep };
  const result = new StyleCompiler().compile({
    styleProfile: {
      narrativeRules: {
        summary: "边界测试",
        循环: loop,
        共享对象: { 甲: shared, 乙: shared },
        共享数组: [shared, shared],
        深嵌套: tooDeep,
        可读深嵌套: readableDeep,
        空对象: {},
        空数组: [],
        空值: null,
        未定义: undefined,
        空白: "   ",
        开关: false,
        次数: 0,
        混合: [null, " ", {}, [], 0, false, { 动作: "拔刀" }],
      },
      characterRules: {},
      languageRules: {},
      rhythmRules: {},
    },
    antiAiRules: [],
  });
  const text = buildWriterStyleContractText(result.contract);
  assert.doesNotMatch(text, /object Object|\bundefined\b|\bnull\b/);
  assert.doesNotMatch(text, /「\s*」|[；、]\s*[；、]/);
  assert.match(text, /甲：动作：拔刀；乙：动作：拔刀/);
  assert.match(text, /动作：拔刀、动作：拔刀/);
  assert.match(text, /深层值/);
  assert.match(text, /拔刀/);
  assert.match(text, /次数：严格保持「0」/);
  assert.match(text, /开关：严格保持「禁止\/关闭」/);
  assert.doesNotMatch(text, /空对象|空数组|空白/);
});

test("StyleCompiler.hasStructuredRuleContent 与空嵌套及语言特化过滤一致", () => {
  const compiler = new StyleCompiler();
  const emptyNestedProfile = {
    narrativeRules: { summary: "仅摘要", 推进方式: { a: "   ", b: null, c: {} }, 列表: [null, " ", {}], 无效数值: Number.NaN },
    characterRules: { 空白组: { x: undefined, y: [] } },
    languageRules: {
      voiceExemplars: ["   "],
      contrastPairs: [{ aiPattern: "   ", preferred: "保留" }],
    },
    rhythmRules: {},
  };
  assert.equal(compiler.compile({ styleProfile: emptyNestedProfile, antiAiRules: [] }).contract.meta.maturity, "summary_only");

  const validNested = { ...emptyNestedProfile, narrativeRules: { summary: "有实值", 推进方式: { a: "目标驱动" } } };
  assert.equal(compiler.compile({ styleProfile: validNested, antiAiRules: [] }).contract.meta.maturity, "structured");

  const validContrast = {
    ...emptyNestedProfile,
    languageRules: { contrastPairs: [{ aiPattern: "他心中一沉", preferred: "他手指停住" }] },
  };
  assert.equal(compiler.compile({ styleProfile: validContrast, antiAiRules: [] }).contract.meta.maturity, "structured");
});

test("collectRuleHighlights 展开嵌套规则与对象数组并遵守上限及跳过语言特化字段", () => {
  const highlights = collectRuleHighlights({
    narrativeRules: { 推进方式: group },
    characterRules: {},
    languageRules: {
      voiceExemplars: ["不要泄漏示范"],
      contrastPairs: [{ aiPattern: "他心中一沉", preferred: "他手指停住" }],
      用词: [{ 声音: "急促" }],
    },
    rhythmRules: {},
  });
  const joined = highlights.join("\n");
  assert.match(joined, /推进方式/);
  assert.match(joined, /采用办差与行军动线挂载法/);
  assert.match(joined, /用词.*声音：急促/);
  assert.doesNotMatch(joined, /voiceExemplars|contrastPairs|他心中一沉|不要泄漏示范|object Object/);

  const capped = collectRuleHighlights({
    narrativeRules: { k1: "v1", k2: "v2", k3: "v3", k4: "v4" },
    characterRules: { k5: "v5", k6: "v6" },
    languageRules: { k7: "v7", k8: "v8" },
    rhythmRules: { k9: "v9" },
  });
  assert.equal(capped.length, 6);
});

test("ruleText 与 withRuleSummary 边界洁净、跳过标准英文键且代理对安全", () => {
  for (const value of [null, undefined, "", "   ", [], {}, [null, undefined, " ", {}, []]]) {
    assert.equal(ruleText(value), "");
  }
  assert.equal(ruleText(0), "0");
  assert.ok(ruleText(false).length > 0);
  assert.ok(ruleText(true).length > 0);
  const loop = {};
  loop.self = loop;
  assert.doesNotThrow(() => ruleText(loop));
  const shared = { 动作: "拔刀" };
  assert.equal(ruleText({ 甲: shared, 乙: shared }), "甲：动作：拔刀；乙：动作：拔刀");
  assert.equal(ruleText([shared, shared]), "动作：拔刀、动作：拔刀");
  let deep = { 末梢: "深层值" };
  for (let depth = 0; depth < 40; depth += 1) deep = { 层: deep };
  assert.doesNotThrow(() => ruleText(deep));

  const summary = withRuleSummary({ 推进方式: group });
  assert.match(summary.summary, /采用办差与行军动线挂载法/);
  assert.ok(Array.from(summary.summary).length <= 100);
  assert.equal(summary.推进方式, group);
  assert.equal(withRuleSummary({ summary: "已有摘要", 推进方式: group }).summary, "已有摘要");
  assert.deepEqual(withRuleSummary({}), {});
  assert.doesNotThrow(() => withRuleSummary({ 循环: loop }));

  // Non-string summary early-returns unchanged.
  const nonStringNumber = { summary: 123, 推进方式: group };
  assert.equal(withRuleSummary(nonStringNumber), nonStringNumber);
  const nonStringObject = { summary: { nested: "x" }, 推进方式: group };
  assert.equal(withRuleSummary(nonStringObject), nonStringObject);

  // Skip standard English schema keys and language special fields.
  const standardOnly = {
    progressionMode: "goal_driven",
    multiPov: false,
    register: "colloquial",
    roughness: 0.7,
    voiceExemplars: ["示例句"],
    contrastPairs: [{ aiPattern: "他心中一沉", preferred: "他手指停住" }],
  };
  assert.equal(withRuleSummary(standardOnly).summary, undefined);

  const mixedWithCustom = {
    ...standardOnly,
    推进方式: { howToWrite: "Keep scenes tight", avoid: "Info dumps" },
    信息释放: { summary: "Reveal through action" },
  };
  const mixedSummary = withRuleSummary(mixedWithCustom).summary;
  assert.equal(mixedSummary, "推进方式：Keep scenes tight；信息释放：Reveal through action");
  assert.doesNotMatch(mixedSummary, /progressionMode|multiPov|register|roughness|voiceExemplars|contrastPairs|aiPattern|preferred/);

  // Surrogate-pair safe truncation for emoji and CJK Extension B.
  for (const ch of ["😀", "𠀀"]) {
    const truncated = withRuleSummary({ 长规则: ch.repeat(120) }).summary;
    assert.ok(truncated.endsWith("…"));
    assert.equal(Array.from(truncated).length, 100);
    assert.equal(hasLoneSurrogate(truncated), false);
  }
});
