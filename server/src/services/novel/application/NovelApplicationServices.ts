import { prisma } from "../../../db/prisma";
import { NovelCoreService } from "../NovelCoreService";
import { NovelWorldSliceService } from "../storyWorldSlice/NovelWorldSliceService";
import { NovelWorldInstanceService } from "../worldContext/NovelWorldInstanceService";
import { NovelWorldLibrarySaveService } from "../worldContext/NovelWorldLibrarySaveService";
import { NovelWorldManualService } from "../worldContext/NovelWorldManualService";
import { CharacterPreparationService } from "../characterPrep/CharacterPreparationService";
import { CharacterDynamicsService } from "../dynamics/CharacterDynamicsService";
import { CharacterVisibleProfileService } from "../characterProfile/CharacterVisibleProfileService";
import { CharacterMindService } from "../characterMind/CharacterMindService";
import { CharacterInfluenceService } from "../characterInfluence/CharacterInfluenceService";
import { CharacterDialogueService } from "../characterDialogue/CharacterDialogueService";
import {
  buildManualChapterControlPolicy,
  registerChapterExecutionStageRunner,
} from "../production/ChapterExecutionStageRunner";
import { buildManualProductionControlPolicy } from "../production/ChapterExecutionStageRunner";
import { registerChapterPreparationStageRunner } from "../production/ChapterPreparationStageRunner";
import { novelProductionOrchestrator } from "../production/NovelProductionOrchestrator";
import { registerQualityRepairStageRunner } from "../production/QualityRepairStageRunner";
import { ChapterRuntimeCoordinator } from "../runtime/ChapterRuntimeCoordinator";
import { NovelVolumeService } from "../volume/NovelVolumeService";
import { NovelChapterEditorService } from "../chapterEditor/NovelChapterEditorService";
import { ChapterEditorWorkspaceService } from "../chapterEditor/ChapterEditorWorkspaceService";
import { novelHumanStyleFeedbackService } from "../../styleEngine/NovelHumanStyleFeedbackService";
import type { NovelApplicationServices } from "./NovelApplicationContracts";
import type {
  NovelSnapshotListItem,
  NovelSnapshotRestoreCopyOptions,
  NovelSnapshotRestoreOptions,
} from "@ai-novel/shared/types/novel";
import { restoreSnapshotToNewCopy as restoreNovelSnapshotToNewCopy } from "../snapshot/snapshotRestoreCopyService";
import {
  buildEnrichedSnapshotData,
  executeGuardedSnapshotRestore,
  parseStoredNovelSnapshot,
  previewRestoreFromSnapshot as previewNovelSnapshotRestore,
  type SnapshotCreateMetaInput,
  type StoredNovelSnapshotPayload,
} from "../snapshot/novelSnapshotRestoreService";
import {
  buildSnapshotChapterManifestFromPayload,
  upsertSnapshotChapterManifestEntry,
} from "../snapshot/novelSnapshotChapterManifest";
import { upsertSnapshotMetaIndexEntry } from "../snapshot/novelSnapshotMetaIndex";
import {
  listPendingPostRestoreFollowUpItems,
  retryPostRestoreFollowUps,
} from "../snapshot/snapshotPostRestoreFollowUp";

function toNovelSnapshotListItem(snapshot: {
  id: string;
  novelId: string;
  label: string | null;
  triggerType: string;
  createdAt: Date;
  snapshotData?: string;
}): NovelSnapshotListItem {
  const meta = snapshot.snapshotData
    ? parseStoredNovelSnapshot(snapshot.snapshotData, snapshot.triggerType, snapshot.label).meta
    : undefined;
  return {
    id: snapshot.id,
    novelId: snapshot.novelId,
    label: snapshot.label,
    triggerType: snapshot.triggerType as NovelSnapshotListItem["triggerType"],
    createdAt: snapshot.createdAt.toISOString(),
    ...(meta ? { meta } : {}),
  };
}

