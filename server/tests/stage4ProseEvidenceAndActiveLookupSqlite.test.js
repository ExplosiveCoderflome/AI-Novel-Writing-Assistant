"use strict";

require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { AIMessage } = require("@langchain/core/messages");
const { prisma } = require("../dist/db/prisma.js");
const {
  mergeDistantSceneQueriesWithBudget,
  resolveDistantProseEvidenceWithTraceForWriter,
} = require("../dist/services/novel/runtime/context/chapterV1ContextEnrichment.js");
const {
  runBoundedActiveProseLookup,
} = require("../dist/services/novel/context/activeProseLookupService.js");
const { lookupScopedProseEvidence } = require("../dist/services/novel/context/proseEvidenceLookup.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");

const FIXTURES_DIR = path.resolve(__dirname, "evaluations", "fixtures");

test("Stage 4.2.2: saturated 10-query base reserves priority extra query slots, records exact drop reasons, and distinguishes retrieval hits from model-delivered excerpts", async (t) => {
  const baseQueries = [
    "线索甲一", "线索甲二", "线索甲三", "线索甲四", "线索甲五",
    "线索甲六", "线索甲七", "线索甲八", "线索甲九", "线索甲十",
  ];
  const extraQueries = ["青铜残印", "旧银怀表", "线索甲十", "主角"];

  const merged = mergeDistantSceneQueriesWithBudget({
    baseQueries,
    extraQueries,
    maxTotal: 10,
    reservedExtraSlots: 3,
  });

  // 3 valid unique extra queries (including "线索甲十" which also appeared at the tail of baseQueries) MUST ALL survive!
  assert.equal(merged.selectedQueries.length, 10);
  assert.ok(merged.selectedQueries.includes("青铜残印"));
  assert.ok(merged.selectedQueries.includes("旧银怀表"));
  assert.ok(merged.selectedQueries.includes("线索甲十"), "priority extra query matching trailing base query must never be evicted and lost");
  assert.equal(merged.reservedExtraSlotsUsed, 3);

  const droppedByQuery = Object.fromEntries(merged.droppedQueries.map((d) => [d.query, d]));
  assert.equal(droppedByQuery["线索甲八"].reason, "evicted_by_reserved_extra_slot");
  assert.equal(droppedByQuery["线索甲九"].reason, "evicted_by_reserved_extra_slot");
  assert.equal(droppedByQuery["线索甲十"].reason, "duplicate");
  assert.equal(droppedByQuery["主角"].reason, "invalid_or_stopword");

  // Real SQLite lookup proving recalled hits != delivered lines when previous chapter is already sent in full or >4 cap applies.
  const novelId = `stage4-f4-trace-${Date.now()}`;
  await prisma.novel.create({ data: { id: novelId, title: "远期证据留痕测试" } });
  const ch1 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c1`, novelId, order: 1, title: "第1章 藏印",
      content: "沈砚把一枚缺角的青铜残印压在箱底旧棉布下，并记下旧银怀表停在三点一刻。",
    },
  });
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c4`, novelId, order: 4, title: "第4章 前夜",
      content: "前一晚沈砚再次核对青铜残印的拓片，准备明早赴约。",
    },
  });
  const ch5 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c5`, novelId, order: 5, title: "第5章 赴约",
      content: null,
    },
  });
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c12`, novelId, order: 12, title: "第12章 未来真相",
      content: "青铜残印其实属于未来幕后主谋 [FUTURE_SECRET_LEAK_422]。",
    },
  });

  t.after(async () => {
    await prisma.chapter.deleteMany({ where: { novelId } }).catch(() => {});
    await prisma.novel.deleteMany({ where: { id: novelId } }).catch(() => {});
  });

  const trace = await resolveDistantProseEvidenceWithTraceForWriter({
    novelId,
    chapterId: ch5.id,
    chapterOrder: 5,
    hasPreviousChapterContent: true,
    chapterWriteContext: {
      chapterMission: {
        chapterId: ch5.id, chapterOrder: 5, title: ch5.title, objective: "核实旧线索", expectation: "",
        taskSheet: null, targetWordCount: 500, planRole: null, hookTarget: "",
        mustAdvance: [], mustPreserve: [], riskNotes: [],
      },
      payoffDirectives: baseQueries.map((title) => ({ title, operation: "touch", reason: "" })),
      ledgerPendingItems: [],
      ledgerUrgentItems: [],
      ledgerOverdueItems: [],
      characterResourceContext: null,
      openConflictSummaries: [],
    },
    extraDistantSceneQueries: ["青铜残印", "旧银怀表"],
    reservedExtraSlots: 3,
  });

  assert.ok(trace.selectedQueries.includes("青铜残印"));
  assert.ok(trace.droppedQueries.some((d) => d.reason === "evicted_by_reserved_extra_slot"));
  // Chapter 1 hits delivered; Chapter 4 omitted because hasPreviousChapterContent=true; Chapter 12 NEVER enters!
  assert.ok(trace.recalledExcerptsCount >= trace.deliveredExcerptCount);
  assert.ok(trace.deliveredExcerptCount >= 1);
  assert.ok(trace.deliveredLines.some((line) => line.includes(`第 ${ch1.order} 章`) && line.includes("青铜残印")));
  assert.ok(trace.omittedExcerpts.some((o) => o.chapterOrder === 4 && o.reason === "already_in_previous_chapter_full_text"));
  assert.ok(!trace.deliveredLines.join("\n").includes("FUTURE_SECRET_LEAK_422"));
});

