import type { PrismaClient } from "@prisma/client";
import type {
  AssistantKind,
  AssistantSessionCleanupCandidate,
  AssistantSessionCleanupInput,
  AssistantSessionCleanupResult,
  AssistantSessionProtectionReason,
  AssistantSessionRetentionPolicy,
  AssistantSessionSummary,
} from "@ai-novel/shared/types/assistantEnhancements";
import {
  DEFAULT_ASSISTANT_SESSION_ID,
  createDefaultAssistantContextConfig,
} from "@ai-novel/shared/types/assistantEnhancements";
import { prisma } from "../../db/prisma";
import { AppError } from "../../middleware/errorHandler";
import { readQueuedBookEditBatches } from "../../app/director/bookEditAgent/deferredQueue";
import { parseOpeningTurnPayload } from "../../app/director/bookOpeningAgent/brief";
import { bookOpeningTrialScopeKey } from "../../app/director/bookOpeningAgent/trial";
import {
  buildAssistantScopeKey,
  buildAssistantScopePrefix,
  parseAssistantScopeKey,
} from "./scopes";
import { AssistantSessionStore, type AssistantSessionMeta } from "./store";

export function isSessionProtectedFromAutoCleanup(
  session: Pick<AssistantSessionSummary, "protectionReason">,
  keepLaunchedOpeningSessions: boolean,
): boolean {
  if (!session.protectionReason) return false;
  if (session.protectionReason === "launched_book") {
    return keepLaunchedOpeningSessions;
  }
  return true;
}

export async function collectProtectedBookEditTurnIds(
  db: PrismaClient,
  novelId: string,
): Promise<Set<string>> {
  const batches = await readQueuedBookEditBatches(novelId, db);
  return new Set(
    batches
      .filter((batch) => batch.status === "queued")
      .map((batch) => batch.turnId),
  );
}

