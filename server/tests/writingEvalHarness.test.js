require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const test = require("node:test");
const { runEvaluation } = require("../scripts/writing-eval/run.cjs");
const { compareEvaluationRuns, renderComparisonMarkdown } = require("../scripts/writing-eval/compare.cjs");
const { renderMarkdownReport, sanitizeReportText } = require("../scripts/writing-eval/report.cjs");
const { buildFiveModeComparisonPacket, renderBlindReviewMarkdown } = require("../scripts/writing-eval/compare-modes.cjs");

const SERVER_ROOT = path.resolve(__dirname, "..");

function stripVolatileFields(result) {
  return {
    ...result,
    cases: result.cases.map(({ durationMs: _d, ...rest }) => rest),
  };
}

test("F1.1 writing-eval: rain-mailbox runs offline deterministically and reports unknown cost & untested reader", async () => {
  const first = await runEvaluation({ mode: "offline", case: "rain-mailbox" });
  const second = await runEvaluation({ mode: "offline", case: "rain-mailbox" });

  assert.equal(first.summary.total, 1);
  assert.equal(first.summary.passed, 1);
  assert.equal(first.summary.failed, 0);
  assert.equal(first.summary.costStatus, "unknown");
  assert.equal(first.summary.readerEvaluationStatus, "未测");
  assert.equal(first.cases[0].transportCallCount, 2);
  assert.deepEqual(stripVolatileFields(first), stripVolatileFields(second));

  const md = renderMarkdownReport(first);
  assert.ok(md.includes("rain-mailbox"));
  assert.ok(md.includes("unknown"));
  assert.ok(md.includes("未测"));
});

test("F1.1 writing-eval: intentional future-secret leak fails contract assertion", async () => {
  const leaked = await runEvaluation({ mode: "offline", case: "rain-mailbox", injectFutureLeak: true });
  assert.equal(leaked.summary.failed, 1);
  assert.equal(leaked.cases[0].status, "failed");
  const leakCheck = leaked.cases[0].contractChecks.find((c) => c.name === "no_future_marker_leakage");
  assert.ok(leakCheck);
  assert.equal(leakCheck.passed, false);
  assert.ok(leakCheck.detail.includes("RAIN_SECRET_20"));
});

test("F1.1 + D6 writing-eval: --case all runs full E01-E15 offline and compare + A-E blind-review harness work cleanly", async () => {
  const allResult = await runEvaluation({ mode: "offline", case: "all" });
  assert.equal(allResult.summary.total, 15);
  assert.equal(allResult.summary.passed, 15);
  assert.equal(allResult.summary.failed, 0);

  const leakedAll = await runEvaluation({ mode: "offline", case: "all", injectFutureLeak: true });
  const comparison = compareEvaluationRuns(allResult, leakedAll);
  assert.equal(comparison.regressedCount, 15);
  const diffMd = renderComparisonMarkdown(comparison);
  assert.ok(diffMd.includes("passed -> failed"));

  const packet = await buildFiveModeComparisonPacket();
  assert.equal(packet.totalCases, 15);
  assert.equal(packet.allOfflineContractsPassed, true);
  assert.equal(packet.liveModelVerified, false);
  assert.deepEqual(packet.modes.map((m) => m.code), ["A", "B", "C", "D", "E"]);
  const blindMd = renderBlindReviewMarkdown(packet);
  assert.ok(blindMd.includes("E01"));
  assert.ok(blindMd.includes("E15"));
  assert.ok(blindMd.includes("版本甲"));

  const redacted = sanitizeReportText("Authorization: Bearer secret_token_123 sk-abcdef1234567890 api_key=xyz");
  assert.ok(!redacted.includes("secret_token_123"));
  assert.ok(!redacted.includes("sk-abcdef1234567890"));
  assert.ok(!redacted.includes("xyz"));
});

test("F1.1 writing-eval CLI: minimal documented command executes cleanly from server root", () => {
  const stdout = execFileSync(
    process.execPath,
    ["scripts/writing-eval/run.cjs", "--mode", "offline", "--case", "rain-mailbox"],
    { cwd: SERVER_ROOT, encoding: "utf8" },
  );
  // Extract trailing JSON block (sqlite-preload & promptRunner emit logs before stdout JSON)
  const jsonStart = stdout.indexOf("{\n");
  assert.ok(jsonStart >= 0, "expected JSON output on stdout");
  const parsed = JSON.parse(stdout.slice(jsonStart));
  assert.equal(parsed.summary.passed, 1);
  assert.equal(parsed.cases[0].caseId, "rain-mailbox");
});