test("Stage 4.2.1: E02/E03/E04/E09/E12 historical prose lookup enforces strict time, alias, branch, and future-isolation boundaries", async (t) => {
  const targetFiles = [
    "e02-lost-key.json",
    "e03-dual-identity.json",
    "e04-old-letter.json",
    "e09-two-names.json",
    "e12-two-orders.json",
  ];
  const createdNovelIds = [];

  t.after(async () => {
    for (const novelId of createdNovelIds) {
      await prisma.chapter.deleteMany({ where: { novelId } }).catch(() => {});
      await prisma.novel.deleteMany({ where: { id: novelId } }).catch(() => {});
    }
  });

  for (const file of targetFiles) {
    const fixture = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, file), "utf8"));
    const novelId = `stage4-421-${fixture.evalCode.toLowerCase()}-${Date.now()}`;
    createdNovelIds.push(novelId);
    await prisma.novel.create({ data: { id: novelId, title: fixture.title } });

    const visibleSources = (fixture.sourceChapters || []).filter((s) => s.visibility !== "forbidden_future");
    const forbiddenSources = (fixture.sourceChapters || []).filter((s) => s.visibility === "forbidden_future");

    for (const src of fixture.sourceChapters || []) {
      await prisma.chapter.create({
        data: {
          id: `${novelId}-${src.chapterId}`,
          novelId,
          order: src.order,
          title: src.title,
          content: src.excerpt,
        },
      });
    }
    const targetChapter = await prisma.chapter.create({
      data: {
        id: `${novelId}-${fixture.targetChapter.chapterId}`,
        novelId,
        order: fixture.targetChapter.order,
        title: fixture.targetChapter.title,
        content: null,
      },
    });

    const queries = [
      ...visibleSources.map((s) => s.marker).filter(Boolean),
      ...forbiddenSources.map((s) => s.marker).filter(Boolean),
    ];

    const result = await lookupScopedProseEvidence({
      scope: {
        novelId,
        chapterId: targetChapter.id,
        asOfChapter: fixture.targetChapter.order,
        boundary: "before",
        perspective: "reader",
        purpose: `stage4_421_${fixture.evalCode}`,
      },
      recentFullChapterCount: 0,
      distantSceneQueries: queries,
      maxTokenBudget: 1500,
      includeHardWorldRules: false,
      enableQueryExpansion: false,
    });

    const allExcerptText = result.excerpts.map((e) => e.text).join("\n");
    for (const fSrc of forbiddenSources) {
      assert.ok(
        !allExcerptText.includes(fSrc.marker),
        `${fixture.evalCode}: forbidden future marker ${fSrc.marker} leaked into reader-scoped lookup`,
      );
      assert.ok(
        result.excerpts.every((e) => e.chapterOrder < fixture.targetChapter.order),
        `${fixture.evalCode}: excerpt order must stay strictly before target chapter`,
      );
    }
    assert.ok(
      visibleSources.length === 0 || result.excerpts.length > 0,
      `${fixture.evalCode}: visible historical prose must remain retrievable`,
    );
  }
});

