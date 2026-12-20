const test = require("node:test");
const assert = require("node:assert/strict");

const { getRegisteredPromptAsset } = require("../../dist/prompting/registry");
const { toJSONSchema } = require("zod");
const { bookEditAgentOutputSchema } = require("../../dist/prompting/prompts/novel/director/bookEditAgent.prompt");
const {
  resolveRawOutputToBookEditPlan,
  renderBookEditSnapshotText,
} = require("../../dist/app/director/bookEditAgent/snapshot");
const {
  addBookSteeringDirective,
  toggleBookSteeringDirective,
  removeBookSteeringDirective,
  formatActiveSteeringDirectivesForPrompt,
  STEERING_DIRECTIVES_ARTIFACT_TYPE,
} = require("../../dist/app/director/bookEditAgent/steeringDirectives");
const {
  enqueueBookEditBatch,
  cancelQueuedBookEditBatch,
  drainQueuedBookEditsWithExecutor,
  RetryableBookEditBoundaryError,
  BOOK_EDIT_QUEUE_ARTIFACT_TYPE,
} = require("../../dist/app/director/bookEditAgent/deferredQueue");
const {
  extractProseReviewItemsFromChapters,
} = require("../../dist/app/director/bookEditAgent/proseReviewHandoff");
const {
  executeBookEditResearchTools,
} = require("../../dist/app/director/bookEditAgent/researchTools");

function sampleSnapshot() {
  return {
    novelId: "novel-1",
    title: "霜城纪元",
    description: "海关小吏在封港夜发现一封亡人来信。",
    writingLanguage: "zh-CN",
    estimatedChapterCount: 20,
    bookContract: {
      readingPromise: "抽丝剥茧揭开港口走私网",
      protagonistFantasy: "靠账本推理以小博大",
      coreSellingPoint: "账本探案与港口博弈",
      chapter3Payoff: "抓出第一个内鬼",
      chapter10Payoff: "掀翻码头商会",
      chapter30Payoff: "揭露幕后总督",
      escalationLadder: "码头 -> 商会 -> 港督",
      relationshipMainline: "主角与女法医由猜忌到同盟",
      absoluteRedLines: "不降智\n不水日常",
    },
    world: {
      id: "world-1",
      name: "霜港盐政体系",
      source: "novel_world",
      fields: {
        title: "霜港盐政体系",
        summary: "封港令下的沿海通商口岸与盐引制度。",
        identity: "明清海港悬疑架空",
        tone: "冷峻克制、步步紧逼",
        coreConflict: "朝廷海禁与地方私港的利益撕裂",
        rulesSummary: "无盐引不得出海，私藏旧账按通匪论处。",
      },
      forces: [
        {
          id: "force-1",
          name: "码头商会",
          type: "商帮",
          summary: "掌控三个主要泊位的老牌航运商会。",
          baseOfPower: "仓场与船行行规",
          currentObjective: "掩盖去冬失踪货船的底单",
          pressure: "借停发粮票拿捏码头脚夫",
          leader: "周仓",
          narrativeRole: "前期主要施压对手",
        },
      ],
    },
    directives: [
      {
        id: "dir_existing",
        scope: "style",
        title: "克制内耗描写",
        content: "每章减少反复心理自白，优先用动作推进。",
        enabled: true,
        createdAt: "2026-12-06T00:00:00.000Z",
      },
    ],
    characters: [
      {
        id: "char-1",
        name: "林屿",
        fields: {
          role: "主角",
          storyFunction: "查账破局者",
          personality: "谨慎偏犹豫",
          background: "海关档案员",
          outerGoal: "查清亡父旧案",
          innerNeed: "敢于正面冲突",
          fear: "牵连妹妹",
          secret: "手里藏着半页真账",
          moralLine: "不牺牲无辜证人",
          appearance: "清瘦戴旧眼镜",
          voiceTexture: "语速慢、多反问",
          currentGoal: "核对第三号货船封条",
        },
      },
      {
        id: "char-2",
        name: "沈青",
        fields: {
          role: "核心配角",
          storyFunction: "巡检司守仓捕快",
          personality: "冷峻守规矩",
          background: "旧案遗孤",
          outerGoal: "翻查当年冤案",
          innerNeed: "找到可托付证据的同盟",
          fear: "越权连累同僚",
          secret: "私藏仓场旧档抄本",
          moralLine: "不滥用官权",
          appearance: "佩短刀着青衣",
          voiceTexture: "简短直接",
          currentGoal: "查验码头粮账",
        },
      },
    ],
    characterRelations: [
      {
        id: "rel-1",
        sourceCharacterId: "char-1",
        sourceCharacterName: "林屿",
        targetCharacterId: "char-2",
        targetCharacterName: "沈青",
        surfaceRelation: "账房与捕快",
        hiddenTension: "互相试探但彼此留后路",
        conflictSource: "官面规矩与私查手段冲突",
        secretAsymmetry: "林屿隐瞒了半张旧粮票",
        dynamicLabel: "互补互疑的查案搭档",
        nextTurnPoint: "对质仓库底单真伪",
      },
    ],
    volumes: [
      {
        id: "vol-1",
        order: 1,
        title: "第一卷 封港夜",
        fields: {
          title: "第一卷 封港夜",
          summary: "封港三天内查出走私账目。",
          mainPromise: "三日之内揪出内鬼",
          escalationMode: "层层加压",
          protagonistChange: "从旁观者变为布局者",
          climax: "拍卖场公开对质",
          nextVolumeHook: "信件指向京城银库",
        },
      },
    ],
    chapterPlans: [
      {
        planId: "plan-1",
        volumeId: "vol-1",
        chapterOrder: 1,
        hasWrittenProse: true,
        linkedChapterId: "ch-1",
        fields: {
          title: "雨夜封条",
          summary: "主角发现死人签字的货单。",
          purpose: "建立核心悬念",
          taskSheet: "完成货单异样发现",
          mustAvoid: "不要提前揭露幕后黑手",
        },
      },
      {
        planId: "plan-2",
        volumeId: "vol-1",
        chapterOrder: 2,
        hasWrittenProse: false,
        linkedChapterId: "ch-2",
        fields: {
          title: "旧账暗流",
          summary: "主角暗中核查旧档。",
          purpose: "推进调查",
          taskSheet: "查出旧船东名单",
          mustAvoid: "避免平铺直叙",
        },
      },
    ],
    writtenChapters: [
      { chapterId: "ch-1", order: 1, title: "雨夜封条", wordCount: 2600 },
    ],
    payoffs: [
      {
        id: "pay-1",
        title: "半张旧粮票",
        summary: "指向三年前失踪货船的经手人",
        scopeType: "book",
        currentStatus: "setup",
        targetStartChapterOrder: 5,
        targetEndChapterOrder: 10,
        statusReason: null,
      },
    ],
    resources: [
      {
        id: "res-1",
        name: "半张粮票",
        summary: "编号七字开头，夹在旧账册里",
        resourceType: "clue",
        narrativeFunction: "proof",
        status: "hidden",
        holderCharacterId: "char-1",
        holderCharacterName: "林屿",
        readerKnows: true,
        holderKnows: true,
      },
    ],
  };
}

