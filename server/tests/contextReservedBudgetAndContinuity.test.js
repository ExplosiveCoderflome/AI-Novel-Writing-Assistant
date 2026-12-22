const test = require("node:test");
const assert = require("node:assert/strict");

const { createContextBlock } = require("../dist/prompting/core/contextBudget.js");
const { selectContextBlocks } = require("../dist/prompting/core/contextSelection.js");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
const { createVolumeChapterListPrompt } = require("../dist/prompting/prompts/novel/volume/chapterList.prompts.js");
const { evaluateChapterContextProviderContracts } = require("../dist/services/novel/runtime/context/chapterContextProviderContracts.js");
const { projectAcceptance } = require("../dist/modules/production/infrastructure/stages/acceptanceProjection.js");
const { decideNext } = require("../dist/modules/production/domain/decideNext.js");

test("selectContextBlocks preserves rag_context via reservedGroupBudgets even when required blocks overflow budget (#496)", () => {
  const hugeRequired = createContextBlock({
    id: "chapter_mission",
    group: "chapter_mission",
    priority: 100,
    required: true,
    allowSummary: false,
    content: "章节核心义务与场景细纲。".repeat(1200),
  });
  const ragBlock = createContextBlock({
    id: "rag_context",
    group: "rag_context",
    priority: 80,
    required: false,
    content: [
      "[RAG-1] (vector) knowledge_document:doc-1 | 零点修表铺创作知识库",
      "铜座钟摆在修表铺后堂的八仙桌上，高约一尺半，背面刻‘守拙’，三年前停在十二点整。",
      "阿萤（林萤）：二十四岁，市第三人民医院急诊科护士。",
      "老周（周德海）：南城旧货市场的钟表摊主。",
    ].join("\n"),
  });

  const selection = selectContextBlocks([hugeRequired, ragBlock], chapterWriterPrompt.contextPolicy);
  assert.equal(selection.droppedBlockIds.includes("rag_context"), false);
  assert.equal(selection.selectedBlocks.some((block) => block.id === "rag_context"), true);
});

test("selectContextBlocks truncates oversized rag_context into its reserved budget instead of dropping it (#496)", () => {
  const hugeRequired = createContextBlock({
    id: "chapter_mission",
    group: "chapter_mission",
    priority: 100,
    required: true,
    allowSummary: false,
    content: "必须保留的硬合同上下文。".repeat(1200),
  });
  const oversizedRag = createContextBlock({
    id: "rag_context",
    group: "rag_context",
    priority: 80,
    required: false,
    content: Array.from({ length: 80 }, (_, i) => `[RAG-${i + 1}] 设定条目 ${i + 1}：` + "详细资料内容。".repeat(12)).join("\n"),
  });

  const selection = selectContextBlocks([hugeRequired, oversizedRag], chapterWriterPrompt.contextPolicy);
  const keptRag = selection.selectedBlocks.find((block) => block.id === "rag_context");
  assert.ok(keptRag, "rag_context should be summarized and kept inside reserved budget");
  assert.equal(selection.droppedBlockIds.includes("rag_context"), false);
  assert.equal(selection.summarizedBlockIds.includes("rag_context"), true);
  assert.ok(keptRag.estimatedTokens <= 2000);
});

test("selectContextBlocks uses reserved budget monotonically when main budget has small remaining tokens (e.g. 100)", () => {
  // Construct required block leaving ~100 tokens in main budget (8000 total)
  const requiredAlmostFull = createContextBlock({
    id: "chapter_mission",
    group: "chapter_mission",
    priority: 100,
    required: true,
    allowSummary: false,
    content: "必达主线合同与场景约束。".repeat(400),
  });
  // Adjust maxTokensBudget so remaining is exactly 100 tokens
  const policy = {
    ...chapterWriterPrompt.contextPolicy,
    maxTokensBudget: requiredAlmostFull.estimatedTokens + 100,
  };
  const ragBlock = createContextBlock({
    id: "rag_context",
    group: "rag_context",
    priority: 80,
    required: false,
    content: [
      "[RAG-1] 零点修表铺设定标题",
      "铜座钟摆在修表铺后堂的八仙桌上，高约一尺半，背面刻‘守拙’，三年前停在十二点整，每逢暴雨夜游丝会轻微颤动，似乎与旧城钟楼地下的机械机关共振。",
      "阿萤（林萤）：二十四岁，市第三人民医院急诊科护士，曾在暴雨夜送来半块表盖，右手虎口有旧烫伤，对沈默父亲失踪当夜的救护记录始终存疑。",
      "老周（周德海）：南城旧货市场的钟表摊主，掌握着二十年前修表行失踪案的关键线索，铺子里藏着一本记录十二位老主顾手迹的牛皮账簿。",
      "黑匣钥匙：藏在铜座钟暗格中的三齿黄铜钥匙，只能开启钟楼二层档案柜，切忌在第二卷之前提前交到反派手中。",
    ].join("\n"),
  });
  assert.ok(ragBlock.estimatedTokens > 100 && ragBlock.estimatedTokens < 2000);

  const selection = selectContextBlocks([requiredAlmostFull, ragBlock], policy);
  const keptRag = selection.selectedBlocks.find((block) => block.id === "rag_context");
  assert.ok(keptRag, "rag_context must be kept using its reserved budget");
  assert.match(keptRag.content, /铜座钟摆在修表铺后堂/);
  assert.match(keptRag.content, /老周（周德海）/);
  assert.equal(selection.summarizedBlockIds.includes("rag_context"), false);
});

