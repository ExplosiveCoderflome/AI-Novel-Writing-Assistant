const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const serverRoot = path.resolve(__dirname, "..");
const testsRoot = path.join(serverRoot, "tests");
const nodeTestHelpResult = spawnSync(process.execPath, ["--test", "--help"], {
  encoding: "utf8",
});
const nodeTestHelp = `${nodeTestHelpResult.stdout ?? ""}\n${nodeTestHelpResult.stderr ?? ""}`;
const testIsolationFlag = nodeTestHelp.includes("--test-isolation")
  ? "--test-isolation"
  : nodeTestHelp.includes("--experimental-test-isolation")
    ? "--experimental-test-isolation"
    : null;
// Live services have an explicit catalog and never enter the portable suites.
const pgLiveTests = new Set(["pgCloudAcceptance.harness.test.js"]);

const integrationTests = new Set([
  "trackA1ResilienceAndAbortSqlite.test.js",
  "novelListWorkflowSummary.test.js",
  "bookAnalysisTaskRecoverySqlite.test.js",
  "bookAnalysisCompletionSqlite.test.js",
  "bookAnalysisBudgetAndUsageSqlite.test.js",
  "bookAnalysisNoteRecoverySqlite.test.js",
  "bookAnalysisChapterAndAppearanceSqlite.test.js",
  "bookProgressSqlite.test.js",
  "manualOpeningRetrySqlite.test.js",
  "manualCreateReviewSqlite.test.js",
  "creativeRequirementsSqlite.test.js",
  "novelWritingLanguageHttpSqlite.test.js",
  "novelWritingLanguageBookPrompts.test.js",
  "novelWritingLanguageSnapshotsSqlite.test.js",
  "i18nHttpSqlite.test.js",
  "outlineCharacterImpact.test.js",
  "directorLegacyPauseSqlite.test.js",
  "directorVolumeStrategyFreshBookSqlite.test.js",
  "characterForwardAdjustmentSqlite.test.js",
  "shortStoryReviewSqlite.test.js",
  "manualKernelSqlite.test.js",
  "productionKernelProgressSqlite.test.js",
  "productionKernelConsumersSqlite.test.js",
  "productionKernelBatchBindingSqlite.test.js",
  "productionKernelFinalizationSqlite.test.js",
  "productionKernelClosureSqlite.test.js",
  "productionKernelBudgetSqlite.test.js",
  "productionKernelRecoverySqlite.test.js",
  "productionKernelModelPolicySqlite.test.js",
  "productionKernelReadinessSqlite.test.js",
  "productionKernelRagSqlite.test.js",
  "productionKernelEntrySqlite.test.js",
  "productionKernelNativeRuntimeSqlite.test.js",
  "productionKernelCompositionSqlite.test.js",
  "productionKernelCandidatesSqlite.test.js",
  "productionKernelReviewBudgetSqlite.test.js",
  "productionKernelPreparationSqlite.test.js",
  "productionKernelPreparationCheckpointSqlite.test.js",
  "productionKernelPreparationRecoverySqlite.test.js",
  "productionKernelPreparationNativeSqlite.test.js",
  "productionKernelBatchExecutionSqlite.test.js",
  "shortStoryRevisionRecovery.test.js",
  "shortStoryManualEditFailure532.test.js",
  "shortStoryConfirmCompensation.test.js",
  "shortStoryLeaseRecovery533.test.js",
  "shortStoryStructuredDiagnostics.test.js",
  "manualChapterSaveSqlite.test.js",
  "chapterCommitFenceSqlite.test.js",
  "chapterDelayedAcceptanceConsistencySqlite.test.js",
  "chapterGenerationOwnershipSqlite.test.js",
  "payoffLedgerProgressAndConflictsSqlite.test.js",
  "chapterStageCheckpointSqlite.test.js",
  "chapterAuthorProvenanceSqlite.test.js",
  "chapterInvocationReceipt.test.js",
  "writingEvalHarness.test.js",
  "decisionReplayAndRecovery.test.js",
  "novelContextReaderSqlite.test.js",
  "storyReadScopeSqlite.test.js",
  "bookUnderstandingD2Sqlite.test.js",
  "historicalStateAndLedgerBatch1Sqlite.test.js",
  "independentReaderD1Sqlite.test.js",
  "authorPersonalizationD3Sqlite.test.js",
  "authorMemoryLearningSqlite.test.js",
  "personalAuthorMemorySqlite.test.js",
  "modelAuditionSqlite.test.js",
  "modelAuditionInsightsSqlite.test.js",
  "modelRecommendationsSqlite.test.js",
  "laterCluesSqlite.test.js",
  "modelRechallengeSqlite.test.js",
  "antiAiRules793Sqlite.test.js",
  "secondDraftD7Sqlite.test.js",
  "secondDraftBatch4Sqlite.test.js",
  "secondDraftSessionRetrySqlite.test.js",
  "adaptiveBranchingAgencyD4D5D8Sqlite.test.js",
  "longFormExportR3Sqlite.test.js",
  "legacyDbUpgradeRecoveryR4Sqlite.test.js",
  "novelV1StudioRoutesHttpSqlite.test.js",
  "v1AuditE7a85ef5BugsSqlite.test.js",
  "v1UpgradeRecoveryR4Sqlite.test.js",
  "v1ModelRouteResolutionSqlite.test.js",
  "p0MainchainWiringSqlite.test.js",
  "humanStyleFeedbackSqlite.test.js",
  "directorTaskFactInspection.test.js",
  "directorCurrentTask.test.js",
  "directorReadPathsArePure.test.js",
  "directorManualRecoveryLock.test.js",
  "directorResourceConfirmation.test.js",
  "directorVersionIsolationSqlite.test.js",
  "directorWorkflowStepModules.test.js",
  "persistence.test.js",
  "directorNextReadOnlySqlite.test.js",
  "runtimeDiagnosticsSqlite.test.js",
  "commandRepositorySqlite.test.js",
  "batchProcessRecoverySqlite.test.js",
  "confirmationRoutesSqlite.test.js",
  "agentDeliverySqlite.test.js",
  "directorChapterCountFallbackSqlite.test.js",
  "gateProcessRecoverySqlite.test.js",
  "gateService.test.js",
  "openRunSwitchSqlite.test.js",
  "openingRetryModelsSqlite.test.js",
  "planningInventorySqlite.test.js",
  "missingVolumeStrategySqlite.test.js",
  "processRecoverySqlite.test.js",
  "productionProgressSqlite.test.js",
  "recoveryBudgetSqlite.test.js",
  "readProjection.test.js",
  "commandService.test.js",
  "runExecutor.test.js",
  "worker.test.js",
  "runtime.test.js",
  "directorNextHttp.test.js",
  "novelDirectorPipelineRuntime.test.js",
  "novelDirectorRetry.test.js",
  "novelWorkflowRuntime.test.js",
  "p0bRealPrismaChain.test.js",
  "marketRadarRepeatAnalysis.test.js",
  "marketRadarReliability543_551.test.js",
  "prompting-governance.test.js",
  "prompting.test.js",
  "promptWorkbench.test.js",
  "ragCompatibilityBootstrap.test.js",
  "ragPersistedBlankSettingsSqlite.test.js",
  "knowledgeCrossBookIsolation496.test.js",
  "runtimeMigrations.test.js",
  "issue414BetaIntegrationSqlite.test.js",
  "issue450ArtifactStatusSqlite.test.js",
  "issue415Stage1WriteGuardSqlite.test.js",
  "issue415VolumeSyncSqlite.test.js",
  "issue415Stage2CrossStageImpactSqlite.test.js",
  "issue415Stage3DialogueFeedbackSqlite.test.js",
  "issue415Stage4LongFormSimulationSqlite.test.js",
  "v2WorkbenchBugs20261215Sqlite.test.js",
  "v2Stage1WorkspaceStatusAndDeltaSqlite.test.js",
  "v2Stage1HomeOverviewSqlite.test.js",
  "v2Stage1OnDemandChapterLoadingSqlite.test.js",
  "v2Stage2ChapterSyncAndEvidenceSqlite.test.js",
  "v2Stage2HistoryExtractSqlite.test.js",
  "v2BatchStageSummarySqlite.test.js",
  "batch6ManuscriptReviewB4Sqlite.test.js",
  "batch6BookLearningC1Sqlite.test.js",
]);

function listTestFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return listTestFiles(fullPath);
      }
      return entry.isFile() && entry.name.endsWith(".test.js") ? [fullPath] : [];
    })
    .sort((left, right) => left.localeCompare(right));
}

function selectTestFiles(mode) {
  const discovered = listTestFiles(testsRoot);
  if (mode === "pg-live") {
    const files = discovered.filter(file => pgLiveTests.has(path.basename(file)));
    if (files.length !== pgLiveTests.size) throw new Error("PG live catalog is incomplete");
    return files;
  }
  const allFiles = discovered.filter(file => !pgLiveTests.has(path.basename(file)));
  const isIntegration = file => testKey(file).startsWith("e2e/") || integrationTests.has(path.basename(file));
  if (mode === "integration") return allFiles.filter(isIntegration);
  if (mode === "fast") return allFiles.filter(file => !isIntegration(file));
  if (mode === "all") {
    return allFiles;
  }
  throw new Error(`Unknown test mode: ${mode}`);
}

function testKey(file) {
  return path.relative(testsRoot, file).split(path.sep).join("/");
}

function selectFastGroups(files) {
  const remaining = new Set(files);
  const groups = [];
  const manifestPath = path.join(__dirname, "test-batches.json");
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    : { batches: [] };

  for (const batch of manifest.batches) {
    const explicitFiles = new Set(batch.files);
    const batchFiles = files.filter((file) => {
      if (!remaining.has(file)) return false;
      const key = testKey(file);
      return explicitFiles.has(key) || batch.directories.some(directory => key.startsWith(`${directory}/`));
    });
    if (batchFiles.length === 0) continue;
    for (const file of batchFiles) remaining.delete(file);
    groups.push({ files: batchFiles, isolation: "none", concurrency: 1 });
  }

  const serialFiles = new Set(manifest.serialFiles ?? []);
  const serial = files.filter((file) => remaining.has(file) && serialFiles.has(testKey(file)));
  if (serial.length > 0) {
    for (const file of serial) remaining.delete(file);
    groups.push({ files: serial, isolation: "process", concurrency: 1 });
  }

  const isolatedFiles = files.filter(file => remaining.has(file));
  if (isolatedFiles.length > 0) {
    groups.push({
      files: isolatedFiles,
      isolation: "process",
      concurrency: Math.max(1, Math.min(4, os.availableParallelism())),
    });
  }
  return groups;
}

