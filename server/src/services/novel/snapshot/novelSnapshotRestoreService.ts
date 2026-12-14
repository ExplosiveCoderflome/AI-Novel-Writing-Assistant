import type { VolumePlan } from "@ai-novel/shared/types/novel";
import type {
  NovelSnapshotChapterImpact,
  NovelSnapshotManualLockedItem,
  NovelSnapshotMeta,
  NovelSnapshotOutlineBindingImpact,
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
import { readPreservedChapterFields } from "../../../modules/planning/outline/constraints";
import { resolveChapterAuthorProvenance } from "../chapterEditor/domain/chapterProvenance";
import { extractAttributedVoiceQuotesFromEvidence } from "../characterDialogue/voiceContext";
import { reverifyChapterVoiceSamples } from "../characterDialogue/voiceReverification";
import { queueManualChapterSync } from "../chapterEditor/synchronization/ManualChapterSyncStore";
import { buildChapterArtifactContentHash } from "../runtime/artifactSync/ChapterArtifactContentVersion";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../writeGuard";

export interface StoredNovelSnapshotChapter {
  id: string;
  title?: string;
  order?: number;
  content?: string | null;
  contentHash?: string | null;
  authorProvenance?: string | null;
}

export interface StoredNovelSnapshotPayload {
  meta?: Partial<NovelSnapshotMeta>;
  outline?: string | null;
  structuredOutline?: string | null;
  chapters?: StoredNovelSnapshotChapter[];
  volumes?: VolumePlan[];
  activeVolumeVersionId?: string | null;
  activeVolumeVersionNumber?: number | null;
  outlineBinding?: {
    projectId: string;
    revisionId: string;
    revisionVersion: number;
  } | null;
  worldSlice?: {
    schemaVersion: number;
    hash: string | null;
    summary: string | null;
  } | null;
}

export interface SnapshotCreateMetaInput {
  source?: NovelSnapshotSource;
  scopeSummary?: string | null;
  changesSummary?: string | null;
}

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "").replace(/\r\n?/g, "\n");
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function inferDefaultSnapshotSource(triggerType: string, label?: string | null): NovelSnapshotSource {
  if (label?.startsWith("before-restore-")) return "before_restore";
  if (triggerType === "auto_milestone") return "auto_milestone";
  if (triggerType === "before_pipeline") return "before_pipeline";
  return "manual";
}

export function parseStoredNovelSnapshot(
  snapshotData: string,
  triggerType: string,
  label?: string | null,
): { payload: StoredNovelSnapshotPayload; meta: NovelSnapshotMeta } {
  const payload = parseJsonSafe<StoredNovelSnapshotPayload>(snapshotData, {});
  const source = payload.meta?.source ?? inferDefaultSnapshotSource(triggerType, label);
  const schemaVersion: 1 | 2 = payload.meta?.schemaVersion === 2 ? 2 : 1;
  const meta: NovelSnapshotMeta = {
    schemaVersion,
    source,
    scopeSummary: payload.meta?.scopeSummary ?? null,
    changesSummary: payload.meta?.changesSummary ?? null,
    activeVolumeVersionId: payload.meta?.activeVolumeVersionId ?? payload.activeVolumeVersionId ?? null,
    activeVolumeVersionNumber: payload.meta?.activeVolumeVersionNumber ?? payload.activeVolumeVersionNumber ?? null,
    outlineProjectId: payload.meta?.outlineProjectId ?? payload.outlineBinding?.projectId ?? null,
    outlineRevisionId: payload.meta?.outlineRevisionId ?? payload.outlineBinding?.revisionId ?? null,
  };
  return { payload, meta };
}

function summarizeWorldSlice(rawJson: string | null | undefined): { hash: string | null; summary: string | null; title: string } {
  if (!rawJson?.trim()) {
    return { hash: null, summary: null, title: "当前世界切片" };
  }
  const parsed = parseJsonSafe<Record<string, unknown>>(rawJson, {});
  const title = typeof parsed.title === "string" && parsed.title.trim()
    ? parsed.title.trim()
    : typeof parsed.name === "string" && parsed.name.trim()
      ? parsed.name.trim()
      : "当前世界切片";
  const summary = typeof parsed.summary === "string" && parsed.summary.trim()
    ? parsed.summary.trim().slice(0, 160)
    : null;
  return {
    hash: buildChapterArtifactContentHash(rawJson),
    summary,
    title,
  };
}

