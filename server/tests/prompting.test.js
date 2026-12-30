const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildCompressionLog,
  createContextBlock,
} = require("../dist/prompting/core/contextBudget.js");
const {
  promptSlotOverrideService,
} = require("../dist/prompting/slots/PromptSlotOverrideService.js");
const {
  NOVEL_PROMPT_BUDGETS,
} = require("../dist/prompting/prompts/novel/promptBudgetProfiles.js");
const {
  runTextPrompt,
  runStructuredPrompt,
  setPromptRunnerLLMFactoryForTests,
  setPromptRunnerStructuredInvokerForTests,
  streamStructuredPrompt,
  streamTextPrompt,
} = require("../dist/prompting/core/promptRunner.js");
const {
  getPromptQualitySnapshot,
  resetPromptQualityTelemetryForTests,
} = require("../dist/prompting/core/promptQualityTelemetry.js");
const {
  selectContextBlocks,
} = require("../dist/prompting/core/contextSelection.js");
const {
  getRegisteredPromptAsset,
} = require("../dist/prompting/registry.js");
const {
  resolveWorkflow,
  listWorkflowDefinitions,
} = require("../dist/prompting/workflows/workflowRegistry.js");
const {
  plannerChapterPlanPrompt,
} = require("../dist/prompting/prompts/planner/plannerPlan.prompts.js");
const {
  genreTreePrompt,
} = require("../dist/prompting/prompts/genre/genre.prompts.js");
const {
  titleGenerationPrompt,
} = require("../dist/prompting/prompts/helper/titleGeneration.prompt.js");
const {
  styleDetectionPrompt,
  styleRewritePrompt,
  styleGenerationPrompt,
  styleProfileExtractionPrompt,
  styleProfileFromBookAnalysisPrompt,
  styleProfileFromBriefPrompt,
} = require("../dist/prompting/prompts/style/style.prompts.js");
const {
  chapterWriterPrompt,
} = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
const {
  compilePromptTemplate,
} = require("../dist/prompting/templates/templateCompiler.js");
const {
  promptTemplateOverrideService,
} = require("../dist/prompting/templates/PromptTemplateOverrideService.js");
const {
  chapterArtifactDeltaPrompt,
  chapterArtifactDeltaOutputSchema,
} = require("../dist/prompting/prompts/novel/chapterArtifactDelta.prompts.js");
const {
  characterMindSnapshotPrompt,
  buildCharacterMindContextBlocks,
} = require("../dist/prompting/prompts/novel/characterMind.prompts.js");
const {
  characterMindSnapshotResponseSchema,
} = require("../dist/prompting/prompts/novel/characterMind.promptSchemas.js");
const {
  characterInfluenceOptionsPrompt,
  buildCharacterInfluenceContextBlocks,
} = require("../dist/prompting/prompts/novel/characterInfluence.prompts.js");
const {
  characterInfluenceOptionsResponseSchema,
} = require("../dist/prompting/prompts/novel/characterInfluence.promptSchemas.js");
const {
  characterDialogueTurnPrompt,
  buildCharacterDialogueContextBlocks,
} = require("../dist/prompting/prompts/novel/characterDialogue.prompts.js");
const {
  characterDialogueTurnResponseSchema,
} = require("../dist/prompting/prompts/novel/characterDialogue.promptSchemas.js");
const {
  worldDraftGenerationPrompt,
  worldDraftRefineAlternativesPrompt,
  worldSkeletonGenerationPrompt,
} = require("../dist/prompting/prompts/world/worldDraft.prompts.js");
const {
  createVolumeStrategyPrompt,
} = require("../dist/prompting/prompts/novel/volume/strategy.prompts.js");
const {
  createVolumeSkeletonPrompt,
} = require("../dist/prompting/prompts/novel/volume/skeleton.prompts.js");
const {
  storyModeChildPrompt,
  storyModeExpansionPrompt,
  storyModeTreePrompt,
} = require("../dist/prompting/prompts/storyMode/storyMode.prompts.js");
const {
  bookAnalysisSourceNotePrompt,
  bookAnalysisSectionPrompt,
} = require("../dist/prompting/prompts/bookAnalysis/bookAnalysis.prompts.js");
const {
  sanitizeWriterContextBlocks,
} = require("../dist/prompting/prompts/novel/chapterLayeredContext.js");
const {
  renderBookContractText,
  summarizeStateSnapshot,
} = require("../dist/prompting/prompts/novel/chapterLayeredContextShared.js");
const {
  buildWriterStyleContractText,
} = require("../dist/services/styleEngine/styleContractText.js");
const {
  directorPlanBlueprintSchema,
} = require("../dist/services/novel/director/runtime/novelDirectorSchemas.js");

const promptKey = (asset) => `${asset.id}@${asset.version}`;

function buildWriterRequiredContextBlocks() {
  return [
    "writing_platform",
    "book_contract",
    "chapter_mission",
    "reader_experience",
    "character_hard_facts",
    "obligation_contract",
    "volume_window",
    "participant_subset",
    "local_state",
    "style_contract",
  ].map((group, index) => createContextBlock({
    id: `${group}-test`,
    group,
    priority: 100 - index,
    required: true,
    content: `${group} 测试内容`,
  }));
}

function getSinglePromptQualityEntry() {
  const snapshot = getPromptQualitySnapshot();
  assert.equal(snapshot.length, 1);
  return snapshot[0];
}

test("prompt registry exposes versioned planning assets", () => {
  const keys = [
    "planner.intent.parse@v2",
    "agent.runtime.fallback_answer@v1",
    "agent.runtime.setup_guidance@v1",
    "agent.runtime.setup_ideation@v1",
    "planner.chapter.plan@v4",
    "novel.director.candidates@v2",
    "novel.director.candidate_patch@v1",
    "novel.director.blueprint@v1",
    "novel.character.castOptions@v5",
    "novel.character.castOptions.repair@v3",
    "novel.character.castOptions.zhNormalize@v2",
    "novel.character.castAuto@v4",
    "novel.character.castAuto.members@v4",
    "novel.character.castAuto.repair@v3",
    "novel.character.supplemental@v4",
    "novel.character.supplemental.zhNormalize@v2",
    "novel.character.mind.snapshot@v1",
    "novel.character.influence.options@v1",
    "novel.character.dialogue.turn@v1",
    "novel.story_macro.decomposition@v2",
    "novel.volume.strategy@v5",
    "novel.volume.strategy.critique@v5",
    "novel.volume.skeleton@v6",
    "title.generation@v3",
    "audit.chapter.full@v3",
    "bookAnalysis.source.note@v2",
    "character.base.skeleton@v1",
    "novel.continuation.rewrite_similarity@v1",
    "novel.draft_optimize.selection@v1",
    "novel.draft_optimize.full@v1",
    "novel.framing.suggest@v1",
    "novel.production.characters@v2",
    "state.snapshot.extract@v4",
    "novel.payoff_ledger.sync@v8",
    "novel.characterDynamics.volumeProjection@v3",
    "novel.character_resource.extract_updates@v1",
    "storyMode.child.generate@v1",
    "storyMode.expansion.recommend@v1",
    "storyMode.tree.generate@v1",
    "storyWorldSlice.generate@v1",
    promptKey(styleDetectionPrompt),
    "style.generate@v1",
    promptKey(styleRewritePrompt),
    promptKey(styleProfileExtractionPrompt),
    promptKey(styleProfileFromBookAnalysisPrompt),
    promptKey(styleProfileFromBriefPrompt),
    "style.recommendation@v1",
    "novel.review.chapter@v3",
    promptKey(chapterWriterPrompt),
    promptKey(chapterArtifactDeltaPrompt),
    "world.draft.generate@v1",
    "world.draft.refine@v1",
    "world.draft.refine_alternatives@v1",
    "world.inspiration.concept_card@v2",
    "world.inspiration.localize_concept_card@v1",
    "world.property_options.generate@v2",
    "world.deepening.questions@v1",
    "world.consistency.check@v1",
    "world.layer.generate@v1",
    "world.layer.localize@v1",
    "world.import.extract@v1",
    "world.reference.inspiration@v2",
    "world.structure.generate@v1",
  ];

  for (const key of keys) {
    const [id, version] = key.split("@");
    assert.ok(getRegisteredPromptAsset(id, version), `missing prompt asset ${key}`);
  }

  const chapterAsset = getRegisteredPromptAsset("planner.chapter.plan", "v4");
  assert.ok(chapterAsset);
  assert.equal(chapterAsset.taskType, "planner");
});

test("chapter artifact delta prompt captures summary facts and knowledge boundaries", () => {
  const parsed = chapterArtifactDeltaOutputSchema.parse({
    summary: "程秩在本章拿到后门铜钥匙，并确认库房后门可以作为下一步潜入路线。读者知道钥匙用途，但程秩仍不知道库房内的守卫布置，相关线索被推进到待兑现状态。",
    concreteFacts: [{
      text: "程秩已拿到后门铜钥匙",
      category: "completed",
    }],
    stateDeltas: {},
    characterKnowledgeStates: [{
      characterName: "程秩",
      knownFacts: ["后门铜钥匙可以打开库房后门"],
      hiddenFacts: ["库房内的守卫布置"],
    }],
    characterMindDeltas: [{
      characterName: "程秩",
      currentInterpretation: "他认为钥匙让潜入成为可行方案，但仍低估守卫布置。",
      privateIntent: "抢在赵管事察觉前验证后门。",
      activePlan: "先观察换岗时间，再利用钥匙进入库房。",
      emotionalStance: "紧张中带着主动争取的笃定。",
      actionTendency: "会先隐瞒线索、独自试探。",
      decisionTrigger: "若守卫异常增多，会转而寻找同盟。",
      beliefs: ["钥匙能提供一次隐蔽进入机会"],
      misbeliefs: ["赵管事尚未察觉钥匙失踪"],
      evidence: ["程秩把后门铜钥匙收进袖中，并决定先观察换岗。"],
      confidence: 0.78,
    }],
    characterDialogueInfluenceResolutions: [{
      influenceId: "dialogue-influence-1",
      status: "applied",
      evidence: ["程秩先观察换岗，确认退路后才进入库房。"],
      confidence: 0.8,
    }],
    syncPlan: {
      stateSnapshot: "write",
      characterResources: "skip",
      payoffLedger: "skip",
      characterDynamics: "skip",
      reason: "只同步摘要、事实和信息边界。",
    },
    confidence: 0.82,
    requiresFullReconcile: false,
  });

  assert.equal(parsed.concreteFacts.length, 1);
  assert.equal(parsed.characterKnowledgeStates[0].hiddenFacts[0], "库房内的守卫布置");
  assert.equal(parsed.characterMindDeltas[0].misbeliefs[0], "赵管事尚未察觉钥匙失踪");
  assert.equal(parsed.characterDialogueInfluenceResolutions[0].status, "applied");

  const messages = chapterArtifactDeltaPrompt.render({
    novelTitle: "测试小说",
    chapterOrder: 3,
    chapterTitle: "库房后门",
    chapterGoal: "取得潜入凭据",
    characterRosterText: "- c1 | 程秩 | 主角",
    previousStateText: "",
    existingResourceText: "",
    existingPayoffText: "",
    activeCharacterDialogueInfluenceText: "- influenceId=dialogue-influence-1 | 角色=程秩 | 行动倾向=先确认退路再进入库房",
    chapterContent: "程秩拿到后门铜钥匙，但还不知道库房内的守卫布置。",
  });
  const systemText = String(messages[0].content);
  assert.match(systemText, /concreteFacts/);
  assert.match(systemText, /characterKnowledgeStates/);
  assert.match(systemText, /characterMindDeltas/);
  assert.match(systemText, /characterDialogueInfluenceResolutions/);
  assert.match(systemText, /80-180/);
});

