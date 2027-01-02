require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { z } = require("zod");
const { prisma } = require("../dist/db/prisma.js");
const { errorHandler } = require("../dist/middleware/errorHandler.js");
const authorMemoryRouter = require("../dist/routes/authorMemory.js").default;
const styleEngineRouter = require("../dist/routes/styleEngine.js").default;
const { registerNovelV1StudioRoutes } = require("../dist/modules/novel/production/http/novelV1StudioRoutes.js");
const {
  PERSONAL_AUTHOR_MEMORY_SETTING_KEY,
  NOVEL_PERSONAL_POLICY_KEY_PREFIX,
  confirmAuthorPreference,
  createPersonalAuthorPreferenceRule,
  updatePersonalAuthorMemoryOverview,
  saveNovelPersonalPreferencePolicy,
  resolveEffectiveAuthorPreferences,
  formatResolvedAuthorPreferencesForPrompt,
  resolvePreBookAssistantAuthorMemoryText,
  resolveNovelAssistantAuthorMemoryText,
  resolveAssistantAuthorMemoryForContext,
  resolveSecondDraftAuthorPreferenceLines,
  listManagedAuthorPreferences,
} = require("../dist/services/novel/personalization/index.js");
const { novelContextReader } = require("../dist/services/novel/context/index.js");
const {
  bookOpeningAgentPrompt,
  bookOpeningAgentPromptV3,
} = require("../dist/prompting/prompts/novel/director/bookOpeningAgent.prompt.js");
const {
  bookOpeningTrialScenePrompt,
} = require("../dist/prompting/prompts/novel/director/bookOpeningTrialScene.prompt.js");
const {
  bookEditAgentPrompt,
} = require("../dist/prompting/prompts/novel/director/bookEditAgent.prompt.js");
const {
  outlineWorkbenchDialogue,
} = require("../dist/prompting/prompts/outline/workbenchDialogue.prompt.js");
const {
  outlineInitialGeneratePrompt,
} = require("../dist/prompting/prompts/outline/outline.prompts.js");
const {
  outlineVolumeReviewPrompt,
} = require("../dist/prompting/prompts/outline/volumeReview.prompt.js");
const {
  outlineChapterReviewPrompt,
} = require("../dist/prompting/prompts/outline/chapterReview.prompt.js");
const {
  castReviewDialoguePrompt,
} = require("../dist/prompting/prompts/novel/character/castReviewDialogue.prompt.js");
const {
  volumeReviewDialoguePrompt,
} = require("../dist/prompting/prompts/novel/volume/reviewDialogue.prompt.js");
const {
  chapterReviewDialoguePrompt,
} = require("../dist/prompting/prompts/novel/chapterReview/dialogue.prompt.js");
const {
  proseReviewDialoguePrompt,
} = require("../dist/prompting/prompts/novel/proseReview/dialogue.prompt.js");
const {
  runtimeFallbackAnswerPrompt,
  runtimeSetupGuidancePrompt,
  runtimeSetupIdeationPrompt,
} = require("../dist/prompting/prompts/agent/runtime.prompts.js");

