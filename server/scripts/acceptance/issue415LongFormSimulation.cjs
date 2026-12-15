const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const DEFAULT_TIERS = [30, 100, 300, 1000, 2000];

const TIER_CONFIGS = {
  30: { volumeCount: 2, stageCount: 3 },
  100: { volumeCount: 4, stageCount: 4 },
  300: { volumeCount: 10, stageCount: 5 },
  1000: { volumeCount: 25, stageCount: 6 },
  2000: { volumeCount: 40, stageCount: 6 },
};

const PLACES = [
  "青云坊", "白露镇", "赤沙港", "玄水渡", "霜林谷", "南岳市", "长明街", "墨竹坞",
  "寒松关", "苍石驿", "临渊阁", "金穗场", "栖霞庄", "古柳巷", "听风坪", "沉星台",
  "翠微岭", "玉泉坊", "暮云坡", "北溟岸", "灵溪口", "丹炉院", "紫藤庐", "断桥亭",
  "铁杉营", "晴川渡", "雾隐滩", "落雁坪", "百草堂", "归帆坞", "松涛馆", "烟波楼",
  "星垂野", "石桥集", "冷月坡", "青砖库", "云岫谷", "鹤鸣堂", "风陵渡", "锦绣坊",
];

const ACTIONS = [
  "查旧账", "验灵谷", "议新契", "探黑市", "封仓库", "破迷局", "截密信", "守药田",
  "清暗桩", "换货路", "立商规", "拆骗局", "定盟约", "试新种", "压粮价", "寻残卷",
  "护商队", "问掌柜", "核税册", "夺矿脉", "审来客", "借东风", "断退路", "布暗线",
  "收残局", "开新局", "改规矩", "追失物", "辨真伪", "安人心", "破封锁", "结新援",
  "察异动", "算盈亏", "稳坊市", "震强敌", "转危局", "立根基", "藏锋芒", "定乾坤",
];

const NOUNS = [
  "灵谷契", "旧账本", "银票印", "灵脉图", "商盟令", "药田册", "货栈匙", "暗桩录",
  "税银单", "新种芽", "宗门帖", "密信笺", "商路签", "库房锁", "盐铁账", "渡口牌",
  "采办约", "巡查令", "市集规", "分红簿", "灵石秤", "旧债契", "验货章", "封条印",
  "地契稿", "船帮旗", "酒肆约", "谷仓图", "阵盘匣", "玉简录", "铁令箭", "青铜秤",
  "契约灰", "赤砂矿", "寒玉匣", "金丝袋", "长明灯", "竹简令", "商队旗", "城门牒",
  "残页墨", "黑市帖", "行会章", "灵泉眼", "石碑文", "旧印泥", "木牌令", "锦盒锁",
  "风声帖", "夜航图",
];

const ADJECTIVES = [
  "失踪", "尘封", "暗涌", "迟来", "倒悬", "隐秘", "未签", "残缺",
  "易主", "无声", "骤变", "沉寂", "逆转", "重塑", "封存", "新立",
  "悬而未决", "突至", "深埋", "改写", "易碎", "沸腾", "冷峻", "锋利",
  "远行", "孤注", "悄然", "暗藏", "倾覆", "破晓", "微澜", "骤紧",
  "渐明", "交错", "沉重", "清冷", "炽烈", "无声处", "暗夜", "晨雾",
];

const RESULTS = [
  "定新局", "破旧规", "稳货路", "露破绽", "翻旧案", "守底线", "立奇功", "解困局",
  "惊四座", "斩暗手", "换筹码", "得先机", "断念想", "收人心", "震宵小", "明去路",
  "止风波", "改命途", "启新篇", "定胜负", "护周全", "生变数", "现真章", "分高下",
  "压暗流", "筑高墙", "开生路", "聚众力", "清隐患", "留后手", "见分晓", "成定局",
  "扭乾坤", "化干戈", "破僵局", "稳军心", "落暗子", "藏后招", "定新约", "启远途",
];

function buildTierConfig(chapterCount) {
  if (TIER_CONFIGS[chapterCount]) {
    return TIER_CONFIGS[chapterCount];
  }
  const volumeCount = Math.max(2, Math.min(50, Math.ceil(chapterCount / 40)));
  const stageCount = Math.max(3, Math.min(6, Math.ceil(Math.log2(Math.max(chapterCount, 8)))));
  return { volumeCount, stageCount };
}

function buildUniqueChapterTitle(chapterOrder) {
  const idx = chapterOrder - 1;
  const frame = idx % 5;
  const p = PLACES[idx % PLACES.length];
  const a = ACTIONS[Math.floor(idx / PLACES.length) % ACTIONS.length];
  const n = NOUNS[(idx * 7 + Math.floor(idx / 5)) % NOUNS.length];
  const adj = ADJECTIVES[(idx * 3 + Math.floor(idx / 11)) % ADJECTIVES.length];
  const r = RESULTS[(idx * 5 + Math.floor(idx / 7)) % RESULTS.length];
  const cycleTag = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"][Math.floor(idx / 400) % 10];
  const subTag = ["初", "中", "末", "续", "转", "合"][Math.floor(idx / 200) % 6];

  switch (frame) {
    case 0:
      return `${p}${a}${cycleTag}${subTag}`;
    case 1:
      return `${p}：${a}${cycleTag}${subTag}`;
    case 2:
      return `${a}${cycleTag}，${r}${subTag}`;
    case 3:
      return `${p}${n}${cycleTag}何去？`;
    default:
      return `${adj}${cycleTag}的${p}${n.slice(0, 2)}`;
  }
}

function captureMemoryMb() {
  const mem = process.memoryUsage();
  return {
    rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
    heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
  };
}

function updatePeak(peak, current) {
  peak.rssMb = Math.max(peak.rssMb, current.rssMb);
  peak.heapUsedMb = Math.max(peak.heapUsedMb, current.heapUsedMb);
}

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function buildStagesForTier(chapterCount, stageCount) {
  const stages = [];
  const step = Math.ceil(chapterCount / stageCount);
  for (let i = 0; i < stageCount; i += 1) {
    const startOrder = i * step + 1;
    const endOrder = Math.min(chapterCount, (i + 1) * step);
    const isFirst = i === 0;
    const isLast = i === stageCount - 1;
    stages.push({
      stageId: `stage_${i + 1}`,
      name: isFirst
        ? "开篇立身阶段"
        : isLast
          ? `终局收束阶段（至第${chapterCount}章）`
          : `第${i + 1}阶段演进（第${startOrder}-${endOrder}章）`,
      stageScope: isFirst
        ? "青云坊市与外围灵植铺"
        : isLast
          ? `跨州商盟终局格局（第${startOrder}-${endOrder}章）`
          : `第${i + 1}阶段地域版图（第${startOrder}-${endOrder}章）`,
      changeFocus: isLast
        ? `终局核心变化：在第${chapterCount}章前以公开育种法则定立新商盟秩序`
        : `阶段${i + 1}推进：从局部破局迈向第${endOrder}章格局跃迁`,
      triggerAndDecision: isLast
        ? `终局抉择：拒绝垄断联盟招安并公开灵谷育种真法`
        : `阶段${i + 1}关键抉择：在资源封锁下坚持等价交易原则`,
      costAndConsequence: isLast
        ? `终局代价：承受旧商盟全线反扑并牺牲半数灵田底蕴`
        : `阶段${i + 1}代价：耗费灵石储备与旧有人脉换取新航路`,
      exitEvidence: isLast
        ? `终局完成依据：第${chapterCount}章完成新秩序落地并兑现主角长远目标`
        : `阶段${i + 1}完成依据：在第${endOrder}章稳固商路并解锁下一阶段舞台`,
    });
  }
  return stages;
}