test("chapter artifact delta prompt normalizes payoff evidence missing summary (#201)", () => {
  // Regression for #201: the model omitted evidence[].summary for all three
  // payoff deltas; JSON repair did not add it. Pre-fix this throws a ZodError
  // at payoffDeltas.{0,1,2}.evidence.0.summary ("expected string, received
  // undefined") and fails the whole chapter; post-fix it parses with the
  // parent delta's summary as deterministic fallback.
  const parsed = chapterArtifactDeltaOutputSchema.parse({
    summary: "程秩在本章布下三处伏笔，相关证据留待后续兑现。",
    stateDeltas: {},
    payoffDeltas: [0, 1, 2].map((index) => ({
      ledgerKey: `foreshadow-${index + 1}`,
      title: `伏笔${index + 1}`,
      summary: `第${index + 1}处伏笔的本章摘要。`,
      scopeType: "book",
      currentStatus: "hinted",
      evidence: [{ chapterOrder: 3 }],
    })),
  });

  assert.equal(parsed.payoffDeltas.length, 3);
  for (const [index, delta] of parsed.payoffDeltas.entries()) {
    assert.equal(delta.evidence.length, 1);
    assert.equal(delta.evidence[0].summary, `第${index + 1}处伏笔的本章摘要。`);
    assert.equal(delta.evidence[0].chapterOrder, 3);
  }

  // Alias key path: an evidence item carrying its text under "text" keeps it.
  const aliasParsed = chapterArtifactDeltaOutputSchema.parse({
    summary: "别名键兜底。",
    stateDeltas: {},
    payoffDeltas: [{
      ledgerKey: "foreshadow-alias",
      title: "伏笔别名",
      summary: "父级摘要。",
      scopeType: "book",
      currentStatus: "hinted",
      evidence: [{ text: "程秩把后门铜钥匙收进袖中。", chapterOrder: 3 }],
    }],
  });
  assert.equal(aliasParsed.payoffDeltas[0].evidence[0].summary, "程秩把后门铜钥匙收进袖中。");
});