async function cleanupPersonalMemoryAndNovels(novelIds, genreIds = []) {
  await prisma.appSetting.deleteMany({
    where: {
      OR: [
        { key: PERSONAL_AUTHOR_MEMORY_SETTING_KEY },
        { key: { startsWith: NOVEL_PERSONAL_POLICY_KEY_PREFIX } },
      ],
    },
  });
  for (const novelId of novelIds) {
    await prisma.creativeDecision.deleteMany({ where: { novelId } });
    await prisma.character.deleteMany({ where: { novelId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
  for (const genreId of genreIds) {
    await prisma.novelGenre.deleteMany({ where: { id: genreId } });
  }
}

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/author-memory", authorMemoryRouter);
  app.use("/api", styleEngineRouter);

  const novelRouter = express.Router();
  registerNovelV1StudioRoutes({
    router: novelRouter,
    idParamsSchema: z.object({ id: z.string().trim().min(1) }),
  });
  app.use("/api/novels", novelRouter);
  app.use(errorHandler);
  return app;
}

test("Personal Author Writing Memory: survives novel deletion, enforces opt-in, genre matching, local mute, priority, and sanitized export/import", async () => {
  const novelA = "pam-book-a";
  const novelB = "pam-book-b";
  const novelC = "pam-book-c";
  const novelD = "pam-book-d";
  const novelE = "pam-book-e";
  const genreSuspense = "pam-genre-suspense";
  const genreFantasy = "pam-genre-fantasy";
  const allNovels = [novelA, novelB, novelC, novelD, novelE];
  const allGenres = [genreSuspense, genreFantasy];

  await cleanupPersonalMemoryAndNovels(allNovels, allGenres);

  await prisma.novelGenre.createMany({
    data: [
      { id: genreSuspense, name: "都市悬疑" },
      { id: genreFantasy, name: "东方奇幻" },
    ],
  });
  await prisma.novel.createMany({
    data: [
      { id: novelA, title: "源书甲", genreId: genreSuspense },
      { id: novelB, title: "悬疑新书乙", genreId: genreSuspense },
      { id: novelC, title: "奇幻新书丙", genreId: genreFantasy },
      { id: novelD, title: "直存个人书丁", genreId: genreSuspense },
      { id: novelE, title: "未开启书戊", genreId: genreSuspense },
    ],
  });
  await prisma.chapter.create({
    data: {
      id: `${novelB}-c1`,
      novelId: novelB,
      order: 1,
      title: "第1章",
      content: "雨夜里陈默推开旧门，桌上放着半杯凉茶。",
    },
  });

  const app = createTestApp();
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Confirm book rule with private manuscript excerpt on Book A, promote to Personal Writing Memory, then DELETE Book A
    const bookARule = await confirmAuthorPreference({
      novelId: novelA,
      dimension: "emotion",
      title: "用具体动作替代内心直白解释",
      ruleStatement: "表达悲伤或紧张时优先写具体动作与停顿，减少直接剖析内心。",
      scope: "book",
      examples: [{ beforeText: "他很难过", afterText: "源书甲绝密私稿片段不可泄露", chapterOrder: 1 }],
    });

    const promoteRes = await fetch(`${baseUrl}/api/novels/${novelA}/v1/preferences/${bookARule.id}/promote-to-personal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rationale: "留白比直接说破更有痛感" }),
    });
    assert.equal(promoteRes.status, 201);
    const promoteJson = await promoteRes.json();
    assert.equal(promoteJson.success, true);
    assert.equal(promoteJson.data.created, true);
    const promotedPersonalRuleId = promoteJson.data.personalRule.id;

    // Delete Book A entirely -> personal preference MUST survive and never contain Book A's private prose!
    await prisma.creativeDecision.deleteMany({ where: { novelId: novelA } });
    await prisma.novel.delete({ where: { id: novelA } });

    const profileRes = await fetch(`${baseUrl}/api/author-memory`);
    assert.equal(profileRes.status, 200);
    const profileJson = await profileRes.json();
    assert.equal(profileJson.data.defaultInheritForNovels, false, "default inheritance starts OFF");
    assert.equal(profileJson.data.rules.length, 1);
    assert.equal(profileJson.data.rules[0].id, promotedPersonalRuleId);
    assert.ok(!JSON.stringify(profileJson.data).includes("源书甲绝密私稿片段不可泄露"), "private manuscript prose must never enter personal memory");

    // 2. While defaultInheritForNovels is OFF, untouched Book B does NOT inherit personal rules
    const bookBOff = await resolveEffectiveAuthorPreferences({ novelId: novelB, chapterOrder: 1 });
    assert.equal(bookBOff.crossBookOptIn, false);
    assert.equal(bookBOff.effectiveRules.length, 0);

    // 3. Author enables global default inheritance, sets writing identity + red lines, and adds a genre-tagged rule ("悬疑")
    const overviewRes = await fetch(`${baseUrl}/api/author-memory/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        defaultInheritForNovels: true,
        writingIdentity: "偏爱冷峻克制的叙事，重视因果闭环与人物自洽。",
        personalRedLines: ["不写强行降智的误会", "不写廉价机械降神"],
      }),
    });
    assert.equal(overviewRes.status, 200);

    const suspenseRuleRes = await fetch(`${baseUrl}/api/author-memory/rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dimension: "plot",
        title: "悬疑线索保持客观呈现",
        ruleStatement: "关键物证先通过角色观察客观呈现，不提前由旁白点破真相。",
        genreTags: ["悬疑"],
      }),
    });
    assert.equal(suspenseRuleRes.status, 201);
    const suspenseRuleId = (await suspenseRuleRes.json()).data.rule.id;

    // Book B adds a book-scoped rule to check descending priority: book > author_long_term
    const bookBLocalRule = await confirmAuthorPreference({
      novelId: novelB,
      dimension: "dialogue",
      title: "刑侦对白简短克制",
      ruleStatement: "审讯与调查对白保持短句交锋。",
      scope: "book",
    });

    // 4. Verify Book B (都市悬疑) inherits BOTH universal + 悬疑 rule + identity + red lines, ordered below book-local rule
    const bookBStack = await resolveEffectiveAuthorPreferences({ novelId: novelB, chapterOrder: 1 });
    assert.equal(bookBStack.crossBookOptIn, true);
    assert.equal(bookBStack.effectiveRules.length, 3);
    assert.equal(bookBStack.effectiveRules[0].id, bookBLocalRule.id, "book rule must outrank personal long-term rules");
    assert.ok(bookBStack.effectiveRules.some((r) => r.id === promotedPersonalRuleId));
    assert.ok(bookBStack.effectiveRules.some((r) => r.id === suspenseRuleId));
    assert.equal(bookBStack.personalWritingIdentity, "偏爱冷峻克制的叙事，重视因果闭环与人物自洽。");
    assert.deepEqual(bookBStack.personalRedLines, ["不写强行降智的误会", "不写廉价机械降神"]);

    const formattedLines = formatResolvedAuthorPreferencesForPrompt(bookBStack);
    assert.ok(formattedLines.some((line) => line.includes("留白比直接说破更有痛感")), "rationale included in prompt guidance");
    assert.ok(formattedLines.some((line) => line.startsWith("[个人创作底色]")));
    assert.ok(formattedLines.some((line) => line.includes("[个人长期雷区] 不写强行降智的误会")));

    // F2 NovelContextReader & Second Draft consumer also receive inherited personal memory
    const f2BookB = await novelContextReader.readAuthorPreferences({ novelId: novelB, chapterOrder: 1 });
    assert.equal(f2BookB.effectiveScope.crossBookAuthorized, true);
    assert.equal(f2BookB.data.bookScopedOnly, false);
    assert.ok(f2BookB.data.confirmedDecisions.some((d) => d.category === "author_personal_identity"));
    assert.ok(f2BookB.data.confirmedDecisions.some((d) => d.category === "author_personal_red_line"));
    assert.ok(f2BookB.sources.some((s) => s.table === "AppSetting" && s.id === promotedPersonalRuleId));

    const secondDraftLines = await resolveSecondDraftAuthorPreferenceLines({
      novelId: novelB,
      chapters: [{ order: 1, content: "雨夜里陈默推开旧门，桌上放着半杯凉茶。" }],
    });
    assert.ok(secondDraftLines.some((line) => line.includes("悬疑线索保持客观呈现")));
    assert.ok(secondDraftLines.some((line) => line.startsWith("[个人创作底色]")));

    // 5. Verify Book C (东方奇幻) inherits universal rule ONLY, skipping 悬疑-tagged rule
    const bookCStack = await resolveEffectiveAuthorPreferences({ novelId: novelC, chapterOrder: 1 });
    assert.equal(bookCStack.effectiveRules.length, 1);
    assert.equal(bookCStack.effectiveRules[0].id, promotedPersonalRuleId);

    const managedC = await listManagedAuthorPreferences(novelC);
    const managedSuspenseRule = managedC.personalMemory.rules.find((r) => r.id === suspenseRuleId);
    assert.equal(managedSuspenseRule.genreMatched, false, "genre-mismatched rule should be flagged clearly for the UI");

    // 6. Per-book mute on Book B & per-book disable on Book C do NOT mutate global profile
    const muteRes = await fetch(`${baseUrl}/api/novels/${novelB}/v1/preferences/personal-policy`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mutedPersonalRuleIds: [suspenseRuleId],
        muteWritingIdentity: true,
        mutedRedLines: ["不写廉价机械降神"],
      }),
    });
    assert.equal(muteRes.status, 200);

    const bookBAfterMute = await resolveEffectiveAuthorPreferences({ novelId: novelB, chapterOrder: 1 });
    assert.ok(!bookBAfterMute.effectiveRules.some((r) => r.id === suspenseRuleId), "muted personal rule must be suppressed for Book B");
    assert.equal(bookBAfterMute.personalWritingIdentity, undefined, "muted identity must be suppressed for Book B");
    assert.deepEqual(bookBAfterMute.personalRedLines, ["不写强行降智的误会"]);

    const disableCRes = await fetch(`${baseUrl}/api/novels/${novelC}/v1/preferences/personal-policy`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inheritMode: "disabled" }),
    });
    assert.equal(disableCRes.status, 200);
    const bookCDisabled = await resolveEffectiveAuthorPreferences({ novelId: novelC, chapterOrder: 1 });
    assert.equal(bookCDisabled.crossBookOptIn, false);
    assert.equal(bookCDisabled.effectiveRules.length, 0);

    // 7. Direct confirmation into Personal Memory from Book D when global default is OFF:
    //    enables inheritance ONLY for Book D, keeping untouched Book E strictly OFF
    await fetch(`${baseUrl}/api/author-memory/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ defaultInheritForNovels: false }),
    });

    const confirmPersonalRes = await fetch(`${baseUrl}/api/novels/${novelD}/v1/preferences/confirm-personal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dimension: "ending",
        title: "章尾留有具体行动钩子",
        ruleStatement: "章节结尾优先停在具体抉择或未解异动上，避免空泛抒情收尾。",
        source: "candidate_confirmed",
      }),
    });
    assert.equal(confirmPersonalRes.status, 201);

    const bookDStack = await resolveEffectiveAuthorPreferences({ novelId: novelD, chapterOrder: 2 });
    assert.equal(bookDStack.crossBookOptIn, true, "confirming a personal rule inside Book D enables inheritance on Book D");
    assert.ok(bookDStack.effectiveRules.some((r) => r.title === "章尾留有具体行动钩子"));

    const bookEStack = await resolveEffectiveAuthorPreferences({ novelId: novelE, chapterOrder: 1 });
    assert.equal(bookEStack.crossBookOptIn, false, "untouched Book E must remain OFF when global default is OFF");
    assert.equal(bookEStack.effectiveRules.length, 0);

    // 8. Export (sanitized JSON + Markdown) and Import (merge dedupe + replace)
    const exportRes = await fetch(`${baseUrl}/api/author-memory/export`);
    assert.equal(exportRes.status, 200);
    const exportJson = await exportRes.json();
    assert.equal(exportJson.data.bundle.schemaVersion, 1);
    assert.equal(exportJson.data.bundle.profile.rules.length, 3);
    assert.ok(!JSON.stringify(exportJson.data.bundle).includes(novelA), "export must strip novel IDs");
    assert.ok(!JSON.stringify(exportJson.data.bundle).includes("源书甲"), "export must strip source novel titles");
    assert.ok(exportJson.data.markdown.includes("# 个人创作记忆档案"));
    assert.ok(exportJson.data.markdown.includes("偏爱冷峻克制的叙事"));

    // Merge identical bundle -> 0 imported, 3 duplicates skipped
    const mergeSameRes = await fetch(`${baseUrl}/api/author-memory/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "merge", bundle: exportJson.data.bundle }),
    });
    assert.equal(mergeSameRes.status, 200);
    const mergeSameJson = await mergeSameRes.json();
    assert.equal(mergeSameJson.data.importedCount, 0);
    assert.equal(mergeSameJson.data.skippedDuplicateCount, 3);

    // Merge bundle with 1 new rule -> 1 imported
    const augmentedBundle = {
      ...exportJson.data.bundle,
      profile: {
        ...exportJson.data.bundle.profile,
        rules: [
          ...exportJson.data.bundle.profile.rules,
          {
            dimension: "structure",
            title: "双线交替不超过三章",
            ruleStatement: "多视角叙事时，单条视角线连续推进不超过三章，防止主线失温。",
            genreTags: [],
            active: true,
          },
        ],
      },
    };
    const mergeNewRes = await fetch(`${baseUrl}/api/author-memory/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "merge", bundle: augmentedBundle }),
    });
    assert.equal(mergeNewRes.status, 200);
    const mergeNewJson = await mergeNewRes.json();
    assert.equal(mergeNewJson.data.importedCount, 1);
    assert.equal(mergeNewJson.data.profile.rules.length, 4);

    // Replace with clean minimal bundle -> replaces profile
    const replaceRes = await fetch(`${baseUrl}/api/author-memory/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "replace",
        bundle: {
          schemaVersion: 1,
          profile: {
            writingIdentity: "全新极简冷硬底色",
            personalRedLines: ["不写水字数对话"],
            rules: [
              {
                dimension: "language",
                title: "短句优先",
                ruleStatement: "动作戏多用短句与动词推进。",
                genreTags: [],
                active: true,
              },
            ],
          },
        },
      }),
    });
    assert.equal(replaceRes.status, 200);
    const replaceJson = await replaceRes.json();
    assert.equal(replaceJson.data.profile.writingIdentity, "全新极简冷硬底色");
    assert.deepEqual(replaceJson.data.profile.personalRedLines, ["不写水字数对话"]);
    assert.equal(replaceJson.data.profile.rules.length, 1);
    assert.equal(replaceJson.data.profile.rules[0].title, "短句优先");

    // 9. Promoting an author-marked AI-trace passage from chapter editing to global Anti-AI Rules (with dedupe)
    const antiAiRes1 = await fetch(`${baseUrl}/api/anti-ai-rules/from-feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aiPattern: "他深吸一口气，眼神中闪过一丝难以言喻的复杂情绪。",
        preferred: "他把烟掐灭，没再抬头。",
        note: "AI 味太重 · 避免心理总结套话",
        globalBaselineEnabled: true,
      }),
    });
    assert.equal(antiAiRes1.status, 201);
    const antiAiJson1 = await antiAiRes1.json();
    assert.equal(antiAiJson1.data.created, true);
    assert.equal(antiAiJson1.data.rule.type, "forbidden");
    assert.equal(antiAiJson1.data.rule.globalBaselineEnabled, true);
    assert.ok(antiAiJson1.data.rule.detectPatterns.length === 1);

    // Repeating the same marked AI trace deduplicates cleanly instead of failing with unique constraint error
    const antiAiRes2 = await fetch(`${baseUrl}/api/anti-ai-rules/from-feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aiPattern: "他深吸一口气，眼神中闪过一丝难以言喻的复杂情绪。",
        preferred: "用动作替代总结",
      }),
    });
    assert.equal(antiAiRes2.status, 200);
    const antiAiJson2 = await antiAiRes2.json();
    assert.equal(antiAiJson2.data.created, false);
    assert.equal(antiAiJson2.data.rule.id, antiAiJson1.data.rule.id);

    await prisma.antiAiRule.deleteMany({ where: { id: antiAiJson1.data.rule.id } });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await cleanupPersonalMemoryAndNovels(allNovels, allGenres);
  }
});

