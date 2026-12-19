import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { BookEditOperation } from "@ai-novel/shared/types/director/bookEditAgent";
import { AppError } from "../../../../middleware/errorHandler";

export type PayoffLedgerOp = Extract<BookEditOperation, { targetType: "payoff_ledger" }>;
export type ResourceLedgerOp = Extract<BookEditOperation, { targetType: "resource_ledger" }>;

const PAYOFF_STATUS_ZH: Record<string, string> = {
  setup: "已埋设",
  hinted: "已暗示",
  pending_payoff: "待回收",
  paid_off: "已兑现",
  failed: "已失效",
  overdue: "已逾期",
};

const RESOURCE_STATUS_ZH: Record<string, string> = {
  available: "可用/已公开",
  hidden: "隐秘未公开",
  borrowed: "借用中",
  transferred: "已转手",
  lost: "已遗失",
  consumed: "已消耗",
  damaged: "已破损",
  destroyed: "已损毁",
  stale: "待核实",
};

export function formatPayoffLedgerBeforeSummary(item: {
  title?: string | null;
  currentStatus?: string | null;
  summary?: string | null;
  targetStartChapterOrder?: number | null;
  targetEndChapterOrder?: number | null;
}): string {
  const statusLabel = item.currentStatus ? (PAYOFF_STATUS_ZH[item.currentStatus] ?? item.currentStatus) : "";
  const windowText = item.targetStartChapterOrder || item.targetEndChapterOrder
    ? `回收窗口：第 ${item.targetStartChapterOrder ?? "?"}–${item.targetEndChapterOrder ?? "?"} 章`
    : "";
  return [
    statusLabel ? `状态：${statusLabel}` : "",
    windowText,
    item.summary?.trim() ? `说明：${item.summary.trim()}` : "",
  ].filter(Boolean).join("；") || (item.title?.trim() ?? "");
}

export function formatResourceLedgerBeforeSummary(item: {
  name?: string | null;
  status?: string | null;
  holderCharacterName?: string | null;
  ownerName?: string | null;
  summary?: string | null;
}): string {
  const statusLabel = item.status ? (RESOURCE_STATUS_ZH[item.status] ?? item.status) : "";
  const holder = item.holderCharacterName?.trim() || item.ownerName?.trim() || "";
  return [
    statusLabel ? `状态：${statusLabel}` : "",
    holder ? `持有者：${holder}` : "",
    item.summary?.trim() ? `说明：${item.summary.trim()}` : "",
  ].filter(Boolean).join("；") || (item.name?.trim() ?? "");
}

