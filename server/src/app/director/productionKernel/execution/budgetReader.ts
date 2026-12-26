import type { Prisma } from "@prisma/client";
import type { DirectorAdaptiveWindowSnapshot } from "@ai-novel/shared/types/director/experimentalOptions";
import type { RunContract } from "../../../../modules/director";
import { hashProductionContent, type UnitRef } from "../../../../modules/production";
import { directorChapterBudgetGrantSchema, directorChapterTokenLimitSchema } from "@ai-novel/shared/types/director/chapterBudget";
import { readManualChapterRequest } from "../manual/contract";
import { productionBatchOwnerKey } from "./ownership";
import { readKernelUsageAccounting, type KernelUsageAccounting } from "./budgetUsage";

export const RESERVATION = "production_kernel_budget:v1", USAGE = "production_kernel_usage:v1", BLOCKED = "production_kernel_budget_block:v1";
export const AUTOMATIC_TOP_UP = "production_kernel_budget_top_up:v1";
export interface Reserved {version: 1; runId: string; requestKey: string; tokens: number; countsTowardModelCallLimit?: boolean}
export interface Observed {version: 1; runId: string; requestKey: string; invocationId: string; tokens: number | null; accounting?: KernelUsageAccounting}
export type KernelBudgetReader = Pick<Prisma.TransactionClient,"chapter" | "chapterArtifactSyncCheckpoint" | "directorNextEvent" | "productionUnitRun">;
export const kernelBudgetMode = (runId: string) => hashProductionContent(`kernel-budget:${runId}`);

interface ChapterUsageSummary {
  used: number;
  hasUnknownUsage: boolean;
  rawTokens: number;
  promptTokens: number;
  completionTokens: number;
  cacheHitTokens: number;
  unclassifiedTokens: number;
  reservedTokens: number;
  activeReservations: number;
  countedModelCalls: number;
}

function summarizeChapterUsageRows(
  rows: ReadonlyArray<{ artifactType: string; contentHash: string; metadataJson: string | null }>,
  runId: string,
): ChapterUsageSummary {
  const observed = new Map<string, Observed[]>(), reserved: Reserved[] = [];
  for (const row of rows) {
    const item = JSON.parse(row.metadataJson ?? "null") as Reserved | Observed;
    if (!item || item.version !== 1 || item.runId !== runId || !item.requestKey) throw new Error("Corrupt kernel budget receipt");
    if (row.artifactType === RESERVATION) {
      const reservation = item as Reserved;
      if (reservation.requestKey !== row.contentHash
        || !Number.isSafeInteger(reservation.tokens)
        || reservation.tokens < 1
        || (reservation.countsTowardModelCallLimit !== undefined && typeof reservation.countsTowardModelCallLimit !== "boolean")) {
        throw new Error("Corrupt kernel reservation");
      }
      reserved.push(reservation);
    } else if (row.artifactType === USAGE) {
      const usage = item as Observed;
      if (!usage.invocationId || hashProductionContent(usage.invocationId) !== row.contentHash
        || (usage.tokens !== null && (!Number.isSafeInteger(usage.tokens) || usage.tokens < 0))) throw new Error("Corrupt kernel usage");
      observed.set(item.requestKey, [...(observed.get(item.requestKey) ?? []), usage]);
    }
  }
  let used = 0, hasUnknownUsage = false, reservedTokens = 0;
  let rawTokens = 0, promptTokens = 0, completionTokens = 0, cacheHitTokens = 0, unclassifiedTokens = 0;
  if ([...observed.keys()].some(key => !reserved.some(row => row.requestKey === key))) throw new Error("Kernel usage has no matching reservation");
  for (const reservation of reserved) {
    const amounts = observed.get(reservation.requestKey);
    const unknown = amounts?.filter(value => value.tokens === null).length ?? 1;
    if (unknown) { const held = reservation.tokens * unknown; used += held; reservedTokens += held; hasUnknownUsage = true; }
    for (const amount of amounts ?? []) {
      if (amount.tokens === null) continue;
      const value = readKernelUsageAccounting(amount.tokens, amount.accounting);
      used += value.usedTokens; rawTokens += value.rawTokens; promptTokens += value.promptTokens;
      completionTokens += value.completionTokens; cacheHitTokens += value.cacheHitTokens; unclassifiedTokens += value.unclassifiedTokens;
    }
  }
  if (![used, rawTokens, promptTokens, completionTokens, cacheHitTokens, unclassifiedTokens, reservedTokens].every(Number.isSafeInteger)) {
    throw new Error("Invalid kernel usage total");
  }
  return {
    used,
    hasUnknownUsage,
    rawTokens,
    promptTokens,
    completionTokens,
    cacheHitTokens,
    unclassifiedTokens,
    reservedTokens,
    activeReservations: reserved.length,
    countedModelCalls: reserved.filter((row) => row.countsTowardModelCallLimit !== false).length,
  };
}

