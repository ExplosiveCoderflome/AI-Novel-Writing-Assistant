require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const {
  novelContextReader,
  buildUnifiedAvoidanceDirective,
} = require("../dist/services/novel/context/index.js");
const { TitleGenerationService } = require("../dist/services/title/TitleGenerationService.js");
const {
  loadBookEditSnapshot,
  renderBookEditSnapshotText,
} = require("../dist/app/director/bookEditAgent/snapshot.js");
const { createWorldDraftGenerateStream } = require("../dist/services/world/worldDraftGeneration.js");

async function cleanupNovel(novelId) {
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.styleBinding.deleteMany({ where: { targetType: "novel", targetId: novelId } });
  await prisma.directorNextQualityDebt.deleteMany({ where: { novelId } });
  await prisma.timelineHook.deleteMany({ where: { novelId } });
  await prisma.payoffLedgerItem.deleteMany({ where: { novelId } });
  await prisma.openConflict.deleteMany({ where: { novelId } });
  await prisma.storyTimelineEvent.deleteMany({ where: { novelId } });
  await prisma.characterResourceLedgerItem.deleteMany({ where: { novelId } });
  await prisma.chapterSummary.deleteMany({ where: { novelId } });
  await prisma.consistencyFact.deleteMany({ where: { novelId } });
  await prisma.novelFactEntry.deleteMany({ where: { novelId } });
  await prisma.characterMindSnapshot.deleteMany({ where: { novelId } });
  await prisma.characterTimeline.deleteMany({ where: { novelId } });
  await prisma.characterRelation.deleteMany({ where: { novelId } });
  await prisma.character.deleteMany({ where: { novelId } });
  await prisma.volumePlan.deleteMany({ where: { novelId } });
  await prisma.storyMacroPlan.deleteMany({ where: { novelId } });
  await prisma.bookContract.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("F2 CreativeIntent & WorldFacts: book goal update propagates, volume-1 scope does not lock volume-8, and supernatural ban reaches TitleGenerationService", async () => {
  const novelId = "f2-intent-novel";
  await cleanupNovel(novelId);

  const world = await prisma.world.create({
    data: {
      name: "老街现实世界",
      worldType: "现实生活",
      axioms: "严禁出现超自然力量或灵异设定；所有谜底必须回归人与人的现实因果。",
    },
  });

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "梅雨信箱",
      description: "老城区温情生活流悬疑",
      writingLanguage: "zh-CN",
      styleTone: "温情克制，允许平静晚餐留白",
      bookSellingPoint: "日常细节里的十年旧案",
      first30ChapterPromise: "前30章逐步拼出旧信来历",
      worldId: world.id,
      bookGoalJson: JSON.stringify({
        coreConflict: "过去未说出口的误解",
        endingDirection: "母女在老邮局门口和解",
        forbiddenDirections: ["严禁超自然力量", "禁止强行凶杀惊悚转向"],
      }),
    },
  });
  await prisma.bookContract.create({
    data: {
      novelId,
      readingPromise: "克制温情、不靠巧合破案",
      coreSellingPoint: "老街人情与慢热悬疑",
      protagonistFantasy: "在琐碎日常里修复过去",
      chapter3Payoff: "发现十年前寄出的未署名旧信",
      chapter10Payoff: "辨认出旧邮戳与老邮局关联",
      chapter30Payoff: "揭开第一层家庭误解",
      escalationLadder: "从旧信线索逐步深入老街关系网",
      relationshipMainline: "母女从疏离到彼此理解",
      absoluteRedLinesJson: JSON.stringify(["绝不强行降智制造误会"]),
    },
  });
  await prisma.volumePlan.createMany({
    data: [
      { novelId, sortOrder: 1, title: "第一卷·青石巷", summary: "活动范围仅限青石巷老邮局", mainPromise: "建立首卷地域日常" },
      { novelId, sortOrder: 8, title: "第八卷·远行归来", summary: "跨城追查并在老邮局回应终局", mainPromise: "回应全书母女和解终点" },
    ],
  });

  const vol1 = await novelContextReader.readCreativeIntent({ novelId, volumeOrder: 1 });
  const vol8 = await novelContextReader.readCreativeIntent({ novelId, volumeOrder: 8 });
  assert.equal(vol1.completeness, "complete");
  assert.equal(vol1.data.endingDirection, "母女在老邮局门口和解");
  assert.ok(vol1.data.volumeScopedRules.some((r) => r.includes("青石巷")));
  assert.ok(!vol8.data.volumeScopedRules.some((r) => r.includes("青石巷")), "volume 1 regional rule must NOT lock volume 8");
  assert.ok(vol8.data.volumeScopedRules.some((r) => r.includes("回应全书母女和解终点")));
  assert.equal(vol1.data.allowQuietScenes, true);
  assert.ok(vol1.data.tieredConstraints.some((c) => c.tier === "hard" && c.text.includes("严禁超自然力量")));

  // Update book goal and confirm version + next read immediately reflect new ending
  await prisma.novel.update({
    where: { id: novelId },
    data: {
      bookGoalJson: JSON.stringify({
        endingDirection: "林青独自翻开旧账本完成释怀",
        forbiddenDirections: ["严禁超自然力量", "禁止强行凶杀惊悚转向"],
      }),
    },
  });
  const updated = await novelContextReader.readCreativeIntent({ novelId });
  assert.notEqual(updated.version, vol1.version);
  assert.equal(updated.data.endingDirection, "林青独自翻开旧账本完成释怀");

  const worldFacts = await novelContextReader.readWorldFacts({ novelId });
  assert.equal(worldFacts.data.hasSupernaturalProhibition, true);
  const unifiedAvoid = buildUnifiedAvoidanceDirective(updated.data, worldFacts.data);
  assert.ok(unifiedAvoid.includes("严禁超自然力量"));
  assert.ok(unifiedAvoid.includes("禁止强行凶杀惊悚转向"));

  // Verify TitleGenerationService actually receives unified forbidden constraints via novelContextReader
  const capturedTitleInputs = [];
  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
    capturedTitleInputs.push(messages.map((m) => String(m.content)).join("\n"));
    return {
      data: {
        requirementConflicts: [],
        titles: [
          { title: "青石巷：迟到十年的回信", style: "温情日常", clickRate: 82, reason: "温情克制" },
          { title: "当梅雨落在旧门牌上", style: "生活悬疑", clickRate: 84, reason: "悬念自然" },
          { title: "我在老邮局修补旧信箱", style: "情感治愈", clickRate: 81, reason: "契合主题" },
          { title: "巷口灯火与邮差记事", style: "群像生活", clickRate: 80, reason: "还原老街" },
        ],
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });
  const origDeepseekKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "offline-stub-key-no-network";
  try {
    const titleSvc = new TitleGenerationService();
    const res = await titleSvc.generateNovelTitles(novelId, { count: 4, provider: "deepseek", model: "deepseek-chat" });
    assert.equal(res.titles.length, 4);
    assert.ok(capturedTitleInputs[0].includes("严禁超自然力量"), "title prompt must receive unified supernatural ban");
    assert.ok(capturedTitleInputs[0].includes("禁止强行凶杀惊悚转向"), "title prompt must receive murder-thriller ban");
    assert.ok(capturedTitleInputs[0].includes("绝不强行降智制造误会"), "title prompt must receive BookContract red line");
  } finally {
    if (origDeepseekKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = origDeepseekKey;
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
    await prisma.world.delete({ where: { id: world.id } }).catch(() => {});
  }
});

