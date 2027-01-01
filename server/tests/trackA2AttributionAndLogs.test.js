const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const { captureInvocationUsageObserver } = require("../dist/platform/llm/usage");
const {
  classifyBookOpeningFailure,
  runBookOpeningObservedTurn,
} = require("../dist/app/director/bookOpeningAgent/turnTelemetry");

test("#587: runBookOpeningObservedTurn aggregates token usage across calls and classifies failures with sessionId/turnId", async () => {
  const logs = [];
  const result = await runBookOpeningObservedTurn(
    {
      sessionId: "sess_587",
      turnId: "turn_587_ok",
      kind: "dialogue",
      provider: "deepseek",
      model: "deepseek-chat",
      logger: (summary) => logs.push(summary),
    },
    async () => {
      const notify = captureInvocationUsageObserver();
      await notify({
        invocationId: "inv_1",
        startedAt: new Date(),
        finishedAt: new Date(),
        status: "completed",
        provider: "deepseek",
        model: "deepseek-chat",
        usage: { promptTokens: 1200, completionTokens: 400, totalTokens: 1600 },
      });
      await notify({
        invocationId: "inv_2",
        startedAt: new Date(),
        finishedAt: new Date(),
        status: "completed",
        provider: "deepseek",
        model: "deepseek-chat",
        usage: { promptTokens: 800, completionTokens: 300, totalTokens: 1100 },
      });
      return "ok";
    },
  );
  assert.equal(result, "ok");
  assert.equal(logs.length, 1);
  assert.equal(logs[0].sessionId, "sess_587");
  assert.equal(logs[0].turnId, "turn_587_ok");
  assert.equal(logs[0].kind, "dialogue");
  assert.equal(logs[0].status, "completed");
  assert.equal(logs[0].callCount, 2);
  assert.equal(logs[0].promptTokens, 2000);
  assert.equal(logs[0].completionTokens, 700);
  assert.equal(logs[0].totalTokens, 2700);
  assert.equal(logs[0].failureCategory, null);

  // Failure path classifies rate_limited and preserves observed usage.
  const failLogs = [];
  await assert.rejects(
    () => runBookOpeningObservedTurn(
      {
        sessionId: "sess_587",
        turnId: "turn_587_fail",
        kind: "trial",
        logger: (summary) => failLogs.push(summary),
      },
      async () => {
        const notify = captureInvocationUsageObserver();
        await notify({
          invocationId: "inv_3",
          startedAt: new Date(),
          finishedAt: new Date(),
          status: "failed",
          provider: "openai",
          model: "gpt-4o",
          usage: { promptTokens: 500, completionTokens: 0, totalTokens: 500 },
        });
        const err = new Error("Rate limit exceeded");
        err.status = 429;
        throw err;
      },
    ),
    /Rate limit/,
  );
  assert.equal(failLogs.length, 1);
  assert.equal(failLogs[0].status, "failed");
  assert.equal(failLogs[0].failureCategory, "rate_limited");
  assert.equal(failLogs[0].totalTokens, 500);

  // Cancelled signal classifies as cancelled.
  const controller = new AbortController();
  controller.abort(new Error("user stopped"));
  assert.equal(classifyBookOpeningFailure(new Error("aborted"), controller.signal), "cancelled");
});

test("#560/#558/#559: outline import, feedback, and 5 other outline entrypoints carry attribution, wrapper, and structured error logs", () => {
  const srcRoot = join(__dirname, "..", "src", "modules", "planning", "outline");
  const importSrc = readFileSync(join(srcRoot, "application", "OutlineImportPreviewService.ts"), "utf8");
  const feedbackSrc = readFileSync(join(srcRoot, "feedback", "application", "OutlineFeedbackService.ts"), "utf8");
  const workbenchSrc = readFileSync(join(srcRoot, "conversation", "OutlineWorkbenchConversation.ts"), "utf8");
  const localReviewSrc = readFileSync(join(srcRoot, "conversation", "localReview.ts"), "utf8");
  const proposalSrc = readFileSync(join(srcRoot, "application", "OutlineProposalService.ts"), "utf8");
  const beatsSrc = readFileSync(join(srcRoot, "application", "volumeBeatProposal.ts"), "utf8");
  const impactSrc = readFileSync(join(srcRoot, "characterImpact", "CharacterImpactService.ts"), "utf8");

  // #560 + #559: import_parse routes through runOutlineProposalStructuredCall & logs structured failure
  assert.match(importSrc, /runOutlineProposalStructuredCall/);
  assert.doesNotMatch(importSrc, /import\s*\{\s*runStructuredPrompt\s*\}/);
  assert.match(importSrc, /stage:\s*"outline_import_parse"/);
  assert.match(importSrc, /entrypoint:\s*"outline_import"/);
  assert.match(importSrc, /console\.error\("\[outline-import\] chunk parse failed"/);

  // #559 + #558: feedback logs errors instead of bare catch {} and passes stage/entrypoint/taskId
  assert.doesNotMatch(feedbackSrc, /\}\s*catch\s*\{/);
  assert.match(feedbackSrc, /console\.error\("\[outline-feedback\] run failed"/);
  assert.match(feedbackSrc, /stage:\s*"outline_feedback"/);
  assert.match(feedbackSrc, /entrypoint:\s*"outline_feedback"/);

  // #558: remaining 5 outline entrypoints pass stage, entrypoint, taskId, and runWithLlmUsageTracking
  assert.match(workbenchSrc, /stage:\s*"outline_dialogue"/);
  assert.match(workbenchSrc, /stage:\s*"outline_initial_generation"/);
  assert.match(workbenchSrc, /entrypoint:\s*"outline_workbench"/);
  assert.match(localReviewSrc, /stage:\s*"outline_volume_review"/);
  assert.match(localReviewSrc, /stage:\s*"outline_chapter_review"/);
  assert.match(proposalSrc, /entrypoint:\s*"outline_proposal"/);
  assert.match(beatsSrc, /stage:\s*"outline_volume_beats"/);
  assert.match(impactSrc, /entrypoint:\s*"outline_character_impact"/);
});