export class DefaultNovelApplicationServices {
  private readonly core = new NovelCoreService();
  private readonly worldSliceService = new NovelWorldSliceService();
  private readonly novelWorldInstanceService = new NovelWorldInstanceService();
  private readonly novelWorldManualService = new NovelWorldManualService(this.novelWorldInstanceService);
  private readonly novelWorldLibrarySaveService = new NovelWorldLibrarySaveService(this.novelWorldInstanceService);
  private readonly characterPreparationService = new CharacterPreparationService();
  private readonly characterDynamicsService = new CharacterDynamicsService();
  private readonly characterVisibleProfileService = new CharacterVisibleProfileService();
  private readonly characterMindService = new CharacterMindService();
  private readonly characterInfluenceService = new CharacterInfluenceService();
  private readonly characterDialogueService = new CharacterDialogueService();
  private readonly volumeService = new NovelVolumeService();
  private readonly chapterEditorWorkspaceService = new ChapterEditorWorkspaceService();
  private readonly chapterEditorService = new NovelChapterEditorService();
  private readonly chapterRuntimeCoordinator = new ChapterRuntimeCoordinator();
  private readonly qualityRepairCoordinator = new ChapterRuntimeCoordinator({
    resolveAuditIssues: (novelId, issueIds) => this.core.resolveAuditIssues(novelId, issueIds),
  });

  constructor() {
    registerChapterExecutionStageRunner({
      getCore: () => this.core,
      getCoordinator: () => this.chapterRuntimeCoordinator,
    });
    registerChapterPreparationStageRunner({
      getCore: () => this.core,
    });
    registerQualityRepairStageRunner({
      getCore: () => this.core,
      getCoordinator: () => this.qualityRepairCoordinator,
    });
  }

  listNovels(...args: Parameters<NovelCoreService["listNovels"]>) {
    return this.core.listNovels(...args);
  }

  createNovel(...args: Parameters<NovelCoreService["createNovel"]>) {
    return this.core.createNovel(...args);
  }

  async getNovelById(id: string, options: { hydrateVolumes?: boolean } = {}) {
    const novel = await this.core.getNovelById(id);
    if (!novel) {
      return null;
    }
    const volumeWorkspace = await this.volumeService
      .getVolumes(id, options.hydrateVolumes === false ? { hydrateCanonical: false } : {})
      .catch(() => null);
    if (!volumeWorkspace) {
      return novel;
    }
    return {
      ...novel,
      volumes: volumeWorkspace.volumes,
      volumeSource: volumeWorkspace.source,
      activeVolumeVersionId: volumeWorkspace.activeVersionId,
    };
  }

  updateNovel(...args: Parameters<NovelCoreService["updateNovel"]>) {
    return this.core.updateNovel(...args);
  }

  deleteNovel(...args: Parameters<NovelCoreService["deleteNovel"]>) {
    return this.core.deleteNovel(...args);
  }

  listChapters(...args: Parameters<NovelCoreService["listChapters"]>) {
    return this.core.listChapters(...args);
  }

  getChapterCatalog(...args: Parameters<NovelCoreService["getChapterCatalog"]>) {
    return this.core.getChapterCatalog(...args);
  }

  getChapterById(...args: Parameters<NovelCoreService["getChapterById"]>) {
    return this.core.getChapterById(...args);
  }

  createChapter(...args: Parameters<NovelCoreService["createChapter"]>) {
    return this.core.createChapter(...args);
  }

  updateChapter(...args: Parameters<NovelCoreService["updateChapter"]>) {
    return this.core.updateChapter(...args);
  }

  deleteChapter(...args: Parameters<NovelCoreService["deleteChapter"]>) {
    return this.core.deleteChapter(...args);
  }

  setChapterProvenance(...args: Parameters<NovelCoreService["setChapterProvenance"]>) {
    return this.core.setChapterProvenance(...args);
  }

  listCharacters(...args: Parameters<NovelCoreService["listCharacters"]>) {
    return this.core.listCharacters(...args);
  }

  async createCharacter(...args: Parameters<NovelCoreService["createCharacter"]>) {
    const [novelId] = args;
    const created = await this.core.createCharacter(...args);
    await this.characterDynamicsService.rebuildDynamics(novelId, { sourceType: "rebuild_projection" }).catch(() => null);
    return created;
  }

  async updateCharacter(...args: Parameters<NovelCoreService["updateCharacter"]>) {
    const [novelId] = args;
    const updated = await this.core.updateCharacter(...args);
    await this.characterDynamicsService.rebuildDynamics(novelId, { sourceType: "rebuild_projection" }).catch(() => null);
    return updated;
  }

  async deleteCharacter(...args: Parameters<NovelCoreService["deleteCharacter"]>) {
    const [novelId] = args;
    await this.core.deleteCharacter(...args);
    await this.characterDynamicsService.rebuildDynamics(novelId, { sourceType: "rebuild_projection" }).catch(() => null);
  }

