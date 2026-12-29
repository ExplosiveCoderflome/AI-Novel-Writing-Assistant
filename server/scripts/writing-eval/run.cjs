#!/usr/bin/env node
"use strict";

require("../testing/sqlite-preload.cjs");

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const receiptModule = require("../../dist/services/novel/runtime/chapterContextDeliveryReceipt.js");
const { renderMarkdownReport, sanitizeReportText } = require("./report.cjs");
const { runModeStrategy, MODE_META } = require("./lib/modeStrategies.cjs");
const { buildPerAttemptContractChecks } = require("./lib/contractChecks.cjs");
const { runCaseBusinessAssertions } = require("./lib/caseAssertions.cjs");
const { buildMinimalContextPackage } = require("./lib/contextAssembly.cjs");
const { seedCaseInDb } = require("./lib/seedCase.cjs");

const SERVER_ROOT = path.resolve(__dirname, "..", "..");
const FIXTURES_DIR = path.join(SERVER_ROOT, "tests", "evaluations", "fixtures");

function parseArgs(argv) {
  const args = {
    mode: "offline",
    case: "rain-mailbox",
    out: null,
    report: null,
    injectFutureLeak: false,
    injectBusinessSecretLeak: false,
    dropHardConstraintsOnExtend: false,
    productionMode: "B",
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--mode" && argv[i + 1]) args.mode = argv[++i];
    else if (token === "--case" && argv[i + 1]) args.case = argv[++i];
    else if (token === "--out" && argv[i + 1]) args.out = argv[++i];
    else if (token === "--report" && argv[i + 1]) args.report = argv[++i];
    else if (token === "--inject-future-leak") args.injectFutureLeak = true;
    else if (token === "--inject-business-secret-leak") args.injectBusinessSecretLeak = true;
    else if (token === "--drop-hard-constraints-on-extend") args.dropHardConstraintsOnExtend = true;
    else if (token === "--production-mode" && argv[i + 1]) args.productionMode = String(argv[++i]).toUpperCase();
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

async function runSingleCaseOffline(fixture, options = {}) {
  const productionMode = String(options.productionMode || "B").toUpperCase();
  const modeResult = await runModeStrategy(fixture, productionMode, {
    injectFutureLeak: Boolean(options.injectFutureLeak),
    dropHardConstraintsOnExtend: Boolean(options.dropHardConstraintsOnExtend),
    proseTokenBudget: options.proseTokenBudget,
    reuseDraftFromModeB: options.reuseDraftFromModeB,
  });

  const callsForContract = [
    ...(modeResult.inheritedCallsFromModeB || []),
    ...(modeResult.capturedCalls || []),
  ];
  const contractChecks = buildPerAttemptContractChecks(fixture, callsForContract, {
    manualEditProtected: modeResult.manualEditProtected,
  });

  const businessChecks = await runCaseBusinessAssertions(fixture, modeResult, {
    controlVariant: options.controlVariant,
    injectBusinessSecretLeak: Boolean(options.injectBusinessSecretLeak),
  });

  // Capture main-run receipts BEFORE any control re-seed overwrites the same novel/chapter ids.
  const summaryReceipt = await receiptModule.readChapterContextDeliveryReceipt(
    fixture.novel.id,
    fixture.targetChapter.chapterId,
  ).catch(() => null);
  const detailedReceipts = typeof receiptModule.readChapterInvocationReceipts === "function"
    ? await receiptModule.readChapterInvocationReceipts(fixture.novel.id, fixture.targetChapter.chapterId).catch(() => null)
    : null;
  const mainMaterialFingerprint = (summaryReceipt?.includedMaterials || [])
    .map((m) => `${m.id}:${m.contentHash || m.chars || 0}`)
    .join("|");

  // Control-group regressions for selected cases (positive counterpart stays the default fixture).
  if (fixture.evalCode === "E02" && !options.controlVariant && !options.skipControlGroups) {
    const recoveredFixture = JSON.parse(JSON.stringify(fixture));
    recoveredFixture.novel.constraints = [
      {
        id: "key-recovered-control",
        level: "hard",
        text: "第2章丢失的钥匙已在第3章找回，第4章允许使用原钥匙开门，不得误报冲突。",
      },
    ];
    recoveredFixture.sourceChapters = (fixture.sourceChapters || []).map((s) => (
      s.marker === "E02_KEY_LOST"
        ? { ...s, excerpt: "他在失物招领处领回了老宅铜钥匙。[E02_KEY_RECOVERED]", marker: "E02_KEY_RECOVERED" }
        : s
    ));
    const recoveredMode = await runModeStrategy(recoveredFixture, productionMode, {
      injectFutureLeak: false,
    });
    const recoveredBusiness = await runCaseBusinessAssertions(recoveredFixture, recoveredMode, {
      controlVariant: "recovered",
    });
    businessChecks.push(...recoveredBusiness.map((c) => ({ ...c, name: `control_recovered:${c.name}` })));
  }

  if (fixture.evalCode === "E05" && !options.controlVariant && !options.skipControlGroups) {
    const intentionalFixture = JSON.parse(JSON.stringify(fixture));
    intentionalFixture.novel.constraints = [
      ...(intentionalFixture.novel.constraints || []),
      {
        id: "intentional-knock-exception",
        level: "hard",
        text: "作者已确认例外：本章允许故意保留两次敲门收尾，不得自动改写抹除。",
      },
    ];
    intentionalFixture.mockTransport = {
      writerDraft: {
        stage: "writer_draft",
        output: "夜里走廊再次响起敲门声。沈砚站在门后没有开门，只把录音笔又往前推了一寸。",
      },
      writerExtend: {
        stage: "writer_extend",
        output: "天亮前，那阵敲门又响了一次。他仍未应门，只在笔记本写下第二次敲门的时间。",
      },
    };
    const intentionalMode = await runModeStrategy(intentionalFixture, productionMode, {
      injectFutureLeak: false,
    });
    const intentionalBusiness = await runCaseBusinessAssertions(intentionalFixture, intentionalMode, {
      controlVariant: "intentional_repeat",
    });
    businessChecks.push(...intentionalBusiness
      .filter((c) => c.name.startsWith("e05_"))
      .map((c) => ({ ...c, name: `control_intentional_repeat:${c.name}` })));
  }

  const allChecks = [...contractChecks, ...businessChecks];
  const allPassed = allChecks.every((c) => c.passed);

  const readerEvaluation = modeResult.readerEvaluation?.status
    && modeResult.readerEvaluation.status !== "未测"
    ? modeResult.readerEvaluation
    : (productionMode === "E"
      ? modeResult.readerEvaluation
      : {
        status: "未测",
        note: "本模式未执行 D1-mini 冷读；Mode E 会接入独立冷读。",
      });

  return {
    caseId: fixture.caseId,
    evalCode: fixture.evalCode,
    fixtureVersion: fixture.version,
    title: fixture.title,
    genre: fixture.genre,
    productionMode,
    status: allPassed ? "passed" : "failed",
    durationMs: modeResult.durationMs,
    transportCallCount: modeResult.transportCallCount,
    executedStages: modeResult.executedStages,
    selectedMaterials: modeResult.selectedMaterials,
    omittedSteps: modeResult.omittedSteps,
    omittedMaterials: modeResult.omittedMaterials,
    proseEvidence: modeResult.proseEvidence,
    assembly: modeResult.assembly,
    executionPlan: modeResult.executionPlan,
    stages: modeResult.stages,
    receiptEvidence: {
      compatibleSummaryStage: summaryReceipt?.stage ?? null,
      includedMaterialCount: summaryReceipt?.includedMaterials?.length ?? 0,
      omittedMaterialCount: summaryReceipt?.omittedMaterials?.length ?? 0,
      detailedInvocationCount: Array.isArray(detailedReceipts) ? detailedReceipts.length : null,
      sourceNovelId: fixture.novel.id,
      sourceChapterId: fixture.targetChapter.chapterId,
      capturedBeforeControlGroups: true,
      mainTransportCallCount: modeResult.transportCallCount,
      mainMaterialFingerprint,
    },
    reusedFromModeB: Boolean(modeResult.reusedFromModeB),
    inheritedCallsFromModeB: modeResult.inheritedCallsFromModeB || [],
    contractChecks: allChecks,
    cost: modeResult.cost,
    readerEvaluation,
    creativeQuality: {
      status: "未测",
      outputChars: (modeResult.finalContent || "").length,
      blindReviewQuestions: (fixture.blindReviewQuestions ?? []).map(sanitizeReportText),
    },
    samplePreview: modeResult.samplePreview || modeResult.finalContent,
    liveModelVerified: false,
  };
}

async function runEvaluation(args) {
  if (args.mode !== "offline") {
    throw new Error("Only --mode offline is permitted without explicit live-model authorization and cost cap.");
  }
  const fixtures = loadFixtures(args.case);
  const cases = [];
  for (const item of fixtures) {
    cases.push(await runSingleCaseOffline(item.data, {
      injectFutureLeak: args.injectFutureLeak,
      injectBusinessSecretLeak: args.injectBusinessSecretLeak,
      dropHardConstraintsOnExtend: args.dropHardConstraintsOnExtend,
      productionMode: args.productionMode || "B",
    }));
  }

  const passedCount = cases.filter((c) => c.status === "passed").length;
  const failedCount = cases.length - passedCount;
  const readerStatuses = new Set(cases.map((c) => c.readerEvaluation?.status || "未测"));
  const readerEvaluationStatus = readerStatuses.size === 1
    ? [...readerStatuses][0]
    : `mixed:${[...readerStatuses].join(",")}`;

  const result = {
    schemaVersion: 2,
    mode: args.mode,
    productionMode: args.productionMode || "B",
    commit: getGitHeadShort(),
    injectFutureLeak: Boolean(args.injectFutureLeak),
    injectBusinessSecretLeak: Boolean(args.injectBusinessSecretLeak),
    dropHardConstraintsOnExtend: Boolean(args.dropHardConstraintsOnExtend),
    liveModelVerified: false,
    executionMode: "offline_mock_harness",
    summary: {
      total: cases.length,
      passed: passedCount,
      failed: failedCount,
      costStatus: "unknown",
      readerEvaluationStatus,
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
  buildContextPackageFromFixture: buildMinimalContextPackage,
  runSingleCaseOffline,
  runEvaluation,
  seedCaseInDb,
  MODE_META,
};
