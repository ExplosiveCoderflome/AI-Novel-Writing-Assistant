const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

const { preparePromptExecution } = require("../dist/prompting/core/promptRunner");
const { getPromptCacheBoundary } = require("../dist/platform/llm/cache");
const {
  volumeChapterExecutionContractPrompt,
  buildVolumeChapterDetailContextBlocks,
} = require("../dist/prompting/prompts/novel/volume/chapterDetail.prompts");
const {
  chapterTaskSheetQualityPrompt,
} = require("../dist/prompting/prompts/novel/volume/chapterTaskSheetQuality.prompts");
const {
  chapterArtifactDeltaOutputSchema,
} = require("../dist/prompting/prompts/novel/chapterArtifactDelta.prompts");
const {
  chapterAcceptanceAssessmentPrompt,
} = require("../dist/prompting/prompts/novel/chapterAcceptance.prompts");
const {
  buildBookContractContext,
  buildVolumeWindowContext,
  buildChapterWriteContext,
  buildChapterReviewContext,
  buildChapterRepairContext,
  buildChapterWriterContextBlocks,
  buildChapterReviewContextBlocks,
  buildChapterRepairContextBlocks,
} = require("../dist/prompting/prompts/novel/chapterLayeredContext");
const {
  normalizeAssessment,
} = require("../dist/services/novel/runtime/ChapterAcceptanceAssessmentService");
const {
  generateChapterTaskSheetDetail,
} = require("../dist/services/novel/volume/chapterDetail/chapterExecutionContractGeneration");
const {
  evaluateExecutionContract,
} = require("../dist/services/novel/volume/executionContract/evaluate");
const {
  normalizeChapterScenePlan,
  serializeChapterScenePlan,
} = require("../../shared/dist/types/chapterLengthControl");

function buildSceneCards(targetWordCount = 3000) {
  return serializeChapterScenePlan(
    normalizeChapterScenePlan(
      {
        scenes: [1, 2, 3].map((n) => ({
          key: `scene_${n}`,
          title: `场景${n}`,
          purpose: `推进核心动作${n}`,
          entryState: `入口${n}`,
          exitState: `离场${n}`,
          mustAdvance: [`推进${n}`],
          mustPreserve: [`保留${n}`],
          forbiddenExpansion: [`不越界${n}`],
          targetWordCount: 1000,
          resistance: `阻力${n}`,
          turn: `转折${n}`,
          emotionalShift: `位移${n}`,
          readerValue: `价值${n}`,
        })),
      },
      targetWordCount,
    ),
  );
}

function buildDetailPromptInput(chapterOrder, previousChapterResult) {
  const ch = (order) => ({
    id: `ch-${order}`,
    volumeId: "vol-1",
    chapterOrder: order,
    title: `第${order}章 标题`,
    summary: `第${order}章摘要`,
    purpose: `第${order}章目标`,
    exclusiveEvent: `第${order}章独占事件`,
    endingState: `第${order}章结束态`,
    nextChapterEntryState: `第${order + 1}章入口态`,
    conflictLevel: 60,
    revealLevel: 30,
    targetWordCount: 3000,
    mustAvoid: "不得越界",
    payoffRefs: [],
    taskSheet: null,
    sceneCards: null,
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
  });
  const targetVolume = {
    id: "vol-1",
    novelId: "novel-1",
    sortOrder: 1,
    title: "第一卷",
    summary: "卷摘要",
    openingHook: "开篇钩子",
    mainPromise: "卷主承诺",
    primaryPressureSource: "主压力",
    coreSellingPoint: "核心卖点",
    escalationMode: "升级模式",
    protagonistChange: "主角变化",
    midVolumeRisk: "中段风险",
    climax: "卷高潮",
    payoffType: "爽点类型",
    nextVolumeHook: "下卷钩子",
    resetPoint: null,
    openPayoffs: ["主伏笔"],
    status: "active",
    sourceVersionId: null,
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
    chapters: [ch(1), ch(2), ch(3)],
  };
  return {
    novel: {
      title: "四合院测试书",
      description: "简介",
      targetAudience: "男频",
      bookSellingPoint: "反压",
      competingFeel: "轻快",
      first30ChapterPromise: "前期立住人设",
      commercialTagsJson: "[]",
      estimatedChapterCount: 54,
      narrativePov: "third_person",
      pacePreference: "medium",
      emotionIntensity: "medium",
      genre: { name: "都市" },
      characters: [],
    },
    workspace: { novelId: "novel-1", volumes: [targetVolume] },
    storyMacroPlan: null,
    strategyPlan: null,
    targetVolume,
    targetBeatSheet: null,
    targetChapter: targetVolume.chapters[chapterOrder - 1],
    detailMode: "task_sheet",
    previousChapterResult,
  };
}

test("volumeChapterExecutionContractPrompt keeps book/volume prefix identical across chapters and strips redundant tail", () => {
  const prev1 = { chapterOrder: 1, title: "第1章", summary: "摘要1", tail: "他收好铜钥匙。", content: "前文内容。他收好铜钥匙。" };
  const prev2 = { chapterOrder: 2, title: "第2章", summary: "摘要2", tail: "他推开院门。", content: "第二章内容。他推开院门。" };
  const inputA = buildDetailPromptInput(2, prev1);
  const inputB = buildDetailPromptInput(3, prev2);
  const blocksA = buildVolumeChapterDetailContextBlocks(inputA);
  const blocksB = buildVolumeChapterDetailContextBlocks(inputB);

  assert.equal(blocksA.find((b) => b.id === "book_contract").reuseScope, "book");
  assert.equal(blocksA.find((b) => b.id === "target_volume").reuseScope, "volume");
  assert.ok(blocksA.findIndex((b) => b.id === "book_contract") < blocksA.findIndex((b) => b.id === "previous_chapter_result"));

  const prevBlockText = blocksA.find((b) => b.id === "previous_chapter_result").content;
  assert.ok(prevBlockText.includes("前文内容。他收好铜钥匙。"));
  assert.equal(prevBlockText.includes("\"tail\""), false, "redundant tail matching content suffix should be omitted");

  const prepA = preparePromptExecution({ asset: volumeChapterExecutionContractPrompt, promptInput: inputA, contextBlocks: blocksA });
  const prepB = preparePromptExecution({ asset: volumeChapterExecutionContractPrompt, promptInput: inputB, contextBlocks: blocksB });
  assert.deepEqual(getPromptCacheBoundary(prepA.messages), { messageIndex: 1, contentBlockIndex: 0 });
  // System prompt + schema hint + stable book/volume message must be byte-identical across chapters
  assert.deepEqual(
    prepA.messages.slice(0, 3).map((m) => m.content),
    prepB.messages.slice(0, 3).map((m) => m.content),
  );
  assert.ok(String(prepB.messages.at(-1).content).includes("第二章内容。他推开院门。"));
});