  listCharacterTimeline(...args: Parameters<NovelCoreService["listCharacterTimeline"]>) {
    return this.core.listCharacterTimeline(...args);
  }

  syncCharacterTimeline(...args: Parameters<NovelCoreService["syncCharacterTimeline"]>) {
    return this.core.syncCharacterTimeline(...args);
  }

  syncAllCharacterTimeline(...args: Parameters<NovelCoreService["syncAllCharacterTimeline"]>) {
    return this.core.syncAllCharacterTimeline(...args);
  }

  evolveCharacter(...args: Parameters<NovelCoreService["evolveCharacter"]>) {
    return this.core.evolveCharacter(...args);
  }

  checkCharacterAgainstWorld(...args: Parameters<NovelCoreService["checkCharacterAgainstWorld"]>) {
    return this.core.checkCharacterAgainstWorld(...args);
  }

  async createNovelSnapshot(
    novelId: string,
    triggerType: "manual" | "auto_milestone" | "before_pipeline",
    label?: string,
    metaInput?: SnapshotCreateMetaInput,
  ) {
    const snapshot = await this.core.createNovelSnapshot(novelId, triggerType, label);
    const volumeWorkspace = typeof this.volumeService?.getVolumes === "function"
      ? await this.volumeService.getVolumes(novelId, { hydrateCanonical: false })
      : null;
    const basePayload = JSON.parse(snapshot.snapshotData) as StoredNovelSnapshotPayload;
    const enrichedSnapshotData = await buildEnrichedSnapshotData({
      novelId,
      basePayload,
      triggerType,
      label,
      volumes: volumeWorkspace?.volumes ?? null,
      activeVolumeVersionId: volumeWorkspace?.activeVersionId ?? null,
      metaInput,
    });
    const updatedCount = await prisma.novelSnapshot.updateMany({
      where: { id: snapshot.id, novelId },
      data: {
        snapshotData: enrichedSnapshotData,
      },
    });
    const updatedSnapshot = {
      ...snapshot,
      snapshotData: enrichedSnapshotData,
    };
    const parsedSnapshot = parseStoredNovelSnapshot(
      updatedSnapshot.snapshotData,
      updatedSnapshot.triggerType,
      updatedSnapshot.label,
    );
    if (updatedCount.count === 1) {
      await upsertSnapshotMetaIndexEntry(novelId, updatedSnapshot.id, parsedSnapshot.meta);
      await upsertSnapshotChapterManifestEntry(
        novelId,
        updatedSnapshot.id,
        buildSnapshotChapterManifestFromPayload(parsedSnapshot.payload, parsedSnapshot.meta.coverage),
      );
    }
    return toNovelSnapshotListItem(updatedSnapshot);
  }

  listNovelSnapshots(...args: Parameters<NovelCoreService["listNovelSnapshots"]>) {
    return this.core.listNovelSnapshots(...args);
  }

  listChapterSnapshots(...args: Parameters<NovelCoreService["listChapterSnapshots"]>) {
    return this.core.listChapterSnapshots(...args);
  }

  getChapterSnapshot(...args: Parameters<NovelCoreService["getChapterSnapshot"]>) {
    return this.core.getChapterSnapshot(...args);
  }

  previewRestoreFromSnapshot(
    novelId: string,
    snapshotId: string,
    options?: NovelSnapshotRestoreOptions,
  ) {
    return previewNovelSnapshotRestore(novelId, snapshotId, options);
  }

  async restoreFromSnapshot(
    novelId: string,
    snapshotId: string,
    options?: NovelSnapshotRestoreOptions,
  ) {
    const result = await executeGuardedSnapshotRestore({
      novelId,
      snapshotId,
      options,
      createBackupSnapshot: (targetNovelId, label, meta) =>
        this.createNovelSnapshot(targetNovelId, "manual", label, meta),
      restoreVolumes: (targetNovelId, volumes, restoreOpts) =>
        this.volumeService.updateVolumes(targetNovelId, {
          volumes,
          syncDerivedOutline: false,
          ...(restoreOpts && "expectedActiveVersionId" in restoreOpts
            ? { expectedActiveVersionId: restoreOpts.expectedActiveVersionId }
            : {}),
          ...(restoreOpts && "expectedVolumeContentDigest" in restoreOpts
            ? { expectedVolumeContentDigest: restoreOpts.expectedVolumeContentDigest }
            : {}),
        }),
      loadNovelById: async (targetNovelId) =>
        (await this.getNovelById(targetNovelId, { hydrateVolumes: false })) as Record<string, unknown> | null,
    });
    return {
      ...result.novel,
      ...result,
    };
  }

