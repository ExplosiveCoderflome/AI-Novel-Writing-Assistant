const test = require("node:test");
const assert = require("node:assert/strict");
const runner = require("../dist/prompting/core/promptRunner.js");
const prompts = require("../dist/prompting/prompts/bookAnalysis/bookAnalysis.prompts.js");
const { BookAnalysisSourceCacheService } = require("../dist/services/bookAnalysis/caching/bookAnalysis.cache.js");
const { BookAnalysisBudgetExceededError } = require("../dist/services/bookAnalysis/caching/bookAnalysis.budget.js");
const { StructuredOutputError } = require("../dist/llm/structuredOutput.js");

const cache = new BookAnalysisSourceCacheService();
const left = "甲".repeat(4050) + "\n";
const right = "乙".repeat(4000);
const input = {
  provider: "openai",
  model: "test",
  temperature: 0.7,
  maxTokens: 16384,
  segment: { label: "第十七段", content: left + right },
};
const notes = ["甲", "乙", "丙", "丁"].map((summary) => ({ sourceLabel: summary, summary, evidence: [] }));
const stage = { ...input, stageLabel: "第一阶段", notes };
const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 };
const truncated = (tokenUsage) => new StructuredOutputError({
  category: "output_budget_exhausted",
  message: "截断",
  diagnostics: { tokenUsage },
});

function success(summary, extra = {}) {
  return {
    output: {
      summary,
      plotPoints: ["共同", summary],
      properNouns: [summary],
      evidence: [{ label: "证据", excerpt: summary }, { label: "共同", excerpt: "相同" }],
      ...extra,
    },
    meta: { tokenUsage: usage },
  };
}

function noteRecoveryModule() {
  return require("../dist/services/bookAnalysis/caching/bookAnalysis.noteRecovery.js");
}

function makeNote(overrides = {}) {
  return {
    sourceLabel: "片段",
    summary: "摘要",
    plotPoints: [],
    timelineEvents: [],
    characters: [],
    worldbuilding: [],
    themes: [],
    styleTechniques: [],
    marketHighlights: [],
    readerSignals: [],
    weaknessSignals: [],
    properNouns: [],
    openingHooks: [],
    endingStates: [],
    foreshadowingPlanted: [],
    foreshadowingResolved: [],
    evidence: [],
    ...overrides,
  };
}

function evidenceItem(excerpt) {
  return { label: "证据", excerpt, sourceLabel: "片段" };
}

test("note recovery: split at newline, process sequentially and merge both halves without dropping evidence", async (t) => {
  const calls = [];
  let active = false;
  t.mock.method(runner, "runStructuredPrompt", async ({ promptInput, options }) => {
    assert.equal(active, false);
    calls.push([promptInput.segmentContent, options.temperature]);
    if (calls.length === 1) throw truncated();
    active = true;
    await new Promise((resolve) => setImmediate(resolve));
    active = false;
    return calls.length === 2
      ? success("前半", { tensionScore: 4, emotionTone: "紧张" })
      : success("后半", { payoffType: "反击" });
  });
  const { note, tokenUsage } = await cache.buildSingleSourceNote(input);
  assert.deepEqual(calls, [[left + right, 0.7], [left, 0.2], [right, 0.2]]);
  assert.equal(note.sourceLabel, input.segment.label);
  assert.match(note.summary, /前半\s*后半/);
  assert.deepEqual(note.plotPoints, ["共同", "前半", "后半"]);
  assert.deepEqual(note.properNouns, ["前半", "后半"]);
  assert.deepEqual(note.evidence.map((item) => item.excerpt), ["前半", "相同", "后半"]);
  assert.deepEqual([note.tensionScore, note.emotionTone, note.payoffType], [4, "紧张", "反击"]);
  assert.deepEqual(tokenUsage, { promptTokens: 20, completionTokens: 10, totalTokens: 30 });
});