test("chapterTaskSheetQualityPrompt declares stable prefix cache boundary, compact JSON, and omits redundant tail", () => {
  const candidate = {
    novelId: "novel-1",
    volumeId: "vol-1",
    chapterId: "ch-2",
    chapterOrder: 2,
    title: "第2章",
    summary: "摘要",
    purpose: "推进",
    exclusiveEvent: "事件",
    endingState: "结束",
    nextChapterEntryState: "下章入口",
    conflictLevel: 60,
    revealLevel: 30,
    targetWordCount: 3000,
    mustAvoid: "不越界",
    payoffRefs: [],
    taskSheet: "任务单",
    sceneCards: buildSceneCards(),
    previousChapterResult: {
      chapterOrder: 1,
      title: "第1章",
      summary: "",
      tail: "他关上院门。",
      content: "上一章正文。他关上院门。",
    },
  };
  const prepared = preparePromptExecution({
    asset: chapterTaskSheetQualityPrompt,
    promptInput: { candidate, mode: "full_book_autopilot" },
  });
  assert.deepEqual(getPromptCacheBoundary(prepared.messages), { messageIndex: 1, contentBlockIndex: 0 });
  const userContent = String(prepared.messages.at(-1).content);
  assert.equal(userContent.includes("\n  "), false, "user payload should use compact JSON");
  const parsed = JSON.parse(userContent);
  assert.equal(parsed.candidate.previousChapterResult.content, "上一章正文。他关上院门。");
  assert.equal(parsed.candidate.previousChapterResult.tail, undefined);
});

test("autopilot skips redundant contract regeneration on usable/low-only assessments and caps continuity regeneration to 1 pass", async () => {
  const runner = require("../dist/prompting/core/promptRunner");
  const original = runner.runStructuredPrompt;
  const sceneCardsJson = buildSceneCards();
  const baseChapter = {
    id: "ch-2",
    chapterOrder: 2,
    title: "第2章",
    summary: "摘要",
    purpose: "推进主线",
    exclusiveEvent: "确认线索",
    endingState: "拿到凭据",
    nextChapterEntryState: "带着凭据查证",
    conflictLevel: 60,
    revealLevel: 30,
    targetWordCount: 3000,
    mustAvoid: "不越界",
    payoffRefs: [],
    taskSheet: null,
    sceneCards: null,
  };
  let genCount = 0;
  let gateCount = 0;
  runner.runStructuredPrompt = async ({ asset }) => {
    if (asset.id === chapterTaskSheetQualityPrompt.id) {
      gateCount += 1;
      return {
        output: {
          verdict: "usable",
          safeToSync: true,
          loadRisk: "normal",
          recommendedHandling: "repair_contract",
          summary: "整体可用，仅有轻微措辞润色建议",
          issues: [{ id: "minor_polish", severity: "low", target: "task_sheet", summary: "可更精炼", repairHint: "略微精简措辞" }],
          repairGuidance: [],
          confidence: 0.9,
        },
      };
    }
    genCount += 1;
    return {
      output: {
        ...baseChapter,
        taskSheet: "清晰可执行的任务单",
        sceneCards: JSON.parse(sceneCardsJson).scenes,
      },
    };
  };
  try {
    await generateChapterTaskSheetDetail({
      promptInput: {
        novel: { title: "测试书", characters: [] },
        workspace: { novelId: "novel-1", volumes: [] },
        storyMacroPlan: null,
        strategyPlan: null,
        targetVolume: { id: "vol-1", sortOrder: 1, title: "一卷", chapters: [baseChapter], openPayoffs: [] },
        targetBeatSheet: null,
        targetChapter: baseChapter,
        detailMode: "task_sheet",
      },
      options: { chapterTaskSheetQualityMode: "full_book_autopilot" },
    });
    assert.equal(genCount, 1, "usable+safeToSync+low-only should not trigger a second generation");
    assert.equal(gateCount, 1);

    // Also verify evaluateExecutionContract reuses saved contract on low-only continuity note and sets maxQualityRepairAttempts=0 on real conflict
    const fullChapter = { ...baseChapter, taskSheet: "已规划任务单", sceneCards: sceneCardsJson };
    const prepared = {
      novelId: "novel-1",
      chapterId: "ch-2",
      chapter: { id: "ch-2", order: 2, title: "第2章", content: "", targetWordCount: 3000 },
      workspace: { novelId: "novel-1", volumes: [{ id: "vol-1", chapters: [fullChapter] }] },
      matched: { volumeId: "vol-1", volumeChapterId: "ch-2" },
      currentRequirement: fullChapter,
      readiness: { canReuse: true },
      previous: { order: 1, title: "第1章", content: "前文正文" },
      preparedStyleContract: null,
      needsPageContractSync: false,
      confirmedPageContract: false,
    };
    const reuseOutcome = await evaluateExecutionContract(
      prepared,
      { chapterTaskSheetQualityMode: "full_book_autopilot" },
      { storyMacroPlanService: { getPlan: async () => null }, styleBindingService: { resolveForGeneration: async () => null } },
      {
        db: { chapter: { findFirst: async () => ({ content: "前文正文" }) } },
        reviewContinuity: async () => ({
          assessment: {
            verdict: "usable",
            safeToSync: true,
            loadRisk: "normal",
            recommendedHandling: "use_as_is",
            summary: "可承接",
            issues: [{ id: "minor", severity: "low", target: "semantic", summary: "提醒", repairHint: "" }],
            repairGuidance: [],
            confidence: 0.9,
          },
          result: { status: "repairable", canEnterExecution: true, summary: "提醒", issues: [], repairGuidance: [], confidence: 0.9 },
        }),
        generateDocument: async () => {
          assert.fail("should reuse contract instead of regenerating");
        },
      },
    );
    assert.equal(reuseOutcome.kind, "reuse");

    let capturedGenOptions = null;
    await evaluateExecutionContract(
      prepared,
      { chapterTaskSheetQualityMode: "full_book_autopilot" },
      { storyMacroPlanService: { getPlan: async () => null }, styleBindingService: { resolveForGeneration: async () => null } },
      {
        db: { chapter: { findFirst: async () => ({ content: "前文正文" }) } },
        reviewContinuity: async () => ({
          assessment: {
            verdict: "repairable",
            safeToSync: false,
            loadRisk: "normal",
            recommendedHandling: "repair_contract",
            summary: "地点冲突",
            issues: [{ id: "loc_conflict", severity: "high", target: "semantic", summary: "地点冲突", repairHint: "改为邮局" }],
            repairGuidance: ["改为邮局"],
            confidence: 0.9,
          },
          result: { status: "repairable", canEnterExecution: true, summary: "地点冲突", issues: [], repairGuidance: ["改为邮局"], confidence: 0.9 },
        }),
        generateDocument: async (params) => {
          capturedGenOptions = params.options;
          return { volumes: [{ id: "vol-1", chapters: [fullChapter] }] };
        },
      },
    );
    assert.equal(capturedGenOptions.forceRegenerate, true);
    assert.equal(capturedGenOptions.maxQualityRepairAttempts, 0);
  } finally {
    runner.runStructuredPrompt = original;
  }
});

