const test = require("node:test");
const assert = require("node:assert/strict");

const {
  runStructuredPrompt,
  setPromptRunnerStructuredInvokerForTests,
} = require("../dist/prompting/core/promptRunner");
const {
  openingCandidateTitlesPrompt,
} = require("../dist/prompting/prompts/novel/opening/candidateTitles.prompt");
const {
  titleGenerationPrompt,
} = require("../dist/prompting/prompts/helper/titleGeneration.prompt");
const {
  collectUniqueSuggestions,
} = require("../dist/services/title/titleGeneration.shared");
const {
  titleGenerationService,
} = require("../dist/services/title/TitleGenerationService");
const {
  assessChapterTitleDiversity,
  detectChapterTitleSurfaceFrame,
  getChapterTitleDiversityIssue,
  isBlockingChapterTitleQualityIssue,
} = require("../dist/services/novel/volume/chapterTitleDiversity");
const {
  createVolumeChapterListPrompt,
} = require("../dist/prompting/prompts/novel/volume/chapterList.prompts");
const {
  chapterTitleRepairPrompt,
} = require("../dist/prompting/prompts/novel/volume/chapterTitleRepair.prompt");
const {
  generateBeatChunkedChapterList,
} = require("../dist/services/novel/volume/volumeChapterListGeneration");
const {
  repairSavedChapterTitles,
} = require("../dist/services/novel/volume/chapterList/repairSavedChapterTitles");

const EMPTY_CONTEXT = {
  blocks: [],
  selectedBlockIds: [],
  droppedBlockIds: [],
  summarizedBlockIds: [],
  estimatedInputTokens: 0,
};

