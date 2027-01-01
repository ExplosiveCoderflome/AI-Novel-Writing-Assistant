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
  resolveEffectiveAuthorPreferences,
  formatResolvedAuthorPreferencesForPrompt,
  resolveSecondDraftAuthorPreferenceLines,
  listManagedAuthorPreferences,
} = require("../dist/services/novel/personalization/index.js");
const { novelContextReader } = require("../dist/services/novel/context/index.js");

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