test("review and repair context blocks deduplicate previous_chapter_tail, protectedReveals, structure_obligations, and tag cache scopes", () => {
  const pkg = {
    bookContract: buildBookContractContext({ title: "测试书" }),
    chapter: {
      id: "c2",
      order: 2,
      title: "第二章",
      expectation: "推进剧情",
      taskSheet: "完成核心推进",
      sceneCards: buildSceneCards(),
      targetWordCount: 3000,
      mustAvoid: "不得泄密",
      hook: "留下新悬念",
      revealLevel: 2,
    },
    plan: {
      title: "第二章",
      objective: "推进剧情",
      hookTarget: "留下新悬念",
      mustAdvance: ["拿到关键证据"],
      mustPreserve: ["维持对手怀疑"],
      riskNotes: [],
      reveals: [],
    },
    protectedSecrets: ["幕后人真实身份"],
    canonicalState: null,
    openAuditIssues: [],
    worldRules: ["规则甲"],
    characterRoster: [],
    characterMindStates: [],
    characterDialogueGuidances: [],
    previousChaptersSummary: [],
    recentChapterSummaries: [],
    ragFacts: [],
    continuation: { enabled: false },
    continuationConstraints: [],
    openConflicts: [],
    completedMilestones: [],
    payoffDirectives: [],
    ledgerPendingItems: [],
    ledgerUrgentItems: [],
    ledgerOverdueItems: [],
    characterHardFacts: [],
    styleConstraints: [],
    recentScenePatterns: [],
    nextAction: "write_chapter",
    payoffLedger: null,
    characterResourceContext: null,
    characterDynamics: null,
    styleContext: null,
  };
  const write = buildChapterWriteContext({
    bookContract: pkg.bookContract,
    volumeWindow: buildVolumeWindowContext({ currentVolume: { id: "v1", sortOrder: 1, title: "第一卷", mainPromise: "卷主线" } }),
    contextPackage: pkg,
  });
  write.previousChapterContent = "前文完整正文内容。尾段文字在此。";
  write.previousChapterTail = "尾段文字在此。";

  const writerBlocks = buildChapterWriterContextBlocks(write);
  assert.ok(writerBlocks.some((b) => b.id === "previous_chapter_tail"), "writer retains previous_chapter_tail");
  assert.equal(writerBlocks.find((b) => b.id === "volume_window").reuseScope, "volume");

  const review = buildChapterReviewContext(write, pkg);
  review.worldRules = ["世界规则A"];
  review.structureObligations = ["拿到关键证据", "维持对手怀疑", "卷级额外结构义务"];
  const reviewBlocks = buildChapterReviewContextBlocks(review);
  assert.equal(reviewBlocks.some((b) => b.id === "previous_chapter_tail"), false, "review omits duplicate tail when full previousChapterContent is present");
  assert.equal(reviewBlocks.find((b) => b.id === "world_rules").reuseScope, "book");
  const boundaryBlock = reviewBlocks.find((b) => b.id === "chapter_boundary").content;
  assert.equal(boundaryBlock.split("幕后人真实身份").length - 1, 1, "protectedReveals should appear once in chapter_boundary");
  const structBlock = reviewBlocks.find((b) => b.id === "structure_obligations").content;
  assert.ok(structBlock.includes("卷级额外结构义务"));
  assert.equal(structBlock.includes("拿到关键证据"), false, "structure_obligations omits items already covered by chapter_mission");

  const repair = buildChapterRepairContext({ writeContext: write, contextPackage: pkg, issues: [] });
  repair.worldRules = ["世界规则A"];
  const repairBlocks = buildChapterRepairContextBlocks(repair);
  assert.equal(repairBlocks.some((b) => b.id === "previous_chapter_tail"), false);
  assert.equal(repairBlocks.find((b) => b.id === "world_rules").reuseScope, "book");
});

test("acceptance evidence validation tolerates outer quote/ellipsis wrappers without accepting fabricated quotes", () => {
  const prev = "他把铜钥匙塞进棉袄内袋，转身往后院走去。";
  const curr = "许大茂摸了摸棉袄内袋里的铜钥匙，心里有了主意。";
  const baseOutput = {
    status: "accepted",
    score: { coherence: 85, pacing: 84, repetition: 86, engagement: 84, voice: 85, overall: 85 },
    styleReview: {
      riskScore: 10,
      summary: "表达自然",
      perspectiveCheck: { observed: "third_person", evidence: "「许大茂摸了摸棉袄内袋里的铜钥匙」" },
      observations: [],
    },
    summary: "承接自然",
    blockingIssues: [],
    repairDirectives: [],
    missingObligations: [],
    repairability: "none",
    decisionReason: "通过",
    riskTags: [],
    assetSyncRecommendation: { priority: "normal", reason: "常规同步", requiresFullPayoffReconcile: false },
    continuePolicy: "continue",
    continuityChecks: [{
      subject: "铜钥匙",
      previousFact: "在棉袄内袋",
      currentFact: "仍在棉袄内袋",
      previousEvidence: "“他把铜钥匙塞进棉袄内袋”……",
      currentEvidence: "...许大茂摸了摸棉袄内袋里的铜钥匙...",
      verdict: "consistent",
      reason: "持有位置一致",
      issueCode: null,
    }],
  };
  const input = {
    novelTitle: "四合院",
    chapterOrder: 2,
    chapterTitle: "第二章",
    content: curr,
    previousChapterContent: prev,
    styleReviewEnabled: true,
    expectedNarrativePov: "third_person",
  };
  const validated = chapterAcceptanceAssessmentPrompt.postValidate(
    chapterAcceptanceAssessmentPrompt.outputSchema.parse(baseOutput),
    input,
    {},
  );
  assert.equal(validated.status, "accepted");

  // Fabricated quote must still fail
  const fabricated = structuredClone(baseOutput);
  fabricated.continuityChecks[0].previousEvidence = "“他把银钥匙丢进井里”";
  assert.throws(
    () => chapterAcceptanceAssessmentPrompt.postValidate(chapterAcceptanceAssessmentPrompt.outputSchema.parse(fabricated), input, {}),
    /前后章事实核对未通过/,
  );

  // Repair verification quote wrapped in outer quotes succeeds, deleted quote fails
  const recheckInput = {
    ...input,
    repairReviewBaseline: {
      blockingIssues: [{ severity: "medium", category: "plot", code: "hook_weak", evidence: "旧句", fixSuggestion: "加强" }],
      missingObligations: [],
      repairDirectives: [{ mode: "patch", target: "ending", instruction: "补强结尾" }],
    },
  };
  const recheckOutput = {
    ...baseOutput,
    repairVerification: {
      contentHash: createHash("sha256").update(curr).digest("hex"),
      checks: [{ kind: "issue", key: "hook_weak", status: "resolved", currentEvidence: "「心里有了主意。」", reason: "已补强" }],
    },
  };
  assert.equal(
    chapterAcceptanceAssessmentPrompt.postValidate(chapterAcceptanceAssessmentPrompt.outputSchema.parse(recheckOutput), recheckInput, {}).status,
    "accepted",
  );
});