test("bookEditAgentPrompt is registered and renders zh-CN and en instructions cleanly", () => {
  const asset = getRegisteredPromptAsset("novel.director.book_edit_agent", "v5");
  assert.ok(asset);
  const snapshotText = renderBookEditSnapshotText(sampleSnapshot());
  assert.match(snapshotText, /char-1/);
  assert.match(snapshotText, /hasWrittenProse=true/);
  assert.match(snapshotText, /hasWrittenProse=false/);

  const zhMessages = asset.render(
    { snapshotText, history: [], requestText: "把主角写得更果断。" },
    { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0, writingLanguage: "zh-CN" },
  );
  assert.match(String(zhMessages[0].content), /AI 改书助手/);

  const enMessages = asset.render(
    { snapshotText, history: [], requestText: "Make the protagonist sharper." },
    { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0, writingLanguage: "en" },
  );
  assert.match(String(enMessages[0].content), /Book Edit Assistant/);
  assert.match(String(enMessages[0].content), /natural English/i);
});

test("resolveRawOutputToBookEditPlan enriches authoritative diffs, drops invalid/no-op edits, and protects written chapters", () => {
  const snapshot = sampleSnapshot();
  const plan = resolveRawOutputToBookEditPlan({
    replyText: "已为你整理角色、未写章纲与持久纠偏指令的修改方案。",
    planSummary: "强化主角果断度并加快第 2 章冲突",
    operations: [
      {
        targetType: "character",
        characterId: "char-1",
        field: "personality",
        after: "冷静果断，善用信息差反制对手",
        reason: "按要求去掉犹豫感",
      },
      {
        // No-op should be filtered out
        targetType: "volume",
        volumeId: "vol-1",
        field: "climax",
        after: "拍卖场公开对质",
        reason: "无变化测试",
      },
      {
        // Unknown ID should be filtered out
        targetType: "character",
        characterId: "non-existent",
        field: "personality",
        after: "无效修改",
        reason: "应被过滤",
      },
      {
        // An explicit chapter plan edit has a separately reviewed prose impact
        targetType: "chapter_plan",
        planId: "plan-1",
        field: "summary",
        after: "试图改写已写第 1 章摘要",
        reason: "第 1 章主角语气需要与新性格呼应",
      },
      {
        // Unwritten chapter plan is allowed
        targetType: "chapter_plan",
        planId: "plan-2",
        field: "summary",
        after: "主角主动设局约见旧船东，当场逼出假账破绽。",
        reason: "让第 2 章冲突更主动直接",
      },
      {
        targetType: "steering_directive",
        action: "add",
        scope: "pacing",
        title: "加快前十章冲突频率",
        content: "每章至少出现一次正面交锋或关键筹码交换。",
        reason: "提升后续章节推进节奏",
      },
    ],
    writtenChapterImpacts: [],
  }, snapshot, "turn-1");

  assert.ok(plan);
  assert.equal(plan.operations.length, 4);
  assert.equal(plan.operations[0].targetType, "character");
  assert.equal(plan.operations[0].before, "谨慎偏犹豫");
  assert.equal(plan.operations[0].characterName, "林屿");

  assert.equal(plan.operations[1].targetType, "chapter_plan");
  assert.equal(plan.operations[1].planId, "plan-1");
  assert.equal(plan.operations[2].targetType, "chapter_plan");
  assert.equal(plan.operations[2].planId, "plan-2");
  assert.equal(plan.operations[2].before, "主角暗中核查旧档。");

  assert.equal(plan.operations[3].targetType, "steering_directive");
  assert.equal(plan.operations[3].action, "add");

  // The chapter plan is editable and prose review stays independently authorized.
  assert.equal(plan.writtenChapterImpacts.length, 1);
  assert.equal(plan.writtenChapterImpacts[0].chapterId, "ch-1");
  assert.equal(plan.writtenChapterImpacts[0].chapterOrder, 1);
});

test("steering directives persist versioned protected artifacts and format cleanly for zh-CN and en prompts", async () => {
  const rows = [];
  const mockDb = {
    directorNextArtifact: {
      async findFirst({ where }) {
        const matched = rows
          .filter(r => r.novelId === where.novelId && r.type === where.type && r.scope === where.scope)
          .sort((a, b) => b.version - a.version);
        return matched[0] ?? null;
      },
      async create({ data }) {
        rows.push(data);
        return data;
      },
    },
  };

  const added = await addBookSteeringDirective("novel-1", {
    scope: "pacing",
    title: "加快冲突",
    content: "每章必须出现明确的利益冲突与新筹码。",
    sourceTurnId: "turn-1",
  }, mockDb);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, STEERING_DIRECTIVES_ARTIFACT_TYPE);
  assert.equal(rows[0].protectedUserContent, true);
  assert.equal(rows[0].version, 1);

  const zhBlock = formatActiveSteeringDirectivesForPrompt(added.directives, "zh-CN");
  assert.match(zhBlock, /作者后续创作纠偏指令/);
  assert.match(zhBlock, /加快冲突/);

  const enBlock = formatActiveSteeringDirectivesForPrompt(added.directives, "en");
  assert.match(enBlock, /Author Steering Directives/);
  assert.match(enBlock, /\[Pacing\]/);

  const toggled = await toggleBookSteeringDirective("novel-1", added.directive.id, false, mockDb);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].version, 2);
  assert.equal(formatActiveSteeringDirectivesForPrompt(toggled, "zh-CN"), null);

  const removed = await removeBookSteeringDirective("novel-1", added.directive.id, mockDb);
  assert.equal(removed.length, 0);
  assert.equal(rows[2].version, 3);
});

