const test = require("node:test");
const assert = require("node:assert/strict");
const { getRegisteredPromptAsset } = require("../dist/prompting/registry.js");
const {
  runStructuredPrompt,
  setPromptRunnerStructuredInvokerForTests,
} = require("../dist/prompting/core/promptRunner.js");
const {
  getPromptQualitySnapshot,
  resetPromptQualityTelemetryForTests,
} = require("../dist/prompting/core/promptQualityTelemetry.js");

const BOOK_ANALYSIS_KEYS = [
  "bookAnalysis.source.note@v1",
  "bookAnalysis.source.merge@v1",
  "bookAnalysis.section.generate@v1",
  "bookAnalysis.section.optimize@v1",
  "bookAnalysis.chapter.split@v1",
  "bookAnalysis.chapter.micro@v1",
  "bookAnalysis.character.identify@v1",
  "bookAnalysis.character.profile@v1",
  "bookAnalysis.character.generate@v1",
  "bookAnalysis.character.appearance.snapshot@v1",
  "bookAnalysis.character.appearance.consolidate@v1",
  "bookAnalysis.character.appearance.merge@v1",
];

function validOverviewMarkdown() {
  return [
    "## 一句话定位",
    "这是一部以古代赈灾粮账为切入口的强逻辑悬疑探案长篇，节奏紧实且回报清晰。",
    "## 题材标签",
    "偏古代悬疑与官场智斗结合，依靠账目漏洞逐层推进案情。",
    "## 卖点标签",
    "开篇三章即立住数字反杀钩子，读者能快速获得推理与反压的双重满足。",
    "## 目标读者",
    "更偏向喜欢强因果、慢烧推理与小人物逆袭的网文读者。",
    "## 整体优势",
    "冲突围绕具体证据推进，主角成长路径与危机升级保持同步。",
    "## 整体短板",
    "部分支线人物出场略集中，前期信息密度较高，可能需要更平缓的呼吸段。",
  ].join("\n");
}

