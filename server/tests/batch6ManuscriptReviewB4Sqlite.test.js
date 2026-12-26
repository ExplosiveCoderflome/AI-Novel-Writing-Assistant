const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { once } = require("node:events");
const express = require("express");
const { z } = require("zod");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batch6-b4-review-"));
Object.assign(process.env, {
  AI_NOVEL_RUNTIME: "desktop",
  AI_NOVEL_APP_DATA_DIR: dir,
  DATABASE_URL: "file:" + path.join(dir, "batch6-b4.db").replaceAll("\\", "/"),
});

const { prisma } = require("../dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("../dist/db/runtimeMigrations");
const runner = require("../dist/prompting/core/promptRunner");
const {
  planFocusedReview,
  createAndStartReviewTask,
  projectTaskView,
  pauseReviewTask,
  resumeReviewTask,
  cancelReviewTask,
  retryReviewTaskChapter,
  recheckAffectedChapters,
  updateTaskItemDisposition,
  generateReviewCandidatePreview,
  recoverInterruptedReviewTasksOnStartup,
  waitForReviewTaskIdleForTest,
} = require("../dist/services/novel/manuscriptReview");
const {
  registerNovelManuscriptReviewRoutes,
} = require("../dist/modules/novel/production/http/novelManuscriptReviewRoutes");

let server;
let baseUrl;

before(async () => {
  await ensureRuntimeDatabaseReady();
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelManuscriptReviewRoutes({
    router,
    idParamsSchema: z.object({ id: z.string().trim().min(1) }),
  });
  app.use("/api/novels", router);
  app.use(require("../dist/middleware/errorHandler").errorHandler);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}/api/novels`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function seedNovel(id, chapters) {
  await prisma.novel.create({
    data: {
      id,
      title: `测试书-${id}`,
      description: "现实悬疑小说",
      directorVersion: "v2",
      estimatedChapterCount: chapters.length,
    },
  });
  await prisma.character.createMany({
    data: [
      { id: `${id}-c1`, novelId: id, name: "林舟", role: "主角" },
      { id: `${id}-c2`, novelId: id, name: "周宁", role: "配角" },
    ],
  });
  for (const ch of chapters) {
    await prisma.chapter.create({
      data: {
        id: `${id}-ch-${ch.order}`,
        novelId: id,
        order: ch.order,
        title: ch.title,
        content: ch.content,
        chapterStatus: ch.content ? "completed" : "unplanned",
        generationState: ch.content ? "approved" : "planned",
      },
    });
  }
}

test("B4 focused review: structured plan, honest coverage, quote verification, isolation from final checks, and cache reuse", async (t) => {
  await seedNovel("b4-focused", [
    { order: 1, title: "雨夜来客", content: "“这事没得商量。”林舟冷声说道。\n\n周宁只是低头整理茶杯。" },
    { order: 2, title: "旧档室", content: "“这事没得商量。”周宁冷声说道。\n\n窗外雨势渐密。" },
    { order: 3, title: "第三章空证", content: "两人各自沉默离开，没有对话。" },
    { order: 4, title: "第四章范围外", content: "第四章不在前两三章审查范围内。" },
  ]);

  let evidenceCalls = 0;
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    if (asset.id === "novel.review.focused_plan") {
      return {
        output: {
          objective: "检查主角与配角对白声线是否过于相似",
          targets: ["林舟", "周宁"],
          chapterRange: { fromOrder: 1, toOrder: 3, rationale: "先核查前 3 章核心互动" },
          comparisonMethod: "提取两人对白原句并对比句式与口癖",
          requiredEvidence: ["角色直接引语原句"],
          uncertainties: ["第 4 章未纳入本次范围"],
          needsClarification: false,
          clarificationQuestions: [],
          focusDimensions: ["dialogue_voice"],
        },
      };
    }
    if (asset.id === "novel.review.focused_chapter_evidence") {
      evidenceCalls += 1;
      if (promptInput.chapterOrder === 1) {
        return {
          output: {
            evidenceStatus: "matched",
            summary: "林舟使用冷硬短句。",
            observations: [{
              paragraph: 1,
              quote: "这事没得商量。",
              observation: "林舟口吻强硬",
              dimension: "dialogue_voice",
              groupKey: "口吻趋同",
              severity: "medium",
              characterNames: ["林舟"],
              suggestion: "增加角色专属措辞",
            }],
          },
        };
      }
      if (promptInput.chapterOrder === 2) {
        return {
          output: {
            evidenceStatus: "matched",
            summary: "周宁说出完全相同的句式。",
            observations: [{
              paragraph: 1,
              quote: "这事没得商量。",
              observation: "周宁与林舟句式一致",
              dimension: "dialogue_voice",
              groupKey: "口吻趋同",
              severity: "high",
              characterNames: ["周宁"],
              suggestion: "让周宁改用委婉绕弯的表达",
            }],
          },
        };
      }
      // Chapter 3 cites a hallucinated quote -> MUST be rejected and become insufficient_evidence
      return {
        output: {
          evidenceStatus: "matched",
          summary: "尝试引用不存在的对白。",
          observations: [{
            paragraph: 1,
            quote: "你根本不懂我的苦衷。",
            observation: "伪造引句",
            dimension: "dialogue_voice",
            groupKey: "口吻趋同",
            severity: "low",
            characterNames: ["林舟"],
            suggestion: "忽略",
          }],
        },
      };
    }
    if (asset.id === "novel.review.focused_cross_chapter_synthesis") {
      assert.deepEqual(promptInput.coverageStats.checkedChapterOrders, [1, 2]);
      assert.deepEqual(promptInput.coverageStats.uncoveredChapterOrders, []);
      assert.deepEqual(promptInput.coverageStats.insufficientChapterOrders, [3]);
      return {
        output: {
          conclusion: "在第 1～2 章已检查范围内，林舟与周宁出现完全一致的口癖。",
          coverageNote: "第 3 章证据不足，第 4 章未覆盖。",
          groups: [{
            groupId: "grp-voice",
            title: "两人对白口吻趋同",
            summary: "都使用了“这事没得商量。”",
            severity: "high",
            impact: "角色辨识度下降",
            editScope: "第 1～2 章第 1 段",
            chapterOrders: [1, 2, 4], // 4 is uncovered and must be filtered out!
            evidences: [
              { chapterOrder: 1, paragraph: 1, quote: "这事没得商量。", note: "林舟对白" },
              { chapterOrder: 2, paragraph: 1, quote: "这事没得商量。", note: "周宁对白" },
            ],
            recommendedAction: "调整周宁语气以拉开反差",
          }],
        },
      };
    }
    throw new Error(`Unexpected prompt asset: ${asset.id}`);
  });

  const plan = await planFocusedReview({
    novelId: "b4-focused",
    userRequest: "前几章角色说话是不是太像了？",
  });
  assert.equal(plan.needsClarification, false);
  assert.equal(plan.chapterRange.fromOrder, 1);
  assert.equal(plan.chapterRange.toOrder, 3);
  assert.equal(plan.estimatedCalls, 4);
  assert.ok(plan.estimatedTokens > 0);

  const task1 = await createAndStartReviewTask({
    novelId: "b4-focused",
    kind: "focused_review",
    sourcePage: "reader",
    userRequest: "前几章角色说话是不是太像了？",
    plan,
  });
  await waitForReviewTaskIdleForTest(task1.id);

  const view1 = await projectTaskView("b4-focused", task1.id);
  assert.equal(view1.status, "completed");
  assert.equal(view1.coverage.checkedCount, 2);
  assert.equal(view1.coverage.insufficientEvidenceCount, 1);
  assert.equal(view1.coverage.uncoveredCount, 0);
  assert.equal(view1.coverage.failedCount, 0);
  assert.equal(view1.coverage.staleCount, 0);
  assert.equal(view1.chapters.some((c) => c.chapterOrder === 4), false, "out-of-range ch 4 must not be listed as uncovered");
  assert.deepEqual(view1.focusedSummary.groups[0].chapterOrders, [1, 2], "uncovered ch 4 must never leak into summary");
  assert.equal(view1.focusedSummary.groups[0].evidences.every((e) => e.verified), true);
  assert.equal(evidenceCalls, 3);

  // Formal final review checks table MUST remain completely untouched!
  assert.equal(await prisma.directorFinalChapterCheck.count({
    where: { chapterId: { startsWith: "b4-focused" } },
  }), 0);

  // Second identical task MUST reuse ch 1 and ch 2 from cache (zero new evidence calls for them)
  evidenceCalls = 0;
  const task2 = await createAndStartReviewTask({
    novelId: "b4-focused",
    kind: "focused_review",
    sourcePage: "studio",
    userRequest: "前几章角色说话是不是太像了？",
    plan,
  });
  await waitForReviewTaskIdleForTest(task2.id);
  const view2 = await projectTaskView("b4-focused", task2.id);
  assert.equal(view2.coverage.reusedCount, 2);
  assert.equal(evidenceCalls, 1, "only non-cached ch 3 should re-invoke LLM");
});

test("B4 full-book checkup: five dimensions, top 3 cap, keep original, and read-only candidate preview", async (t) => {
  await seedNovel("b4-checkup", [
    { order: 1, title: "序幕", content: "林舟把铜钥匙扔进了井里。\n\n夜风很凉。" },
    { order: 2, title: "回屋", content: "林舟掏出铜钥匙打开抽屉。\n\n桌上留着旧信。" },
  ]);

  t.mock.method(runner, "runStructuredPrompt", async ({ asset }) => {
    if (asset.id === "novel.review.checkup_chapter_signals") {
      return {
        output: {
          evidenceStatus: "matched",
          summary: "发现钥匙去向线索。",
          signals: [{
            dimension: "setting_and_resources",
            paragraph: 1,
            quote: "林舟掏出铜钥匙打开抽屉。",
            signal: "疑似与前章落井冲突",
            severity: "high",
            characterNames: ["林舟"],
            crossChapterTag: "铜钥去向",
            suggestion: "改成备用钥匙",
          }],
        },
      };
    }
    if (asset.id === "novel.review.full_book_checkup_summary") {
      return {
        output: {
          overallHealthSummary: "整体节奏清晰，但关键道具存在冲突。",
          coverageNote: "已检查全部 2 章。",
          dimensions: [
            { dimension: "setting_and_resources", status: "attention", summary: "钥匙去向冲突", issueCount: 1, chapterOrders: [1, 2, 99] },
          ],
          topPriorities: [
            {
              priorityId: "prio-1",
              rank: 1,
              dimension: "setting_and_resources",
              title: "修正铜钥匙去向",
              impact: "读者会立即发现前后矛盾",
              editScope: "第 2 章第 1 段",
              chapterOrders: [2],
              evidences: [{ chapterOrder: 2, paragraph: 1, quote: "林舟掏出铜钥匙打开抽屉。", note: "道具冲突" }],
              suggestedDirection: "改为撬锁或备用钥匙",
              handoffPrompt: "请把第 2 章第 1 段的铜钥匙改为备用铜钥匙。",
            },
            {
              priorityId: "prio-2",
              rank: 2,
              dimension: "character_motivation_voice",
              title: "补强弃钥动机",
              impact: "动机略薄弱",
              editScope: "第 1 章第 1 段",
              chapterOrders: [1],
              evidences: [{ chapterOrder: 1, paragraph: 1, quote: "林舟把铜钥匙扔进了井里。", note: "动机" }],
              suggestedDirection: "增加犹豫动作",
              handoffPrompt: "补强林舟弃钥动机",
            },
            {
              priorityId: "prio-3",
              rank: 3,
              dimension: "pacing_and_ending_payoff",
              title: "拉长旧信悬念",
              impact: "结尾收束偏平",
              editScope: "第 2 章第 2 段",
              chapterOrders: [2],
              evidences: [{ chapterOrder: 2, paragraph: 2, quote: "桌上留着旧信。", note: "悬念" }],
              suggestedDirection: "点明信封封口特征",
              handoffPrompt: "强化第 2 章末尾旧信悬念",
            },
          ],
        },
      };
    }
    if (asset.id === "novel.review.checkup_candidate_preview") {
      return {
        output: {
          candidateText: "林舟取出备用黄铜钥匙，轻声打开了抽屉。",
          rationale: "消除与第 1 章丢钥情节的冲突",
          preservedConstraints: ["保持林舟动作克制", "保持抽屉与旧信不变"],
        },
      };
    }
    throw new Error(`Unexpected prompt: ${asset.id}`);
  });

  const task = await createAndStartReviewTask({
    novelId: "b4-checkup",
    kind: "full_book_checkup",
    sourcePage: "studio",
  });
  await waitForReviewTaskIdleForTest(task.id);
  const view = await projectTaskView("b4-checkup", task.id);
  assert.equal(view.checkupReport.dimensions.length, 5, "all five checkup dimensions must be present");
  const settingDim = view.checkupReport.dimensions.find((d) => d.dimension === "setting_and_resources");
  assert.deepEqual(settingDim.chapterOrders, [2], "insufficient ch 1 and uncovered ch 99 must be filtered out");
  for (const dim of view.checkupReport.dimensions) {
    if (dim.dimension === "setting_and_resources") continue;
    assert.equal(dim.status, "insufficient_evidence", `missing dimension ${dim.dimension} must not be forged as healthy`);
    assert.doesNotMatch(dim.summary, /暂未发现明显问题/);
    assert.deepEqual(dim.chapterOrders, []);
  }
  assert.equal(view.checkupReport.topPriorities.length, 3);

  const keptView = await updateTaskItemDisposition({
    novelId: "b4-checkup",
    taskId: task.id,
    itemKey: "prio-2",
    status: "kept",
  });
  assert.equal(keptView.dispositions["prio-2"].status, "kept");

  const originalCh2 = (await prisma.chapter.findUniqueOrThrow({ where: { id: "b4-checkup-ch-2" } })).content;
  const candidate = await generateReviewCandidatePreview({
    novelId: "b4-checkup",
    taskId: task.id,
    chapterOrder: 2,
    paragraph: 1,
    issueTitle: "修正铜钥匙去向",
    issueImpact: "道具冲突",
    suggestedDirection: "改为备用钥匙",
    itemKey: "prio-1",
  });
  assert.equal(candidate.candidateText, "林舟取出备用黄铜钥匙，轻声打开了抽屉。");
  const afterCh2 = (await prisma.chapter.findUniqueOrThrow({ where: { id: "b4-checkup-ch-2" } })).content;
  assert.equal(afterCh2, originalCh2, "candidate preview must never modify saved chapter content");
});

test("B4 resumable task lifecycle: pause/resume, server restart recovery, single-chapter retry, incremental recheck, and stale fencing", async (t) => {
  await seedNovel("b4-lifecycle", [
    { order: 1, title: "一", content: "第一章原始正文内容。" },
    { order: 2, title: "二", content: "第二章原始正文内容。" },
    { order: 3, title: "三", content: "第三章原始正文内容。" },
  ]);

  let failCh2Once = true;
  const executedOrders = [];

  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    if (asset.id === "novel.review.focused_chapter_evidence") {
      executedOrders.push(promptInput.chapterOrder);
      if (promptInput.chapterOrder === 2 && failCh2Once) {
        failCh2Once = false;
        throw new Error("模拟第 2 章临时超时");
      }
      return {
        output: {
          evidenceStatus: "no_relevant_signal",
          summary: `第 ${promptInput.chapterOrder} 章正常`,
          observations: [],
        },
      };
    }
    return {
      output: {
        conclusion: "已检查范围正常",
        coverageNote: "按实际已检章汇总",
        groups: [{
          groupId: "link-1-3",
          title: "首尾关联检查",
          summary: "第 1 章与第 3 章关联",
          severity: "low",
          impact: "轻度提醒",
          editScope: "第 1、3 章",
          chapterOrders: [1, 3],
          evidences: [],
          recommendedAction: "可忽略",
        }],
      },
    };
  });

  // 1. Run task where ch 2 fails; ch 1 and ch 3 succeed
  const created = await createAndStartReviewTask({
    novelId: "b4-lifecycle",
    kind: "focused_review",
    userRequest: "全书检查",
  });
  await waitForReviewTaskIdleForTest(created.id);
  const afterFirst = await projectTaskView("b4-lifecycle", created.id);
  assert.equal(afterFirst.coverage.checkedCount, 2);
  assert.equal(afterFirst.coverage.failedCount, 1);

  // 2. Retry ONLY failed chapter 2 (ch 1 & ch 3 must NOT re-run)
  executedOrders.length = 0;
  await retryReviewTaskChapter("b4-lifecycle", created.id, "b4-lifecycle-ch-2");
  await waitForReviewTaskIdleForTest(created.id);
  assert.deepEqual(executedOrders, [2]);
  const afterRetry = await projectTaskView("b4-lifecycle", created.id);
  assert.equal(afterRetry.coverage.checkedCount, 3);
  assert.equal(afterRetry.coverage.failedCount, 0);

  // 3. Edit chapter 1 -> ch 1 becomes stale, ch 2 & ch 3 stay valid; incremental recheck refreshes ch 1 + linked ch 3, NOT ch 2!
  await prisma.chapter.update({
    where: { id: "b4-lifecycle-ch-1" },
    data: { content: "第一章修改后的新正文内容。" },
  });
  const staleView = await projectTaskView("b4-lifecycle", created.id);
  assert.equal(staleView.coverage.staleCount, 1);
  assert.equal(staleView.chapters[0].status, "stale");
  assert.equal(staleView.chapters[1].status, "checked");

  executedOrders.length = 0;
  await recheckAffectedChapters("b4-lifecycle", created.id);
  await waitForReviewTaskIdleForTest(created.id);
  assert.deepEqual(executedOrders.sort(), [1, 3], "incremental recheck must only re-run stale ch 1 and linked ch 3");

  // 4. Server restart recovery: simulate task left running in DB
  await prisma.manuscriptReviewTask.update({
    where: { id: created.id },
    data: { status: "running", executionToken: "old-token" },
  });
  await prisma.manuscriptReviewTaskChapter.update({
    where: { taskId_chapterId: { taskId: created.id, chapterId: "b4-lifecycle-ch-3" } },
    data: { status: "running" },
  });
  const recovery = await recoverInterruptedReviewTasksOnStartup();
  assert.ok(recovery.pausedCount >= 1);
  const pausedView = await projectTaskView("b4-lifecycle", created.id);
  assert.equal(pausedView.status, "paused");
  assert.equal(pausedView.pendingManualRecovery, true);
  assert.equal(pausedView.pauseReason, "server_restarted");
  assert.equal(pausedView.chapters[0].status, "checked");
  assert.equal(pausedView.chapters[2].status, "pending");

  executedOrders.length = 0;
  await resumeReviewTask("b4-lifecycle", created.id);
  await waitForReviewTaskIdleForTest(created.id);
  assert.deepEqual(executedOrders, [3], "resume after restart must only run pending chapter 3");

  // 5. Pause & Cancel via HTTP API
  const listRes = await fetch(`${baseUrl}/b4-lifecycle/v1/review-tasks`);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.ok(listJson.data.length >= 1);

  await prisma.manuscriptReviewTask.update({
    where: { id: created.id },
    data: { status: "running", executionToken: "live-token" },
  });
  const pausedRes = await pauseReviewTask("b4-lifecycle", created.id);
  assert.equal(pausedRes.status, "paused");
  const cancelledRes = await cancelReviewTask("b4-lifecycle", created.id);
  assert.equal(cancelledRes.status, "cancelled");
  await assert.rejects(() => resumeReviewTask("b4-lifecycle", created.id), /已取消/);
});

test("B4 final_review uses consistent final manuscript hashes across create, poll, list, DirectorFinalChapterCheck, and recheckAffectedChapters", async (t) => {
  await seedNovel("b4-final", [
    { order: 1, title: "终章一", content: "林舟推开铁门，看见桌上放着封蜡信封。\n\n雨水顺着窗棂流下。" },
    { order: 2, title: "终章二", content: "周宁拆开封蜡信封，里面只有一张旧船票。\n\n远方传来汽笛声。" },
  ]);

  let callCount = 0;
  const inspectedOrders = [];
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    assert.equal(asset.id, "novel.director.final_inspection");
    callCount += 1;
    inspectedOrders.push(promptInput.chapter.order);
    if (promptInput.chapter.order === 1) {
      return {
        output: {
          findings: [{
            paragraph: 1,
            quote: "看见桌上放着封蜡信封。",
            problem: callCount > 2 ? "复查后仍需留意封蜡细节" : "封蜡来源交代略简略",
            advice: "可补一句信封来源暗示",
          }],
        },
      };
    }
    return {
      output: {
        findings: [{
          paragraph: 1,
          quote: "里面只有一张旧船票。",
          problem: "船票日期可更明确",
          advice: "补充年份信息",
        }],
      },
    };
  });

  const created = await createAndStartReviewTask({
    novelId: "b4-final",
    kind: "final_review",
    sourcePage: "final_review",
  });
  assert.equal(created.kind, "final_review");
  await waitForReviewTaskIdleForTest(created.id);

  // Project directly, listReviewTasks, and HTTP GET must ALL keep chapters checked and task completed.
  const projected = await projectTaskView("b4-final", created.id);
  assert.equal(projected.status, "completed");
  assert.equal(projected.coverage.checkedCount, 2);
  assert.equal(projected.coverage.staleCount, 0);
  assert.equal(projected.coverage.failedCount, 0);
  assert.ok(projected.chapters.every((ch) => ch.status === "checked" && !ch.isStale));
  assert.equal(projected.chapters[0].result.kind, "final_review");
  assert.equal(projected.chapters[0].result.findings[0].problem, "封蜡来源交代略简略");
  assert.equal(projected.chapters[1].result.findings[0].problem, "船票日期可更明确");

  const finalChecksCount = await prisma.directorFinalChapterCheck.count({
    where: { chapterId: { startsWith: "b4-final-ch-" } },
  });
  assert.equal(finalChecksCount, 2, "DirectorFinalChapterCheck must persist both chapters");

  const listRes = await fetch(`${baseUrl}/b4-final/v1/review-tasks?kind=final_review`);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.data[0].status, "completed");
  assert.equal(listJson.data[0].coverage.staleCount, 0);
  assert.ok(listJson.data[0].chapters.every((ch) => ch.status === "checked" && !ch.isStale));

  const detailRes = await fetch(`${baseUrl}/b4-final/v1/review-tasks/${created.id}`);
  assert.equal(detailRes.status, 200);
  const detailJson = await detailRes.json();
  assert.equal(detailJson.data.status, "completed");
  assert.equal(detailJson.data.coverage.checkedCount, 2);
  assert.equal(detailJson.data.chapters[0].result.findings[0].problem, "封蜡来源交代略简略");

  // Edit chapter 1 -> ch 1 becomes stale (and ch 2 may also drift because previousEnding changes in final_review hash).
  await prisma.chapter.update({
    where: { id: "b4-final-ch-1" },
    data: { content: "林舟缓缓推开铁门，看见桌上放着封蜡信封。\n\n雨水顺着窗棂不断流下。" },
  });
  const staleView = await projectTaskView("b4-final", created.id);
  assert.equal(staleView.chapters[0].status, "stale");
  assert.ok(staleView.coverage.staleCount >= 1);

  inspectedOrders.length = 0;
  await recheckAffectedChapters("b4-final", created.id);
  await waitForReviewTaskIdleForTest(created.id);

  const afterRecheck = await projectTaskView("b4-final", created.id);
  assert.ok(inspectedOrders.includes(1));
  assert.equal(afterRecheck.status, "completed", "recheckAffectedChapters must write compatible final_review hashes without 409");
  assert.equal(afterRecheck.coverage.checkedCount, 2);
  assert.equal(afterRecheck.coverage.staleCount, 0);
  assert.equal(afterRecheck.coverage.failedCount, 0);
  assert.equal(afterRecheck.chapters[0].result.findings[0].problem, "复查后仍需留意封蜡细节");
});

test("B4 drift fencing applies on chapter failure for both focused_review and final_review", async (t) => {
  await seedNovel("b4-drift-fail", [
    { order: 1, title: "漂移章", content: "林舟在门口停下脚步，抬头看着灯笼。" },
  ]);

  t.mock.method(runner, "runStructuredPrompt", async ({ asset }) => {
    if (asset.id === "novel.review.focused_chapter_evidence") {
      await prisma.chapter.update({
        where: { id: "b4-drift-fail-ch-1" },
        data: { content: "林舟已经推门走入屋内，桌上点着油灯。" },
      });
      throw new Error("模拟专项审查超时");
    }
    if (asset.id === "novel.director.final_inspection") {
      await prisma.chapter.update({
        where: { id: "b4-drift-fail-ch-1" },
        data: { content: "林舟合上旧账本，吹灭桌上的油灯。" },
      });
      throw new Error("模拟完稿检查超时");
    }
    throw new Error(`Unexpected prompt: ${asset.id}`);
  });

  const focusedTask = await createAndStartReviewTask({
    novelId: "b4-drift-fail",
    kind: "focused_review",
    userRequest: "检查动作衔接",
  });
  await waitForReviewTaskIdleForTest(focusedTask.id);
  const focusedView = await projectTaskView("b4-drift-fail", focusedTask.id);
  assert.equal(focusedView.chapters[0].status, "stale", "drifted chapter failure in focused_review must be marked stale");

  const finalTask = await createAndStartReviewTask({
    novelId: "b4-drift-fail",
    kind: "final_review",
    sourcePage: "final_review",
  });
  await waitForReviewTaskIdleForTest(finalTask.id);
  const finalView = await projectTaskView("b4-drift-fail", finalTask.id);
  assert.equal(finalView.chapters[0].status, "stale", "drifted chapter failure in final_review must be marked stale");
});

test("B4 excludes empty planned and out-of-range chapters from uncovered counts, rejects all-empty scopes, and still marks mid-run emptied chapters uncovered", async (t) => {
  const mixedChapters = [];
  for (let order = 1; order <= 36; order += 1) {
    mixedChapters.push({
      order,
      title: `第 ${order} 章`,
      content: order <= 3 ? `林舟在第 ${order} 章推开木门，说：“先看清楚。”` : "",
    });
  }
  await seedNovel("b4-empty-planned", mixedChapters);

  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    if (asset.id === "novel.review.focused_chapter_evidence") {
      return {
        output: {
          evidenceStatus: "matched",
          summary: "已检查。",
          observations: [{
            paragraph: 1,
            quote: "先看清楚。",
            observation: "开场冷静",
            dimension: "dialogue_voice",
            groupKey: "语气稳定",
            severity: "low",
            characterNames: ["林舟"],
            suggestion: "保持",
          }],
        },
      };
    }
    if (asset.id === "novel.review.focused_cross_chapter_synthesis") {
      assert.deepEqual(promptInput.coverageStats.checkedChapterOrders, [1, 2, 3]);
      assert.deepEqual(promptInput.coverageStats.uncoveredChapterOrders, []);
      return {
        output: {
          conclusion: "前三章语气统一。",
          coverageNote: "已覆盖范围内全部 3 章。",
          groups: [],
        },
      };
    }
    if (asset.id === "novel.review.checkup_chapter_signals") {
      return {
        output: {
          evidenceStatus: "matched",
          summary: "已体检。",
          signals: [],
        },
      };
    }
    if (asset.id === "novel.review.full_book_checkup_synthesis") {
      return {
        output: {
          overallSummary: "已体检 3 章可读正文。",
          dimensions: [
            { dimension: "character_motivation_voice", status: "healthy", summary: "稳定", evidences: [] },
            { dimension: "time_space", status: "healthy", summary: "稳定", evidences: [] },
            { dimension: "setting_resources", status: "healthy", summary: "稳定", evidences: [] },
            { dimension: "foreshadowing_promises", status: "healthy", summary: "稳定", evidences: [] },
            { dimension: "pacing_ending", status: "healthy", summary: "稳定", evidences: [] },
          ],
          topPriorities: [],
        },
      };
    }
    throw new Error(`Unexpected prompt: ${asset.id}`);
  });

  const focusedTask = await createAndStartReviewTask({
    novelId: "b4-empty-planned",
    kind: "focused_review",
    userRequest: "检查前三章语气",
    fromChapterOrder: 1,
    toChapterOrder: 3,
  });
  await waitForReviewTaskIdleForTest(focusedTask.id);
  const focusedView = await projectTaskView("b4-empty-planned", focusedTask.id);
  assert.equal(focusedView.coverage.checkedCount, 3);
  assert.equal(focusedView.coverage.uncoveredCount, 0);
  assert.equal(focusedView.chapters.length, 3);

  const checkupTask = await createAndStartReviewTask({
    novelId: "b4-empty-planned",
    kind: "full_book_checkup",
    fromChapterOrder: 1,
    toChapterOrder: 36,
  });
  await waitForReviewTaskIdleForTest(checkupTask.id);
  const checkupView = await projectTaskView("b4-empty-planned", checkupTask.id);
  assert.equal(checkupView.coverage.checkedCount, 3);
  assert.equal(checkupView.coverage.uncoveredCount, 0);
  assert.equal(checkupView.chapters.length, 3);

  await assert.rejects(
    () => createAndStartReviewTask({
      novelId: "b4-empty-planned",
      kind: "focused_review",
      userRequest: "检查空章范围",
      fromChapterOrder: 10,
      toChapterOrder: 15,
    }),
    (err) => err.statusCode === 409 && err.details?.uiMessage?.key === "serviceErrors:reviewTaskNoReadableChapters",
  );

  // Mid-run emptied chapter MUST still become uncovered during execution
  await seedNovel("b4-emptied-midrun", [
    { order: 1, title: "第一章", content: "林舟推开木门。" },
  ]);
  const runnerOriginal = runner.runStructuredPrompt;
  t.mock.method(runner, "runStructuredPrompt", async () => {
    throw new Error("should not call model for emptied chapter");
  });
  const midrunTask = await prisma.manuscriptReviewTask.create({
    data: {
      novelId: "b4-emptied-midrun",
      kind: "focused_review",
      status: "paused",
      sourcePage: "studio",
      manuscriptVersion: "v1",
      planFingerprint: "midrun",
      modelKey: "default_route::default_model",
      userRequest: "检查第一章",
      targetChapterIdsJson: JSON.stringify(["b4-emptied-midrun-ch-1"]),
      executionToken: "midrun-token",
      runEpoch: 1,
      pendingManualRecovery: true,
      chapters: {
        create: [{
          novelId: "b4-emptied-midrun",
          chapterId: "b4-emptied-midrun-ch-1",
          chapterOrder: 1,
          chapterTitle: "第一章",
          sourceHash: "h1",
          cacheKey: "k1",
          status: "pending",
        }],
      },
    },
  });
  await prisma.chapter.update({ where: { id: "b4-emptied-midrun-ch-1" }, data: { content: "" } });
  await resumeReviewTask("b4-emptied-midrun", midrunTask.id);
  await waitForReviewTaskIdleForTest(midrunTask.id);
  const midrunView = await projectTaskView("b4-emptied-midrun", midrunTask.id);
  assert.equal(midrunView.coverage.uncoveredCount, 1);
  assert.equal(midrunView.chapters[0].status, "uncovered");
  void runnerOriginal;
});
