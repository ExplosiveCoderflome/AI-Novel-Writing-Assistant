import type { VolumePlan } from "@ai-novel/shared/types/novel";
import type {
  NovelSnapshotChapterImpact,
  NovelSnapshotManualLockedItem,
  NovelSnapshotMeta,
  NovelSnapshotOutlineBindingImpact,
  NovelSnapshotPostRestoreFollowUpItem,
  NovelSnapshotRestoreChapterField,
  NovelSnapshotRestoreManifestChapterTarget,
  NovelSnapshotRestoreOptions,
  NovelSnapshotRestorePreview,
  NovelSnapshotRestoreResult,
  NovelSnapshotSource,
  NovelSnapshotVoiceSampleImpact,
  NovelSnapshotVolumePlanImpact,
  NovelSnapshotWorldSliceImpact,
} from "@ai-novel/shared/types/novelSnapshot";
import type { WriteGuardItemOutcome } from "@ai-novel/shared/types/writeGuard";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { isInternalNovelSnapshotTrigger } from "./internalNovelSnapshots";
import { readPreservedChapterFields } from "../../../modules/planning/outline/constraints";
import { resolveChapterAuthorProvenance } from "../chapterEditor/domain/chapterProvenance";
import { extractAttributedVoiceQuotesFromEvidence } from "../characterDialogue/voiceContext";
import {
  VOLUME_CONTENT_CONFLICT_ERROR_CODE,
  VOLUME_VERSION_SWITCHED_ERROR_CODE,
} from "../volume/volumeRegenerationGuard";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../writeGuard";
import { deriveNovelSnapshotCoverage } from "./snapshotCoverage";
import { buildRestorePreviewSafetySummary, buildSnapshotRestoreChecklist } from "./snapshotRestoreChecklist";
import {
  assertNoActiveBackgroundExecution,
  createAndVerifyPreRestoreBackup,
  fenceStaleExecutionsAfterRestore,
  inspectActiveBackgroundExecutions,
} from "./snapshotRestoreSafety";
import { runChapterPostRestoreFollowUps } from "./snapshotPostRestoreFollowUp";
import {
  computeVolumePlanContentDigest,
  evaluateChapterRestoreDecision,
  evaluateVolumePlanRestoreDecision,
  extractPlannedChapterFields,
  groupOrderSwapComponents,
  isOutlineProtectionError,
  resolveChapterOrderCollisions,
} from "./snapshotRestoreGuards";
import {
  buildRestoreConfirmationManifest,
  digestActiveVolumeVersionContent,
  hashSnapshotFieldValue,
  recordRestoreConfirmationManifest,
  rejectRestoreDrift,
  validateConfirmedRestoreTargets,
  verifyAndConsumeLiveRestoreManifest,
} from "./snapshotRestoreManifest";

import {
  buildEnrichedSnapshotData,
  normalizeSnapshotText as normalizeText,
  parseSnapshotJsonSafe as parseJsonSafe,
  parseStoredNovelSnapshot,
  summarizeWorldSlice,
  type SnapshotCreateMetaInput,
  type StoredNovelSnapshotChapter,
  type StoredNovelSnapshotPayload,
} from "./novelSnapshotPayload";

export {
  buildEnrichedSnapshotData,
  parseStoredNovelSnapshot,
  type SnapshotCreateMetaInput,
  type StoredNovelSnapshotChapter,
  type StoredNovelSnapshotPayload,
};

function resolveSelectedChapterSet(selectedChapterIds?: string[]): Set<string> | null {
  return Array.isArray(selectedChapterIds) ? new Set(selectedChapterIds) : null;
}

