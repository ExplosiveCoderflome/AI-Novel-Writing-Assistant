const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildBookContractContext,
  buildVolumeWindowContext,
  buildNarrativeProgressHint,
  buildChapterWriteContext,
  buildChapterReviewContext,
  buildChapterRepairContext,
  buildChapterWriterContextBlocks,
  buildChapterReviewContextBlocks,
  buildChapterRepairContextBlocks,
} = require("../dist/prompting/prompts/novel/chapterLayeredContext.js");

test("the current chapter facts inherit protection from an older conflicting source in either input order", () => {
  const { createContextBlock } = require("../dist/prompting/core/contextBudget");
  const { selectContextBlocks } = require("../dist/prompting/core/contextSelection");
  const older = createContextBlock({
    id: "archived_facts", group: "character_hard_facts", priority: 100,
    conflictGroup: "current_facts", freshness: 1, allowSummary: false, content: "旧位置",
  });
  const current = createContextBlock({
    id: "saved_facts", group: "local_state", priority: 100,
    conflictGroup: "current_facts", freshness: 2, content: "当前信息\n" + "人物仍在城外。".repeat(80),
  });
  for (const blocks of [[older, current], [current, older]]) {
    const selected = selectContextBlocks(blocks, { maxTokensBudget: 12, requiredGroups: ["character_hard_facts"] });
    assert.deepEqual(selected.selectedBlocks.map(block => [block.id, block.content]), [["saved_facts", current.content]]);
    assert.deepEqual(selected.droppedBlockIds, ["archived_facts"]);
    assert.deepEqual(selected.summarizedBlockIds, []);
  }
});

test("chapter context drops disposable groups first when optional blocks have equal priority", () => {
  const { createContextBlock } = require("../dist/prompting/core/contextBudget");
  const { selectContextBlocks } = require("../dist/prompting/core/contextSelection");
  const blocks = ["rag_context", "opening_constraints", "saved_reference"].map(group =>
    createContextBlock({ id: group, group, priority: 80, content: "参考线索", allowSummary: false }));
  const result = selectContextBlocks(blocks, {
    maxTokensBudget: 6,
    dropOrder: ["rag_context", "opening_constraints"],
  });
  assert.deepEqual(result.selectedBlocks.map(block => block.id), ["saved_reference", "opening_constraints"]);
  assert.deepEqual(result.droppedBlockIds, ["rag_context"]);
});

test('review and repair retain the last saved chapter facts even when the optional budget is exhausted', () => {
  const pkg = createContextPackage();
  const write = buildChapterWriteContext({bookContract:pkg.bookContract,contextPackage:pkg});
  write.recentChapterSummaries = ['最近正文：纸条从钟内取出，无信封与邮戳。','更早摘要'];
  const {selectContextBlocks} = require('../dist/prompting/core/contextSelection');
  for (const blocks of [buildChapterReviewContextBlocks(buildChapterReviewContext(write,pkg)),
    buildChapterRepairContextBlocks(buildChapterRepairContext({writeContext:write,contextPackage:pkg,issues:[]}))]) {
    const source = blocks.find(b=>b.group==='recent_chapters');
    assert.equal(source.required,true); assert.equal(source.allowSummary,false);
    assert.ok(source.content.includes('纸条从钟内取出')); assert.ok(!source.content.includes('更早摘要'));
    assert.equal(selectContextBlocks(blocks,{maxTokensBudget:1}).selectedBlocks.find(b=>b.id===source.id).content,source.content);
  }
  write.previousChapterContent='他拆开钟壳，展开夹层里的信纸。\n此前没有信封这一载体。';
  write.recentChapterSummaries=[];
  const full=buildChapterReviewContextBlocks(buildChapterReviewContext(write,pkg)).find(b=>b.group==='recent_chapters');
  assert.ok(full.content.includes(write.previousChapterContent),'facts absent from a summary retain their full source');
  assert.equal(full.required,true); assert.equal(full.allowSummary,false);
  const writerSource = buildChapterWriterContextBlocks(write).find(b=>b.group==='recent_chapters');
  assert.ok(writerSource.content.includes(write.previousChapterContent), 'writer and reviewer must receive the same saved physical facts');
  assert.equal(writerSource.required,true); assert.equal(writerSource.allowSummary,false);
});

test("historical facts cannot grow mandatory context or displace the current task", () => {
  const { selectContextBlocks } = require("../dist/prompting/core/contextSelection");
  const pkg = createContextPackage();
  const write = buildChapterWriteContext({ bookContract: pkg.bookContract, contextPackage: pkg });
  const recent = Array.from({ length: 20 }, (_, i) => `近期事实${i}：钥匙已成交，不得再当新目标。`);
  const before = structuredClone(write);
  const requiredContents = [];
  for (const oldCount of [0, 2000]) {
    write.completedMilestones = [
      ...Array.from({ length: oldCount }, (_, i) => `旧事实${i}：交易已完成，不得重复追求。`), ...recent,
    ];
    const originalFacts = [...write.completedMilestones];
    const review = buildChapterReviewContext(write, pkg);
    const repair = buildChapterRepairContext({ writeContext: write, contextPackage: pkg, issues: [] });
    const stages = [buildChapterWriterContextBlocks(write), buildChapterReviewContextBlocks(review), buildChapterRepairContextBlocks(repair)];
    requiredContents.push(stages.map(blocks => blocks.filter(b => b.required).map(b => b.content)));
    for (const blocks of stages) {
      const selected = selectContextBlocks(blocks, { maxTokensBudget: 100 });
      const mission = selected.selectedBlocks.find(b => b.group === "chapter_mission");
      assert.ok(mission.content.includes(write.chapterMission.taskSheet), "the complete task sheet survives an exhausted context budget");
      assert.ok(mission.content.includes(write.chapterMission.hookTarget));
      assert.ok(!mission.content.includes("旧事实"), "history cannot hide inside mandatory mission input");
      const history = blocks.find(b => b.group === "completed_milestones");
      assert.ok(history && !history.required, "historical reference has its own optional budget");
      assert.ok(history.content.includes("近期事实19"));
      assert.ok(history.content.length < 2200, "history stays bounded as the book grows");
      const guards = blocks.filter(b => ["character_hard_facts", "obligation_contract", "reader_experience"].includes(b.group));
      for (const guard of guards) assert.equal(selected.selectedBlocks.find(b => b.id === guard.id).content, guard.content);
    }
    assert.deepEqual(write.completedMilestones, originalFacts, "the saved fact inventory is not truncated");
  }
  assert.deepEqual(requiredContents[0], requiredContents[1]);
  assert.deepEqual(write.chapterMission, before.chapterMission);
});

test("review budgets background payoff reminders without dropping explicit payoff obligations", () => {
  const pkg = createContextPackage();
  const write = buildChapterWriteContext({ bookContract: pkg.bookContract, contextPackage: pkg });
  const review = buildChapterReviewContext(write, pkg);
  const { selectContextBlocks } = require("../dist/prompting/core/contextSelection");
  const blocks = buildChapterReviewContextBlocks(review);
  const selected = selectContextBlocks(blocks, { maxTokensBudget: 100 });
  assert.ok(!selected.selectedBlocks.some(b => b.group === "payoff_ledger"));
  for (const group of ["payoff_directives", "obligation_contract", "chapter_boundary"]) {
    assert.equal(selected.selectedBlocks.find(b => b.group === group).content, blocks.find(b => b.group === group).content);
  }
});

