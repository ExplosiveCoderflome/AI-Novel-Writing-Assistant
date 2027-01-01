import type {
  PayoffLedgerItem,
  PayoffLedgerResponse,
  PayoffLedgerRiskSignal,
  PayoffLedgerSourceRef,
  PayoffLedgerStatus,
  PayoffLedgerSummary,
} from "@ai-novel/shared/types/payoffLedger";
import {
  resolveBookContractPayoffWindow,
  type BookContractPayoffSource,
} from "./sources/bookContractPayoffSources";

type PayoffLedgerRowLike = {
  id: string;
  novelId: string;
  ledgerKey: string;
  title: string;
  summary: string;
  scopeType: "book" | "volume" | "chapter";
  currentStatus: "setup" | "hinted" | "pending_payoff" | "paid_off" | "failed" | "overdue";
  targetStartChapterOrder: number | null;
  targetEndChapterOrder: number | null;
  firstSeenChapterOrder: number | null;
  lastTouchedChapterOrder: number | null;
  lastTouchedChapterId: string | null;
  setupChapterId: string | null;
  payoffChapterId: string | null;
  lastSnapshotId: string | null;
  sourceRefsJson: string | null;
  evidenceJson: string | null;
  riskSignalsJson: string | null;
  statusReason: string | null;
  confidence: number | null;
  createdAt: Date;
  updatedAt: Date;
};

type PayoffLedgerSyncCandidate = {
  ledgerKey: string;
  title: string;
  scopeType: "book" | "volume" | "chapter";
  currentStatus: PayoffLedgerStatus;
  targetStartChapterOrder?: number | null;
  targetEndChapterOrder?: number | null;
  payoffChapterId?: string | null;
  payoffChapterOrder?: number | null;
  riskSignals: PayoffLedgerRiskSignal[];
  statusReason?: string | null;
};

type ExistingLedgerIdentityRow = {
  ledgerKey: string;
  title: string;
  scopeType: "book" | "volume" | "chapter";
  currentStatus: PayoffLedgerStatus;
  targetEndChapterOrder: number | null;
  lastTouchedChapterOrder: number | null;
  updatedAt: Date | string;
};

export interface SyntheticPayoffIssue {
  ledgerKey: string;
  code: string;
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  evidence: string;
  fixSuggestion: string;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw?.trim()) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function serializeLedgerJson(value: unknown): string {
  return JSON.stringify(value ?? []);
}

export function dedupeRiskSignals(signals: PayoffLedgerRiskSignal[]): PayoffLedgerRiskSignal[] {
  const seen = new Set<string>();
  const results: PayoffLedgerRiskSignal[] = [];
  for (const signal of signals) {
    const key = `${signal.code}:${signal.summary}`.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    results.push(signal);
  }
  return results;
}

export function appendStaleRiskSignal(
  signals: PayoffLedgerRiskSignal[],
  summary: string,
): PayoffLedgerRiskSignal[] {
  return dedupeRiskSignals([
    ...signals.filter((signal) => signal.code !== "sync_stale"),
    {
      code: "sync_stale",
      severity: "medium",
      summary,
      stale: true,
    },
  ]);
}

export function clearStaleRiskSignal(signals: PayoffLedgerRiskSignal[]): PayoffLedgerRiskSignal[] {
  return signals.filter((signal) => signal.code !== "sync_stale");
}

export function normalizePayoffLedgerIdentity(value: string | null | undefined): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s"'“”‘’`.,，。:：;；!！?？()[\]{}（）【】《》<>、\\/|_\-—~·…]+/g, "");
}

function isUnfinishedPayoffStatus(status: PayoffLedgerStatus): boolean {
  return status !== "paid_off" && status !== "failed";
}

function hasExplicitPayoffWindow(item: PayoffLedgerSyncCandidate): boolean {
  return typeof item.targetStartChapterOrder === "number"
    || typeof item.targetEndChapterOrder === "number"
    || typeof item.payoffChapterOrder === "number"
    || Boolean(item.payoffChapterId?.trim());
}