test("Personal Author Memory carries into Book Opening, Trial Scene, Book Edit, Outline, V2 Review Dialogues, and Creative Hub/Chat with opt-in, genre, kind, and mute boundaries", async () => {
  const novelOn = "pam-chat-book-on";
  const novelOff = "pam-chat-book-off";
  const genreSuspense = "pam-chat-genre-suspense";
  const genreFantasy = "pam-chat-genre-fantasy";
  const allNovels = [novelOn, novelOff];
  const allGenres = [genreSuspense, genreFantasy];

  await cleanupPersonalMemoryAndNovels(allNovels, allGenres);
  await prisma.novelGenre.createMany({
    data: [
      { id: genreSuspense, name: "都市悬疑" },
      { id: genreFantasy, name: "东方奇幻" },
    ],
  });
  await prisma.novel.createMany({
    data: [
      { id: novelOn, title: "暗巷迷踪", genreId: genreSuspense },
      { id: novelOff, title: "仙途问剑", genreId: genreFantasy },
    ],
  });

  try {
    const collab = await createPersonalAuthorPreferenceRule({
      dimension: "structure",
      memoryKind: "collaboration",
      title: "给两个反差方案",
      ruleStatement: "给剧情或开书建议时，每次提供两个反差较大的方向让我挑选。",
    });
    const tasteSuspense = await createPersonalAuthorPreferenceRule({
      dimension: "plot",
      memoryKind: "taste",
      title: "悬疑反派自洽",
      ruleStatement: "悬疑线反派必须有站得住脚的动机，不写脸谱化工具人。",
      genreTags: ["悬疑"],
    });
    const craft = await createPersonalAuthorPreferenceRule({
      dimension: "language",
      memoryKind: "craft",
      title: "克制留白",
      ruleStatement: "情绪高潮优先用动作和停顿呈现，少写直白心理总结。",
    });

    // 1. Default auto-inherit is OFF -> pre-book opening / trial / global chat get ZERO injection
    assert.equal(await resolvePreBookAssistantAuthorMemoryText({ db: prisma }), "");
    assert.equal(await resolveAssistantAuthorMemoryForContext({ db: prisma }), "");

    // 2. Turn ON global default auto-inherit
    await updatePersonalAuthorMemoryOverview({ defaultInheritForNovels: true });

    // Book Opening Turn 1 (genre unknown): universal + genre-tagged rules annotated explicitly
    const openingTurn1 = await resolvePreBookAssistantAuthorMemoryText({
      db: prisma,
      writingLanguage: "zh-CN",
      genreName: null,
      allowedKinds: ["collaboration", "taste", "craft"],
      includeGenreTaggedWhenGenreUnknown: true,
    });
    assert.ok(openingTurn1.includes("[合作习惯]"));
    assert.ok(openingTurn1.includes("两个反差较大"));
    assert.ok(openingTurn1.includes("[故事品味]"));
    assert.ok(openingTurn1.includes("仅适用于题材：悬疑"));
    assert.ok(openingTurn1.includes("[表达偏好]"));

    // Book Opening Turn 2 (genre decided = 东方奇幻): unrelated 悬疑 rule is filtered out
    const openingFantasy = await resolvePreBookAssistantAuthorMemoryText({
      db: prisma,
      writingLanguage: "zh-CN",
      genreName: "东方奇幻",
      allowedKinds: ["collaboration", "taste", "craft"],
      includeGenreTaggedWhenGenreUnknown: true,
    });
    assert.ok(openingFantasy.includes("两个反差较大"));
    assert.ok(!openingFantasy.includes("悬疑线反派"));

    // Book Opening Trial Scene: only taste + craft (omits pure chat collaboration habit)
    const trialSuspense = await resolvePreBookAssistantAuthorMemoryText({
      db: prisma,
      writingLanguage: "zh-CN",
      genreName: "都市悬疑",
      allowedKinds: ["taste", "craft"],
      includeGenreTaggedWhenGenreUnknown: false,
    });
    assert.ok(!trialSuspense.includes("两个反差较大"), "trial prose should skip pure chat collaboration habits");
    assert.ok(trialSuspense.includes("悬疑线反派"));
    assert.ok(trialSuspense.includes("克制留白"));

    // English formatting for English writing language
    const openingEn = await resolvePreBookAssistantAuthorMemoryText({
      db: prisma,
      writingLanguage: "en",
      genreName: "都市悬疑",
      allowedKinds: ["collaboration", "taste", "craft"],
    });
    assert.ok(openingEn.includes("[Collaboration Habits]"));
    assert.ok(openingEn.includes("[Story Taste]"));

    // 3. Book-scoped assistants respect book-level rules, per-book disable, and per-book muted rules
    await confirmAuthorPreference({
      novelId: novelOn,
      dimension: "dialogue",
      title: "对话带潜台词",
      ruleStatement: "审讯对话里每人各藏一层意图。",
      scope: "book",
    });
    await saveNovelPersonalPreferencePolicy(novelOn, {
      inheritMode: "default",
      mutedPersonalRuleIds: [craft.rule.id],
    });
    await saveNovelPersonalPreferencePolicy(novelOff, {
      inheritMode: "disabled",
    });

    const bookOnText = await resolveNovelAssistantAuthorMemoryText({
      novelId: novelOn,
      db: prisma,
    });
    assert.ok(bookOnText.includes("[本书已确认偏好]"));
    assert.ok(bookOnText.includes("审讯对话里每人各藏一层意图"));
    assert.ok(bookOnText.includes("[合作习惯]"));
    assert.ok(bookOnText.includes(collab.rule.title));
    assert.ok(bookOnText.includes(tasteSuspense.rule.title));
    assert.ok(!bookOnText.includes("克制留白"), "book-muted personal rule must be excluded");

    const bookOffText = await resolveNovelAssistantAuthorMemoryText({
      novelId: novelOff,
      db: prisma,
    });
    assert.equal(bookOffText, "", "novel with inheritMode=disabled and no book rules receives empty memory");

    // Context router sends novelId -> novel policy, no novelId -> pre-book personal memory
    assert.equal(
      await resolveAssistantAuthorMemoryForContext({ novelId: novelOff, db: prisma }),
      "",
    );
    const contextOnText = await resolveAssistantAuthorMemoryForContext({ novelId: novelOn, db: prisma });
    assert.ok(contextOnText.includes("审讯对话里每人各藏一层意图"));

    // 4. Verify all wired prompt assets render memory cleanly when present and stay clean when absent
    const openBaseInput = {
      catalogText: "题材库：都市悬疑",
      currentBriefText: "暂无",
      history: [],
      requestText: "我想写一本现代悬疑",
    };
    const [openV2SysOff, openV2HumanOff] = bookOpeningAgentPrompt.render(openBaseInput, { writingLanguage: "zh-CN" });
    assert.ok(!String(openV2SysOff.content).includes("作者个人记忆参考规则"));
    assert.ok(!String(openV2HumanOff.content).includes("=== Author Long-Term Memory ==="));

    const [openV2SysOn, openV2HumanOn] = bookOpeningAgentPrompt.render(
      { ...openBaseInput, authorMemoryText: openingTurn1 },
      { writingLanguage: "zh-CN" },
    );
    assert.ok(String(openV2SysOn.content).includes("作者个人记忆参考规则"));
    assert.ok(String(openV2HumanOn.content).includes("=== Author Long-Term Memory ==="));
    assert.ok(String(openV2HumanOn.content).includes("两个反差较大"));

    const [, openV3HumanOn] = bookOpeningAgentPromptV3.render(
      { ...openBaseInput, authorMemoryText: openingTurn1 },
      { writingLanguage: "zh-CN" },
    );
    assert.ok(String(openV3HumanOn.content).includes("=== Author Long-Term Memory ==="));

    const [trialSys, trialHuman] = bookOpeningTrialScenePrompt.render(
      {
        briefText: "书名：暗巷迷踪",
        authorMemoryText: trialSuspense,
        pov: "third_limited",
        pacing: "balanced",
        targetWords: 450,
      },
      { writingLanguage: "zh-CN" },
    );
    assert.ok(String(trialSys.content).includes("作者长期创作记忆"));
    assert.ok(String(trialHuman.content).includes("=== 作者长期创作记忆 ==="));
    assert.ok(String(trialHuman.content).includes("克制留白"));

    const [editSys, editHuman] = bookEditAgentPrompt.render(
      {
        snapshotText: "书名：暗巷迷踪",
        authorMemoryText: bookOnText,
        history: [],
        requestText: "把反派动机改扎实一点",
      },
      { writingLanguage: "zh-CN" },
    );
    assert.ok(String(editSys.content).includes("作者偏好与个人记忆参考"));
    assert.ok(String(editHuman.content).includes("=== Author Memory & Preferences ==="));
    assert.ok(String(editHuman.content).includes("悬疑反派自洽"));

    const [outlineSys, outlineHuman] = outlineWorkbenchDialogue.render({
      document: { story: { nodeId: "s1", title: "测试" } },
      baseVersion: 1,
      requestText: "讨论第二卷冲突",
      priorProposal: null,
      history: [],
      authorMemoryText: bookOnText,
    });
    assert.ok(String(outlineSys.content).includes("authorMemoryText"));
    assert.ok(String(outlineHuman.content).includes("悬疑反派自洽"));

    const [outlineInitSys, outlineInitHuman] = outlineInitialGeneratePrompt.render({
      idea: "写一个雨夜侦探故事",
      rough: true,
      authorMemoryText: openingTurn1,
    });
    assert.ok(String(outlineInitSys.content).includes("authorMemoryText"));
    assert.ok(String(outlineInitHuman.content).includes("两个反差较大"));

    const [outlineVolSys, outlineVolHuman] = outlineVolumeReviewPrompt.render({
      volume: { nodeId: "v1", title: "第一卷" },
      document: { volumes: [] },
      requestText: "加强本卷高潮",
      baseVersion: 1,
      history: [],
      priorProposal: null,
      authorMemoryText: bookOnText,
    });
    assert.ok(String(outlineVolSys.content).includes("authorMemoryText"));
    assert.ok(String(outlineVolHuman.content).includes("悬疑反派自洽"));

    const [outlineChapSys, outlineChapHuman] = outlineChapterReviewPrompt.render({
      chapter: { nodeId: "c1", title: "第1章" },
      document: { chapters: [] },
      requestText: "优化结尾钩子",
      baseVersion: 1,
      history: [],
      priorProposal: null,
      authorMemoryText: bookOnText,
    });
    assert.ok(String(outlineChapSys.content).includes("authorMemoryText"));
    assert.ok(String(outlineChapHuman.content).includes("悬疑反派自洽"));

    const [castSys, castHuman] = castReviewDialoguePrompt.render({
      storyInput: "都市悬疑",
      character: { name: "陈默", role: "主角", background: null, personality: "冷静", storyFunction: "破案", currentGoal: "查明真相" },
      cast: [],
      relations: [],
      history: [],
      priorProposal: null,
      authorMemory: bookOnText,
      requestText: "让性格更有锋芒",
    });
    assert.ok(String(castSys.content).includes("authorMemory"));
    assert.ok(String(castHuman.content).includes("审讯对话里每人各藏一层意图"));

    const [volSys, volHuman] = volumeReviewDialoguePrompt.render({
      storyInput: "都市悬疑",
      volume: { title: "第一卷", sortOrder: 1, summary: "开局", mainPromise: "破案", climax: "反转", nextVolumeHook: "线索" },
      previousVolume: null,
      nextVolume: null,
      history: [],
      priorProposal: null,
      authorMemory: bookOnText,
      requestText: "讨论高潮",
    });
    assert.ok(String(volSys.content).includes("authorMemory"));
    assert.ok(String(volHuman.content).includes("悬疑反派自洽"));

    const [chapSys, chapHuman] = chapterReviewDialoguePrompt.render({
      storyInput: "都市悬疑",
      volumeTitle: "第一卷",
      chapter: { order: 1, title: "第1章", summary: "案发", purpose: "引入", exclusiveEvent: null, endingState: null, nextChapterEntryState: null, styleContract: null },
      scenes: [],
      editor: { taskSheet: "审讯" },
      requestText: "讨论审讯张力",
      history: [],
      priorProposal: null,
      authorMemory: bookOnText,
    });
    assert.ok(String(chapSys.content).includes("authorMemory"));
    assert.ok(String(chapHuman.content).includes("审讯对话里每人各藏一层意图"));

    const [proseSys, proseHuman] = proseReviewDialoguePrompt.render({
      chapter: { order: 1, title: "第1章", taskSheet: null, mustAvoid: null },
      editor: { 1: "雨夜里灯光很暗。" },
      storyInput: "都市悬疑",
      requestText: "帮我润色第一段",
      history: [],
      priorProposal: null,
      authorMemory: bookOnText,
    });
    assert.ok(String(proseSys.content).includes("authorMemory"));
    assert.ok(String(proseHuman.content).includes("审讯对话里每人各藏一层意图"));

    const [fbSys] = runtimeFallbackAnswerPrompt.render({
      toolList: "- list_novels",
      goal: "帮我想个开篇方向",
      structuredIntentJson: "{}",
      summary: "完成",
      groundingFacts: "[]",
      authorMemoryText: openingTurn1,
    });
    assert.ok(String(fbSys.content).includes("两个反差较大"));

    const [guideSys] = runtimeSetupGuidancePrompt.render({
      sceneInstruction: "引导开书",
      goal: "我想写新书",
      intentFacts: "无",
      knownFacts: "无",
      authorMemoryText: openingTurn1,
    });
    assert.ok(String(guideSys.content).includes("两个反差较大"));

    const [ideateSys] = runtimeSetupIdeationPrompt.render({
      goal: "给我两套反派设定",
      structuredIntentJson: "{}",
      facts: "无",
      authorMemoryText: openingTurn1,
    });
    assert.ok(String(ideateSys.content).includes("悬疑线反派"));
  } finally {
    await cleanupPersonalMemoryAndNovels(allNovels, allGenres);
  }
});

