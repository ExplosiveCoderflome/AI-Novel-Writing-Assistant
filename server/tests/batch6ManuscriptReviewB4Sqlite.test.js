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

  // 3. Edit chapter 1 -> in cross-chapter focused review, all peer chapters (1, 2, 3) become stale with localized uiMessage!
  await prisma.chapter.update({
    where: { id: "b4-lifecycle-ch-1" },
    data: { content: "第一章修改后的新正文内容。" },
  });
  const staleView = await projectTaskView("b4-lifecycle", created.id);
  assert.equal(staleView.coverage.staleCount, 3, "cross-chapter peer hashes must expire when ch 1 changes");
  assert.equal(staleView.status, "completed", "completed task with all chapters stale must stay completed, not insufficient_evidence");
  assert.equal(staleView.chapters[0].status, "stale");
  assert.equal(staleView.chapters[1].status, "stale");
  assert.equal(staleView.chapters[2].status, "stale");
  assert.equal(staleView.chapters[1].errorMessageUiMessage?.key, "directorNext:readerStudio.manuscriptReview.chapterStaleNotice");

  executedOrders.length = 0;
  await recheckAffectedChapters("b4-lifecycle", created.id);
  await waitForReviewTaskIdleForTest(created.id);
  assert.deepEqual(executedOrders.sort(), [1, 2, 3]);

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
  assert.equal(midrunView.status, "insufficient_evidence", "all-uncovered task must not masquerade as completed");
  assert.equal(midrunView.focusedSummary?.outcome, "insufficient_evidence");
  void runnerOriginal;
});