export async function applyPayoffLedgerOps(
  novelId: string,
  ops: PayoffLedgerOp[],
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (ops.length === 0) return;

  for (const op of ops) {
    if (op.action === "update") {
      const existing = op.ledgerId
        ? await tx.payoffLedgerItem.findFirst({ where: { id: op.ledgerId, novelId } })
        : await tx.payoffLedgerItem.findFirst({ where: { novelId, title: op.title.trim() } });
      if (!existing) {
        throw new AppError(`找不到伏笔记录「${op.title}」，请刷新后重试。`, 409, { uiMessage: { key: "serviceErrors:foreshadowingEntryNotFoundRefreshAndTryAgain", params: { value: String(op.title) } } });
      }
      if (op.before !== undefined) {
        const currentBefore = formatPayoffLedgerBeforeSummary(existing);
        if (currentBefore.trim() !== op.before.trim()) {
          throw new AppError(`伏笔记录「${existing.title}」在生成方案后已变化，请重新生成方案后再应用。`, 409, { uiMessage: { key: "serviceErrors:foreshadowingEntryChangedRegenerateThePlanBeforeApplyingIt", params: { value: String(existing.title) } } });
        }
      }
      const updated = await tx.payoffLedgerItem.updateMany({
        where: { id: existing.id, novelId, updatedAt: existing.updatedAt },
        data: {
          title: op.title.trim() || existing.title,
          ...(op.summary.trim() ? { summary: op.summary.trim() } : {}),
          ...(op.scopeType !== undefined ? { scopeType: op.scopeType } : {}),
          ...(op.currentStatus !== undefined ? { currentStatus: op.currentStatus } : {}),
          ...(op.targetStartChapterOrder !== undefined ? { targetStartChapterOrder: op.targetStartChapterOrder } : {}),
          ...(op.targetEndChapterOrder !== undefined ? { targetEndChapterOrder: op.targetEndChapterOrder } : {}),
          ...(op.statusReason !== undefined ? { statusReason: op.statusReason.trim() || null } : {}),
        },
      });
      if (updated.count !== 1) {
        throw new AppError(`伏笔记录「${existing.title}」保存冲突，请重试。`, 409, { uiMessage: { key: "serviceErrors:conflictingChangesToForeshadowingEntryTrySavingAgain", params: { value: String(existing.title) } } });
      }
    } else {
      const title = op.title.trim();
      const duplicate = await tx.payoffLedgerItem.findFirst({
        where: { novelId, title },
      });
      if (duplicate) {
        const updated = await tx.payoffLedgerItem.updateMany({
          where: { id: duplicate.id, novelId, updatedAt: duplicate.updatedAt },
          data: {
            ...(op.summary.trim() ? { summary: op.summary.trim() } : {}),
            ...(op.scopeType !== undefined ? { scopeType: op.scopeType } : {}),
            ...(op.currentStatus !== undefined ? { currentStatus: op.currentStatus } : {}),
            ...(op.targetStartChapterOrder !== undefined ? { targetStartChapterOrder: op.targetStartChapterOrder } : {}),
            ...(op.targetEndChapterOrder !== undefined ? { targetEndChapterOrder: op.targetEndChapterOrder } : {}),
            ...(op.statusReason !== undefined ? { statusReason: op.statusReason.trim() || null } : {}),
          },
        });
        if (updated.count !== 1) {
          throw new AppError(`伏笔记录「${duplicate.title}」保存冲突，请重试。`, 409, { uiMessage: { key: "serviceErrors:conflictingChangesToForeshadowingEntryTrySavingAgain", params: { value: String(duplicate.title) } } });
        }
        continue;
      }
      await tx.payoffLedgerItem.create({
        data: {
          novelId,
          ledgerKey: `book_edit_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          title,
          summary: op.summary.trim() || title,
          scopeType: op.scopeType ?? "book",
          currentStatus: op.currentStatus ?? "setup",
          targetStartChapterOrder: op.targetStartChapterOrder ?? null,
          targetEndChapterOrder: op.targetEndChapterOrder ?? null,
          statusReason: op.statusReason?.trim() || null,
          sourceRefsJson: JSON.stringify([{ kind: "outline_plan", refLabel: "AI 改书助手补录" }]),
          evidenceJson: JSON.stringify([]),
          riskSignalsJson: JSON.stringify([]),
          confidence: 1,
        },
      });
    }
  }
}

export async function applyResourceLedgerOps(
  novelId: string,
  ops: ResourceLedgerOp[],
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (ops.length === 0) return;

  for (const op of ops) {
    let resolvedHolderId: string | null | undefined = op.holderCharacterId;
    let resolvedHolderName: string | null | undefined = op.holderCharacterName;

    if (op.holderCharacterId) {
      const holder = await tx.character.findFirst({
        where: { id: op.holderCharacterId, novelId },
        select: { id: true, name: true },
      });
      if (!holder) {
        throw new AppError(`找不到道具「${op.name}」指定的持有角色，请重新生成方案。`, 409, { uiMessage: { key: "serviceErrors:theProposedOwnerOfWasntFoundRegenerateThePlan", params: { value: String(op.name) } } });
      }
      resolvedHolderId = holder.id;
      resolvedHolderName = holder.name;
    }

    if (op.action === "update") {
      const existing = op.resourceId
        ? await tx.characterResourceLedgerItem.findFirst({ where: { id: op.resourceId, novelId } })
        : await tx.characterResourceLedgerItem.findFirst({ where: { novelId, name: op.name.trim() } });
      if (!existing) {
        throw new AppError(`找不到道具/资源记录「${op.name}」，请刷新后重试。`, 409, { uiMessage: { key: "serviceErrors:itemOrResourceNotFoundRefreshAndTryAgain", params: { value: String(op.name) } } });
      }
      if (op.before !== undefined) {
        const currentBefore = formatResourceLedgerBeforeSummary(existing);
        if (currentBefore.trim() !== op.before.trim()) {
          throw new AppError(`道具/资源「${existing.name}」在生成方案后已变化，请重新生成方案后再应用。`, 409, { uiMessage: { key: "serviceErrors:itemOrResourceChangedRegenerateThePlanBeforeApplyingIt", params: { value: String(existing.name) } } });
        }
      }
      const updated = await tx.characterResourceLedgerItem.updateMany({
        where: { id: existing.id, novelId, updatedAt: existing.updatedAt },
        data: {
          name: op.name.trim() || existing.name,
          ...(op.summary.trim() ? { summary: op.summary.trim() } : {}),
          ...(op.resourceType !== undefined ? { resourceType: op.resourceType } : {}),
          ...(op.narrativeFunction !== undefined ? { narrativeFunction: op.narrativeFunction } : {}),
          ...(op.status !== undefined ? { status: op.status } : {}),
          ...(resolvedHolderId !== undefined
            ? {
              holderCharacterId: resolvedHolderId,
              holderCharacterName: resolvedHolderName ?? null,
              ...(resolvedHolderId ? { ownerType: "character", ownerCharacterId: resolvedHolderId, ownerName: resolvedHolderName ?? null } : {}),
            }
            : {}),
          ...(op.readerKnows !== undefined ? { readerKnows: op.readerKnows } : {}),
          ...(op.holderKnows !== undefined ? { holderKnows: op.holderKnows } : {}),
        },
      });
      if (updated.count !== 1) {
        throw new AppError(`道具/资源「${existing.name}」保存冲突，请重试。`, 409, { uiMessage: { key: "serviceErrors:conflictingChangesToTrySavingTheResourceAgain", params: { value: String(existing.name) } } });
      }
    } else {
      const name = op.name.trim();
      const duplicate = await tx.characterResourceLedgerItem.findFirst({
        where: { novelId, name },
      });
      if (duplicate) {
        const updated = await tx.characterResourceLedgerItem.updateMany({
          where: { id: duplicate.id, novelId, updatedAt: duplicate.updatedAt },
          data: {
            ...(op.summary.trim() ? { summary: op.summary.trim() } : {}),
            ...(op.resourceType !== undefined ? { resourceType: op.resourceType } : {}),
            ...(op.narrativeFunction !== undefined ? { narrativeFunction: op.narrativeFunction } : {}),
            ...(op.status !== undefined ? { status: op.status } : {}),
            ...(resolvedHolderId !== undefined
              ? {
                holderCharacterId: resolvedHolderId,
                holderCharacterName: resolvedHolderName ?? null,
                ...(resolvedHolderId ? { ownerType: "character", ownerCharacterId: resolvedHolderId, ownerName: resolvedHolderName ?? null } : {}),
              }
              : {}),
            ...(op.readerKnows !== undefined ? { readerKnows: op.readerKnows } : {}),
            ...(op.holderKnows !== undefined ? { holderKnows: op.holderKnows } : {}),
          },
        });
        if (updated.count !== 1) {
          throw new AppError(`道具/资源「${duplicate.name}」保存冲突，请重试。`, 409, { uiMessage: { key: "serviceErrors:conflictingChangesToTrySavingTheResourceAgain", params: { value: String(duplicate.name) } } });
        }
        continue;
      }
      await tx.characterResourceLedgerItem.create({
        data: {
          novelId,
          resourceKey: `book_edit_res_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          name,
          summary: op.summary.trim() || name,
          resourceType: op.resourceType ?? "clue",
          narrativeFunction: op.narrativeFunction ?? "clue",
          ownerType: resolvedHolderId ? "character" : "unknown",
          ownerCharacterId: resolvedHolderId ?? null,
          ownerName: resolvedHolderName ?? null,
          holderCharacterId: resolvedHolderId ?? null,
          holderCharacterName: resolvedHolderName ?? null,
          status: op.status ?? "available",
          readerKnows: op.readerKnows ?? true,
          holderKnows: op.holderKnows ?? true,
          knownByCharacterIdsJson: JSON.stringify(resolvedHolderId ? [resolvedHolderId] : []),
          constraintsJson: JSON.stringify([]),
          riskSignalsJson: JSON.stringify([]),
          sourceRefsJson: JSON.stringify([{ kind: "manual", refLabel: "AI 改书助手补录" }]),
          evidenceJson: JSON.stringify([]),
          confidence: 1,
        },
      });
    }
  }
}