test("parallel memory writes either persist or signal a conflict, and corrupt records are never replaced", async () => {
  const { getPersonalAuthorMemoryProfile } = require("../dist/services/novel/personalization");
  const key = PERSONAL_AUTHOR_MEMORY_SETTING_KEY;
  const initial = await prisma.appSetting.findUnique({ where: { key } });
  try {
    const writes = await Promise.allSettled(["parallelA", "parallelB"].map(title =>
      createPersonalAuthorPreferenceRule({ dimension: "emotion", title, ruleStatement: title })));
    assert.ok(writes.some(r => r.status === "fulfilled"));
    const saved = await getPersonalAuthorMemoryProfile();
    for (const result of writes) {
      if (result.status === "fulfilled") {
        assert.ok(saved.rules.some(rule => rule.id === result.value.rule.id));
      } else {
        assert.equal(result.reason.statusCode, 409);
        assert.equal(result.reason.details.uiMessage.key, "serviceErrors:authorMemoryChanged");
      }
    }
    for (const value of ["{", "{}", '{"version":2,"rules":[]}']) {
      await prisma.appSetting.update({ where: { key }, data: { value } });
      await assert.rejects(updatePersonalAuthorMemoryOverview({ writingIdentity: "replacement" }),
        error => error.details?.uiMessage?.key === "serviceErrors:authorMemoryUnreadable");
      assert.equal((await prisma.appSetting.findUniqueOrThrow({ where: { key } })).value, value);
    }
  } finally {
    if (initial) await prisma.appSetting.update({ where: { key }, data: { value: initial.value } });
    else await prisma.appSetting.deleteMany({ where: { key } });
  }
});

