import { readOutlinePayoffPlans } from "../../modules/planning/outline/payoffs";
import { resolveOutlinePayoffSource } from "./sources/outlinePayoffSources";
import { assertOutlineReference } from "../../modules/planning/outline/constraints";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {payoffLedgerReadOnly} from "./readScope";
import {isDemoSandbox} from "../../platform/deployment/demo/config";
import type { AuditReport, OpenConflict, PayoffLedgerResponse } from "@ai-novel/shared/types/novel";
import type { PayoffLedgerItem, PayoffLedgerStatus } from "@ai-novel/shared/types/payoffLedger";
import { prisma } from "../../db/prisma";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { payoffLedgerSyncPrompt, outlinePayoffLedgerSyncPrompt } from "../../prompting/prompts/payoff/payoffLedgerSync.prompts";
import {
  appendStaleRiskSignal,
  applyDeterministicOverdueStatus,
  buildPayoffLedgerResponse,
  buildSyntheticPayoffIssues,
  clearStaleRiskSignal,
  dedupeRiskSignals,
  mapPayoffLedgerRow,
  mergePreservedBookContractSourceRefs,
  preserveTerminalPaidOffStatus,
  resolveEffectivePayoffWindow,
  resolvePayoffLedgerSyncLedgerKey,
  sanitizePayoffLedgerSyncItem,
  serializeLedgerJson,
} from "./payoffLedgerShared";
import {
  createNovelChapterReferenceLookup,
  normalizePayoffLedgerPromptChapterRefs,
} from "./payoffLedgerChapterRefs";
import { resolveSupersededBookContractLedgerKeys } from "./domain/payoffLedgerSourceLifecycle";
import { buildBookContractPayoffSources } from "./sources/bookContractPayoffSources";

interface PayoffLedgerSyncOptions {
  triggerReason?: string;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  chapterOrder?: number | null;
  sourceChapterId?: string | null;
}

interface PayoffLedgerReadOptions extends PayoffLedgerSyncOptions {
  /** Opt in to model-backed initialization. Ordinary reads must not start sync. */
  syncIfMissing?: boolean;
}

export type ResolvedPayoffProgress =
  | { kind: "known"; chapterOrder: number }
  | { kind: "zero" }
  | { kind: "unknown" };

function toProjectionChapterOrder(progress: ResolvedPayoffProgress): number | null {
  if (progress.kind === "known") {
    return progress.chapterOrder;
  }
  if (progress.kind === "zero") {
    return 0;
  }
  return null;
}

