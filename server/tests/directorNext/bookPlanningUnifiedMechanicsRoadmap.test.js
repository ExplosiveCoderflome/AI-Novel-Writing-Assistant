const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildOpeningConfirmRequest,
} = require("../../dist/app/director/bookOpeningAgent/launch.js");
const {
  createEmptyOpeningBrief,
  mergeBookOpeningBrief,
} = require("../../dist/app/director/bookOpeningAgent/brief.js");
const {
  STORY_MACRO_RESPONSE_SCHEMA,
  extractBookMechanicsFromConstraintEngineJson,
  formatBookMechanicsSummary,
  formatBookRoadmapSummary,
  normalizeBookMechanics,
  normalizeBookRoadmap,
} = require("../../dist/services/novel/storyMacro/storyMacroPlanSchema.js");
const {
  buildConstraintEngine,
  mergeLockedFields,
} = require("../../dist/services/novel/storyMacro/storyMacroConstraintEngine.js");
const {
  mapRowToPlan,
  serializeConstraintPayload,
} = require("../../dist/services/novel/storyMacro/storyMacroPlanPersistence.js");
const {
  buildCharacterCastContextBlocks,
} = require("../../dist/prompting/prompts/novel/characterPreparation.contextBlocks.js");
const {
  buildStoryMacroContext,
} = require("../../dist/prompting/prompts/novel/volume/shared.js");

const SAMPLE_EXPANSION = {
  expanded_premise: "一个只想种田苟命的杂役弟子，因灵田产出逆天被迫一步步踏入更大修真格局。",
  protagonist_core: "表面藏拙苟命，实则守田护人。",
  conflict_engine: "解决旧麻烦的方式暴露手艺，引来更大势力。",
  conflict_layers: {
    external: "宗门执法堂到外部坊市与魔道势力的层层施压。",
    internal: "只想安稳种田与不得不出手的拉扯。",
    relational: "同门与伙伴因灵田利益绑定。",
  },
  mystery_box: "灵田为何能催生逆天灵植，其根源与旧秘何关？",
  emotional_line: "轻松日常与反差热血交替推进。",
  setpiece_seeds: ["灵植夜长引执法堂", "灵田产物流入坊市惊动外宗"],
  tone_reference: "轻松接地气、反差热血。",
};

const SAMPLE_DECOMPOSITION = {
  selling_point: "苟命杂役×被迫热血",
  core_conflict: "想藏拙却越种越藏不住",
  main_hook: "灵田究竟埋着什么旧秘？",
  progression_loop: "藏拙→惹祸→被迫出手→引来更大舞台→再藏拙",
  growth_path: "从只守三分薄田到护住身边人与整片灵脉",
  major_payoffs: ["第一次被迫出手", "灵田产出惊动外部坊市", "直面跨宗门大劫"],
  ending_flavor: "守住初心仍嘴硬只想种田",
};

test("book opening early launch preserves unified mechanics and marks tentative AI assumptions", () => {
  const brief = mergeBookOpeningBrief(
    createEmptyOpeningBrief("zh-CN"),
    {
      workingTitle: "杂役不想飞升",
      logline: "一个只想种田苟命的杂役弟子，总被迫接大活。",
      sellingPoint: "苟命杂役×被迫热血",
      coreConflict: "越想低调越藏不住",
      protagonistPath: "从藏拙杂役成长为跨势力关键人物",
      mechanicsSummary: "修真界存在炼气、筑基等境界；主角种田手艺只论代价不设等级。",
      aiAssumptions: ["暂定 90 章篇幅", "青云宗仅作为开篇第一站"],
    },
    { genres: [], storyModes: [] },
    "zh-CN",
  );

  const confirm = buildOpeningConfirmRequest({
    sessionId: "open_test_1",
    brief,
    conversationSummary: "作者想写轻松修仙种田苟道文。",
    readyToLaunch: false,
  });

  assert.match(confirm.idea, /全书适用运行机制：修真界存在炼气、筑基等境界/);
  assert.match(confirm.idea, /AI 暂定假设（非作者硬锁定，不得扩写成全书禁令）/);
  assert.match(confirm.idea, /确认范围提示：作者在开书讨论未全部收尾前即启动规划/);
});