  restoreSnapshotToNewCopy(
    novelId: string,
    snapshotId: string,
    options?: NovelSnapshotRestoreCopyOptions,
  ) {
    return restoreNovelSnapshotToNewCopy(novelId, snapshotId, options);
  }

  listPendingSnapshotRestoreFollowUps(novelId: string, chapterIds?: string[]) {
    return listPendingPostRestoreFollowUpItems(novelId, chapterIds);
  }

  retrySnapshotRestoreFollowUps(novelId: string, chapterIds?: string[]) {
    return retryPostRestoreFollowUps(novelId, chapterIds);
  }

  createOutlineStream(...args: Parameters<NovelCoreService["createOutlineStream"]>) {
    return this.core.createOutlineStream(...args);
  }

  async createStructuredOutlineStream(...args: Parameters<NovelCoreService["createStructuredOutlineStream"]>) {
    const [novelId] = args;
    await this.core.createNovelSnapshot(novelId, "manual", `before-structured-outline-${Date.now()}`);
    return this.core.createStructuredOutlineStream(...args);
  }

  async createChapterStream(...args: Parameters<NovelCoreService["createChapterStream"]>) {
    const [novelId, chapterId, options] = args;
    const result = await novelProductionOrchestrator.runStage({
      novelId,
      stage: "chapter_execution",
      policy: buildManualChapterControlPolicy(),
      trigger: "manual_generate_chapter",
      payload: {
        mode: "single_chapter_stream",
        chapterId,
        options,
        includeRuntimePackage: true,
      },
    });
    if (!result.payload) {
      throw new Error("Unified chapter execution did not return a stream payload.");
    }
    return result.payload as Awaited<ReturnType<ChapterRuntimeCoordinator["createChapterStream"]>>;
  }

  createChapterRuntimeStream(...args: Parameters<NovelCoreService["createChapterStream"]>) {
    return this.createChapterStream(...args);
  }

  generateTitles(...args: Parameters<NovelCoreService["generateTitles"]>) {
    return this.core.generateTitles(...args);
  }

  createBibleStream(...args: Parameters<NovelCoreService["createBibleStream"]>) {
    return this.core.createBibleStream(...args);
  }

  createBeatStream(...args: Parameters<NovelCoreService["createBeatStream"]>) {
    return this.core.createBeatStream(...args);
  }

  generateChapterHook(...args: Parameters<NovelCoreService["generateChapterHook"]>) {
    return this.core.generateChapterHook(...args);
  }

  reviewChapter(...args: Parameters<NovelCoreService["reviewChapter"]>) {
    return this.core.reviewChapter(...args);
  }

  async createRepairStream(...args: Parameters<NovelCoreService["createRepairStream"]>) {
    const [novelId, chapterId, options] = args;
    const result = await novelProductionOrchestrator.runStage({
      novelId,
      stage: "quality_repair",
      policy: buildManualProductionControlPolicy(),
      trigger: "manual_repair_chapter",
      payload: {
        mode: "repair_chapter_stream",
        chapterId,
        options,
      },
    });
    if (!result.payload) {
      throw new Error("Unified quality repair stage did not return a repair stream payload.");
    }
    return result.payload as Awaited<ReturnType<ChapterRuntimeCoordinator["createRepairStream"]>>;
  }

  getQualityReport(...args: Parameters<NovelCoreService["getQualityReport"]>) {
    return this.core.getQualityReport(...args);
  }

  async startPipelineJob(...args: Parameters<NovelCoreService["startPipelineJob"]>) {
    const [novelId] = args;
    await this.createNovelSnapshot(novelId, "before_pipeline", `before-pipeline-${Date.now()}`);
    return this.core.startPipelineJob(...args);
  }

  getPipelineJob(...args: Parameters<NovelCoreService["getPipelineJob"]>) {
    return this.core.getPipelineJob(...args);
  }

  getPipelineJobById(...args: Parameters<NovelCoreService["getPipelineJobById"]>) {
    return this.core.getPipelineJobById(...args);
  }

