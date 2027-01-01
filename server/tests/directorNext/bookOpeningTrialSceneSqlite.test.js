const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const express = require("express");
const Sqlite = require("better-sqlite3");
const { toJSONSchema } = require("zod");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "v2-stage3-opening-trial-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { AppError, errorHandler } = require("../../dist/middleware/errorHandler");
const { listRegisteredPromptAssets } = require("../../dist/prompting/registry");
const {
  bookOpeningTrialSceneOutputSchema,
  bookOpeningTrialScenePrompt,
} = require("../../dist/prompting/prompts/novel/director/bookOpeningTrialScene.prompt");
const {
  BookOpeningAgentService,
  bookOpeningAgentRouter,
  bookOpeningScopeKey,
  bookOpeningTrialScopeKey,
  buildOpeningConfirmRequest,
  buildOpeningTurnPayload,
  buildTrialScenePayload,
  createEmptyOpeningBrief,
} = require("../../dist/app/director/bookOpeningAgent");

test.after(async () => {
  await prisma.$disconnect();
});

async function seedOpeningSession(sessionId, options = {}) {
  const brief = {
    ...createEmptyOpeningBrief("zh-CN"),
    workingTitle: options.title ?? "雨夜账房",
    logline: options.logline ?? "一个小账房靠核对盐税旧账揭穿渡口黑幕。",
    sellingPoint: "靠数字推理与现实博弈反杀权贵。",
    coreConflict: "账本少了一笔赈灾银，交不出就要顶罪。",
    protagonistPath: "从最底层账房一步步撬动整座漕运利益网。",
    hookStrategy: "暴雨夜里一页被水泡糊的死账突然对不上尾数。",
    toneKeywords: ["冷峻", "悬疑"],
  };
  const payload = {
    ...buildOpeningTurnPayload({
      brief,
      quickReplies: ["就按这个方向"],
      readyToLaunch: true,
      missingNotes: [],
    }),
    ...(options.launchedNovelId ? { launchedNovelId: options.launchedNovelId, launchedTitle: brief.workingTitle } : {}),
  };
  await prisma.agentConversationTurn.create({
    data: {
      id: `turn_${sessionId}_1`,
      scopeKey: bookOpeningScopeKey(sessionId),
      requestText: "我想写雨夜小账房查案的故事",
      replyText: "已整理好右侧开书方案。",
      status: "completed",
      contextVersion: "ctx-1",
      resultPayloadJson: JSON.stringify(payload),
    },
  });
  return brief;
}

async function seedCompletedTrial(sessionId, trialId, overrides = {}) {
  const payload = buildTrialScenePayload({
    meta: {
      scenePrompt: overrides.scenePrompt ?? "暴雨夜核对盐税账本",
      pov: overrides.pov ?? "first_person",
      pacing: overrides.pacing ?? "fast_hook",
      toneNote: overrides.toneNote ?? "冷峻克制",
      targetWords: overrides.targetWords ?? 450,
      writingLanguage: overrides.writingLanguage ?? "zh-CN",
    },
    rawOutput: {
      prose: overrides.prose ?? "油灯的火苗被穿堂风压得矮了半寸，我把指腹按在第三栏的墨迹上，突然停住了算盘。",
      sceneTitle: overrides.sceneTitle ?? "漏水屋里的半页死账",
      voiceSummary: overrides.voiceSummary ?? "第一人称贴身视角，冷静克制，重动作与细节反差。",
      pacingSummary: overrides.pacingSummary ?? "开篇直接落入账目异常，节奏紧凑有钩子。",
      directionNote: overrides.directionNote ?? "保持第一人称冷静观察口吻，少直白心理独白，多用物件与账目细节推张力。",
    },
    adopted: Boolean(overrides.adopted),
    adoptedAt: overrides.adopted ? new Date().toISOString() : null,
  });
  await prisma.agentConversationTurn.create({
    data: {
      id: trialId,
      scopeKey: bookOpeningTrialScopeKey(sessionId),
      requestText: JSON.stringify({
        scenePrompt: payload.scenePrompt,
        pov: payload.pov,
        pacing: payload.pacing,
        toneNote: payload.toneNote,
        targetWords: payload.targetWords,
        writingLanguage: payload.writingLanguage,
      }),
      replyText: payload.prose,
      status: "completed",
      contextVersion: `trial-ctx-${trialId}`,
      resultId: trialId,
      resultPayloadJson: JSON.stringify(payload),
    },
  });
  return payload;
}

