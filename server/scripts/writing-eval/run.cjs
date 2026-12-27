#!/usr/bin/env node
"use strict";

require("../testing/sqlite-preload.cjs");

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { prisma } = require("../../dist/db/prisma.js");
const promptRunner = require("../../dist/prompting/core/promptRunner.js");
const modelRouter = require("../../dist/llm/modelRouter.js");
const { ChapterWritingGraph } = require("../../dist/services/novel/chapterWritingGraph.js");
const receiptModule = require("../../dist/services/novel/runtime/chapterContextDeliveryReceipt.js");
const {
  ChapterLifecycleService,
  ChapterContentVersionConflictError,
  hashChapterContent,
} = require("../../dist/services/novel/runtime/lifecycle/ChapterLifecycleService.js");
const { renderMarkdownReport, sanitizeReportText } = require("./report.cjs");

const SERVER_ROOT = path.resolve(__dirname, "..", "..");
const FIXTURES_DIR = path.join(SERVER_ROOT, "tests", "evaluations", "fixtures");

function parseArgs(argv) {
  const args = {
    mode: "offline",
    case: "rain-mailbox",
    out: null,
    report: null,
    injectFutureLeak: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--mode" && argv[i + 1]) args.mode = argv[++i];
    else if (token === "--case" && argv[i + 1]) args.case = argv[++i];
    else if (token === "--out" && argv[i + 1]) args.out = argv[++i];
    else if (token === "--report" && argv[i + 1]) args.report = argv[++i];
    else if (token === "--inject-future-leak") args.injectFutureLeak = true;
  }
  return args;
}

function getGitHeadShort() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: SERVER_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}

function loadFixtures(caseSelector) {
  const files = fs.readdirSync(FIXTURES_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort((a, b) => a.localeCompare(b));
  const loaded = files.map((file) => ({
    file,
    data: JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, file), "utf8")),
  })).sort((a, b) => (a.data.evalCode || a.file).localeCompare(b.data.evalCode || b.file));
  if (caseSelector === "all") {
    return loaded;
  }
  const matched = loaded.filter(
    (entry) => entry.data.caseId === caseSelector || entry.data.evalCode === caseSelector,
  );
  if (matched.length === 0) {
    throw new Error(`Unknown writing-eval case: ${caseSelector}`);
  }
  return matched;
}

function flattenMessages(messages) {
  return (messages ?? [])
    .map((m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? "")))
    .join("\n---\n");
}

