const test = require("node:test");
const assert = require("node:assert/strict");

const { prisma } = require("../dist/db/prisma.js");
const { novelEventBus } = require("../dist/events/index.js");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts.js");
const {
  ChapterContentPersistenceError,
  ChapterContentVersionConflictError,
  ChapterLifecycleService,
  isChapterContentPersistenceFailure,
  isChapterContentVersionConflict,
} = require("../dist/services/novel/runtime/lifecycle/ChapterLifecycleService.js");
const {
  DEFAULT_DIRECTOR_ISSUE_POLICY,
  DIRECTOR_ISSUE_GOVERNANCE_VERSION,
  resolveDirectorIssueDecision,
} = require("../../shared/dist/types/directorIssue.js");
const {
  directorIssueService,
} = require("../dist/services/novel/director/issues/index.js");
const {
  NovelPipelineExecutor,
} = require("../dist/services/novel/production/NovelPipelineExecutor.js");

test("saveWorkingContent exposes uncertain正文 persistence as a safety error", async () => {
  const originalUpdate = prisma.chapter.update;
  prisma.chapter.update = async () => {
    throw new Error("database write unavailable");
  };

  try {
    const service = new ChapterLifecycleService();
    await assert.rejects(
      () => service.saveWorkingContent({
        novelId: "novel-1",
        chapterId: "chapter-1",
        content: "可保存的章节正文。",
        generationState: "drafted",
      }),
      (error) => {
        assert.equal(error instanceof ChapterContentPersistenceError, true);
        assert.equal(error.chapterId, "chapter-1");
        assert.match(error.message, /正文保存失败/);
        return true;
      },
    );
  } finally {
    prisma.chapter.update = originalUpdate;
  }
});

test("version conflicts are classified separately from storage persistence failures", () => {
  const conflict = new ChapterContentVersionConflictError("chapter-1");
  const storageFailure = new ChapterContentPersistenceError("chapter-1", "正文保存失败");
  const transient = new Error("provider unavailable");
  assert.equal(isChapterContentVersionConflict(conflict), true);
  assert.equal(isChapterContentVersionConflict(storageFailure), false);
  assert.equal(isChapterContentPersistenceFailure(conflict), false);
  assert.equal(isChapterContentPersistenceFailure(storageFailure), true);
  assert.equal(isChapterContentPersistenceFailure(transient), false);
});

