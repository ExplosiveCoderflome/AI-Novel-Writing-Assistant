const test = require("node:test");
const assert = require("node:assert/strict");
const { selectContextBlocks } = require("../../dist/prompting/core/contextSelection.js");
const { buildDirectorBookContractContextBlocks } = require("../../dist/prompting/prompts/novel/planningContextBlocks.js");
const { directorBookContractPrompt } = require("../../dist/prompting/prompts/novel/directorPlanning.prompts.js");
const {
  buildVolumeSkeletonContextBlocks,
  buildVolumeStrategyContextBlocks,
  buildVolumeStrategyCritiqueContextBlocks,
} = require("../../dist/prompting/prompts/novel/volume/contextBlocks.js");
const {
  createVolumeStrategyPrompt,
  volumeStrategyCritiquePrompt,
} = require("../../dist/prompting/prompts/novel/volume/strategy.prompts.js");
const { createVolumeSkeletonPrompt } = require("../../dist/prompting/prompts/novel/volume/skeleton.prompts.js");
const { buildOpeningConfirmRequest } = require("../../dist/app/director/bookOpeningAgent/launch.js");
const { createEmptyOpeningBrief, mergeBookOpeningBrief } = require("../../dist/app/director/bookOpeningAgent/brief.js");

const SELLING_POINT = "丹道自救与反制必须依托具体操作、材料消耗和失败风险，每一次化解废丹发作或反击欺压者，都在向亲传弟子暴露“这个杂役不该活着”的信号，压迫随之升级——卖点不是丹圣残魂的万能，而是主角在“用丹道续命”与“用丹道暴露”之间的刀尖平衡。";
const FIRST_30 = "前30章要兑现：写清周鸣被塞废丹、被派去清理废弃丹房的憋屈处境；让丹圣残魂正式亮相并点破他丹田里的三颗废丹和掌门亲传弟子有关；主角在残魂指点下开始用丹道自救并解决第一波直接欺压他的人；同时把“亲传弟子为什么害他”这条悬念立住。";
const LOGLINE = "宗门杂役周鸣被掌门亲传弟子暗中塞入三颗废丹，又被派去清理废弃丹房，却从炸裂的丹炉里唤出一个自称丹圣的残魂；在残魂指点下，他拆解废丹、偷学炼丹、用废料换取修炼资源，从杂役一步步破境翻身。";
const FINAL_STAGE = "丹道登顶";

const storyMacroPlan = {
  storyInput: "test",
  expansion: {
    expanded_premise: "周鸣在废弃丹房唤醒丹圣残魂，以丹道自救、反制与揭秘为主线，从宗门底层一路走向更广阔的丹道世界。",
    conflict_engine: "每一次丹道自救都会留下痕迹，迫使亲传弟子及其背后势力不断升级压迫。",
    mystery_box: "三颗废丹的真实用途、亲传弟子背后的人、丹圣残魂的来历与目的。",
  },
  decomposition: {
    selling_point: SELLING_POINT,
    core_conflict: "杂役周鸣必须在亲传弟子察觉之前拆解体内废丹，而每一次自救都会留下暴露自己的痕迹。",
    main_hook: "炸裂丹炉里唤出的丹圣残魂一眼点破：你丹田里的三颗废丹，是有人拿你试药。",
    progression_loop: "废丹发作或被欺压 -> 残魂指点并付出代价 -> 具体丹道操作化解 -> 留下痕迹引来更高一层压迫。",
    growth_path: "从被动压毒的杂役，到宗门丹道天才，再到走出山门、开创自己丹道的一代丹圣。",
    major_payoffs: ["第一次公开反制", "扳倒亲传弟子", "超越残魂"],
    ending_flavor: "主角依靠自身丹道本事超越残魂，付出代价后获得自由，留下温暖而悠远的余味。",
  },
  constraints: ["每次化解危机必须写出具体丹道操作", "残魂指导必须有代价", "反派压迫须有合理动机"],
  constraintEngine: {
    roadmap: {
      stageScopeMode: "expanding",
      bookBounds: "从宗门杂役院出发，逐步走向外门、内门乃至宗门之外的丹道势力与更广阔的修炼世界。",
      openingScope: "宗门杂役院与废弃丹房（仅开篇第一站）。",
      futurePossibilities: ["王朝丹师组织", "各大宗门丹会", "古老丹道传承遗迹"],
      changeAxes: ["能力", "证据", "地位", "认知"],
      stages: [
        ["绝境求生", "杂役院与废弃丹房", "从等死到稳住废丹"],
        ["宗门崛起", "内门与宗门丹堂", "扳倒亲传弟子"],
        ["走出山门", "王朝与各大宗门", "脱离宗门庇护"],
        ["大陆争锋", "大陆顶级势力", "揭开废丹背后的组织"],
        [FINAL_STAGE, "整个修炼世界", "超越残魂，开创丹道"],
      ].map(([name, stageScope, changeFocus], index) => ({
        stageId: `stage-${index + 1}`,
        name,
        stageScope,
        changeFocus,
        triggerAndDecision: "关键阻力出现，主角选择用丹道正面破局",
        costAndConsequence: "暴露更多底牌，引来更高层级的对手",
        exitEvidence: "阶段目标以公开可见的结果兑现",
      })),
    },
  },
  issues: [],
  lockedFields: {},
  state: { currentPhase: 0, progress: 0, protagonistState: "" },
};