test("F2 StoryFacts, CharacterKnowledge, NarrativeState & AuthorPreferences: cutoff isolation, secret boundary, and cross-book isolation", async () => {
  const novelA = "f2-book-a";
  const novelB = "f2-book-b";
  await cleanupNovel(novelA);
  await cleanupNovel(novelB);

  await prisma.novel.createMany({
    data: [
      { id: novelA, title: "甲书", writingLanguage: "zh-CN" },
      { id: novelB, title: "乙书", writingLanguage: "zh-CN" },
    ],
  });

  const c2 = await prisma.chapter.create({
    data: { id: `${novelA}-c2`, novelId: novelA, order: 2, title: "第2章", content: "林青已将铜钥匙归还给失主。" },
  });
  const c20 = await prisma.chapter.create({
    data: { id: `${novelA}-c20`, novelId: novelA, order: 20, title: "第20章", content: "" }, // unplanned/unwritten future chapter
  });

  await prisma.chapterSummary.createMany({
    data: [
      { novelId: novelA, chapterId: c2.id, summary: "已发生：铜钥匙归还失主" },
      { novelId: novelA, chapterId: c20.id, summary: "未来细纲：尚未写出的第20章摘要" },
    ],
  });
  await prisma.novelFactEntry.createMany({
    data: [
      { novelId: novelA, chapterOrder: 2, category: "completed", text: "失主已找回并收到归还的铜钥匙", source: "auto" },
      { novelId: novelA, chapterOrder: 20, category: "revealed", text: "第20章未来揭示的秘密", source: "auto" },
    ],
  });

  // StoryFacts at cutoff chapter 4: sees ch2 fact & confirmed summary, excludes unwritten ch20 summary & ch20 future fact
  const storyFacts = await novelContextReader.readStoryFacts({ novelId: novelA, asOfChapter: 4 });
  assert.ok(storyFacts.data.occurredFacts.some((f) => f.text.includes("归还")));
  assert.ok(!storyFacts.data.occurredFacts.some((f) => f.text.includes("第20章未来")));
  assert.equal(storyFacts.data.confirmedSummaries.length, 1);
  assert.equal(storyFacts.data.confirmedSummaries[0].chapterOrder, 2);

  // CharacterKnowledge: protagonist vs villain secret isolation & chapter cutoff
  const hero = await prisma.character.create({
    data: {
      id: `${novelA}-hero`,
      novelId: novelA,
      name: "林舟",
      role: "主角",
      aliasesJson: JSON.stringify(["小舟"]),
      prohibitionsJson: JSON.stringify(["第20章前不得知晓父亲存活"]),
    },
  });
  const villain = await prisma.character.create({
    data: {
      id: `${novelA}-villain`,
      novelId: novelA,
      name: "陈先生",
      role: "反派",
      currentState: "暗中知道父亲假死秘密",
    },
  });
  await prisma.characterTimeline.createMany({
    data: [
      { novelId: novelA, characterId: hero.id, chapterId: c2.id, chapterOrder: 2, title: "收到旧信", content: "林舟仍以为父亲已故" },
      { novelId: novelA, characterId: hero.id, chapterId: c20.id, chapterOrder: 20, title: "得知真相", content: "林舟发现父亲存活" },
      { novelId: novelA, characterId: villain.id, chapterId: c2.id, chapterOrder: 2, title: "反派秘密", content: "反派独知的幕后密谋" },
    ],
  });

  const heroAt10 = await novelContextReader.readCharacterKnowledge({
    novelId: novelA,
    characterId: hero.id,
    asOfChapter: 10,
  });
  assert.equal(heroAt10.data.isolatedOtherSecrets, true);
  assert.equal(heroAt10.data.characters.length, 1);
  assert.equal(heroAt10.data.characters[0].knownEvents.length, 1);
  assert.ok(heroAt10.data.characters[0].knownEvents[0].summary.includes("以为父亲已故"));
  assert.ok(!JSON.stringify(heroAt10.data).includes("反派独知的幕后密谋"));
  assert.ok(!JSON.stringify(heroAt10.data).includes("发现父亲存活"));

  // NarrativeState: separates planned / surfaced / paid_off
  await prisma.payoffLedgerItem.createMany({
    data: [
      { novelId: novelA, ledgerKey: "p1", title: "已回收钥匙", summary: "done", scopeType: "book", currentStatus: "paid_off", setupChapterId: c2.id, payoffChapterId: c2.id },
      { novelId: novelA, ledgerKey: "p2", title: "待回收信件", summary: "open", scopeType: "book", currentStatus: "pending_payoff", setupChapterId: c2.id },
    ],
  });
  const narrative = await novelContextReader.readNarrativeState({ novelId: novelA, asOfChapter: 4 });
  assert.equal(narrative.data.payoffs.paidOff.length, 1);
  assert.equal(narrative.data.payoffs.surfaced.length, 1);

  // AuthorPreferences: strictly book-scoped (book B decision never leaks to book A; chapter_temporary does not promote to book)
  await prisma.creativeDecision.createMany({
    data: [
      { novelId: novelA, category: "style", content: "多用动作表达情绪", importance: "high" },
      { novelId: novelA, category: "chapter_temporary", chapterId: c2.id, expiresAt: 2, content: "仅第2章采用雨夜旁白", importance: "normal" },
      { novelId: novelB, category: "style", content: "乙书专属玄幻文风", importance: "high" },
    ],
  });
  const prefsA = await novelContextReader.readAuthorPreferences({ novelId: novelA, chapterOrder: 4 });
  assert.equal(prefsA.data.bookScopedOnly, true);
  assert.ok(prefsA.data.confirmedDecisions.some((d) => d.content.includes("多用动作表达情绪")));
  assert.ok(!prefsA.data.confirmedDecisions.some((d) => d.content.includes("仅第2章采用雨夜旁白")), "chapter temporary must not leak into ch4");
  assert.ok(!prefsA.data.confirmedDecisions.some((d) => d.content.includes("乙书专属玄幻文风")), "cross-book pref must not leak");

  // Legacy book with zero preference rows still returns clean empty data without error
  const emptyPrefs = await novelContextReader.readAuthorPreferences({ novelId: "legacy-nonexistent-book" });
  assert.deepEqual(emptyPrefs.data.confirmedDecisions, []);
  assert.ok(emptyPrefs.missingReasons.length > 0);

  await cleanupNovel(novelA);
  await cleanupNovel(novelB);
});

