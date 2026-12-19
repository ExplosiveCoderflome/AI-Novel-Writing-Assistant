import type { Prisma } from "@prisma/client";
import type {
  VolumePlanDocument,
  VolumePlan,
  VolumeSyncDestructiveTargetConfirmation,
  VolumeSyncPreview,
} from "@ai-novel/shared/types/novel";
import {
  computeChapterContentDigest,
  normalizeSyncTimestamp,
} from "@ai-novel/shared/utils/chapterContentDigest";
import { chapterSyncFields, syncedChapterFields, type SyncedPlanField } from "@ai-novel/shared/utils/volumeSyncDiff";
import type { WriteGuardItemOutcome } from "@ai-novel/shared/types/writeGuard";
import {
  assessChapterExecutionContractShape,
  formatChapterTaskSheetQualityFailure,
} from "@ai-novel/shared/types/chapterTaskSheetQuality";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import type { VolumeUpdateReason } from "../../../events/publisher";
import { evaluateWriteGuard } from "../writeGuard";
import { resolveChapterOrderCollisions } from "../snapshot/snapshotRestoreGuards";
import {
  buildVolumeSyncPlan,
  hasPayoffLedgerRelevantPlanChanges,
  type ExistingChapterRecord,
} from "./volumePlanUtils";
import type { VolumeSyncInput } from "./volumeModels";
import { completePageContractSync, shouldSkipStalePageContractSync } from "./pageContract";
import {
  buildVolumeWorkspaceDocument,
  mergeVolumeWorkspaceInput,
  normalizeVolumeWorkspaceDocument,
  serializeVolumeWorkspaceDocument,
} from "./volumeWorkspaceDocument";
import {
  getActiveVersionRow,
  listActiveVolumeRows,
  persistActiveVolumeWorkspace,
  runVolumeWorkspaceTransaction,
} from "./volumeWorkspacePersistence";
import { mergeSavedRouteRows } from "./routeWindow";
import {
  assertExpectedActiveVolumeVersion,
  type ExecutionChapterGuardSnapshot,
} from "./volumeRegenerationGuard";
import { recordUnsyncedPlanExecBaselines } from "./volumeCanonicalHydration";
import { resolveChapterAuthorProvenance } from "../chapterEditor/domain/chapterProvenance";

export interface VolumeChapterSyncServiceDeps {
  ensureVolumeWorkspace: (novelId: string) => Promise<VolumePlanDocument>;
  ensureActiveVersionRecord: (
    tx: Prisma.TransactionClient,
    novelId: string,
    document: VolumePlanDocument,
    diffSummary?: string,
  ) => Promise<{ versionId: string; version: number }>;
  emitVolumeUpdated: (novelId: string, reason: VolumeUpdateReason) => void;
  syncPayoffLedger: (novelId: string) => void;
}

export interface VolumeChapterSyncOptions {
  emitEvent?: boolean;
  syncPayoffLedger?: boolean;
  volumeUpdateReason?: VolumeUpdateReason;
  reviewedPlanVersionId?: string;
  expectedActiveVersionId?: string | null;
  preserveConcurrentVolumeEdits?: boolean;
  /**
   * When provided (e.g. post-generation sync), ONLY updates the exact Chapter columns
   * corresponding to fields actually applied by the write guard for each chapter plan ID,
   * leaving untouched chapters and fields (including concurrently edited or human_locked fields) intact.
   */
  scopedChapterFieldsByPlanId?: ReadonlyMap<string, ReadonlySet<string>>;
  baselineChapterTitlesById?: ReadonlyMap<string, string>;
  baselinePlanTitlesByPlanId?: ReadonlyMap<string, string>;
  baselineExecChaptersById?: ReadonlyMap<string, ExecutionChapterGuardSnapshot>;
  syncGuardOutcomes?: WriteGuardItemOutcome[];
  syncDerivedOutline?: boolean;
}

export class VolumeChapterSyncService {
  constructor(private readonly deps: VolumeChapterSyncServiceDeps) {}

  private applyChapterLinks(
    volumes: VolumePlan[],
    links: Array<{ volumeChapterId: string; chapterId: string }>,
  ): VolumePlan[] {
    if (links.length === 0) {
      return volumes;
    }
    const chapterIdByVolumeChapterId = new Map(links.map((link) => [link.volumeChapterId, link.chapterId]));
    return volumes.map((volume) => ({
      ...volume,
      chapters: volume.chapters.map((chapter) => {
        const chapterId = chapterIdByVolumeChapterId.get(chapter.id);
        return chapterId && chapter.chapterId !== chapterId
          ? { ...chapter, chapterId }
          : chapter;
      }),
    }));
  }