function selectedText(blocks, policy) {
  const selection = selectContextBlocks(blocks, policy);
  return { selection, text: selection.selectedBlocks.map((block) => block.content).join("\n") };
}

function longOpeningStoryInput(summaryChars) {
  const ideaLines = [
    "暂定书名：废丹里爬出个丹圣",
    `核心设定：${LOGLINE}`,
    `核心卖点：${SELLING_POINT}`,
    "核心冲突：杂役周鸣必须在亲传弟子察觉之前拆解体内废丹。",
    "主角成长线：从被动压毒的杂役成长为开创丹道的一代丹圣。",
    "结局方向：周鸣超越残魂生前的成就，走出宗门，在整个修炼世界开创自己的丹道。",
    `前 30 章承诺：${FIRST_30}`,
    `对话要点：${"作者希望丹道细节扎实，主角不靠外挂代打，反派动机合理。".repeat(40).slice(0, summaryChars)}`,
  ];
  const candidate = { workingTitle: "废丹里爬出个丹圣", logline: LOGLINE, sellingPoint: SELLING_POINT, endingDirection: "开创丹道" };
  return `${ideaLines.join("\n")}\n\n已选定的开书方向：\n${JSON.stringify(candidate)}`;
}

test("book opening launch carries the brief ending direction as its own story input line", () => {
  const brief = mergeBookOpeningBrief(
    createEmptyOpeningBrief("zh-CN"),
    {
      workingTitle: "废丹里爬出个丹圣",
      logline: LOGLINE,
      endingDirection: "周鸣超越残魂，走出宗门，在整个修炼世界开创自己的丹道。",
      first30ChapterPromise: FIRST_30,
    },
    { genres: [], storyModes: [] },
    "zh-CN",
  );
  const confirm = buildOpeningConfirmRequest({ sessionId: "open_ending", brief, conversationSummary: "", readyToLaunch: true });
  const lines = confirm.idea.split("\n");
  const endingIndex = lines.findIndex((line) => line.startsWith("结局方向："));
  assert.ok(endingIndex > 0, "ending direction must be a labeled idea line");
  assert.match(lines[endingIndex], /开创自己的丹道/);
  assert.ok(endingIndex < lines.findIndex((line) => line.startsWith("前 30 章承诺：")));
});

test("book contract context keeps the whole-book roadmap and the opening ending direction under budget pressure", () => {
  for (const summaryChars of [0, 300, 800]) {
    const idea = longOpeningStoryInput(summaryChars);
    const blocks = buildDirectorBookContractContextBlocks({
      idea,
      context: { title: "废丹里爬出个丹圣", estimatedChapterCount: 420 },
      candidate: {
        id: "novel-1", workingTitle: "废丹里爬出个丹圣", logline: LOGLINE, positioning: "", sellingPoint: SELLING_POINT,
        coreConflict: storyMacroPlan.decomposition.core_conflict, protagonistPath: storyMacroPlan.decomposition.growth_path,
        endingDirection: storyMacroPlan.decomposition.ending_flavor, hookStrategy: storyMacroPlan.decomposition.main_hook,
        progressionLoop: storyMacroPlan.decomposition.progression_loop, whyItFits: "", toneKeywords: [], targetChapterCount: 420,
      },
      storyMacroPlan,
      targetChapterCount: 420,
    });
    const { selection, text } = selectedText(blocks, directorBookContractPrompt.contextPolicy);
    assert.ok(selection.selectedBlocks.some((block) => block.id === "whole_book_direction"), `roadmap block kept (${summaryChars})`);
    assert.match(text, new RegExp(FINAL_STAGE), `final roadmap stage visible (${summaryChars})`);
    assert.match(text, /结局方向：周鸣超越残魂生前的成就/, `opening ending direction visible (${summaryChars})`);
    assert.match(text, /前 30 章承诺/, `opening promise still visible (${summaryChars})`);
    assert.equal(text.match(/开放递进舞台/g)?.length, 1, "roadmap is not duplicated across blocks");
  }
});

