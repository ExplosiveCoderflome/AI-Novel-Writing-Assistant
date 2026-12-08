const test = require("node:test");
const assert = require("node:assert/strict");

const {
  parseNovelWorkflowBootstrapBody,
  novelWorkflowBootstrapOptions,
} = require("../dist/services/novel/workflow/http/novelWorkflowBootstrapBody.js");

test("novel workflow bootstrap normalizes the legacy seedPayload field", () => {
  const launch = { runMode: "auto_to_execution" };
  const parsed = parseNovelWorkflowBootstrapBody({
    lane: "auto_director",
    seedPayload: launch,
  });

  assert.deepEqual(parsed, {
    lane: "auto_director",
    directorState: launch,
  });
});

test("only an explicit reference adoption on an existing unbound director task enables the planning edit", () => {
  for (const directorState of [
    { creativeCarryoverContract: { adopted: true } },
    { launch: { creativeCarryoverContract: null }, run: {} },
  ]) {
    assert.deepEqual(novelWorkflowBootstrapOptions({
      workflowTaskId: "task-1", lane: "auto_director", directorState,
    }), { updateCandidateReference: true });
  }
  for (const input of [
    { lane: "auto_director", directorState: { creativeCarryoverContract: null } },
    { workflowTaskId: "task-1", novelId: "novel-1", lane: "auto_director", directorState: { creativeCarryoverContract: null } },
    { workflowTaskId: "task-1", lane: "manual_create", directorState: { creativeCarryoverContract: null } },
    { workflowTaskId: "task-1", lane: "auto_director", directorState: { referenceClosenessMode: "structure_only" } },
    { workflowTaskId: "task-1", lane: "auto_director" },
  ]) assert.deepEqual(novelWorkflowBootstrapOptions(input), {});
});

test("novel workflow bootstrap prefers directorState when both payload fields are supplied", () => {
  const directorState = { launch: { runMode: "full_book_autopilot" } };
  const parsed = parseNovelWorkflowBootstrapBody({
    workflowTaskId: "task-1",
    novelId: "novel-1",
    lane: "auto_director",
    seedPayload: { runMode: "auto_to_execution" },
    directorState,
  });

  assert.deepEqual(parsed, {
    workflowTaskId: "task-1",
    novelId: "novel-1",
    lane: "auto_director",
    directorState,
  });
});
