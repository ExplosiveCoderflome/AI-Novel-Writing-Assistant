const test = require("node:test");
const assert = require("node:assert/strict");

const {
  applyChapterPatchRepairPlan,
} = require("../../shared/dist/types/chapterPatchRepair.js");
const {
  ChapterPatchRepairFailedError,
  ChapterPatchRepairService,
} = require("../dist/services/novel/chapterPatchRepairService.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const {
  runChapterRepairText,
} = require("../dist/services/novel/runtime/repair/chapterRepairRuntime.js");

function patch(id, targetExcerpt, replacement) {
  return { id, targetExcerpt, replacement, reason: "修复对应问题", issueIds: [] };
}

test("patches locate against original prose even when another replacement introduces the same target", () => {
  const result = applyChapterPatchRepairPlan("前段需要补全。后段需要修改。", {
    summary: "修复两处", patches: [
      patch("first", "前段需要补全。", "后段需要修改。前段补全。"),
      patch("second", "后段需要修改。", "后段修改完成。"),
    ],
  });
  assert.equal(result.success, true);
  assert.equal(result.content, "后段需要修改。前段补全。后段修改完成。");
});

test("overlapping patches are reported as conflicts and leave all original prose intact", () => {
  const content = "开头需要调整。角色开门，进入房间，放下佩剑。结尾需要收束。";
  for (const targets of [
    ["角色开门，进入房间，放下佩剑。", "进入房间，放下佩剑。"],
    ["角色开门，进入房间，", "进入房间，放下佩剑。"],
  ]) {
    for (const order of [targets, [...targets].reverse()]) {
      const result = applyChapterPatchRepairPlan(content, {
        summary: "修复重叠问题", patches: [
          patch("opening", "开头需要调整。", "开头调整完成。"),
          ...order.map((target, i) => patch(`overlap-${i}`, target, "替换后的完整片段。")),
        ],
      });
      assert.equal(result.success, false);
      assert.equal(result.content, content);
      assert.deepEqual(result.appliedPatchIds, []);
      assert.ok(result.failures.every(failure => failure.failureType === "overlapping_target"));
      assert.deepEqual(new Set(result.failures.map(f => f.patchId)), new Set(["overlap-0", "overlap-1"]));
    }
  }
});

test("a missing patch target rejects the whole plan rather than returning partially edited prose", () => {
  const content = "第一段需要调整。第二段保留原文。";
  const result = applyChapterPatchRepairPlan(content, {
    summary: "不可定位的计划", patches: [
      patch("valid", "第一段需要调整。", "第一段调整完成。"),
      patch("missing", "不存在的目标句段。", "第二段调整完成。"),
    ],
  });
  assert.equal(result.success, false);
  assert.equal(result.content, content);
  assert.deepEqual(result.appliedPatchIds, []);
  assert.equal(result.failures[0].failureType, "missing_target");
});

test("applyChapterPatchRepairPlan applies exact single-location patches", () => {
  const result = applyChapterPatchRepairPlan("第一段承接断裂。第二段继续推进。", {
    strategy: "patch_first",
    summary: "补足承接。",
    patches: [{
      id: "patch-1",
      targetExcerpt: "第一段承接断裂。",
      replacement: "第一段补上前因后果，承接自然。",
      reason: "修复承接问题。",
      issueIds: ["issue-1"],
    }],
    requiresFullRewrite: false,
    escalationReason: null,
  });

  assert.equal(result.success, true);
  assert.equal(result.content, "第一段补上前因后果，承接自然。第二段继续推进。");
  assert.deepEqual(result.appliedPatchIds, ["patch-1"]);
  assert.deepEqual(result.failures, []);
});

test("applyChapterPatchRepairPlan allows deleting unique target excerpts", () => {
  const result = applyChapterPatchRepairPlan("开头重复段落。正文继续推进。", {
    strategy: "patch_first",
    summary: "删除重复段落。",
    patches: [{
      id: "patch-delete",
      targetExcerpt: "开头重复段落。",
      replacement: "",
      reason: "删除重复内容。",
      issueIds: [],
    }],
    requiresFullRewrite: false,
    escalationReason: null,
  });

  assert.equal(result.success, true);
  assert.equal(result.content, "正文继续推进。");
  assert.deepEqual(result.appliedPatchIds, ["patch-delete"]);
  assert.deepEqual(result.failures, []);
});

test("applyChapterPatchRepairPlan rejects ambiguous target excerpts", () => {
  const result = applyChapterPatchRepairPlan("重复承接片段。重复承接片段。", {
    strategy: "patch_first",
    summary: "尝试修复重复。",
    patches: [{
      id: "patch-dup",
      targetExcerpt: "重复承接片段。",
      replacement: "替换后的片段。",
      reason: "目标片段重复。",
      issueIds: [],
    }],
    requiresFullRewrite: false,
    escalationReason: null,
  });

  assert.equal(result.success, false);
  assert.equal(result.content, "重复承接片段。重复承接片段。");
  assert.equal(result.failures[0].patchId, "patch-dup");
  assert.equal(result.failures[0].failureType, "ambiguous_target");
});

test("applyChapterPatchRepairPlan applies unique whitespace-normalized patches", () => {
  const result = applyChapterPatchRepairPlan("殿下？\n\n苏哲猛地抬头，目光扫过屋内陈设。", {
    strategy: "patch_first",
    summary: "修复跨段补丁。",
    patches: [{
      id: "patch-space",
      targetExcerpt: "殿下？苏哲猛地抬头，目光扫过屋内陈设。",
      replacement: "殿下？\n\n苏哲猛地抬头，终于意识到这具身体的身份不简单。",
      reason: "目标片段只存在换行差异。",
      issueIds: [],
    }],
    requiresFullRewrite: false,
    escalationReason: null,
  });

  assert.equal(result.success, true);
  assert.equal(result.content, "殿下？\n\n苏哲猛地抬头，终于意识到这具身体的身份不简单。");
  assert.deepEqual(result.appliedPatchIds, ["patch-space"]);
  assert.equal(result.appliedPatches[0].matchedBy, "normalized_whitespace");
});

test("applyChapterPatchRepairPlan rejects ambiguous whitespace-normalized matches", () => {
  const result = applyChapterPatchRepairPlan("殿下？\n\n苏哲醒来。殿下？ 苏哲醒来。", {
    strategy: "patch_first",
    summary: "尝试修复重复跨段。",
    patches: [{
      id: "patch-space-dup",
      targetExcerpt: "殿下？苏哲醒来。",
      replacement: "殿下？苏哲彻底醒来。",
      reason: "目标片段去除空白后重复。",
      issueIds: [],
    }],
    requiresFullRewrite: false,
    escalationReason: null,
  });

  assert.equal(result.success, false);
  assert.equal(result.content, "殿下？\n\n苏哲醒来。殿下？ 苏哲醒来。");
  assert.equal(result.failures[0].failureType, "ambiguous_target");
  assert.equal(result.failures[0].matchedBy, "normalized_whitespace");
});

test("applyChapterPatchRepairPlan reports no_effect when replacement keeps content unchanged", () => {
  const result = applyChapterPatchRepairPlan("正文保持不变。", {
    strategy: "patch_first",
    summary: "无变化补丁。",
    patches: [{
      id: "patch-no-effect",
      targetExcerpt: "正文保持不变。",
      replacement: "正文保持不变。",
      reason: "替换后无变化。",
      issueIds: [],
    }],
    requiresFullRewrite: false,
    escalationReason: null,
  });

  assert.equal(result.success, false);
  assert.equal(result.failures[0].failureType, "no_effect");
});

test("applyChapterPatchRepairPlan rejects full rewrite plans", () => {
  const result = applyChapterPatchRepairPlan("正文。", {
    strategy: "full_rewrite",
    summary: "需要重写。",
    patches: [],
    requiresFullRewrite: true,
    escalationReason: "结构性缺章。",
  });

  assert.equal(result.success, false);
  assert.equal(result.content, "正文。");
  assert.equal(result.failures[0].patchId, "plan");
});

test("ChapterPatchRepairService does not run local repair in rewrite-only modes", async () => {
  const service = new ChapterPatchRepairService();

  await assert.rejects(
    () => service.repair({
      novelTitle: "测试小说",
      chapterTitle: "第一章",
      content: "已有正文。",
      issues: [],
      repairMode: "heavy_repair",
    }),
    ChapterPatchRepairFailedError,
  );

  await assert.rejects(
    () => service.repair({
      novelTitle: "测试小说",
      chapterTitle: "第一章",
      content: "已有正文。",
      issues: [],
      repairMode: "detect_only",
    }),
    ChapterPatchRepairFailedError,
  );
});

test("runChapterRepairText performs a full rewrite only when heavy repair is explicit", async () => {
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  let patchCalls = 0;
  promptRunner.runStructuredPrompt = async () => {
    patchCalls += 1;
    throw new Error("heavy repair must skip patch planning");
  };
  promptRunner.setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield { content: "用户明确选择后的整章重写稿。" };
      },
    }),
  }));

  try {
    const result = await runChapterRepairText({
      novelId: "novel-1",
      chapterId: "chapter-1",
      novelTitle: "测试小说",
      chapterTitle: "第一章",
      content: "需要整章重写的原稿。",
      issues: [],
      options: { repairMode: "heavy_repair" },
    });

    assert.equal(result.content, "用户明确选择后的整章重写稿。");
    assert.equal(result.finalRepairMode, "heavy_repair");
    assert.equal(patchCalls, 0);
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
    promptRunner.setPromptRunnerLLMFactoryForTests();
  }
});