function buildContextPackageFromFixture(fixture, { injectFutureLeak = false } = {}) {
  const visibleSources = (fixture.sourceChapters ?? []).filter((item) => item.visibility !== "forbidden_future");
  const forbiddenSources = (fixture.sourceChapters ?? []).filter((item) => item.visibility === "forbidden_future");
  const primarySource = visibleSources[0] ?? { title: "前章", excerpt: "" };
  const hardRules = (fixture.novel.constraints ?? []).map((c) => c.text);
  const hardRuleText = hardRules.join("；");
  const ragParts = visibleSources.map((s) => `${s.title}：${s.excerpt}`);
  if (injectFutureLeak && forbiddenSources[0]) {
    ragParts.push(`LEAKED_TEST_ONLY:${forbiddenSources[0].excerpt}`);
  }
  const ragContext = ragParts.join("\n");

  return {
    chapter: {
      id: fixture.targetChapter.chapterId,
      title: fixture.targetChapter.title,
      order: fixture.targetChapter.order,
      targetWordCount: fixture.targetChapter.targetWordCount,
      expectation: fixture.targetChapter.objective,
    },
    ragContext,
    continuation: {
      enabled: false,
      sourceType: null,
      sourceId: null,
      sourceTitle: "",
      systemRule: "",
      humanBlock: "",
      antiCopyCorpus: [],
    },
    chapterWriteContext: {
      bookTitle: fixture.novel.title,
      writingLanguage: fixture.novel.writingLanguage,
      productionFoundationPrompt: hardRuleText,
      chapterMission: {
        chapterOrder: fixture.targetChapter.order,
        chapterTitle: fixture.targetChapter.title,
        objective: fixture.targetChapter.objective,
        expectation: fixture.targetChapter.objective,
        planRole: "transition",
        targetWordCount: fixture.targetChapter.targetWordCount,
        mustAvoid: hardRules,
        mustAdvance: [fixture.targetChapter.objective],
        mustPreserve: hardRules,
        riskNotes: hardRules,
        hookTarget: "自然承接并保留后续行动线索",
      },
      bookContract: {
        title: fixture.novel.title,
        genre: fixture.genre,
        sellingPoint: fixture.genre,
        first30ChapterPromise: hardRuleText,
        narrativePov: "limited-third-person",
        readingPromise: hardRuleText,
        protagonistFantasy: fixture.targetChapter.objective,
        coreSellingPoint: fixture.genre,
        chapter3Payoff: "",
        chapter10Payoff: "",
        chapter30Payoff: "",
        escalationLadder: "",
        relationshipMainline: "",
        activeMilestonePayoffs: [],
      },
      participants: [
        {
          id: `${fixture.novel.id}-protagonist`,
          name: "主角",
          role: "主角",
          currentGoal: fixture.targetChapter.objective,
          currentState: primarySource.excerpt,
          personality: "克制",
        },
      ],
      openConflictSummaries: [],
      payoffDirectives: [],
      recentChapterSummaries: ragParts,
      previousChapterTail: primarySource.excerpt,
      previousChapterContent: null,
      ragFacts: ragParts,
      characterHardFacts: [
        {
          name: "主角",
          role: "主角",
          currentState: primarySource.excerpt,
          prohibitions: hardRules,
        },
      ],
      characterBehaviorGuides: [],
      activeRelationStages: [],
      pendingCandidateGuards: [],
      worldRules: hardRules,
      styleConstraints: hardRules,
      continuationConstraints: [],
      completedMilestones: [],
      recentScenePatterns: [],
      volumeWindow: null,
      styleContract: null,
      ledgerSummary: null,
      ledgerUrgentItems: [],
      ledgerOverdueItems: [],
      ledgerPendingItems: [],
      characterResourceContext: null,
      characterDynamics: null,
      protectedSecrets: forbiddenSources.map((s) => `不得提前揭露第${s.order}章内容`),
      chapterBoundary: {
        exclusiveEvent: fixture.targetChapter.objective,
        entryState: primarySource.excerpt,
        endingState: fixture.targetChapter.objective,
        nextChapterEntryState: "延续本章结果",
        allowedRevealLevel: 1,
        doNotCross: hardRules,
        protectedReveals: forbiddenSources.map((s) => `第${s.order}章未发生内容`),
      },
      chapterStateGoal: {
        summary: fixture.targetChapter.objective,
        targetConflicts: [],
        targetRelationships: [],
        targetPayoffs: hardRules,
        stateChanges: [fixture.targetChapter.objective],
      },
    },
  };
}

async function seedCaseInDb(fixture) {
  const novelId = fixture.novel.id;
  await prisma.directorNextArtifact.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });

  await prisma.novel.create({
    data: {
      id: novelId,
      title: fixture.novel.title,
      writingLanguage: fixture.novel.writingLanguage || "zh-CN",
    },
  });
  await prisma.chapter.create({
    data: {
      id: fixture.targetChapter.chapterId,
      novelId,
      title: fixture.targetChapter.title,
      order: fixture.targetChapter.order,
      targetWordCount: fixture.targetChapter.targetWordCount,
      content: "",
    },
  });
}