interface AdaptiveBudgetConstraint {
  tokenLimit: number;
  modelCallLimit?: number;
  windowAuthorized: number;
  otherChaptersUsed: number;
}

async function readApprovedAdaptiveBudgetConstraint(
  db: KernelBudgetReader,
  contract: RunContract,
  unit: UnitRef,
  initialLimit: number,
): Promise<AdaptiveBudgetConstraint | null> {
  if (!contract.launchInput?.experimental?.adaptiveWindowStrategy || readManualChapterRequest(contract)) {
    return null;
  }
  const range = contract.chapterRange!;
  const events = await db.directorNextEvent.findMany({
    where: { runId: contract.runId, type: "experimental_adaptive_window" },
    orderBy: { seq: "asc" },
    select: { payloadJson: true },
  });
  let snapshot: DirectorAdaptiveWindowSnapshot | undefined;
  for (const event of events) {
    const payload = JSON.parse(event.payloadJson) as DirectorAdaptiveWindowSnapshot | null;
    if (
      payload
      && typeof payload === "object"
      && payload.fromChapterOrder === range.from
      && payload.toChapterOrder === range.to
    ) {
      snapshot = payload;
    }
  }
  const decision = snapshot?.decisions?.find((item) => item.chapterOrder === unit.order);
  if (!snapshot || !decision || decision.approved !== true || decision.fallbackToStandard) {
    return null;
  }

  const otherRows = await db.chapterArtifactSyncCheckpoint.findMany({
    where: {
      novelId: contract.novelId,
      syncMode: kernelBudgetMode(contract.runId),
      chapterId: { not: unit.chapterId },
      artifactType: { in: [RESERVATION, USAGE] },
      status: "succeeded",
    },
    select: { chapterId: true, artifactType: true, contentHash: true, metadataJson: true },
  });
  const rowsByChapter = new Map<string, Array<{ artifactType: string; contentHash: string; metadataJson: string | null }>>();
  for (const row of otherRows) {
    const list = rowsByChapter.get(row.chapterId) ?? [];
    list.push(row);
    rowsByChapter.set(row.chapterId, list);
  }
  let otherChaptersUsed = 0;
  for (const chapterRows of rowsByChapter.values()) {
    otherChaptersUsed += summarizeChapterUsageRows(chapterRows, contract.runId).used;
  }

  const perChapterTokenCap = Number.isFinite(decision.effectiveTokenCap)
    ? Math.min(initialLimit, Math.max(1_000, Math.floor(decision.effectiveTokenCap)))
    : initialLimit;
  const windowAuthorized = Number.isSafeInteger(snapshot.totalAuthorizedBudgetTokens)
    ? Math.max(0, snapshot.totalAuthorizedBudgetTokens)
    : initialLimit * (range.to - range.from + 1);
  const windowAvailableForUnit = Math.max(0, windowAuthorized - otherChaptersUsed);
  const modelCallLimit = Number.isSafeInteger(decision.effectiveModelCalls) && decision.effectiveModelCalls >= 1
    ? Math.floor(decision.effectiveModelCalls)
    : undefined;

  return {
    tokenLimit: Math.min(perChapterTokenCap, windowAvailableForUnit),
    ...(modelCallLimit !== undefined ? { modelCallLimit } : {}),
    windowAuthorized,
    otherChaptersUsed,
  };
}

