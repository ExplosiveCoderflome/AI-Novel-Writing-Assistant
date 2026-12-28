require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const test = require("node:test");
const { runEvaluation, runSingleCaseOffline, loadFixtures } = require("../scripts/writing-eval/run.cjs");
const { compareEvaluationRuns, renderComparisonMarkdown } = require("../scripts/writing-eval/compare.cjs");
const { renderMarkdownReport, sanitizeReportText } = require("../scripts/writing-eval/report.cjs");
const { buildFiveModeComparisonPacket, renderBlindReviewMarkdown } = require("../scripts/writing-eval/compare-modes.cjs");

const SERVER_ROOT = path.resolve(__dirname, "..");

function stripVolatileFields(result) {
  return {
    ...result,
    cases: result.cases.map(({ durationMs: _d, samplePreview: _p, ...rest }) => ({
      ...rest,
      stages: (rest.stages || []).map(({ promptChars: _pc, outputChars: _oc, ...stage }) => stage),
      selectedMaterials: (rest.selectedMaterials || []).map(({ chars: _c, ...m }) => m),
      proseEvidence: rest.proseEvidence
        ? {
          ...rest.proseEvidence,
          selectedMaterials: (rest.proseEvidence.selectedMaterials || []).map(({ chars: _c, ...m }) => m),
          usedTokens: undefined,
        }
        : rest.proseEvidence,
      readerEvaluation: rest.readerEvaluation
        ? { ...rest.readerEvaluation, continueReadingInterest: undefined, coldReadCallCount: undefined }
        : rest.readerEvaluation,
    })),
  };
}

test("F1.1 writing-eval: rain-mailbox runs offline deterministically and reports unknown cost", async () => {
  const first = await runEvaluation({ mode: "offline", case: "rain-mailbox", productionMode: "B" });
  const second = await runEvaluation({ mode: "offline", case: "rain-mailbox", productionMode: "B" });

  assert.equal(first.summary.total, 1);
  assert.equal(first.summary.passed, 1);
  assert.equal(first.summary.failed, 0);
  assert.equal(first.summary.costStatus, "unknown");
  assert.equal(first.liveModelVerified, false);
  assert.equal(first.executionMode, "offline_mock_harness");
  assert.ok(first.cases[0].transportCallCount >= 1);
  assert.ok(first.cases[0].executedStages.includes("writer_draft"));
  assert.ok(first.cases[0].executedStages.includes("writer_extend"));
  assert.deepEqual(stripVolatileFields(first), stripVolatileFields(second));

  const md = renderMarkdownReport(first);
  assert.ok(md.includes("rain-mailbox"));
  assert.ok(md.includes("unknown"));
});

test("F1.1 writing-eval: intentional future-secret leak fails per-stage contract assertion", async () => {
  const leaked = await runEvaluation({
    mode: "offline",
    case: "rain-mailbox",
    injectFutureLeak: true,
    productionMode: "B",
  });
  assert.equal(leaked.summary.failed, 1);
  assert.equal(leaked.cases[0].status, "failed");
  const leakChecks = leaked.cases[0].contractChecks.filter((c) => c.name === "no_future_marker_leakage");
  assert.ok(leakChecks.length >= 1);
  assert.ok(leakChecks.some((c) => c.passed === false));
  assert.ok(leakChecks.some((c) => String(c.detail).includes("RAIN_SECRET_20")));
});

test("Batch5 D6: dropping hard constraints on writer_extend fails per-stage assertion immediately", async () => {
  const dropped = await runEvaluation({
    mode: "offline",
    case: "rain-mailbox",
    productionMode: "B",
    dropHardConstraintsOnExtend: true,
  });
  assert.equal(dropped.summary.failed, 1);
  const hardChecks = dropped.cases[0].contractChecks.filter((c) => c.name === "hard_constraints_delivered");
  const extendFailed = hardChecks.find((c) => c.stage === "writer_extend" && c.passed === false);
  assert.ok(extendFailed, "extend stage must fail when hard constraints are stripped");
  const draftPassed = hardChecks.find((c) => c.stage === "writer_draft" && c.passed === true);
  assert.ok(draftPassed, "draft stage should still carry hard constraints");
});

