const test = require("node:test");
const assert = require("node:assert/strict");
const { toJSONSchema } = require("zod");
const {
  bookOpeningAgentOutputSchema,
  bookOpeningAgentPrompt,
} = require("../../dist/prompting/prompts/novel/director/bookOpeningAgent.prompt");
const {
  buildOpeningConfirmRequest,
  buildOpeningTurnPayload,
  createEmptyOpeningBrief,
  formatBookOpeningTurnFailure,
  isOpeningBriefLaunchable,
  mergeBookOpeningBrief,
  parseOpeningTurnPayload,
  renderCurrentBriefText,
  renderOpeningCatalogText,
} = require("../../dist/app/director/bookOpeningAgent");
const {
  BOOK_OPENING_FIELD_LIMITS,
  bookOpeningBriefSchema,
  launchBookOpeningSchema,
} = require("@ai-novel/shared/types/director/bookOpeningAgent");
const { AppError } = require("../../dist/middleware/errorHandler");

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

test("short-story intent is serializable, clears long-novel promises, and cannot launch a director book", () => {
  const raw = bookOpeningAgentOutputSchema.parse({replyText: "转到短篇创作", readyToLaunch: true,
    brief: {narrativeForm: "short_story", estimatedChapterCount: null, positioning: "完整短篇，5 章以内"}});
  assert.equal(raw.brief.narrativeForm, "short_story");
  assert.doesNotThrow(() => toJSONSchema(bookOpeningAgentOutputSchema));
  const long = mergeBookOpeningBrief(null, {workingTitle: "小店", logline: "修表匠做出最后的选择", estimatedChapterCount: 90, first30ChapterPromise: "前30章"}, SAMPLE_CATALOG, "zh-CN");
  const short = mergeBookOpeningBrief(long, raw.brief, SAMPLE_CATALOG, "zh-CN");
  assert.equal(short.narrativeForm, "short_story");
  assert.equal(short.estimatedChapterCount, null);
  assert.equal(short.first30ChapterPromise, "");
  assert.doesNotMatch(renderCurrentBriefText(short, "zh-CN"), /预计章节数|前 30 章承诺|90/);
  assert.equal(mergeBookOpeningBrief(short, {coreConflict: "保留最后的选择"}, SAMPLE_CATALOG, "zh-CN").narrativeForm, "short_story");
  assert.throws(() => buildOpeningConfirmRequest({sessionId: "short", brief: short, conversationSummary: "", overrides: {estimatedChapterCount: 80}}), /短篇/);
  for (const writingLanguage of ["zh-CN", "en"]) {
    const messages = bookOpeningAgentPrompt.render({catalogText: "", currentBriefText: "", history: [], requestText: "完整短篇，5 章以内"}, {writingLanguage});
    assert.match(messages[0].content, /short_story/);
    assert.match(messages[0].content, /5/);
  }
});