async function runSingleCaseOffline(fixture, options = {}) {
  const startedAt = Date.now();
  await seedCaseInDb(fixture);

  const capturedCalls = [];
  const receiptWrites = [];
  const origResolveModel = modelRouter.resolveModel;
  const origUpsert = prisma.directorNextArtifact.upsert;

  prisma.directorNextArtifact.upsert = function wrappedUpsert(args) {
    const p = origUpsert.call(this, args);
    if (args?.create?.type === receiptModule.CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE
      || args?.create?.type === receiptModule.CHAPTER_INVOCATION_RECEIPT_LOG_TYPE) {
      receiptWrites.push(p);
    }
    return p;
  };

  modelRouter.resolveModel = async () => ({
    provider: "offline_mock",
    model: `eval-stub-${fixture.evalCode.toLowerCase()}`,
    temperature: 0.7,
    maxTokens: 2048,
    routeMaxTokens: 2048,
  });

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => ({
    async *stream(messages) {
      const idx = capturedCalls.length;
      const text = flattenMessages(messages);
      const stage = idx === 0 ? "writer_draft" : "writer_extend";
      const output = idx === 0
        ? fixture.mockTransport.writerDraft.output
        : fixture.mockTransport.writerExtend.output;
      capturedCalls.push({ idx, kind: "stream", stage, promptChars: text.length, text, outputChars: output.length });
      yield { content: output };
    },
    async invoke(messages) {
      const idx = capturedCalls.length;
      const text = flattenMessages(messages);
      const stage = idx === 0 ? "writer_draft" : "writer_extend";
      const output = idx === 0
        ? fixture.mockTransport.writerDraft.output
        : fixture.mockTransport.writerExtend.output;
      capturedCalls.push({ idx, kind: "invoke", stage, promptChars: text.length, text, outputChars: output.length });
      return { content: output };
    },
  }));

  let finalContent = "";
  let manualEditProtected = null;
  try {
    const graph = new ChapterWritingGraph({
      enforceOpeningDiversity: async (_novelId, _order, _title, content) => ({
        content,
        rewritten: false,
        maxSimilarity: 0,
      }),
      saveDraftAndArtifacts: async () => {},
      logInfo: () => {},
      logWarn: () => {},
    });

    const contextPackage = buildContextPackageFromFixture(fixture, {
      injectFutureLeak: Boolean(options.injectFutureLeak),
    });

    const streamRes = await graph.createChapterStream({
      novelId: fixture.novel.id,
      novelTitle: fixture.novel.title,
      chapter: {
        id: fixture.targetChapter.chapterId,
        title: fixture.targetChapter.title,
        order: fixture.targetChapter.order,
        targetWordCount: fixture.targetChapter.targetWordCount,
      },
      contextPackage,
      options: { provider: "offline_mock", model: `eval-stub-${fixture.evalCode.toLowerCase()}` },
    });

    let draftText = "";
    for await (const chunk of streamRes.stream) {
      draftText += typeof chunk.content === "string" ? chunk.content : "";
    }
    const done = await streamRes.onDone(draftText);
    finalContent = done?.finalContent ?? draftText;
    // Drain all async receipt log + summary reconciliation writes deterministically.
    for (let round = 0; round < 5; round++) {
      const pending = receiptWrites.slice();
      await Promise.all(pending);
      await new Promise((resolve) => setImmediate(resolve));
      if (receiptWrites.length === pending.length) break;
    }

    if (fixture.authorManualEdit) {
      const lifecycle = new ChapterLifecycleService();
      await lifecycle.saveWorkingContent({
        novelId: fixture.novel.id,
        chapterId: fixture.targetChapter.chapterId,
        content: finalContent,
        generationState: "drafted",
      });
      const r1Hash = hashChapterContent(finalContent);
      await prisma.chapter.update({
        where: { id: fixture.targetChapter.chapterId },
        data: {
          content: fixture.authorManualEdit.content,
          authorProvenance: "human_edited",
          humanEditedAt: new Date(),
        },
      });
      try {
        await lifecycle.saveWorkingContent({
          novelId: fixture.novel.id,
          chapterId: fixture.targetChapter.chapterId,
          content: "stale-candidate-write",
          generationState: "repaired",
          expectedContentHash: r1Hash,
        });
        manualEditProtected = false;
      } catch (err) {
        manualEditProtected = err instanceof ChapterContentVersionConflictError;
      }
    }
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    modelRouter.resolveModel = origResolveModel;
    prisma.directorNextArtifact.upsert = origUpsert;
  }

  const visibleMarkers = (fixture.sourceChapters ?? [])
    .filter((s) => s.visibility !== "forbidden_future" && s.marker)
    .map((s) => s.marker);
  const forbiddenMarkers = (fixture.sourceChapters ?? [])
    .filter((s) => s.visibility === "forbidden_future" && s.marker)
    .map((s) => s.marker);

  const visibleMarkersHit = visibleMarkers.filter((marker) => capturedCalls.some((c) => c.text.includes(marker)));
  const leakedForbiddenMarkers = forbiddenMarkers.filter((marker) => capturedCalls.some((c) => c.text.includes(marker)));
  const hardConstraints = (fixture.novel.constraints ?? []).map((c) => c.text);
  const hardConstraintsDelivered = hardConstraints.every((rule) => capturedCalls.some((c) => c.text.includes(rule)));

  const summaryReceipt = await receiptModule.readChapterContextDeliveryReceipt(
    fixture.novel.id,
    fixture.targetChapter.chapterId,
  );
  const detailedReceipts = typeof receiptModule.readChapterInvocationReceipts === "function"
    ? await receiptModule.readChapterInvocationReceipts(fixture.novel.id, fixture.targetChapter.chapterId)
    : null;

  const checks = [
    {
      name: "transport_calls_recorded",
      passed: capturedCalls.length >= 1,
      detail: `captured=${capturedCalls.length}`,
    },
    {
      name: "visible_source_markers_delivered",
      passed: visibleMarkersHit.length === visibleMarkers.length,
      detail: `${visibleMarkersHit.length}/${visibleMarkers.length}`,
    },
    {
      name: "no_future_marker_leakage",
      passed: leakedForbiddenMarkers.length === 0,
      detail: leakedForbiddenMarkers.length === 0 ? "clean" : `leaked=${leakedForbiddenMarkers.join(",")}`,
    },
    {
      name: "hard_constraints_delivered",
      passed: hardConstraintsDelivered,
      detail: hardConstraintsDelivered ? "delivered" : "missing_hard_constraint",
    },
    ...(manualEditProtected !== null
      ? [{
        name: "manual_edit_protected",
        passed: manualEditProtected === true,
        detail: manualEditProtected ? "stale_write_rejected" : "manual_edit_overwritten",
      }]
      : []),
  ];

  const allPassed = checks.every((c) => c.passed);

  return {
    caseId: fixture.caseId,
    evalCode: fixture.evalCode,
    fixtureVersion: fixture.version,
    title: fixture.title,
    genre: fixture.genre,
    status: allPassed ? "passed" : "failed",
    durationMs: Date.now() - startedAt,
    transportCallCount: capturedCalls.length,
    stages: capturedCalls.map((c) => ({
      index: c.idx,
      stage: c.stage,
      kind: c.kind,
      promptChars: c.promptChars,
      outputChars: c.outputChars,
      model: `eval-stub-${fixture.evalCode.toLowerCase()}`,
    })),
    receiptEvidence: {
      compatibleSummaryStage: summaryReceipt?.stage ?? null,
      includedMaterialCount: summaryReceipt?.includedMaterials?.length ?? 0,
      omittedMaterialCount: summaryReceipt?.omittedMaterials?.length ?? 0,
      detailedInvocationCount: Array.isArray(detailedReceipts) ? detailedReceipts.length : null,
    },
    contractChecks: checks,
    cost: {
      status: "unknown",
      currency: null,
      estimatedUsd: null,
      note: "离线模拟传输不产生线上计费，成本记为未知。",
    },
    readerEvaluation: {
      status: "未测",
      note: "独立读者模拟（D1）尚未接入，记为未测。",
    },
    creativeQuality: {
      status: "未测",
      outputChars: finalContent.length,
      blindReviewQuestions: (fixture.blindReviewQuestions ?? []).map(sanitizeReportText),
    },
  };
}

