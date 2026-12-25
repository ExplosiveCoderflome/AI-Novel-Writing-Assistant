const test = require("node:test");
const assert = require("node:assert/strict");

const { prisma } = require("../dist/db/prisma.js");
const { NovelContinuationService } = require("../dist/services/novel/NovelContinuationService.js");
const { NovelReferenceService } = require("../dist/services/novel/NovelReferenceService.js");
const { CreativeCarryoverContractService } = require("../dist/services/novel/director/reference/CreativeCarryoverContractService.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { buildAdaptationCarryover } = require("./fixtures/adaptationCarryover.cjs");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts.js");

test("continuation chapter pack prefers bound structured book analysis sections", async () => {
  const original = {
    novelFindUnique: prisma.novel.findUnique,
    bookAnalysisFindFirst: prisma.bookAnalysis.findFirst,
    knowledgeFindUnique: prisma.knowledgeDocument.findUnique,
  };
  try {
    let editedTimeline = null;
    prisma.novel.findUnique = async () => ({
      id: "novel-1",
      writingMode: "continuation",
      sourceNovelId: null,
      sourceKnowledgeDocumentId: "doc-1",
      continuationBookAnalysisId: "analysis-1",
      continuationBookAnalysisSections: JSON.stringify(["timeline", "character_system", "plot_structure"]),
    });
    prisma.bookAnalysis.findFirst = async () => ({
      id: "analysis-1",
      title: "参考作品完整拆书",
      document: { title: "参考作品" },
      documentVersion: { versionNumber: 3 },
      sections: [
        {
          sectionKey: "character_system",
          title: "人物系统",
          structuredDataJson: JSON.stringify({
            protagonistPositioning: "终局时仍背负旧伤的破局者",
            relationshipNetwork: ["女二掌握证据但仍未完全信任主角"],
          }),
          aiContent: "不应读取这段粗文本",
          editedContent: null,
        },
        {
          sectionKey: "timeline",
          title: "故事时间线",
          structuredDataJson: JSON.stringify({
            timeNodes: [{ label: "主角拿到维修通道钥匙", phase: "终局", timeHint: "最后一夜" }],
            stateChangeNodes: ["敌方进入被迫应对状态"],
          }),
          aiContent: null,
          editedContent: editedTimeline,
        },
        {
          sectionKey: "plot_structure",
          title: "剧情结构",
          structuredDataJson: JSON.stringify({
            mainlineSummary: "压迫链在终局转成第一次反压入口",
            reusablePatterns: ["先压迫再给局部反手"],
          }),
          aiContent: null,
          editedContent: null,
        },
      ],
    });
    prisma.knowledgeDocument.findUnique = async () => {
      throw new Error("raw knowledge source should not be read when analysis is available");
    };

    const pack = await new NovelContinuationService().buildChapterContextPack("novel-1");

    assert.equal(pack.enabled, true);
    assert.equal(pack.sourceType, "knowledge_document");
    assert.equal(pack.sourceId, "doc-1");
    assert.equal(pack.sourceTitle, "参考作品");
    assert.match(pack.humanBlock, /拆书分析：参考作品完整拆书/);
    assert.match(pack.humanBlock, /人物系统\/主角定位: 终局时仍背负旧伤的破局者/);
    assert.match(pack.humanBlock, /故事时间线\/关键时间节点: 主角拿到维修通道钥匙/);
    assert.match(pack.humanBlock, /剧情结构\/主线梗概: 压迫链在终局转成第一次反压入口/);
    assert.doesNotMatch(pack.humanBlock, /不应读取这段粗文本/);
    assert.ok(pack.antiCopyCorpus.some((item) => item.includes("先压迫再给局部反手")));

    editedTimeline = "钥匙还在反派手里。";
    const editedPack = await new NovelContinuationService().buildChapterContextPack("novel-1");
    assert.match(editedPack.humanBlock, /钥匙还在反派手里/);
    assert.doesNotMatch(editedPack.humanBlock, /主角拿到维修通道钥匙/);
    assert.ok(editedPack.antiCopyCorpus.some((item) => item.includes("钥匙还在反派手里")));
  } finally {
    prisma.novel.findUnique = original.novelFindUnique;
    prisma.bookAnalysis.findFirst = original.bookAnalysisFindFirst;
    prisma.knowledgeDocument.findUnique = original.knowledgeFindUnique;
  }
});