export async function collectPendingOutlineProposalIds(
  db: PrismaClient,
  projectId: string,
): Promise<Set<string>> {
  const rows = await db.outlineProposal.findMany({
    where: { projectId, status: "pending", kind: { in: ["edit", "initial_generation"] } },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

export async function loadAssistantSessionSummaries(
  db: PrismaClient,
  filter?: { assistantKind?: AssistantKind; resourceId?: string },
): Promise<AssistantSessionSummary[]> {
  const store = new AssistantSessionStore(db);
  const scopePrefix = filter?.assistantKind
    ? buildAssistantScopePrefix(filter.assistantKind, filter.resourceId)
    : undefined;

  const [turnRows, metaMap] = await Promise.all([
    db.agentConversationTurn.findMany({
      where: scopePrefix ? { scopeKey: { startsWith: scopePrefix } } : undefined,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        scopeKey: true,
        requestText: true,
        status: true,
        resultId: true,
        resultPayloadJson: true,
        createdAt: true,
      },
    }),
    store.listSessionMetaByPrefix(scopePrefix ?? "["),
  ]);

  const grouped = new Map<string, {
    assistantKind: AssistantKind;
    resourceId: string;
    sessionId: string;
    turnCount: number;
    hasRunningTurn: boolean;
    latestRow: (typeof turnRows)[number];
    earliestAt: Date;
    firstRequestText: string;
    launchedNovelId: string | null;
    launchedTitle: string | null;
    readyToLaunch: boolean;
    briefTitle: string | null;
    briefLogline: string | null;
    referenceBookTitle: string | null;
    resultIds: string[];
    turnIds: string[];
  }>();

  for (const row of turnRows) {
    const parsed = parseAssistantScopeKey(row.scopeKey);
    if (!parsed) continue;
    if (filter?.assistantKind && parsed.assistantKind !== filter.assistantKind) continue;
    if (filter?.resourceId && parsed.assistantKind !== "book_opening" && parsed.resourceId !== filter.resourceId) {
      continue;
    }

    const openingPayload = parsed.assistantKind === "book_opening"
      ? parseOpeningTurnPayload(row.resultPayloadJson)
      : null;

    const existing = grouped.get(row.scopeKey);
    if (!existing) {
      grouped.set(row.scopeKey, {
        assistantKind: parsed.assistantKind,
        resourceId: parsed.resourceId,
        sessionId: parsed.sessionId,
        turnCount: 1,
        hasRunningTurn: row.status === "running",
        latestRow: row,
        earliestAt: row.createdAt,
        firstRequestText: row.requestText,
        launchedNovelId: openingPayload?.launchedNovelId ?? null,
        launchedTitle: openingPayload?.launchedTitle ?? null,
        readyToLaunch: Boolean(openingPayload?.readyToLaunch),
        briefTitle: openingPayload?.brief.workingTitle?.trim() || null,
        briefLogline: openingPayload?.brief.logline?.trim() || null,
        referenceBookTitle: openingPayload?.brief.referenceBookTitle?.trim() || null,
        resultIds: row.resultId ? [row.resultId] : [],
        turnIds: [row.id],
      });
    } else {
      existing.turnCount += 1;
      existing.hasRunningTurn = existing.hasRunningTurn || row.status === "running";
      existing.earliestAt = row.createdAt;
      existing.firstRequestText = row.requestText;
      if (row.resultId) existing.resultIds.push(row.resultId);
      existing.turnIds.push(row.id);
      if (openingPayload) {
        if (!existing.launchedNovelId && openingPayload.launchedNovelId) {
          existing.launchedNovelId = openingPayload.launchedNovelId;
          existing.launchedTitle = openingPayload.launchedTitle ?? null;
        }
        if (!existing.briefTitle && openingPayload.brief.workingTitle?.trim()) {
          existing.briefTitle = openingPayload.brief.workingTitle.trim();
        }
        if (!existing.briefLogline && openingPayload.brief.logline?.trim()) {
          existing.briefLogline = openingPayload.brief.logline.trim();
        }
        if (!existing.referenceBookTitle && openingPayload.brief.referenceBookTitle?.trim()) {
          existing.referenceBookTitle = openingPayload.brief.referenceBookTitle.trim();
        }
        if (!existing.readyToLaunch && openingPayload.readyToLaunch) {
          existing.readyToLaunch = true;
        }
      }
    }
  }

  const allScopeKeys = new Set<string>(grouped.keys());
  for (const scopeKey of metaMap.keys()) {
    const parsed = parseAssistantScopeKey(scopeKey);
    if (!parsed) continue;
    if (filter?.assistantKind && parsed.assistantKind !== filter.assistantKind) continue;
    if (filter?.resourceId && parsed.assistantKind !== "book_opening" && parsed.resourceId !== filter.resourceId) {
      continue;
    }
    allScopeKeys.add(scopeKey);
  }

  const bookEditNovels = new Set<string>();
  const outlineProjects = new Set<string>();
  for (const scopeKey of allScopeKeys) {
    const parsed = parseAssistantScopeKey(scopeKey);
    if (!parsed) continue;
    if (parsed.assistantKind === "book_edit") bookEditNovels.add(parsed.resourceId);
    if (parsed.assistantKind === "outline_workbench") outlineProjects.add(parsed.resourceId);
  }

  const queuedByNovel = new Map<string, Set<string>>();
  await Promise.all(
    Array.from(bookEditNovels).map(async (novelId) => {
      queuedByNovel.set(novelId, await collectProtectedBookEditTurnIds(db, novelId));
    }),
  );

  const pendingProposalsByProject = new Map<string, Set<string>>();
  await Promise.all(
    Array.from(outlineProjects).map(async (projectId) => {
      pendingProposalsByProject.set(projectId, await collectPendingOutlineProposalIds(db, projectId));
    }),
  );

  const summaries: AssistantSessionSummary[] = [];
  for (const scopeKey of allScopeKeys) {
    const parsed = parseAssistantScopeKey(scopeKey);
    if (!parsed) continue;
    const item = grouped.get(scopeKey);
    const meta: AssistantSessionMeta | undefined = metaMap.get(scopeKey);
    const isDefault = parsed.assistantKind !== "book_opening" && parsed.sessionId === DEFAULT_ASSISTANT_SESSION_ID;

    let protectionReason: AssistantSessionProtectionReason | null = null;
    if (item?.hasRunningTurn) {
      protectionReason = "running";
    } else if (parsed.assistantKind === "book_opening" && item?.launchedNovelId) {
      protectionReason = "launched_book";
    } else if (parsed.assistantKind === "book_edit" && item) {
      const queuedTurns = queuedByNovel.get(parsed.resourceId);
      if (queuedTurns && item.turnIds.some((turnId) => queuedTurns.has(turnId))) {
        protectionReason = "queued_edits";
      }
    } else if (parsed.assistantKind === "outline_workbench" && item) {
      const pendingIds = pendingProposalsByProject.get(parsed.resourceId);
      if (pendingIds && item.resultIds.some((resultId) => pendingIds.has(resultId))) {
        protectionReason = "pending_proposal";
      }
    }

    const customTitle = meta?.title ?? null;
    const derivedTitle = item?.launchedTitle
      || item?.briefTitle
      || item?.firstRequestText?.slice(0, 28)
      || null;
    const fallbackTitleKind: "default" | "new" | undefined = !customTitle && !derivedTitle
      ? (isDefault ? "default" : "new")
      : undefined;
    const fallbackTitle = derivedTitle || (isDefault ? "默认会话" : "新对话");
    const createdAt = item?.earliestAt.toISOString() ?? meta?.createdAt ?? new Date(0).toISOString();
    const updatedAt = item
      ? new Date(Math.max(item.latestRow.createdAt.getTime(), meta ? Date.parse(meta.updatedAt) || 0 : 0)).toISOString()
      : (meta?.updatedAt ?? new Date(0).toISOString());

    summaries.push({
      sessionId: parsed.sessionId,
      assistantKind: parsed.assistantKind,
      resourceId: parsed.resourceId,
      title: customTitle || fallbackTitle,
      customTitle,
      ...(fallbackTitleKind ? { fallbackTitleKind } : {}),
      previewText: item?.briefLogline || item?.latestRow.requestText.slice(0, 80) || "",
      turnCount: item?.turnCount ?? 0,
      createdAt,
      updatedAt,
      isDefault,
      hasRunningTurn: Boolean(item?.hasRunningTurn),
      hasCompressedSummary: Boolean(meta?.compressedSummary?.summaryText),
      compressedSummary: meta?.compressedSummary ?? null,
      contextConfig: meta?.contextConfig ?? createDefaultAssistantContextConfig(parsed.assistantKind),
      protectionReason,
      ...(parsed.assistantKind === "book_opening" ? {
        launchedNovelId: item?.launchedNovelId ?? null,
        readyToLaunch: Boolean(item?.readyToLaunch),
        referenceBookTitle: item?.referenceBookTitle ?? null,
      } : {}),
    });
  }

  return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.sessionId.localeCompare(b.sessionId));
}

export async function deleteAssistantSessionByScope(
  db: PrismaClient,
  kind: AssistantKind,
  resourceId: string,
  sessionId: string,
  options?: { force?: boolean },
): Promise<void> {
  const scopeKey = buildAssistantScopeKey(kind, resourceId, sessionId);
  const store = new AssistantSessionStore(db);
  const rows = await db.agentConversationTurn.findMany({
    where: { scopeKey },
    select: { id: true, status: true, resultId: true, resultPayloadJson: true },
  });

  if (rows.some((row) => row.status === "running")) {
    throw new AppError("当前会话仍有正在生成的回复，请先停止生成后再删除。", 409, {
      uiMessage: { key: "serviceErrors:assistantSessionDeleteRunning" },
    });
  }

  if (kind === "book_edit") {
    const queuedTurns = await collectProtectedBookEditTurnIds(db, resourceId);
    if (rows.some((row) => queuedTurns.has(row.id))) {
      throw new AppError("该会话包含尚未生效的安全边界排队修改，请先处理或取消队列后再删除。", 409, {
        uiMessage: { key: "serviceErrors:assistantSessionDeleteQueuedEdits" },
      });
    }
  }

  if (!options?.force) {
    if (kind === "book_opening" && rows.some((row) => Boolean(parseOpeningTurnPayload(row.resultPayloadJson)?.launchedNovelId))) {
      throw new AppError("该开书会话已立项生成作品，删除仅移除对话记录（不影响作品），请确认后强制删除。", 409, {
        uiMessage: { key: "serviceErrors:assistantSessionDeleteProtected" },
      });
    }
    if (kind === "outline_workbench") {
      const pendingIds = await collectPendingOutlineProposalIds(db, resourceId);
      if (rows.some((row) => row.resultId && pendingIds.has(row.resultId))) {
        throw new AppError("该会话关联了待确认的大纲提案，请确认后强制删除或先处理提案。", 409, {
          uiMessage: { key: "serviceErrors:assistantSessionDeleteProtected" },
        });
      }
    }
  }

  const trialScopeKey = kind === "book_opening" ? bookOpeningTrialScopeKey(sessionId) : null;
  const trialTurnIds = trialScopeKey
    ? (await db.agentConversationTurn.findMany({
      where: { scopeKey: trialScopeKey },
      select: { id: true },
    })).map((row) => row.id)
    : [];

  const allTurnIds = [...rows.map((row) => row.id), ...trialTurnIds];
  const deletedOutlineProposalIds = new Set<string>();
  if (kind === "outline_workbench") {
    for (const row of rows) {
      if (row.resultId) deletedOutlineProposalIds.add(row.resultId);
    }
    if (sessionId === DEFAULT_ASSISTANT_SESSION_ID) {
      const scopePrefix = buildAssistantScopePrefix("outline_workbench", resourceId);
      const [otherTurns, projectProposals] = await Promise.all([
        db.agentConversationTurn.findMany({
          where: {
            scopeKey: { startsWith: scopePrefix, not: scopeKey },
            resultId: { not: null },
          },
          select: { scopeKey: true, resultId: true },
        }),
        db.outlineProposal.findMany({
          where: { projectId: resourceId, kind: { in: ["edit", "initial_generation"] } },
          select: { id: true },
        }),
      ]);
      const referencedByOthers = new Set(
        otherTurns
          .filter((turn) => turn.scopeKey.startsWith(`${scopePrefix},`) && turn.resultId)
          .map((turn) => turn.resultId!),
      );
      for (const proposal of projectProposals) {
        if (!referencedByOthers.has(proposal.id)) {
          deletedOutlineProposalIds.add(proposal.id);
        }
      }
    }
  }

  await db.$transaction(async (tx) => {
    await tx.agentConversationTurn.deleteMany({ where: { scopeKey } });
    if (trialScopeKey) {
      await tx.agentConversationTurn.deleteMany({ where: { scopeKey: trialScopeKey } });
    }
  });
  if (deletedOutlineProposalIds.size > 0) {
    await store.addDeletedOutlineProposalIds(resourceId, Array.from(deletedOutlineProposalIds));
  }
  await store.deleteSessionMeta(scopeKey);
  await store.deleteTurnAttachments(allTurnIds);
}

export async function runAssistantSessionCleanup(
  db: PrismaClient,
  input: AssistantSessionCleanupInput,
  now = new Date(),
): Promise<AssistantSessionCleanupResult> {
  const store = new AssistantSessionStore(db);
  const policy: AssistantSessionRetentionPolicy = await store.readRetentionPolicy();
  const olderThanDays = input.olderThanDays;
  const keepLatestCount = input.keepLatestCount;
  const keepLaunched = input.keepLaunchedOpeningSessions ?? policy.keepLaunchedOpeningSessions;
  const dryRun = input.dryRun !== false;

  const sessions = await loadAssistantSessionSummaries(db, {
    assistantKind: input.assistantKind,
    resourceId: input.resourceId,
  });

  const cutoffMs = typeof olderThanDays === "number"
    ? now.getTime() - olderThanDays * 86_400_000
    : null;

  const byScopeGroup = new Map<string, AssistantSessionSummary[]>();
  for (const session of sessions) {
    const groupKey = `${session.assistantKind}:${session.resourceId}`;
    const list = byScopeGroup.get(groupKey) ?? [];
    list.push(session);
    byScopeGroup.set(groupKey, list);
  }

  const candidates = new Map<string, AssistantSessionCleanupCandidate>();
  const protectedKeys = new Set<string>();

  for (const group of byScopeGroup.values()) {
    const sorted = [...group].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    for (let index = 0; index < sorted.length; index += 1) {
      const session = sorted[index];
      const uniqueKey = `${session.assistantKind}:${session.resourceId}:${session.sessionId}`;
      // Honor "keep at least N latest sessions": newest N sessions are never marked for cleanup even if expired.
      if (typeof keepLatestCount === "number" && index < keepLatestCount) {
        continue;
      }
      const isExpired = cutoffMs !== null && Date.parse(session.updatedAt) < cutoffMs;
      const isOverLimit = cutoffMs === null && typeof keepLatestCount === "number" && index >= keepLatestCount;
      if (!isExpired && !isOverLimit) continue;

      if (isSessionProtectedFromAutoCleanup(session, keepLaunched)) {
        protectedKeys.add(uniqueKey);
        continue;
      }

      candidates.set(uniqueKey, {
        sessionId: session.sessionId,
        assistantKind: session.assistantKind,
        resourceId: session.resourceId,
        title: session.title,
        turnCount: session.turnCount,
        updatedAt: session.updatedAt,
        reason: isExpired ? "expired" : "over_limit",
      });
    }
  }

  const candidateList = Array.from(candidates.values());
  const deletedSessionIds: string[] = [];

  if (!dryRun) {
    for (const candidate of candidateList) {
      try {
        await deleteAssistantSessionByScope(
          db,
          candidate.assistantKind,
          candidate.resourceId,
          candidate.sessionId,
          { force: !keepLaunched && candidate.assistantKind === "book_opening" },
        );
        deletedSessionIds.push(candidate.sessionId);
      } catch (error) {
        console.warn("[assistant-sessions] cleanup skipped session:", candidate.sessionId, error);
      }
    }
  }

  return {
    dryRun,
    deletedCount: deletedSessionIds.length,
    deletedSessionIds,
    skippedProtected: protectedKeys.size,
    candidateSessions: candidateList,
  };
}

export function startAssistantSessionRetention(db: PrismaClient = prisma): () => void {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const store = new AssistantSessionStore(db);
      const policy = await store.readRetentionPolicy();
      if (!policy.autoCleanupEnabled) return;
      await runAssistantSessionCleanup(db, {
        olderThanDays: policy.retentionDays,
        keepLatestCount: policy.maxSessionsPerScope,
        keepLaunchedOpeningSessions: policy.keepLaunchedOpeningSessions,
        dryRun: false,
      });
    } catch (error) {
      console.warn("[assistant-sessions] retention cleanup failed", error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void sweep(), 6 * 60 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
