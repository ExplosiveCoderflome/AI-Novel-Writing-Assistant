const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { loadFixtures } = require("./run.cjs");
const { MODE_META, runModeStrategy } = require("./lib/modeStrategies.cjs");
const { buildPerAttemptContractChecks } = require("./lib/contractChecks.cjs");
const { runCaseBusinessAssertions } = require("./lib/caseAssertions.cjs");

const PRODUCTION_MODES = ["A", "B", "C", "D", "E"].map((code) => MODE_META[code]);

/**
 * Deterministic Fisher-Yates shuffle seeded by caseId + salt so blind-review packets
 * hide group labels A-E behind neutral candidate labels (版本甲/乙/丙/丁/戊) while
 * keeping a sealed answer key for post-review unblinding.
 */
function deterministicShuffle(items, seed) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const hash = crypto.createHash("sha256").update(`${seed}:${i}`).digest();
    const j = hash.readUInt32BE(0) % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const BLIND_LABELS = ["版本甲", "版本乙", "版本丙", "版本丁", "版本戊"];

function summarizeModeTrace(modeResult, contractChecks, businessChecks) {
  const allChecks = [...contractChecks, ...businessChecks];
  return {
    modeCode: modeResult.mode,
    modeName: modeResult.modeName,
    estimatedRelativeBudget: modeResult.estimatedRelativeBudget,
    offlineContractPass: allChecks.every((c) => c.passed),
    liveModelVerified: false,
    executedStages: modeResult.executedStages,
    transportCallCount: modeResult.transportCallCount,
    stages: modeResult.stages,
    selectedMaterials: modeResult.selectedMaterials,
    omittedSteps: modeResult.omittedSteps,
    omittedMaterials: modeResult.omittedMaterials,
    proseEvidence: modeResult.proseEvidence,
    assembly: modeResult.assembly,
    executionPlan: modeResult.executionPlan,
    readerEvaluation: modeResult.readerEvaluation,
    reusedFromModeB: Boolean(modeResult.reusedFromModeB),
    inheritedCallsFromModeB: modeResult.inheritedCallsFromModeB || [],
    draftText: modeResult.draftText || "",
    finalContent: modeResult.finalContent || "",
    cost: modeResult.cost,
    samplePreview: modeResult.samplePreview || modeResult.finalContent || "",
    failedChecks: allChecks.filter((c) => !c.passed).map((c) => ({
      name: c.name,
      stage: c.stage || null,
      attempt: c.attempt || null,
      detail: c.detail,
    })),
    // Internal hand-off fields for Mode E reuse (stripped from blind packet consumers via sealed key).
    _reusePayload: {
      draftText: modeResult.draftText || "",
      finalContent: modeResult.finalContent || "",
      selectedMaterials: modeResult.selectedMaterials,
      omittedMaterials: modeResult.omittedMaterials,
      proseEvidence: modeResult.proseEvidence,
      assemblyMeta: modeResult.assembly
        ? { ok: modeResult.assembly.ok, selectedGroups: modeResult.assembly.selectedGroups, error: modeResult.assembly.error }
        : null,
      planMeta: null,
      // Pass Mode B's own writing calls for Mode E contract checks (kept separate from E transport).
      capturedCalls: modeResult.capturedCalls || [],
    },
  };
}

function callsForContractChecks(modeResult) {
  return [
    ...(modeResult.inheritedCallsFromModeB || []),
    ...(modeResult.capturedCalls || []),
  ];
}

async function runModeForFixture(fixture, modeCode, options = {}) {
  const modeResult = await runModeStrategy(fixture, modeCode, options);
  const contractChecks = buildPerAttemptContractChecks(fixture, callsForContractChecks(modeResult), {
    manualEditProtected: modeResult.manualEditProtected,
  });
  const businessChecks = await runCaseBusinessAssertions(fixture, modeResult, {});
  return summarizeModeTrace(modeResult, contractChecks, businessChecks);
}

