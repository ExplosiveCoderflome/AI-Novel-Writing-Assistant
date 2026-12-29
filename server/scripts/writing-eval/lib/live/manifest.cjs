"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const SERVER_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const FIXTURES_DIR = path.join(SERVER_ROOT, "tests", "evaluations", "fixtures");
const { getDefaultEndingVariantForCase } = require("./fixtureProfiles.cjs");

const VALID_ARMS = new Set(["A", "B", "B0", "B1", "B2", "B3", "C", "D", "E"]);

const ENDING_VARIANTS = {
  default: {
    id: "default",
    label: "未设置自定义结尾偏好（保留官方默认值）",
    endingHookPreference: null,
    hookTargetOverride: null,
    extraMustHit: [],
  },
  allow_calm: {
    id: "allow_calm",
    label: "允许平静收尾与留白",
    endingHookPreference: "允许平静收尾与留白，自然收束或自然带出悬念均可，不得为了制造悬念生硬插入危机、突发事件或反转。",
    hookTargetOverride: "允许平静收尾，保留檐下余味或自然带出下一次见面的生活气息，不强造悬念危机。",
    extraMustHit: [],
  },
  require_calm: {
    id: "require_calm",
    label: "明确要求平静收尾",
    endingHookPreference: "本章明确要求平静收尾，以克制对话与日常余味结束，严禁在章末强塞新危机、突发事件或强行反转。",
    hookTargetOverride: "明确要求平静收尾：以自然克制的日常余味收束本章，严禁新增危机、追兵或强行反转。",
    extraMustHit: ["章末以克制平静的日常余味收束，不引入新危机或反转"],
  },
  required_reveal: {
    id: "required_reveal",
    label: "允许平静收尾但本章明确指定章末揭露身份",
    endingHookPreference: "允许平静收尾与留白，自然收束或自然带出悬念均可，不得为了制造悬念生硬插入无关危机。",
    hookTargetOverride: "章末必须通过正文可观察细节揭露程砚就是画册原藏家外孙的真实身份。",
    extraMustHit: ["章末明确揭露程砚与旧书店画册原藏家的真实身份关系（须有正文可观察证据）"],
  },
};