test("T14: bookOpeningTrialScenePrompt is registered, JSON-Schema serializable, streams prose first, and renders zh-CN/en", () => {
  const registered = listRegisteredPromptAssets();
  assert.equal(
    registered.some((asset) => asset.id === "novel.director.book_opening_trial_scene" && asset.version === "v1"),
    true,
    "Expected novel.director.book_opening_trial_scene@v1 to be registered in prompt registry",
  );

  const jsonSchema = toJSONSchema(bookOpeningTrialSceneOutputSchema);
  assert.equal(jsonSchema.type, "object");
  const keys = Object.keys(bookOpeningTrialSceneOutputSchema.shape);
  assert.equal(keys[0], "prose", "prose must be first key for live streaming preview");

  const zhMessages = bookOpeningTrialScenePrompt.render(
    {
      briefText: "暂定书名：雨夜账房",
      pov: "first_person",
      pacing: "fast_hook",
      toneNote: "冷峻克制",
      targetWords: 450,
    },
    { writingLanguage: "zh-CN" },
  );
  assert.equal(zhMessages.length, 2);
  assert.match(String(zhMessages[0].content), /第一人称/);
  assert.match(String(zhMessages[1].content), /冷峻克制/);

  const enMessages = bookOpeningTrialScenePrompt.render(
    {
      briefText: "Working Title: Rain Ledger",
      pov: "third_limited",
      pacing: "slow_burn",
      targetWords: 450,
    },
    { writingLanguage: "en" },
  );
  assert.match(String(enMessages[0].content), /TRIAL SCENE/);
  assert.match(String(enMessages[1].content), /Slow-burn/);
});

test("T15: buildOpeningConfirmRequest carries adopted trial POV/tone/pacing as launch guideline without occupying Chapter 1", () => {
  const brief = {
    ...createEmptyOpeningBrief("zh-CN"),
    workingTitle: "雨夜账房",
    logline: "小账房核账破局。",
    toneKeywords: ["悬疑"],
  };

  const withoutTrial = buildOpeningConfirmRequest({
    sessionId: "sess-no-trial",
    brief,
    conversationSummary: "",
  });
  assert.equal(withoutTrial.styleTone, "悬疑");
  assert.doesNotMatch(withoutTrial.idea, /开篇试写定调参考/);

  const withTrial = buildOpeningConfirmRequest({
    sessionId: "sess-with-trial",
    brief,
    conversationSummary: "",
    adoptedTrialPreference: {
      trialId: "trial-1",
      sceneTitle: "漏水屋里的半页死账",
      pov: "first_person",
      pacing: "fast_hook",
      toneNote: "冷峻克制",
      voiceSummary: "冷静细节驱动",
      pacingSummary: "开篇直入冲突",
      directionNote: "全程保持第一人称冷静观察，少心理直白解释。",
      adoptedAt: "2026-12-17T08:00:00.000Z",
    },
  });
  assert.match(withTrial.styleTone ?? "", /第一人称视角/);
  assert.match(withTrial.styleTone ?? "", /快节奏强钩子/);
  assert.match(withTrial.styleTone ?? "", /冷峻克制/);
  assert.match(withTrial.idea, /开篇试写定调参考/);
  assert.match(withTrial.idea, /不直接占用正式第 1 章正文/);
  assert.match(withTrial.idea, /全程保持第一人称冷静观察/);
});