test("long-novel brief, launch input and legacy history use the same twelve-chapter minimum", () => {
  assert.equal(launchBookOpeningSchema.safeParse({estimatedChapterCount: 11}).success, false);
  assert.equal(bookOpeningAgentOutputSchema.safeParse({replyText: "ok", brief: {estimatedChapterCount: 11}}).success, false);
  const brief = mergeBookOpeningBrief(null, {workingTitle: "小店", logline: "一位修表匠的抉择", estimatedChapterCount: 10}, SAMPLE_CATALOG, "zh-CN");
  assert.equal(brief.estimatedChapterCount, 12);
  assert.equal(buildOpeningConfirmRequest({sessionId: "long", brief, conversationSummary: ""}).estimatedChapterCount, 12);
  const legacy = parseOpeningTurnPayload(JSON.stringify({brief: {...brief, estimatedChapterCount: 11}, readyToLaunch: true}));
  assert.equal(legacy.brief.workingTitle, "小店");
  assert.equal(legacy.brief.estimatedChapterCount, 12);
  // Upper bound aligns with DIRECTOR_MAX_TARGET_CHAPTER_COUNT (2000)
  assert.equal(launchBookOpeningSchema.safeParse({estimatedChapterCount: 1000}).success, true);
  assert.equal(launchBookOpeningSchema.safeParse({estimatedChapterCount: 2000}).success, true);
  assert.equal(launchBookOpeningSchema.safeParse({estimatedChapterCount: 2001}).success, false);
  const longSerial = mergeBookOpeningBrief(null, {workingTitle: "长生种田", logline: "千章长篇", estimatedChapterCount: 1200}, SAMPLE_CATALOG, "zh-CN");
  assert.equal(longSerial.estimatedChapterCount, 1200);
  assert.equal(buildOpeningConfirmRequest({sessionId: "long-serial", brief: longSerial, conversationSummary: ""}).estimatedChapterCount, 1200);
});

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
      estimatedChapterCount: 9999,
      genreId: "nonexistent_id",
    },
    SAMPLE_CATALOG,
    "zh-CN",
  );

  assert.equal(turn2.workingTitle, "雨城粮账");
  assert.equal(turn2.logline, turn1.logline);
  assert.equal(turn2.coreConflict, "仓场主事层层遮掩账目，限三日交差。");
  assert.equal(turn2.estimatedChapterCount, 2000);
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

  // Pure original opening must never attach reference book fields.
  assert.equal(req.referenceBookAnalysisId, undefined);
  assert.equal(req.referenceClosenessMode, undefined);
});

test("reference-book opening mode stays opt-in and preserves reference binding through launch", () => {
  const catalogText = renderOpeningCatalogText(SAMPLE_CATALOG, "zh-CN");
  const originalMessages = bookOpeningAgentPrompt.render(
    {
      catalogText,
      currentBriefText: renderCurrentBriefText(null, "zh-CN"),
      history: [],
      requestText: "我想写一本原创悬疑",
    },
    { writingLanguage: "zh-CN" },
  );
  assert.doesNotMatch(String(originalMessages[0].content), /参考书仿写专项规则/);
  assert.doesNotMatch(String(originalMessages[1].content), /Reference Book Analysis/);

  const refMessages = bookOpeningAgentPrompt.render(
    {
      catalogText,
      currentBriefText: renderCurrentBriefText(null, "zh-CN"),
      referenceContextText: "参考作品：《示例参考书》\n当前贴近方式：same_genre_skeleton（同题仿写）",
      history: [],
      requestText: "按这本书同题材换壳写一本新书",
    },
    { writingLanguage: "zh-CN" },
  );
  assert.match(String(refMessages[0].content), /参考书仿写专项规则/);
  assert.match(String(refMessages[1].content), /示例参考书/);

  const bound = mergeBookOpeningBrief(
    null,
    {
      workingTitle: "青州账册",
      logline: "小吏靠账册撬动盐税旧案。",
      sellingPoint: "每章一个账目漏洞反杀",
      genreId: "genre_mystery",
      primaryStoryModeId: "mode_case",
      referenceCarryoverSummary: "保留古代查案赛道与层层反转主线骨架，人物与案件全部重写。",
    },
    SAMPLE_CATALOG,
    "zh-CN",
    {
      analysisId: "analysis_ref_1",
      title: "示例参考书",
      closenessMode: "same_genre_skeleton",
    },
  );
  assert.equal(bound.referenceBookAnalysisId, "analysis_ref_1");
  assert.equal(bound.referenceBookTitle, "示例参考书");
  assert.equal(bound.referenceClosenessMode, "same_genre_skeleton");
  assert.match(bound.referenceCarryoverSummary, /古代查案/);

  const confirmReq = buildOpeningConfirmRequest({
    sessionId: "open_ref_1",
    brief: bound,
    conversationSummary: "同题材仿写",
  });
  assert.equal(confirmReq.referenceBookAnalysisId, "analysis_ref_1");
  assert.equal(confirmReq.referenceClosenessMode, "same_genre_skeleton");
  assert.ok(Array.isArray(confirmReq.referenceBookAnalysisSections) && confirmReq.referenceBookAnalysisSections.length > 0);
  assert.match(confirmReq.idea, /示例参考书/);
  assert.match(confirmReq.idea, /保留古代查案赛道/);

  // Detaching reference clears binding cleanly.
  const detached = mergeBookOpeningBrief(bound, {}, SAMPLE_CATALOG, "zh-CN", null);
  assert.equal(detached.referenceBookAnalysisId, null);
  assert.equal(detached.referenceBookTitle, "");
  assert.equal(detached.referenceClosenessMode, null);
  assert.equal(detached.referenceCarryoverSummary, "");
});