  findActivePipelineJobForRange(...args: Parameters<NovelCoreService["findActivePipelineJobForRange"]>) {
    return this.core.findActivePipelineJobForRange(...args);
  }

  resumePipelineJob(...args: Parameters<NovelCoreService["resumePipelineJob"]>) {
    return this.core.resumePipelineJob(...args);
  }

  retryPipelineJob(...args: Parameters<NovelCoreService["retryPipelineJob"]>) {
    return this.core.retryPipelineJob(...args);
  }

  cancelPipelineJob(...args: Parameters<NovelCoreService["cancelPipelineJob"]>) {
    return this.core.cancelPipelineJob(...args);
  }

  getVolumes(...args: Parameters<NovelVolumeService["getVolumes"]>) {
    return this.volumeService.getVolumes(...args);
  }

  updateVolumes(...args: Parameters<NovelVolumeService["updateVolumes"]>) {
    return this.volumeService.updateVolumes(...args);
  }

  generateVolumes(...args: Parameters<NovelVolumeService["generateVolumes"]>) {
    return this.volumeService.generateVolumes(...args);
  }

  listVolumeVersions(...args: Parameters<NovelVolumeService["listVolumeVersions"]>) {
    return this.volumeService.listVolumeVersions(...args);
  }

  getVolumeVersion(...args: Parameters<NovelVolumeService["getVolumeVersion"]>) {
    return this.volumeService.getVolumeVersion(...args);
  }

  createVolumeDraft(...args: Parameters<NovelVolumeService["createVolumeDraft"]>) {
    return this.volumeService.createVolumeDraft(...args);
  }

  activateVolumeVersion(...args: Parameters<NovelVolumeService["activateVolumeVersion"]>) {
    return this.volumeService.activateVolumeVersion(...args);
  }

  freezeVolumeVersion(...args: Parameters<NovelVolumeService["freezeVolumeVersion"]>) {
    return this.volumeService.freezeVolumeVersion(...args);
  }

  getVolumeDiff(...args: Parameters<NovelVolumeService["getVolumeDiff"]>) {
    return this.volumeService.getVolumeDiff(...args);
  }

  analyzeVolumeImpact(...args: Parameters<NovelVolumeService["analyzeVolumeImpact"]>) {
    return this.volumeService.analyzeVolumeImpact(...args);
  }

  syncVolumeChapters(...args: Parameters<NovelVolumeService["syncVolumeChapters"]>) {
    return this.volumeService.syncVolumeChapters(...args);
  }

  ensureChapterExecutionContract(...args: Parameters<NovelVolumeService["ensureChapterExecutionContract"]>) {
    return this.volumeService.ensureChapterExecutionContract(...args);
  }

  migrateLegacyVolumes(...args: Parameters<NovelVolumeService["migrateLegacyVolumes"]>) {
    return this.volumeService.migrateLegacyVolumes(...args);
  }

  async listStorylineVersions(...args: Parameters<NovelCoreService["listStorylineVersions"]>) {
    const rows = await this.volumeService.listStorylineVersionsCompat(...args);
    return rows.map((row) => ({
      ...row,
      diffSummary: row.diffSummary ?? null,
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    }));
  }

  async createStorylineDraft(...args: Parameters<NovelCoreService["createStorylineDraft"]>) {
    const row = await this.volumeService.createStorylineDraftCompat(...args);
    return {
      ...row,
      diffSummary: row.diffSummary ?? null,
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    };
  }

  async activateStorylineVersion(...args: Parameters<NovelCoreService["activateStorylineVersion"]>) {
    const row = await this.volumeService.activateStorylineVersionCompat(...args);
    return {
      ...row,
      diffSummary: row.diffSummary ?? null,
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    };
  }

  async freezeStorylineVersion(...args: Parameters<NovelCoreService["freezeStorylineVersion"]>) {
    const row = await this.volumeService.freezeStorylineVersionCompat(...args);
    return {
      ...row,
      diffSummary: row.diffSummary ?? null,
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    };
  }

  async getStorylineDiff(...args: Parameters<NovelCoreService["getStorylineDiff"]>) {
    const diff = await this.volumeService.getStorylineDiffCompat(...args);
    return {
      ...diff,
      diffSummary: diff.diffSummary ?? "",
    };
  }

