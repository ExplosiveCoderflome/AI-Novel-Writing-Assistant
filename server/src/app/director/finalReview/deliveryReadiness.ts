import type { Prisma } from "@prisma/client";
import {
  hasChapterQualityLoopReplanRequiredRiskFlags,
  readChapterQualityDebtDetails,
} from "@ai-novel/shared/types/chapterQualityLoop";
import { parseBookGoalJson } from "@ai-novel/shared/types/director/bookGoal";
import {
  chapterInspection,
  type FinalApprovalStaleChapter,
  type FinalApprovalStaleReason,
  type FinalApprovalState,
  type FinalDeliveryChapterManifestItem,
  type FinalDeliveryIssue,
  type FinalDeliverySummary,
} from "@ai-novel/shared/types/director/finalReview/contract";
import { prisma } from "../../../db/prisma";
import {
  artifactContentHash,
  FINAL_APPROVAL_RECEIPT_TYPE,
  NOVEL_SNAPSHOT_RESTORE_FOLLOWUP_TYPE,
} from "../../../modules/director";
import { exportVersion, type ManuscriptIdentity } from "../../../modules/export";
import { readActiveManuscriptChapters } from "../../../modules/novel/manuscript/application/ManuscriptIsolation";
import {
  readRunExecutionEpoch,
  resolveNovelDirectorVersion,
} from "../../../modules/novel/director-routing";
import { summarizeBookGoalForStructuredInput } from "../../../prompting/prompts/novel/bookGoalContext";
import { finalInspectionPrompt } from "../../../prompting/prompts/novel/finalReview/inspection.prompt";
import {
  buildTimelineSyncContentHash,
  evaluateCurrentArtifactCheckpoints,
  hashProductionContent,
  projectSyncCheckpoints,
} from "../../../services/novel/chapterEditor/synchronization/contracts";
import { projectBookCompletion, readBookCompletionActivity } from "../../../services/novel/production/completion";
import { buildChapterArtifactContentHash } from "../../../services/novel/runtime/artifactSync/ChapterArtifactContentVersion";
import {
  buildFinalReviewInspection,
  buildFinalReviewMilestoneOrders,
  type FinalReviewInspectionBookContext,
} from "./manuscript";

type Db = Prisma.TransactionClient | typeof prisma;

export interface StoredFinalApprovalReceiptChapter {
  chapterId: string;
  order: number;
  title: string;
  contentHash: string;
  authorProvenance: string;
  humanEditedAt: string | null;
}

export interface StoredFinalApprovalReceipt {
  confirmedVersion: string;
  approvedAt: string;
  directorEpoch: number;
  title: string;
  description: string | null;
  target: number;
  chapters: StoredFinalApprovalReceiptChapter[];
}

function receiptArtifactId(novelId: string): string {
  return `${novelId}:${FINAL_APPROVAL_RECEIPT_TYPE}:book`;
}

function countChars(content: string | null | undefined): number {
  const text = typeof content === "string" ? content.trim() : "";
  return text ? Array.from(text).length : 0;
}

function parseReceipt(raw: string | null | undefined): StoredFinalApprovalReceipt | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredFinalApprovalReceipt>;
    if (
      !parsed
      || typeof parsed.confirmedVersion !== "string"
      || typeof parsed.approvedAt !== "string"
      || !Array.isArray(parsed.chapters)
    ) {
      return null;
    }
    return {
      confirmedVersion: parsed.confirmedVersion,
      approvedAt: parsed.approvedAt,
      directorEpoch: typeof parsed.directorEpoch === "number" ? parsed.directorEpoch : 0,
      title: typeof parsed.title === "string" ? parsed.title : "",
      description: typeof parsed.description === "string" ? parsed.description : null,
      target: typeof parsed.target === "number" ? parsed.target : 0,
      chapters: parsed.chapters,
    };
  } catch {
    return null;
  }
}

export async function writeFinalApprovalReceipt(
  tx: Prisma.TransactionClient,
  params: {
    novelId: string;
    confirmedVersion: string;
    directorEpoch: number;
    book: ManuscriptIdentity;
    rows: ReadonlyArray<{
      id: string;
      order: number;
      title: string;
      content: string | null;
      authorProvenance?: string | null;
      humanEditedAt?: Date | null;
    }>;
  },
): Promise<void> {
  if (typeof tx.directorNextArtifact?.upsert !== "function") {
    return;
  }
  const receipt: StoredFinalApprovalReceipt = {
    confirmedVersion: params.confirmedVersion,
    approvedAt: new Date().toISOString(),
    directorEpoch: params.directorEpoch,
    title: params.book.title,
    description: params.book.description,
    target: params.book.target,
    chapters: params.rows.map((row) => ({
      chapterId: row.id,
      order: row.order,
      title: row.title,
      contentHash: artifactContentHash(row.content ?? ""),
      authorProvenance: row.authorProvenance ?? "ai_generated",
      humanEditedAt: row.humanEditedAt ? row.humanEditedAt.toISOString() : null,
    })),
  };
  const contentRef = JSON.stringify(receipt);
  const contentHash = artifactContentHash(contentRef).slice(0, 24);
  const id = receiptArtifactId(params.novelId);
  await tx.directorNextArtifact.upsert({
    where: { id },
    create: {
      id,
      novelId: params.novelId,
      type: FINAL_APPROVAL_RECEIPT_TYPE,
      scope: "book",
      version: 1,
      status: "confirmed",
      protectedUserContent: false,
      contentRef,
      contentHash,
    },
    update: {
      status: "confirmed",
      contentRef,
      contentHash,
    },
  });
}

