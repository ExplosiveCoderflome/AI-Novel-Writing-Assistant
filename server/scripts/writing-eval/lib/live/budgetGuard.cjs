"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { redactSecrets, validatePricingAndBudget } = require("./manifest.cjs");

class BudgetGuardError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "BudgetGuardError";
    this.code = code;
    this.details = details;
  }
}

function serializePromptInput(input) {
  if (typeof input === "string") {
    return [{ role: "raw", content: redactSecrets(input) }];
  }
  if (Array.isArray(input)) {
    return input.map((msg, index) => {
      const role = typeof msg?._getType === "function"
        ? msg._getType()
        : (msg?.role || msg?.type || `msg_${index}`);
      const rawContent = typeof msg?.content === "string"
        ? msg.content
        : JSON.stringify(msg?.content ?? "");
      return { role, content: redactSecrets(rawContent) };
    });
  }
  if (input && typeof input === "object") {
    return [{ role: "object", content: redactSecrets(JSON.stringify(input)) }];
  }
  return [];
}

/**
 * Strictly conservative input token estimate (no cache discount).
 * CJK characters can tokenize up to ~1.1 tokens/char depending on model tokenizer,
 * so multiplying character length by 1.15 + message framing overhead avoids under-estimation.
 */
function estimateConservativeInputTokens(input) {
  const messages = serializePromptInput(input);
  let totalChars = 0;
  for (const m of messages) {
    totalChars += (m.content || "").length;
  }
  return Math.max(16, Math.ceil(totalChars * 1.15) + messages.length * 12);
}

function computeCost(inputTokens, outputTokens, config) {
  const inputCost = (Math.max(0, inputTokens) / 1_000_000) * config.inputPricePer1M;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * config.outputPricePer1M;
  const other = config.otherCostPerRequest || 0;
  return Number((inputCost + outputCost + other).toFixed(8));
}