test("chapterArtifactDeltaOutputSchema normalizes common DeepSeek JSON drift without requiring LLM repair", () => {
  const parsed = chapterArtifactDeltaOutputSchema.parse({
    summary: "许大茂拿到电影放映单，决定先稳住院里人。",
    concreteFacts: null,
    stateDeltas: {
      characterStates: [{ characterName: "许大茂", knownFacts: null, misbeliefs: [""], summary: "准备周旋" }],
      relationStates: null,
      informationStates: [{ holderType: "protagonist", fact: "放映单已到手", status: "known" }],
      foreshadowStates: null,
    },
    characterResourceDeltas: [{
      resourceName: "电影放映单",
      updateType: "acquired",
      statusAfter: "available",
      summary: "许大茂拿到下周放映安排",
      evidence: "他把放映单折好揣进兜里。",
      knownByCharacterNames: null,
      constraints: null,
    }],
    payoffDeltas: [{
      key: "fang_ying_dan",
      title: "下周放映安排",
      summary: "成为后续博弈筹码",
      scopeType: "chapter",
      currentStatus: "hinted",
      evidence: [{ summary: "揣进兜里", quote: "" }],
    }],
    characterLocationDeltas: [{
      characterId: "char-1",
      characterName: "许大茂",
      fromLocation: "",
      locationName: "后院",
      movementType: "stay",
      timeContext: "present",
      continuityStatus: "consistent",
      evidence: ["他在后院门口站定。"],
    }],
    characterAppearances: [{
      characterId: "char-1",
      characterName: "许大茂",
      kind: "present",
      summary: "拿到放映单",
      evidence: ["他把放映单折好揣进兜里。"],
    }],
    characterMindDeltas: [{
      characterName: "许大茂",
      currentInterpretation: "先稳住局面",
      privateIntent: null,
      activePlan: null,
      beliefs: null,
      evidence: "心里打定主意先不声张。",
      confidence: 0.85,
    }],
    relationDynamics: null,
    factionUpdates: null,
    characterCandidates: null,
    characterKnowledgeStates: null,
    characterDialogueInfluenceResolutions: null,
    syncPlan: { stateSnapshot: "write", characterResources: "write", payoffLedger: "delta", characterDynamics: "skip", reason: "常规同步" },
    confidence: 0.88,
  });

  assert.equal(parsed.characterResourceDeltas[0].narrativeImpact, "许大茂拿到下周放映安排");
  assert.deepEqual(parsed.characterResourceDeltas[0].evidence, ["他把放映单折好揣进兜里。"]);
  assert.equal(parsed.payoffDeltas[0].ledgerKey, "fang_ying_dan");
  assert.equal(parsed.characterLocationDeltas[0].fromLocation, null);
  assert.equal(parsed.characterAppearances[0].evidence, "他把放映单折好揣进兜里。");
  assert.equal(parsed.stateDeltas.informationStates[0].holderType, "character");
  assert.deepEqual(parsed.characterMindDeltas[0].evidence, ["心里打定主意先不声张。"]);
  assert.deepEqual(parsed.concreteFacts, []);
});

test("normalizeAssessment keeps low-severity-only notes in continue_with_risk without forcing a patch round", () => {
  const normalized = normalizeAssessment({
    status: "accepted",
    score: { coherence: 84, pacing: 82, repetition: 85, engagement: 82, voice: 84, overall: 83 },
    summary: "整体合格，有一处轻微表达可优化",
    blockingIssues: [{
      severity: "low",
      category: "voice",
      code: "minor_wording",
      evidence: "略微重复",
      fixSuggestion: "后续可更紧凑",
    }],
    repairDirectives: [],
    missingObligations: [],
    repairability: "none",
    decisionReason: "无需阻断",
    riskTags: [],
    assetSyncRecommendation: { priority: "normal", reason: "常规", requiresFullPayoffReconcile: false },
    continuePolicy: "continue",
  }, "字".repeat(3000), 3000);

  assert.equal(normalized.status, "continue_with_risk");
  assert.equal(normalized.continuePolicy, "continue");
});

test("deriveChapterPlannerOutputFromExecutionContract derives full StoryPlan without LLM and falls back on replan or missing contract", () => {
  const { deriveChapterPlannerOutputFromExecutionContract } = require("../dist/services/planner/chapter/deriveFromContract");
  const scenePlanJson = serializeChapterScenePlan(
    normalizeChapterScenePlan(
      {
        scenes: [1, 2, 3].map((n) => ({
          key: `s${n}`,
          title: `场景${n}`,
          purpose: `许大茂推进第${n}步`,
          entryState: `入场${n}`,
          exitState: `离场${n}`,
          mustAdvance: [`推进动作${n}`],
          mustPreserve: [`保留约束${n}`],
          forbiddenExpansion: [`禁止提前展开${n}`],
          targetWordCount: 1000,
          resistance: `院里阻力${n}`,
          turn: `转折${n}`,
          emotionalShift: `情绪变化${n}`,
          readerValue: `读者收获${n}`,
        })),
        readerExperience: {
          readerQuestion: "许大茂如何反压？",
          promisedReward: "成功拿下放映排班权",
          rewardLevel: "major",
          protagonistWant: "稳住放映员岗位",
          primaryResistance: "傻柱与大爷联手施压",
          keyTurn: "亮出厂里新批文",
          emotionalShift: "从被围堵到反客为主",
          informationReveal: "厂里已有新的放映指标",
          netChange: "许大茂站稳脚跟",
          inheritedHookResponsibilities: [],
          endingHook: "二大爷暗中盯上了新指标",
        },
      },
      3000,
    ),
  );
  const prepared = {
    projection: {
      novelId: "novel-1",
      chapter: {
        id: "ch-2",
        order: 2,
        title: "第二章 放映排班",
        expectation: "拿回放映排班主动权",
        taskSheet: "许大茂借厂里批文在院里稳住局面，压制傻柱的试探。",
        sceneCards: scenePlanJson,
        targetWordCount: 3000,
        mustAvoid: "不得提前暴露三厂调令",
        hook: "二大爷深夜敲门",
      },
      defaultMetadata: { planRole: "progress", phaseLabel: "开局期" },
      characters: [{ id: "c1", name: "许大茂" }, { id: "c2", name: "傻柱" }, { id: "c3", name: "未出场角色" }],
      anchoredVolumeChapter: { purpose: "拿回排班权", payoffRefs: ["放映指标"] },
      replanContext: undefined,
    },
  };

  const derived = deriveChapterPlannerOutputFromExecutionContract(prepared);
  assert.ok(derived);
  assert.equal(derived.title, "第二章 放映排班");
  assert.equal(derived.objective, "拿回放映排班主动权");
  assert.equal(derived.planRole, "payoff");
  assert.equal(derived.hookTarget, "二大爷暗中盯上了新指标");
  assert.deepEqual(derived.participants, ["许大茂", "傻柱"]);
  assert.equal(derived.scenes.length, 3);
  assert.equal(derived.scenes[0].conflict, "院里阻力1");
  assert.ok(derived.mustAdvance.includes("推进动作1"));
  assert.ok(derived.mustPreserve.includes("不得提前暴露三厂调令"));
  assert.ok(derived.reveals.includes("厂里已有新的放映指标"));

  assert.equal(
    deriveChapterPlannerOutputFromExecutionContract({
      projection: { ...prepared.projection, replanContext: { reason: "重规划" } },
    }),
    null,
    "replan must still invoke LLM planner",
  );
  assert.equal(
    deriveChapterPlannerOutputFromExecutionContract({
      projection: { ...prepared.projection, chapter: { ...prepared.projection.chapter, sceneCards: null } },
    }),
    null,
    "missing sceneCards must fall back to LLM planner",
  );
});