function compareExistingLedgerIdentityRows(
  item: PayoffLedgerSyncCandidate,
  left: ExistingLedgerIdentityRow,
  right: ExistingLedgerIdentityRow,
): number {
  const leftScopeScore = left.scopeType === item.scopeType ? 1 : 0;
  const rightScopeScore = right.scopeType === item.scopeType ? 1 : 0;
  if (leftScopeScore !== rightScopeScore) {
    return rightScopeScore - leftScopeScore;
  }
  const leftWindowScore = typeof left.targetEndChapterOrder === "number" ? 1 : 0;
  const rightWindowScore = typeof right.targetEndChapterOrder === "number" ? 1 : 0;
  if (leftWindowScore !== rightWindowScore) {
    return rightWindowScore - leftWindowScore;
  }
  const leftTouched = left.lastTouchedChapterOrder ?? Number.NEGATIVE_INFINITY;
  const rightTouched = right.lastTouchedChapterOrder ?? Number.NEGATIVE_INFINITY;
  if (leftTouched !== rightTouched) {
    return rightTouched - leftTouched;
  }
  const leftUpdatedAt = new Date(left.updatedAt).getTime() || 0;
  const rightUpdatedAt = new Date(right.updatedAt).getTime() || 0;
  if (leftUpdatedAt !== rightUpdatedAt) {
    return rightUpdatedAt - leftUpdatedAt;
  }
  return left.ledgerKey.localeCompare(right.ledgerKey);
}

export function resolvePayoffLedgerSyncLedgerKey(
  item: PayoffLedgerSyncCandidate,
  existingRows: ExistingLedgerIdentityRow[],
): string {
  if (existingRows.some((row) => row.ledgerKey === item.ledgerKey)) {
    return item.ledgerKey;
  }
  const identity = normalizePayoffLedgerIdentity(item.title);
  if (!identity) {
    return item.ledgerKey;
  }
  const candidates = existingRows
    .filter((row) => isUnfinishedPayoffStatus(row.currentStatus))
    .filter((row) => normalizePayoffLedgerIdentity(row.title) === identity)
    .sort((left, right) => compareExistingLedgerIdentityRows(item, left, right));
  return candidates[0]?.ledgerKey ?? item.ledgerKey;
}

export function mergePreservedBookContractSourceRefs<
  T extends { kind: string; refId?: string | null },
>(
  nextSourceRefs: readonly T[],
  previousSourceRefs: readonly T[] = [],
  bookContractPayoffs?: ReadonlyArray<BookContractPayoffSource> | null,
): T[] {
  const activeContractRefIds = Array.isArray(bookContractPayoffs)
    ? new Set(bookContractPayoffs.map((source) => source.refId))
    : null;
  const nextRefIds = new Set(
    nextSourceRefs
      .map((source) => source.refId?.trim())
      .filter((refId): refId is string => Boolean(refId)),
  );
  const preserved = previousSourceRefs.filter((source) => {
    const refId = source.refId?.trim();
    if (!refId || nextRefIds.has(refId)) {
      return false;
    }
    if (activeContractRefIds) {
      return activeContractRefIds.has(refId);
    }
    return refId.startsWith("book_contract.");
  });
  return preserved.length > 0 ? [...nextSourceRefs, ...preserved] : [...nextSourceRefs];
}

export function resolveEffectivePayoffWindow(input: {
  targetStartChapterOrder?: number | null;
  targetEndChapterOrder?: number | null;
  sourceRefs?: ReadonlyArray<{ refId?: string | null }> | null;
  bookContractPayoffs?: ReadonlyArray<BookContractPayoffSource> | null;
  outlinePayoffChapterOrders?: readonly number[] | null;
  previous?: {
    targetStartChapterOrder?: number | null;
    targetEndChapterOrder?: number | null;
  } | null;
}): {
  targetStartChapterOrder: number | null;
  targetEndChapterOrder: number | null;
} {
  const outlineOrders = (input.outlinePayoffChapterOrders ?? []).filter(
    (order): order is number => typeof order === "number" && Number.isFinite(order) && order > 0,
  );
  if (outlineOrders.length > 0) {
    return {
      targetStartChapterOrder: Math.min(...outlineOrders),
      targetEndChapterOrder: Math.max(...outlineOrders),
    };
  }

  let start = typeof input.targetStartChapterOrder === "number" && Number.isFinite(input.targetStartChapterOrder)
    ? input.targetStartChapterOrder
    : null;
  let end = typeof input.targetEndChapterOrder === "number" && Number.isFinite(input.targetEndChapterOrder)
    ? input.targetEndChapterOrder
    : null;

  const contractWindow = resolveBookContractPayoffWindow({
    sourceRefs: input.sourceRefs,
    bookContractPayoffs: input.bookContractPayoffs,
  });
  if (contractWindow) {
    if (start == null) {
      start = contractWindow.targetStartChapterOrder;
    }
    if (end == null || end > contractWindow.targetEndChapterOrder) {
      end = contractWindow.targetEndChapterOrder;
    }
    if (start != null && end != null && start > end) {
      start = Math.min(contractWindow.targetStartChapterOrder, end);
    }
    return {
      targetStartChapterOrder: start,
      targetEndChapterOrder: end,
    };
  }

  const prevStart = typeof input.previous?.targetStartChapterOrder === "number"
    && Number.isFinite(input.previous.targetStartChapterOrder)
    ? input.previous.targetStartChapterOrder
    : null;
  const prevEnd = typeof input.previous?.targetEndChapterOrder === "number"
    && Number.isFinite(input.previous.targetEndChapterOrder)
    ? input.previous.targetEndChapterOrder
    : null;

  if (start == null && end == null) {
    start = prevStart;
    end = prevEnd;
  } else {
    if (start == null && prevStart != null && (end == null || prevStart <= end)) {
      start = prevStart;
    }
    if (end == null && prevEnd != null && (start == null || start <= prevEnd)) {
      end = prevEnd;
    }
  }

  if (start != null && end != null && start > end) {
    start = end;
  }
  return {
    targetStartChapterOrder: start,
    targetEndChapterOrder: end,
  };
}

