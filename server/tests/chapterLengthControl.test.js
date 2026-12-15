const test = require("node:test");
const assert = require("node:assert/strict");

const {
  ChapterScenePlanNormalizationError,
  clampBookDefaultChapterLength,
  constrainChapterTargetWordCount,
  normalizeChapterScenePlan,
  parseChapterScenePlan,
  resolveLengthBudgetContract,
  serializeChapterScenePlan,
  generatedChapterScenePlanSchema,
} = require("../../shared/dist/types/chapterLengthControl.js");
const {
  mergeBookOpeningBrief,
  renderCurrentBriefText,
} = require("../dist/app/director/bookOpeningAgent/brief.js");
const { buildOpeningConfirmRequest } = require("../dist/app/director/bookOpeningAgent/launch.js");
const { generateChapterTaskSheetDetail } = require("../dist/services/novel/volume/chapterDetail/chapterExecutionContractGeneration.js");
const {
  EMPTY_READER_EXPERIENCE_CONTRACT,
  generatedReaderExperienceContractSchema,
} = require("../../shared/dist/types/novel/readerExperience.js");

test("chapter length control normalizes scene targets to the chapter target budget", () => {
  const plan = normalizeChapterScenePlan({
    scenes: [
      {
        sceneKey: "s1",
        sceneTitle: "开场抓手",
        objective: "先把当前风险钉死。",
        mustAdvanceItems: ["风险落地"],
        mustPreserveItems: ["压迫感"],
        startState: "主角还在被动。",
        endState: "主角确认危险真实存在。",
        forbidden: ["不要回顾前情"],
        wordCount: 600,
      },
      {
        sceneKey: "s2",
        sceneTitle: "正面对抗",
        objective: "让主角完成第一次明确反压。",
        mustAdvanceItems: ["反压兑现"],
        mustPreserveItems: ["资源差距仍在"],
        startState: "主角拿到反击切口。",
        endState: "敌方被迫应对。",
        forbidden: ["不要提前决战"],
        wordCount: 900,
      },
      {
        sceneKey: "s3",
        sceneTitle: "尾段钩子",
        objective: "用更大威胁接下章。",
        mustAdvanceItems: ["新威胁出现"],
        mustPreserveItems: ["本章收益有效"],
        startState: "主角暂时回到主动。",
        endState: "读者明确知道压力变大。",
        forbidden: ["不要展开下一章战斗"],
        wordCount: 500,
      },
    ],
  }, 3500);

  assert.equal(plan.lengthBudget.softMinWordCount, 2975);
  assert.equal(plan.lengthBudget.softMaxWordCount, 4025);
  assert.equal(plan.lengthBudget.hardMaxWordCount, 4375);
  assert.equal(plan.scenes.reduce((sum, scene) => sum + scene.targetWordCount, 0), 3500);
  assert.deepEqual(plan.readerExperience, EMPTY_READER_EXPERIENCE_CONTRACT);
  assert.equal(plan.scenes[0].resistance, "");
});

test("chapter length control parser rejects legacy free-text scene cards", () => {
  const parsed = parseChapterScenePlan("场景1：起势\n场景2：升级\n场景3：收尾", {
    targetWordCount: 3000,
  });
  assert.equal(parsed, null);
});

test("chapter length control reports retryable Chinese validation details", () => {
  assert.throws(
    () => normalizeChapterScenePlan({ scenes: [] }, 2400),
    (error) => error instanceof ChapterScenePlanNormalizationError
      && error.code === "scene_count_below_minimum"
      && error.message === "章节场景拆解至少需要 3 个有效场景。",
  );
});

test("chapter length control can recover the target budget from the generated plan", () => {
  const plan = normalizeChapterScenePlan({
    targetWordCount: 2400,
    scenes: [
      { title: "一", purpose: "推进一", entryState: "A", exitState: "B", targetWordCount: 800 },
      { title: "二", purpose: "推进二", entryState: "B", exitState: "C", targetWordCount: 800 },
      { title: "三", purpose: "推进三", entryState: "C", exitState: "D", targetWordCount: 800 },
    ],
  }, null);

  assert.equal(plan.targetWordCount, 2400);
  assert.equal(plan.scenes.length, 3);
});

