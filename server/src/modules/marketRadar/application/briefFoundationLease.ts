import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { MarketCreativeBrief } from "@prisma/client";
import type { NovelCreateResourceRecommendation } from "@ai-novel/shared/types/novelResourceRecommendation";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";

const LEASE_MS = 120_000;
const POLL_MS = 250;

type FoundationLease = { token: string; expiresAt: number };
type Selection = {
  signals: unknown[];
  productionFoundation?: NovelCreateResourceRecommendation | null;
  foundationLease?: FoundationLease;
};

function readSelection(row: MarketCreativeBrief): Selection {
  try {
    const stored = JSON.parse(row.selectedSignalsJson);
    // Legacy briefs stored just the signal array.
    return Array.isArray(stored) ? { signals: stored } : stored ?? { signals: [] };
  } catch {
    return { signals: [] };
  }
}

async function readBrief(id: string) {
  const row = await prisma.marketCreativeBrief.findUnique({ where: { id } });
  if (!row) throw new Error("市场创作简报不存在。");
  return row;
}

// The exact stored snapshot is the compare-and-swap version, including the lease token.
// Neither a heartbeat nor a late result can overwrite a replacement owner's changes.
async function replaceSelection(id: string, expected: string, next: string) {
  const updated = await withSqliteRetry(() => prisma.marketCreativeBrief.updateMany({
    where: { id, selectedSignalsJson: expected },
    data: { selectedSignalsJson: next },
  }), { label: "market_radar.brief_foundation" });
  return updated.count === 1;
}

async function resolveClaim(
  row: MarketCreativeBrief,
  selection: Selection,
  lease: FoundationLease,
  recommend: () => Promise<NovelCreateResourceRecommendation>,
  timing: { leaseMs: number; pollMs: number },
) {
  let snapshot = row.selectedSignalsJson;
  let renewal: Promise<void> | undefined;
  const heartbeat = setInterval(() => {
    if (renewal) return;
    const next = JSON.stringify({
      ...selection,
      foundationStatus: "pending",
      foundationWarning: null,
      foundationLease: { token: lease.token, expiresAt: Date.now() + timing.leaseMs },
    });
    renewal = replaceSelection(row.id, snapshot, next).then(renewed => {
      if (renewed) snapshot = next;
      else clearInterval(heartbeat);
    }).catch(error => {
      console.error("[market-radar] brief lease renewal failed", { briefId: row.id, error });
    }).finally(() => { renewal = undefined; });
  }, Math.max(10, Math.floor(timing.leaseMs / 3)));
  heartbeat.unref();

  let productionFoundation: NovelCreateResourceRecommendation | null = null;
  let foundationWarning: string | null = null;
  try {
    productionFoundation = await recommend();
  } catch (error) {
    foundationWarning = error instanceof Error ? error.message : "题材与推进推荐暂未生成。";
    console.error("[market-radar] brief resource recommendation failed", {
      briefId: row.id, reportId: row.reportId, message: foundationWarning,
    });
  } finally {
    clearInterval(heartbeat);
    await renewal;
  }

  const result = JSON.stringify({
    ...selection,
    foundationLease: undefined,
    // Even identical consecutive failures must produce distinct versions for waiting callers.
    foundationAttemptId: lease.token,
    productionFoundation,
    foundationStatus: productionFoundation ? "resolved" : "failed",
    foundationWarning,
  });
  if (await replaceSelection(row.id, snapshot, result)) {
    return { ...row, selectedSignalsJson: result };
  }
  // A new owner can still be running when the old request completes. Wait for its outcome.
  let latest = await readBrief(row.id);
  while ((readSelection(latest).foundationLease?.expiresAt ?? 0) > Date.now()) {
    await delay(timing.pollMs);
    latest = await readBrief(row.id);
  }
  return latest;
}

export async function resolveBriefFoundation(
  initial: MarketCreativeBrief,
  recommend: () => Promise<NovelCreateResourceRecommendation>,
  options?: { leaseMs?: number; pollMs?: number },
): Promise<MarketCreativeBrief> {
  const timing = {
    leaseMs: options?.leaseMs ?? LEASE_MS,
    pollMs: options?.pollMs ?? POLL_MS,
  };
  let row = initial;
  for (;;) {
    const selection = readSelection(row);
    if (selection.productionFoundation) return row;
    const current = selection.foundationLease;
    if (current && current.expiresAt > Date.now()) {
      await delay(timing.pollMs);
    } else {
      const lease = { token: randomUUID(), expiresAt: Date.now() + timing.leaseMs };
      const claimed = JSON.stringify({ ...selection, foundationStatus: "pending", foundationWarning: null, foundationLease: lease });
      if (await replaceSelection(row.id, row.selectedSignalsJson, claimed)) {
        return resolveClaim({ ...row, selectedSignalsJson: claimed }, selection, lease, recommend, timing);
      }
    }
    row = await readBrief(row.id);
    // A concurrent caller already attempted the recommendation. Share a failure as well as a success.
    if (!readSelection(row).foundationLease) return row;
  }
}
