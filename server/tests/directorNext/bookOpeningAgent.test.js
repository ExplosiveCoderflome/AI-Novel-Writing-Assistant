const test = require("node:test");
const assert = require("node:assert/strict");
const { toJSONSchema } = require("zod");
const {
  bookOpeningAgentOutputSchema,
  bookOpeningAgentPrompt,
} = require("../../dist/prompting/prompts/novel/director/bookOpeningAgent.prompt");
const {
  buildOpeningConfirmRequest,
  createEmptyOpeningBrief,
  isOpeningBriefLaunchable,
  mergeBookOpeningBrief,
  renderCurrentBriefText,
  renderOpeningCatalogText,
} = require("../../dist/app/director/bookOpeningAgent");

const SAMPLE_CATALOG = {
  genres: [
    { id: "genre_mystery", name: "古代悬疑", description: "重推理与线索闭合" },
    { id: "genre_xianxia", name: "轻松修仙", description: "宗门日常与升级" },
  ],
  storyModes: [
    { id: "mode_case", name: "探案解谜流", description: "以线索推演驱动" },
    { id: "mode_farming", name: "种田发育流", description: "稳健积累与反差爽点" },
  ],
};

test("bookOpeningAgentOutputSchema serializes cleanly with zod toJSONSchema", () => {
  const jsonSchema = toJSONSchema(bookOpeningAgentOutputSchema);
  assert.equal(jsonSchema.type, "object");
  assert.ok(jsonSchema.properties.replyText);
  assert.ok(jsonSchema.properties.brief);
  assert.ok(jsonSchema.properties.quickReplies);
  assert.equal(bookOpeningAgentPrompt.repairPolicy?.maxAttempts, 2);
});

test("bookOpeningAgentPrompt renders catalog, brief, and language rules for zh-CN and en", () => {
  const catalogText = renderOpeningCatalogText(SAMPLE_CATALOG, "zh-CN");
  const zhMessages = bookOpeningAgentPrompt.render(
    {
      catalogText,
      currentBriefText: renderCurrentBriefText(null, "zh-CN"),
      history: [],
      requestText: "我想写一个小账房靠算账查案的故事",
    },
    { writingLanguage: "zh-CN" },
  );
  assert.equal(zhMessages.length, 2);
  assert.match(String(zhMessages[0].content), /AI 开书向导/);
  assert.match(String(zhMessages[1].content), /genre_mystery/);

  const enMessages = bookOpeningAgentPrompt.render(
    {
      catalogText: renderOpeningCatalogText(SAMPLE_CATALOG, "en"),
      currentBriefText: renderCurrentBriefText(null, "en"),
      history: [],
      requestText: "A humble clerk solves grain corruption with ledgers.",
    },
    { writingLanguage: "en" },
  );
  assert.match(String(enMessages[0].content), /Conversational Book Opening Guide/);
});

test("mergeBookOpeningBrief preserves agreed fields and validates catalog IDs strictly", () => {
  const turn1 = mergeBookOpeningBrief(
    null,
    {
      workingTitle: "雨城粮账",
      alternateTitles: ["雨城粮账", "半张粮票", "算账破局"],
      logline: "小账房靠核对赈灾粮账揭开渡口贪腐网。",
      sellingPoint: "每章一个可核验的数字矛盾。",
      genreId: "genre_mystery",
      genreName: "古代悬疑",
      primaryStoryModeId: "invented_mode_id",
      primaryStoryModeName: "探案解谜流",
      estimatedChapterCount: 60,
      toneKeywords: ["悬疑", "现实", "悬疑"],
    },
    SAMPLE_CATALOG,
    "zh-CN",
  );

  assert.equal(turn1.workingTitle, "雨城粮账");
  assert.deepEqual(turn1.alternateTitles, ["半张粮票", "算账破局"]);
  assert.equal(turn1.genreId, "genre_mystery");
  assert.equal(turn1.primaryStoryModeId, "mode_case");
  assert.equal(turn1.primaryStoryModeName, "探案解谜流");
  assert.deepEqual(turn1.toneKeywords, ["悬疑", "现实"]);
  assert.equal(isOpeningBriefLaunchable(turn1), true);

  // Turn 2 updates only coreConflict and clamps invalid chapter count; earlier fields stay intact.
  const turn2 = mergeBookOpeningBrief(
    turn1,
    {
      workingTitle: null,
      logline: null,
      coreConflict: "仓场主事层层遮掩账目，限三日交差。",
      estimatedChapterCount: 999,
      genreId: "nonexistent_id",
    },
    SAMPLE_CATALOG,
    "zh-CN",
  );

  assert.equal(turn2.workingTitle, "雨城粮账");
  assert.equal(turn2.logline, turn1.logline);
  assert.equal(turn2.coreConflict, "仓场主事层层遮掩账目，限三日交差。");
  assert.equal(turn2.estimatedChapterCount, 500);
  assert.equal(turn2.genreId, "genre_mystery");

  // Turn 3 pivots to an off-catalog genre/mode name: old IDs must be cleared so we never launch under stale IDs.
  const turn3 = mergeBookOpeningBrief(
    turn2,
    {
      genreName: "克苏鲁蒸汽朋克",
      primaryStoryModeName: "密室逃生流",
    },
    SAMPLE_CATALOG,
    "zh-CN",
  );
  assert.equal(turn3.genreName, "克苏鲁蒸汽朋克");
  assert.equal(turn3.genreId, null);
  assert.equal(turn3.primaryStoryModeName, "密室逃生流");
  assert.equal(turn3.primaryStoryModeId, null);
});

test("buildOpeningConfirmRequest maps brief and user overrides into V2 DirectorConfirmRequest", () => {
  const brief = mergeBookOpeningBrief(
    createEmptyOpeningBrief("zh-CN"),
    {
      workingTitle: "雨城粮账",
      alternateTitles: ["半张粮票"],
      logline: "小账房靠算账揭开赈灾粮贪腐网。",
      sellingPoint: "智性算账破案",
      coreConflict: "三日结案令与销毁凭证的赛跑",
      protagonistPath: "从胆小账房成长为执掌清查的推官",
      genreId: "genre_mystery",
      primaryStoryModeId: "mode_case",
      estimatedChapterCount: 60,
    },
    SAMPLE_CATALOG,
    "zh-CN",
  );

  const req = buildOpeningConfirmRequest({
    sessionId: "open_test_1",
    brief,
    conversationSummary: "不要武力开挂，偏现实查案",
    overrides: {
      workingTitle: "雨城粮账：小账房查案录",
      estimatedChapterCount: 80,
      runMode: "auto_to_execution",
      worldSetupMode: "auto_generate",
    },
  });

  assert.equal(req.title, "雨城粮账：小账房查案录");
  assert.equal(req.estimatedChapterCount, 80);
  assert.equal(req.genreId, "genre_mystery");
  assert.equal(req.primaryStoryModeId, "mode_case");
  assert.equal(req.runMode, "auto_to_execution");
  assert.equal(req.candidate.workingTitle, "雨城粮账：小账房查案录");
  assert.equal(req.candidate.targetChapterCount, 80);
  assert.match(req.idea, /不要武力开挂/);

  assert.throws(
    () => buildOpeningConfirmRequest({
      sessionId: "open_empty",
      brief: createEmptyOpeningBrief("zh-CN"),
      conversationSummary: "",
    }),
    /书名|故事核心/,
  );
});
