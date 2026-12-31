const test = require("node:test");
const assert = require("node:assert/strict");

const {
  DEFAULT_PROMPT_CONSTRAINT_MODE,
  normalizePromptConstraintMode,
} = require("@ai-novel/shared/types/novel");
const { buildChapterWriterContextBlocks } = require("../dist/prompting/prompts/novel/context/chapterContextBlocks");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts");
const { chapterAcceptanceAssessmentPrompt } = require("../dist/prompting/prompts/novel/chapterAcceptance.prompts");
const { chapterPatchRepairPrompt } = require("../dist/prompting/prompts/novel/chapterPatchRepair.prompts");

function buildSampleWriteContext(promptConstraintMode) {
  return {
    promptConstraintMode,
    bookContract: {
      title: "梅雨信箱",
      genre: "现实悬疑",
      targetAudience: "成年读者",
      sellingPoint: "老街旧信与克制推理",
      first30ChapterPromise: "逐步揭开旧案真相",
      narrativePov: "third_person",
      pacePreference: "slow",
      emotionIntensity: "low",
      toneGuardrails: ["现实克制"],
      hardConstraints: ["严禁出现任何超自然力量"],
      readingPromise: "安静而有后劲的现实悬疑",
      protagonistFantasy: null,
      coreSellingPoint: "旧信串联的人情与秘密",
      chapter3Payoff: null,
      chapter10Payoff: null,
      chapter30Payoff: null,
      escalationLadder: null,
      relationshipMainline: null,
      activeMilestonePayoffs: [],
      completionMode: "serial_book",
      promiseScope: "first_30_chapters",
      targetChapterCount: 60,
      endingRequiredBy: null,
    },
    productionFoundationPrompt: "现实生活悬疑，克制叙事。",
    macroConstraints: null,
    volumeWindow: {
      title: "第一卷 旧邮筒",
      missionSummary: "围绕老街信箱展开调查",
      coreReward: "揭开第一封旧信的来历",
      readerRewardLadder: "每三章给一次小反转",
      pendingPayoffs: ["旧信落款之谜"],
      keyMilestoneGuards: [
        { targetChapterRange: "第10-12章", event: "真正寄信人现身", status: "pending", note: "切勿提前揭晓" },
      ],
    },
    narrativeProgressHint: null,
    chapterMission: {
      chapterOrder: 4,
      title: "雨停后的信封",
      objective: "主角去修表铺核对邮戳时间，发现日期与母亲记忆冲突。",
      summary: "雨后走访老街修表铺，顺着旧邮戳查到新的时间差。",
      expectation: "带出时间线疑点",
      planRole: "progress",
      targetWordCount: 3000,
      mustAdvance: ["核对旧信邮戳时间"],
      mustPreserve: ["第2章钥匙仍遗失在河中"],
      riskNotes: ["避免强行制造打斗"],
      taskSheet: "详细任务单条目：先冲突再转折再留钩子。",
      hookTarget: "Leave a fresh tension point at the ending.",
    },
    nextAction: "write_chapter",
    chapterStateGoal: null,
    protectedSecrets: ["寄信人其实是失踪多年的舅舅"],
    payoffDirectives: [],
    obligationContract: {
      mustHitNow: ["核对旧信邮戳时间"],
      mustPreserve: ["第2章钥匙仍遗失在河中"],
      requiredPayoffTouches: [],
      requiredCharacterAppearances: ["林舟"],
      requiredGoalChanges: [],
      canDefer: [],
      forbiddenCrossings: ["严禁提前揭露寄信人真实身份"],
    },
    chapterBoundary: {
      exclusiveEvent: "修表铺核对邮戳",
      entryState: "雨刚停",
      endingState: "发现时间差",
      nextChapterEntryState: "回家核对旧照片",
      allowedRevealLevel: 1,
      doNotCross: ["不得出现超自然力量"],
      protectedReveals: ["寄信人其实是失踪多年的舅舅"],
    },
    lengthBudget: null,
    scenePlan: {
      scenes: [
        {
          key: "s1",
          title: "走进修表铺",
          purpose: "借修表引出邮戳日期",
          entryState: "手拿旧信封",
          exitState: "得知1998年邮局已迁址",
          targetWordCount: 1500,
          resistance: "老板防备心强拒绝配合",
          turn: "提到老街拆迁才松口",
          emotionalShift: "从试探到震惊",
          readerValue: "获得新线索爽点",
          mustAdvance: ["核对日期"],
          mustPreserve: ["保持克制"],
          forbiddenExpansion: ["不要写警察介入"],
        },
      ],
    },
    readerExperience: {
      readerQuestion: "这封旧信究竟是谁寄的？",
      promisedReward: "获得关键时间线反转爽点",
      rewardLevel: "medium",
      protagonistWant: "尽快查明寄信人",
      primaryResistance: "修表匠刻意隐瞒",
      keyTurn: "邮戳日期暴露伪造痕迹",
      emotionalShift: "平静转向惊愕",
      informationReveal: "邮局1998年已迁址",
      netChange: "主角怀疑方向彻底反转",
      inheritedHookResponsibilities: [],
      endingHook: "深夜门外突然响起急促敲门声",
    },
    participants: [
      { id: "c1", name: "林舟", role: "主角", personality: "克制敏锐", background: "图书管理员", currentState: "调查中", currentGoal: "查明旧信" },
    ],
    characterHardFacts: [
      {
        id: "c1",
        name: "林舟",
        role: "主角",
        currentLocation: "老街修表铺",
        prohibitions: ["不得凭空掏出第2章已丢进河里的钥匙"],
        pendingReviewFields: [],
      },
    ],
    characterBehaviorGuides: [],
    activeRelationStages: [],
    pendingCandidateGuards: [],
    localStateSummary: "刚下完梅雨，林舟带着旧信封来到老街。",
    openConflictSummaries: [],
    ledgerPendingItems: [],
    ledgerUrgentItems: [],
    ledgerOverdueItems: [],
    ledgerSummary: null,
    timelineContext: null,
    characterResourceContext: null,
    recentChapterSummaries: ["第3章：林舟在抽屉底层找到一封1998年的旧信。"],
    previousChapterContent: "第3章正文：她把旧信封夹进书页，窗外雨声渐渐停了。",
    previousChapterTail: "她把旧信封夹进书页，窗外雨声渐渐停了。",
    openingAntiRepeatHint: "近期章节开头与表达惯性（硬避重：严禁连续多章以同一主角姓名作为首句主语起手）",
    styleContract: null,
    styleConstraints: [],
    authorPreferences: ["用具体日常动作传递克制情绪"],
    distantProseEvidence: ["第2章原文：钥匙顺着湿滑的青苔滚进了护城河。"],
    characterEpistemicBoundaries: ["林舟目前仅知旧信落款为1998年秋，不知寄信人身份。"],
    continuationConstraints: [],
    adaptationCarryoverGuidance: null,
    ragFacts: [],
    completedMilestones: ["第2章已丢失大门铜钥匙"],
    recentScenePatterns: ["凌晨四点+老旅馆+蹲守"],
  };
}