test("identical payoff reminders share one body while distinct versions keep their facts", () => {
  const pkg = createContextPackage();
  const write = buildChapterWriteContext({ bookContract: pkg.bookContract, contextPackage: pkg });
  const item = { ...write.ledgerPendingItems[0], title: "唯一线索", summary: "独有的账本事实" };
  write.ledgerPendingItems = [item]; write.ledgerUrgentItems = [item]; write.ledgerOverdueItems = [item];
  const ledger = buildChapterReviewContextBlocks(buildChapterReviewContext(write, pkg)).find(b => b.group === "payoff_ledger");
  assert.equal(ledger.content.split("独有的账本事实").length - 1, 1);
  for (const label of ["Urgent payoffs", "Overdue payoffs", "Active pending payoffs"]) assert.ok(ledger.content.includes(label));
  write.ledgerOverdueItems = [{ ...item, summary: "另一版本的事实" }];
  const distinct = buildChapterReviewContextBlocks(buildChapterReviewContext(write, pkg)).find(b => b.group === "payoff_ledger");
  assert.ok(distinct.content.includes("独有的账本事实")); assert.ok(distinct.content.includes("另一版本的事实"));
});

test("writer, acceptance and repair inherit book perspective without modifying the reference asset", () => {
  const pkg = createContextPackage();
  pkg.styleContext = createStyleContext();
  pkg.bookContract.narrativePov = "third_person";
  const contract = pkg.styleContext.compiledBlocks.contract;
  contract.narrative.text = "全程采用第一人称限知视角。";
  const original = JSON.stringify(contract);
  const write = buildChapterWriteContext({ bookContract: pkg.bookContract, contextPackage: pkg });
  const review = buildChapterReviewContext(write, pkg);
  const repair = buildChapterRepairContext({ writeContext: write, contextPackage: pkg, issues: [] });
  for (const blocks of [buildChapterWriterContextBlocks(write), buildChapterReviewContextBlocks(review), buildChapterRepairContextBlocks(repair)]) {
    const style = blocks.find(block => block.group === "style_contract");
    assert.match(style.content, /叙事视角采用第三人称/);
    assert.match(style.content, /本书设置.*优先于参考写法/);
    assert.match(style.content, /第三人称限知不能称为第一人称/);
  }
  assert.equal(JSON.stringify(contract), original);
});

test("acceptance keeps the complete effective style contract when required facts exhaust the budget", () => {
  const pkg = createContextPackage();
  pkg.styleContext = createStyleContext();
  const write = buildChapterWriteContext({ bookContract: pkg.bookContract, contextPackage: pkg });
  const blocks = buildChapterReviewContextBlocks(buildChapterReviewContext(write, pkg));
  const { createContextBlock } = require("../dist/prompting/core/contextBudget.js");
  blocks.unshift(createContextBlock({ id: "oversized_facts", group: "character_hard_facts", priority: 200,
    required: true, allowSummary: false, content: "必须保留的事实。".repeat(900) }));
  const { preparePromptExecution } = require("../dist/prompting/core/promptRunner.js");
  const { chapterAcceptanceAssessmentPrompt } = require("../dist/prompting/prompts/novel/chapterAcceptance.prompts.js");
  const prepared = preparePromptExecution({ asset: chapterAcceptanceAssessmentPrompt,
    promptInput: { novelTitle: "测试", chapterOrder: 5, chapterTitle: "测试", content: "正文", styleReviewEnabled: true },
    contextBlocks: blocks });
  const original = blocks.find(block => block.group === "style_contract");
  const selected = prepared.context.blocks.find(block => block.group === "style_contract");
  assert.ok(selected, "budget cannot discard the selected writing rules");
  assert.equal(selected.content, original.content, "budget cannot truncate the rule contract");
  assert.equal(prepared.invocation.summarizedContextBlockIds.includes("style_contract"), false);
});

test("chapter layered context keeps full book promise and volume reader rewards", () => {
  const book = buildBookContractContext({
    title: "反压测试",
    sellingPoint: "高压开局",
    readingPromise: "每轮受压都换来更强反击。",
    protagonistFantasy: "从被围猎者成为规则制定者。",
    coreSellingPoint: "用敌方规则反杀敌方。",
    chapter3Payoff: "完成第一次反制。",
    chapter10Payoff: "夺下第一个稳定据点。",
    chapter30Payoff: "击穿第一层幕后势力。",
    escalationLadder: "个人反制 -> 团队破局 -> 势力对抗",
    relationshipMainline: "主角与女二从互相利用走向互信。",
    activeMilestonePayoffs: ["第 10 章：夺下第一个稳定据点。"],
  });
  const volume = buildVolumeWindowContext({
    currentVolume: {
      id: "volume-1",
      sortOrder: 1,
      title: "第一卷",
      mainPromise: "完成第一次反压",
      readerRewardLadder: "小反制 -> 稳定收益 -> 卷末翻盘",
      coreReward: "让主角从被动求生转为掌握反击入口。",
    },
  });

  assert.equal(book.readingPromise, "每轮受压都换来更强反击。");
  assert.equal(book.activeMilestonePayoffs[0], "第 10 章：夺下第一个稳定据点。");
  assert.equal(volume.readerRewardLadder, "小反制 -> 稳定收益 -> 卷末翻盘");
  assert.equal(volume.coreReward, "让主角从被动求生转为掌握反击入口。");
});

