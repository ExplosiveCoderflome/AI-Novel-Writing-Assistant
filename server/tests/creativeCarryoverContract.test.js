const test = require("node:test");
const assert = require("node:assert/strict");
const { buildAdaptationCarryover } = require("./fixtures/adaptationCarryover.cjs");
const {
  assertCreativeCarryoverFocusForMode,
  buildOpeningIdeaFromCarryoverContract,
  creativeCarryoverContractDraftSchema,
  creativeCarryoverContractSchema,
  formatCreativeCarryoverForVolumePlanning,
  formatCreativeCarryoverForChapterPlanning,
  formatCreativeCarryoverForChapterWriting,
  matchesCreativeCarryoverSource,
  parseAdoptedAdaptationCarryoverContract,
  parseCreativeCarryoverContract,
  requireAdoptedCreativeCarryoverContract,
  REQUIRED_SECTIONS_BY_CARRYOVER_MODE,
} = require("../../shared/dist/types/creativeCarryoverContract.js");

test("only adopted adaptation contracts can supply planning and writing slices", () => {
  const contract = buildAdaptationCarryover();
  assert.deepEqual(parseAdoptedAdaptationCarryoverContract(JSON.stringify(contract)), contract);
  for (const raw of [null, undefined, "{", "null", "{}", JSON.stringify({ ...contract, schemaVersion: 2 })]) {
    assert.equal(parseAdoptedAdaptationCarryoverContract(raw), null);
  }
  for (const overrides of [{ adopted: undefined }, { adopted: false }, { mode: "continuation" }]) {
    const excluded = buildAdaptationCarryover(overrides);
    assert.equal(parseAdoptedAdaptationCarryoverContract(JSON.stringify(excluded)), null);
    assert.equal(formatCreativeCarryoverForVolumePlanning(excluded), "");
    assert.equal(formatCreativeCarryoverForChapterPlanning(excluded), "");
    assert.equal(formatCreativeCarryoverForChapterWriting(excluded, 1), "");
  }
});

test("carryover slices honor closeness and select only the requested opening directions", () => {
  for (const [closenessMode, label] of [["structure_only", "结构借鉴"], ["same_genre_skeleton", "同题仿写"]]) {
    const contract = buildAdaptationCarryover({ closenessMode });
    const volume = formatCreativeCarryoverForVolumePlanning(contract);
    for (const value of [label, "市井悬疑", "卷入疑案", "施压、反击、升级", "小回报带出", "囤粮交易"]) {
      assert.ok(volume.includes(value), `volume planning includes ${value}`);
    }
    assert.doesNotMatch(volume, /盘点时发现|只在拆书层保留/);

    const openingPlan = formatCreativeCarryoverForChapterPlanning(contract);
    assert.match(openingPlan, /第1章[^\n]+\n第2章[^\n]+\n第3章/);
    const beatPlan = formatCreativeCarryoverForChapterPlanning(contract, 2, 5);
    assert.match(beatPlan, /第2章[^\n]+\n第3章/);
    assert.doesNotMatch(beatPlan, /第1章开篇方向/);

    for (const order of [1, 2, 3, 4, 45]) {
      const planning = formatCreativeCarryoverForChapterPlanning(contract, order);
      const writing = formatCreativeCarryoverForChapterWriting(contract, order);
      for (const { chapterNumber, direction } of contract.openingChapters) {
        assert.equal(planning.includes(direction), order === chapterNumber);
        assert.equal(writing.includes(direction), order === chapterNumber);
      }
      for (const slice of [planning, writing]) {
        for (const value of [label, "开场抛出", "施压、反击、升级", "小回报带出"]) {
          assert.ok(slice.includes(value), `chapter guidance includes ${value}`);
        }
      }
      assert.match(planning, /禁止沿用原作角色姓名、地名与专名/);
      assert.match(writing, /禁止沿用原作人物姓名、地名、世界专名与原句/);
      assert.match(writing, /把异常落到粮票上；让主角自己追查/);
      assert.doesNotMatch(writing, /第三条落地要求|市井悬疑|只在拆书层保留/);
    }
  }
});

test("maximum-size contract keeps clear limits without clipping the final writing constraint", () => {
  const items = Array(8).fill("长".repeat(400));
  const contract = creativeCarryoverContractSchema.parse(buildAdaptationCarryover({
    bookRealization: items,
    openingChapters: [1, 2, 3].map(chapterNumber => ({ chapterNumber, direction: "开".repeat(600) })),
    adaptationFocus: {
      hooks: items,
      conflictLoops: items,
      payoffRhythm: items,
      targetGenreCue: "题".repeat(200),
      mainlineSkeleton: items.slice(0, 6),
      conversionPlan: "转".repeat(1500),
    },
  }));
  assert.ok(formatCreativeCarryoverForVolumePlanning(contract).length <= 800);
  const writing = formatCreativeCarryoverForChapterWriting(contract, 1);
  assert.ok(writing.length >= 400 && writing.length <= 600, `length ${writing.length}`);
  assert.ok(Math.ceil(writing.length * 0.75) <= 350);
  assert.match(writing, /硬约束：禁止沿用原作人物姓名、地名、世界专名与原句。$/);
});

