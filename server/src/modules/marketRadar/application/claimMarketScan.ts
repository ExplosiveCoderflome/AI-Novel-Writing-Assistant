import type { MarketRadarPlatform } from "@ai-novel/shared/types/marketRadar";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { hasPrivateUseCharacters } from "../infrastructure/marketRadarSources";

const REFRESH_GUARD_MS = 30 * 60 * 1000;

// Historical rows preserve selection order. The three supported platforms give at most six encodings.
function platformOrders(platforms: MarketRadarPlatform[]): MarketRadarPlatform[][] {
  if (platforms.length <= 1) return [platforms];
  return platforms.flatMap(first => platformOrders(platforms.filter(item => item !== first))
    .map(rest => [first, ...rest]));
}

export function claimMarketScan(platforms: MarketRadarPlatform[], force: boolean) {
  const requestedPlatformsJson = { in: platformOrders(platforms).map(order => JSON.stringify(order)) };
  const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
  // Retry serialization conflicts before scheduling any external collection work.
  return withSqliteRetry(() => prisma.$transaction(async tx => {
    const active = await tx.marketScanRun.findFirst({
      where: { requestedPlatformsJson, status: { in: ["queued", "running", "analyzing"] } },
      orderBy,
      select: { id: true },
    });
    if (active) return { id: active.id, reused: true };

    if (!force) {
      const latest = await tx.marketScanRun.findFirst({
        where: { requestedPlatformsJson, createdAt: { gte: new Date(Date.now() - REFRESH_GUARD_MS) } },
        orderBy,
        select: {
          id: true, status: true, progress: true,
          snapshots: {
            where: { platform: "fanqie" },
            select: { items: { select: { title: true, author: true } } },
          },
        },
      });
      if (latest && ["ready", "succeeded", "partial"].includes(latest.status) && latest.progress >= 1) {
        const obfuscated = latest.snapshots.some(snapshot => snapshot.items.some(item =>
          hasPrivateUseCharacters(item.title) || hasPrivateUseCharacters(item.author)));
        if (!obfuscated) return { id: latest.id, reused: true };
      }
    }
    const row = await tx.marketScanRun.create({
      data: { requestedPlatformsJson: JSON.stringify(platforms) },
      select: { id: true },
    });
    return { id: row.id, reused: false };
  }, { isolationLevel: "Serializable" }), { label: "market_radar.start_scan" });
}