test("Batch 2B: 3-chapter cross-chapter context injection, partial insufficient gap propagation, adjacent sourceHash expiration, and ledger isolation", async (t) => {
  const novelId = "b2b-cross-chapter";
  await seedNovel(novelId, [
    { order: 1, title: "第一章 争执", content: "“这事没得商量。”林舟冷声说道。\n\n他转身合上账册。" },
    { order: 2, title: "第二章 复述", content: "“这事没得商量。”周宁冷声说道。\n\n桌上茶水已凉。" },
    { order: 3, title: "第三章 结尾", content: "林舟把旧信收入袖中，没有再说话。\n\n窗外天色渐暗。" },
    { order: 4, title: "第四章 范围外", content: "第四章位于审查范围之外。" },
  ]);

  const evidenceInputs = [];
  let synthesisInput = null;
  const ch3ReturnsInsufficientOnce = { value: true };

  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    if (asset.id === "novel.review.focused_plan") {
      return {
        output: {
          objective: "对比前三章角色对白声线是否趋同",
          reviewMode: "cross_chapter",
          targets: ["林舟", "周宁"],
          chapterRange: { fromOrder: 1, toOrder: 3, rationale: "锁定前三章" },
          comparisonMethod: "提取每章对白原句并横向对比语气与句式",
          requiredEvidence: ["角色对白原句"],
          uncertainties: [],
          needsClarification: false,
          clarificationQuestions: [],
          focusDimensions: ["dialogue_voice"],
        },
      };
    }
    if (asset.id === "novel.review.focused_chapter_evidence") {
      evidenceInputs.push(promptInput);
      if (promptInput.chapterOrder === 1) {
        return {
          output: {
            evidenceStatus: "matched",
            summary: "林舟采用冷硬短句。",
            observations: [{
              paragraph: 1,
              quote: "这事没得商量。",
              observation: "林舟对白强硬",
              dimension: "dialogue_voice",
              groupKey: "口吻趋同",
              severity: "medium",
              characterNames: ["林舟"],
              suggestion: "保持主角特征",
            }],
          },
        };
      }
      if (promptInput.chapterOrder === 2) {
        return {
          output: {
            evidenceStatus: "matched",
            summary: "周宁复用了完全相同的句式。",
            observations: [{
              paragraph: 1,
              quote: "这事没得商量。",
              observation: "周宁与林舟句式完全一致",
              dimension: "dialogue_voice",
              groupKey: "口吻趋同",
              severity: "high",
              characterNames: ["周宁"],
              suggestion: "调整周宁语气",
            }],
          },
        };
      }
      if (ch3ReturnsInsufficientOnce.value) {
        ch3ReturnsInsufficientOnce.value = false;
        return {
          output: {
            evidenceStatus: "insufficient_evidence",
            summary: "第三章无直接引语样本。",
            insufficientReason: "本章未出现角色对白",
            observations: [],
          },
        };
      }
      return {
        output: {
          evidenceStatus: "no_relevant_signal",
          summary: "第三章沉默收尾，无趋同对白。",
          observations: [],
        },
      };
    }
    if (asset.id === "novel.review.focused_cross_chapter_synthesis") {
      synthesisInput = promptInput;
      return {
        output: {
          conclusion: "前两章存在明确的跨章对白趋同问题。",
          coverageNote: "已按覆盖范围汇总。",
          groups: [{
            groupId: "g-voice",
            title: "对白口吻跨章趋同",
            summary: "第 1、2 章出现相同台词。",
            severity: "high",
            impact: "降低角色辨识度",
            editScope: "第 1、2 章第 1 段",
            chapterOrders: [1, 2, 3],
            evidences: [
              { chapterOrder: 1, paragraph: 1, quote: "这事没得商量。", note: "第 1 章" },
              { chapterOrder: 2, paragraph: 1, quote: "这事没得商量。", note: "第 2 章" },
            ],
            recommendedAction: "拉开两人语气差异",
          }],
        },
      };
    }
    throw new Error(`Unexpected asset: ${asset.id}`);
  });

  const beforeChSnapshot = await prisma.chapter.findMany({
    where: { novelId },
    orderBy: { order: "asc" },
    select: { id: true, content: true, chapterStatus: true, generationState: true, authorProvenance: true },
  });

  const plan = await planFocusedReview({ novelId, userRequest: "对比前三章角色说话是否太像？" });
  assert.equal(plan.reviewMode, "cross_chapter");

  const partialTask = await createAndStartReviewTask({
    novelId,
    kind: "focused_review",
    sourcePage: "studio",
    userRequest: "对比前三章角色说话是否太像？",
    plan,
  });
  await waitForReviewTaskIdleForTest(partialTask.id);
  const partialView = await projectTaskView(novelId, partialTask.id);

  // Verify every chapter evidence call got cross-chapter context (peerChapterSummaries)
  assert.equal(evidenceInputs.length, 3);
  const ch1Input = evidenceInputs.find((e) => e.chapterOrder === 1);
  assert.equal(ch1Input.reviewMode, "cross_chapter");
  assert.deepEqual(ch1Input.targetChapterRange, { fromOrder: 1, toOrder: 3, totalTargetChapters: 3 });
  assert.deepEqual(ch1Input.peerChapterSummaries.map((p) => p.chapterOrder), [2, 3]);
  assert.ok(ch1Input.peerChapterSummaries[0].summary.includes("周宁冷声说道"));

  // Verify synthesis received comparisonMethod, targets, and insufficientChapters with summary + reason
  assert.equal(partialView.status, "completed");
  assert.equal(partialView.focusedSummary.outcome, "partial_evidence");
  assert.equal(partialView.focusedSummary.coverageNoteUiMessage?.key, "directorNext:readerStudio.manuscriptReview.coverageNotePartial");
  assert.deepEqual(partialView.focusedSummary.groups[0].chapterOrders, [1, 2], "insufficient ch 3 must not leak into verified finding orders");
  assert.equal(synthesisInput.comparisonMethod, plan.comparisonMethod);
  assert.deepEqual(synthesisInput.targets, plan.targets);
  assert.equal(synthesisInput.insufficientChapters.length, 1);
  assert.equal(synthesisInput.insufficientChapters[0].chapterOrder, 3);
  assert.equal(synthesisInput.insufficientChapters[0].summary, "第三章无直接引语样本。");
  assert.equal(synthesisInput.insufficientChapters[0].insufficientReason, "本章未出现角色对白");

  // Single-chapter retry on insufficient_evidence ch 3 -> transitions task to conclusive
  await retryReviewTaskChapter(novelId, partialTask.id, `${novelId}-ch-3`);
  await waitForReviewTaskIdleForTest(partialTask.id);
  const conclusiveView = await projectTaskView(novelId, partialTask.id);
  assert.equal(conclusiveView.status, "completed");
  assert.equal(conclusiveView.coverage.checkedCount, 3);
  assert.equal(conclusiveView.coverage.insufficientEvidenceCount, 0);
  assert.equal(conclusiveView.focusedSummary.outcome, "conclusive");

  // Editing out-of-range ch 4 must NOT expire ch 1-3
  await prisma.chapter.update({
    where: { id: `${novelId}-ch-4` },
    data: { content: "第四章修改了，但不在审查范围内。" },
  });
  const afterCh4Edit = await projectTaskView(novelId, partialTask.id);
  assert.equal(afterCh4Edit.coverage.staleCount, 0);

  // Editing ch 1 MUST expire ch 1, adjacent ch 2, and peer ch 3
  await prisma.chapter.update({
    where: { id: `${novelId}-ch-1` },
    data: { content: "“这事还可以再议。”林舟改口说道。\n\n他转身合上账册。" },
  });
  const afterCh1Edit = await projectTaskView(novelId, partialTask.id);
  assert.equal(afterCh1Edit.coverage.staleCount, 3);
  assert.equal(afterCh1Edit.status, "completed", "editing a target chapter must not recast a completed cross-chapter task as insufficient_evidence");
  assert.ok(afterCh1Edit.chapters.every((ch) => ch.status === "stale"));
  assert.ok(afterCh1Edit.chapters.every((ch) => ch.errorMessageUiMessage?.key === "directorNext:readerStudio.manuscriptReview.chapterStaleNotice"));

  // Formal ledger isolation (#691 F1.5): zero writes to formal tables or chapter fields
  assert.equal(await prisma.directorFinalChapterCheck.count({ where: { chapterId: { startsWith: novelId } } }), 0);
  assert.equal(await prisma.auditReport.count({ where: { novelId } }), 0);
  assert.equal(await prisma.openConflict.count({ where: { novelId } }), 0);
  assert.equal(await prisma.payoffLedgerItem.count({ where: { novelId } }), 0);
  const afterChSnapshot = await prisma.chapter.findMany({
    where: { novelId },
    orderBy: { order: "asc" },
    select: { id: true, content: true, chapterStatus: true, generationState: true, authorProvenance: true },
  });
  assert.deepEqual(
    afterChSnapshot.map(({ id, chapterStatus, generationState, authorProvenance }) => ({
      id,
      chapterStatus,
      generationState,
      authorProvenance,
    })),
    beforeChSnapshot.map(({ id, chapterStatus, generationState, authorProvenance }) => ({
      id,
      chapterStatus,
      generationState,
      authorProvenance,
    })),
  );
});