function volumeNovel() {
  const mode = (label, name) => [
    `${label}：${name}`,
    "说明：围绕角色能力、认知和阶段门槛突破构建阅读快感。",
    "核心驱动：通过清晰可感的成长曲线和阶段突破持续拉动阅读。",
    "读者奖励：读者不断看到能力、地位或认知层级获得实质提升。",
    "章节推进单位：单章推进一次积累、一次卡点试探或一次成长兑现。",
    "卷末兑现：卷末完成一个清晰等级、境界或阶段跃迁。",
    "允许的冲突形式：瓶颈、试炼、资源不足、同层竞争",
    "禁止的冲突形式：成长全靠旁白略过、突破没有代价和铺垫、升级后没有任何兑现",
    "化解方式：通过积累、训练、实战和关键顿悟完成成长突破。",
    "必须反复出现的信号：成长门槛、突破反馈、阶段变化",
    "必须避免的跑偏信号：升级像流水账、能力提升没有剧情后果",
  ].join("\n");
  return {
    title: "废丹里爬出个丹圣",
    description: LOGLINE,
    targetAudience: "喜欢底层逆袭、规则内打脸和硬核丹道细节的玄幻男频读者",
    bookSellingPoint: SELLING_POINT,
    competingFeel: null,
    first30ChapterPromise: FIRST_30,
    commercialTagsJson: null,
    estimatedChapterCount: 420,
    defaultChapterLength: 2800,
    narrativePov: null,
    pacePreference: null,
    emotionIntensity: null,
    storyModePromptBlock: [mode("主流派模式", "升级成长"), mode("副流派模式", "打脸流")].join("\n\n"),
    genre: { name: "玄幻" },
    characters: ["周鸣", "丹圣残魂", "亲传弟子", "杂役管事", "丹房执事", "同屋杂役"].map((name) => ({
      name, role: "核心角色", currentGoal: "在宗门压力下推进自己的长期目标并留下可追踪的行动痕迹", currentState: "处于开篇局势中，尚未与主角正面摊牌",
    })),
  };
}

const volumeCountGuidance = {
  chapterBudget: 420,
  targetChapterRange: { min: 40, max: 60, ideal: 50 },
  allowedVolumeCountRange: { min: 6, max: 12 },
  decisionVolumeCountRange: { min: 7, max: 10 },
  volumeScaleProfile: "long_serial",
  volumeCountRationale: "420 chapters long serial",
  systemRecommendedVolumeCount: 8,
  recommendedVolumeCount: 8,
  hardPlannedVolumeRange: { min: 1, max: 3 },
  userPreferredVolumeCount: null,
  respectedExistingVolumeCount: null,
};

test("volume strategy and critique keep the final roadmap stage with two story modes and six characters", () => {
  const base = { novel: volumeNovel(), workspace: { volumes: [] }, storyMacroPlan, volumeCountGuidance };
  const strategy = selectedText(buildVolumeStrategyContextBlocks(base), createVolumeStrategyPrompt().contextPolicy);
  assert.match(strategy.text, new RegExp(FINAL_STAGE));
  assert.match(strategy.text, /growth path: .*一代丹圣/);

  const strategyPlan = {
    recommendedVolumeCount: 8, hardPlannedVolumeCount: 3, readerRewardLadder: "逐卷升级", escalationLadder: "从宗门到天下",
    midpointShift: "走出山门", notes: "", uncertainties: [],
    volumes: Array.from({ length: 8 }, (_, index) => ({
      sortOrder: index + 1, planningMode: index < 3 ? "hard" : "soft", roleLabel: `第${index + 1}阶段`,
      coreReward: "阶段兑现", escalationFocus: "压力升级",
    })),
  };
  const critique = selectedText(buildVolumeStrategyCritiqueContextBlocks({ ...base, strategyPlan }), volumeStrategyCritiquePrompt.contextPolicy);
  assert.match(critique.text, new RegExp(FINAL_STAGE));

  const skeleton = selectedText(
    buildVolumeSkeletonContextBlocks({ ...base, strategyPlan, chapterBudget: 420 }),
    createVolumeSkeletonPrompt(8).contextPolicy,
  );
  assert.match(skeleton.text, new RegExp(FINAL_STAGE));
  assert.match(skeleton.text, /growth path: .*一代丹圣/);
});

test("whole-book direction block is omitted for books without a story macro", () => {
  const blocks = buildVolumeStrategyContextBlocks({ novel: volumeNovel(), workspace: { volumes: [] }, storyMacroPlan: null, volumeCountGuidance });
  assert.equal(blocks.some((block) => block.id === "whole_book_direction"), false);
  assert.match(blocks.find((block) => block.id === "macro_constraints").content, /story macro is missing/);
});