export async function buildEnrichedSnapshotData(params: {
  novelId: string;
  basePayload: StoredNovelSnapshotPayload;
  triggerType: string;
  label?: string | null;
  volumes?: VolumePlan[] | null;
  activeVolumeVersionId?: string | null;
  metaInput?: SnapshotCreateMetaInput;
}): Promise<string> {
  const { novelId, basePayload, triggerType, label, volumes, activeVolumeVersionId, metaInput } = params;
  const [novelRow, activeVersionRow, outlineBindingRow, chapterMetaRows] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: novelId },
      select: { storyWorldSliceJson: true, storyWorldSliceSchemaVersion: true },
    }),
    typeof prisma.volumePlanVersion?.findFirst === "function"
      ? prisma.volumePlanVersion.findFirst({
        where: { novelId, status: "active" },
        orderBy: [{ version: "desc" }],
        select: { id: true, version: true },
      })
      : Promise.resolve(null),
    typeof prisma.outlineBookBinding?.findUnique === "function"
      ? prisma.outlineBookBinding.findUnique({
        where: { novelId },
        select: { projectId: true, revisionId: true, revisionVersion: true },
      })
      : Promise.resolve(null),
    prisma.chapter.findMany({
      where: { novelId },
      select: { id: true, authorProvenance: true },
    }),
  ]);

  const provenanceById = new Map(chapterMetaRows.map((row) => [row.id, row.authorProvenance]));
  const enrichedChapters = (basePayload.chapters ?? []).map((chapter) => ({
    ...chapter,
    contentHash: chapter.content ? buildChapterArtifactContentHash(chapter.content) : null,
    authorProvenance: provenanceById.get(chapter.id) ?? chapter.authorProvenance ?? null,
  }));

  const resolvedVersionId = activeVolumeVersionId ?? activeVersionRow?.id ?? null;
  const resolvedVersionNumber = activeVersionRow && (!resolvedVersionId || activeVersionRow.id === resolvedVersionId)
    ? activeVersionRow.version
    : null;
  const sliceInfo = summarizeWorldSlice(novelRow?.storyWorldSliceJson);
  const resolvedSource = metaInput?.source ?? inferDefaultSnapshotSource(triggerType, label);
  const volumeList = Array.isArray(volumes) ? volumes : basePayload.volumes;
  const scopeParts = [
    `${enrichedChapters.length} 章正文`,
    Array.isArray(volumeList) && volumeList.length > 0 ? `${volumeList.length} 卷规划` : null,
    outlineBindingRow ? "关联独立大纲" : null,
    sliceInfo.hash ? "含世界切片" : null,
  ].filter(Boolean);

  const enriched: StoredNovelSnapshotPayload = {
    ...basePayload,
    chapters: enrichedChapters,
    ...(Array.isArray(volumeList) ? { volumes: volumeList } : {}),
    activeVolumeVersionId: resolvedVersionId,
    activeVolumeVersionNumber: resolvedVersionNumber,
    outlineBinding: outlineBindingRow
      ? {
        projectId: outlineBindingRow.projectId,
        revisionId: outlineBindingRow.revisionId,
        revisionVersion: outlineBindingRow.revisionVersion,
      }
      : null,
    worldSlice: sliceInfo.hash
      ? {
        schemaVersion: novelRow?.storyWorldSliceSchemaVersion ?? 1,
        hash: sliceInfo.hash,
        summary: sliceInfo.summary,
      }
      : null,
    meta: {
      schemaVersion: 2,
      source: resolvedSource,
      scopeSummary: metaInput?.scopeSummary ?? scopeParts.join(" · "),
      changesSummary: metaInput?.changesSummary ?? null,
      activeVolumeVersionId: resolvedVersionId,
      activeVolumeVersionNumber: resolvedVersionNumber,
      outlineProjectId: outlineBindingRow?.projectId ?? null,
      outlineRevisionId: outlineBindingRow?.revisionId ?? null,
    },
  };

  return JSON.stringify(enriched);
}

