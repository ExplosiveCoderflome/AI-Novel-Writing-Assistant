#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  SERVER_ROOT,
  ENDING_VARIANTS,
  loadFixtureBySelector,
  parseLiveCliArgs,
  buildPlanPreview,
  validatePricingAndBudget,
  redactSecrets,
} = require("./lib/live/manifest.cjs");
const { createLiveBudgetController, BudgetGuardError } = require("./lib/live/budgetGuard.cjs");
const { exportBlindAndAuditPackets } = require("./lib/live/blindExport.cjs");
const { assertIsolatedTempDatabaseUrl, runArmViaNativeKernel } = require("./lib/live/nativeAdapter.cjs");
const {
  runArmADirectBaseline,
  runArmCLightweight,
  runArmDProseFirst,
  runArmEReaderRevision,
} = require("./lib/live/pathRunners.cjs");
const {
  REPRESENTATIVE_CODES,
  evaluateArmValidityAndBusinessChecks,
} = require("./lib/live/fixtureProfiles.cjs");

function printUsage() {
  const lines = [
    "AI 小说写作助手 — 真实模型评测入口（支持 A / B / B0 / B1 / B2 / B3 / C / D / E 路径与代表样本配对）",
    "",
    "用法：",
    "  node scripts/writing-eval/live.cjs plan  [选项]   # 默认仅预演（0 外部调用）",
    "  node scripts/writing-eval/live.cjs run   [选项]   # 需显式授权与预算/单价确认后实跑并自动导出",
    "  node scripts/writing-eval/live.cjs export --run-dir <目录>   # 从已有运行记录重新导出盲读/审计双包",
    "",
    "核心选项：",
    `  --case <E14|...>               样本编号（推荐代表样本：${REPRESENTATIVE_CODES.join(" / ")}，默认 E14）`,
    "  --arms <A,B|B0,B1|B1,B2|B2,B3|B,C|B,D|B,E> 运行组别（可选 A/B/B0/B1/B2/B3/C/D/E，共享同一份总预算）",
    `  --ending-variant <variant>     结尾要求（可选：${Object.keys(ENDING_VARIANTS).join(" | ")}）`,
    "  --prose-budget <N>             D 组原文优先回读 Token 预算（默认 1800）",
    "  --e-selection <spec>           E 组作者择修模式（pending | keep_original | accept_all | indices:0,1，默认 pending）",
    "  --provider <provider>          模型厂商（如 deepseek / openai / anthropic / qwen）",
    "  --model <model>                固定模型名（关闭自动换模与自动续跑）",
    "  --base-url <url>               可选：自定义兼容接口地址",
    "  --api-key-env <ENV_NAME>       可选：读取 API Key 的环境变量名（禁止命令行传明文密钥）",
    "  --temperature <0..2>           采样温度（默认 0.7）",
    "  --target-word-count <N>        可选：覆盖样本目标字数",
    "  --max-requests <N>             共享物理请求数硬上限（必填，> 0）",
    "  --max-tokens <N>               共享总 Token 硬上限（必填，> 0）",
    "  --max-cost <N>                 共享总费用硬上限（必填，> 0）",
    "  --currency <CNY|USD|...>       单一币种代码（必填）",
    "  --input-price-per-1m <N>       输入单价 / 每百万 Token（必填，>= 0）",
    "  --output-price-per-1m <N>      输出单价 / 每百万 Token（必填，>= 0）",
    "  --other-cost-per-request <N>   单次请求附加成本（默认 0）",
    "  --max-output-tokens-per-call <N> 单次最大输出 Token 上限（默认 4096）",
    "  --confirm-live                 显式确认允许发出真实模型请求",
    "  --approved-by <name>           授权确认人或说明（与 --confirm-live 同时必填）",
    "  --out-dir <dir>                输出目录（默认 server/.writing-eval-runs/<timestamp>-<case>）",
    "  --keep-temp-db                 保留隔离临时 SQLite 库供排查",
    "",
    "示例（先预演，0 费用）：",
    "  node scripts/writing-eval/live.cjs plan --case E14 --arms A,B --provider deepseek --model deepseek-chat \\",
    "    --max-requests 10 --max-tokens 120000 --max-cost 2 --currency CNY --input-price-per-1m 2 --output-price-per-1m 3",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

function initializeIsolatedEvalRuntime() {
  // Disable unmetered RAG/Qdrant/Embedding channels BEFORE loading config/rag or Prisma.
  process.env.RAG_ENABLED = "false";
  process.env.NODE_ENV = "test";
  process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

  const { initializeTemporarySqliteDatabase } = require("../../tests/testInfrastructure/tempSqliteDatabase.cjs");
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-live-eval-"));
  const databaseUrl = initializeTemporarySqliteDatabase(tempRoot, "live-eval.sqlite", { autoCleanup: false });
  assertIsolatedTempDatabaseUrl(databaseUrl);

  process.env.AI_NOVEL_APP_DATA_DIR = tempRoot;
  process.env.DATABASE_URL = databaseUrl;

  return { tempRoot, databaseUrl };
}

function cleanupTempRoot(tempRoot, keepTempDb) {
  if (keepTempDb || !tempRoot) return;
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup on Windows handles.
  }
}

function defaultOutDir(fixture, config) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const armsSlug = (config.arms || ["B0"]).join("-").toLowerCase();
  return path.join(SERVER_ROOT, ".writing-eval-runs", `${stamp}-${fixture.evalCode.toLowerCase()}-${config.endingVariant}-${armsSlug}`);
}

