#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

function compareEvaluationRuns(baseline, candidate) {
  const baseByCase = new Map((baseline.cases ?? []).map((c) => [c.caseId, c]));
  const candByCase = new Map((candidate.cases ?? []).map((c) => [c.caseId, c]));
  const allCaseIds = Array.from(new Set([...baseByCase.keys(), ...candByCase.keys()])).sort();

  const diffs = allCaseIds.map((caseId) => {
    const b = baseByCase.get(caseId) ?? null;
    const c = candByCase.get(caseId) ?? null;
    const statusChange = `${b?.status ?? "missing"} -> ${c?.status ?? "missing"}`;
    const transportCallDelta = (c?.transportCallCount ?? 0) - (b?.transportCallCount ?? 0);
    const detailedReceiptDelta = (c?.receiptEvidence?.detailedInvocationCount ?? 0)
      - (b?.receiptEvidence?.detailedInvocationCount ?? 0);
    return {
      caseId,
      evalCode: c?.evalCode ?? b?.evalCode ?? "unknown",
      statusChange,
      regressed: b?.status === "passed" && c?.status !== "passed",
      improved: b?.status !== "passed" && c?.status === "passed",
      transportCallDelta,
      detailedReceiptDelta,
      costComparison: "unknown",
      readerComparison: "未测",
    };
  });

  return {
    schemaVersion: 1,
    baselineCommit: baseline.commit ?? "unknown",
    candidateCommit: candidate.commit ?? "unknown",
    regressedCount: diffs.filter((d) => d.regressed).length,
    improvedCount: diffs.filter((d) => d.improved).length,
    diffs,
  };
}

function renderComparisonMarkdown(comparison) {
  const lines = [
    "# writing-eval 对比报告",
    "",
    `- 基线提交：\`${comparison.baselineCommit}\` → 候选提交：\`${comparison.candidateCommit}\``,
    `- 退步用例：${comparison.regressedCount} · 改善用例：${comparison.improvedCount}`,
    "",
    "| 编号 | 样本 | 状态变化 | 传输调用差 | 明细回执差 | 成本 | 读者 |",
    "| --- | --- | --- | ---: | ---: | --- | --- |",
  ];
  for (const d of comparison.diffs) {
    lines.push(
      `| ${d.evalCode} | \`${d.caseId}\` | ${d.statusChange} | ${d.transportCallDelta >= 0 ? `+${d.transportCallDelta}` : d.transportCallDelta} | ${d.detailedReceiptDelta >= 0 ? `+${d.detailedReceiptDelta}` : d.detailedReceiptDelta} | ${d.costComparison} | ${d.readerComparison} |`,
    );
  }
  return lines.join("\n");
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let baselinePath = null;
  let candidatePath = null;
  let outPath = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--baseline" && args[i + 1]) baselinePath = args[++i];
    else if (args[i] === "--candidate" && args[i + 1]) candidatePath = args[++i];
    else if (args[i] === "--out" && args[i + 1]) outPath = args[++i];
  }
  if (!baselinePath || !candidatePath) {
    console.error("Usage: node scripts/writing-eval/compare.cjs --baseline <a.json> --candidate <b.json> [--out <diff.md>]");
    process.exit(1);
  }
  const baseline = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), baselinePath), "utf8"));
  const candidate = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), candidatePath), "utf8"));
  const comparison = compareEvaluationRuns(baseline, candidate);
  if (outPath) {
    const resolved = path.resolve(process.cwd(), outPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const content = outPath.endsWith(".json")
      ? `${JSON.stringify(comparison, null, 2)}\n`
      : `${renderComparisonMarkdown(comparison)}\n`;
    fs.writeFileSync(resolved, content, "utf8");
  } else {
    process.stdout.write(`${JSON.stringify(comparison, null, 2)}\n`);
  }
}

module.exports = {
  compareEvaluationRuns,
  renderComparisonMarkdown,
};