export async function previewRestoreFromSnapshot(
  novelId: string,
  snapshotId: string,
  options: NovelSnapshotRestoreOptions = {},
): Promise<NovelSnapshotRestorePreview> {
  const preserveManualLocked = options.preserveManualLocked !== false;
  const restoreVolumePlan = options.restoreVolumePlan !== false;
  const skipUnchanged = options.skipUnchanged !== false;
  const selectedChapterSet = options.selectedChapterIds?.length
    ? new Set(options.selectedChapterIds)
    : null;

  const snapshot = await prisma.novelSnapshot.findFirst({
    where: { id: snapshotId, novelId },
  });
  if (!snapshot) {
    throw new AppError("未找到目标版本快照。", 404);
  }

  const [novel, activeVersion, outlineBinding, preservedFields, mindSnapshots] = await Promise.all([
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
          },
        },
      },
    }),
    typeof prisma.volumePlanVersion?.findFirst === "function"
      ? prisma.volumePlanVersion.findFirst({
        where: { novelId, status: "active" },
        orderBy: [{ version: "desc" }],
        select: { id: true, version: true },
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
  ]);

  if (!novel) {
    throw new AppError("小说不存在。", 404);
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

  for (const snapChapter of payload.chapters ?? []) {
    if (!snapChapter.id) continue;
    const current = currentChaptersById.get(snapChapter.id);
    if (!current) continue;
    const provenance = resolveChapterAuthorProvenance(current);
    const manualLocked = provenance === "human_locked";
    const humanEdited = provenance === "human_edited" || provenance === "human_locked";
    const titleChanged = snapChapter.title !== undefined && snapChapter.title !== current.title;
    const contentChanged = snapChapter.content !== undefined
      && normalizeText(snapChapter.content) !== normalizeText(current.content);
    const changed = titleChanged || contentChanged;
    const excludedBySelection = Boolean(selectedChapterSet && !selectedChapterSet.has(current.id));

    if (manualLocked) {
      manualLockedItems.push({
        targetType: "chapter_prose",
        targetId: current.id,
        label: `第 ${current.order} 章《${current.title}》`,
        reason: "该章节已人工锁定，默认恢复时会保留当前正文。",
      });
    }

    const willSkipLocked = manualLocked && preserveManualLocked && changed;
    const defaultAction: NovelSnapshotChapterImpact["defaultAction"] = !changed
      ? "unchanged"
      : willSkipLocked
        ? "skip_locked"
        : "restore";

    chapterImpacts.push({
      chapterId: current.id,
      chapterOrder: current.order,
      title: current.title,
      snapshotTitle: snapChapter.title ?? current.title,
      changed,
      titleChanged,
      contentChanged,
      currentLength: (current.content ?? "").length,
      snapshotLength: (snapChapter.content ?? "").length,
      authorProvenance: provenance,
      manualLocked,
      humanEdited,
      defaultAction,
    });

    if (excludedBySelection) {
      guardOutcomes.push(evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: current.id,
        field: "content",
        label: `第 ${current.order} 章《${current.title}》`,
        duplicateOrNoop: true,
        duplicateOrNoopReason: "未选中恢复该章节，将保留当前内容。",
        canRegenerate: false,
      }));
      continue;
    }

    const outcome = evaluateWriteGuard({
      targetType: "chapter_prose",
      targetId: current.id,
      field: "content",
      label: `第 ${current.order} 章《${current.title}》`,
      currentValue: current.content ?? "",
      nextValue: snapChapter.content ?? current.content ?? "",
      manualLock: willSkipLocked,
      manualLockReason: "该章节已人工锁定，已自动保留作者正文。",
      duplicateOrNoop: skipUnchanged && !changed,
      duplicateOrNoopReason: "章节标题与正文均无变化，恢复时将跳过。",
      normalizeWhitespace: false,
      canRegenerate: false,
    });
    guardOutcomes.push(outcome);
    if (outcome.decision === "apply" && contentChanged) {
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
        ? "当前激活的分卷规划版本与该快照记录的版本不同；同步恢复规划时将按快照内容回写当前工作区。"
        : null,
  };

  if (hasSnapshotVolumePlan) {
    guardOutcomes.push(evaluateWriteGuard({
      targetType: "volume_plan",
      targetId: activeVersion?.id ?? novelId,
      field: "volumes",
      label: `分卷规划（${payload.volumes!.length} 卷 / ${affectedChapterPlanCount} 章纲）`,
      sourceVersion: meta.activeVolumeVersionId ?? null,
      currentVersion: activeVersion?.id ?? null,
      duplicateOrNoop: !restoreVolumePlan,
      duplicateOrNoopReason: "已选择仅恢复正文与大纲，跳过分卷规划覆盖。",
      canRegenerate: false,
    }));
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

  return {
    snapshot: {
      id: snapshot.id,
      novelId: snapshot.novelId,
      label: snapshot.label,
      triggerType: snapshot.triggerType,
      createdAt: snapshot.createdAt.toISOString(),
      meta,
    },
    outlineChanged,
    structuredOutlineChanged,
    chapterImpacts,
    volumePlanImpact,
    outlineBindingImpact,
    worldSliceImpacts,
    characterVoiceSampleImpacts,
    manualLockedItems,
    writeGuardSummary: summarizeWriteGuardOutcomes("snapshot_restore", guardOutcomes),
  };
}

