const test = require("node:test");
const assert = require("node:assert/strict");

const {
  normalizeAssessment,
} = require("../dist/services/novel/runtime/ChapterAcceptanceAssessmentService.js");
const { projectAcceptance } = require("../dist/modules/production/infrastructure/stages/acceptanceProjection.js");
const { chapterAcceptanceAssessmentPrompt } = require("../dist/prompting/prompts/novel/chapterAcceptance.prompts.js");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");

function createAssessment(overrides = {}) {
  return {
    status: "accepted",
    score: {
      coherence: 82,
      pacing: 82,
      repetition: 82,
      engagement: 82,
      voice: 82,
      overall: 82,
    },
    summary: "chapter accepted",
    blockingIssues: [],
    repairDirectives: [],
    riskTags: [],
    assetSyncRecommendation: {
      priority: "normal",
      reason: "normal sync",
      requiresFullPayoffReconcile: false,
    },
    continuePolicy: "continue",
    ...overrides,
  };
}

test("normalizeAssessment drops stale under-length issue when actual content satisfies target range", () => {
  const content = "字".repeat(6025);
  const normalized = normalizeAssessment(createAssessment({
    status: "needs_manual_review",
    blockingIssues: [{
      severity: "high",
      category: "plot",
      code: "length_insufficient",
      evidence: "正文估算约2000-3000字，远低于目标长度5100-6900字范围。",
      fixSuggestion: "扩写到目标字数。",
    }, {
      severity: "medium",
      category: "plot",
      code: "payoff_missing_progress",
      evidence: "赵明相关线索缺失。",
      fixSuggestion: "补充赵明微笑暗示的真正游戏。",
    }],
    repairDirectives: [{
      mode: "rewrite",
      target: "plot",
      instruction: "扩写正文到目标长度。",
    }, {
      mode: "patch",
      target: "plot",
      instruction: "补充赵明微笑暗示的真正游戏。",
    }],
    riskTags: ["length_insufficient", "payoff_missing_progress"],
    continuePolicy: "pause",
  }), content, 6000);

  assert.equal(normalized.status, "repairable");
  assert.equal(normalized.continuePolicy, "repair_once");
  assert.deepEqual(normalized.blockingIssues.map((issue) => issue.code), ["payoff_missing_progress"]);
  assert.deepEqual(normalized.repairDirectives.map((directive) => directive.instruction), ["补充赵明微笑暗示的真正游戏。"]);
  assert.deepEqual(normalized.riskTags, ["payoff_missing_progress"]);
});

test("normalizeAssessment keeps under-length issue when actual content is still below target range", () => {
  const normalized = normalizeAssessment(createAssessment({
    status: "repairable",
    blockingIssues: [{
      severity: "high",
      category: "plot",
      code: "length_insufficient",
      evidence: "正文估算远低于目标长度。",
      fixSuggestion: "扩写到目标字数。",
    }],
    repairDirectives: [{
      mode: "rewrite",
      target: "plot",
      instruction: "扩写正文到目标长度。",
    }],
    riskTags: ["length_insufficient"],
    continuePolicy: "repair_once",
  }), "字".repeat(3000), 6000);

  assert.equal(normalized.status, "repairable");
  assert.equal(normalized.continuePolicy, "repair_once");
  assert.deepEqual(normalized.blockingIssues.map((issue) => issue.code), ["length_insufficient"]);
});

test("normalizeAssessment routes missing obligations to repairable draft obligation gaps", () => {
  const normalized = normalizeAssessment(createAssessment({
    status: "accepted",
    missingObligations: [{
      kind: "payoff_touch",
      summary: "补出截信计划的可见行动。",
      evidence: "正文只回忆了计划，没有发生行动。",
    }],
    repairability: "patchable_obligation_gap",
    decisionReason: "只需局部补写即可兑现本章义务。",
  }), "字".repeat(3600), 3000);

  assert.equal(normalized.status, "repairable");
  assert.equal(normalized.continuePolicy, "repair_once");
  assert.equal(normalized.missingObligations[0].kind, "payoff_touch");
});

