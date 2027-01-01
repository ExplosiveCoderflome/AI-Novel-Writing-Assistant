const test = require("node:test");
const assert = require("node:assert/strict");
const { buildAdaptationCarryover } = require("./fixtures/adaptationCarryover.cjs");
const { loadGenerationContext } = require("../dist/services/novel/volume/generation/context.js");

const {
  buildChapterDetailDraft,
  buildChapterNeighborContext,
  buildCommonNovelContext,
  buildRecentChapterExecutionContext,
} = require("../dist/prompting/prompts/novel/volume/shared.js");
const {
  buildVolumeChapterDetailContextBlocks,
  buildVolumeChapterListContextBlocks,
  buildVolumeBeatSheetContextBlocks,
} = require("../dist/prompting/prompts/novel/volume/contextBlocks.js");
const {
  volumeChapterBoundaryPrompt,
  volumeChapterTaskSheetPrompt,
} = require("../dist/prompting/prompts/novel/volume/chapterDetail.prompts.js");

function createScenePlan(sceneTitles) {
  return JSON.stringify({
    targetWordCount: 3000,
    lengthBudget: {
      targetWordCount: 3000,
      softMinWordCount: 2550,
      softMaxWordCount: 3450,
      hardMaxWordCount: 3750,
    },
    scenes: sceneTitles.map((title, index) => ({
      key: `scene_${index + 1}`,
      title,
      purpose: `${title} 的推进职责`,
      mustAdvance: [`${title} 的关键推进`],
      mustPreserve: ["卷内压力持续存在"],
      entryState: `${title} 前的局面`,
      exitState: `${title} 后的局面`,
      forbiddenExpansion: [`不要把 ${title} 写成重复套路`],
      targetWordCount: 1000,
    })),
  });
}