test("note recovery: stage halves retain order and include failed invocation diagnostics in the total", async (t) => {
  const calls = [];
  t.mock.method(runner, "runStructuredPrompt", async ({ promptInput, options }) => {
    calls.push([promptInput.notesText, options.temperature]);
    if (calls.length === 1) throw truncated({ promptTokens: 12, completionTokens: 16384, totalTokens: 16396 });
    return success(calls.length === 2 ? "开端" : "转折");
  });
  const { note, tokenUsage } = await cache.buildMergedStageNote(stage);
  assert.deepEqual(calls.map((call) => call[1]), [0.7, 0.2, 0.2]);
  assert.match(calls[1][0], /甲.*乙/s);
  assert.doesNotMatch(calls[1][0], /丙|丁/);
  assert.match(calls[2][0], /丙.*丁/s);
  assert.doesNotMatch(calls[2][0], /甲|乙/);
  assert.equal(note.sourceLabel, stage.stageLabel);
  assert.deepEqual(note.plotPoints, ["共同", "开端", "转折"]);
  assert.deepEqual(tokenUsage, { promptTokens: 32, completionTokens: 16394, totalTokens: 16426 });
});

test("note recovery: low-temperature retry accumulates failed and successful invocation usage", async (t) => {
  const temperatures = [];
  let calls = 0;
  t.mock.method(runner, "runStructuredPrompt", async ({ options }) => {
    temperatures.push(options.temperature);
    calls += 1;
    if (calls === 1) throw truncated(usage);
    return success("短摘要");
  });
  const { note, tokenUsage } = await cache.buildSingleSourceNote({
    ...input,
    segment: { label: "短", content: right },
  });
  assert.deepEqual(temperatures, [0.7, 0.15]);
  assert.equal(note.summary, "短摘要");
  assert.deepEqual(tokenUsage, { promptTokens: 20, completionTokens: 10, totalTokens: 30 });
});

test("note recovery: low-temperature retry exhaustion keeps both failed attempt charges and reports once", async (t) => {
  const first = truncated(usage);
  const second = truncated(usage);
  const temperatures = [];
  const reported = [];
  t.mock.method(runner, "runStructuredPrompt", async ({ options }) => {
    temperatures.push(options.temperature);
    throw temperatures.length === 1 ? first : second;
  });
  await assert.rejects(
    cache.buildSingleSourceNote({
      ...input,
      segment: { label: "短", content: right },
      reportFailureUsage: (value) => reported.push(value),
    }),
    (error) => error === first,
  );
  assert.deepEqual(temperatures, [0.7, 0.15]);
  assert.deepEqual(reported, [{ promptTokens: 20, completionTokens: 10, totalTokens: 30 }]);
  const { extractBookAnalysisErrorTokenUsage } = require("../dist/services/bookAnalysis/shared/bookAnalysis.invocation.js");
  assert.deepEqual(extractBookAnalysisErrorTokenUsage(first), { promptTokens: 20, completionTokens: 10, totalTokens: 30 });
});

for (const when of ["before", "on exhaustion", "after first half"]) {
  test("note recovery: cancel " + when, async (t) => {
    const controller = new AbortController();
    const reason = new Error("用户已取消");
    const reported = [];
    let calls = 0;
    if (when === "before") controller.abort(reason);
    t.mock.method(runner, "runStructuredPrompt", async () => {
      calls += 1;
      if (calls === 1) {
        if (when === "on exhaustion") controller.abort(reason);
        throw truncated();
      }
      if (when === "after first half") controller.abort(reason);
      return success("前半");
    });
    await assert.rejects(
      cache.buildSingleSourceNote({
        ...input,
        signal: controller.signal,
        reportFailureUsage: (value) => reported.push(value),
      }),
      (error) => error === reason,
    );
    assert.equal(calls, when === "before" ? 0 : when === "on exhaustion" ? 1 : 2);
    const { extractBookAnalysisErrorTokenUsage } = require("../dist/services/bookAnalysis/shared/bookAnalysis.invocation.js");
    assert.equal(extractBookAnalysisErrorTokenUsage(reason), null);
    assert.deepEqual(reported, [when === "after first half" ? usage : null]);
  });
}