test("writer and acceptance prompts share the prose quality boundary", () => {
  const writerText = chapterWriterPrompt.render({
    novelTitle: "测试书",
    chapterOrder: 1,
    chapterTitle: "测试章",
  }, { slots: null, blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0 }).map((message) => message.content).join("\n");
  const acceptanceText = chapterAcceptanceAssessmentPrompt.render({
    novelTitle: "测试书",
    chapterOrder: 1,
    chapterTitle: "测试章",
    content: "测试正文",
  }, { slots: null, blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0 }).map((message) => message.content).join("\n");

  assert.match(writerText, /破折号、省略号或连续连字符/);
  assert.match(writerText, /否定翻转句/);
  assert.match(acceptanceText, /必须检查破折号、省略号/);
  assert.match(acceptanceText, /否定翻转句/);
});

test("normalizeAssessment enforces hardMaxWordCount and prevents accepted status on over-length drafts (#499)", () => {
  const overHard = normalizeAssessment(createAssessment({
    status: "accepted",
    continuePolicy: "continue",
    repairability: "none",
  }), "字".repeat(3709), 2600);

  assert.equal(overHard.status, "repairable");
  assert.equal(overHard.continuePolicy, "repair_once");
  assert.equal(overHard.blockingIssues.some((issue) => issue.code === "length_over_hard_max" && issue.severity === "high"), true);
  assert.equal(overHard.repairDirectives.some((directive) => directive.mode === "patch" && directive.instruction.includes("硬上限")), true);
  assert.equal(overHard.riskTags.includes("length_over_hard_max"), true);

  const overSoftOnly = normalizeAssessment(createAssessment({
    status: "accepted",
    continuePolicy: "continue",
    repairability: "none",
  }), "字".repeat(3100), 2600);

  assert.equal(overSoftOnly.status, "continue_with_risk");
  assert.equal(overSoftOnly.blockingIssues.some((issue) => issue.code === "length_over_soft_max"), true);
  assert.equal(overSoftOnly.riskTags.includes("length_over_soft_max"), true);

  const severelyShort = normalizeAssessment(createAssessment({
    status: "accepted",
    continuePolicy: "continue",
    repairability: "none",
  }), "字".repeat(1200), 2600);

  assert.equal(severelyShort.status, "repairable");
  assert.equal(severelyShort.continuePolicy, "repair_once");
  assert.equal(severelyShort.blockingIssues.some((issue) => issue.code === "length_under_soft_min" && issue.severity === "high"), true);

  const overSoftWithModelHigh = normalizeAssessment(createAssessment({
    status: "repairable",
    continuePolicy: "repair_once",
    repairability: "patchable_obligation_gap",
    blockingIssues: [{
      severity: "high",
      category: "plot",
      code: "length_over_limit",
      evidence: "字数偏长，超过软上限。",
      fixSuggestion: "压缩字数。",
    }],
    repairDirectives: [{
      mode: "rewrite",
      target: "plot",
      instruction: "压缩正文至目标字数。",
    }],
  }), "字".repeat(3100), 2600);

  assert.equal(overSoftWithModelHigh.status, "continue_with_risk");
  assert.equal(overSoftWithModelHigh.continuePolicy, "continue");
  assert.equal(overSoftWithModelHigh.blockingIssues.every((issue) => issue.severity === "low"), true);
  assert.equal(overSoftWithModelHigh.repairDirectives.length, 0);

  const mildlyShort = normalizeAssessment(createAssessment({
    status: "accepted",
    continuePolicy: "continue",
    repairability: "none",
  }), "字".repeat(2000), 2600);

  assert.equal(mildlyShort.status, "continue_with_risk");
  assert.equal(mildlyShort.continuePolicy, "continue");
  assert.equal(mildlyShort.blockingIssues.some((issue) => issue.code === "length_under_soft_min" && issue.severity === "low"), true);
  assert.equal(mildlyShort.repairDirectives.length, 0);

  const withinBudget = normalizeAssessment(createAssessment({
    status: "accepted",
    continuePolicy: "continue",
    repairability: "none",
  }), "字".repeat(2650), 2600);

  assert.equal(withinBudget.status, "accepted");
  assert.equal(withinBudget.blockingIssues.length, 0);
});