test("creativeCarryoverContract supports closeness modes and formats structured prompt blocks", () => {
  const {
    CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION,
    formatCreativeCarryoverPromptBlock,
    creativeCarryoverContractSchema,
  } = require("@ai-novel/shared/types/creativeCarryoverContract");
  const {
    creativeCarryoverContractPrompt,
  } = require("../../dist/prompting/prompts/novel/creativeCarryoverContract.prompts");

  const sameGenreMessages = creativeCarryoverContractPrompt.render({
    mode: "adaptation",
    closenessMode: "same_genre_skeleton",
    analysisTitle: "拆书 A",
    documentTitle: "参考书 A",
    documentVersionNumber: 1,
    sectionSummaries: "## 市场卖点\n古代探案",
  });
  assert.match(String(sameGenreMessages[0].content), /同题仿写/);
  assert.match(String(sameGenreMessages[0].content), /targetGenreCue/);
  assert.match(String(sameGenreMessages[0].content), /mainlineSkeleton/);

  const contract = creativeCarryoverContractSchema.parse({
    schemaVersion: CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION,
    mode: "adaptation",
    closenessMode: "same_genre_skeleton",
    bookAnalysisId: "analysis_a",
    documentId: "doc_a",
    documentVersionId: "ver_a",
    documentVersionNumber: 1,
    documentTitle: "参考书 A",
    usedSectionKeys: ["plot_structure", "style_technique", "market_highlights"],
    generatedAt: "2026-12-07T08:00:00.000Z",
    adopted: true,
    sourceTraits: ["开篇三章账目疑点密集"],
    bookRealization: ["新书设定在江南漕运衙门，以算账反杀推进"],
    openingChapters: [
      { chapterNumber: 1, direction: "发现赈灾粮账缺口" },
      { chapterNumber: 2, direction: "反将仓官一军" },
      { chapterNumber: 3, direction: "牵出幕后黑手" },
    ],
    basis: [{ sectionKey: "plot_structure", fieldKeys: ["mainlineSummary"], summary: "主线推进依据" }],
    continuationFocus: null,
    adaptationFocus: {
      hooks: ["账目数字对不上"],
      conflictLoops: ["查账受阻 -> 翻旧档 -> 公开对质"],
      payoffRhythm: ["每三章一次当堂反转"],
      conversionPlan: "保留古代探案赛道与阶段反转骨架，人物与地名全换新。",
      targetGenreCue: "古代悬疑探案",
      mainlineSkeleton: ["小吏入局查账", "卷入州府贪墨", "京城清查收网"],
    },
  });

  const block = formatCreativeCarryoverPromptBlock(contract);
  assert.match(block, /同题仿写/);
  assert.match(block, /古代悬疑探案/);
  assert.match(block, /小吏入局查账/);
});