test("optional proper nouns preserve old contracts, exclude owned names and fit the writer budget", () => {
  const base = buildAdaptationCarryover();
  assert.equal(creativeCarryoverContractSchema.parse(base).adaptationFocus.forbiddenSourceProperNouns, undefined);
  const names = ["新书书名", "本书主角", "ThisAuthor", "寒鸦岛", "Grove", ...Array.from({ length: 15 }, (_, i) => `原${i}旧名`.padEnd(24, "字"))];
  const longItems = ["写".repeat(400), "法".repeat(400)];
  const contract = creativeCarryoverContractSchema.parse({ ...base, bookRealization: longItems,
    openingChapters: base.openingChapters.map(row => ({ ...row, direction: "开".repeat(600) })),
    adaptationFocus: { ...base.adaptationFocus, hooks: longItems, conflictLoops: longItems, payoffRhythm: longItems,
      forbiddenSourceProperNouns: names },
  });
  const excluded = [" 新书书名 ", "本书主角", "thisauthor", "寒鸦岛镇", "Old Ｇｒｏｖｅ"];
  const planning = formatCreativeCarryoverForChapterPlanning(contract, 1, excluded);
  const writing = formatCreativeCarryoverForChapterWriting(contract, 1, excluded);
  for (const guidance of [planning, writing]) {
    assert.match(guidance, /特别避开：原0旧名/);
    assert.doesNotMatch(guidance, /新书书名|本书主角|ThisAuthor|寒鸦岛|Grove/);
  }
  assert.ok(writing.length <= 520, `length ${writing.length}`);
  const printedNames = writing.split("特别避开：")[1].slice(0, -1).split("、");
  assert.ok(printedNames.length >= 8 && printedNames.length <= 10);
  assert.ok(printedNames.every(name => names.includes(name)));
  assert.equal(parseAdoptedAdaptationCarryoverContract(JSON.stringify(contract)).schemaVersion, 1);
});

function validOpeningChapters() {
  return [
    { chapterNumber: 1, direction: "第一章接住终局压力" },
    { chapterNumber: 2, direction: "第二章推进未完线索" },
    { chapterNumber: 3, direction: "第三章兑现首个阶段回报" },
  ];
}

test("continuation draft requires continuationFocus only", () => {
  const draft = creativeCarryoverContractDraftSchema.parse({
    sourceTraits: ["终局人物仍有未解压力"],
    bookRealization: ["从原作终局人物状态继续推进"],
    openingChapters: validOpeningChapters(),
    basis: [{ sectionKey: "character_system", fieldKeys: ["growthArcs"], summary: "人物弧线未完" }],
    continuationFocus: {
      finalCharacterStates: ["主角刚完成阶段性胜利但仍孤立"],
      unfinishedThreads: ["反派余党仍在暗处"],
    },
    adaptationFocus: null,
  });
  assert.doesNotThrow(() => assertCreativeCarryoverFocusForMode("continuation", draft));
  assert.throws(
    () => assertCreativeCarryoverFocusForMode("continuation", { ...draft, continuationFocus: null }),
    /终局人物状态/,
  );
});

test("adaptation draft requires adaptationFocus only", () => {
  const draft = creativeCarryoverContractDraftSchema.parse({
    sourceTraits: ["开篇钩子快", "冲突循环清晰"],
    bookRealization: ["用新角色承接同类阅读体验"],
    openingChapters: validOpeningChapters(),
    basis: [{ sectionKey: "market_highlights", fieldKeys: ["hookPoints"], summary: "爽点节奏" }],
    continuationFocus: null,
    adaptationFocus: {
      hooks: ["开篇立刻给出追读问题"],
      conflictLoops: ["压迫-反击-收益"],
      payoffRhythm: ["三章内兑现第一次回报"],
      conversionPlan: "保留节奏，改写世界观与人物",
    },
  });
  assert.doesNotThrow(() => assertCreativeCarryoverFocusForMode("adaptation", draft));
  assert.throws(
    () => assertCreativeCarryoverFocusForMode("adaptation", {
      ...draft,
      continuationFocus: {
        finalCharacterStates: ["不应出现"],
        unfinishedThreads: ["不应出现"],
      },
    }),
    /不应包含续写/,
  );
});

test("opening chapters must cover 1-2-3 exactly", () => {
  assert.throws(
    () => assertCreativeCarryoverFocusForMode("continuation", {
      openingChapters: [
        { chapterNumber: 1, direction: "一" },
        { chapterNumber: 1, direction: "重复" },
        { chapterNumber: 3, direction: "三" },
      ],
      continuationFocus: {
        finalCharacterStates: ["状态"],
        unfinishedThreads: ["线索"],
      },
      adaptationFocus: null,
    }),
    /第 1、2、3 章/,
  );
});

