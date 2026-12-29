#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

function sanitizeReportText(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi, "$1[REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_\-]{8,})\b/g, "[REDACTED_KEY]")
    .replace(/((?:api[_-]?key|authorization|x-api-key)\s*[:=]\s*)([^\s,;]+)/gi, "$1[REDACTED]");
}

function renderMarkdownReport(result) {
  const lines = [
    "# Biz Novel Studio 离线质量评测报告（writing-eval）",
    "",
    `- **模式**：\`${result.mode}\`${result.productionMode ? ` / 生产策略 \`${result.productionMode}\`` : ""}`,
    `- **提交**：\`${result.commit}\``,
    `- **执行环境**：\`${result.executionMode || "offline_mock_harness"}\` · liveModelVerified=${result.liveModelVerified === true}`,
    `- **样本汇总**：总计 ${result.summary.total} 例 · 通过 ${result.summary.passed} · 失败 ${result.summary.failed}`,
    `- **成本统计**：\`${result.summary.costStatus}\`（离线替身无真实计费，不伪造实测费用）`,
    `- **独立读者体验**：\`${result.summary.readerEvaluationStatus}\`（仅 Mode E / D1-mini 冷读接入后更新；未测时不宣称读感提升）`,
    "",
    "## 分样本结果（结构/契约/创作分层报告）",
    "",
    "| 编号 | 样本 | 题材 | 策略 | 契约状态 | 传输调用数 | 实际阶段 | 成本 | 读者反馈 |",
    "| --- | --- | --- | --- | --- | ---: | --- | --- | --- |",
  ];

  for (const item of result.cases ?? []) {
    const stages = Array.isArray(item.executedStages) && item.executedStages.length > 0
      ? item.executedStages.join("→")
      : (item.receiptEvidence?.compatibleSummaryStage ?? "无");
    lines.push(
      `| ${item.evalCode} | ${sanitizeReportText(item.title)} (\`${item.caseId}\`) | ${sanitizeReportText(item.genre)} | ${item.productionMode || result.productionMode || "B"} | ${item.status} | ${item.transportCallCount} | ${sanitizeReportText(stages)} | ${item.cost?.status ?? "unknown"} | ${item.readerEvaluation?.status ?? "未测"} |`,
    );
  }

  lines.push("", "## 分样本检查明细与盲评问题", "");
  for (const item of result.cases ?? []) {
    lines.push(`### ${item.evalCode} · ${sanitizeReportText(item.title)} (\`${item.caseId}@${item.fixtureVersion}\`)`);
    lines.push("");
    for (const check of item.contractChecks ?? []) {
      lines.push(`- [${check.passed ? "x" : " "}] \`${check.name}\`：${sanitizeReportText(check.detail)}`);
    }
    const questions = item.creativeQuality?.blindReviewQuestions ?? [];
    if (questions.length > 0) {
      lines.push("- **人工盲评待查问题**（离线模式未测创作好看度）：");
      for (const q of questions) {
        lines.push(`  - ${sanitizeReportText(q)}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let inputPath = null;
  let outPath = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--in" && args[i + 1]) inputPath = args[++i];
    else if (args[i] === "--out" && args[i + 1]) outPath = args[++i];
  }
  if (!inputPath) {
    console.error("Usage: node scripts/writing-eval/report.cjs --in <result.json> [--out <report.md>]");
    process.exit(1);
  }
  const data = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), inputPath), "utf8"));
  const md = renderMarkdownReport(data);
  if (outPath) {
    const resolved = path.resolve(process.cwd(), outPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, `${md}\n`, "utf8");
  } else {
    process.stdout.write(`${md}\n`);
  }
}

module.exports = {
  sanitizeReportText,
  renderMarkdownReport,
};