test("note recovery: authentication, rate limit, server, budget, abort, explicit non-length and network errors propagate unchanged with one call", async (t) => {
  const errors = [
    Object.assign(new Error("401"), { status: 401 }),
    Object.assign(new Error("403"), { status: 403 }),
    Object.assign(new Error("429"), { status: 429 }),
    Object.assign(new Error("finish_reason=length"), { status: 429 }),
    Object.assign(new Error("500"), { status: 500 }),
    Object.assign(new Error("finish_reason=length"), { status: 500 }),
    Object.assign(new Error("finish_reason=length"), { status: "500" }),
    Object.assign(new Error("503"), { statusCode: 503 }),
    new BookAnalysisBudgetExceededError("test", 15, 10),
    new DOMException("finish_reason=length", "AbortError"),
    Object.assign(new Error("finish_reason=length"), { category: "cancelled" }),
    Object.assign(new Error("request timeout"), { code: "ETIMEDOUT" }),
  ];
  let current;
  let calls = 0;
  t.mock.method(runner, "runStructuredPrompt", async () => {
    calls += 1;
    throw current;
  });
  for (current of errors) {
    await assert.rejects(cache.buildSingleSourceNote(input), (error) => error === current);
    await assert.rejects(cache.buildMergedStageNote(stage), (error) => error === current);
  }
  assert.equal(calls, errors.length * 2);
});

test("note recovery: short segment and small stage retry once, then preserve original exhaustion", async (t) => {
  const first = new Error("finish_reason=length");
  const temperatures = [];
  t.mock.method(runner, "runStructuredPrompt", async ({ options }) => {
    temperatures.push(options.temperature);
    throw temperatures.length % 2 ? first : truncated();
  });
  await assert.rejects(
    cache.buildSingleSourceNote({ ...input, segment: { label: "短", content: right } }),
    (error) => error === first,
  );
  await assert.rejects(
    cache.buildMergedStageNote({ ...stage, notes: notes.slice(1) }),
    (error) => error === first,
  );
  assert.deepEqual(temperatures, [0.7, 0.15, 0.7, 0.15]);
});

test("note recovery: two levels maximum, no newline or broken surrogate, no temperature increase", async (t) => {
  const content = "文".repeat(10000) + "🌊" + "字".repeat(10000);
  const leaves = [];
  let calls = 0;
  t.mock.method(runner, "runStructuredPrompt", async ({ options, promptInput }) => {
    assert.equal(options.temperature, 0.1);
    calls += 1;
    if (![4, 6, 9, 11].includes(calls)) throw new Error("output_budget_exhausted");
    leaves.push(promptInput.segmentContent);
    return success(String(calls));
  });
  const result = await cache.buildSingleSourceNote({
    ...input,
    temperature: 0.1,
    segment: { label: "长", content },
  });
  assert.equal(calls, 11);
  assert.equal(leaves.join(""), content);
  assert.ok(leaves.every((part) => part.isWellFormed() && part.length > 4000));
  assert.equal(result.tokenUsage.totalTokens, 60);
});

test("note recovery: a non-length retry failure takes precedence and stops sibling processing", async (t) => {
  const stop = new BookAnalysisBudgetExceededError("test", 12, 10);
  let calls = 0;
  t.mock.method(runner, "runStructuredPrompt", async () => {
    calls += 1;
    if (calls < 3) throw truncated();
    throw stop;
  });
  await assert.rejects(cache.buildMergedStageNote(stage), (error) => error === stop);
  assert.equal(calls, 3);
});