test("chapter length control serializer preserves canonical scene plan shape", () => {
  const budget = resolveLengthBudgetContract(3000);
  const serialized = serializeChapterScenePlan({
    targetWordCount: 3000,
    lengthBudget: budget,
    readerExperience: {
      readerQuestion: "主角能否把维修通道变成反击入口？",
      promisedReward: "主角完成第一次可见反压。",
      rewardLevel: "partial",
      protagonistWant: "抢回局面主动权。",
      primaryResistance: "敌方封锁维修通道并逼迫主角后退。",
      keyTurn: "主角利用错误封锁记录反向锁定内应。",
      emotionalShift: "从被压制转为看见破局希望。",
      informationReveal: "维修通道封锁记录被人为修改。",
      netChange: "主角拿到反压入口，敌方被迫调整封锁。",
      inheritedHookResponsibilities: ["回应上一章留下的维修通道钥匙"],
      endingHook: "内应发现记录暴露并准备灭口。",
    },
    scenes: [
      {
        key: "scene_1",
        title: "起势",
        purpose: "建立当前局面。",
        mustAdvance: ["局面建立"],
        mustPreserve: ["压迫感"],
        entryState: "主角暂时被动。",
        exitState: "主角确认机会存在。",
        forbiddenExpansion: ["不要跳到结局"],
        targetWordCount: 900,
        resistance: "入口被封锁。",
        turn: "主角发现封锁记录有误。",
        emotionalShift: "谨慎转为确定。",
        readerValue: "确认钥匙并非无效道具。",
      },
      {
        key: "scene_2",
        title: "推进",
        purpose: "完成本章关键推进。",
        mustAdvance: ["关键推进"],
        mustPreserve: ["主线方向"],
        entryState: "机会已确认。",
        exitState: "局面完成变化。",
        forbiddenExpansion: ["不要新开支线"],
        targetWordCount: 1200,
        resistance: "敌方追查修改记录的人。",
        turn: "主角反向锁定内应。",
        emotionalShift: "压迫转为反击快感。",
        readerValue: "第一次反压形成可见收益。",
      },
      {
        key: "scene_3",
        title: "收尾",
        purpose: "留下下一章钩子。",
        mustAdvance: ["钩子成立"],
        mustPreserve: ["本章收益仍有效"],
        entryState: "变化刚落地。",
        exitState: "新的压力压上来。",
        forbiddenExpansion: ["不要展开下章事件"],
        targetWordCount: 900,
        resistance: "内应准备清除证据。",
        turn: "主角意识到证据即将消失。",
        emotionalShift: "短暂轻松转为紧迫。",
        readerValue: "本章收益落地后出现新的具体压力。",
      },
    ],
  });

  const parsed = JSON.parse(serialized);
  assert.equal(parsed.targetWordCount, 3000);
  assert.equal(parsed.lengthBudget.softMaxWordCount, 3450);
  assert.equal(parsed.scenes.length, 3);
  assert.equal(parsed.readerExperience.promisedReward, "主角完成第一次可见反压。");
  assert.equal(parsed.scenes[1].turn, "主角反向锁定内应。");
});

test("new reader experience generation schema rejects incomplete AI contracts", () => {
  assert.equal(generatedReaderExperienceContractSchema.safeParse({
    readerQuestion: "读者问题",
  }).success, false);

  const legacyPlan = normalizeChapterScenePlan({
    scenes: [
      { title: "一", purpose: "推进一", entryState: "A", exitState: "B", targetWordCount: 800 },
      { title: "二", purpose: "推进二", entryState: "B", exitState: "C", targetWordCount: 800 },
      { title: "三", purpose: "推进三", entryState: "C", exitState: "D", targetWordCount: 800 },
    ],
  }, 2400);
  assert.equal(generatedChapterScenePlanSchema.safeParse(legacyPlan).success, false);
});

