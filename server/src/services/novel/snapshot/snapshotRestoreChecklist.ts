import type {
  NovelSnapshotCoverage,
  NovelSnapshotPreservedItemKey,
  SnapshotRestoreChecklistItem,
} from "@ai-novel/shared/types/novelSnapshot";

export interface BuildSnapshotRestoreChecklistInput {
  coverage: NovelSnapshotCoverage;
  schemaVersion: 1 | 2;
  changedChapterCount?: number;
  changedProseCount?: number;
  outlineChanged?: boolean;
  structuredOutlineChanged?: boolean;
  voiceSampleImpactCount?: number;
  pendingSyncCount?: number;
  hasExistingFinalApproval?: boolean;
  willAdvanceDirectorEpoch?: boolean;
  targetMode?: "preview" | "original_restore" | "new_copy" | "history";
}

export function isLegacyNovelSnapshot(
  _coverage: NovelSnapshotCoverage,
  schemaVersion: 1 | 2,
): boolean {
  return schemaVersion === 1;
}

/**
 * Builds an explicit 16-item restore checklist classifying every book data layer
 * as directly restorable, rebuildable, or not recorded in snapshots.
 * Never infers volume plans, outline bindings, character states, or world settings
 * from legacy snapshots that did not record them.
 */
export function buildSnapshotRestoreChecklist(
  input: BuildSnapshotRestoreChecklistInput,
): SnapshotRestoreChecklistItem[] {
  const { coverage, schemaVersion } = input;
  const legacy = isLegacyNovelSnapshot(coverage, schemaVersion);
  const targetMode = input.targetMode ?? "history";
  const isNewCopy = targetMode === "new_copy";
  const changedProse = input.changedProseCount ?? input.changedChapterCount ?? coverage.writtenChapterCount;
  const hasOutlineData = coverage.hasOutline || coverage.hasStructuredOutline;
  const hasPlanning = hasOutlineData || coverage.hasVolumePlan;
  const hasChangesForDerived = isNewCopy
    ? coverage.writtenChapterCount > 0 || hasOutlineData
    : changedProse > 0 || Boolean(input.outlineChanged) || Boolean(input.structuredOutlineChanged);

  const planningLegacyCaveat = legacy && !coverage.hasVolumePlan
    ? "早期快照未记录分卷规划与独立大纲绑定，无法据此推断或还原。"
    : !coverage.hasVolumePlan
      ? "此快照未包含分卷与章纲规划数据，恢复不会推断或重建分卷。"
      : coverage.hasOutlineBinding
        ? "独立大纲关联仅记录版本引用，恢复时只做版本校验，不回写独立大纲项目。"
        : null;
  const planningLegacyCaveatUiMessage = legacy && !coverage.hasVolumePlan
    ? { key: "directorNext:historyAndCurve.checklistDetail.planningCaveatLegacy" }
    : !coverage.hasVolumePlan
      ? { key: "directorNext:historyAndCurve.checklistDetail.planningCaveatNoVolume" }
      : coverage.hasOutlineBinding
        ? { key: "directorNext:historyAndCurve.checklistDetail.planningCaveatOutlineBinding" }
        : null;

  const worldLegacyCaveat = coverage.hasWorldSliceChecksum
    ? "仅保存世界切片校验值与摘要，不含完整世界设定，无法直接还原。"
    : "此快照未记录世界设定内容，恢复不会改动现有世界设定。";

  const rebuildSearch = hasChangesForDerived;
  const rebuildMemory = isNewCopy ? coverage.writtenChapterCount > 0 : changedProse > 0;
  const rebuildVoice = !isNewCopy && ((input.voiceSampleImpactCount ?? 0) > 0 || changedProse > 0);
  const rebuildReceipts = isNewCopy
    ? coverage.writtenChapterCount > 0
    : changedProse > 0 || (input.pendingSyncCount ?? 0) > 0;
  const rebuildFinalApproval = !isNewCopy
    && Boolean(input.hasExistingFinalApproval)
    && (hasChangesForDerived || Boolean(input.willAdvanceDirectorEpoch));

  return [
    {
      key: "chapter_directory",
      category: coverage.chapterEntryCount > 0 ? "direct_restore" : "no_record",
      group: "content",
      needsRebuild: false,
      affectedCount: coverage.chapterEntryCount,
      detail: coverage.chapterEntryCount > 0
        ? `记录 ${coverage.chapterEntryCount} 个章节条目，可直接还原目录结构。`
        : "快照中未包含章节目录条目。",
      legacyCaveat: null,
      detailUiMessage: coverage.chapterEntryCount > 0
        ? {
          key: "directorNext:historyAndCurve.checklistDetail.chapterDirectoryDirect",
          params: { count: coverage.chapterEntryCount },
        }
        : { key: "directorNext:historyAndCurve.checklistDetail.chapterDirectoryEmpty" },
    },
    {
      key: "chapter_titles",
      category: coverage.chapterEntryCount > 0 ? "direct_restore" : "no_record",
      group: "content",
      needsRebuild: false,
      affectedCount: coverage.chapterEntryCount,
      detail: coverage.chapterEntryCount > 0
        ? `记录 ${coverage.chapterEntryCount} 个章节标题，可直接还原。`
        : "快照中未包含章节标题。",
      legacyCaveat: null,
      detailUiMessage: coverage.chapterEntryCount > 0
        ? {
          key: "directorNext:historyAndCurve.checklistDetail.chapterTitlesDirect",
          params: { count: coverage.chapterEntryCount },
        }
        : { key: "directorNext:historyAndCurve.checklistDetail.chapterTitlesEmpty" },
    },
    {
      key: "chapter_prose",
      category: coverage.writtenChapterCount > 0 ? "direct_restore" : "no_record",
      group: "content",
      needsRebuild: false,
      affectedCount: coverage.writtenChapterCount,
      detail: coverage.writtenChapterCount > 0
        ? `记录 ${coverage.writtenChapterCount} 章非空正文（另有 ${coverage.emptyChapterCount} 章为空），可直接还原。`
        : `快照含 ${coverage.chapterEntryCount} 章条目，但均无正文。`,
      legacyCaveat: null,
      detailUiMessage: coverage.writtenChapterCount > 0
        ? {
          key: "directorNext:historyAndCurve.checklistDetail.chapterProseDirect",
          params: { written: coverage.writtenChapterCount, empty: coverage.emptyChapterCount },
        }
        : {
          key: "directorNext:historyAndCurve.checklistDetail.chapterProseEmpty",
          params: { entries: coverage.chapterEntryCount },
        },
    },
    {
      key: "planning",
      category: hasPlanning ? "direct_restore" : "no_record",
      group: "content",
      needsRebuild: false,
      affectedCount: coverage.volumeCount,
      detail: coverage.hasVolumePlan && hasOutlineData
        ? `包含大纲与 ${coverage.volumeCount} 卷规划，可按选项还原。`
        : coverage.hasVolumePlan
          ? `包含 ${coverage.volumeCount} 卷规划（不含独立作品大纲字段）。`
          : hasOutlineData
            ? "仅包含作品大纲/结构化大纲，不包含分卷规划或独立大纲绑定。"
            : "未记录大纲与分卷规划。",
      legacyCaveat: planningLegacyCaveat,
      detailUiMessage: coverage.hasVolumePlan && hasOutlineData
        ? {
          key: "directorNext:historyAndCurve.checklistDetail.planningOutlineAndVolumes",
          params: { volumes: coverage.volumeCount },
        }
        : coverage.hasVolumePlan
          ? {
            key: "directorNext:historyAndCurve.checklistDetail.planningVolumesOnly",
            params: { volumes: coverage.volumeCount },
          }
          : hasOutlineData
            ? { key: "directorNext:historyAndCurve.checklistDetail.planningOutlineOnly" }
            : { key: "directorNext:historyAndCurve.checklistDetail.planningNone" },
      legacyCaveatUiMessage: planningLegacyCaveatUiMessage,
    },
    {
      key: "characters_and_relations",
      category: "no_record",
      group: "content",
      needsRebuild: false,
      detail: isNewCopy
        ? "作品快照不保存角色状态、人物资料与关系网络，新副本不会继承这部分数据；原书现值保持不变。"
        : "作品快照不保存角色状态、人物资料与关系网络，原书恢复时会完整保留当前数据。",
      legacyCaveat: "新旧快照均不包含角色与关系数据。",
      detailUiMessage: {
        key: isNewCopy
          ? "directorNext:historyAndCurve.checklistDetail.charactersAndRelationsNewCopy"
          : "directorNext:historyAndCurve.checklistDetail.charactersAndRelationsRestore",
      },
      legacyCaveatUiMessage: {
        key: "directorNext:historyAndCurve.checklistDetail.charactersAndRelationsCaveat",
      },
    },
    {
      key: "world",
      category: "no_record",
      group: "content",
      needsRebuild: false,
      detail: coverage.hasWorldSliceChecksum
        ? (isNewCopy
          ? "仅保存世界切片校验摘要，新副本不会继承完整世界设定；原书现值保持不变。"
          : "仅保存世界切片校验摘要用于变更提示，不包含完整世界设定。")
        : (isNewCopy
          ? "作品快照不保存世界设定，新副本不会继承世界设定；原书现值保持不变。"
          : "作品快照不保存世界设定，原书恢复时会完整保留当前世界设定。"),
      legacyCaveat: worldLegacyCaveat,
      detailUiMessage: {
        key: coverage.hasWorldSliceChecksum
          ? (isNewCopy
            ? "directorNext:historyAndCurve.checklistDetail.worldChecksumNewCopy"
            : "directorNext:historyAndCurve.checklistDetail.worldChecksumRestore")
          : (isNewCopy
            ? "directorNext:historyAndCurve.checklistDetail.worldNewCopy"
            : "directorNext:historyAndCurve.checklistDetail.worldRestore"),
      },
      legacyCaveatUiMessage: {
        key: coverage.hasWorldSliceChecksum
          ? "directorNext:historyAndCurve.checklistDetail.worldCaveatChecksum"
          : "directorNext:historyAndCurve.checklistDetail.worldCaveatNone",
      },
    },
    {
      key: "events",
      category: "no_record",
      group: "content",
      needsRebuild: false,
      detail: isNewCopy
        ? "作品快照不保存时间线事件账本，新副本不会继承这些记录；原书现值保持不变。"
        : "作品快照不保存时间线事件账本，需保留现有记录或基于正文重新整理。",
      legacyCaveat: null,
      detailUiMessage: {
        key: isNewCopy
          ? "directorNext:historyAndCurve.checklistDetail.eventsNewCopy"
          : "directorNext:historyAndCurve.checklistDetail.eventsRestore",
      },
    },
    {
      key: "resources",
      category: "no_record",
      group: "content",
      needsRebuild: false,
      detail: isNewCopy
        ? "作品快照不保存角色与道具资源账本，新副本不会继承这些记录；原书现值保持不变。"
        : "作品快照不保存角色与道具资源账本，原书恢复时会完整保留现有记录。",
      legacyCaveat: null,
      detailUiMessage: {
        key: isNewCopy
          ? "directorNext:historyAndCurve.checklistDetail.resourcesNewCopy"
          : "directorNext:historyAndCurve.checklistDetail.resourcesRestore",
      },
    },
    {
      key: "foreshadowing",
      category: "no_record",
      group: "content",
      needsRebuild: false,
      detail: isNewCopy
        ? "作品快照不保存伏笔台账与回收状态，新副本不会继承这些记录；原书现值保持不变。"
        : "作品快照不保存伏笔台账与回收状态，原书恢复时会完整保留现有记录。",
      legacyCaveat: null,
      detailUiMessage: {
        key: isNewCopy
          ? "directorNext:historyAndCurve.checklistDetail.foreshadowingNewCopy"
          : "directorNext:historyAndCurve.checklistDetail.foreshadowingRestore",
      },
    },
    {
      key: "preferences",
      category: "no_record",
      group: "content",
      needsRebuild: false,
      detail: isNewCopy
        ? "作品快照不保存作者偏好、反 AI 规则与审批偏好，新副本不会继承原书设置；原书现值保持不变。"
        : "作品快照不保存作者偏好、反 AI 规则与审批偏好，恢复时会保留当前设置。",
      legacyCaveat: null,
      detailUiMessage: {
        key: isNewCopy
          ? "directorNext:historyAndCurve.checklistDetail.preferencesNewCopy"
          : "directorNext:historyAndCurve.checklistDetail.preferencesRestore",
      },
    },
    {
      key: "confirmed_impacts",
      category: "no_record",
      group: "content",
      needsRebuild: false,
      detail: isNewCopy
        ? "作品快照不保存已确认的角色/改书影响提案，新副本不会继承这些记录；原书现值保持不变。"
        : "作品快照不保存已确认的角色/改书影响提案，原书恢复时会保留既有记录。",
      legacyCaveat: null,
      detailUiMessage: {
        key: isNewCopy
          ? "directorNext:historyAndCurve.checklistDetail.confirmedImpactsNewCopy"
          : "directorNext:historyAndCurve.checklistDetail.confirmedImpactsRestore",
      },
    },
    {
      key: "search_index",
      category: "rebuildable",
      group: "derived",
      needsRebuild: rebuildSearch,
      affectedCount: rebuildSearch ? changedProse : 0,
      detail: rebuildSearch
        ? "正文或大纲变化后，检索索引需按最新内容后台重建。"
        : "当前范围内无需重建检索索引。",
      legacyCaveat: null,
      detailUiMessage: {
        key: rebuildSearch
          ? "directorNext:historyAndCurve.checklistDetail.searchIndexNeedsRebuild"
          : "directorNext:historyAndCurve.checklistDetail.searchIndexClean",
      },
    },
    {
      key: "memory",
      category: "rebuildable",
      group: "derived",
      needsRebuild: rebuildMemory,
      affectedCount: rebuildMemory ? (isNewCopy ? coverage.writtenChapterCount : changedProse) : 0,
      detail: rebuildMemory
        ? "长期记忆与摘要需在正文还原后按章节重新同步。"
        : "当前范围内无需重建记忆数据。",
      legacyCaveat: null,
      detailUiMessage: {
        key: rebuildMemory
          ? "directorNext:historyAndCurve.checklistDetail.memoryNeedsRebuild"
          : "directorNext:historyAndCurve.checklistDetail.memoryClean",
      },
    },
    {
      key: "voice_evidence",
      category: "rebuildable",
      group: "derived",
      needsRebuild: rebuildVoice,
      affectedCount: input.voiceSampleImpactCount ?? 0,
      detail: isNewCopy
        ? "新副本不继承原书已核验声线证据，可在后续写作中重新提取。"
        : rebuildVoice
          ? "受影响章节的正文回退后，相关角色声线原句将重新核验。"
          : "未命中需重验的角色声线证据。",
      legacyCaveat: null,
      detailUiMessage: {
        key: isNewCopy
          ? "directorNext:historyAndCurve.checklistDetail.voiceEvidenceNewCopy"
          : rebuildVoice
            ? "directorNext:historyAndCurve.checklistDetail.voiceEvidenceNeedsRebuild"
            : "directorNext:historyAndCurve.checklistDetail.voiceEvidenceClean",
      },
    },
    {
      key: "chapter_receipts",
      category: "rebuildable",
      group: "derived",
      needsRebuild: rebuildReceipts,
      affectedCount: input.pendingSyncCount ?? (rebuildReceipts ? changedProse : 0),
      detail: isNewCopy
        ? "新副本不继承原书章节回执，可按副本正文重新同步。"
        : rebuildReceipts
          ? "恢复后的章节将重新登记资料整理回执，若失败可单独补做。"
          : "当前无待重建的章节回执。",
      legacyCaveat: null,
      detailUiMessage: {
        key: isNewCopy
          ? "directorNext:historyAndCurve.checklistDetail.chapterReceiptsNewCopy"
          : rebuildReceipts
            ? "directorNext:historyAndCurve.checklistDetail.chapterReceiptsNeedsRebuild"
            : "directorNext:historyAndCurve.checklistDetail.chapterReceiptsClean",
      },
    },
    {
      key: "final_approval",
      category: "rebuildable",
      group: "derived",
      needsRebuild: rebuildFinalApproval,
      detail: isNewCopy
        ? "新副本不继承原书的完稿确认记录，需独立检查与确认。"
        : rebuildFinalApproval
          ? "本次恢复会改变已确认的稿件版本，恢复后须重新完成完稿检查与确认。"
          : input.hasExistingFinalApproval
            ? "未影响当前已确认的稿件版本。"
            : "当前作品尚无已生效的完稿确认记录。",
      legacyCaveat: null,
      detailUiMessage: {
        key: isNewCopy
          ? "directorNext:historyAndCurve.checklistDetail.finalApprovalNewCopy"
          : rebuildFinalApproval
            ? "directorNext:historyAndCurve.checklistDetail.finalApprovalNeedsRebuild"
            : input.hasExistingFinalApproval
              ? "directorNext:historyAndCurve.checklistDetail.finalApprovalUnchanged"
              : "directorNext:historyAndCurve.checklistDetail.finalApprovalNone",
      },
    },
  ];
}

