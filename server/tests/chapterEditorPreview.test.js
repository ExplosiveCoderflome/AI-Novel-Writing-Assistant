const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createApp } = require("../dist/app.js");
const {
  DefaultNovelApplicationServices,
} = require("../dist/services/novel/application/NovelApplicationServices.js");
const { NovelChapterEditorService } = require("../dist/services/novel/chapterEditor/NovelChapterEditorService.js");
const { ChapterEditorWorkspaceService } = require("../dist/services/novel/chapterEditor/ChapterEditorWorkspaceService.js");
const { getRegisteredPromptAsset } = require("../dist/prompting/registry.js");

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(address.port);
    });
  });
}

const repairBrief = {
  title: '痛感重复', problemSummary: '六段重复描写相同痛感', whyItMatters: '拖慢进入危机的节奏',
  repairGoal: '压缩重复感受并保留两条关键线索', repairApproach: '合并没有增加信息的感受描写',
  mustPreserve: ['保留黑石裂纹线索', '保留黑丝流入身体的发现'],
};

test('diagnostic revision passes its specific brief into the registered candidate prompt',async()=>{
  let captured;
  const service=new NovelChapterEditorService({loadContext:async()=>createWorkspaceContext()},async input=>{
    captured=input;
    return {output:{candidates:[{label:'紧凑',content:'alpha紧凑'},{label:'克制',content:'alpha克制'}]}};
  });
  const result=await service.previewAiRevision('novel-1','chapter-1',{
    source:'preset',scope:'selection',presetOperation:'compress',repairBrief,
    contentSnapshot:'alpha\n\nbeta',selection:{from:0,to:5,text:'alpha'},
    constraints:{keepFacts:true,keepPov:true,noUnauthorizedSetting:true,preserveCoreInfo:true},
  });
  assert.deepEqual(captured.promptInput.repairBrief,repairBrief);
  assert.equal(getRegisteredPromptAsset(captured.asset.id,captured.asset.version),captured.asset);
  const messages=captured.asset.render(captured.promptInput,{}).map(message=>message.content).join('\n');
  assert.ok(messages.includes(repairBrief.problemSummary));
  assert.ok(messages.includes(repairBrief.repairGoal));
  assert.ok(messages.includes('保留黑石裂纹线索'));
  assert.equal(result.resolvedIntent.editGoal,repairBrief.repairGoal);
  assert.ok(result.resolvedIntent.mustPreserve.includes('保留黑丝流入身体的发现'));
});

test('workspace diagnosis retains AI repair goals, approach and protected information',async()=>{
  const service=new ChapterEditorWorkspaceService({}, {}, async()=>({output:{cards:[{
    ...repairBrief,recommendedAction:'compress',recommendedScope:'selection',paragraphStart:1,paragraphEnd:1,
    severity:'medium',sourceTags:['节奏'],
  }]}}));
  service.loadContext=async()=>createWorkspaceContext();
  const workspace=await service.getWorkspace('novel-1','chapter-1');
  assert.equal(workspace.diagnosticCards[0].repairGoal,repairBrief.repairGoal);
  assert.equal(workspace.diagnosticCards[0].repairApproach,repairBrief.repairApproach);
  assert.deepEqual(workspace.diagnosticCards[0].mustPreserve,repairBrief.mustPreserve);
});

test('registered diagnosis accepts no actionable issues and legacy cards without new repair fields',()=>{
  const asset=getRegisteredPromptAsset('novel.chapter_editor.workspace_diagnosis','v2');
  assert.ok(asset);
  assert.equal(asset.taskType, 'review', 'workspace diagnosis should route to review instead of writer (#761)');
  assert.deepEqual(asset.outputSchema.parse({cards:[]}),{cards:[]});
  assert.doesNotThrow(()=>asset.outputSchema.parse({cards:[{
    title:'旧诊断',problemSummary:'节奏拖慢',whyItMatters:'推进迟缓',recommendedAction:'compress',
    recommendedScope:'selection',severity:'medium',
  }]}));
});