async function grantedLimit(db: KernelBudgetReader, contract: RunContract, unit: UnitRef) {
  const initial = contract.launchInput?.chapterTokenLimit, range = contract.chapterRange!;
  if (!Number.isSafeInteger(initial) || initial! < 1) throw new Error("Kernel chapter budget requires a frozen token limit");
  const events = await db.directorNextEvent.findMany({where:{runId:contract.runId,type:"chapter_budget_granted"},orderBy:{seq:"asc"},select:{payloadJson:true}});
  let remaining: number | undefined, individual: number | undefined;
  for (const event of events) {
    const {commandId, ...payload} = JSON.parse(event.payloadJson);
    const grant = directorChapterBudgetGrantSchema.parse(payload);
    const saved = await db.productionUnitRun.findUnique({where:{id:grant.jobId},select:{ownerKey:true,novelId:true,chapterId:true,progressJson:true}});
    const target = saved && JSON.parse(saved.progressJson).unit as UnitRef | undefined;
    if (!commandId || grant.metric !== "uncached_tokens_v1" || !saved || saved.ownerKey !== productionBatchOwnerKey(contract.runId)
      || saved.novelId !== contract.novelId || saved.chapterId !== grant.chapterId || target?.novelId !== contract.novelId
      || target.chapterId !== grant.chapterId || target.order < range.from || target.order > range.to) throw new Error("Invalid kernel budget grant scope");
    if (grant.applyToRemaining && target.order <= unit.order) remaining = grant.tokenLimit;
    if (grant.chapterId === unit.chapterId) individual = grant.tokenLimit;
  }
  return { initial: initial!, manual: individual ?? remaining };
}

/** Read-only accounting is also used by paused source pages, without inventing a worker lease. */
export async function readKernelChapterBudget(db: KernelBudgetReader, contract: RunContract, unit: UnitRef) {
  const {runId,novelId} = contract, range = contract.chapterRange;
  if (!range || unit.novelId !== novelId || !Number.isSafeInteger(unit.order) || unit.order < range.from || unit.order > range.to
    || !await db.chapter.findFirst({where:{id:unit.chapterId,novelId,order:unit.order},select:{id:true}})) throw new Error("Kernel budget chapter identity differs");
  const limits = await grantedLimit(db,contract,unit);
  const adaptive = limits.manual === undefined
    ? await readApprovedAdaptiveBudgetConstraint(db, contract, unit, limits.initial)
    : null;
  const rows = await db.chapterArtifactSyncCheckpoint.findMany({where:{novelId,chapterId:unit.chapterId,syncMode:kernelBudgetMode(runId),
    artifactType:{in:[RESERVATION,USAGE,AUTOMATIC_TOP_UP]},status:"succeeded"},select:{artifactType:true,contentHash:true,metadataJson:true}});
  const usageRows: Array<{ artifactType: string; contentHash: string; metadataJson: string | null }> = [];
  let automaticLimit: number | undefined;
  for (const row of rows) {
    if (row.artifactType === AUTOMATIC_TOP_UP) {
      const grant = JSON.parse(row.metadataJson ?? "null");
      if (automaticLimit !== undefined || contract.launchInput?.chapterBudgetAutomatic !== true || row.contentHash !== AUTOMATIC_TOP_UP
        || grant?.version !== 1 || grant.runId !== runId || !directorChapterTokenLimitSchema.safeParse(grant.tokenLimit).success
        || grant.tokenLimit <= limits.initial || grant.tokenLimit > limits.initial * 2) throw new Error("Corrupt automatic chapter budget grant");
      automaticLimit = grant.tokenLimit;
      continue;
    }
    usageRows.push(row);
  }
  const summary = summarizeChapterUsageRows(usageRows, runId);
  const limit = limits.manual ?? adaptive?.tokenLimit ?? automaticLimit ?? limits.initial;
  return {
    limit,
    used: summary.used,
    remaining: Math.max(0, limit - summary.used),
    hasUnknownUsage: summary.hasUnknownUsage,
    metric: "uncached_tokens_v1" as const,
    canAutoTopUp: contract.launchInput?.chapterBudgetAutomatic === true && limits.manual == null && adaptive == null && automaticLimit == null,
    automaticTopUpTokens: automaticLimit == null ? undefined : automaticLimit - limits.initial,
    rawTokens: summary.rawTokens,
    promptTokens: summary.promptTokens,
    completionTokens: summary.completionTokens,
    cacheHitTokens: summary.cacheHitTokens,
    unclassifiedTokens: summary.unclassifiedTokens,
    reservedTokens: summary.reservedTokens,
    usedModelCalls: summary.countedModelCalls,
    ...(adaptive?.modelCallLimit !== undefined ? { modelCallLimit: adaptive.modelCallLimit } : {}),
    ...(adaptive ? { windowRemainingTokens: Math.max(0, adaptive.windowAuthorized - adaptive.otherChaptersUsed - summary.used) } : {}),
  };
}
