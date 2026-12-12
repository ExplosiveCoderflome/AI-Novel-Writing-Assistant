"use strict";

const { normalizeProfile } = require("./endpoint.cjs");

const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000;
const ERROR_STREAK_COOLDOWN_MS = 5 * 60 * 1000;
const ERROR_STREAK_THRESHOLD = 3;
const ALLOWED_REASONING_EFFORTS = new Set(["none", "low", "medium", "high", "max"]);

function parseHostedDefaultParams(raw, providerId) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Hosted provider "${providerId}" defaultParams must be an object.`);
  }
  const allowedKeys = new Set(["enable_thinking", "thinking", "reasoning_effort"]);
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!allowedKeys.has(key)) {
      throw new Error(`Hosted provider "${providerId}" defaultParams contains unsupported key "${key}".`);
    }
    if (key === "enable_thinking") {
      if (typeof value !== "boolean") {
        throw new Error(`Hosted provider "${providerId}" defaultParams.enable_thinking must be a boolean.`);
      }
      out.enable_thinking = value;
    } else if (key === "thinking") {
      if (!value || typeof value !== "object" || Array.isArray(value) || !["enabled", "disabled"].includes(value.type)) {
        throw new Error(`Hosted provider "${providerId}" defaultParams.thinking must be { type: "enabled" | "disabled" }.`);
      }
      out.thinking = { type: value.type };
    } else if (key === "reasoning_effort") {
      if (typeof value !== "string" || !ALLOWED_REASONING_EFFORTS.has(value)) {
        throw new Error(`Hosted provider "${providerId}" defaultParams.reasoning_effort is invalid.`);
      }
      out.reasoning_effort = value;
    }
  }
  return Object.keys(out).length ? out : null;
}

function parseHostedProviders(raw) {
  if (raw === undefined || raw === null || raw === "") return [];
  let list;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      throw new Error("DEMO_HOSTED_PROVIDERS_JSON must be a valid JSON array.");
    }
  } else {
    list = raw;
  }
  if (!Array.isArray(list)) {
    throw new Error("DEMO_HOSTED_PROVIDERS_JSON must be a JSON array.");
  }
  const seen = new Set();
  const providers = [];
  for (let index = 0; index < list.length; index++) {
    const item = list[index];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Hosted provider entry #${index + 1} must be an object.`);
    }
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(id) || seen.has(id)) {
      throw new Error(`Hosted provider entry #${index + 1} has an invalid or duplicate id.`);
    }
    seen.add(id);
    const label = typeof item.label === "string" && item.label.trim() ? item.label.trim().slice(0, 64) : id;
    const apiKey = typeof item.apiKey === "string" ? item.apiKey.trim() : "";
    if (!/^[\x21-\x7e]{1,4096}$/.test(apiKey)) {
      throw new Error(`Hosted provider "${id}" requires a valid apiKey.`);
    }
    const profile = normalizeProfile(
      {
        baseURL: item.baseURL,
        model: item.model,
        contextWindow: item.contextWindow ?? 128000,
      },
      { allowedHosts: null },
    );
    const dailyRequestLimit = Number(item.dailyRequestLimit ?? 500);
    const dailyTokenLimit = Number(item.dailyTokenLimit ?? 2_000_000);
    const priority = Number(item.priority ?? index + 1);
    const enabled = item.enabled !== false;
    if (!Number.isSafeInteger(dailyRequestLimit) || dailyRequestLimit < 1) {
      throw new Error(`Hosted provider "${id}" dailyRequestLimit must be a positive integer.`);
    }
    if (!Number.isSafeInteger(dailyTokenLimit) || dailyTokenLimit < 1024) {
      throw new Error(`Hosted provider "${id}" dailyTokenLimit must be at least 1024.`);
    }
    if (!Number.isFinite(priority)) {
      throw new Error(`Hosted provider "${id}" priority must be a finite number.`);
    }
    const defaultParams = parseHostedDefaultParams(item.defaultParams, id);
    providers.push({
      id,
      label,
      baseURL: profile.baseURL,
      model: profile.model,
      contextWindow: profile.contextWindow,
      apiKey,
      dailyRequestLimit,
      dailyTokenLimit,
      priority,
      enabled,
      ...(defaultParams ? { defaultParams } : {}),
    });
  }
  return providers.sort((left, right) => left.priority - right.priority);
}

/**
 * Multi-provider hosted trial pool for public demo environments.
 * Supports ModelScope and additional OpenAI-compatible trial endpoints with
 * per-provider daily quotas, priority routing, and automatic failure cooldowns.
 * API keys remain strictly private in gateway memory and are never serialized.
 */
class HostedModelPool {
  constructor(config) {
    this.config = config;
    this.providers = parseHostedProviders(config.hostedProviders);
    this.health = new Map();
  }

  hasProviders() {
    return this.providers.some((provider) => provider.enabled);
  }

  isEnabled() {
    return Boolean(this.config.hostedTrialEnabled) && this.hasProviders();
  }

  primaryProfile() {
    const first = this.providers.find((provider) => provider.enabled);
    if (!first) return null;
    return {
      baseURL: first.baseURL,
      model: first.model,
      contextWindow: first.contextWindow,
    };
  }

  totals() {
    const enabled = this.providers.filter((provider) => provider.enabled);
    return {
      dailyRequests: enabled.reduce((sum, item) => sum + item.dailyRequestLimit, 0),
      dailyTokens: enabled.reduce((sum, item) => sum + item.dailyTokenLimit, 0),
    };
  }

  cooldownUntil(providerId, now = Date.now()) {
    const state = this.health.get(providerId);
    if (!state || !state.cooldownUntil || state.cooldownUntil <= now) return 0;
    return state.cooldownUntil;
  }

  markSuccess(providerId) {
    this.health.delete(providerId);
  }