test("character mind snapshot prompt keeps subjective reasoning evidence-backed", () => {
  const output = characterMindSnapshotResponseSchema.parse({
    snapshots: [{
      characterName: "程秩",
      currentInterpretation: "他认为后门钥匙能带来一次先手，但不确定守卫是否已经换岗。",
      privateIntent: "不让赵管事先发现自己的行动。",
      activePlan: "观察换岗后从后门试探进入。",
      emotionalStance: "紧张但愿意冒险。",
      actionTendency: "优先独自试探，再决定是否求助。",
      decisionTrigger: "若守卫数量异常，就暂缓进入。",
      beliefs: ["钥匙能打开库房后门"],
      misbeliefs: ["赵管事尚未察觉钥匙失踪"],
      evidence: ["程秩把后门铜钥匙收进袖中。"],
      confidence: 0.78,
    }],
  });
  assert.equal(output.snapshots[0].evidence.length, 1);
  assert.throws(() => characterMindSnapshotResponseSchema.parse({
    snapshots: [{ ...output.snapshots[0], evidence: [] }],
  }));

  const messages = characterMindSnapshotPrompt.render({ mode: "refresh" }, {
    blocks: [
      createContextBlock({ id: "roster", group: "character_mind_roster", priority: 100, required: true, content: "程秩" }),
      createContextBlock({ id: "facts", group: "character_mind_facts", priority: 99, required: true, content: "程秩拿到后门铜钥匙。" }),
    ],
    selectedBlockIds: ["roster", "facts"],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
  assert.match(String(messages[0].content), /主观推断/);
  assert.match(String(messages[0].content), /不得新增角色、身份、资源、事件、关系或秘密/);

  const contextBlocks = buildCharacterMindContextBlocks({
    roster: "程秩",
    facts: "程秩拿到后门铜钥匙。",
    resources: "程秩持有后门铜钥匙。",
    informationBoundaries: "程秩已知：钥匙能打开后门。",
  });
  assert.ok(contextBlocks.some((block) => block.group === "character_mind_resources"));
  assert.ok(contextBlocks.some((block) => block.group === "character_mind_information_boundaries"));
});

test("character influence prompt produces evidence-backed soft guidance", () => {
  const output = characterInfluenceOptionsResponseSchema.parse({
    proposals: [{
      title: "先验证盟友",
      directionSummary: "先用小代价试探盟友，再决定是否交出线索。",
      recommendationReason: "延续角色当前谨慎与信息缺口。",
      isRecommended: true,
      behaviorGuidance: "安排一次可撤回的试探，再决定是否合作。",
      emotionalGuidance: "克制中保持戒备。",
      relationTension: "盟友需要证明自己。",
      readerPayoff: "读者看到信任在压力下逐步建立。",
      risk: "试探过久会拖慢当下冲突。",
      observableSignals: ["提出可验证的交换条件"],
      evidence: ["程秩刚隐瞒了钥匙的真正用途。"],
      confidence: 0.82,
    }],
  });
  assert.equal(output.proposals[0].evidence.length, 1);
  assert.throws(() => characterInfluenceOptionsResponseSchema.parse({
    proposals: [{ ...output.proposals[0], evidence: [] }],
  }));

  const messages = characterInfluenceOptionsPrompt.render({ mode: "refine" }, {
    blocks: buildCharacterInfluenceContextBlocks({
      target: "目标角色：程秩",
      mind: "他仍怀疑盟友。",
      facts: "程秩尚未交出钥匙。",
      authorIntent: "希望他先克制试探。",
    }),
    selectedBlockIds: ["character_influence_target", "character_influence_mind", "character_influence_facts", "character_influence_author_intent"],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
  const systemText = String(messages[0].content);
  assert.match(systemText, /严禁新增或改写身份、阵营、资源、地点、已发生事件/);
  assert.match(systemText, /软性角色行为倾向/);
});

test("character dialogue prompt preserves character agency and only extracts evidenced soft influence", () => {
  const output = characterDialogueTurnResponseSchema.parse({
    characterReply: "我不会因为你一句话就交出钥匙。先让我看看你准备拿什么来换。",
    influenceDraft: {
      summary: "这次交谈让程秩更倾向先要求可验证的交换，再决定是否合作。",
      behaviorGuidance: "在下一次合作前提出一个可撤回的验证条件。",
      emotionalGuidance: "保持克制和戒备。",
      relationTension: "对方必须先证明可信度。",
      evidence: ["程秩明确拒绝立刻交出钥匙，并要求对方拿出交换条件。"],
      confidence: 0.81,
    },
  });
  assert.equal(output.influenceDraft.evidence.length, 1);
  assert.throws(() => characterDialogueTurnResponseSchema.parse({
    ...output,
    influenceDraft: { ...output.influenceDraft, evidence: [] },
  }));

  const messages = characterDialogueTurnPrompt.render({ mode: "turn" }, {
    blocks: buildCharacterDialogueContextBlocks({
      target: "目标角色：程秩",
      mind: "他仍怀疑任何主动靠近的人。",
      facts: "程秩尚未交出后门钥匙，也不知道库房守卫布置。",
      authorMessage: "把钥匙交给盟友吧。",
      history: "作者：你为什么不信他？\n程秩：因为他知道得太多。",
    }),
    selectedBlockIds: ["character_dialogue_target", "character_dialogue_mind", "character_dialogue_facts", "character_dialogue_author_message"],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
  const systemText = String(messages[0].content);
  assert.match(systemText, /可以拒绝、隐瞒、误解、反问/);
  assert.match(systemText, /不是客观事实/);
});

test("prompt registry resolves style prompts by their declared asset versions", () => {
  for (const asset of [
    styleDetectionPrompt,
    styleRewritePrompt,
    styleProfileExtractionPrompt,
    styleProfileFromBookAnalysisPrompt,
    styleProfileFromBriefPrompt,
  ]) {
    assert.equal(getRegisteredPromptAsset(asset.id, asset.version), asset);
  }
});

test("character cast prompt hardens real-name constraints and required gender output", () => {
  const asset = getRegisteredPromptAsset("novel.character.castOptions", "v5");
  assert.ok(asset);

  const messages = asset.render({
    optionCount: 3,
  }, {
    blocks: [
      createContextBlock({
        id: "idea",
        group: "idea_seed",
        priority: 100,
        required: true,
        content: "打工人刘雪婷穿越到秦朝成为太监，最后发现自己竟然就是赵高。",
      }),
      createContextBlock({
        id: "anchor",
        group: "protagonist_anchor",
        priority: 99,
        required: true,
        content: "主角当前身份：秦朝内廷太监。隐藏身份：赵高。",
      }),
      createContextBlock({
        id: "policy",
        group: "output_policy",
        priority: 100,
        required: true,
        content: "name 不能写成功能位，每个角色都必须输出 gender。",
      }),
    ],
    selectedBlockIds: ["idea", "anchor", "policy"],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(messages.length, 2);
  assert.match(String(messages[0].content), /绝对禁止把功能词写进 name/);
  assert.match(String(messages[0].content), /每个角色都必须输出 gender/);
  assert.match(String(messages[0].content), /历史、穿越、宫廷、官场/);
  assert.match(String(messages[1].content), /storyFunction 负责写功能，name 不能写成功能位/);
});

test("volume strategy prompt renders volume count guidance and fixed-count constraints", () => {
  const asset = createVolumeStrategyPrompt({
    maxVolumeCount: 24,
    allowedVolumeCountRange: { min: 1, max: 24 },
    decisionVolumeCountRange: { min: 8, max: 13 },
    fixedRecommendedVolumeCount: 10,
    hardPlannedVolumeRange: { min: 2, max: 4 },
  });

  const messages = asset.render({
    volumeCountGuidance: {
      chapterBudget: 500,
      targetChapterRange: { min: 40, ideal: 55, max: 70 },
      allowedVolumeCountRange: { min: 1, max: 24 },
      decisionVolumeCountRange: { min: 8, max: 13 },
      volumeScaleProfile: "epic",
      volumeCountRationale: "大长篇需要更多卷级回报节点。",
      recommendedVolumeCount: 10,
      systemRecommendedVolumeCount: 9,
      hardPlannedVolumeRange: { min: 2, max: 4 },
      userPreferredVolumeCount: 10,
      respectedExistingVolumeCount: null,
    },
  }, {
    blocks: [
      createContextBlock({
        id: "book-contract",
        group: "book_contract",
        priority: 100,
        required: true,
        content: "book contract: 长篇历史权谋穿越文，必须持续提供阶段性升级与身份反差回报。",
      }),
      createContextBlock({
        id: "guidance",
        group: "volume_count_guidance",
        priority: 99,
        required: true,
        content: [
          "chapter budget: 500",
          "allowed volume count range: 1-24",
          "decision volume count range: 8-13",
          "volume scale profile: epic",
          "volume count rationale: 大长篇需要更多卷级回报节点。",
          "system recommended volume count: 9",
          "active recommended volume count: 10",
          "hard planned volume range: 2-4",
          "user preferred volume count: 10",
        ].join("\n"),
      }),
    ],
    selectedBlockIds: ["book-contract", "guidance"],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(messages.length, 2);
  assert.match(String(messages[0].content), /recommendedVolumeCount 必须严格等于 10/);
  assert.match(String(messages[0].content), /hardPlannedVolumeCount 必须落在 2-4 之间/);
  assert.match(String(messages[0].content), /开局、转向和终局必须各有独立空间/);
  assert.match(String(messages[0].content), /超长篇必须避免把大量章节压成少数巨卷/);
  assert.match(String(messages[1].content), /decision volume count range: 8-13/);
  assert.match(String(messages[1].content), /user preferred volume count: 10/);
});

test("registered volume strategy prompt uses the shared 24-volume ceiling", () => {
  const asset = getRegisteredPromptAsset("novel.volume.strategy", "v5");
  assert.ok(asset);
  const messages = asset.render({}, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.match(String(messages[0].content), /recommendedVolumeCount 必须落在结构建议区间 1-24 之间/);
});

test("volume skeleton prompt protects compact and long-form volume structures", () => {
  const compactMessages = createVolumeSkeletonPrompt(3).render({}, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
  assert.match(String(compactMessages[0].content), /3-4 卷/);
  assert.match(String(compactMessages[0].content), /三幕式或四段式结构/);

  const longMessages = createVolumeSkeletonPrompt(12).render({}, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
  assert.match(String(longMessages[0].content), /12 卷以上/);
  assert.match(String(longMessages[0].content), /卖点轮换、压力源轮换和阶段兑现密度/);
});

test("workspace diagnosis prompt requires english recommendedAction enum values", () => {
  const asset = getRegisteredPromptAsset("novel.chapter_editor.workspace_diagnosis", "v2");
  assert.ok(asset);

  const messages = asset.render({
    chapterTitle: "第一章",
    chapterMission: "建立主角困境",
    volumePositionLabel: "卷初",
    volumePhaseLabel: "开局",
    paceDirective: "尽快把主冲突顶上来",
    previousChapterBridge: "无",
    nextChapterBridge: "为下一章系统触发做铺垫",
    activePlotThreads: ["系统伏笔", "生存压力"],
    paragraphs: [{ index: 12, text: "主角在院中继续做杂活。" }],
    openIssues: [{
      severity: "medium",
      auditType: "plot",
      code: "pacing_slow",
      evidence: "静态描写偏多。",
      fixSuggestion: "压缩重复劳动描写。",
    }],
  });

  assert.match(String(messages[0].content), /recommendedAction 只能输出英文枚举值/);
  assert.match(String(messages[0].content), /compress（精简）/);
  assert.match(String(messages[0].content), /polish（优化表达）/);
  assert.match(String(messages[0].content), /不要输出中文动作词本身/);
  assert.match(String(messages[1].content), /"recommendedAction":"compress"/);
});

test("character dynamics prompts harden plannedChapterOrders and confidence output contracts", () => {
  const volumeAsset = getRegisteredPromptAsset("novel.characterDynamics.volumeProjection", "v3");
  const chapterAsset = getRegisteredPromptAsset("novel.characterDynamics.chapterExtract", "v1");
  assert.ok(volumeAsset);
  assert.ok(chapterAsset);

  const volumeMessages = volumeAsset.render({
    novelTitle: "测试小说",
    description: "测试简介",
    targetAudience: "男频",
    sellingPoint: "朝堂升级",
    firstPromise: "前30章建立权力上升线",
    outline: "大纲",
    structuredOutline: "结构化大纲",
    appliedCastOption: "默认方案",
    rosterText: "赵高\n李斯",
    relationText: "赵高-李斯 对立",
    volumePlansText: "第一卷：立足；第二卷：扩权",
  });
  const chapterMessages = chapterAsset.render({
    novelTitle: "测试小说",
    targetAudience: "男频",
    sellingPoint: "朝堂升级",
    firstPromise: "前30章建立权力上升线",
    currentVolumeTitle: "第一卷",
    rosterText: "赵高\n李斯",
    relationText: "赵高-李斯 对立",
    chapterOrder: 1,
    chapterTitle: "入局",
    chapterContent: "赵高第一次被要求处理脏活。",
  });

  assert.match(String(volumeMessages[0].content), /plannedChapterOrders 如果填写，必须是正整数数组/);
  assert.match(String(volumeMessages[0].content), /绝不能输出 null、\[null\] 或字符串数组/);
  assert.match(String(volumeMessages[0].content), /不要输出 confidence/);

  assert.match(String(chapterMessages[0].content), /confidence 是可选字段；如果填写，必须是 0-1 数字/);
  assert.match(String(chapterMessages[0].content), /不要输出 5、10、80、百分数、中文等级或字符串化置信度/);
  assert.match(String(chapterMessages[0].content), /"confidence":0.8/);
});

test("chapter writer prompt does not expose scene contract controls", () => {
  const messages = chapterWriterPrompt.render({
    novelTitle: "测试小说",
    chapterOrder: 1,
    chapterTitle: "起势",
    mode: "draft",
    targetWordCount: 3000,
    minWordCount: 2550,
    maxWordCount: 3450,
  }, {
    blocks: [
      createContextBlock({
        id: "chapter-mission",
        group: "chapter_mission",
        priority: 100,
        required: true,
        content: "本章职责：完成第一次有效求生，并留下更大的外部压力。",
      }),
    ],
    selectedBlockIds: ["chapter-mission"],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  const systemContent = String(messages[0].content);
  const humanContent = messages.filter(message => message._getType() === "human")
    .map(message => String(message.content)).join("\n");
  assert.deepEqual(messages.map(message => message._getType()), ["system", "human", "human"]);
  assert.match(systemContent, /本章目标长度：约 3000 字/);
  assert.match(systemContent, /不得明显超过上限/);
  assert.doesNotMatch(systemContent, /当前场景合同/);
  assert.doesNotMatch(systemContent, /场景标题/);
  assert.doesNotMatch(systemContent, /控字数模式/);
  assert.doesNotMatch(systemContent, /本轮硬上限/);
  assert.doesNotMatch(humanContent, /只写当前场景/);
});

test("novel main-chain prompt assets declare explicit non-zero context budgets", () => {
  const expectedBudgets = new Map([
    ["novel.director.candidates@v2", NOVEL_PROMPT_BUDGETS.directorCandidates],
    ["novel.director.candidate_patch@v1", NOVEL_PROMPT_BUDGETS.directorCandidatePatch],
    ["novel.director.blueprint@v1", NOVEL_PROMPT_BUDGETS.directorBlueprint],
    ["novel.story_macro.decomposition@v2", NOVEL_PROMPT_BUDGETS.storyMacroDecomposition],
    ["novel.story_macro.field_regeneration@v2", NOVEL_PROMPT_BUDGETS.storyMacroFieldRegeneration],
    ["novel.director.book_contract@v4", NOVEL_PROMPT_BUDGETS.directorBookContract],
    ["novel.volume.strategy@v5", NOVEL_PROMPT_BUDGETS.volumeStrategy],
    ["novel.volume.strategy.critique@v5", NOVEL_PROMPT_BUDGETS.volumeStrategyCritique],
    ["novel.volume.skeleton@v6", NOVEL_PROMPT_BUDGETS.volumeSkeleton],
    ["novel.volume.beat_sheet@v4", NOVEL_PROMPT_BUDGETS.volumeBeatSheet],
    ["novel.volume.chapter_list@v11", NOVEL_PROMPT_BUDGETS.volumeChapterList],
    ["novel.volume.chapter_purpose@v3", NOVEL_PROMPT_BUDGETS.volumeChapterDetail],
    ["novel.volume.chapter_boundary@v1", NOVEL_PROMPT_BUDGETS.volumeChapterDetail],
    ["novel.volume.chapter_task_sheet@v6", NOVEL_PROMPT_BUDGETS.volumeChapterDetail],
    ["novel.volume.rebalance.adjacent@v1", NOVEL_PROMPT_BUDGETS.volumeRebalance],
    [promptKey(chapterWriterPrompt), NOVEL_PROMPT_BUDGETS.chapterWriter],
    ["novel.review.chapter@v3", NOVEL_PROMPT_BUDGETS.chapterReview],
    ["novel.review.repair@v4", NOVEL_PROMPT_BUDGETS.chapterRepair],
    ["audit.chapter.full@v3", NOVEL_PROMPT_BUDGETS.chapterReview],
  ]);

  for (const [key, budget] of expectedBudgets.entries()) {
    const [id, version] = key.split("@");
    const asset = getRegisteredPromptAsset(id, version);
    assert.ok(asset, `missing prompt asset ${key}`);
    assert.equal(asset.contextPolicy.maxTokensBudget, budget, `${key} budget mismatch`);
    assert.ok(asset.contextPolicy.maxTokensBudget > 0, `${key} should not use zero budget`);
  }
});

test("writer guard strips forbidden context groups before prompt execution", () => {
  const sanitized = sanitizeWriterContextBlocks([
    createContextBlock({
      id: "chapter_mission",
      group: "chapter_mission",
      priority: 100,
      required: true,
      content: "Chapter mission\n- push the conflict",
    }),
    createContextBlock({
      id: "full-outline",
      group: "full_outline",
      priority: 90,
      content: "Entire outline dump",
    }),
    createContextBlock({
      id: "anti-copy",
      group: "anti_copy_corpus",
      priority: 80,
      content: "Long anti-copy corpus",
    }),
  ]);

  assert.deepEqual(sanitized.allowedBlocks.map((block) => block.id), ["chapter_mission"]);
  assert.deepEqual(sanitized.removedBlockIds, ["full-outline", "anti-copy"]);
});

test("chapter writer prompt carries length, adaptation priority, and continuation instructions", () => {
  const asset = getRegisteredPromptAsset(chapterWriterPrompt.id, chapterWriterPrompt.version);
  assert.ok(asset);

  const draftMessages = asset.render({
    novelTitle: "霜轨档案",
    chapterOrder: 4,
    chapterTitle: "旧街反压",
    mode: "draft",
    targetWordCount: 3000,
    minWordCount: 2550,
    maxWordCount: 3450,
  }, {
    blocks: [createContextBlock({
      id: "adaptation_carryover",
      group: "adaptation_carryover",
      priority: 74,
      content: "钩子适用于本章。",
    })],
    selectedBlockIds: ["adaptation_carryover"],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
  assert.deepEqual(draftMessages.map(message => message._getType()), ["system", "human", "human"]);
  assert.match(String(draftMessages[0].content), /本章目标长度：约 3000 字/);
  assert.match(String(draftMessages[0].content), /2550-3450/);
  assert.match(String(draftMessages[0].content), /遵循 adaptation_carryover[^\n]+本章硬任务和人物硬事实优先/);

  const continueMessages = asset.render({
    novelTitle: "霜轨档案",
    chapterOrder: 4,
    chapterTitle: "旧街反压",
    mode: "continue",
    targetWordCount: 3000,
    minWordCount: 2550,
    maxWordCount: 3450,
    missingWordGap: 900,
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
  assert.deepEqual(continueMessages.map(message => message._getType()), ["system", "human", "human"]);
  assert.doesNotMatch(String(continueMessages[0].content), /adaptation_carryover/);
  assert.match(String(continueMessages[0].content), /不得重写章节开头/);
  assert.match(String(continueMessages[0].content), /本次追加目标约 900 字的有效正文，补足后自然收束/);
  assert.match(String(continueMessages[2].content), /任务模式：补写当前章节/);
});

test("director blueprint schema accepts chapter shells without scenes", () => {
  const parsed = directorPlanBlueprintSchema.parse({
    bookPlan: {
      title: "霜轨档案",
      objective: "让主角在第一部中确认失踪档案站背后的真相方向。",
      hookTarget: "真相只是更大装置的入口。",
      participants: ["主角位", "对立位"],
      reveals: ["档案站仍在运行"],
      riskNotes: ["不要过早解释终局机制"],
    },
    arcs: [
      {
        title: "第一幕",
        objective: "建立困境和追查动机",
        summary: "主角被卷入异常信号并决定追查。",
        phaseLabel: "起局",
        hookTarget: "确认信号不是幻觉",
        participants: ["主角位"],
        reveals: ["异常信号真实存在"],
        riskNotes: ["开局不要信息过载"],
        chapters: [
          {
            title: "失真信号",
            objective: "让主角第一次接触异常现象并做出追查决定。",
            expectation: "写清异常现象、选择代价和章节结尾的新悬念。",
            planRole: "setup",
            hookTarget: "有人提前到过现场",
            participants: ["主角位"],
            reveals: ["信号带有人工痕迹"],
            riskNotes: ["不要直接解释来源"],
            mustAdvance: ["主角决定追查"],
            mustPreserve: ["异常来源仍未知"],
            scenes: [],
          },
          {
            title: "空轨车厢",
            objective: "让主角接近第一处关键现场。",
            expectation: "推进追查并提高危险感。",
            planRole: "progress",
            hookTarget: "车厢里残留第二个观察者痕迹",
            participants: ["主角位", "观察位"],
            reveals: ["现场被刻意清理过"],
            riskNotes: ["不要把对立位过早曝光"],
            mustAdvance: ["主角拿到关键线索"],
            mustPreserve: ["对立位身份仍隐藏"],
            scenes: [],
          },
        ],
      },
      {
        title: "第二幕",
        objective: "把调查升级为正面对抗",
        summary: "主角开始意识到自己已被盯上。",
        phaseLabel: "加压",
        hookTarget: "对立位第一次反制",
        participants: ["主角位", "对立位"],
        reveals: ["追查对象会主动反击"],
        riskNotes: ["不要让追查失去方向"],
        chapters: [
          {
            title: "暗门回响",
            objective: "让主角踏入更危险的封闭空间。",
            expectation: "写出探索、反制和新的未知。",
            planRole: "pressure",
            hookTarget: "主角发现自己已被标记",
            participants: ["主角位"],
            reveals: ["异常装置与主角有关"],
            riskNotes: ["不要解释装置全貌"],
            mustAdvance: ["主角确认自己已被卷入局内"],
            mustPreserve: ["终局真相仍远未揭晓"],
            scenes: [],
          },
          {
            title: "观测名单",
            objective: "抛出对立位的阶段性压力。",
            expectation: "让主角意识到时间窗口正在缩短。",
            planRole: "turn",
            hookTarget: "名单上出现主角的旧身份",
            participants: ["主角位", "对立位"],
            reveals: ["主角过去和档案站有关"],
            riskNotes: ["不要一次说穿旧身份细节"],
            mustAdvance: ["时间压力形成"],
            mustPreserve: ["旧身份细节仍保留到后续"],
            scenes: [],
          },
        ],
      },
    ],
  });

  assert.equal(parsed.arcs[0].chapters[0].scenes.length, 0);
  assert.deepEqual(parsed.arcs[0].chapters[0].mustAdvance, ["主角决定追查"]);
});

test("context selection keeps the freshest structural source while preserving required status", () => {
  const blocks = [
    createContextBlock({
      id: "chapter_target",
      group: "chapter_target",
      priority: 100,
      required: true,
      content: "章节目标：推进主线",
    }),
    createContextBlock({
      id: "outline_source",
      group: "outline_source",
      priority: 96,
      required: true,
      conflictGroup: "structural_source",
      freshness: 2,
      content: "主线大纲：旧版结构源",
    }),
    createContextBlock({
      id: "volume_summary",
      group: "volume_summary",
      priority: 94,
      conflictGroup: "structural_source",
      freshness: 3,
      content: "卷级工作台：更新后的结构源",
    }),
    createContextBlock({
      id: "state_snapshot",
      group: "state_snapshot",
      priority: 98,
      required: true,
      content: "状态快照：当前推进到第三章",
    }),
    createContextBlock({
      id: "recent_decisions",
      group: "recent_decisions",
      priority: 40,
      content: "最近决策：".concat("低优先级参考。".repeat(80)),
    }),
  ];

  const selection = selectContextBlocks(blocks, {
    maxTokensBudget: 40,
    requiredGroups: ["chapter_target", "state_snapshot"],
    preferredGroups: ["outline_source", "volume_summary"],
    dropOrder: ["recent_decisions"],
  });

  const selectedIds = selection.selectedBlocks.map((block) => block.id);
  assert.ok(selectedIds.includes("chapter_target"));
  assert.ok(selectedIds.includes("state_snapshot"));
  assert.ok(selectedIds.includes("volume_summary"));
  assert.ok(!selectedIds.includes("outline_source"));
  assert.ok(selection.droppedBlockIds.includes("outline_source"));

  const structuralSource = selection.selectedBlocks.find((block) => block.id === "volume_summary");
  assert.ok(structuralSource);
  assert.equal(structuralSource.required, true);
});

test("compression log separates summarized blocks from dropped blocks", () => {
  const requiredBlock = createContextBlock({
    id: "chapter_target",
    group: "chapter_target",
    priority: 100,
    required: true,
    content: "keep",
  });
  const summarizableBlock = createContextBlock({
    id: "long_optional",
    group: "rag_context",
    priority: 90,
    content: [
      "H",
      "A".repeat(120),
    ].join("\n"),
  });
  const nonSummarizableBlock = createContextBlock({
    id: "raw_dump",
    group: "raw_dump",
    priority: 80,
    allowSummary: false,
    content: "B".repeat(120),
  });

  const log = buildCompressionLog([
    requiredBlock,
    summarizableBlock,
    nonSummarizableBlock,
  ], requiredBlock.estimatedTokens + 6);

  assert.deepEqual(log.summarized, ["long_optional"]);
  assert.deepEqual(log.dropped, ["raw_dump"]);
  assert.equal(log.usedTokens <= log.budgetTokens, true);
});

test("workflow registry holds execution-first intents when collaboration is still required", () => {
  const resolution = resolveWorkflow({
    goal: "先一起打磨这本书，再决定要不要启动整本生成",
    intent: "produce_novel",
    confidence: 0.72,
    requiresNovelContext: false,
    interactionMode: "co_create",
    assistantResponse: "offer_options",
    shouldAskFollowup: true,
    missingInfo: ["主线承诺"],
    novelTitle: "信号轨道",
    chapterSelectors: {},
  }, {
    goal: "先一起打磨这本书，再决定要不要启动整本生成",
    messages: [],
    contextMode: "global",
  });

  assert.equal(resolution.holdForCollaboration, true);
  assert.deepEqual(resolution.actions, []);
});

test("workflow registry expands produce_novel into the fixed production chain", () => {
  const resolution = resolveWorkflow({
    goal: "创建一本 18 章小说并启动整本生成",
    intent: "produce_novel",
    confidence: 0.95,
    requiresNovelContext: false,
    novelTitle: "信号轨道",
    description: "一支打捞小队追逐木星附近漂流的档案站。",
    targetChapterCount: 18,
    chapterSelectors: {},
  }, {
    goal: "创建一本 18 章小说并启动整本生成",
    messages: [],
    contextMode: "global",
  });

  assert.deepEqual(resolution.actions.map((action) => action.tool), [
    "create_novel",
    "generate_world_for_novel",
    "bind_world_to_novel",
    "generate_novel_characters",
    "generate_story_bible",
    "generate_novel_outline",
    "generate_structured_outline",
    "sync_chapters_from_structured_outline",
    "preview_pipeline_run",
    "queue_pipeline_run",
  ]);
  assert.equal(resolution.actions[0].input.title, "信号轨道");
  assert.equal(resolution.actions[6].input.targetChapterCount, 18);
});

test("workflow registry split keeps key workflow domains registered", () => {
  const definitions = listWorkflowDefinitions();
  const intents = new Set(definitions.map((definition) => definition.intent));

  assert.ok(definitions.length >= 33);
  [
    "produce_novel",
    "analyze_director_workspace",
    "evaluate_manual_edit_impact",
    "write_chapter",
    "rewrite_chapter",
    "query_progress",
    "unknown",
  ].forEach((intent) => assert.ok(intents.has(intent), `${intent} should stay registered`));

  assert.equal(definitions.length, intents.size);
});

test("planner chapter prompt post validator rejects structurally unusable chapter plans", () => {
  assert.throws(() => plannerChapterPlanPrompt.postValidate({
    title: "第 3 章",
    objective: "",
    participants: [],
    reveals: [],
    riskNotes: [],
    hookTarget: "",
    planRole: null,
    phaseLabel: "",
    mustAdvance: [],
    mustPreserve: [],
    scenes: [],
  }, {
    scopeLabel: "章节规划",
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  }));
});

test("genre prompt render hardens retry instructions and forced JSON mode", () => {
  const messages = genreTreePrompt.render({
    prompt: "都市异能，主角从底层逆袭",
    retry: true,
    forceJson: true,
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(messages.length, 2);
  assert.match(String(messages[0].content), /只能返回一个 JSON 对象/);
  assert.match(String(messages[0].content), /支持稳定 JSON 输出/);
  assert.match(String(messages[1].content), /都市异能/);
});

test("title prompt render includes retry reason for regeneration attempts", () => {
  const messages = titleGenerationPrompt.render({
    context: {
      mode: "brief",
      selectionMode: "pool",
      count: 8,
      brief: "赛博修仙，主角靠因果算法登仙",
      referenceTitle: "",
      novelTitle: "",
      currentTitle: "",
      genreName: "仙侠",
      genreDescription: "赛博与修仙融合",
    },
    forceJson: true,
    retryReason: "标题风格分布过窄",
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(messages.length, 2);
  assert.match(String(messages[0].content), /标题风格分布过窄/);
  assert.match(String(messages[0].content), /支持稳定 JSON 输出/);
  assert.match(String(messages[1].content), /赛博修仙/);
});

test("story mode child prompt render includes parent and sibling grounding", () => {
  const messages = storyModeChildPrompt.render({
    prompt: "",
    count: 3,
    parentName: "种田流",
    parentDescription: "围绕稳定经营、资源积累和生活改善展开。",
    parentTemplate: "起步困境 -> 小规模经营 -> 阶段扩张 -> 稳定兑现",
    parentProfile: {
      coreDrive: "通过持续经营和阶段性改善推动连载体验。",
      readerReward: "看到生活逐步变好和资源持续积累。",
      progressionUnits: ["经营节点", "关系升温"],
      allowedConflictForms: ["经营压力", "邻里摩擦"],
      forbiddenConflictForms: ["无缘无故的极端生死战"],
      conflictCeiling: "medium",
      resolutionStyle: "用经营成果和关系修复化解问题。",
      chapterUnit: "一章解决一个经营或关系小问题。",
      volumeReward: "完成一轮生活升级或产业升级。",
      mandatorySignals: ["稳定改善", "可见积累"],
      antiSignals: ["长期脱离经营主线", "冲突烈度失控"],
    },
    existingSiblingNames: ["基建种田流", "日常治愈种田流"],
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(messages.length, 2);
  assert.match(String(messages[0].content), /必须精确生成 3 个子类节点/);
  assert.match(String(messages[0].content), /children 必须是 \[\]/);
  assert.match(String(messages[1].content), /父类名称：种田流/);
  assert.match(String(messages[1].content), /现有兄弟节点：基建种田流、日常治愈种田流/);
  assert.match(String(messages[1].content), /无。请直接基于父类逻辑和现有兄弟节点进行衍生/);
});

test("story mode child prompt post validator rejects duplicate sibling names and grandchildren", () => {
  assert.throws(() => storyModeChildPrompt.postValidate([
    {
      name: "基建种田流",
      description: "描述",
      template: "模板",
      profile: {
        coreDrive: "推进",
        readerReward: "奖励",
        progressionUnits: ["推进单元"],
        allowedConflictForms: ["允许冲突"],
        forbiddenConflictForms: ["禁止冲突"],
        conflictCeiling: "medium",
        resolutionStyle: "化解方式",
        chapterUnit: "章节单位",
        volumeReward: "卷奖励",
        mandatorySignals: ["必备信号"],
        antiSignals: ["反信号"],
      },
      children: [{ name: "孙级节点" }],
    },
  ], {
    prompt: "补一个偏经营执行的子类",
    count: 1,
    parentName: "种田流",
    parentDescription: "围绕经营展开。",
    parentTemplate: "",
    parentProfile: {
      coreDrive: "通过经营推进。",
      readerReward: "看经营改善。",
      progressionUnits: ["经营节点"],
      allowedConflictForms: ["经营摩擦"],
      forbiddenConflictForms: ["极端大战"],
      conflictCeiling: "medium",
      resolutionStyle: "经营修复。",
      chapterUnit: "一章一个小目标。",
      volumeReward: "一卷一次升级。",
      mandatorySignals: ["持续改善"],
      antiSignals: ["脱离经营主线"],
    },
    existingSiblingNames: ["基建种田流"],
  }));
});

test("story mode expansion prompt uses the library summary to find distinct additions", () => {
  const messages = storyModeExpansionPrompt.render({
    count: 2,
    parentName: "成长冒险",
    parentDescription: "以能力和地图拓展推动长期阅读。",
    parentTemplate: "目标升级，探索新区域，兑现阶段能力。",
    parentProfile: {
      coreDrive: "升级与探索",
      readerReward: "能力成长",
      progressionUnits: ["挑战", "新区域"],
      allowedConflictForms: ["资源争夺"],
      forbiddenConflictForms: ["无代价碾压"],
      conflictCeiling: "high",
      resolutionStyle: "能力突破",
      chapterUnit: "目标和挑战",
      volumeReward: "新区域解锁",
      mandatorySignals: ["成长反馈"],
      antiSignals: ["重复副本"],
    },
    existingSiblingNames: ["升级成长"],
    librarySummary: "根 成长冒险\n- 升级成长：挑战与突破",
    prompt: "增加更强调探索回报的玩法。",
  });
  const rendered = messages.map((message) => String(message.content)).join("\n");
  assert.match(rendered, /当前推进模式库摘要/);
  assert.match(rendered, /增长|探索/);
  assert.throws(() => storyModeExpansionPrompt.postValidate([{
    name: "升级成长",
    description: "重复",
    template: "重复",
    profile: {
      coreDrive: "重复", readerReward: "重复", progressionUnits: ["重复"], allowedConflictForms: ["重复"], forbiddenConflictForms: ["重复"], conflictCeiling: "medium", resolutionStyle: "重复", chapterUnit: "重复", volumeReward: "重复", mandatorySignals: ["重复"], antiSignals: ["重复"],
    },
    children: [],
  }, {
    name: "探索远征",
    description: "探索不同区域",
    template: "探索并兑现地图资源",
    profile: {
      coreDrive: "探索", readerReward: "发现", progressionUnits: ["区域"], allowedConflictForms: ["未知威胁"], forbiddenConflictForms: ["无意义内耗"], conflictCeiling: "high", resolutionStyle: "发现与突破", chapterUnit: "新区域", volumeReward: "地图推进", mandatorySignals: ["新发现"], antiSignals: ["重复地图"],
    },
    children: [],
  }], {
    count: 2,
    parentName: "成长冒险",
    parentDescription: "", parentTemplate: "", parentProfile: {
      coreDrive: "升级", readerReward: "成长", progressionUnits: ["挑战"], allowedConflictForms: ["挑战"], forbiddenConflictForms: ["无"], conflictCeiling: "high", resolutionStyle: "突破", chapterUnit: "挑战", volumeReward: "成长", mandatorySignals: ["成长"], antiSignals: ["重复"],
    }, existingSiblingNames: ["升级成长"], librarySummary: "", prompt: "",
  }));
});

test.skip("book analysis source note prompt enforces grounded Chinese extraction", { skip: "Prompt text snapshot is pending migration to prompt asset contract assertions." }, () => {
  const messages = bookAnalysisSourceNotePrompt.render({
    segmentLabel: "片段 1",
    segmentContent: "主角在雨夜第一次见到反派组织的信使。",
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(messages.length, 2);
  assert.match(String(messages[0].content), /只提取片段里明确存在或可低风险归纳的信息/);
  assert.match(String(messages[0].content), /禁止补写原文没有直接体现的人物动机、世界设定/);
  assert.match(String(messages[0].content), /evidence：提供最多3条证据/);
});

test.skip("book analysis section prompt includes section-specific structuredData contract", { skip: "Prompt text snapshot is pending migration to prompt asset contract assertions." }, () => {
  const messages = bookAnalysisSectionPrompt.render({
    sectionKey: "overview",
    sectionTitle: "拆书总览",
    promptFocus: "覆盖：一句话定位、题材标签、卖点标签。",
    notesText: "## 片段 1\n摘要：主角在底层逆袭。",
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(messages.length, 2);
  assert.match(String(messages[0].content), /oneLinePositioning/);
  assert.match(String(messages[0].content), /genreTags/);
  assert.match(String(messages[0].content), /若依据不足，必须明确承认“材料不足”/);
  assert.match(String(messages[0].content), /evidence 只保留最能支撑结论的 3-8 条证据/);
});

test("book analysis source note prompt exposes reader and weakness signal extraction", () => {
  const messages = bookAnalysisSourceNotePrompt.render({
    segmentLabel: "片段 1",
    segmentContent: "主角在雨夜第一次见到反派组织的信使。",
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(messages.length, 2);
  assert.match(String(messages[0].content), /只提取片段里明确存在或可做低风险归纳的信息/);
  assert.match(String(messages[0].content), /禁止补写原文没有直接体现的人物深层动机、隐藏因果、作者意图、整书级结论或过强市场判断/);
  assert.match(String(messages[0].content), /"readerSignals": \["\.\.\."\]/);
  assert.match(String(messages[0].content), /"weaknessSignals": \["\.\.\."\]/);
  assert.match(String(messages[0].content), /evidence：提供最多 3 条证据/);
});

test("book analysis overview prompt encourages low-risk synthesis with direct section structure", () => {
  const messages = bookAnalysisSectionPrompt.render({
    sectionKey: "overview",
    sectionTitle: "拆书总览",
    promptFocus: "覆盖：一句话定位、题材标签、卖点标签、目标读者、整体优势、整体短板。",
    notesText: "## 片段 1\n摘要：主角在底层逆袭。",
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(messages.length, 2);
  assert.match(String(messages[0].content), /oneLinePositioning/);
  assert.match(String(messages[0].content), /genreTags/);
  assert.match(String(messages[0].content), /## 一句话定位/);
  assert.match(String(messages[0].content), /不要写成“总体判断 \/ 重点分析 \/ 保留判断或局限说明”这种审计报告结构/);
  assert.match(String(messages[0].content), /允许基于多条 notes 做低风险综合判断/);
  assert.match(String(messages[0].content), /evidence 只保留最能支撑结论的 3-8 条证据/);
});

test("world draft generation post validator requires requested dimension coverage", () => {
  assert.throws(() => worldDraftGenerationPrompt.postValidate({
    description: "世界概述",
    background: "时代背景",
    conflicts: "主要冲突",
    cultures: "社会风貌",
    politics: "",
    races: "",
    religions: "",
    factions: "",
  }, {
    name: "雾潮城",
    description: "港城蒸汽与异能并存",
    worldType: "蒸汽异能",
    complexity: "standard",
    dimensions: {
      geography: false,
      culture: true,
      magicSystem: false,
      technology: false,
      history: false,
    },
  }));
});

test("world skeleton prompt keeps large world output within a recoverable one-shot budget", () => {
  const messages = worldSkeletonGenerationPrompt.render({
    idea: "灵气复苏后的都市调查故事",
    worldType: "都市异能",
    template: "现代都市",
    referenceContext: null,
    blueprint: null,
    options: {
      preset: "epic",
      counts: {
        rules: 6,
        factionGroups: 4,
        forces: 7,
        locations: 9,
        conflicts: 6,
        storyEntrySuggestions: 4,
      },
    },
  }, {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });

  assert.equal(worldSkeletonGenerationPrompt.version, "v3");
  assert.equal(worldSkeletonGenerationPrompt.repairPolicy.maxAttempts, 0);
  assert.equal(worldSkeletonGenerationPrompt.semanticRetryPolicy.maxAttempts, 1);
  assert.equal(worldSkeletonGenerationPrompt.semanticRetryPolicy.shouldRetry(new Error("invalid count"), 0), false);
  assert.match(String(messages[0].content), /输出容量硬约束/);
  assert.match(String(messages[0].content), /3,200 个汉字以内/);
});

test("world draft refine alternatives post validator enforces exact alternative count", () => {
  assert.throws(() => worldDraftRefineAlternativesPrompt.postValidate([
    { title: "方向 A", content: "内容 A" },
  ], {
    worldName: "雾潮城",
    attribute: "background",
    refinementLevel: "deep",
    currentValue: "原始背景",
    count: 2,
  }));
});

test("runStructuredPrompt forwards repair policy and context telemetry", async () => {
  resetPromptQualityTelemetryForTests();
  const originalRepairPolicy = genreTreePrompt.repairPolicy;
  const originalContextPolicy = { ...genreTreePrompt.contextPolicy };
  let captured = null;

  genreTreePrompt.repairPolicy = { maxAttempts: 3, guidance: "保留原始分类层级，不要编造节点。" };
  genreTreePrompt.contextPolicy = {
    maxTokensBudget: 14,
    requiredGroups: ["core"],
    dropOrder: ["overflow"],
  };
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    captured = input;
    return {
      data: {
        name: "都市",
        description: "现代高压世界下的异能成长",
        children: [],
      },
      repairUsed: true,
      repairAttempts: 2,
    };
  });

  try {
    const result = await runStructuredPrompt({
      asset: genreTreePrompt,
      promptInput: {
        prompt: "都市异能",
        retry: false,
        forceJson: true,
      },
      contextBlocks: [
        createContextBlock({
          id: "core-1",
          group: "core",
          priority: 100,
          required: true,
          content: [
            "核心设定：",
            "压迫。",
            "高压都市异能成长。".repeat(20),
          ].join("\n"),
        }),
        createContextBlock({
          id: "overflow-1",
          group: "overflow",
          priority: 10,
          content: "低优先级补充：".concat("次要背景。".repeat(20)),
        }),
      ],
    });

    assert.equal(captured.maxRepairAttempts, 3);
    assert.equal(captured.repairGuidance, "保留原始分类层级，不要编造节点。");
    assert.equal(captured.promptMeta.repairAttempts, 0);
    assert.equal(captured.promptMeta.semanticRetryAttempts, 0);
    assert.deepEqual(captured.promptMeta.droppedContextBlockIds, ["overflow-1"]);
    assert.deepEqual(captured.promptMeta.summarizedContextBlockIds, ["core-1"]);
    assert.equal(result.meta.invocation.repairUsed, true);
    assert.equal(result.meta.invocation.repairAttempts, 2);
    assert.equal(result.meta.invocation.semanticRetryUsed, false);
    assert.equal(result.meta.invocation.semanticRetryAttempts, 0);
    assert.deepEqual(result.meta.invocation.droppedContextBlockIds, ["overflow-1"]);
    assert.deepEqual(result.meta.invocation.summarizedContextBlockIds, ["core-1"]);
    const telemetry = getSinglePromptQualityEntry();
    assert.equal(telemetry.promptId, genreTreePrompt.id);
    assert.equal(telemetry.completedCount, 1);
    assert.equal(telemetry.failedCount, 0);
    assert.equal(telemetry.repairRunCount, 1);
    assert.equal(telemetry.repairAttempts, 2);
    assert.equal(telemetry.semanticRetryRunCount, 0);
    assert.ok(telemetry.totalEstimatedInputTokens > 0);
    assert.ok(telemetry.totalRenderedPromptChars > 0);
    assert.ok(telemetry.totalOutputChars > 0);
  } finally {
    genreTreePrompt.repairPolicy = originalRepairPolicy;
    genreTreePrompt.contextPolicy = originalContextPolicy;
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("runStructuredPrompt retries semantically after postValidate failure", async () => {
  resetPromptQualityTelemetryForTests();
  const originalSemanticRetryPolicy = plannerChapterPlanPrompt.semanticRetryPolicy;
  const calls = [];

  plannerChapterPlanPrompt.semanticRetryPolicy = { maxAttempts: 1 };
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    calls.push(input);
    if (calls.length === 1) {
      return {
        data: {
          title: "第 3 章",
          objective: "",
          participants: [],
          reveals: [],
          riskNotes: [],
          hookTarget: "",
          planRole: null,
          phaseLabel: "",
          mustAdvance: [],
          mustPreserve: [],
          scenes: [],
        },
        repairUsed: false,
        repairAttempts: 0,
      };
    }
    return {
      data: {
        title: "第 3 章",
        objective: "让主角确认敌人的第一次公开动作",
        participants: ["林焰", "监察队"],
        reveals: ["敌人已经在城内布局"],
        riskNotes: ["不要把调查写成背景复述"],
        hookTarget: "章末留下敌人反制的悬念",
        planRole: "progress",
        phaseLabel: "第一次正面推进",
        mustAdvance: ["锁定敌人动作路径"],
        mustPreserve: ["主角仍处于弱势"],
        scenes: [{
          title: "夜巷追踪",
          objective: "发现异常交易",
          conflict: "监察队阻拦调查",
          reveal: "敌人已经提前渗透",
          emotionBeat: "紧张升级",
        }],
      },
      repairUsed: true,
      repairAttempts: 1,
    };
  });

  try {
    const result = await runStructuredPrompt({
      asset: plannerChapterPlanPrompt,
      promptInput: {
        scopeLabel: "章节规划",
      },
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0].promptMeta.semanticRetryUsed, false);
    assert.equal(calls[0].promptMeta.semanticRetryAttempts, 0);
    assert.equal(calls[1].promptMeta.semanticRetryUsed, true);
    assert.equal(calls[1].promptMeta.semanticRetryAttempts, 1);
    assert.match(String(calls[1].messages[calls[1].messages.length - 1].content), /Planner output is missing objective/);
    assert.match(String(calls[1].messages[calls[1].messages.length - 1].content), /上一次的 JSON 输出/);
    assert.equal(result.output.planRole, "progress");
    assert.equal(result.meta.invocation.repairUsed, true);
    assert.equal(result.meta.invocation.repairAttempts, 1);
    assert.equal(result.meta.invocation.semanticRetryUsed, true);
    assert.equal(result.meta.invocation.semanticRetryAttempts, 1);
    const telemetry = getSinglePromptQualityEntry();
    assert.equal(telemetry.completedCount, 1);
    assert.equal(telemetry.semanticRetryStartCount, 1);
    assert.equal(telemetry.semanticRetryDoneCount, 1);
    assert.equal(telemetry.semanticRetryRunCount, 1);
    assert.equal(telemetry.semanticRetryAttempts, 1);
    assert.equal(telemetry.repairRunCount, 1);
    assert.equal(telemetry.repairAttempts, 1);
  } finally {
    plannerChapterPlanPrompt.semanticRetryPolicy = originalSemanticRetryPolicy;
    setPromptRunnerStructuredInvokerForTests();
  }
});

// Runner transport tests use a registered text asset, independent of structured rewriting.
const textRunnerFixture = { ...styleGenerationPrompt };

test("streamTextPrompt buffers streamed output and resolves completion metadata", async () => {
  resetPromptQualityTelemetryForTests();
  const originalContextPolicy = { ...textRunnerFixture.contextPolicy };
  let capturedOptions = null;
  textRunnerFixture.contextPolicy = {
    maxTokensBudget: 14,
    requiredGroups: ["core"],
    dropOrder: ["overflow"],
  };

  setPromptRunnerLLMFactoryForTests(async (_provider, options) => {
    capturedOptions = options;
    return {
      stream: async () => ({
        async *[Symbol.asyncIterator]() {
          yield { content: "修" };
          yield { content: "订" };
        },
      }),
    };
  });

  try {
    const handle = await streamTextPrompt({
      asset: textRunnerFixture,
      promptInput: {
        styleBlock: "叙事紧凑",
        characterBlock: "动作表达情绪",
        antiAiBlock: "禁止解释性心理描写",
        content: "原文",
        prompt: "原文",
        mode: "rewrite",
        issuesBlock: "问题",
      },
      contextBlocks: [
        createContextBlock({
          id: "core-1",
          group: "core",
          priority: 100,
          required: true,
          content: [
            "核心规则：",
            "外显。",
            "动作先于解释，情绪必须通过行为体现。".repeat(20),
          ].join("\n"),
        }),
        createContextBlock({
          id: "overflow-1",
          group: "overflow",
          priority: 10,
          content: "额外补充：".concat("低优先级。".repeat(20)),
        }),
      ],
      options: { reasoningEnabled: false, maxTokens: 6000 },
    });

    const streamedChunks = [];
    for await (const chunk of handle.stream) {
      streamedChunks.push(String(chunk.content));
    }
    const completed = await handle.complete;

    assert.deepEqual(streamedChunks, ["修", "订"]);
    assert.equal(completed.output, "修订");
    assert.deepEqual(completed.meta.invocation.droppedContextBlockIds, ["overflow-1"]);
    assert.deepEqual(completed.meta.invocation.summarizedContextBlockIds, ["core-1"]);
    assert.equal(completed.meta.invocation.repairAttempts, 0);
    assert.equal(capturedOptions.reasoningEnabled, false);
    assert.equal(capturedOptions.maxTokens, 6000);
    const telemetry = getSinglePromptQualityEntry();
    assert.equal(telemetry.completedCount, 1);
    assert.equal(telemetry.emptyOutputCount, 0);
    assert.equal(telemetry.totalOutputChars, 2);
  } finally {
    textRunnerFixture.contextPolicy = originalContextPolicy;
    setPromptRunnerLLMFactoryForTests();
  }
});

test("runTextPrompt records empty outputs without changing return behavior", async () => {
  resetPromptQualityTelemetryForTests();
  setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield {
          content: "   ",
          usage_metadata: {
            input_tokens: 10,
            output_tokens: 1,
            total_tokens: 11,
          },
        };
      },
    }),
  }));

  try {
    const result = await runTextPrompt({
      asset: textRunnerFixture,
      promptInput: {
        styleBlock: "叙事紧凑",
        characterBlock: "动作表达情绪",
        antiAiBlock: "禁止解释性心理描写",
        content: "原文",
        prompt: "原文",
        mode: "rewrite",
        issuesBlock: "问题",
      },
    });

    assert.equal(result.output, "   ");
    const telemetry = getSinglePromptQualityEntry();
    assert.equal(telemetry.completedCount, 1);
    assert.equal(telemetry.emptyOutputCount, 1);
    assert.equal(telemetry.totalOutputChars, 3);
    assert.equal(telemetry.promptTokens, 10);
    assert.equal(telemetry.completionTokens, 1);
    assert.equal(telemetry.totalTokens, 11);
  } finally {
    setPromptRunnerLLMFactoryForTests();
  }
});

test("prompt runner records failed executions without swallowing the original error", async () => {
  resetPromptQualityTelemetryForTests();
  const originalError = new Error("provider timeout");
  setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        throw originalError;
      },
    }),
  }));

  try {
    await assert.rejects(
      () => runTextPrompt({
        asset: textRunnerFixture,
        promptInput: {
          styleBlock: "叙事紧凑",
          characterBlock: "动作表达情绪",
          antiAiBlock: "禁止解释性心理描写",
          content: "原文",
        prompt: "原文",
        mode: "rewrite",
          issuesBlock: "问题",
        },
      }),
      (error) => error === originalError,
    );
    const telemetry = getSinglePromptQualityEntry();
    assert.equal(telemetry.completedCount, 0);
    assert.equal(telemetry.failedCount, 1);
    assert.equal(telemetry.failuresByKind.llm_error, 1);
  } finally {
    setPromptRunnerLLMFactoryForTests();
  }
});

test("prompt runner injects enabled custom slot blocks for supported prompts", async () => {
  const originalResolveForRuntime = promptSlotOverrideService.resolveForRuntime;
  let capturedMessages = [];
  promptSlotOverrideService.resolveForRuntime = async ({ promptId, novelId }) => {
    assert.equal(promptId, "novel.chapter.writer");
    assert.equal(novelId, "novel-1");
    return {
      inlineSlots: {
        text: () => "",
        choiceCopy: () => "",
        enabled: () => false,
        token: () => "",
        append: () => "",
      },
      appendBlocks: [
        createContextBlock({
          id: "custom_slot:global:test",
          group: "custom_slot",
          priority: 999,
          required: true,
          content: "【全局补充要求】\n禁止模板化表达。",
        }),
        createContextBlock({
          id: "custom_slot:novel:test",
          group: "custom_slot",
          priority: 899,
          required: true,
          content: "【本书补充要求】\n保留主角冷静克制的表达。",
        }),
      ],
      drift: [],
    };
  };
  setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async (messages) => {
      capturedMessages = messages;
      return {
        async *[Symbol.asyncIterator]() {
          yield { content: "正文" };
        },
      };
    },
  }));

  try {
    const result = await runTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: {
        novelTitle: "测试小说",
        chapterOrder: 1,
        chapterTitle: "第一章",
      },
      contextBlocks: [],
      options: { novelId: "novel-1", writingLanguage: "zh-CN" },
    });

    assert.equal(result.output, "正文");
    assert.deepEqual(result.meta.invocation.customAddendumBlockIds, [
      "custom_slot:global:test",
      "custom_slot:novel:test",
    ]);
    const rendered = capturedMessages.map((message) => String(message.content)).join("\n");
    assert.match(rendered, /禁止模板化表达/);
    assert.match(rendered, /保留主角冷静克制的表达/);
  } finally {
    promptSlotOverrideService.resolveForRuntime = originalResolveForRuntime;
    setPromptRunnerLLMFactoryForTests();
  }
});

test("prompt runner skips custom slot overlays for prompts without editable slots", async () => {
  const originalResolveForRuntime = promptSlotOverrideService.resolveForRuntime;
  let called = false;
  promptSlotOverrideService.resolveForRuntime = async () => {
    called = true;
    return {
      inlineSlots: {
        text: () => "",
        choiceCopy: () => "",
        enabled: () => false,
        token: () => "",
        append: () => "",
      },
      appendBlocks: [
        createContextBlock({
          id: "custom_slot:global:unexpected",
          group: "custom_slot",
          priority: 999,
          required: true,
          content: "不应注入。",
        }),
      ],
      drift: [],
    };
  };
  setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield { content: "修订" };
      },
    }),
  }));

  try {
    const handle = await streamTextPrompt({
      asset: textRunnerFixture,
      promptInput: {
        styleBlock: "叙事紧凑",
        characterBlock: "动作表达情绪",
        antiAiBlock: "禁止解释性心理描写",
        content: "原文",
        prompt: "原文",
        mode: "rewrite",
        issuesBlock: "问题",
      },
      contextBlocks: [],
      options: { novelId: "novel-1", writingLanguage: "zh-CN" },
    });

    for await (const _chunk of handle.stream) {
      // drain stream
    }
    const completed = await handle.complete;
    assert.equal(completed.meta.invocation.customAddendumBlockIds.length, 0);
    assert.equal(called, false);
  } finally {
    promptSlotOverrideService.resolveForRuntime = originalResolveForRuntime;
    setPromptRunnerLLMFactoryForTests();
  }
});

test("advanced prompt template expands referenced context and appends required fallback groups", () => {
  const prepared = {
    context: {
      blocks: buildWriterRequiredContextBlocks(),
      selectedBlockIds: [],
      droppedBlockIds: [],
      summarizedBlockIds: [],
      estimatedInputTokens: 100,
      slots: undefined,
    },
  };
  const compiled = compilePromptTemplate({
    template: {
      kind: "chat",
      messages: [
        { role: "system", content: "系统：{{slot.writer.tonePreference}}" },
        { role: "human", content: "章节：{{input.chapterTitle}}\n{{context.chapter_mission}}" },
      ],
    },
    promptInput: { chapterTitle: "异常提交" },
    context: prepared.context,
    slotDefs: chapterWriterPrompt.slots,
    allowedContextGroups: chapterWriterPrompt.contextRequirements.map((item) => item.group),
    requiredContextGroups: [
      "book_contract",
      "chapter_mission",
      "reader_experience",
      "character_hard_facts",
      "obligation_contract",
      "volume_window",
      "participant_subset",
      "local_state",
      "style_contract",
    ],
  });

  const rendered = compiled.messages.map((message) => String(message.content)).join("\n");
  assert.match(rendered, /异常提交/);
  assert.match(rendered, /chapter_mission 测试内容/);
  assert.match(rendered, /【必需上下文保底】/);
  assert.match(rendered, /【书级合约】\nbook_contract 测试内容/);
  assert.match(rendered, /【读者体验合同】\nreader_experience 测试内容/);
  assert.doesNotMatch(rendered, /【reader_experience】/);
  assert.deepEqual(compiled.diagnostics.missingRequiredGroups, []);
  assert.ok(compiled.diagnostics.fallbackRequiredGroups.includes("book_contract"));
  assert.ok(compiled.diagnostics.fallbackRequiredGroups.includes("reader_experience"));
});

test("chapter writer context text uses reader-facing labels instead of raw machine fields", () => {
  const bookContract = renderBookContractText({
    title: "数字猎杀",
    genre: "末世异能",
    targetAudience: "喜欢丧尸升级爽感的读者",
    sellingPoint: "丧尸数字代表异能库",
    first30ChapterPromise: "建立安全据点并完成首次反杀",
    narrativePov: "third_person",
    pacePreference: "balanced",
    emotionIntensity: "medium",
    toneGuardrails: [],
    hardConstraints: ["不能提前解释数字来源"],
  });

  assert.match(bookContract, /标题：数字猎杀/);
  assert.match(bookContract, /题材：末世异能/);
  assert.match(bookContract, /叙事视角：第三人称/);
  assert.doesNotMatch(bookContract, /Title:/);
  assert.doesNotMatch(bookContract, /Genre:/);

  const stateSummary = summarizeStateSnapshot({
    characterRoster: [
      { id: "cmqyvxq0w0044q8v1xsifezci", name: "陈默" },
    ],
    stateSnapshot: {
      summary: "小说：数字猎杀",
      characterStates: [
        {
          characterId: "cmqyvxq0w0044q8v1xsifezci",
          currentGoal: "寻找下一个数字",
          emotion: "震惊",
          summary: "刚恢复部分意识",
        },
      ],
      informationStates: [],
    },
  });

  assert.match(stateSummary, /陈默：目标：寻找下一个数字/);
  assert.match(stateSummary, /状态：刚恢复部分意识/);
  assert.doesNotMatch(stateSummary, /cmqyvxq0w0044q8v1xsifezci/);
  assert.doesNotMatch(stateSummary, /goal=/);
});

test("writer style contract text omits debug metadata", () => {
  const rendered = buildWriterStyleContractText({
    narrative: {
      key: "narrative",
      title: "叙事约束",
      summary: "",
      lines: ["- 保持正在发生的场景推进。"],
      text: "叙事约束:\n- 保持正在发生的场景推进。",
      hasContent: true,
    },
    character: {
      key: "character",
      title: "角色表达",
      summary: "",
      lines: [],
      text: "",
      hasContent: false,
    },
    language: {
      key: "language",
      title: "语言",
      summary: "",
      lines: [],
      text: "",
      hasContent: false,
    },
    rhythm: {
      key: "rhythm",
      title: "节奏",
      summary: "",
      lines: [],
      text: "",
      hasContent: false,
    },
    antiAi: {
      key: "antiAi",
      title: "反 AI 味",
      summary: "",
      lines: [],
      text: "",
      hasContent: false,
    },
    selfCheck: {
      key: "selfCheck",
      title: "自检",
      summary: "",
      lines: [],
      text: "",
      hasContent: false,
    },
    meta: {
      effectiveStyleProfileId: "profile-1",
      taskStyleProfileId: "task-profile-1",
      activeSourceTargets: ["novel"],
      activeSourceLabels: ["Novel"],
      writerIncludedSections: ["narrative"],
      plannerIncludedSections: ["narrative"],
      droppedSections: [],
      maturity: "structured",
      usesGlobalAntiAiBaseline: true,
      globalAntiAiRuleIds: ["rule-global"],
      styleAntiAiRuleIds: ["rule-style"],
    },
  });

  assert.match(rendered, /叙事约束/);
  assert.doesNotMatch(rendered, /effective_style_profile_id=/);
  assert.doesNotMatch(rendered, /global_anti_ai_rule_ids=/);
});

test("advanced prompt template reports unknown tokens", () => {
  const compiled = compilePromptTemplate({
    template: {
      kind: "chat",
      messages: [
        { role: "system", content: "系统 {{unknown.value}}" },
        { role: "human", content: "正文 {{context.not_registered}}" },
      ],
    },
    promptInput: {},
    context: {
      blocks: buildWriterRequiredContextBlocks(),
      selectedBlockIds: [],
      droppedBlockIds: [],
      summarizedBlockIds: [],
      estimatedInputTokens: 100,
      slots: undefined,
    },
    slotDefs: chapterWriterPrompt.slots,
    allowedContextGroups: chapterWriterPrompt.contextRequirements.map((item) => item.group),
    requiredContextGroups: ["book_contract"],
  });

  assert.ok(compiled.diagnostics.unknownTokens.includes("unknown.value"));
  assert.ok(compiled.diagnostics.unknownTokens.includes("context.not_registered"));
});

test("runTextPrompt uses the active chapter writer template and preserves applicable adaptation guidance", async () => {
  const originalGetActiveCustomTemplate = promptTemplateOverrideService.getActiveCustomTemplate;
  let capturedMessages = [];
  promptTemplateOverrideService.getActiveCustomTemplate = async ({ promptId, novelId }) => {
    assert.equal(promptId, "novel.chapter.writer");
    assert.equal(novelId, "novel-advanced");
    return {
      versionId: "version-1",
      versionNo: 1,
      basePromptVersion: "v5",
      template: {
        kind: "chat",
        messages: [
          { role: "system", content: "CUSTOM SYSTEM {{slot.writer.tonePreference}}" },
          { role: "human", content: "CUSTOM HUMAN {{input.chapterTitle}}\n{{context.chapter_mission}}" },
        ],
      },
    };
  };
  setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async (messages) => {
      capturedMessages = messages;
      return {
        async *[Symbol.asyncIterator]() {
          yield { content: "正文" };
        },
      };
    },
  }));

  try {
    const result = await runTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: {
        novelTitle: "测试小说",
        chapterOrder: 1,
        chapterTitle: "高级模板章节",
      },
      contextBlocks: [
        ...buildWriterRequiredContextBlocks(),
        createContextBlock({
          id: "adaptation_carryover", group: "adaptation_carryover", priority: 74, required: true,
          allowSummary: false, content: "仿写指引要求在盘点时发现粮票异常。",
        }),
      ],
      options: { novelId: "novel-advanced", writingLanguage: "zh-CN" },
    });

    assert.equal(result.output, "正文");
    const rendered = capturedMessages.map((message) => String(message.content)).join("\n");
    assert.match(rendered, /CUSTOM SYSTEM/);
    assert.match(rendered, /CUSTOM HUMAN 高级模板章节/);
    assert.match(rendered, /chapter_mission 测试内容/);
    assert.match(rendered, /【必需上下文保底】/);
    assert.match(rendered, /仿写指引要求在盘点时发现粮票异常/);
    assert.doesNotMatch(rendered, /你是中文长篇网络小说写作助手。/);
  } finally {
    promptTemplateOverrideService.getActiveCustomTemplate = originalGetActiveCustomTemplate;
    setPromptRunnerLLMFactoryForTests();
  }
});

test("streamStructuredPrompt parses streamed JSON and preserves telemetry", async () => {
  const originalContextPolicy = { ...genreTreePrompt.contextPolicy };
  genreTreePrompt.contextPolicy = {
    maxTokensBudget: 14,
    requiredGroups: ["core"],
    dropOrder: ["overflow"],
  };

  setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield { content: "{\"name\":\"都市\"" };
        yield { content: ",\"description\":\"异能成长\",\"children\":[]}" };
      },
    }),
  }));

  try {
    const handle = await streamStructuredPrompt({
      asset: genreTreePrompt,
      promptInput: {
        prompt: "都市异能",
        retry: false,
        forceJson: true,
      },
      contextBlocks: [
        createContextBlock({
          id: "core-1",
          group: "core",
          priority: 100,
          required: true,
          content: [
            "核心设定：",
            "成长。",
            "都市异能成长，底层主角持续承压。".repeat(20),
          ].join("\n"),
        }),
        createContextBlock({
          id: "overflow-1",
          group: "overflow",
          priority: 10,
          content: "补充：".concat("低优先级。".repeat(20)),
        }),
      ],
    });

    for await (const _chunk of handle.stream) {
      // drain stream
    }
    const completed = await handle.complete;

    assert.equal(completed.output.name, "都市");
    assert.deepEqual(completed.meta.invocation.droppedContextBlockIds, ["overflow-1"]);
    assert.deepEqual(completed.meta.invocation.summarizedContextBlockIds, ["core-1"]);
    assert.equal(completed.meta.invocation.repairAttempts, 0);
  } finally {
    genreTreePrompt.contextPolicy = originalContextPolicy;
    setPromptRunnerLLMFactoryForTests();
  }
});

