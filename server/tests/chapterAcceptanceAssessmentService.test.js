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
      issueCode: "length_insufficient",
      instruction: "扩写正文到目标长度。",
    }, {
      mode: "patch",
      target: "plot",
      issueCode: "payoff_missing_progress",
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
      issueCode: "length_over_limit",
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

test("normalizeAssessment retains hard-length issue/directive alongside critical continuity across 4 high issues and 5 same-category continuity issues", () => {
  // Case A: 4 high story issues + 1 critical continuity issue + 2700 words (target 2000, hardMax 2600)
  const fourHigh = normalizeAssessment(createAssessment({
    status: "repairable",
    continuePolicy: "repair_once",
    repairability: "patchable_obligation_gap",
    blockingIssues: [
      { severity: "high", category: "plot", code: "plot_h1", evidence: "高风险剧情漏洞一。", fixSuggestion: "修补剧情漏洞一。" },
      { severity: "high", category: "plot", code: "plot_h2", evidence: "高风险剧情漏洞二。", fixSuggestion: "修补剧情漏洞二。" },
      { severity: "high", category: "character", code: "char_h3", evidence: "高风险人物动机断裂。", fixSuggestion: "补足人物动机。" },
      { severity: "high", category: "voice", code: "voice_h4", evidence: "高风险视角漂移。", fixSuggestion: "统一叙事视角。" },
      {
        severity: "critical",
        category: "continuity",
        code: "magic_daily_limit_conflict",
        evidence: "前文说法术每天不能超过三次，本章使用了第四次。",
        fixSuggestion: "修改第四次施法，遵守每日次数限制。",
      },
    ],
    repairDirectives: [
      { mode: "patch", target: "plot", instruction: "修补剧情漏洞一。" },
      { mode: "patch", target: "plot", instruction: "修补剧情漏洞二。" },
      { mode: "patch", target: "character", instruction: "补足人物动机。" },
      { mode: "patch", target: "continuity", instruction: "修改第四次施法，遵守每日次数限制。" },
    ],
    riskTags: ["magic_daily_limit_conflict"],
  }), "字".repeat(2700), 2000);

  assert.equal(fourHigh.blockingIssues.some((i) => i.code === "magic_daily_limit_conflict" && i.severity === "critical"), true);
  assert.equal(fourHigh.blockingIssues.some((i) => i.code === "length_over_hard_max" && i.severity === "high"), true);
  assert.equal(fourHigh.repairDirectives.some((d) => d.instruction.includes("第四次施法")), true);
  assert.equal(fourHigh.repairDirectives.some((d) => d.issueCode === "length_over_hard_max"), true);

  // Case B: 5 same-category continuity issues (4 medium + 1 critical at the end), directives lack issueCode
  const fiveContinuity = normalizeAssessment(createAssessment({
    status: "repairable",
    continuePolicy: "repair_once",
    repairability: "patchable_obligation_gap",
    blockingIssues: [
      { severity: "medium", category: "continuity", code: "cont_1", evidence: "时间线轻微前后不一。", fixSuggestion: "统一上午与午后时间。" },
      { severity: "medium", category: "continuity", code: "cont_2", evidence: "道具握持左右手互换。", fixSuggestion: "统一左手持剑细节。" },
      { severity: "medium", category: "continuity", code: "cont_3", evidence: "天气描写前后矛盾。", fixSuggestion: "保持细雨设定。" },
      { severity: "medium", category: "continuity", code: "cont_4", evidence: "门扉开关状态衔接不清。", fixSuggestion: "补一句推门动作。" },
      {
        severity: "critical",
        category: "continuity",
        code: "magic_daily_limit_conflict",
        evidence: "前文说法术每天不能超过三次，本章使用了第四次。",
        fixSuggestion: "修改第四次施法，遵守每日次数限制。",
      },
    ],
    repairDirectives: [
      { mode: "patch", target: "continuity", issueCode: "cont_1", instruction: "统一上午与午后时间。" },
      { mode: "patch", target: "continuity", issueCode: "cont_2", instruction: "统一左手持剑细节。" },
      { mode: "patch", target: "continuity", issueCode: "cont_3", instruction: "保持细雨设定。" },
      { mode: "patch", target: "continuity", issueCode: "cont_4", instruction: "补一句推门动作。" },
      { mode: "patch", target: "continuity", issueCode: "magic_daily_limit_conflict", instruction: "修改第四次施法，遵守每日次数限制。" },
    ],
    riskTags: ["magic_daily_limit_conflict"],
  }), "字".repeat(2700), 2000);

  assert.equal(fiveContinuity.blockingIssues.some((i) => i.code === "magic_daily_limit_conflict" && i.severity === "critical"), true);
  assert.equal(fiveContinuity.blockingIssues.some((i) => i.code === "length_over_hard_max" && i.severity === "high"), true);
  assert.equal(fiveContinuity.repairDirectives.some((d) => d.instruction.includes("第四次施法")), true, "critical continuity directive must not be crowded out by medium same-category directives");
  assert.equal(fiveContinuity.repairDirectives.some((d) => d.issueCode === "length_over_hard_max"), true, "mandatory hard-length directive must be retained");
});

test("normalizeAssessment upgrades model soft-max code, directive, and riskTag to length_over_hard_max when exceeding hardMaxWordCount", () => {
  // Target 2000 -> softMax 2300, hardMax 2600. Actual 2700 exceeds hardMax.
  const assessment = normalizeAssessment(createAssessment({
    status: "continue_with_risk",
    continuePolicy: "continue",
    repairability: "none",
    blockingIssues: [{
      severity: "low",
      category: "plot",
      code: "length_over_soft_max",
      evidence: "正文略超过软上限。",
      fixSuggestion: "可适度精简。",
    }],
    repairDirectives: [{
      mode: "patch",
      target: "plot",
      issueCode: "length_over_soft_max",
      instruction: "略微精简软上限超出部分。",
    }],
    riskTags: ["length_over_soft_max"],
  }), "字".repeat(2700), 2000);

  assert.equal(assessment.status, "repairable");
  assert.equal(assessment.continuePolicy, "repair_once");
  const lengthIssue = assessment.blockingIssues.find((issue) => issue.code === "length_over_hard_max");
  assert.ok(lengthIssue, "soft-max code must be upgraded to length_over_hard_max");
  assert.equal(lengthIssue.severity, "high");
  assert.equal(assessment.blockingIssues.some((issue) => issue.code === "length_over_soft_max"), false);

  const lengthDirective = assessment.repairDirectives.find((directive) => directive.issueCode === "length_over_hard_max");
  assert.ok(lengthDirective, "soft-max repair directive must be upgraded to length_over_hard_max");
  assert.match(lengthDirective.instruction, /硬上限/);
  assert.equal(assessment.repairDirectives.some((directive) => directive.issueCode === "length_over_soft_max"), false);

  assert.equal(assessment.riskTags.includes("length_over_hard_max"), true);
  assert.equal(assessment.riskTags.includes("length_over_soft_max"), false);
});

test("normalizeAssessment never overwrites untagged plot directives mentioning 篇幅 and collapses duplicate/non-patch soft-max entries at 2700 words", () => {
  const assessment = normalizeAssessment(createAssessment({
    status: "repairable",
    continuePolicy: "repair_once",
    repairability: "patchable_obligation_gap",
    blockingIssues: [
      {
        severity: "high",
        category: "plot",
        code: "cipher_solution_missing",
        evidence: "本章缺少暗号解法的交代。",
        fixSuggestion: "补回暗号解法。",
      },
      {
        severity: "low",
        category: "plot",
        code: "length_over_soft_max",
        evidence: "字数超过软上限（其一）。",
        fixSuggestion: "适当精简。",
      },
      {
        severity: "medium",
        category: "plot",
        code: "length_over_soft_max",
        evidence: "字数超过软上限（其二）。",
        fixSuggestion: "再次精简。",
      },
    ],
    repairDirectives: [
      {
        mode: "patch",
        target: "plot",
        instruction: "用一两句补回暗号的解法，无需增加篇幅。",
      },
      {
        mode: "rewrite",
        target: "plot",
        issueCode: "length_over_soft_max",
        instruction: "重写删减软上限超出内容。",
      },
    ],
    riskTags: ["cipher_solution_missing", "length_over_soft_max"],
  }), "字".repeat(2700), 2000);

  // Critical/plot directive mentioning "篇幅" must remain completely intact
  assert.equal(
    assessment.repairDirectives.some((d) => d.instruction.includes("补回暗号的解法")),
    true,
    "untagged plot directive mentioning 篇幅 must not be overwritten",
  );
  // Duplicate soft-max issues and non-patch soft-max directives must collapse into one length_over_hard_max
  assert.equal(assessment.blockingIssues.filter((i) => i.code === "length_over_hard_max").length, 1);
  assert.equal(assessment.blockingIssues.some((i) => i.code === "length_over_soft_max"), false);
  assert.equal(assessment.repairDirectives.filter((d) => d.issueCode === "length_over_hard_max" && d.mode === "patch").length, 1);
  assert.equal(assessment.repairDirectives.some((d) => d.issueCode === "length_over_soft_max"), false);
  assert.equal(assessment.riskTags.includes("length_over_hard_max"), true);
  assert.equal(assessment.riskTags.includes("length_over_soft_max"), false);
});

test("normalizeAssessment never drops untagged plot directive mentioning 目标字数 when dropping stale length issue (#509 P2-1)", () => {
  const normalized = normalizeAssessment(createAssessment({
    status: "repairable",
    blockingIssues: [
      {
        severity: "high",
        category: "plot",
        code: "length_insufficient",
        evidence: "正文估算字数偏短。",
        fixSuggestion: "扩写正文。",
      },
      {
        severity: "high",
        category: "plot",
        code: "witness_testimony_missing",
        evidence: "缺少第二个目击者的证词。",
        fixSuggestion: "补回第二个目击者的证词。",
      },
    ],
    repairDirectives: [
      {
        mode: "patch",
        target: "plot",
        instruction: "保留第二个目击者的证词，不要为了目标字数删掉它。",
      },
    ],
    riskTags: ["length_insufficient", "witness_testimony_missing"],
    continuePolicy: "repair_once",
  }), "字".repeat(6025), 6000);

  assert.deepEqual(normalized.blockingIssues.map((i) => i.code), ["witness_testimony_missing"]);
  assert.deepEqual(
    normalized.repairDirectives.map((d) => d.instruction),
    ["保留第二个目击者的证词，不要为了目标字数删掉它。"],
  );
});

test("normalizeAssessment keeps all 4 untagged story directives (even critical at the end) plus dedicated hard-length compression slot (#509 P2-2)", () => {
  const assessment = normalizeAssessment(createAssessment({
    status: "repairable",
    continuePolicy: "repair_once",
    repairability: "patchable_obligation_gap",
    blockingIssues: [
      { severity: "low", category: "plot", code: "small_talk", evidence: "开场略突兀。", fixSuggestion: "增加一句寒暄。" },
      { severity: "medium", category: "plot", code: "token_return", evidence: "缺少归还信物。", fixSuggestion: "交还信物。" },
      { severity: "medium", category: "plot", code: "letter_detail", evidence: "未交代收信人。", fixSuggestion: "说明收信人。" },
      { severity: "critical", category: "continuity", code: "timeline_conflict", evidence: "时间线矛盾。", fixSuggestion: "修复严重时间线矛盾。" },
    ],
    repairDirectives: [
      { mode: "patch", target: "plot", instruction: "增加一句寒暄" },
      { mode: "patch", target: "plot", instruction: "交还信物" },
      { mode: "patch", target: "plot", instruction: "说明收信人" },
      { mode: "patch", target: "continuity", instruction: "修复严重时间线矛盾" },
    ],
    riskTags: ["timeline_conflict"],
  }), "字".repeat(2700), 2000);

  const instructions = assessment.repairDirectives.map((d) => d.instruction);
  assert.equal(instructions.includes("修复严重时间线矛盾"), true, "critical untagged directive at index 3 must NOT be crowded out by hard-length compression");
  assert.equal(instructions.includes("交还信物"), true);
  assert.equal(instructions.includes("说明收信人"), true);
  assert.equal(instructions.includes("增加一句寒暄"), true);
  assert.equal(assessment.repairDirectives.some((d) => d.issueCode === "length_over_hard_max"), true);
});

test("chapterAcceptanceModelSchema tolerates null/blank repairDirective issueCode and strips reserved adaptation leak code case-insensitively (#509 review)", () => {
  const basePayload = {
    status: "repairable",
    styleReview: null,
    score: { coherence: 75, pacing: 78, repetition: 82, engagement: 79, voice: 80, overall: 78 },
    summary: "存在局部问题需修复。",
    blockingIssues: [{
      severity: "high",
      category: "continuity",
      code: "timeline_conflict",
      evidence: "上一章刚入夜，本章突然正午。",
      fixSuggestion: "修正时间衔接。",
    }],
    repairDirectives: [
      { mode: "patch", target: "continuity", instruction: "修正时间衔接。", issueCode: null },
      { mode: "patch", target: "plot", instruction: "补齐过渡句。", issueCode: "   " },
      { mode: "patch", target: "character", instruction: "保留专名限制。", issueCode: " adaptation_source_proper_noun_leak " },
      { mode: "patch", target: "continuity", instruction: "对齐人物称呼。", issueCode: " timeline_conflict " },
    ],
    missingObligations: [],
    repairability: "patchable_obligation_gap",
    decisionReason: "可局部修补。",
    riskTags: [],
    assetSyncRecommendation: { priority: "normal", reason: "sync", requiresFullPayoffReconcile: false },
    continuePolicy: "repair_once",
  };

  const parsed = chapterAcceptanceAssessmentPrompt.outputSchema.parse(basePayload);
  assert.equal(parsed.repairDirectives[0].issueCode, undefined);
  assert.equal(parsed.repairDirectives[1].issueCode, undefined);
  assert.equal(parsed.repairDirectives[2].issueCode, undefined);
  assert.equal(parsed.repairDirectives[3].issueCode, "timeline_conflict");
});

test("normalizeAssessment drops contradictory under-length directive when content exceeds hard max so hard-length compression slot is preserved (#509 review)", () => {
  const assessment = normalizeAssessment(createAssessment({
    status: "repairable",
    continuePolicy: "repair_once",
    repairability: "patchable_obligation_gap",
    blockingIssues: [
      { severity: "critical", category: "continuity", code: "timeline_conflict", evidence: "时间线矛盾。", fixSuggestion: "修正时间线。" },
    ],
    repairDirectives: [
      { mode: "patch", target: "plot", issueCode: "length_under_soft_min", instruction: "错误的扩写指令" },
      { mode: "patch", target: "continuity", issueCode: "timeline_conflict", instruction: "修正时间线。" },
    ],
    riskTags: ["timeline_conflict"],
  }), "字".repeat(2700), 2000);

  assert.equal(assessment.repairDirectives.some((d) => d.issueCode === "length_under_soft_min"), false);
  assert.equal(assessment.repairDirectives.some((d) => d.issueCode === "length_over_hard_max"), true);
  assert.equal(assessment.repairDirectives.some((d) => d.issueCode === "timeline_conflict"), true);
});

test("Phase 3.1: when actual length satisfies range and model only false-reported under-length, status/repairability settle cleanly without pointless repair", () => {
  const normalized = normalizeAssessment(createAssessment({
    status: "repairable",
    repairability: "patchable_obligation_gap",
    continuePolicy: "repair_once",
    blockingIssues: [{
      severity: "high",
      category: "plot",
      code: "length_insufficient",
      evidence: "误判正文偏短。",
      fixSuggestion: "扩写正文。",
    }],
    repairDirectives: [{
      mode: "patch",
      target: "plot",
      issueCode: "length_insufficient",
      instruction: "扩写到6000字。",
    }],
    riskTags: ["length_insufficient"],
  }), "字".repeat(6025), 6000);

  assert.deepEqual(normalized.blockingIssues, []);
  assert.deepEqual(normalized.repairDirectives, []);
  assert.deepEqual(normalized.riskTags, []);
  assert.equal(normalized.repairability, "none");
  assert.equal(normalized.status, "accepted");
  assert.equal(normalized.continuePolicy, "continue");
});

test("Phase 3.2: dropping the sole length blockingIssue must NOT wipe out an independent plot repairDirective", () => {
  const normalized = normalizeAssessment(createAssessment({
    status: "repairable",
    repairability: "patchable_obligation_gap",
    continuePolicy: "repair_once",
    blockingIssues: [{
      severity: "high",
      category: "plot",
      code: "length_insufficient",
      evidence: "误判字数不足。",
      fixSuggestion: "扩写。",
    }],
    repairDirectives: [
      { mode: "patch", target: "plot", issueCode: "length_insufficient", instruction: "扩写字数。" },
      { mode: "patch", target: "continuity", instruction: "补全反派交出密信的动作承接。" },
    ],
    riskTags: ["length_insufficient"],
  }), "字".repeat(6025), 6000);

  assert.deepEqual(normalized.blockingIssues, []);
  assert.deepEqual(
    normalized.repairDirectives.map((d) => d.instruction),
    ["补全反派交出密信的动作承接。"],
  );
  assert.equal(normalized.status, "repairable");
  assert.equal(normalized.continuePolicy, "repair_once");
});

test("Phase 3.3: stale length directive and riskTag are removed even when blockingIssues has no length issue", () => {
  const normalized = normalizeAssessment(createAssessment({
    status: "repairable",
    repairability: "patchable_obligation_gap",
    continuePolicy: "repair_once",
    blockingIssues: [],
    repairDirectives: [
      { mode: "patch", target: "plot", issueCode: "length_over_hard_max", instruction: "压缩篇幅。" },
    ],
    riskTags: ["length_over_hard_max"],
  }), "字".repeat(2050), 2000);

  assert.deepEqual(normalized.repairDirectives, []);
  assert.deepEqual(normalized.riskTags, []);
  assert.equal(normalized.repairability, "none");
  assert.equal(normalized.status, "accepted");
  assert.equal(normalized.continuePolicy, "continue");
});

test("Phase 3.4: real plan_misalignment decision is preserved after stale length issue is removed", () => {
  const normalized = normalizeAssessment(createAssessment({
    status: "needs_manual_review",
    repairability: "plan_misalignment",
    continuePolicy: "pause",
    blockingIssues: [{
      severity: "high",
      category: "plot",
      code: "length_insufficient",
      evidence: "误判字数不足。",
      fixSuggestion: "扩写。",
    }],
    repairDirectives: [{
      mode: "manual",
      target: "plot",
      issueCode: "length_insufficient",
      instruction: "扩写字数。",
    }],
    riskTags: ["length_insufficient", "plan_misalignment"],
  }), "字".repeat(6025), 6000);

  assert.equal(normalized.repairability, "plan_misalignment");
  assert.equal(normalized.status, "needs_manual_review");
  assert.equal(normalized.continuePolicy, "pause");
  assert.deepEqual(normalized.riskTags, ["plan_misalignment"]);
});

test("Phase 3.5: over hard max with multiple high/critical continuity issues preserves story directives plus dedicated hard-length compression slot", () => {
  const normalized = normalizeAssessment(createAssessment({
    status: "repairable",
    repairability: "patchable_obligation_gap",
    continuePolicy: "repair_once",
    blockingIssues: [
      { severity: "critical", category: "continuity", code: "c1", evidence: "冲突1", fixSuggestion: "修1" },
      { severity: "high", category: "continuity", code: "c2", evidence: "冲突2", fixSuggestion: "修2" },
      { severity: "high", category: "character", code: "c3", evidence: "冲突3", fixSuggestion: "修3" },
      { severity: "high", category: "plot", code: "c4", evidence: "冲突4", fixSuggestion: "修4" },
    ],
    repairDirectives: [
      { mode: "patch", target: "continuity", issueCode: "c1", instruction: "修1" },
      { mode: "patch", target: "continuity", issueCode: "c2", instruction: "修2" },
      { mode: "patch", target: "character", issueCode: "c3", instruction: "修3" },
      { mode: "patch", target: "plot", issueCode: "c4", instruction: "修4" },
    ],
    riskTags: ["c1"],
  }), "字".repeat(2750), 2000);

  assert.equal(normalized.blockingIssues.some((i) => i.code === "length_over_hard_max"), true);
  assert.equal(normalized.blockingIssues.some((i) => i.code === "c1"), true);
  assert.equal(normalized.repairDirectives.length, 5);
  assert.deepEqual(
    normalized.repairDirectives.slice(0, 4).map((d) => d.issueCode),
    ["c1", "c2", "c3", "c4"],
  );
  assert.equal(normalized.repairDirectives[4].issueCode, "length_over_hard_max");
});

test("Phase 3.6: missing, blank, and legacy issueCodes remain compatible across qualitySchemas and normalizeAssessment", () => {
  const { chapterAcceptanceRepairDirectiveSchema } = require("@ai-novel/shared/types/chapterRuntime");
  assert.equal(chapterAcceptanceRepairDirectiveSchema.parse({
    mode: "patch", target: "plot", instruction: "保留旧指令", issueCode: undefined,
  }).issueCode, undefined);
  assert.equal(chapterAcceptanceRepairDirectiveSchema.parse({
    mode: "patch", target: "plot", instruction: "保留空串兼容", issueCode: "   ",
  }).issueCode, undefined);
  assert.equal(chapterAcceptanceRepairDirectiveSchema.parse({
    mode: "patch", target: "plot", instruction: "保留null兼容", issueCode: null,
  }).issueCode, undefined);
  assert.equal(chapterAcceptanceRepairDirectiveSchema.parse({
    mode: "patch", target: "plot", instruction: "保留历史code", issueCode: "word_count_too_long",
  }).issueCode, "word_count_too_long");
});

test("Phase 3.7: running normalizeAssessment twice is strictly idempotent without duplicating directives or tags", () => {
  const scenarios = [
    { content: "字".repeat(2750), target: 2000 },
    { content: "字".repeat(2400), target: 2000 },
    { content: "字".repeat(2020), target: 2000 },
    { content: "字".repeat(1550), target: 2000 },
    { content: "字".repeat(1100), target: 2000 },
  ];
  for (const { content, target } of scenarios) {
    const raw = createAssessment({
      status: "repairable",
      repairability: "patchable_obligation_gap",
      continuePolicy: "repair_once",
      blockingIssues: [
        { severity: "high", category: "continuity", code: "c1", evidence: "证据", fixSuggestion: "修复" },
      ],
      repairDirectives: [
        { mode: "patch", target: "continuity", issueCode: "c1", instruction: "修复连续性。" },
      ],
      riskTags: ["c1"],
    });
    const once = normalizeAssessment(raw, content, target);
    const twice = normalizeAssessment(once, content, target);
    assert.deepEqual(twice, once, `normalizeAssessment must be idempotent for length=${content.length}, target=${target}`);
  }
});

test("normalizeAssessment preserves needs_manual_review and pause when a remaining independent directive requires manual mode (#509 P2-2)", () => {
  const normalized = normalizeAssessment(createAssessment({
    status: "needs_manual_review",
    repairability: "patchable_obligation_gap",
    continuePolicy: "pause",
    blockingIssues: [{
      severity: "high",
      category: "plot",
      code: "length_insufficient",
      evidence: "误判正文偏短。",
      fixSuggestion: "扩写正文。",
    }],
    repairDirectives: [
      {
        mode: "patch",
        target: "plot",
        issueCode: "length_insufficient",
        instruction: "扩写正文。",
      },
      {
        mode: "manual",
        target: "character",
        instruction: "主角关键动机转折涉及后续主线，需作者人工确认后再继续。",
      },
    ],
    riskTags: ["length_insufficient", "character_arc_review"],
  }), "字".repeat(6025), 6000);

  assert.equal(normalized.blockingIssues.length, 0);
  assert.deepEqual(
    normalized.repairDirectives.map((d) => ({ mode: d.mode, instruction: d.instruction })),
    [{ mode: "manual", instruction: "主角关键动机转折涉及后续主线，需作者人工确认后再继续。" }],
  );
  assert.equal(normalized.status, "needs_manual_review");
  assert.equal(normalized.continuePolicy, "pause");
});

test("a paraphrased double ending flagged by acceptance retains its local repair when length is valid (#511)", () => {
  const content = "雨".repeat(1960) + "他看着邮戳，决定明天再核实。他翻过信封看邮戳，打算明日再核实。";
  const issue = { severity: "medium", category: "plot", code: "repeated_ending",
    evidence: "决定明天再核实 / 打算明日再核实", fixSuggestion: "合并两次看邮戳的动作和决定" };
  const directive = { mode: "patch", target: "ending", issueCode: issue.code, instruction: issue.fixSuggestion };
  const result = normalizeAssessment(createAssessment({
    status: "repairable", continuePolicy: "repair_once", repairability: "patchable_obligation_gap",
    blockingIssues: [issue], repairDirectives: [directive],
  }), content, 2000);
  assert.equal(result.status, "repairable");
  assert.equal(result.continuePolicy, "repair_once");
  assert.deepEqual(result.repairDirectives, [directive]);
});

test("the writer receives a distinct draft tail after planning material, without requesting another hook", () => {
  const messages = chapterWriterPrompt.render({
    chapterTitle: "邮筒", chapterOrder: 1, novelTitle: "梅雨信箱", mode: "continue",
    continuationBudget: { minAdditionalCharacters: 100, maxAdditionalCharacters: 500, targetAdditionalCharacters: 300 },
  }, { blocks: [
    { group: "current_draft_excerpt", content: "他决定明天核实邮戳。" },
    { group: "chapter_mission", content: "旧城邮局" },
  ] });
  assert.match(messages.at(-1).content, /旧城邮局[\s\S]*【已写正文末段】\n他决定明天核实邮戳。\n【末段结束】/);
  assert.doesNotMatch(messages[0].content, /结尾必须形成新的钩子/);
});