test("continuation planning strictly honors style_technique selection, missing selections, and propagates analysis DB errors (P2-06)", async (t) => {
  const analysisPayload = {
    id: "analysis-p2-06",
    title: "风格与选区测试拆书",
    document: { title: "前作原文" },
    documentVersion: { versionNumber: 1 },
    sections: [
      {
        sectionKey: "character_system",
        title: "人物系统",
        structuredDataJson: JSON.stringify({ protagonistPositioning: "未勾选的角色信息" }),
        aiContent: null,
        editedContent: null,
      },
      {
        sectionKey: "style_technique",
        title: "风格技法",
        structuredDataJson: JSON.stringify({ narrativeVoice: "冷峻短句与强反转收尾" }),
        aiContent: null,
        editedContent: null,
      },
    ],
  };

  let selectedSections = JSON.stringify(["style_technique"]);
  let throwDbError = false;
  let knowledgeReadCount = 0;

  stubDatabaseMethod(t, prisma.novel, "findUnique", async () => ({
    id: "novel-p2-06",
    writingMode: "continuation",
    sourceNovelId: null,
    sourceKnowledgeDocumentId: "doc-p2-06",
    continuationBookAnalysisId: "analysis-p2-06",
    continuationBookAnalysisSections: selectedSections,
  }));
  stubDatabaseMethod(t, prisma.bookAnalysis, "findFirst", async () => {
    if (throwDbError) {
      throw new Error("SQLITE_IOERR: analysis read failed");
    }
    return analysisPayload;
  });
  stubDatabaseMethod(t, prisma.knowledgeDocument, "findUnique", async () => {
    knowledgeReadCount += 1;
    return {
      id: "doc-p2-06",
      title: "原始知识库",
      status: "ready",
      activeVersion: { content: "不应在数据库报错时偷偷回落到这里" },
    };
  });

  const service = new NovelContinuationService();

  // 1. Selecting only style_technique extracts style_technique and excludes unselected sections.
  const styleOnly = await service.buildPlanningContext("novel-p2-06");
  assert.match(styleOnly, /冷峻短句与强反转收尾/);
  assert.doesNotMatch(styleOnly, /未勾选的角色信息/);

  // 2. Selecting a section absent from the analysis (or invalid) does not fall back to all sections.
  for (const missing of [JSON.stringify(["worldbuilding"]), JSON.stringify(["nonexistent_section"])]) {
    selectedSections = missing;
    const missingBlock = await service.buildPlanningContext("novel-p2-06");
    assert.doesNotMatch(missingBlock, /未勾选的角色信息/);
    assert.doesNotMatch(missingBlock, /冷峻短句与强反转收尾/);
  }

  // 3. Database error reading the bound analysis propagates instead of falling back to raw knowledge document.
  selectedSections = JSON.stringify(["style_technique"]);
  throwDbError = true;
  await assert.rejects(() => service.buildPlanningContext("novel-p2-06"), /SQLITE_IOERR/);
  assert.equal(knowledgeReadCount, 0);
});

test("reference stage builder degrades to empty text on internal lookup errors", async () => {
  const original = {
    novelFindUnique: prisma.novel.findUnique,
    warn: console.warn,
  };
  const warnings = [];
  try {
    prisma.novel.findUnique = async () => {
      throw new Error("simulated lookup failure");
    };
    console.warn = (...args) => warnings.push(args);
    const service = new NovelReferenceService();
    service.resolveAnalysesForNovel = async () => [];
    service.resolveKnowledgeContentsForNovel = async () => [];

    const reference = await service.buildReferenceForStage("novel-1", "outline");

    assert.equal(reference, "");
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][0], "[novel-reference] reference context skipped.");
  } finally {
    prisma.novel.findUnique = original.novelFindUnique;
    console.warn = original.warn;
  }
});

test("creative carryover sends the saved prose for an edited section and structured material for the others", async (t) => {
  const findUnique = prisma.bookAnalysis.findUnique;
  t.after(() => { prisma.bookAnalysis.findUnique = findUnique; });
  prisma.bookAnalysis.findUnique = async () => ({
    id: "analysis-1",
    title: "测试拆书",
    status: "succeeded",
    document: { title: "前作" },
    documentVersion: { content: "原文", versionNumber: 1 },
    sections: [{
      sectionKey: "character_system",
      title: "人物系统",
      editedContent: "主角已经向盟友公开身份。",
      aiContent: "主角继续隐瞒身份。",
      structuredDataJson: JSON.stringify({ protagonistPositioning: "继续隐瞒身份的破局者" }),
    }, {
      sectionKey: "plot_structure",
      title: "剧情结构",
      structuredDataJson: JSON.stringify({ mainlineSummary: "用庭审推进主线" }),
    }],
  });
  const stopBeforeModel = new Error("captured carryover prompt");
  t.mock.method(promptRunner, "runStructuredPrompt", async ({ promptInput }) => {
    assert.match(promptInput.sectionSummaries, /主角已经向盟友公开身份/);
    assert.match(promptInput.sectionSummaries, /用庭审推进主线/);
    assert.doesNotMatch(promptInput.sectionSummaries, /继续隐瞒身份/);
    throw stopBeforeModel;
  });

  const service = new CreativeCarryoverContractService();
  await assert.rejects(service.generate({ mode: "continuation", bookAnalysisId: "analysis-1" }), stopBeforeModel);
});

test("adaptation carryover merges AI proper nouns with recognized core characters", async (t) => {
  const contract = buildAdaptationCarryover();
  stubDatabaseMethod(t, prisma.bookAnalysis, "findUnique", async ({ select }) => {
    assert.equal(select.characters.where.importance, "high");
    return { id: "analysis-1", status: "succeeded", title: "拆书", documentId: "doc-1", documentVersionId: "doc-v1",
      document: { title: "原书" }, documentVersion: { content: "原书文本", versionNumber: 1 },
      characters: [{ name: "寒鸦岛" }, { name: "黎幽" }, { name: "甲" }, { name: "皇帝" }],
      sections: contract.usedSectionKeys.map(sectionKey => ({ sectionKey, title: sectionKey, aiContent: "拆书摘要" })),
    };
  });
  t.mock.method(promptRunner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    const context = { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0 };
    assert.match(asset.render(promptInput, context)[0].content, /adaptationFocus\.forbiddenSourceProperNouns/);
    return { output: { ...contract, adaptationFocus: { ...contract.adaptationFocus, forbiddenSourceProperNouns: ["寒鸦岛", "折潮剑"] } } };
  });
  const result = await new CreativeCarryoverContractService().generate({ mode: "adaptation", bookAnalysisId: "analysis-1" });
  assert.equal(result.status, "ready");
  assert.deepEqual(result.contract.adaptationFocus.forbiddenSourceProperNouns, ["寒鸦岛", "折潮剑", "黎幽"]);
});