function createContextPackage() {
  const now = new Date().toISOString();
  return {
    chapter: {
      id: "chapter-5",
      title: "第5章 反压落点",
      order: 5,
      content: null,
      expectation: "完成第一次明确反压",
      targetWordCount: 3000,
      revealLevel: 2,
      mustAvoid: "不要提前揭露幕后黑手",
      hook: "下一章才展开幕后黑手反击",
      taskSheet: "任务单：本章必须承接第四章尾段的维修通道钥匙，并把女二情报转成第一次反压。",
      sceneCards: JSON.stringify({
        targetWordCount: 3000,
        lengthBudget: {
          targetWordCount: 3000,
          softMinWordCount: 2550,
          softMaxWordCount: 3450,
          hardMaxWordCount: 3750,
        },
        readerExperience: {
          readerQuestion: "主角能否把维修通道钥匙转成第一次反压？",
          promisedReward: "主角利用情报和钥匙拿到第一次可见主动权。",
          rewardLevel: "partial",
          protagonistWant: "抢回主动权并迫使敌方应对。",
          primaryResistance: "敌方封锁维修通道，女二又无法直接现身。",
          keyTurn: "主角把女二情报与维修记录交叉验证，反向锁定敌方漏洞。",
          emotionalShift: "从持续受压转为看见并抓住反击机会。",
          informationReveal: "维修通道封锁并非完整无缺。",
          netChange: "主角获得实际反压支点，敌方被迫调整封锁。",
          inheritedHookResponsibilities: ["回应第四章尾段的维修通道钥匙和女二暗号"],
          endingHook: "幕后势力察觉漏洞暴露并启动反扑。",
        },
        scenes: [
          {
            key: "scene_1",
            title: "接住情报",
            purpose: "让女二带来的情报成为反压支点。",
            mustAdvance: ["情报到手"],
            mustPreserve: ["压迫感"],
            entryState: "主角暂时被压制。",
            exitState: "主角确认反压入口。",
            forbiddenExpansion: ["不要提前揭露幕后黑手"],
            targetWordCount: 900,
          },
          {
            key: "scene_2",
            title: "第一次反压",
            purpose: "把情报转成可见收益。",
            mustAdvance: ["第一次反压兑现"],
            mustPreserve: ["资源差距还在"],
            entryState: "主角拿到情报准备落子。",
            exitState: "敌方被迫应对。",
            forbiddenExpansion: ["不要直接大决战"],
            targetWordCount: 1200,
          },
          {
            key: "scene_3",
            title: "尾段钩子",
            purpose: "抛出更大威胁，拉向下一章。",
            mustAdvance: ["新的威胁出现"],
            mustPreserve: ["本章反压收益有效"],
            entryState: "主角刚拿到阶段性主动权。",
            exitState: "读者知道下一章压力更高。",
            forbiddenExpansion: ["不要展开下章战斗"],
            targetWordCount: 900,
          },
        ],
      }),
      supportingContextText: "",
    },
    plan: {
      id: "plan-5",
      chapterId: "chapter-5",
      planRole: "pressure",
      phaseLabel: "反压前夜",
      title: "第5章计划",
      objective: "完成第一次明确反压",
      participants: ["主角"],
      reveals: ["女二手里还有半份情报"],
      riskNotes: ["不要抢跑幕后黑手"],
      mustAdvance: ["完成第一次明确反压"],
      mustPreserve: ["压迫感和资源差距"],
      sourceIssueIds: [],
      replannedFromPlanId: null,
      hookTarget: "把交换情报做成新的悬念",
      rawPlanJson: null,
      scenes: [],
      createdAt: now,
      updatedAt: now,
    },
    nextAction: "write_chapter",
    chapterStateGoal: {
      chapterId: "chapter-5",
      chapterOrder: 5,
      summary: "Push the counterattack into a visible gain.",
      targetConflicts: ["The first counterattack must land."],
      targetRelationships: ["Protagonist: tentative alliance"],
      targetPayoffs: ["First payoff after securing the key intel."],
      targetPayoffDirectives: [{
        title: "First payoff after securing the key intel.",
        ledgerKey: "first-payoff",
        operation: "pressure",
        reason: "只允许加压，不允许直接兑现。",
        forbiddenReveal: null,
      }],
      protectedSecrets: ["Hidden mastermind identity"],
    },
    protectedSecrets: ["Hidden mastermind identity"],
    pendingReviewProposalCount: 0,
    stateSnapshot: {
      id: "snapshot-4",
      novelId: "novel-1",
      sourceChapterId: "chapter-4",
      summary: "主角暂时被压制，女二失联但仍掌握关键线索。",
      rawStateJson: null,
      characterStates: [],
      relationStates: [],
      informationStates: [],
      foreshadowStates: [],
      createdAt: now,
      updatedAt: now,
    },
    openConflicts: [{
      id: "conflict-1",
      novelId: "novel-1",
      chapterId: "chapter-4",
      sourceSnapshotId: null,
      sourceIssueId: null,
      sourceType: "state",
      conflictType: "plot",
      conflictKey: "first-counterattack",
      title: "第一次反压仍未落地",
      summary: "主角还没有把反击落成实际收益，压迫感正在透支。",
      severity: "high",
      status: "open",
      evidence: ["上一章只拿到半份情报。"],
      affectedCharacterIds: ["char-2"],
      resolutionHint: "让女二带来的情报成为反压支点。",
      lastSeenChapterOrder: 4,
      createdAt: now,
      updatedAt: now,
    }],
    storyWorldSlice: null,
    characterRoster: [
      {
        id: "char-1",
        name: "主角",
        role: "主角",
        personality: "谨慎但不服输",
        identityLabel: "被压制的调查者",
        factionLabel: "主角方",
        powerLevel: "普通人",
        currentState: "被压制",
        currentGoal: "抢回主动权",
        attireStyle: "洗旧的深灰工装外套，袖口留有维修区油渍。",
        presenceImpression: "沉默克制，但进入现场后会让周围人自然等待他的判断。",
        prohibitions: ["不得突然拥有超自然能力"],
      },
      {
        id: "char-2",
        name: "女二",
        role: "盟友",
        personality: "冷静克制",
        identityLabel: "暗线持钥者",
        factionLabel: "主角方",
        stanceLabel: "隐线支援",
        currentState: "暂时失联",
        currentGoal: "把关键情报送到主角手里",
        prohibitions: ["未现身前不得直接交出暗账副本"],
      },
    ],
    characterHardFacts: [
      {
        characterId: "char-1",
        name: "主角",
        role: "主角",
        identityLabel: "被压制的调查者",
        factionLabel: "主角方",
        stanceLabel: null,
        powerLevel: "普通人",
        realm: null,
        currentLocation: "外城维修区",
        availability: "本章可行动",
        currentState: "被压制",
        currentGoal: "抢回主动权",
        prohibitions: ["不得突然拥有超自然能力"],
      },
      {
        characterId: "char-2",
        name: "女二",
        role: "盟友",
        identityLabel: "暗线持钥者",
        factionLabel: "主角方",
        stanceLabel: "隐线支援",
        powerLevel: null,
        realm: null,
        currentLocation: "未知",
        availability: "本章只能通过情报影响局势",
        currentState: "暂时失联",
        currentGoal: "把关键情报送到主角手里",
        prohibitions: ["未现身前不得直接交出暗账副本"],
      },
    ],
    creativeDecisions: [],
    openAuditIssues: [{
      id: "issue-1",
      reportId: "report-1",
      auditType: "plot",
      severity: "high",
      code: "plot_payoff_missing",
      description: "上一轮没有完成预期兑现。",
      evidence: "反压只停留在口头层面。",
      fixSuggestion: "必须给读者一个明确的反压结果。",
      status: "open",
      createdAt: now,
      updatedAt: now,
    }],
    previousChaptersSummary: [
      "上一章：主角踩进陷阱，但确认女二仍掌握关键情报。",
    ],
    previousChapterTail: "第四章尾段：主角攥紧维修通道钥匙，听见女二留下的暗号，决定立刻从外城维修区反打。",
    openingHint: "Recent openings: none.",
    continuation: {
      enabled: false,
      sourceType: null,
      sourceId: null,
      sourceTitle: "",
      systemRule: "",
      humanBlock: "",
      antiCopyCorpus: [],
    },
    styleContext: null,
    characterDynamics: {
      novelId: "novel-1",
      currentVolume: {
        id: "volume-1",
        title: "第一卷",
        sortOrder: 1,
        startChapterOrder: 1,
        endChapterOrder: 10,
        currentChapterOrder: 5,
      },
      summary: "当前卷需要完成第一次反压，女二缺席风险已经升高。",
      pendingCandidateCount: 1,
      characters: [
        {
          characterId: "char-1",
          name: "主角",
          role: "主角",
          castRole: "lead",
          currentState: "被压制",
          currentGoal: "抢回主动权",
          volumeRoleLabel: "破局者",
          volumeResponsibility: "完成第一次反压",
          isCoreInVolume: true,
          plannedChapterOrders: [5],
          appearanceCount: 4,
          lastAppearanceChapterOrder: 4,
          absenceSpan: 0,
          absenceRisk: "none",
          factionLabel: "主角方",
          stanceLabel: "主动反扑",
        },
        {
          characterId: "char-2",
          name: "女二",
          role: "盟友",
          castRole: "support",
          currentState: "暂时失联",
          currentGoal: "把关键情报送到主角手里",
          volumeRoleLabel: "暗线持钥者",
          volumeResponsibility: "补足情报链并触发反压机会",
          isCoreInVolume: true,
          plannedChapterOrders: [3, 5, 6],
          appearanceCount: 2,
          lastAppearanceChapterOrder: 2,
          absenceSpan: 3,
          absenceRisk: "high",
          factionLabel: "主角方",
          stanceLabel: "隐线支援",
        },
      ],
      relations: [{
        id: "rel-1",
        novelId: "novel-1",
        relationId: "pair-1",
        sourceCharacterId: "char-1",
        targetCharacterId: "char-2",
        sourceCharacterName: "主角",
        targetCharacterName: "女二",
        volumeId: "volume-1",
        volumeTitle: "第一卷",
        chapterId: null,
        chapterOrder: 5,
        stageLabel: "互试探合作",
        stageSummary: "双方都要靠交换信息来建立基本信任。",
        nextTurnPoint: "交换关键情报",
        sourceType: "projection",
        confidence: 0.9,
        isCurrent: true,
        createdAt: now,
        updatedAt: now,
      }],
      candidates: [{
        id: "candidate-1",
        novelId: "novel-1",
        sourceChapterId: "chapter-4",
        sourceChapterOrder: 4,
        proposedName: "林策",
        proposedRole: "情报商",
        summary: "可能承接黑市情报链。",
        evidence: ["第四章提到一个只闻其名的黑市联系人。"],
        matchedCharacterId: null,
        status: "pending",
        confidence: 0.72,
        createdAt: now,
        updatedAt: now,
      }],
      factionTracks: [],
      assignments: [],
    },
    bookContract: {
      title: "测试小说",
      genre: "都市",
      targetAudience: "新手向男频读者",
      sellingPoint: "高压开局与持续反压",
      first30ChapterPromise: "前三十章稳定兑现压迫与反压快感",
      narrativePov: "limited-third-person",
      pacePreference: "fast",
      emotionIntensity: "high",
      toneGuardrails: ["不写空泛鸡汤"],
      hardConstraints: ["主线必须持续升级"],
    },
    macroConstraints: {
      sellingPoint: "高压开局与持续反压",
      coreConflict: "主角在压迫中夺回主动权",
      mainHook: "更大的幕后势力正在浮现",
      progressionLoop: "每次反压都会引来更强反扑",
      growthPath: "从被动求生到主动设局",
      endingFlavor: "阶段性大胜但保留更大战场",
      hardConstraints: ["不能跳过压迫链兑现"],
    },
    volumeWindow: {
      volumeId: "volume-1",
      sortOrder: 1,
      title: "第一卷",
      missionSummary: "建立压迫源并完成第一次反压",
      adjacentSummary: "下一卷升级敌我盘面",
      pendingPayoffs: ["伏笔A"],
      softFutureSummary: "第二卷会引出更高层势力。",
    },
    narrativeProgressHint: buildNarrativeProgressHint(5, 20),
    ledgerPendingItems: [{
      id: "ledger-1",
      novelId: "novel-1",
      ledgerKey: "intel-key",
      title: "女二情报钥匙",
      summary: "女二带来的情报必须转成第一次反压的具体动作。",
      scopeType: "volume",
      currentStatus: "pending_payoff",
      targetStartChapterOrder: 5,
      targetEndChapterOrder: 6,
      firstSeenChapterOrder: 3,
      lastTouchedChapterOrder: 4,
      lastTouchedChapterId: "chapter-4",
      setupChapterId: "chapter-3",
      payoffChapterId: null,
      lastSnapshotId: "snapshot-4",
      sourceRefs: [],
      evidence: [{
        summary: "第四章已经说明女二手上掌握关键情报。",
        chapterId: "chapter-4",
        chapterOrder: 4,
      }],
      riskSignals: [],
      statusReason: "本章需要把女二情报转成实际反压动作。",
      confidence: 0.93,
      createdAt: now,
      updatedAt: now,
    }],
    ledgerUrgentItems: [{
      id: "ledger-2",
      novelId: "novel-1",
      ledgerKey: "black-market-account",
      title: "黑市账户异常",
      summary: "黑市账户的异常波动必须在本章被主角明确触碰。",
      scopeType: "chapter",
      currentStatus: "setup",
      targetStartChapterOrder: 5,
      targetEndChapterOrder: 5,
      firstSeenChapterOrder: 4,
      lastTouchedChapterOrder: 4,
      lastTouchedChapterId: "chapter-4",
      setupChapterId: "chapter-4",
      payoffChapterId: null,
      lastSnapshotId: "snapshot-4",
      sourceRefs: [],
      evidence: [{
        summary: "第四章提到账本上有一笔异常转账。",
        chapterId: "chapter-4",
        chapterOrder: 4,
      }],
      riskSignals: [{
        code: "payoff_missing_progress",
        severity: "medium",
        summary: "已经进入应触碰窗口。",
      }],
      statusReason: "窗口已经压到第5章，不能继续只提不动。",
      confidence: 0.88,
      createdAt: now,
      updatedAt: now,
    }],
    ledgerOverdueItems: [{
      id: "ledger-3",
      novelId: "novel-1",
      ledgerKey: "missing-payoff",
      title: "第一次反压收益",
      summary: "读者承诺的第一次反压收益还没有真正兑现。",
      scopeType: "volume",
      currentStatus: "overdue",
      targetStartChapterOrder: 4,
      targetEndChapterOrder: 4,
      firstSeenChapterOrder: 2,
      lastTouchedChapterOrder: 4,
      lastTouchedChapterId: "chapter-4",
      setupChapterId: "chapter-2",
      payoffChapterId: null,
      lastSnapshotId: "snapshot-4",
      sourceRefs: [],
      evidence: [{
        summary: "前四章一直在铺垫，但还没有形成读者可感知的收益。",
        chapterId: "chapter-4",
        chapterOrder: 4,
      }],
      riskSignals: [{
        code: "payoff_overdue",
        severity: "high",
        summary: "已经超过目标窗口。",
      }],
      statusReason: "第4章承诺的反压收益仍未落地。",
      confidence: 0.95,
      createdAt: now,
      updatedAt: now,
    }],
    ledgerSummary: {
      totalCount: 3,
      pendingCount: 1,
      urgentCount: 1,
      overdueCount: 1,
      paidOffCount: 0,
      failedCount: 0,
      updatedAt: now,
    },
    characterResourceContext: {
      summary: "可用关键资源 1 项；需要留意铺垫 1 项；不可直接使用 1 项",
      availableItems: [{
        id: "resource-1",
        novelId: "novel-1",
        resourceKey: "service-key:char-1",
        name: "维修通道钥匙",
        summary: "主角持有能打开维修通道的钥匙。",
        resourceType: "credential",
        narrativeFunction: "key",
        ownerType: "character",
        ownerId: "char-1",
        ownerName: "主角",
        ownerCharacterId: "char-1",
        holderCharacterId: "char-1",
        holderCharacterName: "主角",
        status: "available",
        readerKnows: true,
        holderKnows: true,
        knownByCharacterIds: ["char-1"],
        introducedChapterId: "chapter-4",
        introducedChapterOrder: 4,
        lastTouchedChapterId: "chapter-4",
        lastTouchedChapterOrder: 4,
        expectedUseStartChapterOrder: 5,
        expectedUseEndChapterOrder: 6,
        constraints: ["只能打开维修通道"],
        riskSignals: [],
        sourceRefs: [],
        evidence: [{ summary: "主角收起维修通道钥匙。", chapterId: "chapter-4", chapterOrder: 4 }],
        confidence: 0.9,
        createdAt: now,
        updatedAt: now,
      }],
      setupNeededItems: [{
        id: "resource-2",
        novelId: "novel-1",
        resourceKey: "hidden-ledger:char-2",
        name: "女二暗账副本",
        summary: "女二掌握的暗账副本还没有公开给主角。",
        resourceType: "clue",
        narrativeFunction: "proof",
        ownerType: "character",
        ownerId: "char-2",
        ownerName: "女二",
        ownerCharacterId: "char-2",
        holderCharacterId: "char-2",
        holderCharacterName: "女二",
        status: "hidden",
        readerKnows: true,
        holderKnows: true,
        knownByCharacterIds: ["char-2"],
        introducedChapterId: "chapter-4",
        introducedChapterOrder: 4,
        lastTouchedChapterId: "chapter-4",
        lastTouchedChapterOrder: 4,
        expectedUseStartChapterOrder: 5,
        expectedUseEndChapterOrder: 7,
        constraints: ["主角不能提前知道副本内容"],
        riskSignals: [],
        sourceRefs: [],
        evidence: [{ summary: "女二没有把暗账副本交给主角。", chapterId: "chapter-4", chapterOrder: 4 }],
        confidence: 0.82,
        createdAt: now,
        updatedAt: now,
      }],
      blockedItems: [{
        id: "resource-3",
        novelId: "novel-1",
        resourceKey: "old-pass:char-1",
        name: "旧通行证",
        summary: "旧通行证在上一章被烧毁。",
        resourceType: "credential",
        narrativeFunction: "key",
        ownerType: "character",
        ownerId: "char-1",
        ownerName: "主角",
        ownerCharacterId: "char-1",
        holderCharacterId: "char-1",
        holderCharacterName: "主角",
        status: "destroyed",
        readerKnows: true,
        holderKnows: true,
        knownByCharacterIds: ["char-1"],
        introducedChapterId: "chapter-2",
        introducedChapterOrder: 2,
        lastTouchedChapterId: "chapter-4",
        lastTouchedChapterOrder: 4,
        expectedUseStartChapterOrder: null,
        expectedUseEndChapterOrder: null,
        constraints: ["不能再用旧通行证进入内门"],
        riskSignals: [{
          code: "resource_destroyed_reuse",
          severity: "high",
          summary: "旧通行证已毁坏，不能无铺垫复用。",
        }],
        sourceRefs: [],
        evidence: [{ summary: "旧通行证被火烧成灰。", chapterId: "chapter-4", chapterOrder: 4 }],
        confidence: 0.94,
        createdAt: now,
        updatedAt: now,
      }],
      highRiskCommittedItems: [],
      pendingProposalItems: [{
        id: "proposal-1",
        novelId: "novel-1",
        chapterId: "chapter-5",
        sourceType: "manual_resource_extract",
        sourceStage: "chapter_resource_review",
        proposalType: "character_resource_update",
        riskLevel: "medium",
        status: "pending_review",
        summary: "女二暗账副本可能已经交给主角",
        payload: {},
        evidence: ["女二把副本推到桌上。"],
        validationNotes: ["medium risk resource update"],
        createdAt: now,
        updatedAt: now,
      }],
      riskSignals: [{
        code: "resource_destroyed_reuse",
        severity: "high",
        summary: "旧通行证已毁坏，不能无铺垫复用。",
      }],
    },
    chapterMission: null,
    chapterWriteContext: null,
    chapterReviewContext: null,
    chapterRepairContext: null,
    promptBudgetProfiles: [],
  };
}