async function executeLiveCommand(config, deps = {}) {
  if (config.command === "help") {
    printUsage();
    return { command: "help", outboundRequests: 0 };
  }

  if (config.command === "export") {
    if (!config.runDir) {
      throw new Error("export 命令必须提供 --run-dir <目录>。");
    }
    const runDir = path.resolve(process.cwd(), config.runDir);
    const snapshotPath = path.join(runDir, "private", "run-snapshot.json");
    if (!fs.existsSync(snapshotPath)) {
      throw new Error(`未找到可导出的运行快照：${snapshotPath}`);
    }
    const snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
    const outDir = config.outDir ? path.resolve(process.cwd(), config.outDir) : runDir;
    const exported = exportBlindAndAuditPackets({
      outDir,
      fixture: snapshot.fixture,
      manifest: snapshot.manifest,
      armResults: snapshot.armResults,
      budgetSummary: snapshot.budgetSummary,
    });
    return {
      command: "export",
      outboundRequests: 0,
      judgeDir: exported.judgeDir,
      privateDir: exported.privateDir,
      verification: exported.verification,
    };
  }

  const { data: fixture } = loadFixtureBySelector(config.case);
  const preview = buildPlanPreview(config, fixture);

  if (config.command === "plan") {
    if (config.outDir) {
      const outDir = path.resolve(process.cwd(), config.outDir);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "plan-preview.json"), `${JSON.stringify(preview, null, 2)}\n`, "utf8");
    }
    return preview;
  }

  // command === "run": strictly validate authorization, limits, and prices BEFORE creating DB or touching LLM.
  const errors = validatePricingAndBudget(config, { requireAuthorization: true });
  if (errors.length > 0) {
    throw new BudgetGuardError(
      errors.some((e) => e.includes("单价"))
        ? "missing_price"
        : errors.some((e) => e.includes("授权") || e.includes("--confirm-live"))
          ? "unauthorized"
          : "invalid_budget",
      `已拒绝执行真实模型调用（外发请求数 = 0）：\n- ${errors.join("\n- ")}`,
      { validationErrors: errors, outboundRequests: 0 },
    );
  }

  const outDir = config.outDir ? path.resolve(process.cwd(), config.outDir) : defaultOutDir(fixture, config);
  const privateDir = path.join(outDir, "private");
  fs.mkdirSync(privateDir, { recursive: true });

  const runId = `live-${fixture.evalCode.toLowerCase()}-${crypto.randomBytes(4).toString("hex")}`;
  const ledgerPath = path.join(privateDir, "requests.jsonl");
  let currentArm = config.arms[0];

  const isolated = deps.isolatedRuntime || initializeIsolatedEvalRuntime();
  let db = deps.db || null;
  let shouldDisconnectDb = false;

  try {
    if (!db) {
      const { prisma } = require("../../dist/db/prisma.js");
      db = prisma;
      shouldDisconnectDb = true;
    }

    const { currentModelRequestDescription } = require("../../dist/platform/llm/retries/RequestBudget.js");
    const budgetController = createLiveBudgetController({
      config,
      ledgerPath,
      commit: preview.git.commit,
      runId,
      getCurrentArm: () => currentArm,
      getRequestDescription: () => currentModelRequestDescription(),
      requireAuthorization: true,
    });

    const manifest = {
      ...preview,
      command: "run",
      runId,
      liveModelVerified: !deps.localTransport,
      executionMode: deps.localTransport ? "isolated_local_double_verification" : "live_real_model",
      authorization: {
        confirmLive: true,
        approvedBy: config.approvedBy,
        authorizationNote: config.authorizationNote || null,
        confirmedAt: new Date().toISOString(),
      },
      isolation: {
        ...preview.isolation,
        tempDbDirectory: isolated.tempRoot ? path.basename(isolated.tempRoot) : "injected",
      },
    };

    // Order arms so upstream B/B1/B2/B3/B0 always executes before E when E is requested.
    const orderedArms = config.arms.slice();
    if (orderedArms.includes("E")) {
      const idxE = orderedArms.indexOf("E");
      const upstreamIdx = orderedArms.findIndex((a) => ["B", "B1", "B2", "B3", "B0"].includes(a));
      if (upstreamIdx > idxE) {
        orderedArms.splice(idxE, 1);
        orderedArms.push("E");
      }
    }

    const executionMode = deps.localTransport ? "isolated_local_double_verification" : "live_real_model";
    const armResults = [];
    const resultsByArm = new Map();
    for (const arm of orderedArms) {
      let result;
      if (arm === "A") {
        result = await runArmADirectBaseline({
          db,
          fixture,
          config,
          budgetController,
          setCurrentArm: (nextArm) => { currentArm = nextArm; },
          localTransport: deps.localTransport,
        });
      } else if (arm === "C") {
        result = await runArmCLightweight({
          db,
          fixture,
          config,
          budgetController,
          setCurrentArm: (nextArm) => { currentArm = nextArm; },
          localTransport: deps.localTransport,
        });
      } else if (arm === "D") {
        result = await runArmDProseFirst({
          db,
          fixture,
          config,
          budgetController,
          setCurrentArm: (nextArm) => { currentArm = nextArm; },
          localTransport: deps.localTransport,
        });
      } else if (arm === "E") {
        const upstreamBResult = resultsByArm.get("B")
          || resultsByArm.get("B1")
          || resultsByArm.get("B2")
          || resultsByArm.get("B3")
          || resultsByArm.get("B0")
          || null;
        result = await runArmEReaderRevision({
          db,
          fixture,
          config,
          budgetController,
          setCurrentArm: (nextArm) => { currentArm = nextArm; },
          upstreamBResult,
          localTransport: deps.localTransport,
        });
      } else {
        result = await runArmViaNativeKernel({
          db,
          fixture,
          arm,
          config,
          budgetController,
          setCurrentArm: (nextArm) => { currentArm = nextArm; },
          localTransport: deps.localTransport,
        });
      }

      const validity = await evaluateArmValidityAndBusinessChecks({
        fixture,
        armResult: result,
        executionMode,
        prompts: result.prompts || [],
      });
      result.validity = validity;
      armResults.push(result);
      resultsByArm.set(arm, result);

      if (budgetController.getSummary().unsettledRequest || budgetController.getSummary().stoppedReason) {
        break;
      }
    }

    const budgetSummary = budgetController.getSummary();
    fs.writeFileSync(
      path.join(privateDir, "run-snapshot.json"),
      `${redactSecrets(JSON.stringify({ fixture, manifest, armResults, budgetSummary }, null, 2))}\n`,
      "utf8",
    );

    let exported = null;
    const hasExportable = armResults.some((item) => (
      item.status !== "awaiting_author_selection"
      && typeof item.finalContent === "string"
      && item.finalContent.trim().length > 0
    ));
    if (hasExportable) {
      exported = exportBlindAndAuditPackets({
        outDir,
        fixture,
        manifest,
        armResults,
        budgetSummary,
      });
    }

    return {
      command: "run",
      runId,
      outDir,
      judgeDir: exported?.judgeDir || null,
      privateDir,
      budgetSummary,
      arms: armResults.map((a) => ({
        arm: a.arm,
        literaryConstraintProfile: a.literaryConstraintProfile || null,
        status: a.status,
        outcomeStatus: a.outcomeStatus,
        outcomeReason: a.outcomeReason,
        executedStages: a.executedStages,
        skippedStages: a.skippedStages,
        omittedSteps: a.omittedSteps || [],
        draftChars: (a.draftContent || "").length,
        finalChars: (a.finalContent || "").length,
        draftEqualsFinal: a.draftContent === a.finalContent,
        valid: a.validity?.valid ?? null,
        invalidReasons: a.validity?.invalidReasons || [],
        proseLookupTrace: a.proseLookupTrace || null,
        readerEvaluation: a.readerEvaluation || null,
        costAttribution: a.costAttribution || null,
        error: a.error,
      })),
      exportVerified: Boolean(exported?.verification?.verified),
    };
  } finally {
    if (shouldDisconnectDb && db && typeof db.$disconnect === "function") {
      await db.$disconnect().catch(() => {});
    }
    if (!deps.isolatedRuntime) {
      cleanupTempRoot(isolated.tempRoot, config.keepTempDb);
    }
  }
}

if (require.main === module) {
  let config;
  try {
    config = parseLiveCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[writing-eval:live] 参数错误：${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return;
  }

  executeLiveCommand(config)
    .then((result) => {
      if (config.command !== "help") {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      }
      if (result?.budgetSummary?.stoppedReason || result?.arms?.some((a) => a.status === "failed")) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      const code = err instanceof BudgetGuardError ? err.code : "fatal";
      console.error(`[writing-eval:live] ${code}: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
      process.exitCode = 1;
    });
}

module.exports = {
  executeLiveCommand,
  initializeIsolatedEvalRuntime,
};
