"use strict";

const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const fs = require("node:fs");

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function utc8Window(now = Date.now()) {
  const shifted = new Date(now + UTC8_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  const hour = String(shifted.getUTCHours()).padStart(2, "0");
  const nextMidnightUtc8 = Date.UTC(year, shifted.getUTCMonth(), shifted.getUTCDate() + 1) - UTC8_OFFSET_MS;
  const nextHourUtc8 = Date.UTC(year, shifted.getUTCMonth(), shifted.getUTCDate(), shifted.getUTCHours() + 1) - UTC8_OFFSET_MS;
  return {
    dayKey: `${year}-${month}-${day}`,
    hourKey: `${year}-${month}-${day}T${hour}`,
    dailyResetAt: new Date(nextMidnightUtc8).toISOString(),
    nextHourRetryAfterSeconds: Math.max(1, Math.ceil((nextHourUtc8 - now) / 1000)),
  };
}

function hourlyCap(dailyTotal, sharePercent, minFloor) {
  if (!Number.isFinite(dailyTotal) || dailyTotal <= 0) return 0;
  const computed = Math.ceil((dailyTotal * Math.max(1, Math.min(100, sharePercent))) / 100);
  return Math.min(dailyTotal, Math.max(minFloor, computed));
}

/**
 * Reservations survive crashes. Unknown supplier usage is never silently refunded.
 * BYOK (ModelReservation) and hosted trial (HostedTrialReservation) use separate
 * tables so hosted daily limits never block visitors bringing their own API key.
 */
class ModelLedger {
  constructor(config) {
    this.config = config;
    fs.mkdirSync(config.dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(config.dataDir, "usage.sqlite"));
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS ModelReservation (
        id TEXT PRIMARY KEY, visitorId TEXT NOT NULL, reserved INTEGER NOT NULL,
        settled INTEGER, status TEXT NOT NULL, createdAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS model_visitor ON ModelReservation(visitorId);
      CREATE TABLE IF NOT EXISTS HostedTrialReservation (
        id TEXT PRIMARY KEY,
        dayKey TEXT NOT NULL,
        hourKey TEXT NOT NULL,
        visitorId TEXT NOT NULL,
        networkKey TEXT NOT NULL,
        providerId TEXT NOT NULL,
        reserved INTEGER NOT NULL,
        settled INTEGER,
        status TEXT NOT NULL,
        createdAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS hosted_day_visitor ON HostedTrialReservation(dayKey, visitorId);
      CREATE INDEX IF NOT EXISTS hosted_day_network ON HostedTrialReservation(dayKey, networkKey);
      CREATE INDEX IF NOT EXISTS hosted_day_provider ON HostedTrialReservation(dayKey, providerId);
      CREATE INDEX IF NOT EXISTS hosted_hour ON HostedTrialReservation(hourKey);`);
  }

  reserve(id, visitorId, tokens) {
    const limits = this.config;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const totals = this.db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM ModelReservation WHERE status != 'not_dispatched'`).get();
      const own = this.db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM ModelReservation WHERE visitorId=? AND status != 'not_dispatched'`).get(visitorId);
      if (totals.requests >= limits.maxGlobalRequests || own.requests >= limits.maxVisitorRequests ||
          totals.tokens + tokens > limits.maxGlobalTokens || own.tokens + tokens > limits.maxVisitorTokens) {
        const error = new Error("体验调用额度不足，请保存并导出作品。");
        error.status = 429;
        error.code = "DEMO_MODEL_QUOTA";
        throw error;
      }
      this.db.prepare("INSERT INTO ModelReservation VALUES (?,?,?,?,?,?)").run(id, visitorId, tokens, null, "reserved", Date.now());
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  settle(id, usage) {
    if (Number.isSafeInteger(usage) && usage >= 0) {
      this.db.prepare("UPDATE ModelReservation SET settled=?,status='settled' WHERE id=? AND status='reserved'").run(usage, id);
    } else {
      this.db.prepare("UPDATE ModelReservation SET status='unknown' WHERE id=? AND status='reserved'").run(id);
    }
  }

  reserveHosted({ id, visitorId, networkKey, provider, tokens, poolDailyRequests, poolDailyTokens, now = Date.now() }) {
    const limits = this.config;
    const window = utc8Window(now);
    const visitorDailyRequests = limits.hostedVisitorDailyRequests ?? 25;
    const visitorDailyTokens = limits.hostedVisitorDailyTokens ?? 300000;
    const networkDailyRequests = limits.hostedNetworkDailyRequests ?? 50;
    const networkDailyTokens = limits.hostedNetworkDailyTokens ?? 600000;
    const sharePercent = limits.hostedHourlySharePercent ?? 20;
    const hourlyReqCap = hourlyCap(poolDailyRequests, sharePercent, 5);
    const hourlyTokCap = hourlyCap(poolDailyTokens, sharePercent, 20000);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const visitorUsage = this.db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM HostedTrialReservation
        WHERE dayKey=? AND visitorId=? AND status != 'not_dispatched'`).get(window.dayKey, visitorId);
      if (visitorUsage.requests >= visitorDailyRequests || visitorUsage.tokens + tokens > visitorDailyTokens) {
        const tokenLimited = visitorUsage.requests < visitorDailyRequests;
        const remainingTokens = Math.max(0, visitorDailyTokens - visitorUsage.tokens);
        const error = new Error(
          tokenLimited
            ? `今日免费体验 Token 额度不足（剩余约 ${remainingTokens} Token），请填入自己的 API Key 继续创作，或等待次日 00:00 重置。`
            : "今日免费体验额度已用完，请填入自己的 API Key 继续创作，或等待次日 00:00 重置。",
        );
        error.status = 429;
        error.code = tokenLimited ? "DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED" : "DEMO_HOSTED_QUOTA_EXHAUSTED";
        throw error;
      }

      const networkUsage = this.db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM HostedTrialReservation
        WHERE dayKey=? AND networkKey=? AND status != 'not_dispatched'`).get(window.dayKey, networkKey);
      if (networkUsage.requests >= networkDailyRequests || networkUsage.tokens + tokens > networkDailyTokens) {
        const tokenLimited = networkUsage.requests < networkDailyRequests;
        const error = new Error(
          tokenLimited
            ? "当前网络今日免费体验 Token 额度不足，请填入自己的 API Key 继续创作，或次日重试。"
            : "当前网络今日免费体验额度已达上限，请填入自己的 API Key 继续创作，或次日重试。",
        );
        error.status = 429;
        error.code = tokenLimited ? "DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED" : "DEMO_HOSTED_QUOTA_EXHAUSTED";
        throw error;
      }

      const providerUsage = this.db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM HostedTrialReservation
        WHERE dayKey=? AND providerId=? AND status != 'not_dispatched'`).get(window.dayKey, provider.id);
      if (providerUsage.requests >= provider.dailyRequestLimit || providerUsage.tokens + tokens > provider.dailyTokenLimit) {
        const error = new Error("当前免费体验通道今日额度已用完。");
        error.status = 429;
        error.code = "DEMO_HOSTED_PROVIDER_EXHAUSTED";
        throw error;
      }

      const hourUsage = this.db.prepare(`SELECT COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM HostedTrialReservation
        WHERE hourKey=? AND status != 'not_dispatched'`).get(window.hourKey);
      if (hourUsage.requests >= hourlyReqCap || hourUsage.tokens + tokens > hourlyTokCap) {
        const error = new Error("当前时段免费体验人数较多，请稍后重试或直接填入自己的 API Key 继续创作。");
        error.status = 429;
        error.code = "DEMO_HOSTED_HOURLY_LIMIT";
        error.retryAfter = window.nextHourRetryAfterSeconds;
        throw error;
      }

      this.db.prepare(
        "INSERT INTO HostedTrialReservation(id,dayKey,hourKey,visitorId,networkKey,providerId,reserved,settled,status,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?)",
      ).run(id, window.dayKey, window.hourKey, visitorId, networkKey, provider.id, tokens, null, "reserved", now);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  settleHosted(id, usage) {
    if (Number.isSafeInteger(usage) && usage >= 0) {
      this.db.prepare("UPDATE HostedTrialReservation SET settled=?,status='settled' WHERE id=? AND status='reserved'").run(usage, id);
    } else {
      this.db.prepare("UPDATE HostedTrialReservation SET status='unknown' WHERE id=? AND status='reserved'").run(id);
    }
  }

  releaseHosted(id) {
    this.db.prepare("UPDATE HostedTrialReservation SET status='not_dispatched' WHERE id=? AND status='reserved'").run(id);
  }

  providerUsageToday(now = Date.now()) {
    const window = utc8Window(now);
    const rows = this.db.prepare(`SELECT providerId, COUNT(*) AS requests,
      COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM HostedTrialReservation
      WHERE dayKey=? AND status != 'not_dispatched' GROUP BY providerId`).all(window.dayKey);
    const map = new Map();
    for (const row of rows) {
      map.set(row.providerId, { requests: Number(row.requests) || 0, tokens: Number(row.tokens) || 0 });
    }
    return map;
  }

  getHostedPoolTotals(poolDailyRequests, poolDailyTokens, now = Date.now()) {
    const window = utc8Window(now);
    const sharePercent = this.config.hostedHourlySharePercent ?? 20;
    const hourRow = this.db.prepare(`SELECT COUNT(*) AS requests,
      COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM HostedTrialReservation
      WHERE hourKey=? AND status != 'not_dispatched'`).get(window.hourKey);
    return {
      dayKey: window.dayKey,
      hourKey: window.hourKey,
      dailyResetAt: window.dailyResetAt,
      hourlyRequests: Number(hourRow.requests) || 0,
      hourlyTokens: Number(hourRow.tokens) || 0,
      hourlyRequestsCap: hourlyCap(poolDailyRequests, sharePercent, 5),
      hourlyTokensCap: hourlyCap(poolDailyTokens, sharePercent, 20000),
    };
  }

  getHostedUsageSummary({ visitorId, networkKey, poolDailyRequests, poolDailyTokens, now = Date.now() }) {
    const limits = this.config;
    const window = utc8Window(now);
    const visitorDailyRequests = limits.hostedVisitorDailyRequests ?? 25;
    const visitorDailyTokens = limits.hostedVisitorDailyTokens ?? 300000;
    const networkDailyRequests = limits.hostedNetworkDailyRequests ?? 50;
    const networkDailyTokens = limits.hostedNetworkDailyTokens ?? 600000;
    const visitorRow = visitorId
      ? this.db.prepare(`SELECT COUNT(*) AS requests,
          COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM HostedTrialReservation
          WHERE dayKey=? AND visitorId=? AND status != 'not_dispatched'`).get(window.dayKey, visitorId)
      : { requests: 0, tokens: 0 };
    const networkRow = networkKey
      ? this.db.prepare(`SELECT COUNT(*) AS requests,
          COALESCE(SUM(COALESCE(settled,reserved)),0) AS tokens FROM HostedTrialReservation
          WHERE dayKey=? AND networkKey=? AND status != 'not_dispatched'`).get(window.dayKey, networkKey)
      : { requests: 0, tokens: 0 };
    const pool = this.getHostedPoolTotals(poolDailyRequests, poolDailyTokens, now);
    const visitorUsedRequests = Number(visitorRow.requests) || 0;
    const visitorUsedTokens = Number(visitorRow.tokens) || 0;
    const networkUsedRequests = Number(networkRow.requests) || 0;
    const networkUsedTokens = Number(networkRow.tokens) || 0;

    return {
      dayKey: window.dayKey,
      dailyResetAt: window.dailyResetAt,
      visitorUsedRequests,
      visitorDailyRequests,
      visitorRemainingRequests: Math.max(0, visitorDailyRequests - visitorUsedRequests),
      visitorUsedTokens,
      visitorDailyTokens,
      visitorRemainingTokens: Math.max(0, visitorDailyTokens - visitorUsedTokens),
      networkUsedRequests,
      networkDailyRequests,
      networkRemainingRequests: Math.max(0, networkDailyRequests - networkUsedRequests),
      networkUsedTokens,
      networkDailyTokens,
      networkRemainingTokens: Math.max(0, networkDailyTokens - networkUsedTokens),
      hourlyRemainingRequests: Math.max(0, pool.hourlyRequestsCap - pool.hourlyRequests),
      hourlyRemainingTokens: Math.max(0, pool.hourlyTokensCap - pool.hourlyTokens),
    };
  }

  close() {
    this.db.close();
  }
}

module.exports = { ModelLedger, utc8Window, DAY_MS };