export function evaluateFinalApprovalState(params: {
  approval: { confirmedVersion: string } | null;
  receipt: StoredFinalApprovalReceipt | null;
  currentManuscriptVersion: string | null;
  currentEpoch: number;
  title: string;
  description: string | null;
  target: number;
  rows: ReadonlyArray<{
    id: string;
    order: number;
    title: string;
    content: string | null;
    authorProvenance?: string | null;
    humanEditedAt?: Date | null;
  }>;
  uncheckedOrders: ReadonlySet<number>;
}): FinalApprovalState {
  const { approval, receipt, currentManuscriptVersion } = params;
  if (!approval?.confirmedVersion) {
    return {
      status: "never_confirmed",
      confirmedVersion: null,
      previousConfirmedVersion: null,
      currentManuscriptVersion,
      approvedAt: null,
      staleReasons: [],
      changedChapters: [],
      chaptersNeedingReinspection: [],
    };
  }
  if (currentManuscriptVersion && approval.confirmedVersion === currentManuscriptVersion) {
    return {
      status: "confirmed",
      confirmedVersion: approval.confirmedVersion,
      previousConfirmedVersion: null,
      currentManuscriptVersion,
      approvedAt: receipt?.approvedAt ?? null,
      staleReasons: [],
      changedChapters: [],
      chaptersNeedingReinspection: [],
    };
  }

  const staleReasons = new Set<FinalApprovalStaleReason>();
  const changedChapters: FinalApprovalStaleChapter[] = [];
  const chaptersNeedingReinspection = new Set<number>(params.uncheckedOrders);

  if (!receipt) {
    staleReasons.add("chapter_content_edited");
    staleReasons.add("book_metadata_changed");
  } else {
    const epochChanged = receipt.directorEpoch !== params.currentEpoch;
    if (epochChanged) {
      staleReasons.add("epoch_changed");
    }
    if (
      receipt.title !== params.title
      || (receipt.description ?? null) !== (params.description ?? null)
      || receipt.target !== params.target
    ) {
      staleReasons.add("book_metadata_changed");
    }

    const approvedMs = Date.parse(receipt.approvedAt);
    const oldById = new Map(receipt.chapters.map((ch) => [ch.chapterId, ch]));
    const liveIds = new Set(params.rows.map((row) => row.id));

    for (const row of params.rows) {
      const old = oldById.get(row.id);
      if (!old) {
        staleReasons.add("chapter_structure_changed");
        changedChapters.push({
          chapterId: row.id,
          order: row.order,
          title: row.title,
          changeKind: "added",
          needsReinspection: true,
        });
        chaptersNeedingReinspection.add(row.order);
        continue;
      }
      const liveHash = artifactContentHash(row.content ?? "");
      const contentChanged = liveHash !== old.contentHash;
      const structureChanged = row.order !== old.order || row.title !== old.title;
      if (!contentChanged && !structureChanged) continue;

      if (contentChanged) {
        staleReasons.add("chapter_content_edited");
      } else {
        staleReasons.add("chapter_structure_changed");
      }

      const editedMs = row.humanEditedAt ? row.humanEditedAt.getTime() : NaN;
      const isManualEdit = contentChanged
        && (row.authorProvenance === "human_edited" || row.authorProvenance === "human_locked")
        && (Number.isNaN(approvedMs) || (!Number.isNaN(editedMs) && editedMs >= approvedMs));

      const changeKind: FinalApprovalStaleChapter["changeKind"] = epochChanged && contentChanged
        ? "restored_snapshot"
        : isManualEdit
          ? "manual_edit"
          : contentChanged
            ? "revision_or_rewrite"
            : "title_or_order_changed";

      changedChapters.push({
        chapterId: row.id,
        order: row.order,
        title: row.title,
        changeKind,
        needsReinspection: true,
      });
      chaptersNeedingReinspection.add(row.order);
      if (contentChanged) {
        if (row.order > 1) chaptersNeedingReinspection.add(row.order - 1);
        chaptersNeedingReinspection.add(row.order + 1);
      }
    }

    for (const old of receipt.chapters) {
      if (!liveIds.has(old.chapterId)) {
        staleReasons.add("chapter_structure_changed");
        changedChapters.push({
          chapterId: old.chapterId,
          order: old.order,
          title: old.title,
          changeKind: "removed",
          needsReinspection: true,
        });
      }
    }
  }

  changedChapters.sort((left, right) => left.order - right.order);
  const validOrders = new Set(params.rows.map((row) => row.order));
  const filteredReinspect = Array.from(chaptersNeedingReinspection)
    .filter((order) => validOrders.has(order))
    .sort((a, b) => a - b);

  return {
    status: "outdated",
    confirmedVersion: null,
    previousConfirmedVersion: approval.confirmedVersion,
    currentManuscriptVersion,
    approvedAt: receipt?.approvedAt ?? null,
    staleReasons: Array.from(staleReasons),
    changedChapters,
    chaptersNeedingReinspection: filteredReinspect,
  };
}