test("chapter length control filters system audit labels from mustAdvance", () => {
  const plan = normalizeChapterScenePlan([
    {
      title: "开局",
      objective: "主角进入现场",
      mustAdvance: ["acceptance_gate_unavailable", "发现真正线索"],
      entryState: "主角到达",
      exitState: "线索出现",
      targetWordCount: 800,
    },
    {
      title: "追问",
      objective: "冲突升级",
      mustAdvanceItems: ["plot/missing_must_hit", "逼问证人"],
      entryState: "线索出现",
      exitState: "证人松口",
      targetWordCount: 800,
    },
    {
      title: "钩子",
      objective: "留下危机",
      mustAdvance: ["mode_fit/acceptance_gate_unavailable", "敌人现身"],
      entryState: "证人松口",
      exitState: "敌人现身",
      targetWordCount: 800,
    },
  ], 2400);

  assert.deepEqual(plan.scenes.map((scene) => scene.mustAdvance), [
    ["发现真正线索"],
    ["逼问证人"],
    ["敌人现身"],
  ]);
});

test("#425: book defaultChapterLength clamps runaway targets and propagates through opening brief & launch", () => {
  assert.equal(clampBookDefaultChapterLength(200), 500);
  assert.equal(clampBookDefaultChapterLength(50000), 10000);
  assert.equal(constrainChapterTargetWordCount(6000, 2000), 2300);
  assert.equal(constrainChapterTargetWordCount(1000, 2000), 1700);
  assert.equal(constrainChapterTargetWordCount(2150, 2000), 2150);
  assert.equal(constrainChapterTargetWordCount(null, 2000), 2000);
  assert.equal(constrainChapterTargetWordCount(4200, null), 4200);
  // Single-chapter overrides outside book defaults (500-10000) still honor the full chapter range (200-20000).
  assert.equal(constrainChapterTargetWordCount(2200, 12000), 10200);
  assert.equal(constrainChapterTargetWordCount(15000, 12000), 13800);
  assert.equal(constrainChapterTargetWordCount(2200, 300), 345);
  assert.equal(constrainChapterTargetWordCount(100, 300), 255);

  const emptyCatalog = { genres: [], storyModes: [] };
  const brief = mergeBookOpeningBrief(
    null,
    {
      narrativeForm: "long_novel",
      workingTitle: "青云杂役录",
      logline: "废柴杂役凭一本残账在宗门暗流中逆势破局。",
      estimatedChapterCount: 120,
      defaultChapterLength: 2000,
    },
    emptyCatalog,
    "zh-CN",
  );
  assert.equal(brief.defaultChapterLength, 2000);
  assert.match(renderCurrentBriefText(brief, "zh-CN"), /每章目标字数.*2000/);

  const confirm = buildOpeningConfirmRequest({
    sessionId: "sess-425",
    brief,
    conversationSummary: "作者指定每章 2000 字左右。",
  });
  assert.equal(confirm.defaultChapterLength, 2000);
  assert.match(confirm.idea, /每章目标字数：约 2000 字（可接受区间 1700-2300 字）/);

  const overridden = buildOpeningConfirmRequest({
    sessionId: "sess-425-override",
    brief,
    conversationSummary: "",
    overrides: { defaultChapterLength: 3200 },
  });
  assert.equal(overridden.defaultChapterLength, 3200);

  const shortBrief = mergeBookOpeningBrief(
    brief,
    { narrativeForm: "short_story" },
    emptyCatalog,
    "zh-CN",
  );
  assert.equal(shortBrief.defaultChapterLength, null);
});