export function sanitizePayoffLedgerSyncItem<T extends PayoffLedgerSyncCandidate>(item: T): T {
  if (item.currentStatus !== "overdue" || hasExplicitPayoffWindow(item)) {
    return item;
  }
  const fallbackReason = "AI 对账认为该伏笔已逾期，但缺少明确目标窗口，已按待推进风险继续跟踪。";
  return {
    ...item,
    currentStatus: "pending_payoff",
    statusReason: item.statusReason?.trim() || fallbackReason,
    riskSignals: dedupeRiskSignals([
      ...item.riskSignals,
      {
        code: "payoff_missing_progress",
        severity: "medium",
        summary: item.statusReason?.trim() || fallbackReason,
      },
    ]),
  };
}

export function preserveTerminalPaidOffStatus<
  T extends Pick<
    PayoffLedgerSyncCandidate,
    "currentStatus" | "targetStartChapterOrder" | "targetEndChapterOrder" | "statusReason" | "riskSignals"
  >,
>(
  item: T,
  previous?: {
    currentStatus?: string | null;
    targetStartChapterOrder?: number | null;
    targetEndChapterOrder?: number | null;
    statusReason?: string | null;
  } | null,
): T {
  if (previous?.currentStatus !== "paid_off" || item.currentStatus === "paid_off") {
    return item;
  }
  const guardReason = "该伏笔已兑现（paid_off），已阻止后续章节将其回退为未兑现状态。";
  return {
    ...item,
    currentStatus: "paid_off",
    targetStartChapterOrder: previous.targetStartChapterOrder ?? item.targetStartChapterOrder ?? null,
    targetEndChapterOrder: previous.targetEndChapterOrder ?? item.targetEndChapterOrder ?? null,
    statusReason: previous.statusReason?.trim() || item.statusReason?.trim() || guardReason,
    riskSignals: dedupeRiskSignals([
      ...item.riskSignals,
      {
        code: "paid_off_regression_blocked",
        severity: "low",
        summary: guardReason,
      },
    ]),
  };
}

export function applyDeterministicOverdueStatus<
  T extends Pick<PayoffLedgerSyncCandidate, "currentStatus" | "targetEndChapterOrder" | "statusReason">,
>(
  item: T,
  chapterOrder?: number | null,
): T {
  if (
    chapterOrder == null
    || !isUnfinishedPayoffStatus(item.currentStatus)
    || typeof item.targetEndChapterOrder !== "number"
  ) {
    return item;
  }
  if (item.targetEndChapterOrder >= chapterOrder) {
    if (item.currentStatus !== "overdue") {
      return item;
    }
    return {
      ...item,
      currentStatus: "pending_payoff",
      statusReason: chapterOrder <= 0
        ? `目标兑现窗口截止第 ${item.targetEndChapterOrder} 章，当前尚未写出正文，仍处于待兑现阶段。`
        : `目标兑现窗口截止第 ${item.targetEndChapterOrder} 章，当前已推进至第 ${chapterOrder} 章，仍处于待兑现阶段。`,
    };
  }
  const overdueReason = `目标兑现窗口截止第 ${item.targetEndChapterOrder} 章，当前已推进至第 ${chapterOrder} 章，仍未兑现。`;
  return {
    ...item,
    currentStatus: "overdue",
    statusReason: item.currentStatus === "overdue"
      ? (item.statusReason?.trim() || overdueReason)
      : overdueReason,
  };
}