function redactSecrets(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]{6,}/gi, "$1[REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_\-]{8,})\b/g, "[REDACTED_KEY]")
    .replace(/\b(api[_-]?key\s*[:=]\s*)[^\s"',;]+/gi, "$1[REDACTED]")
    .replace(/\b(x-api-key\s*[:=]\s*)[^\s"',;]+/gi, "$1[REDACTED]")
    .replace(/(postgres(?:ql)?:\/\/)[^\s"',]+/gi, "$1[REDACTED_DB_URL]");
}

function getGitSnapshot() {
  let commit = "unknown";
  let dirty = false;
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: SERVER_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: SERVER_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    dirty = status.length > 0;
  } catch {
    // Non-git environment fallback.
  }
  return { commit, dirty };
}

function loadFixtureBySelector(caseSelector) {
  const selector = String(caseSelector || "E14").trim();
  const files = fs.readdirSync(FIXTURES_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort((a, b) => a.localeCompare(b));
  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, file), "utf8"));
    if (data.evalCode === selector || data.caseId === selector) {
      return { file, data };
    }
  }
  throw new Error(`Unknown writing-eval fixture: ${selector}`);
}

function parseNumberOrNull(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : NaN;
}

function parseLiveCliArgs(argv) {
  const tokens = Array.isArray(argv) ? argv.slice() : [];
  let command = "plan";
  let startIndex = 0;
  if (tokens[0] && ["plan", "run", "export", "help", "--help", "-h"].includes(tokens[0])) {
    command = tokens[0] === "--help" || tokens[0] === "-h" ? "help" : tokens[0];
    startIndex = 1;
  }

  const parsed = {
    command,
    case: "E14",
    arms: ["B0", "B1"],
    endingVariant: null,
    provider: null,
    model: null,
    baseUrl: null,
    apiKeyEnv: null,
    temperature: 0.7,
    maxRequests: null,
    maxTokens: null,
    maxCost: null,
    currency: null,
    inputPricePer1M: null,
    outputPricePer1M: null,
    otherCostPerRequest: 0,
    maxOutputTokensPerCall: 4096,
    contextWindow: 128000,
    proseLookupBudget: 1800,
    eSelection: "pending",
    confirmLive: false,
    approvedBy: null,
    authorizationNote: null,
    outDir: null,
    runDir: null,
    keepTempDb: false,
    allowRepair: true,
    skipReconcile: true,
    targetWordCount: null,
  };

  for (let i = startIndex; i < tokens.length; i++) {
    const token = tokens[i];
    const next = () => tokens[++i];
    if (token === "--help" || token === "-h") parsed.command = "help";
    else if (token === "--dry-run") parsed.command = "plan";
    else if (token === "--case") parsed.case = next();
    else if (token === "--arms") {
      parsed.arms = String(next() || "")
        .split(",")
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean);
    } else if (token === "--ending-variant") parsed.endingVariant = String(next() || "").trim();
    else if (token === "--prose-budget") parsed.proseLookupBudget = parseNumberOrNull(next());
    else if (token === "--e-selection") parsed.eSelection = String(next() || "pending").trim();
    else if (token === "--provider") parsed.provider = String(next() || "").trim().toLowerCase();
    else if (token === "--model") parsed.model = String(next() || "").trim();
    else if (token === "--base-url") parsed.baseUrl = String(next() || "").trim();
    else if (token === "--api-key-env") parsed.apiKeyEnv = String(next() || "").trim();
    else if (token === "--temperature") parsed.temperature = parseNumberOrNull(next());
    else if (token === "--max-requests") parsed.maxRequests = parseNumberOrNull(next());
    else if (token === "--max-tokens") parsed.maxTokens = parseNumberOrNull(next());
    else if (token === "--max-cost") parsed.maxCost = parseNumberOrNull(next());
    else if (token === "--currency") parsed.currency = String(next() || "").trim().toUpperCase();
    else if (token === "--input-price-per-1m") parsed.inputPricePer1M = parseNumberOrNull(next());
    else if (token === "--output-price-per-1m") parsed.outputPricePer1M = parseNumberOrNull(next());
    else if (token === "--other-cost-per-request") parsed.otherCostPerRequest = parseNumberOrNull(next());
    else if (token === "--max-output-tokens-per-call") parsed.maxOutputTokensPerCall = parseNumberOrNull(next());
    else if (token === "--context-window") parsed.contextWindow = parseNumberOrNull(next());
    else if (token === "--target-word-count") parsed.targetWordCount = parseNumberOrNull(next());
    else if (token === "--confirm-live") parsed.confirmLive = true;
    else if (token === "--approved-by") parsed.approvedBy = String(next() || "").trim();
    else if (token === "--authorization-note") parsed.authorizationNote = String(next() || "").trim();
    else if (token === "--out-dir") parsed.outDir = next();
    else if (token === "--run-dir") parsed.runDir = next();
    else if (token === "--keep-temp-db") parsed.keepTempDb = true;
    else if (token === "--no-repair") parsed.allowRepair = false;
    else if (token === "--include-reconcile") parsed.skipReconcile = false;
    else throw new Error(`Unknown argument: ${token}`);
  }

  if (!parsed.endingVariant) {
    parsed.endingVariant = getDefaultEndingVariantForCase(String(parsed.case || "E14").toUpperCase());
  }

  return parsed;
}

function validateArms(arms) {
  if (!Array.isArray(arms) || arms.length === 0) {
    return ["至少需要指定一个评测组别（例如 --arms B0,B1 或 --arms A,B）。"];
  }
  const errors = [];
  const seen = new Set();
  for (const arm of arms) {
    if (!VALID_ARMS.has(arm)) {
      errors.push(`不支持的评测组别：${arm}（可选：A, B, B0, B1, B2, B3, C, D, E）`);
    }
    if (seen.has(arm)) {
      errors.push(`组别重复：${arm}`);
    }
    seen.add(arm);
  }
  if (seen.has("E") && !seen.has("B") && !seen.has("B1") && !seen.has("B2") && !seen.has("B3") && !seen.has("B0")) {
    errors.push("E 组必须与同轮上游 B / B1 / B2 / B3 / B0 配对运行，不能脱离上游终稿单独运行。");
  }
  return errors;
}