test("timelineExtractorPrompt declares stable prefix cache and chapterArtifactDeltaPrompt optionally carries timelineDelta", async () => {
  const { timelineExtractorPrompt } = require("../dist/prompting/prompts/novel/timelineExtractor.prompts");
  const { chapterArtifactDeltaPrompt } = require("../dist/prompting/prompts/novel/chapterArtifactDelta.prompts");
  const { ChapterContentFinalizationService } = require("../dist/services/novel/runtime/ChapterContentFinalizationService");

  const timelinePrepared = preparePromptExecution({
    asset: timelineExtractorPrompt,
    promptInput: {
      novelTitle: "本书",
      chapterOrder: 2,
      chapterTitle: "章二",
      chapterGoal: "推进",
      timelineContextText: "上一章事件",
      chapterContent: "正文",
    },
  });
  assert.deepEqual(getPromptCacheBoundary(timelinePrepared.messages), { messageIndex: 1, contentBlockIndex: 0 });

  const artifactWithTimeline = preparePromptExecution({
    asset: chapterArtifactDeltaPrompt,
    promptInput: {
      novelTitle: "本书",
      chapterOrder: 2,
      chapterTitle: "章二",
      chapterGoal: "推进",
      characterRosterText: "许大茂",
      previousStateText: "状态",
      existingResourceText: "无",
      existingPayoffText: "无",
      activeCharacterDialogueInfluenceText: "无",
      timelineExtractionEnabled: true,
      timelineContextText: "openHook: h1",
      chapterContent: "许大茂收好放映单。",
    },
  });
  assert.ok(String(artifactWithTimeline.messages.at(-1).content).includes("【生成前时间线约束】"));
  assert.ok(String(artifactWithTimeline.messages[0].content).includes("timelineDelta"));

  const parsed = chapterArtifactDeltaOutputSchema.parse({
    summary: "摘要",
    stateDeltas: {},
    syncPlan: { reason: "同步" },
    confidence: 0.9,
    timelineDelta: {
      timeAnchor: { storyDayIndex: 2, label: "第2章" },
      addressedHookIds: ["h1"],
      resolvedHookIds: [],
      events: [{ title: "拿到放映单", summary: "拿到放映单", type: "plot", occurred: true, confidence: 0.9 }],
      hooks: [],
      stateChanges: [],
    },
  });
  assert.equal(parsed.timelineDelta.timeAnchor.storyDayIndex, 2);
  assert.deepEqual(parsed.timelineDelta.addressedHookIds, ["h1"]);

  // deferTimelineFinalization skips standalone timeline call during commitFinalizedChapterContent
  let timelineCalls = 0;
  const finalizer = new ChapterContentFinalizationService({
    qualityGateService: { runAcceptanceGate: async () => { throw new Error("unused"); } },
    artifactSyncService: { syncChapterArtifacts: async () => ({ status: "completed", contentHash: "h", completedArtifacts: [] }) },
    plannerService: { buildReplanRecommendation: () => null, shouldTriggerReplanFromAudit: () => false },
    agentRuntime: { finishChapterGenRun: async () => {} },
    timelineFinalizer: {
      finalizeCurrentContent: async () => {
        timelineCalls += 1;
        return { syncMode: "stable", contentHash: "h", extractorSucceeded: true, eventCount: 0, hookCount: 0, checkpointWritten: true };
      },
    },
    lifecycleService: { markChapterStatus: async () => {} },
  });
  const baseCommit = {
    novelId: "n1",
    chapterId: "c1",
    request: {},
    contextPackage: { chapter: { id: "c1", order: 2, title: "章二" } },
    runId: null,
    startMs: null,
    evaluation: {
      finalContent: "正文",
      needsRepair: false,
      runtimePackage: { audit: { score: { overall: 85 } }, meta: {} },
    },
  };
  await finalizer.commitFinalizedChapterContent({ ...baseCommit, deferTimelineFinalization: true });
  assert.equal(timelineCalls, 0);
  await finalizer.commitFinalizedChapterContent(baseCommit);
  assert.equal(timelineCalls, 1);
});

test("fast_draft preset and executionCostMode=fast skip redundant continuity review and low/medium automatic patches", async () => {
  const {
    DIRECTOR_ISSUE_POLICY_PRESETS,
    findDirectorIssuePolicyPreset,
    mergeDirectorIssuePolicy,
  } = require("../../shared/dist/types/directorIssue");
  const { shouldAttemptAutomaticRepair } = require("../dist/services/novel/runtime/repair/ChapterRepairEligibility");

  assert.equal(DIRECTOR_ISSUE_POLICY_PRESETS[0].id, "finish_full_book");
  assert.equal(DIRECTOR_ISSUE_POLICY_PRESETS[1].id, "quality_first");
  const fastPreset = DIRECTOR_ISSUE_POLICY_PRESETS.find((preset) => preset.id === "fast_draft");
  assert.ok(fastPreset);
  assert.equal(fastPreset.policy.executionCostMode, "fast");
  assert.equal(fastPreset.policy.chapterReviewRetryPolicy.maxRetries, 0);
  assert.equal(findDirectorIssuePolicyPreset(mergeDirectorIssuePolicy(fastPreset.policy, {})).id, "fast_draft");
  assert.equal(findDirectorIssuePolicyPreset(mergeDirectorIssuePolicy(DIRECTOR_ISSUE_POLICY_PRESETS[0].policy, {})).id, "finish_full_book");

  // Fast mode skips pre-write continuity LLM review when contract is structurally reusable
  const sceneCardsJson = buildSceneCards();
  const fullChapter = {
    id: "ch-2",
    chapterOrder: 2,
    title: "第2章",
    summary: "摘要",
    purpose: "推进",
    exclusiveEvent: "事件",
    endingState: "结束",
    nextChapterEntryState: "入口",
    conflictLevel: 60,
    revealLevel: 30,
    targetWordCount: 3000,
    mustAvoid: "不越界",
    payoffRefs: [],
    taskSheet: "已准备任务单",
    sceneCards: sceneCardsJson,
  };
  const outcome = await evaluateExecutionContract(
    {
      novelId: "n1",
      chapterId: "ch-2",
      chapter: { id: "ch-2", order: 2, title: "第2章", content: "", targetWordCount: 3000 },
      workspace: { novelId: "n1", volumes: [{ id: "vol-1", chapters: [fullChapter] }] },
      matched: { volumeId: "vol-1", volumeChapterId: "ch-2" },
      currentRequirement: fullChapter,
      readiness: { canReuse: true },
      previous: { order: 1, title: "第1章", content: "前文" },
      preparedStyleContract: null,
      needsPageContractSync: false,
      confirmedPageContract: false,
    },
    { chapterTaskSheetQualityMode: "full_book_autopilot", skipContinuityReview: true },
    { storyMacroPlanService: { getPlan: async () => null }, styleBindingService: { resolveForGeneration: async () => null } },
    {
      db: { chapter: { findFirst: async () => ({ content: "前文" }) } },
      reviewContinuity: async () => { assert.fail("fast mode must skip continuity review on reusable contract"); },
      generateDocument: async () => { assert.fail("fast mode must reuse saved contract"); },
    },
  );
  assert.equal(outcome.kind, "reuse");

  // Balanced & fast modes defer soft payoff_touch + medium-only findings when score passes; strict still patches
  const mediumPassing = {
    meta: { acceptanceStatus: "repairable", continuePolicy: "repair_once", repairDirectives: [{ mode: "patch", target: "plot", instruction: "优化节奏" }] },
    audit: { hasBlockingIssues: true, score: { overall: 82 }, openIssues: [{ severity: "medium", code: "pacing_tip" }] },
    obligationCoverage: { missing: [{ kind: "payoff_touch", summary: "可延后伏笔" }] },
    failureClassification: { code: "draft_obligation_unmet" },
  };
  assert.equal(shouldAttemptAutomaticRepair(mediumPassing, "light_repair", { executionCostMode: "strict", qualityThreshold: 75 }), true);
  assert.equal(shouldAttemptAutomaticRepair(mediumPassing, "light_repair", { executionCostMode: "balanced", qualityThreshold: 75 }), false);
  assert.equal(shouldAttemptAutomaticRepair(mediumPassing, "light_repair", { executionCostMode: "fast", qualityThreshold: 75 }), false);

  assert.equal(shouldAttemptAutomaticRepair({
    ...mediumPassing,
    obligationCoverage: { missing: [{ kind: "must_hit_now", summary: "缺少本章必达事件" }] },
  }, "light_repair", { executionCostMode: "balanced", qualityThreshold: 75 }), true);

  assert.equal(shouldAttemptAutomaticRepair({
    ...mediumPassing,
    audit: { ...mediumPassing.audit, score: { overall: 68 } },
  }, "light_repair", { executionCostMode: "fast", qualityThreshold: 75 }), true);

  assert.equal(shouldAttemptAutomaticRepair({
    ...mediumPassing,
    audit: { ...mediumPassing.audit, openIssues: [{ severity: "high", code: "continuity_conflict" }] },
  }, "light_repair", { executionCostMode: "fast", qualityThreshold: 75 }), true);

  assert.equal(shouldAttemptAutomaticRepair({
    ...mediumPassing,
    obligationCoverage: { missing: [{ kind: "must_hit_now", summary: "缺少本章必达事件" }] },
  }, "light_repair", { executionCostMode: "fast", qualityThreshold: 75 }), true);

  // Balanced mode (default finish_full_book) skips medium-only polish with no obligation gap,
  // but still patches obligation gaps, high/critical issues, or scores below threshold
  const mediumPolishOnly = {
    meta: { acceptanceStatus: "repairable", continuePolicy: "repair_once", repairability: "none", repairDirectives: [{ mode: "patch", target: "plot", instruction: "优化节奏" }] },
    audit: { hasBlockingIssues: true, score: { overall: 82 }, openIssues: [{ severity: "medium", code: "pacing_tip" }] },
    obligationCoverage: { missing: [] },
  };
  assert.equal(shouldAttemptAutomaticRepair(mediumPolishOnly, "light_repair", { executionCostMode: "balanced", qualityThreshold: 75 }), false);
  assert.equal(shouldAttemptAutomaticRepair(mediumPolishOnly, "light_repair", { executionCostMode: "strict", qualityThreshold: 75 }), true);
  assert.equal(shouldAttemptAutomaticRepair({
    ...mediumPolishOnly,
    failureClassification: { code: "draft_obligation_unmet" },
  }, "light_repair", { executionCostMode: "balanced", qualityThreshold: 75 }), true);
});

