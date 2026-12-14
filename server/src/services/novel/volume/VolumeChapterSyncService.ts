import type { Prisma } from "@prisma/client";
import type {
  VolumePlanDocument,
  VolumePlan,
  VolumeSyncPreview,
} from "@ai-novel/shared/types/novel";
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
import { assertExpectedActiveVolumeVersion } from "./volumeRegenerationGuard";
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
   * leaving untouched chapters and fields (including concurrently renamed or human_locked titles) intact.
   */
  scopedChapterFieldsByPlanId?: ReadonlyMap<string, ReadonlySet<string>>;
  baselineChapterTitlesById?: ReadonlyMap<string, string>;
  syncGuardOutcomes?: WriteGuardItemOutcome[];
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
      const documentToPersist = options.preserveConcurrentVolumeEdits
        ? await (async () => {
          const [latestVersion, latestVolumes] = await Promise.all([
            getActiveVersionRow(novelId, tx),
            listActiveVolumeRows(novelId, tx),
          ]);
          const baseDoc = latestVersion
            ? normalizeVolumeWorkspaceDocument(novelId, latestVersion.contentJson, { activeVersionId: latestVersion.id })
            : buildVolumeWorkspaceDocument({ novelId, volumes: latestVolumes });
          return latestVolumes.length > 0 ? mergeSavedRouteRows(baseDoc, latestVolumes) : baseDoc;
        })()
        : mergedDocument;
      const { versionId } = await this.deps.ensureActiveVersionRecord(tx, novelId, documentToPersist);
      if (options.reviewedPlanVersionId && versionId !== options.reviewedPlanVersionId) throw new Error("卷规划在同步时有变化，请按最新规划继续。");
      const linkUpdates: Array<{ volumeChapterId: string; chapterId: string }> = [...plan.links];
      const skippedPageContracts = new Set<string>();
      const chapterIdByPlanId = new Map(plan.links.map(link => [link.volumeChapterId, link.chapterId]));
      for (const volume of mergedDocument.volumes) for (const chapter of volume.chapters) {
        chapter.chapterId ??= chapterIdByPlanId.get(chapter.id);
        if (chapter.chapterId && await shouldSkipStalePageContractSync(tx, novelId, chapter)) {
          skippedPageContracts.add(chapter.id);
        }
      }
      if (!input.allowIncompleteExecutionContracts) {
        this.assertSyncableChapterExecutionContracts(mergedDocument, input.executionContractChapterRange, skippedPageContracts);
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
      const titleConflictPlanIds = new Set<string>();
      const orderPreservedByChapterId = new Map<string, number>();
      let actualMoveCount = 0;

      // For normal (non-scoped) sync, resolve chapter order collisions across ALL novel chapters
      // so a human_locked chapter's reserved slot blocks the other half of a swap from creating duplicate orders.
      const normalSyncBlockedOrderIds = options.scopedChapterFieldsByPlanId
        ? new Set<string>()
        : resolveChapterOrderCollisions({
          allChapters: existingChapters.map((c) => ({ id: c.id, order: c.order })),
          plannedCandidates: plan.updates
            .filter((item) => {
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
        item.chapter.chapterId = item.chapterId;
        const liveChapter = existingChapterById.get(item.chapterId);
        const isManualLocked = Boolean(
          liveChapter && resolveChapterAuthorProvenance(liveChapter) === "human_locked",
        );
        const scopedFields = options.scopedChapterFieldsByPlanId;
        if (scopedFields) {
          const allowed = scopedFields.get(item.chapter.id);
          if (!allowed || allowed.size === 0) {
            // Chapter was not modified by this generation; never overwrite its execution row.
            continue;
          }
          const allowAll = allowed.has("chapter");
          const nonTitleData: Prisma.ChapterUpdateManyMutationInput = {};
          if (allowAll || allowed.has("summary")) {
            nonTitleData.expectation = item.chapter.summary;
          }
          if (allowAll || allowed.has("targetWordCount")) {
            nonTitleData.targetWordCount = item.chapter.targetWordCount ?? null;
          }
          if (allowAll || allowed.has("conflictLevel")) {
            nonTitleData.conflictLevel = item.chapter.conflictLevel ?? null;
          }
          if (allowAll || allowed.has("revealLevel")) {
            nonTitleData.revealLevel = item.chapter.revealLevel ?? null;
          }
          if (allowAll || allowed.has("mustAvoid")) {
            nonTitleData.mustAvoid = item.chapter.mustAvoid ?? null;
          }
          if (!skippedPageContracts.has(item.chapter.id)) {
            if (allowAll || allowed.has("taskSheet")) {
              nonTitleData.taskSheet = item.chapter.taskSheet?.trim() || null;
            }
            if (allowAll || allowed.has("sceneCards")) {
              nonTitleData.sceneCards = item.chapter.sceneCards ?? null;
            }
          }
          if (Object.keys(nonTitleData).length > 0) {
            const res = await tx.chapter.updateMany({
              where: { id: item.chapterId, novelId },
              data: nonTitleData,
            });
            if (res.count > 0) updatedChapterIds.push(item.chapterId);
          }

          if (allowAll || allowed.has("title")) {
            const expectedExecTitle = options.baselineChapterTitlesById?.get(item.chapterId);
            const titleRes = isManualLocked
              ? { count: 0 }
              : await tx.chapter.updateMany({
                where: {
                  id: item.chapterId,
                  novelId,
                  NOT: { authorProvenance: "human_locked" },
                  ...(expectedExecTitle !== undefined ? { title: expectedExecTitle } : {}),
                },
                data: { title: item.chapter.title },
              });
            if (titleRes.count === 1) {
              if (!updatedChapterIds.includes(item.chapterId)) updatedChapterIds.push(item.chapterId);
            } else {
              titleConflictPlanIds.add(item.chapter.id);
              const latestRow = await tx.chapter.findUnique({
                where: { id: item.chapterId },
                select: { title: true, authorProvenance: true },
              });
              const nowLocked = Boolean(latestRow && resolveChapterAuthorProvenance(latestRow) === "human_locked");
              options.syncGuardOutcomes?.push(evaluateWriteGuard({
                targetType: "chapter_plan",
                targetId: item.chapter.id,
                field: "title",
                label: `第 ${item.chapter.chapterOrder} 章·title`,
                expectedValue: expectedExecTitle ?? item.chapter.title,
                currentValue: latestRow?.title ?? liveChapter?.title ?? "",
                nextValue: item.chapter.title,
                manualLock: nowLocked,
                manualLockReason: "该章节标题已人工锁定，已保留作者标题。",
                canRegenerate: !nowLocked,
              }));
            }
          }
          continue;
        }

        const wantsOrderMove = Boolean(liveChapter && liveChapter.order !== item.chapter.chapterOrder);
        const canMoveOrder = wantsOrderMove && !isManualLocked && !normalSyncBlockedOrderIds.has(item.chapterId);
        if (wantsOrderMove && !canMoveOrder && liveChapter) {
          orderPreservedByChapterId.set(item.chapterId, liveChapter.order);
        }

        const updateData: Prisma.ChapterUpdateManyMutationInput = {
          ...(!isManualLocked ? { title: item.chapter.title } : {}),
          ...(canMoveOrder ? { order: item.chapter.chapterOrder } : {}),
          expectation: item.chapter.summary,
          targetWordCount: item.chapter.targetWordCount ?? null,
          conflictLevel: item.chapter.conflictLevel ?? null,
          revealLevel: item.chapter.revealLevel ?? null,
          mustAvoid: item.chapter.mustAvoid ?? null,
          ...(!skippedPageContracts.has(item.chapter.id) ? {
            taskSheet: item.chapter.taskSheet?.trim() || null,
            sceneCards: item.chapter.sceneCards ?? null,
          } : {}),
          ...(!item.preserveWorkflowState && !isManualLocked
            ? {
              generationState: "planned",
              chapterStatus: "unplanned",
            }
            : {}),
          ...(item.clearContent && !isManualLocked ? { content: "" } : {}),
        };
        const updateRes = await tx.chapter.updateMany({
          where: {
            id: item.chapterId,
            novelId,
            ...(canMoveOrder && liveChapter ? { order: liveChapter.order } : {}),
            ...(isManualLocked ? {} : { NOT: { authorProvenance: "human_locked" } }),
          },
          data: updateData,
        });
        if (updateRes.count > 0) {
          updatedChapterIds.push(item.chapterId);
          if (canMoveOrder) actualMoveCount += 1;
        } else if (wantsOrderMove && liveChapter) {
          orderPreservedByChapterId.set(item.chapterId, liveChapter.order);
        }
      }
      if (!options.scopedChapterFieldsByPlanId) {
        const finalOrders = (await tx.chapter.findMany({
          where: { novelId },
          select: { order: true },
        })).map((row) => row.order);
        if (new Set(finalOrders).size !== finalOrders.length) {
          throw new AppError("章节顺序同步会造成重复章序，已自动中止以保护现有章节。", 409);
        }
        plan.preview.moveCount = actualMoveCount;
      }
      if (updatedChapterIds.length > 0) {
        await tx.storyPlan.updateMany({
          where: { novelId, level: "chapter", chapterId: { in: updatedChapterIds } },
          data: { status: "stale" },
        });
      }
      for (const item of plan.deletes) {
        await tx.chapter.deleteMany({
          where: { id: item.chapterId, novelId },
        });
      }
      // Mirror untouched or conflicted live Chapter titles (and preserved orders on locked/colliding swaps)
      // back into the workspace so reopening the planning page stays consistent with Chapter rows.
      let volumesWithLinks = this.applyChapterLinks(documentToPersist.volumes, linkUpdates);
      if (options.scopedChapterFieldsByPlanId || orderPreservedByChapterId.size > 0) {
        const liveChaptersForMirror = await tx.chapter.findMany({
          where: { novelId },
          select: { id: true, title: true, order: true },
        });
        const liveById = new Map(liveChaptersForMirror.map((row) => [row.id, row]));
        volumesWithLinks = volumesWithLinks.map((volume) => ({
          ...volume,
          chapters: volume.chapters.map((chapter) => {
            const live = chapter.chapterId ? liveById.get(chapter.chapterId) : undefined;
            if (!live) return chapter;
            let nextChapter = chapter;
            if (options.scopedChapterFieldsByPlanId) {
              const allowed = options.scopedChapterFieldsByPlanId.get(chapter.id);
              const titleWasGenerated = Boolean(allowed && (allowed.has("chapter") || allowed.has("title")));
              if ((!titleWasGenerated || titleConflictPlanIds.has(chapter.id)) && live.title !== chapter.title) {
                nextChapter = { ...nextChapter, title: live.title };
              }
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
      await persistActiveVolumeWorkspace(tx, novelId, linkedDocument, versionId);
      for (const volume of linkedDocument.volumes) for (const chapter of volume.chapters) {
        const range = input.executionContractChapterRange;
        if (!range || (chapter.chapterOrder >= range.startOrder && chapter.chapterOrder <= range.endOrder)) {
          if (skippedPageContracts.has(chapter.id)) continue;
          await completePageContractSync(tx, novelId, chapter);
        }
      }
      const warnings = linkedDocument.volumes.flatMap(volume => volume.chapters)
        .filter(chapter => skippedPageContracts.has(chapter.id)).map(chapter =>
          `第${chapter.chapterOrder}章《${chapter.title}》需依据新合同重新准备任务单和场景卡，本次跳过其执行文本同步；请重新准备后再同步或写作。`);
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
}
