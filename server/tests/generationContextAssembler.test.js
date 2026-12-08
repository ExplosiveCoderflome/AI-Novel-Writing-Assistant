const test = require("node:test");
const assert = require("node:assert/strict");
const { buildAdaptationCarryover } = require("./fixtures/adaptationCarryover.cjs");
const {
  buildChapterWriterContextBlocks,
  sanitizeWriterContextBlocks,
} = require("../dist/prompting/prompts/novel/context/chapterContextBlocks.js");
const { resolvePromptContextBlocksForAsset } = require("../dist/prompting/context/promptContextResolution.js");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
const {characterLocationService} = require("../dist/services/novel/characters/locations");

const {
  GenerationContextAssembler,
  buildBlockingPendingReviewProposalWhere,
  resolveChapterResourceCharacterIds,
} = require("../dist/services/novel/runtime/GenerationContextAssembler.js");
const { prisma } = require("../dist/db/prisma.js");
const { plannerService } = require("../dist/services/planner/PlannerService.js");
const { contextAssemblyService } = require("../dist/services/novel/production/ContextAssemblyService.js");
const { ragServices } = require("../dist/services/rag/index.js");
const { novelReferenceService } = require("../dist/services/novel/NovelReferenceService.js");
const { characterDynamicsQueryService } = require("../dist/services/novel/dynamics/CharacterDynamicsQueryService.js");
const { payoffLedgerSyncService } = require("../dist/services/payoff/PayoffLedgerSyncService.js");
const { characterResourceLedgerService } = require("../dist/services/novel/characterResource/CharacterResourceLedgerService.js");
const { batchContextCache } = require("../dist/services/novel/runtime/BatchContextCache.js");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts.js");

test("blocking pending-review proposals are scoped to the current chapter plus global proposals", () => {
  const where = buildBlockingPendingReviewProposalWhere("novel-1", "chapter-2");

  assert.deepEqual(where, {
    novelId: "novel-1",
    status: "pending_review",
    OR: [
      { chapterId: "chapter-2" },
      { chapterId: null },
    ],
  });
});

test("chapter resource character ids are resolved from plan participant names", () => {
  const now = new Date();
  const ids = resolveChapterResourceCharacterIds({
    plan: {
      participantsJson: JSON.stringify(["女二", "主角"]),
      scenes: [],
      createdAt: now,
      updatedAt: now,
    },
    characters: [
      { id: "char-1", name: "主角" },
      { id: "char-2", name: "女二" },
      { id: "char-3", name: "路人" },
    ],
  });

  assert.deepEqual(ids, ["char-2", "char-1"]);
});

function createSceneCards(prefix) {
  return JSON.stringify({
    targetWordCount: 3000,
    lengthBudget: {
      targetWordCount: 3000,
      softMinWordCount: 2550,
      softMaxWordCount: 3450,
      hardMaxWordCount: 3750,
    },
    scenes: [1, 2, 3].map((index) => ({
      key: `${prefix}-${index}`,
      title: `${prefix}场景${index}`,
      purpose: `${prefix}场景${index}目标`,
      mustAdvance: [`${prefix}推进${index}`],
      mustPreserve: [`${prefix}保留${index}`],
      entryState: `${prefix}入口${index}`,
      exitState: `${prefix}出口${index}`,
      forbiddenExpansion: [`${prefix}禁止扩展${index}`],
      targetWordCount: 1000,
    })),
  });
}

function createCanonicalSnapshot() {
  const now = new Date().toISOString();
  return {
    novelId: "novel-1",
    sourceSnapshotId: null,
    scopeLabel: "chapter",
    bookContract: {
      title: "测试小说",
      genre: "玄幻",
      targetAudience: null,
      sellingPoint: null,
      first30ChapterPromise: null,
      toneGuardrails: [],
      hardConstraints: [],
    },
    worldState: null,
    characters: [],
    narrative: {
      currentChapterId: "chapter-1",
      currentChapterOrder: 1,
      currentChapterGoal: "写当前章",
      openConflicts: [],
      pendingPayoffs: [],
      urgentPayoffs: [],
      overduePayoffs: [],
      publicKnowledge: [],
      hiddenKnowledge: [],
      suspenseThreads: [],
    },
    timeline: [],
    createdAt: now,
  };
}