export function mapPayoffLedgerRow(row: PayoffLedgerRowLike): PayoffLedgerItem {
  return {
    id: row.id,
    novelId: row.novelId,
    ledgerKey: row.ledgerKey,
    title: row.title,
    summary: row.summary,
    scopeType: row.scopeType,
    currentStatus: row.currentStatus,
    targetStartChapterOrder: row.targetStartChapterOrder,
    targetEndChapterOrder: row.targetEndChapterOrder,
    firstSeenChapterOrder: row.firstSeenChapterOrder,
    lastTouchedChapterOrder: row.lastTouchedChapterOrder,
    lastTouchedChapterId: row.lastTouchedChapterId,
    setupChapterId: row.setupChapterId,
    payoffChapterId: row.payoffChapterId,
    lastSnapshotId: row.lastSnapshotId,
    sourceRefs: safeParseJson<PayoffLedgerSourceRef[]>(row.sourceRefsJson, []),
    evidence: safeParseJson(row.evidenceJson, []),
    riskSignals: safeParseJson<PayoffLedgerRiskSignal[]>(row.riskSignalsJson, []),
    statusReason: row.statusReason,
    confidence: row.confidence,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isPendingLike(status: PayoffLedgerStatus): boolean {
  return status === "setup" || status === "hinted" || status === "pending_payoff";
}

function isUrgent(item: PayoffLedgerItem, chapterOrder?: number | null): boolean {
  if (!chapterOrder || !isPendingLike(item.currentStatus)) {
    return false;
  }
  if (typeof item.targetEndChapterOrder === "number" && item.targetEndChapterOrder <= chapterOrder + 1) {
    return true;
  }
  if (typeof item.targetStartChapterOrder === "number" && item.targetStartChapterOrder <= chapterOrder) {
    return true;
  }
  return false;
}

export function classifyPayoffLedgerItems(
  items: PayoffLedgerItem[],
  chapterOrder?: number | null,
): {
  pendingItems: PayoffLedgerItem[];
  urgentItems: PayoffLedgerItem[];
  overdueItems: PayoffLedgerItem[];
  paidOffItems: PayoffLedgerItem[];
} {
  // An overdue flag is only actionable after the current chapter has passed
  // the explicit end of its payoff window. During the window, keep the item
  // in the pending set so it can guide the current chapter without forcing a
  // replan before the promised chapter has actually completed.
  const overdueItems = items.filter((item) => isPayoffOverdueAtChapter(item, chapterOrder));
  const pendingItems = items.filter((item) => (
    !isPayoffOverdueAtChapter(item, chapterOrder)
    && (isPendingLike(item.currentStatus) || item.currentStatus === "overdue")
  ));
  const urgentItems = pendingItems.filter((item) => isUrgent(item, chapterOrder));
  const paidOffItems = items.filter((item) => item.currentStatus === "paid_off");
  return {
    pendingItems,
    urgentItems,
    overdueItems,
    paidOffItems,
  };
}

export function isPayoffOverdueAtChapter(
  item: Pick<PayoffLedgerItem, "currentStatus" | "targetEndChapterOrder">,
  chapterOrder?: number | null,
): boolean {
  if (!isUnfinishedPayoffStatus(item.currentStatus)) {
    return false;
  }
  if (
    chapterOrder != null
    && typeof item.targetEndChapterOrder === "number"
    && item.targetEndChapterOrder < chapterOrder
  ) {
    return true;
  }
  return item.currentStatus === "overdue"
    && (
      chapterOrder == null
      || item.targetEndChapterOrder == null
      || item.targetEndChapterOrder < chapterOrder
    );
}

export function projectPayoffLedgerItemForChapter(
  item: PayoffLedgerItem,
  chapterOrder?: number | null,
): PayoffLedgerItem {
  return applyDeterministicOverdueStatus(item, chapterOrder);
}

export function buildPayoffLedgerSummary(
  items: PayoffLedgerItem[],
  chapterOrder?: number | null,
): PayoffLedgerSummary {
  const classified = classifyPayoffLedgerItems(items, chapterOrder);
  return {
    totalCount: items.length,
    pendingCount: classified.pendingItems.length,
    urgentCount: classified.urgentItems.length,
    overdueCount: classified.overdueItems.length,
    paidOffCount: classified.paidOffItems.length,
    failedCount: items.filter((item) => item.currentStatus === "failed").length,
    updatedAt: items[0]?.updatedAt ?? null,
  };
}

export function buildPayoffLedgerResponse(
  items: PayoffLedgerItem[],
  chapterOrder?: number | null,
): PayoffLedgerResponse {
  const projectedItems = items.map((item) => projectPayoffLedgerItemForChapter(item, chapterOrder));
  const orderedItems = projectedItems.slice().sort((left, right) => {
    const leftPriority = left.currentStatus === "overdue" ? 0 : left.currentStatus === "pending_payoff" ? 1 : left.currentStatus === "hinted" ? 2 : left.currentStatus === "setup" ? 3 : left.currentStatus === "paid_off" ? 4 : 5;
    const rightPriority = right.currentStatus === "overdue" ? 0 : right.currentStatus === "pending_payoff" ? 1 : right.currentStatus === "hinted" ? 2 : right.currentStatus === "setup" ? 3 : right.currentStatus === "paid_off" ? 4 : 5;
    if (leftPriority !== rightPriority) {
      return leftPriority - rightPriority;
    }
    const leftOrder = left.targetEndChapterOrder ?? left.lastTouchedChapterOrder ?? Number.MAX_SAFE_INTEGER;
    const rightOrder = right.targetEndChapterOrder ?? right.lastTouchedChapterOrder ?? Number.MAX_SAFE_INTEGER;
    if (leftOrder !== rightOrder) {
      return leftOrder - rightOrder;
    }
    return left.title.localeCompare(right.title, "zh-Hans-CN");
  });
  return {
    summary: buildPayoffLedgerSummary(orderedItems, chapterOrder),
    items: orderedItems,
    updatedAt: orderedItems[0]?.updatedAt ?? null,
  };
}

export function buildSyntheticPayoffIssues(
  items: PayoffLedgerItem[],
  chapterOrder?: number | null,
): SyntheticPayoffIssue[] {
  const issues: SyntheticPayoffIssue[] = [];
  const classified = classifyPayoffLedgerItems(items, chapterOrder);

  for (const item of classified.overdueItems) {
    issues.push({
      ledgerKey: item.ledgerKey,
      code: "payoff_overdue",
      severity: "high",
      description: `伏笔“${item.title}”已经超过目标窗口仍未兑现。`,
      evidence: item.statusReason?.trim()
        || item.evidence[0]?.summary
        || `目标窗口截止第${item.targetEndChapterOrder ?? "?"}章，当前仍处于未兑现状态。`,
      fixSuggestion: "在当前章节或接下来的重规划中明确安排兑现，或解释为什么必须延后。",
    });
  }

  for (const item of classified.pendingItems) {
    if (chapterOrder && isUrgent(item, chapterOrder) && item.currentStatus !== "overdue") {
      issues.push({
        ledgerKey: item.ledgerKey,
        code: "payoff_missing_progress",
        severity: "medium",
        description: `伏笔“${item.title}”已经进入应触碰窗口，但当前仍缺少明确推进。`,
        evidence: item.statusReason?.trim()
          || item.evidence[0]?.summary
          || `目标窗口 ${item.targetStartChapterOrder ?? "?"}-${item.targetEndChapterOrder ?? "?"}。`,
        fixSuggestion: "在本章计划、正文或修复中补上推进动作，避免继续拖延。",
      });
    }
  }

  const overdueLedgerKeys = new Set(classified.overdueItems.map((item) => item.ledgerKey));

  for (const item of items) {
    for (const signal of item.riskSignals) {
      if (
        signal.code !== "payoff_paid_without_setup"
        && signal.code !== "payoff_regressed"
        && signal.code !== "payoff_missing_progress"
      ) {
        continue;
      }
      if (signal.code === "payoff_missing_progress" && overdueLedgerKeys.has(item.ledgerKey)) {
        continue;
      }
      issues.push({
        ledgerKey: item.ledgerKey,
        code: signal.code,
        severity: signal.severity,
        description: `伏笔“${item.title}”存在专项风险：${signal.summary}`,
        evidence: item.evidence[0]?.summary || item.summary,
        fixSuggestion: signal.code === "payoff_paid_without_setup"
          ? "补足前置铺垫，或将当前章节的兑现强度降回铺垫/推进态。"
          : signal.code === "payoff_regressed"
            ? "检查是否误把已兑现伏笔重新打开；如属新线索，请改成新的账本项。"
            : "为该伏笔补上明确推进动作，避免账本继续停滞。",
      });
    }
  }

  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = `${issue.ledgerKey}:${issue.code}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