test("estimateTextTokens accounts for CJK density and review/repair mission compacts per-scene cards", () => {
  const { estimateTextTokens } = require("../dist/prompting/core/contextBudget");
  assert.equal(estimateTextTokens("a".repeat(100)), 25);
  assert.equal(estimateTextTokens("中".repeat(100)), 75);
  assert.ok(estimateTextTokens("中文混合 text 123") > Math.ceil("中文混合 text 123".length / 4));

  const pkg = {
    bookContract: buildBookContractContext({ title: "测试书" }),
    chapter: {
      id: "c2",
      order: 2,
      title: "第二章",
      expectation: "推进剧情",
      taskSheet: "完成核心推进",
      sceneCards: buildSceneCards(),
      targetWordCount: 3000,
      mustAvoid: "不得泄密",
      hook: "留下新悬念",
      revealLevel: 2,
    },
    plan: { title: "第二章", objective: "推进剧情", hookTarget: "留下新悬念", mustAdvance: ["推进1"], mustPreserve: [], riskNotes: [], reveals: [] },
    protectedSecrets: [],
    canonicalState: null,
    openAuditIssues: [],
    worldRules: [],
    characterRoster: [],
    characterMindStates: [],
    characterDialogueGuidances: [],
    previousChaptersSummary: [],
    recentChapterSummaries: [],
    ragFacts: [],
    continuation: { enabled: false },
    continuationConstraints: [],
    openConflicts: [],
    completedMilestones: [],
    payoffDirectives: [],
    ledgerPendingItems: [],
    ledgerUrgentItems: [],
    ledgerOverdueItems: [],
    characterHardFacts: [],
    styleConstraints: [],
    recentScenePatterns: [],
    nextAction: "write_chapter",
    payoffLedger: null,
    characterResourceContext: null,
    characterDynamics: null,
    styleContext: null,
  };
  const write = buildChapterWriteContext({ bookContract: pkg.bookContract, contextPackage: pkg });
  const writerMission = buildChapterWriterContextBlocks(write).find((b) => b.id === "chapter_mission").content;
  const reviewMission = buildChapterReviewContextBlocks(buildChapterReviewContext(write, pkg)).find((b) => b.id === "chapter_mission").content;
  const repairMission = buildChapterRepairContextBlocks(buildChapterRepairContext({ writeContext: write, contextPackage: pkg, issues: [] })).find((b) => b.id === "chapter_mission").content;

  assert.ok(writerMission.includes("第 1 场 · 场景1（约 1000 字）"), "writer keeps full per-scene budget cards");
  assert.equal(reviewMission.includes("第 1 场 · 场景1（约 1000 字）"), false, "review compacts verbose scene cards");
  assert.ok(reviewMission.includes("场景脉络：1. 场景1（推进核心动作1）"));
  assert.ok(reviewMission.includes("完成核心推进"));
  assert.equal(repairMission.includes("第 1 场 · 场景1（约 1000 字）"), false, "repair compacts verbose scene cards");
  assert.ok(reviewMission.length < writerMission.length);
});

test("buildChapterArtifactLedgerContext prioritizes active window payoffs and drops stale resolved entries", () => {
  const { buildChapterArtifactLedgerContext } = require("../dist/services/novel/runtime/artifactSync/context");
  const payoffs = [
    { ledgerKey: "old_closed", title: "第一章已完结旧线", currentStatus: "paid_off", summary: "已完结", targetStartChapterOrder: 1, targetEndChapterOrder: 2, lastTouchedChapterOrder: 2 },
    { ledgerKey: "recent_closed", title: "刚完结线", currentStatus: "paid_off", summary: "刚兑现", targetStartChapterOrder: 8, targetEndChapterOrder: 9, lastTouchedChapterOrder: 9 },
    { ledgerKey: "active_window", title: "当前窗口活跃伏笔", currentStatus: "pending_payoff", summary: "即将兑现", targetStartChapterOrder: 10, targetEndChapterOrder: 12, lastTouchedChapterOrder: 8 },
  ];
  const ctx = buildChapterArtifactLedgerContext({ characters: [], resources: [], payoffs, chapterOrder: 10 });
  assert.ok(ctx.existingPayoffText.includes("active_window"));
  assert.ok(ctx.existingPayoffText.includes("recent_closed"));
  assert.equal(ctx.existingPayoffText.includes("old_closed"), false, "distant paid_off payoffs should be excluded");
});