test("restoring an identical archive preserves per-book mutes and excludes the rule from the actual prompt", async () => {
  const { exportPersonalAuthorMemory, importPersonalAuthorMemory } = require("../dist/services/novel/personalization");
  const books = ["restore-muted", "restore-inherited"];
  await cleanupPersonalMemoryAndNovels(books, []);
  try {
    await prisma.novel.createMany({ data: books.map(id => ({ id, title: id })) });
    await updatePersonalAuthorMemoryOverview({ defaultInheritForNovels: true });
    const { rule } = await createPersonalAuthorPreferenceRule({
      dimension: "emotion", title: "shared preference", ruleStatement: "Use concrete details",
    });
    await saveNovelPersonalPreferencePolicy(books[0], { mutedPersonalRuleIds: [rule.id] });
    const { bundle } = await exportPersonalAuthorMemory();
    assert.ok(!JSON.stringify(bundle).includes(rule.id));
    await importPersonalAuthorMemory({ mode: "replace", bundle });
    for (const novelId of books) {
      const text = await resolveNovelAssistantAuthorMemoryText({ novelId });
      assert.equal(text.includes(rule.ruleStatement), novelId === books[1]);
    }
  } finally {
    await cleanupPersonalMemoryAndNovels(books, []);
  }
});

async function openMemoryApi(t) {
  const server = createTestApp().listen(0, "127.0.0.1");
  await require("node:events").once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return async (path, body, method = "POST", status = 200) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/author-memory${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await response.json();
    assert.equal(response.status, status, JSON.stringify(json));
    return json;
  };
}