test("Batch 2B: all-insufficient focused_review and full_book_checkup never persist as completed, project legacy rows honestly, and support single-chapter retry", async (t) => {
  const novelId = "b2b-all-insufficient";
  await seedNovel(novelId, [
    { order: 1, title: "一", content: "第一章正文。" },
    { order: 2, title: "二", content: "第二章正文。" },
    { order: 3, title: "三", content: "第三章正文。" },
  ]);

  let ch1RetryFixed = false;
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    if (asset.id === "novel.review.focused_chapter_evidence") {
      if (ch1RetryFixed && promptInput.chapterOrder === 1) {
        return {
          output: {
            evidenceStatus: "matched",
            summary: "重试后成功提取第一章事实。",
            observations: [{
              paragraph: 1,
              quote: "第一章正文。",
              observation: "已核验",
              dimension: "continuity",
              groupKey: "g1",
              severity: "low",
              characterNames: [],
              suggestion: "继续保持",
            }],
          },
        };
      }
      return {
        output: {
          evidenceStatus: "insufficient_evidence",
          summary: "无法提取有效证据。",
          insufficientReason: "本章缺少可比对片段",
          observations: [],
        },
      };
    }
    if (asset.id === "novel.review.focused_cross_chapter_synthesis") {
      return {
        output: {
          conclusion: "重试第 1 章后已形成局部结论。",
          coverageNote: "仅第 1 章已检查，其余 2 章证据不足。",
          groups: [],
        },
      };
    }
    if (asset.id === "novel.review.checkup_chapter_signals") {
      return {
        output: {
          evidenceStatus: "insufficient_evidence",
          summary: "体检证据不足。",
          insufficientReason: "缺少可核验信号",
          signals: [],
        },
      };
    }
    throw new Error(`Unexpected asset: ${asset.id}`);
  });

  // 1. All-insufficient focused_review
  const focused = await createAndStartReviewTask({
    novelId,
    kind: "focused_review",
    userRequest: "检查跨章伏笔",
  });
  await waitForReviewTaskIdleForTest(focused.id);
  const focusedView = await projectTaskView(novelId, focused.id);
  assert.equal(focusedView.status, "insufficient_evidence");
  assert.notEqual(focusedView.status, "completed");
  assert.ok(focusedView.focusedSummary);
  assert.equal(focusedView.focusedSummary.outcome, "insufficient_evidence");
  assert.equal(focusedView.focusedSummary.conclusionUiMessage?.key, "directorNext:readerStudio.manuscriptReview.focusedAllInsufficientConclusion");
  assert.equal(focusedView.focusedSummary.coverageNoteUiMessage?.key, "directorNext:readerStudio.manuscriptReview.coverageNoteZeroChecked");
  assert.equal(focusedView.lastErrorUiMessage?.key, "directorNext:readerStudio.manuscriptReview.focusedAllInsufficientConclusion");
  assert.equal(focusedView.coverage.checkedCount, 0);
  assert.equal(focusedView.coverage.insufficientEvidenceCount, 3);

  // 2. Single-chapter retry on ch 1 upgrades task from insufficient_evidence to completed with partial_evidence
  ch1RetryFixed = true;
  await retryReviewTaskChapter(novelId, focused.id, `${novelId}-ch-1`);
  await waitForReviewTaskIdleForTest(focused.id);
  const afterRetry = await projectTaskView(novelId, focused.id);
  assert.equal(afterRetry.status, "completed");
  assert.equal(afterRetry.coverage.checkedCount, 1);
  assert.equal(afterRetry.coverage.insufficientEvidenceCount, 2);
  assert.equal(afterRetry.focusedSummary.outcome, "partial_evidence");

  // 3. All-insufficient full_book_checkup
  const checkup = await createAndStartReviewTask({
    novelId,
    kind: "full_book_checkup",
    sourcePage: "studio",
  });
  await waitForReviewTaskIdleForTest(checkup.id);
  const checkupView = await projectTaskView(novelId, checkup.id);
  assert.equal(checkupView.status, "insufficient_evidence");
  assert.notEqual(checkupView.status, "completed");
  assert.ok(checkupView.checkupReport);
  assert.equal(checkupView.checkupReport.outcome, "insufficient_evidence");
  assert.equal(checkupView.checkupReport.overallHealthSummaryUiMessage?.key, "directorNext:readerStudio.manuscriptReview.checkupAllInsufficientSummary");
  assert.equal(checkupView.checkupReport.coverageNoteUiMessage?.key, "directorNext:readerStudio.manuscriptReview.coverageNoteZeroChecked");
  assert.equal(checkupView.lastErrorUiMessage?.key, "directorNext:readerStudio.manuscriptReview.checkupAllInsufficientSummary");
  assert.equal(checkupView.checkupReport.dimensions.length, 5);
  assert.ok(checkupView.checkupReport.dimensions.every((d) => (
    d.status === "insufficient_evidence"
    && d.summaryUiMessage?.key === "directorNext:readerStudio.manuscriptReview.dimNoCheckedEvidence"
  )));

  // 4. Legacy DB compatibility: old row stored as status="completed" with 0 checked must project as insufficient_evidence
  const legacyTask = await prisma.manuscriptReviewTask.create({
    data: {
      novelId,
      kind: "focused_review",
      status: "completed",
      sourcePage: "studio",
      manuscriptVersion: "legacy-v1",
      planFingerprint: "legacy-fp",
      modelKey: "default_route::default_model",
      userRequest: "旧任务",
      targetChapterIdsJson: JSON.stringify([`${novelId}-ch-1`]),
      summaryReportJson: null,
      lastError: null,
      chapters: {
        create: [{
          novelId,
          chapterId: `${novelId}-ch-1`,
          chapterOrder: 1,
          chapterTitle: "一",
          sourceHash: "legacy-unmatched-hash",
          cacheKey: "legacy-ck",
          status: "insufficient_evidence",
          errorMessage: "证据不足",
        }],
      },
    },
  });
  const unmatchedLegacyView = await projectTaskView(novelId, legacyTask.id);
  await prisma.manuscriptReviewTaskChapter.update({
    where: { taskId_chapterId: { taskId: legacyTask.id, chapterId: `${novelId}-ch-1` } },
    data: { sourceHash: unmatchedLegacyView.chapters[0].currentSourceHash },
  });
  const legacyView = await projectTaskView(novelId, legacyTask.id);
  assert.equal(legacyView.coverage.staleCount, 0, "legacy insufficient row must match current focused_review hash");
  assert.equal(legacyView.coverage.checkedCount, 0);
  assert.equal(legacyView.coverage.insufficientEvidenceCount, 1);
  assert.equal(legacyView.chapters[0].status, "insufficient_evidence");
  assert.equal(legacyView.chapters[0].sourceHash, legacyView.chapters[0].currentSourceHash);
  assert.equal(
    legacyView.status,
    "insufficient_evidence",
    `legacy zero-checked completed row must project as insufficient_evidence, got ${legacyView.status}`,
  );
  assert.ok(legacyView.focusedSummary);
  assert.equal(legacyView.focusedSummary.outcome, "insufficient_evidence");
  assert.equal(legacyView.lastErrorUiMessage?.key, "directorNext:readerStudio.manuscriptReview.focusedAllInsufficientConclusion");

  // 5. Formal ledger isolation (#691 F1.5) for all-insufficient checkup & focused_review
  assert.equal(await prisma.directorFinalChapterCheck.count({ where: { chapterId: { startsWith: novelId } } }), 0);
  assert.equal(await prisma.auditReport.count({ where: { novelId } }), 0);
  assert.equal(await prisma.openConflict.count({ where: { novelId } }), 0);
  assert.equal(await prisma.payoffLedgerItem.count({ where: { novelId } }), 0);
});