test("pipeline pauses for manual confirmation instead of retrying or failing when a fenced save detects a concurrent author edit", async (t) => {
  stubDatabaseMethod(t, prisma.chapterAutomaticAttempt, "findUnique", async () => null);
  stubDatabaseMethod(t, prisma.chapterAutomaticAttempt, "create", async () => {
    assert.fail("a rejected fenced save must not claim an automatic retry");
  });
  const originals = {
    generationFindUnique: prisma.generationJob.findUnique,
    generationUpdate: prisma.generationJob.update,
    novelFindUnique: prisma.novel.findUnique,
    chapterFindMany: prisma.chapter.findMany,
    emit: novelEventBus.emit,
  };
  const updates = [];
  let generationCalls = 0;

  prisma.generationJob.findUnique = async (input) => {
    if (input.select?.startedAt) {
      return {
        startedAt: null,
        completedCount: 0,
        totalCount: 1,
        retryCount: 0,
        payload: JSON.stringify({
          provider: "deepseek",
          model: "deepseek-chat",
          maxRetries: 1,
          runMode: "fast",
          autoReview: true,
          autoRepair: true,
          skipCompleted: true,
          qualityThreshold: 75,
          repairMode: "light_repair",
          controlPolicy: { advanceMode: "full_book_autopilot" },
        }),
      };
    }
    if (input.select?.status) {
      return { status: "running", cancelRequestedAt: null };
    }
    throw new Error(`Unexpected generationJob lookup: ${JSON.stringify(input)}`);
  };
  prisma.generationJob.update = async (input) => {
    updates.push(input);
    return input;
  };
  prisma.novel.findUnique = async () => ({
    id: "novel-1",
    title: "测试小说",
    estimatedChapterCount: 1,
  });
  prisma.chapter.findMany = async () => [{
    id: "chapter-1",
    order: 1,
    title: "第一章",
    content: "作者刚保存的正文",
    artifactSyncCheckpoints: [],
  }];
  novelEventBus.emit = async () => undefined;

  const executor = new NovelPipelineExecutor({
    async runPipelineChapter() {
      generationCalls += 1;
      throw new ChapterContentVersionConflictError("chapter-1");
    },
  });

  try {
    await executor.execute("job-1", "novel-1", {
      startOrder: 1,
      endOrder: 1,
      provider: "deepseek",
      model: "deepseek-chat",
      temperature: 0.7,
      maxRetries: 1,
      runMode: "fast",
      autoReview: true,
      autoRepair: true,
      skipCompleted: true,
      qualityThreshold: 75,
      repairMode: "light_repair",
      controlPolicy: { advanceMode: "full_book_autopilot" },
    });

    assert.equal(generationCalls, 1, "the author's saved text must not be regenerated");
    const finalUpdate = updates.at(-1);
    assert.equal(finalUpdate.data.status, "queued");
    assert.equal(finalUpdate.data.pendingManualRecovery, true);
    assert.match(finalUpdate.data.error, /已被修改/);
    assert.doesNotMatch(finalUpdate.data.error, /无法确认已保存/);
  } finally {
    prisma.generationJob.findUnique = originals.generationFindUnique;
    prisma.generationJob.update = originals.generationUpdate;
    prisma.novel.findUnique = originals.novelFindUnique;
    prisma.chapter.findMany = originals.chapterFindMany;
    novelEventBus.emit = originals.emit;
  }
});