test("writer, acceptance and repair retain chapter-sourced positions in live context rather than the cache prefix", () => {
  const pkg=createContextPackage();
  pkg.characterHardFacts[0].currentLocation="牢房";
  pkg.characterHardFacts[0].locationState={currentLocation:"牢房",source:"chapter",sourceChapterId:"c4",sourceChapterOrder:4,
    contentHash:"hash4",evidence:"甲被押进牢房。",concern:"第4章移动经过有疑点"};
  const write=buildChapterWriteContext({bookContract:pkg.bookContract,contextPackage:pkg});
  const {renderCacheContextSections}=require('../dist/prompting/core/cache');
  const blockSets=[buildChapterWriterContextBlocks(write),buildChapterReviewContextBlocks(buildChapterReviewContext(write,pkg)),
    buildChapterRepairContextBlocks(buildChapterRepairContext({writeContext:write,contextPackage:pkg,issues:[]}))];
  for(const blocks of blockSets){
    const sections=renderCacheContextSections({blocks});
    assert.ok(sections.dynamic.includes("甲被押进牢房。"));
    assert.ok(sections.dynamic.includes("第4章移动经过有疑点"));
    assert.ok(!sections.stable.includes("甲被押进牢房。"));
    assert.ok(!sections.stable.includes("第4章移动经过有疑点"));
    const facts=blocks.find(block=>block.group==='character_hard_facts');
    assert.equal(facts.required,true);
    assert.equal(facts.allowSummary,false);
  }
});