test("Batch 2B: 4-chapter full_book_checkup incremental recheck refreshes stale + adjacent + priority-linked chapters while preserving unaffected chapter", async (t) => {
  const novelId = "b2b-checkup-incremental";
  await seedNovel(novelId, [
    { order: 1, title: "第一章", content: "林舟在门口收起铜钥匙。" },
    { order: 2, title: "第二章", content: "周宁倒了杯热茶。" },
    { order: 3, title: "第三章", content: "窗外雨势平稳，无人谈及钥匙。" },
    { order: 4, title: "第四章", content: "林舟在结尾重新提起铜钥匙。" },
  ]);

  const scannedOrders = [];
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    if (asset.id === "novel.review.checkup_chapter_signals") {
      scannedOrders.push(promptInput.chapterOrder);
      return {
        output: {
          evidenceStatus: "no_relevant_signal",
          summary: `第 ${promptInput.chapterOrder} 章体检正常。`,
          signals: [],
        },
      };
    }
    if (asset.id === "novel.review.full_book_checkup_summary") {
      return {
        output: {
          overallHealthSummary: "整体稳健，需核对首尾铜钥匙呼应。",
          coverageNote: "已检查全部 4 章。",
          dimensions: [
            { dimension: "setting_and_resources", status: "watch", summary: "首尾道具关联", issueCount: 1, chapterOrders: [1, 4] },
          ],
          topPriorities: [{
            priorityId: "prio-link-1-4",
            rank: 1,
            dimension: "setting_and_resources",
            title: "核对首尾铜钥匙呼应",
            impact: "影响道具连续性",
            editScope: "第 1、4 章",
            chapterOrders: [1, 4],
            evidences: [],
            suggestedDirection: "确认钥匙来源一致",
            handoffPrompt: "核对第 1 章与第 4 章的铜钥匙描述",
          }],
        },
      };
    }
    throw new Error(`Unexpected asset: ${asset.id}`);
  });

  const task = await createAndStartReviewTask({
    novelId,
    kind: "full_book_checkup",
    sourcePage: "studio",
  });
  await waitForReviewTaskIdleForTest(task.id);
  const initialView = await projectTaskView(novelId, task.id);
  assert.equal(initialView.coverage.checkedCount, 4);

  // Edit chapter 1 -> ch 1 & adjacent ch 2 expire; ch 3 & ch 4 stay checked
  await prisma.chapter.update({
    where: { id: `${novelId}-ch-1` },
    data: { content: "林舟在门口收起黄铜钥匙。" },
  });
  const staleView = await projectTaskView(novelId, task.id);
  assert.equal(staleView.chapters[0].status, "stale");
  assert.equal(staleView.chapters[1].status, "stale");
  assert.equal(staleView.chapters[2].status, "checked");
  assert.equal(staleView.chapters[3].status, "checked");

  // Incremental recheck refreshes stale [1, 2] + priority-linked [4], preserving unaffected [3]
  scannedOrders.length = 0;
  await recheckAffectedChapters(novelId, task.id);
  await waitForReviewTaskIdleForTest(task.id);
  assert.deepEqual([...scannedOrders].sort((a, b) => a - b), [1, 2, 4]);
  const refreshedView = await projectTaskView(novelId, task.id);
  assert.equal(refreshedView.status, "completed");
  assert.equal(refreshedView.coverage.checkedCount, 4);
  assert.equal(refreshedView.coverage.staleCount, 0);
});