test("F2 consumers: BookEditSnapshot and WorldDraftGeneration both receive unified hard forbidden rules", async () => {
  const novelId = "f2-consumers-novel";
  await cleanupNovel(novelId);

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "雨巷档案",
      description: "现实主义慢热生活悬疑",
      writingLanguage: "zh-CN",
      styleTone: "温情克制，现实主义",
      bookGoalJson: JSON.stringify({
        forbiddenDirections: ["严禁超自然力量", "不得出现血脉觉醒或灵场设定"],
      }),
    },
  });

  // 1. BookEditSnapshot surfaces unifiedHardForbiddenRules even when BookContract is absent
  const snapshot = await loadBookEditSnapshot(novelId);
  assert.ok(Array.isArray(snapshot.unifiedHardForbiddenRules));
  assert.ok(snapshot.unifiedHardForbiddenRules.some((r) => r.includes("严禁超自然力量")));
  const rendered = renderBookEditSnapshotText(snapshot);
  assert.ok(rendered.includes("严禁超自然力量"), "BookEditSnapshot text must surface unified hard forbidden rules");
  assert.ok(rendered.includes("不得出现血脉觉醒或灵场设定"));

  // 2. WorldDraftGeneration injects unified hard forbidden rules when bound to novelId
  const capturedMessages = [];
  promptRunner.setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async (messages) => {
      capturedMessages.push(messages.map((m) => String(m.content)).join("\n"));
      const jsonPayload = JSON.stringify({
        description: "一座紧邻码头的现实主义旧城，不存在任何超自然元素。",
        background: "老城区邮局与旧街坊的十年往事",
        geography: "潮湿的青石巷与老码头",
        cultures: "守望相助的市井人情",
        magicSystem: "无（纯现实设定）",
        politics: "基层街道与老旧片区改造",
        races: "普通市民",
        religions: "传统民俗",
        technology: "当代日常科技",
        conflicts: "拆迁记忆与旧日误解",
        history: "近三十年的旧城变迁",
        economy: "小商铺与老字号手艺",
        factions: "街坊委员会与老邮局退休职工",
        axioms: "一切谜题均须符合现实逻辑",
        overviewSummary: "现实主义老城群像舞台",
      });
      return (async function* () {
        yield { content: jsonPayload };
      })();
    },
  }));

  try {
    const streamHandle = await createWorldDraftGenerateStream(
      {
        novelId,
        name: "青石巷现实舞台",
        description: "雨季老城区的日常舞台",
        worldType: "现实都市",
        complexity: "standard",
        dimensions: {
          geography: true,
          culture: true,
          magicSystem: false,
          technology: true,
          history: true,
        },
        provider: "deepseek",
        model: "deepseek-chat",
      },
      {
        createSnapshot: async () => {},
        queueRagUpsert: () => {},
      },
    );
    for await (const _chunk of streamHandle.stream) {
      // consume stream
    }
    assert.equal(capturedMessages.length, 1);
    assert.ok(capturedMessages[0].includes("严禁超自然力量"), "world draft generation must receive unified supernatural ban");
    assert.ok(capturedMessages[0].includes("不得出现血脉觉醒或灵场设定"));
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("F2 Production data compatibility: scoped BookContract red lines, structured BookGoal items, snake_case StoryMacroPlan, and V2 NovelWorld priority", async () => {
  const novelId = "f2-prod-schema-novel";
  await prisma.novelWorld.deleteMany({ where: { novelId } }).catch(() => {});
  await cleanupNovel(novelId);

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "生产结构兼容样书",
      writingLanguage: "zh-CN",
      narrativePov: "third_person",
      bookGoalJson: JSON.stringify({
        schemaVersion: 1,
        authorStatement: "普通人靠理性与证据查明旧案",
        items: [
          { key: "protagonist_end_state", value: "洗清父亲冤屈并留守老城", source: "author_locked" },
          { key: "final_conflict", value: "当庭揭露老旧档案篡改链条", source: "author_locked" },
          { key: "avoid", value: "严禁超自然力量；禁止天降神豪", source: "author_locked" },
        ],
        updatedAt: new Date().toISOString(),
      }),
    },
  });
  await prisma.bookContract.create({
    data: {
      novelId,
      readingPromise: "严谨推理与情感克制并行",
      coreSellingPoint: "无金手指的旧案追查",
      protagonistFantasy: "普通人凭细心与坚持翻案",
      chapter3Payoff: "发现第一份异常登记单",
      chapter10Payoff: "找到十年前老邮递员证词",
      chapter30Payoff: "拼出完整篡改证据链",
      escalationLadder: "单据 -> 人证 -> 档案室对质",
      relationshipMainline: "双线互信",
      absoluteRedLinesJson: JSON.stringify([
        { text: "严禁强行降智制造误会", scope: "whole_book" },
        { text: "前十章不得提前揭露真凶姓名", scope: "first_10_chapters" },
      ]),
    },
  });
  await prisma.storyMacroPlan.create({
    data: {
      novelId,
      storyInput: "老城旧邮局旧案",
      constraintEngineJson: JSON.stringify({
        constraints: ["所有物证必须有前期出场铺垫"],
        engine: "现实刑侦因果推进",
      }),
      decompositionJson: JSON.stringify({
        core_conflict: "真相与家族体面的对立",
        ending_flavor: "克制和解",
      }),
    },
  });
  await prisma.novelWorld.create({
    data: {
      novelId,
      title: "青石老城现实世界",
      coverSummary: "90 年代南方老城",
      structuredDataJson: JSON.stringify({
        profile: {
          summary: "贴近日常的 90 年代南方小城",
          identity: "现实都市悬疑",
          tone: "克制写实",
          themes: ["记忆", "真相"],
          coreConflict: "旧档案与新拆迁",
        },
        rules: {
          summary: "严格遵循现实物理与刑侦程序",
          axioms: [{ id: "r1", name: "无超自然公理", summary: "不出现任何超自然现象", cost: "", boundary: "全书", enforcement: "严格" }],
          taboo: ["禁止引入异能或幽灵"],
          sharedConsequences: [],
        },
      }),
    },
  });

  try {
    const intent = await novelContextReader.readCreativeIntent({ novelId });
    assert.equal(intent.data.narrativePov, "third_person");
    assert.ok(intent.data.forbiddenRules.includes("严禁强行降智制造误会"), "must parse scoped red line objects without crashing");
    assert.ok(intent.data.forbiddenRules.includes("严禁超自然力量"), "must extract BookGoal avoid item");
    assert.ok(intent.data.forbiddenRules.includes("禁止天降神豪"));
    assert.ok(intent.data.forbiddenRules.includes("所有物证必须有前期出场铺垫"), "must extract constraintEngine.constraints");
    assert.equal(intent.data.coreConflict, "当庭揭露老旧档案篡改链条");
    assert.ok(intent.data.endingDirection?.includes("洗清父亲冤屈"));

    const world = await novelContextReader.readWorldFacts({ novelId });
    assert.equal(world.completeness, "complete");
    assert.equal(world.data.name, "青石老城现实世界");
    assert.ok(world.sources.some((s) => s.table === "NovelWorld"));
    assert.equal(world.data.hasSupernaturalProhibition, true);
    assert.ok(world.data.forbiddenDirections.includes("禁止引入异能或幽灵"));
    assert.ok(world.data.forbiddenDirections.includes("严禁超自然力量"));
  } finally {
    await prisma.novelWorld.deleteMany({ where: { novelId } }).catch(() => {});
    await cleanupNovel(novelId);
  }
});
