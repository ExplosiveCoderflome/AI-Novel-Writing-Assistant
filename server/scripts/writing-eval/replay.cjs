#!/usr/bin/env node
"use strict";

const { createHash } = require("node:crypto");
const { sanitizeWriterContextBlocks } = require("../../dist/prompting/prompts/novel/chapterLayeredContext.js");
const {
  evaluateChapterAcceptance,
  decideAfterOriginalAcceptance,
} = require("../../dist/services/novel/runtime/decision/chapterDecisionEngine.js");

function hashText(text) {
  return createHash("sha256").update(String(text ?? "")).digest("hex").slice(0, 24);
}

/**
 * Level 1 Replay: Context Reconstruction (0 model cost, 0 official writes).
 * Compares recorded invocation receipt materials against currently re-assembled
 * blocks from pinned sources, distinguishing identical, changed, stale, missing,
 * and added materials. Never fabricates missing raw prose when only fingerprints exist.
 */
function reconstructContextReplay({
  recordedReceipt,
  currentBlocks = [],
  hasRawSnapshot = false,
  staleBlockIds = [],
}) {
  const sanitized = sanitizeWriterContextBlocks(currentBlocks);
  const staleSet = new Set(staleBlockIds);
  const recordedIncluded = new Map((recordedReceipt?.includedMaterials ?? []).map((m) => [m.id, m]));
  const currentById = new Map(sanitized.allowedBlocks.map((b) => [b.id, b]));

  const blocks = [];
  for (const [id, rec] of recordedIncluded.entries()) {
    const cur = currentById.get(id);
    if (!cur) {
      blocks.push({
        id,
        status: "missing",
        recordedChars: rec.chars,
        currentChars: null,
        note: hasRawSnapshot ? "来源块在当前装配中已缺失" : "仅有历史指纹/元数据，无法还原丢失原文",
      });
      continue;
    }
    if (staleSet.has(id)) {
      blocks.push({
        id,
        status: "stale",
        recordedChars: rec.chars,
        currentChars: cur.content.length,
        currentHash: hashText(cur.content),
        note: "上游章节或设定版本已变化，原记忆已过期",
      });
      continue;
    }
    const isSameChars = rec.chars === cur.content.length;
    blocks.push({
      id,
      status: isSameChars ? "identical" : "changed",
      recordedChars: rec.chars,
      currentChars: cur.content.length,
      currentHash: hashText(cur.content),
      note: isSameChars ? "长度与来源一致" : `长度变化 ${rec.chars} -> ${cur.content.length}`,
    });
  }

  for (const [id, cur] of currentById.entries()) {
    if (!recordedIncluded.has(id)) {
      blocks.push({
        id,
        status: "added",
        recordedChars: null,
        currentChars: cur.content.length,
        currentHash: hashText(cur.content),
        note: "当前装配新增块（原调用未包含）",
      });
    }
  }

  return {
    level: "context_reconstruction",
    modelCalls: 0,
    officialWrites: 0,
    canReconstructRawText: Boolean(hasRawSnapshot),
    removedByGuard: sanitized.removedBlockIds,
    summary: {
      identical: blocks.filter((b) => b.status === "identical").length,
      changed: blocks.filter((b) => b.status === "changed").length,
      stale: blocks.filter((b) => b.status === "stale").length,
      missing: blocks.filter((b) => b.status === "missing").length,
      added: blocks.filter((b) => b.status === "added").length,
    },
    blocks,
  };
}

/**
 * Level 2 Replay: Decision Replay (0 model cost, 0 official tasks, 0 DB writes).
 * Re-runs the official pure chapterDecisionEngine on saved structured assessment
 * outputs and compares baseline vs candidate decision policies.
 */
function replayChapterDecision({
  content,
  runtimePackage,
  baselinePolicy,
  candidatePolicy = null,
  attempt = 0,
  acceptanceAssessment = undefined,
}) {
  const baselineEval = evaluateChapterAcceptance({
    content,
    runtimePackage,
    qualityThreshold: baselinePolicy.qualityThreshold,
  });
  const baselineDecision = decideAfterOriginalAcceptance({
    evaluation: baselineEval,
    policy: baselinePolicy,
    attempt,
    acceptanceAssessment,
  });

  let candidateDecision = null;
  let decisionChanged = false;
  let explanation = `规则未变更：${baselineDecision.kind} (${baselineDecision.reasonCode})`;

  if (candidatePolicy) {
    const candidateEval = evaluateChapterAcceptance({
      content,
      runtimePackage,
      qualityThreshold: candidatePolicy.qualityThreshold,
    });
    candidateDecision = decideAfterOriginalAcceptance({
      evaluation: candidateEval,
      policy: candidatePolicy,
      attempt,
      acceptanceAssessment,
    });
    decisionChanged = baselineDecision.kind !== candidateDecision.kind
      || baselineDecision.reasonCode !== candidateDecision.reasonCode
      || Boolean(baselineDecision.markNeedsRepair) !== Boolean(candidateDecision.markNeedsRepair);
    explanation = decisionChanged
      ? `策略变更导致决策变化：${baselineDecision.kind}(${baselineDecision.reasonCode}) -> ${candidateDecision.kind}(${candidateDecision.reasonCode})`
      : `策略变更未改变最终决策：仍为 ${baselineDecision.kind}(${baselineDecision.reasonCode})`;
  }

  return {
    level: "decision_replay",
    modelCalls: 0,
    officialTasksCreated: 0,
    officialWrites: 0,
    baselineDecision,
    candidateDecision,
    decisionChanged,
    explanation,
  };
}

/**
 * Level 3 Replay Guard: Live Model Rerun Preflight & Budget Cap.
 * Refuses execution unless all 4 safety conditions hold; never overwrites official prose.
 */
function guardAndPreviewLiveRerun({
  sampleOrigin,
  hasCompletePayload = false,
  explicitAuthorization = false,
  maxCostUsd = 0,
  plannedRequests = 1,
  estimatedCostPerRequestUsd = 0.02,
  targetModel = "unknown",
}) {
  const refusalReasons = [];
  if (sampleOrigin !== "original" && sampleOrigin !== "authorized") {
    refusalReasons.push("仅允许使用原创或明确授权样本进行真实模型重跑。");
  }
  if (!hasCompletePayload) {
    refusalReasons.push("缺少完整请求载荷，拒绝发起真实模型重跑。");
  }
  if (!explicitAuthorization) {
    refusalReasons.push("未取得本次真实模型重跑的明确授权。");
  }
  if (typeof maxCostUsd !== "number" || !Number.isFinite(maxCostUsd) || maxCostUsd <= 0) {
    refusalReasons.push("未设置有效的正数费用上限（maxCostUsd）。");
  }

  const estimatedTotalCostUsd = Number((plannedRequests * estimatedCostPerRequestUsd).toFixed(4));
  const allowed = refusalReasons.length === 0;
  const maxExecutableRequests = allowed && estimatedCostPerRequestUsd > 0
    ? Math.min(plannedRequests, Math.floor(maxCostUsd / estimatedCostPerRequestUsd))
    : 0;
  const capWillStopEarly = allowed && maxExecutableRequests < plannedRequests;

  return {
    level: "live_model_rerun",
    allowed,
    writesOfficialManuscript: false,
    refusalReasons,
    preview: {
      targetModel,
      plannedRequests,
      maxExecutableRequests,
      estimatedTotalCostUsd,
      maxCostUsd,
      capWillStopEarly,
    },
  };
}

module.exports = {
  reconstructContextReplay,
  replayChapterDecision,
  guardAndPreviewLiveRerun,
};