test("an older memory editor cannot overwrite a later save or create a duplicate", async (t) => {
  await cleanupPersonalMemoryAndNovels([]);
  t.after(() => cleanupPersonalMemoryAndNovels([]));
  const api = await openMemoryApi(t);
  const content = (text) => ({ dimension: "language", memoryKind: "craft", title: text, ruleStatement: text });
  await api("/rules", content("Other"), "POST", 201);
  await api("/rules", content("Original"), "POST", 201);
  const a = (await api("", undefined, "GET")).data.rules[0];
  const b = (await api("", undefined, "GET")).data.rules[0];
  const path = "/rules/" + a.id;
  const edited = (await api(path, { ...content("Revised"), expectedUpdatedAt: a.updatedAt }, "PATCH")).data.rule;
  assert.notEqual(edited.updatedAt, a.updatedAt);
  await api(path, { ...content("Original"), genreTags: ["Fantasy"], expectedUpdatedAt: b.updatedAt }, "PATCH", 409);
  const duplicate = await api(path, { ...content("Other"), expectedUpdatedAt: edited.updatedAt }, "PATCH", 409);
  assert.equal(duplicate.uiMessage.key, "serviceErrors:authorMemoryDuplicate");
  await api(path, { active: false }, "PATCH", 400);
  const result = await api(path, { genreTags: ["History"], expectedUpdatedAt: edited.updatedAt }, "PATCH");
  assert.equal(result.data.rule.ruleStatement, "Revised");
  assert.deepEqual(result.data.rule.genreTags, ["History"]);
  const merged = await api("/rules", content("Revised"), "POST", 201);
  assert.equal(merged.data.created, false);
  await api(path, { active: false, expectedUpdatedAt: result.data.rule.updatedAt }, "PATCH", 409);
  const rules = (await api("", undefined, "GET")).data.rules;
  assert.equal(rules.length, 2);
  assert.equal(rules[0].active, true);
  assert.equal(rules[0].ruleStatement, "Revised");
});

