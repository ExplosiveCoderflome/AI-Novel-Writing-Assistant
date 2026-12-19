import assert from "node:assert/strict";
import test from "node:test";
import {
  actionFeedback, authorFeedback, authorText, createUiMessageError, presentUiFeedback, setLocale,
} from "../src/i18n/index.ts";

test("stored author feedback, action counts and errors follow the active UI language", async t => {
  t.after(() => setLocale("zh-CN"));
  await setLocale("zh-CN");
  const result = actionFeedback({ message: "Timeline synced." }, authorFeedback("timelineSynced", { total: 3 }));
  const error = createUiMessageError(authorFeedback("openingEmpty"));
  assert.match(presentUiFeedback(result), /新增 3 条/);
  assert.match(error.message, /未返回候选/);
  await setLocale("en");
  assert.equal(presentUiFeedback(result), "Character timeline synced. New entries added: 3.");
  assert.match(error.message, /without returning suggestions/);
  assert.equal(authorText("refineChapter", { field: "goal", chapter: 2, title: "火车站" }),
    "Use AI to revise the goal for Chapter 2, “火车站”?");
  assert.equal(presentUiFeedback(actionFeedback({ uiMessage: { key: "future:unknown" }, message: "原始详情" },
    authorFeedback("volumeDraft"))), "原始详情");
  assert.equal(presentUiFeedback(new Error("上游诊断 123")), "上游诊断 123");
});