async function buildFiveModeComparisonPacket(options = {}) {
  const requestedCodes = options.cases?.length
    ? new Set(options.cases.map((c) => c.toUpperCase()))
    : null;
  const fixtures = loadFixtures("all")
    .map((entry) => entry.data)
    .filter((fx) => {
      if (!requestedCodes) return true;
      return requestedCodes.has(fx.evalCode.toUpperCase()) || requestedCodes.has(fx.caseId.toUpperCase());
    });

  const salt = options.salt || "v1-blind-review-seed";
  const cases = [];

  for (const fixture of fixtures) {
    const modeTraces = {};
    for (const mode of PRODUCTION_MODES) {
      if (mode.code === "E") {
        const modeB = modeTraces.B;
        modeTraces.E = await runModeForFixture(fixture, "E", {
          reuseDraftFromModeB: modeB?._reusePayload || {
            draftText: modeB?.draftText || "",
            finalContent: modeB?.finalContent || modeB?.samplePreview || "",
            selectedMaterials: modeB?.selectedMaterials,
            omittedMaterials: modeB?.omittedMaterials,
            proseEvidence: modeB?.proseEvidence,
            capturedCalls: [],
          },
        });
      } else {
        modeTraces[mode.code] = await runModeForFixture(fixture, mode.code);
      }
    }

    // Drop internal hand-off payloads before packaging the public comparison result.
    for (const code of Object.keys(modeTraces)) {
      delete modeTraces[code]._reusePayload;
    }

    const passed = Object.values(modeTraces).every((t) => t.offlineContractPass);
    const shuffled = deterministicShuffle(PRODUCTION_MODES, `${salt}:${fixture.evalCode}`);

    const blindCandidates = shuffled.map((mode, idx) => ({
      blindLabel: BLIND_LABELS[idx] || `版本${idx + 1}`,
      samplePreview: modeTraces[mode.code].samplePreview,
      offlineContractPass: modeTraces[mode.code].offlineContractPass,
      executedStages: modeTraces[mode.code].executedStages,
      transportCallCount: modeTraces[mode.code].transportCallCount,
    }));

    const sealedAnswerKey = shuffled.map((mode, idx) => ({
      blindLabel: BLIND_LABELS[idx] || `版本${idx + 1}`,
      modeCode: mode.code,
      modeName: mode.name,
      estimatedRelativeBudget: mode.estimatedRelativeBudget,
      executedStages: modeTraces[mode.code].executedStages,
      omittedSteps: modeTraces[mode.code].omittedSteps,
      transportCallCount: modeTraces[mode.code].transportCallCount,
      reusedFromModeB: Boolean(modeTraces[mode.code].reusedFromModeB),
      readerEvaluationStatus: modeTraces[mode.code].readerEvaluation?.status ?? "未测",
      costStatus: modeTraces[mode.code].cost?.status ?? "unknown",
    }));

    // Process diversion assertions: each mode must expose its prescribed stage footprint.
    const diversionChecks = [
      {
        name: "mode_A_skips_formal_v2_extend",
        passed: modeTraces.A.executedStages.includes("direct_baseline_draft")
          && modeTraces.A.omittedSteps.includes("formal_chapter_writing_graph")
          && modeTraces.A.transportCallCount === 1,
        detail: `stages=${modeTraces.A.executedStages.join(",")} calls=${modeTraces.A.transportCallCount}`,
      },
      {
        name: "mode_B_runs_full_v2_writing",
        passed: modeTraces.B.executedStages.includes("writer_draft")
          && modeTraces.B.executedStages.includes("writer_extend")
          && modeTraces.B.executedStages.includes("generation_context_assembler"),
        detail: modeTraces.B.executedStages.join(","),
      },
      {
        name: "mode_C_lists_lightweight_omissions",
        passed: modeTraces.C.executionPlan?.planningDepth === "lightweight"
          && Array.isArray(modeTraces.C.omittedSteps)
          && modeTraces.C.omittedSteps.length > 0,
        detail: `omit=${(modeTraces.C.omittedSteps || []).join(",")}`,
      },
      {
        name: "mode_D_records_prose_first_evidence",
        passed: modeTraces.D.proseEvidence?.strategy === "prose_first"
          && modeTraces.D.executedStages.includes("f4_prose_first_lookup"),
        detail: `strategy=${modeTraces.D.proseEvidence?.strategy || "none"} truncated=${modeTraces.D.proseEvidence?.truncated}`,
      },
      {
        name: "mode_E_runs_d1_mini_after_b_draft",
        passed: modeTraces.E.reusedFromModeB === true
          && modeTraces.E.executedStages.includes("reuse_mode_b_draft")
          && modeTraces.E.executedStages.includes("d1_mini_cold_read")
          && !modeTraces.E.executedStages.includes("writer_draft")
          && !(modeTraces.E.stages || []).some((s) => s.stage === "writer_draft" || s.stage === "writer_extend")
          && (modeTraces.E.inheritedCallsFromModeB || []).some((c) => c.stage === "writer_draft")
          && modeTraces.E.readerEvaluation?.requestedMode === "d1_mini_cold_read"
          && modeTraces.E.readerEvaluation?.status === "completed_offline"
          && (
            modeTraces.E.readerEvaluation?.mode === "d1_mini_cold_read"
            || modeTraces.E.readerEvaluation?.mode === "cumulative_chapter_read"
          ),
        detail: `reused=${modeTraces.E.reusedFromModeB} transport=${modeTraces.E.transportCallCount} inherited=${(modeTraces.E.inheritedCallsFromModeB || []).length} stages=${modeTraces.E.executedStages.join(",")} reader=${modeTraces.E.readerEvaluation?.status || "missing"} mode=${modeTraces.E.readerEvaluation?.mode || "missing"}`,
      },
      {
        name: "modes_expose_process_divergence",
        passed: new Set(Object.values(modeTraces).map((t) => t.executedStages.join("|"))).size >= 4,
        detail: "stage_footprints",
      },
    ];

    cases.push({
      evalCode: fixture.evalCode,
      caseId: fixture.caseId,
      title: fixture.title,
      genre: fixture.genre,
      offlineContractPassed: passed && diversionChecks.every((c) => c.passed),
      hardConstraints: (fixture.novel?.constraints || []).map((c) => c.text),
      blindReviewQuestions: fixture.blindReviewQuestions || [],
      blindCandidates,
      sealedAnswerKey,
      modeTraces,
      diversionChecks,
    });
  }

  return {
    schemaVersion: "v1.0-compare-modes",
    generatedAt: new Date().toISOString(),
    executionMode: "offline_mock_harness",
    liveModelVerified: false,
    costStatus: "unknown",
    modes: PRODUCTION_MODES,
    totalCases: cases.length,
    allOfflineContractsPassed: cases.every((c) => c.offlineContractPassed),
    cases,
  };
}