test("mergeBookOpeningBrief clamps over-length fields and buildOpeningTurnPayload keeps payloads readable", () => {
  const longCarryover = `${"保留原书层层反转与节奏推进骨架，重构全部人物与宗门背景。".repeat(60)}`;
  assert.ok(longCarryover.length > BOOK_OPENING_FIELD_LIMITS.referenceCarryoverSummary);
  const longPositioning = `${"悬疑权谋与小人物智斗长篇定位说明。".repeat(40)}`;
  assert.ok(longPositioning.length > BOOK_OPENING_FIELD_LIMITS.positioning);
  const emojiBoundaryTitle = `${"a".repeat(BOOK_OPENING_FIELD_LIMITS.workingTitle - 1)}🔥后续标题`;

  const merged = mergeBookOpeningBrief(
    null,
    {
      workingTitle: emojiBoundaryTitle,
      alternateTitles: [
        "备选".repeat(80),
        "正常书名",
        "   ",
        "备选三",
        "备选四",
        "备选五",
        "备选六",
      ],
      logline: "主线梗概。".repeat(260),
      positioning: longPositioning,
      sellingPoint: "核心卖点。".repeat(220),
      coreConflict: "核心冲突。".repeat(220),
      protagonistPath: "主角成长线。".repeat(220),
      endingDirection: "结局方向。".repeat(160),
      hookStrategy: "开篇钩子。".repeat(160),
      progressionLoop: "推进循环。".repeat(160),
      first30ChapterPromise: "前三十章承诺。".repeat(180),
      targetAudience: "目标读者群。".repeat(80),
      toneKeywords: ["超长气质标签".repeat(10), "悬疑", "", "紧凑", "a", "b", "c", "d", "e", "f"],
      genreName: "题材".repeat(80),
      primaryStoryModeName: "模式".repeat(80),
      referenceCarryoverSummary: longCarryover,
    },
    SAMPLE_CATALOG,
    "zh-CN",
    {
      analysisId: "analysis_long_title",
      title: "超长参考书名".repeat(60),
      closenessMode: "same_genre_skeleton",
    },
  );

  assert.equal(bookOpeningBriefSchema.safeParse(merged).success, true);
  assert.ok(merged.workingTitle.length <= BOOK_OPENING_FIELD_LIMITS.workingTitle);
  assert.equal(/[\uD800-\uDBFF]$/.test(merged.workingTitle), false);
  assert.ok(merged.referenceCarryoverSummary.length <= BOOK_OPENING_FIELD_LIMITS.referenceCarryoverSummary);
  assert.ok(merged.referenceCarryoverSummary.endsWith("。"));
  assert.ok(merged.positioning.length <= BOOK_OPENING_FIELD_LIMITS.positioning);
  assert.ok(merged.referenceBookTitle.length <= BOOK_OPENING_FIELD_LIMITS.referenceBookTitle);
  assert.ok(merged.alternateTitles.length <= BOOK_OPENING_FIELD_LIMITS.alternateTitlesMax);
  assert.ok(merged.alternateTitles.every(item => item.length > 0 && item.length <= BOOK_OPENING_FIELD_LIMITS.alternateTitleItem));
  assert.ok(merged.toneKeywords.length <= BOOK_OPENING_FIELD_LIMITS.toneKeywordsMax);
  assert.ok(merged.toneKeywords.every(item => item.length > 0 && item.length <= BOOK_OPENING_FIELD_LIMITS.toneKeywordItem));

  const payload = buildOpeningTurnPayload({
    brief: merged,
    quickReplies: ["   ", "帮我把开篇节奏再拉快一点".repeat(15), "换个更硬核的书名", "a", "b", "c"],
    readyToLaunch: true,
    missingNotes: ["", "可以再细化反派动机".repeat(30), "确认主角身份"],
  });
  assert.equal(payload.readyToLaunch, true);
  assert.equal(payload.quickReplies.length, BOOK_OPENING_FIELD_LIMITS.quickRepliesMax);
  assert.ok(payload.quickReplies.every(item => item.length > 0 && item.length <= BOOK_OPENING_FIELD_LIMITS.quickReplyItem));
  assert.equal(payload.missingNotes.length, 2);
  assert.ok(payload.missingNotes.every(item => item.length > 0 && item.length <= BOOK_OPENING_FIELD_LIMITS.missingNoteItem));

  const restored = parseOpeningTurnPayload(JSON.stringify(payload));
  assert.ok(restored);
  assert.equal(restored.readyToLaunch, true);
  assert.equal(restored.brief.referenceCarryoverSummary, merged.referenceCarryoverSummary);
});