  analyzeStorylineImpact(...args: Parameters<NovelCoreService["analyzeStorylineImpact"]>) {
    return this.volumeService.analyzeStorylineImpactCompat(...args);
  }

  previewChapterRewrite(...args: Parameters<NovelChapterEditorService["previewRewrite"]>) {
    return this.chapterEditorService.previewRewrite(...args);
  }

  previewChapterAiRevision(...args: Parameters<NovelChapterEditorService["previewAiRevision"]>) {
    return this.chapterEditorService.previewAiRevision(...args);
  }

  previewChapterCursorContinuation(...args: Parameters<NovelChapterEditorService["previewCursorContinuation"]>) {
    return this.chapterEditorService.previewCursorContinuation(...args);
  }

  getChapterEditorWorkspace(...args: Parameters<ChapterEditorWorkspaceService["getWorkspace"]>) {
    return this.chapterEditorWorkspaceService.getWorkspace(...args);
  }

  getNovelHumanStyleFeedback(...args: Parameters<typeof novelHumanStyleFeedbackService.getBookFeedback>) {
    return novelHumanStyleFeedbackService.getBookFeedback(...args);
  }

  recordNovelHumanStyleFeedback(...args: Parameters<typeof novelHumanStyleFeedbackService.recordFeedback>) {
    return novelHumanStyleFeedbackService.recordFeedback(...args);
  }

  removeNovelHumanStyleFeedback(...args: Parameters<typeof novelHumanStyleFeedbackService.removeFeedbackPair>) {
    return novelHumanStyleFeedbackService.removeFeedbackPair(...args);
  }

  getNovelState(...args: Parameters<NovelCoreService["getNovelState"]>) {
    return this.core.getNovelState(...args);
  }

  getLatestStateSnapshot(...args: Parameters<NovelCoreService["getLatestStateSnapshot"]>) {
    return this.core.getLatestStateSnapshot(...args);
  }

  getChapterStateSnapshot(...args: Parameters<NovelCoreService["getChapterStateSnapshot"]>) {
    return this.core.getChapterStateSnapshot(...args);
  }

  rebuildNovelState(...args: Parameters<NovelCoreService["rebuildNovelState"]>) {
    return this.core.rebuildNovelState(...args);
  }

  generateBookPlan(...args: Parameters<NovelCoreService["generateBookPlan"]>) {
    return this.core.generateBookPlan(...args);
  }

  generateArcPlan(...args: Parameters<NovelCoreService["generateArcPlan"]>) {
    return this.core.generateArcPlan(...args);
  }

  async generateChapterPlan(...args: Parameters<NovelCoreService["generateChapterPlan"]>) {
    const [novelId, chapterId, options] = args;
    const result = await novelProductionOrchestrator.runStage({
      novelId,
      stage: "chapter_preparation",
      policy: buildManualProductionControlPolicy(),
      trigger: "manual_generate_chapter_plan",
      payload: {
        mode: "generate_chapter_plan",
        chapterId,
        options,
      },
    });
    if (!result.payload) {
      throw new Error("Unified chapter preparation did not return a chapter plan payload.");
    }
    return result.payload as Awaited<ReturnType<NovelCoreService["generateChapterPlan"]>>;
  }

  getChapterPlan(...args: Parameters<NovelCoreService["getChapterPlan"]>) {
    return this.core.getChapterPlan(...args);
  }

  async replanNovel(...args: Parameters<NovelCoreService["replanNovel"]>) {
    const [novelId, input] = args;
    const result = await novelProductionOrchestrator.runStage({
      novelId,
      stage: "quality_repair",
      policy: buildManualProductionControlPolicy(),
      trigger: "manual_replan_novel",
      payload: {
        mode: "replan_novel",
        input,
      },
    });
    if (!result.payload) {
      throw new Error("Unified quality repair stage did not return a replan payload.");
    }
    return result.payload as Awaited<ReturnType<NovelCoreService["replanNovel"]>>;
  }

  auditChapter(...args: Parameters<NovelCoreService["auditChapter"]>) {
    return this.core.auditChapter(...args);
  }

  listChapterAuditReports(...args: Parameters<NovelCoreService["listChapterAuditReports"]>) {
    return this.core.listChapterAuditReports(...args);
  }

  resolveAuditIssues(...args: Parameters<NovelCoreService["resolveAuditIssues"]>) {
    return this.core.resolveAuditIssues(...args);
  }