test("Batch 2B: completed cross-chapter review stays completed after all target chapters become stale", async (t) => {
  const novelId = "b2b-completed-all-stale";
  await seedNovel(novelId, [
    { order: 1, title: "第一章", content: "“这事没得商量。”林舟冷声说道。\n\n他转身合上账册。" },
    { order: 2, title: "第二章", content: "“这事没得商量。”周宁冷声说道。\n\n桌上茶水已凉。" },
    { order: 3, title: "第三章", content: "林舟把旧信收入袖中，没有再说话。" },
  ]);

  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    if (asset.id === "novel.review.focused_plan") {
      return {
        output: {
          objective: "对比三章对白声线",
          reviewMode: "cross_chapter",
          targets: ["林舟", "周宁"],
          chapterRange: { fromOrder: 1, toOrder: 3, rationale: "全书三章" },
          comparisonMethod: "提取对白原句并横向对比",
          requiredEvidence: ["角色对白原句"],
          uncertainties: [],
          needsClarification: false,
          clarificationQuestions: [],
          focusDimensions: ["dialogue_voice"],
        },
      };
    }
    if (asset.id === "novel.review.focused_chapter_evidence") {
      return {
        output: {
          evidenceStatus: "matched",
          summary: `第 ${promptInput.chapterOrder} 章已核验对白。`,
          observations: [{
            paragraph: 1,
            quote: promptInput.chapterOrder === 3 ? "林舟把旧信收入袖中" : "这事没得商量。",
            observation: "已核验",
            dimension: "dialogue_voice",
            groupKey: "声线",
            severity: "low",
            characterNames: [],
            suggestion: "保持",
          }],
        },
      };
    }
    if (asset.id === "novel.review.focused_cross_chapter_synthesis") {
      return {
        output: {
          conclusion: "三章对白已形成跨章结论。",
          coverageNote: "已检查全部 3 章。",
          groups: [],
        },
      };
    }
    throw new Error(`Unexpected asset: ${asset.id}`);
  });

  const created = await createAndStartReviewTask({
    novelId,
    kind: "focused_review",
    userRequest: "检查三章对白",
  });
  await waitForReviewTaskIdleForTest(created.id);
  const completedView = await projectTaskView(novelId, created.id);
  assert.equal(completedView.status, "completed");
  assert.equal(completedView.coverage.checkedCount, 3);
  assert.equal(completedView.coverage.staleCount, 0);
  assert.ok(completedView.focusedSummary);

  await prisma.chapter.update({
    where: { id: `${novelId}-ch-1` },
    data: { content: "“这事还可以再议。”林舟改口说道。\n\n他转身合上账册。" },
  });
  const staleView = await projectTaskView(novelId, created.id);
  assert.equal(staleView.coverage.checkedCount, 0);
  assert.equal(staleView.coverage.staleCount, 3);
  assert.equal(staleView.status, "completed", "completed -> chapter edited -> all stale must remain completed");
  assert.ok(staleView.chapters.every((ch) => ch.status === "stale" && ch.isStale));
  assert.equal(staleView.focusedSummary?.conclusion, completedView.focusedSummary.conclusion);
});