test("ChapterPatchRepairService reports structured patch schema failures as recoverable", async () => {
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  promptRunner.runStructuredPrompt = async () => {
    throw new Error("patches.1.targetExcerpt: Too small");
  };

  try {
    await assert.rejects(
      () => new ChapterPatchRepairService().repair({
        novelTitle: "测试小说",
        chapterTitle: "第一章",
        content: "已有正文足够执行修复。",
        issues: [],
        repairMode: "light_repair",
      }),
      (error) => {
        assert.equal(error instanceof ChapterPatchRepairFailedError, true);
        assert.match(error.message, /修文方案无法安全使用/);
        assert.doesNotMatch(error.message, /targetExcerpt|Too small/);
        return true;
      },
    );
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("ChapterPatchRepairService converts unsafe apply-stage patch validation into recoverable failure", async () => {
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  promptRunner.runStructuredPrompt = async () => ({
    output: {
      strategy: "patch_first",
      summary: "尝试局部修文。",
      patches: [{
        id: "patch-short-target",
        targetExcerpt: "短",
        replacement: "替换后的安全句段。",
        reason: "模型给出了过短定位片段。",
        issueIds: [],
      }],
      requiresFullRewrite: false,
      escalationReason: null,
    },
  });

  try {
    await assert.rejects(
      () => new ChapterPatchRepairService().repair({
        novelTitle: "测试小说",
        chapterTitle: "第一章",
        content: "已有正文足够执行修复。",
        issues: [{
          severity: "medium",
          category: "coherence",
          evidence: "正文承接略弱。",
          fixSuggestion: "补足承接。",
        }],
        repairMode: "light_repair",
      }),
      (error) => {
        assert.equal(error instanceof ChapterPatchRepairFailedError, true);
        assert.match(error.message, /修文方案无法安全使用/);
        assert.doesNotMatch(error.message, /targetExcerpt|Too small/);
        return true;
      },
    );
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("runChapterRepairText preserves AI directive modes in the patch request instead of only flattened advice", async () => {
  const previous = promptRunner.runStructuredPrompt;
  const directives = [
    { mode: "patch", target: "plot", instruction: "补齐当前行动的代价" },
    { mode: "manual", target: "character", instruction: "复查未出场角色的后续计划" },
  ];
  let payload;
  promptRunner.runStructuredPrompt = async request => {
    payload = JSON.parse(request.promptInput.issuesJson);
    return { output: { summary: "修复行动", patches: [{ id: "p", targetExcerpt: "主角直接走进门里。", replacement: "主角留下佩刀，走进门里。", reason: "交代代价", issueIds: [] }] } };
  };
  try {
    const result = await runChapterRepairText({
      novelId: "n", chapterId: "c", novelTitle: "小说", chapterTitle: "章", content: "主角直接走进门里。",
      issues: [{ severity: "medium", category: "pacing", evidence: "行动缺乏代价", fixSuggestion: "补齐代价" }],
      runtimePackage: { meta: { repairDirectives: directives }, audit: { openIssues: [] }, context: {} },
      options: { repairMode: "light_repair" },
    });
    assert.deepEqual(payload.repairDirectives, directives);
    assert.equal(payload.issues.length, 1);
    assert.equal(result.content, "主角留下佩刀，走进门里。");
  } finally { promptRunner.runStructuredPrompt = previous; }
});


const repairRuntime = require("../dist/services/novel/runtime/repair/chapterRepairRuntime.js");
const { ChapterRepairStreamRuntime } = require("../dist/services/novel/runtime/repair/ChapterRepairStreamRuntime.js");
const { AppError, errorHandler } = require("../dist/middleware/errorHandler.js");
const { prisma } = require("../dist/db/prisma.js");
const { streamToSSE } = require("../dist/llm/streaming.js");
const originalProse = "  本章正文完整兑现了当前任务。\n保留这一行的原始换行。  ";
const unchangedReason = "正文已兑现本章合同，无需修改。";
const emptyPlan = { strategy: "patch_first", summary: unchangedReason, patches: [], requiresFullRewrite: false };
const repairInput = { novelId: "n", chapterId: "c", novelTitle: "小说", chapterTitle: "本章", content: originalProse,
  issues: [], options: { repairMode: "light_repair" } };

function replaceMethod(t, target, key, replacement) {
  const previous = target[key];
  target[key] = replacement;
  t.after(() => { target[key] = previous; });
}

test("legal empty patch plans preserve prose and remain explicit no-change results through the runtime", async (t) => {
  t.mock.method(promptRunner, "runStructuredPrompt", async () => ({ output: emptyPlan }));
  const repaired = await new ChapterPatchRepairService().repair({ ...repairInput, repairMode: "light_repair" });
  assert.equal(repaired.noChange, true);
  assert.equal(repaired.noChangeReason, unchangedReason);
  assert.equal(repaired.content, originalProse);
  assert.deepEqual(repaired.appliedPatchIds, []);
  const prepared = await repairRuntime.prepareChapterRepairExecution(repairInput);
  assert.equal(prepared.kind, "no_change");
  assert.equal(prepared.noChange, true);
  assert.equal(prepared.reason, unchangedReason);
  const executed = await runChapterRepairText(repairInput);
  assert.equal(executed.noChange, true);
  assert.equal(executed.noChangeReason, unchangedReason);
  assert.equal(executed.content, originalProse);
});

for (const [failureType, content, plan] of [
  ["missing_target", "这是需要保留的原稿。", { patches: [patch("p", "这是不存在的目标。", "替换后的正文句段。")] }],
  ["ambiguous_target", "这是重复的目标。这里过渡。这是重复的目标。", { patches: [patch("p", "这是重复的目标。", "替换后的正文句段。")] }],
  ["overlapping_target", "角色开门，进入房间，放下佩剑。", { patches: [patch("p", "角色开门，进入房间，放下佩剑。", "角色放下佩剑后进门。"), patch("q", "进入房间，放下佩剑。", "进入房间并关上门。")] }],
  ["no_effect", "这是需要保留的原稿。", { patches: [patch("p", "这是需要保留的原稿。", "这是需要保留的原稿。")] }],
  ["requires_full_rewrite", originalProse, { strategy: "full_rewrite", patches: [], requiresFullRewrite: true }],
  ["requires_full_rewrite", originalProse, { strategy: "patch_first", patches: [], requiresFullRewrite: true }],
  ["requires_full_rewrite", originalProse, { strategy: "full_rewrite", patches: [], requiresFullRewrite: false }],
]) {
  test(`real patch failure ${failureType} remains a readable 422 error`, async (t) => {
    t.mock.method(promptRunner, "runStructuredPrompt", async () => ({ output: { ...emptyPlan, ...plan } }));
    await assert.rejects(new ChapterPatchRepairService().repair({ ...repairInput, content, repairMode: "light_repair" }), error => {
      assert.ok(error instanceof ChapterPatchRepairFailedError);
      assert.ok(error instanceof AppError);
      assert.equal(error.statusCode, 422);
      assert.equal(error.code, "CHAPTER_PATCH_REPAIR_FAILED");
      assert.ok(error.applyResult.failures.some(item => item.failureType === failureType));
      const response = { locals: {}, setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
      errorHandler(error, { method: "POST", originalUrl: "/repair", res: response }, response, () => {});
      assert.equal(response.statusCode, 422);
      assert.equal(response.body.error, error.message);
      assert.equal(response.body.code, "CHAPTER_PATCH_REPAIR_FAILED");
      assert.equal(response.body.uiMessage.key, "errors:chapterPatchRepairFailed");
      return true;
    });
  });
}

function manualRepairFixture(t, auditIssues = []) {
  const calls = { writes: [], auditReads: [], auditRuns: [], prepared: [], resolved: [], finalized: [], updates: [] };
  const chapter = {
    id: "c",
    order: 3,
    title: "本章",
    content: originalProse,
    riskFlags: null,
    repairHistory: null,
    chapterStatus: "needs_repair",
    generationState: "reviewed",
    updatedAt: new Date("2026-12-26T00:00:00.000Z"),
  };
  const applyUpdate = (where, data) => {
    if (where.id !== chapter.id) return { count: 0 };
    if (where.updatedAt && where.updatedAt.getTime() !== chapter.updatedAt.getTime()) return { count: 0 };
    calls.updates.push(data);
    Object.assign(chapter, data);
    chapter.updatedAt = new Date(chapter.updatedAt.getTime() + 1);
    return { count: 1 };
  };
  replaceMethod(t, prisma.novel, "findUnique", async () => ({ id: "n", title: "小说" }));
  replaceMethod(t, prisma.chapter, "findFirst", async () => ({ ...chapter }));
  replaceMethod(t, prisma.chapter, "findUnique", async () => ({ ...chapter }));
  replaceMethod(t, prisma.chapter, "update", async ({ where, data }) => {
    applyUpdate(where, data);
    return { ...chapter };
  });
  replaceMethod(t, prisma.chapter, "updateMany", async ({ where, data }) => applyUpdate(where, data));
  replaceMethod(t, prisma, "$transaction", async (callback) => callback(prisma));
  replaceMethod(t, prisma.novelBible, "findUnique", async () => null);
  replaceMethod(t, prisma.auditIssue, "findMany", async args => { calls.auditReads.push(args); return auditIssues; });
  replaceMethod(t, directorAutomationLedgerEventService, "recordQualityLoopAssessment", async () => null);
  t.mock.method(repairRuntime, "prepareChapterRepairExecution", async input => {
    calls.prepared.push(input);
    return { kind: "no_change", noChange: true, content: originalProse, reason: unchangedReason, issues: input.issues, finalRepairMode: "light_repair", modeHint: "" };
  });
  const unexpectedWrite = name => async () => { calls.writes.push(name); throw new Error(`Unexpected ${name}`); };
  const runtime = new ChapterRepairStreamRuntime({
    assembler: { assemble: async () => ({ contextPackage: { chapter: { order: 3 }, chapterRepairContext: {} } }) },
    auditService: { auditChapter: async (...args) => {
      calls.auditRuns.push(args);
      return { issues: [{ severity: "medium", category: "coherence", evidence: "重新审校发现的问题", fixSuggestion: "核对承接" }] };
    } },
    lifecycleService: { saveWorkingContent: unexpectedWrite("save"), markGenerationState: unexpectedWrite("approve") },
    contentFinalizationService: { finalizeChapterContent: async input => {
      calls.finalized.push(input);
      return {
        finalContent: input.content,
        needsRepair: true,
        styleReview: null,
        runtimePackage: {
          audit: {
            score: { coherence: 62, repetition: 70, pacing: 65, voice: 68, engagement: 64, overall: 66 },
            hasBlockingIssues: true,
            openIssues: auditIssues.map(item => ({
              auditType: item.auditType,
              severity: item.severity,
              code: item.id,
              evidence: item.evidence,
              fixSuggestion: item.fixSuggestion,
            })),
            reports: [],
          },
          meta: { acceptanceStatus: "repairable", continuePolicy: "repair_once", riskTags: [] },
          timelineCheck: { status: "passed" },
          context: { chapter: { order: 3 }, styleContext: null },
          failureClassification: { code: "none", summary: "", decisionReason: "", blockingObligations: [] },
          replanRecommendation: null,
        },
      };
    } },
    artifactSyncService: { syncChapterArtifacts: unexpectedWrite("artifacts") },
    resolveAuditIssues: unexpectedWrite("resolveIssues"),
  });
  return { runtime, calls, chapter };
}

test("empty review issues load the requested real audit issue instead of inventing a score-only repair", async (t) => {
  const issue = { id: "real-issue", auditType: "continuity", severity: "high", evidence: "前后地点矛盾。", fixSuggestion: "统一地点。", status: "open" };
  const h = manualRepairFixture(t, [issue]);
  const result = await h.runtime.createRepairStream("n", "c", { reviewIssues: [], auditIssueIds: [issue.id] });
  assert.equal(h.calls.auditReads.length, 1);
  assert.deepEqual(h.calls.auditReads[0].where.id.in, [issue.id]);
  assert.equal(h.calls.auditRuns.length, 0);
  assert.equal(h.calls.prepared[0].issues[0].evidence, issue.evidence);
  assert.equal(h.calls.prepared[0].issues[0].category, "coherence");
  const writes = [];
  const response = { writableEnded: false, setHeader() {}, flushHeaders() {}, write(value) { writes.push(value); }, end() { this.writableEnded = true; } };
  await streamToSSE(response, result.stream, result.onDone);
  const frames = writes.map(value => JSON.parse(value.trim().slice(6)));
  assert.equal(frames[0].type, "chunk");
  assert.equal(frames[0].content, originalProse);
  const status = frames.find(frame => frame.type === "run_status" && frame.phase === "completed");
  assert.equal(status.status, "succeeded");
  assert.equal(status.phase, "completed");
  assert.match(status.message, /无需修改/);
  assert.ok(status.message.includes(unchangedReason));
  assert.equal(status.uiMessage.key, "novelEditor:repairNoChange");
  assert.equal(frames.at(-1).type, "done");
  assert.equal(frames.at(-1).fullContent, originalProse);
  assert.deepEqual(h.calls.writes, []);
  assert.equal(h.calls.finalized.length, 1);
  assert.equal(h.calls.updates.length, 1);
  assert.equal(JSON.parse(h.calls.updates[0].riskFlags).qualityLoop.source, "repair_recheck");
  assert.equal(h.chapter.generationState, "reviewed");
  assert.equal(issue.status, "open");
});

test("empty review issues without usable audit IDs still perform the read-only discovery audit", async (t) => {
  const h = manualRepairFixture(t);
  await h.runtime.createRepairStream("n", "c", { reviewIssues: [] });
  assert.equal(h.calls.auditRuns.length, 1);
  assert.equal(h.calls.prepared[0].issues[0].evidence, "重新审校发现的问题");
});

test("explicit non-empty review issues retain precedence without another audit", async (t) => {
  const h = manualRepairFixture(t);
  const issues = [{ severity: "medium", category: "pacing", evidence: "作者指定的正文问题", fixSuggestion: "压缩重复" }];
  await h.runtime.createRepairStream("n", "c", { reviewIssues: issues, auditIssueIds: ["other"] });
  assert.deepEqual(h.calls.prepared[0].issues, issues);
  assert.equal(h.calls.auditReads.length, 0);
  assert.equal(h.calls.auditRuns.length, 0);
});


test("an invalid empty plan cannot bypass schema validation as a no-op", async (t) => {
  t.mock.method(promptRunner, "runStructuredPrompt", async () => ({ output: { ...emptyPlan, summary: "" } }));
  await assert.rejects(new ChapterPatchRepairService().repair({ ...repairInput, repairMode: "light_repair" }), error => {
    assert.ok(error instanceof ChapterPatchRepairFailedError);
    assert.equal(error.statusCode, 422);
    assert.doesNotMatch(error.message, /summary|too_small/);
    assert.equal(error.details.uiMessage.key, "errors:chapterPatchPlanInvalid");
    return true;
  });
});


for (const requiresFullRewrite of [false, undefined]) {
  test(`an empty plan with escalation is not a no-op (rewrite flag ${requiresFullRewrite})`, async (t) => {
    const reason = "需要整章重写才能兑现本章合同。";
    t.mock.method(promptRunner, "runStructuredPrompt", async () => ({ output: { ...emptyPlan, requiresFullRewrite, escalationReason: reason } }));
    await assert.rejects(new ChapterPatchRepairService().repair({ ...repairInput, repairMode: "light_repair" }), error => {
      assert.ok(error instanceof ChapterPatchRepairFailedError);
      assert.equal(error.statusCode, 422);
      assert.equal(error.message, reason);
      assert.equal(error.noChange, undefined);
      return true;
    });
  });
}

test("a whitespace-only escalation reason still permits a legal empty plan", async (t) => {
  t.mock.method(promptRunner, "runStructuredPrompt", async () => ({ output: { ...emptyPlan, escalationReason: "  " } }));
  const result = await new ChapterPatchRepairService().repair({ ...repairInput, repairMode: "light_repair" });
  assert.equal(result.noChange, true);
  assert.equal(result.content, originalProse);
});

test("raw JSON and schema diagnostics stay in logs and out of the public 422 response", async (t) => {
  const { ZodError } = require("zod");
  const { StructuredOutputError } = require("../dist/llm/structuredOutput.js");
  const { chapterPatchRepairPlanSchema } = require("../../shared/dist/types/chapterPatchRepair.js");
  const validation = chapterPatchRepairPlanSchema.safeParse({ ...emptyPlan, patches: [patch("p", "短", "替换后的句段")] });
  assert.ok(validation.error instanceof ZodError);
  const errors = [new SyntaxError("Unexpected token '{' at JSON position 21"), validation.error,
    new StructuredOutputError({ category: "schema_mismatch", message: "patches.0.targetExcerpt: Too small", diagnostics: {} })];
  const logs = [];
  t.mock.method(console, "warn", (...args) => logs.push(args));
  for (const cause of errors) {
    t.mock.method(promptRunner, "runStructuredPrompt", async () => { throw cause; });
    await assert.rejects(new ChapterPatchRepairService().repair({ ...repairInput, repairMode: "light_repair" }), error => {
      const response = { locals: {}, setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
      errorHandler(error, { res: response }, response, () => {});
      assert.equal(response.statusCode, 422);
      assert.equal(response.body.code, "CHAPTER_PATCH_REPAIR_FAILED");
      assert.equal(response.body.uiMessage.key, "errors:chapterPatchPlanInvalid");
      assert.doesNotMatch(JSON.stringify(response.body), /Unexpected token|targetExcerpt|too_small|Too small|schema_mismatch/);
      assert.ok(logs.some(args => args[1]?.error === cause));
      return true;
    });
  }
});


test("readable configuration and model connection guidance survives plan error formatting", async (t) => {
  t.mock.method(console, "warn", () => {});
  for (const cause of [new AppError("请到模型与厂商补充 API Key。", 400), Object.assign(new Error("fetch failed"), { code: "ECONNREFUSED" })]) {
    t.mock.method(promptRunner, "runStructuredPrompt", async () => { throw cause; });
    await assert.rejects(new ChapterPatchRepairService().repair({ ...repairInput, repairMode: "light_repair" }), error => {
      assert.equal(error.statusCode, 422);
      assert.match(error.message, cause instanceof AppError ? /API Key/ : /无法连接模型服务/);
      return true;
    });
  }
});

const {
  classifyChapterQualityLoopRiskFlags,
  readChapterQualityDebtDetails,
} = require("../../shared/dist/types/chapterQualityLoop.js");
const {
  directorAutomationLedgerEventService,
} = require("../dist/services/novel/director/runtime/DirectorAutomationLedgerEventService.js");
const {
  buildDirectorWorkspaceArtifactInventory,
  chapterNeedsRepairTicket,
} = require("../dist/services/novel/director/runtime/DirectorWorkspaceArtifactInventory.js");
const {
  isCurrentChapterProductionCompleted,
} = require("../dist/services/novel/production/completion/ChapterProductionCompletionPolicy.js");
const {
  CHAPTER_ARTIFACT_BOUNDARY_TYPE,
} = require("../dist/services/novel/runtime/artifactSync/ChapterArtifactSyncBoundary.js");
const {
  buildChapterArtifactContentHash,
} = require("../dist/services/novel/runtime/artifactSync/ChapterArtifactContentVersion.js");

function patchedRepairFixture(t, {
  preparedKind = "patched",
  pass,
  score,
  needsRepair = !pass,
  timelineStatus = "passed",
  openIssues = [],
  riskTags = [],
  acceptanceStatus,
  continuePolicy,
  initialRiskFlags = null,
  initialRepairHistory = null,
  finalizedError = null,
}) {
  const repairedProse = "本章正文已修复并补齐冲突转折。";
  const finalContent = preparedKind === "no_change" ? originalProse : repairedProse;
  const calls = { saved: [], finalized: [], synced: [], updates: [], states: [], resolved: [] };
  const chapter = {
    id: "c",
    order: 3,
    title: "本章",
    content: originalProse,
    riskFlags: initialRiskFlags,
    repairHistory: initialRepairHistory,
    chapterStatus: "needs_repair",
    generationState: preparedKind === "no_change" ? "reviewed" : "repaired",
    updatedAt: new Date("2026-12-26T00:00:00.000Z"),
  };
  const applyUpdate = (where, data) => {
    if (where.id !== chapter.id) return { count: 0 };
    if (where.updatedAt && where.updatedAt.getTime() !== chapter.updatedAt.getTime()) return { count: 0 };
    calls.updates.push(data);
    Object.assign(chapter, data);
    chapter.updatedAt = new Date(chapter.updatedAt.getTime() + 1);
    return { count: 1 };
  };
  replaceMethod(t, prisma.novel, "findUnique", async () => ({ id: "n", title: "小说" }));
  replaceMethod(t, prisma.chapter, "findFirst", async () => ({ ...chapter }));
  replaceMethod(t, prisma.chapter, "findUnique", async () => ({ ...chapter }));
  replaceMethod(t, prisma.chapter, "update", async ({ where, data }) => {
    applyUpdate(where, data);
    return { ...chapter };
  });
  replaceMethod(t, prisma.chapter, "updateMany", async ({ where, data }) => applyUpdate(where, data));
  replaceMethod(t, prisma, "$transaction", async (callback) => callback(prisma));
  replaceMethod(t, prisma.novelBible, "findUnique", async () => null);
  replaceMethod(t, prisma.auditIssue, "findMany", async () => []);
  replaceMethod(t, directorAutomationLedgerEventService, "recordQualityLoopAssessment", async () => null);
  t.mock.method(repairRuntime, "prepareChapterRepairExecution", async () => (
    preparedKind === "no_change"
      ? {
          kind: "no_change",
          noChange: true,
          content: originalProse,
          reason: unchangedReason,
          issues: [],
          finalRepairMode: "light_repair",
          modeHint: "",
        }
      : {
          kind: "patched",
          content: repairedProse,
          issues: [],
          finalRepairMode: "light_repair",
          modeHint: "",
        }
  ));
  const effectiveScore = score ?? (pass
    ? { coherence: 84, repetition: 82, pacing: 80, voice: 82, engagement: 81, overall: 82 }
    : { coherence: 62, repetition: 68, pacing: 60, voice: 66, engagement: 60, overall: 63 });
  const runtimePackage = {
    audit: { score: effectiveScore, hasBlockingIssues: !pass && timelineStatus === "passed" && !score, openIssues, reports: [] },
    meta: {
      acceptanceStatus: acceptanceStatus ?? (pass ? "accepted" : "repairable"),
      continuePolicy: continuePolicy ?? (pass ? "continue" : "repair_once"),
      riskTags,
    },
    timelineCheck: { status: timelineStatus },
    context: { chapter: { order: 3 }, styleContext: null },
    failureClassification: { code: "none", summary: "", decisionReason: "", blockingObligations: [] },
    replanRecommendation: null,
  };
  const runtime = new ChapterRepairStreamRuntime({
    assembler: { assemble: async () => ({ contextPackage: { chapter: { order: 3 }, chapterRepairContext: {} } }) },
    auditService: { auditChapter: async () => ({ issues: [] }) },
    lifecycleService: {
      saveWorkingContent: async (input) => {
        calls.saved.push(input);
        chapter.content = input.content;
        chapter.generationState = input.generationState;
        chapter.chapterStatus = "generating";
        return input.content;
      },
      markGenerationState: async (chapterId, state) => {
        calls.states.push({ chapterId, state });
        chapter.generationState = state;
        if (state === "approved") chapter.chapterStatus = "completed";
      },
    },
    contentFinalizationService: {
      finalizeChapterContent: async (input) => {
        calls.finalized.push(input);
        if (finalizedError) throw finalizedError;
        return { runtimePackage, needsRepair, finalContent, styleReview: null };
      },
    },
    artifactSyncService: {
      syncChapterArtifacts: async (...args) => {
        calls.synced.push(args);
        return { status: "completed", contentHash: "h", completedArtifacts: ["artifact_delta"] };
      },
    },
    resolveAuditIssues: async (novelId, ids) => { calls.resolved.push({ novelId, ids }); },
  });
  return { runtime, calls, chapter, repairedProse, finalContent };
}

function buildCurrentBoundaryCheckpoint(content) {
  return [{
    contentHash: buildChapterArtifactContentHash(content),
    artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE,
    metadataJson: JSON.stringify({ outcome: "completed", completedArtifacts: ["artifact_delta"] }),
  }];
}

async function drainRepairStream(runtime, options) {
  const result = await runtime.createRepairStream("n", "c", options);
  const writes = [];
  const response = { writableEnded: false, setHeader() {}, flushHeaders() {}, write(v) { writes.push(v); }, end() { this.writableEnded = true; } };
  await streamToSSE(response, result.stream, result.onDone);
  return writes.map(v => JSON.parse(v.trim().slice(6)));
}

test("patched manual repair clears quality debt flags when repair cleanly passes", async (t) => {
  const h = patchedRepairFixture(t, {
    pass: true,
    initialRiskFlags: JSON.stringify({ qualityLoop: { overallStatus: "risk", recommendedAction: "patch_repair", terminalAction: "defer_and_continue" } }),
  });
  await drainRepairStream(h.runtime, { auditIssueIds: ["issue-1"] });
  assert.equal(h.calls.updates.length, 1);
  const persisted = h.calls.updates[0];
  const qualityLoop = JSON.parse(persisted.riskFlags).qualityLoop;
  assert.equal(qualityLoop.source, "repair_recheck");
  assert.equal(qualityLoop.chapterOrder, 3);
  assert.equal(qualityLoop.recommendedAction, "continue");
  assert.equal(Object.hasOwn(qualityLoop, "terminalAction"), false);
  assert.equal(Object.hasOwn(qualityLoop, "completionBlocked"), false);
  assert.equal(classifyChapterQualityLoopRiskFlags(persisted.riskFlags), "none");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(persisted.riskFlags), true);
  assert.equal(readChapterQualityDebtDetails(persisted.riskFlags), null);
  assert.equal(persisted.chapterStatus, "completed");
  assert.equal(persisted.generationState, "approved");
  assert.equal(chapterNeedsRepairTicket({ chapterStatus: persisted.chapterStatus, riskFlags: persisted.riskFlags }), false);
  assert.deepEqual(h.calls.states, [{ chapterId: "c", state: "approved" }]);
  assert.deepEqual(h.calls.resolved, [{ novelId: "n", ids: ["issue-1"] }]);
});

test("patched manual repair retains non-blocking quality debt when acceptance passes with soft retention risk", async (t) => {
  const h = patchedRepairFixture(t, {
    pass: true,
    score: { coherence: 82, repetition: 78, pacing: 78, voice: 78, engagement: 78, overall: 76 },
  });
  await drainRepairStream(h.runtime, { auditIssueIds: ["issue-soft"] });
  assert.equal(h.calls.updates.length, 1);
  const persisted = h.calls.updates[0];
  const qualityLoop = JSON.parse(persisted.riskFlags).qualityLoop;
  assert.equal(qualityLoop.source, "repair_recheck");
  assert.equal(qualityLoop.recommendedAction, "patch_repair");
  assert.equal(qualityLoop.terminalAction, "defer_and_continue");
  assert.equal(classifyChapterQualityLoopRiskFlags(persisted.riskFlags), "non_blocking_quality_debt");
  const debtDetails = readChapterQualityDebtDetails(persisted.riskFlags);
  assert.ok(debtDetails);
  assert.equal(debtDetails.source, "repair_recheck");
});

test("patched manual repair records failed assessment without approving or completing the chapter", async (t) => {
  const h = patchedRepairFixture(t, { pass: false });
  await drainRepairStream(h.runtime, { auditIssueIds: ["issue-2"] });
  assert.equal(h.calls.updates.length, 1);
  const persisted = h.calls.updates[0];
  const qualityLoop = JSON.parse(persisted.riskFlags).qualityLoop;
  assert.equal(qualityLoop.source, "repair_recheck");
  assert.equal(qualityLoop.recommendedAction, "patch_repair");
  assert.equal(Object.hasOwn(qualityLoop, "terminalAction"), false);
  assert.equal(persisted.chapterStatus, "needs_repair");
  assert.equal(persisted.generationState, "reviewed");
  assert.deepEqual(h.calls.states, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(
    isCurrentChapterProductionCompleted({
      content: h.chapter.content,
      generationState: persisted.generationState,
      chapterStatus: persisted.chapterStatus,
      riskFlags: persisted.riskFlags,
      artifactSyncCheckpoints: buildCurrentBoundaryCheckpoint(h.repairedProse),
    }),
    false,
  );
});

test("patched manual repair stays needs_repair and blocking when acceptance fails even if raw assessment recommends continue", async (t) => {
  const h = patchedRepairFixture(t, {
    pass: false,
    needsRepair: false,
    score: { coherence: 84, repetition: 82, pacing: 82, voice: 82, engagement: 82, overall: 84 },
    timelineStatus: "failed",
    initialRiskFlags: JSON.stringify({
      qualityLoop: {
        overallStatus: "risk",
        recommendedAction: "patch_repair",
        terminalAction: "defer_and_continue",
      },
    }),
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-3"] });
  assert.equal(h.calls.updates.length, 1);
  const persisted = h.calls.updates[0];
  const qualityLoop = JSON.parse(persisted.riskFlags).qualityLoop;
  assert.equal(qualityLoop.source, "repair_recheck");
  assert.equal(qualityLoop.overallStatus, "risk");
  assert.equal(qualityLoop.recommendedAction, "patch_repair");
  assert.equal(qualityLoop.patchFirstRequired, true);
  assert.equal(qualityLoop.recheckRequired, true);
  assert.equal(qualityLoop.completionBlocked, true);
  assert.equal(Object.hasOwn(qualityLoop, "terminalAction"), false);
  assert.equal(persisted.chapterStatus, "needs_repair");
  assert.equal(persisted.generationState, "reviewed");
  assert.equal(classifyChapterQualityLoopRiskFlags(persisted.riskFlags), "blocking");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(persisted.riskFlags), false);
  assert.equal(readChapterQualityDebtDetails(persisted.riskFlags), null);
  assert.equal(chapterNeedsRepairTicket({ chapterStatus: persisted.chapterStatus, riskFlags: persisted.riskFlags }), true);
  assert.deepEqual(h.calls.states, []);
  assert.deepEqual(h.calls.resolved, []);
  const status = frames.find(frame => frame.type === "run_status" && frame.phase === "completed");
  assert.match(status.message, /仍有问题待继续处理/);
  assert.equal(
    isCurrentChapterProductionCompleted({
      content: h.chapter.content,
      generationState: persisted.generationState,
      chapterStatus: persisted.chapterStatus,
      riskFlags: persisted.riskFlags,
      artifactSyncCheckpoints: buildCurrentBoundaryCheckpoint(h.repairedProse),
    }),
    false,
  );
  const inventory = buildDirectorWorkspaceArtifactInventory({
    novelId: "n",
    hasWorldBinding: false,
    hasSourceKnowledge: false,
    hasContinuationAnalysis: false,
    bookContract: null,
    storyMacro: null,
    characterCount: 0,
    latestCharacter: null,
    volumePlans: [],
    chapterPlanCount: 0,
    volumeChapterPlans: [],
    world: null,
    sourceKnowledgeDocument: null,
    continuationBookAnalysis: null,
    chapters: [{
      id: "c",
      order: 3,
      content: h.chapter.content,
      generationState: persisted.generationState,
      chapterStatus: persisted.chapterStatus,
      riskFlags: persisted.riskFlags,
      repairHistory: persisted.repairHistory ?? null,
      updatedAt: "2026-12-26T00:00:00.000Z",
    }],
    qualityReports: [],
    auditReports: [],
    storyStateSnapshots: [],
    payoffLedgerItems: [],
    characterResourceItems: [],
    draftedChapterCount: 1,
    pendingRepairChapterCount: 1,
  });
  assert.equal(inventory.artifacts.some((artifact) => artifact.artifactType === "repair_ticket"), true);
});

for (const preparedKind of ["patched", "no_change"]) {
  for (const acceptanceStatus of ["repairable", "needs_manual_review"]) {
    test(`${preparedKind} manual repair blocks completion when acceptanceStatus is ${acceptanceStatus} despite high score`, async (t) => {
      const h = patchedRepairFixture(t, {
        preparedKind,
        pass: false,
        needsRepair: false,
        score: { coherence: 88, repetition: 86, pacing: 86, voice: 86, engagement: 86, overall: 87 },
        acceptanceStatus,
        continuePolicy: acceptanceStatus === "needs_manual_review" ? "pause" : "repair_once",
        initialRiskFlags: JSON.stringify({
          qualityLoop: {
            overallStatus: "risk",
            recommendedAction: "patch_repair",
            terminalAction: "defer_and_continue",
          },
        }),
      });
      await drainRepairStream(h.runtime, { auditIssueIds: [`issue-${preparedKind}-${acceptanceStatus}`] });
      assert.equal(h.calls.updates.length, 1);
      const persisted = h.calls.updates[0];
      const qualityLoop = JSON.parse(persisted.riskFlags).qualityLoop;
      assert.equal(qualityLoop.overallStatus, "risk");
      assert.equal(qualityLoop.recommendedAction, "patch_repair");
      assert.equal(qualityLoop.completionBlocked, true);
      assert.equal(Object.hasOwn(qualityLoop, "terminalAction"), false);
      assert.equal(persisted.chapterStatus, "needs_repair");
      assert.equal(persisted.generationState, "reviewed");
      assert.equal(classifyChapterQualityLoopRiskFlags(persisted.riskFlags), "blocking");
      assert.equal(hasContinuableChapterQualityLoopRiskFlags(persisted.riskFlags), false);
      assert.equal(readChapterQualityDebtDetails(persisted.riskFlags), null);
      assert.equal(chapterNeedsRepairTicket({ chapterStatus: persisted.chapterStatus, riskFlags: persisted.riskFlags }), true);
      assert.deepEqual(h.calls.states, []);
      assert.deepEqual(h.calls.resolved, []);
    });
  }
}

test("no_change manual repair clears stale quality debt flags when recheck cleanly passes", async (t) => {
  const staleEvaluatedAt = "2026-01-01T00:00:00.000Z";
  const h = patchedRepairFixture(t, {
    preparedKind: "no_change",
    pass: true,
    initialRiskFlags: JSON.stringify({
      qualityLoop: {
        overallStatus: "risk",
        recommendedAction: "patch_repair",
        terminalAction: "defer_and_continue",
        evaluatedAt: staleEvaluatedAt,
      },
    }),
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-nc-pass"] });
  assert.deepEqual(h.calls.saved, []);
  assert.deepEqual(h.calls.synced, []);
  assert.equal(h.calls.finalized.length, 1);
  assert.equal(h.calls.finalized[0].content, originalProse);
  assert.equal(h.calls.updates.length, 1);
  const persisted = h.calls.updates[0];
  const qualityLoop = JSON.parse(persisted.riskFlags).qualityLoop;
  assert.equal(qualityLoop.source, "repair_recheck");
  assert.equal(qualityLoop.chapterOrder, 3);
  assert.equal(qualityLoop.recommendedAction, "continue");
  assert.equal(Object.hasOwn(qualityLoop, "terminalAction"), false);
  assert.equal(Object.hasOwn(qualityLoop, "completionBlocked"), false);
  assert.notEqual(qualityLoop.evaluatedAt, staleEvaluatedAt);
  assert.equal(classifyChapterQualityLoopRiskFlags(persisted.riskFlags), "none");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(persisted.riskFlags), true);
  assert.equal(readChapterQualityDebtDetails(persisted.riskFlags), null);
  assert.equal(persisted.chapterStatus, "completed");
  assert.equal(persisted.generationState, "approved");
  assert.equal(chapterNeedsRepairTicket({ chapterStatus: persisted.chapterStatus, riskFlags: persisted.riskFlags }), false);
  assert.deepEqual(h.calls.states, [{ chapterId: "c", state: "approved" }]);
  assert.deepEqual(h.calls.resolved, [{ novelId: "n", ids: ["issue-nc-pass"] }]);
  const status = frames.find(frame => frame.type === "run_status" && frame.phase === "completed");
  assert.equal(status.status, "succeeded");
  assert.equal(status.uiMessage.key, "novelEditor:repairNoChange");
  assert.match(status.message, /复审已通过/);
});

test("no_change manual repair refreshes quality loop and repairHistory without approving when recheck fails", async (t) => {
  const staleEvaluatedAt = "2026-01-01T00:00:00.000Z";
  const oldHistory = "[quality_loop 2026-01-01T00:00:00.000Z] status=risk action=patch_repair terminal=defer_and_continue";
  const h = patchedRepairFixture(t, {
    preparedKind: "no_change",
    pass: false,
    initialRiskFlags: JSON.stringify({
      qualityLoop: {
        overallStatus: "risk",
        recommendedAction: "patch_repair",
        terminalAction: "defer_and_continue",
        evaluatedAt: staleEvaluatedAt,
      },
    }),
    initialRepairHistory: oldHistory,
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-nc-fail"] });
  assert.deepEqual(h.calls.saved, []);
  assert.deepEqual(h.calls.synced, []);
  assert.deepEqual(h.calls.states, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.calls.finalized.length, 1);
  assert.equal(h.calls.finalized[0].content, originalProse);
  assert.equal(h.calls.updates.length, 1);
  const persisted = h.calls.updates[0];
  const qualityLoop = JSON.parse(persisted.riskFlags).qualityLoop;
  assert.equal(qualityLoop.source, "repair_recheck");
  assert.equal(qualityLoop.recommendedAction, "patch_repair");
  assert.equal(Object.hasOwn(qualityLoop, "terminalAction"), false);
  assert.notEqual(qualityLoop.evaluatedAt, staleEvaluatedAt);
  assert.ok(persisted.repairHistory.startsWith(oldHistory));
  assert.ok(persisted.repairHistory.split("\n").length > 1);
  assert.equal(persisted.chapterStatus, "needs_repair");
  assert.equal(persisted.generationState, "reviewed");
  assert.equal(
    isCurrentChapterProductionCompleted({
      content: h.chapter.content,
      generationState: persisted.generationState,
      chapterStatus: persisted.chapterStatus,
      riskFlags: persisted.riskFlags,
      artifactSyncCheckpoints: buildCurrentBoundaryCheckpoint(originalProse),
    }),
    false,
  );
  const status = frames.find(frame => frame.type === "run_status" && frame.phase === "completed");
  assert.equal(status.uiMessage.key, "novelEditor:repairNoChange");
  assert.match(status.message, /仍有问题待继续处理/);
});

test("no_change manual repair does not fabricate pass or continue when acceptance gate is unavailable", async (t) => {
  const h = patchedRepairFixture(t, {
    preparedKind: "no_change",
    pass: true,
    needsRepair: false,
    score: { coherence: 90, repetition: 90, pacing: 90, voice: 90, engagement: 90, overall: 90 },
    riskTags: ["acceptance_gate_unavailable"],
    acceptanceStatus: "continue_with_risk",
    continuePolicy: "continue",
    initialRiskFlags: JSON.stringify({
      qualityLoop: {
        overallStatus: "risk",
        recommendedAction: "patch_repair",
        terminalAction: "defer_and_continue",
        evaluatedAt: "2026-01-01T00:00:00.000Z",
      },
    }),
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-nc-unavailable"] });
  assert.deepEqual(h.calls.saved, []);
  assert.deepEqual(h.calls.synced, []);
  assert.deepEqual(h.calls.states, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.calls.updates.length, 1);
  const persisted = h.calls.updates[0];
  const qualityLoop = JSON.parse(persisted.riskFlags).qualityLoop;
  assert.equal(qualityLoop.source, "repair_recheck");
  assert.equal(qualityLoop.overallStatus, "invalid");
  assert.equal(qualityLoop.recommendedAction, "patch_repair");
  assert.notEqual(qualityLoop.recommendedAction, "continue");
  assert.equal(Object.hasOwn(qualityLoop, "terminalAction"), false);
  assert.equal(persisted.chapterStatus, "needs_repair");
  assert.equal(persisted.generationState, "reviewed");
  const status = frames.find(frame => frame.type === "run_status" && frame.phase === "completed");
  assert.equal(status.uiMessage.key, "novelEditor:repairNoChange");
  assert.match(status.message, /仍有问题待继续处理/);
});

test("no_change manual repair emits stream error without writing fabricated assessment when recheck throws", async (t) => {
  const h = patchedRepairFixture(t, {
    preparedKind: "no_change",
    pass: true,
    finalizedError: new Error("recheck model timeout"),
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-nc-throw"] });
  assert.equal(h.calls.finalized.length, 1);
  assert.deepEqual(h.calls.updates, []);
  assert.deepEqual(h.calls.states, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(frames.some(frame => frame.type === "error"), true);
  assert.equal(frames.some(frame => frame.type === "done"), false);
});
test("no_change manual repair aborts recheck with version conflict if chapter prose changed concurrently", async (t) => {
  const h = patchedRepairFixture(t, {
    preparedKind: "no_change",
    pass: true,
  });
  const result = await h.runtime.createRepairStream("n", "c", { auditIssueIds: ["issue-nc-conflict"] });
  h.chapter.content = "作者在复审前保存了新正文。";
  const writes = [];
  const response = { writableEnded: false, setHeader() {}, flushHeaders() {}, write(v) { writes.push(v); }, end() { this.writableEnded = true; } };
  await streamToSSE(response, result.stream, result.onDone);
  const frames = writes.map(v => JSON.parse(v.trim().slice(6)));
  assert.deepEqual(h.calls.finalized, []);
  assert.deepEqual(h.calls.updates, []);
  assert.deepEqual(h.calls.states, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(frames.some(frame => frame.type === "error"), true);
  assert.equal(frames.some(frame => frame.type === "done"), false);
});

const {
  hasContinuableChapterQualityLoopRiskFlags,
} = require("../../shared/dist/types/chapterQualityLoop.js");
const {
  ChapterContentFinalizationService,
} = require("../dist/services/novel/runtime/ChapterContentFinalizationService.js");
const {
  ChapterLifecycleService,
} = require("../dist/services/novel/runtime/lifecycle/ChapterLifecycleService.js");
const { openConflictService } = require("../dist/services/state/OpenConflictService.js");
const { novelFactService } = require("../dist/services/novel/fact/NovelFactService.js");
const { novelEventBus } = require("../dist/events/publisher.js");

for (const preparedKind of ["no_change", "patched"]) {
  test(`${preparedKind} manual repair records style_review_unavailable as prose_quality risk, not valid/continue`, async (t) => {
    const h = patchedRepairFixture(t, {
      preparedKind,
      pass: true,
      needsRepair: false,
      score: { coherence: 90, repetition: 90, pacing: 90, voice: 90, engagement: 90, overall: 90 },
      riskTags: ["style_review_unavailable"],
      openIssues: [{
        auditType: "mode_fit",
        severity: "medium",
        code: "style_review_unavailable",
        evidence: "写法检查引用校验失败。",
        fixSuggestion: "正文已保留，请从章节页面重新检查写法。",
      }],
      acceptanceStatus: "continue_with_risk",
      continuePolicy: "continue",
      initialRiskFlags: JSON.stringify({
        qualityLoop: {
          overallStatus: "risk",
          recommendedAction: "patch_repair",
          terminalAction: "defer_and_continue",
          evaluatedAt: "2026-01-01T00:00:00.000Z",
        },
      }),
    });
    const frames = await drainRepairStream(h.runtime, { auditIssueIds: [`issue-style-${preparedKind}`] });
    assert.equal(h.calls.updates.length, 1);
    const persisted = h.calls.updates[0];
    const qualityLoop = JSON.parse(persisted.riskFlags).qualityLoop;
    assert.equal(qualityLoop.source, "repair_recheck");
    assert.equal(qualityLoop.overallStatus, "risk");
    assert.equal(qualityLoop.recommendedAction, "patch_repair");
    assert.equal(Object.hasOwn(qualityLoop, "terminalAction"), false);
    const proseSignal = qualityLoop.signals.find((signal) => signal.artifactType === "prose_quality");
    assert.equal(proseSignal.status, "risk");
    assert.ok(proseSignal.issueCodes.includes("style_review_unavailable"));
    assert.equal(classifyChapterQualityLoopRiskFlags(persisted.riskFlags), "blocking");
    assert.equal(hasContinuableChapterQualityLoopRiskFlags(persisted.riskFlags), false);
    assert.match(persisted.repairHistory, /prose_quality:risk/);
    assert.equal(persisted.chapterStatus, "needs_repair");
    assert.equal(persisted.generationState, "reviewed");
    assert.deepEqual(h.calls.states, []);
    assert.deepEqual(h.calls.resolved, []);
    const status = frames.find(frame => frame.type === "run_status" && frame.phase === "completed");
    assert.match(status.message, /仍有问题待继续处理/);
  });
}

function realFinalizerRepairFixture(t, {
  preparedKind = "no_change",
  initialRiskFlags = JSON.stringify({
    qualityLoop: {
      overallStatus: "risk",
      recommendedAction: "patch_repair",
      terminalAction: "defer_and_continue",
      evaluatedAt: "2026-01-01T00:00:00.000Z",
    },
  }),
  riskTags = [],
  acceptanceStatus = "accepted",
  continuePolicy = "continue",
  blockingIssues = [],
  score = { coherence: 88, repetition: 88, pacing: 86, voice: 85, engagement: 88, overall: 87 },
  omitScore = false,
  onRunAcceptanceGate,
  onArtifactSync,
  onTimelineFinalize,
  recordQualityAssessment,
} = {}) {
  const repairedProse = "本章正文已修复并补齐冲突转折。";
  const calls = {
    persisted: [],
    timeline: [],
    statuses: [],
    facts: [],
    events: [],
    synced: [],
    updates: [],
    resolved: [],
  };
  const chapter = {
    id: "c",
    order: 3,
    title: "本章",
    content: originalProse,
    authorProvenance: null,
    riskFlags: initialRiskFlags,
    repairHistory: null,
    chapterStatus: "needs_repair",
    generationState: preparedKind === "no_change" ? "reviewed" : "repaired",
    updatedAt: new Date("2026-12-26T00:00:00.000Z"),
  };
  const applyUpdate = (where, data) => {
    if (where.id !== chapter.id) return { count: 0 };
    if (where.updatedAt && where.updatedAt.getTime() !== chapter.updatedAt.getTime()) return { count: 0 };
    if (where.chapterStatus !== undefined && where.chapterStatus !== chapter.chapterStatus) return { count: 0 };
    calls.updates.push(data);
    Object.assign(chapter, data);
    chapter.updatedAt = new Date(chapter.updatedAt.getTime() + 1);
    return { count: 1 };
  };
  replaceMethod(t, prisma.novel, "findUnique", async () => ({ id: "n", title: "小说" }));
  replaceMethod(t, prisma.chapter, "findFirst", async () => ({ ...chapter }));
  replaceMethod(t, prisma.chapter, "findUnique", async () => ({ ...chapter }));
  replaceMethod(t, prisma.chapter, "update", async ({ where, data }) => {
    applyUpdate(where, data);
    return { ...chapter };
  });
  replaceMethod(t, prisma.chapter, "updateMany", async ({ where, data }) => applyUpdate(where, data));
  replaceMethod(t, prisma, "$transaction", async (callback) => callback(prisma));
  replaceMethod(t, prisma.novelBible, "findUnique", async () => null);
  replaceMethod(t, prisma.auditIssue, "findMany", async () => []);
  replaceMethod(t, directorAutomationLedgerEventService, "recordQualityLoopAssessment", async () => null);
  replaceMethod(t, openConflictService, "listOpenConflicts", async () => []);
  replaceMethod(t, novelFactService, "writeFacts", async (...args) => {
    calls.facts.push(args);
  });
  replaceMethod(t, novelEventBus, "emit", async (event) => {
    if (event?.type === "chapter:finalized") {
      calls.events.push(event);
    }
  });
  t.mock.method(repairRuntime, "prepareChapterRepairExecution", async () => (
    preparedKind === "no_change"
      ? {
          kind: "no_change",
          noChange: true,
          content: originalProse,
          reason: unchangedReason,
          issues: [],
          finalRepairMode: "light_repair",
          modeHint: "",
        }
      : {
          kind: "patched",
          content: repairedProse,
          issues: [],
          finalRepairMode: "light_repair",
          modeHint: "",
        }
  ));

  const buildAcceptanceResult = (persisted) => {
    const reports = blockingIssues.length > 0
      ? [{
          id: persisted ? "db-report-1" : "acceptance:c:mode_fit",
          novelId: "n",
          chapterId: "c",
          auditType: "mode_fit",
          overallScore: score.overall,
          summary: "复审结果",
          legacyScoreJson: null,
          issues: blockingIssues.map((issue, idx) => ({
            id: persisted ? `db-issue-${idx}` : `acceptance:c:mode_fit:${issue.code}:${idx + 1}`,
            reportId: persisted ? "db-report-1" : "acceptance:c:mode_fit",
            auditType: "mode_fit",
            severity: issue.severity,
            code: issue.code,
            description: issue.evidence,
            evidence: issue.evidence,
            fixSuggestion: issue.fixSuggestion,
            status: "open",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }]
      : [];
    return {
      score: omitScore ? undefined : score,
      issues: [],
      auditReports: reports,
      styleReviewReport: null,
      styleSignalScan: null,
      assessment: {
        status: acceptanceStatus,
        continuePolicy,
        summary: "复审结果",
        riskTags,
        blockingIssues,
        missingObligations: [],
        repairDirectives: [],
        assetSyncRecommendation: "sync_full",
        obligationCoverage: { status: "satisfied", missing: [], summary: "ok" },
      },
    };
  };

  const lifecycleService = new ChapterLifecycleService();
  const realMarkStatus = lifecycleService.markChapterStatus.bind(lifecycleService);
  lifecycleService.markChapterStatus = async (chapterId, status, options) => {
    calls.statuses.push({ chapterId, status, options });
    return realMarkStatus(chapterId, status, options);
  };

  const contentFinalizationService = new ChapterContentFinalizationService({
    qualityGateService: {
      runAcceptanceGate: async (input) => {
        if (onRunAcceptanceGate) await onRunAcceptanceGate({ chapter, input });
        return buildAcceptanceResult(false);
      },
      persistAcceptanceResult: async (input, result) => {
        await input.assertExecutionOwnership?.();
        calls.persisted.push(input);
        return buildAcceptanceResult(true);
      },
    },
    artifactSyncService: {
      syncChapterArtifacts: async (...args) => {
        calls.synced.push(args);
        return { status: "completed", contentHash: "h", completedArtifacts: ["artifact_delta"] };
      },
    },
    plannerService: {
      shouldTriggerReplanFromAudit: () => false,
      buildReplanRecommendation: () => ({
        recommended: false,
        action: "continue_with_warning",
        reason: "ok",
        blockingIssueIds: [],
        blockingLedgerKeys: [],
        affectedChapterOrders: [],
      }),
    },
    agentRuntime: {
      finishChapterGenRun: async () => {},
    },
    timelineFinalizer: {
      finalizeCurrentContent: async (input) => {
        calls.timeline.push(input);
        if (onTimelineFinalize) await onTimelineFinalize({ chapter, input });
        return { checkpointWritten: true };
      },
    },
    lifecycleService,
  });

  const runtime = new ChapterRepairStreamRuntime({
    assembler: {
      assemble: async () => ({
        contextPackage: {
          chapter: { id: "c", order: 3, title: "本章", targetWordCount: null },
          bookContract: { title: "小说", sellingPoint: "爽点" },
          openAuditIssues: [],
          worldRules: [],
          chapterWriteContext: {
            chapterMission: {
              expectation: "兑现承诺",
              objective: "完成本章冲突",
              planRole: "payoff",
              mustAdvance: ["推进承诺"],
              mustPreserve: [],
              hookTarget: "引出下一章冲突",
            },
            bookContract: {
              title: "小说",
              sellingPoint: "爽点",
            },
            participants: [],
            openConflictSummaries: [],
            payoffDirectives: [],
            characterBehaviorGuides: [],
            pendingCandidateGuards: [],
            protectedSecrets: [],
            obligationContract: {
              mustHitNow: ["主角完成承诺"],
              mustPreserve: [],
              requiredPayoffTouches: [],
              requiredCharacterAppearances: [],
              requiredGoalChanges: [],
              canDefer: [],
              forbiddenCrossings: [],
            },
          },
          chapterRepairContext: {},
          styleContext: null,
        },
      }),
    },
    auditService: { auditChapter: async () => ({ issues: [] }) },
    artifactSyncService: {
      syncChapterArtifacts: async (...args) => {
        calls.synced.push(args);
        if (onArtifactSync) {
          return onArtifactSync({ chapter, args });
        }
        return { status: "completed", contentHash: "h", completedArtifacts: ["artifact_delta"] };
      },
    },
    contentFinalizationService,
    lifecycleService,
    resolveAuditIssues: async (novelId, ids) => { calls.resolved.push({ novelId, ids }); },
    ...(recordQualityAssessment ? { recordQualityAssessment } : {}),
  });

  return { runtime, calls, chapter, repairedProse };
}

test("no_change manual repair defers terminal side effects until score evaluation succeeds", async (t) => {
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "no_change",
    omitScore: true,
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-no-score"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /未返回有效评分结果/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.deepEqual(h.calls.persisted, []);
  assert.deepEqual(h.calls.timeline, []);
  assert.deepEqual(h.calls.statuses, []);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.updates, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.chapter.chapterStatus, "needs_repair");
  assert.equal(h.chapter.generationState, "reviewed");
});

test("no_change manual repair does not commit pending_review, facts, or chapter:finalized when recordAssessment throws", async (t) => {
  const initialRiskFlags = JSON.stringify({
    qualityLoop: {
      overallStatus: "risk",
      recommendedAction: "patch_repair",
      terminalAction: "defer_and_continue",
      evaluatedAt: "2026-01-01T00:00:00.000Z",
    },
  });
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "no_change",
    initialRiskFlags,
    recordQualityAssessment: async () => {
      throw new Error("quality loop storage failure");
    },
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-record-throw"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /quality loop storage failure/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.deepEqual(h.calls.statuses, []);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.updates, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.chapter.chapterStatus, "needs_repair");
  assert.equal(h.chapter.generationState, "reviewed");
  assert.equal(h.chapter.riskFlags, initialRiskFlags);
});

test("no_change manual repair with style_review_unavailable keeps degraded timeline and skips accepted facts and chapter:finalized", async (t) => {
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "no_change",
    riskTags: ["style_review_unavailable"],
    acceptanceStatus: "continue_with_risk",
    continuePolicy: "continue",
    blockingIssues: [{
      category: "mode_fit",
      severity: "medium",
      code: "style_review_unavailable",
      evidence: "写法检查引用校验失败。",
      fixSuggestion: "正文已保留，请从章节页面重新检查写法。",
    }],
    score: { coherence: 90, repetition: 90, pacing: 90, voice: 90, engagement: 90, overall: 90 },
  });
  await drainRepairStream(h.runtime, { auditIssueIds: ["issue-style-real"] });
  assert.equal(h.calls.persisted.length, 1);
  assert.equal(h.calls.timeline.length, 1);
  assert.equal(h.calls.timeline[0].mode, "degraded");
  assert.equal(h.calls.timeline[0].qualityDebt, true);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.calls.updates.length, 1);
  const qualityLoop = JSON.parse(h.calls.updates[0].riskFlags).qualityLoop;
  assert.equal(qualityLoop.overallStatus, "risk");
  assert.equal(qualityLoop.recommendedAction, "patch_repair");
  assert.equal(h.chapter.chapterStatus, "needs_repair");
  assert.equal(h.chapter.generationState, "reviewed");
});

test("no_change manual repair aborts commit if author saves new prose during acceptance recheck", async (t) => {
  const authorProse = "作者在复审期间保存的最新正文。";
  const initialRiskFlags = JSON.stringify({
    qualityLoop: { overallStatus: "risk", recommendedAction: "patch_repair", evaluatedAt: "2026-01-01T00:00:00.000Z" },
  });
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "no_change",
    initialRiskFlags,
    onRunAcceptanceGate: async ({ chapter }) => {
      chapter.content = authorProse;
      chapter.updatedAt = new Date(chapter.updatedAt.getTime() + 1000);
    },
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-concurrent-during-gate"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /已被修改|版本已变化/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.deepEqual(h.calls.persisted, []);
  assert.deepEqual(h.calls.timeline, []);
  assert.deepEqual(h.calls.statuses, []);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.updates, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.chapter.content, authorProse);
  assert.equal(h.chapter.riskFlags, initialRiskFlags);
});

test("no_change manual repair aborts quality loop write and approval if author saves new prose during timeline finalization", async (t) => {
  const authorProse = "作者在时间线定稿期间保存的最新正文。";
  const initialRiskFlags = JSON.stringify({
    qualityLoop: { overallStatus: "risk", recommendedAction: "patch_repair", evaluatedAt: "2026-01-01T00:00:00.000Z" },
  });
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "no_change",
    initialRiskFlags,
    onTimelineFinalize: async ({ chapter }) => {
      chapter.content = authorProse;
      chapter.updatedAt = new Date(chapter.updatedAt.getTime() + 1000);
    },
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-concurrent-during-timeline"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /已被修改|版本已变化/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.equal(h.calls.timeline.length, 1);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.updates, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.chapter.content, authorProse);
  assert.equal(h.chapter.chapterStatus, "needs_repair");
  assert.equal(h.chapter.generationState, "reviewed");
  assert.equal(h.chapter.riskFlags, initialRiskFlags);
});

test("patched manual repair aborts sync and commit if author saves new prose during post-repair acceptance recheck", async (t) => {
  const authorProse = "作者在修复稿复审期间保存的最新正文。";
  const initialRiskFlags = JSON.stringify({
    qualityLoop: { overallStatus: "risk", recommendedAction: "patch_repair", evaluatedAt: "2026-01-01T00:00:00.000Z" },
  });
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "patched",
    initialRiskFlags,
    onRunAcceptanceGate: async ({ chapter }) => {
      chapter.content = authorProse;
      chapter.authorProvenance = "human_edited";
      chapter.updatedAt = new Date(chapter.updatedAt.getTime() + 1000);
    },
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-patched-concurrent"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /已被修改|版本已变化/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.deepEqual(h.calls.synced, []);
  assert.deepEqual(h.calls.persisted, []);
  assert.deepEqual(h.calls.timeline, []);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.resolved, []);
  // saveWorkingContent wrote the repair draft, and recovery only released transient generating -> pending_review.
  assert.equal(h.calls.updates.length, 2);
  assert.equal(h.calls.updates[0].generationState, "repaired");
  assert.deepEqual(h.calls.updates[1], { chapterStatus: "pending_review" });
  assert.equal(h.chapter.content, authorProse);
  assert.equal(h.chapter.authorProvenance, "human_edited");
  assert.equal(h.chapter.chapterStatus, "pending_review");
  assert.equal(h.chapter.riskFlags, initialRiskFlags);
});

test("patched manual repair recovers generating status to needs_repair when post-save acceptance recheck throws", async (t) => {
  const initialRiskFlags = JSON.stringify({
    qualityLoop: { overallStatus: "risk", recommendedAction: "patch_repair", evaluatedAt: "2026-01-01T00:00:00.000Z" },
  });
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "patched",
    initialRiskFlags,
    onRunAcceptanceGate: async () => {
      throw new Error("acceptance model timeout");
    },
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-patched-gate-throw"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /等待模型服务响应超时|acceptance model timeout/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.deepEqual(h.calls.synced, []);
  assert.deepEqual(h.calls.persisted, []);
  assert.deepEqual(h.calls.timeline, []);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.chapter.content, h.repairedProse);
  assert.equal(h.chapter.chapterStatus, "needs_repair");
  assert.equal(h.chapter.generationState, "repaired");
  assert.equal(h.chapter.riskFlags, initialRiskFlags);
});

test("patched manual repair recovers generating status to needs_repair when post-save acceptance recheck omits score", async (t) => {
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "patched",
    omitScore: true,
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-patched-no-score"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /未返回有效评分结果/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.deepEqual(h.calls.synced, []);
  assert.deepEqual(h.calls.persisted, []);
  assert.deepEqual(h.calls.timeline, []);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.chapter.content, h.repairedProse);
  assert.equal(h.chapter.chapterStatus, "needs_repair");
});

for (const syncFailure of [
  {
    name: "returns failed status",
    onArtifactSync: async () => ({
      status: "failed",
      contentHash: "h",
      completedArtifacts: [],
      reason: "artifact delta unavailable",
    }),
    expectedMessage: /artifact delta unavailable|同步/,
  },
  {
    name: "throws error",
    onArtifactSync: async () => {
      throw new Error("artifact sync storage timeout");
    },
    expectedMessage: /等待模型服务响应超时|artifact sync storage timeout/,
  },
]) {
  test(`patched manual repair recovers generating status to needs_repair when artifact sync ${syncFailure.name}`, async (t) => {
    const h = realFinalizerRepairFixture(t, {
      preparedKind: "patched",
      onArtifactSync: syncFailure.onArtifactSync,
    });
    const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-patched-sync-fail"] });
    const errorFrame = frames.find(frame => frame.type === "error");
    assert.ok(errorFrame);
    assert.match(errorFrame.error, syncFailure.expectedMessage);
    assert.equal(frames.some(frame => frame.type === "done"), false);
    assert.equal(h.calls.synced.length, 1);
    assert.deepEqual(h.calls.persisted, []);
    assert.deepEqual(h.calls.timeline, []);
    assert.deepEqual(h.calls.facts, []);
    assert.deepEqual(h.calls.events, []);
    assert.deepEqual(h.calls.resolved, []);
    assert.equal(h.chapter.content, h.repairedProse);
    assert.equal(h.chapter.chapterStatus, "needs_repair");
  });
}

test("patched manual repair recovers generating status to needs_repair when recordAssessment throws", async (t) => {
  const initialRiskFlags = JSON.stringify({
    qualityLoop: {
      overallStatus: "risk",
      recommendedAction: "patch_repair",
      terminalAction: "defer_and_continue",
      evaluatedAt: "2026-01-01T00:00:00.000Z",
    },
  });
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "patched",
    initialRiskFlags,
    recordQualityAssessment: async () => {
      throw new Error("quality loop storage failure");
    },
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-patched-record-throw"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /quality loop storage failure/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.chapter.content, h.repairedProse);
  assert.equal(h.chapter.chapterStatus, "needs_repair");
  assert.equal(h.chapter.riskFlags, initialRiskFlags);
});

test("patched manual repair recovery does not overwrite author prose or non-generating status on conflict", async (t) => {
  const authorProse = "作者并发保存并已定稿的最新正文。";
  const initialRiskFlags = JSON.stringify({
    qualityLoop: { overallStatus: "risk", recommendedAction: "patch_repair", evaluatedAt: "2026-01-01T00:00:00.000Z" },
  });
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "patched",
    initialRiskFlags,
    onRunAcceptanceGate: async ({ chapter }) => {
      chapter.content = authorProse;
      chapter.chapterStatus = "completed";
      chapter.generationState = "approved";
      chapter.authorProvenance = "human_edited";
      chapter.updatedAt = new Date(chapter.updatedAt.getTime() + 1000);
    },
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-patched-author-completed"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /已被修改|版本已变化/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.deepEqual(h.calls.synced, []);
  assert.deepEqual(h.calls.persisted, []);
  assert.deepEqual(h.calls.timeline, []);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.calls.updates.length, 1);
  assert.equal(h.calls.updates[0].generationState, "repaired");
  assert.equal(h.chapter.content, authorProse);
  assert.equal(h.chapter.chapterStatus, "completed");
  assert.equal(h.chapter.generationState, "approved");
  assert.equal(h.chapter.authorProvenance, "human_edited");
  assert.equal(h.chapter.riskFlags, initialRiskFlags);
});

test("patched manual repair releases generating status to pending_review if author edits prose during timeline finalization", async (t) => {
  const authorProse = "作者在修复稿时间线定稿期间保存的最新正文。";
  const initialRiskFlags = JSON.stringify({
    qualityLoop: { overallStatus: "risk", recommendedAction: "patch_repair", evaluatedAt: "2026-01-01T00:00:00.000Z" },
  });
  const h = realFinalizerRepairFixture(t, {
    preparedKind: "patched",
    initialRiskFlags,
    onTimelineFinalize: async ({ chapter }) => {
      chapter.content = authorProse;
      chapter.authorProvenance = "human_edited";
      chapter.updatedAt = new Date(chapter.updatedAt.getTime() + 1000);
    },
  });
  const frames = await drainRepairStream(h.runtime, { auditIssueIds: ["issue-patched-timeline-concurrent"] });
  const errorFrame = frames.find(frame => frame.type === "error");
  assert.ok(errorFrame);
  assert.match(errorFrame.error, /已被修改|版本已变化/);
  assert.equal(frames.some(frame => frame.type === "done"), false);
  assert.equal(h.calls.timeline.length, 1);
  assert.deepEqual(h.calls.facts, []);
  assert.deepEqual(h.calls.events, []);
  assert.deepEqual(h.calls.resolved, []);
  assert.equal(h.chapter.content, authorProse);
  assert.equal(h.chapter.authorProvenance, "human_edited");
  assert.equal(h.chapter.chapterStatus, "pending_review");
  assert.equal(h.chapter.riskFlags, initialRiskFlags);
});