test("legacy duplicates restore one-to-one across books and ambiguous replacement preserves the archive", async (t) => {
  const books = ["legacy-muted", "legacy-inherited"];
  await cleanupPersonalMemoryAndNovels(books);
  t.after(() => cleanupPersonalMemoryAndNovels(books));
  const api = await openMemoryApi(t);
  await prisma.novel.createMany({ data: books.map(id => ({ id, title: id })) });
  await updatePersonalAuthorMemoryOverview({ defaultInheritForNovels: true });
  const item = { dimension: "language", memoryKind: "craft", title: "Show details", ruleStatement: "Show details" };
  const { rule } = await createPersonalAuthorPreferenceRule(item);
  const key = PERSONAL_AUTHOR_MEMORY_SETTING_KEY;
  const read = async () => (await prisma.appSetting.findUniqueOrThrow({ where: { key } })).value;
  const old = JSON.parse(await read());
  old.rules.push({ ...rule, id: "legacy-paused", active: false, genreTags: ["History"] });
  await prisma.appSetting.update({ where: { key }, data: { value: JSON.stringify(old) } });
  await saveNovelPersonalPreferencePolicy(books[0], { mutedPersonalRuleIds: [rule.id] });
  const { bundle } = (await api("/export", undefined, "GET")).data;
  assert.ok(!JSON.stringify(bundle).includes(rule.id));
  const verifyBooks = async () => {
    for (const novelId of books) {
      const text = await resolveNovelAssistantAuthorMemoryText({ novelId });
      assert.equal(text.includes(item.ruleStatement), novelId === books[1]);
    }
  };
  await verifyBooks();
  for (const rules of [bundle.profile.rules, [...bundle.profile.rules].reverse()]) {
    const response = await api("/import", { mode: "replace", bundle: { ...bundle, profile: { ...bundle.profile, rules } } });
    const restored = response.data.profile.rules;
    assert.equal(restored.length, 2);
    assert.equal(restored.find(r => r.active).id, rule.id);
    assert.equal(restored.find(r => !r.active).id, "legacy-paused");
    assert.equal(response.data.skippedDuplicateCount, 0);
    await verifyBooks();
  }
  await api("/rules/" + rule.id, { active: false, expectedUpdatedAt: rule.updatedAt }, "PATCH", 409);
  const previous = await read();
  await api("/rules", item, "POST", 409);
  bundle.profile.rules[1].genreTags = ["Fantasy"];
  const ambiguous = await api("/import", { mode: "replace", bundle }, "POST", 409);
  assert.equal(ambiguous.uiMessage.key, "serviceErrors:authorMemoryRestoreAmbiguous");
  bundle.profile.rules.pop();
  await api("/import", { mode: "replace", bundle }, "POST", 409);
  assert.equal(await read(), previous);
  await verifyBooks();
});