  getPayoffLedger(...args: Parameters<NovelCoreService["getPayoffLedger"]>) {
    return this.core.getPayoffLedger(...args);
  }

  getWorldSlice(...args: Parameters<NovelWorldSliceService["getWorldSliceView"]>) {
    return this.worldSliceService.getWorldSliceView(...args);
  }

  refreshWorldSlice(...args: Parameters<NovelWorldSliceService["refreshWorldSlice"]>) {
    return this.worldSliceService.refreshWorldSlice(...args);
  }

  updateWorldSliceOverrides(...args: Parameters<NovelWorldSliceService["updateWorldSliceOverrides"]>) {
    return this.worldSliceService.updateWorldSliceOverrides(...args);
  }

  getNovelWorld(...args: Parameters<NovelWorldInstanceService["getNovelWorldView"]>) {
    return this.novelWorldInstanceService.getNovelWorldView(...args);
  }

  getNovelWorldSyncDiff(...args: Parameters<NovelWorldInstanceService["getSyncDiff"]>) {
    return this.novelWorldInstanceService.getSyncDiff(...args);
  }

  importNovelWorldFromLibrary(...args: Parameters<NovelWorldInstanceService["importFromWorldLibrary"]>) {
    return this.novelWorldInstanceService.importFromWorldLibrary(...args);
  }

  createManualNovelWorld(...args: Parameters<NovelWorldManualService["createManualNovelWorld"]>) {
    return this.novelWorldManualService.createManualNovelWorld(...args);
  }

  generateNovelWorldFromTheme(...args: Parameters<NovelWorldInstanceService["generateFromNovelTheme"]>) {
    return this.novelWorldInstanceService.generateFromNovelTheme(...args);
  }

  saveNovelWorldToLibrary(...args: Parameters<NovelWorldLibrarySaveService["saveNovelWorldToLibrary"]>) {
    return this.novelWorldLibrarySaveService.saveNovelWorldToLibrary(...args);
  }

  syncNovelWorldWithLibrary(...args: Parameters<NovelWorldInstanceService["syncWithLibrary"]>) {
    return this.novelWorldInstanceService.syncWithLibrary(...args);
  }

  listCharacterRelations(...args: Parameters<CharacterPreparationService["listCharacterRelations"]>) {
    return this.characterPreparationService.listCharacterRelations(...args);
  }

  listCharacterCastOptions(...args: Parameters<CharacterPreparationService["listCharacterCastOptions"]>) {
    return this.characterPreparationService.listCharacterCastOptions(...args);
  }

  generateCharacterCastOptions(...args: Parameters<CharacterPreparationService["generateCharacterCastOptions"]>) {
    return this.characterPreparationService.generateCharacterCastOptions(...args);
  }

  applyCharacterCastOption(...args: Parameters<CharacterPreparationService["applyCharacterCastOption"]>) {
    return this.characterPreparationService.applyCharacterCastOption(...args);
  }

  runDeferredCharacterEnhancements(...args: Parameters<CharacterPreparationService["runDeferredEnhancements"]>) {
    return this.characterPreparationService.runDeferredEnhancements(...args);
  }

  generateSupplementalCharacters(...args: Parameters<CharacterPreparationService["generateSupplementalCharacters"]>) {
    return this.characterPreparationService.generateSupplementalCharacters(...args);
  }

  applySupplementalCharacter(...args: Parameters<CharacterPreparationService["applySupplementalCharacter"]>) {
    return this.characterPreparationService.applySupplementalCharacter(...args);
  }

  deleteCharacterCastOption(...args: Parameters<CharacterPreparationService["deleteCharacterCastOption"]>) {
    return this.characterPreparationService.deleteCharacterCastOption(...args);
  }

  clearCharacterCastOptions(...args: Parameters<CharacterPreparationService["clearCharacterCastOptions"]>) {
    return this.characterPreparationService.clearCharacterCastOptions(...args);
  }

  generateCharacterVisibleProfile(...args: Parameters<CharacterVisibleProfileService["generateCharacterVisibleProfile"]>) {
    return this.characterVisibleProfileService.generateCharacterVisibleProfile(...args);
  }

  generateBatchCharacterVisibleProfiles(...args: Parameters<CharacterVisibleProfileService["generateBatchVisibleProfiles"]>) {
    return this.characterVisibleProfileService.generateBatchVisibleProfiles(...args);
  }