function countPlannedChaptersFromContentJson(contentJson: string | null | undefined): number {
  if (!contentJson?.trim()) return 0;
  try {
    const parsed = JSON.parse(contentJson) as { volumes?: Array<{ chapters?: unknown[] }> } | Array<{ chapters?: unknown[] }>;
    const volumes = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.volumes) ? parsed.volumes : [];
    return volumes.reduce((sum, vol) => sum + (Array.isArray(vol?.chapters) ? vol.chapters.length : 0), 0);
  } catch {
    return 0;
  }
}

function parseFindingCount(findingsJson: string | null | undefined): number | null {
  if (!findingsJson?.trim()) return null;
  try {
    const parsed = chapterInspection.parse(JSON.parse(findingsJson));
    return parsed.findings.length;
  } catch {
    return null;
  }
}

type DeliverySyncCheckpointRow = {
  chapterId: string;
  contentHash: string;
  artifactType: string;
  syncMode: string;
  status: string;
  updatedAt: Date | null;
};

function resolveChapterDeliverySyncStatus(
  content: string | null | undefined,
  checkpoints: readonly DeliverySyncCheckpointRow[],
  pendingFollowUpContentHash: string | null | undefined,
): FinalDeliveryChapterManifestItem["syncStatus"] {
  if (!content?.trim()) {
    return "none";
  }
  const artifactHash = buildChapterArtifactContentHash(content);
  if (
    pendingFollowUpContentHash !== undefined
    && (!pendingFollowUpContentHash || pendingFollowUpContentHash === artifactHash)
  ) {
    return "failed";
  }
  const kernelHash = hashProductionContent(content);
  const timelineHash = buildTimelineSyncContentHash(content);
  const { artifacts, timeline } = projectSyncCheckpoints(
    checkpoints,
    kernelHash,
    artifactHash,
    timelineHash,
  );
  const currentArtifacts = artifacts.filter((cp) => cp.contentHash === artifactHash);
  const maxSucceededMsByType = new Map<string, number>();
  for (const cp of currentArtifacts) {
    if (cp.status !== "succeeded") continue;
    const ms = cp.updatedAt ? cp.updatedAt.getTime() : 0;
    const prev = maxSucceededMsByType.get(cp.artifactType);
    if (prev === undefined || ms > prev) {
      maxSucceededMsByType.set(cp.artifactType, ms);
    }
  }
  const activeCurrentArtifacts = currentArtifacts.filter((cp) => {
    if (cp.status !== "failed") return true;
    const succeededMs = maxSucceededMsByType.get(cp.artifactType);
    if (succeededMs === undefined) return true;
    const failedMs = cp.updatedAt ? cp.updatedAt.getTime() : 0;
    return failedMs > succeededMs;
  });
  const evaluatedArtifacts = evaluateCurrentArtifactCheckpoints(activeCurrentArtifacts);

  const currentTimeline = timeline.filter((cp) => cp.contentHash === timelineHash);
  let maxTimelineSucceededMs: number | null = null;
  for (const cp of currentTimeline) {
    if (cp.status !== "succeeded") continue;
    const ms = cp.updatedAt ? cp.updatedAt.getTime() : 0;
    if (maxTimelineSucceededMs === null || ms > maxTimelineSucceededMs) {
      maxTimelineSucceededMs = ms;
    }
  }
  const isActiveTimeline = (cp: DeliverySyncCheckpointRow): boolean => {
    if (maxTimelineSucceededMs === null) return true;
    const ms = cp.updatedAt ? cp.updatedAt.getTime() : 0;
    return ms > maxTimelineSucceededMs;
  };
  const hasTimelineFailed = currentTimeline.some((cp) => cp.status === "failed" && isActiveTimeline(cp));
  const hasTimelinePending = currentTimeline.some(
    (cp) => (cp.status === "running" || cp.status === "ready" || cp.status === "pending") && isActiveTimeline(cp),
  );

  if (evaluatedArtifacts.hasUnresolvedFailed || hasTimelineFailed) {
    return "failed";
  }
  if (evaluatedArtifacts.hasRunning || hasTimelinePending) {
    return "pending";
  }
  return "synced";
}

function readRunExecutionEpochSafe(contractJson: string): number | null {
  try {
    return readRunExecutionEpoch(contractJson);
  } catch {
    return null;
  }
}