function buildDeterministicFinalizationResult(pass = true) {
  return {
    reviewExecuted: true,
    pass,
    score: {
      coherence: pass ? 86 : 64,
      pacing: pass ? 84 : 68,
      repetition: pass ? 88 : 70,
      engagement: pass ? 85 : 66,
      voice: pass ? 87 : 72,
      overall: pass ? 86 : 67,
    },
    issues: pass
      ? []
      : [{ severity: "medium", category: "pacing", evidence: "局部收尾偏急", fixSuggestion: "后续修订补足过渡" }],
    runtimePackage: null,
    retryCountUsed: 0,
  };
}

async function runSingleTierSimulation({ chapterCount, deps }) {
  const {
    prisma,
    batchContextCache,
    buildCanonicalStoryInputDigest,
    assessChapterTitleDiversity,
    getChapterTitleCollisionIssue,
    loadBookEditSnapshot,
    renderBookEditSnapshotText,
    resolveRawOutputToBookEditPlan,
    executeBookEditOperations,
    reevaluateBookEditPlanDependencies,
    GenerationContextAssembler,
    buildCompressionLog,
    getAllContextBlocks,
    buildDynamicCharacterGuidance,
    buildParticipants,
    buildParticipantText,
    encodeAttributedVoiceQuote,
    ManualChapterStore,
    DefaultNovelApplicationServices,
    ChapterPipelineFinalizationStore,
    mergeRegeneratedWorkspaceWithLatest,
    buildVolumeWorkspaceDocument,
    CHAPTER_ARTIFACT_BOUNDARY_TYPE,
    buildChapterArtifactContentHash,
    readBatchOutcome,
    resolveDirectorIssueDecision,
    PrismaRunRepository,
    PrismaCommandRepository,
    resumeBusiness,
    DirectorWorker,
  } = deps;

  const config = buildTierConfig(chapterCount);
  const peak = captureMemoryMb();
  const tierStart = performance.now();
  let realServiceWrites = 0;

  // Reserve the last 4 chapters for active production / interruption / unwritten book-edit tests;
  // EVERY earlier chapter (1 .. chapterCount - 4) gets real non-empty chapter prose!
  const batchStartOrder = chapterCount - 3;
  const batchEndOrder = chapterCount;
  const unwrittenBookEditOrder = chapterCount; // chapter N remains unwritten until final verification

  // ---------------------------------------------------------------------------
  // 1. Seed full-scale synthetic book (real non-empty prose across all volumes)
  // ---------------------------------------------------------------------------
  const seedStart = performance.now();
  const hardConstraintText = `硬约束-${chapterCount}章：禁止无代价白嫖外挂且灵植变异必须付出灵石与周期代价`;
  const worldRuleText = `世界铁律-${chapterCount}章：等价灵植法则贯穿全书所有阶段不可违背`;
  const stages = buildStagesForTier(chapterCount, config.stageCount);
  const finalStage = stages[stages.length - 1];

  const novel = await prisma.novel.create({
    data: {
      title: `长篇仿真-${chapterCount}章`,
      description: `第1章至第${chapterCount}章跨卷长篇经营修真仿真测试书`,
      directorVersion: "v2",
      estimatedChapterCount: chapterCount,
      outline: `共${config.volumeCount}卷、${chapterCount}章长篇规划`,
    },
  });

  await prisma.novelWorld.create({
    data: {
      novelId: novel.id,
      title: `灵植界-${chapterCount}章`,
      coverSummary: "跨州灵植经营世界",
      structuredDataJson: JSON.stringify({
        profile: {
          summary: "跨州灵植经营世界",
          identity: "开篇聚焦青云坊市，中后期延伸至郡城商盟与跨州灵脉",
          tone: "写实经营",
          coreConflict: "灵植垄断与等价经营法则的长期对抗",
        },
        rules: {
          summary: worldRuleText,
        },
        forces: [
          {
            id: `force-${chapterCount}-1`,
            name: "青云宗执法堂",
            type: "宗门机构",
            summary: "掌控外门灵田配额与坊市税契",
            baseOfPower: "青云宗",
            currentObjective: "强压散修签下长约",
            pressure: "借验货涨租挤出独立铺主",
            narrativeRole: "开篇压力源",
          },
        ],
      }),
    },
  });

  const protagonist = await prisma.character.create({
    data: {
      novelId: novel.id,
      name: "程秩",
      role: "主角",
      personality: "沉稳克制、账目分明",
      voiceTexture: "语速平缓、惜字如金",
      currentGoal: `在第${chapterCount}章前建立公开灵植商路`,
      outerGoal: "以等价经营之道重塑坊市秩序",
    },
  });

  await prisma.bookContract.create({
    data: {
      novelId: novel.id,
      readingPromise: "步步为营、以灵植经营与算计破除垄断",
      protagonistFantasy: "从坊市小掌柜成长为跨州商路定规者",
      coreSellingPoint: "写实长线经营反差",
      chapter3Payoff: "卖掉首批变异灵谷清偿旧债",
      chapter10Payoff: "反制坊市涨租站稳脚跟",
      chapter30Payoff: "打通郡城直供货路",
      escalationLadder: `青云坊市 -> 郡城商盟 -> 跨州灵脉（共${chapterCount}章）`,
      relationshipMainline: "与旧识盟友在利益与道义间反复磨合",
      absoluteRedLinesJson: JSON.stringify([hardConstraintText]),
    },
  });

  const constraintEngine = {
    mechanics: {
      mode: "custom",
      ruleSummary: worldRuleText,
      costAndLimits: ["每次灵植催熟都需足额灵石与培育周期"],
      prohibitedShortcuts: [hardConstraintText],
    },
    roadmap: {
      stageScopeMode: "expanding",
      bookBounds: `全书覆盖第1章至第${chapterCount}章，从青云坊市逐步扩展至跨州商盟`,
      openingScope: "开篇聚焦青云坊市与外围灵田",
      futurePossibilities: ["郡城商盟", "跨州灵脉", "公开育种学院"],
      stages,
    },
  };

  await prisma.storyMacroPlan.create({
    data: {
      novelId: novel.id,
      storyInput: `${chapterCount}章长篇灵植经营仿真`,
      decompositionJson: JSON.stringify({
        selling_point: "写实长线经营反差",
        core_conflict: "灵植垄断与等价经营法则的长期对抗",
        ending_flavor: finalStage.exitEvidence,
      }),
      constraintEngineJson: JSON.stringify({ engine: constraintEngine }),
      stateJson: JSON.stringify({ currentPhase: 0 }),
    },
  });

  // Seed persisted PayoffLedgerItem so GenerationContextAssembler uses persisted ledger with 0 PAYOFF_SYNC_FAILED
  await prisma.payoffLedgerItem.create({
    data: {
      novelId: novel.id,
      ledgerKey: `payoff-${chapterCount}-main`,
      title: "公开育种真法伏笔",
      summary: `贯穿第1章至第${chapterCount}章的灵谷等价育种核心伏笔`,
      scopeType: "book",
      currentStatus: "setup",
      targetStartChapterOrder: 1,
      targetEndChapterOrder: chapterCount,
      firstSeenChapterOrder: 1,
      lastTouchedChapterOrder: Math.max(1, chapterCount - 4),
    },
  });

  const chaptersPerVolumeBase = Math.floor(chapterCount / config.volumeCount);
  const remainder = chapterCount % config.volumeCount;
  const volumeRows = [];
  const volumeChapterPlanRows = [];
  const chapterRows = [];
  const titlesByVolume = [];
  let cursorOrder = 1;

  for (let v = 1; v <= config.volumeCount; v += 1) {
    const volChapterCount = chaptersPerVolumeBase + (v <= remainder ? 1 : 0);
    const volumeId = `vol-${chapterCount}-${v}-${randomUUID().slice(0, 8)}`;
    const startOrder = cursorOrder;
    const endOrder = cursorOrder + volChapterCount - 1;
    volumeRows.push({
      id: volumeId,
      novelId: novel.id,
      sortOrder: v,
      title: `第${v}卷 商路推进（${startOrder}-${endOrder}章）`,
      summary: `第${v}卷覆盖第${startOrder}至${endOrder}章，承接主线等价经营法则`,
      mainPromise: `第${v}卷兑现局部破局并衔接后续阶段`,
      escalationMode: v === 1 ? "开篇坊市破局" : `第${v}卷跨地域格局递进`,
      protagonistChange: `第${v}卷主角经营筹码与视野同步升级`,
      climax: `第${endOrder}章卷末摊牌`,
      nextVolumeHook: v < config.volumeCount ? `引出第${v + 1}卷更高阶市场冲突` : "收束全书终局承诺",
      openPayoffsJson: JSON.stringify([`第${v}卷核心伏笔`]),
    });

    const volTitles = [];
    for (let k = 0; k < volChapterCount; k += 1) {
      const order = cursorOrder;
      cursorOrder += 1;
      const title = buildUniqueChapterTitle(order);
      volTitles.push(title);

      // Populate real non-empty prose for all chapters prior to the active interrupted tail batch!
      const isPreWritten = order < batchStartOrder;
      const prose = isPreWritten
        ? (order === 1
          ? "程秩合上账本，平静道：“这批灵谷，少一粒我都不签契。”"
          : `第${order}章正文（第${v}卷）：程秩在${title}一役核对完灵谷旧账与契约明细，守住等价交易底线并推进本卷主线。`)
        : null;
      const chapterId = `ch-${chapterCount}-${order}-${randomUUID().slice(0, 6)}`;

      chapterRows.push({
        id: chapterId,
        novelId: novel.id,
        order,
        title,
        content: prose,
        expectation: `第${order}章预期：推进${title}`,
        chapterStatus: isPreWritten ? "completed" : "unplanned",
        generationState: isPreWritten ? "approved" : "planned",
        targetWordCount: 3000,
      });

      volumeChapterPlanRows.push({
        id: `vcp-${chapterCount}-${order}-${randomUUID().slice(0, 6)}`,
        volumeId,
        chapterId,
        chapterOrder: order,
        title,
        summary: `第${order}章：围绕${title}推进第${v}卷商路与人物博弈`,
        purpose: "推进主线与伏笔回收",
        conflictLevel: 40 + (order % 50),
        revealLevel: 30 + (order % 40),
        targetWordCount: 3000,
      });
    }
    titlesByVolume.push({ volumeOrder: v, titles: volTitles });
  }

  for (const batch of chunkArray(chapterRows, 250)) {
    await prisma.chapter.createMany({ data: batch });
  }
  for (const batch of chunkArray(volumeRows, 100)) {
    await prisma.volumePlan.createMany({ data: batch });
  }
  for (const batch of chunkArray(volumeChapterPlanRows, 250)) {
    await prisma.volumeChapterPlan.createMany({ data: batch });
  }

  // Persist active VolumePlanVersion so sourceVolumeVersionId & real guarded writes work end-to-end
  const workspaceDoc = buildVolumeWorkspaceDocument({
    novelId: novel.id,
    volumes: volumeRows.map((v) => ({
      ...v,
      openingHook: null,
      primaryPressureSource: null,
      coreSellingPoint: null,
      midVolumeRisk: null,
      payoffType: null,
      resetPoint: null,
      openPayoffs: [`第${v.sortOrder}卷核心伏笔`],
      chapters: volumeChapterPlanRows
        .filter((c) => c.volumeId === v.id)
        .map((c) => ({ ...c, beatKey: null, payoffRefs: [], conflictLevelSource: null, mustAvoid: null, taskSheet: null, sceneCards: null })),
    })),
  });
  const activeVolVersion = await prisma.volumePlanVersion.create({
    data: {
      novelId: novel.id,
      version: 1,
      status: "active",
      contentJson: JSON.stringify(workspaceDoc),
    },
  });

  // Seed verified voice sample anchored to chapter 1 prose
  const firstChapter = chapterRows[0];
  const encodedVoiceQuote = encodeAttributedVoiceQuote(
    "这批灵谷，少一粒我都不签契。",
    firstChapter.content,
    "程秩合上账本，平静道",
  );
  await prisma.characterMindSnapshot.create({
    data: {
      novelId: novel.id,
      characterId: protagonist.id,
      sourceChapterId: firstChapter.id,
      sourceType: "chapter_artifact",
      currentInterpretation: "核查灵谷账目底线绝不妥协",
      evidenceJson: JSON.stringify([encodedVoiceQuote, "常规思路依据：坚守等价契约"]),
      isCurrent: true,
    },
  });

  const seedMs = Number((performance.now() - seedStart).toFixed(1));
  updatePeak(peak, captureMemoryMb());

  // ---------------------------------------------------------------------------
  // 2. Cross-Volume Title Deduplication & Diversity Gate
  // ---------------------------------------------------------------------------
  const verifyStart = performance.now();
  let crossVolumeTitleCollisions = 0;
  const reservedSoFar = [];
  for (const vol of titlesByVolume) {
    const collision = getChapterTitleCollisionIssue(reservedSoFar, vol.titles, "zh");
    if (collision) crossVolumeTitleCollisions += 1;
    const diversity = assessChapterTitleDiversity(vol.titles, "zh");
    assert.equal(diversity, null, `Tier ${chapterCount} vol ${vol.volumeOrder} diversity failed: ${diversity?.issue}`);
    reservedSoFar.push(...vol.titles);
  }
  assert.equal(crossVolumeTitleCollisions, 0);
  const injectedCollision = getChapterTitleCollisionIssue(
    titlesByVolume[0].titles,
    [titlesByVolume[0].titles[0]],
    "zh",
  );
  assert.ok(injectedCollision && injectedCollision.includes("章节标题出现重复"));

  // ---------------------------------------------------------------------------
  // 3. Multi-Stage Summary Integrity & Long-Range AI Book Edit (with real version binding)
  // ---------------------------------------------------------------------------
  const bookEditSnapshot = await loadBookEditSnapshot(novel.id, prisma);
  assert.equal(bookEditSnapshot.activeVolumeVersionId, activeVolVersion.id);
  const bookEditPromptText = renderBookEditSnapshotText(bookEditSnapshot);
  const stagesInSnapshot = bookEditSnapshot.crossStageContext?.macroRoadmap?.stages ?? [];
  assert.equal(stagesInSnapshot.length, config.stageCount);
  assert.ok(bookEditPromptText.includes(stages[0].name));
  assert.ok(bookEditPromptText.includes(finalStage.name));
  assert.ok(bookEditPromptText.includes(finalStage.exitEvidence));
  assert.ok(bookEditPromptText.includes(worldRuleText));

  const vol1 = bookEditSnapshot.volumes[0];
  const chUnwritten = bookEditSnapshot.chapterPlans.find((item) => item.chapterOrder === unwrittenBookEditOrder);
  assert.ok(chUnwritten && !chUnwritten.hasWrittenProse);
  const planId = `sim-plan-${chapterCount}-${randomUUID().slice(0, 8)}`;
  const resolvedPlan = resolveRawOutputToBookEditPlan(
    {
      replyText: "调整前卷铺垫与未写章节，完整保留终局收束阶段与世界铁律。",
      planSummary: "调整前卷铺垫并保留远期终局",
      preservedSummary: [
        {
          scope: "终局阶段与世界铁律",
          items: [finalStage.name, worldRuleText, "已写正文保持不变"],
          basis: "作者明确要求仅调整开篇铺垫，保留终局路线与核心铁律",
        },
      ],
      operations: [
        {
          clientOpKey: "world_rule",
          targetType: "world",
          worldId: bookEditSnapshot.world.id,
          field: "rulesSummary",
          after: `${worldRuleText}；补充开篇坊市验货细则。`,
          reason: "强化开篇坊市交易细则，不改变全书核心铁律",
          scopeClass: "opening_local",
          recommendedAction: "apply",
          impactBasis: "仅细化开篇坊市规则，不影响远期跨州终局",
          dependsOn: [],
          preservedItems: [finalStage.name],
          stageRefs: ["stage_1"],
        },
        {
          clientOpKey: "vol1_promise",
          targetType: "volume",
          volumeId: vol1.id,
          field: "mainPromise",
          after: "第1卷提前兑现坊市独立货源并强化账目博弈",
          reason: "承接坊市验货细则调整第1卷核心承诺",
          scopeClass: "opening_local",
          recommendedAction: "apply",
          impactBasis: "依赖世界观开篇规则微调",
          dependsOn: ["world_rule"],
          preservedItems: [finalStage.name],
          stageRefs: ["stage_1"],
        },
        {
          clientOpKey: "ch_unwritten",
          targetType: "chapter_plan",
          planId: chUnwritten.planId,
          field: "summary",
          after: `围绕${chUnwritten.fields.title}补入坊市验货冲突，同时保持后续阶段衔接`,
          reason: "同步更新末章未写章纲摘要",
          scopeClass: "opening_local",
          recommendedAction: "optional",
          impactBasis: "承接第1卷承诺调整",
          dependsOn: ["vol1_promise"],
          preservedItems: [finalStage.name],
          stageRefs: ["stage_1"],
        },
      ],
      writtenChapterImpacts: [],
      suggestedActions: [],
    },
    bookEditSnapshot,
    planId,
  );
  assert.ok(resolvedPlan);
  assert.equal(resolvedPlan.sourceVolumeVersionId, activeVolVersion.id);
  const [opWorldId, opVolId, opChId] = resolvedPlan.operations.map((op) => op.id);

  const scopeKey = JSON.stringify(["director-book-edit", novel.id]);
  const turn = await prisma.agentConversationTurn.create({
    data: {
      id: `turn-sim-${chapterCount}-${randomUUID().slice(0, 8)}`,
      scopeKey,
      contextVersion: "v1",
      requestText: "调整开篇坊市细则与第一卷铺垫，保留终局路线",
      replyText: "已整理跨阶段影响预览",
      status: "completed",
      resultPayloadJson: JSON.stringify(resolvedPlan),
    },
  });

  // Missing-dependency guard must reject opVolId before opWorldId is applied
  await assert.rejects(
    () => executeBookEditOperations({ novelId: novel.id, turnId: turn.id, scopeKey, operationIds: [opVolId] }),
    (err) => err.statusCode === 409,
  );

  // Execute upstream op once, then replay duplicate submit -> 0 duplicate writes
  const applyFirst = await executeBookEditOperations({
    novelId: novel.id,
    turnId: turn.id,
    scopeKey,
    operationIds: [opWorldId],
  });
  assert.deepEqual(applyFirst.appliedIds, [opWorldId]);
  realServiceWrites += 1;

  const applyDuplicate = await executeBookEditOperations({
    novelId: novel.id,
    turnId: turn.id,
    scopeKey,
    operationIds: [opWorldId],
  });
  let duplicateWriteViolations = 0;
  if (applyDuplicate.appliedIds.length !== 0) duplicateWriteViolations += 1;
  assert.equal(applyDuplicate.appliedIds.length, 0);

  const chWarnings = reevaluateBookEditPlanDependencies(applyFirst.plan, { selectedOperationIds: new Set([opChId]) });
  assert.ok(chWarnings.some((w) => w.operationId === opChId && w.missingDependencyIds.includes(opVolId)));
  updatePeak(peak, captureMemoryMb());

  // ---------------------------------------------------------------------------
  // 4. Late-Chapter Context Retention + Zero PAYOFF_SYNC_FAILED + Budget Telemetry
  // ---------------------------------------------------------------------------
  const updatedWorld = await prisma.novelWorld.findUnique({ where: { id: bookEditSnapshot.world.id } });
  const storySlicePayload = {
    storyId: novel.id,
    worldId: updatedWorld.id,
    coreWorldFrame: `跨州灵植经营世界（${chapterCount}章全书）`,
    appliedRules: [
      {
        id: `rule-${chapterCount}-1`,
        name: "等价灵植法则",
        summary: worldRuleText,
        whyItMatters: "贯穿全书所有阶段，防止主角越界开挂",
      },
    ],
    activeForces: [
      {
        id: `force-${chapterCount}-1`,
        name: "青云宗执法堂",
        summary: "掌控外门灵田配额与坊市税契",
        roleInStory: "开篇压力源",
        pressure: "借验货涨租挤出独立铺主",
      },
    ],
    activeLocations: [
      {
        id: `loc-${chapterCount}-1`,
        name: "青云坊市",
        summary: "开篇灵植交易焦点",
        storyUse: "立身与初始货源博弈",
        risk: "租约与税收垄断",
      },
    ],
    activeElements: [],
    conflictCandidates: ["灵植垄断与等价经营法则的长期对抗"],
    pressureSources: ["青云宗执法堂"],
    mysterySources: ["公开育种真法"],
    suggestedStoryAxes: ["从坊市立足扩展至跨州商盟"],
    recommendedEntryPoints: ["灵谷验货"],
    forbiddenCombinations: [hardConstraintText],
    storyScopeBoundary: `全书覆盖第1章至第${chapterCount}章，开放递进舞台`,
    metadata: {
      schemaVersion: 1,
      builtAt: new Date().toISOString(),
      sourceWorldUpdatedAt: updatedWorld.updatedAt.toISOString(),
      storyInputDigest: buildCanonicalStoryInputDigest(`${chapterCount}章长篇灵植经营仿真`),
      builtFromStructuredData: true,
      builderMode: "runtime",
      sliceScope: "book",
      sourceWorldId: updatedWorld.id,
    },
  };
  await prisma.$executeRawUnsafe(
    `UPDATE "NovelWorld" SET "storySliceJson" = ? WHERE "id" = ?`,
    JSON.stringify(storySlicePayload),
    updatedWorld.id,
  );

  batchContextCache.invalidate(novel.id);
  const lateChapter = chapterRows[chapterRows.length - 1];
  const assembler = new GenerationContextAssembler();

  // Capture real context budget logs and fail if PAYOFF_SYNC_FAILED occurs!
  let payoffSyncErrors = 0;
  let budgetTelemetry = { usedTokens: 0, budgetTokens: 0, droppedCount: 0, summarizedCount: 0 };
  const origWarn = console.warn;
  console.warn = (...args) => {
    if (args.some((item) => String(item).includes("PAYOFF_SYNC_FAILED") || String(item).includes("payoff-ledger.sync"))) {
      payoffSyncErrors += 1;
    }
    origWarn(...args);
  };
  let assembled;
  try {
    assembled = await assembler.assemble(novel.id, lateChapter.id, {});
  } finally {
    console.warn = origWarn;
  }
  assert.equal(payoffSyncErrors, 0, `Tier ${chapterCount} must not trigger silent PAYOFF_SYNC_FAILED`);

  const ctxPkg = assembled.contextPackage;
  const allBlocks = ctxPkg.chapterWriteContext ? deps.getAllContextBlocks(ctxPkg) : [];
  const compressionLog = deps.buildCompressionLog(allBlocks, 2600);
  const tightCompressionLog = deps.buildCompressionLog(allBlocks, 320);
  const requiredBlockIds = allBlocks.filter((block) => block.required).map((block) => block.id);
  const tightDroppedIds = Array.isArray(tightCompressionLog.dropped) ? tightCompressionLog.dropped : [];
  const tightSummarizedIds = Array.isArray(tightCompressionLog.summarized) ? tightCompressionLog.summarized : [];
  const droppedRequiredBlockIds = requiredBlockIds.filter((id) => tightDroppedIds.includes(id));
  assert.deepEqual(
    droppedRequiredBlockIds,
    [],
    `Tier ${chapterCount} tight 320-token budget must NEVER drop required core constraint blocks`,
  );
  assert.ok(
    tightDroppedIds.length + tightSummarizedIds.length > 0,
    `Tier ${chapterCount} tight 320-token budget should exercise budget compression`,
  );
  budgetTelemetry = {
    usedTokens: Number(compressionLog.usedTokens ?? 0),
    budgetTokens: Number(compressionLog.budgetTokens ?? 2600),
    droppedCount: Array.isArray(compressionLog.dropped) ? compressionLog.dropped.length : 0,
    summarizedCount: Array.isArray(compressionLog.summarized) ? compressionLog.summarized.length : 0,
    droppedIds: Array.isArray(compressionLog.dropped) ? compressionLog.dropped : [],
    summarizedIds: Array.isArray(compressionLog.summarized) ? compressionLog.summarized : [],
    tightBudget: {
      budgetTokens: 320,
      usedTokens: Number(tightCompressionLog.usedTokens ?? 0),
      overBudgetTokens: Math.max(0, Number(tightCompressionLog.usedTokens ?? 0) - 320),
      requiredBlocksAllowedOverBudget: Number(tightCompressionLog.usedTokens ?? 0) > 320,
      droppedCount: tightDroppedIds.length,
      summarizedCount: tightSummarizedIds.length,
      droppedIds: tightDroppedIds,
      summarizedIds: tightSummarizedIds,
      requiredBlockIds,
      droppedRequiredBlockIds,
      note: "必选核心约束块按预算策略允许超额保留；硬上限强制压缩未在本门禁单独验证。",
    },
  };
  const hasHardConstraint = (ctxPkg.bookContract?.hardConstraints ?? []).some((line) => line.includes(`硬约束-${chapterCount}章`));
  const hasWorldRule = (ctxPkg.storyWorldSlice?.appliedRules ?? []).some((r) => r.summary.includes(`世界铁律-${chapterCount}章`));
  assert.equal(hasHardConstraint, true);
  assert.equal(hasWorldRule, true);
  const mindState = (ctxPkg.characterMindStates ?? []).find((m) => m.characterId === protagonist.id);
  assert.deepEqual(mindState?.verifiedVoiceQuotes ?? [], ["这批灵谷，少一粒我都不签契。"]);

  const dynamicGuidance = buildDynamicCharacterGuidance({
    ...ctxPkg,
    characterDynamics: {
      characters: [{
        characterId: protagonist.id,
        name: protagonist.name,
        role: protagonist.role,
        castRole: "protagonist",
        volumeRoleLabel: "主角",
        volumeResponsibility: "收束长线主线",
        currentGoal: protagonist.currentGoal,
        currentState: "沉稳",
        factionLabel: null,
        stanceLabel: null,
        plannedChapterOrders: [lateChapter.order],
        absenceRisk: "none",
        absenceSpan: 0,
        isCoreInVolume: true,
      }],
      relations: [],
      candidates: [],
    },
  });
  const participantText = buildParticipantText({
    participants: buildParticipants(ctxPkg, dynamicGuidance.characterBehaviorGuides),
    characterBehaviorGuides: dynamicGuidance.characterBehaviorGuides,
  });
  assert.match(participantText, /这批灵谷，少一粒我都不签契。/);
  assert.doesNotMatch(participantText, /\[v:/);

  const chapterContextChars = JSON.stringify({
    bookContract: ctxPkg.bookContract,
    macroConstraints: ctxPkg.macroConstraints,
    participantText,
    storyWorldSlice: ctxPkg.storyWorldSlice,
  }).length;
  updatePeak(peak, captureMemoryMb());

  // ---------------------------------------------------------------------------
  // 5. Real Service Author-Edit Protection (Human-Edited, Human-Locked, Drafted)
  // ---------------------------------------------------------------------------
  const manualStore = new ManualChapterStore();
  const appServices = new DefaultNovelApplicationServices();
  let protectedOverwrites = 0;

  // (5a) Human-edited (unlocked): stale-hash write through ManualChapterStore MUST reject with 409
  const chEdited = chapterRows[1];
  const staleHashBeforeEdit = buildChapterArtifactContentHash(chEdited.content);
  const authorEditedText = `【作者手改-${chapterCount}章】程秩翻开旧账，冷声回绝了坊市管事的试探。`;
  await manualStore.updateChapter(novel.id, chEdited.id, { content: authorEditedText });
  realServiceWrites += 1;
  await assert.rejects(
    () => manualStore.updateChapter(novel.id, chEdited.id, {
      content: "迟到 AI 局部改写试图覆盖作者手改",
      expectedContentHash: staleHashBeforeEdit,
    }),
    (err) => err.statusCode === 409 && err.details?.writeGuardSummary?.conflictCount === 1,
  );
  if ((await prisma.chapter.findUniqueOrThrow({ where: { id: chEdited.id } })).content !== authorEditedText) {
    protectedOverwrites += 1;
  }

  // (5b) Human-locked: direct write AND snapshot restore through real services MUST NOT overwrite locked prose
  const chLocked = chapterRows[2];
  const preLockSnap = await appServices.createNovelSnapshot(novel.id, "manual", `sim-pre-lock-${chapterCount}`);
  const lockedText = `【作者锁定终稿-${chapterCount}章】程秩立下铁规，绝不更改。`;
  await manualStore.updateChapter(novel.id, chLocked.id, { content: lockedText });
  await manualStore.setChapterProvenance(novel.id, chLocked.id, { locked: true });
  realServiceWrites += 1;
  await assert.rejects(
    () => manualStore.updateChapter(novel.id, chLocked.id, { content: "试图覆盖锁定章节" }),
    (err) => err.statusCode === 409,
  );
  await appServices.restoreFromSnapshot(novel.id, preLockSnap.id, {
    preserveManualLocked: true,
    restoreVolumePlan: false,
    selectedChapterIds: [chLocked.id],
  });
  if ((await prisma.chapter.findUniqueOrThrow({ where: { id: chLocked.id } })).content !== lockedText) {
    protectedOverwrites += 1;
  }

  // (5c) Drafted chapter protection in volume regeneration merge
  const generatedDrifted = structuredClone(workspaceDoc);
  generatedDrifted.volumes[0].chapters[0].title = "AI 试图篡改已写章标题";
  const regenMerge = mergeRegeneratedWorkspaceWithLatest({
    baselineWorkspace: workspaceDoc,
    latestWorkspace: workspaceDoc,
    generatedWorkspace: generatedDrifted,
    baselineActiveVersionId: activeVolVersion.id,
    latestActiveVersionId: activeVolVersion.id,
    draftedChapterIds: new Set([chapterRows[0].id]),
    draftedChapterOrders: new Set([1]),
    preservedChapterFields: new Map(),
  });
  assert.equal(regenMerge.workspace.volumes[0].chapters[0].title, workspaceDoc.volumes[0].chapters[0].title);
  assert.equal(regenMerge.writeGuardSummary.items.some((i) => i.reason === "drafted_prose_protected"), true);
  assert.equal(protectedOverwrites, 0);

  // ---------------------------------------------------------------------------
  // 6. Real Production Save / Finalization Receipt / Interrupt / Replay / Policy
  // ---------------------------------------------------------------------------
  const finalizationStore = new ChapterPipelineFinalizationStore();
  const batchChapters = await prisma.chapter.findMany({
    where: { novelId: novel.id, order: { gte: batchStartOrder, lte: batchEndOrder } },
    orderBy: { order: "asc" },
  });
  assert.equal(batchChapters.length, 4);

  // Save first 2 chapters of tail batch via ManualChapterStore + ChapterPipelineFinalizationStore + boundary checkpoint
  // (2nd chapter exercises degraded completion-first finalization!)
  for (let i = 0; i < 2; i += 1) {
    const ch = batchChapters[i];
    const prose = `第${ch.order}章生产定稿正文（${chapterCount}章仿真）：程秩按卷规划推进本段并落定契约。`;
    await manualStore.updateChapter(novel.id, ch.id, {
      content: prose,
      chapterStatus: i === 0 ? "completed" : "needs_repair",
      riskFlags: i === 1 ? JSON.stringify({ terminalAction: "defer_and_continue", qualityDebt: "local_gap" }) : null,
    });
    realServiceWrites += 1;
    await finalizationStore.save(novel.id, ch.id, `batch-${chapterCount}`, prose, buildDeterministicFinalizationResult(i === 0));
    const hash = buildChapterArtifactContentHash(prose);
    await prisma.chapterArtifactSyncCheckpoint.upsert({
      where: {
        novelId_chapterId_contentHash_artifactType_syncMode: {
          novelId: novel.id,
          chapterId: ch.id,
          contentHash: hash,
          artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE,
          syncMode: "auto_pipeline",
        },
      },
      create: {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash: hash,
        artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE,
        syncMode: "auto_pipeline",
        status: "succeeded",
        metadataJson: JSON.stringify({ outcome: i === 0 ? "completed" : "degraded", completedArtifacts: ["artifact_delta", "summary"] }),
      },
      update: {},
    });
  }

  // Verify completion-first readBatchOutcome keeps local debt without replan & detects exact resume boundary
  const runIdCompletion = `run-cf-${chapterCount}-${randomUUID().slice(0, 8)}`;
  const cfDecision = resolveDirectorIssueDecision({
    occurrence: {
      schemaVersion: 1,
      issueCode: "quality.chapter_below_threshold",
      stage: "chapter_review",
      summary: "局部文风评分略低于阈值但正文可用",
      chapterOrder: batchChapters[1].order,
      attempt: 1,
      maxAttempts: 1,
      hasUsableOutput: true,
      fingerprint: `cf-${chapterCount}`,
      occurredAt: new Date().toISOString(),
    },
    policy: { maxAutomaticRetries: 1, issueActions: {} },
    policySource: "task_snapshot",
  });
  assert.equal(cfDecision.action, "continue_with_warning");

  const cfJob = await prisma.generationJob.create({
    data: {
      novelId: novel.id,
      startOrder: batchStartOrder,
      endOrder: batchEndOrder,
      status: "running",
      pendingManualRecovery: false,
      payload: JSON.stringify({
        directorNext: {
          runId: runIdCompletion,
          resolvedDecisionCount: 0,
          decisions: [{ ...cfDecision, chapterOrder: batchChapters[1].order }],
        },
      }),
    },
  });
  const cfOutcome = await readBatchOutcome(
    { id: cfJob.id },
    { runId: runIdCompletion, contract: { novelId: novel.id, issuePolicy: { mode: "completion_first" } } },
  );
  assert.equal(cfOutcome.stopSignal, undefined);
  assert.equal(cfOutcome.debts.length, 1);
  assert.equal(cfOutcome.chapters[0].closed, true);
  assert.equal(cfOutcome.chapters[1].closed, true);
  assert.equal(cfOutcome.chapters[2].closed, false);
  assert.equal(cfOutcome.chapters[3].closed, false);

  // Snapshot closed chapters' timestamps so we can prove resumed execution NEVER rewrites closed chapters.
  const closedChaptersBeforeResume = await prisma.chapter.findMany({
    where: { id: { in: [batchChapters[0].id, batchChapters[1].id] } },
    select: { id: true, updatedAt: true, content: true },
  });
  const closedSnapshotById = new Map(closedChaptersBeforeResume.map((row) => [row.id, row]));

  // Quality-first: pause at chapter N-2 boundary -> 3 worker polls keep pause -> real resume command
  // (PrismaCommandRepository + resumeBusiness) clears pendingManualRecovery -> worker leases & writes
  // ONLY next unclosed chapter (N-1) via real ManualChapterStore + ChapterPipelineFinalizationStore!
  const resumeTarget = batchChapters[2];
  const runIdQuality = `run-qf-${chapterCount}-${randomUUID().slice(0, 8)}`;
  const qfDecision = resolveDirectorIssueDecision({
    occurrence: {
      schemaVersion: 1,
      issueCode: "quality.chapter_below_threshold",
      stage: "chapter_review",
      summary: "质量优先模式下章节未达标，需在已保存边界暂停等待作者恢复",
      chapterOrder: batchChapters[1].order,
      attempt: 1,
      maxAttempts: 1,
      hasUsableOutput: true,
      fingerprint: `qf-${chapterCount}`,
      occurredAt: new Date().toISOString(),
    },
    policy: { maxAutomaticRetries: 1, issueActions: { "quality.chapter_below_threshold": "pause_for_manual" } },
    policySource: "novel",
  });
  assert.equal(qfDecision.action, "pause_for_manual");

  const qfJob = await prisma.generationJob.create({
    data: {
      novelId: novel.id,
      startOrder: batchStartOrder,
      endOrder: batchEndOrder,
      status: "queued",
      pendingManualRecovery: true,
      error: `质量优先暂停：请确认第${batchChapters[1].order}章后再恢复。`,
      payload: JSON.stringify({
        directorNext: {
          runId: runIdQuality,
          resolvedDecisionCount: 0,
          decisions: [{ ...qfDecision, chapterOrder: batchChapters[1].order }],
        },
      }),
    },
  });
  const qfOutcome = await readBatchOutcome(
    { id: qfJob.id },
    { runId: runIdQuality, contract: { novelId: novel.id, issuePolicy: { mode: "quality_first" } } },
  );
  assert.equal(qfOutcome.stopSignal?.kind, "manual_recovery");
  assert.equal(qfOutcome.stopSignal?.action, "pause_for_manual");
  assert.equal(qfOutcome.stopSignal?.source, "quality");

  const runRepo = new PrismaRunRepository(prisma, undefined, async () => {});
  let control = await runRepo.open({
    runId: runIdQuality,
    novelId: novel.id,
    driver: "full_auto",
    planVersion: "v1",
    issuePolicy: { mode: "quality_first" },
  });
  await prisma.directorNextEvent.create({
    data: {
      id: `${runIdQuality}:1`,
      runId: runIdQuality,
      seq: 1,
      type: "chapter_batch_job",
      payloadJson: JSON.stringify({ jobId: qfJob.id }),
    },
  });
  control = await runRepo.transition(runIdQuality, { type: "start" }, control.version);
  control = await runRepo.transition(
    runIdQuality,
    { type: "pause", pause: { kind: "manual_recovery", reason: "质量优先章节边界暂停" } },
    control.version,
  );

  let workerInvokedCount = 0;
  const resumedExecutedOrders = [];
  const worker = new DirectorWorker({
    runRepository: runRepo,
    executor: {
      async runOnce() {
        workerInvokedCount += 1;
        // Real post-resume boundary inspection: find the next unclosed chapter and write ONLY it.
        const liveOutcome = await readBatchOutcome(
          { id: qfJob.id },
          { runId: runIdQuality, contract: { novelId: novel.id, issuePolicy: { mode: "quality_first" } } },
        );
        const nextUnclosed = liveOutcome.chapters.find((c) => !c.closed);
        assert.ok(nextUnclosed && nextUnclosed.order === resumeTarget.order, "Resumed run must continue at first unclosed chapter");
        const resumedProse = `第${resumeTarget.order}章中断恢复实写正文：承接第${resumeTarget.order - 1}章完成落盘。`;
        await manualStore.updateChapter(novel.id, resumeTarget.id, { content: resumedProse, chapterStatus: "completed" });
        realServiceWrites += 1;
        await finalizationStore.save(novel.id, resumeTarget.id, `batch-${chapterCount}`, resumedProse, buildDeterministicFinalizationResult(true));
        // Simulate crash between save and caller acknowledgement -> receipt replay stays idempotent & stale save rejects!
        const loadedReceipt = await finalizationStore.load(novel.id, resumeTarget.id, `batch-${chapterCount}`);
        assert.ok(loadedReceipt && loadedReceipt.content === resumedProse && loadedReceipt.result.pass === true);
        await finalizationStore.save(novel.id, resumeTarget.id, `batch-${chapterCount}`, resumedProse, buildDeterministicFinalizationResult(true));
        await assert.rejects(
          () => finalizationStore.save(novel.id, resumeTarget.id, `batch-${chapterCount}`, "过期旧稿内容", buildDeterministicFinalizationResult(true)),
          (err) => err.name === "ChapterArtifactSyncBoundaryError",
        );
        resumedExecutedOrders.push(nextUnclosed.order);
      },
    },
    runtime: {
      now: () => new Date(),
      workerId: () => `sim-worker-${chapterCount}`,
      nextId: () => randomUUID(),
      leaseExpiresAt: (now) => new Date(now.getTime() + 60_000),
      sleep: async () => {},
    },
  });

  for (let poll = 0; poll < 3; poll += 1) {
    assert.equal(await worker.tick(), false);
  }
  assert.equal(workerInvokedCount, 0);
  const controlAfterPolling = await runRepo.getControl(runIdQuality);
  const jobAfterPolling = await prisma.generationJob.findUnique({ where: { id: qfJob.id } });
  assert.equal(controlAfterPolling?.status, "paused");
  assert.equal(jobAfterPolling?.pendingManualRecovery, true);
  assert.equal(((await prisma.chapter.findUniqueOrThrow({ where: { id: resumeTarget.id } })).content ?? "").trim(), "");

  // Explicit user resume via REAL PrismaCommandRepository + resumeBusiness (clears pendingManualRecovery in tx!)
  const commandRepo = new PrismaCommandRepository(prisma, { resumeBusiness });
  const resumedCommand = await commandRepo.transition({
    id: `cmd-resume-${chapterCount}-${randomUUID().slice(0, 8)}`,
    idempotencyKey: `idem-resume-${runIdQuality}`,
    runId: runIdQuality,
    type: "resume",
    expectedVersion: controlAfterPolling.version,
    event: { type: "resume" },
    payload: { reason: "author_confirmed_boundary" },
  });
  const jobAfterResumeCommand = await prisma.generationJob.findUnique({ where: { id: qfJob.id } });
  assert.equal(resumedCommand.control.status, "running");
  assert.equal(jobAfterResumeCommand?.pendingManualRecovery, false, "Real resumeBusiness command must clear pendingManualRecovery");

  // Worker now leases & executes ONLY the next unclosed chapter (N-1), leaving closed chapters untouched!
  const workerLeasedAfterResume = await worker.tick();
  assert.equal(workerLeasedAfterResume, true);
  assert.equal(workerInvokedCount, 1);
  assert.deepEqual(resumedExecutedOrders, [resumeTarget.order]);

  const closedChaptersAfterResume = await prisma.chapter.findMany({
    where: { id: { in: [batchChapters[0].id, batchChapters[1].id] } },
    select: { id: true, updatedAt: true, content: true },
  });
  for (const row of closedChaptersAfterResume) {
    const before = closedSnapshotById.get(row.id);
    assert.equal(row.updatedAt.getTime(), before.updatedAt.getTime(), "Closed chapter must not be rewritten on resume");
    assert.equal(row.content, before.content);
  }
  const receiptCount = await prisma.chapterArtifactSyncCheckpoint.count({
    where: { novelId: novel.id, chapterId: resumeTarget.id, artifactType: "chapter_pipeline_finalization:v1" },
  });
  if (receiptCount !== 1) duplicateWriteViolations += 1;
  assert.equal(receiptCount, 1);

  const controlAfterResumeTick = await runRepo.getControl(runIdQuality);
  await runRepo.transition(runIdQuality, { type: "complete" }, controlAfterResumeTick.version);

  // ---------------------------------------------------------------------------
  // 7. Sequence & Non-Empty Prose Count Audit
  // ---------------------------------------------------------------------------
  const persistedChapters = await prisma.chapter.findMany({
    where: { novelId: novel.id },
    select: { order: true, content: true },
    orderBy: { order: "asc" },
  });
  const seenOrders = new Set();
  let duplicateChapterOrders = 0;
  let nonEmptyProseChapters = 0;
  for (const row of persistedChapters) {
    if (seenOrders.has(row.order)) duplicateChapterOrders += 1;
    seenOrders.add(row.order);
    if (row.content && row.content.trim().length > 0) nonEmptyProseChapters += 1;
  }
  let missingChapterOrders = 0;
  for (let order = 1; order <= chapterCount; order += 1) {
    if (!seenOrders.has(order)) missingChapterOrders += 1;
  }
  assert.equal(persistedChapters.length, chapterCount);
  assert.equal(nonEmptyProseChapters, chapterCount - 1, `Tier ${chapterCount} must have ${chapterCount - 1} real non-empty prose chapters (+ 1 unwritten target)`);
  assert.equal(missingChapterOrders, 0);
  assert.equal(duplicateChapterOrders, 0);
  assert.equal(duplicateWriteViolations, 0);

  const verifyMs = Number((performance.now() - verifyStart).toFixed(1));
  const totalMs = Number((performance.now() - tierStart).toFixed(1));
  updatePeak(peak, captureMemoryMb());

  return {
    tierChapters: chapterCount,
    nonEmptyProseChapters,
    seededProseChapters: chapterCount - 4,
    serviceWrittenChapters: 3,
    volumeCount: config.volumeCount,
    stageCount: config.stageCount,
    seedMs,
    verifyMs,
    totalMs,
    peakRssMb: peak.rssMb,
    peakHeapUsedMb: peak.heapUsedMb,
    bookEditPromptChars: bookEditPromptText.length,
    chapterContextChars,
    contextBudget: budgetTelemetry,
    realServiceWrites,
    payoffSyncErrors,
    persistedChapters: persistedChapters.length,
    missingChapterOrders,
    duplicateChapterOrders,
    duplicateWriteViolations,
    protectedOverwrites,
    crossVolumeTitleCollisions,
    stagesPreserved: stagesInSnapshot.length === config.stageCount,
    constraintsRetained: hasHardConstraint && hasWorldRule,
    completionFirstContinued: cfOutcome.stopSignal === undefined && cfOutcome.debts.length === 1,
    qualityFirstPausedAndHeld: controlAfterPolling?.status === "paused" && workerLeasedAfterResume && workerInvokedCount === 1,
    resumedExecutedOrders,
    passed: true,
  };
}

function loadProductionDeps() {
  const { prisma } = require("../../dist/db/prisma");
  const { batchContextCache } = require("../../dist/services/novel/runtime/BatchContextCache");
  const {
    buildCanonicalStoryInputDigest,
  } = require("../../dist/services/novel/storyWorldSlice/storyWorldSlicePersistence");
  const {
    assessChapterTitleDiversity,
    getChapterTitleCollisionIssue,
  } = require("../../dist/services/novel/volume/chapterTitleDiversity");
  const {
    loadBookEditSnapshot,
    renderBookEditSnapshotText,
    resolveRawOutputToBookEditPlan,
  } = require("../../dist/app/director/bookEditAgent/snapshot");
  const { executeBookEditOperations } = require("../../dist/app/director/bookEditAgent/applyPlan");
  const { reevaluateBookEditPlanDependencies } = require("../../dist/app/director/bookEditAgent/planImpactResolver");
  const { GenerationContextAssembler } = require("../../dist/services/novel/runtime/GenerationContextAssembler");
  const { buildCompressionLog } = require("../../dist/prompting/core/contextBudget");
  const { getAllContextBlocks } = require("../../dist/prompting/prompts/novel/chapterLayeredContext");
  const {
    buildDynamicCharacterGuidance,
    buildParticipants,
  } = require("../../dist/prompting/prompts/novel/chapterLayeredContextCharacters");
  const { buildParticipantText } = require("../../dist/prompting/prompts/novel/chapterLayeredContextShared");
  const { encodeAttributedVoiceQuote } = require("../../dist/services/novel/characterDialogue/voiceContext");
  const { ManualChapterStore } = require("../../dist/services/novel/chapterEditor/persistence/ManualChapterStore");
  const { DefaultNovelApplicationServices } = require("../../dist/services/novel/application/NovelApplicationServices");
  const { ChapterPipelineFinalizationStore } = require("../../dist/services/novel/runtime/artifactSync/ChapterPipelineFinalizationStore");
  const { mergeRegeneratedWorkspaceWithLatest } = require("../../dist/services/novel/volume/volumeRegenerationGuard");
  const { buildVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
  const {
    CHAPTER_ARTIFACT_BOUNDARY_TYPE,
    buildChapterArtifactContentHash,
  } = require("../../dist/services/novel/runtime/artifactSync");
  const { readBatchOutcome } = require("../../dist/app/director/batchOutcome");
  const { resolveDirectorIssueDecision } = require("@ai-novel/shared/types/directorIssue");
  const { PrismaRunRepository } = require("../../dist/modules/director/infrastructure/prismaRunRepository");
  const { PrismaCommandRepository } = require("../../dist/modules/director/infrastructure/prismaCommandRepository");
  const { resumeBusiness } = require("../../dist/app/director/savedContent");
  const { DirectorWorker } = require("../../dist/modules/director/application/worker");

  return {
    prisma,
    batchContextCache,
    buildCanonicalStoryInputDigest,
    assessChapterTitleDiversity,
    getChapterTitleCollisionIssue,
    loadBookEditSnapshot,
    renderBookEditSnapshotText,
    resolveRawOutputToBookEditPlan,
    executeBookEditOperations,
    reevaluateBookEditPlanDependencies,
    GenerationContextAssembler,
    buildCompressionLog,
    getAllContextBlocks,
    buildDynamicCharacterGuidance,
    buildParticipants,
    buildParticipantText,
    encodeAttributedVoiceQuote,
    ManualChapterStore,
    DefaultNovelApplicationServices,
    ChapterPipelineFinalizationStore,
    mergeRegeneratedWorkspaceWithLatest,
    buildVolumeWorkspaceDocument,
    CHAPTER_ARTIFACT_BOUNDARY_TYPE,
    buildChapterArtifactContentHash,
    readBatchOutcome,
    resolveDirectorIssueDecision,
    PrismaRunRepository,
    PrismaCommandRepository,
    resumeBusiness,
    DirectorWorker,
  };
}

async function runLongFormSimulation(options = {}) {
  const tiers = options.tiers ?? DEFAULT_TIERS;
  const deps = options.deps ?? loadProductionDeps();
  const startedAt = new Date().toISOString();
  const tierResults = [];

  for (const chapterCount of tiers) {
    const result = await runSingleTierSimulation({ chapterCount, deps });
    tierResults.push(result);
  }

  return {
    issue: "#415 Stage 4",
    verificationScope: "deterministic_simulation_gate",
    startedAt,
    completedAt: new Date().toISOString(),
    allPassed: tierResults.every((item) => item.passed),
    tiers: tierResults,
    unverifiedSeparateMilestones: [
      {
        id: "real_model_2000_chapter_sampling",
        status: "not_run",
        note: "真实模型 2000 章长篇采样与创作质量评估属于独立里程碑，未在本确定性仿真门禁中执行。",
      },
      {
        id: "tight_budget_hard_cap_compression",
        status: "not_run",
        note: "320 tokens 紧预算验证了必选核心约束块保留与非必选块裁剪/摘要，但按现有策略必选块允许超额；强硬上限压缩属于独立策略边界，未在本门禁验证。",
      },
      {
        id: "manual_ui_multi_font_size_acceptance",
        status: "not_run",
        note: "浏览器四档字号与视觉/手动交互验收由用户执行，代码级构建已通过。",
      },
    ],
  };
}

function formatSimulationMarkdown(report) {
  const lines = [
    "# Issue #415 阶段四：长篇确定性联合仿真报告",
    "",
    `- 运行时间：${report.startedAt} -> ${report.completedAt}`,
    `- 验证范围：隔离 SQLite + 真实保存/定稿/恢复/改书/策略服务（全规模非空正文 + 真实服务故障注入，无真实 LLM 采样）`,
    `- 总体结论：${report.allPassed ? `PASS（全部 ${report.tiers.length} 个档位通过）` : "FAIL"}`,
    "",
    "| 档位（规划/非空正文） | 卷/阶段 | 总耗时(ms) | 峰值 RSS/Heap(MB) | 改书/末章上下文(字符) | 末章预算(used/max/drop) | 真实写入 | 伏笔错误 | 缺章/重序/重写入/越权 | 策略暂停 |",
    "| :---: | :---: | ---: | :---: | :---: | :---: | ---: | ---: | :---: | :---: |",
  ];

  for (const t of report.tiers) {
    const budget = t.contextBudget ?? { usedTokens: 0, budgetTokens: 0, droppedCount: 0 };
    lines.push(
      `| ${t.tierChapters}/${t.nonEmptyProseChapters} | ${t.volumeCount}/${t.stageCount} | ${t.totalMs} | ${t.peakRssMb}/${t.peakHeapUsedMb} | ${t.bookEditPromptChars}/${t.chapterContextChars} | ${budget.usedTokens}/${budget.budgetTokens}/${budget.droppedCount} | ${t.realServiceWrites} | ${t.payoffSyncErrors} | ${t.missingChapterOrders}/${t.duplicateChapterOrders}/${t.duplicateWriteViolations}/${t.protectedOverwrites} | ${t.completionFirstContinued && t.qualityFirstPausedAndHeld ? "PASS" : "FAIL"} |`,
    );
  }

  lines.push(
    "",
    "## 未覆盖范围与独立里程碑（显式声明）",
    "",
    ...report.unverifiedSeparateMilestones.map((item) => `- **${item.id}**（\`${item.status}\`）：${item.note}`),
  );
  return lines.join("\n");
}

function parseCliArgs(argv) {
  const args = { tiers: DEFAULT_TIERS, reportPath: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--tiers" && argv[i + 1]) {
      args.tiers = argv[i + 1]
        .split(",")
        .map((v) => Number.parseInt(v.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0);
      i += 1;
    } else if (token === "--report" && argv[i + 1]) {
      args.reportPath = argv[i + 1];
      i += 1;
    } else if (token === "--json") {
      args.json = true;
    }
  }
  return args;
}

if (require.main === module) {
  const Sqlite = require("better-sqlite3");
  const { fullSchemaSql } = require("../../tests/production/persistence/sqliteFixture.cjs");
  const cliArgs = parseCliArgs(process.argv.slice(2));
  const database = path.join(mkdtempSync(path.join(tmpdir(), "issue-415-stage4-cli-")), "isolated.sqlite");
  const sqlite = new Sqlite(database);
  sqlite.exec(fullSchemaSql());
  sqlite.close();
  process.env.DATABASE_URL = `file:${database}`;
  process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

  const deps = loadProductionDeps();
  runLongFormSimulation({ tiers: cliArgs.tiers, deps })
    .then(async (report) => {
      const output = cliArgs.json ? JSON.stringify(report, null, 2) : formatSimulationMarkdown(report);
      console.log(output);
      if (cliArgs.reportPath) {
        fs.mkdirSync(path.dirname(path.resolve(cliArgs.reportPath)), { recursive: true });
        fs.writeFileSync(path.resolve(cliArgs.reportPath), output, "utf8");
      }
      await deps.prisma.$disconnect();
      if (!report.allPassed) process.exitCode = 1;
    })
    .catch(async (error) => {
      console.error(error);
      await deps.prisma.$disconnect().catch(() => {});
      process.exitCode = 1;
    });
}

module.exports = {
  DEFAULT_TIERS,
  buildUniqueChapterTitle,
  runSingleTierSimulation,
  runLongFormSimulation,
  formatSimulationMarkdown,
  loadProductionDeps,
};