test("recordChapterExecutionContinuityAssessment shares cache with reviewChapterExecutionContinuity for zero duplicate calls", async (t) => {
  const { prisma } = require("../dist/db/prisma");
  const factory = require("../dist/llm/factory");
  const { ChapterTaskSheetQualityGateService } = require("../dist/services/novel/volume/ChapterTaskSheetQualityGateService");
  const {
    recordChapterExecutionContinuityAssessment,
    reviewChapterExecutionContinuity,
  } = require("../dist/services/novel/volume/chapterDetail/continuity/ChapterExecutionContinuityReview");

  const origResolve = factory.resolveLLMClientOptions;
  const origFind = prisma.chapterArtifactSyncCheckpoint.findUnique;
  const origUpsert = prisma.chapterArtifactSyncCheckpoint.upsert;
  const origEval = ChapterTaskSheetQualityGateService.prototype.evaluate;
  const cacheRows = new Map();
  let evalCalls = 0;

  factory.resolveLLMClientOptions = async () => ({
    provider: "deepseek",
    model: "deepseek-flash",
    baseURL: "https://offline.invalid",
    temperature: 0.1,
    requestProtocol: "chat_completions",
  });
  prisma.chapterArtifactSyncCheckpoint.upsert = async (args) => {
    cacheRows.set(JSON.stringify(args.where), args.create);
    return args.create;
  };
  prisma.chapterArtifactSyncCheckpoint.findUnique = async (args) => cacheRows.get(JSON.stringify(args.where)) ?? null;
  ChapterTaskSheetQualityGateService.prototype.evaluate = async () => {
    evalCalls += 1;
    assert.fail("should hit shared continuity cache without calling quality gate again");
  };
  t.after(() => {
    factory.resolveLLMClientOptions = origResolve;
    prisma.chapterArtifactSyncCheckpoint.findUnique = origFind;
    prisma.chapterArtifactSyncCheckpoint.upsert = origUpsert;
    ChapterTaskSheetQualityGateService.prototype.evaluate = origEval;
  });

  const candidate = {
    novelId: "n1",
    volumeId: "v1",
    chapterId: "c2",
    chapterOrder: 2,
    title: "第二章",
    summary: "摘要",
    purpose: "推进",
    exclusiveEvent: "事件",
    endingState: "结束",
    nextChapterEntryState: "入口",
    conflictLevel: 60,
    revealLevel: 30,
    targetWordCount: 3000,
    mustAvoid: "不越界",
    payoffRefs: [],
    taskSheet: "任务单",
    sceneCards: buildSceneCards(),
    previousChapterResult: { chapterOrder: 1, title: "第一章", summary: "", tail: "尾段", content: "完整前文。尾段" },
  };
  const assessment = {
    verdict: "usable",
    safeToSync: true,
    loadRisk: "normal",
    recommendedHandling: "use_as_is",
    summary: "已核对一致",
    issues: [],
    repairGuidance: [],
    confidence: 0.92,
  };
  const recorded = await recordChapterExecutionContinuityAssessment(
    candidate,
    { provider: "deepseek", model: "deepseek-flash", mode: "full_book_autopilot" },
    assessment,
  );
  assert.equal(recorded, true);

  const reviewed = await reviewChapterExecutionContinuity(
    candidate,
    { provider: "deepseek", model: "deepseek-flash", mode: "full_book_autopilot" },
  );
  assert.equal(evalCalls, 0);
  assert.equal(reviewed.assessment.recommendedHandling, "use_as_is");
  assert.equal(reviewed.result.status, "passed");
});

test("matchesSourceText tolerates internal typographic punctuation variants while rejecting fabrications", () => {
  const { matchesSourceText } = require("../dist/prompting/prompts/novel/acceptance/quoteMatch");
  const source = "他冷笑一声：“胶片装反了，满院子都等着看笑话呢！”说完便转身走了。";
  assert.equal(matchesSourceText(source, "他冷笑一声:\"胶片装反了,满院子都等着看笑话呢!\""), true);
  assert.equal(matchesSourceText(source, "「胶片装反了，满院子都等着看笑话呢！」"), true);
  assert.equal(matchesSourceText(source, "胶片没装反，大家都鼓掌了！"), false);
});

test("validateRepairReview resolves omitted-kind and duplicated-prefix obligation keys cleanly", () => {
  const { createHash } = require("node:crypto");
  const { validateRepairReview } = require("../dist/prompting/prompts/novel/acceptance/repairVerification");
  const content = "许大茂抢过胶片盘，当场重新穿片并承诺次日再补放一场。";
  const hash = createHash("sha256").update(content).digest("hex");
  const input = {
    novelTitle: "四合院",
    chapterOrder: 4,
    chapterTitle: "倒片重放",
    content,
    repairReviewBaseline: {
      blockingIssues: [{ severity: "high", category: "plot", code: "missing_fix", evidence: "旧稿未穿片", fixSuggestion: "补写重新穿片" }],
      missingObligations: [{ kind: "must_hit_now", summary: "许大茂重新穿片并承诺补放", evidence: "旧稿缺少承诺" }],
      repairDirectives: [{ mode: "patch", target: "plot", instruction: "补写穿片与承诺" }],
    },
  };
  const baseOutput = {
    status: "accepted",
    score: { coherence: 84, pacing: 84, repetition: 84, engagement: 84, voice: 84, overall: 84 },
    summary: "已补齐",
    blockingIssues: [],
    repairDirectives: [],
    missingObligations: [],
    repairability: "none",
    decisionReason: "均已补齐",
    riskTags: [],
    assetSyncRecommendation: { priority: "normal", reason: "同步", requiresFullPayoffReconcile: false },
    continuePolicy: "continue",
    repairVerification: {
      contentHash: hash,
      checks: [
        { kind: "issue", key: "issue:missing_fix", status: "resolved", currentEvidence: "许大茂抢过胶片盘，当场重新穿片", reason: "已补写" },
        { kind: "obligation", key: "许大茂重新穿片并承诺补放", status: "resolved", currentEvidence: "承诺次日再补放一场", reason: "已兑现" },
      ],
    },
  };
  assert.equal(validateRepairReview(baseOutput, input).status, "accepted");
  assert.throws(() => validateRepairReview({
    ...baseOutput,
    repairVerification: {
      ...baseOutput.repairVerification,
      checks: [
        baseOutput.repairVerification.checks[0],
        { kind: "obligation", key: "完全不存在的义务", status: "resolved", currentEvidence: "承诺次日再补放一场", reason: "瞎编" },
      ],
    },
  }, input), /复验/);
});