  async syncVolumeChaptersWithOptions(
    novelId: string,
    input: VolumeSyncInput,
    options: VolumeChapterSyncOptions = {},
  ): Promise<VolumeSyncPreview> {
    const workspace = await this.deps.ensureVolumeWorkspace(novelId);
    const mergedDocument = mergeVolumeWorkspaceInput(novelId, workspace, { volumes: input.volumes });
    const shouldSyncPayoffLedger = hasPayoffLedgerRelevantPlanChanges(workspace.volumes, mergedDocument.volumes);
    const existingChapters = await prisma.chapter.findMany({
      where: { novelId },
      orderBy: { order: "asc" },
      select: {
        id: true,
        order: true,
        title: true,
        content: true,
        generationState: true,
        chapterStatus: true,
        authorProvenance: true,
        humanEditedAt: true,
        updatedAt: true,
        expectation: true,
        targetWordCount: true,
        conflictLevel: true,
        revealLevel: true,
        mustAvoid: true,
        taskSheet: true,
        sceneCards: true,
      },
    });
    const existingChapterById = new Map(existingChapters.map((chapter) => [chapter.id, chapter]));
    const plan = buildVolumeSyncPlan(
      mergedDocument.volumes,
      existingChapters as ExistingChapterRecord[],
      {
        preserveContent: input.preserveContent !== false,
        applyDeletes: input.applyDeletes === true,
      },
    );

    // W1/W2: Any destructive sync (chapter deletion or prose clearing) MUST match an explicit
    // preview confirmation manifest bound to exact chapter IDs, content digests, and timestamps.
    const clearContentUpdates = plan.updates.filter((item) => item.clearContent);
    if (plan.deletes.length > 0 || clearContentUpdates.length > 0 || input.confirmedDestructiveTargets?.length) {
      this.assertDestructiveSyncConfirmation(
        plan.deletes.map((item) => item.chapterId),
        clearContentUpdates.map((item) => item.chapterId),
        existingChapterById,
        input.confirmedDestructiveTargets,
      );
    }

    await runVolumeWorkspaceTransaction(async (tx) => {
      if (options.expectedActiveVersionId !== undefined) {
        await assertExpectedActiveVolumeVersion(tx, novelId, options.expectedActiveVersionId);
      }
      if (options.reviewedPlanVersionId) {
        const range = input.executionContractChapterRange;
        if (!range) throw new Error("缺少已确认的章节范围。");
        // Claim the exact source rows before an explicitly approved sync can write the execution copy.
        const selected = mergedDocument.volumes.flatMap(volume => volume.chapters)
          .filter(chapter => chapter.chapterOrder >= range.startOrder && chapter.chapterOrder <= range.endOrder);
        for (const chapter of selected) {
          const locked = await tx.volumeChapterPlan.updateMany({
            where: {
              id: chapter.id,
              volumeId: chapter.volumeId,
              volume: { novelId },
              chapterOrder: chapter.chapterOrder,
              taskSheet: chapter.taskSheet ?? null,
              sceneCards: chapter.sceneCards ?? null,
              targetWordCount: chapter.targetWordCount ?? null,
              mustAvoid: chapter.mustAvoid ?? null,
              conflictLevel: chapter.conflictLevel ?? null,
              revealLevel: chapter.revealLevel ?? null,
            },
            data: { taskSheet: chapter.taskSheet ?? null },
          });
          if (locked.count !== 1) throw new Error("章节要求在同步时有变化，请按最新规划继续。");
        }
      }
      const activeBeforeSync = typeof tx.volumePlanVersion?.findFirst === "function"
        ? await getActiveVersionRow(novelId, tx)
        : null;
      const previousVersionDoc = activeBeforeSync
        ? normalizeVolumeWorkspaceDocument(novelId, activeBeforeSync.contentJson, { activeVersionId: activeBeforeSync.id })
        : null;
      const documentToPersist = options.preserveConcurrentVolumeEdits
        ? await (async () => {
          const latestVolumes = await listActiveVolumeRows(novelId, tx);
          const baseDoc = previousVersionDoc ?? buildVolumeWorkspaceDocument({ novelId, volumes: latestVolumes });
          return latestVolumes.length > 0 ? mergeSavedRouteRows(baseDoc, latestVolumes) : baseDoc;
        })()
        : mergedDocument;
      const { versionId } = await this.deps.ensureActiveVersionRecord(tx, novelId, documentToPersist);
      if (options.reviewedPlanVersionId && versionId !== options.reviewedPlanVersionId) throw new Error("卷规划在同步时有变化，请按最新规划继续。");
      // Check every proposed link, including "keep" rows without an execution update.
      const lateChapterIds = new Set(plan.links
        .filter(({ chapterId }) => options.scopedChapterFieldsByPlanId && options.baselineExecChaptersById
          && !options.baselineExecChaptersById.has(chapterId))
        .map(({ chapterId }) => chapterId));
      const linkUpdates = plan.links.filter(({ chapterId }) => !lateChapterIds.has(chapterId));
      const skippedPageContracts = new Set<string>();
      const chapterIdByPlanId = new Map(plan.links.map(link => [link.volumeChapterId, link.chapterId]));
      for (const volume of mergedDocument.volumes) for (const chapter of volume.chapters) {
        const linkedId = chapterIdByPlanId.get(chapter.id);
        if (linkedId && lateChapterIds.has(linkedId)) {
          options.syncGuardOutcomes?.push(evaluateWriteGuard({
            targetType: "chapter_plan",
            targetId: chapter.id,
            field: "chapter",
            label: `第 ${chapter.chapterOrder} 章规划`,
            expectedValue: "",
            currentValue: existingChapterById.get(linkedId)?.title ?? "",
            nextValue: chapter.title,
            relatedContextChanged: true,
            relatedContextReason: `第 ${chapter.chapterOrder} 章在生成期间已有作者新建章节，未自动关联覆盖，请确认后再关联。`,
            canRegenerate: true,
          }));
          continue;
        }
        chapter.chapterId ??= linkedId;
        if (chapter.chapterId && await shouldSkipStalePageContractSync(tx, novelId, chapter)) {
          skippedPageContracts.add(chapter.id);
        }
      }
      if (!input.allowIncompleteExecutionContracts) {
        this.assertSyncableChapterExecutionContracts(mergedDocument, input.executionContractChapterRange, skippedPageContracts);
      }

      // Execute deletions FIRST inside the transaction with strict CAS on content, order,
      // lock state, and timestamps. If any chapter slated for deletion was concurrently written
      // or locked by the author, abort the whole transaction (409) so no prose or order shift leaks.
      const deletedChapterIds = new Set<string>();
      for (const item of plan.deletes) {
        const live = existingChapterById.get(item.chapterId);
        if (!live) {
          continue;
        }
        if (resolveChapterAuthorProvenance(live) === "human_locked") {
          throw new AppError("待删除章节已人工锁定，已中止本次同步以保护正文。", 409, { uiMessage: { key: "serviceErrors:syncStoppedToProtectAManuallyLockedChapterMarkedFor" } });
        }
        const deleteWhere: Prisma.ChapterWhereInput = {
          id: item.chapterId,
          novelId,
          order: live.order,
          content: live.content,
          NOT: { authorProvenance: "human_locked" },
          ...(live.humanEditedAt !== undefined ? { humanEditedAt: live.humanEditedAt } : {}),
          ...(live.updatedAt !== undefined ? { updatedAt: live.updatedAt } : {}),
        };
        const deleted = await tx.chapter.deleteMany({
          where: deleteWhere,
        });
        if (deleted.count !== 1) {
          throw new AppError(
            "待删除章节在同步期间已被修改或锁定，已中止本次同步以保护正文，请重新预览。",
            409,
            { uiMessage: { key: "serviceErrors:aChapterMarkedForDeletionWasChangedOrLockedDuring" } },
          );
        }
        deletedChapterIds.add(item.chapterId);
      }

      for (const item of plan.creates) {
        const created = await tx.chapter.create({
          data: {
            novelId,
            title: item.chapter.title,
            order: item.chapter.chapterOrder,
            content: "",
            expectation: item.chapter.summary,
            targetWordCount: item.chapter.targetWordCount ?? null,
            conflictLevel: item.chapter.conflictLevel ?? null,
            revealLevel: item.chapter.revealLevel ?? null,
            mustAvoid: item.chapter.mustAvoid ?? null,
            ...(!skippedPageContracts.has(item.chapter.id) ? {
              taskSheet: item.chapter.taskSheet?.trim() || null,
              sceneCards: item.chapter.sceneCards ?? null,
            } : {}),
          },
        });
        item.chapter.chapterId = created.id;
        linkUpdates.push({ volumeChapterId: item.chapter.id, chapterId: created.id });
      }
      const updatedChapterIds: string[] = [];
      const conflictedPlanFieldsByPlanId = new Map<string, Set<string>>();
      const recordConflictedPlanField = (planId: string, field: string) => {
        let set = conflictedPlanFieldsByPlanId.get(planId);
        if (!set) {
          set = new Set<string>();
          conflictedPlanFieldsByPlanId.set(planId, set);
        }
        set.add(field);
      };
      const orderPreservedByChapterId = new Map<string, number>();
      const lockedSkippedChapters: Array<{ order: number; title: string }> = [];
      const concurrentFieldWarnings: string[] = [];
      const ordinaryAppliedFieldsByPlanId = new Map<string, Set<string>>();
      let actualMoveCount = 0;
      let actualUpdateCount = 0;

      // For normal (non-scoped) sync, resolve chapter order collisions across surviving chapters
      // (excluding chapters already deleted above so freed slots can be re-occupied without gaps),
      // while still reserving human_locked chapters' slots so swaps cannot create duplicate orders.
      const remainingExistingChapters = existingChapters.filter((c) => !deletedChapterIds.has(c.id));
      const normalSyncBlockedOrderIds = options.scopedChapterFieldsByPlanId
        ? new Set<string>()
        : resolveChapterOrderCollisions({
          allChapters: remainingExistingChapters.map((c) => ({ id: c.id, order: c.order })),
          plannedCandidates: plan.updates
            .filter((item) => {
              if (deletedChapterIds.has(item.chapterId)) return false;
              const live = existingChapterById.get(item.chapterId);
              if (!live || live.order === item.chapter.chapterOrder) return false;
              return resolveChapterAuthorProvenance(live) !== "human_locked";
            })
            .map((item) => ({
              chapterId: item.chapterId,
              currentOrder: existingChapterById.get(item.chapterId)!.order,
              targetOrder: item.chapter.chapterOrder,
            })),
        });

      for (const item of plan.updates) {
        if (lateChapterIds.has(item.chapterId)) continue;
        item.chapter.chapterId = item.chapterId;
        const liveChapter = existingChapterById.get(item.chapterId);
        const isManualLocked = Boolean(
          liveChapter && resolveChapterAuthorProvenance(liveChapter) === "human_locked",
        );
        const canSyncField = (field: SyncedPlanField) =>
          (field !== "taskSheet" && field !== "sceneCards") || !skippedPageContracts.has(item.chapter.id);
        const scopedFields = options.scopedChapterFieldsByPlanId;
        if (scopedFields) {
          const allowed = scopedFields.get(item.chapter.id);
          if (!allowed || allowed.size === 0) {
            // Chapter was not modified by this generation; never overwrite its execution row.
            continue;
          }
          const allowAll = allowed.has("chapter");
          const baselineExec = options.baselineExecChaptersById?.get(item.chapterId);
          const candidateSpecs = chapterSyncFields(item.chapter, baselineExec)
            .filter(({ planField }) => (allowAll || allowed.has(planField)) && canSyncField(planField));
          const failedSpecs: typeof candidateSpecs = [];
          const hasLiveProse = Boolean(liveChapter?.content && liveChapter.content.trim().length > 0);
          for (const spec of candidateSpecs) {
            if (spec.planField === "title" && !baselineExec) {
              spec.expectedValue = options.baselineChapterTitlesById?.get(item.chapterId);
            }
            const isProseProtectedField = spec.planField === "title" || spec.planField === "summary";
            const fieldRes = isManualLocked || (isProseProtectedField && hasLiveProse)
              ? { count: 0 }
              : await tx.chapter.updateMany({
                where: {
                  id: item.chapterId,
                  novelId,
                  NOT: { authorProvenance: "human_locked" },
                  ...(isProseProtectedField ? { OR: [{ content: null }, { content: "" }] } : {}),
                  ...(spec.expectedValue !== undefined ? { [spec.dbColumn]: spec.expectedValue } : {}),
                },
                data: { [spec.dbColumn]: spec.nextValue },
              });
            if (fieldRes.count === 1) {
              if (!updatedChapterIds.includes(item.chapterId)) updatedChapterIds.push(item.chapterId);
            } else {
              recordConflictedPlanField(item.chapter.id, spec.planField);
              failedSpecs.push(spec);
            }
          }

          if (failedSpecs.length > 0 && options.syncGuardOutcomes) {
            const latestRow = await tx.chapter.findUnique({
              where: { id: item.chapterId },
              select: {
                title: true,
                content: true,
                expectation: true,
                targetWordCount: true,
                conflictLevel: true,
                revealLevel: true,
                mustAvoid: true,
                taskSheet: true,
                sceneCards: true,
                authorProvenance: true,
              },
            });
            const nowLocked = Boolean(latestRow && resolveChapterAuthorProvenance(latestRow) === "human_locked");
            const nowDrafted = Boolean(latestRow?.content && latestRow.content.trim().length > 0);
            for (const spec of failedSpecs) {
              const isProseProtectedField = spec.planField === "title" || spec.planField === "summary";
              const liveVal = latestRow ? latestRow[spec.dbColumn] : liveChapter?.[spec.dbColumn];
              const expectedStr = spec.expectedValue !== undefined && spec.expectedValue !== null
                ? String(spec.expectedValue)
                : "";
              const currentStr = liveVal !== undefined && liveVal !== null ? String(liveVal) : "";
              const nextStr = spec.nextValue !== undefined && spec.nextValue !== null ? String(spec.nextValue) : "";
              const valuesEqualAfterNorm = expectedStr.trim() === currentStr.trim();
              options.syncGuardOutcomes.push(evaluateWriteGuard({
                targetType: "chapter_plan",
                targetId: item.chapter.id,
                field: spec.planField,
                label: `第 ${item.chapter.chapterOrder} 章·${spec.planField}`,
                expectedValue: expectedStr,
                currentValue: currentStr,
                nextValue: nextStr,
                manualLock: nowLocked,
                manualLockReason: `该章节已人工锁定，已保留作者的 ${spec.planField}。`,
                proseProtected: isProseProtectedField && nowDrafted,
                relatedContextChanged: !nowLocked && !(isProseProtectedField && nowDrafted) && valuesEqualAfterNorm,
                relatedContextReason: `第 ${item.chapter.chapterOrder} 章的 ${spec.planField} 在同步期间已有新修改，已保留作者内容。`,
                canRegenerate: !nowLocked && !(isProseProtectedField && nowDrafted),
              }));
            }
          }
          continue;
        }

        // Ordinary sync compares each changed column with its own pre-transaction value.
        const wantsOrderMove = Boolean(liveChapter && liveChapter.order !== item.chapter.chapterOrder);
        if (isManualLocked && liveChapter) {
          if (wantsOrderMove) {
            orderPreservedByChapterId.set(item.chapterId, liveChapter.order);
          }
          lockedSkippedChapters.push({ order: liveChapter.order, title: liveChapter.title });
          continue;
        }

        const canMoveOrder = wantsOrderMove && !normalSyncBlockedOrderIds.has(item.chapterId);
        if (wantsOrderMove && !canMoveOrder && liveChapter) {
          orderPreservedByChapterId.set(item.chapterId, liveChapter.order);
        }

        let chapterTouched = false;
        let moveApplied = false;

        const resetWorkflow = !item.preserveWorkflowState && liveChapter
          && (liveChapter.generationState !== "planned" || liveChapter.chapterStatus !== "unplanned");
        if (item.clearContent || canMoveOrder || resetWorkflow) {
          const structuralData: Prisma.ChapterUpdateManyMutationInput = {
            ...(canMoveOrder ? { order: item.chapter.chapterOrder } : {}),
            ...(resetWorkflow
              ? {
                generationState: "planned",
                chapterStatus: "unplanned",
              }
              : {}),
            ...(item.clearContent ? { content: "" } : {}),
          };
          const structuralRes = await tx.chapter.updateMany({
            where: {
              id: item.chapterId,
              novelId,
              ...(canMoveOrder && liveChapter ? { order: liveChapter.order } : {}),
              ...(resetWorkflow && liveChapter ? {
                generationState: liveChapter.generationState,
                chapterStatus: liveChapter.chapterStatus,
                content: liveChapter.content,
              } : {}),
              ...(item.clearContent && liveChapter
                ? {
                  content: liveChapter.content,
                  ...(liveChapter.humanEditedAt !== undefined ? { humanEditedAt: liveChapter.humanEditedAt } : {}),
                  ...(liveChapter.updatedAt !== undefined ? { updatedAt: liveChapter.updatedAt } : {}),
                }
                : {}),
              NOT: { authorProvenance: "human_locked" },
            },
            data: structuralData,
          });
          if (item.clearContent && structuralRes.count !== 1) {
            throw new AppError(
              "待清空正文的章节在同步期间已被修改或锁定，已中止本次同步以保护正文，请重新预览。",
              409,
              { uiMessage: { key: "serviceErrors:syncStoppedBecauseAChapterMarkedForClearingWasEdited" }, code: "SYNC_CLEAR_CONTENT_CONFLICT" },
            );
          }
          if (structuralRes.count > 0) {
            chapterTouched = true;
            if (canMoveOrder) moveApplied = true;
          } else if (liveChapter) {
            if (wantsOrderMove) {
              orderPreservedByChapterId.set(item.chapterId, liveChapter.order);
            }
            concurrentFieldWarnings.push(`第${liveChapter.order}章《${liveChapter.title}》的章序或写作状态已变化，本次跳过同步。`);
            continue;
          }
        }

        const changedSpecs = chapterSyncFields(item.chapter, liveChapter)
          .filter(({ changed, planField }) => changed && canSyncField(planField));
        const appliedSet = new Set<string>();
        ordinaryAppliedFieldsByPlanId.set(item.chapter.id, appliedSet);
        for (const spec of changedSpecs) {
          const fieldRes = await tx.chapter.updateMany({
            where: {
              id: item.chapterId,
              novelId,
              NOT: { authorProvenance: "human_locked" },
              ...(spec.expectedValue !== undefined ? { [spec.dbColumn]: spec.expectedValue } : {}),
            },
            data: { [spec.dbColumn]: spec.nextValue },
          });
          if (fieldRes.count > 0) {
            chapterTouched = true;
            appliedSet.add(spec.planField);
          } else {
            recordConflictedPlanField(item.chapter.id, spec.planField);
            concurrentFieldWarnings.push(
              `第${item.chapter.chapterOrder}章《${item.chapter.title}》的「${spec.label}」在同步期间已被修改或锁定，已自动保留最新内容。`,
            );
          }
        }

        if (chapterTouched) {
          updatedChapterIds.push(item.chapterId);
          if (moveApplied) {
            actualMoveCount += 1;
          } else {
            actualUpdateCount += 1;
          }
        }
      }
      if (!options.scopedChapterFieldsByPlanId) {
        const finalOrders = (await tx.chapter.findMany({
          where: { novelId },
          select: { order: true },
        })).map((row) => row.order);
        if (new Set(finalOrders).size !== finalOrders.length) {
          throw new AppError("章节顺序同步会造成重复章序，已自动中止以保护现有章节。", 409, { uiMessage: { key: "serviceErrors:syncStoppedToPreventDuplicateChapterNumbersAndProtectExisting" } });
        }
        plan.preview.moveCount = actualMoveCount;
        plan.preview.updateCount = actualUpdateCount;
      }
      if (updatedChapterIds.length > 0) {
        await tx.storyPlan.updateMany({
          where: { novelId, level: "chapter", chapterId: { in: updatedChapterIds } },
          data: { status: "stale" },
        });
      }
      // Mirror untouched or conflicted live Chapter fields (and preserved orders on locked/colliding swaps)
      // back into the workspace so reopening the planning page stays consistent with Chapter rows.
      let volumesWithLinks = this.applyChapterLinks(documentToPersist.volumes, linkUpdates);
      if (
        options.scopedChapterFieldsByPlanId
        || orderPreservedByChapterId.size > 0
        || conflictedPlanFieldsByPlanId.size > 0
        || ordinaryAppliedFieldsByPlanId.size > 0
      ) {
        const liveChaptersForMirror = await tx.chapter.findMany({
          where: { novelId },
          select: {
            id: true,
            title: true,
            order: true,
            expectation: true,
            targetWordCount: true,
            conflictLevel: true,
            revealLevel: true,
            mustAvoid: true,
            taskSheet: true,
            sceneCards: true,
          },
        });
        const liveById = new Map(liveChaptersForMirror.map((row) => [row.id, row]));
        volumesWithLinks = volumesWithLinks.map((volume) => ({
          ...volume,
          chapters: volume.chapters.map((chapter) => {
            const live = chapter.chapterId ? liveById.get(chapter.chapterId) : undefined;
            if (!live) return chapter;
            let nextChapter = chapter;
            const conflicts = conflictedPlanFieldsByPlanId.get(chapter.id);
            if (options.scopedChapterFieldsByPlanId) {
              const allowed = options.scopedChapterFieldsByPlanId.get(chapter.id);
              const titleWasGenerated = Boolean(allowed && (allowed.has("chapter") || allowed.has("title")));
              const baselineExec = options.baselineExecChaptersById?.get(live.id);
              const baselineExecTitle = baselineExec
                ? baselineExec.title
                : options.baselineChapterTitlesById?.get(live.id);
              const baselinePlanTitle = options.baselinePlanTitlesByPlanId?.get(chapter.id);
              const execTitleChanged = baselineExecTitle !== undefined
                ? live.title.trim() !== baselineExecTitle.trim()
                : true;
              const planTitleChanged = baselinePlanTitle !== undefined
                && nextChapter.title.trim() !== baselinePlanTitle.trim();
              if (conflicts?.has("title")) {
                if (typeof live.title === "string" && live.title !== nextChapter.title) {
                  nextChapter = { ...nextChapter, title: live.title };
                }
              } else if (!titleWasGenerated && typeof live.title === "string" && live.title !== nextChapter.title) {
                // W8: Compare planning and execution titles against their own baselines so a
                // planning-only title save (`syncToChapterExecution: false`) is never rolled back.
                if (execTitleChanged && !planTitleChanged) {
                  nextChapter = { ...nextChapter, title: live.title };
                } else if (execTitleChanged && planTitleChanged) {
                  options.syncGuardOutcomes?.push(evaluateWriteGuard({
                    targetType: "chapter_plan",
                    targetId: chapter.id,
                    field: "title",
                    label: `第 ${chapter.chapterOrder} 章·title`,
                    expectedValue: baselinePlanTitle,
                    currentValue: nextChapter.title,
                    nextValue: live.title,
                    relatedContextChanged: true,
                    relatedContextReason: `第 ${chapter.chapterOrder} 章标题在规划区和章节编辑器均被分别修改，已保留规划区标题。`,
                    canRegenerate: true,
                  }));
                }
              }
            }
            // Mirror real concurrent edits only. Converting an omitted conflictLevel to null
            // would implicitly set conflictLevelSource to "ai" on an unrelated title save.
            const applied = ordinaryAppliedFieldsByPlanId.get(chapter.id);
            const original = existingChapterById.get(live.id);
            for (const { planField, dbColumn } of syncedChapterFields) {
              if (options.scopedChapterFieldsByPlanId && planField === "title") continue;
              if (!conflicts?.has(planField)) {
                if (!applied || applied.has(planField) || !original || original[dbColumn] === live[dbColumn]) continue;
                if (planField === "conflictLevel" && nextChapter.conflictLevelSource === "user") continue;
                if ((planField === "taskSheet" || planField === "sceneCards") && skippedPageContracts.has(chapter.id)) continue;
              }
              const value = live[dbColumn];
              if (value === undefined) continue;
              nextChapter = {
                ...nextChapter,
                [planField]: planField === "summary" ? live.expectation?.trim() || chapter.summary : value,
              };
            }
            const preservedOrder = orderPreservedByChapterId.get(live.id);
            if (preservedOrder !== undefined && nextChapter.chapterOrder !== preservedOrder) {
              nextChapter = { ...nextChapter, chapterOrder: preservedOrder };
            }
            return nextChapter;
          }).sort((a, b) => a.chapterOrder - b.chapterOrder),
        }));
      }
      const linkedDocument = {
        ...documentToPersist,
        volumes: volumesWithLinks,
        activeVersionId: versionId,
        source: "volume" as const,
      };
      await tx.volumePlanVersion.update({
        where: { id: versionId },
        data: {
          contentJson: serializeVolumeWorkspaceDocument(linkedDocument),
        },
      });
      await persistActiveVolumeWorkspace(tx, novelId, linkedDocument, versionId, {
        syncDerivedOutline: options.syncDerivedOutline,
        previousDerivedOutline: previousVersionDoc?.derivedOutline ?? "",
        previousDerivedStructuredOutline: previousVersionDoc?.derivedStructuredOutline ?? "",
      });
      await recordUnsyncedPlanExecBaselines(tx, novelId, previousVersionDoc, linkedDocument);
      for (const volume of linkedDocument.volumes) for (const chapter of volume.chapters) {
        const range = input.executionContractChapterRange;
        if (!range || (chapter.chapterOrder >= range.startOrder && chapter.chapterOrder <= range.endOrder)) {
          if (skippedPageContracts.has(chapter.id)) continue;
          await completePageContractSync(tx, novelId, chapter);
        }
      }
      const warnings = [
        ...linkedDocument.volumes.flatMap(volume => volume.chapters)
          .filter(chapter => skippedPageContracts.has(chapter.id)).map(chapter =>
            `第${chapter.chapterOrder}章《${chapter.title}》需依据新合同重新准备任务单和场景卡，本次跳过其执行文本同步；请重新准备后再同步或写作。`),
        ...lockedSkippedChapters.map(chapter =>
          `第${chapter.order}章《${chapter.title}》已人工锁定，本次跳过覆盖其标题、摘要、目标字数等执行字段。`),
        ...concurrentFieldWarnings,
      ];
      if (warnings.length) plan.preview.warnings = warnings;
    });

    if (options.emitEvent !== false) {
      this.deps.emitVolumeUpdated(novelId, options.volumeUpdateReason ?? "chapter_sync");
    }
    if (options.syncPayoffLedger ?? shouldSyncPayoffLedger) {
      this.deps.syncPayoffLedger(novelId);
    }
    return plan.preview;
  }

