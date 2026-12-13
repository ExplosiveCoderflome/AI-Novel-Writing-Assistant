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
    activeVersionId: null,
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