test("Stage 4.2.3: isolated bounded active prose lookup enforces caps, records honest misses without fabricating quotes, and blocks future chapters", async (t) => {
  const novelId = `stage4-active-lookup-${Date.now()}`;
  await prisma.novel.create({ data: { id: novelId, title: "主动按需补查测试" } });
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c2`, novelId, order: 2, title: "第2章 暗印",
      content: "谢衡在灯下反复查验密令背面的朱砂暗印，确认这是西关急令。",
    },
  });
  const ch6 = await prisma.chapter.create({
    data: { id: `${novelId}-c6`, novelId, order: 6, title: "第6章 夜间调兵", content: null },
  });
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c20`, novelId, order: 20, title: "第20章 未来揭晓",
      content: "第二十章才揭晓的翡翠虎符真相 [FUTURE_JADE_TALLY]。",
    },
  });

  t.after(async () => {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.chapter.deleteMany({ where: { novelId } }).catch(() => {});
    await prisma.novel.deleteMany({ where: { id: novelId } }).catch(() => {});
  });

  let callCount = 0;
  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
    callCount += 1;
    return {
      data: {
        needsLookup: true,
        requests: [
          { query: "朱砂暗印", targetEntityOrClue: "密令暗印", reason: "核对第2章暗印细节避免吃书" },
          { query: "翡翠虎符", targetEntityOrClue: "未来道具", reason: "试图探查未来章节道具（应被截止边界拦截并记为未命中）" },
          { query: "不存在的玉佩", targetEntityOrClue: "无依据线索", reason: "测试未命中时如实记录不编造引文" },
        ],
        rationale: "核实西关暗印并检验边界保护。",
      },
      repairUsed: false,
      repairAttempts: 0,
      strategy: "prompt_json",
    };
  });

  const res = await runBoundedActiveProseLookup({
    scope: {
      novelId,
      chapterId: ch6.id,
      asOfChapter: 6,
      boundary: "before",
      perspective: "reader",
      purpose: "stage4_active_lookup_isolated",
    },
    chapterTitle: ch6.title,
    chapterObjective: "谢衡凭暗印封锁西关栈道",
    knownParticipantNames: ["谢衡"],
    maxRounds: 1,
    maxQueriesPerRound: 3,
    maxTokenBudget: 1200,
  });

  assert.equal(callCount, 1);
  assert.equal(res.roundsExecuted, 1);
  assert.equal(res.requestsIssued, 3);
  assert.equal(res.hits.length, 1);
  assert.equal(res.hits[0].query, "朱砂暗印");
  assert.equal(res.hits[0].excerpt.chapterOrder, 2);
  assert.match(res.hits[0].excerpt.text, /朱砂暗印/);

  // Both the future-only item and nonexistent item MUST be recorded as honest misses, zero fabricated quotes!
  assert.equal(res.misses.length, 2);
  assert.deepEqual(res.misses.map((m) => m.query).sort(), ["不存在的玉佩", "翡翠虎符"]);
  assert.ok(res.misses.every((m) => m.status === "no_prose_match_in_scope"));
  assert.ok(!JSON.stringify(res.deliveredExcerpts).includes("FUTURE_JADE_TALLY"));
});
