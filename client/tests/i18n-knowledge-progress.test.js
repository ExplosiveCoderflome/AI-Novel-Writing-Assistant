import test from "node:test";
import assert from "node:assert/strict";
import { setLocale } from "../src/i18n/index.ts";
import { progressLabel, progressDetail, formatStatus, formatRagJobMeta } from "../src/pages/knowledge/components/knowledgeRagUi.ts";
import {
  localizeConsistencyIssueMessage, localizeConsistencyIssueDetail,
  localizeConsistencyField, parseConsistencyReport,
} from "../src/pages/worlds/worldConsistencyUi.ts";

test("index progress tracks locale changes without altering stored diagnostics", async t => {
  t.after(() => setLocale("zh-CN"));
  const progress = {
    stage: "embedding", label: "生成向量", detail: "原始进度",
    uiDetail: { key: "interaction:indexDetail_vectors", params: { current: 3, total: 4, limit: 2 } },
  };
  await setLocale("en");
  assert.equal(formatStatus("queued"), "Queued");
  assert.equal(progressLabel(progress), "Generating vectors");
  assert.equal(progressDetail(progress), "Generated 3/4 vectors with concurrency 2.");
  assert.match(formatRagJobMeta({ jobType: "rebuild", attempts: 1, maxAttempts: 3 }), /Attempt 1\/3/);
  assert.equal(progressDetail({ ...progress, uiDetail: undefined }), "原始进度");
  assert.equal(progressDetail({ ...progress, uiDetail: { key: "interaction:indexDetail_vectors" } }), "原始进度");
  await setLocale("zh-CN");
  assert.equal(progressLabel(progress), "生成向量");
  assert.match(progressDetail(progress), /已生成 3\/4 个向量/);
  assert.equal(progress.detail, "原始进度");
});

test("world checks translate known rules and preserve model notes in both languages", async t => {
  t.after(() => setLocale("zh-CN"));
  const rule = { source: "rule", code: "CONFLICT_WEAK", severity: "warn" };
  const note = { ...rule, source: "llm", message: "主线诊断", detail: "The river is dry." };
  const report = JSON.stringify({ status: "warn", summary: "检测到 1 个警告项，建议继续修正。" });
  await setLocale("en");
  assert.equal(localizeConsistencyField("conflicts"), "Central conflict");
  assert.match(localizeConsistencyIssueMessage(rule), /central conflict/);
  assert.match(localizeConsistencyIssueDetail(rule) ?? "", /conflict|trigger|escalation/i);
  assert.equal(localizeConsistencyIssueMessage(note), note.message);
  assert.equal(localizeConsistencyIssueDetail(note), note.detail);
  assert.equal(parseConsistencyReport(report, [rule]).summary, "Warnings to review: 1.");
  await setLocale("zh-CN");
  assert.equal(localizeConsistencyField("conflicts"), "核心冲突");
  assert.match(localizeConsistencyIssueMessage(rule), /核心冲突/);
  assert.match(localizeConsistencyIssueDetail(rule) ?? "", /冲突双方/);
  assert.equal(localizeConsistencyIssueMessage(note), note.message);
  assert.equal(localizeConsistencyIssueDetail(note), note.detail);
  assert.equal(parseConsistencyReport(report, [rule]).summary, JSON.parse(report).summary);
});