test("chapterArtifactDeltaOutputSchema normalizes caps, aliases, payoff syncPlan, and isolates malformed timelineDelta", () => {
  const resources = Array.from({ length: 3 }, (_, idx) => ({
    resourceName: `道具${idx + 1}`,
    resourceType: "item",
    updateType: "gained",
    statusAfter: "owned",
    narrativeFunction: "tool",
    summary: `获得道具${idx + 1}`,
    narrativeImpact: `用于后续场景${idx + 1}`,
    expectedUseStartChapterOrder: "5",
    expectedUseEndChapterOrder: "7",
    readerKnows: null,
    holderKnows: false,
    riskLevel: "none",
    quote: `拿到道具${idx + 1}`,
  }));
  const parsed = chapterArtifactDeltaOutputSchema.parse({
    summary: "本章推进了核心冲突并同步记录时间线。",
    concreteFacts: ["双方约定明晚补放", { text: "胶片已换新", category: "done" }],
    stateDeltas: {},
    characterResourceDeltas: resources,
    payoffDeltas: [{
      ledgerKey: "film_debt",
      title: "补放承诺",
      summary: "许大茂欠下院里一场电影",
      scopeType: "chapter",
      currentStatus: "active",
      targetStartChapterOrder: "5",
      evidence: [{ summary: "承诺明晚补放", chapterOrder: "4" }],
      riskSignals: [{ code: "r1", severity: "warning", summary: "需尽快兑现" }],
    }],
    characterAppearances: [{
      characterName: "许大茂",
      kind: "appeared",
      summary: "x".repeat(200),
      evidence: "y".repeat(400),
    }],
    characterKnowledgeStates: [{
      characterName: "许大茂",
      knownFacts: ["f1", "f2", "f3", "f4", "f5", "f6"],
      hiddenFacts: null,
    }],
    timelineDelta: {
      timeAnchor: "次日傍晚",
      events: [{ title: "重新穿片", summary: "完成穿片", type: "剧情" }],
      stateChanges: [{ targetType: "角色", targetId: "许大茂", field: "口碑", after: "暂时稳住" }],
    },
    syncPlan: {
      stateSnapshot: "write",
      characterResources: "write",
      payoffLedger: "skip",
      characterDynamics: "skip",
      reason: "同步",
    },
    confidence: 0.85,
  });
  assert.equal(parsed.characterResourceDeltas.length, 3);
  assert.equal(parsed.characterResourceDeltas[0].expectedUseStartChapterOrder, 5);
  assert.equal(parsed.characterResourceDeltas[0].readerKnows, true);
  assert.equal(parsed.characterResourceDeltas[0].holderKnows, false);
  assert.equal(parsed.characterResourceDeltas[0].evidence[0], "拿到道具1");
  assert.equal(parsed.syncPlan.payoffLedger, "delta");
  assert.equal(parsed.characterAppearances[0].kind, "present");
  assert.equal(parsed.characterAppearances[0].summary.length, 160);
  assert.equal(parsed.characterAppearances[0].evidence.length, 350);
  assert.equal(parsed.characterKnowledgeStates[0].knownFacts.length, 5);
  assert.equal(parsed.timelineDelta.timeAnchor.label, "次日傍晚");
  assert.equal(parsed.timelineDelta.events[0].occurred, true);
  assert.equal(parsed.timelineDelta.stateChanges[0].certainty, "confirmed");

  // Malformed timelineDelta must be isolated without failing the whole chapter artifact delta
  const isolated = chapterArtifactDeltaOutputSchema.parse({
    summary: "正文资产完整但时间线字段结构异常。",
    stateDeltas: {},
    timelineDelta: { events: [{ invalid: true, stateChanges: [{ targetType: "invalid_type", targetId: "x", field: "y", after: "z" }] }] },
    syncPlan: { reason: "同步" },
    confidence: 0.8,
  });
  assert.equal(isolated.timelineDelta, undefined);
  assert.equal(isolated.summary, "正文资产完整但时间线字段结构异常。");
});

test("characterLocationDeltas normalizes moveType alias and missing timeContext without triggering repair retries", () => {
  const { chapterArtifactDeltaPrompt } = require("../dist/prompting/prompts/novel/chapterArtifactDelta.prompts");
  assert.ok(Array.isArray(chapterArtifactDeltaPrompt.structuredOutputHint.example.characterLocationDeltas));
  assert.equal(chapterArtifactDeltaPrompt.structuredOutputHint.example.characterLocationDeltas.length, 1);
  assert.equal(chapterArtifactDeltaPrompt.structuredOutputHint.example.characterLocationDeltas[0].movementType, "move");
  assert.equal(chapterArtifactDeltaPrompt.structuredOutputHint.example.characterLocationDeltas[0].timeContext, "present");

  const parsed = chapterArtifactDeltaOutputSchema.parse({
    summary: "许大茂留在中院争辩。",
    stateDeltas: {},
    characterLocationDeltas: [{
      characterId: "char-1",
      characterName: "许大茂",
      fromLocation: "中院",
      locationName: "中院",
      moveType: "stay",
      evidence: "许大茂站在中院石阶上不肯走。",
    }],
    syncPlan: { reason: "同步位置" },
    confidence: 0.9,
  });
  assert.equal(parsed.characterLocationDeltas[0].movementType, "stay");
  assert.equal(parsed.characterLocationDeltas[0].timeContext, "present");
  assert.equal(parsed.characterLocationDeltas[0].continuityStatus, "consistent");
});

test("prose_dash_or_ellipsis and prose_negative_flip stay non-blocking and prose_* issues never trigger story replan", () => {
  const { detectProseQuality } = require("../dist/services/novel/runtime/proseQuality/ProseQualityDetector");
  const { buildReplanDecision } = require("../dist/services/planner/replanDecision");

  const proseReport = detectProseQuality([
    "他冷笑一声——胶片装反了，满院子都等着看笑话呢……",
    "他不是害怕，而是担心明天没法向科长交代。",
  ].join("\n"));
  const dashFinding = proseReport.findings.find((item) => item.code === "prose_dash_or_ellipsis");
  const flipFinding = proseReport.findings.find((item) => item.code === "prose_negative_flip");
  assert.equal(dashFinding?.severity, "low");
  assert.equal(flipFinding?.severity, "medium");
  assert.equal(proseReport.hasBlockingFindings, false);

  const normalized = normalizeAssessment({
    status: "accepted",
    score: { coherence: 85, pacing: 84, repetition: 85, engagement: 84, voice: 83, overall: 84 },
    summary: "剧情完整且连贯。",
    blockingIssues: [{
      severity: dashFinding.severity,
      category: "voice",
      code: dashFinding.code,
      evidence: dashFinding.excerpt,
      fixSuggestion: dashFinding.fixSuggestion,
    }],
    repairDirectives: [],
    missingObligations: [],
    repairability: "none",
    decisionReason: "主线推进达标。",
    riskTags: [],
    assetSyncRecommendation: { priority: "normal", reason: "正常同步", requiresFullPayoffReconcile: false },
    continuePolicy: "continue",
  }, "他冷笑一声——胶片装反了，满院子都等着看笑话呢……", null);
  assert.equal(normalized.status, "continue_with_risk");
  assert.equal(normalized.continuePolicy, "continue");

  const proseOnlyReplan = buildReplanDecision({
    targetChapterOrder: 6,
    availableChapterOrders: [5, 6, 7, 8, 9],
    auditReports: [{
      id: "r1",
      novelId: "n1",
      chapterId: "c6",
      auditType: "mode_fit",
      overallScore: 83,
      summary: "表达问题",
      legacyScoreJson: null,
      issues: [{
        id: "i1",
        reportId: "r1",
        auditType: "mode_fit",
        severity: "high",
        code: "prose_dash_or_ellipsis",
        description: "破折号",
        evidence: "——",
        fixSuggestion: "减少破折号",
        status: "open",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }],
  });
  assert.equal(proseOnlyReplan.recommended, false);

  const plotBlockingReplan = buildReplanDecision({
    targetChapterOrder: 3,
    availableChapterOrders: [2, 3, 4, 5, 6],
    auditReports: [{
      id: "r2",
      novelId: "n1",
      chapterId: "c3",
      auditType: "continuity",
      overallScore: 81,
      summary: "泄密问题",
      legacyScoreJson: null,
      issues: [{
        id: "i2",
        reportId: "r2",
        auditType: "continuity",
        severity: "high",
        code: "protected_reveal_leak",
        description: "提前泄密",
        evidence: "原句",
        fixSuggestion: "收回提前揭露",
        status: "open",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }],
  });
  assert.equal(plotBlockingReplan.recommended, true);
});