test('canonical scene-card length reaches mission, budget, writing and review when chapter metadata is empty', () => {
  const contextPackage = createContextPackage();
  const plan = JSON.parse(contextPackage.chapter.sceneCards);
  contextPackage.chapter.targetWordCount = null;
  plan.targetWordCount = 1800;
  plan.lengthBudget = { targetWordCount: 1800, softMinWordCount: 1530, softMaxWordCount: 2070, hardMaxWordCount: 2250 };
  plan.scenes.forEach(scene => { scene.targetWordCount = 600; });
  contextPackage.chapter.sceneCards = JSON.stringify(plan);
  const write = buildChapterWriteContext({ bookContract: buildBookContractContext({ title: '本书' }), macroConstraints: null, volumeWindow: null, contextPackage });
  assert.equal(write.chapterMission.targetWordCount, 1800);
  assert.equal(write.lengthBudget.targetWordCount, 1800);
  assert.equal(write.scenePlan.targetWordCount, 1800);
  assert.equal(buildChapterReviewContext(write, contextPackage).chapterMission.targetWordCount, 1800);
});

test('explicit chapter length takes precedence over scene-card length', () => {
  const contextPackage = createContextPackage(); contextPackage.chapter.targetWordCount = 2400;
  const write = buildChapterWriteContext({ bookContract: buildBookContractContext({ title: '本书' }), macroConstraints: null, volumeWindow: null, contextPackage });
  assert.equal(write.chapterMission.targetWordCount, 2400);
  assert.equal(write.lengthBudget.targetWordCount, 2400);
  assert.equal(write.scenePlan.targetWordCount, 2400);
});

test('malformed scene cards cannot invent a chapter target', () => {
  const contextPackage = createContextPackage(); contextPackage.chapter.targetWordCount = null;
  contextPackage.chapter.sceneCards = JSON.stringify({ targetWordCount: 1800, scenes: [] });
  const write = buildChapterWriteContext({ bookContract: buildBookContractContext({ title: '本书' }), macroConstraints: null, volumeWindow: null, contextPackage });
  assert.equal(write.chapterMission.targetWordCount, null);
  assert.equal(write.lengthBudget, null);
});

test('genre and story-mode foundation precedes changing chapter state in writing, review and repair without freezing edits', () => {
  const { renderCacheContextSections } = require('../dist/prompting/core/cache');
  const contextPackage = createContextPackage();
  const build = (foundation, nextAction) => buildChapterWriteContext({
    bookContract: buildBookContractContext({ title: '本书' }),
    productionFoundationPrompt: foundation,
    macroConstraints: null, volumeWindow: null,
    contextPackage: { ...contextPackage, nextAction },
  });
  for (const mode of ['full', 'review', 'repair']) {
    const blocks = buildChapterWriterContextBlocks(build('题材：悬疑，线索须有来源', '确认钥匙来源'), { mode });
    const foundation = blocks.find(block => block.group === 'production_foundation');
    assert.equal(foundation.reuseScope, 'book');
    assert.equal(foundation.required, true);
    assert.equal(foundation.allowSummary, false);
    const a = renderCacheContextSections({ blocks });
    const b = renderCacheContextSections({ blocks: buildChapterWriterContextBlocks(build('题材：悬疑，线索须有来源', '进入维修通道'), { mode }) });
    assert.equal(a.stable, b.stable);
    assert.ok(b.dynamic.includes('进入维修通道'));
    assert.ok(!b.dynamic.includes('确认钥匙来源'));
    assert.ok(a.stable.includes('线索须有来源'));
    const edited = renderCacheContextSections({ blocks: buildChapterWriterContextBlocks(build('题材：悬疑，叙事保持克制', '进入维修通道'), { mode }) });
    assert.ok(edited.stable.includes('叙事保持克制'));
    assert.ok(!edited.stable.includes('线索须有来源'));
  }
});

function createStyleContext() {
  const makeSection = (key, title, text) => ({
    key,
    title,
    summary: text,
    lines: [text],
    text: `${title}: ${text}`,
    hasContent: true,
  });
  return {
    matchedBindings: [],
    effectiveStyleProfileId: "style-1",
    taskStyleProfileId: null,
    activeSourceTargets: ["novel"],
    activeSourceLabels: ["拆书写法"],
    maturity: "structured",
    usesGlobalAntiAiBaseline: false,
    globalAntiAiRuleIds: [],
    styleAntiAiRuleIds: [],
    compiledBlocks: {
      context: "",
      style: "",
      character: "",
      antiAi: "",
      output: "",
      selfCheck: "",
      mergedRules: {
        narrativeRules: {},
        characterRules: {},
        languageRules: {},
        rhythmRules: {},
      },
      appliedRuleIds: [],
      contract: {
        narrative: makeSection("narrative", "叙事", "保持高压反压的叙事手感。"),
        character: makeSection("character", "角色", "角色动作必须贴合当前状态。"),
        language: makeSection("language", "语言", "句式短促，避免空泛抒情。"),
        rhythm: makeSection("rhythm", "节奏", "每个场景都要有推进。"),
        antiAi: makeSection("antiAi", "反AI味", "避免模板化总结句。"),
        selfCheck: makeSection("selfCheck", "自检", "检查承接、节奏和角色动机。"),
        meta: {
          effectiveStyleProfileId: "style-1",
          taskStyleProfileId: null,
          activeSourceTargets: ["novel"],
          activeSourceLabels: ["拆书写法"],
          writerIncludedSections: ["narrative", "character", "language", "rhythm", "antiAi", "selfCheck"],
          plannerIncludedSections: ["narrative", "character", "language", "antiAi"],
          droppedSections: [],
          maturity: "structured",
          usesGlobalAntiAiBaseline: false,
          globalAntiAiRuleIds: [],
          styleAntiAiRuleIds: [],
        },
      },
    },
  };
}

