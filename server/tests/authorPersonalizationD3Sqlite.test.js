require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const {
  proposeAuthorPreferencesFromEdits,
  confirmAuthorPreference,
  addAuthorPreferenceException,
  revokeAuthorPreference,
  resolveEffectiveAuthorPreferences,
  exportAuthorPreferences,
} = require("../dist/services/novel/personalization/index.js");
const { NovelDecisionService } = require("../dist/services/novel/NovelDecisionService.js");
const { novelContextReader } = require("../dist/services/novel/context/index.js");

async function cleanupNovel(novelId) {
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("D3 Author Personalization: 1 special edit or passive retention never auto-creates rules; repeated active edits extract confirmable candidates", async () => {
  const novelId = "d3-extract-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "偏好提取测试书" } });

  let modelCallCount = 0;
  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
    modelCallCount += 1;
    return {
      data: {
        candidates: [
          {
            dimension: "emotion",
            title: "用具体动作替代内心直白解释",
            ruleStatement: "表达人物悲伤或复杂情绪时优先使用具体日常动作，减少直接解释内心活动。",
            recommendedScope: "book",
            supportingExamples: [
              { beforeText: "他深吸一口气，眼神中闪过一丝复杂的情绪。", afterText: "他把烟掐了。", chapterOrder: 2 },
              { beforeText: "她的心中涌起一股难以言喻的悲伤。", afterText: "她洗了三遍那个已经干净的碗。", chapterOrder: 5 },
            ],
            possibleExceptionHint: "重大情绪爆发或独白场景可保留适量心理描写",
          },
        ],
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  try {
    // 1. Single active edit + 3 passive retentions + 1 model auto-repair -> MUST NOT trigger extraction (0 model calls!)
    const insufficient = await proposeAuthorPreferencesFromEdits({
      novelId,
      observations: [
        { observationId: "o1", novelId, chapterOrder: 1, signalSource: "active_edit", beforeText: "A", afterText: "B" },
        { observationId: "o2", novelId, chapterOrder: 2, signalSource: "passive_retention", beforeText: "C", afterText: "C" },
        { observationId: "o3", novelId, chapterOrder: 3, signalSource: "passive_retention", beforeText: "D", afterText: "D" },
        { observationId: "o4", novelId, chapterOrder: 4, signalSource: "passive_retention", beforeText: "E", afterText: "E" },
        { observationId: "o5", novelId, chapterOrder: 5, signalSource: "model_auto_repair", beforeText: "F", afterText: "G" },
      ],
    });
    assert.equal(insufficient.eligibleActiveCount, 1);
    assert.equal(insufficient.ignoredPassiveCount, 4);
    assert.equal(insufficient.candidates.length, 0);
    assert.equal(modelCallCount, 0, "1 edit + passive retentions must never invoke extraction or create rules");

    // 2. Two active edits -> extracts confirmable candidate (still NOT persisted until explicit confirmation!)
    const proposed = await proposeAuthorPreferencesFromEdits({
      novelId,
      observations: [
        {
          observationId: "a1",
          novelId,
          chapterOrder: 2,
          signalSource: "active_edit",
          beforeText: "他深吸一口气，眼神中闪过一丝复杂的情绪。",
          afterText: "他把烟掐了。",
        },
        {
          observationId: "a2",
          novelId,
          chapterOrder: 5,
          signalSource: "active_edit",
          beforeText: "她的心中涌起一股难以言喻的悲伤。",
          afterText: "她洗了三遍那个已经干净的碗。",
        },
      ],
    });
    assert.equal(modelCallCount, 1);
    assert.equal(proposed.candidates.length, 1);
    assert.equal(proposed.candidates[0].dimension, "emotion");
    assert.equal(await prisma.creativeDecision.count({ where: { novelId } }), 0, "proposal must not persist before author confirmation");
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("D3 Scoped Resolution, Local Exception, Instant Revoke & Cross-Book Private Prose Isolation", async () => {
  const novelA = "d3-book-a";
  const novelB = "d3-book-b";
  await cleanupNovel(novelA);
  await cleanupNovel(novelB);

  await prisma.novel.createMany({
    data: [
      { id: novelA, title: "甲书" },
      { id: novelB, title: "乙书" },
    ],
  });
  const ch1A = await prisma.chapter.create({
    data: { id: `${novelA}-c1`, novelId: novelA, order: 1, title: "第1章", content: "甲书第1章原文不动。" },
  });

  try {
    // Confirm book-level plot rule + author_long_term dialogue rule on Book A
    const plotRule = await confirmAuthorPreference({
      novelId: novelA,
      dimension: "plot",
      title: "讨厌强行误会，偏爱因果反转",
      ruleStatement: "避免强行误会制造冲突，优先使用有前期铺垫的因果反转。",
      scope: "book",
      examples: [{ beforeText: "误会原句", afterText: "甲书私密改写正文", chapterOrder: 3 }],
    });

    const longTermRule = await confirmAuthorPreference({
      novelId: novelA,
      dimension: "dialogue",
      title: "对话多用潜台词",
      ruleStatement: "角色对话偏向潜台词与克制留白，避免解释性对白。",
      scope: "author_long_term",
      crossBookAllowed: true,
      examples: [{ beforeText: "解释对白", afterText: "甲书绝密私稿对白片段", chapterOrder: 4 }],
    });

    // Add local exception on plotRule for a specific scene ("deliberate_misunderstanding_scene")
    await addAuthorPreferenceException(plotRule.id, {
      sceneTag: "deliberate_misunderstanding_scene",
      note: "本场戏作者刻意安排误解推动后续愧疚线",
    });

    // In normal scene on Book A: both rules apply
    const normalSceneA = await resolveEffectiveAuthorPreferences({
      novelId: novelA,
      chapterOrder: 10,
      sceneTag: "rainy_dinner",
    });
    assert.equal(normalSceneA.effectiveRules.length, 2);

    // In exception scene on Book A: plotRule is suppressed cleanly while dialogue rule stays
    const exceptionSceneA = await resolveEffectiveAuthorPreferences({
      novelId: novelA,
      chapterOrder: 10,
      sceneTag: "deliberate_misunderstanding_scene",
    });
    assert.deepEqual(exceptionSceneA.suppressedByExceptionRuleIds, [plotRule.id]);
    assert.equal(exceptionSceneA.effectiveRules.length, 1);
    assert.equal(exceptionSceneA.effectiveRules[0].id, longTermRule.id);

    // Cross-book default OFF on Book B -> ZERO rules from Book A leak!
    const bookBDefault = await resolveEffectiveAuthorPreferences({
      novelId: novelB,
      chapterOrder: 1,
    });
    assert.equal(bookBDefault.effectiveRules.length, 0, "cross-book preferences must default OFF");

    // Cross-book opt-in ON on Book B -> ONLY authorized author_long_term applies, and private examples from Book A are stripped!
    const bookBOptIn = await resolveEffectiveAuthorPreferences({
      novelId: novelB,
      chapterOrder: 1,
      crossBookOptIn: true,
    });
    assert.equal(bookBOptIn.effectiveRules.length, 1);
    assert.equal(bookBOptIn.effectiveRules[0].id, longTermRule.id);
    assert.deepEqual(bookBOptIn.effectiveRules[0].examples, [], "private manuscript excerpts from Book A must never leak into Book B");
    assert.ok(!JSON.stringify(bookBOptIn).includes("甲书绝密私稿"));

    // Export sanitized portable preferences
    const exported = await exportAuthorPreferences({ novelId: novelA, stripManuscriptExcerpts: true });
    assert.equal(exported.length, 2);
    assert.ok(exported.every((r) => r.examples.length === 0));

    // Cross-novel revoke with wrong novelId must be denied
    const crossRevoked = await revokeAuthorPreference(plotRule.id, { novelId: novelB });
    assert.equal(crossRevoked, false, "revoking with mismatched novelId must fail");

    // Revoke plotRule -> zero residual in next chapter, old prose untouched!
    const revoked = await revokeAuthorPreference(plotRule.id, { novelId: novelA });
    assert.equal(revoked, true);
    const afterRevoke = await resolveEffectiveAuthorPreferences({ novelId: novelA, chapterOrder: 11 });
    assert.ok(!afterRevoke.effectiveRules.some((r) => r.id === plotRule.id));
    const ch1After = await prisma.chapter.findUnique({ where: { id: ch1A.id } });
    assert.equal(ch1After.content, "甲书第1章原文不动。");

    // Mainline CreativeDecision list & F2 authorPreferencesReader must NOT leak raw D3 JSON or revoked rules
    const decisionService = new NovelDecisionService();
    const rawDecisions = await decisionService.list(novelA);
    assert.equal(rawDecisions.filter((d) => d.category === "author_preference_rule").length, 0);
    const f2Prefs = await novelContextReader.readAuthorPreferences({ novelId: novelA, chapterOrder: 11 });
    assert.equal(f2Prefs.data.confirmedDecisions.filter((d) => d.category === "author_preference_rule").length, 0);
  } finally {
    await cleanupNovel(novelA);
    await cleanupNovel(novelB);
  }
});
