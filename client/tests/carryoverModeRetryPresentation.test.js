import assert from "node:assert/strict";
import test from "node:test";
import { presentApiError, setLocale } from "../src/i18n/index.ts";

test("承接方案校验失败在两种语言均显示明确缺项与重新生成建议", async (t) => {
  t.after(() => setLocale("zh-CN"));
  const cases = [
    ["en", "invalidAdaptationPlan", /hooks.*conflict loops.*payoff pacing.*conversion plan.*chapters 1–3.*regenerate/i],
    ["zh-CN", "invalidAdaptationPlan", /钩子.*冲突循环.*爽点节奏.*新书转换方案.*前三章.*重新生成/],
    ["en", "invalidContinuationPlan", /final character states.*unresolved threads.*chapters 1–3.*regenerate/i],
    ["zh-CN", "invalidContinuationPlan", /终局人物状态.*未完线索.*前三章.*重新生成/],
    ["en", "incompleteCarryoverPlan", /carryover plan is incomplete.*regenerate/i],
    ["zh-CN", "incompleteCarryoverPlan", /承接方案字段不完整.*重新生成/],
  ];
  for (const [locale, key, expected] of cases) {
    await setLocale(locale);
    const result = presentApiError(422, { uiMessage: { key: `writingFormula:presentation.${key}` } });
    assert.match(result.title, expected, `${locale}:${key}`);
  }
});