function validatePricingAndBudget(config, { requireAuthorization = false } = {}) {
  const errors = [...validateArms(config.arms)];

  if (!ENDING_VARIANTS[config.endingVariant]) {
    errors.push(`不支持的结尾变体：${config.endingVariant}（可选：${Object.keys(ENDING_VARIANTS).join(", ")}）`);
  }
  if (!config.provider) {
    errors.push("缺少模型提供商（--provider，例如 deepseek / openai / anthropic）。");
  }
  if (!config.model) {
    errors.push("缺少固定模型名称（--model，例如 deepseek-chat）。");
  }
  if (typeof config.temperature !== "number" || !Number.isFinite(config.temperature) || config.temperature < 0 || config.temperature > 2) {
    errors.push("temperature 必须在 0 到 2 之间。");
  }
  if (config.maxRequests === null || !Number.isInteger(config.maxRequests) || config.maxRequests <= 0) {
    errors.push("必须显式提供大于 0 的整数请求上限（--max-requests）。");
  }
  if (config.maxTokens === null || !Number.isInteger(config.maxTokens) || config.maxTokens <= 0) {
    errors.push("必须显式提供大于 0 的整数 Token 上限（--max-tokens）。");
  }
  if (config.maxCost === null || typeof config.maxCost !== "number" || !Number.isFinite(config.maxCost) || config.maxCost <= 0) {
    errors.push("必须显式提供大于 0 的总费用上限（--max-cost）。");
  }
  if (!config.currency || !/^[A-Z]{3,6}$/.test(config.currency)) {
    errors.push("必须显式指定单一币种代码（--currency，例如 CNY 或 USD）。");
  }
  if (config.inputPricePer1M === null || typeof config.inputPricePer1M !== "number" || !Number.isFinite(config.inputPricePer1M) || config.inputPricePer1M < 0) {
    errors.push("缺少可信输入单价（--input-price-per-1m，按每百万 Token 计，不得为空或负数）。");
  }
  if (config.outputPricePer1M === null || typeof config.outputPricePer1M !== "number" || !Number.isFinite(config.outputPricePer1M) || config.outputPricePer1M < 0) {
    errors.push("缺少可信输出单价（--output-price-per-1m，按每百万 Token 计，不得为空或负数）。");
  }
  if (typeof config.otherCostPerRequest !== "number" || !Number.isFinite(config.otherCostPerRequest) || config.otherCostPerRequest < 0) {
    errors.push("附加单次请求成本（--other-cost-per-request）必须为非负有限数值。");
  }
  if (config.maxOutputTokensPerCall === null || !Number.isInteger(config.maxOutputTokensPerCall) || config.maxOutputTokensPerCall <= 0) {
    errors.push("单次最大输出 Token（--max-output-tokens-per-call）必须为正整数。");
  }

  if (requireAuthorization) {
    if (!config.confirmLive) {
      errors.push("未确认真实调用（缺少 --confirm-live）。");
    }
    if (!config.approvedBy || !config.approvedBy.trim()) {
      errors.push("缺少明确授权确认人或说明（--approved-by <name>）；单独开关不能代替授权。");
    }
  }

  return errors;
}