function testGroupArgs(group, mode = "fast") {
  if (!testIsolationFlag && group.isolation === "process") {
    console.error("This Node.js version does not support the test isolation flag required by the server suite.");
    return null;
  }
  const testArgs = ["--test"];
  if (mode === "pg-live") {
    testArgs.push("--test-timeout=120000");
  } else {
    testArgs.push("--require", path.join(__dirname, "testing/sqlite-preload.cjs"));
  }
  if (testIsolationFlag) testArgs.push(`${testIsolationFlag}=${group.isolation}`);
  testArgs.push(`--test-concurrency=${group.concurrency}`);
  testArgs.push(...group.files.map((file) => path.relative(serverRoot, file)));
  return testArgs;
}

function groupEnv(runTmpDir) {
  return runTmpDir ? { ...process.env, ANW_TEST_SQLITE_PARENT_DIR: runTmpDir } : process.env;
}

function runTestGroup(group, mode = "fast", runTmpDir) {
  const testArgs = testGroupArgs(group, mode);
  if (!testArgs) return { status: 1 };
  return spawnSync(process.execPath, testArgs, {
    cwd: serverRoot,
    env: groupEnv(runTmpDir),
    stdio: "inherit",
  });
}

function runTestGroupAsync(group, mode, runTmpDir, onChild) {
  const testArgs = testGroupArgs(group, mode);
  if (!testArgs) return Promise.resolve({ status: 1 });
  const useProcessGroup = process.platform !== "win32";
  return new Promise((resolve) => {
    const child = spawn(process.execPath, testArgs, {
      cwd: serverRoot,
      env: groupEnv(runTmpDir),
      stdio: "inherit",
      detached: useProcessGroup,
    });
    onChild(child);
    let spawnError = null;
    child.once("error", (error) => { spawnError = error; });
    child.once("close", (status, signal) => {
      onChild(null);
      resolve({ status, signal, error: spawnError, pid: child.pid });
    });
  });
}

function signalTestChildTree(child, signal) {
  if (!child || typeof child.pid !== "number") return;
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch (error) {
      if (error && error.code === "ESRCH") return;
    }
  }
  if (child.exitCode === null && child.signalCode === null) {
    try { child.kill(signal); } catch {}
  }
}

function resolveGroups(requestedMode) {
  if (!new Set(["fast", "integration", "all", "pg-live"]).has(requestedMode)) {
    throw new Error(`Unknown test mode: ${requestedMode}`);
  }

  const modes = requestedMode === "all" ? ["fast", "integration"] : [requestedMode];
  const groups = modes.flatMap((mode) => {
    const files = selectTestFiles(mode);
    if (mode === "fast") return selectFastGroups(files);
    return files.length > 0 ? [{ files, isolation: "process", concurrency: Math.max(1, Math.min(2, os.availableParallelism())) }] : [];
  });
  if (groups.length === 0) {
    console.error(`No tests selected for mode ${requestedMode}.`);
    return null;
  }
  return groups;
}