function withEnv(key, value, fn) {
  const prev = process.env[key];
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
  const restore = () => {
    if (prev === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = prev;
    }
  };
  try {
    const result = fn();
    if (result && typeof result.then === "function") {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

test("all 12 bookAnalysis prompt assets declare both semanticRetryPolicy and postValidate", () => {
  for (const key of BOOK_ANALYSIS_KEYS) {
    const [id, version] = key.split("@");
    const asset = getRegisteredPromptAsset(id, version);
    assert.ok(asset, `missing asset ${key}`);
    assert.ok(asset.semanticRetryPolicy && asset.semanticRetryPolicy.maxAttempts >= 1, `${key} missing semanticRetryPolicy`);
    assert.equal(typeof asset.postValidate, "function", `${key} missing postValidate`);
  }
});

test("bookAnalysis.section.generate triggers semantic retry on empty/too-short markdown and succeeds on retry", async () => {
  resetPromptQualityTelemetryForTests();
  const asset = getRegisteredPromptAsset("bookAnalysis.section.generate", "v1");
  const seenMessages = [];
  let calls = 0;

  setPromptRunnerStructuredInvokerForTests(async (input) => {
    calls += 1;
    seenMessages.push(input.messages);
    if (calls === 1) {
      return {
        data: {
          markdown: "太短了",
          structuredData: { oneLinePositioning: "定位" },
          evidence: [{ label: "线索", excerpt: "粮账少了三千石", sourceLabel: "第一章 雪夜摸排", fieldKey: "oneLinePositioning" }],
        },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: { promptTokens: 100, completionTokens: 10, totalTokens: 110 },
      };
    }
    return {
      data: {
        markdown: validOverviewMarkdown(),
        structuredData: { oneLinePositioning: "古代账房智斗探案长篇" },
        evidence: [{ label: "账目缺口", excerpt: "粮账少了三千石", sourceLabel: "第一章 雪夜摸排", fieldKey: "oneLinePositioning" }],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 120, completionTokens: 200, totalTokens: 320 },
    };
  });

  try {
    const result = await withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => runStructuredPrompt({
      asset,
      promptInput: {
        sectionKey: "overview",
        sectionTitle: "作品总览",
        promptFocus: "提炼定位、卖点与短板",
        notesText: "## 第一章 雪夜摸排\n摘要：小账房发现赈灾粮账少了三千石，决定连夜核查。\n" + "剧情细节补充。".repeat(30),
      },
      options: { provider: "deepseek", model: "deepseek-chat" },
    }));

    assert.equal(calls, 2);
    assert.equal(result.meta.invocation.semanticRetryUsed, true);
    assert.equal(result.meta.invocation.semanticRetryAttempts, 1);
    assert.equal(result.meta.tokenUsage.totalTokens, 430);
    const retryPromptText = seenMessages[1].map((msg) => String(msg.content)).join("\n");
    assert.match(retryPromptText, /markdown 过短/);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("bookAnalysis.section.generate retries on invalid sourceLabel and throws readable error if retry also fails", async () => {
  resetPromptQualityTelemetryForTests();
  const asset = getRegisteredPromptAsset("bookAnalysis.section.generate", "v1");
  const seenMessages = [];
  let calls = 0;

  setPromptRunnerStructuredInvokerForTests(async (input) => {
    calls += 1;
    seenMessages.push(input.messages);
    return {
      data: {
        markdown: validOverviewMarkdown(),
        structuredData: { oneLinePositioning: "古代账房智斗探案长篇" },
        evidence: [{ label: "虚构证据", excerpt: "不存在的句子", sourceLabel: "不存在的片段", fieldKey: "oneLinePositioning" }],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 100, completionTokens: 100, totalTokens: 200 },
    };
  });

  try {
    await withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => assert.rejects(
      runStructuredPrompt({
        asset,
        promptInput: {
          sectionKey: "overview",
          sectionTitle: "作品总览",
          promptFocus: "提炼定位",
          notesText: "## 第一章 查账\n摘要：发现亏空。\n\n## 第二章 对质\n摘要：当堂反转。\n" + "补充。".repeat(80),
        },
        options: { provider: "deepseek", model: "deepseek-chat" },
      }),
      (error) => {
        assert.match(error.message, /不存在的片段/);
        assert.match(error.message, /第一章 查账/);
        assert.match(error.message, /第二章 对质/);
        assert.equal(error.tokenUsage?.totalTokens, 400);
        return true;
      },
    ));
    assert.equal(calls, 2);
    const retryText = seenMessages[1].map((msg) => String(msg.content)).join("\n");
    assert.match(retryText, /允许的 sourceLabel/);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("BOOK_ANALYSIS_POSTVALIDATE_MODE=warn logs warning and telemetry without retrying or failing", async (t) => {
  resetPromptQualityTelemetryForTests();
  const warnings = [];
  t.mock.method(console, "warn", (...args) => { warnings.push(args.join(" ")); });

  const asset = getRegisteredPromptAsset("bookAnalysis.section.generate", "v1");
  let calls = 0;
  setPromptRunnerStructuredInvokerForTests(async () => {
    calls += 1;
    return {
      data: {
        markdown: "过短正文",
        structuredData: {},
        evidence: [],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 50, completionTokens: 20, totalTokens: 70 },
    };
  });

  try {
    const result = await withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "warn", () => runStructuredPrompt({
      asset,
      promptInput: {
        sectionKey: "overview",
        sectionTitle: "作品总览",
        promptFocus: "提炼定位",
        notesText: "## 第一章 查账\n" + "内容。".repeat(100),
      },
      options: { provider: "deepseek", model: "deepseek-chat" },
    }));

    assert.equal(calls, 1);
    assert.equal(result.output.markdown, "过短正文");
    assert.equal(result.meta.invocation.semanticRetryUsed, false);
    assert.ok(warnings.some((line) => line.includes("bookAnalysis.section.generate@v1")));
    const snapshot = getPromptQualitySnapshot();
    assert.ok(snapshot.some((entry) => entry.promptId === "bookAnalysis.section.generate" && entry.postValidateWarnCount >= 1));
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("over-limit structuredData arrays emit soft warning without throwing even in enforce mode", async (t) => {
  resetPromptQualityTelemetryForTests();
  const warnings = [];
  t.mock.method(console, "warn", (...args) => { warnings.push(args.join(" ")); });
  const asset = getRegisteredPromptAsset("bookAnalysis.section.generate", "v1");

  const output = withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => asset.postValidate({
    markdown: validOverviewMarkdown(),
    structuredData: {
      oneLinePositioning: "强逻辑探案",
      genreTags: Array.from({ length: 16 }, (_, i) => `标签${i + 1}`),
    },
    evidence: [{ label: "线索", excerpt: "账册缺页", sourceLabel: "第一章 查账", fieldKey: "oneLinePositioning" }],
  }, {
    sectionKey: "overview",
    sectionTitle: "作品总览",
    promptFocus: "定位",
    notesText: "## 第一章 查账\n摘要：账册缺页。",
  }, {}));

  assert.equal(output.structuredData.genreTags.length, 16);
  assert.ok(warnings.some((line) => line.includes("genreTags")));
  const snapshot = getPromptQualitySnapshot();
  assert.ok(snapshot.some((entry) => entry.promptId === "bookAnalysis.section.generate" && entry.postValidateWarnCount >= 1));
});

test("remaining 11 bookAnalysis assets enforce high-confidence semantic invariants", () => {
  withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => {
    const sourceNote = getRegisteredPromptAsset("bookAnalysis.source.note", "v1");
    assert.throws(
      () => sourceNote.postValidate({ summary: "暂无", plotPoints: [], evidence: [] }, { segmentLabel: "片段 1", segmentContent: "原文" }, {}),
      /summary/,
    );
    assert.throws(
      () => sourceNote.postValidate({ summary: "主角连夜查账发现缺口", plotPoints: [], evidence: [] }, { segmentLabel: "片段 1", segmentContent: "原文" }, {}),
      /不能全部为空/,
    );
    assert.doesNotThrow(() => sourceNote.postValidate(
      { summary: "主角连夜查账发现缺口", plotPoints: ["账册亏空"], evidence: [{ label: "缺口", excerpt: "少了三千石" }] },
      { segmentLabel: "片段 1", segmentContent: "原文" },
      {},
    ));

    const sourceMerge = getRegisteredPromptAsset("bookAnalysis.source.merge", "v1");
    assert.throws(
      () => sourceMerge.postValidate({ summary: "无", plotPoints: [], evidence: [] }, { stageLabel: "阶段 1", notesText: "" }, {}),
      /阶段「阶段 1」/,
    );

    const optimize = getRegisteredPromptAsset("bookAnalysis.section.optimize", "v1");
    assert.throws(
      () => optimize.postValidate({ optimizedDraft: "太短" }, { sectionKey: "overview", sectionTitle: "作品总览", instruction: "优化", currentDraft: "", notesText: "" }, {}),
      /optimizedDraft/,
    );

    const split = getRegisteredPromptAsset("bookAnalysis.chapter.split", "v1");
    assert.doesNotThrow(() => split.postValidate({ chapters: [] }, { content: "无明显章节" }, {}));
    assert.throws(
      () => split.postValidate({ chapters: [{ title: "第一章", startOffset: 0, endOffset: 50 }, { title: "第二章", startOffset: 40, endOffset: 80 }] }, { content: "字".repeat(100) }, {}),
      /重叠/,
    );
    assert.throws(
      () => split.postValidate({ chapters: [{ title: "第一章", startOffset: 0, endOffset: 120 }] }, { content: "字".repeat(100) }, {}),
      /非法/,
    );

    const micro = getRegisteredPromptAsset("bookAnalysis.chapter.micro", "v1");
    assert.throws(
      () => micro.postValidate({
        openingHook300: "太短",
        conflictCycle: ["冲突"],
        scenes: [{ sceneLabel: "场景1", goal: "g", conflict: "c", turnOrPayoff: "t", technique: "k" }],
        endingHookFormula: "章末留钩公式足够长了",
        reusableTakeaways: ["招式"],
      }, { bookTitle: "书", chapterIndex: 0, chapterTitle: "开局", chapterContent: "正文" }, {}),
      /openingHook300/,
    );

    const identify = getRegisteredPromptAsset("bookAnalysis.character.identify", "v1");
    assert.throws(
      () => identify.postValidate({ candidates: [{ name: "林秋", roleHint: "主角", importance: "ultra" }] }, { characterSystemContext: "", notesText: "", existingCharacters: [], limit: 5 }, {}),
      /high、medium、low/,
    );
    assert.throws(
      () => identify.postValidate({ candidates: [{ name: "林秋", roleHint: "主角" }, { name: "林秋", roleHint: "主角2" }] }, { characterSystemContext: "", notesText: "", existingCharacters: [], limit: 5 }, {}),
      /重复/,
    );

    const profile = getRegisteredPromptAsset("bookAnalysis.character.profile", "v1");
    assert.throws(
      () => profile.postValidate({ character: { name: "林秋", role: "主角", profile: {}, profileSections: [], evidence: [], arcs: [], scenes: [] } }, { generationDepth: "standard", selectedDimensions: [], character: { name: "林秋", role: "主角" }, characterSystemContext: "", notesText: "" }, {}),
      /档案为空/,
    );

    const generate = getRegisteredPromptAsset("bookAnalysis.character.generate", "v1");
    assert.throws(
      () => generate.postValidate({ characters: [] }, { generationDepth: "standard", selectedDimensions: [], characterNames: [], characterSystemContext: "", notesText: "" }, {}),
      /不能为空/,
    );

    const snapshot = getRegisteredPromptAsset("bookAnalysis.character.appearance.snapshot", "v1");
    assert.doesNotThrow(() => snapshot.postValidate({ appearance: {}, evidence: [], candidateTerms: [], contextSceneRefs: [] }, { character: { name: "林秋", role: "主角" }, chapter: { chapterIndex: 0, title: "第一章", content: "正文" }, notesText: "" }, {}));
    assert.throws(
      () => snapshot.postValidate({ appearance: {}, evidence: [], candidateTerms: [{ text: "银发", evidence: [] }, { text: "银发", evidence: [] }], contextSceneRefs: [] }, { character: { name: "林秋", role: "主角" }, chapter: { chapterIndex: 0, title: "第一章", content: "正文" }, notesText: "" }, {}),
      /重复词条/,
    );

    const consolidate = getRegisteredPromptAsset("bookAnalysis.character.appearance.consolidate", "v1");
    assert.throws(
      () => consolidate.postValidate({ consolidatedAppearance: {}, variantPolicy: {} }, { character: { name: "林秋", role: "主角" }, snapshotsText: "第 1 章\n摘要：青衣短发" }, {}),
      /不能全部为空/,
    );
    assert.doesNotThrow(() => consolidate.postValidate({ consolidatedAppearance: {}, variantPolicy: {} }, { character: { name: "林秋", role: "主角" }, snapshotsText: "暂无章节快照。" }, {}));

    const merge = getRegisteredPromptAsset("bookAnalysis.character.appearance.merge", "v1");
    const mergeInput = {
      character: { name: "林秋", role: "主角" },
      currentAppearance: "黑衣",
      selectedTerms: [{ id: "term-1", text: "左肩旧伤" }, { id: "term-2", text: "短发" }],
    };
    assert.throws(
      () => merge.postValidate({ mergedAppearance: "黑衣短发", consolidatedAppearancePatch: {}, acceptedTermIds: ["term-fake"], ignoredTermIds: [], mergeNotes: [] }, mergeInput, {}),
      /term-fake/,
    );
    assert.throws(
      () => merge.postValidate({ mergedAppearance: "黑衣短发", consolidatedAppearancePatch: {}, acceptedTermIds: ["term-1"], ignoredTermIds: ["term-1"], mergeNotes: [] }, mergeInput, {}),
      /同时出现在/,
    );
    assert.doesNotThrow(() => merge.postValidate({ mergedAppearance: "黑衣短发", consolidatedAppearancePatch: {}, acceptedTermIds: ["term-2"], ignoredTermIds: ["term-1"], mergeNotes: [] }, mergeInput, {}));
  });
});