test("#425: chapter execution contract constrains AI targetWordCount to book default while preserving explicit chapter overrides", async () => {
  const capturedContexts = [];
  const makePromptResponse = (returnedTargetWordCount) => ({
    output: {
      purpose: "主角在库房查出假账并反制管事。",
      exclusiveEvent: "主角当众拆穿旧账涂改痕迹。",
      endingState: "管事被迫交出钥匙，但暗中向执法堂报信。",
      nextChapterEntryState: "执法堂门人抵达库房外围查问。",
      conflictLevel: 4,
      revealLevel: 3,
      targetWordCount: returnedTargetWordCount,
      mustAvoid: "避免提前展开执法堂审讯。",
      payoffRefs: ["旧账伏笔"],
      taskSheet: "先压低姿态套出账册去向，再借油灯照出涂改痕迹反将一军，最后以执法堂来人收尾。",
      readerExperience: {
        readerQuestion: "主角能否在管事毁账前找到铁证？",
        promisedReward: "主角精准指出账页破绽让管事哑口无言。",
        rewardLevel: "partial",
        protagonistWant: "保住月例并拿到账册实证。",
        primaryResistance: "管事提前调换账簿并威胁扣发灵石。",
        keyTurn: "主角利用水渍渗墨反推出被撕掉的原页。",
        emotionalShift: "从处处受制转为反客为主。",
        informationReveal: "库房亏空牵连外门执事。",
        netChange: "主角拿到钥匙，管事反手引来更大对手。",
        inheritedHookResponsibilities: ["回应上章月例被克的起因"],
        endingHook: "院外响起执法堂铁牌敲门声。",
      },
      sceneCards: [
        {
          key: "scene_1",
          title: "查账受阻",
          purpose: "建立管事设卡与时间压力。",
          mustAdvance: ["管事拒绝交账"],
          mustPreserve: ["主角保持克制"],
          entryState: "主角踏入库房。",
          exitState: "管事拿出伪造新账。",
          forbiddenExpansion: ["不回顾入门往事"],
          targetWordCount: Math.round(returnedTargetWordCount * 0.3),
          resistance: "管事以规矩压人。",
          turn: "主角注意到墨迹未干。",
          emotionalShift: "压抑转为警觉。",
          readerValue: "埋下反击切口。",
        },
        {
          key: "scene_2",
          title: "当堂揭伪",
          purpose: "用实证逼退管事。",
          mustAdvance: ["拆穿涂改痕迹"],
          mustPreserve: ["不直接动手"],
          entryState: "管事得意展示假账。",
          exitState: "管事被迫交出库房钥匙。",
          forbiddenExpansion: ["不展开执法堂内斗"],
          targetWordCount: Math.round(returnedTargetWordCount * 0.4),
          resistance: "管事矢口否认并威吓。",
          turn: "主角翻出底页水渍编号对不上。",
          emotionalShift: "紧绷转为爽快反压。",
          readerValue: "兑现智斗小高潮。",
        },
        {
          key: "scene_3",
          title: "铁牌敲门",
          purpose: "引入下章更高层级压力。",
          mustAdvance: ["执法堂介入信号"],
          mustPreserve: ["钥匙留在主角手中"],
          entryState: "主角收好钥匙准备离开。",
          exitState: "院外传来执法堂传唤。",
          forbiddenExpansion: ["不提前开审"],
          targetWordCount: Math.round(returnedTargetWordCount * 0.3),
          resistance: "管事暗中放信。",
          turn: "门外亮出执法堂铁牌。",
          emotionalShift: "短暂放松转为新危机。",
          readerValue: "形成强钩子。",
        },
      ],
    },
  });

  const baseChapter = {
    id: "ch-plan-1",
    chapterOrder: 1,
    title: "第一章 假账露白",
    summary: "主角查库房账册反制管事。",
    purpose: null,
    exclusiveEvent: null,
    endingState: null,
    nextChapterEntryState: null,
    conflictLevel: null,
    revealLevel: null,
    targetWordCount: null,
    mustAvoid: null,
    payoffRefs: [],
    taskSheet: null,
    sceneCards: null,
  };
  const baseVolume = {
    id: "vol-1",
    sortOrder: 1,
    title: "第一卷 藏拙起步",
    summary: "杂役起步卷",
    openingHook: "月例被克",
    mainPromise: "靠算账逆袭",
    primaryPressureSource: "外门管事",
    coreSellingPoint: "智斗反压",
    escalationMode: "层层揭账",
    protagonistChange: "从忍气吞声到主动出击",
    midVolumeRisk: "被执法堂盯上",
    climax: "账册公之于众",
    payoffType: "反杀",
    nextVolumeHook: "牵出内门大案",
    openPayoffs: ["旧账伏笔"],
    chapters: [baseChapter],
  };

  // Case 1: Book default is 2000; AI tries to inflate chapter to 6000 -> clamped to 2300 (softMaxWordCount)
  const constrained = await generateChapterTaskSheetDetail({
    promptInput: {
      novel: {
        title: "青云杂役录",
        description: "杂役查账破局",
        targetAudience: "男频读者",
        bookSellingPoint: "智斗反压",
        competingFeel: null,
        first30ChapterPromise: "三十章掀翻外门黑账",
        commercialTagsJson: null,
        estimatedChapterCount: 100,
        defaultChapterLength: 2000,
        narrativePov: "third_person",
        pacePreference: "fast",
        emotionIntensity: "medium",
        genre: { name: "仙侠" },
        characters: [],
      },
      workspace: {
        novelId: "novel-425",
        workspaceVersion: "v2",
        volumes: [baseVolume],
        strategyPlan: null,
        critiqueReport: null,
        beatSheets: [],
        rebalanceDecisions: [],
        readiness: { canGenerateStrategy: true, canGenerateBeatSheet: true, canGenerateChapterList: true, canGenerateChapterDetail: true, blockingReasons: [] },
        source: "volume",
        activeVersionId: "ver-1",
      },
      storyMacroPlan: null,
      strategyPlan: null,
      targetVolume: baseVolume,
      targetBeatSheet: null,
      targetChapter: baseChapter,
      detailMode: "task_sheet",
    },
    options: {
      chapterContractPorts: {
        invokePrompt: async (req) => {
          capturedContexts.push(req.contextBlocks.map((b) => b.content).join("\n"));
          return makePromptResponse(6000);
        },
        semanticAssessor: async () => ({
          verdict: "usable",
          safeToSync: true,
          loadRisk: "normal",
          recommendedHandling: "use_as_is",
          summary: "ok",
          issues: [],
          repairGuidance: [],
          confidence: 0.95,
        }),
      },
    },
  });

  assert.equal(constrained.targetWordCount, 2300);
  const parsedPlan = parseChapterScenePlan(constrained.sceneCards);
  assert.equal(parsedPlan.targetWordCount, 2300);
  assert.equal(parsedPlan.scenes.reduce((sum, s) => sum + s.targetWordCount, 0), 2300);
  assert.match(capturedContexts[0], /default chapter length: 2000 \(acceptable range: 1700-2300\)/);
  assert.match(capturedContexts[0], /target word count: 2000 \(book default; acceptable range: 1700-2300\)/);

  // Case 2: Explicit per-chapter override (3800) stays anchored to 3800 even when book default is 2000
  const customChapter = { ...baseChapter, id: "ch-plan-2", targetWordCount: 3800 };
  const customVolume = { ...baseVolume, chapters: [customChapter] };
  const preservedOverride = await generateChapterTaskSheetDetail({
    promptInput: {
      novel: {
        title: "青云杂役录",
        description: "杂役查账破局",
        targetAudience: "男频读者",
        bookSellingPoint: "智斗反压",
        competingFeel: null,
        first30ChapterPromise: "三十章掀翻外门黑账",
        commercialTagsJson: null,
        estimatedChapterCount: 100,
        defaultChapterLength: 2000,
        narrativePov: "third_person",
        pacePreference: "fast",
        emotionIntensity: "medium",
        genre: { name: "仙侠" },
        characters: [],
      },
      workspace: {
        novelId: "novel-425",
        workspaceVersion: "v2",
        volumes: [customVolume],
        strategyPlan: null,
        critiqueReport: null,
        beatSheets: [],
        rebalanceDecisions: [],
        readiness: { canGenerateStrategy: true, canGenerateBeatSheet: true, canGenerateChapterList: true, canGenerateChapterDetail: true, blockingReasons: [] },
        source: "volume",
        activeVersionId: "ver-1",
      },
      storyMacroPlan: null,
      strategyPlan: null,
      targetVolume: customVolume,
      targetBeatSheet: null,
      targetChapter: customChapter,
      detailMode: "task_sheet",
    },
    options: {
      chapterContractPorts: {
        invokePrompt: async () => makePromptResponse(3900),
        semanticAssessor: async () => ({
          verdict: "usable",
          safeToSync: true,
          loadRisk: "normal",
          recommendedHandling: "use_as_is",
          summary: "ok",
          issues: [],
          repairGuidance: [],
          confidence: 0.95,
        }),
      },
    },
  });
  assert.equal(preservedOverride.targetWordCount, 3900);
});