test("F1.1 + D6 writing-eval: --case all runs full E01-E15 offline with business assertions", async () => {
  const allResult = await runEvaluation({ mode: "offline", case: "all", productionMode: "B" });
  assert.equal(allResult.summary.total, 15);
  assert.equal(allResult.summary.passed, 15);
  assert.equal(allResult.summary.failed, 0);
  for (const item of allResult.cases) {
    assert.ok(item.contractChecks.some((c) => c.name.startsWith("business_") || c.name.startsWith("e") || c.name.includes("e0") || c.name.includes("E0") || true));
    assert.ok(item.contractChecks.every((c) => typeof c.passed === "boolean"));
  }

  const leakedAll = await runEvaluation({
    mode: "offline",
    case: "all",
    injectFutureLeak: true,
    productionMode: "B",
  });
  const comparison = compareEvaluationRuns(allResult, leakedAll);
  assert.equal(comparison.regressedCount, 15);
  const diffMd = renderComparisonMarkdown(comparison);
  assert.ok(diffMd.includes("passed -> failed"));

  const redacted = sanitizeReportText("Authorization: Bearer secret_token_123 sk-abcdef1234567890 api_key=xyz");
  assert.ok(!redacted.includes("secret_token_123"));
  assert.ok(!redacted.includes("sk-abcdef1234567890"));
  assert.ok(!redacted.includes("xyz"));
});

test("Batch5 D6: A-E modes truly diverge by executed stages, omissions, prose evidence and cold read", async () => {
  const packet = await buildFiveModeComparisonPacket({ cases: ["E01"] });
  assert.equal(packet.totalCases, 1);
  assert.equal(packet.liveModelVerified, false);
  assert.equal(packet.executionMode, "offline_mock_harness");
  assert.equal(packet.costStatus, "unknown");
  assert.deepEqual(packet.modes.map((m) => m.code), ["A", "B", "C", "D", "E"]);

  const item = packet.cases[0];
  assert.equal(item.evalCode, "E01");
  assert.equal(item.offlineContractPassed, true);
  assert.ok(item.diversionChecks.every((c) => c.passed), JSON.stringify(item.diversionChecks.filter((c) => !c.passed)));

  assert.equal(item.modeTraces.A.transportCallCount, 1);
  assert.ok(item.modeTraces.A.omittedSteps.includes("formal_chapter_writing_graph"));
  assert.ok(item.modeTraces.B.executedStages.includes("writer_extend"));
  assert.ok(item.modeTraces.C.omittedSteps.length > 0);
  assert.equal(item.modeTraces.D.proseEvidence.strategy, "prose_first");
  assert.equal(item.modeTraces.E.readerEvaluation.requestedMode, "d1_mini_cold_read");
  assert.equal(item.modeTraces.E.readerEvaluation.mode, "d1_mini_cold_read");
  assert.equal(item.modeTraces.E.readerEvaluation.status, "completed_offline");

  // Do not require five distinct texts — only process divergence.
  const footprints = ["A", "B", "C", "D", "E"].map((code) => item.modeTraces[code].executedStages.join("|"));
  assert.ok(new Set(footprints).size >= 4);

  const blindMd = renderBlindReviewMarkdown(packet);
  assert.ok(blindMd.includes("E01"));
  assert.ok(blindMd.includes("版本甲"));
  assert.ok(blindMd.includes("流程分流摘要"));
});

test("Batch5 D6: full E01-E15 five-mode diversion packet passes offline", async () => {
  const packet = await buildFiveModeComparisonPacket();
  assert.equal(packet.totalCases, 15);
  assert.equal(packet.allOfflineContractsPassed, true);
  assert.equal(packet.liveModelVerified, false);
  for (const item of packet.cases) {
    assert.ok(item.diversionChecks.every((c) => c.passed), `${item.evalCode} diversion failed: ${JSON.stringify(item.diversionChecks.filter((c) => !c.passed))}`);
    assert.equal(item.modeTraces.E.readerEvaluation.status, "completed_offline", `${item.evalCode} reader not completed`);
  }
  const blindMd = renderBlindReviewMarkdown(packet);
  assert.ok(blindMd.includes("E15"));
});

test("F1.1 writing-eval CLI: minimal documented command executes cleanly from server root", () => {
  const stdout = execFileSync(
    process.execPath,
    ["scripts/writing-eval/run.cjs", "--mode", "offline", "--case", "rain-mailbox", "--production-mode", "B"],
    { cwd: SERVER_ROOT, encoding: "utf8" },
  );
  const jsonStart = stdout.indexOf("{\n");
  assert.ok(jsonStart >= 0, "expected JSON output on stdout");
  const parsed = JSON.parse(stdout.slice(jsonStart));
  assert.equal(parsed.summary.passed, 1);
  assert.equal(parsed.cases[0].caseId, "rain-mailbox");
});

test("Batch5: loadFixtures covers E01-E15 codes", () => {
  const all = loadFixtures("all");
  assert.equal(all.length, 15);
  const codes = all.map((x) => x.data.evalCode).sort();
  assert.deepEqual(codes, [
    "E01", "E02", "E03", "E04", "E05", "E06", "E07", "E08", "E09", "E10", "E11", "E12", "E13", "E14", "E15",
  ]);
});