test("governed pipeline classifies concurrent author edit as runtime.protected_content pause_for_manual", async (t) => {
  const issueEvents = [];
  stubDatabaseMethod(t, prisma.chapterAutomaticAttempt, "findUnique", async () => null);
  stubDatabaseMethod(t, prisma.chapterAutomaticAttempt, "create", async () => {
    assert.fail("version conflict must not claim an automatic retry");
  });
  const originalReportIssue = directorIssueService.reportIssue;
  directorIssueService.reportIssue = async (input) => {
    const decision = resolveDirectorIssueDecision({
      occurrence: {
        issueCode: input.issueCode,
        riskScore: 0,
        attempt: input.attempt ?? 0,
        maxAttempts: input.policy.maxAutomaticRetries,
        hasUsableOutput: Boolean(input.hasUsableOutput),
        runMode: input.runMode ?? "fast",
      },
      policy: input.policy,
      policySource: input.policySource,
    });
    issueEvents.push({ issueCode: input.issueCode, summary: input.summary, action: decision.action });
    await input.applyAction?.(decision);
    return { decision };
  };
  t.after(() => { directorIssueService.reportIssue = originalReportIssue; });
  const originals = {
    generationFindUnique: prisma.generationJob.findUnique,
    generationUpdate: prisma.generationJob.update,
    novelFindUnique: prisma.novel.findUnique,
    chapterFindMany: prisma.chapter.findMany,
    emit: novelEventBus.emit,
  };
  const updates = [];
  let generationCalls = 0;

  prisma.generationJob.findUnique = async (input) => {
    if (input.select?.startedAt) {
      return {
        startedAt: null,
        completedCount: 0,
        totalCount: 2,
        retryCount: 0,
        payload: JSON.stringify({
          provider: "deepseek",
          model: "deepseek-chat",
          maxRetries: 1,
          runMode: "fast",
          autoReview: true,
          autoRepair: true,
          skipCompleted: true,
          qualityThreshold: 75,
          repairMode: "light_repair",
          issueGovernanceVersion: DIRECTOR_ISSUE_GOVERNANCE_VERSION,
          issuePolicySnapshot: DEFAULT_DIRECTOR_ISSUE_POLICY,
          controlPolicy: { advanceMode: "full_book_autopilot" },
        }),
      };
    }
    if (input.select?.status) {
      return { status: "running", cancelRequestedAt: null };
    }
    throw new Error(`Unexpected generationJob lookup: ${JSON.stringify(input)}`);
  };
  prisma.generationJob.update = async (input) => {
    updates.push(input);
    return input;
  };
  prisma.novel.findUnique = async () => ({
    id: "novel-1",
    title: "测试小说",
    estimatedChapterCount: 2,
  });
  prisma.chapter.findMany = async () => [{
    id: "chapter-1",
    order: 1,
    title: "第一章",
    content: "作者刚保存的正文",
    artifactSyncCheckpoints: [],
  }];
  novelEventBus.emit = async () => undefined;

  const executor = new NovelPipelineExecutor({
    async runPipelineChapter() {
      generationCalls += 1;
      throw new ChapterContentVersionConflictError("chapter-1");
    },
  });

  try {
    await executor.execute("job-governed-1", "novel-1", {
      startOrder: 1,
      endOrder: 2,
      provider: "deepseek",
      model: "deepseek-chat",
      temperature: 0.7,
      maxRetries: 1,
      runMode: "fast",
      autoReview: true,
      autoRepair: true,
      skipCompleted: true,
      qualityThreshold: 75,
      repairMode: "light_repair",
      issueGovernanceVersion: DIRECTOR_ISSUE_GOVERNANCE_VERSION,
      issuePolicySnapshot: DEFAULT_DIRECTOR_ISSUE_POLICY,
      controlPolicy: { advanceMode: "full_book_autopilot" },
    });

    assert.equal(generationCalls, 1);
    assert.equal(issueEvents.length, 1);
    assert.equal(issueEvents[0].issueCode, "runtime.protected_content");
    assert.equal(issueEvents[0].action, "pause_for_manual");
    assert.match(issueEvents[0].summary, /已保留当前正文并暂停等待确认/);
    assert.doesNotMatch(issueEvents[0].summary, /无法确认已保存/);
    const finalUpdate = updates.at(-1);
    assert.equal(finalUpdate.data.status, "queued");
    assert.equal(finalUpdate.data.pendingManualRecovery, true);
  } finally {
    prisma.generationJob.findUnique = originals.generationFindUnique;
    prisma.generationJob.update = originals.generationUpdate;
    prisma.novel.findUnique = originals.novelFindUnique;
    prisma.chapter.findMany = originals.chapterFindMany;
    novelEventBus.emit = originals.emit;
  }
});