test('workspace diagnosis caches by content+context fingerprint, deduplicates concurrent calls, and honors forceRefresh (#761)', async (t) => {
  const { prisma } = require("../dist/db/prisma.js");
  const checkpointStore = new Map();
  const originalFindUnique = prisma.chapterArtifactSyncCheckpoint.findUnique;
  const originalUpsert = prisma.chapterArtifactSyncCheckpoint.upsert;
  prisma.chapterArtifactSyncCheckpoint.findUnique = async ({ where }) => {
    const key = JSON.stringify(where.novelId_chapterId_contentHash_artifactType_syncMode);
    return checkpointStore.get(key) ?? null;
  };
  prisma.chapterArtifactSyncCheckpoint.upsert = async ({ where, create, update }) => {
    const key = JSON.stringify(where.novelId_chapterId_contentHash_artifactType_syncMode);
    const saved = { status: update.status ?? create.status, metadataJson: update.metadataJson ?? create.metadataJson };
    checkpointStore.set(key, saved);
    return saved;
  };
  t.after(() => {
    prisma.chapterArtifactSyncCheckpoint.findUnique = originalFindUnique;
    prisma.chapterArtifactSyncCheckpoint.upsert = originalUpsert;
  });

  let llmCalls = 0;
  let capturedOptions = null;
  const service = new ChapterEditorWorkspaceService({}, {}, async (input) => {
    llmCalls += 1;
    capturedOptions = input.options;
    await new Promise((resolve) => setTimeout(resolve, 25));
    return {
      output: {
        cards: [{
          ...repairBrief,
          recommendedAction: 'compress',
          recommendedScope: 'selection',
          paragraphStart: 1,
          paragraphEnd: 1,
          severity: 'medium',
          sourceTags: ['节奏'],
        }],
      },
    };
  });
  service.loadContext = async () => createWorkspaceContext();

  // 1. Concurrent opens deduplicate into one single LLM call.
  const [first, concurrent] = await Promise.all([
    service.getWorkspace('novel-1', 'chapter-1'),
    service.getWorkspace('novel-1', 'chapter-1'),
  ]);
  assert.equal(llmCalls, 1);
  assert.equal(first.diagnosticCards.length, 1);
  assert.equal(concurrent.diagnosticCards.length, 1);
  assert.equal(capturedOptions.temperature, 0.2);
  assert.equal(capturedOptions.timeoutMs, 45000);

  // 2. Subsequent open on unchanged chapter hits persistent cache with 0 LLM calls.
  const cached = await service.getWorkspace('novel-1', 'chapter-1');
  assert.equal(llmCalls, 1);
  assert.equal(cached.diagnosticCards[0].repairGoal, repairBrief.repairGoal);
  assert.match(cached.refreshReason, /已复用/);

  // 3. Explicit forceRefresh bypasses cache and invokes LLM once more.
  await service.getWorkspace('novel-1', 'chapter-1', { forceRefresh: true });
  assert.equal(llmCalls, 2);
});