function createTargetVolume() {
  const now = new Date().toISOString();
  return {
    id: "volume-1",
    novelId: "novel-1",
    sortOrder: 1,
    title: "第一卷",
    summary: "测试卷摘要",
    openingHook: "主角被迫入局",
    mainPromise: "前期建立高压并完成第一次实质破局",
    primaryPressureSource: "高层压迫",
    coreSellingPoint: "持续压迫与反压回路",
    escalationMode: "从生存压迫切到主动试探",
    protagonistChange: "从被动求生到开始试探规则",
    midVolumeRisk: "压力正在升级",
    climax: "第一次大反压",
    payoffType: "阶段性收益",
    nextVolumeHook: "更大的规则浮出水面",
    resetPoint: null,
    openPayoffs: [],
    status: "active",
    sourceVersionId: null,
    createdAt: now,
    updatedAt: now,
    chapters: [
      {
        id: "chapter-1",
        volumeId: "volume-1",
        chapterOrder: 1,
        title: "寒夜街头",
        summary: "主角在寒夜与饥饿中确认自己没有退路。",
        purpose: null,
        exclusiveEvent: "确认无处可退，只能继续潜伏求生。",
        endingState: "主角确认自己暂时只能继续忍耐和潜伏。",
        nextChapterEntryState: "主角带着更强的警惕进入第二天劳作环境。",
        conflictLevel: 70,
        revealLevel: 25,
        targetWordCount: 3000,
        mustAvoid: null,
        taskSheet: "以环境压迫开场，主角被迫躲避风险，结尾留下更强追索压力。",
        sceneCards: createScenePlan(["寒夜压迫", "被动躲避", "危险逼近"]),
        payoffRefs: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chapter-2",
        volumeId: "volume-1",
        chapterOrder: 2,
        title: "人群异样",
        summary: "主角在围观和怀疑中暴露异常，只能继续规避。",
        purpose: null,
        exclusiveEvent: "第一次被人群与怀疑正面锁定。",
        endingState: "主角意识到继续被动躲避只会让怀疑升级。",
        nextChapterEntryState: "主角必须换一种推进方式，不能再只靠挨压。",
        conflictLevel: 78,
        revealLevel: 35,
        targetWordCount: 3000,
        mustAvoid: null,
        taskSheet: "继续外部压迫推进，主角在围观和怀疑中暴露异常，结尾必须留下身份风险。",
        sceneCards: createScenePlan(["围观压迫", "被动试探", "身份风险钩子"]),
        payoffRefs: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chapter-3",
        volumeId: "volume-1",
        chapterOrder: 3,
        title: "第一次换路",
        summary: "主角需要把推进方式切到主动试探和关系建立。",
        purpose: "把推进方式切到主动试探和关系建立，不能继续只靠被动挨压。",
        exclusiveEvent: "第一次正式把推进方式切到主动试探。",
        endingState: "主角已经找到可执行的主动试探切口。",
        nextChapterEntryState: "主角带着新的试探方案进入下一章执行。",
        conflictLevel: 82,
        revealLevel: 40,
        targetWordCount: 3000,
        mustAvoid: null,
        taskSheet: null,
        sceneCards: null,
        payoffRefs: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}

function createPromptInput() {
  const targetVolume = createTargetVolume();
  return {
    novel: {
      title: "测试小说",
      description: "测试简介",
      targetAudience: "新手读者",
      bookSellingPoint: "降低门槛的强引导写作",
      competingFeel: null,
      first30ChapterPromise: "前30章持续兑现推进感",
      commercialTagsJson: JSON.stringify(["高压开局", "持续反压"]),
      estimatedChapterCount: 60,
      narrativePov: "third_person",
      pacePreference: "fast",
      emotionIntensity: "high",
      storyModePromptBlock: null,
      genre: { name: "都市异能" },
      characters: [
        { name: "主角", role: "主角", currentGoal: "活下来并找到破局点", currentState: "被压制" },
      ],
    },
    workspace: {
      novelId: "novel-1",
      workspaceVersion: "v2",
      volumes: [targetVolume],
      strategyPlan: null,
      critiqueReport: null,
      beatSheets: [],
      rebalanceDecisions: [],
      readiness: {
        volumeCountReady: true,
        beatSheetReady: true,
        chapterListReady: true,
      },
      source: "volume",
      activeVersionId: null,
    },
    storyMacroPlan: null,
    strategyPlan: null,
    targetVolume,
    targetBeatSheet: null,
    targetChapter: targetVolume.chapters[2],
    detailMode: "task_sheet",
  };
}

test("volume generation loads only adopted adaptation contracts and passes the volume slice to beat sheets", async () => {
  const input = createPromptInput();
  const contract = buildAdaptationCarryover();
  const readNovel = async (writingMode, creativeCarryoverContractJson) => loadGenerationContext({
    novelId: "novel-1",
    workspace: input.workspace,
    storyMacroPlanService: { getPlan: async () => null },
    db: { novel: { findUnique: async ({ select }) => {
      assert.equal(select.writingMode, true);
      assert.equal(select.creativeCarryoverContractJson, true);
      return { ...input.novel, writingMode, creativeCarryoverContractJson };
    } } },
  });
  const json = JSON.stringify(contract);
  const { novel } = await readNovel("original", json);
  assert.deepEqual(novel.creativeCarryoverContract, contract);
  assert.equal(novel.creativeCarryoverContractJson, undefined);
  const bookContext = buildCommonNovelContext(novel);
  assert.match(bookContext, /目标题材锚点：市井悬疑/);
  assert.match(bookContext, /主线骨架：卷入疑案 → 顺线揭开交易链/);
  assert.match(bookContext, /冲突循环：施压、反击、升级/);
  assert.match(bookContext, /爽点节奏：小回报带出更大的风险/);
  const beatSheetContext = buildVolumeBeatSheetContextBlocks({ ...input, novel, targetChapterCount: 3 });
  assert.ok(beatSheetContext.find(block => block.id === "book_contract").content.includes(bookContext));
  const { novel: original } = await readNovel("original", null);
  for (const [mode, raw] of [["continuation", json], ["original", "{"], ["original", JSON.stringify({ ...contract, adopted: false })]]) {
    const { novel: excluded } = await readNovel(mode, raw);
    assert.equal(excluded.creativeCarryoverContract, null);
    assert.equal(buildCommonNovelContext(excluded), buildCommonNovelContext(original));
  }
});

test("chapter list, route slots and detail prompts scope adaptation guidance by book chapter order", () => {
  const input = createPromptInput();
  const novel = { ...input.novel, creativeCarryoverContract: buildAdaptationCarryover() };
  const listInput = {
    ...input,
    novel,
    targetBeat: { label: "首段", key: "opening", summary: "开局", chapterSpanHint: "1–3", mustDeliver: [] },
    targetBeatChapterCount: 3,
    targetChapterStartOrder: 1,
    targetChapterEndOrder: 3,
    nextAvailableChapterOrder: 1,
  };
  const carryover = blocks => blocks.find(block => block.id === "adaptation_carryover")?.content;
  const volumeOpening = carryover(buildVolumeChapterListContextBlocks(listInput));
  assert.match(volumeOpening, /第1章[^\n]+\n第2章[^\n]+\n第3章/);
  const outlinedSlot = carryover(buildVolumeChapterListContextBlocks({
    ...listInput,
    chapterSlots: [{ volumeId: input.targetVolume.id, chapterOrder: 2 }],
  }));
  assert.match(outlinedSlot, /第2章开篇方向：让主角承担试探的代价/);
  assert.doesNotMatch(outlinedSlot, /第[13]章开篇方向/);
  const laterVolume = carryover(buildVolumeChapterListContextBlocks({ ...listInput, chapterOrderOffset: 10 }));
  assert.match(laterVolume, /章节钩子/);
  assert.doesNotMatch(laterVolume, /开篇方向/);

  for (const detailMode of ["purpose", "boundary", "task_sheet"]) {
    const blocks = buildVolumeChapterDetailContextBlocks({ ...input, novel, detailMode });
    assert.match(carryover(blocks), /第3章开篇方向：换粮票兑现第一次胜利/);
    assert.doesNotMatch(carryover(blocks), /第[12]章开篇方向/);
    assert.doesNotMatch(blocks.find(block => block.id === "book_contract").content, /主线骨架：卷入疑案/);
  }
  assert.equal(carryover(buildVolumeChapterListContextBlocks({ ...listInput, novel: input.novel })), undefined);
  assert.equal(carryover(buildVolumeChapterDetailContextBlocks(input)), undefined);
});

test("recent chapter execution context exposes prior task sheets and scene trajectories", () => {
  const targetVolume = createTargetVolume();
  const context = buildRecentChapterExecutionContext(targetVolume, "chapter-3");

  assert.match(context, /chapter 1: 寒夜街头/);
  assert.match(context, /task sheet: 以环境压迫开场/);
  assert.match(context, /opening scene: 寒夜压迫/);
  assert.match(context, /ending scene: 危险逼近/);
  assert.match(context, /chapter 2: 人群异样/);
  assert.match(context, /opening scene: 围观压迫/);
  assert.match(context, /ending scene: 身份风险钩子/);
});

test("volume chapter detail context blocks include recent execution contracts for anti-repeat planning", () => {
  const input = createPromptInput();
  const blocks = buildVolumeChapterDetailContextBlocks(input);
  const block = blocks.find((item) => item.id === "recent_execution_contracts");

  assert.ok(block);
  assert.match(block.content, /Recent execution contracts:/);
  assert.match(block.content, /chapter 2: 人群异样/);
  assert.match(block.content, /task sheet: 继续外部压迫推进/);
  assert.match(block.content, /opening scene: 围观压迫/);
});

test("task sheet draft context keeps current chapter purpose and boundary fields", () => {
  const targetVolume = createTargetVolume();
  const draft = buildChapterDetailDraft(targetVolume.chapters[2], "task_sheet");

  assert.match(draft, /current chapter title: 第一次换路/);
  assert.match(draft, /current chapter summary: 主角需要把推进方式切到主动试探和关系建立。/);
  assert.match(draft, /current purpose draft: 把推进方式切到主动试探和关系建立，不能继续只靠被动挨压。/);
  assert.match(draft, /exclusive event: 第一次正式把推进方式切到主动试探。/);
  assert.match(draft, /ending state: 主角已经找到可执行的主动试探切口。/);
  assert.match(draft, /next chapter entry state: 主角带着新的试探方案进入下一章执行。/);
  assert.match(draft, /conflict level: 82/);
  assert.match(draft, /reveal level: 40/);
  assert.match(draft, /target word count: 3000/);
});

test("chapter neighbor context exposes exclusive event and chapter state handoff", () => {
  const targetVolume = createTargetVolume();
  const context = buildChapterNeighborContext(targetVolume, "chapter-3");

  assert.match(context, /previous chapter: 2 人群异样/);
  assert.match(context, /exclusiveEvent=第一次被人群与怀疑正面锁定。/);
  assert.match(context, /endingState=主角意识到继续被动躲避只会让怀疑升级。/);
  assert.match(context, /nextEntry=主角必须换一种推进方式，不能再只靠挨压。/);
  assert.match(context, /current chapter: 3 第一次换路/);
  assert.match(context, /exclusiveEvent=第一次正式把推进方式切到主动试探。/);
});

test("task sheet post-validate rejects adjacent chapter event leakage", () => {
  const now = new Date().toISOString();
  const targetVolume = {
    id: "volume-boundary",
    novelId: "novel-1",
    sortOrder: 1,
    title: "第一卷",
    summary: "测试卷摘要",
    openingHook: "主角被迫入局",
    mainPromise: "前期建立高压并完成第一次实质破局",
    primaryPressureSource: "高层压迫",
    coreSellingPoint: "持续压迫与反压回路",
    escalationMode: "从生存压迫切到主动试探",
    protagonistChange: "从被动求生到开始试探规则",
    midVolumeRisk: "压力正在升级",
    climax: "第一次大反压",
    payoffType: "阶段性收益",
    nextVolumeHook: "更大的规则浮出水面",
    resetPoint: null,
    openPayoffs: [],
    status: "active",
    sourceVersionId: null,
    createdAt: now,
    updatedAt: now,
    chapters: [
      {
        id: "chapter-a",
        volumeId: "volume-boundary",
        chapterOrder: 1,
        title: "五代乱世，开局杂役",
        summary: "程秩穿越成节度使府最底层杂役，先建立乱世困境与底层处境。",
        purpose: "建立穿越困境与底层生存压迫，不提前兑现系统核心能力。",
        conflictLevel: 70,
        revealLevel: 20,
        targetWordCount: 3000,
        mustAvoid: "不要提前写系统激活和首次取银。",
        taskSheet: null,
        sceneCards: null,
        payoffRefs: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chapter-b",
        volumeId: "volume-boundary",
        chapterOrder: 2,
        title: "脑中异响，系统激活",
        summary: "程秩在搬运杂物时意外激活系统，正式确认规则与第一笔奖励。",
        purpose: "承接前章困境，完成系统激活与风险认知。",
        conflictLevel: 78,
        revealLevel: 35,
        targetWordCount: 3200,
        mustAvoid: null,
        taskSheet: null,
        sceneCards: null,
        payoffRefs: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
  const input = {
    ...createPromptInput(),
    targetVolume,
    targetChapter: targetVolume.chapters[0],
  };
  const context = {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  };
  const leakedOutput = {
    taskSheet: "本章要在高压劳作后直接写到系统激活，正式亮出金手指。",
    sceneCards: [
      {
        key: "scene_1",
        title: "系统激活",
        purpose: "让主角在本章末正式激活系统。",
        mustAdvance: ["完成系统激活"],
        mustPreserve: ["乱世压迫氛围"],
        entryState: "主角仍在杂役处境里苦撑。",
        exitState: "系统激活后看见新的翻身希望。",
        forbiddenExpansion: ["不要拖到下一章"],
        targetWordCount: 1000,
      },
    ],
  };

  assert.throws(
    () => volumeChapterTaskSheetPrompt.postValidate(leakedOutput, input, context),
    /系统激活/,
  );
});

test("boundary post-validate rejects duplicated exclusive event and mirrored state handoff", () => {
  const now = new Date().toISOString();
  const targetVolume = {
    id: "volume-boundary-2",
    novelId: "novel-1",
    sortOrder: 1,
    title: "第一卷",
    summary: "测试卷摘要",
    openingHook: "主角被迫入局",
    mainPromise: "前期建立高压并完成第一次实质破局",
    primaryPressureSource: "高层压迫",
    coreSellingPoint: "持续压迫与反压回路",
    escalationMode: "从生存压迫切到主动试探",
    protagonistChange: "从被动求生到开始试探规则",
    midVolumeRisk: "压力正在升级",
    climax: "第一次大反压",
    payoffType: "阶段性收益",
    nextVolumeHook: "更大的规则浮出水面",
    resetPoint: null,
    openPayoffs: [],
    status: "active",
    sourceVersionId: null,
    createdAt: now,
    updatedAt: now,
    chapters: [
      {
        id: "chapter-a",
        volumeId: "volume-boundary-2",
        chapterOrder: 1,
        title: "脑中异响，系统激活",
        summary: "程秩正式激活系统，明确第一笔奖励与风险。",
        purpose: "完成系统激活与风险认知。",
        exclusiveEvent: "系统正式激活。",
        endingState: "程秩知道系统能发钱，但还不敢取现。",
        nextChapterEntryState: "程秩带着已知规则进入下一章验证。",
        conflictLevel: 78,
        revealLevel: 35,
        targetWordCount: 3200,
        mustAvoid: "不要提前写第一次资源合理化。",
        taskSheet: null,
        sceneCards: null,
        payoffRefs: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chapter-b",
        volumeId: "volume-boundary-2",
        chapterOrder: 2,
        title: "碎银入手，危机暗藏",
        summary: "程秩第一次把银子提到现实，并意识到财富与身份冲突。",
        purpose: "完成第一次取银和藏银判断。",
        exclusiveEvent: null,
        endingState: null,
        nextChapterEntryState: null,
        conflictLevel: 82,
        revealLevel: 42,
        targetWordCount: 3200,
        mustAvoid: null,
        taskSheet: null,
        sceneCards: null,
        payoffRefs: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
  const input = {
    ...createPromptInput(),
    targetVolume,
    targetChapter: targetVolume.chapters[1],
    detailMode: "boundary",
  };
  const context = {
    blocks: [],
    selectedBlockIds: [],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  };

  assert.throws(
    () => volumeChapterBoundaryPrompt.postValidate({
      exclusiveEvent: "系统正式激活。",
      endingState: "程秩把银子藏好，准备继续观察。",
      nextChapterEntryState: "程秩把银子藏好，准备继续观察。",
      conflictLevel: 82,
      revealLevel: 42,
      targetWordCount: 3200,
      mustAvoid: "不要直接暴露财富。",
      payoffRefs: [],
    }, input, context),
    /独占事件|endingState 与 nextChapterEntryState/,
  );
});

test("quality-repair guidance block is marked required and survives tight chapter execution contract budgets", () => {
  const { selectContextBlocks } = require("../dist/prompting/core/contextSelection");
  const { volumeChapterExecutionContractPrompt } = require("../dist/prompting/prompts/novel/volume/chapterDetail.prompts");
  const feedback = "上一版章节执行合同未通过质量门禁：semantic_public_declaration_conflict，删除本章结尾的当众放话。";
  const input = {
    ...createPromptInput(),
    guidance: feedback,
  };
  const blocks = buildVolumeChapterDetailContextBlocks(input);
  const guidanceBlock = blocks.find((item) => item.id === "guidance");
  assert.ok(guidanceBlock, "guidance block must be emitted when guidance is non-empty");
  assert.equal(guidanceBlock.required, true);
  assert.equal(guidanceBlock.allowSummary, false);
  assert.ok((volumeChapterExecutionContractPrompt.contextPolicy.preferredGroups ?? []).includes("guidance"));

  // Even under a tight token budget where optional volume blocks are trimmed, guidance MUST survive intact.
  const selection = selectContextBlocks(blocks, {
    ...volumeChapterExecutionContractPrompt.contextPolicy,
    maxTokensBudget: 600,
  });
  const selectedGuidance = selection.selectedBlocks.find((item) => item.id === "guidance");
  assert.ok(selectedGuidance, "guidance block must never be dropped on retry");
  assert.match(selectedGuidance.content, /semantic_public_declaration_conflict/);
});