function compactText(value: string | null | undefined, fallback = "无"): string {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
  return normalized || fallback;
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

function normalizeConflict(row: {
  id: string;
  novelId: string;
  chapterId: string | null;
  sourceSnapshotId: string | null;
  sourceIssueId: string | null;
  sourceType: string;
  conflictType: string;
  conflictKey: string;
  title: string;
  summary: string;
  severity: string;
  status: string;
  evidenceJson: string | null;
  affectedCharacterIdsJson: string | null;
  resolutionHint: string | null;
  lastSeenChapterOrder: number | null;
  createdAt: Date;
  updatedAt: Date;
}): OpenConflict {
  return {
    id: row.id,
    novelId: row.novelId,
    chapterId: row.chapterId,
    sourceSnapshotId: row.sourceSnapshotId,
    sourceIssueId: row.sourceIssueId,
    sourceType: row.sourceType,
    conflictType: row.conflictType,
    conflictKey: row.conflictKey,
    title: row.title,
    summary: row.summary,
    severity: row.severity,
    status: row.status,
    evidenceJson: row.evidenceJson,
    affectedCharacterIdsJson: row.affectedCharacterIdsJson,
    resolutionHint: row.resolutionHint,
    lastSeenChapterOrder: row.lastSeenChapterOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function formatMajorPayoffs(rawPlanJson: string | null | undefined): string {
  const parsed = safeParseJson<{ major_payoffs?: unknown }>(rawPlanJson, {});
  const majorPayoffs = Array.isArray(parsed.major_payoffs)
    ? parsed.major_payoffs.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  return majorPayoffs.length > 0
    ? majorPayoffs.map((item, index) => `${index + 1}. ${item}`).join("\n")
    : "无";
}

export class PayoffLedgerSyncService {
  constructor(private readonly readOutlinePlans = (novelId: string) => readOutlinePayoffPlans(prisma, novelId)) {}
  private async getResolvedChapterOrder(novelId: string, options: PayoffLedgerSyncOptions): Promise<number | null> {
    if (typeof options.chapterOrder === "number" && Number.isFinite(options.chapterOrder)) {
      return options.chapterOrder;
    }
    if (options.sourceChapterId) {
      const sourceChapter = await prisma.chapter.findFirst({
        where: { id: options.sourceChapterId, novelId },
        select: { order: true },
      });
      if (sourceChapter) {
        return sourceChapter.order;
      }
    }
    return this.resolveEffectiveChapterOrderForRead(novelId, null);
  }

  private async loadLedgerRows(novelId: string) {
    return prisma.payoffLedgerItem.findMany({
      where: { novelId },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    });
  }

  private async buildSyncPromptInput(novelId: string, options: PayoffLedgerSyncOptions) {
    const chapterOrder = await this.getResolvedChapterOrder(novelId, options);
    const [novel, volumeRows, snapshot, openConflicts, recentAuditReports] = await Promise.all([
      prisma.novel.findUnique({
        where: { id: novelId },
        select: {
          id: true,
          title: true,
          storyMacroPlan: {
            select: {
              decompositionJson: true,
            },
          },
          bookContract: {
            select: {
              chapter3Payoff: true,
              chapter10Payoff: true,
              chapter30Payoff: true,
            },
          },
        },
      }),
      prisma.volumePlan.findMany({
        where: { novelId },
        orderBy: { sortOrder: "asc" },
        include: {
          chapters: {
            orderBy: { chapterOrder: "asc" },
            select: {
              id: true,
              chapterOrder: true,
              title: true,
              summary: true,
              payoffRefsJson: true,
            },
          },
        },
      }),
      prisma.storyStateSnapshot.findFirst({
        where: { novelId },
        orderBy: { createdAt: "desc" },
        include: {
          sourceChapter: {
            select: {
              id: true,
              order: true,
              title: true,
            },
          },
          foreshadowStates: true,
        },
      }),
      prisma.openConflict.findMany({
        where: {
          novelId,
          status: "open",
        },
        orderBy: [{ updatedAt: "desc" }],
        take: 8,
      }),
      prisma.auditReport.findMany({
        where: { novelId, auditType: "plot" },
        orderBy: [{ createdAt: "desc" }],
        take: 4,
        include: {
          issues: {
            where: { status: "open" },
            orderBy: { createdAt: "desc" },
          },
        },
      }),
    ]);

    if (!novel) {
      throw new Error("小说不存在。");
    }

    const activeVolume = typeof chapterOrder === "number"
      ? volumeRows.find((volume) => volume.chapters.some((chapter) => chapter.chapterOrder === chapterOrder))
      : volumeRows.at(-1) ?? null;

    const activeVolumeSummary = activeVolume
      ? [
          `当前卷：第${activeVolume.sortOrder}卷《${activeVolume.title}》`,
          `卷摘要：${compactText(activeVolume.summary)}`,
          `卷 open payoffs：${safeParseJson<string[]>(activeVolume.openPayoffsJson, []).join("；") || "无"}`,
          activeVolume.chapters.length > 0
            ? `卷章节范围：${activeVolume.chapters[0]?.chapterOrder ?? "-"}-${activeVolume.chapters[activeVolume.chapters.length - 1]?.chapterOrder ?? "-"}`
            : "卷章节范围：无",
        ].join("\n")
      : `当前暂无激活卷窗口。${volumeRows.length > 0 ? `已有卷：${volumeRows.map((item) => `第${item.sortOrder}卷《${item.title}》`).join("；")}` : ""}`;

    const latestChapterContext = [
      typeof chapterOrder === "number" ? `当前章节序号：第${chapterOrder}章` : "当前章节序号：未知",
      snapshot?.sourceChapter
        ? `最新状态快照来源：第${snapshot.sourceChapter.order}章《${snapshot.sourceChapter.title}》`
        : "最新状态快照来源：无",
      snapshot?.summary ? `状态快照摘要：${snapshot.summary}` : "",
    ].filter(Boolean).join("\n");

    const openPayoffsText = volumeRows.length > 0
      ? volumeRows.map((volume) => {
          const openPayoffs = safeParseJson<string[]>(volume.openPayoffsJson, []);
          if (openPayoffs.length === 0) {
            return "";
          }
          return `【第${volume.sortOrder}卷 ${volume.title}】 ${openPayoffs.map((item) => compactText(item, "无")).join("；")}`;
        }).filter(Boolean).join("\n\n") || "无"
      : "无";

    const chapterPayoffRefsText = volumeRows.flatMap((volume) => volume.chapters.map((chapter) => {
      const refs = safeParseJson<string[]>(chapter.payoffRefsJson, []);
      if (refs.length === 0) {
        return "";
      }
      return `第${chapter.chapterOrder}章《${chapter.title}》 | ${refs.map((item) => compactText(item, "无")).join("；")}`;
    })).filter(Boolean).join("\n\n") || "无";

    const foreshadowStatesText = snapshot?.foreshadowStates.length
      ? snapshot.foreshadowStates.map((item) => (
        [
          `标题：${item.title}`,
          `状态：${compactText(item.status)}`,
          item.summary ? `摘要：${item.summary}` : "",
          item.setupChapterId ? `setupChapterId：${item.setupChapterId}` : "",
          item.payoffChapterId ? `payoffChapterId：${item.payoffChapterId}` : "",
        ].filter(Boolean).join(" | ")
      )).join("\n")
      : "无";

    const payoffConflictsText = openConflicts.length > 0
      ? openConflicts.map((row) => {
          const conflict = normalizeConflict(row);
          return [
            `${conflict.conflictType}/${conflict.severity}：${conflict.title}`,
            compactText(conflict.summary),
            conflict.resolutionHint ? `修复建议：${compactText(conflict.resolutionHint)}` : "",
          ].filter(Boolean).join(" | ");
        }).join("\n")
      : "无";

    const payoffAuditIssuesText = recentAuditReports.length > 0
      ? recentAuditReports.flatMap((report) => report.issues.map((issue) => (
        `${issue.code} (${issue.severity})：${compactText(issue.description)} | 证据：${compactText(issue.evidence)}`
      ))).join("\n") || "无"
      : "无";

    return {
      chapterOrder,
      latestSnapshotId: snapshot?.id ?? null,
      promptInput: {
        novelTitle: novel.title,
        bookContractPayoffs: buildBookContractPayoffSources(novel.bookContract),
        activeVolumeSummary,
        latestChapterContext,
        majorPayoffsText: formatMajorPayoffs(novel.storyMacroPlan?.decompositionJson),
        openPayoffsText,
        chapterPayoffRefsText,
        foreshadowStatesText,
        payoffConflictsText,
        payoffAuditIssuesText,
      },
    };
  }

  private async resolveEffectiveProgressForRead(
    novelId: string,
    explicitChapterOrder?: number | null,
  ): Promise<ResolvedPayoffProgress> {
    if (typeof explicitChapterOrder === "number" && Number.isFinite(explicitChapterOrder)) {
      return explicitChapterOrder <= 0
        ? { kind: "zero" }
        : { kind: "known", chapterOrder: explicitChapterOrder };
    }
    const batchSize = 20;
    let cursorOrder: number | null = null;
    while (true) {
      const batch: Array<{ order: number; content: string | null }> = await prisma.chapter.findMany({
        where: {
          novelId,
          content: {
            not: "",
          },
          ...(cursorOrder !== null ? { order: { lt: cursorOrder } } : {}),
        },
        orderBy: {
          order: "desc",
        },
        take: cursorOrder === null ? 1 : batchSize,
        select: {
          order: true,
          content: true,
        },
      });
      if (batch.length === 0) {
        return { kind: "zero" };
      }
      const latestWritten = batch.find((row) => Boolean(row.content?.trim()));
      if (latestWritten) {
        return { kind: "known", chapterOrder: latestWritten.order };
      }
      const lastOrder = batch[batch.length - 1]!.order;
      if (cursorOrder !== null && lastOrder >= cursorOrder) {
        return { kind: "zero" };
      }
      cursorOrder = lastOrder;
    }
  }

  private async resolveEffectiveChapterOrderForRead(
    novelId: string,
    explicitChapterOrder?: number | null,
  ): Promise<number | null> {
    const progress = await this.resolveEffectiveProgressForRead(novelId, explicitChapterOrder);
    return progress.kind === "known" ? progress.chapterOrder : null;
  }

  private async reconcileZeroProgressLedgerAndConflicts(
    novelId: string,
    existingRows: Awaited<ReturnType<PayoffLedgerSyncService["loadLedgerRows"]>>,
  ): Promise<PayoffLedgerItem[]> {
    if (existingRows.length === 0) {
      return [];
    }
    const now = new Date();
    const refreshedRows = await prisma.$transaction(async (tx) => {
      const latestRows = await tx.payoffLedgerItem.findMany({
        where: { novelId },
        orderBy: [{ updatedAt: "desc" }],
      });
      if (latestRows.length === 0) {
        return latestRows;
      }
      const nonOverdueConflictKeys: string[] = [];
      for (const row of latestRows) {
        if (row.currentStatus === "paid_off" || row.currentStatus === "failed") {
          continue;
        }
        const reconciled = applyDeterministicOverdueStatus({
          currentStatus: row.currentStatus as PayoffLedgerStatus,
          targetEndChapterOrder: row.targetEndChapterOrder,
          statusReason: row.statusReason,
        }, 0);
        if (reconciled.currentStatus !== row.currentStatus) {
          const updated = await tx.payoffLedgerItem.updateMany({
            where: {
              id: row.id,
              novelId,
              currentStatus: row.currentStatus,
              updatedAt: row.updatedAt,
            },
            data: {
              currentStatus: reconciled.currentStatus,
              statusReason: reconciled.statusReason ?? null,
              updatedAt: now,
            },
          });
          if (updated.count === 1 && reconciled.currentStatus !== "overdue") {
            nonOverdueConflictKeys.push(`payoff:${row.ledgerKey}:payoff_overdue`);
          }
        } else if (reconciled.currentStatus !== "overdue") {
          nonOverdueConflictKeys.push(`payoff:${row.ledgerKey}:payoff_overdue`);
        }
      }
      if (nonOverdueConflictKeys.length > 0) {
        await tx.openConflict.updateMany({
          where: {
            novelId,
            sourceType: "payoff_ledger",
            conflictType: "payoff_overdue",
            status: "open",
            conflictKey: {
              in: nonOverdueConflictKeys,
            },
          },
          data: {
            status: "resolved",
          },
        });
      }
      return tx.payoffLedgerItem.findMany({
        where: { novelId },
        orderBy: [{ updatedAt: "desc" }],
      });
    });

    return refreshedRows.map(mapPayoffLedgerRow);
  }

  private async syncLedgerOpenConflicts(
    novelId: string,
    items: PayoffLedgerItem[],
    chapterOrder?: number | null,
  ): Promise<void> {
    const syntheticIssues = buildSyntheticPayoffIssues(items, chapterOrder);
    const activeConflictKeys = syntheticIssues.map((issue) => `payoff:${issue.ledgerKey}:${issue.code}`);

    await prisma.$transaction(async (tx) => {
      await tx.openConflict.updateMany({
        where: {
          novelId,
          sourceType: "payoff_ledger",
          status: "open",
          conflictKey: {
            notIn: activeConflictKeys,
          },
        },
        data: {
          status: "resolved",
          ...(typeof chapterOrder === "number" ? { lastSeenChapterOrder: chapterOrder } : {}),
        },
      });

      for (const issue of syntheticIssues) {
        const ledgerItem = items.find((item) => item.ledgerKey === issue.ledgerKey);
        const conflictKey = `payoff:${issue.ledgerKey}:${issue.code}`;
        const data = {
          chapterId: ledgerItem?.lastTouchedChapterId ?? ledgerItem?.setupChapterId ?? ledgerItem?.payoffChapterId ?? null,
          sourceSnapshotId: ledgerItem?.lastSnapshotId ?? null,
          sourceIssueId: null,
          conflictType: issue.code,
          title: `payoff/${issue.code}`,
          summary: issue.description,
          severity: issue.severity,
          status: "open",
          evidenceJson: JSON.stringify([issue.evidence]),
          affectedCharacterIdsJson: JSON.stringify([]),
          resolutionHint: issue.fixSuggestion,
          lastSeenChapterOrder: ledgerItem?.lastTouchedChapterOrder ?? ledgerItem?.targetEndChapterOrder ?? null,
        };
        const updated = await tx.openConflict.updateMany({
          where: {
            novelId,
            sourceType: "payoff_ledger",
            conflictKey,
          },
          data,
        });
        if (updated.count === 0) {
          await tx.openConflict.create({
            data: {
              novelId,
              sourceType: "payoff_ledger",
              conflictKey,
              ...data,
            },
          });
        }
      }
    });
  }

  async getPayoffLedger(novelId: string, options: PayoffLedgerReadOptions = {}): Promise<PayoffLedgerResponse> {
    const outline = await this.readOutlinePlans(novelId);
    let rows = await this.loadLedgerRows(novelId);
    if (options.syncIfMissing === true && !outline && rows.length === 0 && !payoffLedgerReadOnly() && !isDemoSandbox()) {
      try {
        const synced = await this.syncLedger(novelId, options);
        return synced;
      } catch {
        rows = await this.loadLedgerRows(novelId);
      }
    }
    const progress = await this.resolveEffectiveProgressForRead(novelId, options.chapterOrder);
    return {...buildPayoffLedgerResponse(rows.map(mapPayoffLedgerRow), toProjectionChapterOrder(progress)), ...(outline ? {plans: outline.plans} : {})};
  }

  async syncLedger(novelId: string, options: PayoffLedgerSyncOptions = {}): Promise<PayoffLedgerResponse> {
    const existingRows = await this.loadLedgerRows(novelId);
    let resolvedProgress: ResolvedPayoffProgress = (
      typeof options.chapterOrder === "number" && Number.isFinite(options.chapterOrder)
        ? (options.chapterOrder <= 0 ? { kind: "zero" } : { kind: "known", chapterOrder: options.chapterOrder })
        : { kind: "unknown" }
    );
    try {
      const { promptInput: basePromptInput, chapterOrder, latestSnapshotId } = await this.buildSyncPromptInput(novelId, options);
      resolvedProgress = chapterOrder == null || chapterOrder <= 0
        ? { kind: "zero" }
        : { kind: "known", chapterOrder };
      const progressChapterOrder = toProjectionChapterOrder(resolvedProgress);
      const outline = await this.readOutlinePlans(novelId);
      const promptInput = {...basePromptInput, ...(outline ? {outlinePlans: outline.plans, writtenChapterEvidence: [] as Array<{id: string; order: number; content: string | null}>} : {})};
      const writtenChapters = outline ? await prisma.chapter.findMany({where: {novelId, content: {not: ""}}, select: {id: true, order: true, content: true}}) : [];
      if (outline && !writtenChapters.some(c => c.content?.trim())) {
        const reconciledItems = await this.reconcileZeroProgressLedgerAndConflicts(novelId, existingRows);
        return {...buildPayoffLedgerResponse(reconciledItems, 0), plans: outline.plans};
      }
      if (outline) promptInput.writtenChapterEvidence = writtenChapters.filter(c => chapterOrder == null || c.order <= chapterOrder).sort((a,b) => b.order-a.order).slice(0,2);
      const result = await runStructuredPrompt({
        asset: outline ? outlinePayoffLedgerSyncPrompt : payoffLedgerSyncPrompt,
        promptInput,
        options: {
          provider: options.provider,
          model: options.model,
          temperature: options.temperature ?? 0.2,
          novelId,
          chapterId: options.sourceChapterId ?? undefined,
          stage: options.sourceChapterId ? "payoff_ledger_reconcile" : "payoff_ledger_planning",
          triggerReason: options.triggerReason,
        },
      });
      const now = new Date();
      const bookContractPayoffs = promptInput.bookContractPayoffs ?? [];
      const resolvedItemsByKey = new Map<string, typeof result.output.items[number]>();
      for (const rawItem of result.output.items) {
        const planned = resolveOutlinePayoffSource(rawItem, outline?.plans ?? [], writtenChapters, chapterOrder);
        const ledgerKey = planned?.ledgerKey ?? resolvePayoffLedgerSyncLedgerKey(rawItem, existingRows.filter(row => !row.ledgerKey.startsWith("outline:")));
        if (planned && resolvedItemsByKey.has(ledgerKey)) throw new Error("同一计划伏笔的实际结果重复。");
        const previousRow = existingRows.find((row) => row.ledgerKey === ledgerKey);
        const previousSourceRefs = previousRow ? safeParseJson(previousRow.sourceRefsJson, []) : [];
        const mergedSourceRefs = mergePreservedBookContractSourceRefs(rawItem.sourceRefs, previousSourceRefs, bookContractPayoffs);
        const effectiveWindow = resolveEffectivePayoffWindow({
          targetStartChapterOrder: rawItem.targetStartChapterOrder,
          targetEndChapterOrder: rawItem.targetEndChapterOrder,
          sourceRefs: mergedSourceRefs,
          bookContractPayoffs,
          outlinePayoffChapterOrders: planned?.payoffChapterOrders,
          previous: previousRow,
        });
        const sanitizedItem = preserveTerminalPaidOffStatus(
          applyDeterministicOverdueStatus(
            sanitizePayoffLedgerSyncItem({
              ...rawItem,
              sourceRefs: mergedSourceRefs,
              targetStartChapterOrder: effectiveWindow.targetStartChapterOrder,
              targetEndChapterOrder: effectiveWindow.targetEndChapterOrder,
            }),
            progressChapterOrder,
          ),
          previousRow,
        );
        resolvedItemsByKey.set(ledgerKey, {
          ...sanitizedItem,
          ledgerKey,
        });
      }
      const resolvedItems = Array.from(resolvedItemsByKey.values());
      const outputByKey = new Map(resolvedItems.map((item) => [item.ledgerKey, item]));
      const supersededBookContractLedgerKeys = resolveSupersededBookContractLedgerKeys({
        activeBookContractRefIds: (promptInput.bookContractPayoffs ?? []).map((item) => item.refId),
        existingItems: existingRows.map((row) => ({
          ledgerKey: row.ledgerKey,
          currentStatus: row.currentStatus,
          sourceRefs: safeParseJson(row.sourceRefsJson, []),
        })),
        resolvedItems: resolvedItems.map((item) => ({
          ledgerKey: item.ledgerKey,
          sourceRefs: item.sourceRefs,
        })),
      });
      const chapterLookup = createNovelChapterReferenceLookup(await prisma.chapter.findMany({
        where: { novelId },
        select: {
          id: true,
          order: true,
        },
      }));

      await prisma.$transaction(async (tx) => {
        const links = new Map<string,string>();
        if (outline) await assertOutlineReference(tx, novelId, {bindingId: outline.binding.id, revisionId: outline.binding.revisionId, sourceDocumentHash: outline.binding.sourceDocumentHash, policyVersion: outline.binding.policyVersion});
        for (const item of resolvedItems) {
          const plan = outline?.plans.find(p => p.ledgerKey === item.ledgerKey);
          if (plan) {
            const currentChapters = await tx.chapter.findMany({where: {novelId}, select: {id: true, order: true, content: true}});
            resolveOutlinePayoffSource(item, outline!.plans, currentChapters, chapterOrder);
          }
          const previous = existingRows.find((row) => row.ledgerKey === item.ledgerKey);
          const normalizedChapterRefs = normalizePayoffLedgerPromptChapterRefs({
            item,
            previous,
            lookup: chapterLookup,
            currentChapterOrder: chapterOrder,
            sourceChapterId: options.sourceChapterId,
          });
          const riskSignals = clearStaleRiskSignal(dedupeRiskSignals(item.riskSignals.map((signal) => ({
            code: signal.code,
            severity: signal.severity,
            summary: signal.summary,
          }))));
          const payoffChapterId = previous?.currentStatus === "paid_off" && previous.payoffChapterId
            ? previous.payoffChapterId
            : normalizedChapterRefs.payoffChapterId;
          const savedItem = await tx.payoffLedgerItem.upsert({
            where: {
              novelId_ledgerKey: {
                novelId,
                ledgerKey: item.ledgerKey,
              },
            },
            create: {
              novelId,
              ledgerKey: item.ledgerKey,
              title: item.title,
              summary: item.summary,
              scopeType: item.scopeType,
              currentStatus: item.currentStatus,
              targetStartChapterOrder: item.targetStartChapterOrder ?? null,
              targetEndChapterOrder: item.targetEndChapterOrder ?? null,
              firstSeenChapterOrder: item.firstSeenChapterOrder ?? null,
              lastTouchedChapterOrder: item.lastTouchedChapterOrder ?? null,
              lastTouchedChapterId: normalizedChapterRefs.lastTouchedChapterId,
              setupChapterId: normalizedChapterRefs.setupChapterId,
              payoffChapterId,
              lastSnapshotId: latestSnapshotId ?? previous?.lastSnapshotId ?? null,
              sourceRefsJson: serializeLedgerJson(normalizedChapterRefs.sourceRefs),
              evidenceJson: serializeLedgerJson(normalizedChapterRefs.evidence),
              riskSignalsJson: serializeLedgerJson(riskSignals),
              statusReason: item.statusReason?.trim() || null,
              confidence: item.confidence ?? null,
              updatedAt: now,
            },
            update: {
              title: item.title,
              summary: item.summary,
              scopeType: item.scopeType,
              currentStatus: item.currentStatus,
              targetStartChapterOrder: item.targetStartChapterOrder ?? null,
              targetEndChapterOrder: item.targetEndChapterOrder ?? null,
              firstSeenChapterOrder: item.firstSeenChapterOrder ?? previous?.firstSeenChapterOrder ?? null,
              lastTouchedChapterOrder: item.lastTouchedChapterOrder ?? previous?.lastTouchedChapterOrder ?? null,
              lastTouchedChapterId: normalizedChapterRefs.lastTouchedChapterId,
              setupChapterId: normalizedChapterRefs.setupChapterId,
              payoffChapterId,
              lastSnapshotId: latestSnapshotId ?? previous?.lastSnapshotId ?? null,
              sourceRefsJson: serializeLedgerJson(normalizedChapterRefs.sourceRefs),
              evidenceJson: serializeLedgerJson(normalizedChapterRefs.evidence),
              riskSignalsJson: serializeLedgerJson(riskSignals),
              statusReason: item.statusReason?.trim() || null,
              confidence: item.confidence ?? null,
              updatedAt: now,
            },
          });
          if (plan) links.set(plan.ledgerKey, savedItem.id);
        }
        if (outline && links.size) {
          const mapping = {...outline.mapping, payoffs: outline.mapping.payoffs.map(p => links.has(p.ledgerKey) ? {...p, ledgerItemId: links.get(p.ledgerKey)!} : p)};
          const updated = await tx.outlineBookBinding.updateMany({where: {id: outline.binding.id, policyVersion: outline.binding.policyVersion, mappingJson: outline.binding.mappingJson}, data: {mappingJson: JSON.stringify(mapping)}});
          if (updated.count !== 1) throw new Error("伏笔计划来源在对账期间变化，请重试。");
        }

        for (const row of existingRows) {
          if (supersededBookContractLedgerKeys.has(row.ledgerKey)) {
            const riskSignals = dedupeRiskSignals([
              ...clearStaleRiskSignal(safeParseJson(row.riskSignalsJson, [])),
              {
                code: "source_superseded",
                severity: "low",
                summary: "Book Contract 阶段回报已修改或移除，这条旧承诺已退出当前执行义务。",
                stale: true,
              },
            ]);
            await tx.payoffLedgerItem.update({
              where: { id: row.id },
              data: {
                currentStatus: "failed",
                riskSignalsJson: serializeLedgerJson(riskSignals),
                statusReason: "Book Contract 来源已被新的阶段回报替换或移除。",
                updatedAt: now,
              },
            });
            continue;
          }
          if (
            outputByKey.has(row.ledgerKey)
            || row.currentStatus === "paid_off"
            || row.currentStatus === "failed"
          ) {
            continue;
          }
          const staleSignals = appendStaleRiskSignal(
            safeParseJson(row.riskSignalsJson, [] as Array<{ code: string; severity: "low" | "medium" | "high" | "critical"; summary: string; stale?: boolean }>),
            "本轮 AI 对账没有再次命中这条伏笔，已保留旧账本并标记为 stale，等待下一次同步确认。",
          );
          const reconciledExisting = applyDeterministicOverdueStatus({
            currentStatus: row.currentStatus as PayoffLedgerStatus,
            targetEndChapterOrder: row.targetEndChapterOrder,
            statusReason: row.statusReason,
          }, progressChapterOrder);
          await tx.payoffLedgerItem.update({
            where: { id: row.id },
            data: {
              ...(reconciledExisting.currentStatus !== row.currentStatus
                ? {
                    currentStatus: reconciledExisting.currentStatus,
                    statusReason: reconciledExisting.statusReason,
                  }
                : {}),
              riskSignalsJson: serializeLedgerJson(staleSignals),
              updatedAt: now,
            },
          });
        }
      });

      const rows = await this.loadLedgerRows(novelId);
      const items = rows.map(mapPayoffLedgerRow);
      await this.syncLedgerOpenConflicts(novelId, items, progressChapterOrder);
      return {...buildPayoffLedgerResponse(items, progressChapterOrder), ...(outline ? {plans: (await readOutlinePayoffPlans(prisma, novelId))!.plans} : {})};
    } catch (error) {
      console.warn("[payoff-ledger.sync] rejected", {novelId, code: error && typeof error === "object" && "code" in error ? error.code : "PAYOFF_SYNC_FAILED", errorName: error instanceof Error ? error.name : "unknown"});
      if (existingRows.length > 0) {
        const updatedRows = existingRows.map((row) => {
          const staleSignals = appendStaleRiskSignal(
            safeParseJson(row.riskSignalsJson, [] as Array<{ code: string; severity: "low" | "medium" | "high" | "critical"; summary: string; stale?: boolean }>),
            "伏笔账本同步失败，已保留上次成功结果。",
          );
          return {
            ...row,
            riskSignalsJson: serializeLedgerJson(staleSignals),
          };
        });
        await prisma.$transaction(async (tx) => {
          for (const row of updatedRows) {
            await tx.payoffLedgerItem.update({
              where: { id: row.id },
              data: {
                riskSignalsJson: row.riskSignalsJson,
              },
            });
          }
        }).catch(() => null);
        const fallbackProgress: ResolvedPayoffProgress = resolvedProgress.kind !== "unknown"
          ? resolvedProgress
          : await this.resolveEffectiveProgressForRead(novelId, options.chapterOrder)
              .catch((): ResolvedPayoffProgress => ({ kind: "unknown" }));
        return buildPayoffLedgerResponse(updatedRows.map(mapPayoffLedgerRow), toProjectionChapterOrder(fallbackProgress));
      }
      throw error;
    }
  }

  buildSyntheticAuditReports(novelId: string, chapterId: string, chapterOrder: number, ledger: PayoffLedgerResponse): AuditReport[] {
    const issues = buildSyntheticPayoffIssues(ledger.items, chapterOrder);
    if (issues.length === 0) {
      return [];
    }
    const reportId = `payoff-ledger:${novelId}:${chapterId}`;
    const now = new Date().toISOString();
    return [{
      id: reportId,
      novelId,
      chapterId,
      auditType: "plot",
      overallScore: null,
      summary: "系统根据伏笔账本补充了需要继续跟踪的兑现风险。",
      legacyScoreJson: null,
      issues: issues.map((issue) => ({
        id: `${reportId}:${issue.ledgerKey}:${issue.code}`,
        reportId,
        auditType: "plot",
        severity: issue.severity,
        code: issue.code,
        description: issue.description,
        evidence: issue.evidence,
        fixSuggestion: issue.fixSuggestion,
        status: "open",
        createdAt: now,
        updatedAt: now,
      })),
      createdAt: now,
      updatedAt: now,
    }];
  }
}

export const payoffLedgerSyncService = new PayoffLedgerSyncService();