function attachDeliveryIssueUiMessages(issue: FinalDeliveryIssue): FinalDeliveryIssue {
  const baseKey = `directorNext:deliveryIssues.${issue.code}`;
  const ordersParam = issue.affectedChapterOrders.length > 0
    ? issue.affectedChapterOrders.slice(0, 12).join(", ")
    : "";
  return {
    ...issue,
    titleUiMessage: { key: `${baseKey}.title` },
    detailUiMessage: {
      key: `${baseKey}.detail`,
      ...(ordersParam ? { params: { orders: ordersParam, count: issue.affectedChapterOrders.length } } : {}),
    },
    impactUiMessage: { key: `${baseKey}.impact` },
    nextStepUiMessage: { key: `${baseKey}.nextStep` },
  };
}

/**
 * Pure read-only pre-delivery readiness check for V2 books.
 * Never mutates chapters, tasks, approvals, or export state.
 */
export async function readFinalDeliveryReadiness(
  db: Db,
  novelId: string,
  options?: {
    inspectedByChapterId?: ReadonlyMap<string, number | null>;
    manuscriptVersionOverride?: string | null;
  },
): Promise<FinalDeliverySummary> {
  const novel = await db.novel.findUniqueOrThrow({
    where: { id: novelId },
    select: {
      id: true,
      title: true,
      description: true,
      directorVersion: true,
      directorEpoch: true,
      estimatedChapterCount: true,
      bookGoalJson: true,
      bookContract: { select: { readingPromise: true } },
      characters: {
        select: { name: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 40,
      },
      manuscriptProject: { select: { id: true } },
      finalReviewApproval: { select: { confirmedVersion: true } },
    },
  });

  const [
    rawChapters,
    activeVersion,
    latestRun,
    syncCheckpoints,
    pendingFollowUpArtifacts,
    receiptArtifact,
  ] = await Promise.all([
    db.chapter.findMany({
      where: { novelId },
      orderBy: [{ order: "asc" }, { id: "asc" }],
      select: {
        id: true,
        order: true,
        title: true,
        content: true,
        taskSheet: true,
        mustAvoid: true,
        chapterStatus: true,
        generationState: true,
        riskFlags: true,
        authorProvenance: true,
        humanEditedAt: true,
        updatedAt: true,
        finalReviewChecks: { select: { sourceHash: true, findingsJson: true } },
        auditReports: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            auditType: true,
            issues: {
              where: { status: "open" },
              orderBy: { id: "asc" },
              select: { id: true, description: true, evidence: true, fixSuggestion: true },
            },
          },
        },
      },
    }),
    typeof db.volumePlanVersion?.findFirst === "function"
      ? db.volumePlanVersion.findFirst({
        where: { novelId, status: "active" },
        orderBy: [{ version: "desc" }],
        select: { contentJson: true },
      })
      : Promise.resolve(null),
    typeof db.directorNextRun?.findFirst === "function"
      ? db.directorNextRun.findFirst({
        where: { novelId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, contractJson: true, control: { select: { status: true } } },
      })
      : Promise.resolve(null),
    typeof db.chapterArtifactSyncCheckpoint?.findMany === "function"
      ? db.chapterArtifactSyncCheckpoint.findMany({
        where: { novelId, status: { in: ["pending", "ready", "running", "failed", "succeeded"] } },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        select: {
          chapterId: true,
          contentHash: true,
          artifactType: true,
          syncMode: true,
          status: true,
          updatedAt: true,
        },
      })
      : Promise.resolve([]),
    typeof db.directorNextArtifact?.findMany === "function"
      ? db.directorNextArtifact.findMany({
        where: { novelId, type: NOVEL_SNAPSHOT_RESTORE_FOLLOWUP_TYPE },
        select: { scope: true, contentRef: true },
      })
      : Promise.resolve([]),
    typeof db.directorNextArtifact?.findUnique === "function"
      ? db.directorNextArtifact.findUnique({
        where: { id: receiptArtifactId(novelId) },
        select: { contentRef: true },
      })
      : Promise.resolve(null),
  ]);

  const activeChapters = novel.manuscriptProject
    ? await readActiveManuscriptChapters(db as never, novelId)
    : null;
  const rawById = new Map(rawChapters.map((row) => [row.id, row]));
  const rows = activeChapters
    ? activeChapters.map((chapter) => {
      const full = rawById.get(chapter.id);
      return {
        ...chapter,
        taskSheet: full?.taskSheet ?? null,
        mustAvoid: full?.mustAvoid ?? null,
        finalReviewChecks: full?.finalReviewChecks ?? [],
        auditReports: full?.auditReports ?? [],
        authorProvenance: full?.authorProvenance ?? "ai_generated",
        humanEditedAt: full?.humanEditedAt ?? null,
      };
    })
    : rawChapters;

  const currentEpoch = novel.directorEpoch ?? 0;
  const latestRunEpoch = latestRun ? readRunExecutionEpochSafe(latestRun.contractJson) : null;
  const hasCorruptLatestRunContract = Boolean(latestRun && latestRunEpoch === null);
  const currentRun = latestRun && latestRunEpoch === currentEpoch
    ? latestRun
    : null;
  const activity = readBookCompletionActivity(currentRun?.control?.status);
  const plannedFromVolume = countPlannedChaptersFromContentJson(activeVersion?.contentJson);
  const target = Math.max(novel.estimatedChapterCount ?? 0, plannedFromVolume, rows.length);
  const plannedCount = target || rows.length;

  const orderCounts = new Map<number, number>();
  for (const row of rows) {
    orderCounts.set(row.order, (orderCounts.get(row.order) ?? 0) + 1);
  }
  const duplicateOrders = Array.from(orderCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([order]) => order)
    .sort((a, b) => a - b);

  const presentOrders = new Set(rows.map((row) => row.order));
  const missingOrders: number[] = [];
  if (novel.estimatedChapterCount && novel.estimatedChapterCount > 0) {
    const checkMax = Math.max(novel.estimatedChapterCount, rows.length);
    for (let order = 1; order <= checkMax; order += 1) {
      if (!presentOrders.has(order)) missingOrders.push(order);
    }
  }

  const syncCheckpointsByChapterId = new Map<string, DeliverySyncCheckpointRow[]>();
  for (const cp of syncCheckpoints) {
    const list = syncCheckpointsByChapterId.get(cp.chapterId) ?? [];
    list.push(cp);
    syncCheckpointsByChapterId.set(cp.chapterId, list);
  }
  const pendingFollowUpByChapterId = new Map<string, string | null>();
  for (const artifact of pendingFollowUpArtifacts) {
    try {
      const parsed = JSON.parse(artifact.contentRef) as {
        chapterId?: string;
        lifecycle?: string;
        contentHash?: string;
      };
      if (parsed?.lifecycle !== "consumed" && parsed?.chapterId) {
        pendingFollowUpByChapterId.set(
          parsed.chapterId,
          typeof parsed.contentHash === "string" && parsed.contentHash.trim()
            ? parsed.contentHash.trim()
            : null,
        );
      }
    } catch {
      // Ignore malformed follow-up marker.
    }
  }

  let inspectionBookContext: FinalReviewInspectionBookContext | null = null;
  const rowByOrder = new Map(rows.map((row) => [row.order, row]));
  if (
    !options?.inspectedByChapterId
    && novel.estimatedChapterCount
    && novel.estimatedChapterCount > 0
    && rows.length > 0
  ) {
    const reviewTarget = Math.max(novel.estimatedChapterCount, rows.length);
    const milestoneOrders = buildFinalReviewMilestoneOrders(reviewTarget);
    const summaries = typeof db.chapterSummary?.findMany === "function"
      ? await db.chapterSummary.findMany({
        where: { novelId, chapter: { order: { in: milestoneOrders } } },
        orderBy: { chapter: { order: "asc" } },
        select: { summary: true, chapter: { select: { order: true } } },
      })
      : [];
    const bookGoalRaw = parseBookGoalJson(novel.bookGoalJson);
    const bookGoal = summarizeBookGoalForStructuredInput(bookGoalRaw);
    inspectionBookContext = {
      epoch: currentEpoch,
      opening: rowByOrder.get(1)?.content?.slice(0, 900) ?? null,
      ending: rowByOrder.get(reviewTarget)?.content?.slice(-900) ?? null,
      milestones: summaries.map((item) => `第 ${item.chapter.order} 章 · ${item.summary.slice(0, 200)}`),
      title: novel.title,
      description: novel.description,
      target: reviewTarget,
      promise: novel.bookContract?.readingPromise ?? null,
      bookGoal,
      characterNames: [...new Set((novel.characters ?? []).map((item) => item.name.trim()).filter(Boolean))],
    };
  }

  let savedCount = 0;
  let totalWordCount = 0;
  let latestSavedAt: string | null = null;
  let pendingOrganizationCount = 0;
  let pendingReviewCount = 0;
  let inspectedChapters = 0;
  let totalFindings = 0;
  let chaptersWithFindings = 0;
  const emptyOrders: number[] = [];
  const replanOrders: number[] = [];
  const qualityDebtOrders: number[] = [];
  const openAuditOrders: number[] = [];
  const pendingSyncOrders: number[] = [];
  const uncheckedOrders = new Set<number>();
  const exportableOrders: number[] = [];

  const chapterManifest: FinalDeliveryChapterManifestItem[] = rows.map((row) => {
    const wordCount = countChars(row.content);
    const hasProse = wordCount > 0;
    if (hasProse) {
      savedCount += 1;
      totalWordCount += wordCount;
      const iso = row.updatedAt.toISOString();
      if (!latestSavedAt || iso > latestSavedAt) latestSavedAt = iso;
      exportableOrders.push(row.order);
    } else {
      emptyOrders.push(row.order);
    }

    const syncStatus = resolveChapterDeliverySyncStatus(
      row.content,
      syncCheckpointsByChapterId.get(row.id) ?? [],
      pendingFollowUpByChapterId.get(row.id),
    );
    if (syncStatus === "pending" || syncStatus === "failed") {
      pendingOrganizationCount += 1;
      pendingSyncOrders.push(row.order);
    }

    const isReplan = hasChapterQualityLoopReplanRequiredRiskFlags(row.riskFlags);
    const debt = readChapterQualityDebtDetails(row.riskFlags);
    if (isReplan) replanOrders.push(row.order);
    else if (debt) qualityDebtOrders.push(row.order);

    const hasOpenAudit = (row.auditReports as ReadonlyArray<{ issues: ReadonlyArray<unknown> }>).some((report) => report.issues.length > 0);
    if (hasOpenAudit) openAuditOrders.push(row.order);

    let findingCount = 0;
    let inspected = false;
    if (options?.inspectedByChapterId?.has(row.id)) {
      const override = options.inspectedByChapterId.get(row.id);
      if (typeof override === "number") {
        inspected = true;
        findingCount = override;
      }
    } else if (hasProse && inspectionBookContext && row.finalReviewChecks.length > 0) {
      const { saved } = buildFinalReviewInspection(
        inspectionBookContext,
        row,
        rowByOrder.get(row.order - 1)?.content,
        rowByOrder.get(row.order + 1)?.content,
      );
      if (saved) {
        const parsedCount = parseFindingCount(saved.findingsJson);
        if (parsedCount !== null) {
          inspected = true;
          findingCount = parsedCount;
        }
      }
    }

    if (inspected) {
      inspectedChapters += 1;
      totalFindings += findingCount;
      if (findingCount > 0) chaptersWithFindings += 1;
    } else if (hasProse) {
      pendingReviewCount += 1;
      uncheckedOrders.add(row.order);
    }

    const reviewStatus: FinalDeliveryChapterManifestItem["reviewStatus"] = isReplan
      ? "replan_required"
      : inspected
        ? (findingCount > 0 ? "has_findings" : "clear")
        : debt
          ? "quality_debt"
          : "unchecked";

    return {
      chapterId: row.id,
      order: row.order,
      title: row.title,
      wordCount,
      hasProse,
      syncStatus,
      reviewStatus,
      includedInExport: hasProse,
      findingCount,
      isDirtySinceLastApproval: false,
    };
  });

  const exportableOrderRange = exportableOrders.length > 0
    ? { from: Math.min(...exportableOrders), to: Math.max(...exportableOrders) }
    : null;

  const manuscriptVersion = options?.manuscriptVersionOverride !== undefined
    ? options.manuscriptVersionOverride
    : (novel.estimatedChapterCount && novel.estimatedChapterCount > 0 && rows.length > 0
      ? exportVersion(
        {
          novelId: novel.id,
          epoch: currentEpoch,
          title: novel.title,
          description: novel.description,
          target: Math.max(novel.estimatedChapterCount, rows.length),
        },
        rows,
      )
      : null);

  const receipt = parseReceipt(receiptArtifact?.contentRef);
  const approvalState = evaluateFinalApprovalState({
    approval: novel.finalReviewApproval ?? null,
    receipt,
    currentManuscriptVersion: manuscriptVersion,
    currentEpoch,
    title: novel.title,
    description: novel.description,
    target: novel.estimatedChapterCount ? Math.max(novel.estimatedChapterCount, rows.length) : rows.length,
    rows,
    uncheckedOrders,
  });

  const dirtyIds = new Set(approvalState.changedChapters.map((item) => item.chapterId));
  for (const item of chapterManifest) {
    if (dirtyIds.has(item.chapterId)) {
      item.isDirtySinceLastApproval = true;
    }
  }

  const blockingErrors: FinalDeliveryIssue[] = [];
  const resolvedDirectorVersion = resolveNovelDirectorVersion(novel.directorVersion, Boolean(latestRun));
  if (hasCorruptLatestRunContract) {
    blockingErrors.push({
      code: "corrupt_director_run_contract",
      severity: "blocking",
      title: "最新导演任务记录异常",
      detail: "检测到最新导演任务的执行契约损坏，无法确认当前运行代次是否已结束。",
      impact: "为防止交付冲突，暂不能启动完稿检查或正式确认交付。",
      affectedChapterOrders: [],
      nextStep: "请先在导演台确认并修复任务状态后再重试。",
      actionKind: "open_director",
    });
  }
  if (novel.estimatedChapterCount && novel.estimatedChapterCount > 0 && rows.length > 0) {
    const completion = projectBookCompletion({ target, chapters: rows, activity: null });
    const activeRowIds = new Set(rows.map((row) => row.id));
    const activeRawChapters = novel.manuscriptProject
      ? rawChapters.filter((row) => activeRowIds.has(row.id))
      : rows;
    const activeRawOrderGapOrders: number[] = [];
    if (
      novel.manuscriptProject
      && activeRawChapters.some((row, idx) => row.order !== idx + 1)
    ) {
      const activePositiveOrders = new Set(
        activeRawChapters
          .map((row) => row.order)
          .filter((order) => Number.isInteger(order) && order > 0),
      );
      const maxPositiveRawOrder = activePositiveOrders.size > 0
        ? Math.max(...activePositiveOrders)
        : 0;
      const checkMax = Math.max(target, activeRawChapters.length, maxPositiveRawOrder);
      for (let order = 1; order <= checkMax; order += 1) {
        if (!activePositiveOrders.has(order)) {
          activeRawOrderGapOrders.push(order);
        }
      }
    }
    const unsettledOrders = rows
      .filter((row) => {
        const hasProse = countChars(row.content) > 0;
        if (!hasProse) return false;
        if (hasChapterQualityLoopReplanRequiredRiskFlags(row.riskFlags)) return false;
        return !(
          row.chapterStatus === "completed"
          || row.generationState === "approved"
          || row.generationState === "published"
          || Boolean(readChapterQualityDebtDetails(row.riskFlags))
        );
      })
      .map((row) => row.order);
    if (completion?.status !== "completed" && unsettledOrders.length > 0) {
      blockingErrors.push({
        code: "incomplete_chapter_closure",
        severity: "blocking",
        title: "部分章节尚未完成收口",
        detail: `第 ${unsettledOrders.slice(0, 12).join("、")}${unsettledOrders.length > 12 ? ` 等 ${unsettledOrders.length}` : ""} 章虽有正文，但尚未进入已定稿或质量债记录状态。`,
        impact: "与完稿检查接口口径一致，暂不能启动正式完稿检查。",
        affectedChapterOrders: unsettledOrders,
        nextStep: "回到导演台完成章节收口或先备份导出已保存正文。",
        actionKind: "open_director",
      });
    } else if (activeRawOrderGapOrders.length > 0 && missingOrders.length === 0) {
      blockingErrors.push({
        code: "chapter_order_gap",
        severity: "blocking",
        title: "章节目录存在缺章",
        detail: `底层章节顺序不连续，缺失第 ${activeRawOrderGapOrders.slice(0, 12).join("、")}${activeRawOrderGapOrders.length > 12 ? ` 等 ${activeRawOrderGapOrders.length}` : ""} 章。`,
        impact: "与完稿检查接口口径一致，暂不能启动正式完稿检查。",
        affectedChapterOrders: activeRawOrderGapOrders,
        nextStep: "先整理章节顺序后再发起完稿检查。",
        actionKind: "open_director",
      });
    }
  }
  if (resolvedDirectorVersion !== "v2") {
    blockingErrors.push({
      code: "director_version_mismatch",
      severity: "blocking",
      title: "当前作品使用 V1 流程",
      detail: "此完稿检查入口仅适用于导演 V2 作品。",
      impact: "无法从 V2 完稿检查确认稿件，已保存正文不受影响。",
      affectedChapterOrders: [],
      nextStep: "请前往 V1 小说工作台查看与导出本书。",
      actionKind: "open_director",
    });
  }
  if (activity !== null) {
    blockingErrors.push({
      code: "active_director_run",
      severity: "blocking",
      title: "导演台仍有未结束的任务",
      detail: `当前状态为「${currentRun?.control?.status ?? "unknown"}」，尚未回到可交付边界。`,
      impact: "为避免导出与后台写入冲突，暂不能进入完稿确认。",
      affectedChapterOrders: [],
      nextStep: "回到导演台完成确认、等待执行结束或先暂停任务；如需备份，可先导出已保存正文。",
      actionKind: "open_director",
    });
  }
  if (!novel.estimatedChapterCount || novel.estimatedChapterCount < 1) {
    blockingErrors.push({
      code: "missing_target_count",
      severity: "blocking",
      title: "未设置目标章节数",
      detail: "无法核对计划章节范围是否已全部写完。",
      impact: "暂不能生成正式完稿确认，但已有正文仍可作为备份导出。",
      affectedChapterOrders: [],
      nextStep: "先在作品设置中确认预计章节数，再重新核对。",
      actionKind: "open_director",
    });
  }
  if (duplicateOrders.length > 0) {
    blockingErrors.push({
      code: "duplicate_chapter_order",
      severity: "blocking",
      title: "章节序号存在重复",
      detail: `检测到重复序号：第 ${duplicateOrders.join("、")} 章。`,
      impact: "正式导出顺序不确定，已阻止交付确认。",
      affectedChapterOrders: duplicateOrders,
      nextStep: "先整理重复章节序号，确保全书从第 1 章连续编号。",
      actionKind: "open_chapter",
    });
  }
  if (missingOrders.length > 0) {
    blockingErrors.push({
      code: "chapter_order_gap",
      severity: "blocking",
      title: "章节目录存在缺章",
      detail: `缺失第 ${missingOrders.slice(0, 12).join("、")}${missingOrders.length > 12 ? ` 等 ${missingOrders.length}` : ""} 章。`,
      impact: "全书尚未连贯齐备，暂不能正式确认完稿；已保存正文不受影响。",
      affectedChapterOrders: missingOrders,
      nextStep: "回到导演台补齐缺失章节，或先下载已保存正文备份。",
      actionKind: "open_director",
    });
  }
  if (emptyOrders.length > 0) {
    blockingErrors.push({
      code: "empty_chapter_prose",
      severity: "blocking",
      title: "部分章节尚无正文",
      detail: `第 ${emptyOrders.slice(0, 12).join("、")}${emptyOrders.length > 12 ? ` 等 ${emptyOrders.length}` : ""} 章内容为空。`,
      impact: "空章节不能作为正式完稿交付；已保存章节仍可备份导出。",
      affectedChapterOrders: emptyOrders,
      nextStep: "前往对应章节补写或回到导演台继续写作。",
      actionKind: "open_chapter",
    });
  }
  if (replanOrders.length > 0) {
    blockingErrors.push({
      code: "replan_required_chapter",
      severity: "blocking",
      title: "存在需重规划的章节",
      detail: `第 ${replanOrders.join("、")} 章被标记为需要重新规划。`,
      impact: "需先在导演台处理结构性重规划，暂不能正式确认交付。",
      affectedChapterOrders: replanOrders,
      nextStep: "回到导演台查看并完成重规划后再发起完稿检查。",
      actionKind: "open_director",
    });
  }

  const advisories: FinalDeliveryIssue[] = [];
  if (pendingSyncOrders.length > 0) {
    advisories.push({
      code: "pending_chapter_sync",
      severity: "advisory",
      title: "部分章节仍有待整理资料",
      detail: `第 ${pendingSyncOrders.slice(0, 12).join("、")} 章的资料整理或恢复补做尚未完成。`,
      impact: "不会阻止导出已保存正文，但角色记忆、检索或回执可能滞后。",
      affectedChapterOrders: pendingSyncOrders,
      nextStep: "建议在章节变化报告中补做失败项，再继续完稿确认。",
      actionKind: "retry_sync",
    });
  }
  if (qualityDebtOrders.length > 0) {
    advisories.push({
      code: "chapter_quality_debt",
      severity: "advisory",
      title: "存在已记录的局部质量提示",
      detail: `第 ${qualityDebtOrders.slice(0, 12).join("、")} 章保留了可用正文并附带质量建议。`,
      impact: "属于非阻断建议，可正常完成检查并导出。",
      affectedChapterOrders: qualityDebtOrders,
      nextStep: "可在完稿检查中逐章核对，按需采纳修改或保留原文。",
      actionKind: "start_final_review",
    });
  }
  if (openAuditOrders.length > 0) {
    advisories.push({
      code: "open_audit_issues",
      severity: "advisory",
      title: "仍有待复核的审校记录",
      detail: `第 ${openAuditOrders.slice(0, 12).join("、")} 章存在尚未关闭的审校建议。`,
      impact: "不会阻断导出；完稿检查会将这些记录一并纳入复核参考。",
      affectedChapterOrders: openAuditOrders,
      nextStep: "在完稿检查中核对相关段落，确认保留或修改。",
      actionKind: "start_final_review",
    });
  }
  if (novel.estimatedChapterCount && exportableOrders.length > novel.estimatedChapterCount) {
    advisories.push({
      code: "extra_chapters_beyond_target",
      severity: "advisory",
      title: "实际章节数超出原计划",
      detail: `原计划 ${novel.estimatedChapterCount} 章，当前可导出 ${exportableOrders.length} 章。`,
      impact: "导出将包含目录中的全部有效章节，不会截断多出的章节。",
      affectedChapterOrders: exportableOrders.filter((order) => order > novel.estimatedChapterCount!),
      nextStep: "确认导出清单范围符合预期后即可继续。",
      actionKind: "start_final_review",
    });
  }
  if (approvalState.status === "outdated") {
    advisories.push({
      code: "approval_outdated",
      severity: "advisory",
      title: "原有完稿确认已失效，需重新确认",
      detail: approvalState.changedChapters.length > 0
        ? `自上次确认后，第 ${approvalState.changedChapters.map((c) => c.order).join("、")} 章或书级信息已发生变化。`
        : "稿件内容或版本代次已更新，原有确认不再对应当前稿件。",
      impact: "下载当前版本前必须重新确认，防止误下载旧版或未核对版本。",
      affectedChapterOrders: approvalState.chaptersNeedingReinspection,
      nextStep: "重新检查受影响章节并确认当前版本。",
      actionKind: "reconfirm_manuscript",
    });
  }

  const localizedBlockingErrors = blockingErrors.map(attachDeliveryIssueUiMessages);
  const localizedAdvisories = advisories.map(attachDeliveryIssueUiMessages);

  const canStartFinalReview = localizedBlockingErrors.length === 0;
  const canDeliver = canStartFinalReview && pendingReviewCount === 0 && approvalState.status === "confirmed";

  return {
    canDeliver,
    canStartFinalReview,
    chapterScope: {
      plannedCount,
      savedCount,
      pendingOrganizationCount,
      pendingReviewCount,
      exportableCount: exportableOrders.length,
      exportableOrderRange,
      missingOrders,
      emptyOrders,
      duplicateOrders,
    },
    blockingErrors: localizedBlockingErrors,
    advisories: localizedAdvisories,
    savedOutcome: {
      savedChapterCount: savedCount,
      totalWordCount,
      latestSavedAt,
      canExportSavedDraftBackup: savedCount > 0,
    },
    inspectionScope: {
      totalChapters: savedCount,
      inspectedChapters,
      uninspectedChapters: Math.max(0, savedCount - inspectedChapters),
      totalFindings,
      chaptersWithFindings,
      promptVersion: finalInspectionPrompt.version,
      manuscriptVersion,
    },
    approvalState,
    chapterManifest,
  };
}