test("T14+T15: trial scenes stay strictly isolated from formal shelf tables, support adopt/clear/delete/discard, and never pollute listSessions", async () => {
  const service = new BookOpeningAgentService(prisma);
  const sessionId = "sess_t14_isolation";
  await seedOpeningSession(sessionId);
  await seedCompletedTrial(sessionId, "trial_1", { pov: "first_person", pacing: "fast_hook", sceneTitle: "版本一" });
  await seedCompletedTrial(sessionId, "trial_2", { pov: "third_limited", pacing: "slow_burn", sceneTitle: "版本二" });

  // 1. Formal shelf / book tables MUST remain completely untouched (zero rows).
  assert.equal(await prisma.novel.count(), 0);
  assert.equal(await prisma.chapter.count(), 0);
  assert.equal(await prisma.character.count(), 0);
  assert.equal(await prisma.novelWorkflowTask.count(), 0);
  assert.equal(await prisma.directorNextRun.count(), 0);

  // 2. listSessions MUST NOT treat trial scopes as opening sessions.
  const sessions = await service.listSessions();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].sessionId, sessionId);

  // 3. Adopt trial_1, then switch adoption to trial_2 (mutually exclusive).
  const adopted1 = await service.adoptTrialScene(sessionId, "trial_1");
  assert.equal(adopted1.adoptedTrialPreference.trialId, "trial_1");
  assert.equal(adopted1.adoptedTrialPreference.pov, "first_person");

  const adopted2 = await service.adoptTrialScene(sessionId, "trial_2");
  assert.equal(adopted2.adoptedTrialPreference.trialId, "trial_2");
  assert.equal(adopted2.adoptedTrialPreference.pov, "third_limited");

  const sessionAfterAdopt = await service.getSession(sessionId);
  assert.equal(sessionAfterAdopt.trialScenes.length, 2);
  assert.equal(sessionAfterAdopt.adoptedTrialPreference?.trialId, "trial_2");
  assert.equal(sessionAfterAdopt.trialScenes.filter((item) => item.payload.adopted).length, 1);

  // 4. Verify HTTP routes including DELETE /trials/adoption precedence before DELETE /trials/:trialId.
  const app = express();
  app.use(express.json());
  app.use("/api/director-next", bookOpeningAgentRouter());
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  try {
    const { port } = server.address();
    const clearRes = await fetch(`http://127.0.0.1:${port}/api/director-next/book-opening-agent/sessions/${sessionId}/trials/adoption`, {
      method: "DELETE",
    });
    assert.equal(clearRes.status, 200);

    const afterClear = await service.getSession(sessionId);
    assert.equal(afterClear.adoptedTrialPreference, null);
    assert.equal(afterClear.trialScenes.length, 2, "Clearing adoption must keep saved trial takes intact");

    const adoptHttpRes = await fetch(`http://127.0.0.1:${port}/api/director-next/book-opening-agent/sessions/${sessionId}/trials/trial_1/adopt`, {
      method: "POST",
    });
    assert.equal(adoptHttpRes.status, 200);
    const adoptHttpJson = await adoptHttpRes.json();
    assert.equal(adoptHttpJson.data.adoptedTrialPreference.trialId, "trial_1");

    const deleteOneRes = await fetch(`http://127.0.0.1:${port}/api/director-next/book-opening-agent/sessions/${sessionId}/trials/trial_1`, {
      method: "DELETE",
    });
    assert.equal(deleteOneRes.status, 200);
    const afterDeleteOne = await service.getSession(sessionId);
    assert.equal(afterDeleteOne.trialScenes.length, 1);
    assert.equal(afterDeleteOne.adoptedTrialPreference, null);

    const discardAllRes = await fetch(`http://127.0.0.1:${port}/api/director-next/book-opening-agent/sessions/${sessionId}/trials`, {
      method: "DELETE",
    });
    assert.equal(discardAllRes.status, 200);
  } finally {
    server.close();
  }

  // 5. After discarding all trials, main opening conversation & brief remain intact, and shelf tables remain zero.
  const finalSession = await service.getSession(sessionId);
  assert.equal(finalSession.trialScenes.length, 0);
  assert.equal(finalSession.adoptedTrialPreference, null);
  assert.equal(finalSession.brief?.workingTitle, "雨夜账房");
  assert.equal(finalSession.turns.length, 1);
  assert.equal(await prisma.novel.count(), 0);
  assert.equal(await prisma.chapter.count(), 0);
});

test("T14: launched sessions reject new trial generation and adoption with 409", async () => {
  const service = new BookOpeningAgentService(prisma);
  const launchedSessionId = "sess_t14_launched";
  await seedOpeningSession(launchedSessionId, { launchedNovelId: "novel_already_created" });
  await seedCompletedTrial(launchedSessionId, "trial_old");

  await assert.rejects(
    () => service.createTrialScene(launchedSessionId, {
      requestId: "trial_new_blocked",
      pov: "first_person",
      pacing: "fast_hook",
      targetWords: 450,
    }),
    (error) => error instanceof AppError && error.statusCode === 409,
  );

  await assert.rejects(
    () => service.adoptTrialScene(launchedSessionId, "trial_old"),
    (error) => error instanceof AppError && error.statusCode === 409,
  );
});

test("#595: English trial scene up to 720 words (~4800 chars) passes prose schema while exceeding 6000 chars fails", () => {
  const englishProse4800 = `${"The harbor fog swallowed the iron lantern along the stone pier. ".repeat(76)}He paused.`;
  assert.ok(englishProse4800.length > 3600 && englishProse4800.length <= 6000);
  const parsed = bookOpeningTrialSceneOutputSchema.safeParse({
    prose: englishProse4800,
    sceneTitle: "Fog at the Stone Pier",
    voiceSummary: "Close third-person limited with taut atmospheric detail.",
    pacingSummary: "Slow-burn opening building toward the harbor confrontation.",
    directionNote: "Keep restrained sensory pacing and avoid omniscient exposition.",
  });
  assert.equal(parsed.success, true);

  const oversized = bookOpeningTrialSceneOutputSchema.safeParse({
    prose: "a".repeat(6001),
    sceneTitle: "Too Long",
    voiceSummary: "Voice",
    pacingSummary: "Pacing",
    directionNote: "Note",
  });
  assert.equal(oversized.success, false);
});