  async applyCharacterVisibleProfile(...args: Parameters<CharacterVisibleProfileService["applyCharacterVisibleProfile"]>) {
    const [novelId] = args;
    const result = await this.characterVisibleProfileService.applyCharacterVisibleProfile(...args);
    await this.characterDynamicsService.rebuildDynamics(novelId, { sourceType: "rebuild_projection" }).catch(() => null);
    return result;
  }

  async applyBatchCharacterVisibleProfiles(...args: Parameters<CharacterVisibleProfileService["applyBatchVisibleProfiles"]>) {
    const [novelId] = args;
    const result = await this.characterVisibleProfileService.applyBatchVisibleProfiles(...args);
    await this.characterDynamicsService.rebuildDynamics(novelId, { sourceType: "rebuild_projection" }).catch(() => null);
    return result;
  }

  getCharacterDynamicsOverview(...args: Parameters<CharacterDynamicsService["getOverview"]>) {
    return this.characterDynamicsService.getOverview(...args);
  }

  listCharacterCandidates(...args: Parameters<CharacterDynamicsService["listCandidates"]>) {
    return this.characterDynamicsService.listCandidates(...args);
  }

  confirmCharacterCandidate(...args: Parameters<CharacterDynamicsService["confirmCandidate"]>) {
    return this.characterDynamicsService.confirmCandidate(...args);
  }

  mergeCharacterCandidate(...args: Parameters<CharacterDynamicsService["mergeCandidate"]>) {
    return this.characterDynamicsService.mergeCandidate(...args);
  }

  updateCharacterDynamicState(...args: Parameters<CharacterDynamicsService["updateCharacterDynamicState"]>) {
    return this.characterDynamicsService.updateCharacterDynamicState(...args);
  }

  updateCharacterRelationStage(...args: Parameters<CharacterDynamicsService["updateRelationStage"]>) {
    return this.characterDynamicsService.updateRelationStage(...args);
  }

  rebuildCharacterDynamics(...args: Parameters<CharacterDynamicsService["rebuildDynamics"]>) {
    return this.characterDynamicsService.rebuildDynamics(...args);
  }

  getCharacterMindState(...args: Parameters<CharacterMindService["getCurrentMindState"]>) {
    return this.characterMindService.getCurrentMindState(...args);
  }

  refreshCharacterMindState(...args: Parameters<CharacterMindService["refreshMindState"]>) {
    return this.characterMindService.refreshMindState(...args);
  }

  listCharacterInfluenceProposals(...args: Parameters<CharacterInfluenceService["listInfluenceProposals"]>) {
    return this.characterInfluenceService.listInfluenceProposals(...args);
  }

  generateCharacterInfluenceProposals(...args: Parameters<CharacterInfluenceService["generateInfluenceProposals"]>) {
    return this.characterInfluenceService.generateInfluenceProposals(...args);
  }

  acceptCharacterInfluenceProposal(...args: Parameters<CharacterInfluenceService["acceptInfluenceProposal"]>) {
    return this.characterInfluenceService.acceptInfluenceProposal(...args);
  }

  dismissCharacterInfluenceProposal(...args: Parameters<CharacterInfluenceService["dismissInfluenceProposal"]>) {
    return this.characterInfluenceService.dismissInfluenceProposal(...args);
  }

  getActiveCharacterDialogueSession(...args: Parameters<CharacterDialogueService["getActiveSession"]>) {
    return this.characterDialogueService.getActiveSession(...args);
  }

  startCharacterDialogueSession(...args: Parameters<CharacterDialogueService["startSession"]>) {
    return this.characterDialogueService.startSession(...args);
  }

  sendCharacterDialogueTurn(...args: Parameters<CharacterDialogueService["sendTurn"]>) {
    return this.characterDialogueService.sendTurn(...args);
  }

  activateCharacterDialogueInfluence(...args: Parameters<CharacterDialogueService["activateLatestDraftInfluence"]>) {
    return this.characterDialogueService.activateLatestDraftInfluence(...args);
  }

  dismissCharacterDialogueInfluence(...args: Parameters<CharacterDialogueService["dismissLatestDraftInfluence"]>) {
    return this.characterDialogueService.dismissLatestDraftInfluence(...args);
  }
}

export function createNovelApplicationServices(): NovelApplicationServices {
  return new DefaultNovelApplicationServices();
}