export async function previewRestoreFromSnapshot(
  novelId: string,
  snapshotId: string,
  options: NovelSnapshotRestoreOptions = {},
): Promise<NovelSnapshotRestorePreview> {
  const preserveManualLocked = options.preserveManualLocked !== false;
  const restoreVolumePlan = options.restoreVolumePlan !== false;
  const forceRestoreVolumePlan = options.forceRestoreVolumePlan === true;
  const skipUnchanged = options.skipUnchanged !== false;
  const selectedChapterSet = resolveSelectedChapterSet(options.selectedChapterIds);

  const snapshot = await prisma.novelSnapshot.findFirst({
    where: { id: snapshotId, novelId },
  });
  if (!snapshot || isInternalNovelSnapshotTrigger(snapshot.triggerType)) {
    throw new AppError("未找到目标版本快照。", 404, { uiMessage: { key: "serviceErrors:versionSnapshotNotFound" } });
  }

  const [novel, activeVersion, outlineBinding, preservedFields, mindSnapshots, activeExecutionCheck, finalApproval] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: novelId },
      select: {
        id: true,
        outline: true,
        structuredOutline: true,
        storyWorldSliceJson: true,
        chapters: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            order: true,
            title: true,
            content: true,
            authorProvenance: true,
            humanEditedAt: true,
            updatedAt: true,
          },
        },
      },
    }),
    typeof prisma.volumePlanVersion?.findFirst === "function"
      ? prisma.volumePlanVersion.findFirst({
        where: { novelId, status: "active" },
        orderBy: [{ version: "desc" }],
        select: { id: true, version: true, contentJson: true },
      })
      : Promise.resolve(null),
    typeof prisma.outlineBookBinding?.findUnique === "function"
      ? prisma.outlineBookBinding.findUnique({
        where: { novelId },
        select: { projectId: true, revisionId: true, revisionVersion: true },
      })
      : Promise.resolve(null),
    typeof prisma.outlineBookBinding?.findUnique === "function"
      ? readPreservedChapterFields(prisma, novelId)
      : Promise.resolve(new Map<string, ReadonlySet<string>>()),
    typeof prisma.characterMindSnapshot?.findMany === "function"
      ? prisma.characterMindSnapshot.findMany({
        where: { novelId, sourceChapterId: { not: null } },
        select: {
          characterId: true,
          evidenceJson: true,
          updatedAt: true,
          character: { select: { name: true } },
          sourceChapter: { select: { id: true, order: true, content: true, humanEditedAt: true } },
        },
        orderBy: [{ createdAt: "desc" }],
        take: 100,
      })
      : Promise.resolve([]),
    inspectActiveBackgroundExecutions(novelId),
    typeof prisma.directorFinalApproval?.findUnique === "function"
      ? prisma.directorFinalApproval.findUnique({ where: { novelId }, select: { confirmedVersion: true } })
      : Promise.resolve(null),
  ]);

  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }

  const { payload, meta } = parseStoredNovelSnapshot(snapshot.snapshotData, snapshot.triggerType, snapshot.label);
  const currentChaptersById = new Map(novel.chapters.map((chapter) => [chapter.id, chapter]));
  const guardOutcomes: WriteGuardItemOutcome[] = [];
  const manualLockedItems: NovelSnapshotManualLockedItem[] = [];

  const outlineChanged = payload.outline !== undefined
    && normalizeText(payload.outline) !== normalizeText(novel.outline);
  const structuredOutlineChanged = payload.structuredOutline !== undefined
    && normalizeText(payload.structuredOutline) !== normalizeText(novel.structuredOutline);

  if (payload.outline !== undefined) {
    guardOutcomes.push(evaluateWriteGuard({
      targetType: "volume_plan",
      targetId: novelId,
      field: "outline",
      label: "作品大纲",
      currentValue: novel.outline ?? "",
      nextValue: payload.outline ?? "",
      duplicateOrNoop: skipUnchanged && !outlineChanged,
      duplicateOrNoopReason: "作品大纲与当前内容一致，恢复时将跳过。",
      canRegenerate: false,
    }));
  }

  if (payload.structuredOutline !== undefined) {
    guardOutcomes.push(evaluateWriteGuard({
      targetType: "volume_plan",
      targetId: novelId,
      field: "structuredOutline",
      label: "结构化大纲",
      currentValue: novel.structuredOutline ?? "",
      nextValue: payload.structuredOutline ?? "",
      duplicateOrNoop: skipUnchanged && !structuredOutlineChanged,
      duplicateOrNoopReason: "结构化大纲与当前内容一致，恢复时将跳过。",
      canRegenerate: false,
    }));
  }

  const chapterImpacts: NovelSnapshotChapterImpact[] = [];
  const affectedChapterIds = new Set<string>();
  const previewEvaluations: Array<{
    snapChapter: StoredNovelSnapshotChapter;
    current: (typeof novel.chapters)[number];
    evaluation: ReturnType<typeof evaluateChapterRestoreDecision>;
  }> = [];

  for (const snapChapter of payload.chapters ?? []) {
    if (!snapChapter.id) continue;
    const current = currentChaptersById.get(snapChapter.id);
    if (!current) continue;
    const evaluation = evaluateChapterRestoreDecision({
      current,
      snapChapter,
      selectedChapterSet,
      preserveManualLocked,
      skipUnchanged,
      isPreview: true,
    });
    previewEvaluations.push({ snapChapter, current, evaluation });
  }

  const previewBlockedOrderIds = resolveChapterOrderCollisions({
    allChapters: novel.chapters,
    plannedCandidates: previewEvaluations
      .filter((item) => item.evaluation.outcome.decision === "apply" && item.evaluation.orderChanged && item.snapChapter.order != null)
      .map((item) => ({
        chapterId: item.current.id,
        currentOrder: item.current.order,
        targetOrder: item.snapChapter.order!,
      })),
  });

  for (const { snapChapter, current, evaluation } of previewEvaluations) {
    if (evaluation.manualLocked) {
      manualLockedItems.push({
        targetType: "chapter_prose",
        targetId: current.id,
        label: `第 ${current.order} 章《${current.title}》`,
        reason: "该章节已人工锁定，默认恢复时会保留当前正文。",
      });
    }

    const orderBlocked = evaluation.outcome.decision === "apply"
      && evaluation.orderChanged
      && previewBlockedOrderIds.has(current.id);

    chapterImpacts.push({
      chapterId: current.id,
      chapterOrder: current.order,
      snapshotOrder: snapChapter.order ?? current.order,
      title: current.title,
      snapshotTitle: snapChapter.title ?? current.title,
      changed: evaluation.changed,
      titleChanged: evaluation.titleChanged,
      orderChanged: evaluation.orderChanged,
      contentChanged: evaluation.contentChanged,
      currentLength: (current.content ?? "").length,
      snapshotLength: (snapChapter.content ?? "").length,
      authorProvenance: evaluation.provenance,
      manualLocked: evaluation.manualLocked,
      humanEdited: evaluation.humanEdited,
      defaultAction: evaluation.defaultAction,
    });

    if (orderBlocked && !evaluation.titleChanged && !evaluation.contentChanged) {
      guardOutcomes.push(evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: current.id,
        field: "order",
        label: `第 ${current.order} 章《${current.title}》`,
        expectedValue: String(snapChapter.order ?? current.order),
        currentValue: String(current.order),
        nextValue: String(snapChapter.order ?? current.order),
        conflictMode: "conflict",
        normalizeWhitespace: false,
        canRegenerate: false,
      }));
    } else {
      guardOutcomes.push(evaluation.outcome);
      if (orderBlocked) {
        guardOutcomes.push(evaluateWriteGuard({
          targetType: "chapter_prose",
          targetId: current.id,
          field: "order",
          label: `第 ${current.order} 章《${current.title}》`,
          expectedValue: String(snapChapter.order ?? current.order),
          currentValue: String(current.order),
          nextValue: String(snapChapter.order ?? current.order),
          conflictMode: "conflict",
          normalizeWhitespace: false,
          canRegenerate: false,
        }));
      }
    }
    if (evaluation.outcome.decision === "apply" && evaluation.contentChanged) {
      affectedChapterIds.add(current.id);
    }
  }

  let preservedFieldCount = 0;
  for (const [planId, fields] of preservedFields.entries()) {
    preservedFieldCount += fields.size;
    manualLockedItems.push({
      targetType: "chapter_plan",
      targetId: planId,
      label: `章纲保留字段（${Array.from(fields).join("、")}）`,
      reason: "该章纲字段受独立大纲保留规则保护，恢复规划时不会覆盖。",
    });
  }

  const hasSnapshotVolumePlan = Array.isArray(payload.volumes) && payload.volumes.length > 0;
  const affectedChapterPlanCount = hasSnapshotVolumePlan
    ? payload.volumes!.reduce((sum, vol) => sum + (Array.isArray(vol.chapters) ? vol.chapters.length : 0), 0)
    : 0;
  const versionChanged = Boolean(
    meta.activeVolumeVersionId
    && activeVersion?.id
    && meta.activeVolumeVersionId !== activeVersion.id,
  );
  const volumePlanImpact: NovelSnapshotVolumePlanImpact = {
    hasSnapshotVolumePlan,
    snapshotVersionId: meta.activeVolumeVersionId ?? null,
    snapshotVersionNumber: meta.activeVolumeVersionNumber ?? null,
    currentVersionId: activeVersion?.id ?? null,
    currentVersionNumber: activeVersion?.version ?? null,
    versionChanged,
    affectedVolumeCount: hasSnapshotVolumePlan ? payload.volumes!.length : 0,
    affectedChapterPlanCount,
    warning: !hasSnapshotVolumePlan
      ? "该快照为早期版本，仅包含大纲与正文，不包含分卷规划快照；恢复后请核对分卷章纲是否与正文一致。"
      : versionChanged
        ? (forceRestoreVolumePlan
          ? "当前激活的分卷规划版本与该快照记录的版本不同；你已确认强制按快照内容覆盖当前工作区。"
          : "当前激活的分卷规划版本与该快照记录的版本不同；默认恢复会自动跳过分卷规划覆盖以保护当前规划版本。")
        : null,
  };

  const volumeGuardOutcome = evaluateVolumePlanRestoreDecision({
    novelId,
    hasSnapshotVolumePlan,
    volumeCount: payload.volumes?.length ?? 0,
    chapterPlanCount: affectedChapterPlanCount,
    restoreVolumePlan,
    forceRestoreVolumePlan,
    snapshotVersionId: meta.activeVolumeVersionId ?? null,
    currentVersionId: activeVersion?.id ?? null,
    isPreview: true,
  });
  if (volumeGuardOutcome) {
    guardOutcomes.push(volumeGuardOutcome);
  }

  const revisionChanged = Boolean(
    outlineBinding
    && meta.outlineRevisionId
    && outlineBinding.revisionId !== meta.outlineRevisionId,
  );
  const outlineBindingImpact: NovelSnapshotOutlineBindingImpact = {
    hasBinding: Boolean(outlineBinding),
    outlineProjectId: outlineBinding?.projectId ?? meta.outlineProjectId ?? null,
    snapshotRevisionId: meta.outlineRevisionId ?? null,
    currentRevisionId: outlineBinding?.revisionId ?? null,
    revisionChanged,
    preservedFieldCount,
    warning: outlineBinding && revisionChanged
      ? "本书关联的独立大纲修订版本已推进；恢复历史分卷规划可能触发大纲保留字段校验，建议先保留当前大纲规划或仅恢复指定章节正文。"
      : outlineBinding && preservedFieldCount > 0
        ? `本书已绑定独立大纲并保护 ${preservedFieldCount} 个保留字段，恢复时会自动保留受保护内容。`
        : null,
  };

  const currentSlice = summarizeWorldSlice(novel.storyWorldSliceJson);
  const worldSliceImpacts: NovelSnapshotWorldSliceImpact[] = [];
  if (currentSlice.hash) {
    const sliceDrifted = Boolean(payload.worldSlice?.hash && payload.worldSlice.hash !== currentSlice.hash);
    if (sliceDrifted || affectedChapterIds.size > 0 || (hasSnapshotVolumePlan && restoreVolumePlan)) {
      worldSliceImpacts.push({
        sliceId: novelId,
        title: currentSlice.title,
        scope: "book_world_slice",
        needsRecheck: true,
        reason: sliceDrifted
          ? "当前世界切片在快照创建后有更新，恢复不会清空现有切片，但建议恢复后复核舞台与规则边界。"
          : "恢复章节正文或分卷规划后，建议核对当前世界切片是否仍与回退后的剧情阶段一致。",
      });
    }
  }

  const voiceImpactByChar = new Map<string, { name: string; orders: Set<number>; sampleCount: number }>();
  if (affectedChapterIds.size > 0) {
    for (const snap of mindSnapshots) {
      if (!snap.sourceChapter?.id || !affectedChapterIds.has(snap.sourceChapter.id)) {
        continue;
      }
      const quotes = extractAttributedVoiceQuotesFromEvidence(
        parseJsonSafe<string[]>(snap.evidenceJson, []),
        snap.sourceChapter.content,
      );
      if (quotes.length === 0) continue;
      const entry = voiceImpactByChar.get(snap.characterId) ?? {
        name: snap.character?.name || "角色",
        orders: new Set<number>(),
        sampleCount: 0,
      };
      entry.orders.add(snap.sourceChapter.order);
      entry.sampleCount += quotes.length;
      voiceImpactByChar.set(snap.characterId, entry);
    }
  }

  const characterVoiceSampleImpacts: NovelSnapshotVoiceSampleImpact[] = Array.from(voiceImpactByChar.entries()).map(
    ([characterId, info]) => {
      const affectedChapterOrders = Array.from(info.orders).sort((a, b) => a - b);
      return {
        characterId,
        characterName: info.name,
        affectedChapterOrders,
        sampleCount: info.sampleCount,
        reason: `第 ${affectedChapterOrders.join("、")} 章正文回退后，该角色关联的 ${info.sampleCount} 条已核验声线原句将自动失效并需按新正文重新核验。`,
      };
    },
  );

  const coverage = deriveNovelSnapshotCoverage(payload);
  const manifestTargets: NovelSnapshotRestoreManifestChapterTarget[] = [];
  for (const { snapChapter, current, evaluation } of previewEvaluations) {
    if (evaluation.outcome.decision !== "apply") continue;
    const orderBlocked = evaluation.orderChanged && previewBlockedOrderIds.has(current.id);
    const plannedFields = extractPlannedChapterFields(evaluation, snapChapter, orderBlocked);
    if (plannedFields.length === 0) continue;
    manifestTargets.push({
      chapterId: current.id,
      expectedOrder: current.order,
      expectedTitleHash: hashSnapshotFieldValue(current.title),
      expectedContentHash: hashSnapshotFieldValue(current.content),
      expectedProvenance: evaluation.provenance,
      expectedUpdatedAt: current.updatedAt ? current.updatedAt.toISOString() : null,
      plannedFields,
    });
  }
  const confirmationManifest = buildRestoreConfirmationManifest({
    novelId,
    snapshotId,
    options: {
      preserveManualLocked,
      restoreVolumePlan,
      forceRestoreVolumePlan,
      skipUnchanged,
      selectedChapterIds: Array.isArray(options.selectedChapterIds) ? options.selectedChapterIds : null,
    },
    currentOutline: novel.outline,
    currentStructuredOutline: novel.structuredOutline,
    plannedOutlineApply: payload.outline !== undefined && (outlineChanged || !skipUnchanged),
    plannedStructuredOutlineApply:
      payload.structuredOutline !== undefined && (structuredOutlineChanged || !skipUnchanged),
    expectedActiveVolumeVersionId: activeVersion?.id ?? null,
    expectedVolumeContentDigest: digestActiveVolumeVersionContent(
      (activeVersion as { contentJson?: string | null } | null)?.contentJson,
    ),
    plannedVolumePlanApply: Boolean(volumeGuardOutcome && volumeGuardOutcome.decision === "apply"),
    expectedChapterIds: novel.chapters.map((chapter) => chapter.id),
    targets: manifestTargets,
  });
  await recordRestoreConfirmationManifest(confirmationManifest);
  const safety = buildRestorePreviewSafetySummary({
    coverage, schemaVersion: meta.schemaVersion, outlineChanged, structuredOutlineChanged,
    changedChapterCount: chapterImpacts.filter((item) => item.changed && item.defaultAction === "restore").length,
    changedProseCount: affectedChapterIds.size,
    volumeApply: Boolean(volumeGuardOutcome && volumeGuardOutcome.decision === "apply"),
    voiceSampleImpactCount: characterVoiceSampleImpacts.length,
    pausedOrWaitingCount: activeExecutionCheck.pausedOrWaitingCount,
    hasExistingFinalApproval: Boolean(finalApproval?.confirmedVersion),
    preserveManualLocked, hasLockedChapters: manualLockedItems.some((item) => item.targetType === "chapter_prose"),
  });
  return {
    snapshot: { id: snapshot.id, novelId: snapshot.novelId, label: snapshot.label, triggerType: snapshot.triggerType, createdAt: snapshot.createdAt.toISOString(), meta: { ...meta, scopeSummary: coverage.scopeSummary, coverage } },
    outlineChanged, structuredOutlineChanged, chapterImpacts, volumePlanImpact, outlineBindingImpact,
    worldSliceImpacts, characterVoiceSampleImpacts, manualLockedItems,
    writeGuardSummary: summarizeWriteGuardOutcomes("snapshot_restore", guardOutcomes),
    coverage, confirmationManifest, activeExecutionCheck, ...safety,
  };
}