test("story macro supports unified mechanics and expanding vs fixed-stage roadmaps with full backward compatibility", () => {
  // 1. Legacy payload without mechanics or roadmap still parses cleanly
  const legacyParsed = STORY_MACRO_RESPONSE_SCHEMA.parse({
    expansion: SAMPLE_EXPANSION,
    decomposition: SAMPLE_DECOMPOSITION,
    constraints: ["每次出手必须是被迫的", "产出必带代价"],
    issues: [],
  });
  assert.equal(legacyParsed.mechanics, undefined);
  assert.equal(legacyParsed.roadmap, undefined);

  // 2. Expanding xianxia payload with mixed mechanics (ranked cultivation + unranked craft)
  const expandingParsed = STORY_MACRO_RESPONSE_SCHEMA.parse({
    expansion: SAMPLE_EXPANSION,
    decomposition: SAMPLE_DECOMPOSITION,
    constraints: ["每次出手必须是被迫的", "产出必带代价"],
    mechanics: {
      mode: "custom",
      domain: "修仙境界与灵田手艺",
      ruleSummary: "修真界存在炼气、筑基、金丹等有序境界；种田手艺只论熟练与暴露代价，不设额外等级。",
      appliesTo: "角色修为按境界表达；灵田产出按异象与代价制衡。",
    },
    roadmap: {
      stageScopeMode: "expanding",
      bookBounds: "从低阶宗门青云宗起步，逐步扩展到外宗、坊市、魔道势力与更上层修真格局。",
      openingScope: "青云宗外门杂役院与后山灵田（仅开篇第一站）。",
      futurePossibilities: ["青云宗外坊市与丹药流转", "正魔边境灵脉争夺"],
      changeAxes: ["势力格局", "手艺暴露度", "人物责任"],
      stages: [
        {
          stageId: "stage-1",
          name: "青云宗藏拙起步",
          stageScope: "青云宗杂役灵田与执法堂",
          changeFocus: "从完全隐匿到小范围暴露",
          triggerAndDecision: "灵植夜长引执法堂，被迫出手遮掩",
          costAndConsequence: "被执法堂与内门师兄盯上",
          exitEvidence: "灵田异象首次牵出宗门旧秘线索",
        },
        {
          stageId: "stage-2",
          name: "坊市外泄与跨宗暗流",
          stageScope: "青云宗与山门外坊市",
          changeFocus: "麻烦从宗内规矩升级为外部利益争夺",
          triggerAndDecision: "丹药流出山门引来魔道与外宗查探",
          costAndConsequence: "必须为护住身边人离开安全区",
          exitEvidence: "首次正面挫败外部大势力觊觎",
        },
      ],
    },
    issues: [],
  });

  const mechanics = normalizeBookMechanics(expandingParsed.mechanics);
  const roadmap = normalizeBookRoadmap(expandingParsed.roadmap);
  const engine = buildConstraintEngine({
    expansion: SAMPLE_EXPANSION,
    decomposition: SAMPLE_DECOMPOSITION,
    constraints: ["每次出手必须是被迫的", "产出必带代价"],
    mechanics,
    roadmap,
  });

  // phase_model derives from roadmap stages
  assert.equal(engine.phase_model.length, 2);
  assert.equal(engine.phase_model[0].name, "青云宗藏拙起步");
  assert.match(engine.phase_model[1].goal, /坊市/);

  // Persisted round-trip via mapRowToPlan preserves mechanics and roadmap
  const now = new Date();
  const persistedJson = serializeConstraintPayload({
    constraints: ["每次出手必须是被迫的", "产出必带代价"],
    constraintEngine: engine,
  });
  const mappedPlan = mapRowToPlan({
    id: "macro-1",
    novelId: "novel-1",
    storyInput: "测试",
    expansionJson: JSON.stringify(SAMPLE_EXPANSION),
    decompositionJson: JSON.stringify(SAMPLE_DECOMPOSITION),
    issuesJson: "[]",
    lockedFieldsJson: "{}",
    constraintEngineJson: persistedJson,
    stateJson: JSON.stringify({ currentPhase: 0, progress: 0, protagonistState: "" }),
    createdAt: now,
    updatedAt: now,
  });

  assert.equal(mappedPlan.constraintEngine.mechanics.mode, "custom");
  assert.equal(mappedPlan.constraintEngine.roadmap.stageScopeMode, "expanding");
  assert.equal(mappedPlan.constraintEngine.roadmap.stages.length, 2);

  // Unified mechanics flows identically into character essential block & volume context
  const mechanicsText = extractBookMechanicsFromConstraintEngineJson(persistedJson);
  assert.ok(mechanicsText);
  assert.match(mechanicsText, /炼气、筑基、金丹/);
  const charBlocks = buildCharacterCastContextBlocks({
    projectTitle: "杂役不想飞升",
    storyInput: "测试",
    mechanicsDecisionText: mechanicsText,
  });
  const essential = charBlocks.find((b) => b.id === "character_cast_essential_constraints");
  assert.ok(essential);
  assert.match(essential.content, /炼气、筑基、金丹/);

  const volumeMacroText = buildStoryMacroContext(mappedPlan);
  assert.match(volumeMacroText, /开放递进舞台/);
  assert.match(volumeMacroText, /青云宗藏拙起步/);
  assert.match(volumeMacroText, /修仙境界与灵田手艺/);

  // Locked field merge keeps mechanics and roadmap intact
  const merged = mergeLockedFields(
    { expansion: SAMPLE_EXPANSION, decomposition: SAMPLE_DECOMPOSITION, constraints: [] },
    { expansion: SAMPLE_EXPANSION, decomposition: SAMPLE_DECOMPOSITION, constraints: [], mechanics, roadmap },
    { selling_point: true },
  );
  assert.equal(merged.mechanics.domain, "修仙境界与灵田手艺");
  assert.equal(merged.roadmap.stages.length, 2);

  // 3. Anti-template fixed-stage mystery (single hotel, no supernatural power levels)
  const hotelRoadmap = normalizeBookRoadmap({
    stageScopeMode: "fixed_stage",
    bookBounds: "全书限定在雪夜孤岛旅馆内，不强行增加外景。",
    openingScope: "暴雪封路当晚的旅馆大堂与客房。",
    futurePossibilities: [],
    changeAxes: ["证据链", "证词可信度", "嫌疑顺序"],
    stages: [
      {
        stageId: "stage-1",
        name: "第一具尸体与不在场证明",
        stageScope: "旅馆大堂与二楼客房",
        changeFocus: "全员表面无懈可击的不在场证明出现第一道裂缝",
        triggerAndDecision: "停电后发现死者，主角决定封锁现场核对时间线",
        costAndConsequence: "引发房客互疑并暴露主角自身秘密",
        exitEvidence: "一条关键不在场证明被物证证伪",
      },
    ],
  });
  const hotelMechanics = normalizeBookMechanics({
    mode: "none",
    domain: "现实刑侦与物理时间线",
    ruleSummary: "纯现实推理，无超自然能力或战力等级，一切突破必须依赖物证与证词逻辑。",
  });
  assert.match(formatBookRoadmapSummary(hotelRoadmap), /固定单舞台\/密闭舞台/);
  assert.match(formatBookMechanicsSummary(hotelMechanics), /不设战力等级/);
});