export async function executeGuardedSnapshotRestore(params: {
  novelId: string;
  snapshotId: string;
  options?: NovelSnapshotRestoreOptions;
  createBackupSnapshot: (novelId: string, label: string, meta: SnapshotCreateMetaInput) => Promise<{ id: string }>;
  restoreVolumes?: (novelId: string, volumes: VolumePlan[]) => Promise<unknown>;
  loadNovelById: (novelId: string) => Promise<Record<string, unknown> | null>;
}): Promise<NovelSnapshotRestoreResult> {
  const { novelId, snapshotId, options = {}, createBackupSnapshot, restoreVolumes, loadNovelById } = params;
  const preserveManualLocked = options.preserveManualLocked !== false;
  const restoreVolumePlan = options.restoreVolumePlan !== false;
  const skipUnchanged = options.skipUnchanged !== false;
  const selectedChapterSet = options.selectedChapterIds?.length
    ? new Set(options.selectedChapterIds)
    : null;

  const snapshot = await prisma.novelSnapshot.findFirst({
    where: { id: snapshotId, novelId },
  });
  if (!snapshot) {
    throw new AppError("Snapshot not found.", 404);
  }

  const { payload } = parseStoredNovelSnapshot(snapshot.snapshotData, snapshot.triggerType, snapshot.label);
  const currentNovel = await prisma.novel.findUnique({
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
        },
      },
    },
  });
  if (!currentNovel) {
    throw new AppError("Novel not found.", 404);
  }

  const backup = await createBackupSnapshot(
    novelId,
    `before-restore-${snapshotId.slice(0, 8)}`,
    {
      source: "before_restore",
      scopeSummary: `恢复版本 ${snapshot.label || snapshotId.slice(0, 8)} 前自动备份`,
      changesSummary: `备份恢复前状态（目标快照 ${snapshot.id}）`,
    },
  );

  const outcomes: WriteGuardItemOutcome[] = [];
  const novelUpdateData: { outline?: string | null; structuredOutline?: string | null } = {};

  if (payload.outline !== undefined) {
    const changed = normalizeText(payload.outline) !== normalizeText(currentNovel.outline);
    const outcome = evaluateWriteGuard({
      targetType: "volume_plan",
      targetId: novelId,
      field: "outline",
      label: "作品大纲",
      currentValue: currentNovel.outline ?? "",
      nextValue: payload.outline ?? "",
      duplicateOrNoop: skipUnchanged && !changed,
      duplicateOrNoopReason: "作品大纲无变化，已跳过覆盖。",
      canRegenerate: false,
    });
    outcomes.push(outcome);
    if (outcome.decision === "apply") {
      novelUpdateData.outline = payload.outline;
    }
  }

  if (payload.structuredOutline !== undefined) {
    const changed = normalizeText(payload.structuredOutline) !== normalizeText(currentNovel.structuredOutline);
    const outcome = evaluateWriteGuard({
      targetType: "volume_plan",
      targetId: novelId,
      field: "structuredOutline",
      label: "结构化大纲",
      currentValue: currentNovel.structuredOutline ?? "",
      nextValue: payload.structuredOutline ?? "",
      duplicateOrNoop: skipUnchanged && !changed,
      duplicateOrNoopReason: "结构化大纲无变化，已跳过覆盖。",
      canRegenerate: false,
    });
    outcomes.push(outcome);
    if (outcome.decision === "apply") {
      novelUpdateData.structuredOutline = payload.structuredOutline;
    }
  }

  if (Object.keys(novelUpdateData).length > 0) {
    await prisma.novel.update({
      where: { id: novelId },
      data: novelUpdateData,
    });
  }

  const currentChaptersById = new Map(currentNovel.chapters.map((chapter) => [chapter.id, chapter]));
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

    if (selectedChapterSet && !selectedChapterSet.has(current.id)) {
      outcomes.push(evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: current.id,
        field: "content",
        label: `第 ${current.order} 章《${current.title}》`,
        duplicateOrNoop: true,
        duplicateOrNoopReason: "未选中恢复该章节，已保留当前内容。",
        canRegenerate: false,
      }));
      continue;
    }

    const titleChanged = snapChapter.title !== undefined && snapChapter.title !== current.title;
    const orderChanged = snapChapter.order !== undefined && snapChapter.order !== current.order;
    const contentChanged = snapChapter.content !== undefined
      && normalizeText(snapChapter.content) !== normalizeText(current.content);
    const changed = titleChanged || orderChanged || contentChanged;
    const provenance = resolveChapterAuthorProvenance(current);
    const manualLocked = provenance === "human_locked" && preserveManualLocked && changed;

    const outcome = evaluateWriteGuard({
      targetType: "chapter_prose",
      targetId: current.id,
      field: "content",
      label: `第 ${current.order} 章《${current.title}》`,
      currentValue: current.content ?? "",
      nextValue: snapChapter.content ?? current.content ?? "",
      manualLock: manualLocked,
      manualLockReason: "该章节已人工锁定，已保留当前正文。",
      duplicateOrNoop: skipUnchanged && !changed,
      duplicateOrNoopReason: "章节无变化，已跳过覆盖。",
      normalizeWhitespace: false,
      canRegenerate: false,
    });
    outcomes.push(outcome);

    if (outcome.decision === "apply") {
      await prisma.chapter.updateMany({
        where: { id: current.id, novelId },
        data: {
          ...(titleChanged && snapChapter.title != null ? { title: snapChapter.title } : {}),
          ...(orderChanged && snapChapter.order != null ? { order: snapChapter.order } : {}),
          ...(contentChanged && snapChapter.content != null ? { content: snapChapter.content } : {}),
        },
      });
      if (contentChanged) {
        await reverifyChapterVoiceSamples({
          novelId,
          chapterId: current.id,
          chapterContent: snapChapter.content ?? "",
        }).catch(() => null);
        const refreshedChapter = await prisma.chapter.findUnique({
          where: { id: current.id },
          select: { id: true, novelId: true, order: true, content: true, updatedAt: true },
        });
        if (refreshedChapter?.content?.trim()) {
          await queueManualChapterSync(prisma, refreshedChapter).catch(() => null);
        }
      }
    }
  }

  let restoredVolumePlan = false;
  if (Array.isArray(payload.volumes) && payload.volumes.length > 0 && restoreVolumes) {
    if (!restoreVolumePlan) {
      outcomes.push(evaluateWriteGuard({
        targetType: "volume_plan",
        targetId: novelId,
        field: "volumes",
        label: "分卷规划",
        duplicateOrNoop: true,
        duplicateOrNoopReason: "已跳过分卷规划恢复，保留当前规划。",
        canRegenerate: false,
      }));
    } else {
      try {
        await restoreVolumes(novelId, payload.volumes);
        restoredVolumePlan = true;
        outcomes.push(evaluateWriteGuard({
          targetType: "volume_plan",
          targetId: novelId,
          field: "volumes",
          label: `分卷规划（${payload.volumes.length} 卷）`,
          canRegenerate: false,
        }));
      } catch (error) {
        const reason = error instanceof Error ? error.message : "分卷规划受独立大纲保留规则保护，未能直接覆盖。";
        outcomes.push(evaluateWriteGuard({
          targetType: "volume_plan",
          targetId: novelId,
          field: "volumes",
          label: "分卷规划",
          manualLock: true,
          manualLockReason: reason,
          canRegenerate: false,
        }));
      }
    }
  }

  const novel = (await loadNovelById(novelId)) ?? { id: novelId };
  return {
    novel,
    backupSnapshotId: backup.id,
    restoredVolumePlan,
    writeGuardSummary: summarizeWriteGuardOutcomes("snapshot_restore", outcomes),
  };
}