test("Batch 2B: in-flight chapter drift on a new run with no prior summary persists as insufficient_evidence", async (t) => {
  const novelId = "b2b-inflight-drift";
  await seedNovel(novelId, [
    { order: 1, title: "第一章", content: "“这事没得商量。”林舟冷声说道。\n\n他转身合上账册。" },
    { order: 2, title: "第二章", content: "“这事没得商量。”周宁冷声说道。\n\n桌上茶水已凉。" },
  ]);

  let editedDuringRun = false;
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    if (asset.id === "novel.review.focused_plan") {
      return {
        output: {
          objective: "对比两章对白",
          reviewMode: "cross_chapter",
          targets: ["林舟", "周宁"],
          chapterRange: { fromOrder: 1, toOrder: 2, rationale: "前两章" },
          comparisonMethod: "提取对白原句对比",
          requiredEvidence: ["角色对白原句"],
          uncertainties: [],
          needsClarification: false,
          clarificationQuestions: [],
          focusDimensions: ["dialogue_voice"],
        },
      };
    }
    if (asset.id === "novel.review.focused_chapter_evidence") {
      if (!editedDuringRun && promptInput.chapterOrder === 1) {
        editedDuringRun = true;
        await prisma.chapter.update({
          where: { id: `${novelId}-ch-1` },
          data: { content: "“这事还可以再议。”林舟改口说道。\n\n他转身合上账册。" },
        });
        await prisma.chapter.update({
          where: { id: `${novelId}-ch-2` },
          data: { content: "“这事还可以再议。”周宁改口说道。\n\n桌上茶水已凉。" },
        });
      }
      return {
        output: {
          evidenceStatus: "matched",
          summary: `第 ${promptInput.chapterOrder} 章已核验。`,
          observations: [{
            paragraph: 1,
            quote: "这事没得商量。",
            observation: "已核验",
            dimension: "dialogue_voice",
            groupKey: "声线",
            severity: "low",
            characterNames: [],
            suggestion: "保持",
          }],
        },
      };
    }
    if (asset.id === "novel.review.focused_cross_chapter_synthesis") {
      throw new Error("synthesis must not run when zero chapters remain checked after in-flight drift");
    }
    throw new Error(`Unexpected asset: ${asset.id}`);
  });

  const created = await createAndStartReviewTask({
    novelId,
    kind: "focused_review",
    userRequest: "检查两章对白",
  });
  await waitForReviewTaskIdleForTest(created.id);
  const view = await projectTaskView(novelId, created.id);
  assert.equal(view.coverage.checkedCount, 0);
  assert.ok(view.coverage.staleCount >= 1, "in-flight edits must mark chapters stale");
  assert.equal(view.status, "insufficient_evidence", "new run with no prior summary must not persist as completed");
  assert.ok(view.focusedSummary);
  assert.equal(view.focusedSummary.outcome, "insufficient_evidence");
  assert.equal(
    view.focusedSummary.conclusionUiMessage?.key,
    "directorNext:readerStudio.manuscriptReview.focusedInFlightDriftConclusion",
  );
  assert.equal(
    view.lastErrorUiMessage?.key,
    "directorNext:readerStudio.manuscriptReview.focusedInFlightDriftConclusion",
  );
  assert.ok(view.lastError && view.lastError.length > 0);
});