  markFailure(providerId, status, now = Date.now()) {
    const isRateLimit = status === 429;
    const isAuthFailure = status === 401 || status === 403;
    const isServerFailure = typeof status === "number" && status >= 500;
    if (!isRateLimit && !isAuthFailure && !isServerFailure) return;
    const prev = this.health.get(providerId) ?? { streak: 0, cooldownUntil: 0, lastStatus: null };
    const streak = prev.streak + 1;
    let cooldownUntil = prev.cooldownUntil;
    if (isRateLimit || isAuthFailure) {
      cooldownUntil = Math.max(cooldownUntil, now + RATE_LIMIT_COOLDOWN_MS);
    } else if (streak >= ERROR_STREAK_THRESHOLD) {
      cooldownUntil = Math.max(cooldownUntil, now + ERROR_STREAK_COOLDOWN_MS);
    }
    this.health.set(providerId, { streak, cooldownUntil, lastStatus: status });
  }

  resetCooldown(providerId) {
    if (providerId) this.health.delete(providerId);
    else this.health.clear();
  }

  /** Return enabled providers that are not in cooldown and still have daily headroom. */
  candidates(ledger, estimatedTokens = 0, excludeIds = new Set(), now = Date.now()) {
    if (!this.isEnabled()) return [];
    const usageByProvider = ledger.providerUsageToday(now);
    const list = [];
    for (const provider of this.providers) {
      if (!provider.enabled || excludeIds.has(provider.id)) continue;
      if (this.cooldownUntil(provider.id, now) > now) continue;
      const used = usageByProvider.get(provider.id) ?? { requests: 0, tokens: 0 };
      if (used.requests >= provider.dailyRequestLimit) continue;
      if (used.tokens + estimatedTokens > provider.dailyTokenLimit) continue;
      list.push(provider);
    }
    return list;
  }

  selectProvider(ledger, estimatedTokens = 0, excludeIds = new Set(), now = Date.now()) {
    return this.candidates(ledger, estimatedTokens, excludeIds, now)[0] ?? null;
  }

  publicSummary({ ledger, visitorId, networkKey, turnstile, now = Date.now() }) {
    const configured = this.hasProviders();
    const enabled = this.isEnabled();
    const totals = this.totals();
    const usage = ledger.getHostedUsageSummary({
      visitorId,
      networkKey,
      poolDailyRequests: totals.dailyRequests,
      poolDailyTokens: totals.dailyTokens,
      now,
    });
    const active = enabled ? this.selectProvider(ledger, 0, new Set(), now) : null;
    const primary = active ?? this.providers.find((provider) => provider.enabled) ?? null;

    let exhaustedReason = null;
    if (!configured) exhaustedReason = "not_configured";
    else if (!enabled) exhaustedReason = "disabled";
    else if (usage.visitorRemainingRequests <= 0 || usage.visitorRemainingTokens <= 0) exhaustedReason = "visitor_daily_limit";
    else if (usage.networkRemainingRequests <= 0 || usage.networkRemainingTokens <= 0) exhaustedReason = "network_daily_limit";
    else if (!active) exhaustedReason = "pool_daily_limit";
    else if (usage.hourlyRemainingRequests <= 0 || usage.hourlyRemainingTokens <= 0) exhaustedReason = "hourly_limit";

    return {
      configured,
      enabled,
      available: Boolean(enabled && active && !exhaustedReason),
      providerLabel: primary?.label ?? null,
      model: primary?.model ?? null,
      contextWindow: primary?.contextWindow ?? null,
      maxOutputTokens: null,
      turnstileRequired: Boolean(turnstile?.isRequired() && !turnstile.isVerified(visitorId, now)),
      turnstileSiteKey: turnstile?.siteKey() ?? null,
      dailyResetAt: usage.dailyResetAt,
      visitorUsedRequests: usage.visitorUsedRequests,
      visitorDailyRequests: usage.visitorDailyRequests,
      visitorRemainingRequests: usage.visitorRemainingRequests,
      visitorUsedTokens: usage.visitorUsedTokens,
      visitorDailyTokens: usage.visitorDailyTokens,
      visitorRemainingTokens: usage.visitorRemainingTokens,
      exhaustedReason,
    };
  }

  adminSummary(ledger, now = Date.now()) {
    const usageByProvider = ledger.providerUsageToday(now);
    const totals = this.totals();
    const snapshot = ledger.getHostedPoolTotals(totals.dailyRequests, totals.dailyTokens, now);
    return {
      configured: this.hasProviders(),
      enabled: this.isEnabled(),
      dayKey: snapshot.dayKey,
      hourKey: snapshot.hourKey,
      dailyResetAt: snapshot.dailyResetAt,
      hourlyRequestsUsed: snapshot.hourlyRequests,
      hourlyRequestsCap: snapshot.hourlyRequestsCap,
      hourlyTokensUsed: snapshot.hourlyTokens,
      hourlyTokensCap: snapshot.hourlyTokensCap,
      providers: this.providers.map((provider) => {
        const used = usageByProvider.get(provider.id) ?? { requests: 0, tokens: 0 };
        const cooldown = this.cooldownUntil(provider.id, now);
        return {
          id: provider.id,
          label: provider.label,
          baseURL: provider.baseURL,
          model: provider.model,
          contextWindow: provider.contextWindow,
          priority: provider.priority,
          enabled: provider.enabled,
          dailyRequestLimit: provider.dailyRequestLimit,
          dailyTokenLimit: provider.dailyTokenLimit,
          usedRequestsToday: used.requests,
          usedTokensToday: used.tokens,
          cooldownUntil: cooldown ? new Date(cooldown).toISOString() : null,
        };
      }),
    };
  }
}

module.exports = { HostedModelPool, parseHostedProviders };
