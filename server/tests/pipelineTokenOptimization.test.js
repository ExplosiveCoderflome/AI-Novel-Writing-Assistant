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