test("note recovery: both note prompts are v2, match schema caps, and cap proper nouns at six", () => {
  for (const asset of [prompts.bookAnalysisSourceNotePrompt, prompts.bookAnalysisSourceNoteMergePrompt]) {
    assert.equal(asset.version, "v2");
    const system = asset.render({
      segmentLabel: "甲",
      segmentContent: "乙",
      notesText: "乙",
      stageLabel: "甲",
    })[0].content;
    assert.match(system, /常规最多 5 条/);
    assert.match(system, /properNouns 最多 6 条/);
    assert.match(system, /以下更低上限优先/);
    assert.match(system, /重复枚举/);
    assert.match(system, /逐段抄写/);
    assert.match(system, /evidence.*最多 3/);
    assert.match(system, /properNouns[^。\n]*最多 6 项/);
    assert.doesNotMatch(system, /最多 8 项/);
  }
});

test("note recovery: late failure reports the observed partial total exactly once to the reservation", async (t) => {
  let calls = 0;
  const reported = [];
  const failure = Object.assign(new Error("401"), { status: 401, tokenUsage: usage });
  t.mock.method(runner, "runStructuredPrompt", async () => {
    calls += 1;
    if (calls === 1) {
      throw Object.assign(new Error("truncated"), { category: "output_budget_exhausted", tokenUsage: usage });
    }
    if (calls === 2) return success("前半");
    throw failure;
  });
  await assert.rejects(
    cache.buildSingleSourceNote({
      ...input,
      reportFailureUsage: (value) => reported.push(value),
    }),
    (error) => error === failure,
  );
  assert.equal(calls, 3);
  assert.deepEqual(reported, [{ promptTokens: 30, completionTokens: 15, totalTokens: 45 }]);
  const { extractBookAnalysisErrorTokenUsage } = require("../dist/services/bookAnalysis/shared/bookAnalysis.invocation.js");
  assert.deepEqual(extractBookAnalysisErrorTokenUsage(failure), { promptTokens: 30, completionTokens: 15, totalTokens: 45 });
});

test("note recovery: only output truncation errors are classified as recoverable", () => {
  const { isOutputTruncated } = noteRecoveryModule();
  const { AnalysisCancelledError, AnalysisExecutionSupersededError } = require("../dist/services/bookAnalysis/generation/lifecycle.js");
  assert.equal(isOutputTruncated(new Error("output_budget_exhausted")), true);
  assert.equal(isOutputTruncated({ category: "output_budget_exhausted" }), true);
  assert.equal(isOutputTruncated(new Error("finish_reason=length")), true);
  assert.equal(isOutputTruncated(new Error("finish_reason=max_tokens")), true);
  assert.equal(isOutputTruncated(new Error("stop_reason=max_tokens")), true);
  assert.equal(isOutputTruncated({ category: "cancelled" }), false);
  assert.equal(isOutputTruncated({ category: "incomplete_json" }), false);
  assert.equal(isOutputTruncated(new AnalysisCancelledError()), false);
  assert.equal(isOutputTruncated(new AnalysisExecutionSupersededError("superseded")), false);
  assert.equal(isOutputTruncated(Object.assign(new Error("finish_reason=length"), { status: 500 })), false);
  assert.equal(isOutputTruncated(Object.assign(new Error("finish_reason=length"), { status: "500" })), false);
  assert.equal(isOutputTruncated(Object.assign(new Error("finish_reason=length"), { status: "", statusCode: 500 })), false);
  assert.equal(isOutputTruncated(Object.assign(new Error("finish_reason=length"), { statusCode: 429 })), false);
  assert.equal(isOutputTruncated(Object.assign(new Error("finish_reason=length"), { diagnostics: { response: { httpStatus: 502 } } })), false);
  assert.equal(isOutputTruncated(new DOMException("finish_reason=length", "AbortError")), false);
  assert.equal(isOutputTruncated(Object.assign(new Error("request timeout"), { code: "ETIMEDOUT" })), false);
  assert.equal(isOutputTruncated({
    category: "incomplete_json",
    diagnostics: {
      response: { failureReason: "incomplete_json" },
      fallback_error: { errorCategory: "output_budget_exhausted", response: { failureReason: "output_budget_exhausted" } },
    },
  }), true);
  assert.equal(isOutputTruncated({
    category: "transport_error",
    status: 502,
    diagnostics: {
      response: { httpStatus: 502 },
      fallbackUsed: true,
      fallbackErrors: [
        { errorCategory: "network", response: { httpStatus: 502 } },
        { errorCategory: "output_budget_exhausted", response: { failureReason: "output_budget_exhausted" } },
      ],
      fallback_error: { errorCategory: "output_budget_exhausted", response: { failureReason: "output_budget_exhausted" } },
    },
  }), true);
  assert.equal(isOutputTruncated({
    category: "incomplete_json",
    diagnostics: {
      fallback_error: {
        errorCategory: "output_budget_exhausted",
        response: { httpStatus: 500, failureReason: "output_budget_exhausted" },
      },
    },
  }), false);
  assert.equal(isOutputTruncated({
    diagnostics: { response: { failureReason: "output_budget_exhausted" } },
  }), true);
});