test("bookOpeningAgentOutputSchema accepts extra list items so merge/payload can clamp them instead of failing", () => {
  const parsed = bookOpeningAgentOutputSchema.parse({
    replyText: "这里整理了多个方向供你挑选。",
    quickReplies: ["选项一", "选项二", "选项三", "选项四", "选项五", "选项六"],
    missingNotes: ["提示一", "提示二", "提示三", "提示四", "提示五"],
    readyToLaunch: true,
    brief: {
      workingTitle: "青云旧账",
      logline: "小账房借盐税旧案撬动州府暗网。",
      alternateTitles: ["备选1", "备选2", "备选3", "备选4", "备选5", "备选6"],
      toneKeywords: ["悬疑", "权谋", "古风", "智斗", "反转", "慢热", "群像", "写实", "高能"],
    },
  });
  const merged = mergeBookOpeningBrief(null, parsed.brief, SAMPLE_CATALOG, "zh-CN");
  const payload = buildOpeningTurnPayload({
    brief: merged,
    quickReplies: parsed.quickReplies,
    readyToLaunch: parsed.readyToLaunch,
    missingNotes: parsed.missingNotes,
  });
  assert.equal(merged.alternateTitles.length, BOOK_OPENING_FIELD_LIMITS.alternateTitlesMax);
  assert.equal(merged.toneKeywords.length, BOOK_OPENING_FIELD_LIMITS.toneKeywordsMax);
  assert.equal(payload.quickReplies.length, BOOK_OPENING_FIELD_LIMITS.quickRepliesMax);
  assert.equal(payload.missingNotes.length, BOOK_OPENING_FIELD_LIMITS.missingNotesMax);
});

test("formatBookOpeningTurnFailure preserves concrete ZodError, AppError, model errors, and strips internal prompt prefixes", () => {
  const zodRes = bookOpeningBriefSchema.safeParse({ referenceCarryoverSummary: "字".repeat(1300) });
  assert.equal(zodRes.success, false);
  const zhZod = formatBookOpeningTurnFailure(zodRes.error, "zh-CN");
  assert.match(zhZod, /参考承接方案/);
  assert.match(zhZod, /超出长度上限/);

  const enZod = formatBookOpeningTurnFailure(zodRes.error, "en");
  assert.match(enZod, /Reference carryover plan/);
  assert.match(enZod, /length limit/);

  assert.equal(formatBookOpeningTurnFailure(new AppError("所选参考拆书不可用", 400), "zh-CN"), "所选参考拆书不可用");
  assert.match(formatBookOpeningTurnFailure(new Error("429 rate limit exceeded"), "zh-CN"), /请求过于频繁|429/);

  const structuredErr = new Error("[novel.director.book_opening_agent@v2] LLM 输出经修复后仍未通过 Schema 校验。错误：invalid");
  structuredErr.name = "StructuredOutputError";
  const zhStructured = formatBookOpeningTurnFailure(structuredErr, "zh-CN");
  assert.doesNotMatch(zhStructured, /book_opening_agent@v2/);
  assert.match(zhStructured, /格式校验/);

  const prefixedErr = new Error("[novel.director.book_opening_agent@v2] 数据库连接中断");
  const zhPrefixed = formatBookOpeningTurnFailure(prefixedErr, "zh-CN");
  assert.doesNotMatch(zhPrefixed, /book_opening_agent@v2/);
  assert.match(zhPrefixed, /数据库连接中断/);
});