export function buildPreservedRestoreItems(params: {
  preserveManualLocked: boolean;
  hasLockedChapters: boolean;
}): NovelSnapshotPreservedItemKey[] {
  const items: NovelSnapshotPreservedItemKey[] = [
    "billing_and_usage",
    "run_history",
    "characters_and_relations",
    "world_settings",
    "author_preferences",
  ];
  if (params.preserveManualLocked && params.hasLockedChapters) {
    items.push("manual_locked_chapters");
  }
  return items;
}

export function buildRestorePreviewSafetySummary(input: {
  coverage: NovelSnapshotCoverage;
  schemaVersion: 1 | 2;
  outlineChanged: boolean;
  structuredOutlineChanged: boolean;
  changedChapterCount: number;
  changedProseCount: number;
  volumeApply: boolean;
  voiceSampleImpactCount: number;
  pausedOrWaitingCount: number;
  hasExistingFinalApproval: boolean;
  preserveManualLocked: boolean;
  hasLockedChapters: boolean;
}) {
  const willAdvanceDirectorEpoch = input.outlineChanged || input.structuredOutlineChanged
    || input.changedProseCount > 0 || input.changedChapterCount > 0
    || input.volumeApply || input.pausedOrWaitingCount > 0;
  return {
    isLegacySnapshot: isLegacyNovelSnapshot(input.coverage, input.schemaVersion),
    willAdvanceDirectorEpoch,
    willInvalidateFinalApproval: input.hasExistingFinalApproval && willAdvanceDirectorEpoch,
    preservedItems: buildPreservedRestoreItems(input),
    restoreChecklist: buildSnapshotRestoreChecklist({
      coverage: input.coverage,
      schemaVersion: input.schemaVersion,
      changedChapterCount: input.changedChapterCount,
      changedProseCount: input.changedProseCount,
      outlineChanged: input.outlineChanged,
      structuredOutlineChanged: input.structuredOutlineChanged,
      voiceSampleImpactCount: input.voiceSampleImpactCount,
      hasExistingFinalApproval: input.hasExistingFinalApproval,
      willAdvanceDirectorEpoch,
      targetMode: "preview",
    }),
  };
}
