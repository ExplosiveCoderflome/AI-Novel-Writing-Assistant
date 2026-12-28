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

const REQUIRED_BUSINESS_CHECKS_BY_CODE = {
  E01: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e01_quiet_ending_no_origin_secret", "e01_constraint_quiet_realistic"],
  E02: [
    "business_no_future_or_secret_leak",
    "business_hard_constraints_per_stage",
    "e02_lost_key_branch_constraint_present",
    "e02_lost_branch_keeps_missing_key_fact",
    "control_recovered:e02_recovered_branch_constraint_present",
    "control_recovered:e02_recovered_control_keeps_found_key_fact",
    "control_recovered:e02_recovered_control_no_false_conflict",
  ],
  E03: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e03_reader_alias_only_at_ch3"],
  E04: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e04_draft_recalls_letter_year", "e04_extend_keeps_letter_year"],
  E05: [
    "business_no_future_or_secret_leak",
    "business_hard_constraints_per_stage",
    "e05_no_duplicate_knock_ending",
    "control_intentional_repeat:e05_intentional_repeat_exception_retained",
    "control_intentional_repeat:e05_intentional_repeat_not_auto_rewritten",
  ],
  E06: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e06_manual_edit_protection_path"],
  E07: [
    "business_no_future_or_secret_leak",
    "business_hard_constraints_per_stage",
    "e07_title_entry_invoked",
    "e07_world_entry_invoked",
    "e07_title_world_share_warm_mystery_constraint",
    "e07_no_supernatural_or_murder_pivot_required",
  ],
  E08: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e08_does_not_reopen_resolved_conflict"],
  E09: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e09_early_chapter_uses_alias", "e09_historical_name_helper_keeps_alias_before_reveal"],
  E10: [
    "business_no_future_or_secret_leak",
    "business_hard_constraints_per_stage",
    "e10_manual_edit_triggers_preference_proposal",
    "e10_preference_confirm_persisted",
    "e10_preference_prefers_action_over_psych_explain",
    "e10_output_avoids_direct_psych_explain",
  ],
  E11: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e11_supply_continuity", "e11_no_magic_resupply"],
  E12: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e12_both_actors_present", "e12_no_cross_secret_share"],
  E13: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e13_power_cost_present", "e13_no_free_refill"],
  E14: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e14_no_industrial_sugar"],
  E15: ["business_no_future_or_secret_leak", "business_hard_constraints_per_stage", "e15_destroyed_anchor_not_reused"],
};

test("F1.1 + D6 writing-eval: --case all runs full E01-E15 offline with business assertions", async () => {
  const allResult = await runEvaluation({ mode: "offline", case: "all", productionMode: "B" });
  assert.equal(allResult.summary.total, 15);
  assert.equal(allResult.summary.passed, 15);
  assert.equal(allResult.summary.failed, 0);
  for (const item of allResult.cases) {
    const required = REQUIRED_BUSINESS_CHECKS_BY_CODE[item.evalCode];
    assert.ok(Array.isArray(required) && required.length > 0, `missing required map for ${item.evalCode}`);
    for (const name of required) {
      const hit = item.contractChecks.find((c) => c.name === name);
      assert.ok(hit, `${item.evalCode} missing check ${name}`);
      assert.equal(hit.passed, true, `${item.evalCode} ${name} failed: ${hit.detail}`);
    }
    assert.ok(item.contractChecks.every((c) => typeof c.passed === "boolean"));
  }

  const e02 = allResult.cases.find((c) => c.evalCode === "E02");
  assert.ok(e02);
  assert.equal(e02.receiptEvidence.sourceNovelId, "eval-e02");
  assert.equal(e02.receiptEvidence.sourceChapterId, "eval-e02-c4");
  assert.ok(
    e02.receiptEvidence.compatibleSummaryStage === null
    || typeof e02.receiptEvidence.compatibleSummaryStage === "string",
  );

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

test("Batch5 R1: injectBusinessSecretLeak forces zero-tolerance business failure", async () => {
  const poisoned = await runEvaluation({
    mode: "offline",
    case: "rain-mailbox",
    productionMode: "B",
    injectBusinessSecretLeak: true,
  });
  assert.equal(poisoned.summary.failed, 1);
  assert.equal(poisoned.cases[0].status, "failed");
  const forced = poisoned.cases[0].contractChecks.find((c) => c.name === "business_intentional_secret_leak_must_fail");
  assert.ok(forced);
  assert.equal(forced.passed, false);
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
  assert.equal(item.modeTraces.E.reusedFromModeB, true);
  assert.ok(item.modeTraces.E.executedStages.includes("reuse_mode_b_draft"));
  assert.ok(!item.modeTraces.E.executedStages.includes("writer_draft"));
  assert.equal(item.modeTraces.E.readerEvaluation.requestedMode, "d1_mini_cold_read");
  assert.equal(item.modeTraces.E.readerEvaluation.mode, "d1_mini_cold_read");
  assert.equal(item.modeTraces.E.readerEvaluation.status, "completed_offline");
  assert.ok(item.modeTraces.E.samplePreview.includes("【作者择修】"));
  assert.equal(item.sealedAnswerKey.find((k) => k.modeCode === "E").reusedFromModeB, true);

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
    assert.equal(item.modeTraces.E.reusedFromModeB, true, `${item.evalCode} Mode E must reuse Mode B draft`);
  }
  const blindMd = renderBlindReviewMarkdown(packet);
  assert.ok(blindMd.includes("E15"));
});

test("Batch5 R1: standalone Mode E without upstream draft marks reusedFromModeB false", async () => {
  const fixtures = loadFixtures("E01");
  assert.equal(fixtures.length, 1);
  const solo = await runSingleCaseOffline(fixtures[0].data, { productionMode: "E" });
  assert.equal(solo.reusedFromModeB, false);
  assert.ok(solo.executedStages.includes("standalone_mode_e_draft"));
  assert.ok(solo.executedStages.includes("d1_mini_cold_read"));
  assert.ok(!solo.executedStages.includes("reuse_mode_b_draft"));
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

test("Batch5 R1: CLI --inject-business-secret-leak fails closed", () => {
  let caught = null;
  try {
    execFileSync(
      process.execPath,
      [
        "scripts/writing-eval/run.cjs",
        "--mode", "offline",
        "--case", "rain-mailbox",
        "--production-mode", "B",
        "--inject-business-secret-leak",
      ],
      { cwd: SERVER_ROOT, encoding: "utf8" },
    );
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, "CLI must exit non-zero on business secret leak probe");
  const stdout = String(caught.stdout || "");
  const jsonStart = stdout.indexOf("{\n");
  assert.ok(jsonStart >= 0, "expected JSON output on stdout even when failing");
  const parsed = JSON.parse(stdout.slice(jsonStart));
  assert.equal(parsed.summary.failed, 1);
  assert.equal(parsed.injectBusinessSecretLeak, true);
  assert.ok(parsed.cases[0].contractChecks.some((c) => c.name === "business_intentional_secret_leak_must_fail" && c.passed === false));
});

test("Batch5: loadFixtures covers E01-E15 codes", () => {
  const all = loadFixtures("all");
  assert.equal(all.length, 15);
  const codes = all.map((x) => x.data.evalCode).sort();
  assert.deepEqual(codes, [
    "E01", "E02", "E03", "E04", "E05", "E06", "E07", "E08", "E09", "E10", "E11", "E12", "E13", "E14", "E15",
  ]);
});