  private assertSyncableChapterExecutionContracts(
    document: VolumePlanDocument,
    chapterRange?: VolumeSyncInput["executionContractChapterRange"],
    skippedPageContracts: ReadonlySet<string> = new Set(),
  ): void {
    for (const volume of document.volumes) {
      for (const chapter of volume.chapters) {
        if (skippedPageContracts.has(chapter.id)) continue;
        if (
          chapterRange
          && (chapter.chapterOrder < chapterRange.startOrder || chapter.chapterOrder > chapterRange.endOrder)
        ) {
          continue;
        }
        const hasExecutionArtifact = Boolean(chapter.taskSheet?.trim() || chapter.sceneCards?.trim());
        if (!hasExecutionArtifact) {
          continue;
        }
        const result = assessChapterExecutionContractShape({
          novelId: document.novelId,
          volumeId: volume.id,
          chapterId: chapter.id,
          chapterOrder: chapter.chapterOrder,
          title: chapter.title,
          summary: chapter.summary,
          purpose: chapter.purpose,
          exclusiveEvent: chapter.exclusiveEvent,
          endingState: chapter.endingState,
          nextChapterEntryState: chapter.nextChapterEntryState,
          conflictLevel: chapter.conflictLevel,
          revealLevel: chapter.revealLevel,
          targetWordCount: chapter.targetWordCount,
          mustAvoid: chapter.mustAvoid,
          payoffRefs: chapter.payoffRefs,
          taskSheet: chapter.taskSheet,
          sceneCards: chapter.sceneCards,
        });
        if (!result.canEnterExecution) {
          throw new Error(`第 ${chapter.chapterOrder} 章执行合同未通过质量门禁，不能连接到章节执行区。${formatChapterTaskSheetQualityFailure(result)}`);
        }
      }
    }
  }