test("memory import reports rule and red-line duplicates and capacity separately", async (t) => {
  await cleanupPersonalMemoryAndNovels([]);
  t.after(() => cleanupPersonalMemoryAndNovels([]));
  const api = await openMemoryApi(t);
  const lines = Array.from({ length: 19 }, (_, i) => "Boundary " + i);
  const rule = { dimension: "language", title: "Details", ruleStatement: "Details" };
  await updatePersonalAuthorMemoryOverview({ personalRedLines: lines });
  const importLines = async (personalRedLines) => api("/import", {
    mode: "merge", bundle: { schemaVersion: 1, profile: { rules: [rule], personalRedLines } },
  });
  const full = await importLines(["Final"]);
  assert.equal(full.data.importedRedLineCount, 1);
  assert.equal(full.data.profile.personalRedLines.length, 20);
  const extra = await importLines([" final ", "Overflow"]);
  assert.deepEqual(extra.data.profile.personalRedLines, [...lines, "Final"]);
  assert.equal(extra.data.importedRedLineCount, 0);
  assert.equal(extra.data.skippedDuplicateRedLineCount, 1);
  assert.equal(extra.data.skippedRedLineLimitCount, 1);
  assert.deepEqual(extra.uiMessage.params, {
    count: 0, skipped: 1, limit: 0, redLines: 0, redLineDuplicates: 1, redLineLimit: 1,
  });
  const exported = (await api("/export", undefined, "GET")).data.bundle;
  assert.deepEqual(exported.profile.personalRedLines, [...lines, "Final"]);

  const rules = Array.from({ length: 100 }, (_, i) => ({ ...rule, title: "Entry " + i }));
  const more = await api("/import", { mode: "merge", bundle: { schemaVersion: 1, profile: { rules } } });
  assert.equal(more.data.importedCount, 99);
  assert.equal(more.data.skippedDuplicateCount, 0);
  assert.equal(more.data.skippedLimitCount, 1);
  assert.equal(more.data.profile.rules.length, 100);
});