test("evaluateChapterContextProviderContracts distinguishes rag disabled, degraded_error, empty, and injected (#496)", () => {
  const basePackage = {
    characterRoster: [],
    characterHardFacts: [],
    plan: { id: "p1" },
    chapterMission: { title: "第1章" },
    previousChapterTail: "",
    previousChaptersSummary: [],
    storyWorldSlice: null,
    ragContext: "",
  };

  const errorDecisions = evaluateChapterContextProviderContracts({
    stage: "write",
    chapterOrder: 1,
    contextPackage: basePackage,
    ragDiagnostic: { status: "degraded_error", errorMessage: "Qdrant connection refused" },
  });
  const ragError = errorDecisions.find((item) => item.blockId === "rag_context");
  assert.equal(ragError.included, false);
  assert.match(ragError.reason, /检索失败/);
  assert.match(ragError.reason, /Qdrant connection refused/);

  const injectedDecisions = evaluateChapterContextProviderContracts({
    stage: "write",
    chapterOrder: 1,
    contextPackage: { ...basePackage, ragContext: "[RAG-1] 铜座钟停在十二点整" },
    ragDiagnostic: { status: "injected", hitCount: 3 },
  });
  const ragInjected = injectedDecisions.find((item) => item.blockId === "rag_context");
  assert.equal(ragInjected.included, true);
  assert.match(ragInjected.reason, /命中 3 条/);
});

test("volumeChapterList preserves previous_beat_chapters even when required blocks consume budget (#495)", () => {
  const prompt = createVolumeChapterListPrompt(4);
  const hugeRequired = createContextBlock({
    id: "book_contract",
    group: "book_contract",
    priority: 100,
    required: true,
    allowSummary: false,
    content: "完整书稿合同与世界背景。".repeat(1000),
  });
  const previousChapters = createContextBlock({
    id: "previous_beat_chapters",
    group: "previous_beat_chapters",
    priority: 95,
    required: false,
    content: "第3章《归还旧表》：沈默找到周明远修好旧表并当面归还。\n第4章《雨夜来客》：周明远回铺道谢。",
  });

  const selection = selectContextBlocks([hugeRequired, previousChapters], prompt.contextPolicy);
  assert.equal(selection.droppedBlockIds.includes("previous_beat_chapters"), false);
  assert.equal(selection.selectedBlocks.some((block) => block.id === "previous_beat_chapters"), true);
});

test("critical continuity conflict triggers local_window replan while keeping repair eligible (#495)", () => {
  const verdict = projectAcceptance({
    content: "正文内容",
    stage: "accept",
    assessment: {
      status: "repairable",
      score: { coherence: 60, pacing: 80, repetition: 80, engagement: 80, voice: 80, overall: 74 },
      summary: "存在跨章事实矛盾",
      blockingIssues: [{
        severity: "critical",
        category: "continuity",
        code: "continuity_zhou_move",
        evidence: "周家三年前就搬走了",
        fixSuggestion: "与第3-4章周明远出场事实对齐",
      }],
      repairDirectives: [{
        mode: "patch",
        target: "continuity",
        instruction: "删去周明远三年前搬走的矛盾表述",
      }],
      missingObligations: [],
      repairability: "patchable_obligation_gap",
      decisionReason: "关键连续性矛盾需修复",
      riskTags: ["continuity_zhou_move"],
      assetSyncRecommendation: { priority: "high", reason: "连续性修复", requiresFullPayoffReconcile: false },
      continuePolicy: "repair_once",
      continuityChecks: [],
    },
  });

  assert.equal(verdict.replan, "local_window");

  const next = decideNext({
    profile: {
      stages: ["prepare", "draft", "accept", "repair", "verify", "select", "commit", "reconcile"],
      repair: { mode: "light_repair", maxAttempts: 1 },
      outputBudgets: { draft: 4000, accept: 2000, repair: 4000, reconcile: 2000 },
    },
    policy: { blockingAction: "continue_with_warning" },
    unit: {
      unit: { novelId: "n1", chapterId: "c5", order: 5 },
      completed: ["prepare", "draft", "accept"],
      repairAttemptsUsed: 0,
      original: { contentHash: verdict.contentHash, verdict },
    },
  });
  assert.deepEqual(next, { kind: "run_stage", stage: "repair" });
});