test("reconcileLengthAssessment never downgrades or drops continuity issues containing words like 超过/不足", () => {
  // Target 2000 -> softMax 2300, hardMax 2600. Actual 2400 is between softMax and hardMax.
  const assessment = normalizeAssessment(createAssessment({
    status: "repairable",
    continuePolicy: "repair_once",
    repairability: "patchable_obligation_gap",
    blockingIssues: [{
      severity: "critical",
      category: "continuity",
      code: "magic_daily_limit_conflict",
      evidence: "前文说法术每天不能超过三次，本章使用了第四次。",
      fixSuggestion: "修改第四次施法，遵守每日次数限制。",
    }],
    repairDirectives: [{
      mode: "patch",
      target: "continuity",
      instruction: "修改第四次施法，遵守前文每日不能超过三次的设定。",
    }],
    riskTags: ["magic_daily_limit_conflict"],
  }), "字".repeat(2400), 2000);

  const continuityIssue = assessment.blockingIssues.find((issue) => issue.code === "magic_daily_limit_conflict");
  assert.ok(continuityIssue, "critical continuity issue must not be dropped or overwritten");
  assert.equal(continuityIssue.severity, "critical");
  assert.equal(assessment.repairDirectives.some((d) => d.instruction.includes("第四次施法")), true);
  assert.equal(assessment.status, "repairable");
  assert.equal(assessment.continuePolicy, "repair_once");

  const verdict = projectAcceptance({
    content: "字".repeat(2400),
    stage: "accept",
    assessment,
  });
  assert.equal(verdict.replan, "local_window");
});

test("normalizeAssessment prioritizes critical continuity conflict and its directive ahead of synthetic length cap at 2700 words", () => {
  // Target 2000 -> hardMax 2600. Actual 2700 injects length_over_hard_max and length repair directive.
  const assessment = normalizeAssessment(createAssessment({
    status: "repairable",
    continuePolicy: "repair_once",
    repairability: "patchable_obligation_gap",
    blockingIssues: [
      { severity: "medium", category: "plot", code: "pacing_1", evidence: "中段节奏略松。", fixSuggestion: "收紧中段。" },
      { severity: "medium", category: "plot", code: "pacing_2", evidence: "支线过渡偏多。", fixSuggestion: "精简过渡。" },
      { severity: "medium", category: "plot", code: "pacing_3", evidence: "对话略有重复。", fixSuggestion: "合并重复台词。" },
      { severity: "medium", category: "plot", code: "pacing_4", evidence: "结尾铺垫稍长。", fixSuggestion: "加快收束。" },
      {
        severity: "critical",
        category: "continuity",
        code: "magic_daily_limit_conflict",
        evidence: "前文说法术每天不能超过三次，本章使用了第四次。",
        fixSuggestion: "修改第四次施法，遵守每日次数限制。",
      },
    ],
    repairDirectives: [
      { mode: "patch", target: "plot", instruction: "收紧中段节奏。" },
      { mode: "patch", target: "plot", instruction: "精简支线过渡。" },
      { mode: "patch", target: "plot", instruction: "合并重复台词。" },
      { mode: "patch", target: "continuity", instruction: "修改第四次施法，遵守每日次数限制。" },
    ],
    riskTags: ["magic_daily_limit_conflict"],
  }), "字".repeat(2700), 2000);

  assert.equal(assessment.blockingIssues.length, 5);
  assert.equal(
    assessment.blockingIssues.some((issue) => issue.code === "magic_daily_limit_conflict" && issue.severity === "critical"),
    true,
    "critical continuity conflict must never be sliced off by synthetic length issue",
  );
  assert.equal(
    assessment.blockingIssues.some((issue) => issue.code === "length_over_hard_max" && issue.severity === "high"),
    true,
  );
  assert.equal(
    assessment.repairDirectives.some((d) => d.instruction.includes("第四次施法")),
    true,
    "repair directive for critical continuity conflict must be retained",
  );

  const verdict = projectAcceptance({
    content: "字".repeat(2700),
    stage: "accept",
    assessment,
  });
  assert.equal(verdict.replan, "local_window");
});