test("normalizePromptConstraintMode defaults safely to strict and accepts free", () => {
  assert.equal(DEFAULT_PROMPT_CONSTRAINT_MODE, "strict");
  assert.equal(normalizePromptConstraintMode(undefined), "strict");
  assert.equal(normalizePromptConstraintMode("unknown"), "strict");
  assert.equal(normalizePromptConstraintMode("strict"), "strict");
  assert.equal(normalizePromptConstraintMode("free"), "free");
});

test("buildChapterWriterContextBlocks trims commercial tropes in free mode while preserving hard facts", () => {
  const strictBlocks = buildChapterWriterContextBlocks(buildSampleWriteContext("strict"));
  const freeBlocks = buildChapterWriterContextBlocks(buildSampleWriteContext("free"));

  // Strict mode keeps commercial reader_experience, scene resistance/turn, reward ladder, and opening rotation hint.
  const strictReaderExp = strictBlocks.find((b) => b.group === "reader_experience");
  assert.ok(strictReaderExp && strictReaderExp.content.includes("本章可见回报"));
  const strictMission = strictBlocks.find((b) => b.group === "chapter_mission");
  assert.ok(strictMission.content.includes("阻力：老板防备心强拒绝配合"));
  assert.ok(strictMission.content.includes("原始任务单"));
  const strictVolume = strictBlocks.find((b) => b.group === "volume_window");
  assert.ok(strictVolume.content.includes("Book reader reward ladder"));
  const strictOpening = strictBlocks.find((b) => b.group === "opening_constraints");
  assert.ok(strictOpening.content.includes("Opening anti-repeat hint"));

  // Free mode drops commercial reader_experience, scene resistance/turn, reward ladder, and opening rotation hint.
  assert.equal(freeBlocks.find((b) => b.group === "reader_experience"), undefined);
  const freeMission = freeBlocks.find((b) => b.group === "chapter_mission");
  assert.ok(freeMission.content.includes("核心意图：主角去修表铺核对邮戳时间"));
  assert.doesNotMatch(freeMission.content, /阻力：|原始任务单|章末钩子/);
  const freeVolume = freeBlocks.find((b) => b.group === "volume_window");
  assert.doesNotMatch(freeVolume.content, /reward ladder|reader reward/i);
  assert.ok(freeVolume.content.includes("Volume key milestone guards"));
  const freeOpening = freeBlocks.find((b) => b.group === "opening_constraints");
  assert.ok(freeOpening);
  assert.doesNotMatch(freeOpening.content, /Opening anti-repeat hint/);
  assert.ok(freeOpening.content.includes("凌晨四点+老旅馆+蹲守"));

  // Free mode preserves ALL hard-fact & real-prose blocks and emits tiered_constraint_ledger.
  for (const requiredGroup of [
    "tiered_constraint_ledger",
    "character_hard_facts",
    "character_epistemic_boundaries",
    "distant_prose_evidence",
    "completed_milestones",
    "obligation_contract",
    "recent_chapters",
    "author_preferences",
  ]) {
    assert.ok(freeBlocks.some((b) => b.group === requiredGroup), `expected ${requiredGroup} in free mode`);
  }
});