  private assertDestructiveSyncConfirmation(
    plannedDeleteIds: readonly string[],
    plannedClearIds: readonly string[],
    existingChapterById: ReadonlyMap<string, {
      id: string;
      order: number;
      content: string | null;
      authorProvenance?: string | null;
      updatedAt?: Date;
    }>,
    confirmedTargets: readonly VolumeSyncDestructiveTargetConfirmation[] | undefined,
  ): void {
    if (!confirmedTargets
      || new Set(confirmedTargets.map((target) => target.chapterId)).size !== confirmedTargets.length) {
      throw new AppError(
        "删除章节或清空正文需要完整且无重复的确认清单，请重新预览并确认受影响章节。",
        409,
        { uiMessage: { key: "serviceErrors:deletingChaptersOrClearingTextRequiresACompleteChecklistWithout" }, code: "SYNC_PREVIEW_CONFIRMATION_REQUIRED" },
      );
    }

    const confirmedDeletes = new Map<string, VolumeSyncDestructiveTargetConfirmation>();
    const confirmedClears = new Map<string, VolumeSyncDestructiveTargetConfirmation>();
    for (const target of confirmedTargets) {
      if (target.action === "delete") {
        confirmedDeletes.set(target.chapterId, target);
      } else if (target.action === "clear_content") {
        confirmedClears.set(target.chapterId, target);
      }
    }

    const verifyTarget = (
      chapterId: string,
      expected: VolumeSyncDestructiveTargetConfirmation | undefined,
      label: string,
    ) => {
      const live = existingChapterById.get(chapterId);
      if (!expected || !live) {
        throw new AppError(
          `${label}不在预览确认清单中，已中止同步以保护未确认内容，请重新预览。`,
          409,
          { uiMessage: { key: "serviceErrors:isntOnTheConfirmedListSyncStoppedToProtectUnconfirmed", params: { value: String(label) } }, code: "SYNC_PREVIEW_SCOPE_MISMATCH" },
        );
      }
      if (
        typeof expected.expectedOrder !== "number"
        || typeof expected.expectedContentHash !== "string"
        || expected.expectedContentHash.trim().length === 0
        || typeof expected.expectedHasContent !== "boolean"
      ) {
        throw new AppError(
          `${label}的预览确认清单缺少章节版本或正文摘要依据，已拒绝执行，请重新预览。`,
          409,
          { uiMessage: { key: "serviceErrors:lacksAVersionOrTextDigestOnTheChecklistThe", params: { value: String(label) } }, code: "SYNC_PREVIEW_CONFIRMATION_INCOMPLETE" },
        );
      }
      if (resolveChapterAuthorProvenance(live) === "human_locked") {
        throw new AppError(
          `${label}已人工锁定，无法执行删除或清空，请先解锁或重新预览。`,
          409,
          { uiMessage: { key: "serviceErrors:isLockedAgainstDeletionOrClearingUnlockItOrPreview", params: { value: String(label) } }, code: "SYNC_PREVIEW_TARGET_LOCKED" },
        );
      }
      if (live.order !== expected.expectedOrder) {
        throw new AppError(
          `${label}的章序在预览后已变化，已中止同步，请重新预览。`,
          409,
          { uiMessage: { key: "serviceErrors:theOrderOfChangedAfterPreviewSyncStoppedPreviewAgain", params: { value: String(label) } }, code: "SYNC_PREVIEW_TARGET_CHANGED" },
        );
      }
      const liveHasContent = Boolean(live.content?.trim());
      if (liveHasContent !== expected.expectedHasContent) {
        throw new AppError(
          `${label}在预览后已新增或修改正文，已中止同步以保护正文，请重新预览。`,
          409,
          { uiMessage: { key: "serviceErrors:textWasAddedToOrChangedInAfterPreviewSync", params: { value: String(label) } }, code: "SYNC_PREVIEW_TARGET_CHANGED" },
        );
      }
      if (computeChapterContentDigest(live.content) !== expected.expectedContentHash) {
        throw new AppError(
          `${label}的正文在预览后已更新，已中止同步以保护最新稿件，请重新预览。`,
          409,
          { uiMessage: { key: "serviceErrors:theTextOfChangedAfterPreviewSyncStoppedToProtect", params: { value: String(label) } }, code: "SYNC_PREVIEW_TARGET_CHANGED" },
        );
      }
      if (
        expected.expectedUpdatedAt !== undefined
        && expected.expectedUpdatedAt !== null
        && live.updatedAt
        && normalizeSyncTimestamp(live.updatedAt) !== normalizeSyncTimestamp(expected.expectedUpdatedAt)
      ) {
        throw new AppError(
          `${label}在预览后已有新改动，已中止同步，请重新预览。`,
          409,
          { uiMessage: { key: "serviceErrors:changedAfterPreviewSyncStoppedPreviewAgain", params: { value: String(label) } }, code: "SYNC_PREVIEW_TARGET_CHANGED" },
        );
      }
    };

    if (confirmedDeletes.size !== plannedDeleteIds.length) {
      throw new AppError(
        "待删除章节范围与预览确认清单不一致（可能新增或删除了章节），已中止同步，请重新预览。",
        409,
        { uiMessage: { key: "serviceErrors:theDeletionRangeNoLongerMatchesTheChecklistChaptersMay" }, code: "SYNC_PREVIEW_SCOPE_MISMATCH" },
      );
    }
    for (const chapterId of plannedDeleteIds) {
      verifyTarget(chapterId, confirmedDeletes.get(chapterId), "待删除章节");
    }

    if (confirmedClears.size !== plannedClearIds.length) {
      throw new AppError(
        "待清空正文范围与预览确认清单不一致，已中止同步，请重新预览。",
        409,
        { uiMessage: { key: "serviceErrors:theRangeToClearNoLongerMatchesTheChecklistSync" }, code: "SYNC_PREVIEW_SCOPE_MISMATCH" },
      );
    }
    for (const chapterId of plannedClearIds) {
      verifyTarget(chapterId, confirmedClears.get(chapterId), "待清空正文的章节");
    }
  }
}