function assertNonEmptyBlock(blocks, id) {
  const block = blocks.find((item) => item.id === id);
  assert.ok(block, `${id} block should exist`);
  assert.ok(block.content.trim().length > 0, `${id} block should have content`);
  return block;
}

test("chapter layered contexts carry volume mission, character duties and repair guardrails", () => {
  const contextPackage = createContextPackage();
  const writeContext = buildChapterWriteContext({
    bookContract: contextPackage.bookContract,
    macroConstraints: contextPackage.macroConstraints,
    volumeWindow: contextPackage.volumeWindow,
    contextPackage,
  });
  const reviewContext = buildChapterReviewContext(writeContext, contextPackage);
  const repairContext = buildChapterRepairContext({
    writeContext,
    contextPackage,
    issues: [{
      severity: "high",
      category: "pacing",
      evidence: "上一轮没有把女二情报落成反压结果。",
      fixSuggestion: "让女二的情报直接推动第一次反压兑现。",
    }],
  });

  assert.ok(writeContext.participants.some((item) => item.name === "女二"));
  assert.ok(writeContext.characterHardFacts.some((item) => item.name === "女二"));
  assert.ok(writeContext.characterBehaviorGuides.some((item) => item.volumeResponsibility.includes("反压机会")));
  assert.ok(writeContext.characterBehaviorGuides.some((item) => item.absenceRisk === "high"));
  assert.ok(writeContext.characterBehaviorGuides.some((item) => item.visibleProfileSummary?.includes("常见穿着=洗旧的深灰工装外套")));
  assert.ok(writeContext.characterBehaviorGuides.some((item) => item.visibleProfileSummary?.includes("登场印象=沉默克制")));
  assert.ok(writeContext.obligationContract.requiredCharacterAppearances.includes("女二（已缺席 3 章，宜自然带出）"));
  assert.match(writeContext.narrativeProgressHint, /第 5 章 \/ 预计共 20 章/);
  assert.ok(writeContext.pendingCandidateGuards.some((item) => item.proposedName === "林策"));
  assert.ok(writeContext.openConflictSummaries.some((item) => item.includes("第一次反压仍未落地")));
  assert.equal(writeContext.ledgerSummary.overdueCount, 1);
  assert.equal(writeContext.chapterMission.targetWordCount, 3000);
  assert.match(writeContext.chapterMission.taskSheet, /维修通道钥匙/);
  assert.match(writeContext.previousChapterTail, /第四章尾段/);
  assert.equal(writeContext.nextAction, "write_chapter");
  assert.equal(writeContext.lengthBudget.targetWordCount, 3000);
  assert.equal(writeContext.scenePlan.scenes.length, 3);
  assert.equal(writeContext.scenePlan.scenes[1].title, "第一次反压");
  assert.equal(writeContext.readerExperience.rewardLevel, "partial");
  assert.match(writeContext.readerExperience.promisedReward, /第一次可见主动权/);
  assert.ok(writeContext.chapterStateGoal.summary.includes("visible gain"));
  // Unresolved stateGoal.targetConflicts stay planner reference only; only plan.mustAdvance hardens.
  assert.deepEqual(writeContext.chapterMission.mustAdvance, ["完成第一次明确反压"]);
  assert.ok(writeContext.chapterStateGoal.targetConflicts.includes("The first counterattack must land."));
  assert.equal(writeContext.payoffDirectives[0].operation, "pressure");
  assert.ok(writeContext.chapterBoundary.protectedReveals.includes("Hidden mastermind identity"));
  assert.ok(writeContext.chapterBoundary.doNotCross.some((item) => item.includes("不要提前揭露幕后黑手")));
  assert.ok(reviewContext.structureObligations.includes("volume mission: 建立压迫源并完成第一次反压"));
  assert.ok(reviewContext.structureObligations.some((item) => item.includes("payoff directive: pressure First payoff")));
  assert.ok(!reviewContext.structureObligations.some((item) => item.includes("pending payoff: 女二情报钥匙")));
  assert.ok(!reviewContext.structureObligations.some((item) => item.includes("urgent payoff: 黑市账户异常")));
  assert.ok(!reviewContext.structureObligations.some((item) => item.includes("overdue payoff: 第一次反压收益")));
  assert.ok(reviewContext.structureObligations.some((item) => item.includes("resource setup needed: 女二暗账副本")));
  assert.ok(reviewContext.structureObligations.some((item) => item.includes("resource unavailable: 旧通行证")));
  assert.ok(reviewContext.structureObligations.some((item) => item.includes("unconfirmed resource proposal: 女二暗账副本可能已经交给主角")));
  assert.ok(!reviewContext.structureObligations.some((item) => item.includes("resource needs confirmation")));
  assert.ok(repairContext.allowedEditBoundaries.some((item) => item.includes("Pending character candidates remain read-only")));
  assert.ok(repairContext.allowedEditBoundaries.some((item) => item.includes("女二")));
  assert.ok(repairContext.allowedEditBoundaries.some((item) => item.includes("Preserve established payoff setups")));
  assert.ok(!repairContext.allowedEditBoundaries.some((item) => item.includes("urgent payoff thread:")));
  assert.ok(!repairContext.allowedEditBoundaries.some((item) => item.includes("overdue payoff pressure:")));
  assert.ok(repairContext.allowedEditBoundaries.some((item) => item.includes("Patch resource continuity before using 旧通行证")));

  const writerBlocks = buildChapterWriterContextBlocks(writeContext);
  const reviewBlocks = buildChapterReviewContextBlocks(reviewContext);
  const repairBlocks = buildChapterRepairContextBlocks(repairContext);

  for (const blocks of [writerBlocks, reviewBlocks, repairBlocks]) {
    const readerExperienceBlocks = blocks.filter((block) => block.id === "reader_experience");
    assert.equal(readerExperienceBlocks.length, 1);
    assert.equal(readerExperienceBlocks[0].required, true);
    assert.equal(readerExperienceBlocks[0].allowSummary, false);
    assert.match(readerExperienceBlocks[0].content, /第一次可见主动权/);
    assert.match(readerExperienceBlocks[0].content, /维修通道钥匙和女二暗号/);
    assert.match(readerExperienceBlocks[0].content, /幕后势力察觉漏洞暴露/);
  }
  assert.ok(!writerBlocks.some((block) => block.id === "timeline_context"));
  assert.ok(!writerBlocks.some((block) => block.id === "previous_chapter_hook"));

  assert.ok(!writerBlocks.some((block) => block.id === "chapter_boundary"));
  assert.ok(writerBlocks.some((block) => (
    block.id === "payoff_directives"
    && /First payoff after securing the key intel/.test(block.content)
    && /\[pressure\]/.test(block.content)
  )));
  assert.ok(writerBlocks.some((block) => (
    block.id === "chapter_mission"
    && /原始任务单/.test(block.content)
    && /维修通道钥匙/.test(block.content)
  )));
  assert.ok(writerBlocks.some((block) => (
    block.id === "previous_chapter_tail"
    && block.required
    && block.allowSummary === false
    && /第四章尾段/.test(block.content)
  )));
  assert.ok(writerBlocks.some((block) => (
    block.id === "narrative_progress_hint"
    && block.priority === 98
    && block.required === false
    && /发展阶段/.test(block.content)
  )));
  assert.ok(!writerBlocks.some((block) => block.id === "scene_plan"));
  assert.ok(writerBlocks.some((block) => (
    block.id === "payoff_ledger"
    && /Payoff ledger summary: pending=1, urgent=1, overdue=1/.test(block.content)
    && /Active pending payoffs/.test(block.content)
    && /Overdue payoffs/.test(block.content)
  )));
  assert.ok(writerBlocks.some((block) => (
    block.id === "character_hard_facts"
    && block.required
    && block.allowSummary === false
    && /被压制的调查者/.test(block.content)
    && /不得突然拥有超自然能力/.test(block.content)
    && /未现身前不得直接交出暗账副本/.test(block.content)
  )));
  assert.ok(writerBlocks.some((block) => (
    block.id === "character_resource_context"
    && /维修通道钥匙/.test(block.content)
    && /旧通行证/.test(block.content)
    && /Pending resource proposals \(not committed\)/.test(block.content)
    && /女二暗账副本可能已经交给主角/.test(block.content)
  )));
  assert.ok(reviewBlocks.some((block) => (
    block.id === "character_dynamics"
    && /角色行为指导/.test(block.content)
    && /候选角色护栏/.test(block.content)
  )));
  assert.ok(reviewBlocks.some((block) => (
    block.id === "chapter_boundary"
    && block.required
    && block.allowSummary === false
    && /Chapter boundary/.test(block.content)
    && /Do not cross/.test(block.content)
  )));
  assert.ok(reviewBlocks.some((block) => (
    block.id === "payoff_ledger"
    && !block.required && block.allowSummary === false
    && /urgent: 黑市账户异常/.test(block.content)
    && /overdue: 第一次反压收益/.test(block.content)
  )));
  assert.ok(reviewBlocks.some((block) => (
    block.id === "chapter_mission"
    && /目标篇幅：约 3000 个字符/.test(block.content)
    && /状态驱动的下一步动作：write_chapter/.test(block.content)
    && /2550-3450/.test(block.content)
  )));
  assert.ok(writerBlocks.some((block) => (
    block.id === "state_goal"
    && /Protected secrets/.test(block.content)
  )));
  assert.ok(repairBlocks.some((block) => block.id === "structure_obligations" && /volume mission/.test(block.content)));
  assert.ok(repairBlocks.some((block) => block.id === "repair_boundaries" && /read-only/.test(block.content)));
  assert.ok(repairBlocks.some((block) => block.id === "repair_boundaries" && /do not disclose/.test(block.content)));
});