function createWorkspaceContext() {
  return {
    novel: {
      id: "novel-1",
      title: "Test Novel",
      pacePreference: "balanced",
      styleTone: "restrained",
      narrativePov: "third_person",
      emotionIntensity: "medium",
      world: null,
      bookContract: {
        absoluteRedLines: ["不要改主角核心动机"],
      },
      chapters: [{
        id: "chapter-1",
        title: "Test Chapter",
        order: 7,
        content: "alpha\n\nbeta",
        expectation: "push conflict forward",
        updatedAt: new Date().toISOString(),
      }],
    },
    chapter: {
      id: "chapter-1",
      title: "Test Chapter",
      order: 7,
      content: "alpha\n\nbeta",
      expectation: "push conflict forward",
      updatedAt: new Date().toISOString(),
    },
    chapterPlan: {
      id: "plan-1",
      novelId: "novel-1",
      chapterId: "chapter-1",
      parentId: null,
      sourceStateSnapshotId: null,
      level: "chapter",
      planRole: "progress",
      phaseLabel: null,
      title: "Plan",
      objective: "push conflict forward",
      participantsJson: null,
      revealsJson: null,
      riskNotesJson: null,
      mustAdvanceJson: JSON.stringify(["把冲突往前推"]),
      mustPreserveJson: JSON.stringify(["保留主角隐忍感"]),
      sourceIssueIdsJson: null,
      replannedFromPlanId: null,
      hookTarget: "next pressure",
      status: "active",
      externalRef: null,
      rawPlanJson: null,
      scenes: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    auditReports: [{
      id: "report-1",
      novelId: "novel-1",
      chapterId: "chapter-1",
      auditType: "mode_fit",
      overallScore: 80,
      summary: "needs pacing work",
      legacyScoreJson: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      issues: [{
        id: "issue-1",
        reportId: "report-1",
        auditType: "mode_fit",
        severity: "medium",
        code: "mode_fit_pacing_slow",
        description: "pacing is too slow",
        evidence: "The daily activity paragraph runs too long.",
        fixSuggestion: "Compress the routine details and surface pressure earlier.",
        status: "open",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    }],
    latestStateSnapshot: {
      id: "snapshot-1",
      novelId: "novel-1",
      sourceChapterId: "chapter-1",
      summary: null,
      rawStateJson: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      characterStates: [{
        id: "cs-1",
        snapshotId: "snapshot-1",
        characterId: "char-1",
        currentGoal: "stabilize the scene",
        emotion: "tense",
        stressLevel: 3,
        secretExposure: null,
        knownFactsJson: null,
        misbeliefsJson: null,
        summary: "Lin Zhou is trying to stay composed.",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
      relationStates: [],
      informationStates: [],
      foreshadowStates: [{
        id: "fs-1",
        snapshotId: "snapshot-1",
        title: "first crack in routine",
        summary: "Routine pressure is about to break.",
        status: "pending_payoff",
        setupChapterId: "chapter-1",
        payoffChapterId: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    },
    volumes: [{
      id: "volume-1",
      novelId: "novel-1",
      sortOrder: 1,
      title: "第1卷",
      summary: "Volume summary",
      openingHook: null,
      mainPromise: "Main promise",
      primaryPressureSource: null,
      coreSellingPoint: null,
      escalationMode: null,
      protagonistChange: null,
      midVolumeRisk: null,
      climax: null,
      payoffType: null,
      nextVolumeHook: null,
      resetPoint: null,
      openPayoffs: ["身份逆转伏笔"],
      status: "active",
      sourceVersionId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      chapters: [{
        id: "volume-chapter-1",
        volumeId: "volume-1",
        chapterOrder: 7,
        beatKey: null,
        title: "Test Chapter",
        summary: "Push the routine pressure toward visible conflict.",
        purpose: "让底层处境开始显出压迫感",
        exclusiveEvent: null,
        endingState: null,
        nextChapterEntryState: null,
        conflictLevel: null,
        revealLevel: null,
        targetWordCount: null,
        mustAvoid: null,
        taskSheet: null,
        sceneCards: null,
        payoffRefs: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    }],
    normalizedContent: "alpha\n\nbeta",
    paragraphs: [{
      index: 1,
      text: "alpha",
      from: 0,
      to: 5,
    }, {
      index: 2,
      text: "beta",
      from: 7,
      to: 11,
    }],
    styleSummary: "restrained · 视角: third_person · 节奏: balanced · 情绪强度: medium",
    chapterSummary: "The lead braces for the next hit.",
    openAuditIssues: [{
      id: "issue-1",
      reportId: "report-1",
      auditType: "mode_fit",
      severity: "medium",
      code: "mode_fit_pacing_slow",
      description: "pacing is too slow",
      evidence: "The daily activity paragraph runs too long.",
      fixSuggestion: "Compress the routine details and surface pressure earlier.",
      status: "open",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }],
    macroContext: {
      chapterRoleInVolume: "让底层处境开始显出压迫感",
      volumeTitle: "第1卷",
      volumePositionLabel: "本卷第 1 / 1 章",
      volumePhaseLabel: "开卷",
      paceDirective: "整体节奏保持均衡；优先快速立住处境、矛盾与阅读抓手，不宜过早把篇幅耗在静态解释上。",
      chapterMission: "push conflict forward",
      previousChapterBridge: "本章前没有可承接的上一章摘要。",
      nextChapterBridge: "本章后没有可参考的下一章摘要。",
      activePlotThreads: ["把冲突往前推", "身份逆转伏笔"],
      characterStateSummary: "- Lin Zhou is trying to stay composed. / stabilize the scene / tense",
      worldConstraintSummary: "暂无额外世界约束。",
      mustKeepConstraints: ["保留主角隐忍感", "不要改主角核心动机"],
    },
  };
}

test("NovelChapterEditorService previewRewrite returns compatibility payload and passes macro context into prompt input", async () => {
  let capturedPromptInput = null;
  const service = new NovelChapterEditorService(
    {
      loadContext: async () => createWorkspaceContext(),
    },
    async ({ asset, promptInput }) => {
      if (asset.id === "novel.chapter_editor.rewrite_candidates") {
        capturedPromptInput = promptInput;
        return {
          output: {
            macroAlignmentNote: "The revision keeps the chapter aligned with the opening pressure.",
            candidates: [{
              label: "More natural",
              content: "alpha revised",
              summary: "Keep the original intent and make it read more naturally.",
              rationale: "Tighten the sentence while preserving the same pressure.",
              riskNotes: ["Watch the restraint in the next paragraph."],
              semanticTags: ["polish", "voice"],
            }, {
              label: "More restrained",
              content: "alpha compressed",
              summary: "Compress modifiers and keep the scene moving.",
              rationale: "Remove excess phrasing so the paragraph lands faster.",
              semanticTags: ["compress", "retain_info"],
            }],
          },
        };
      }
      throw new Error(`Unexpected asset: ${asset.id}`);
    },
  );

  const result = await service.previewRewrite("novel-1", "chapter-1", {
    operation: "polish",
    contentSnapshot: "alpha\n\nbeta",
    targetRange: {
      from: 0,
      to: 5,
      text: "alpha",
    },
    context: {
      beforeParagraphs: [],
      afterParagraphs: ["beta"],
    },
    chapterContext: {
      goalSummary: "push conflict forward",
      chapterSummary: "the lead braces for the next hit",
      styleSummary: "tight third-person limited, restrained tone",
      characterStateSummary: "Lin Zhou is still holding steady",
      worldConstraintSummary: "do not introduce any new setting rules",
    },
    constraints: {
      keepFacts: true,
      keepPov: true,
      noUnauthorizedSetting: true,
      preserveCoreInfo: true,
    },
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.4,
  });

  assert.equal(result.operation, "polish");
  assert.equal(result.targetRange.text, "alpha");
  assert.equal(result.candidates.length, 2);
  assert.ok(result.activeCandidateId);
  assert.ok(result.candidates[0].diffChunks.some((chunk) => chunk.type !== "equal"));
  assert.equal(capturedPromptInput.selectedText, "alpha");
  assert.equal(capturedPromptInput.scope, "selection");
  assert.ok(capturedPromptInput.macroContextSummary.includes("卷内位置"));
  assert.ok(capturedPromptInput.constraintsText.includes("保留现有剧情事实"));
});

test("NovelChapterEditorService previewAiRevision supports freeform whole-chapter requests", async () => {
  const service = new NovelChapterEditorService(
    {
      loadContext: async () => createWorkspaceContext(),
    },
    async ({ asset }) => {
      if (asset.id === "novel.chapter_editor.user_intent") {
        return {
          output: {
            editGoal: "把整章改得更压抑",
            toneShift: "更克制、更压抑",
            paceAdjustment: "保持推进但压得更紧",
            conflictAdjustment: "让压迫更早浮出",
            emotionAdjustment: "强化压抑感",
            mustPreserve: ["保留当前剧情事实"],
            mustAvoid: ["不要破坏主角隐忍感"],
            strength: "medium",
            reasoningSummary: "用户希望整章更压抑，但不改变事实。",
          },
        };
      }
      if (asset.id === "novel.chapter_editor.rewrite_candidates") {
        return {
          output: {
            macroAlignmentNote: "The rewrite keeps the chapter aligned with the opening pressure.",
            candidates: [{
              label: "更压抑",
              content: "alpha revised\n\nbeta revised",
              summary: "整体压低空气感并提早压迫信号。",
              rationale: "让压抑感从第一段就更稳定地覆盖全章。",
              semanticTags: ["emotion", "pace"],
            }, {
              label: "更克制",
              content: "alpha restrained\n\nbeta restrained",
              summary: "保留信息但整体语气更克制。",
              rationale: "维持原意，只把表达往更压抑的方向推。",
              semanticTags: ["emotion", "voice"],
            }],
          },
        };
      }
      throw new Error(`Unexpected asset: ${asset.id}`);
    },
  );

  const result = await service.previewAiRevision("novel-1", "chapter-1", {
    source: "freeform",
    scope: "chapter",
    instruction: "把这一章整体改得更压抑，但别改剧情事实。",
    contentSnapshot: "alpha\n\nbeta",
    constraints: {
      keepFacts: true,
      keepPov: true,
      noUnauthorizedSetting: true,
      preserveCoreInfo: true,
    },
  });

  assert.equal(result.scope, "chapter");
  assert.equal(result.targetRange.from, 0);
  assert.equal(result.targetRange.text, "alpha\n\nbeta");
  assert.equal(result.candidates.length, 2);
  assert.equal(result.resolvedIntent.editGoal, "把整章改得更压抑");
  assert.ok(result.macroAlignmentNote.includes("opening pressure"));
});

test("NovelChapterEditorService previewCursorContinuation preserves the cursor and creates insertion diffs", async () => {
  let capturedPromptInput = null;
  const service = new NovelChapterEditorService(
    {
      loadContext: async () => createWorkspaceContext(),
    },
    async ({ asset, promptInput }) => {
      assert.equal(asset.id, "novel.chapter_editor.continue_preview");
      capturedPromptInput = promptInput;
      return {
        output: {
          macroAlignmentNote: "让场景压力继续向前推进。",
          candidates: [
            {
              label: "直接推进",
              content: "门外忽然传来三下敲门声。",
              summary: "用外部动静打破僵持。",
              rationale: "让冲突在当前场景内自然升级。",
              semanticTags: ["推进冲突"],
            },
            {
              label: "克制过渡",
              content: "他还没想好下一句话，门外便传来三下敲门声。",
              summary: "先保留人物犹豫，再引入压力。",
              rationale: "承接人物当前的隐忍状态。",
              semanticTags: ["过渡"],
            },
          ],
        },
      };
    },
  );

  const result = await service.previewCursorContinuation("novel-1", "chapter-1", {
    operation: "conflict",
    contentSnapshot: "alpha\n\nbeta",
    cursorOffset: 5,
    context: {
      beforeParagraphs: [],
      afterParagraphs: ["beta"],
    },
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.5,
  });

  assert.equal(result.operation, "conflict");
  assert.deepEqual(result.targetRange, { from: 5, to: 5, text: "" });
  assert.equal(result.candidates.length, 2);
  assert.ok(result.candidates[0].diffChunks.some((chunk) => chunk.type === "insert"));
  assert.equal(capturedPromptInput.operation, "conflict");
  assert.equal(capturedPromptInput.afterParagraphs[0], "beta");
});

test("ChapterEditorWorkspaceService maps diagnosis paragraphs into anchor ranges", async (t) => {
  const { prisma } = require("../dist/db/prisma.js");
  const { StyleBindingService } = require("../dist/services/styleEngine/StyleBindingService.js");
  const original = prisma.manuscriptProject.findUnique;
  prisma.manuscriptProject.findUnique = async () => null;
  t.after(() => { prisma.manuscriptProject.findUnique = original; });
  t.mock.method(StyleBindingService.prototype, "resolveForGeneration", async () => null);
  const workspaceService = new ChapterEditorWorkspaceService(
    {
      getNovelById: async () => createWorkspaceContext().novel,
      getChapterPlan: async () => createWorkspaceContext().chapterPlan,
      listChapterAuditReports: async () => createWorkspaceContext().auditReports,
      getLatestStateSnapshot: async () => createWorkspaceContext().latestStateSnapshot,
    },
    {
      getVolumes: async () => ({ volumes: createWorkspaceContext().volumes }),
    },
    async () => ({
      output: {
        cards: [{
          title: "节奏拖慢",
          problemSummary: "第一段的静态描述过长，压住了推进。",
          whyItMatters: "如果这里不收紧，读者会更晚进入压迫线。",
          recommendedAction: "compress",
          recommendedScope: "selection",
          paragraphStart: 1,
          paragraphEnd: 1,
          severity: "medium",
          sourceTags: ["节奏", "推进"],
        }],
        recommendedTask: {
          title: "先压紧第一段",
          summary: "先把第一段压紧，让压迫更早浮出来。",
          recommendedAction: "compress",
          recommendedScope: "selection",
          paragraphStart: 1,
          paragraphEnd: 1,
        },
      },
    }),
  );

  const workspace = await workspaceService.getWorkspace("novel-1", "chapter-1");

  assert.equal(workspace.diagnosticCards.length, 1);
  assert.deepEqual(workspace.diagnosticCards[0].anchorRange, { from: 0, to: 5 });
  assert.equal(workspace.recommendedTask.paragraphLabel, "P1");
  assert.ok(workspace.macroContext.paceDirective.includes("抓手"));
});

test("GET workspace and POST ai-revision-preview routes return the new editor payloads", async () => {
  const originalWorkspaceMethod = DefaultNovelApplicationServices.prototype.getChapterEditorWorkspace;
  const originalRevisionMethod = DefaultNovelApplicationServices.prototype.previewChapterAiRevision;
  let receivedRevisionPayload;
  DefaultNovelApplicationServices.prototype.getChapterEditorWorkspace = async () => ({
    chapterMeta: {
      chapterId: "chapter-1",
      order: 1,
      title: "Test Chapter",
      wordCount: 1234,
      openIssueCount: 2,
      styleSummary: "restrained",
      updatedAt: new Date().toISOString(),
    },
    macroContext: {
      chapterRoleInVolume: "负责建立局面",
      volumeTitle: "第1卷",
      volumePositionLabel: "本卷第 1 / 10 章",
      volumePhaseLabel: "开卷",
      paceDirective: "优先立住冲突。",
      chapterMission: "建立压迫",
      previousChapterBridge: "无",
      nextChapterBridge: "铺向下一章的第一次反击",
      activePlotThreads: ["底层处境", "身份逆转伏笔"],
      characterStateSummary: "主角在忍",
      worldConstraintSummary: "不要新增设定",
      mustKeepConstraints: ["保持当前事实"],
    },
    diagnosticCards: [{
      id: "card-1",
      title: "节奏拖慢",
      problemSummary: "第一段略慢。",
      whyItMatters: "会拖住读者进入主冲突。",
      recommendedAction: "compress",
      recommendedScope: "selection",
      anchorRange: { from: 0, to: 5 },
      paragraphLabel: "P1",
      severity: "medium",
      sourceTags: ["节奏"],
    }],
    recommendedTask: {
      title: "先压紧第一段",
      summary: "先把第一段压紧。",
      recommendedAction: "compress",
      recommendedScope: "selection",
      anchorRange: { from: 0, to: 5 },
      paragraphLabel: "P1",
    },
    refreshReason: "已基于本章内容实时生成修文建议。",
  });
  DefaultNovelApplicationServices.prototype.previewChapterAiRevision = async (_novelId, _chapterId, payload) => {
    receivedRevisionPayload = payload;
    return {
    sessionId: "session-1",
    scope: payload.scope,
    resolvedIntent: {
      editGoal: "更压抑",
      toneShift: "更克制",
      paceAdjustment: "更紧",
      conflictAdjustment: "更早浮出",
      emotionAdjustment: "更压抑",
      mustPreserve: ["保留当前事实"],
      mustAvoid: ["不要破坏人设"],
      strength: "medium",
      reasoningSummary: "按用户要求执行。",
    },
    targetRange: payload.selection ?? { from: 0, to: 11, text: "alpha\n\nbeta" },
    macroAlignmentNote: "与本章/本卷目标保持一致。",
    candidates: [{
      id: "candidate-1",
      label: "更压抑",
      content: "alpha revised",
      summary: "让压抑感更早浮出。",
      rationale: "通过压缩和重心前移，让压迫更早可感。",
      riskNotes: ["注意下一段承接。"],
      semanticTags: ["emotion"],
      diffChunks: [
        { id: "chunk-1", type: "delete", text: "alpha" },
        { id: "chunk-2", type: "insert", text: "alpha revised" },
      ],
    }, {
      id: "candidate-2",
      label: "更克制",
      content: "alpha restrained",
      summary: "保留信息但收紧表达。",
      rationale: "把表达压得更稳，不改变事实。",
      semanticTags: ["voice"],
      diffChunks: [
        { id: "chunk-1", type: "delete", text: "alpha" },
        { id: "chunk-2", type: "insert", text: "alpha restrained" },
      ],
    }],
    activeCandidateId: "candidate-1",
    };
  };

  const app = createApp();
  const server = http.createServer(app);
  const port = await listen(server);

  try {
    const workspaceResponse = await fetch(`http://127.0.0.1:${port}/api/novels/novel-1/chapters/chapter-1/editor/workspace`);
    assert.equal(workspaceResponse.status, 200);
    const workspacePayload = await workspaceResponse.json();
    assert.equal(workspacePayload.success, true);
    assert.equal(workspacePayload.data.diagnosticCards.length, 1);

    const revisionResponse = await fetch(`http://127.0.0.1:${port}/api/novels/novel-1/chapters/chapter-1/editor/ai-revision-preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        source: "freeform",
        scope: "chapter",
        instruction: "把这一章整体改得更压抑，但别改剧情事实。",
        repairBrief,
        contentSnapshot: "alpha\n\nbeta",
        constraints: {
          keepFacts: true,
          keepPov: true,
          noUnauthorizedSetting: true,
          preserveCoreInfo: true,
        },
      }),
    });

    assert.equal(revisionResponse.status, 200);
    const revisionPayload = await revisionResponse.json();
    assert.equal(revisionPayload.success, true);
    assert.equal(revisionPayload.data.scope, "chapter");
    assert.equal(revisionPayload.data.candidates.length, 2);
    assert.deepEqual(receivedRevisionPayload.repairBrief, repairBrief);
  } finally {
    DefaultNovelApplicationServices.prototype.getChapterEditorWorkspace = originalWorkspaceMethod;
    DefaultNovelApplicationServices.prototype.previewChapterAiRevision = originalRevisionMethod;
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

for (const explicit of [false, true]) {
  test(`chapter editor uses ${explicit ? "explicit model" : "writer routing"} for intent, rewrite and continuation`, async (t) => {
    require("./fixtures/compatibilitySettings.cjs");
    const { prisma } = require("../dist/db/prisma.js");
    const { resolveLLMClientOptions, setProviderSecretCache } = require("../dist/llm/factory.js");
    const original = prisma.modelRouteConfig.findUnique;
    prisma.modelRouteConfig.findUnique = async () => ({ provider:"custom_writer_fixture", model:"writer-model", temperature:0.3 });
    t.after(() => { prisma.modelRouteConfig.findUnique = original; });
    for (const provider of ["custom_writer_fixture", "custom_selected_fixture"]) {
      setProviderSecretCache(provider, { key:"fixture", model:"selected-model", baseURL:"http://127.0.0.1:1/v1" });
      t.after(() => setProviderSecretCache(provider, null));
    }
    const calls = [];
    const service = new NovelChapterEditorService({ loadContext:async () => createWorkspaceContext() }, async ({asset, options}) => {
      assert.equal(options.provider, explicit ? "custom_selected_fixture" : undefined);
      const resolved = await resolveLLMClientOptions(options.provider, { ...options, taskType:asset.taskType });
      assert.equal(resolved.provider, explicit ? "custom_selected_fixture" : "custom_writer_fixture");
      assert.equal(resolved.model, explicit ? "selected-model" : "writer-model");
      calls.push(asset.id);
      if (asset.id.endsWith("user_intent")) return { output:{ editGoal:"tighten",toneShift:"same",paceAdjustment:"faster",conflictAdjustment:"same",emotionAdjustment:"same",mustPreserve:[],mustAvoid:[],strength:"medium",reasoningSummary:"fixture" } };
      return { output:{ macroAlignmentNote:"fixture", candidates:[{label:"A",content:"changed text",summary:"fixture",rationale:"fixture",semanticTags:[]},{label:"B",content:"another version",summary:"fixture",rationale:"fixture",semanticTags:[]}] } };
    });
    const selection = explicit ? {provider:"custom_selected_fixture",model:"selected-model"} : {};
    await service.previewAiRevision("novel-1", "chapter-1", { ...selection, source:"freeform",scope:"selection",instruction:"tighten",contentSnapshot:"alpha\n\nbeta",selection:{from:0,to:5,text:"alpha"},constraints:{keepFacts:true,keepPov:true,noUnauthorizedSetting:true,preserveCoreInfo:true} });
    await service.previewCursorContinuation("novel-1", "chapter-1", { ...selection, operation:"continue",contentSnapshot:"alpha\n\nbeta",cursorOffset:5,context:{beforeParagraphs:["alpha"],afterParagraphs:["beta"]} });
    assert.equal(calls.length, 3);
  });
}


test("workspace diagnosis uses the configured writer route without a fixed provider", async (t) => {
  require("./fixtures/compatibilitySettings.cjs");
  const { prisma } = require("../dist/db/prisma.js");
  const { resolveLLMClientOptions, setProviderSecretCache } = require("../dist/llm/factory.js");
  const original = prisma.modelRouteConfig.findUnique;
  prisma.modelRouteConfig.findUnique = async () => ({
    provider: "custom_diagnosis_fixture", model: "diagnosis-model", temperature: 0.3,
  });
  t.after(() => { prisma.modelRouteConfig.findUnique = original; });
  setProviderSecretCache("custom_diagnosis_fixture", { key: "fixture", model: "default-model", baseURL: "http://127.0.0.1:1/v1" });
  t.after(() => setProviderSecretCache("custom_diagnosis_fixture", null));
  let calls = 0;
  const service = new ChapterEditorWorkspaceService({}, {}, async ({ asset, options }) => {
    assert.equal(options.provider, undefined);
    const resolved = await resolveLLMClientOptions(options.provider, { ...options, taskType: asset.taskType });
    assert.equal(resolved.provider, "custom_diagnosis_fixture");
    assert.equal(resolved.model, "diagnosis-model");
    calls++;
    return { output: { cards: [] } };
  });
  service.loadContext = async () => createWorkspaceContext();
  const workspace = await service.getWorkspace("novel-1", "chapter-1");
  assert.equal(calls, 1);
  assert.deepEqual(workspace.diagnosticCards, []);
  assert.match(workspace.refreshReason, /实时生成/);
});

test("chapter editor routes map missing resources to 404 and empty rewrite-preview to 400 (#491)", async () => {
  const { createApp } = require("../dist/app.js");
  const { DefaultNovelApplicationServices } = require("../dist/services/novel/application/NovelApplicationServices.js");
  const { AppError } = require("../dist/middleware/errorHandler.js");

  const originalWorkspace = DefaultNovelApplicationServices.prototype.getChapterEditorWorkspace;
  const originalRewrite = DefaultNovelApplicationServices.prototype.previewChapterRewrite;
  const originalDelete = DefaultNovelApplicationServices.prototype.deleteChapter;

  DefaultNovelApplicationServices.prototype.getChapterEditorWorkspace = async (novelId, chapterId) => {
    if (novelId === "missing-novel") {
      throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
    }
    throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
  };
  DefaultNovelApplicationServices.prototype.previewChapterRewrite = async (novelId, chapterId, body) => {
    const editorService = new NovelChapterEditorService({
      loadContext: async () => createWorkspaceContext({ content: "" }),
    });
    return editorService.previewRewrite(novelId, chapterId, body);
  };
  DefaultNovelApplicationServices.prototype.deleteChapter = async (_novelId, chapterId) => {
    if (chapterId === "missing") {
      throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
    }
    throw new AppError("只能移除尚未进入写作或规划流程的空白手动章节。", 409, {
      uiMessage: { key: "serviceErrors:onlyBlankManualChaptersCanBeRemoved" },
    });
  };

  const app = createApp();
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();

  try {
    const missingNovelRes = await fetch(`http://127.0.0.1:${port}/api/novels/missing-novel/chapters/ch-1/editor/workspace`);
    assert.equal(missingNovelRes.status, 404);
    const missingNovelBody = await missingNovelRes.json();
    assert.equal(missingNovelBody.error, "小说不存在。");

    const missingChapterRes = await fetch(`http://127.0.0.1:${port}/api/novels/novel-1/chapters/missing-ch/editor/workspace`);
    assert.equal(missingChapterRes.status, 404);
    const missingChapterBody = await missingChapterRes.json();
    assert.equal(missingChapterBody.error, "章节不存在。");

    const emptyRewriteRes = await fetch(`http://127.0.0.1:${port}/api/novels/novel-1/chapters/ch-empty/editor/rewrite-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        operation: "polish",
        contentSnapshot: "",
        targetRange: { from: 0, to: 1, text: "测" },
        context: { beforeParagraphs: [], afterParagraphs: [] },
        chapterContext: {},
        constraints: { keepFacts: true, keepPov: true, noUnauthorizedSetting: true, preserveCoreInfo: true },
      }),
    });
    assert.equal(emptyRewriteRes.status, 400);
    const emptyRewriteBody = await emptyRewriteRes.json();
    assert.match(emptyRewriteBody.error, /当前章节正文为空/);

    const deleteMissingRes = await fetch(`http://127.0.0.1:${port}/api/novels/novel-1/chapters/missing`, { method: "DELETE" });
    assert.equal(deleteMissingRes.status, 404);

    const deleteRejectedRes = await fetch(`http://127.0.0.1:${port}/api/novels/novel-1/chapters/non-empty`, { method: "DELETE" });
    assert.equal(deleteRejectedRes.status, 409);
    const deleteRejectedBody = await deleteRejectedRes.json();
    assert.match(deleteRejectedBody.error, /空白手动章节/);
  } finally {
    DefaultNovelApplicationServices.prototype.getChapterEditorWorkspace = originalWorkspace;
    DefaultNovelApplicationServices.prototype.previewChapterRewrite = originalRewrite;
    DefaultNovelApplicationServices.prototype.deleteChapter = originalDelete;
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