test("resolveRawOutputToBookEditPlan enriches world, world_force, and character_create operations", () => {
  const snapshot = sampleSnapshot();
  const snapshotText = renderBookEditSnapshotText(snapshot);
  assert.match(snapshotText, /world-1/);
  assert.match(snapshotText, /霜港盐政体系/);
  assert.match(snapshotText, /force-1/);
  assert.match(snapshotText, /码头商会/);

  const plan = resolveRawOutputToBookEditPlan({
    replyText: "已为你新增灰色势力脏街、代表人物麻五并收紧核心规则。",
    planSummary: "引入脏街势力与麻五并增强规则压迫感",
    operations: [
      {
        targetType: "world",
        worldId: "world-1",
        field: "rulesSummary",
        after: "无盐引不得出海，私藏旧账连坐同船三户。",
        reason: "提高主角藏匿账本的生死风险",
      },
      {
        targetType: "world_force",
        action: "add",
        worldId: "world-1",
        name: "脏街",
        forceType: "灰色势力",
        summary: "底层消息与赃物集散地，只认钱与把柄。",
        baseOfPower: "赌坊、当铺与私盐脚行网络",
        currentObjective: "低价收拢官仓流出的真账与船号",
        pressure: "拿欠债与把柄反制来交易的人",
        leader: "麻五",
        narrativeRole: "主角查账的灰色情报渠道与风险来源",
        reason: "按要求在雨城增加一股灰色势力",
      },
      {
        targetType: "character_create",
        name: "麻五",
        role: "配角",
        storyFunction: "脏街情报中间人",
        personality: "精明圆滑、不见兔子不撒鹰",
        background: "脏街当铺兼赌坊掌事",
        outerGoal: "借粮账风波抬高消息筹码",
        currentGoal: "摸清林屿手里的底单真假",
        secret: "曾经手失踪旧船的销赃单",
        voiceTexture: "笑里藏刀，爱用市井算盘黑话",
        reason: "为脏街提供可出场的具体代表人物",
      },
      {
        // Duplicate existing character name should be dropped
        targetType: "character_create",
        name: "林屿",
        role: "主角",
        storyFunction: "",
        personality: "",
        background: "",
        outerGoal: "",
        currentGoal: "",
        secret: "",
        voiceTexture: "",
        reason: "重名应被过滤",
      },
      {
        // Unknown worldId should be dropped
        targetType: "world",
        worldId: "world-999",
        field: "tone",
        after: "轻松日常",
        reason: "应被过滤",
      },
    ],
    writtenChapterImpacts: [],
  }, snapshot, "turn-world");

  assert.ok(plan);
  assert.equal(plan.operations.length, 3);
  assert.equal(plan.operations[0].targetType, "world");
  assert.equal(plan.operations[0].worldName, "霜港盐政体系");
  assert.equal(plan.operations[0].before, "无盐引不得出海，私藏旧账按通匪论处。");
  assert.equal(plan.operations[0].after, "无盐引不得出海，私藏旧账连坐同船三户。");

  assert.equal(plan.operations[1].targetType, "world_force");
  assert.equal(plan.operations[1].action, "add");
  assert.equal(plan.operations[1].name, "脏街");
  assert.equal(plan.operations[1].leader, "麻五");

  assert.equal(plan.operations[2].targetType, "character_create");
  assert.equal(plan.operations[2].name, "麻五");
});

test("deferredQueue enqueues, cancels, and drains queued edits in FIFO order with error isolation", async () => {
  const rows = [];
  const mockDb = {
    directorNextArtifact: {
      async findFirst({ where }) {
        const matched = rows
          .filter(r => r.novelId === where.novelId && r.type === where.type && r.scope === where.scope)
          .sort((a, b) => b.version - a.version);
        return matched[0] ?? null;
      },
      async create({ data }) {
        rows.push(data);
        return data;
      },
    },
  };

  const sampleOp = (id) => ({
    id,
    targetType: "world",
    worldId: "world-1",
    worldName: "霜港盐政体系",
    field: "tone",
    label: "基调与氛围",
    before: "冷峻克制、步步紧逼",
    after: "阴郁紧绷、步步杀机",
    reason: "强化氛围",
  });

  const first = await enqueueBookEditBatch("novel-1", {
    turnId: "turn-a",
    summary: "第一批世界观调整",
    operations: [sampleOp("op-1")],
  }, mockDb);
  await new Promise(resolve => setTimeout(resolve, 5));
  const second = await enqueueBookEditBatch("novel-1", {
    turnId: "turn-b",
    summary: "第二批冲突测试",
    operations: [sampleOp("op-2")],
  }, mockDb);
  const third = await enqueueBookEditBatch("novel-1", {
    turnId: "turn-c",
    summary: "第三批待取消",
    operations: [sampleOp("op-3")],
  }, mockDb);

  assert.equal(rows[0].type, BOOK_EDIT_QUEUE_ARTIFACT_TYPE);
  assert.equal(rows[0].protectedUserContent, true);

  await cancelQueuedBookEditBatch("novel-1", third.batch.id, mockDb);

  const executedOrder = [];
  const drained = await drainQueuedBookEditsWithExecutor("novel-1", async batch => {
    executedOrder.push(batch.id);
    if (batch.id === second.batch.id) {
      throw new Error("模拟并发保存冲突");
    }
  }, mockDb);

  assert.deepEqual(executedOrder, [first.batch.id, second.batch.id]);
  assert.deepEqual(drained.appliedBatchIds, [first.batch.id]);
  assert.deepEqual(drained.failedBatchIds, [second.batch.id]);

  const byId = new Map(drained.batches.map(b => [b.id, b]));
  assert.equal(byId.get(first.batch.id).status, "applied");
  assert.equal(byId.get(second.batch.id).status, "failed");
  assert.match(byId.get(second.batch.id).error, /模拟并发保存冲突/);
  assert.equal(byId.get(third.batch.id).status, "cancelled");
});