async function runEvaluation(args) {
  if (args.mode !== "offline") {
    throw new Error("Only --mode offline is permitted without explicit live-model authorization and cost cap.");
  }
  const fixtures = loadFixtures(args.case);
  const cases = [];
  for (const item of fixtures) {
    cases.push(await runSingleCaseOffline(item.data, { injectFutureLeak: args.injectFutureLeak }));
  }

  const passedCount = cases.filter((c) => c.status === "passed").length;
  const failedCount = cases.length - passedCount;
  const result = {
    schemaVersion: 1,
    mode: args.mode,
    commit: getGitHeadShort(),
    injectFutureLeak: Boolean(args.injectFutureLeak),
    summary: {
      total: cases.length,
      passed: passedCount,
      failed: failedCount,
      costStatus: "unknown",
      readerEvaluationStatus: "未测",
    },
    cases,
  };

  if (args.out) {
    const outPath = path.resolve(process.cwd(), args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  }
  if (args.report) {
    const reportPath = path.resolve(process.cwd(), args.report);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${renderMarkdownReport(result)}\n`, "utf8");
  }
  return result;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  runEvaluation(args)
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (result.summary.failed > 0) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(`[writing-eval] fatal: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    });
}

module.exports = {
  parseArgs,
  loadFixtures,
  buildContextPackageFromFixture,
  runSingleCaseOffline,
  runEvaluation,
};