test("pipeline does not regenerate a chapter when正文 persistence is uncertain", async (t) => {
  stubDatabaseMethod(t, prisma.chapterAutomaticAttempt, "findUnique", async ({ where }) => {
    assert.deepEqual(where, { jobId_chapterId: { jobId: "job-1", chapterId: "chapter-1" } });
    return null;
  });
  stubDatabaseMethod(t, prisma.chapterAutomaticAttempt, "create", async () => {
    assert.fail("uncertain content persistence must not claim an automatic retry");
  });
  const originals = {
    generationFindUnique: prisma.generationJob.findUnique,
    generationUpdate: prisma.generationJob.update,
    novelFindUnique: prisma.novel.findUnique,
    chapterFindMany: prisma.chapter.findMany,
    emit: novelEventBus.emit,
  };
  const updates = [];
  let generationCalls = 0;

  prisma.generationJob.findUnique = async (input) => {
    if (input.select?.startedAt) {
      return {
        startedAt: null,
        completedCount: 0,
        totalCount: 1,
        retryCount: 0,
        payload: JSON.stringify({
          provider: "deepseek",
          model: "deepseek-chat",
          maxRetries: 1,
          runMode: "fast",
          autoReview: true,
          autoRepair: true,
          skipCompleted: true,
          qualityThreshold: 75,
          repairMode: "light_repair",
          controlPolicy: { advanceMode: "full_book_autopilot" },
        }),
      };
    }
    if (input.select?.status) {
      return { status: "running", cancelRequestedAt: null };
    }
    throw new Error(`Unexpected generationJob lookup: ${JSON.stringify(input)}`);
  };
  prisma.generationJob.update = async (input) => {
    updates.push(input);
    return input;
  };
  prisma.novel.findUnique = async () => ({
    id: "novel-1",
    title: "测试小说",
    estimatedChapterCount: 1,
  });
  prisma.chapter.findMany = async () => [{
    id: "chapter-1",
    order: 1,
    title: "第一章",
    content: "",
    artifactSyncCheckpoints: [],
  }];
  novelEventBus.emit = async () => undefined;

  const executor = new NovelPipelineExecutor({
    async runPipelineChapter() {
      generationCalls += 1;
      throw new ChapterContentPersistenceError("chapter-1", "正文保存失败：database write unavailable");
    },
  });

  try {
    await executor.execute("job-1", "novel-1", {
      startOrder: 1,
      endOrder: 1,
      provider: "deepseek",
      model: "deepseek-chat",
      temperature: 0.7,
      maxRetries: 1,
      runMode: "fast",
      autoReview: true,
      autoRepair: true,
      skipCompleted: true,
      qualityThreshold: 75,
      repairMode: "light_repair",
      controlPolicy: { advanceMode: "full_book_autopilot" },
    });

    assert.equal(generationCalls, 1);
    const finalUpdate = updates.at(-1);
    assert.equal(finalUpdate.data.status, "failed");
    assert.match(finalUpdate.data.error, /正文保存失败/);
  } finally {
    prisma.generationJob.findUnique = originals.generationFindUnique;
    prisma.generationJob.update = originals.generationUpdate;
    prisma.novel.findUnique = originals.novelFindUnique;
    prisma.chapter.findMany = originals.chapterFindMany;
    novelEventBus.emit = originals.emit;
  }
});

test("fenced applyQualityAssessmentState and markGenerationState reject stale content hash and concurrent updates", async (t) => {
  const { hashChapterContent } = require("../dist/services/novel/runtime/lifecycle/ChapterLifecycleService.js");
  const service = new ChapterLifecycleService();
  const baseUpdatedAt = new Date("2026-12-26T00:00:00.000Z");
  const oldContent = "旧正文内容";
  const newContent = "作者新保存正文内容";
  let currentChapter = { content: newContent, updatedAt: baseUpdatedAt };
  let updateManyCalls = 0;
  let updateManyResult = { count: 1 };

  stubDatabaseMethod(t, prisma, "$transaction", async (callback) => callback({
    chapter: {
      findUnique: async () => currentChapter,
      updateMany: async () => {
        updateManyCalls += 1;
        return updateManyResult;
      },
    },
  }));

  await assert.rejects(
    () => service.applyQualityAssessmentState({
      chapterId: "chapter-1",
      data: { riskFlags: "{}" },
      expectedContentHash: hashChapterContent(oldContent),
    }),
    ChapterContentVersionConflictError,
  );
  assert.equal(updateManyCalls, 0);

  await assert.rejects(
    () => service.markGenerationState("chapter-1", "approved", {
      expectedContentHash: hashChapterContent(oldContent),
    }),
    ChapterContentVersionConflictError,
  );
  assert.equal(updateManyCalls, 0);

  currentChapter = { content: oldContent, updatedAt: baseUpdatedAt };
  updateManyResult = { count: 0 };

  await assert.rejects(
    () => service.applyQualityAssessmentState({
      chapterId: "chapter-1",
      data: { riskFlags: "{}" },
      expectedContentHash: hashChapterContent(oldContent),
    }),
    ChapterContentVersionConflictError,
  );
  assert.equal(updateManyCalls, 1);

  await assert.rejects(
    () => service.markGenerationState("chapter-1", "approved", {
      expectedContentHash: hashChapterContent(oldContent),
    }),
    ChapterContentVersionConflictError,
  );
  assert.equal(updateManyCalls, 2);
});