test("streamStructuredPrompt falls back to prompt JSON when native structured streaming is empty", async () => {
  let streamCall = null;
  let fallbackCall = null;
  setPromptRunnerLLMFactoryForTests(async (provider, options) => {
    return {
      stream: async (_messages, invokeOptions) => {
        streamCall = { provider, responseFormat: invokeOptions.response_format?.type };
        return {
          async *[Symbol.asyncIterator]() {},
        };
      },
    };
  });
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    fallbackCall = input;
    return {
      data: { name: "都市", description: "异能成长", children: [] },
      repairUsed: false,
      repairAttempts: 0,
    };
  });

  try {
    const handle = await streamStructuredPrompt({
      asset: genreTreePrompt,
      promptInput: { prompt: "都市异能", retry: false, forceJson: true },
      options: { provider: "deepseek", model: "deepseek-v4-flash" },
    });

    for await (const _chunk of handle.stream) {
      // drain stream
    }
    const completed = await handle.complete;

    assert.deepEqual(streamCall, { provider: "deepseek", responseFormat: "json_object" });
    assert.equal(fallbackCall.structuredStrategy, "prompt_json");
    assert.equal(completed.output.name, "都市");
  } finally {
    setPromptRunnerLLMFactoryForTests();
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("streamStructuredPrompt parses top-level array outputs and ignores trailing text", async () => {
  setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield {
          content: [
            "[",
            "{\"name\":\"经营种田流\",\"description\":\"偏经营与资源积累\",\"template\":\"起步经营 -> 扩张增产\",\"profile\":{\"coreDrive\":\"通过持续经营推进连载\",\"readerReward\":\"看资源积累与生活改善\",\"progressionUnits\":[\"经营节点\"],\"allowedConflictForms\":[\"经营压力\"],\"forbiddenConflictForms\":[\"无缘无故的极端大战\"],\"conflictCeiling\":\"medium\",\"resolutionStyle\":\"靠经营成果化解问题\",\"chapterUnit\":\"每章解决一个经营小问题\",\"volumeReward\":\"完成一次产业升级\",\"mandatorySignals\":[\"稳定改善\"],\"antiSignals\":[\"长期脱离经营主线\"]},\"children\":[]},",
            "{\"name\":\"人情种田流\",\"description\":\"偏邻里互动与关系经营\",\"template\":\"落地安家 -> 人情往来 -> 关系兑现\",\"profile\":{\"coreDrive\":\"通过人情关系与生活改善推进故事\",\"readerReward\":\"看关系升温与日常兑现\",\"progressionUnits\":[\"关系节点\"],\"allowedConflictForms\":[\"邻里摩擦\"],\"forbiddenConflictForms\":[\"无端灭门大战\"],\"conflictCeiling\":\"medium\",\"resolutionStyle\":\"靠关系修复与生活改善收束\",\"chapterUnit\":\"每章推进一个人情或生活小目标\",\"volumeReward\":\"形成稳定社群或生活圈\",\"mandatorySignals\":[\"生活感\",\"关系升温\"],\"antiSignals\":[\"长期偏离日常主线\"]},\"children\":[]}",
            "]\n以上为候选。",
          ].join(""),
        };
      },
    }),
  }));

  try {
    const handle = await streamStructuredPrompt({
      asset: storyModeChildPrompt,
      promptInput: {
        prompt: "",
        count: 2,
        parentName: "种田流",
        parentDescription: "围绕经营和生活改善。",
        parentTemplate: "安家落地 -> 经营改善 -> 阶段升级",
        parentProfile: {
          coreDrive: "通过稳定改善推动连载体验。",
          readerReward: "看到生活持续变好。",
          progressionUnits: ["经营节点"],
          allowedConflictForms: ["经营摩擦"],
          forbiddenConflictForms: ["极端大战"],
          conflictCeiling: "medium",
          resolutionStyle: "靠经营和关系修复问题。",
          chapterUnit: "每章一个小改善。",
          volumeReward: "一卷完成一次阶段升级。",
          mandatorySignals: ["持续改善"],
          antiSignals: ["长期偏离经营主线"],
        },
        existingSiblingNames: [],
      },
    });

    for await (const _chunk of handle.stream) {
      // drain stream
    }
    const completed = await handle.complete;

    assert.equal(completed.output.length, 2);
    assert.equal(completed.output[0].name, "经营种田流");
    assert.equal(completed.output[1].name, "人情种田流");
  } finally {
    setPromptRunnerLLMFactoryForTests();
  }
});