test("note recovery: splitNoteSource returns null for short, blank, whitespace-heavy and undersized stage inputs", () => {
  const { splitNoteSource } = noteRecoveryModule();
  const indivisible = [
    "",
    "短",
    "文".repeat(4000),
    " \n \t".repeat(2000),
    " ".repeat(2500) + "\n" + "甲".repeat(2500),
    "甲".repeat(2500) + "\n" + " ".repeat(2500),
  ];
  for (const source of indivisible) {
    assert.equal(splitNoteSource(source), null);
  }
  assert.equal(splitNoteSource([]), null);
  assert.equal(splitNoteSource([makeNote(), makeNote(), makeNote()]), null);
});

test("note recovery: splitNoteSource keeps long newline-free text balanced with intact surrogate pairs", () => {
  const { splitNoteSource } = noteRecoveryModule();
  const text = "文".repeat(2250) + "🌊" + "字".repeat(2250);
  const parts = splitNoteSource(text);
  assert.ok(Array.isArray(parts), "long text must split");
  const [firstHalf, secondHalf] = parts;
  assert.equal(typeof firstHalf, "string");
  assert.equal(typeof secondHalf, "string");
  assert.equal(firstHalf + secondHalf, text);
  assert.ok(firstHalf.length > 0 && secondHalf.length > 0);
  assert.equal(firstHalf.isWellFormed(), true);
  assert.equal(secondHalf.isWellFormed(), true);
  assert.ok(Math.abs(firstHalf.length - secondHalf.length) <= 2);
  assert.equal(splitNoteSource(firstHalf), null);

  const plain = "文".repeat(9001);
  const [plainLeft, plainRight] = splitNoteSource(plain);
  assert.equal(plainLeft.length, 4500);
  assert.equal(plainRight.length, 4501);
  assert.equal(plainLeft + plainRight, plain);

  const stageHalves = splitNoteSource([makeNote({ summary: "一" }), makeNote({ summary: "二" }), makeNote({ summary: "三" }), makeNote({ summary: "四" }), makeNote({ summary: "五" })]);
  assert.deepEqual(stageHalves.map((half) => half.map((note) => note.summary)), [["一", "二"], ["三", "四", "五"]]);
});

test("note recovery: splitNoteSource prefers nearby newline cuts and keeps halves non-empty", () => {
  const { splitNoteSource } = noteRecoveryModule();
  const text = "甲".repeat(2500) + "\n" + "乙".repeat(2500);
  const [firstHalf, secondHalf] = splitNoteSource(text);
  assert.equal(firstHalf, "甲".repeat(2500) + "\n");
  assert.equal(secondHalf, "乙".repeat(2500));

  const edgeNewline = "\n" + "甲".repeat(5000);
  const [edgeLeft, edgeRight] = splitNoteSource(edgeNewline);
  assert.ok(edgeLeft.length > 0 && edgeRight.length > 0);
  assert.equal(edgeLeft + edgeRight, edgeNewline);
});

