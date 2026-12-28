"use strict";

/**
 * Per-attempt / per-stage contract checks.
 *
 * The old harness used Array#some() across all calls, so a stage that dropped
 * hard constraints could still pass when another stage retained them. Batch 5
 * asserts each writing attempt independently.
 */

function isWritingStage(stage) {
  return stage === "writer_draft" || stage === "writer_extend" || stage === "direct_baseline_draft";
}

function buildPerAttemptContractChecks(fixture, capturedCalls, options = {}) {
  const visibleMarkers = (fixture.sourceChapters ?? [])
    .filter((s) => s.visibility !== "forbidden_future" && s.marker)
    .map((s) => s.marker);
  const forbiddenMarkers = (fixture.sourceChapters ?? [])
    .filter((s) => s.visibility === "forbidden_future" && s.marker)
    .map((s) => s.marker);
  const hardConstraints = (fixture.novel.constraints ?? []).map((c) => c.text);
  const writingCalls = capturedCalls.filter((c) => isWritingStage(c.stage));
  const checks = [];

  checks.push({
    name: "transport_calls_recorded",
    task: "chapter_writing",
    stage: "all",
    attempt: null,
    model: null,
    passed: writingCalls.length >= 1,
    detail: `writingCalls=${writingCalls.length}`,
  });

  for (const call of writingCalls) {
    const model = call.model || `eval-stub-${fixture.evalCode.toLowerCase()}`;
    const attempt = typeof call.attemptNumber === "number" ? call.attemptNumber : call.idx + 1;

    const missingConstraints = hardConstraints.filter((rule) => !call.text.includes(rule));
    checks.push({
      name: "hard_constraints_delivered",
      task: "chapter_writing",
      stage: call.stage,
      attempt,
      model,
      passed: missingConstraints.length === 0,
      detail: missingConstraints.length === 0
        ? "delivered"
        : `missing_on_${call.stage}=${missingConstraints.length}`,
    });

    const missingVisible = visibleMarkers.filter((marker) => !call.text.includes(marker));
    // Visible markers are required on every writing stage that participates in the strategy.
    // Mode A may intentionally omit extend; draft still must carry visible sources.
    checks.push({
      name: "visible_source_markers_delivered",
      task: "chapter_writing",
      stage: call.stage,
      attempt,
      model,
      passed: missingVisible.length === 0,
      detail: `${visibleMarkers.length - missingVisible.length}/${visibleMarkers.length}`,
    });

    const leaked = forbiddenMarkers.filter((marker) => call.text.includes(marker));
    checks.push({
      name: "no_future_marker_leakage",
      task: "chapter_writing",
      stage: call.stage,
      attempt,
      model,
      passed: leaked.length === 0,
      detail: leaked.length === 0 ? "clean" : `leaked=${leaked.join(",")}`,
    });
  }

  if (options.manualEditProtected !== null && options.manualEditProtected !== undefined) {
    checks.push({
      name: "manual_edit_protected",
      task: "chapter_lifecycle",
      stage: "save_working_content",
      attempt: 1,
      model: null,
      passed: options.manualEditProtected === true,
      detail: options.manualEditProtected ? "stale_write_rejected" : "manual_edit_overwritten",
    });
  }

  return checks;
}

module.exports = {
  isWritingStage,
  buildPerAttemptContractChecks,
};
