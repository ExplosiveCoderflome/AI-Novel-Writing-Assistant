const test = require("node:test");
const assert = require("node:assert/strict");

const { findRegisteredPromptAssetById } = require("../dist/prompting/registry.js");
const { chapterTitlePolishPrompt } = require("../dist/prompting/prompts/novel/volume/chapterTitlePolish.prompt.js");
const { resolvePromptOverlays, hashSlotDefault } = require("../dist/prompting/slots/slotResolution.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { polishVolumeChapterTitles } = require("../dist/services/novel/volume/chapterList/polishChapterTitles.js");
const { launchBookOpeningSchema } = require("../../shared/dist/types/director/bookOpeningAgent.js");

function buildSampleDocument() {
  return {
    novelId: "novel-title-polish-1",
    workspaceVersion: "v2",
    volumes: [
      {
        id: "vol-1",
        novelId: "novel-title-polish-1",
        sortOrder: 1,
        title: "第一卷 灵田起风波",
        summary: "杂役弟子在青云宗灵田被迫卷入风波。",
        openingHook: null,
        mainPromise: null,
        primaryPressureSource: null,
        coreSellingPoint: null,
        escalationMode: null,
        protagonistChange: null,
        midVolumeRisk: null,
        climax: null,
        payoffType: null,
        nextVolumeHook: null,
        resetPoint: null,
        openPayoffs: [],
        status: "active",
        sourceVersionId: null,
        chapters: [
          {
            id: "vc-1",
            volumeId: "vol-1",
            chapterOrder: 1,
            beatKey: "beat-1",
            title: "已写正文第一章",
            summary: "已经写了正文，不应被改动。",
            purpose: null,
            conflictLevel: null,
            revealLevel: null,
            targetWordCount: null,
            mustAvoid: null,
            taskSheet: null,
            sceneCards: null,
            payoffRefs: [],
            chapterId: "chap-drafted-1",
          },
          {
            id: "vc-2",
            volumeId: "vol-1",
            chapterOrder: 2,
            beatKey: "beat-1",
            title: "灵田的危机",
            summary: "管事半夜带人来查灵田账目，主角靠假账和半亩枯草反将一军。",
            purpose: null,
            conflictLevel: null,
            revealLevel: null,
            targetWordCount: null,
            mustAvoid: null,
            taskSheet: null,
            sceneCards: null,
            payoffRefs: [],
            chapterId: "chap-empty-2",
          },
          {
            id: "vc-3",
            volumeId: "vol-1",
            chapterOrder: 3,
            beatKey: "beat-1",
            title: "半夜三声锄头响",
            summary: "已经足够传神，AI 判定无需修改。",
            purpose: null,
            conflictLevel: null,
            revealLevel: null,
            targetWordCount: null,
            mustAvoid: null,
            taskSheet: null,
            sceneCards: null,
            payoffRefs: [],
            chapterId: null,
          },
          {
            id: "vc-4",
            volumeId: "vol-1",
            chapterOrder: 4,
            beatKey: "beat-2",
            title: "新的变故",
            summary: "不在目标窗口内，指定 targetChapterOrders 时应跳过。",
            purpose: null,
            conflictLevel: null,
            revealLevel: null,
            targetWordCount: null,
            mustAvoid: null,
            taskSheet: null,
            sceneCards: null,
            payoffRefs: [],
            chapterId: null,
          },
        ],
      },
    ],
    strategyPlan: null,
    critiqueReport: null,
    beatSheets: [],
    rebalanceDecisions: [],
    readiness: {
      canGenerateStrategy: true,
      canGenerateSkeleton: true,
      canGenerateBeatSheet: true,
      canGenerateChapterList: true,
      canSyncToChapters: true,
      blockingReasons: [],
    },
    derivedOutline: "",
    derivedStructuredOutline: "",
    source: "volume",
    activeVersionId: "ver-1",
  };
}

test("chapterTitlePolishPrompt is registered as a slot-editable product prompt and injects slot overrides", () => {
  const registered = findRegisteredPromptAssetById("novel.volume.chapter_title_polish");
  assert.equal(registered.id, "novel.volume.chapter_title_polish");
  assert.equal(registered.version, "v1");
  assert.equal(registered.management?.productPrompt, true);
  assert.deepEqual(registered.management?.editModes, ["slots"]);

  const slotKeys = (registered.editableSlots ?? []).map((slot) => slot.key);
  assert.deepEqual(slotKeys, ["chapterTitle.polishStyle", "chapterTitle.avoidPatterns"]);

  const styleSlotDef = chapterTitlePolishPrompt.slots[0];
  const avoidSlotDef = chapterTitlePolishPrompt.slots[1];
  const customOverlays = resolvePromptOverlays({
    slotDefs: chapterTitlePolishPrompt.slots,
    globalOverrides: {
      "chapterTitle.polishStyle": {
        mode: "custom",
        value: "偏四字古风章回感，但保留反差喜剧味。",
        baseHash: hashSlotDefault(styleSlotDef.default),
      },
      "chapterTitle.avoidPatterns": {
        mode: "custom",
        value: "禁止出现感叹号和问号。",
        baseHash: hashSlotDefault(avoidSlotDef.default),
      },
    },
    novelOverrides: {},
  });

  const zhMessages = chapterTitlePolishPrompt.render(
    {
      novelTitle: "杂役不想飞升",
      genreName: "仙侠修真",
      styleTone: "轻松反差",
      volumeTitle: "第一卷 灵田起风波",
      chapters: [{ chapterOrder: 2, title: "灵田的危机", summary: "半夜查账反杀管事。" }],
      reservedTitles: ["已写正文第一章"],
    },
    { writingLanguage: "zh-CN", slots: customOverlays.inlineSlots },
  );
  const zhSystem = String(zhMessages[0].content);
  assert.match(zhSystem, /偏四字古风章回感/);
  assert.match(zhSystem, /禁止出现感叹号和问号/);

  const defaultEnOverlays = resolvePromptOverlays({
    slotDefs: chapterTitlePolishPrompt.slots,
    globalOverrides: {},
    novelOverrides: {},
  });
  const enMessages = chapterTitlePolishPrompt.render(
    {
      novelTitle: "Quiet Fields",
      genreName: "Progression Fantasy",
      volumeTitle: "Volume 1",
      chapters: [{ chapterOrder: 2, title: "The Crisis", summary: "Steward audits the field at midnight." }],
      reservedTitles: [],
    },
    { writingLanguage: "en", slots: defaultEnOverlays.inlineSlots },
  );
  const enSystem = String(enMessages[0].content);
  assert.match(enSystem, /senior serialized-fiction chapter title editor/i);
  assert.match(enSystem, /Avoid bland abstract placeholders/i);
});

test("polishVolumeChapterTitles respects draftedChapterIds, targetChapterOrders, needsPolish, and reservedTitles", async () => {
  const originalRun = promptRunner.runStructuredPrompt;
  let capturedInput = null;
  promptRunner.runStructuredPrompt = async ({ promptInput }) => {
    capturedInput = promptInput;
    return {
      output: {
        chapters: [
          {
            chapterOrder: 2,
            needsPolish: true,
            title: "三更账本压枯苗",
            reason: "替换为具体意象",
          },
          {
            chapterOrder: 3,
            needsPolish: false,
            title: "不会被替换的标题",
          },
        ],
      },
    };
  };

  try {
    const doc = buildSampleDocument();
    const draftedIds = new Set(["chap-drafted-1"]);
    const result = await polishVolumeChapterTitles(doc, doc.volumes[0], {
      writingLanguage: "zh-CN",
      targetChapterOrders: [1, 2, 3],
      draftedChapterIds: draftedIds,
      novelMeta: { title: "杂役不想飞升", genreName: "仙侠修真" },
    });

    assert.deepEqual(
      capturedInput.chapters.map((chapter) => chapter.chapterOrder),
      [2, 3],
      "drafted chapter 1 and out-of-window chapter 4 must not be sent for polishing",
    );
    assert.equal(result.evaluatedCount, 2);
    assert.equal(result.polishedCount, 1);
    assert.deepEqual(result.updatedOrders, [2]);

    const updatedChapters = result.document.volumes[0].chapters;
    assert.equal(updatedChapters.find((c) => c.chapterOrder === 1).title, "已写正文第一章");
    assert.equal(updatedChapters.find((c) => c.chapterOrder === 2).title, "三更账本压枯苗");
    assert.equal(updatedChapters.find((c) => c.chapterOrder === 3).title, "半夜三声锄头响");
    assert.equal(updatedChapters.find((c) => c.chapterOrder === 4).title, "新的变故");
  } finally {
    promptRunner.runStructuredPrompt = originalRun;
  }
});

test("polishVolumeChapterTitles rejects duplicate titles and degrades gracefully when nonBlocking is true", async () => {
  const originalRun = promptRunner.runStructuredPrompt;
  promptRunner.runStructuredPrompt = async () => ({
    output: {
      chapters: [
        {
          chapterOrder: 3,
          needsPolish: true,
          title: "已写正文第一章",
        },
      ],
    },
  });

  try {
    const doc = buildSampleDocument();
    const dedupResult = await polishVolumeChapterTitles(doc, doc.volumes[0], {
      writingLanguage: "zh-CN",
      targetChapterOrders: [3],
    });
    assert.equal(dedupResult.polishedCount, 0);
    assert.equal(dedupResult.document.volumes[0].chapters.find((c) => c.chapterOrder === 3).title, "半夜三声锄头响");

    promptRunner.runStructuredPrompt = async () => {
      throw new Error("simulated model timeout");
    };
    const fallbackResult = await polishVolumeChapterTitles(doc, doc.volumes[0], {
      writingLanguage: "zh-CN",
      targetChapterOrders: [3],
      nonBlocking: true,
    });
    assert.equal(fallbackResult.polishedCount, 0);
    assert.equal(fallbackResult.document, doc);
  } finally {
    promptRunner.runStructuredPrompt = originalRun;
  }
});

test("launchBookOpeningSchema keeps polishChapterTitles opt-in and defaults off when omitted", () => {
  const defaultParsed = launchBookOpeningSchema.parse({});
  assert.equal(defaultParsed.polishChapterTitles, undefined);

  const enabledParsed = launchBookOpeningSchema.parse({ polishChapterTitles: true });
  assert.equal(enabledParsed.polishChapterTitles, true);
});

test("chapterTitlePolishPrompt postValidate enforces Chinese quality, collision, and severe concentration gates", () => {
  const baseInput = {
    novelTitle: "杂役不想飞升",
    volumeTitle: "第一卷",
    chapters: [
      { chapterOrder: 1, title: "灵田起风波", summary: "杂役应对查账。" },
      { chapterOrder: 2, title: "暗流涌动", summary: "执事施压。" },
    ],
    reservedTitles: ["既定旧章名"],
  };

  assert.throws(
    () => chapterTitlePolishPrompt.postValidate(
      {
        chapters: [
          { chapterOrder: 1, needsPolish: true, title: "我一定要反杀外门执事" },
          { chapterOrder: 2, needsPolish: false, title: "暗流涌动" },
        ],
      },
      baseInput,
      { writingLanguage: "zh-CN" },
    ),
    /第一人称/,
  );

  assert.throws(
    () => chapterTitlePolishPrompt.postValidate(
      {
        chapters: [
          { chapterOrder: 1, needsPolish: true, title: "既定旧章名" },
          { chapterOrder: 2, needsPolish: false, title: "暗流涌动" },
        ],
      },
      baseInput,
      { writingLanguage: "zh-CN" },
    ),
    /章节标题出现重复/,
  );

  assert.throws(
    () => chapterTitlePolishPrompt.postValidate(
      {
        chapters: [
          { chapterOrder: 1, needsPolish: true, title: "子夜：假账藏玄机" },
          { chapterOrder: 2, needsPolish: true, title: "晨雾：灵谷缺半斤" },
          { chapterOrder: 3, needsPolish: true, title: "山门：执事问罪来" },
          { chapterOrder: 4, needsPolish: true, title: "药庐：残叶辨真伪" },
        ],
      },
      baseInput,
      { writingLanguage: "zh-CN" },
    ),
    /章节标题结构过于集中/,
  );

  // Retained unpolished chapters (e.g. legacy user-edited long or concentrated titles) must not fail the whole batch.
  const retainedOnlyResult = chapterTitlePolishPrompt.postValidate(
    {
      chapters: [
        { chapterOrder: 1, needsPolish: false, title: "我自己保留的超长测试标题不会误伤整批润色结果" },
        { chapterOrder: 2, needsPolish: true, title: "三更账本压枯苗" },
      ],
    },
    {
      ...baseInput,
      chapters: [
        { chapterOrder: 1, title: "我自己保留的超长测试标题不会误伤整批润色结果", summary: "保留旧章名。" },
        { chapterOrder: 2, title: "暗流涌动", summary: "润色本章。" },
      ],
    },
    { writingLanguage: "zh-CN" },
  );
  assert.equal(retainedOnlyResult.chapters[1].title, "三更账本压枯苗");
});

test("polishVolumeChapterTitles blocks in-batch collisions with retained or omitted chapters and reverts severe whole-volume regressions", async () => {
  const { assessChapterTitleDiversity } = require("../dist/services/novel/volume/chapterTitleDiversity.js");
  const originalRun = promptRunner.runStructuredPrompt;

  try {
    // Case 1: Chapter 2 polishes into Chapter 3's original title BEFORE Chapter 3 is processed,
    // and Chapter 4 is omitted by the model while Chapter 3 tries to polish into Chapter 4's original title.
    promptRunner.runStructuredPrompt = async () => ({
      output: {
        chapters: [
          { chapterOrder: 2, needsPolish: true, title: "半夜三声锄头响" },
          { chapterOrder: 3, needsPolish: true, title: "新的变故" },
        ],
      },
    });
    const doc = buildSampleDocument();
    const collisionResult = await polishVolumeChapterTitles(doc, doc.volumes[0], {
      writingLanguage: "zh-CN",
      draftedChapterIds: new Set(["chap-drafted-1"]),
      targetChapterOrders: [2, 3, 4],
    });
    assert.equal(collisionResult.polishedCount, 0);
    assert.deepEqual(collisionResult.updatedOrders, []);
    assert.equal(collisionResult.document.volumes[0].chapters.find(c => c.chapterOrder === 2).title, "灵田的危机");
    assert.equal(collisionResult.document.volumes[0].chapters.find(c => c.chapterOrder === 3).title, "半夜三声锄头响");
    assert.equal(collisionResult.document.volumes[0].chapters.find(c => c.chapterOrder === 4).title, "新的变故");

    // Case 2: Polished titles push whole volume into severe colon_split concentration (3 of 4 chapters)
    // and include an overlong blocking title; unsafe replacements must revert automatically.
    promptRunner.runStructuredPrompt = async () => ({
      output: {
        chapters: [
          { chapterOrder: 2, needsPolish: true, title: "子夜：假账藏玄机" },
          { chapterOrder: 3, needsPolish: true, title: "晨雾：灵谷缺半斤" },
          { chapterOrder: 4, needsPolish: true, title: "黄昏：执事扣腰牌" },
        ],
      },
    });
    const severeResult = await polishVolumeChapterTitles(doc, doc.volumes[0], {
      writingLanguage: "zh-CN",
      draftedChapterIds: new Set(["chap-drafted-1"]),
      targetChapterOrders: [2, 3, 4],
    });
    const finalTitles = severeResult.document.volumes[0].chapters.map(c => c.title);
    const assessment = assessChapterTitleDiversity(finalTitles, "zh-CN");
    assert.ok(
      !assessment || (assessment.severity !== "blocking" && assessment.severity !== "severe"),
      `Expected whole-volume gate to stay non-blocking/non-severe, got: ${assessment?.severity} ${assessment?.issue}`,
    );
    assert.ok(severeResult.polishedCount >= 1 && severeResult.polishedCount < 3);

    // Case 3: Preserved chapter plan ids are skipped completely.
    let capturedOrders = [];
    promptRunner.runStructuredPrompt = async ({ promptInput }) => {
      capturedOrders = promptInput.chapters.map(c => c.chapterOrder);
      return {
        output: {
          chapters: promptInput.chapters.map(c => ({
            chapterOrder: c.chapterOrder,
            needsPolish: true,
            title: `润色后章${c.chapterOrder}`,
          })),
        },
      };
    };
    const preservedResult = await polishVolumeChapterTitles(doc, doc.volumes[0], {
      writingLanguage: "zh-CN",
      draftedChapterIds: new Set(["chap-drafted-1"]),
      preservedChapterPlanIds: new Set(["vc-2"]),
      targetChapterOrders: [2, 3],
    });
    assert.deepEqual(capturedOrders, [3]);
    assert.deepEqual(preservedResult.updatedOrders, [3]);
    assert.equal(preservedResult.document.volumes[0].chapters.find(c => c.chapterOrder === 2).title, "灵田的危机");

    // Case 4: Fullwidth vs halfwidth punctuation collisions ("," vs "，" / ":" vs "：") are treated identically to chapterTitleDiversity.
    const punctDoc = buildSampleDocument();
    punctDoc.volumes[0].chapters[2].title = "半夜，三声锄头响";
    promptRunner.runStructuredPrompt = async () => ({
      output: {
        chapters: [
          { chapterOrder: 2, needsPolish: true, title: "半夜,三声锄头响" },
          { chapterOrder: 3, needsPolish: false, title: "半夜，三声锄头响" },
        ],
      },
    });
    const punctResult = await polishVolumeChapterTitles(punctDoc, punctDoc.volumes[0], {
      writingLanguage: "zh-CN",
      draftedChapterIds: new Set(["chap-drafted-1"]),
      targetChapterOrders: [2, 3],
    });
    assert.equal(punctResult.polishedCount, 0);
    assert.equal(punctResult.document.volumes[0].chapters.find(c => c.chapterOrder === 2).title, "灵田的危机");
  } finally {
    promptRunner.runStructuredPrompt = originalRun;
  }
});

test("NovelVolumeService.polishChapterTitles protects drafted/preserved chapters, avoids loading prose content, and syncs unwritten Chapter.title", async (t) => {
  const { NovelVolumeService } = require("../dist/services/novel/volume/NovelVolumeService.js");
  const prismaModule = require("../dist/db/prisma.js");
  const volumePersistence = require("../dist/services/novel/volume/volumeWorkspacePersistence.js");
  const { polishChapterTitlesBodySchema } = require("../dist/modules/novel/planning/http/novelVolumeRoutes.js");

  assert.equal(polishChapterTitlesBodySchema.safeParse({ provider: "   " }).success, false);
  assert.equal(polishChapterTitlesBodySchema.safeParse({ provider: "openai", guidance: "更有画面感" }).success, true);

  const doc = buildSampleDocument();
  const volumeService = new NovelVolumeService();
  let capturedDraftedFindManyArgs = null;
  const chapterUpdateCalls = [];

  t.mock.method(volumeService, "getVolumes", async () => structuredClone(doc));
  t.mock.method(volumeService, "ensureActiveVersionRecord", async () => ({ versionId: "ver-1", version: 1 }));
  t.mock.method(volumePersistence, "getActiveVersionRow", async () => ({
    id: "ver-1",
    updatedAt: new Date("2026-12-14T00:00:00.000Z"),
    contentJson: JSON.stringify(doc),
  }));
  t.mock.method(volumePersistence, "listActiveVolumeRows", async () => []);
  t.mock.method(volumePersistence, "persistActiveVolumeWorkspace", async () => undefined);

  const originalPrisma = prismaModule.prisma;
  const fakeTx = {
    chapter: {
      findMany: async (args) => {
        if (args.select?.id && !args.select?.content) {
          return [{ id: "chap-drafted-1", order: 1 }];
        }
        return [
          { id: "chap-empty-2", order: 2, title: "灵田的危机", content: "" },
        ];
      },
      updateMany: async (args) => {
        chapterUpdateCalls.push(args);
        return { count: 1 };
      },
    },
    outlineBookBinding: {
      findUnique: async () => ({
        novelId: doc.novelId,
        mappingJson: JSON.stringify({
          volumes: [],
          chapters: [{ nodeId: "node-3", planId: "vc-3", volumeId: "vol-1", chapterOrder: 3, chapterId: null }],
        }),
        policyJson: JSON.stringify({
          rules: [{ nodeId: "node-3", field: "title", mode: "preserve", value: "半夜三声锄头响" }],
        }),
      }),
    },
    volumePlanVersion: {
      updateMany: async () => ({ count: 1 }),
    },
  };
  prismaModule.prisma = {
    novel: {
      findUnique: async () => ({
        title: "杂役不想飞升",
        styleTone: "轻松反差",
        writingLanguage: "zh-CN",
        genre: { name: "仙侠修真" },
      }),
    },
    chapter: {
      findMany: async (args) => {
        capturedDraftedFindManyArgs = args;
        return [{ id: "chap-drafted-1" }];
      },
    },
    outlineBookBinding: fakeTx.outlineBookBinding,
    $transaction: async (callback) => (typeof callback === "function" ? callback(fakeTx) : Promise.all(callback)),
  };
  t.after(() => {
    prismaModule.prisma = originalPrisma;
  });

  const originalRun = promptRunner.runStructuredPrompt;
  let sentOrders = [];
  promptRunner.runStructuredPrompt = async ({ promptInput }) => {
    sentOrders = promptInput.chapters.map(c => c.chapterOrder);
    return {
      output: {
        chapters: [
          { chapterOrder: 2, needsPolish: true, title: "三更账本压枯苗" },
        ],
      },
    };
  };

  try {
    const result = await volumeService.polishChapterTitles(doc.novelId, "vol-1", {
      chapterOrders: [1, 2, 3],
    });
    assert.deepEqual(capturedDraftedFindManyArgs.select, { id: true }, "must not load prose content into memory");
    assert.deepEqual(sentOrders, [2], "must skip drafted chapter 1 and preserved chapter 3");
    assert.equal(result.polishedCount, 1);
    assert.deepEqual(result.updatedOrders, [2]);
    assert.deepEqual(result.skippedOrders, []);
    assert.equal(chapterUpdateCalls.length, 1);
    assert.equal(chapterUpdateCalls[0].where.id, "chap-empty-2");
    assert.equal(chapterUpdateCalls[0].where.title, "灵田的危机");
    assert.deepEqual(chapterUpdateCalls[0].where.OR, [{ content: null }, { content: "" }]);
    assert.equal(chapterUpdateCalls[0].data.title, "三更账本压枯苗");
  } finally {
    promptRunner.runStructuredPrompt = originalRun;
  }
});
