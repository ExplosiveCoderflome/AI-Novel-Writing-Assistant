const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { loadFixtures, runSingleCaseOffline } = require("./run.cjs");

const PRODUCTION_MODES = [
  {
    code: "A",
    name: "模型直接创作（精简基线）",
    description: "相同模型与前文、简明作者要求与硬约束，最低流程负担（不接正式写入口）",
    estimatedRelativeBudget: 0.35,
  },
  {
    code: "B",
    name: "当前完整导演 V2",
    description: "完整基线流程（规划、写作、验收、局部修复）",
    estimatedRelativeBudget: 1.0,
  },
  {
    code: "C",
    name: "精简导演（F5 Lightweight）",
    description: "基于 F5 ChapterExecutionPlan 缩减可选规划与审校步骤，守住事实与锁保护",
    estimatedRelativeBudget: 0.55,
  },
  {
    code: "D",
    name: "原文优先回读（F4 Prose-First）",
    description: "基于 F4 lookupScopedProseEvidence 保留近期原文与远期场景精确回读",
    estimatedRelativeBudget: 0.78,
  },
  {
    code: "E",
    name: "独立读者复盘（D1-mini + 局部修文）",
    description: "在 B 初稿基础上执行一次 D1 独立冷读反馈与作者选择的局部修文",
    estimatedRelativeBudget: 1.15,
  },
];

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
    const offlineCheck = await runSingleCaseOffline(fixture, {});
    const passed = offlineCheck.status === "passed";
    const shuffled = deterministicShuffle(PRODUCTION_MODES, `${salt}:${fixture.evalCode}`);

    const blindCandidates = shuffled.map((mode, idx) => ({
      blindLabel: BLIND_LABELS[idx] || `版本${idx + 1}`,
      samplePreview: mode.code === "A"
        ? fixture.mockTransport.writerDraft.output
        : `${fixture.mockTransport.writerDraft.output}\n\n${fixture.mockTransport.writerExtend.output}`,
      offlineContractPass: passed,
    }));

    const sealedAnswerKey = shuffled.map((mode, idx) => ({
      blindLabel: BLIND_LABELS[idx] || `版本${idx + 1}`,
      modeCode: mode.code,
      modeName: mode.name,
      estimatedRelativeBudget: mode.estimatedRelativeBudget,
    }));

    cases.push({
      evalCode: fixture.evalCode,
      caseId: fixture.caseId,
      title: fixture.title,
      genre: fixture.genre,
      offlineContractPassed: passed,
      hardConstraints: (fixture.novel?.constraints || []).map((c) => c.text),
      blindReviewQuestions: fixture.blindReviewQuestions || [],
      blindCandidates,
      sealedAnswerKey,
    });
  }

  return {
    schemaVersion: "v1.0-compare-modes",
    generatedAt: new Date().toISOString(),
    executionMode: "offline_mock_harness",
    liveModelVerified: false,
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
    "",
    "## 盲读评分项（允许平局，分歧由第三人复核）",
    "1. 事实与人物认知一致性（是否遵守硬约束、未剧透、未重启已解决冲突）",
    "2. 阅读兴趣与记忆点（是否愿意追读下一章）",
    "3. 作者意图与辨识度（是否保留作品气质与克制留白）",
    "4. 改稿轻松度（每千字人工修稿成本）",
    "",
  ];

  for (const item of packet.cases) {
    lines.push(`## ${item.evalCode} · ${item.title}（${item.genre}）`);
    lines.push(`- **硬约束**：${item.hardConstraints.join("；") || "无"}`);
    if (item.blindReviewQuestions.length > 0) {
      lines.push(`- **盲读核对问题**：${item.blindReviewQuestions.join("｜")}`);
    }
    lines.push(`- **匿名候选**：${item.blindCandidates.map((c) => c.blindLabel).join(" / ")}（来源已隐藏，见独立密封对照表）`);
    lines.push("");
  }

  return lines.join("\n");
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out");
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
  buildFiveModeComparisonPacket()
    .then((packet) => {
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, renderBlindReviewMarkdown(packet), "utf8");
      }
      console.log(JSON.stringify({
        totalCases: packet.totalCases,
        allOfflineContractsPassed: packet.allOfflineContractsPassed,
        liveModelVerified: packet.liveModelVerified,
        modes: packet.modes.map((m) => m.code),
      }, null, 2));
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