test("persisted contract keeps frozen source version metadata", () => {
  const contract = creativeCarryoverContractSchema.parse({
    schemaVersion: 1,
    mode: "adaptation",
    bookAnalysisId: "analysis-1",
    documentId: "doc-1",
    documentVersionId: "version-1",
    documentVersionNumber: 3,
    documentTitle: "参考小说",
    usedSectionKeys: ["plot_structure", "style_technique", "market_highlights"],
    generatedAt: "2026-09-23T00:00:00.000Z",
    adopted: true,
    sourceTraits: ["钩子强"],
    bookRealization: ["新书独立角色承接钩子"],
    openingChapters: validOpeningChapters(),
    basis: [{ sectionKey: "plot_structure", fieldKeys: ["reusablePatterns"], summary: "可复用结构" }],
    continuationFocus: null,
    adaptationFocus: {
      hooks: ["悬念开篇"],
      conflictLoops: ["压力抬升"],
      payoffRhythm: ["短周期兑现"],
      conversionPlan: "换世界观，保留节奏",
    },
  });
  const parsed = parseCreativeCarryoverContract(JSON.parse(JSON.stringify(contract)));
  assert.equal(parsed?.documentVersionId, "version-1");
  assert.equal(parsed?.documentVersionNumber, 3);
  assert.equal(parsed?.adopted, true);
  assert.match(buildOpeningIdeaFromCarryoverContract(contract), /参考创作开篇/);
});

test("required sections differ by mode", () => {
  assert.deepEqual(REQUIRED_SECTIONS_BY_CARRYOVER_MODE.continuation, ["character_system", "plot_structure"]);
  assert.deepEqual(REQUIRED_SECTIONS_BY_CARRYOVER_MODE.adaptation, [
    "plot_structure",
    "style_technique",
    "market_highlights",
  ]);
});

test("carryover contract belongs only to its selected mode and analysis", () => {
  const contract = creativeCarryoverContractSchema.parse({
    schemaVersion: 1,
    mode: "adaptation",
    bookAnalysisId: "analysis-1",
    documentId: "doc-1",
    documentVersionId: "version-1",
    documentVersionNumber: 1,
    usedSectionKeys: ["plot_structure"],
    generatedAt: "2026-09-23T00:00:00.000Z",
    adopted: true,
    sourceTraits: ["节奏鲜明"],
    bookRealization: ["独立创作"],
    openingChapters: validOpeningChapters(),
    basis: [{ sectionKey: "plot_structure", fieldKeys: [], summary: "结构" }],
    continuationFocus: null,
    adaptationFocus: {
      hooks: ["悬念"],
      conflictLoops: ["推进"],
      payoffRhythm: ["兑现"],
      conversionPlan: "使用全新角色和世界",
    },
  });

  assert.equal(matchesCreativeCarryoverSource(contract, "adaptation", "analysis-1"), true);
  assert.equal(matchesCreativeCarryoverSource(contract, "adaptation", "analysis-1", "same_genre_skeleton"), true);
  assert.equal(matchesCreativeCarryoverSource(contract, "adaptation", "analysis-1", "structure_only"), false);
  assert.equal(matchesCreativeCarryoverSource({ ...contract, closenessMode: "structure_only" }, "adaptation", "analysis-1", "structure_only"), true);
  assert.throws(() => requireAdoptedCreativeCarryoverContract(contract, "adaptation", "analysis-1", "structure_only"), /贴近方式不一致/);
  assert.equal(matchesCreativeCarryoverSource(contract, "continuation", "analysis-1"), false);
  assert.equal(matchesCreativeCarryoverSource(contract, "adaptation", "analysis-2"), false);
  assert.equal(matchesCreativeCarryoverSource(contract, "", ""), false);
  assert.equal(matchesCreativeCarryoverSource(null, "adaptation", "analysis-1"), false);
  assert.equal(requireAdoptedCreativeCarryoverContract(contract, "adaptation", "analysis-1")?.documentVersionId, "version-1");
  assert.throws(() => requireAdoptedCreativeCarryoverContract(null, "adaptation", "analysis-1"), /生成并采用/);
  assert.throws(() => requireAdoptedCreativeCarryoverContract({ ...contract, adopted: false }, "adaptation", "analysis-1"), /生成并采用/);
  assert.throws(() => requireAdoptedCreativeCarryoverContract(contract, "continuation", "analysis-1"), /不一致/);
  assert.throws(() => requireAdoptedCreativeCarryoverContract(contract, "adaptation", "analysis-2"), /不一致/);
  assert.throws(() => requireAdoptedCreativeCarryoverContract({ ...contract, adaptationFocus: null }, "adaptation", "analysis-1"), /参考创作方案/);
  assert.throws(() => requireAdoptedCreativeCarryoverContract(contract, "", ""), /不一致/);
  assert.equal(requireAdoptedCreativeCarryoverContract(null, "", ""), null);
});