test("note recovery: mergeSplitSourceNotes preserves order, dedupes and enforces schema caps", () => {
  const { mergeSplitSourceNotes } = noteRecoveryModule();
  const { bookAnalysisSourceNoteOutputSchema } = require("../dist/services/bookAnalysis/shared/bookAnalysisSchemas.js");
  const regularKeys = [
    "plotPoints",
    "timelineEvents",
    "characters",
    "worldbuilding",
    "themes",
    "styleTechniques",
    "marketHighlights",
    "readerSignals",
    "weaknessSignals",
  ];
  const leftOverrides = {
    summary: " 左摘要 ",
    tensionScore: 4,
    emotionTone: "紧张",
    properNouns: ["人1", "人2", "人3", "人4", "人5", "人6", "人7"],
    openingHooks: ["钩1", "钩2", "钩3"],
    endingStates: ["终1", "终2"],
    foreshadowingPlanted: ["伏1", "伏2"],
    foreshadowingResolved: ["收1"],
    evidence: [evidenceItem("证1"), evidenceItem("证2"), evidenceItem("证3")],
  };
  const rightOverrides = {
    summary: "右摘要",
    tensionScore: 5,
    emotionTone: "激动",
    payoffType: "反击",
    properNouns: ["人6", "人7", "人8"],
    openingHooks: ["钩3", "钩4", "钩5"],
    endingStates: ["终2", "终3", "终4", "终5"],
    foreshadowingPlanted: ["伏2", "伏3", "伏4"],
    foreshadowingResolved: ["收1", "收2", "收3", "收4"],
    evidence: [evidenceItem("证2"), evidenceItem("证3"), evidenceItem("证4")],
  };
  for (const key of regularKeys) {
    leftOverrides[key] = [`${key}-1`, `${key}-2`, `${key}-3`, `${key}-4`, `${key}-5`, `${key}-6`];
    rightOverrides[key] = [`${key}-5`, `${key}-6`, `${key}-7`];
  }
  const merged = mergeSplitSourceNotes(
    [makeNote(leftOverrides), makeNote(rightOverrides)],
    "阶段",
  );
  assert.equal(merged.sourceLabel, "阶段");
  assert.equal(merged.summary, "左摘要\n右摘要");
  for (const key of regularKeys) {
    assert.deepEqual(merged[key], [1, 2, 3, 4, 7].map((index) => `${key}-${index}`));
  }
  assert.deepEqual(merged.properNouns, ["人1", "人2", "人3", "人4", "人5", "人8"]);
  assert.deepEqual(merged.openingHooks, ["钩1", "钩2", "钩3", "钩4"]);
  assert.deepEqual(merged.endingStates, ["终2", "终3", "终4", "终5"]);
  assert.deepEqual(merged.foreshadowingPlanted, ["伏1", "伏2", "伏3"]);
  assert.deepEqual(merged.foreshadowingResolved, ["收1", "收2", "收3"]);
  assert.deepEqual(merged.evidence.map((item) => item.excerpt), ["证1", "证2", "证4"]);
  assert.deepEqual([merged.tensionScore, merged.emotionTone, merged.payoffType], [5, "激动", "反击"]);
  assert.deepEqual(
    mergeSplitSourceNotes([makeNote(leftOverrides), makeNote(rightOverrides)], "阶段"),
    merged,
  );
  const parsed = bookAnalysisSourceNoteOutputSchema.parse(merged);
  assert.equal(parsed.properNouns.length, 6);
  assert.equal(parsed.plotPoints.length, 5);
  assert.equal(parsed.evidence.length, 3);
});