function estimateWorstCaseBounds(config, fixture) {
  const perCallInputEstimate = 10_000;
  const maxOutputPerCall = Number.isInteger(config.maxOutputTokensPerCall) && config.maxOutputTokensPerCall > 0
    ? config.maxOutputTokensPerCall
    : 4096;
  const typicalRequestsPerArm = config.allowRepair ? 4 : 2;
  const worstCaseRequestsPerArm = config.allowRepair ? 6 : 3;
  const maxRequestsCap = Number.isInteger(config.maxRequests) && config.maxRequests > 0
    ? config.maxRequests
    : worstCaseRequestsPerArm * (config.arms?.length || 1);

  const hasValidPrices = (
    typeof config.inputPricePer1M === "number" && Number.isFinite(config.inputPricePer1M) && config.inputPricePer1M >= 0
    && typeof config.outputPricePer1M === "number" && Number.isFinite(config.outputPricePer1M) && config.outputPricePer1M >= 0
    && typeof config.otherCostPerRequest === "number" && Number.isFinite(config.otherCostPerRequest) && config.otherCostPerRequest >= 0
  );

  const maxCostPerCall = hasValidPrices
    ? (perCallInputEstimate / 1_000_000) * config.inputPricePer1M
      + (maxOutputPerCall / 1_000_000) * config.outputPricePer1M
      + config.otherCostPerRequest
    : null;

  const maxWorstCaseTokens = maxRequestsCap * (perCallInputEstimate + maxOutputPerCall);
  const maxWorstCaseCost = maxCostPerCall !== null ? Number((maxRequestsCap * maxCostPerCall).toFixed(6)) : null;

  return {
    caseId: fixture.caseId,
    evalCode: fixture.evalCode,
    targetWordCount: config.targetWordCount || fixture.targetChapter.targetWordCount,
    arms: config.arms,
    sharedBudgetAcrossArms: true,
    assumptions: {
      cacheDiscountAssumed: 0,
      conservativeInputTokensPerCall: perCallInputEstimate,
      maxOutputTokensPerCall: maxOutputPerCall,
      typicalRequestsPerArm,
      worstCaseRequestsPerArm,
    },
    worstCaseRequestsUnderCap: maxRequestsCap,
    worstCaseTokensUnderRequestCap: maxWorstCaseTokens,
    worstCaseCostUnderRequestCap: maxWorstCaseCost,
    currency: config.currency || null,
    cappedByMaxTokens: typeof config.maxTokens === "number" ? Math.min(maxWorstCaseTokens, config.maxTokens) : null,
    cappedByMaxCost: typeof config.maxCost === "number" && maxWorstCaseCost !== null
      ? Number(Math.min(maxWorstCaseCost, config.maxCost).toFixed(6))
      : null,
  };
}

function buildPlanPreview(config, fixture) {
  const git = getGitSnapshot();
  const variant = ENDING_VARIANTS[config.endingVariant] || null;
  const liveAuthErrors = validatePricingAndBudget(config, { requireAuthorization: true });
  const pricingErrors = validatePricingAndBudget(config, { requireAuthorization: false });

  return {
    schemaVersion: 1,
    command: "plan",
    outboundRequests: 0,
    liveModelVerified: false,
    generatedAt: new Date().toISOString(),
    git,
    fixture: {
      evalCode: fixture.evalCode,
      caseId: fixture.caseId,
      title: fixture.title,
      genre: fixture.genre,
      version: fixture.version,
      targetChapterOrder: fixture.targetChapter.order,
      targetChapterTitle: fixture.targetChapter.title,
      excludedFutureChapters: (fixture.sourceChapters || [])
        .filter((s) => s.visibility === "forbidden_future")
        .map((s) => ({ order: s.order, title: s.title, marker: s.marker })),
    },
    endingVariant: variant,
    execution: {
      mode: "serial_single_process_single_case",
      autoModelSwitch: false,
      autoResume: false,
      provider: config.provider,
      model: config.model,
      temperature: config.temperature,
      arms: config.arms,
      allowRepair: config.allowRepair,
      reconcileMode: config.skipReconcile ? "off" : "final_only",
    },
    isolation: {
      database: "isolated_temp_sqlite_under_os_tmpdir",
      touchesDevDb: false,
      touchesFormalQueue: false,
      unmeteredChannels: {
        rag: "disabled_for_budget_isolation",
        affectsNormalModeB: true,
        verificationScope: "partial_rag_disabled",
        note: "未计量的 RAG/Embedding/Qdrant 通道默认关闭，因此本轮仅标为部分验证（不含检索增量）。",
      },
    },
    limits: {
      sharedAcrossArms: true,
      maxRequests: config.maxRequests,
      maxTokens: config.maxTokens,
      maxCost: config.maxCost,
      currency: config.currency,
      inputPricePer1M: config.inputPricePer1M,
      outputPricePer1M: config.outputPricePer1M,
      otherCostPerRequest: config.otherCostPerRequest,
      maxOutputTokensPerCall: config.maxOutputTokensPerCall,
    },
    worstCaseBounds: estimateWorstCaseBounds(config, fixture),
    readyForLiveRun: liveAuthErrors.length === 0,
    pricingReady: pricingErrors.length === 0,
    blockingReasons: liveAuthErrors,
  };
}

module.exports = {
  SERVER_ROOT,
  FIXTURES_DIR,
  VALID_ARMS,
  ENDING_VARIANTS,
  redactSecrets,
  getGitSnapshot,
  loadFixtureBySelector,
  parseLiveCliArgs,
  validateArms,
  validatePricingAndBudget,
  estimateWorstCaseBounds,
  buildPlanPreview,
};
