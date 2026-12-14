import type { Prisma } from "@prisma/client";
import type {
  VolumePlanDocument,
  VolumePlan,
  VolumeSyncPreview,
} from "@ai-novel/shared/types/novel";
import {
  assessChapterExecutionContractShape,
  formatChapterTaskSheetQualityFailure,
} from "@ai-novel/shared/types/chapterTaskSheetQuality";
import { prisma } from "../../../db/prisma";
import type { VolumeUpdateReason } from "../../../events/publisher";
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
        expectation: true,
        targetWordCount: true,
        conflictLevel: true,
        revealLevel: true,
        mustAvoid: true,
        taskSheet: true,
        sceneCards: true,
      },
    });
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
      for (const item of plan.updates) {
        item.chapter.chapterId = item.chapterId;
        await tx.chapter.updateMany({
          where: { id: item.chapterId, novelId },
          data: {
            title: item.chapter.title,
            order: item.chapter.chapterOrder,
            expectation: item.chapter.summary,
            targetWordCount: item.chapter.targetWordCount ?? null,
            conflictLevel: item.chapter.conflictLevel ?? null,
            revealLevel: item.chapter.revealLevel ?? null,
            mustAvoid: item.chapter.mustAvoid ?? null,
            ...(!skippedPageContracts.has(item.chapter.id) ? {
              taskSheet: item.chapter.taskSheet?.trim() || null,
              sceneCards: item.chapter.sceneCards ?? null,
            } : {}),
            ...(!item.preserveWorkflowState
              ? {
                generationState: "planned",
                chapterStatus: "unplanned",
              }
              : {}),
            ...(item.clearContent ? { content: "" } : {}),
          },
        });
      }
      if (plan.updates.length > 0) {
        await tx.storyPlan.updateMany({
          where: { novelId, level: "chapter", chapterId: { in: plan.updates.map((item) => item.chapterId) } },
          data: { status: "stale" },
        });
      }
      for (const item of plan.deletes) {
        await tx.chapter.deleteMany({
          where: { id: item.chapterId, novelId },
        });
      }
      const linkedDocument = {
        ...documentToPersist,
        volumes: this.applyChapterLinks(documentToPersist.volumes, linkUpdates),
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