function createLiveBudgetController({
  config,
  ledgerPath,
  commit,
  runId,
  getCurrentArm,
  getRequestDescription,
  requireAuthorization = true,
}) {
  const validationErrors = validatePricingAndBudget(config, { requireAuthorization });
  if (validationErrors.length > 0) {
    const code = validationErrors.some((e) => e.includes("单价"))
      ? "missing_price"
      : validationErrors.some((e) => e.includes("授权") || e.includes("--confirm-live"))
        ? "unauthorized"
        : "invalid_budget";
    throw new BudgetGuardError(code, validationErrors.join(" "), { validationErrors });
  }

  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });

  const state = {
    runId,
    commit,
    requestsStarted: 0,
    requestsSettled: 0,
    requestsFailedOrUnknown: 0,
    reservedTokensTotal: 0,
    reservedCostTotal: 0,
    estimatedTokensTotal: 0,
    estimatedCostTotal: 0,
    actualPromptTokensTotal: 0,
    actualCompletionTokensTotal: 0,
    actualTokensTotal: 0,
    actualCostTotal: 0,
    unsettledRequest: null,
    stoppedReason: null,
    ledgerEntries: [],
    promptsByArm: {},
    byArm: {},
  };

  function ensureArmBucket(arm) {
    if (!state.byArm[arm]) {
      state.byArm[arm] = {
        requestsStarted: 0,
        requestsSettled: 0,
        requestsFailedOrUnknown: 0,
        estimatedTokens: 0,
        estimatedCost: 0,
        actualPromptTokens: 0,
        actualCompletionTokens: 0,
        actualTokens: 0,
        actualCost: 0,
        hasUnknownUsage: false,
        attribution: {
          providers: [],
          models: [],
          requestProtocols: [],
          reasoningStates: [],
          budgetSources: [],
          effectiveMaxTokens: [],
          retryCount: 0,
          fallbackCount: 0,
        },
      };
    }
    if (!state.promptsByArm[arm]) {
      state.promptsByArm[arm] = [];
    }
    return state.byArm[arm];
  }

  function appendLedger(entry) {
    const safeEntry = JSON.parse(redactSecrets(JSON.stringify(entry)));
    state.ledgerEntries.push(safeEntry);
    fs.appendFileSync(ledgerPath, `${JSON.stringify(safeEntry)}\n`, "utf8");
  }

  let activeRequest = null;

  function beforePhysicalRequest(explicitDescription) {
    const arm = typeof getCurrentArm === "function" ? getCurrentArm() : "unknown";
    const description = explicitDescription !== undefined
      ? explicitDescription
      : (typeof getRequestDescription === "function" ? getRequestDescription() : undefined);

    if (state.unsettledRequest) {
      const err = new BudgetGuardError(
        "unsettled_previous_request",
        `上一条请求 ${state.unsettledRequest.requestId} 未正常结算（原因：${state.unsettledRequest.reason}），已停止继续发包，请人工核对账单。`,
        { unsettledRequest: state.unsettledRequest },
      );
      state.stoppedReason = err.code;
      appendLedger({
        timestamp: new Date().toISOString(),
        phase: "blocked",
        runId,
        arm,
        commit,
        code: err.code,
        reason: err.message,
      });
      throw err;
    }

    const configuration = description?.configuration;
    const reqProvider = String(configuration?.provider || "").trim().toLowerCase();
    const reqModel = String(configuration?.model || "").trim();
    const stage = configuration?.promptMeta?.stage
      || configuration?.taskType
      || "unknown_stage";
    const promptId = configuration?.promptMeta?.promptId || null;
    const promptVersion = configuration?.promptMeta?.promptVersion || null;

    if (!reqProvider || !reqModel || reqProvider !== config.provider || reqModel !== config.model) {
      const err = new BudgetGuardError(
        "model_mismatch",
        `禁止非授权模型调用：期望 ${config.provider}/${config.model}，实际请求 ${reqProvider || "<empty>"}/${reqModel || "<empty>"}。`,
        { expected: { provider: config.provider, model: config.model }, actual: { provider: reqProvider, model: reqModel } },
      );
      state.stoppedReason = err.code;
      appendLedger({
        timestamp: new Date().toISOString(),
        phase: "blocked",
        runId,
        arm,
        commit,
        stage,
        promptId,
        provider: reqProvider || null,
        model: reqModel || null,
        code: err.code,
        reason: err.message,
      });
      throw err;
    }

    const estInputTokens = estimateConservativeInputTokens(description?.input);
    const configuredMaxOut = typeof configuration?.maxTokens === "number" && Number.isFinite(configuration.maxTokens) && configuration.maxTokens > 0
      ? Math.floor(configuration.maxTokens)
      : config.maxOutputTokensPerCall;
    // Never underestimate worst-case output when the caller's configured maxTokens exceeds config.maxOutputTokensPerCall.
    const estMaxOutputTokens = Math.max(configuredMaxOut, config.maxOutputTokensPerCall);
    const estTotalTokens = estInputTokens + estMaxOutputTokens;
    const estCost = computeCost(estInputTokens, estMaxOutputTokens, config);

    if (state.requestsStarted + 1 > config.maxRequests) {
      const err = new BudgetGuardError(
        "max_requests_exceeded",
        `请求数将超出共享上限：已发起 ${state.requestsStarted}，上限 ${config.maxRequests}。`,
        { used: state.requestsStarted, limit: config.maxRequests },
      );
      state.stoppedReason = err.code;
      appendLedger({
        timestamp: new Date().toISOString(),
        phase: "blocked",
        runId,
        arm,
        commit,
        stage,
        promptId,
        provider: reqProvider,
        model: reqModel,
        code: err.code,
        reason: err.message,
      });
      throw err;
    }

    if (state.reservedTokensTotal + estTotalTokens > config.maxTokens) {
      const err = new BudgetGuardError(
        "max_tokens_exceeded",
        `保守预估 Token 将超出共享上限：已占用 ${state.reservedTokensTotal} + 本次最坏 ${estTotalTokens} > 上限 ${config.maxTokens}。`,
        { used: state.reservedTokensTotal, nextWorstCase: estTotalTokens, limit: config.maxTokens },
      );
      state.stoppedReason = err.code;
      appendLedger({
        timestamp: new Date().toISOString(),
        phase: "blocked",
        runId,
        arm,
        commit,
        stage,
        promptId,
        provider: reqProvider,
        model: reqModel,
        estimatedInputTokens: estInputTokens,
        estimatedMaxOutputTokens: estMaxOutputTokens,
        code: err.code,
        reason: err.message,
      });
      throw err;
    }

    if (state.reservedCostTotal + estCost > config.maxCost + 1e-12) {
      const err = new BudgetGuardError(
        "max_cost_exceeded",
        `保守预估费用将超出共享上限：已占用 ${state.reservedCostTotal.toFixed(6)} + 本次最坏 ${estCost.toFixed(6)} > 上限 ${config.maxCost} ${config.currency}。`,
        { used: state.reservedCostTotal, nextWorstCase: estCost, limit: config.maxCost, currency: config.currency },
      );
      state.stoppedReason = err.code;
      appendLedger({
        timestamp: new Date().toISOString(),
        phase: "blocked",
        runId,
        arm,
        commit,
        stage,
        promptId,
        provider: reqProvider,
        model: reqModel,
        estimatedCost: estCost,
        currency: config.currency,
        code: err.code,
        reason: err.message,
      });
      throw err;
    }

    state.requestsStarted += 1;
    const requestId = `${runId}-req-${String(state.requestsStarted).padStart(3, "0")}`;
    state.reservedTokensTotal += estTotalTokens;
    state.reservedCostTotal = Number((state.reservedCostTotal + estCost).toFixed(8));
    state.estimatedTokensTotal += estTotalTokens;
    state.estimatedCostTotal = Number((state.estimatedCostTotal + estCost).toFixed(8));

    const bucket = ensureArmBucket(arm);
    bucket.requestsStarted += 1;
    bucket.estimatedTokens += estTotalTokens;
    bucket.estimatedCost = Number((bucket.estimatedCost + estCost).toFixed(8));

    const requestProtocol = configuration?.requestProtocol ?? null;
    const reasoningEnabled = typeof configuration?.reasoningEnabled === "boolean"
      ? configuration.reasoningEnabled
      : null;
    const reasoningEffort = configuration?.reasoningEffort ?? null;
    const effectiveMaxTokens = configuration?.maxTokens ?? null;
    const budgetSource = configuration?.budgetTrace?.source ?? null;
    const fallbackUsed = Boolean(configuration?.fallbackUsed);
    const routeDegraded = Boolean(configuration?.routeDegraded);
    const routeDegradedReason = configuration?.routeDegradedReason ?? null;

    const pushUnique = (list, val) => {
      if (val !== null && val !== undefined && !list.includes(val)) list.push(val);
    };
    pushUnique(bucket.attribution.providers, reqProvider);
    pushUnique(bucket.attribution.models, reqModel);
    pushUnique(bucket.attribution.requestProtocols, requestProtocol);
    if (reasoningEnabled !== null) {
      pushUnique(bucket.attribution.reasoningStates, reasoningEnabled ? (reasoningEffort ? `on:${reasoningEffort}` : "on") : "off");
    }
    pushUnique(bucket.attribution.budgetSources, budgetSource);
    pushUnique(bucket.attribution.effectiveMaxTokens, effectiveMaxTokens === null ? "provider_default" : effectiveMaxTokens);
    if (fallbackUsed) {
      bucket.attribution.fallbackCount += 1;
    }

    const serializedMessages = serializePromptInput(description?.input);
    state.promptsByArm[arm].push({
      requestId,
      stage,
      promptId,
      promptVersion,
      provider: reqProvider,
      model: reqModel,
      requestProtocol,
      reasoningEnabled,
      reasoningEffort,
      maxTokens: effectiveMaxTokens,
      budgetSource,
      fallbackUsed,
      routeDegraded,
      routeDegradedReason,
      temperature: configuration?.temperature ?? null,
      estimatedInputTokens: estInputTokens,
      estimatedMaxOutputTokens: estMaxOutputTokens,
      messages: serializedMessages,
    });

    activeRequest = {
      requestId,
      arm,
      stage,
      promptId,
      promptVersion,
      provider: reqProvider,
      model: reqModel,
      requestProtocol,
      reasoningEnabled,
      reasoningEffort,
      effectiveMaxTokens,
      budgetSource,
      fallbackUsed,
      routeDegraded,
      routeDegradedReason,
      estInputTokens,
      estMaxOutputTokens,
      estTotalTokens,
      estCost,
      startedAt: new Date().toISOString(),
      settled: false,
    };

    appendLedger({
      timestamp: activeRequest.startedAt,
      phase: "before_request",
      runId,
      arm,
      commit,
      requestId,
      stage,
      promptId,
      promptVersion,
      provider: reqProvider,
      model: reqModel,
      requestProtocol,
      reasoningEnabled,
      reasoningEffort,
      effectiveMaxTokens,
      budgetSource,
      fallbackUsed,
      routeDegraded,
      routeDegradedReason,
      estimatedInputTokens: estInputTokens,
      estimatedMaxOutputTokens: estMaxOutputTokens,
      estimatedTotalTokens: estTotalTokens,
      estimatedWorstCaseCost: estCost,
      currency: config.currency,
      usageStatus: "pending",
    });
  }

  function observeUsage(record) {
    const req = activeRequest;
    const arm = req?.arm || (typeof getCurrentArm === "function" ? getCurrentArm() : "unknown");
    const bucket = ensureArmBucket(arm);
    const usage = record?.usage;
    const hasValidActual = Boolean(
      record?.status === "completed"
      && usage
      && typeof usage.totalTokens === "number"
      && Number.isFinite(usage.totalTokens)
      && usage.totalTokens > 0,
    );

    if (hasValidActual) {
      const promptTokens = Number.isFinite(usage.promptTokens) ? usage.promptTokens : 0;
      const completionTokens = Number.isFinite(usage.completionTokens) ? usage.completionTokens : Math.max(0, usage.totalTokens - promptTokens);
      const totalTokens = usage.totalTokens;
      const actualCost = computeCost(promptTokens, completionTokens, config);

      state.requestsSettled += 1;
      state.actualPromptTokensTotal += promptTokens;
      state.actualCompletionTokensTotal += completionTokens;
      state.actualTokensTotal += totalTokens;
      state.actualCostTotal = Number((state.actualCostTotal + actualCost).toFixed(8));

      bucket.requestsSettled += 1;
      bucket.actualPromptTokens += promptTokens;
      bucket.actualCompletionTokens += completionTokens;
      bucket.actualTokens += totalTokens;
      bucket.actualCost = Number((bucket.actualCost + actualCost).toFixed(8));

      if (typeof record?.attemptNumber === "number" && record.attemptNumber > 1) {
        bucket.attribution.retryCount += 1;
      }

      // Reconcile reserved budget from conservative estimate to actual settled usage.
      if (req && !req.settled) {
        state.reservedTokensTotal = Math.max(0, state.reservedTokensTotal - req.estTotalTokens + totalTokens);
        state.reservedCostTotal = Number(Math.max(0, state.reservedCostTotal - req.estCost + actualCost).toFixed(8));
        req.settled = true;
        activeRequest = null;
      }

      appendLedger({
        timestamp: new Date().toISOString(),
        phase: "after_request",
        runId,
        arm,
        commit,
        requestId: req?.requestId || record?.invocationId || "unmatched",
        invocationId: record?.invocationId || null,
        stage: req?.stage || record?.stage || "unknown_stage",
        promptId: req?.promptId || record?.promptId || null,
        provider: record?.provider || req?.provider || config.provider,
        model: record?.model || req?.model || config.model,
        requestProtocol: record?.requestProtocol || req?.requestProtocol || null,
        reasoningEnabled: req?.reasoningEnabled ?? null,
        reasoningEffort: req?.reasoningEffort ?? null,
        effectiveMaxTokens: req?.effectiveMaxTokens ?? null,
        budgetSource: record?.budgetTrace?.source || req?.budgetSource || null,
        attemptNumber: record?.attemptNumber ?? 1,
        fallbackUsed: req?.fallbackUsed ?? false,
        status: record?.status || "completed",
        finishReason: record?.finishReason || null,
        durationMs: record?.durationMs ?? null,
        actualPromptTokens: promptTokens,
        actualCompletionTokens: completionTokens,
        actualTotalTokens: totalTokens,
        actualCost,
        currency: config.currency,
        usageStatus: "actual",
      });
      return;
    }

    // Stream interrupted / failed / missing provider usage: NEVER zero cost!
    state.requestsFailedOrUnknown += 1;
    bucket.requestsFailedOrUnknown += 1;
    bucket.hasUnknownUsage = true;
    const reason = record?.status && record.status !== "completed"
      ? `status=${record.status}`
      : "missing_or_zero_provider_usage";
    state.unsettledRequest = {
      requestId: req?.requestId || record?.invocationId || "unmatched",
      arm,
      stage: req?.stage || record?.stage || "unknown_stage",
      reason,
      reservedTokensRetained: req?.estTotalTokens ?? null,
      reservedCostRetained: req?.estCost ?? null,
    };
    state.stoppedReason = "unsettled_unknown_usage";
    if (req) {
      req.settled = true;
      activeRequest = null;
    }

    appendLedger({
      timestamp: new Date().toISOString(),
      phase: "after_request",
      runId,
      arm,
      commit,
      requestId: state.unsettledRequest.requestId,
      invocationId: record?.invocationId || null,
      stage: state.unsettledRequest.stage,
      provider: record?.provider || req?.provider || config.provider,
      model: record?.model || req?.model || config.model,
      status: record?.status || "unknown",
      finishReason: record?.finishReason || null,
      actualPromptTokens: null,
      actualCompletionTokens: null,
      actualTotalTokens: null,
      actualCost: null,
      reservedTokensRetained: state.unsettledRequest.reservedTokensRetained,
      reservedCostRetained: state.unsettledRequest.reservedCostRetained,
      currency: config.currency,
      usageStatus: "unknown",
      reason,
    });
  }

  function markInFlightFailure(error) {
    if (!activeRequest || activeRequest.settled) {
      return;
    }
    const req = activeRequest;
    const bucket = ensureArmBucket(req.arm);
    state.requestsFailedOrUnknown += 1;
    bucket.requestsFailedOrUnknown += 1;
    bucket.hasUnknownUsage = true;
    const reason = redactSecrets(error instanceof Error ? error.message : String(error || "unknown_error"));
    state.unsettledRequest = {
      requestId: req.requestId,
      arm: req.arm,
      stage: req.stage,
      reason,
      reservedTokensRetained: req.estTotalTokens,
      reservedCostRetained: req.estCost,
    };
    state.stoppedReason = "in_flight_request_failed";
    req.settled = true;
    activeRequest = null;

    appendLedger({
      timestamp: new Date().toISOString(),
      phase: "failed",
      runId,
      arm: req.arm,
      commit,
      requestId: req.requestId,
      stage: req.stage,
      provider: req.provider,
      model: req.model,
      actualPromptTokens: null,
      actualCompletionTokens: null,
      actualTotalTokens: null,
      actualCost: null,
      reservedTokensRetained: req.estTotalTokens,
      reservedCostRetained: req.estCost,
      currency: config.currency,
      usageStatus: "unknown",
      reason,
    });
  }

  function getSummary() {
    return {
      runId,
      commit,
      currency: config.currency,
      limits: {
        maxRequests: config.maxRequests,
        maxTokens: config.maxTokens,
        maxCost: config.maxCost,
      },
      requestsStarted: state.requestsStarted,
      requestsSettled: state.requestsSettled,
      requestsFailedOrUnknown: state.requestsFailedOrUnknown,
      estimatedTotals: {
        tokens: state.estimatedTokensTotal,
        cost: state.estimatedCostTotal,
        note: "保守预估（无缓存折扣 + 最大输出上界），仅用于发包前保护，不替代真实账单。",
      },
      actualTotals: {
        promptTokens: state.actualPromptTokensTotal,
        completionTokens: state.actualCompletionTokensTotal,
        tokens: state.actualTokensTotal,
        cost: state.actualCostTotal,
        hasUnknownOrUnsettled: Boolean(state.unsettledRequest || state.requestsFailedOrUnknown > 0),
      },
      reservedTotals: {
        tokens: state.reservedTokensTotal,
        cost: state.reservedCostTotal,
      },
      unsettledRequest: state.unsettledRequest,
      stoppedReason: state.stoppedReason,
      byArm: state.byArm,
    };
  }

  function getPromptsForArm(arm) {
    return (state.promptsByArm[arm] || []).slice();
  }

  return {
    beforePhysicalRequest,
    observeUsage,
    markInFlightFailure,
    getSummary,
    getPromptsForArm,
    getLedgerEntries: () => state.ledgerEntries.slice(),
  };
}

module.exports = {
  BudgetGuardError,
  serializePromptInput,
  estimateConservativeInputTokens,
  computeCost,
  createLiveBudgetController,
};