function isVolumeVersionSwitchedError(error: unknown): boolean {
  if (error instanceof AppError) {
    const details = error.details as { code?: unknown } | undefined;
    return details?.code === VOLUME_VERSION_SWITCHED_ERROR_CODE;
  }
  const details = (error as { details?: { code?: unknown } } | null | undefined)?.details;
  return details?.code === VOLUME_VERSION_SWITCHED_ERROR_CODE;
}

function isVolumeContentConflictError(error: unknown): boolean {
  if (error instanceof AppError) {
    const details = error.details as { code?: unknown } | undefined;
    return details?.code === VOLUME_CONTENT_CONFLICT_ERROR_CODE;
  }
  const details = (error as { details?: { code?: unknown } } | null | undefined)?.details;
  return details?.code === VOLUME_CONTENT_CONFLICT_ERROR_CODE;
}

class OrderSwapRollbackError extends Error {
  constructor(public readonly failedChapterId: string | null) {
    super("Order swap group rolled back due to concurrent chapter modification.");
  }
}

export async function executeGuardedSnapshotRestore(params: {
  novelId: string;
  snapshotId: string;
  options?: NovelSnapshotRestoreOptions;
  createBackupSnapshot: (novelId: string, label: string, meta: SnapshotCreateMetaInput) => Promise<{ id: string }>;
  restoreVolumes?: (
    novelId: string,
    volumes: VolumePlan[],
    options?: {
      expectedActiveVersionId?: string | null;
      expectedVolumeContentDigest?: string | null;
    },
  ) => Promise<unknown>;
  loadNovelById: (novelId: string) => Promise<Record<string, unknown> | null>;
}): Promise<NovelSnapshotRestoreResult> {
  const { novelId, snapshotId, options = {}, createBackupSnapshot, restoreVolumes, loadNovelById } = params;
  const preserveManualLocked = options.preserveManualLocked !== false;
  const restoreVolumePlan = options.restoreVolumePlan !== false;
  const forceRestoreVolumePlan = options.forceRestoreVolumePlan === true;
  const skipUnchanged = options.skipUnchanged !== false;
  const selectedChapterSet = resolveSelectedChapterSet(options.selectedChapterIds);

  const snapshot = await prisma.novelSnapshot.findFirst({
    where: { id: snapshotId, novelId },
  });
  if (!snapshot || isInternalNovelSnapshotTrigger(snapshot.triggerType)) {
    throw new AppError("Snapshot not found.", 404, { uiMessage: { key: "serviceErrors:snapshotNotFound" } });
  }

  const novelExists = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true },
  });
  if (!novelExists) {
    throw new AppError("Novel not found.", 404, { uiMessage: { key: "serviceErrors:novelNotFound" } });
  }

  const { payload, meta } = parseStoredNovelSnapshot(snapshot.snapshotData, snapshot.triggerType, snapshot.label);
  const confirmationManifest = options.confirmationManifest;
  if (options.requireConfirmationManifest && !confirmationManifest) {
    throw new AppError(
      "恢复版本前必须先预览差异并提交确认清单，已阻止未经预览的直接覆盖。",
      409,
      { uiMessage: { key: "serviceErrors:previewTheChangesAndConfirmTheListBeforeRestoringA" }, code: "SNAPSHOT_RESTORE_MANIFEST_REQUIRED" },
    );
  }
  const loadLatestPreview = () => previewRestoreFromSnapshot(novelId, snapshotId, {
    preserveManualLocked,
    restoreVolumePlan,
    forceRestoreVolumePlan,
    skipUnchanged,
    selectedChapterIds: options.selectedChapterIds,
  });
  if (confirmationManifest) {
    await verifyAndConsumeLiveRestoreManifest({
      manifest: confirmationManifest,
      novelId,
      snapshotId,
      payload,
      meta,
      options: {
        preserveManualLocked,
        restoreVolumePlan,
        forceRestoreVolumePlan,
        skipUnchanged,
        selectedChapterIds: Array.isArray(options.selectedChapterIds) ? options.selectedChapterIds : null,
      },
      loadLatestPreview,
    });
  }

  const manifestTargetFieldMap = confirmationManifest
    ? new Map(confirmationManifest.targets.map((target) => [target.chapterId, new Set(target.plannedFields)]))
    : null;

  const activeExecutionCheck = await assertNoActiveBackgroundExecution(novelId);
  // Create pre-restore backup BEFORE reading the authoritative execution state so any author edits/locks
  // saved after backup are detected against the backup payload and never overwritten without a backup.
  const { backup, backupRow, backupVerification } = await createAndVerifyPreRestoreBackup({
    novelId,
    snapshotId,
    snapshotLabel: snapshot.label,
    requireVolumeCount: Array.isArray(payload.volumes) && payload.volumes.length > 0 && Boolean(restoreVolumes),
    createBackupSnapshot,
    meta: {
      source: "before_restore",
      scopeSummary: `恢复版本 ${snapshot.label || snapshotId.slice(0, 8)} 前自动备份`,
      changesSummary: `备份恢复前状态（目标快照 ${snapshot.id}）`,
    },
  });

  const [currentNovel, currentActiveVersion] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: novelId },
      select: {
        id: true,
        outline: true,
        structuredOutline: true,
        chapters: {
          select: {
            id: true,
            order: true,
            title: true,
            content: true,
            authorProvenance: true,
            humanEditedAt: true,
            updatedAt: true,
          },
        },
      },
    }),
    typeof prisma.volumePlanVersion?.findFirst === "function"
      ? prisma.volumePlanVersion.findFirst({
        where: { novelId, status: "active" },
        orderBy: [{ version: "desc" }],
        select: { id: true, version: true, contentJson: true },
      })
      : Promise.resolve(null),
  ]);
  if (!currentNovel) {
    throw new AppError("Novel not found.", 404, { uiMessage: { key: "serviceErrors:novelNotFound" } });
  }

  if (confirmationManifest) {
    await rejectRestoreDrift(validateConfirmedRestoreTargets({
      manifest: confirmationManifest,
      liveOutline: currentNovel.outline,
      liveStructuredOutline: currentNovel.structuredOutline,
      liveActiveVolumeVersionId: currentActiveVersion?.id ?? null,
      liveVolumeContentDigest: digestActiveVolumeVersionContent(currentActiveVersion?.contentJson),
      liveChapters: currentNovel.chapters.map((chapter) => ({
        ...chapter,
        provenance: resolveChapterAuthorProvenance(chapter),
      })),
    }), loadLatestPreview);
  }

  const backedUpSnapshot = backupRow
    ? parseStoredNovelSnapshot(backupRow.snapshotData, backupRow.triggerType, backupRow.label)
    : null;
  const backedUpChaptersById = new Map(
    (backedUpSnapshot?.payload.chapters ?? [])
      .filter((chapter): chapter is NonNullable<typeof chapter> & { id: string } => Boolean(chapter.id))
      .map((chapter) => [chapter.id, chapter]),
  );

  const outcomes: WriteGuardItemOutcome[] = [];

  let fenceResult: Awaited<ReturnType<typeof fenceStaleExecutionsAfterRestore>> | null = null;
  const ensureFenced = async () => {
    if (!fenceResult) {
      fenceResult = await fenceStaleExecutionsAfterRestore({
        novelId,
        shouldFence: true,
        pausedOrWaitingCount: activeExecutionCheck.pausedOrWaitingCount,
      });
    }
    return fenceResult;
  };

  // Apply outline and structuredOutline via independent conditional CAS updateMany so concurrent
  // saves right before final write are never overwritten and the two fields never block each other.
  const applyGuardedNovelField = async (
    field: "outline" | "structuredOutline",
    label: string,
    nextVal: string | null,
    currentVal: string | null,
    backedUpVal: string | null | undefined,
  ): Promise<void> => {
    const changed = normalizeText(nextVal) !== normalizeText(currentVal);
    const outcome = evaluateWriteGuard({
      targetType: "volume_plan",
      targetId: novelId,
      field,
      label,
      ...(backedUpVal !== undefined ? { expectedValue: backedUpVal ?? "" } : {}),
      currentValue: currentVal ?? "",
      nextValue: nextVal ?? "",
      conflictMode: "conflict",
      duplicateOrNoop: skipUnchanged && !changed,
      duplicateOrNoopReason: `${label}无变化，已跳过覆盖。`,
      canRegenerate: false,
    });
    if (outcome.decision !== "apply") {
      outcomes.push(outcome);
      return;
    }
    await ensureFenced();
    const casRes = typeof prisma.novel?.updateMany === "function"
      ? await prisma.novel.updateMany({
        where: field === "outline"
          ? { id: novelId, outline: currentVal }
          : { id: novelId, structuredOutline: currentVal },
        data: field === "outline" ? { outline: nextVal } : { structuredOutline: nextVal },
      })
      : await prisma.novel.update({
        where: { id: novelId },
        data: field === "outline" ? { outline: nextVal } : { structuredOutline: nextVal },
      }).then(() => ({ count: 1 }));
    if (casRes.count === 1) {
      outcomes.push(outcome);
      return;
    }
    const latestNovel = await prisma.novel.findUnique({
      where: { id: novelId },
      select: { outline: true, structuredOutline: true },
    });
    const liveVal = (field === "outline" ? latestNovel?.outline : latestNovel?.structuredOutline) ?? "";
    const beforeVal = currentVal ?? "";
    const forceMismatch = normalizeText(beforeVal) === normalizeText(liveVal);
    outcomes.push(evaluateWriteGuard({
      targetType: "volume_plan",
      targetId: novelId,
      field,
      label,
      expectedValue: forceMismatch ? `${beforeVal} [before_cas]` : beforeVal,
      currentValue: forceMismatch ? `${liveVal} [concurrent_update]` : liveVal,
      nextValue: nextVal ?? "",
      conflictMode: "conflict",
      canRegenerate: false,
    }));
  };

  if (payload.outline !== undefined) {
    if (!confirmationManifest || confirmationManifest.plannedOutlineApply) {
      await applyGuardedNovelField(
        "outline",
        "作品大纲",
        payload.outline,
        currentNovel.outline,
        backedUpSnapshot?.payload.outline,
      );
    } else {
      outcomes.push(evaluateWriteGuard({
        targetType: "volume_plan",
        targetId: novelId,
        field: "outline",
        label: "作品大纲",
        duplicateOrNoop: true,
        duplicateOrNoopReason: "作品大纲不在预览确认恢复清单中，已保留当前内容。",
        canRegenerate: false,
      }));
    }
  }

  if (payload.structuredOutline !== undefined) {
    if (!confirmationManifest || confirmationManifest.plannedStructuredOutlineApply) {
      await applyGuardedNovelField(
        "structuredOutline",
        "结构化大纲",
        payload.structuredOutline,
        currentNovel.structuredOutline,
        backedUpSnapshot?.payload.structuredOutline,
      );
    } else {
      outcomes.push(evaluateWriteGuard({
        targetType: "volume_plan",
        targetId: novelId,
        field: "structuredOutline",
        label: "结构化大纲",
        duplicateOrNoop: true,
        duplicateOrNoopReason: "结构化大纲不在预览确认恢复清单中，已保留当前内容。",
        canRegenerate: false,
      }));
    }
  }

  const currentChaptersById = new Map(currentNovel.chapters.map((chapter) => [chapter.id, chapter]));
  const plannedChapterSteps: Array<{
    snapChapter: StoredNovelSnapshotChapter;
    current: (typeof currentNovel.chapters)[number];
    evaluation: ReturnType<typeof evaluateChapterRestoreDecision>;
    postBackupConflictOutcome: WriteGuardItemOutcome | null;
  }> = [];

  for (const snapChapter of payload.chapters ?? []) {
    if (!snapChapter.id) continue;
    const current = currentChaptersById.get(snapChapter.id);
    if (!current) {
      outcomes.push(evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: snapChapter.id,
        field: "content",
        label: `第 ${snapChapter.order ?? "?"} 章`,
        targetMissing: true,
        canRegenerate: false,
      }));
      continue;
    }

    const evaluation = evaluateChapterRestoreDecision({
      current,
      snapChapter,
      selectedChapterSet,
      preserveManualLocked,
      skipUnchanged,
      isPreview: false,
    });

    let postBackupConflictOutcome: WriteGuardItemOutcome | null = null;
    if (evaluation.outcome.decision === "apply") {
      const backedUp = backedUpChaptersById.get(current.id);
      if (backedUp) {
        const contentDrifted = backedUp.content !== undefined
          && normalizeText(backedUp.content) !== normalizeText(current.content);
        const titleDrifted = backedUp.title !== undefined
          && normalizeText(backedUp.title) !== normalizeText(current.title);
        const orderDrifted = backedUp.order !== undefined && backedUp.order !== current.order;
        if (contentDrifted || titleDrifted || orderDrifted) {
          const driftedField = contentDrifted ? "content" : titleDrifted ? "title" : "order";
          const expectedVal = driftedField === "content"
            ? (backedUp.content ?? "")
            : driftedField === "title"
              ? (backedUp.title ?? "")
              : String(backedUp.order ?? current.order);
          const liveVal = driftedField === "content"
            ? (current.content ?? "")
            : driftedField === "title"
              ? current.title
              : String(current.order);
          const nextVal = driftedField === "content"
            ? (snapChapter.content ?? current.content ?? "")
            : driftedField === "title"
              ? (snapChapter.title ?? current.title)
              : String(snapChapter.order ?? current.order);
          postBackupConflictOutcome = evaluateWriteGuard({
            targetType: "chapter_prose",
            targetId: current.id,
            field: driftedField,
            label: `第 ${current.order} 章《${current.title}》`,
            expectedValue: expectedVal,
            currentValue: liveVal,
            nextValue: nextVal,
            conflictMode: "conflict",
            normalizeWhitespace: false,
            canRegenerate: false,
          });
        }
      }
    }

    plannedChapterSteps.push({
      snapChapter,
      current,
      evaluation,
      postBackupConflictOutcome,
    });
  }

  const orderCandidates = plannedChapterSteps
    .filter((step) => (
      !step.postBackupConflictOutcome
      && step.evaluation.outcome.decision === "apply"
      && step.evaluation.orderChanged
      && step.snapChapter.order != null
    ))
    .map((step) => ({
      chapterId: step.current.id,
      currentOrder: step.current.order,
      targetOrder: step.snapChapter.order!,
    }));

  const blockedOrderChapterIds = resolveChapterOrderCollisions({
    allChapters: currentNovel.chapters,
    plannedCandidates: orderCandidates,
  });

  const buildCasFailureOutcome = async (
    current: (typeof currentNovel.chapters)[number],
    evaluation: ReturnType<typeof evaluateChapterRestoreDecision>,
  ): Promise<WriteGuardItemOutcome> => {
    const latestChapter = await prisma.chapter.findUnique({
      where: { id: current.id },
      select: { title: true, order: true, content: true, authorProvenance: true, humanEditedAt: true },
    });
    if (!latestChapter) {
      return evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: current.id,
        field: evaluation.outcome.field,
        label: `第 ${current.order} 章《${current.title}》`,
        targetMissing: true,
        canRegenerate: false,
      });
    }
    const latestLocked = Boolean(
      preserveManualLocked
      && resolveChapterAuthorProvenance(latestChapter) === "human_locked",
    );
    if (latestLocked) {
      return evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: current.id,
        field: evaluation.outcome.field,
        label: `第 ${current.order} 章《${current.title}》`,
        currentValue: latestChapter.content ?? "",
        nextValue: evaluation.outcome.proposedValue,
        manualLock: true,
        manualLockReason: "恢复写入瞬间该章节已被作者锁定，已保留最新正文。",
        canRegenerate: false,
      });
    }
    const changedField = normalizeText(latestChapter.content) !== normalizeText(current.content)
      ? "content"
      : normalizeText(latestChapter.title) !== normalizeText(current.title)
        ? "title"
        : latestChapter.order !== current.order
          ? "order"
          : evaluation.outcome.field;
    const beforeCasVal = changedField === "title"
      ? current.title
      : changedField === "order"
        ? String(current.order)
        : (current.content ?? "");
    const latestVal = changedField === "title"
      ? latestChapter.title
      : changedField === "order"
        ? String(latestChapter.order)
        : (latestChapter.content ?? "");
    const forceMismatch = normalizeText(beforeCasVal) === normalizeText(latestVal);
    return evaluateWriteGuard({
      targetType: "chapter_prose",
      targetId: current.id,
      field: changedField,
      label: `第 ${current.order} 章《${current.title}》`,
      expectedValue: forceMismatch ? `${beforeCasVal} [before_cas]` : beforeCasVal,
      currentValue: forceMismatch ? `${latestVal} [concurrent_update]` : latestVal,
      nextValue: evaluation.outcome.proposedValue,
      conflictMode: "conflict",
      normalizeWhitespace: false,
      canRegenerate: false,
    });
  };

  const postRestoreFollowUps: NovelSnapshotPostRestoreFollowUpItem[] = [];
  const runPostContentApplyHooks = async (
    chapter: { id: string; order: number; title: string },
    restoredContent: string,
  ): Promise<void> => {
    const items = await runChapterPostRestoreFollowUps({
      novelId,
      chapterId: chapter.id,
      chapterOrder: chapter.order,
      chapterTitle: chapter.title,
      restoredContent,
    });
    postRestoreFollowUps.push(...items);
  };

  // Partition steps into atomic order-swap components vs independent non-order chapter updates.
  const orderMovingSteps: Array<{
    step: (typeof plannedChapterSteps)[number];
    chapterId: string;
    currentOrder: number;
    targetOrder: number;
    applyTitle: boolean;
    applyContent: boolean;
  }> = [];

  for (const step of plannedChapterSteps) {
    const { snapChapter, current, evaluation, postBackupConflictOutcome } = step;
    if (postBackupConflictOutcome) {
      outcomes.push(postBackupConflictOutcome);
      continue;
    }
    if (evaluation.outcome.decision !== "apply") {
      outcomes.push(evaluation.outcome);
      continue;
    }

    const allowedFields = manifestTargetFieldMap ? manifestTargetFieldMap.get(current.id) ?? null : null;
    if (manifestTargetFieldMap && !allowedFields) {
      outcomes.push(evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: current.id,
        field: evaluation.outcome.field,
        label: `第 ${current.order} 章《${current.title}》`,
        duplicateOrNoop: true,
        duplicateOrNoopReason: "该章节不在预览确认恢复清单中，已保留当前内容。",
        canRegenerate: false,
      }));
      continue;
    }

    const orderBlocked = evaluation.orderChanged && blockedOrderChapterIds.has(current.id);
    const applyTitle = evaluation.titleChanged && snapChapter.title != null
      && (!allowedFields || allowedFields.has("title"));
    const applyOrder = evaluation.orderChanged && !orderBlocked && snapChapter.order != null
      && (!allowedFields || allowedFields.has("order"));
    const applyContent = evaluation.contentChanged && snapChapter.content != null
      && (!allowedFields || allowedFields.has("content"));

    if (orderBlocked) {
      outcomes.push(evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: current.id,
        field: "order",
        label: `第 ${current.order} 章《${current.title}》`,
        expectedValue: String(snapChapter.order ?? current.order),
        currentValue: String(current.order),
        nextValue: String(snapChapter.order ?? current.order),
        conflictMode: "conflict",
        normalizeWhitespace: false,
        canRegenerate: false,
      }));
    }

    if (!applyTitle && !applyOrder && !applyContent) {
      continue;
    }

    if (applyOrder) {
      orderMovingSteps.push({
        step,
        chapterId: current.id,
        currentOrder: current.order,
        targetOrder: snapChapter.order!,
        applyTitle,
        applyContent,
      });
      continue;
    }

    await ensureFenced();
    const updateResult = await prisma.chapter.updateMany({
      where: {
        id: current.id,
        novelId,
        updatedAt: current.updatedAt,
        title: current.title,
        order: current.order,
        content: current.content,
        ...(preserveManualLocked ? { NOT: { authorProvenance: "human_locked" } } : {}),
      },
      data: {
        ...(applyTitle ? { title: snapChapter.title! } : {}),
        ...(applyContent ? { content: snapChapter.content! } : {}),
        ...(applyContent && snapChapter.authorProvenance != null
          ? { authorProvenance: snapChapter.authorProvenance }
          : {}),
        ...(applyContent && snapChapter.humanEditedAt !== undefined
          ? { humanEditedAt: snapChapter.humanEditedAt ? new Date(snapChapter.humanEditedAt) : null }
          : {}),
      },
    });

    if (updateResult.count !== 1) {
      outcomes.push(await buildCasFailureOutcome(current, evaluation));
      continue;
    }

    outcomes.push(evaluation.outcome);
    if (applyContent) {
      await runPostContentApplyHooks(
        {
          id: current.id,
          order: current.order,
          title: applyTitle ? snapChapter.title! : current.title,
        },
        snapChapter.content ?? "",
      );
    }
  }

  // Execute each connected order-swap/shift component inside a single atomic transaction
  // with full-novel order uniqueness verification so a partial CAS failure rolls back the whole group.
  const orderComponents = groupOrderSwapComponents(orderMovingSteps);
  for (const component of orderComponents) {
    try {
      await prisma.$transaction(async (tx) => {
        for (const item of component) {
          const { current, snapChapter } = item.step;
          const res = await tx.chapter.updateMany({
            where: {
              id: current.id,
              novelId,
              updatedAt: current.updatedAt,
              title: current.title,
              order: current.order,
              content: current.content,
              ...(preserveManualLocked ? { NOT: { authorProvenance: "human_locked" } } : {}),
            },
            data: {
              ...(item.applyTitle ? { title: snapChapter.title! } : {}),
              order: item.targetOrder,
              ...(item.applyContent ? { content: snapChapter.content! } : {}),
              ...(item.applyContent && snapChapter.authorProvenance != null
                ? { authorProvenance: snapChapter.authorProvenance }
                : {}),
              ...(item.applyContent && snapChapter.humanEditedAt !== undefined
                ? { humanEditedAt: snapChapter.humanEditedAt ? new Date(snapChapter.humanEditedAt) : null }
                : {}),
            },
          });
          if (res.count !== 1) {
            throw new OrderSwapRollbackError(current.id);
          }
        }
        const liveOrders = (await tx.chapter.findMany({
          where: { novelId },
          select: { order: true },
        })).map((row) => row.order);
        if (new Set(liveOrders).size !== liveOrders.length) {
          throw new OrderSwapRollbackError(null);
        }
      });

      for (const item of component) {
        outcomes.push(item.step.evaluation.outcome);
        if (item.applyContent) {
          await runPostContentApplyHooks(
            {
              id: item.chapterId,
              order: item.targetOrder,
              title: item.applyTitle ? item.step.snapChapter.title! : item.step.current.title,
            },
            item.step.snapChapter.content ?? "",
          );
        }
      }
    } catch (error) {
      if (!(error instanceof OrderSwapRollbackError)) {
        throw error;
      }
      for (const item of component) {
        if (error.failedChapterId === item.chapterId) {
          outcomes.push(await buildCasFailureOutcome(item.step.current, item.step.evaluation));
        } else {
          outcomes.push(evaluateWriteGuard({
            targetType: "chapter_prose",
            targetId: item.chapterId,
            field: "order",
            label: `第 ${item.currentOrder} 章《${item.step.current.title}》`,
            expectedValue: String(item.targetOrder),
            currentValue: String(item.currentOrder),
            nextValue: String(item.targetOrder),
            conflictMode: "conflict",
            normalizeWhitespace: false,
            canRegenerate: false,
          }));
        }
      }
    }
  }

  let restoredVolumePlan = false;
  const hasSnapshotVolumePlan = Array.isArray(payload.volumes) && payload.volumes.length > 0;
  if (hasSnapshotVolumePlan && restoreVolumes && (!confirmationManifest || confirmationManifest.plannedVolumePlanApply)) {
    const affectedChapterPlanCount = payload.volumes!.reduce(
      (sum, vol) => sum + (Array.isArray(vol.chapters) ? vol.chapters.length : 0),
      0,
    );
    const expectedActiveVersionId = backedUpSnapshot?.meta.activeVolumeVersionId ?? currentActiveVersion?.id ?? null;
    const expectedVolumeContentDigest = Array.isArray(backedUpSnapshot?.payload.volumes)
      ? computeVolumePlanContentDigest(backedUpSnapshot!.payload.volumes)
      : null;
    const volumeDecision = evaluateVolumePlanRestoreDecision({
      novelId,
      hasSnapshotVolumePlan: true,
      volumeCount: payload.volumes!.length,
      chapterPlanCount: affectedChapterPlanCount,
      restoreVolumePlan,
      forceRestoreVolumePlan,
      snapshotVersionId: meta.activeVolumeVersionId ?? null,
      currentVersionId: currentActiveVersion?.id ?? null,
      isPreview: false,
    });
    if (!volumeDecision || volumeDecision.decision !== "apply") {
      if (volumeDecision) outcomes.push(volumeDecision);
    } else if (
      backedUpSnapshot?.meta.activeVolumeVersionId
      && currentActiveVersion?.id
      && backedUpSnapshot.meta.activeVolumeVersionId !== currentActiveVersion.id
    ) {
      outcomes.push(evaluateWriteGuard({
        targetType: "volume_plan",
        targetId: currentActiveVersion.id,
        field: "volumes",
        label: "分卷规划",
        sourceVersion: backedUpSnapshot.meta.activeVolumeVersionId,
        currentVersion: currentActiveVersion.id,
        canRegenerate: false,
      }));
    } else {
      try {
        await ensureFenced();
        await restoreVolumes(novelId, payload.volumes!, {
          expectedActiveVersionId,
          expectedVolumeContentDigest,
        });
        restoredVolumePlan = true;
        outcomes.push(volumeDecision);
      } catch (error) {
        if (isVolumeVersionSwitchedError(error)) {
          const details = (error as { details?: { actualActiveVersionId?: string | null } }).details;
          outcomes.push(evaluateWriteGuard({
            targetType: "volume_plan",
            targetId: details?.actualActiveVersionId ?? currentActiveVersion?.id ?? novelId,
            field: "volumes",
            label: "分卷规划",
            sourceVersion: expectedActiveVersionId,
            currentVersion: details?.actualActiveVersionId ?? "switched",
            canRegenerate: false,
          }));
        } else if (isVolumeContentConflictError(error)) {
          const details = (error as { details?: { actualVolumeContentDigest?: string | null; activeVersionId?: string | null } }).details;
          outcomes.push(evaluateWriteGuard({
            targetType: "volume_plan",
            targetId: details?.activeVersionId ?? currentActiveVersion?.id ?? novelId,
            field: "volumes",
            label: "分卷规划",
            expectedValue: expectedVolumeContentDigest ?? "backup_volumes",
            currentValue: details?.actualVolumeContentDigest ?? "live_volumes_modified",
            nextValue: computeVolumePlanContentDigest(payload.volumes),
            conflictMode: "conflict",
            canRegenerate: false,
          }));
        } else if (isOutlineProtectionError(error)) {
          const reason = error instanceof Error ? error.message : "分卷规划受独立大纲保留规则保护，未能直接覆盖。";
          outcomes.push(evaluateWriteGuard({
            targetType: "volume_plan",
            targetId: currentActiveVersion?.id ?? novelId,
            field: "volumes",
            label: "分卷规划",
            manualLock: true,
            manualLockReason: reason,
            canRegenerate: false,
          }));
        } else {
          throw error;
        }
      }
    }
  }

  const novel = (await loadNovelById(novelId)) ?? { id: novelId };
  const writeGuardSummary = summarizeWriteGuardOutcomes("snapshot_restore", outcomes);
  const fence = fenceResult ?? await fenceStaleExecutionsAfterRestore({
    novelId,
    shouldFence: writeGuardSummary.appliedCount > 0 || restoredVolumePlan || activeExecutionCheck.pausedOrWaitingCount > 0,
    pausedOrWaitingCount: activeExecutionCheck.pausedOrWaitingCount,
  });
  const finalApprovalRow = typeof prisma.directorFinalApproval?.findUnique === "function"
    ? await prisma.directorFinalApproval.findUnique({ where: { novelId }, select: { confirmedVersion: true } })
    : null;
  const finalApprovalInvalidated = Boolean(finalApprovalRow?.confirmedVersion) && fence.directorEpochAdvanced;
  const restoreChecklist = buildSnapshotRestoreChecklist({
    coverage: meta.coverage ?? deriveNovelSnapshotCoverage(payload),
    schemaVersion: meta.schemaVersion,
    changedChapterCount: writeGuardSummary.appliedCount,
    changedProseCount: postRestoreFollowUps.length > 0 ? new Set(postRestoreFollowUps.map((item) => item.chapterId)).size : 0,
    hasExistingFinalApproval: Boolean(finalApprovalRow?.confirmedVersion),
    willAdvanceDirectorEpoch: fence.directorEpochAdvanced,
    targetMode: "original_restore",
  });
  return {
    novel,
    backupSnapshotId: backup.id,
    restoredVolumePlan,
    writeGuardSummary,
    postRestoreFollowUps,
    hasPostRestoreFailures: postRestoreFollowUps.some((item) => item.status === "failed"),
    backupVerified: backupVerification.verified,
    backupByteLength: backupVerification.byteLength,
    directorEpochAdvanced: fence.directorEpochAdvanced,
    fencedExecutionCount: fence.fencedExecutionCount,
    inheritedBackgroundAuthorization: false,
    finalApprovalInvalidated,
    restoreChecklist,
  };
}