test("streamStructuredPrompt can recover with semantic retry after streamed output fails post validation", async () => {
  resetPromptQualityTelemetryForTests();
  const originalSemanticRetryPolicy = plannerChapterPlanPrompt.semanticRetryPolicy;
  let retryCall = null;

  plannerChapterPlanPrompt.semanticRetryPolicy = { maxAttempts: 1 };
  setPromptRunnerLLMFactoryForTests(async () => ({
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield { content: "{\"title\":\"第 3 章\",\"objective\":\"\",\"participants\":[],\"reveals\":[],\"riskNotes\":[]," };
        yield { content: "\"hookTarget\":\"\",\"planRole\":null,\"phaseLabel\":\"\",\"mustAdvance\":[],\"mustPreserve\":[],\"scenes\":[]}" };
      },
    }),
  }));
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    retryCall = input;
    return {
      data: {
        title: "第 3 章",
        objective: "主角确认敌方试探已经开始",
        participants: ["林焰", "敌方探子"],
        reveals: ["敌人已经渗入城防"],
        riskNotes: ["不要只写调查结果，要保留冲突推进"],
        hookTarget: "章末抛出更大威胁",
        planRole: "progress",
        phaseLabel: "威胁显形",
        mustAdvance: ["确认敌方布局"],
        mustPreserve: ["主角仍然缺乏资源"],
        scenes: [{
          title: "暗巷截获",
          objective: "拿到敌方信号",
          conflict: "探子准备灭口",
          reveal: "城防内部已有内应",
          emotionBeat: "危机升级",
        }],
      },
      repairUsed: false,
      repairAttempts: 0,
    };
  });

  try {
    const handle = await streamStructuredPrompt({
      asset: plannerChapterPlanPrompt,
      promptInput: {
        scopeLabel: "章节规划",
      },
    });

    for await (const _chunk of handle.stream) {
      // drain stream
    }
    const completed = await handle.complete;

    assert.ok(retryCall);
    assert.equal(retryCall.promptMeta.semanticRetryUsed, true);
    assert.equal(retryCall.promptMeta.semanticRetryAttempts, 1);
    assert.match(String(retryCall.messages[retryCall.messages.length - 1].content), /Planner output is missing objective/);
    assert.equal(completed.output.planRole, "progress");
    assert.equal(completed.meta.invocation.semanticRetryUsed, true);
    assert.equal(completed.meta.invocation.semanticRetryAttempts, 1);
    assert.equal(completed.meta.invocation.repairAttempts, 0);
    const telemetry = getSinglePromptQualityEntry();
    assert.equal(telemetry.completedCount, 1);
    assert.equal(telemetry.semanticRetryStartCount, 1);
    assert.equal(telemetry.semanticRetryDoneCount, 1);
    assert.equal(telemetry.semanticRetryRunCount, 1);
    assert.equal(telemetry.semanticRetryAttempts, 1);
  } finally {
    plannerChapterPlanPrompt.semanticRetryPolicy = originalSemanticRetryPolicy;
    setPromptRunnerLLMFactoryForTests();
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("F1.4 frozen acceptance execute keeps prepare context and semantic-retry route fields", async () => {
  resetPromptQualityTelemetryForTests();
  const calls = [];
  const frozenContext = {
    blocks: [{ id: "kept", group: "review", content: "保留块", estimatedTokens: 4 }],
    selectedBlockIds: ["kept"],
    droppedBlockIds: ["dropped-review"],
    summarizedBlockIds: ["summarized-review"],
    estimatedInputTokens: 12,
    writingLanguage: "zh-CN",
    blockGroupsById: { kept: "review" },
  };
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    calls.push(input);
    return {
      data: { ok: calls.length > 1 },
      repairUsed: false,
      repairAttempts: 0,
    };
  });

  try {
    const result = await runStructuredPrompt({
      asset: {
        id: "test.frozen.acceptance",
        version: "v1",
        taskType: "review",
        mode: "structured",
        outputSchema: {},
        render: () => [{ role: "human", content: "should-not-rerender" }],
        semanticRetryPolicy: { maxAttempts: 1 },
        postValidate: (output) => {
          if (!output?.ok) throw new Error("semantic retry needed");
          return output;
        },
      },
      promptInput: {},
      frozenMessages: [{ role: "human", content: "frozen-acceptance-prompt" }],
      frozenContext,
      options: {
        provider: "openai",
        model: "frozen-model",
        baseURL: "http://frozen-route",
        requestProtocol: "openai_compatible",
        structuredStrategy: "prompt_json",
        reasoningEffort: "high",
      },
    });

    assert.equal(calls.length, 2, "postValidate failure must trigger one semantic retry");
    assert.match(calls[1].label, /#semantic-retry-1$/);
    for (const call of calls) {
      assert.equal(call.baseURL, "http://frozen-route");
      assert.equal(call.requestProtocol, "openai_compatible");
      assert.equal(call.structuredStrategy, "prompt_json");
      assert.equal(call.reasoningEffort, "high");
      assert.deepEqual(call.promptMeta.droppedContextBlockIds, ["dropped-review"]);
      assert.deepEqual(call.promptMeta.summarizedContextBlockIds, ["summarized-review"]);
      assert.deepEqual(call.promptMeta.contextBlockIds, ["kept"]);
      assert.equal(call.promptMeta.estimatedInputTokens, 12);
    }
    assert.deepEqual(result.meta.invocation.droppedContextBlockIds, ["dropped-review"]);
    assert.deepEqual(result.meta.invocation.summarizedContextBlockIds, ["summarized-review"]);
    assert.equal(result.output.ok, true);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});