test("chapterWriterPrompt renders concise free mode without commercial boilerplate while keeping hard floors", () => {
  const strictBlocks = buildChapterWriterContextBlocks(buildSampleWriteContext("strict"));
  const freeBlocks = buildChapterWriterContextBlocks(buildSampleWriteContext("free"));

  const strictMessages = chapterWriterPrompt.render(
    { novelTitle: "梅雨信箱", chapterOrder: 4, chapterTitle: "雨停后的信封", mode: "draft", promptConstraintMode: "strict", targetWordCount: 3000 },
    { blocks: strictBlocks, selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  );
  const freeMessages = chapterWriterPrompt.render(
    { novelTitle: "梅雨信箱", chapterOrder: 4, chapterTitle: "雨停后的信封", mode: "draft", promptConstraintMode: "free", targetWordCount: 3000 },
    { blocks: freeBlocks, selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  );

  const strictSys = String(strictMessages[0].content);
  const freeSys = String(freeMessages[0].content);

  assert.match(strictSys, /reader_experience 是本章读者体验硬合同/);
  assert.match(strictSys, /【反模式替换】/);
  assert.match(strictSys, /避免使用破折号/);

  assert.match(freeSys, /自由创作模式/);
  assert.match(freeSys, /必须守住的硬底线/);
  assert.match(freeSys, /character_epistemic_boundaries/);
  assert.match(freeSys, /completedMilestones/);
  assert.match(freeSys, /不要为了迎合商业套路强塞对抗、爽点、反转或模板悬念/);
  assert.doesNotMatch(freeSys, /【反模式替换】|【输出前自查】|避免使用破折号|reader_experience 是本章读者体验硬合同/);
  assert.ok(freeSys.length < strictSys.length, "free mode system prompt should be noticeably leaner than strict mode");
});

test("acceptance and patch repair prompts relax commercial & punctuation constraints in free mode", () => {
  const freeBlocks = buildChapterWriterContextBlocks(buildSampleWriteContext("free"), { mode: "review" });

  const strictAccept = chapterAcceptanceAssessmentPrompt.render(
    { novelTitle: "梅雨信箱", chapterOrder: 4, chapterTitle: "雨停后的信封", content: "测试正文。", promptConstraintMode: "strict" },
    { blocks: freeBlocks, selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  );
  const freeAccept = chapterAcceptanceAssessmentPrompt.render(
    { novelTitle: "梅雨信箱", chapterOrder: 4, chapterTitle: "雨停后的信封", content: "测试正文。", promptConstraintMode: "free" },
    { blocks: freeBlocks, selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  );

  assert.match(String(strictAccept[0].content), /必须检查破折号、省略号/);
  assert.match(String(freeAccept[0].content), /自由创作模式验收准则/);
  assert.match(String(freeAccept[0].content), /常规标点（破折号、省略号等）与自然句式不作为自由模式的阻断缺陷/);
  assert.doesNotMatch(String(freeAccept[0].content), /必须检查破折号、省略号/);

  const strictPatch = chapterPatchRepairPrompt.render(
    { novelTitle: "梅雨信箱", chapterTitle: "雨停后的信封", chapterContent: "测试正文。", issuesJson: "[]", promptConstraintMode: "strict" },
    { blocks: freeBlocks, selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  );
  const freePatch = chapterPatchRepairPrompt.render(
    { novelTitle: "梅雨信箱", chapterTitle: "雨停后的信封", chapterContent: "测试正文。", issuesJson: "[]", promptConstraintMode: "free" },
    { blocks: freeBlocks, selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  );

  assert.match(String(strictPatch[0].content), /避免使用破折号/);
  assert.match(String(freePatch[0].content), /自由创作模式修文准则/);
  assert.match(String(freePatch[0].content), /跨章时间回退或重演前章已结束场景/);
  assert.doesNotMatch(String(freePatch[0].content), /避免使用破折号/);
});

test("writer, acceptance, and planning prompts enforce one-way timeline, concrete stakes, and anti-filler discipline", () => {
  const freeBlocks = buildChapterWriterContextBlocks(buildSampleWriteContext("free"));
  const strictBlocks = buildChapterWriterContextBlocks(buildSampleWriteContext("strict"));

  const freeTail = freeBlocks.find((b) => b.group === "previous_chapter_tail");
  assert.ok(freeTail && freeTail.content.includes("不可逆的时间与状态起点"));
  const freeMission = freeBlocks.find((b) => b.group === "chapter_mission");
  assert.ok(freeMission && freeMission.content.includes("直接跳过重叠段往后推进"));

  const freeWriter = String(chapterWriterPrompt.render(
    { novelTitle: "梅雨信箱", chapterOrder: 4, chapterTitle: "雨停后的信封", mode: "draft", promptConstraintMode: "free", targetWordCount: 3000 },
    { blocks: freeBlocks, selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  )[0].content);
  assert.match(freeWriter, /已发生事实与时空自洽优先/);
  assert.match(freeWriter, /严禁倒回旧场景/);
  assert.match(freeWriter, /禁止跨章只用“那件事\/那张表\/后来出了事”/);
  assert.match(freeWriter, /严禁靠旁观者猜测注水/);
  assert.match(freeWriter, /嘴唇动了动/);
  assert.match(freeWriter, /点睛 1-2 次即可/);
  assert.match(freeWriter, /事件的核心当事角色应有独立判断、发声或选择/);

  const strictWriter = String(chapterWriterPrompt.render(
    { novelTitle: "梅雨信箱", chapterOrder: 4, chapterTitle: "雨停后的信封", mode: "draft", promptConstraintMode: "strict", targetWordCount: 3000 },
    { blocks: strictBlocks, selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  )[0].content);
  assert.match(strictWriter, /单向时间线与时空自洽铁律/);
  assert.match(strictWriter, /绝不靠闲聊注水凑字数/);

  const acceptMsgs = chapterAcceptanceAssessmentPrompt.render(
    {
      novelTitle: "梅雨信箱",
      chapterOrder: 4,
      chapterTitle: "雨停后的信封",
      content: "测试正文。",
      previousChapterContent: "上一章正文。",
      promptConstraintMode: "free",
    },
    { blocks: freeBlocks, selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  );
  const acceptAllText = acceptMsgs.map((m) => String(m.content)).join("\n");
  assert.match(acceptAllText, /时间线推进与场景不回退/);
  assert.match(acceptAllText, /严禁漏写 blockingIssues 或把跨章冲突误归为 plot/);
  assert.match(acceptAllText, /同章内部是否存在回忆时间线互相打架|单章内部是否存在回忆时间线互相打架/);

  const { createVolumeChapterListPrompt } = require("../dist/prompting/prompts/novel/volume/chapterList.prompts");
  const { volumeChapterExecutionContractPrompt } = require("../dist/prompting/prompts/novel/volume/chapterDetail.prompts");
  const listSys = String(createVolumeChapterListPrompt({ targetChapterCount: 3 }).render(
    { novel: { characters: [] } },
    { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  )[0].content);
  assert.match(listSys, /禁止用“那件事”“某张表”/);
  assert.match(listSys, /时代背景、职业身份与制度常识/);
  const detailSys = String(volumeChapterExecutionContractPrompt.render(
    { detailMode: "execution_contract" },
    { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [] },
  )[0].content);
  assert.match(detailSys, /禁止用“那件要命事\/某张表”/);
  assert.match(detailSys, /endingState 须与上一章实质不同/);
  assert.match(detailSys, /不得把现场核心当事角色禁言成沉默背景板/);
});

test("validateContinuityReview aligns category/case mismatches without weakening quote or empty-issue guards", () => {
  const { validateContinuityReview, ChapterContinuityReviewValidationError } = require("../dist/prompting/prompts/novel/acceptance/continuityReview");
  const baseInput = {
    novelTitle: "四合院",
    chapterOrder: 3,
    chapterTitle: "当众立话",
    previousChapterContent: "何雨柱把棉鞋脱了，盘腿坐到炕上，下午还得去趟食堂。",
    content: "何雨柱往娄晓娥那边侧了半步，肩膀把她挡了个严实。",
    styleReviewEnabled: false,
  };
  const baseOutput = {
    status: "repairable",
    score: { coherence: 60, pacing: 70, repetition: 50, engagement: 68, voice: 80, overall: 65 },
    summary: "第三章时间线回退至院内对峙。",
    blockingIssues: [{
      severity: "high",
      category: "plot",
      code: "TIMELINE_REWIND",
      evidence: "何雨柱往娄晓娥那边侧了半步，肩膀把她挡了个严实。",
      fixSuggestion: "删去回退段，直接从回屋上炕后的下午行动推进。",
    }],
    repairDirectives: [{ mode: "rewrite", target: "continuity", instruction: "从上一章结尾往后写", issueCode: "TIMELINE_REWIND" }],
    missingObligations: [],
    repairability: "rewrite_needed",
    decisionReason: "跨章时间回退。",
    riskTags: [],
    assetSyncRecommendation: { priority: "normal", reason: "无", requiresFullPayoffReconcile: false },
    continuePolicy: "repair_once",
    continuityChecks: [{
      subject: "时间线推进",
      previousFact: "上一章结尾已回屋脱鞋上炕",
      currentFact: "本章重新退回院里挡在身前对峙",
      previousEvidence: "何雨柱把棉鞋脱了，盘腿坐到炕上",
      currentEvidence: "何雨柱往娄晓娥那边侧了半步",
      verdict: "conflict",
      reason: "时间线倒回至已结束的院内场景",
      issueCode: "timeline_rewind",
    }],
    styleReview: null,
  };

  // Case 1: Model tagged cross-chapter rewind as "plot" with lowercase issueCode -> normalized to "continuity" + matched code.
  const aligned = validateContinuityReview(baseOutput, baseInput);
  assert.equal(aligned.blockingIssues[0].category, "continuity");
  assert.equal(aligned.continuityChecks[0].issueCode, "TIMELINE_REWIND");

  // Case 2: Unambiguous 1:1 binding when issueCode is null and there is exactly one continuity blockingIssue.
  const nullCodeOutput = {
    ...baseOutput,
    blockingIssues: [{ ...baseOutput.blockingIssues[0], category: "continuity", code: "timeline_rewind" }],
    continuityChecks: [{ ...baseOutput.continuityChecks[0], issueCode: null }],
  };
  const bound = validateContinuityReview(nullCodeOutput, baseInput);
  assert.equal(bound.continuityChecks[0].issueCode, "timeline_rewind");

  // Case 3: Missing blockingIssues still throws conflict_reference_invalid with explicit retry guidance.
  assert.throws(
    () => validateContinuityReview({ ...baseOutput, blockingIssues: [] }, baseInput),
    (err) => err instanceof ChapterContinuityReviewValidationError
      && err.code === "conflict_reference_invalid"
      && err.message.includes("category 为 continuity"),
  );

  // Case 4: Fabricated evidence quote still throws previous_quote_invalid.
  assert.throws(
    () => validateContinuityReview({
      ...baseOutput,
      continuityChecks: [{ ...baseOutput.continuityChecks[0], previousEvidence: "这是捏造的上一章原句" }],
    }, baseInput),
    (err) => err instanceof ChapterContinuityReviewValidationError && err.code === "previous_quote_invalid",
  );
});

test("normalizeAssessment relaxes short-chapter enforcement in free mode while guarding genuine truncation", () => {
  const { normalizeAssessment } = require("../dist/services/novel/runtime/ChapterAcceptanceAssessmentService");
  const cleanAccepted = {
    status: "accepted",
    score: { coherence: 85, pacing: 84, repetition: 86, engagement: 82, voice: 88, overall: 85 },
    summary: "自然收束。",
    blockingIssues: [],
    repairDirectives: [],
    missingObligations: [],
    repairability: "none",
    decisionReason: "可继续。",
    riskTags: [],
    assetSyncRecommendation: { priority: "normal", reason: "常规同步", requiresFullPayoffReconcile: false },
    continuePolicy: "continue",
    styleReview: null,
  };

  // 2000 chars for target 3000 (~66.7%): strict flags severely_short -> repairable; free keeps accepted.
  const naturalShortDraft = "文".repeat(2000);
  const strictResult = normalizeAssessment(cleanAccepted, naturalShortDraft, 3000, "strict");
  assert.equal(strictResult.status, "repairable");
  assert.ok(strictResult.blockingIssues.some((i) => i.code === "length_under_soft_min"));

  const freeResult = normalizeAssessment(cleanAccepted, naturalShortDraft, 3000, "free");
  assert.equal(freeResult.status, "accepted");
  assert.equal(freeResult.blockingIssues.length, 0);
  assert.equal(freeResult.repairDirectives.length, 0);

  // 1200 chars for target 3000 (40% < 55%): even free mode flags genuinely truncated stub.
  const truncatedStub = "文".repeat(1200);
  const freeTruncated = normalizeAssessment(cleanAccepted, truncatedStub, 3000, "free");
  assert.equal(freeTruncated.status, "repairable");
  assert.ok(freeTruncated.blockingIssues.some((i) => i.code === "length_under_soft_min"));
});