function renderBlindReviewMarkdown(packet) {
  const lines = [
    "# v1.0 五组生产方式（A–E）匿名盲读评测包",
    "",
    `- **样本总数**：${packet.totalCases} 项（${packet.cases.map((c) => c.evalCode).join(" / ")}）`,
    `- **离线契约全过**：${packet.allOfflineContractsPassed ? "通过" : "存在失败"}`,
    `- **真实模型实测状态**：${packet.liveModelVerified ? "已完成" : "尚未执行（本文件为离线替身结构演练包，真实盲读须在授权 API 实测后重新生成）"}`,
    `- **成本状态**：\`${packet.costStatus || "unknown"}\``,
    "",
    "## 盲读评分项（允许平局，分歧由第三人复核）",
    "1. 事实与人物认知一致性（是否遵守硬约束、未剧透、未重启已解决冲突）",
    "2. 阅读兴趣与记忆点（是否愿意追读下一章）",
    "3. 作者意图与辨识度（是否保留作品气质与克制留白）",
    "4. 改稿轻松度（每千字人工修稿成本）",
    "",
    "## 流程分流摘要（解盲前仅供内部核对，不展示给盲读人）",
    "各组须实际执行规定阶段并记录调用次数、入选/裁剪资料与成本未知标记；不要求五组正文文本必须不同。",
    "",
  ];

  for (const item of packet.cases) {
    lines.push(`## ${item.evalCode} · ${item.title}（${item.genre}）`);
    lines.push(`- **硬约束**：${item.hardConstraints.join("；") || "无"}`);
    if (item.blindReviewQuestions.length > 0) {
      lines.push(`- **盲读核对问题**：${item.blindReviewQuestions.join("｜")}`);
    }
    lines.push(`- **匿名候选**：${item.blindCandidates.map((c) => c.blindLabel).join(" / ")}（来源已隐藏，见独立密封对照表）`);
    if (item.modeTraces) {
      lines.push("- **各组实际阶段**：");
      for (const code of ["A", "B", "C", "D", "E"]) {
        const trace = item.modeTraces[code];
        lines.push(`  - ${code}: calls=${trace.transportCallCount}, stages=${(trace.executedStages || []).join(" → ") || "无"}, reader=${trace.readerEvaluation?.status || "未测"}, cost=${trace.cost?.status || "unknown"}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

if (require.main === module) {
  require("../testing/sqlite-preload.cjs");
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out");
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
  const jsonIdx = args.indexOf("--json-out");
  const jsonOut = jsonIdx >= 0 ? args[jsonIdx + 1] : null;
  buildFiveModeComparisonPacket()
    .then((packet) => {
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, renderBlindReviewMarkdown(packet), "utf8");
      }
      if (jsonOut) {
        fs.mkdirSync(path.dirname(jsonOut), { recursive: true });
        fs.writeFileSync(jsonOut, `${JSON.stringify(packet, null, 2)}\n`, "utf8");
      }
      console.log(JSON.stringify({
        totalCases: packet.totalCases,
        allOfflineContractsPassed: packet.allOfflineContractsPassed,
        liveModelVerified: packet.liveModelVerified,
        costStatus: packet.costStatus,
        modes: packet.modes.map((m) => m.code),
        diversion: packet.cases.map((c) => ({
          evalCode: c.evalCode,
          offlineContractPassed: c.offlineContractPassed,
          modeCalls: Object.fromEntries(
            Object.entries(c.modeTraces || {}).map(([k, v]) => [k, v.transportCallCount]),
          ),
          modeStages: Object.fromEntries(
            Object.entries(c.modeTraces || {}).map(([k, v]) => [k, v.executedStages]),
          ),
        })),
      }, null, 2));
      if (!packet.allOfflineContractsPassed) process.exitCode = 1;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}

module.exports = {
  PRODUCTION_MODES,
  buildFiveModeComparisonPacket,
  renderBlindReviewMarkdown,
};