test("Batch 2B: rerunning an insufficient_evidence task with in-flight drift does not persist as completed", async (t) => {
  const novelId = "b2b-insuff-rerun-drift";
  await seedNovel(novelId, [
    { order: 1, title: "第一章", content: "“这事没得商量。”林舟冷声说道。\n\n他转身合上账册。" },
    { order: 2, title: "第二章", content: "“这事没得商量。”周宁冷声说道。\n\n桌上茶水已凉。" },
  ]);

  let rerunStarted = false;
  let editedDuringRerun = false;
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    if (asset.id === "novel.review.focused_plan") {
      return {
        output: {
          objective: "对比两章对白",
          reviewMode: "cross_chapter",
          targets: ["林舟", "周宁"],
          chapterRange: { fromOrder: 1, toOrder: 2, rationale: "前两章" },
          comparisonMethod: "提取对白原句对比",
          requiredEvidence: ["角色对白原句"],
          uncertainties: [],
          needsClarification: false,
          clarificationQuestions: [],
          focusDimensions: ["dialogue_voice"],
        },
      };
    }
    if (asset.id === "novel.review.focused_chapter_evidence") {
      if (rerunStarted && !editedDuringRerun && promptInput.chapterOrder === 1) {
        editedDuringRerun = true;
        await prisma.chapter.update({
          where: { id: `${novelId}-ch-1` },
          data: { content: "“这事还可以再议。”林舟改口说道。\n\n他转身合上账册。" },
        });
        await prisma.chapter.update({
          where: { id: `${novelId}-ch-2` },
          data: { content: "“这事还可以再议。”周宁改口说道。\n\n桌上茶水已凉。" },
        });
      }
      if (!rerunStarted) {
        return {
          output: {
            evidenceStatus: "insufficient_evidence",
            summary: "无法提取有效证据。",
            insufficientReason: "本章缺少可比对片段",
            observations: [],
          },
        };
      }
      return {
        output: {
          evidenceStatus: "matched",
          summary: `第 ${promptInput.chapterOrder} 章已核验。`,
          observations: [{
            paragraph: 1,
            quote: "这事没得商量。",
            observation: "已核验",
            dimension: "dialogue_voice",
            groupKey: "声线",
            severity: "low",
            characterNames: [],
            suggestion: "保持",
          }],
        },
      };
    }
    if (asset.id === "novel.review.focused_cross_chapter_synthesis") {
      throw new Error("synthesis must not run when zero chapters remain checked after insufficient-task rerun drift");
    }
    throw new Error(`Unexpected asset: ${asset.id}`);
  });

  const created = await createAndStartReviewTask({
    novelId,
    kind: "focused_review",
    userRequest: "检查两章对白",
  });
  await waitForReviewTaskIdleForTest(created.id);
  const firstView = await projectTaskView(novelId, created.id);
  assert.equal(firstView.status, "insufficient_evidence");
  assert.ok(firstView.focusedSummary);
  assert.equal(firstView.focusedSummary.outcome, "insufficient_evidence");

  rerunStarted = true;
  await resumeReviewTask(novelId, created.id);
  await waitForReviewTaskIdleForTest(created.id);
  const view = await projectTaskView(novelId, created.id);
  assert.equal(view.coverage.checkedCount, 0);
  assert.ok(view.coverage.staleCount >= 1, "in-flight edits during rerun must mark chapters stale");
  assert.equal(view.status, "insufficient_evidence", "rerun of insufficient_evidence must not persist as completed");
  assert.ok(view.focusedSummary);
  assert.equal(view.focusedSummary.outcome, "insufficient_evidence");
  assert.equal(
    view.focusedSummary.conclusionUiMessage?.key,
    "directorNext:readerStudio.manuscriptReview.focusedInFlightDriftConclusion",
  );
  assert.ok(view.lastError && view.lastError.length > 0);
});