function cleanupRunTmpDir(runTmpDir, original) {
  // Also covers file processes that never executed their exit hooks (e.g. SIGKILL).
  if (!runTmpDir || process.env.ANW_TEST_KEEP_TEMP_DB === "1") return true;
  try {
    const current = fs.lstatSync(runTmpDir);
    if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino
      || current.birthtimeMs !== original.birthtimeMs) {
      throw new Error("Temporary test directory was replaced");
    }
    fs.rmSync(runTmpDir, { recursive: true, force: true, maxRetries: 3 });
    return true;
  } catch (error) {
    console.error("[test-sqlite] run cleanup failed", runTmpDir, error.code ?? error.message);
    return false;
  }
}

function main() {
  const requestedMode = process.argv[2] ?? "fast";
  const groups = resolveGroups(requestedMode);
  if (!groups) return 1;

  let exitCode = 0;
  const runTmpDir = requestedMode === "pg-live" ? null : fs.mkdtempSync(path.join(os.tmpdir(), "anw-suite-run-"));
  const original = runTmpDir && fs.lstatSync(runTmpDir);
  try {
    for (const group of groups) {
      // Only reviewed side-effect-free batches share a process. Every other file,
      // including all SQLite scenarios, keeps its own process; integration is capped at two.
      const result = runTestGroup(group, requestedMode, runTmpDir);

      if (result.error) {
        console.error(`Unable to start tests: ${result.error.message}`);
      }
      if (result.status !== 0 && exitCode === 0) exitCode = result.status ?? 1;
    }
  } finally {
    if (!cleanupRunTmpDir(runTmpDir, original)) exitCode ||= 1;
  }
  return exitCode;
}

async function mainAsync() {
  const requestedMode = process.argv[2] ?? "fast";
  const groups = resolveGroups(requestedMode);
  if (!groups) return 1;

  let exitCode = 0;
  const runTmpDir = requestedMode === "pg-live" ? null : fs.mkdtempSync(path.join(os.tmpdir(), "anw-suite-run-"));
  const original = runTmpDir && fs.lstatSync(runTmpDir);
  let activeChild = null;
  let receivedSignal = null;
  const signalHandlers = new Map();
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const handler = () => {
      if (receivedSignal) return;
      receivedSignal = signal;
      signalTestChildTree(activeChild, signal);
    };
    signalHandlers.set(signal, handler);
    process.on(signal, handler);
  }
  try {
    for (const group of groups) {
      if (receivedSignal) break;
      const result = await runTestGroupAsync(group, requestedMode, runTmpDir, (child) => { activeChild = child; });
      const finishedChildPid = result.pid;
      activeChild = null;
      if (receivedSignal && process.platform !== "win32" && typeof finishedChildPid === "number") {
        // Ensure any isolated test subprocess still in the child's process group exits before cleanup.
        try { process.kill(-finishedChildPid, receivedSignal); } catch {}
        const deadline = Date.now() + 2000;
        while (Date.now() < deadline) {
          try {
            process.kill(-finishedChildPid, 0);
            await new Promise((resolve) => setTimeout(resolve, 25));
          } catch (error) {
            if (error && error.code === "ESRCH") break;
            break;
          }
        }
        try { process.kill(-finishedChildPid, "SIGKILL"); } catch {}
      }
      if (result.error) {
        console.error(`Unable to start tests: ${result.error.message}`);
      }
      if (result.status !== 0 && exitCode === 0) exitCode = result.status ?? 1;
    }
  } finally {
    for (const [signal, handler] of signalHandlers) process.removeListener(signal, handler);
    if (!cleanupRunTmpDir(runTmpDir, original)) exitCode ||= 1;
  }
  if (receivedSignal) {
    if (process.platform === "win32") return receivedSignal === "SIGINT" ? 130 : 143;
    // Re-raise after cleanup so callers observe the standard signal exit.
    process.kill(process.pid, receivedSignal);
    return 1;
  }
  return exitCode;
}

if (require.main === module) {
  if (typeof spawn === "function" && typeof process.on === "function") {
    mainAsync().then((code) => process.exit(code), (error) => { console.error(error); process.exit(1); });
  } else {
    process.exit(main());
  }
}
module.exports = { selectTestFiles, runTestGroup };
