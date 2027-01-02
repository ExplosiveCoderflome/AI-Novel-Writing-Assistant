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
  "bookAnalysis.source.note@v2",
  "bookAnalysis.source.merge@v2",
  "bookAnalysis.section.generate@v1",
  "bookAnalysis.section.optimize@v1",
  "bookAnalysis.chapter.split@v1",
  "bookAnalysis.chapter.micro@v1",
  "bookAnalysis.character.identify@v1",
  "bookAnalysis.character.profile@v2",
  "bookAnalysis.character.generate@v2",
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

test("bookAnalysis.section.generate triggers semantic retry on empty/placeholder/tiny markdown and succeeds on retry", async () => {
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
    assert.match(retryPromptText, /占位符或过短/);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("bookAnalysis.section.generate retries on invalid fieldKey and throws readable error if retry also fails", async () => {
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
        evidence: [{ label: "虚构字段", excerpt: "发现亏空", sourceLabel: "第一章 查账", fieldKey: "nonExistentKey" }],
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
        assert.match(error.message, /nonExistentKey/);
        assert.match(error.message, /允许的 fieldKey/);
        assert.match(error.message, /oneLinePositioning/);
        assert.equal(error.tokenUsage?.totalTokens, 400);
        return true;
      },
    ));
    assert.equal(calls, 2);
    const retryText = seenMessages[1].map((msg) => String(msg.content)).join("\n");
    assert.match(retryText, /允许的 fieldKey/);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("bookAnalysis.section.generate allows sparse output and rewritten sourceLabel with soft warnings in enforce mode", async (t) => {
  resetPromptQualityTelemetryForTests();
  const warnings = [];
  t.mock.method(console, "warn", (...args) => { warnings.push(args.join(" ")); });

  const asset = getRegisteredPromptAsset("bookAnalysis.section.generate", "v1");
  let calls = 0;
  setPromptRunnerStructuredInvokerForTests(async () => {
    calls += 1;
    if (calls === 1) {
      return {
        data: {
          markdown: "现有笔记未提供足够设定信息，材料不足。",
          structuredData: {},
          evidence: [],
        },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: { promptTokens: 80, completionTokens: 20, totalTokens: 100 },
      };
    }
    return {
      data: {
        markdown: validOverviewMarkdown(),
        structuredData: { oneLinePositioning: "古代账房智斗探案长篇" },
        evidence: [{ label: "账目缺口", excerpt: "发现亏空", sourceLabel: "第一章", fieldKey: "oneLinePositioning" }],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 80, completionTokens: 80, totalTokens: 160 },
    };
  });

  try {
    const notesText = "## 第一章 查账 ~ 第二章 对质\n摘要：发现亏空并当堂对质。\n" + "补充。".repeat(80);
    const sparseResult = await withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => runStructuredPrompt({
      asset,
      promptInput: {
        sectionKey: "overview",
        sectionTitle: "作品总览",
        promptFocus: "提炼定位",
        notesText,
      },
      options: { provider: "deepseek", model: "deepseek-chat" },
    }));
    assert.equal(calls, 1);
    assert.equal(sparseResult.meta.invocation.semanticRetryUsed, false);
    assert.ok(warnings.some((line) => line.includes("markdown 偏短")));
    assert.ok(warnings.some((line) => line.includes("约定字段全部为空")));
    assert.ok(warnings.some((line) => line.includes("evidence 为空")));

    const rewrittenLabelResult = await withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => runStructuredPrompt({
      asset,
      promptInput: {
        sectionKey: "overview",
        sectionTitle: "作品总览",
        promptFocus: "提炼定位",
        notesText,
      },
      options: { provider: "deepseek", model: "deepseek-chat" },
    }));
    assert.equal(calls, 2);
    assert.equal(rewrittenLabelResult.meta.invocation.semanticRetryUsed, false);
    assert.ok(warnings.some((line) => line.includes("未精确匹配 notes 标题的 sourceLabel")));

    const snapshot = getPromptQualitySnapshot();
    assert.ok(snapshot.some((entry) => entry.promptId === "bookAnalysis.section.generate" && entry.postValidateWarnCount >= 4));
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
        markdown: "暂无",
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
    assert.equal(result.output.markdown, "暂无");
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

test("remaining 11 bookAnalysis assets enforce high-confidence semantic invariants", (t) => {
  resetPromptQualityTelemetryForTests();
  const warnings = [];
  t.mock.method(console, "warn", (...args) => { warnings.push(args.join(" ")); });

  withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => {
    const sourceNote = getRegisteredPromptAsset("bookAnalysis.source.note", "v2");
    assert.throws(
      () => sourceNote.postValidate({ summary: "暂无", plotPoints: [], evidence: [] }, { segmentLabel: "片段 1", segmentContent: "原文" }, {}),
      /summary/,
    );
    assert.throws(
      () => sourceNote.postValidate({ summary: "主角连夜查账发现缺口", plotPoints: [], evidence: [] }, { segmentLabel: "片段 1", segmentContent: "原文".repeat(120) }, {}),
      /不能全部为空/,
    );
    assert.doesNotThrow(() => sourceNote.postValidate(
      { summary: "主角连夜查账发现缺口", plotPoints: [], evidence: [] },
      { segmentLabel: "片段 1", segmentContent: "原文" },
      {},
    ));
    assert.doesNotThrow(() => sourceNote.postValidate(
      { summary: "主角连夜查账发现缺口", plotPoints: ["账册亏空"], evidence: [{ label: "缺口", excerpt: "少了三千石" }] },
      { segmentLabel: "片段 1", segmentContent: "原文" },
      {},
    ));

    const sourceMerge = getRegisteredPromptAsset("bookAnalysis.source.merge", "v2");
    assert.throws(
      () => sourceMerge.postValidate({ summary: "无", plotPoints: [], evidence: [] }, { stageLabel: "阶段 1", notesText: "" }, {}),
      /阶段「阶段 1」/,
    );

    const optimize = getRegisteredPromptAsset("bookAnalysis.section.optimize", "v1");
    assert.throws(
      () => optimize.postValidate({ optimizedDraft: "" }, { sectionKey: "overview", sectionTitle: "作品总览", instruction: "优化", currentDraft: "", notesText: "" }, {}),
      /optimizedDraft/,
    );
    assert.throws(
      () => optimize.postValidate({ optimizedDraft: "暂无" }, { sectionKey: "overview", sectionTitle: "作品总览", instruction: "优化", currentDraft: "", notesText: "" }, {}),
      /optimizedDraft/,
    );
    assert.doesNotThrow(() => optimize.postValidate({ optimizedDraft: "材料不足" }, { sectionKey: "overview", sectionTitle: "作品总览", instruction: "优化", currentDraft: "", notesText: "" }, {}));
    assert.doesNotThrow(() => optimize.postValidate({ optimizedDraft: "现有笔记无法支持更强判断。" }, { sectionKey: "overview", sectionTitle: "作品总览", instruction: "优化", currentDraft: "", notesText: "" }, {}));
    assert.doesNotThrow(() => optimize.postValidate({ optimizedDraft: "账房小吏借粮账破案反杀。" }, { sectionKey: "overview", sectionTitle: "作品总览", instruction: "缩成一句话", currentDraft: "", notesText: "" }, {}));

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
    const spacedContent = "\n  第一章 正文一\n\n  第二章 正文二  \n";
    const ch1Start = spacedContent.indexOf("第一章");
    const ch1End = spacedContent.indexOf("\n\n");
    const ch2Start = spacedContent.indexOf("第二章");
    const ch2End = spacedContent.indexOf("正文二") + 3;
    assert.doesNotThrow(() => split.postValidate(
      { chapters: [{ title: "第一章", startOffset: ch1Start, endOffset: ch1End }, { title: "第二章", startOffset: ch2Start, endOffset: ch2End }] },
      { content: spacedContent },
      {},
    ));
    assert.throws(
      () => split.postValidate(
        { chapters: [{ title: "第一章", startOffset: 4, endOffset: 12 }] },
        { content: "前言内容第一章正文在这里" },
        {},
      ),
      /开头存在未覆盖的非空白内容/,
    );
    assert.throws(
      () => split.postValidate(
        { chapters: [{ title: "第一章", startOffset: 0, endOffset: 6 }, { title: "第二章", startOffset: 10, endOffset: 16 }] },
        { content: "第一章正文一漏掉正文第二章正文二" },
        {},
      ),
      /之间存在未覆盖的非空白内容/,
    );
    assert.throws(
      () => split.postValidate(
        { chapters: [{ title: "第一章", startOffset: 0, endOffset: 6 }] },
        { content: "第一章正文一结尾遗漏" },
        {},
      ),
      /之后存在未覆盖的非空白内容/,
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
      () => identify.postValidate({ candidates: [{ name: "林秋", roleHint: "" }] }, { characterSystemContext: "", notesText: "", existingCharacters: [], limit: 5 }, {}),
      /缺少非空 name 或 roleHint/,
    );
    assert.doesNotThrow(
      () => identify.postValidate({ candidates: [{ name: "林秋", roleHint: "主角" }, { name: "林秋", roleHint: "主角2" }] }, { characterSystemContext: "", notesText: "", existingCharacters: [], limit: 5 }, {}),
    );
    assert.ok(warnings.some((line) => line.includes("角色候选存在重复姓名")));

    const profile = getRegisteredPromptAsset("bookAnalysis.character.profile", "v2");
    assert.throws(
      () => profile.postValidate({ character: { name: "林秋", role: "主角", profile: {}, profileSections: [], evidence: [], arcs: [], scenes: [] } }, { generationDepth: "standard", selectedDimensions: [], character: { name: "林秋", role: "主角" }, characterSystemContext: "", notesText: "" }, {}),
      /档案为空/,
    );

    const generate = getRegisteredPromptAsset("bookAnalysis.character.generate", "v2");
    assert.throws(
      () => generate.postValidate({ characters: [] }, { generationDepth: "standard", selectedDimensions: [], characterNames: [], characterSystemContext: "", notesText: "" }, {}),
      /不能为空/,
    );
    assert.doesNotThrow(
      () => generate.postValidate({
        characters: [
          { name: "林秋", role: "主角", profile: { appearance: "黑衣" }, profileSections: [], evidence: [], arcs: [], scenes: [] },
          { name: "林秋", role: "主角", profile: { personality: "冷静" }, profileSections: [], evidence: [], arcs: [], scenes: [] },
        ],
      }, { generationDepth: "standard", selectedDimensions: [], characterNames: [], characterSystemContext: "", notesText: "" }, {}),
    );
    assert.ok(warnings.some((line) => line.includes("characters 存在重复姓名")));

    const snapshot = getRegisteredPromptAsset("bookAnalysis.character.appearance.snapshot", "v1");
    assert.doesNotThrow(() => snapshot.postValidate({ appearance: {}, evidence: [], candidateTerms: [], contextSceneRefs: [] }, { character: { name: "林秋", role: "主角" }, chapter: { chapterIndex: 0, title: "第一章", content: "正文" }, notesText: "" }, {}));
    assert.throws(
      () => snapshot.postValidate({ appearance: {}, evidence: [], candidateTerms: [{ text: "", evidence: [] }], contextSceneRefs: [] }, { character: { name: "林秋", role: "主角" }, chapter: { chapterIndex: 0, title: "第一章", content: "正文" }, notesText: "" }, {}),
      /text 不能为空/,
    );
    assert.throws(
      () => snapshot.postValidate({ appearance: {}, evidence: [{}], candidateTerms: [], contextSceneRefs: [] }, { character: { name: "林秋", role: "主角" }, chapter: { chapterIndex: 0, title: "第一章", content: "正文" }, notesText: "" }, {}),
      /缺少非空 excerpt 或 label/,
    );
    assert.doesNotThrow(
      () => snapshot.postValidate({ appearance: {}, evidence: [], candidateTerms: [{ text: "银发", evidence: [] }, { text: "银发", evidence: [] }], contextSceneRefs: [] }, { character: { name: "林秋", role: "主角" }, chapter: { chapterIndex: 0, title: "第一章", content: "正文" }, notesText: "" }, {}),
    );
    assert.ok(warnings.some((line) => line.includes("candidateTerms 存在重复词条")));

    const consolidate = getRegisteredPromptAsset("bookAnalysis.character.appearance.consolidate", "v1");
    assert.throws(
      () => consolidate.postValidate({ consolidatedAppearance: {}, variantPolicy: {} }, { character: { name: "林秋", role: "主角" }, snapshotsText: "第 1 章\n摘要：青衣短发" }, {}),
      /不能全部为空/,
    );
    assert.throws(
      () => consolidate.postValidate({ consolidatedAppearance: {}, variantPolicy: {} }, { character: { name: "林秋", role: "主角" }, snapshotsText: "第 1 章 初遇\n结构：{\"attire\":\"青衣\"}" }, {}),
      /不能全部为空/,
    );
    assert.doesNotThrow(() => consolidate.postValidate({ consolidatedAppearance: {}, variantPolicy: {} }, { character: { name: "林秋", role: "主角" }, snapshotsText: "暂无章节快照。" }, {}));
    assert.doesNotThrow(() => consolidate.postValidate({ consolidatedAppearance: {}, variantPolicy: {} }, { character: { name: "林秋", role: "主角" }, snapshotsText: "第 1 章 初遇\n结构：{}\n\n第 4 章 重逢\n结构：{}" }, {}));
    assert.doesNotThrow(() => consolidate.postValidate({ consolidatedAppearance: {}, variantPolicy: {} }, { character: { name: "林秋", role: "主角" }, snapshotsText: "第 1 章 初遇\n结构：{\"attire\":\"\",\"hair\":[]}" }, {}));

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

  const snapshot = getPromptQualitySnapshot();
  assert.ok(snapshot.some((entry) => entry.promptId === "bookAnalysis.character.identify" && entry.postValidateWarnCount >= 1));
  assert.ok(snapshot.some((entry) => entry.promptId === "bookAnalysis.character.generate" && entry.postValidateWarnCount >= 1));
  assert.ok(snapshot.some((entry) => entry.promptId === "bookAnalysis.character.appearance.snapshot" && entry.postValidateWarnCount >= 1));
});

test("bookAnalysis.chapter.split triggers semantic retry when non-whitespace text is uncovered and succeeds on retry", async () => {
  resetPromptQualityTelemetryForTests();
  const asset = getRegisteredPromptAsset("bookAnalysis.chapter.split", "v1");
  const content = "前言简介。\n第一章 起\n正文一\n第二章 承\n正文二\n尾声结语。";
  const ch1Start = content.indexOf("第一章");
  const ch2Start = content.indexOf("第二章");
  let calls = 0;

  setPromptRunnerStructuredInvokerForTests(async () => {
    calls += 1;
    if (calls === 1) {
      return {
        data: {
          chapters: [
            { title: "第一章 起", startOffset: ch1Start, endOffset: ch2Start },
            { title: "第二章 承", startOffset: ch2Start, endOffset: content.length - 5 },
          ],
        },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: { promptTokens: 50, completionTokens: 20, totalTokens: 70 },
      };
    }
    return {
      data: {
        chapters: [
          { title: "第一章 起", startOffset: 0, endOffset: ch2Start },
          { title: "第二章 承", startOffset: ch2Start, endOffset: content.length },
        ],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 60, completionTokens: 25, totalTokens: 85 },
    };
  });

  try {
    const result = await withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => runStructuredPrompt({
      asset,
      promptInput: { content },
      options: { provider: "deepseek", model: "deepseek-chat" },
    }));
    assert.equal(calls, 2);
    assert.equal(result.meta.invocation.semanticRetryUsed, true);
    assert.equal(result.output.chapters[0].startOffset, 0);
    assert.equal(result.output.chapters[1].endOffset, content.length);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("bookAnalysis.character.appearance.consolidate accepts empty output when snapshots only contain empty appearance objects in enforce mode", async () => {
  resetPromptQualityTelemetryForTests();
  const asset = getRegisteredPromptAsset("bookAnalysis.character.appearance.consolidate", "v1");
  let calls = 0;

  setPromptRunnerStructuredInvokerForTests(async () => {
    calls += 1;
    return {
      data: {
        consolidatedAppearance: {},
        variantPolicy: {},
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 40, completionTokens: 10, totalTokens: 50 },
    };
  });

  try {
    const resultEmptyObj = await withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => runStructuredPrompt({
      asset,
      promptInput: {
        character: { name: "林秋", role: "主角" },
        snapshotsText: "第 1 章 初遇\n结构：{}\n\n第 4 章 重逢\n结构：{}",
      },
      options: { provider: "deepseek", model: "deepseek-chat" },
    }));
    assert.equal(calls, 1);
    assert.equal(resultEmptyObj.meta.invocation.semanticRetryUsed, false);
    assert.deepEqual(resultEmptyObj.output.consolidatedAppearance, {});
    assert.deepEqual(resultEmptyObj.output.variantPolicy, {});

    const resultEmptyFields = await withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => runStructuredPrompt({
      asset,
      promptInput: {
        character: { name: "林秋", role: "主角" },
        snapshotsText: "第 1 章 初遇\n结构：{\"attire\":\"\",\"hair\":[]}",
      },
      options: { provider: "deepseek", model: "deepseek-chat" },
    }));
    assert.equal(calls, 2);
    assert.equal(resultEmptyFields.meta.invocation.semanticRetryUsed, false);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("bookAnalysis.character.appearance.consolidate retries when substantive snapshot gets empty output in enforce mode", async () => {
  resetPromptQualityTelemetryForTests();
  const asset = getRegisteredPromptAsset("bookAnalysis.character.appearance.consolidate", "v1");
  let calls = 0;

  setPromptRunnerStructuredInvokerForTests(async () => {
    calls += 1;
    if (calls === 1) {
      return {
        data: { consolidatedAppearance: {}, variantPolicy: {} },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: { promptTokens: 40, completionTokens: 10, totalTokens: 50 },
      };
    }
    return {
      data: { consolidatedAppearance: { attire: "青衣" }, variantPolicy: {} },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 50, completionTokens: 15, totalTokens: 65 },
    };
  });

  try {
    const result = await withEnv("BOOK_ANALYSIS_POSTVALIDATE_MODE", "enforce", () => runStructuredPrompt({
      asset,
      promptInput: {
        character: { name: "林秋", role: "主角" },
        snapshotsText: "第 1 章 初遇\n摘要：青衣短发\n结构：{\"attire\":\"青衣\"}",
      },
      options: { provider: "deepseek", model: "deepseek-chat" },
    }));
    assert.equal(calls, 2);
    assert.equal(result.meta.invocation.semanticRetryUsed, true);
    assert.deepEqual(result.output.consolidatedAppearance, { attire: "青衣" });
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("relationship claims require an explicit model decision and a verbatim, scoped two-name quote", () => {
  const supported = "林秋是林溪的姐姐。";
  const denied = "林秋与林江没有亲属关系。";
  const ambiguous = "有人猜林秋和林山可能是兄弟。";
  const quote = supported + denied + ambiguous;
  const base = { name: "林秋", role: "主角" };
  const profile = {
    ...base, keyRelations: [
      { targetName: "林溪", relationType: "妹妹", support: "explicit", quote: supported },
      { targetName: "林江", relationType: "亲属", support: "negated", quote: denied },
      { targetName: "林山", relationType: "兄弟", support: "uncertain", quote: ambiguous },
      { targetName: "林海", relationType: "父亲", support: "explicit", quote: "林海是林秋的父亲。" },
      { targetName: "林海", relationType: "父亲", support: "explicit", quote: supported },
      { targetName: "林山", relationType: "同门" },
      { targetName: "林秋", relationType: "亲人", support: "explicit", quote: supported },
    ],
  };
  const row = {
    ...base, profile,
    profileSections: [
      { dimension: "basic", title: "身份", content: "主角" },
      { dimension: "relations", title: "关系", content: "林海是林秋的父亲。" },
    ],
    evidence: [{ dimension: "relations", excerpt: "错误的关系说明" }],
  };
  const input = {
    character: base, characterNames: [base.name], selectedDimensions: ["basic", "relations"],
    generationDepth: "standard", characterSystemContext: "林海是林秋的父亲。", notesText: "笔记中提到林海",
    relationExcerpts: [quote],
  };
  for (const kind of ["profile", "generate"]) {
    const asset = getRegisteredPromptAsset("bookAnalysis.character." + kind, "v2");
    const messages = asset.render(input).map(message => message.content).join("\n");
    assert.match(messages, /同姓/);
    assert.match(messages, /不得.*猜测/);
    assert.ok(messages.includes(quote));
    function validate(patch) {
      const raw = kind === "profile" ? { character: row } : { characters: [row] };
      const output = asset.postValidate(asset.outputSchema.parse(raw), { ...input, ...patch }, {});
      return output.character ?? output.characters[0];
    }
    const result = validate({});
    assert.deepEqual(result.profile.keyRelations.map(item => item.targetName), ["林溪"]);
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].quote, supported);
    assert.equal(result.profileSections.length, 2);
    assert.match(result.profileSections[1].content, /林溪/);
    assert.doesNotMatch(result.profileSections[1].content, /林海/);
    for (const patch of [{ relationExcerpts: [] }, { relationExcerpts: ["林秋是", "林溪的姐姐。"] }, { selectedDimensions: ["basic"] }]) {
      const missing = validate(patch);
      assert.deepEqual(missing.profile.keyRelations, []);
      assert.deepEqual(missing.evidence, []);
      assert.deepEqual(missing.profileSections.map(s => s.dimension), ["basic"]);
    }
  }
});