test("extractProseReviewItemsFromChapters prioritizes paragraphs matching quoted terms and falls back safely", () => {
  const chapters = [
    {
      id: "ch-1",
      order: 1,
      title: "雨夜封条",
      content: [
        "封港令颁布的第三夜，码头漆黑一片。",
        "林屿蹲在货箱后，摸出那张写着「半页真账」的旧纸。",
        "远处传来巡防营的铜锣声。",
        "他想起去年冬天妹妹生病时也是这样的雨夜。",
      ].join("\n\n"),
    },
    {
      id: "ch-2",
      order: 2,
      title: "旧账暗流",
      content: "第一段叙述开场。\n\n第二段展开交锋。",
    },
  ];

  const items = extractProseReviewItemsFromChapters([
    {
      chapterId: "ch-1",
      chapterOrder: 1,
      chapterTitle: "雨夜封条",
      reason: "第 1 章提到了「半页真账」，需同步核对设定变更。",
    },
    {
      chapterId: "ch-2",
      chapterOrder: 2,
      chapterTitle: "旧账暗流",
      reason: "整体语气需要更果断。",
    },
  ], chapters);

  assert.equal(items.length, 3);
  // Chapter 1 matched paragraph #2 directly via quoted term 「半页真账」
  assert.equal(items[0].chapterId, "ch-1");
  assert.equal(items[0].paragraph, 2);
  assert.match(items[0].before, /半页真账/);
  assert.equal(items[0].key, "book-edit:ch-1:2");

  // Chapter 2 had no quoted terms, so fell back to paragraphs 1 and 2
  assert.equal(items[1].chapterId, "ch-2");
  assert.equal(items[1].paragraph, 1);
  assert.equal(items[2].chapterId, "ch-2");
  assert.equal(items[2].paragraph, 2);
});

test("bookEditResearchPrompt is registered and executeBookEditResearchTools gathers prose, ledgers, relations, and fallback memory search", async () => {
  const asset = getRegisteredPromptAsset("novel.director.book_edit_research", "v1");
  assert.ok(asset);
  const zhMsgs = asset.render(
    { snapshotText: "测试快照", history: [], requestText: "帮我检查第 1 章正文和伏笔有没有矛盾。" },
    { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0, writingLanguage: "zh-CN" },
  );
  assert.match(String(zhMsgs[0].content), /只读查证规划器/);

  const enMsgs = asset.render(
    { snapshotText: "Snapshot", history: [], requestText: "Check chapter 1 continuity." },
    { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0, writingLanguage: "en" },
  );
  assert.match(String(enMsgs[0].content), /Research Planner/);

  const mockDb = {
    chapter: {
      async findMany({ where }) {
        const all = [
          {
            id: "ch-1",
            order: 1,
            title: "雨夜封条",
            content: "林屿拨动算盘，核对三船粮账。\n\n他在账簿夹层里摸到半张盖着官印的旧粮票。",
          },
        ];
        if (where.order?.in) {
          return all.filter(c => where.order.in.includes(c.order));
        }
        return all;
      },
    },
    characterRelation: {
      async findMany() {
        return [
          {
            sourceCharacter: { name: "林屿" },
            targetCharacter: { name: "沈青" },
            surfaceRelation: "账房与捕快",
            hiddenTension: "互相试探但彼此留后路",
            conflictSource: "官面规矩与私查手段冲突",
            secretAsymmetry: "林屿隐瞒了半张旧粮票",
            dynamicLabel: "谨慎合作",
            nextTurnPoint: "对质仓库底单真伪",
          },
        ];
      },
    },
  };

  const mockReadLedgers = async () => ({
    novelId: "novel-1",
    payoffs: [
      {
        id: "pay-1",
        title: "半张旧粮票",
        summary: "指向三年前失踪货船的经手人",
        currentStatus: "overdue",
        targetStartChapterOrder: 2,
        targetEndChapterOrder: 4,
      },
    ],
    resources: [
      {
        id: "res-1",
        name: "残缺粮账草纸",
        status: "hidden",
        holderCharacterName: "林屿",
        ownerName: "林屿",
        summary: "记录了差出三石的原始明细",
      },
    ],
    resourceEvents: [],
    pendingResources: [],
    warnings: [],
  });

  const result = await executeBookEditResearchTools(
    "novel-1",
    [
      { tool: "read_chapter_prose", chapterOrders: [1], focus: "粮票" },
      { tool: "read_foreshadowing_and_resources", statusFilter: "overdue" },
      { tool: "read_character_relations", characterNames: ["林屿"] },
      { tool: "search_book_memory", query: "官印 旧粮票" },
    ],
    "zh-CN",
    {
      db: mockDb,
      readLedgers: mockReadLedgers,
      searchRag: async () => [], // Verify fallback to chapter prose scan
    },
  );

  assert.equal(result.sources.length, 4);
  assert.match(result.contextText, /雨夜封条/);
  assert.match(result.contextText, /半张旧粮票/);
  assert.match(result.contextText, /已逾期/);
  assert.match(result.contextText, /隐秘未公开/);
  assert.doesNotMatch(result.contextText, /状态：hidden/);
  assert.match(result.contextText, /残缺粮账草纸/);
  assert.match(result.contextText, /林屿 ↔ 沈青/);
  assert.match(result.contextText, /全书检索结果/);

  // Even with 0 operations, inspectedSources should be preserved on the plan for UI evidence chips
  const diagnosticPlan = resolveRawOutputToBookEditPlan({
    replyText: "我查阅了第 1 章正文与伏笔台账，发现「半张旧粮票」伏笔已逾期未推进。",
    planSummary: "",
    operations: [],
    writtenChapterImpacts: [],
  }, sampleSnapshot(), "turn-diag", result.sources);

  assert.ok(diagnosticPlan);
  assert.equal(diagnosticPlan.operations.length, 0);
  assert.equal(diagnosticPlan.inspectedSources.length, 4);
});

