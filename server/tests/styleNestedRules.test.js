const test = require("node:test");
const assert = require("node:assert/strict");
const { StyleProfileService } = require("../dist/services/styleEngine/StyleProfileService");
const { StyleCompiler } = require("../dist/services/styleEngine/StyleCompiler");
const { buildStyleMetadataDigest } = require("../dist/services/styleEngine/styleCreation");
const { buildWriterStyleContractText } = require("../dist/services/styleEngine/styleContractText");
const runner = require("../dist/prompting/core/promptRunner");

const group = { 应该怎么写: "采用办差与行军动线挂载法", 应该避免什么: "避免脱离即时生存危机", 优先保留什么: "后方政治暗箭" };
const profile = {
  narrativeRules: { 推进方式: group, 信息释放: { 载体: "军报" } },
  characterRules: { 行为: { 反应: "拔刀" } },
  languageRules: { 用词: [{ 声音: "急促" }] },
  rhythmRules: { summary: "原摘要", 停顿: { 节点: "鸣金" } },
};

test("拆书生成四区提示与归一化保留原字段及已有摘要", async (t) => {
  let messages = "";
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    messages = asset.render(promptInput).map((message) => message.content).join("\n");
    return { output: structuredClone(profile) };
  });
  const result = await new StyleProfileService().generateStructuredStyle(
    { analysisTitle: "测试历史风格样本", name: "测试历史军政写法", sourceText: "片段" },
    {},
  );
  for (const [key, rules] of Object.entries(profile)) {
    assert.ok(result[key].summary?.trim(), key);
    for (const field in rules) {
      assert.deepEqual(result[key][field], rules[field], `${key}.${field}`);
    }
  }
  assert.equal(result.rhythmRules.summary, "原摘要");
  assert.match(messages, /summary/);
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

test("嵌套规则编译对循环、深嵌套与空值边界安全", () => {
  const loop = {};
  loop.self = loop;
  let readableDeep = { 末梢: "深层值" };
  for (let depth = 0; depth < 4; depth += 1) readableDeep = { 层: readableDeep };
  let tooDeep = { 末梢: "超深值" };
  for (let depth = 0; depth < 40; depth += 1) tooDeep = { 层: tooDeep };
  const result = new StyleCompiler().compile({
    styleProfile: {
      narrativeRules: {
        summary: "边界测试",
        循环: loop,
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
  assert.match(text, /深层值/);
  assert.match(text, /拔刀/);
  assert.match(text, /次数：严格保持「0」/);
  assert.match(text, /开关：严格保持「禁止\/关闭」/);
  assert.doesNotMatch(text, /空对象|空数组|空白/);
});

test("ruleText 与 withRuleSummary 边界洁净且环安全", () => {
  const { ruleText, withRuleSummary } = require("../dist/services/styleEngine/ruleText");
  for (const value of [null, undefined, "", "   ", [], {}, [null, undefined, " ", {}, []]]) {
    assert.equal(ruleText(value), "");
  }
  assert.equal(ruleText(0), "0");
  assert.ok(ruleText(false).length > 0);
  assert.ok(ruleText(true).length > 0);
  const loop = {};
  loop.self = loop;
  assert.doesNotThrow(() => ruleText(loop));
  let deep = { 末梢: "深层值" };
  for (let depth = 0; depth < 40; depth += 1) deep = { 层: deep };
  assert.doesNotThrow(() => ruleText(deep));
  const summary = withRuleSummary({ 推进方式: group });
  assert.match(summary.summary, /采用办差与行军动线挂载法/);
  assert.ok(summary.summary.length <= 100);
  assert.equal(summary.推进方式, group);
  assert.equal(withRuleSummary({ summary: "已有摘要", 推进方式: group }).summary, "已有摘要");
  assert.deepEqual(withRuleSummary({}), {});
  assert.doesNotThrow(() => withRuleSummary({ 循环: loop }));
});