test("chapter layered character hard facts soften pending review state and goal only", () => {
  const contextPackage = createContextPackage();
  contextPackage.characterHardFacts[0] = {
    ...contextPackage.characterHardFacts[0],
    currentState: "待确认：已经开始反压",
    currentGoal: "待确认：追查黑市账户",
    pendingReviewFields: ["currentState", "currentGoal"],
  };
  const writeContext = buildChapterWriteContext({
    bookContract: contextPackage.bookContract,
    macroConstraints: contextPackage.macroConstraints,
    volumeWindow: contextPackage.volumeWindow,
    contextPackage,
  });
  const writerBlocks = buildChapterWriterContextBlocks(writeContext);
  const hardFactsBlock = writerBlocks.find((block) => block.id === "character_hard_facts");

  assert.ok(hardFactsBlock);
  assert.match(hardFactsBlock.content, /标记为待确认的当前状态\/当前目标只作参考/);
  assert.match(hardFactsBlock.content, /当前状态\(待确认，如与最新剧情冲突可按合理逻辑调整\)=待确认：已经开始反压/);
  assert.match(hardFactsBlock.content, /当前目标\(待确认，如与最新剧情冲突可按合理逻辑调整\)=待确认：追查黑市账户/);
  assert.match(hardFactsBlock.content, /当前位置=外城维修区/);
  assert.doesNotMatch(hardFactsBlock.content, /当前位置\(待确认/);
});

test("chapter writer blocks enforce enabled critical context contracts", () => {
  const contextPackage = createContextPackage();
  contextPackage.styleContext = createStyleContext();
  contextPackage.continuation = {
    enabled: true,
    sourceType: "knowledge_document",
    sourceId: "doc-1",
    sourceTitle: "参考作品",
    systemRule: "必须承接前作因果与角色弧线，但禁止复刻关键桥段。",
    humanBlock: `续写模式已开启，请承接前作并避免复刻。
续写来源：知识库小说
知识库文档标题：参考作品
拆书分析：参考作品完整拆书
前作核心角色状态：
- 主角：终局时保留创伤和未兑现目标
- 女二：掌握关键证据但没有直接交付

前作终局章节摘要：
- 终局停在主角拿到入口但还没有反击成功

前作关键事实（用于承接因果）：
- 维修通道钥匙仍然有效

前作未完线索（可推进，不可照抄桥段）：
- 黑市账户异常还没有解释`,
    antiCopyCorpus: [],
  };

  const writeContext = buildChapterWriteContext({
    bookContract: contextPackage.bookContract,
    macroConstraints: contextPackage.macroConstraints,
    volumeWindow: contextPackage.volumeWindow,
    contextPackage,
  });
  const writerBlocks = buildChapterWriterContextBlocks(writeContext);

  const styleBlock = assertNonEmptyBlock(writerBlocks, "style_contract");
  assert.equal(styleBlock.required, true);
  assert.match(styleBlock.content, /保持高压反压的叙事手感/);

  const continuationBlock = assertNonEmptyBlock(writerBlocks, "continuation_constraints");
  assert.equal(continuationBlock.required, true);
  assert.equal(continuationBlock.allowSummary, false);
  assert.equal(continuationBlock.priority, 74);
  assert.match(continuationBlock.content, /续写来源约束：知识库小说/);
  assert.match(continuationBlock.content, /前作核心角色状态：主角：终局时保留创伤和未兑现目标/);
  assert.match(continuationBlock.content, /前作未完线索：黑市账户异常还没有解释/);

  const hardFactsBlock = assertNonEmptyBlock(writerBlocks, "character_hard_facts");
  assert.equal(hardFactsBlock.required, true);
  assert.equal(hardFactsBlock.allowSummary, false);

  const resourceBlock = assertNonEmptyBlock(writerBlocks, "character_resource_context");
  assert.match(resourceBlock.content, /维修通道钥匙/);
  assert.match(resourceBlock.content, /旧通行证/);
});

test("chapter prose receives the resolved genre and progression foundation as a required contract", () => {
  const contextPackage = createContextPackage();
  const productionFoundationPrompt = `创作底座：东方玄幻 × 升级成长
题材承诺：能力规则必须可理解并持续兑现。
推进循环：受压 -> 破局 -> 收益 -> 升级。`;
  const writeContext = buildChapterWriteContext({
    bookContract: contextPackage.bookContract,
    macroConstraints: contextPackage.macroConstraints,
    volumeWindow: contextPackage.volumeWindow,
    contextPackage,
    productionFoundationPrompt,
  });

  const foundationBlock = assertNonEmptyBlock(
    buildChapterWriterContextBlocks(writeContext),
    "production_foundation",
  );
  assert.equal(foundationBlock.required, true);
  assert.equal(foundationBlock.allowSummary, false);
  assert.match(foundationBlock.content, /东方玄幻 × 升级成长/);
  assert.match(foundationBlock.content, /受压 -> 破局 -> 收益 -> 升级/);
});

test("chapter context only supplies mind and active dialogue guidance to actual participants", () => {
  const contextPackage = createContextPackage();
  contextPackage.characterRoster.push({
    ...contextPackage.characterRoster[0],
    id: "char-3",
    name: "旁观者",
    role: "路人",
    currentGoal: "旁观局势",
  });
  contextPackage.characterHardFacts.push({
    ...contextPackage.characterHardFacts[0],
    characterId: "char-3",
    name: "旁观者",
    role: "路人",
    currentGoal: "旁观局势",
  });
  contextPackage.characterDynamics.characters.push({
    ...contextPackage.characterDynamics.characters[0],
    characterId: "char-3",
    name: "旁观者",
    role: "路人",
    volumeResponsibility: null,
    isCoreInVolume: false,
    plannedChapterOrders: [],
    absenceRisk: "none",
  });
  contextPackage.characterMindStates = [
    {
      characterId: "char-1",
      currentInterpretation: "主角相信反压机会已经出现。",
      activePlan: "利用维修通道钥匙反打。",
      actionTendency: "受压时会先确认代价再行动。",
      beliefs: ["女二仍掌握关键情报"],
      misbeliefs: ["幕后黑手还未察觉反压准备"],
      evidence: ["主角攥紧维修通道钥匙。"],
      confidence: 0.84,
      sourceChapterId: "chapter-4",
    },
    {
      characterId: "char-3",
      currentInterpretation: "旁观者以为自己无需卷入。",
      activePlan: "继续观望。",
      actionTendency: "遇险会避开冲突。",
      beliefs: [],
      misbeliefs: [],
      evidence: ["旁观者没有出现在本章计划中。"],
      confidence: 0.7,
      sourceChapterId: "chapter-4",
    },
  ];
  contextPackage.characterDialogueGuidances = [
    {
      influenceId: "dialogue-1",
      characterId: "char-1",
      summary: "主角认可先确认代价再反打的方向。",
      behaviorGuidance: "先利用维修通道确认退路，再把情报转成反压。",
      emotionalGuidance: "保持克制，不让胜算变成冲动。",
      relationTension: null,
      targetStartChapterOrder: 5,
      targetEndChapterOrder: 7,
    },
    {
      influenceId: "dialogue-2",
      characterId: "char-3",
      summary: "旁观者仍坚持置身事外。",
      behaviorGuidance: "暂时避开冲突。",
      emotionalGuidance: null,
      relationTension: null,
      targetStartChapterOrder: 5,
      targetEndChapterOrder: 7,
    },
  ];

  const writeContext = buildChapterWriteContext({
    bookContract: contextPackage.bookContract,
    macroConstraints: contextPackage.macroConstraints,
    volumeWindow: contextPackage.volumeWindow,
    contextPackage,
  });
  const protagonistGuide = writeContext.characterBehaviorGuides.find((guide) => guide.characterId === "char-1");
  const observerGuide = writeContext.characterBehaviorGuides.find((guide) => guide.characterId === "char-3");
  const guidanceBlock = buildChapterWriterContextBlocks(writeContext).find((block) => block.id === "character_dynamics");

  assert.match(protagonistGuide.mindGuidance, /主角相信反压机会已经出现/);
  assert.equal(observerGuide.mindGuidance, null);
  assert.match(protagonistGuide.authorInfluenceGuidance, /先利用维修通道确认退路/);
  assert.equal(observerGuide.authorInfluenceGuidance, null);
  assert.match(guidanceBlock.content, /主观倾向（非客观事实）/);
  assert.match(guidanceBlock.content, /角色对话后确认的软性行为倾向（非客观事实）/);
  assert.doesNotMatch(guidanceBlock.content, /旁观者以为自己无需卷入/);
  assert.doesNotMatch(guidanceBlock.content, /暂时避开冲突/);
  assert.ok(writeContext.characterHardFacts.some((fact) => fact.characterId === "char-1"));
});

test("opening_constraints stays required and survives tight writer budgets when recent chapter openings exist", () => {
  const { selectContextBlocks } = require("../dist/prompting/core/contextSelection");
  const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts");
  const { RUNTIME_PROMPT_BUDGET_PROFILES } = require("../dist/prompting/prompts/novel/promptBudgetProfiles");

  assert.ok(!(chapterWriterPrompt.contextPolicy.dropOrder ?? []).includes("opening_constraints"));
  const runtimeProfile = RUNTIME_PROMPT_BUDGET_PROFILES.find((item) => item.promptId === "novel.chapter.writer");
  assert.ok(runtimeProfile);
  assert.ok(!runtimeProfile.dropOrder.includes("opening_constraints"));
  assert.ok(runtimeProfile.preferredGroups.includes("opening_constraints"));

  const pkg = createContextPackage();
  pkg.openingHint = "近期章节开头与表达惯性：\n- 第 1 章《碗底压着借条》开头：何雨柱是被一声“柱子兄弟”叫醒的。";
  const write = buildChapterWriteContext({ bookContract: pkg.bookContract, contextPackage: pkg });
  const blocks = buildChapterWriterContextBlocks(write);
  const openingBlock = blocks.find((block) => block.group === "opening_constraints");
  assert.ok(openingBlock);
  assert.equal(openingBlock.required, true);
  assert.equal(openingBlock.allowSummary, false);
  const selected = selectContextBlocks(blocks, {
    maxTokensBudget: 120,
    dropOrder: chapterWriterPrompt.contextPolicy.dropOrder,
  });
  assert.ok(selected.selectedBlocks.some((block) => block.group === "opening_constraints"));
  assert.ok(!selected.droppedBlockIds.includes("opening_constraints"));

  // Empty placeholder opening hint should not create an unnecessary mandatory block
  pkg.openingHint = "Recent openings: none.";
  const emptyWrite = buildChapterWriteContext({ bookContract: pkg.bookContract, contextPackage: pkg });
  const emptyOpeningBlock = buildChapterWriterContextBlocks(emptyWrite).find((block) => block.group === "opening_constraints");
  assert.equal(emptyOpeningBlock, undefined);
});

test("obligationContract excludes active payoff directives from canDefer and keeps forbid directives out of requiredPayoffTouches", () => {
  const pkg = createContextPackage();
  pkg.chapterStateGoal.targetPayoffDirectives = [
    {
      ledgerKey: "key-payoff-active",
      title: "主线密码兑现",
      operation: "payoff",
      reason: "本章必须完成主线密码兑现。",
      forbiddenReveal: null,
    },
    {
      ledgerKey: "key-forbid-reveal",
      title: "终极幕后真凶",
      operation: "forbid",
      reason: "本章严禁提前揭露终极幕后真凶。",
      forbiddenReveal: "真凶身份",
    },
  ];
  pkg.ledgerPendingItems = [
    {
      id: "ledger-active",
      novelId: "novel-1",
      ledgerKey: "key-payoff-active",
      title: "主线密码兑现",
      summary: "与 active directive 同一条",
      currentStatus: "pending_payoff",
      targetStartChapterOrder: 5,
      targetEndChapterOrder: 5,
    },
    {
      id: "ledger-forbid-match",
      novelId: "novel-1",
      ledgerKey: "key-title-match-other",
      title: "终极幕后真凶",
      summary: "同标题被 forbid 命中的伏笔",
      currentStatus: "pending_payoff",
      targetStartChapterOrder: 20,
      targetEndChapterOrder: 25,
    },
    {
      id: "ledger-deferrable",
      novelId: "novel-1",
      ledgerKey: "key-truly-deferrable",
      title: "远期配角身世",
      summary: "可延后的伏笔",
      currentStatus: "setup",
      targetStartChapterOrder: 12,
      targetEndChapterOrder: 15,
    },
  ];
  const write = buildChapterWriteContext({ bookContract: pkg.bookContract, contextPackage: pkg });
  const contract = write.obligationContract;

  assert.ok(contract.requiredPayoffTouches.some((line) => line.includes("主线密码兑现")));
  assert.ok(!contract.requiredPayoffTouches.some((line) => line.includes("终极幕后真凶")));
  assert.ok(contract.forbiddenCrossings.some((line) => line.includes("终极幕后真凶")));
  assert.ok(!contract.canDefer.some((line) => line.includes("主线密码兑现")));
  assert.ok(!contract.canDefer.some((line) => line.includes("终极幕后真凶")));
  assert.ok(contract.canDefer.some((line) => line.includes("远期配角身世")));
});