test("resolveRawOutputToBookEditPlan enriches character_relation edits and validates suggestedActions", () => {
  const snapshot = sampleSnapshot();
  const snapshotText = renderBookEditSnapshotText(snapshot);
  assert.match(snapshotText, /rel-1/);
  assert.match(snapshotText, /林屿 ↔ 沈青/);

  const plan = resolveRawOutputToBookEditPlan({
    replyText: "已为你整理林屿与沈青的关系升级方案，并准备好后续快捷动作。",
    planSummary: "升级林屿与沈青为暗中结盟并准备续写",
    operations: [
      {
        targetType: "character_relation",
        action: "update",
        relationId: "rel-1",
        sourceCharacterId: "char-1",
        targetCharacterId: "char-2",
        surfaceRelation: "账房与捕快（明面公事公办）",
        hiddenTension: "以不点破的交换彼此传递线索",
        conflictSource: "职责边界与查案风险拉扯",
        secretAsymmetry: "双方仍各自保留最后底牌",
        dynamicLabel: "暗中结盟的互补搭档",
        nextTurnPoint: "第 10 章渡口现场暗中递页码",
        reason: "将两人关系提前推进至暗中结盟",
      },
      {
        // Self-relation should be dropped
        targetType: "character_relation",
        action: "add",
        sourceCharacterId: "char-1",
        targetCharacterId: "char-1",
        surfaceRelation: "无效关系",
        reason: "应被过滤",
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [
      {
        kind: "start_chapter_writing",
        fromChapter: 5,
        toChapter: 7,
        driver: "assisted",
        label: "启动续写第 5–7 章",
        reason: "按新关系走向继续推进后续三章",
      },
      {
        kind: "open_character_rename",
        characterId: "char-1",
        suggestedNewName: "林仲衡",
        label: "前往「林屿」安全改名",
        reason: "进入角色安全改名流程统一替换称呼",
      },
      {
        // Invalid characterId should be dropped
        kind: "open_character_rename",
        characterId: "missing-char",
        label: "无效改名",
        reason: "应被过滤",
      },
    ],
  }, snapshot, "turn-phase4");

  assert.ok(plan);
  assert.equal(plan.operations.length, 1);
  assert.equal(plan.operations[0].targetType, "character_relation");
  assert.equal(plan.operations[0].action, "update");
  assert.equal(plan.operations[0].relationId, "rel-1");
  assert.equal(plan.operations[0].dynamicLabel, "暗中结盟的互补搭档");
  assert.match(plan.operations[0].before, /互补互疑的查案搭档/);

  assert.equal(plan.suggestedActions.length, 2);
  assert.equal(plan.suggestedActions[0].kind, "start_chapter_writing");
  assert.equal(plan.suggestedActions[0].fromChapter, 5);
  assert.equal(plan.suggestedActions[0].toChapter, 7);
  assert.equal(plan.suggestedActions[1].kind, "open_character_rename");
  assert.equal(plan.suggestedActions[1].characterName, "林屿");
});

test("deferredQueue keeps batches queued on retryable boundary errors and succeeds on next drain", async () => {
  const rows = [];
  const mockDb = {
    directorNextArtifact: {
      async findFirst({ where }) {
        const matched = rows
          .filter(r => r.novelId === where.novelId && r.type === where.type && r.scope === where.scope)
          .sort((a, b) => b.version - a.version);
        return matched[0] ?? null;
      },
      async create({ data }) {
        rows.push(data);
        return data;
      },
    },
  };

  const op = (id) => ({
    id,
    targetType: "world",
    worldId: "world-1",
    worldName: "霜港盐政体系",
    field: "tone",
    label: "世界基调",
    before: "冷峻克制",
    after: "阴郁紧绷",
    reason: "强化氛围",
  });

  const batch1 = await enqueueBookEditBatch("novel-1", {
    turnId: "turn-1",
    summary: "第一批改书约",
    operations: [op("op-1")],
  }, mockDb);
  await new Promise(resolve => setTimeout(resolve, 5));
  const batch2 = await enqueueBookEditBatch("novel-1", {
    turnId: "turn-2",
    summary: "第二批因后台同步暂缓",
    operations: [op("op-2")],
  }, mockDb);

  // First drain: batch1 succeeds, batch2 hits a transient side-effect sync boundary error
  let pass = 1;
  const firstDrain = await drainQueuedBookEditsWithExecutor("novel-1", async batch => {
    if (pass === 1 && batch.id === batch2.batch.id) {
      throw new RetryableBookEditBoundaryError("本书资料仍在后台同步，将在下次安全边界重试。");
    }
  }, mockDb);

  assert.deepEqual(firstDrain.appliedBatchIds, [batch1.batch.id]);
  assert.deepEqual(firstDrain.failedBatchIds, []);
  assert.deepEqual(firstDrain.deferredBatchIds, [batch2.batch.id]);
  const afterFirst = new Map(firstDrain.batches.map(b => [b.id, b]));
  assert.equal(afterFirst.get(batch1.batch.id).status, "applied");
  assert.equal(afterFirst.get(batch2.batch.id).status, "queued");

  // Second drain after sync finishes: batch2 is retried and applied cleanly
  pass = 2;
  const secondDrain = await drainQueuedBookEditsWithExecutor("novel-1", async () => {}, mockDb);
  assert.deepEqual(secondDrain.appliedBatchIds, [batch2.batch.id]);
  assert.deepEqual(secondDrain.failedBatchIds, []);
  assert.deepEqual(secondDrain.deferredBatchIds, []);
  const afterSecond = new Map(secondDrain.batches.map(b => [b.id, b]));
  assert.equal(afterSecond.get(batch2.batch.id).status, "applied");
});

test("resolveRawOutputToBookEditPlan enriches ledger edits and unwritten outline structure/replan while protecting written chapters", () => {
  const snapshot = sampleSnapshot();
  snapshot.chapterPlans.push({
    planId: "plan-3",
    volumeId: "vol-1",
    chapterOrder: 3,
    hasWrittenProse: false,
    linkedChapterId: "ch-3",
    fields: {
      title: "夜探仓场",
      summary: "潜入三号仓查核实货。",
      purpose: "升级冲突",
      taskSheet: "查出假封条",
      mustAvoid: "不要提前抓捕幕后人",
    },
  });

  const snapshotText = renderBookEditSnapshotText(snapshot);
  assert.match(snapshotText, /pay-1/);
  assert.match(snapshotText, /res-1/);

  const plan = resolveRawOutputToBookEditPlan({
    replyText: "已为你更新道具与伏笔台账，并重排未写第 2–3 章大纲。",
    planSummary: "同步粮票台账状态并重排第 2–3 章大纲",
    operations: [
      {
        targetType: "payoff_ledger",
        action: "update",
        ledgerId: "pay-1",
        title: "半张旧粮票",
        summary: "票面编号七拾玖，与渡口船号互相印证",
        scopeType: "book",
        currentStatus: "pending_payoff",
        targetStartChapterOrder: 6,
        targetEndChapterOrder: 10,
        statusReason: "第 3 章已由沈青知晓，进入待回收阶段",
        reason: "补齐编号信息并更新回收阶段",
      },
      {
        targetType: "resource_ledger",
        action: "update",
        resourceId: "res-1",
        name: "半张粮票",
        summary: "沈青已知其存在，成为两人暗中交换的筹码",
        resourceType: "clue",
        narrativeFunction: "proof",
        status: "available",
        holderCharacterId: "char-1",
        readerKnows: true,
        holderKnows: true,
        reason: "同步正文事实，将隐秘状态改为已公开",
      },
      {
        // Unsafe insert at order 1 (written chapter) must be rejected
        targetType: "chapter_plan_structure",
        action: "insert",
        volumeId: "vol-1",
        chapterOrder: 1,
        title: "非法前置章",
        summary: "不应允许",
        purpose: "",
        taskSheet: "",
        mustAvoid: "",
        reason: "保护测试",
      },
      {
        // Safe insert at order 4 (after maxWrittenOrder=1)
        targetType: "chapter_plan_structure",
        action: "insert",
        volumeId: "vol-1",
        chapterOrder: 4,
        title: "脏街换账",
        summary: "主角赴脏街换取失踪船东线索。",
        purpose: "引入灰色势力",
        taskSheet: "完成与麻五的首次交易",
        mustAvoid: "避免无代价白送情报",
        reason: "插入脏街登场章",
      },
      {
        // Unsafe replan overlapping written chapter 1 must be rejected
        targetType: "outline_range_replan",
        volumeId: "vol-1",
        fromChapterOrder: 1,
        toChapterOrder: 2,
        chapters: [
          { title: "篡改第1章", summary: "不应允许", purpose: "", taskSheet: "", mustAvoid: "" },
        ],
        reason: "保护测试",
      },
      {
        // Safe replan on unwritten chapters 2-3 (even if volumeId is slightly mistyped, chapterOrder resolves owning volume)
        targetType: "outline_range_replan",
        volumeId: "wrong-vol-id-alias",
        fromChapterOrder: 2,
        toChapterOrder: 3,
        chapters: [
          { title: "旧账暗流·新版", summary: "主动约见旧船东逼出破绽。", purpose: "加速冲突", taskSheet: "", mustAvoid: "" },
          { title: "渡口对质·新版", summary: "联手沈青在渡口拦截换单。", purpose: "形成暗盟", taskSheet: "", mustAvoid: "" },
        ],
        reason: "按暗盟主线重排第 2–3 章",
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  }, snapshot, "turn-stage1");

  assert.ok(plan);
  assert.equal(plan.operations.length, 4);
  assert.equal(plan.operations[0].targetType, "payoff_ledger");
  assert.equal(plan.operations[0].currentStatus, "pending_payoff");
  assert.match(plan.operations[0].before, /已埋设/);

  assert.equal(plan.operations[1].targetType, "resource_ledger");
  assert.equal(plan.operations[1].status, "available");
  assert.equal(plan.operations[1].holderCharacterName, "林屿");
  assert.match(plan.operations[1].before, /隐秘未公开/);

  assert.equal(plan.operations[2].targetType, "chapter_plan_structure");
  assert.equal(plan.operations[2].action, "insert");
  assert.equal(plan.operations[2].chapterOrder, 4);

  assert.equal(plan.operations[3].targetType, "outline_range_replan");
  assert.equal(plan.operations[3].fromChapterOrder, 2);
  assert.equal(plan.operations[3].toChapterOrder, 3);
  assert.equal(plan.operations[3].chapters.length, 2);
  assert.match(plan.operations[3].before, /第 2 章《旧账暗流》/);
  assert.match(plan.operations[3].before, /第 3 章《夜探仓场》/);
});

test("bookEditAgentOutputSchema serializes to JSON Schema and accepts null optional fields and fromChapter/toChapter aliases", () => {
  const jsonSchema = toJSONSchema(bookEditAgentOutputSchema);
  assert.ok(jsonSchema && typeof jsonSchema === "object");

  const parsed = bookEditAgentOutputSchema.parse({
    replyText: "已整理第 2–3 章重排方案。",
    planSummary: "重排第 2–3 章",
    operations: [
      {
        targetType: "outline_range_replan",
        volumeId: null,
        fromChapter: 2,
        toChapter: 3,
        chapters: [
          { title: "暗巷交底", summary: "主角夜访脏街。", purpose: null, taskSheet: null, mustAvoid: null },
          { title: "渡口换单", summary: "沈青暗中留号。", purpose: "形成暗盟", taskSheet: null, mustAvoid: null },
        ],
        reason: "按脏街暗盟主线重排",
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  });

  const snapshot = sampleSnapshot();
  snapshot.chapterPlans.push({
    planId: "plan-3",
    volumeId: "vol-1",
    chapterOrder: 3,
    hasWrittenProse: false,
    linkedChapterId: "ch-3",
    fields: { title: "夜探仓场", summary: "旧摘要", purpose: "", taskSheet: "", mustAvoid: "" },
  });

  const plan = resolveRawOutputToBookEditPlan(parsed, snapshot, "turn-null-safe");
  assert.ok(plan);
  assert.equal(plan.operations.length, 1);
  assert.equal(plan.operations[0].targetType, "outline_range_replan");
  assert.equal(plan.operations[0].volumeId, "vol-1");
  assert.equal(plan.operations[0].fromChapterOrder, 2);
  assert.equal(plan.operations[0].toChapterOrder, 3);
  assert.equal(plan.operations[0].chapters[0].purpose, "");
});

test("ledger updates preserve omitted enum fields and outline-bound novels guard slot-shifting and locked-field ops", () => {
  const snapshot = sampleSnapshot();
  snapshot.hasOutlineBinding = true;
  snapshot.preservedChapterFields = {
    "plan-2": ["title", "summary"],
  };
  snapshot.totalPayoffCount = 40;
  snapshot.chapterPlans.push({
    planId: "plan-3",
    volumeId: "vol-1",
    chapterOrder: 3,
    hasWrittenProse: false,
    linkedChapterId: "ch-3",
    fields: { title: "夜探仓场", summary: "旧摘要", purpose: "", taskSheet: "", mustAvoid: "" },
  });

  const snapshotText = renderBookEditSnapshotText(snapshot);
  assert.match(snapshotText, /槽位与保留字段保护/);
  assert.match(snapshotText, /lockedFields=\[title,summary\]/);
  assert.match(snapshotText, /共 40 条/);

  const parsed = bookEditAgentOutputSchema.parse({
    replyText: "更新台账说明并微调未锁定任务单。",
    planSummary: "保护性更新",
    operations: [
      {
        targetType: "payoff_ledger",
        action: "update",
        ledgerId: "pay-1",
        title: "半张旧粮票",
        summary: "仅补充线索细节，不改状态与作用域",
        reason: "补充说明",
      },
      {
        targetType: "resource_ledger",
        action: "update",
        resourceId: "res-1",
        name: "半张粮票",
        summary: "仅补充线索细节，不改状态与类型",
        reason: "补充说明",
      },
      {
        // Locked chapter title on bound novel must be dropped
        targetType: "chapter_plan",
        planId: "plan-2",
        field: "title",
        after: "强改锁定标题",
        reason: "测试拦截锁定字段",
      },
      {
        // Unlocked chapter taskSheet on bound novel is allowed
        targetType: "chapter_plan",
        planId: "plan-2",
        field: "taskSheet",
        after: "补充查账细节与对抗节奏",
        reason: "允许修改未锁定任务单",
      },
      {
        // Must be dropped on outline-bound novel
        targetType: "chapter_plan_structure",
        action: "insert",
        volumeId: "vol-1",
        chapterOrder: 4,
        title: "新增章节",
        summary: "测试拦截",
        reason: "受槽位保护",
      },
      {
        // Replan touching chapter with lockedFields must be dropped on outline-bound novel
        targetType: "outline_range_replan",
        volumeId: "vol-1",
        fromChapterOrder: 2,
        toChapterOrder: 3,
        chapters: [
          { title: "旧账暗流·新", summary: "新摘要一" },
          { title: "夜探仓场·新", summary: "新摘要二" },
        ],
        reason: "测试拦截含锁定字段重排",
      },
      {
        // Same-count replan on chapter 3 ONLY (no lockedFields) is allowed
        targetType: "outline_range_replan",
        volumeId: "vol-1",
        fromChapterOrder: 3,
        toChapterOrder: 3,
        chapters: [
          { title: "夜探仓场·新版", summary: "未锁定章节允许同章数就地重排" },
        ],
        reason: "未锁定章节同章数重排",
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  });

  const plan = resolveRawOutputToBookEditPlan(parsed, snapshot, "turn-guards");
  assert.ok(plan);
  assert.equal(plan.operations.length, 4);

  const payoffOp = plan.operations[0];
  assert.equal(payoffOp.targetType, "payoff_ledger");
  assert.equal(payoffOp.scopeType, undefined);
  assert.equal(payoffOp.currentStatus, undefined);

  const resourceOp = plan.operations[1];
  assert.equal(resourceOp.targetType, "resource_ledger");
  assert.equal(resourceOp.resourceType, undefined);
  assert.equal(resourceOp.narrativeFunction, undefined);
  assert.equal(resourceOp.status, undefined);

  const taskSheetOp = plan.operations[2];
  assert.equal(taskSheetOp.targetType, "chapter_plan");
  assert.equal(taskSheetOp.field, "taskSheet");

  const replanOp = plan.operations[3];
  assert.equal(replanOp.targetType, "outline_range_replan");
  assert.equal(replanOp.fromChapterOrder, 3);
  assert.equal(replanOp.toChapterOrder, 3);
  assert.equal(replanOp.chapters.length, 1);
});

test("an outline-bound book suggests only its next eligible chapter", () => {
  const snapshot = sampleSnapshot();
  snapshot.hasOutlineBinding = true;
  snapshot.estimatedChapterCount = 3;
  const launch = (fromChapter, toChapter) => ({
    kind: "start_chapter_writing", fromChapter, toChapter, driver: "autopilot", label: "续写", reason: "继续故事",
  });
  const plan = resolveRawOutputToBookEditPlan({
    replyText: "已核对下一章", planSummary: "下一章准备", operations: [], writtenChapterImpacts: [],
    suggestedActions: [launch(3, 3), launch(2, 5), launch(2, 2), launch(1, 1)],
  }, snapshot, "turn-outline-single");
  assert.equal(plan.suggestedActions.length, 1);
  assert.equal(plan.suggestedActions[0].fromChapter, 2);
  assert.equal(plan.suggestedActions[0].toChapter, 2);
  assert.equal(plan.suggestedActions[0].driver, "assisted");
});

test("character_create preserves castRole/gender/relationToProtagonist and links same-turn character_relation ops with dependsOn", () => {
  const snapshot = sampleSnapshot();
  const parsed = bookEditAgentOutputSchema.parse({
    replyText: "已为新登场的易中海与贾张氏补充角色档案与核心关系线。",
    planSummary: "新增两位角色并建立关系连线",
    operations: [
      {
        targetType: "character_create",
        clientOpKey: "new_yidaye",
        name: "易中海",
        role: "四合院一大爷",
        castRole: "pressure_source",
        gender: "male",
        relationToProtagonist: "道德施压与利益绑定",
        storyFunction: "用规矩和养老算计牵制主角",
        personality: "表面公道，实则精于算计",
        reason: "补齐四合院权力核心人物",
      },
      {
        targetType: "character_create",
        clientOpKey: "new_jiazhangshi",
        name: "贾张氏",
        role: "贾家老太太",
        castRole: "foil",
        gender: "female",
        relationToProtagonist: "反复占便宜的邻里矛盾源",
        storyFunction: "不断制造院内摩擦与道德绑架",
        reason: "补齐院内日常冲突制造者",
      },
      {
        targetType: "character_relation",
        action: "add",
        sourceCharacterId: "char-1",
        targetCharacterId: "new_yidaye",
        surfaceRelation: "院里长辈与小辈",
        hiddenTension: "表面照顾，暗里算计养老",
        dynamicLabel: "礼敬暗防",
        reason: "建立主角与新角色的核心关系线",
      },
      {
        targetType: "character_relation",
        action: "add",
        sourceCharacterId: "new:易中海",
        targetCharacterId: "new_jiazhangshi",
        surfaceRelation: "邻里照应",
        hiddenTension: "互相利用维系院内话语权",
        dynamicLabel: "利益默契",
        reason: "建立两位新角色之间的联动关系",
      },
      {
        targetType: "character",
        characterId: "char-2",
        field: "castRole",
        after: "ally",
        reason: "补充既有角色分类",
      },
      {
        // Invalid enum value must be dropped cleanly
        targetType: "character",
        characterId: "char-2",
        field: "castRole",
        after: "invalid_role_value",
        reason: "非法分类应被过滤",
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  });

  const plan = resolveRawOutputToBookEditPlan(parsed, snapshot, "turn-new-chars-rel");
  assert.ok(plan);
  assert.equal(plan.operations.length, 5);

  const create1 = plan.operations[0];
  assert.equal(create1.targetType, "character_create");
  assert.equal(create1.castRole, "pressure_source");
  assert.equal(create1.gender, "male");
  assert.equal(create1.relationToProtagonist, "道德施压与利益绑定");

  const create2 = plan.operations[1];
  assert.equal(create2.targetType, "character_create");
  assert.equal(create2.castRole, "foil");
  assert.equal(create2.gender, "female");

  const relExistingToNew = plan.operations[2];
  assert.equal(relExistingToNew.targetType, "character_relation");
  assert.equal(relExistingToNew.action, "add");
  assert.equal(relExistingToNew.sourceCharacterId, "char-1");
  assert.equal(relExistingToNew.targetCharacterId, `pending_char:${create1.id}`);
  assert.equal(relExistingToNew.targetCharacterName, "易中海");
  assert.deepEqual(relExistingToNew.dependsOn, [create1.id]);

  const relNewToNew = plan.operations[3];
  assert.equal(relNewToNew.targetType, "character_relation");
  assert.equal(relNewToNew.action, "add");
  assert.equal(relNewToNew.sourceCharacterId, `pending_char:${create1.id}`);
  assert.equal(relNewToNew.targetCharacterId, `pending_char:${create2.id}`);
  assert.deepEqual(relNewToNew.dependsOn, [create1.id, create2.id]);

  const editCastRole = plan.operations[4];
  assert.equal(editCastRole.targetType, "character");
  assert.equal(editCastRole.field, "castRole");
  assert.equal(editCastRole.after, "ally");
});

test("extractProseReviewItemsFromChapters prioritizes long specific anchor quotes over short recurring phrases", () => {
  const chapters = [
    {
      id: "ch-open-1",
      order: 1,
      title: "碗底压着借条",
      content: [
        "何雨柱是被一声“柱子兄弟”叫醒的。",
        "窗外院里传来水壶烧开的动静。",
        "“柱子兄弟，又得麻烦你，先匀两斤棒子面。”",
        "“柱子兄弟，街坊邻里互相帮衬嘛。”",
      ].join("\n\n"),
    },
  ];
  const items = extractProseReviewItemsFromChapters([
    {
      chapterId: "ch-open-1",
      chapterOrder: 1,
      chapterTitle: "碗底压着借条",
      reason: "第1章开篇第一句由“何雨柱是被一声‘柱子兄弟’叫醒的”改为从秦淮如那声“柱子兄弟”和粥味先切入，避免连续以主角名起手。",
    },
  ], chapters);
  assert.equal(items.length, 1);
  assert.equal(items[0].paragraph, 1);
  assert.match(items[0].before, /何雨柱是被一声/);
});

test("resolveBookEditPlan caps merged dependsOn at schema max(10) while preserving same-turn character_create dependencies", () => {
  const { bookEditPlanSchema } = require("@ai-novel/shared/types/director/bookEditAgent");
  const extraDirectives = Array.from({ length: 10 }, (_, idx) => ({
    clientOpKey: `dir_${idx + 1}`,
    targetType: "steering_directive",
    action: "add",
    scope: "style",
    title: `规则 ${idx + 1}`,
    content: `长期规则 ${idx + 1}`,
    reason: `补充规则 ${idx + 1}`,
  }));
  const plan = resolveRawOutputToBookEditPlan(
    {
      replyText: "已同时新增两位角色、补充关系并追加规则。",
      planSummary: "新增角色、关系与规则",
      operations: [
        ...extraDirectives,
        {
          clientOpKey: "new_char_a",
          targetType: "character_create",
          name: "周账房",
          role: "账房先生",
          castRole: "pressure_source",
          gender: "male",
          reason: "补齐账房线。",
        },
        {
          clientOpKey: "new_char_b",
          targetType: "character_create",
          name: "赵掌柜",
          role: "饭庄掌柜",
          castRole: "mentor",
          gender: "male",
          reason: "补齐饭庄主线。",
        },
        {
          clientOpKey: "rel_ab",
          targetType: "character_relation",
          action: "add",
          sourceCharacterId: "new_char_a",
          targetCharacterId: "new_char_b",
          surfaceRelation: "旧相识",
          dependsOn: extraDirectives.map((item) => item.clientOpKey),
          reason: "把两位新角色连起来。",
        },
      ],
      writtenChapterImpacts: [],
      suggestedActions: [],
    },
    sampleSnapshot(),
    "plan-max-deps",
  );
  assert.ok(plan);
  const createA = plan.operations.find((op) => op.targetType === "character_create" && op.name === "周账房");
  const createB = plan.operations.find((op) => op.targetType === "character_create" && op.name === "赵掌柜");
  const rel = plan.operations.find((op) => op.targetType === "character_relation");
  assert.ok(createA && createB && rel);
  assert.ok(Array.isArray(rel.dependsOn));
  assert.equal(rel.dependsOn.length, 10);
  assert.ok(rel.dependsOn.includes(createA.id));
  assert.ok(rel.dependsOn.includes(createB.id));
  assert.doesNotThrow(() => bookEditPlanSchema.parse(plan));
});
