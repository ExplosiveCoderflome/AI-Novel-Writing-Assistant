const test = require("node:test");
const assert = require("node:assert/strict");
const { buildAdaptationCarryover } = require("./fixtures/adaptationCarryover.cjs");

const promptRunner = require("../dist/prompting/core/promptRunner.js");
const {
  generateBeatChunkedChapterList,
} = require("../dist/services/novel/volume/volumeChapterListGeneration.js");
const {
  mergeChapterList,
} = require("../dist/services/novel/volume/volumeGenerationHelpers.js");
const {
  buildVolumeWorkspaceDocument,
} = require("../dist/services/novel/volume/volumeWorkspaceDocument.js");
const {
  resolveStructuredOutlineRecoveryCursor,
} = require("../dist/services/novel/director/recovery/novelDirectorStructuredOutlineRecovery.js");

function createChapter(input) {
  return {
    id: input.id,
    volumeId: "volume-1",
    chapterOrder: input.chapterOrder,
    beatKey: input.beatKey ?? null,
    title: input.title,
    summary: input.summary,
    purpose: input.purpose ?? null,
    conflictLevel: input.conflictLevel ?? null,
    revealLevel: input.revealLevel ?? null,
    targetWordCount: input.targetWordCount ?? null,
    mustAvoid: input.mustAvoid ?? null,
    taskSheet: input.taskSheet ?? null,
    sceneCards: input.sceneCards ?? null,
    payoffRefs: input.payoffRefs ?? [],
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

function createDocument() {
  return buildVolumeWorkspaceDocument({
    novelId: "novel-1",
    volumes: [
      {
        id: "volume-1",
        novelId: "novel-1",
        sortOrder: 1,
        title: "第一卷",
        summary: "卷摘要",
        openingHook: "开卷抓手",
        mainPromise: "主承诺",
        primaryPressureSource: "压力源",
        coreSellingPoint: "核心卖点",
        escalationMode: "升级方式",
        protagonistChange: "主角变化",
        midVolumeRisk: "中段风险",
        climax: "高潮",
        payoffType: "兑现类型",
        nextVolumeHook: "下卷钩子",
        resetPoint: null,
        openPayoffs: [],
        status: "active",
        sourceVersionId: null,
        chapters: [
          createChapter({
            id: "chapter-1",
            chapterOrder: 1,
            beatKey: "open_hook",
            title: "旧开卷一",
            summary: "旧开卷摘要一",
            purpose: "保留旧 purpose 1",
          }),
          createChapter({
            id: "chapter-2",
            chapterOrder: 2,
            beatKey: "open_hook",
            title: "旧开卷二",
            summary: "旧开卷摘要二",
            purpose: "保留旧 purpose 2",
          }),
          createChapter({
            id: "chapter-3",
            chapterOrder: 3,
            beatKey: "midpoint_turn",
            title: "旧转向一",
            summary: "旧转向摘要一",
            purpose: "保留旧 purpose 3",
          }),
          createChapter({
            id: "chapter-4",
            chapterOrder: 4,
            beatKey: "midpoint_turn",
            title: "旧转向二",
            summary: "旧转向摘要二",
            purpose: "保留旧 purpose 4",
          }),
        ],
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      },
    ],
    beatSheets: [
      {
        volumeId: "volume-1",
        volumeSortOrder: 1,
        status: "generated",
        beats: [
          {
            key: "open_hook",
            label: "开卷抓手",
            summary: "先把局势危险钉死。",
            chapterSpanHint: "1-2章",
            mustDeliver: ["压迫感"],
          },
          {
            key: "midpoint_turn",
            label: "中段转向",
            summary: "让局势方向发生变化。",
            chapterSpanHint: "3-4章",
            mustDeliver: ["转向"],
          },
        ],
      },
    ],
  });
}

test("mergeChapterList writes explicit beat keys for full-volume beat blocks", () => {
  const document = createDocument();
  const merged = mergeChapterList(
    document,
    "volume-1",
    document.beatSheets[0],
    [
      {
        beatKey: "open_hook",
        beatLabel: "开卷抓手",
        chapterCount: 2,
        chapters: [
          { beatKey: "open_hook", title: "新的开卷一", summary: "新的开卷摘要一" },
          { beatKey: "open_hook", title: "新的开卷二", summary: "新的开卷摘要二" },
        ],
      },
      {
        beatKey: "midpoint_turn",
        beatLabel: "中段转向",
        chapterCount: 2,
        chapters: [
          { beatKey: "midpoint_turn", title: "新的转向一", summary: "新的转向摘要一" },
          { beatKey: "midpoint_turn", title: "新的转向二", summary: "新的转向摘要二" },
        ],
      },
    ],
  );

  const chapters = merged.volumes[0].chapters;
  assert.equal(chapters.length, 4);
  assert.deepEqual(chapters.map((chapter) => chapter.beatKey), ["open_hook", "open_hook", "midpoint_turn", "midpoint_turn"]);
  assert.equal(chapters[0].purpose, "保留旧 purpose 1");
  assert.equal(chapters[2].title, "新的转向一");
});

test("mergeChapterList single-beat mode only replaces the targeted beat block", () => {
  const document = createDocument();
  const merged = mergeChapterList(
    document,
    "volume-1",
    document.beatSheets[0],
    [
      {
        beatKey: "midpoint_turn",
        beatLabel: "中段转向",
        chapterCount: 2,
        chapters: [
          { beatKey: "midpoint_turn", title: "重写转向一", summary: "重写转向摘要一" },
          { beatKey: "midpoint_turn", title: "重写转向二", summary: "重写转向摘要二" },
        ],
      },
    ],
    {
      generationMode: "single_beat",
      targetBeatKey: "midpoint_turn",
    },
  );

  const chapters = merged.volumes[0].chapters;
  assert.equal(chapters.length, 4);
  assert.equal(chapters[0].title, "旧开卷一");
  assert.equal(chapters[1].title, "旧开卷二");
  assert.equal(chapters[2].title, "重写转向一");
  assert.equal(chapters[3].title, "重写转向二");
  assert.equal(chapters[2].purpose, "保留旧 purpose 3");
});

test("mergeChapterList full-volume resume preserves completed prefix beats", () => {
  const document = createDocument();
  const merged = mergeChapterList(
    document,
    "volume-1",
    document.beatSheets[0],
    [
      {
        beatKey: "midpoint_turn",
        beatLabel: "中段转向",
        chapterCount: 2,
        chapters: [
          { beatKey: "midpoint_turn", title: "续跑转向一", summary: "续跑转向摘要一" },
          { beatKey: "midpoint_turn", title: "续跑转向二", summary: "续跑转向摘要二" },
        ],
      },
    ],
    {
      generationMode: "full_volume",
      resumeFromBeatKey: "midpoint_turn",
    },
  );

  const chapters = merged.volumes[0].chapters;
  assert.equal(chapters.length, 4);
  assert.equal(chapters[0].title, "旧开卷一");
  assert.equal(chapters[1].title, "旧开卷二");
  assert.equal(chapters[2].title, "续跑转向一");
  assert.equal(chapters[3].title, "续跑转向二");
  assert.equal(chapters[0].purpose, "保留旧 purpose 1");
});

test("single-beat generation does not repeat completed beat titles in locked context", async () => {
  const document = createDocument();
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  let receivedPromptInput = null;

  promptRunner.runStructuredPrompt = async ({ promptInput }) => {
    receivedPromptInput = promptInput;
    return {
      output: {
        beatKey: "midpoint_turn",
        beatLabel: "中段转向",
        chapterCount: 2,
        chapters: [
          { beatKey: "midpoint_turn", title: "转折逼近", summary: "主角面对新局面，必须改变原有判断。" },
          { beatKey: "midpoint_turn", title: "退路封死", summary: "新的压力落地，迫使主角进入下一阶段。" },
        ],
      },
    };
  };

  try {
    await generateBeatChunkedChapterList({
      document,
      novel: {
        title: "测试小说", description: null, targetAudience: null, bookSellingPoint: null, competingFeel: null,
        first30ChapterPromise: null, commercialTagsJson: null, estimatedChapterCount: 4, narrativePov: null,
        pacePreference: null, emotionIntensity: null, storyModePromptBlock: null, genre: null, characters: [],
      },
      workspace: { ...document, workspaceVersion: "v2", readiness: {} },
      storyMacroPlan: null,
      options: { targetVolumeId: "volume-1", generationMode: "single_beat", targetBeatKey: "midpoint_turn" },
      notifyPhase: async () => {},
    });

    assert.match(receivedPromptInput.previousBeatChapterSummary, /旧开卷一/);
    assert.equal(receivedPromptInput.preservedBeatChapterSummary, "none");
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test('V2 sends each beat its opening directions and saves cast schedules in the same calls',async()=>{
  const document=createDocument();
  document.volumes[0].chapters=[];
  const original=promptRunner.runStructuredPrompt;
  let calls=0;
  promptRunner.runStructuredPrompt=async({asset,promptInput,contextBlocks})=>{
    calls++;
    assert.equal(asset.version,'v10');
    const carryover = contextBlocks.find(block => block.id === "adaptation_carryover").content;
    if (promptInput.targetBeat.key === "open_hook") {
      assert.match(carryover, /第1章[^\n]+\n第2章/);
      assert.doesNotMatch(carryover, /第3章开篇方向/);
    } else {
      assert.match(carryover, /第3章开篇方向/);
      assert.doesNotMatch(carryover, /第[12]章开篇方向/);
    }
    return {output:asset.outputSchema.parse({beatKey:promptInput.targetBeat.key,beatLabel:promptInput.targetBeat.label,
      chapterCount:promptInput.targetBeatChapterCount,chapters:Array.from({length:promptInput.targetBeatChapterCount},(_,i)=>({
        title:(promptInput.targetBeat.key==='open_hook'?'药铺开门':'医馆封门')+i,summary:'青禾主动选择救治伤者，打破官差追捕的僵局并承担药方暴露的代价。',
        beatKey:promptInput.targetBeat.key,plannedCharacterIds:i===0?['qing']:[],
      }))})};
  };
  try{
    const result=await generateBeatChunkedChapterList({document,
      novel:{title:'测试',estimatedChapterCount:4,characters:[{id:'qing',name:'青禾',role:'主角'}],
        creativeCarryoverContract:buildAdaptationCarryover()},
      workspace:{...document,workspaceVersion:'v2',readiness:{}},storyMacroPlan:null,
      options:{targetVolumeId:'volume-1',generationMode:'full_volume',entrypoint:'director_next'},notifyPhase:async()=>{}});
    assert.equal(calls,2,'two beats use only the original two split requests');
    assert.deepEqual(result.mergedDocument.volumes[0].chapters.map(c=>c.plannedCharacterIds),[['qing'],[],['qing'],[]]);
  }finally{promptRunner.runStructuredPrompt=original;}
});

test("planning a later volume does not reuse opening directions while the first volume is partially saved", async t => {
  const document = createDocument();
  const [firstVolume] = document.volumes;
  firstVolume.chapters = firstVolume.chapters.slice(0, 2);
  document.volumes.push({ ...firstVolume, id: "volume-2", sortOrder: 2, title: "第二卷", chapters: [] });
  document.beatSheets.push({ ...document.beatSheets[0], volumeId: "volume-2", volumeSortOrder: 2 });
  const invoke = t.mock.method(promptRunner, "runStructuredPrompt", async ({ promptInput, contextBlocks }) => {
    const content = contextBlocks.find(block => block.id === "adaptation_carryover").content;
    assert.match(content, /章节钩子/);
    assert.doesNotMatch(content, /开篇方向/);
    return { output: {
      beatKey: promptInput.targetBeat.key,
      beatLabel: promptInput.targetBeat.label,
      chapterCount: 2,
      chapters: ["货仓夜巡", "粮票对账"].map(title => ({ title, summary: "追查走私。", beatKey: promptInput.targetBeat.key })),
    } };
  });
  await generateBeatChunkedChapterList({
    document,
    workspace: { ...document, workspaceVersion: "v2", readiness: {} },
    novel: { title: "测试", estimatedChapterCount: 8, characters: [], creativeCarryoverContract: buildAdaptationCarryover() },
    storyMacroPlan: null,
    options: { targetVolumeId: "volume-2", generationMode: "single_beat", targetBeatKey: "open_hook" },
    notifyPhase: async () => {},
  });
  assert.equal(invoke.mock.callCount(), 1);
});

test("single-beat generation rejects a title copied from a completed beat before persistence", async () => {
  const document = createDocument();
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  let intermediateDocumentCount = 0;

  promptRunner.runStructuredPrompt = async () => ({
    output: {
      beatKey: "midpoint_turn",
      beatLabel: "中段转向",
      chapterCount: 2,
      chapters: [
        { beatKey: "midpoint_turn", title: "旧开卷一", summary: "错误地复述了已有章节标题。" },
        { beatKey: "midpoint_turn", title: "退路封死", summary: "新的压力落地，迫使主角进入下一阶段。" },
      ],
    },
  });

  try {
    await assert.rejects(() => generateBeatChunkedChapterList({
      document,
      novel: {
        title: "测试小说", description: null, targetAudience: null, bookSellingPoint: null, competingFeel: null,
        first30ChapterPromise: null, commercialTagsJson: null, estimatedChapterCount: 4, narrativePov: null,
        pacePreference: null, emotionIntensity: null, storyModePromptBlock: null, genre: null, characters: [],
      },
      workspace: { ...document, workspaceVersion: "v2", readiness: {} },
      storyMacroPlan: null,
      options: { targetVolumeId: "volume-1", generationMode: "single_beat", targetBeatKey: "midpoint_turn" },
      notifyPhase: async () => {},
      notifyIntermediateDocument: async () => { intermediateDocumentCount += 1; },
    }), /章节标题出现重复：旧开卷一/);
    assert.equal(intermediateDocumentCount, 0);
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("generateBeatChunkedChapterList skips full-volume regeneration when all beats are already complete", async () => {
  const document = createDocument();
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  let promptCallCount = 0;
  const notifyCalls = [];

  promptRunner.runStructuredPrompt = async () => {
    promptCallCount += 1;
    throw new Error("should not generate chapter list again");
  };

  try {
    const result = await generateBeatChunkedChapterList({
      document,
      novel: {
        title: "测试小说",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        estimatedChapterCount: 4,
        narrativePov: null,
        pacePreference: null,
        emotionIntensity: null,
        storyModePromptBlock: null,
        genre: null,
        characters: [],
      },
      workspace: {
        ...document,
        workspaceVersion: "v2",
        readiness: {},
      },
      storyMacroPlan: null,
      options: {
        targetVolumeId: "volume-1",
        generationMode: "full_volume",
      },
      notifyPhase: async (label) => {
        notifyCalls.push(label);
      },
    });

    assert.equal(promptCallCount, 0);
    assert.deepEqual(notifyCalls, []);
    assert.deepEqual(result.mergedDocument.volumes[0].chapters, document.volumes[0].chapters);
    assert.deepEqual(result.mergedWorkspace.volumes[0].chapters, document.volumes[0].chapters);
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("explicit estimated chapter count constrains a larger saved beat sheet", async () => {
  const document = createDocument();
  document.volumes[0].chapters = [];
  document.beatSheets[0].beats = [
    {
      key: "open_hook",
      label: "开卷抓手",
      summary: "先把局势危险钉死。",
      chapterSpanHint: "1-26章",
      mustDeliver: ["压迫感"],
    },
    {
      key: "midpoint_turn",
      label: "中段转向",
      summary: "让局势方向发生变化。",
      chapterSpanHint: "27-52章",
      mustDeliver: ["转向"],
    },
  ];
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  const targetBeatChapterCounts = [];

  promptRunner.runStructuredPrompt = async ({ asset, promptInput }) => {
    targetBeatChapterCounts.push(promptInput.targetBeatChapterCount);
    return {
      output: asset.outputSchema.parse({
        beatKey: promptInput.targetBeat.key,
        beatLabel: promptInput.targetBeat.label,
        chapterCount: promptInput.targetBeatChapterCount,
        chapters: Array.from({ length: promptInput.targetBeatChapterCount }, (_, index) => ({
          beatKey: promptInput.targetBeat.key,
          title: `${promptInput.targetBeat.key === "open_hook" ? "信号灯亮起" : "闸门落下"}${index + 1}`,
          summary: "林远主动核对信号记录，逼出关键破绽并承担暴露行踪的代价。",
        })),
      }),
    };
  };

  try {
    const result = await generateBeatChunkedChapterList({
      document,
      novel: {
        title: "测试小说",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        estimatedChapterCount: 52,
        narrativePov: null,
        pacePreference: null,
        emotionIntensity: null,
        storyModePromptBlock: null,
        genre: null,
        characters: [],
      },
      workspace: {
        ...document,
        workspaceVersion: "v2",
        readiness: {},
      },
      storyMacroPlan: null,
      options: {
        targetVolumeId: "volume-1",
        generationMode: "full_volume",
        estimatedChapterCount: 6,
      },
      notifyPhase: async () => {},
    });

    assert.deepEqual(targetBeatChapterCounts, [3, 3]);
    assert.equal(result.mergedDocument.volumes[0].chapters.length, 6);
    assert.deepEqual(
      result.mergedDocument.volumes[0].chapters.map((chapter) => chapter.beatKey),
      ["open_hook", "open_hook", "open_hook", "midpoint_turn", "midpoint_turn", "midpoint_turn"],
    );
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("generateBeatChunkedChapterList rejects beat sheets that cover far fewer chapters than the budget target", async () => {
  const document = buildVolumeWorkspaceDocument({
    ...createDocument(),
    volumes: [
      {
        ...createDocument().volumes[0],
        chapters: Array.from({ length: 53 }, (_, index) => createChapter({
          id: `volume-1-chapter-${index + 1}`,
          chapterOrder: index + 1,
          beatKey: "open_hook",
          title: `第一卷第${index + 1}章`,
          summary: `第一卷第${index + 1}章摘要`,
        })),
      },
      {
        ...createDocument().volumes[0],
        id: "volume-2",
        sortOrder: 2,
        title: "第二卷",
        chapters: [],
      },
      ...Array.from({ length: 6 }, (_, index) => ({
        ...createDocument().volumes[0],
        id: `volume-${index + 3}`,
        sortOrder: index + 3,
        title: `第${index + 3}卷`,
        chapters: [],
      })),
    ],
    beatSheets: [
      {
        volumeId: "volume-2",
        volumeSortOrder: 2,
        status: "generated",
        beats: [
          { key: "b1", label: "开局", summary: "开局", chapterSpanHint: "1章", mustDeliver: ["开局"] },
          { key: "b2", label: "推进", summary: "推进", chapterSpanHint: "2章", mustDeliver: ["推进"] },
          { key: "b3", label: "转向", summary: "转向", chapterSpanHint: "3-4章", mustDeliver: ["转向"] },
          { key: "b4", label: "挤压", summary: "挤压", chapterSpanHint: "5章", mustDeliver: ["挤压"] },
          { key: "b5", label: "高潮", summary: "高潮", chapterSpanHint: "6章", mustDeliver: ["高潮"] },
          { key: "b6", label: "尾钩", summary: "尾钩", chapterSpanHint: "7章", mustDeliver: ["尾钩"] },
        ],
      },
    ],
  });
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  let promptCallCount = 0;

  promptRunner.runStructuredPrompt = async () => {
    promptCallCount += 1;
    throw new Error("chapter-list prompt should not run for an under-covered beat sheet");
  };

  try {
    await assert.rejects(
      () => generateBeatChunkedChapterList({
        document,
        novel: {
          title: "测试小说",
          description: null,
          targetAudience: null,
          bookSellingPoint: null,
          competingFeel: null,
          first30ChapterPromise: null,
          commercialTagsJson: null,
          estimatedChapterCount: 430,
          narrativePov: null,
          pacePreference: null,
          emotionIntensity: null,
          storyModePromptBlock: null,
          genre: null,
          characters: [],
        },
        workspace: {
          ...document,
          workspaceVersion: "v2",
          readiness: {},
        },
        storyMacroPlan: null,
        options: {
          targetVolumeId: "volume-2",
          generationMode: "full_volume",
        },
        notifyPhase: async () => {},
      }),
      /节奏板/,
    );
    assert.equal(promptCallCount, 0);
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("generateBeatChunkedChapterList rejects disconnected beat sheet spans before prompting", async () => {
  const document = buildVolumeWorkspaceDocument({
    ...createDocument(),
    volumes: [
      {
        ...createDocument().volumes[0],
        id: "volume-1",
        sortOrder: 1,
        title: "第一卷",
        chapters: [],
      },
      ...Array.from({ length: 7 }, (_, index) => ({
        ...createDocument().volumes[0],
        id: `volume-${index + 2}`,
        sortOrder: index + 2,
        title: `第${index + 2}卷`,
        chapters: [],
      })),
    ],
    beatSheets: [
      {
        volumeId: "volume-1",
        volumeSortOrder: 1,
        status: "generated",
        beats: [
          { key: "b1", label: "开局", summary: "开局", chapterSpanHint: "1-7章", mustDeliver: ["开局"] },
          { key: "b2", label: "尾钩", summary: "尾钩", chapterSpanHint: "54章", mustDeliver: ["尾钩"] },
        ],
      },
    ],
  });
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  let promptCallCount = 0;

  promptRunner.runStructuredPrompt = async () => {
    promptCallCount += 1;
    throw new Error("chapter-list prompt should not run for disconnected beat sheet spans");
  };

  try {
    await assert.rejects(
      () => generateBeatChunkedChapterList({
        document,
        novel: {
          title: "测试小说",
          description: null,
          targetAudience: null,
          bookSellingPoint: null,
          competingFeel: null,
          first30ChapterPromise: null,
          commercialTagsJson: null,
          estimatedChapterCount: 430,
          narrativePov: null,
          pacePreference: null,
          emotionIntensity: null,
          storyModePromptBlock: null,
          genre: null,
          characters: [],
        },
        workspace: {
          ...document,
          workspaceVersion: "v2",
          readiness: {},
        },
        storyMacroPlan: null,
        options: {
          targetVolumeId: "volume-1",
          generationMode: "full_volume",
        },
        notifyPhase: async () => {},
      }),
      /连续覆盖|节奏板/,
    );
    assert.equal(promptCallCount, 0);
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("generateBeatChunkedChapterList resumes after the last persisted complete beat", async () => {
  const document = createDocument();
  const partialDocument = {
    ...document,
    volumes: [{
      ...document.volumes[0],
      chapters: document.volumes[0].chapters.slice(0, 2),
    }],
  };
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  const generatedBeatKeys = [];
  const intermediateEvents = [];
  const progressEvents = [];

  promptRunner.runStructuredPrompt = async ({ promptInput }) => {
    generatedBeatKeys.push(promptInput.targetBeat.key);
    return {
      output: {
        beatKey: promptInput.targetBeat.key,
        beatLabel: promptInput.targetBeat.label,
        chapterCount: promptInput.targetBeatChapterCount,
        chapters: Array.from({ length: promptInput.targetBeatChapterCount }, (_, index) => ({
          beatKey: promptInput.targetBeat.key,
          title: `${promptInput.targetBeat.label}-续跑${index + 1}`,
          summary: `${promptInput.targetBeat.label}续跑摘要${index + 1}`,
        })),
      },
    };
  };

  try {
    const result = await generateBeatChunkedChapterList({
      document: partialDocument,
      novel: {
        title: "测试小说",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        estimatedChapterCount: 4,
        narrativePov: null,
        pacePreference: null,
        emotionIntensity: null,
        storyModePromptBlock: null,
        genre: null,
        characters: [],
      },
      workspace: {
        ...partialDocument,
        workspaceVersion: "v2",
        readiness: {},
      },
      storyMacroPlan: null,
      options: {
        targetVolumeId: "volume-1",
        generationMode: "full_volume",
      },
      notifyPhase: async (_label, progress) => { progressEvents.push(progress); },
      notifyIntermediateDocument: async (event) => {
        intermediateEvents.push(event);
      },
    });

    assert.deepEqual(progressEvents.map(event => [event.completedChapters, event.totalChapters]), [[2, 4], [4, 4]]);
    assert.deepEqual(generatedBeatKeys, ["midpoint_turn"]);
    assert.equal(intermediateEvents[0].isFinal, false);
    assert.equal(intermediateEvents[0].targetBeatKey, "midpoint_turn");
    assert.deepEqual(
      intermediateEvents[0].document.volumes[0].chapters.map((chapter) => chapter.title),
      ["旧开卷一", "旧开卷二", "中段转向-续跑1", "中段转向-续跑2"],
    );
    assert.deepEqual(
      result.mergedDocument.volumes[0].chapters.map((chapter) => chapter.title),
      ["旧开卷一", "旧开卷二", "中段转向-续跑1", "中段转向-续跑2"],
    );
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("generateBeatChunkedChapterList marks non-final complete chunks as a resumable ready beat window", async () => {
  const document = {
    ...createDocument(),
    volumes: [{
      ...createDocument().volumes[0],
      chapters: [],
    }],
  };
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  const intermediateEvents = [];

  promptRunner.runStructuredPrompt = async ({ promptInput }) => ({
    output: {
      beatKey: promptInput.targetBeat.key,
      beatLabel: promptInput.targetBeat.label,
      chapterCount: promptInput.targetBeatChapterCount,
      chapters: Array.from({ length: promptInput.targetBeatChapterCount }, (_, index) => ({
        beatKey: promptInput.targetBeat.key,
        title: `${promptInput.targetBeat.label}-中间${index + 1}`,
        summary: `${promptInput.targetBeat.label}中间摘要${index + 1}`,
      })),
    },
  });

  try {
    await generateBeatChunkedChapterList({
      document,
      novel: {
        title: "测试小说",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        estimatedChapterCount: 4,
        narrativePov: null,
        pacePreference: null,
        emotionIntensity: null,
        storyModePromptBlock: null,
        genre: null,
        characters: [],
      },
      workspace: {
        ...document,
        workspaceVersion: "v2",
        readiness: {},
      },
      storyMacroPlan: null,
      options: {
        targetVolumeId: "volume-1",
        generationMode: "full_volume",
      },
      notifyPhase: async () => {},
      notifyIntermediateDocument: async (event) => {
        intermediateEvents.push(event);
      },
    });

    const lastNonFinal = intermediateEvents.filter((event) => event.isFinal === false).at(-1);
    assert.ok(lastNonFinal);
    assert.equal(lastNonFinal.document.volumes[0].chapters.length, 4);
    assert.equal(lastNonFinal.document.volumes[0].status, "chapter_list_partial:active");
    const nonFinalCursor = resolveStructuredOutlineRecoveryCursor({
      workspace: lastNonFinal.document,
      plan: { mode: "volume", volumeOrder: 1 },
      allowPartialChapterListReady: true,
    });
    assert.equal(nonFinalCursor.step, "chapter_detail_bundle");
    assert.equal(nonFinalCursor.beatChapterListReady, true);
    assert.equal(nonFinalCursor.volumeChapterListComplete, true);

    const finalEvent = intermediateEvents.find((event) => event.isFinal === true);
    assert.ok(finalEvent);
    assert.equal(finalEvent.document.volumes[0].status, "active");
    assert.equal(resolveStructuredOutlineRecoveryCursor({
      workspace: finalEvent.document,
      plan: { mode: "volume", volumeOrder: 1 },
    }).step, "chapter_detail_bundle");
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("generateBeatChunkedChapterList emits a single-beat intermediate document without replacing other beats", async () => {
  const document = createDocument();
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  const intermediateEvents = [];
  const progressEvents = [];

  promptRunner.runStructuredPrompt = async ({ promptInput }) => ({
    output: {
      beatKey: promptInput.targetBeat.key,
      beatLabel: promptInput.targetBeat.label,
      chapterCount: promptInput.targetBeatChapterCount,
      chapters: Array.from({ length: promptInput.targetBeatChapterCount }, (_, index) => ({
        beatKey: promptInput.targetBeat.key,
        title: `${promptInput.targetBeat.label}-单段${index + 1}`,
        summary: `${promptInput.targetBeat.label}单段摘要${index + 1}`,
      })),
    },
  });

  try {
    const result = await generateBeatChunkedChapterList({
      document,
      novel: {
        title: "测试小说",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        estimatedChapterCount: 4,
        narrativePov: null,
        pacePreference: null,
        emotionIntensity: null,
        storyModePromptBlock: null,
        genre: null,
        characters: [],
      },
      workspace: {
        ...document,
        workspaceVersion: "v2",
        readiness: {},
      },
      storyMacroPlan: null,
      options: {
        targetVolumeId: "volume-1",
        generationMode: "single_beat",
        targetBeatKey: "midpoint_turn",
      },
      notifyPhase: async (_label, progress) => { progressEvents.push(progress); },
      notifyIntermediateDocument: async (event) => {
        intermediateEvents.push(event);
      },
    });

    assert.deepEqual(progressEvents.map(event => [event.completedChapters, event.totalChapters]), [[0, 2], [2, 2]]);
    assert.equal(intermediateEvents.length, 2);
    assert.equal(intermediateEvents[0].isFinal, false);
    assert.equal(intermediateEvents[0].targetBeatKey, "midpoint_turn");
    assert.deepEqual(
      intermediateEvents[0].document.volumes[0].chapters.map((chapter) => chapter.title),
      ["旧开卷一", "旧开卷二", "中段转向-单段1", "中段转向-单段2"],
    );
    assert.deepEqual(intermediateEvents[0].document.volumes[0].chapters, result.mergedDocument.volumes[0].chapters);
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("generateBeatChunkedChapterList supports incremental single-beat generation into an empty volume", async () => {
  const baseDocument = createDocument();
  const emptyDocument = {
    ...baseDocument,
    volumes: [{
      ...baseDocument.volumes[0],
      chapters: [],
    }],
  };
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;

  promptRunner.runStructuredPrompt = async ({ promptInput }) => ({
    output: {
      beatKey: promptInput.targetBeat.key,
      beatLabel: promptInput.targetBeat.label,
      chapterCount: promptInput.targetBeatChapterCount,
      chapters: Array.from({ length: promptInput.targetBeatChapterCount }, (_, index) => ({
        beatKey: promptInput.targetBeat.key,
        title: `${promptInput.targetBeat.label}-增量${index + 1}`,
        summary: `${promptInput.targetBeat.label}增量摘要${index + 1}`,
      })),
    },
  });

  try {
    const firstResult = await generateBeatChunkedChapterList({
      document: emptyDocument,
      novel: {
        title: "测试小说",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        estimatedChapterCount: 4,
        narrativePov: null,
        pacePreference: null,
        emotionIntensity: null,
        storyModePromptBlock: null,
        genre: null,
        characters: [],
      },
      workspace: {
        ...emptyDocument,
        workspaceVersion: "v2",
        readiness: {},
      },
      storyMacroPlan: null,
      options: {
        targetVolumeId: "volume-1",
        generationMode: "single_beat",
        targetBeatKey: "open_hook",
      },
      notifyPhase: async () => {},
    });

    assert.equal(firstResult.mergedDocument.volumes[0].status, "chapter_list_partial:active");
    assert.deepEqual(
      firstResult.mergedDocument.volumes[0].chapters.map((chapter) => chapter.beatKey),
      ["open_hook", "open_hook"],
    );

    const secondResult = await generateBeatChunkedChapterList({
      document: firstResult.mergedDocument,
      novel: {
        title: "测试小说",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        estimatedChapterCount: 4,
        narrativePov: null,
        pacePreference: null,
        emotionIntensity: null,
        storyModePromptBlock: null,
        genre: null,
        characters: [],
      },
      workspace: {
        ...firstResult.mergedWorkspace,
        workspaceVersion: "v2",
        readiness: {},
      },
      storyMacroPlan: null,
      options: {
        targetVolumeId: "volume-1",
        generationMode: "single_beat",
        targetBeatKey: "midpoint_turn",
      },
      notifyPhase: async () => {},
    });

    assert.equal(secondResult.mergedDocument.volumes[0].status, "active");
    assert.deepEqual(
      secondResult.mergedDocument.volumes[0].chapters.map((chapter) => chapter.chapterOrder),
      [1, 2, 3, 4],
    );
    assert.deepEqual(
      secondResult.mergedDocument.volumes[0].chapters.map((chapter) => chapter.beatKey),
      ["open_hook", "open_hook", "midpoint_turn", "midpoint_turn"],
    );
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("generateBeatChunkedChapterList emits a resumable intermediate document after each generated beat", async () => {
  const document = createDocument();
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  const intermediateEvents = [];
  const progressEvents = [];

  promptRunner.runStructuredPrompt = async ({ promptInput }) => ({
    output: {
      beatKey: promptInput.targetBeat.key,
      beatLabel: promptInput.targetBeat.label,
      chapterCount: promptInput.targetBeatChapterCount,
      chapters: Array.from({ length: promptInput.targetBeatChapterCount }, (_, index) => ({
        beatKey: promptInput.targetBeat.key,
        title: `${promptInput.targetBeat.label}-${index + 1}`,
        summary: `${promptInput.targetBeat.label}摘要${index + 1}`,
      })),
    },
  });

  try {
    const result = await generateBeatChunkedChapterList({
      document: {
        ...document,
        volumes: [{
          ...document.volumes[0],
          chapters: [],
        }],
      },
      novel: {
        title: "测试小说",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        estimatedChapterCount: 4,
        narrativePov: null,
        pacePreference: null,
        emotionIntensity: null,
        storyModePromptBlock: null,
        genre: null,
        characters: [],
      },
      workspace: {
        ...document,
        volumes: [{
          ...document.volumes[0],
          chapters: [],
        }],
        workspaceVersion: "v2",
        readiness: {},
      },
      storyMacroPlan: null,
      options: {
        targetVolumeId: "volume-1",
        generationMode: "full_volume",
      },
      notifyPhase: async (_label, progress) => { progressEvents.push(progress); },
      notifyIntermediateDocument: async (event) => {
        intermediateEvents.push(event);
      },
    });

    assert.deepEqual(progressEvents.map(event => [event.completedChapters, event.totalChapters]), [[0, 4], [2, 4], [2, 4], [4, 4]]);
    assert.equal(intermediateEvents.length, 3);
    assert.equal(intermediateEvents[0].isFinal, false);
    assert.equal(intermediateEvents[0].targetBeatKey, "open_hook");
    assert.deepEqual(
      intermediateEvents[0].document.volumes[0].chapters.map((chapter) => chapter.title),
      ["开卷抓手-1", "开卷抓手-2"],
    );
    assert.equal(intermediateEvents[1].isFinal, false);
    assert.equal(intermediateEvents[1].targetBeatKey, "midpoint_turn");
    assert.deepEqual(
      intermediateEvents[1].document.volumes[0].chapters.map((chapter) => chapter.title),
      ["开卷抓手-1", "开卷抓手-2", "中段转向-1", "中段转向-2"],
    );
    assert.equal(intermediateEvents[2].isFinal, true);
    assert.equal(intermediateEvents[2].targetBeatKey, "midpoint_turn");
    assert.deepEqual(intermediateEvents[2].document.volumes[0].chapters, result.mergedDocument.volumes[0].chapters);
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("full-volume multi-beat generation carries earlier same-run beat titles into later beats' prompt and collision guard", async () => {
  const document = createDocument();
  document.volumes[0].chapters = [];
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  const beatPrompts = [];

  promptRunner.runStructuredPrompt = async ({ asset, promptInput }) => {
    const rendered = asset.render(promptInput, {
      blocks: [],
      selectedBlockIds: [],
      droppedBlockIds: ["previous_beat_chapters"],
      summarizedBlockIds: [],
      estimatedInputTokens: 0,
      writingLanguage: "zh-CN",
    });
    const renderedText = rendered.map((message) => String(message.content)).join("\n");
    beatPrompts.push({ beatKey: promptInput.targetBeat.key, asset, renderedText });

    if (promptInput.targetBeat.key === "open_hook") {
      return {
        output: {
          beatKey: "open_hook",
          beatLabel: "开卷抓手",
          chapterCount: 2,
          chapters: [
            { beatKey: "open_hook", title: "碗底借条", summary: "主角当场拿出旧借条反制试探，立住底线。" },
            { beatKey: "open_hook", title: "院里重新掂量", summary: "主角用实事压住闲话，迫使院里人重新判断他的分量。" },
          ],
        },
      };
    }

    // Verify postValidate catches a title copied from the earlier beat generated in this same run
    assert.throws(() => asset.postValidate({
      beatKey: "midpoint_turn",
      beatLabel: "中段转向",
      chapterCount: 2,
      chapters: [
        { beatKey: "midpoint_turn", title: "灶前立规", summary: "主角主动改菜序试探对手底牌，逼出后厨暗手。" },
        { beatKey: "midpoint_turn", title: "院里重新掂量", summary: "主角借当场反转稳住口碑，但故意撞了第 2 章章名。" },
      ],
    }, promptInput, { writingLanguage: "zh-CN" }), /章节标题出现重复：院里重新掂量（与第 2 章重复）/);

    return {
      output: {
        beatKey: "midpoint_turn",
        beatLabel: "中段转向",
        chapterCount: 2,
        chapters: [
          { beatKey: "midpoint_turn", title: "灶前立规", summary: "主角主动改菜序试探对手底牌，逼出后厨暗手。" },
          { beatKey: "midpoint_turn", title: "全院改口风", summary: "主角借当场反转立住口碑，让对手无从下手。" },
        ],
      },
    };
  };

  try {
    const result = await generateBeatChunkedChapterList({
      document,
      novel: {
        title: "测试小说",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        estimatedChapterCount: 4,
        narrativePov: null,
        pacePreference: null,
        emotionIntensity: null,
        storyModePromptBlock: null,
        genre: null,
        characters: [],
      },
      workspace: { ...document, workspaceVersion: "v2", readiness: {} },
      storyMacroPlan: null,
      options: { targetVolumeId: "volume-1", generationMode: "full_volume" },
      notifyPhase: async () => {},
    });

    assert.equal(beatPrompts.length, 2);
    // Even when previous_beat_chapters was dropped from context, Beat 2 still receives Beat 1's titles in the HumanMessage
    assert.match(beatPrompts[1].renderedText, /本卷已使用的章节标题/);
    assert.match(beatPrompts[1].renderedText, /第2章《院里重新掂量》/);
    assert.deepEqual(
      result.mergedDocument.volumes[0].chapters.map((chapter) => chapter.title),
      ["碗底借条", "院里重新掂量", "灶前立规", "全院改口风"],
    );
  } finally {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});