function createStoryWorldSlice() {
  return {
    storyId: "novel-1",
    worldId: "world-slice-1",
    coreWorldFrame: "星核枯竭的北境舞台。",
    appliedRules: [{
      id: "rule-star-core",
      name: "星核代价",
      summary: "透支星核会损伤寿命。",
      whyItMatters: "能力不能无代价升级。",
    }],
    activeForces: [],
    activeLocations: [],
    activeElements: [],
    conflictCandidates: [],
    pressureSources: [],
    mysterySources: [],
    suggestedStoryAxes: [],
    recommendedEntryPoints: [],
    forbiddenCombinations: ["不要把星核写成普通灵石"],
    storyScopeBoundary: "前期限定在北境。",
    metadata: {
      schemaVersion: 1,
      builtAt: new Date().toISOString(),
      sourceWorldUpdatedAt: null,
      storyInputDigest: "digest",
      builtFromStructuredData: true,
      builderMode: "runtime",
    },
  };
}

test("assembler only reads planning artifacts prepared before context assembly", async (t) => {
  stubDatabaseMethod(t, prisma.manuscriptProject, "findUnique", async () => null);
  const freshSceneCards = createSceneCards("新合同");
  const now = new Date();
  let chapterFindFirstCalls = 0;

  const originals = {
    novelFindUnique: prisma.novel.findUnique,
    chapterFindFirst: prisma.chapter.findFirst,
    stateChangeProposalCount: prisma.stateChangeProposal.count,
    stateChangeProposalFindMany: prisma.stateChangeProposal.findMany,
    auditIssueFindMany: prisma.auditIssue.findMany,
    novelBibleFindUnique: prisma.novelBible.findUnique,
    chapterSummaryFindMany: prisma.chapterSummary.findMany,
    consistencyFactFindMany: prisma.consistencyFact.findMany,
    chapterFindMany: prisma.chapter.findMany,
    creativeDecisionFindMany: prisma.creativeDecision.findMany,
    characterMindSnapshotFindMany: prisma.characterMindSnapshot.findMany,
    characterDialogueInfluenceFindMany: prisma.characterDialogueInfluence.findMany,
    novelFactEntryFindMany: prisma.novelFactEntry.findMany,
    getChapterPlan: plannerService.getChapterPlan,
    ensureChapterPlan: plannerService.ensureChapterPlan,
    buildPlanPromptBlock: plannerService.buildPlanPromptBlock,
    buildStateContext: contextAssemblyService.build,
    buildReferenceForStage: novelReferenceService.buildReferenceForStage,
    getCharacterDynamics: characterDynamicsQueryService.getOverview,
    buildRagContext: ragServices.hybridRetrievalService.buildContextBlock,
    getPayoffLedger: payoffLedgerSyncService.getPayoffLedger,
    buildCharacterResourceContext: characterResourceLedgerService.buildContext,
    readLocations: characterLocationService.readBeforeChapter,
  };

  try {
    batchContextCache.invalidate("novel-1");
    prisma.novel.findUnique = async () => ({
      id: "novel-1",
      title: "测试小说",
      world: null,
      genre: { name: "玄幻" },
      characters: [],
      storyMacroPlan: null,
      volumePlans: [],
      primaryStoryMode: null,
      secondaryStoryMode: null,
      targetAudience: null,
      bookSellingPoint: null,
      first30ChapterPromise: null,
      narrativePov: null,
      pacePreference: null,
      emotionIntensity: null,
      styleTone: null,
      outline: null,
      structuredOutline: null,
    });
    prisma.chapter.findFirst = async () => {
      chapterFindFirstCalls += 1;
      return {
        id: "chapter-1",
        title: "第1章",
        order: 1,
        content: null,
        expectation: "新目标",
        targetWordCount: 3000,
        conflictLevel: 2,
        revealLevel: 1,
        mustAvoid: "新禁止",
        taskSheet: "新任务单",
        sceneCards: freshSceneCards,
        hook: "新钩子",
      };
    };
    prisma.stateChangeProposal.count = async () => 0;
    prisma.stateChangeProposal.findMany = async () => [];
    prisma.auditIssue.findMany = async () => [];
    prisma.novelBible.findUnique = async () => null;
    prisma.chapterSummary.findMany = async () => [];
    prisma.consistencyFact.findMany = async () => [];
    prisma.chapter.findMany = async () => [];
    prisma.creativeDecision.findMany = async () => [];
    prisma.characterMindSnapshot.findMany = async () => [];
    prisma.characterDialogueInfluence.findMany = async () => [];
    prisma.novelFactEntry.findMany = async () => [];
    plannerService.getChapterPlan = async () => ({
      id: "plan-1",
      chapterId: "chapter-1",
      planRole: "pressure",
      phaseLabel: "起点",
      title: "计划",
      objective: "新目标",
      participantsJson: "[]",
      revealsJson: "[]",
      riskNotesJson: "[]",
      mustAdvanceJson: "[]",
      mustPreserveJson: "[]",
      sourceIssueIdsJson: "[]",
      replannedFromPlanId: null,
      hookTarget: "新钩子",
      rawPlanJson: null,
      scenes: [],
      createdAt: now,
      updatedAt: now,
    });
    plannerService.ensureChapterPlan = async () => {
      throw new Error("context assembly must not generate or persist planning artifacts");
    };
    plannerService.buildPlanPromptBlock = async () => "";
    contextAssemblyService.build = async () => ({
      snapshot: createCanonicalSnapshot(),
      nextAction: "write_chapter",
      chapterStateGoal: null,
      protectedSecrets: [],
    });
    novelReferenceService.buildReferenceForStage = async () => "";
    characterDynamicsQueryService.getOverview = async () => null;
    ragServices.hybridRetrievalService.buildContextBlock = async () => "";
    payoffLedgerSyncService.getPayoffLedger = async () => ({ items: [] });
    characterResourceLedgerService.buildContext = async () => null;

    const assembler = new GenerationContextAssembler();
    const storyWorldSlice = createStoryWorldSlice();
    assembler.worldContextGateway = {
      getWorldContextBlock: async (id, options) => {
        assert.equal(id, "novel-1");
        assert.deepEqual(options, { purpose: "chapter" });
        return {
          promptBlock: "【本书世界上下文｜用途：chapter】\n星核枯竭的北境舞台。",
          rawSlice: storyWorldSlice,
        };
      },
    };
    assembler.continuationService = {
      buildChapterContextPack: async () => ({
        enabled: false,
        sourceType: null,
        sourceId: null,
        sourceTitle: null,
        systemRule: "",
        humanBlock: "",
        antiCopyCorpus: [],
      }),
    };
    assembler.styleBindingService = {
      resolveForGeneration: async () => ({
        matchedBindings: [],
        compiledBlocks: null,
        effectiveStyleProfileId: null,
        taskStyleProfileId: null,
        activeSourceTargets: [],
        activeSourceLabels: [],
        globalAntiAiRuleIds: [],
        styleAntiAiRuleIds: [],
        sanitizedGenerationProfile: null,
      }),
    };

    const assembled = await assembler.assemble("novel-1", "chapter-1", {});

    assert.equal(chapterFindFirstCalls, 1);
    assert.equal(assembled.chapter.taskSheet, "新任务单");
    assert.equal(assembled.contextPackage.chapter.sceneCards, freshSceneCards);
    assert.equal(assembled.contextPackage.storyWorldSlice, storyWorldSlice);
    assert.equal(assembled.contextPackage.chapterWriteContext.chapterBoundary.entryState, "新合同入口1");
    assert.ok(assembled.contextPackage.chapterWriteContext.chapterBoundary.doNotCross.includes("新禁止"));

    const loadNovel = prisma.novel.findUnique;
    await t.test("only full adaptation writing receives the carryover from the cached novel", async () => {
      const group = "adaptation_carryover";
      const requirement = chapterWriterPrompt.contextRequirements.find(item => item.group === group);
      assert.ok(requirement);
      assert.ok(!requirement.required);
      const getBlock = (writeContext, mode) => {
        const { allowedBlocks } = sanitizeWriterContextBlocks(buildChapterWriterContextBlocks(writeContext, { mode }));
        return allowedBlocks.find(item => item.id === group);
      };
      const oldSnapshot = { ...assembled.contextPackage.chapterWriteContext };
      delete oldSnapshot.adaptationCarryoverGuidance;
      assert.equal(getBlock(oldSnapshot, "full"), undefined);

      const contract = buildAdaptationCarryover();
      contract.adaptationFocus.forbiddenSourceProperNouns = ["测试小说", "寒鸦岛"];
      const json = JSON.stringify(contract);
      for (const [writingMode, contractJson, expectBlock] of [
        ["original", json, true], ["continuation", json, false], ["original", "{", false],
      ]) {
        prisma.novel.findUnique = async () => ({ ...await loadNovel(), writingMode, creativeCarryoverContractJson: contractJson });
        batchContextCache.invalidate("novel-1");
        const result = await assembler.assemble("novel-1", "chapter-1", {});
        const writeContext = result.contextPackage.chapterWriteContext;
        const block = getBlock(writeContext, "full");
        assert.equal(Boolean(block), expectBlock);
        assert.deepEqual(result.contextPackage.adaptationForbiddenSourceProperNouns, expectBlock ? ["寒鸦岛"] : undefined);
        assert.deepEqual(writeContext.continuationConstraints, []);
        const resolved = await resolvePromptContextBlocksForAsset({
          asset: chapterWriterPrompt,
          requirements: [requirement],
          executionContext: { entrypoint: "chapter_pipeline", metadata: { chapterWriteContext: writeContext, chapterBlockMode: "full" } },
        });
        assert.deepEqual(resolved.brokerResolution.missingRequiredGroups, []);
        assert.deepEqual(resolved.blocks, block ? [block] : []);
        if (block) {
          assert.equal(block.group, group);
          assert.equal(block.priority, 74);
          assert.equal(block.allowSummary, false);
          assert.match(block.content, /盘点时发现粮票异常/);
          assert.match(block.content, /特别避开：寒鸦岛/);
          assert.doesNotMatch(block.content, /测试小说/);
          assert.doesNotMatch(block.content, /承担试探的代价/);
          for (const mode of ["incremental", "review", "repair"]) {
            assert.equal(getBlock(writeContext, mode), undefined);
          }
        }
      }
    });
    prisma.novel.findUnique = async () => ({...await loadNovel(), directorVersion: "v2",
      characters:[{id:"a",name:"甲",role:"主角",currentLocation:"村庄"}]});
    batchContextCache.invalidate("novel-1");
    const loadChapter=prisma.chapter.findFirst;
    prisma.chapter.findFirst=async()=>({...await loadChapter(),order:12});
    let locationReads=0;
    characterLocationService.readBeforeChapter=async(input)=>{
      locationReads++;
      assert.equal(input.chapterOrder,12);
      return new Map([["a",{currentLocation:"牢房",source:"chapter",sourceChapterId:"c10",sourceChapterOrder:10,
        contentHash:"hash10",evidence:"甲被押进牢房。",concern:null}]]);
    };
    prisma.novelFactEntry.findMany = async ({ where }) => {
      const facts = [
        { chapterOrder: 1, category: "completed", text: "旧事件已完成" },
        { chapterOrder: 11, category: "revealed", text: "最新秘密已揭示" },
        { chapterOrder: 9, category: "state_changed", text: "稍早状态已变化" },
      ];
      return facts.filter(fact => fact.chapterOrder < where.chapterOrder.lt
        && (typeof where.category === "string" ? fact.category === where.category : where.category.in.includes(fact.category)))
        .map((fact, index) => ({ ...fact, id: `fact-${index}`, novelId: "novel-1", source: "auto", createdAt: now }));
    };
    const located=await assembler.assemble("novel-1","chapter-1",{});
    assert.deepEqual(located.contextPackage.chapterWriteContext.completedMilestones,
      ["旧事件已完成", "稍早状态已变化", "最新秘密已揭示"], "a recent fact window must use chapter order across all fact categories");
    assert.equal(located.contextPackage.characterRoster[0].currentLocation,"牢房","dynamic location must override a cached profile location");
    assert.equal(located.contextPackage.chapterWriteContext.characterHardFacts[0].locationState.sourceChapterOrder,10);
    assert.equal(located.contextPackage.chapterReviewContext.characterHardFacts[0].currentLocation,"牢房");
    characterLocationService.readBeforeChapter=async()=>{throw new Error("位置读取失败");};
    await assert.rejects(assembler.assemble("novel-1","chapter-1",{}),/位置读取失败/);
    characterResourceLedgerService.buildContext = async () => { throw new Error("资源读取失败"); };
    await assert.rejects(assembler.assemble("novel-1", "chapter-1", {}), /资源读取失败/,
      "V2 cannot pay for writing with silently missing cross-chapter constraints");
    prisma.novel.findUnique = async () => ({...await loadNovel(), directorVersion: "v1"});
    batchContextCache.invalidate("novel-1");
    assert.ok(await assembler.assemble("novel-1", "chapter-1", {}), "V1 retains its original read tolerance");
    assert.equal(locationReads,1,"V1 must not read V2 locations");
  } finally {
    batchContextCache.invalidate("novel-1");
    prisma.novel.findUnique = originals.novelFindUnique;
    prisma.chapter.findFirst = originals.chapterFindFirst;
    prisma.stateChangeProposal.count = originals.stateChangeProposalCount;
    prisma.stateChangeProposal.findMany = originals.stateChangeProposalFindMany;
    prisma.auditIssue.findMany = originals.auditIssueFindMany;
    prisma.novelBible.findUnique = originals.novelBibleFindUnique;
    prisma.chapterSummary.findMany = originals.chapterSummaryFindMany;
    prisma.consistencyFact.findMany = originals.consistencyFactFindMany;
    prisma.chapter.findMany = originals.chapterFindMany;
    prisma.creativeDecision.findMany = originals.creativeDecisionFindMany;
    prisma.characterMindSnapshot.findMany = originals.characterMindSnapshotFindMany;
    prisma.characterDialogueInfluence.findMany = originals.characterDialogueInfluenceFindMany;
    prisma.novelFactEntry.findMany = originals.novelFactEntryFindMany;
    plannerService.getChapterPlan = originals.getChapterPlan;
    plannerService.ensureChapterPlan = originals.ensureChapterPlan;
    plannerService.buildPlanPromptBlock = originals.buildPlanPromptBlock;
    contextAssemblyService.build = originals.buildStateContext;
    novelReferenceService.buildReferenceForStage = originals.buildReferenceForStage;
    characterDynamicsQueryService.getOverview = originals.getCharacterDynamics;
    ragServices.hybridRetrievalService.buildContextBlock = originals.buildRagContext;
    payoffLedgerSyncService.getPayoffLedger = originals.getPayoffLedger;
    characterResourceLedgerService.buildContext = originals.buildCharacterResourceContext;
    characterLocationService.readBeforeChapter = originals.readLocations;
  }
});