test("note recovery: mergeSplitSourceNotes balances disjoint full-cap halves and keeps tail endingStates and peak tension", () => {
  const { mergeSplitSourceNotes } = noteRecoveryModule();
  const { bookAnalysisSourceNoteOutputSchema } = require("../dist/services/bookAnalysis/shared/bookAnalysisSchemas.js");
  const leftFull = makeNote({
    summary: "前半满额",
    plotPoints: ["L1", "L2", "L3", "L4", "L5"],
    properNouns: ["LN1", "LN2", "LN3", "LN4", "LN5", "LN6"],
    openingHooks: ["LH1", "LH2", "LH3", "LH4"],
    endingStates: ["LS1", "LS2", "LS3", "LS4"],
    foreshadowingPlanted: ["LP1", "LP2", "LP3"],
    foreshadowingResolved: ["LR1", "LR2", "LR3"],
    evidence: [evidenceItem("LE1"), evidenceItem("LE2"), evidenceItem("LE3")],
    tensionScore: 2,
    emotionTone: "平缓",
    payoffType: "铺垫",
  });
  const rightFull = makeNote({
    summary: "后半满额",
    plotPoints: ["R1", "R2", "R3", "R4", "R5"],
    properNouns: ["RN1", "RN2", "RN3", "RN4", "RN5", "RN6"],
    openingHooks: ["RH1", "RH2", "RH3", "RH4"],
    endingStates: ["RS1", "RS2", "RS3", "RS4"],
    foreshadowingPlanted: ["RP1", "RP2", "RP3"],
    foreshadowingResolved: ["RR1", "RR2", "RR3"],
    evidence: [evidenceItem("RE1"), evidenceItem("RE2"), evidenceItem("RE3")],
    tensionScore: 5,
    emotionTone: "高潮爆发",
    payoffType: "反转打脸",
  });

  const mergedRightPeak = mergeSplitSourceNotes([leftFull, rightFull], "阶段");
  assert.deepEqual(mergedRightPeak.plotPoints, ["L1", "L2", "L3", "R1", "R2"]);
  assert.deepEqual(mergedRightPeak.properNouns, ["LN1", "LN2", "LN3", "RN1", "RN2", "RN3"]);
  assert.deepEqual(mergedRightPeak.openingHooks, ["LH1", "LH2", "LH3", "LH4"]);
  assert.deepEqual(mergedRightPeak.endingStates, ["RS1", "RS2", "RS3", "RS4"]);
  assert.deepEqual(mergedRightPeak.foreshadowingPlanted, ["LP1", "LP2", "RP1"]);
  assert.deepEqual(mergedRightPeak.foreshadowingResolved, ["LR1", "LR2", "RR1"]);
  assert.deepEqual(mergedRightPeak.evidence.map((item) => item.excerpt), ["LE1", "LE2", "RE1"]);
  assert.deepEqual(
    [mergedRightPeak.tensionScore, mergedRightPeak.emotionTone, mergedRightPeak.payoffType],
    [5, "高潮爆发", "反转打脸"],
  );
  bookAnalysisSourceNoteOutputSchema.parse(mergedRightPeak);

  const mergedLeftPeak = mergeSplitSourceNotes(
    [{ ...leftFull, tensionScore: 5, emotionTone: "开篇高能" }, { ...rightFull, tensionScore: 3, emotionTone: "余波" }],
    "阶段",
  );
  assert.equal(mergedLeftPeak.tensionScore, 5);
  assert.equal(mergedLeftPeak.emotionTone, "开篇高能");
  assert.equal(mergedLeftPeak.payoffType, "铺垫");
  assert.deepEqual(mergedLeftPeak.endingStates, ["RS1", "RS2", "RS3", "RS4"]);
  bookAnalysisSourceNoteOutputSchema.parse(mergedLeftPeak);
});
