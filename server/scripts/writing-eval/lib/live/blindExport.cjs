"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { redactSecrets } = require("./manifest.cjs");

const BLIND_LABELS = ["版本甲", "版本乙", "版本丙", "版本丁", "版本戊", "版本己", "版本庚"];

class BlindExportVerificationError extends Error {
  constructor(message, violations = []) {
    super(message);
    this.name = "BlindExportVerificationError";
    this.violations = violations;
  }
}

function sha256(text) {
  return crypto.createHash("sha256").update(String(text || ""), "utf8").digest("hex");
}

function shuffleWithRandom(items, randomIntFn) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomIntFn(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function extractCandidateProse(markdownText) {
  const normalized = String(markdownText || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (!lines[0]?.startsWith("# ")) {
    return normalized;
  }
  // Format: "# 版本甲\n\n<exact prose>\n"
  const body = lines.slice(2).join("\n");
  return body.endsWith("\n") ? body.slice(0, -1) : body;
}

function buildLeakDetectors({ fixture, metadata }) {
  const detectors = [
    { name: "arm_code_B0", regex: /\bB0\b/ },
    { name: "arm_code_B1", regex: /\bB1\b/ },
    { name: "arm_code_B2", regex: /\bB2\b/ },
    { name: "arm_code_B3", regex: /\bB3\b/ },
    { name: "internal_arm_term", regex: /legacy_ending|fixed_ending|direct_baseline|lightweight|prose_first|reader_revision|tiered_constraint_ledger|literaryConstraintProfile|sealedAnswerKey|answer-key|requests\.jsonl|【作者择修】/i },
    { name: "secret_token", regex: /\bsk-[A-Za-z0-9_\-]{8,}|Bearer\s+[A-Za-z0-9._\-+/=]{6,}/i },
    { name: "db_connection", regex: /DATABASE_URL|sqlite:|postgresql:\/\//i },
    { name: "cost_or_timing_meta", regex: /actualCost|reservedCost|durationMs|transportCallCount|requestsStarted|combinedBPlusE/i },
  ];

  if (metadata?.provider && metadata.provider.length >= 3) {
    detectors.push({
      name: "provider_name",
      regex: new RegExp(`\\b${metadata.provider.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"),
    });
  }
  if (metadata?.model && metadata.model.length >= 3) {
    detectors.push({
      name: "model_name",
      regex: new RegExp(metadata.model.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
    });
  }
  for (const source of fixture?.sourceChapters || []) {
    if (source.visibility === "forbidden_future" && source.marker) {
      detectors.push({
        name: `forbidden_future_marker:${source.marker}`,
        regex: new RegExp(source.marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      });
    }
  }
  return detectors;
}

function verifyBlindJudgePacket({ judgeDir, expectedCandidates, fixture, metadata }) {
  const violations = [];
  const detectors = buildLeakDetectors({ fixture, metadata });

  const files = fs.readdirSync(judgeDir).sort((a, b) => a.localeCompare(b));
  for (const filename of files) {
    for (const detector of detectors) {
      if (detector.regex.test(filename)) {
        violations.push(`filename_leak:${filename}:${detector.name}`);
      }
    }
    const fullPath = path.join(judgeDir, filename);
    if (!fs.statSync(fullPath).isFile()) continue;
    const raw = fs.readFileSync(fullPath, "utf8");
    for (const detector of detectors) {
      if (detector.regex.test(raw)) {
        violations.push(`content_leak:${filename}:${detector.name}`);
      }
    }
  }

  for (const entry of expectedCandidates) {
    const candidatePath = path.join(judgeDir, entry.filename);
    if (!fs.existsSync(candidatePath)) {
      violations.push(`missing_candidate_file:${entry.filename}`);
      continue;
    }
    const diskText = fs.readFileSync(candidatePath, "utf8");
    const extracted = extractCandidateProse(diskText);
    const normalizedExpected = String(entry.finalContent || "").replace(/\r\n/g, "\n");
    if (sha256(extracted) !== sha256(normalizedExpected) || extracted !== normalizedExpected) {
      violations.push(
        `prose_integrity_mismatch:${entry.filename}:expectedChars=${normalizedExpected.length},actualChars=${extracted.length}`,
      );
    }
  }

  if (violations.length > 0) {
    throw new BlindExportVerificationError(
      `匿名盲读包核验失败（发现 ${violations.length} 项泄漏或正文不一致）：${violations.join("; ")}`,
      violations,
    );
  }

  return {
    verified: true,
    checkedFiles: files,
    candidateIntegrity: expectedCandidates.map((entry) => ({
      label: entry.label,
      filename: entry.filename,
      chars: entry.finalContent.length,
      sha256: sha256(String(entry.finalContent || "").replace(/\r\n/g, "\n")),
    })),
  };
}

function exportBlindAndAuditPackets({
  outDir,
  fixture,
  manifest,
  armResults,
  budgetSummary,
  randomIntFn = (max) => crypto.randomInt(max),
}) {
  const judgeDir = path.join(outDir, "judge");
  const privateDir = path.join(outDir, "private");
  const armsDir = path.join(privateDir, "arms");

  fs.mkdirSync(judgeDir, { recursive: true });
  fs.mkdirSync(armsDir, { recursive: true });

  const exportableArms = armResults.filter((item) => (
    item.status !== "awaiting_author_selection"
    && typeof item.finalContent === "string"
    && item.finalContent.trim().length > 0
  ));
  if (exportableArms.length === 0) {
    throw new BlindExportVerificationError("没有可导出的非空终稿正文，已拒绝生成匿名盲读包。");
  }

  const shuffled = shuffleWithRandom(exportableArms, randomIntFn);
  const candidateEntries = shuffled.map((armResult, index) => {
    const label = BLIND_LABELS[index] || `版本${index + 1}`;
    const filename = `candidate-${index + 1}.md`;
    return {
      label,
      filename,
      arm: armResult.arm,
      finalContent: armResult.finalContent,
      draftContent: armResult.draftContent,
    };
  });

  // 1. Write neutral allowed preceding context ONLY (no future chapters, no arm/model/cost metadata).
  const allowedSources = (fixture.sourceChapters || []).filter((s) => s.visibility !== "forbidden_future");
  const contextLines = [
    `# 阅读背景：${fixture.title}`,
    "",
    `- 题材：${fixture.genre}`,
    `- 当前章节：第 ${fixture.targetChapter.order} 章 ${fixture.targetChapter.title}`,
    `- 本章写作目标：${fixture.targetChapter.objective}`,
    "",
    "## 允许阅读的前文",
    "",
    ...(allowedSources.length > 0
      ? allowedSources.flatMap((s) => [`### ${s.title}`, "", s.excerpt, ""])
      : ["（无额外前文摘录）", ""]),
  ];
  fs.writeFileSync(path.join(judgeDir, "context.md"), `${contextLines.join("\n").trimEnd()}\n`, "utf8");

  // 2. Write each full candidate prose file with zero metadata leakage.
  for (const entry of candidateEntries) {
    const normalizedProse = String(entry.finalContent).replace(/\r\n/g, "\n");
    const content = `# ${entry.label}\n\n${normalizedProse}\n`;
    fs.writeFileSync(path.join(judgeDir, entry.filename), content, "utf8");
  }

  // 3. Write blind judge instructions & 3-question scoring sheet.
  const readmeLines = [
    `# 匿名盲读材料：${fixture.title}`,
    "",
    "请先阅读 `context.md`（仅包含允许的前文与本章目标），再通读全部候选全文，最后填写 `scorecard.json`。",
    "在完成选择并保存评分前，请不要打开任何外部审计文件。",
    "",
    "## 候选稿件",
    "",
    ...candidateEntries.map((entry) => `- ${entry.label}：\`${entry.filename}\``),
    "",
    "## 核心三问（必填）",
    "",
    "1. 你更想继续读哪一篇？（可选某篇或平局）",
    "2. 哪一句最自然，或哪一句最出戏？请复制原句。",
    "3. 哪一处还需要你自己动手修改？",
    "",
    ...(Array.isArray(fixture.blindReviewQuestions) && fixture.blindReviewQuestions.length > 0
      ? [
          "## 本样本补充观察",
          "",
          ...fixture.blindReviewQuestions.map((q, idx) => `${idx + 1}. ${q}`),
          "",
        ]
      : []),
  ];
  fs.writeFileSync(path.join(judgeDir, "README.md"), `${readmeLines.join("\n").trimEnd()}\n`, "utf8");

  const scorecard = {
    caseTitle: fixture.title,
    candidates: candidateEntries.map((entry) => ({
      label: entry.label,
      file: entry.filename,
    })),
    preferredCandidate: "",
    allowTie: true,
    mostNaturalQuote: "",
    mostJarringQuote: "",
    needsAuthorEditAt: "",
    notes: "",
    judgeRole: "author_or_independent_reader",
    completedBeforeUnsealing: null,
  };
  fs.writeFileSync(path.join(judgeDir, "scorecard.json"), `${JSON.stringify(scorecard, null, 2)}\n`, "utf8");

  // 4. Re-read & verify judge directory for zero leakage and zero prose truncation.
  const verification = verifyBlindJudgePacket({
    judgeDir,
    expectedCandidates: candidateEntries,
    fixture,
    metadata: {
      provider: manifest?.execution?.provider,
      model: manifest?.execution?.model,
    },
  });

  // 5. Write strictly separated private audit packet.
  const answerKey = {
    schemaVersion: 1,
    sealedNotice: "仅在完成 judge/scorecard.json 匿名评分后再打开本文件。",
    caseId: fixture.caseId,
    evalCode: fixture.evalCode,
    endingVariant: manifest?.endingVariant?.id || null,
    commit: manifest?.git?.commit || "unknown",
    provider: manifest?.execution?.provider || null,
    model: manifest?.execution?.model || null,
    mapping: candidateEntries.map((entry) => {
      const sourceArm = armResults.find((item) => item.arm === entry.arm);
      return {
        blindLabel: entry.label,
        blindFile: entry.filename,
        arm: entry.arm,
        finalChars: entry.finalContent.length,
        finalSha256: sha256(String(entry.finalContent || "").replace(/\r\n/g, "\n")),
        draftEqualsFinal: entry.draftContent === entry.finalContent,
        ...(sourceArm?.upstreamArm ? { upstreamArm: sourceArm.upstreamArm, upstreamFinalSha256: sourceArm.upstreamFinalSha256 } : {}),
        ...(sourceArm?.validity ? { valid: sourceArm.validity.valid, invalidReasons: sourceArm.validity.invalidReasons } : {}),
      };
    }),
  };

  fs.writeFileSync(
    path.join(privateDir, "answer-key.json"),
    `${redactSecrets(JSON.stringify(answerKey, null, 2))}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(privateDir, "manifest.json"),
    `${redactSecrets(JSON.stringify(manifest, null, 2))}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(privateDir, "summary.json"),
    `${redactSecrets(JSON.stringify({
      verification,
      budgetSummary,
      arms: armResults.map((arm) => ({
        arm: arm.arm,
        literaryConstraintProfile: arm.literaryConstraintProfile || null,
        status: arm.status,
        outcomeStatus: arm.outcomeStatus,
        outcomeReason: arm.outcomeReason,
        executedStages: arm.executedStages,
        skippedStages: arm.skippedStages,
        omittedSteps: arm.omittedSteps || [],
        draftChars: (arm.draftContent || "").length,
        finalChars: (arm.finalContent || "").length,
        draftEqualsFinal: arm.draftContent === arm.finalContent,
        acceptanceStatus: arm.acceptance?.status || null,
        repairTriggered: Boolean(arm.repairTriggered),
        validity: arm.validity || null,
        proseLookupTrace: arm.proseLookupTrace || null,
        readerEvaluation: arm.readerEvaluation || null,
        costAttribution: arm.costAttribution || null,
        error: arm.error || null,
      })),
    }, null, 2))}\n`,
    "utf8",
  );

  for (const armResult of armResults) {
    const armDir = path.join(armsDir, armResult.arm);
    fs.mkdirSync(armDir, { recursive: true });
    const { prompts, ...tracePayload } = armResult;
    fs.writeFileSync(
      path.join(armDir, "trace.json"),
      `${redactSecrets(JSON.stringify(tracePayload, null, 2))}\n`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(armDir, "prompts.json"),
      `${redactSecrets(JSON.stringify(prompts || [], null, 2))}\n`,
      "utf8",
    );
  }

  return {
    judgeDir,
    privateDir,
    verification,
    answerKey,
  };
}

module.exports = {
  BLIND_LABELS,
  BlindExportVerificationError,
  sha256,
  extractCandidateProse,
  verifyBlindJudgePacket,
  exportBlindAndAuditPackets,
};