function createEnglishChapterListFixture(chapterCount = 6) {
  const volume = {
    id: "volume-en-1",
    novelId: "novel-en-1",
    sortOrder: 1,
    title: "Volume 1: Harbor of Ash",
    summary: "A coastal customs clerk uncovers forged manifests.",
    openingHook: "A dead courier signs the dock ledger.",
    mainPromise: "Expose the smuggling ring before the winter freeze.",
    primaryPressureSource: "The harbor syndicate controls the magistrates.",
    coreSellingPoint: "Forensic ledger work meets maritime intrigue.",
    escalationMode: "Each audited ship reveals a higher patron.",
    protagonistChange: "From cautious clerk to relentless investigator.",
    midVolumeRisk: "The warehouse burns with the witness inside.",
    climax: "Public confrontation at the customs auction.",
    payoffType: "Syndicate treasurer arrested in front of the guild.",
    nextVolumeHook: "A sealed letter points inland to the capital mint.",
    resetPoint: null,
    openPayoffs: [],
    status: "active",
    sourceVersionId: null,
    chapters: [],
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
  const beatSheet = {
    volumeId: volume.id,
    volumeSortOrder: 1,
    status: "generated",
    beats: [
      {
        key: "open_hook",
        label: "Opening Hook",
        summary: "Pin down the forged ledger and the syndicate's reach.",
        chapterSpanHint: `1-${chapterCount}章`,
        mustDeliver: ["forged manifest discovered", "first syndicate threat"],
      },
    ],
  };
  const document = {
    novelId: "novel-en-1",
    volumes: [volume],
    strategyPlan: null,
    critiqueReport: null,
    beatSheets: [beatSheet],
    rebalanceDecisions: [],
  };
  const workspace = {
    ...document,
    workspaceVersion: "v2",
    readiness: {
      canGenerateStrategy: true,
      canGenerateSkeleton: true,
      canGenerateBeatSheet: true,
      canGenerateChapterList: true,
      blockingReasons: [],
    },
    source: "volume",
    activeVersionId: null,
  };
  const novel = {
    writingLanguage: "en",
    title: "The Salt Ledger of Blackwater Pier",
    description: "An English maritime mystery.",
    targetAudience: "Readers of maritime mysteries",
    bookSellingPoint: "Every ledger entry hides a body.",
    competingFeel: "Atmospheric harbor intrigue",
    first30ChapterPromise: "Crack the first syndicate vault.",
    commercialTagsJson: "[]",
    estimatedChapterCount: chapterCount,
    narrativePov: "third_person",
    pacePreference: "steady",
    emotionIntensity: "medium",
    storyModePromptBlock: null,
    genre: { name: "Mystery" },
    characters: [],
  };
  return { document, workspace, volume, beatSheet, novel };
}

test("openingCandidateTitlesPrompt renders English guidance and accepts English book titles over 26 chars", async (t) => {
  const messages = openingCandidateTitlesPrompt.render({
    context: {
      mode: "brief",
      selectionMode: "primary",
      count: 4,
      brief: "A dockside customs clerk investigates a dead courier's forged ledger.",
      referenceTitle: "",
      novelTitle: "",
      currentTitle: "",
      genreName: "Maritime Mystery",
      genreDescription: "",
    },
    forceJson: false,
    retryReason: null,
  }, {
    ...EMPTY_CONTEXT,
    writingLanguage: "en",
  });

  const systemPrompt = String(messages[0].content);
  const humanPrompt = String(messages[1].content);
  assert.match(systemPrompt, /natural English/i);
  assert.doesNotMatch(systemPrompt, /《死者来报案》/);
  assert.match(humanPrompt, /2-8 words/);
  assert.doesNotMatch(humanPrompt, /2–26 字/);

  const longEnglishTitles = [
    {
      title: "The Salt Ledger of Blackwater Pier",
      style: "suspense",
      clickRate: 88,
      angle: "Forged harbor manifest conspiracy",
      reason: "Anchors the maritime mystery directly in the clerk's fatal discovery at Blackwater Pier.",
    },
    {
      title: "The Clockmaker's Last Debt to the Harbor",
      style: "literary",
      clickRate: 84,
      angle: "Unpaid debt driving the investigation",
      reason: "Pairs an evocative profession with a high-stakes obligation readers expect to see collected.",
    },
    {
      title: "Customs Clerk of the Dead Ships",
      style: "high_concept",
      clickRate: 91,
      angle: "Ordinary clerk auditing ghost vessels",
      reason: "Signals the protagonist's job and eerie premise in six concrete words.",
    },
    {
      title: "Ash Beneath the Harbor Auction",
      style: "conflict",
      clickRate: 82,
      angle: "Syndicate cover-up before the auction",
      reason: "Creates immediate tension around the public climax hinted by the pier fire.",
    },
  ];

  let attempts = 0;
  setPromptRunnerStructuredInvokerForTests(async () => {
    attempts += 1;
    if (attempts === 1) {
      // Simulate an LLM slipping into Chinese on the first attempt; must be rejected and retried.
      return {
        data: {
          namingMoment: "误用了中文书名",
          titles: [
            { title: "黑水码头的盐账", style: "suspense", clickRate: 88, angle: "港口悬疑", reason: "主角查账引出命案。" },
            { title: "死船海关官", style: "high_concept", clickRate: 86, angle: "反常职业", reason: "职业与死船形成反差。" },
            { title: "灰烬拍卖会", style: "conflict", clickRate: 82, angle: "公开对峙", reason: "冲突直接指向高潮。" },
            { title: "最后一份欠账", style: "literary", clickRate: 80, angle: "旧账追查", reason: "悬念自然展开。" },
          ],
          coverReason: "首选黑水码头的盐账",
          coverTitle: "黑水码头的盐账",
        },
        rawContent: "{}",
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: null,
      };
    }
    return {
      data: {
        namingMoment: "The clerk finds a dead courier's signature on the winter manifest.",
        titles: longEnglishTitles,
        coverReason: "The Salt Ledger of Blackwater Pier nails the forensic mystery hook immediately.",
        coverTitle: "The Clockmaker's Last Debt to the Harbor",
      },
      rawContent: "{}",
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: null,
    };
  });
  t.after(() => setPromptRunnerStructuredInvokerForTests());

  const result = await titleGenerationService.generateTitleIdeas({
    mode: "brief",
    selectionMode: "primary",
    brief: "A dockside customs clerk investigates a dead courier's forged ledger.",
    count: 4,
    writingLanguage: "en",
  });

  assert.equal(attempts, 2);
  assert.equal(result.titles.length, 4);
  assert.equal(result.titles[0].title, "The Clockmaker's Last Debt to the Harbor");
  assert.equal(result.titles[0].angle, "Unpaid debt driving the investigation");
  assert.match(result.titles[0].reason, /high-stakes obligation/);
});

test("collectUniqueSuggestions and titleGenerationPrompt respect English vs Chinese length caps", () => {
  const enMessages = titleGenerationPrompt.render({
    context: {
      mode: "brief",
      selectionMode: "pool",
      count: 6,
      brief: "An exiled archivist bargains with storm spirits.",
      referenceTitle: "",
      novelTitle: "",
      currentTitle: "",
      genreName: "Fantasy",
      genreDescription: "",
    },
    forceJson: true,
    retryReason: null,
  }, {
    ...EMPTY_CONTEXT,
    writingLanguage: "en",
  });

  const enSystem = String(enMessages[0].content);
  assert.match(enSystem, /2-8 words recommended, no more than 12 words and 90 characters/);
  assert.doesNotMatch(enSystem, /最长不超过 20 个字符/);

  const englishTitles = collectUniqueSuggestions([
    {
      title: "The Exiled Archivist Who Bargained With the Winter Storm",
      clickRate: 88,
      style: "high_concept",
      hookType: "direct_conflict",
      angle: "Archivist making dangerous storm bargains",
      reason: "Clearly states the protagonist's profession, exile status, and high-stakes magical bargain.",
    },
    {
      title: "被流放的档案馆管理员与风暴契约",
      clickRate: 95,
      style: "conflict",
      hookType: "identity_gap",
      angle: "中文标题应被过滤",
      reason: "中文标题不应进入英文书名池。",
    },
    {
      title: "This English Book Title Has Way Too Many Words To Ever Fit Nicely On Any Book Cover Anywhere",
      clickRate: 90,
      style: "literary",
      hookType: "rule_hook",
      angle: "Too many words",
      reason: "Should be dropped for exceeding 12 words.",
    },
  ], 3, [], {
    writingLanguage: "en",
    enforceFrameDiversity: false,
  });

  assert.deepEqual(
    englishTitles.map((item) => item.title),
    ["The Exiled Archivist Who Bargained With the Winter Storm"],
  );
  assert.equal(englishTitles[0].angle, "Archivist making dangerous storm bargains");

  const zhDropped = collectUniqueSuggestions([
    {
      title: "这是一个超过二十六个字符限制的超长中文网文标题测试用来验证原有中文规则未放松",
      clickRate: 88,
      style: "conflict",
      angle: "超长测试",
      reason: "应被中文上限拦截。",
    },
  ], 1);
  assert.equal(zhDropped.length, 0);
});

test("chapterTitleDiversity validates English chapter titles by word count and language while keeping Chinese rules intact", () => {
  const validEnglishTitles = [
    "The Ledger Behind the Locked Vault",
    "Ash on the Midnight Ferry",
    "Who Broke the Harbor Seal?",
    "Three Coins for a Dead Courier",
    "Smuggler's Bail at Low Tide",
    "Fire in the Customs Warehouse",
  ];

  assert.equal(assessChapterTitleDiversity(validEnglishTitles, "en"), null);
  assert.equal(detectChapterTitleSurfaceFrame("Shadow of the Courtyard", "en"), "of_phrase");
  assert.equal(detectChapterTitleSurfaceFrame("Who Broke the Harbor Seal?", "en"), "question_hook");

  const chineseInEnglish = assessChapterTitleDiversity([
    "黑水码头",
    "Ash on the Midnight Ferry",
  ], "en");
  assert.ok(chineseInEnglish);
  assert.equal(chineseInEnglish.severity, "blocking");
  assert.match(chineseInEnglish.issue, /语言不匹配/);
  assert.equal(isBlockingChapterTitleQualityIssue(chineseInEnglish.issue), true);

  const tooManyWords = assessChapterTitleDiversity([
    "The Customs Clerk Discovers a Forged Manifest Inside the Flooded Harbor Vault",
    "Ash on the Midnight Ferry",
  ], "en");
  assert.ok(tooManyWords);
  assert.equal(tooManyWords.severity, "blocking");
  assert.match(tooManyWords.issue, /章节标题过长/);

  const firstPersonEnglish = assessChapterTitleDiversity([
    "I Burned the Harbor Ledger",
    "Ash on the Midnight Ferry",
  ], "en");
  assert.ok(firstPersonEnglish);
  assert.equal(firstPersonEnglish.severity, "blocking");
  assert.match(firstPersonEnglish.issue, /第一人称/);

  const tooManyOfPhrases = assessChapterTitleDiversity([
    "Shadow of the Courtyard",
    "Ledger of the Harbor",
    "Ashes of the Pier",
    "Secret of the Vault",
    "Whisper of the Tide",
    "Fire on the Ferry",
  ], "en");
  assert.ok(tooManyOfPhrases);
  assert.equal(tooManyOfPhrases.severity, "severe");
  assert.match(tooManyOfPhrases.issue, /X of Y/);

  // Chinese strict 16-core-char limit remains unchanged.
  const zhLongIssue = getChapterTitleDiversityIssue([
    "龙须虎临阵反水，姜子牙的第一次收徒成了三界笑话",
    "断魂钉现",
  ]);
  assert.match(zhLongIssue, /章节标题过长/);
});

test("English chapter list generation renders English rules, avoids Chinese function-regex false failures, and retries Chinese titles", async (t) => {
  const { document, workspace, volume, beatSheet, novel } = createEnglishChapterListFixture(6);

  const prompt = createVolumeChapterListPrompt({
    targetChapterCount: 6,
    targetBeatKey: "open_hook",
    targetBeatLabel: "Opening Hook",
  });
  const rendered = prompt.render({
    novel,
    workspace,
    storyMacroPlan: null,
    strategyPlan: null,
    targetVolume: volume,
    targetBeatSheet: beatSheet,
    targetBeat: beatSheet.beats[0],
    targetBeatChapterCount: 6,
    targetChapterStartOrder: 1,
    targetChapterEndOrder: 6,
    nextAvailableChapterOrder: 1,
    previousBeatChapterSummary: null,
    preservedBeatChapterSummary: null,
    retryReason: null,
  }, {
    ...EMPTY_CONTEXT,
    writingLanguage: "en",
  });

  const systemPrompt = String(rendered[0].content);
  assert.match(systemPrompt, /NEVER output Chinese titles/);
  assert.match(systemPrompt, /no more than 8 words and 80 characters/);
  assert.doesNotMatch(systemPrompt, /核心字数不超过 16 个/);
  assert.doesNotMatch(systemPrompt, /四字动作，四字结果/);

  const englishChapters = [
    {
      beatKey: "open_hook",
      title: "The Ledger Behind the Locked Vault",
      summary: "Rowan breaks into the customs annex and uncovers a manifest signed by a courier buried three weeks ago.",
    },
    {
      beatKey: "open_hook",
      title: "Ash on the Midnight Ferry",
      summary: "Rowan shadows the ferryman across the channel and intercepts a coded cargo tally before the syndicate arrives.",
    },
    {
      beatKey: "open_hook",
      title: "Who Broke the Harbor Seal?",
      summary: "When the magistrate accuses Rowan of tampering, he forces an open recount that exposes a missing seal impression.",
    },
    {
      beatKey: "open_hook",
      title: "Three Coins for a Dead Courier",
      summary: "Rowan bribes the dock watch to recover the courier's oilskin satchel, drawing an ambush on the pier.",
    },
    {
      beatKey: "open_hook",
      title: "Smuggler's Bail at Low Tide",
      summary: "Cornered at the sluice gate, Rowan trades a decoy manifest for his witness's release while keeping the true ledger.",
    },
    {
      beatKey: "open_hook",
      title: "Fire in the Customs Warehouse",
      summary: "The syndicate torches the bond house to erase the audit trail, leaving Rowan with one surviving page and an open warrant.",
    },
  ];

  const requests = [];
  setPromptRunnerStructuredInvokerForTests(async (request) => {
    requests.push(request);
    if (requests.length === 1) {
      // Simulate Chinese chapter titles slipping through on attempt 1; semantic retry must fire and fix it.
      return {
        data: {
          beatKey: "open_hook",
          beatLabel: "Opening Hook",
          chapterCount: 6,
          chapters: englishChapters.map((chapter, index) => ({
            ...chapter,
            title: `黑水码头第${index + 1}夜`,
          })),
        },
        rawContent: "{}",
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: null,
      };
    }
    return {
      data: {
        beatKey: "open_hook",
        beatLabel: "Opening Hook",
        chapterCount: 6,
        chapters: englishChapters,
      },
      rawContent: "{}",
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: null,
    };
  });
  t.after(() => setPromptRunnerStructuredInvokerForTests());

  const generated = await generateBeatChunkedChapterList({
    document,
    novel,
    workspace,
    storyMacroPlan: null,
    options: {
      targetVolumeId: volume.id,
      writingLanguage: "en",
    },
    notifyPhase: async () => {},
  });

  assert.equal(requests.length, 2);
  const retryMessage = String(requests[1].messages.at(-1).content);
  assert.match(retryMessage, /natural English \(never Chinese\)/);
  assert.doesNotMatch(retryMessage, /核心字数不超过 16 个/);
  assert.deepEqual(
    generated.mergedDocument.volumes[0].chapters.map((chapter) => chapter.title),
    englishChapters.map((chapter) => chapter.title),
  );
});

test("chapterTitleRepairPrompt and repairSavedChapterTitles repair Chinese titles saved in an English volume", async (t) => {
  const repairMessages = chapterTitleRepairPrompt.render({
    issue: "Language mismatch",
    chapters: [{ chapterOrder: 1, title: "黑水码头", summary: "Rowan inspects the forged cargo manifest." }],
    reservedTitles: ["Ash on the Midnight Ferry"],
  }, {
    ...EMPTY_CONTEXT,
    writingLanguage: "en",
  });
  assert.match(String(repairMessages[0].content), /Rewrite the chapter titles in natural English/);

  const { document, volume } = createEnglishChapterListFixture(2);
  volume.chapters = [
    {
      id: "plan-ch-1",
      volumeId: volume.id,
      chapterOrder: 1,
      beatKey: "open_hook",
      title: "黑水码头的盐账",
      summary: "Rowan uncovers a forged cargo manifest in the customs annex.",
      payoffRefs: [],
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    },
    {
      id: "plan-ch-2",
      volumeId: volume.id,
      chapterOrder: 2,
      beatKey: "open_hook",
      title: "Ash on the Midnight Ferry",
      summary: "Rowan intercepts a coded tally on the midnight crossing.",
      payoffRefs: [],
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    },
  ];

  let repairCalls = 0;
  setPromptRunnerStructuredInvokerForTests(async (request) => {
    repairCalls += 1;
    assert.match(String(request.messages[0].content), /Rewrite the chapter titles in natural English/);
    return {
      data: {
        chapters: [
          { chapterOrder: 1, title: "The Ledger Behind the Locked Vault" },
        ],
      },
      rawContent: "{}",
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: null,
    };
  });
  t.after(() => setPromptRunnerStructuredInvokerForTests());

  const repaired = await repairSavedChapterTitles(document, volume, { writingLanguage: "en" });
  assert.equal(repairCalls, 1);
  assert.deepEqual(
    repaired.volumes[0].chapters.map((chapter) => chapter.title),
    ["The Ledger Behind the Locked Vault", "Ash on the Midnight Ferry"],
  );
});

test("chapterList postValidate preserves the 240-char Chinese summary cap while allowing longer English summaries", () => {
  const prompt = createVolumeChapterListPrompt({
    targetChapterCount: 1,
    targetBeatKey: "open_hook",
    targetBeatLabel: "开卷抓手",
  });

  const longZhSummary = "主角决定潜入旧仓库查账并反击对手后手。".repeat(16);
  assert.ok(Array.from(longZhSummary).length > 240);
  const parsedZh = prompt.outputSchema.parse({
    beatKey: "open_hook",
    beatLabel: "开卷抓手",
    chapterCount: 1,
    chapters: [{ beatKey: "open_hook", title: "夜探旧仓", summary: longZhSummary }],
  });
  assert.throws(
    () => prompt.postValidate(parsedZh, {}, { ...EMPTY_CONTEXT, writingLanguage: "zh-CN" }),
    /超过 240 字上限/,
  );

  const longEnSummary = "Rowan breaks into the flooded customs annex after midnight, confronts the bribed watchman over the forged winter manifest, secures the missing seal impression before the syndicate's runner arrives, and escapes across the fogbound pier with proof that implicates the harbor magistrate directly.";
  assert.ok(longEnSummary.length > 240 && longEnSummary.length <= 420);
  const parsedEn = prompt.outputSchema.parse({
    beatKey: "open_hook",
    beatLabel: "开卷抓手",
    chapterCount: 1,
    chapters: [{ beatKey: "open_hook", title: "The Ledger Behind the Lock", summary: longEnSummary }],
  });
  assert.doesNotThrow(
    () => prompt.postValidate(parsedEn, {}, { ...EMPTY_CONTEXT, writingLanguage: "en" }),
  );
});
