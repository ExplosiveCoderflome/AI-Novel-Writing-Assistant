import {currentOutlinePlanning, readPreservedChapterFields} from "../../../modules/planning/outline/constraints";
import {
  hydrateCanonicalChapterFields,
  recordUnsyncedPlanExecBaselines,
} from "./volumeCanonicalHydration";
import { captureWorkspaceReplanBaseline } from "../../../app/director/recovery/workspaceReplan";
import type {
  StorylineDiff,
  StorylineVersion,
  VolumeImpactResult,
  VolumePlan,
  VolumePlanDiff,
  VolumePlanDocument,
  VolumePlanVersion,
  VolumePlanVersionSummary,
  VolumeSyncPreview,
  WriteGuardSummary,
} from "@ai-novel/shared/types/novel";
import type { WriteGuardItemOutcome } from "@ai-novel/shared/types/writeGuard";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../writeGuard";
import {
  advanceRegenerationBaseline,
  assertExpectedActiveVolumeVersion,
  extractAppliedChapterFieldsByPlanId,
  loadBaselineExecutionChapters,
  mergeSyncGuardOutcomes,
  mergeWriteGuardSummaries,
  prepareGuardedRegenerationCommit,
  type ExecutionChapterGuardSnapshot,
} from "./volumeRegenerationGuard";
import { DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE } from "../../../modules/director";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { novelEventBus } from "../../../events/publisher";
import type { VolumeUpdateReason } from "../../../events/publisher";
import { logMemoryUsage } from "../../../runtime/memoryTelemetry";
import { payoffLedgerSyncService } from "../../payoff/PayoffLedgerSyncService";
import { StoryMacroPlanService } from "../storyMacro/StoryMacroPlanService";
import { StyleBindingService } from "../../styleEngine/StyleBindingService";
import { ChapterExecutionContractService } from "./ChapterExecutionContractService";
import { invalidateChangedPageContracts } from "./pageContract";
import {
  hasPayoffLedgerRelevantPlanChanges,
  hasPayoffLedgerSourceSignals,
  buildVolumeDiff,
  buildVolumeDiffSummary,
  buildVolumeImpactResult,
} from "./volumePlanUtils";
import { generateVolumePlanDocument } from "./volumeGenerationOrchestrator";
import {
  applyChapterTitlePatchesToLatestWorkspace,
  polishVolumeChapterTitles,
  type ChapterTitlePolishPatch,
  type PolishChapterTitleSkipDetail,
} from "./chapterList/polishChapterTitles";
import { recoverMissingVolumeStrategy } from "./recovery/missingStrategy";
import {
  appendMissingRoutePlans,
  findDuplicateChapterOrders,
  formatDuplicateChapterOrders,
  mergeSavedRouteRows,
} from "./routeWindow";
import { VolumeChapterSyncService, type VolumeChapterSyncOptions } from "./VolumeChapterSyncService";
import { readVolumeWorkspace } from "./read-model";
import { getLegacyVolumeSource } from "./legacyVolumeSource";
import {
  type VolumeDraftInput,
  type VolumeGenerateOptions,
  type VolumeImpactInput,
  type VolumeSyncInput,
  mapVersionRow,
  mapVersionSummaryRow,
} from "./volumeModels";
import {
  activateStorylineVersionCompat,
  analyzeStorylineImpactCompat,
  createStorylineDraftCompat,
  freezeStorylineVersionCompat,
  getStorylineDiffCompat,
  listStorylineVersionsCompat,
} from "./volumeStorylineCompat";
import {
  buildVolumeWorkspaceDocument,
  extractVolumeWorkspaceUpdateInput,
  mergeVolumeWorkspaceInput,
  normalizeVolumeWorkspaceDocument,
  serializeVolumeWorkspaceDocument,
} from "./volumeWorkspaceDocument";
import {
  ensureVolumeWorkspaceDocument,
  listActiveVolumeRows,
  getActiveVersionRow,
  getLatestVersionRow,
  persistActiveVolumeWorkspace,
  runVolumeWorkspaceTransaction,
} from "./volumeWorkspacePersistence";
import {
  resolveVolumeGenerationTelemetryItemKey,
  resolveVolumeGenerationTelemetryStage,
  type VolumeMemoryTelemetry,
  withHighMemoryVolumeGenerationGuard,
} from "./volumeGenerationTelemetry";

export class NovelVolumeService {
  private readonly storyMacroPlanService = new StoryMacroPlanService();
  private readonly styleBindingService = new StyleBindingService();

  async mirrorChapterIntoWorkspace(
    novelId: string,
    chapter: {
      id?: string | null;
      order: number;
      title: string;
      expectation?: string | null;
      targetWordCount?: number | null;
      conflictLevel?: number | null;
      revealLevel?: number | null;
      mustAvoid?: string | null;
      taskSheet?: string | null;
      sceneCards?: string | null;
    },
  ): Promise<void> {
    const document = await this.ensureVolumeWorkspace(novelId);
    // ensureVolumeWorkspace already projected the saved Chapter against planning baselines.
    // Copying the entire editor row here would undo planning-only edits on a prose save.
    if (!chapter.id || !document.volumes.some((volume) => volume.chapters.some((plan) => plan.chapterId === chapter.id))) {
      return;
    }
    const updated = mergeVolumeWorkspaceInput(novelId, document, { volumes: document.volumes });
    await this.persistWorkspaceDocument(novelId, updated, {
      expectedActiveVersionId: document.activeVersionId,
      emitEvent: false,
      syncPayoffLedger: false,
    });
  }

  private emitVolumeUpdated(novelId: string, reason: VolumeUpdateReason): void {
    void novelEventBus.emit({
      type: "volume:updated",
      payload: { novelId, reason },
    }).catch(() => {});
  }

  private syncPayoffLedger(novelId: string): void {
    void payoffLedgerSyncService.syncLedger(novelId).catch(() => null);
  }

  private async persistWorkspaceDocument(
    novelId: string,
    document: VolumePlanDocument,
    options: {
      emitEvent?: boolean;
      syncPayoffLedger?: boolean;
      volumeUpdateReason?: VolumeUpdateReason;
      memoryTelemetry?: VolumeMemoryTelemetry;
      recoverReplan?: boolean;
      syncDerivedOutline?: boolean;
      expectedActiveVersionId?: string | null;
      expectedVolumeContentDigest?: string | null;
      regenerationBaseline?: {
        baselineWorkspace: VolumePlanDocument;
        baselineActiveVersionId: string | null;
        baselineChapterTitlesById?: ReadonlyMap<string, string>;
        baselineExecChaptersById?: ReadonlyMap<string, ExecutionChapterGuardSnapshot>;
      };
    } = {},
  ): Promise<VolumePlanDocument> {
    logMemoryUsage({
      event: "before_write",
      component: "persistWorkspaceDocument",
      novelId,
      taskId: options.memoryTelemetry?.taskId,
      stage: options.memoryTelemetry?.stage ?? "volume_workspace",
      itemKey: options.memoryTelemetry?.itemKey,
      scope: options.memoryTelemetry?.scope,
      entrypoint: options.memoryTelemetry?.entrypoint,
      volumeId: options.memoryTelemetry?.volumeId,
      chapterId: options.memoryTelemetry?.chapterId,
      volumeCount: document.volumes.length,
      chapterCount: document.volumes.reduce((sum, volume) => sum + volume.chapters.length, 0),
      beatSheetCount: document.beatSheets.length,
    });
    const persistedDocument = await runVolumeWorkspaceTransaction(async (tx) => {
      let targetDocument = document;
      let regenerationSummary: WriteGuardSummary | undefined;
      if (options.regenerationBaseline) {
        const guarded = await prepareGuardedRegenerationCommit({
          tx,
          novelId,
          baselineWorkspace: options.regenerationBaseline.baselineWorkspace,
          baselineActiveVersionId: options.regenerationBaseline.baselineActiveVersionId,
          baselineChapterTitlesById: options.regenerationBaseline.baselineChapterTitlesById,
          baselineExecChaptersById: options.regenerationBaseline.baselineExecChaptersById,
          generatedWorkspace: document,
        });
        regenerationSummary = guarded.writeGuardSummary;
        if (guarded.versionSwitched || !guarded.hasApplicableChanges) {
          return {
            ...guarded.workspace,
            writeGuardSummary: guarded.writeGuardSummary,
          };
        }
        targetDocument = guarded.workspace;
      }
      if (options.expectedActiveVersionId !== undefined || options.expectedVolumeContentDigest) {
        await assertExpectedActiveVolumeVersion(tx, novelId, options.expectedActiveVersionId, options.expectedVolumeContentDigest);
      }
      const activeBeforeWrite = await getActiveVersionRow(novelId, tx);
      const previousVersionDoc = activeBeforeWrite
        ? this.parseVersionDocument(novelId, activeBeforeWrite.contentJson)
        : null;
      if (options.recoverReplan) await captureWorkspaceReplanBaseline(tx, novelId, targetDocument);
      const { versionId } = await this.ensureActiveVersionRecord(tx, novelId, targetDocument);
      const nextDocument = {
        ...targetDocument,
        activeVersionId: versionId,
        source: "volume" as const,
        ...(regenerationSummary ? { writeGuardSummary: regenerationSummary } : {}),
      };
      await persistActiveVolumeWorkspace(tx, novelId, nextDocument, versionId, {
        syncDerivedOutline: options.syncDerivedOutline,
        previousDerivedOutline: previousVersionDoc?.derivedOutline ?? "",
        previousDerivedStructuredOutline: previousVersionDoc?.derivedStructuredOutline ?? "",
      });
      await recordUnsyncedPlanExecBaselines(tx, novelId, previousVersionDoc, nextDocument);
      return nextDocument;
    });
    logMemoryUsage({
      event: "after_write",
      component: "persistWorkspaceDocument",
      novelId,
      taskId: options.memoryTelemetry?.taskId,
      stage: options.memoryTelemetry?.stage ?? "volume_workspace",
      itemKey: options.memoryTelemetry?.itemKey,
      scope: options.memoryTelemetry?.scope,
      entrypoint: options.memoryTelemetry?.entrypoint,
      volumeId: options.memoryTelemetry?.volumeId,
      chapterId: options.memoryTelemetry?.chapterId,
      volumeCount: persistedDocument.volumes.length,
      chapterCount: persistedDocument.volumes.reduce((sum, volume) => sum + volume.chapters.length, 0),
      beatSheetCount: persistedDocument.beatSheets.length,
    });

    if (options.emitEvent !== false) {
      this.emitVolumeUpdated(novelId, options.volumeUpdateReason ?? "workspace_updated");
    }
    if (options.syncPayoffLedger !== false) {
      this.syncPayoffLedger(novelId);
    }
    return persistedDocument;
  }

  private parseVersionDocument(novelId: string, contentJson: string): VolumePlanDocument {
    return normalizeVolumeWorkspaceDocument(novelId, contentJson, {
      source: "volume",
      activeVersionId: null,
    });
  }

  private parseVersionContent(novelId: string, contentJson: string): VolumePlan[] {
    return this.parseVersionDocument(novelId, contentJson).volumes;
  }

  hydrateCanonicalChapterFields(
    novelId: string,
    document: VolumePlanDocument,
  ): Promise<{ document: VolumePlanDocument; changed: boolean }> {
    return hydrateCanonicalChapterFields(novelId, document);
  }

  private async ensureVolumeWorkspace(novelId: string): Promise<VolumePlanDocument> {
    const document = await ensureVolumeWorkspaceDocument({
      novelId,
      getLegacySource: () => getLegacyVolumeSource(novelId),
    });
    if (currentOutlinePlanning()?.novelId === novelId) return document;
    return (await hydrateCanonicalChapterFields(novelId, document)).document;
  }

  private findVolumeChapterMatch(
    workspace: VolumePlanDocument,
    chapter: {
      order: number;
      title: string;
    },
  ): { volumeId: string; volumeChapterId: string } {
    for (const volume of workspace.volumes) {
      const matchedChapter = volume.chapters.find((item) => item.chapterOrder === chapter.order)
        ?? volume.chapters.find((item) => item.title.trim() === chapter.title.trim());
      if (matchedChapter) {
        return {
          volumeId: volume.id,
          volumeChapterId: matchedChapter.id,
        };
      }
    }
    throw new Error("当前章节未映射到卷规划章节，无法生成执行合同。");
  }

  private async ensureActiveVersionRecord(
    tx: Prisma.TransactionClient,
    novelId: string,
    document: VolumePlanDocument,
    diffSummary?: string,
  ): Promise<{ versionId: string; version: number }> {
    const activeVersion = await getActiveVersionRow(novelId, tx);
    if (activeVersion) {
      await invalidateChangedPageContracts(tx, novelId,
        this.parseVersionDocument(novelId, activeVersion.contentJson), document);
      const persistedDocument = {
        ...document,
        activeVersionId: activeVersion.id,
        source: "volume" as const,
      };
      const updated = await tx.volumePlanVersion.update({
        where: { id: activeVersion.id },
        data: {
          contentJson: serializeVolumeWorkspaceDocument(persistedDocument),
          diffSummary: diffSummary ?? activeVersion.diffSummary,
        },
      });
      return {
        versionId: updated.id,
        version: updated.version,
      };
    }

    const latestVersion = await getLatestVersionRow(novelId, tx);
    const created = await tx.volumePlanVersion.create({
      data: {
        novelId,
        version: (latestVersion?.version ?? 0) + 1,
        status: "active",
        contentJson: "{}",
        diffSummary: diffSummary ?? "同步当前卷工作区。",
      },
    });
    const persistedDocument = {
      ...document,
      activeVersionId: created.id,
      source: "volume" as const,
    };
    await tx.volumePlanVersion.update({
      where: { id: created.id },
      data: {
        contentJson: serializeVolumeWorkspaceDocument(persistedDocument),
      },
    });
    return {
      versionId: created.id,
      version: created.version,
    };
  }

  async getVolumes(novelId: string, options: { hydrateCanonical?: boolean } = {}): Promise<VolumePlanDocument> {
    const document = await readVolumeWorkspace(novelId);
    if (options.hydrateCanonical === false || currentOutlinePlanning()?.novelId === novelId) return document;
    return (await hydrateCanonicalChapterFields(novelId, document)).document;
  }

  async updateVolumes(novelId: string, input: unknown): Promise<VolumePlanDocument> {
    const {
      workspaceInput,
      syncToChapterExecution,
      syncDerivedOutline,
      expectedActiveVersionId,
      expectedVolumeContentDigest,
    } = extractVolumeWorkspaceUpdateInput(input);
    return this.updateVolumesWithOptions(novelId, workspaceInput, {
      syncToChapterExecution,
      syncDerivedOutline,
      expectedActiveVersionId,
      expectedVolumeContentDigest,
      recoverReplan: true,
    });
  }

  async recoverVolumeStrategy(novelId: string, options: VolumeGenerateOptions = {}): Promise<VolumePlanDocument | null> {
    return recoverMissingVolumeStrategy(novelId, this, options);
  }

  /** Persist only route additions against current saved facts; never synchronize over existing prose or contracts. */
  async appendMissingRoutes(novelId: string, generated: VolumePlanDocument): Promise<VolumePlanDocument> {
    return runVolumeWorkspaceTransaction(async tx => {
      const version = await getActiveVersionRow(novelId, tx);
      if (version) {
        const claimed = await tx.volumePlanVersion.updateMany({where: {id: version.id, updatedAt: version.updatedAt, contentJson: version.contentJson},
          data: {updatedAt: new Date()}});
        if (claimed.count !== 1) throw new Error("分卷规划在补齐路线期间有新修改，请从保存进度重试。");
      }
      const volumes = await listActiveVolumeRows(novelId, tx);
      const current = version ? normalizeVolumeWorkspaceDocument(novelId, version.contentJson, {activeVersionId: version.id})
        : buildVolumeWorkspaceDocument({novelId, volumes});
      const next = appendMissingRoutePlans(mergeSavedRouteRows(current, volumes), generated);
      const savedChapters = await tx.chapter.findMany({where: {novelId}, orderBy: {order: "asc"}});
      const duplicateOrders = findDuplicateChapterOrders(savedChapters.map(chapter => chapter.order));
      if (duplicateOrders.length > 0) {
        throw new AppError(
          `小说存在重复章序（${formatDuplicateChapterOrders(duplicateOrders)}），请先核对已保存正文并在本书「节奏 / 拆章」规划页清理重复章序后再继续。`,
          422,
          { uiMessage: { key: "serviceErrors:duplicateChapterNumbersCheckTheSavedTextAndResolveDuplicate", params: { value: String(formatDuplicateChapterOrders(duplicateOrders)) } }, code: DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE, duplicateOrders },
        );
      }
      const byOrder = new Map(savedChapters.map(chapter => [chapter.order, chapter]));
      for (const volume of next.volumes) for (const plan of volume.chapters) {
        let chapter = byOrder.get(plan.chapterOrder);
        if (plan.chapterId && (!chapter || plan.chapterId !== chapter.id)) throw new Error("已保存章节与规划链接不一致，不能自动覆盖。");
        if (!chapter) {
          chapter = await tx.chapter.create({data: {novelId, order: plan.chapterOrder, title: plan.title, content: "",
            expectation: plan.summary, targetWordCount: plan.targetWordCount}});
          byOrder.set(chapter.order, chapter);
        }
        plan.chapterId = chapter.id;
      }
      const {versionId} = await this.ensureActiveVersionRecord(tx, novelId, next);
      const saved = {...next, activeVersionId: versionId, source: "volume" as const};
      await persistActiveVolumeWorkspace(tx, novelId, saved, versionId, {
        previousDerivedOutline: current.derivedOutline,
        previousDerivedStructuredOutline: current.derivedStructuredOutline,
      });
      return saved;
    });
  }

  async updateVolumesWithOptions(
    novelId: string,
    input: unknown,
    options: {
      volumeUpdateReason?: VolumeUpdateReason;
      syncPayoffLedger?: boolean;
      syncToChapterExecution?: boolean;
      syncDerivedOutline?: boolean;
      emitEvent?: boolean;
      memoryTelemetry?: VolumeMemoryTelemetry;
      recoverReplan?: boolean;
      expectedActiveVersionId?: string | null;
      expectedVolumeContentDigest?: string | null;
    } = {},
  ): Promise<VolumePlanDocument> {
    const currentDocument = options.memoryTelemetry?.entrypoint === "director_next"
      || options.expectedVolumeContentDigest !== undefined
      ? await this.getVolumes(novelId, { hydrateCanonical: false }) : await this.ensureVolumeWorkspace(novelId);
    const mergedDocument = mergeVolumeWorkspaceInput(novelId, currentDocument, input);
    const persistedDocument = await this.persistWorkspaceDocument(novelId, mergedDocument, {
      volumeUpdateReason: options.volumeUpdateReason,
      emitEvent: options.emitEvent,
      syncPayoffLedger: options.syncPayoffLedger
        ?? hasPayoffLedgerRelevantPlanChanges(currentDocument.volumes, mergedDocument.volumes),
      syncDerivedOutline: options.syncDerivedOutline,
      memoryTelemetry: options.memoryTelemetry,
      recoverReplan: options.recoverReplan,
      expectedActiveVersionId: options.expectedActiveVersionId,
      expectedVolumeContentDigest: options.expectedVolumeContentDigest,
    });
    if (options.syncToChapterExecution) {
      try {
        const syncPreview = await this.syncVolumeChaptersWithOptions(novelId, {
          volumes: persistedDocument.volumes,
          preserveContent: true,
          applyDeletes: false,
        }, {
          emitEvent: false,
          syncPayoffLedger: false,
        });
        const syncedWorkspace = await this.ensureVolumeWorkspace(novelId);
        return syncPreview.warnings?.length ? {...syncedWorkspace, warnings: syncPreview.warnings} : syncedWorkspace;
      } catch (error) {
        const message = error instanceof Error ? error.message : "未知错误";
        throw new Error(`当前卷工作区已保存，但章节执行连接失败：${message}`);
      }
    }
    return persistedDocument;
  }

  async listVolumeVersions(novelId: string): Promise<VolumePlanVersionSummary[]> {
    const rows = await prisma.volumePlanVersion.findMany({
      where: { novelId },
      select: {
        id: true,
        novelId: true,
        version: true,
        status: true,
        diffSummary: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ version: "desc" }],
    });
    return rows.map(mapVersionSummaryRow);
  }

  private async listVolumeVersionsWithContent(novelId: string): Promise<VolumePlanVersion[]> {
    const rows = await prisma.volumePlanVersion.findMany({
      where: { novelId },
      orderBy: [{ version: "desc" }],
    });
    return rows.map(mapVersionRow);
  }

  async getVolumeVersion(novelId: string, versionId: string): Promise<VolumePlanVersion> {
    const row = await prisma.volumePlanVersion.findFirst({
      where: { id: versionId, novelId },
    });
    if (!row) {
      throw new Error("卷级版本不存在。");
    }
    return mapVersionRow(row);
  }

  async createVolumeDraft(novelId: string, input: VolumeDraftInput): Promise<VolumePlanVersion> {
    const workspace = await this.ensureVolumeWorkspace(novelId);
    const latestVersion = await getLatestVersionRow(novelId);
    const baseVersion = typeof input.baseVersion === "number"
      ? await prisma.volumePlanVersion.findFirst({
        where: { novelId, version: input.baseVersion },
      })
      : null;
    const nextDocument = mergeVolumeWorkspaceInput(novelId, workspace, input);
    const previousDocument = baseVersion
      ? this.parseVersionDocument(novelId, baseVersion.contentJson)
      : workspace;
    const diffSummary = input.diffSummary?.trim() || buildVolumeDiffSummary(
      buildVolumeDiff(previousDocument.volumes, nextDocument.volumes, {
        id: "draft",
        novelId,
        version: (latestVersion?.version ?? 0) + 1,
        status: "draft",
      }).changedVolumes,
    );
    const created = await prisma.volumePlanVersion.create({
      data: {
        novelId,
        version: (latestVersion?.version ?? 0) + 1,
        status: "draft",
        contentJson: serializeVolumeWorkspaceDocument({
          ...nextDocument,
          activeVersionId: workspace.activeVersionId,
        }),
        diffSummary,
      },
    });
    return mapVersionRow(created);
  }

  async activateVolumeVersion(novelId: string, versionId: string): Promise<VolumePlanVersion> {
    const currentDocument = await this.ensureVolumeWorkspace(novelId);
    const target = await prisma.volumePlanVersion.findFirst({
      where: { id: versionId, novelId },
    });
    if (!target) {
      throw new Error("卷级版本不存在。");
    }
    const document = this.parseVersionDocument(novelId, target.contentJson);
    if (document.volumes.length === 0) {
      throw new Error("卷级版本内容为空。");
    }
    await runVolumeWorkspaceTransaction(async (tx) => {
      await tx.volumePlanVersion.updateMany({
        where: { novelId, status: "active" },
        data: { status: "frozen" },
      });
      const activatedDocument = {
        ...document,
        activeVersionId: target.id,
        source: "volume" as const,
      };
      await invalidateChangedPageContracts(tx, novelId, currentDocument, activatedDocument);
      await tx.volumePlanVersion.update({
        where: { id: target.id },
        data: {
          status: "active",
          contentJson: serializeVolumeWorkspaceDocument(activatedDocument),
        },
      });
      await persistActiveVolumeWorkspace(tx, novelId, activatedDocument, target.id, {
        previousDerivedOutline: currentDocument.derivedOutline,
        previousDerivedStructuredOutline: currentDocument.derivedStructuredOutline,
      });
      await recordUnsyncedPlanExecBaselines(tx, novelId, null, activatedDocument);
    });
    const refreshed = await prisma.volumePlanVersion.findUnique({ where: { id: target.id } });
    if (!refreshed) {
      throw new Error("卷级版本激活失败。");
    }
    const shouldSyncPayoffLedger = hasPayoffLedgerRelevantPlanChanges(currentDocument.volumes, document.volumes);
    this.emitVolumeUpdated(novelId, "version_activated");
    if (shouldSyncPayoffLedger) {
      this.syncPayoffLedger(novelId);
    }
    return mapVersionRow(refreshed);
  }

  async freezeVolumeVersion(novelId: string, versionId: string): Promise<VolumePlanVersion> {
    const target = await prisma.volumePlanVersion.findFirst({
      where: { id: versionId, novelId },
      select: { id: true },
    });
    if (!target) {
      throw new Error("卷级版本不存在。");
    }
    const row = await prisma.volumePlanVersion.update({
      where: { id: target.id },
      data: { status: "frozen" },
    });
    return mapVersionRow(row);
  }

  async getVolumeDiff(novelId: string, versionId: string, compareVersion?: number): Promise<VolumePlanDiff> {
    const target = await prisma.volumePlanVersion.findFirst({
      where: { id: versionId, novelId },
    });
    if (!target) {
      throw new Error("卷级版本不存在。");
    }
    let baseline: VolumePlan[] = [];
    if (typeof compareVersion === "number") {
      const compareRow = await prisma.volumePlanVersion.findFirst({
        where: { novelId, version: compareVersion },
      });
      baseline = compareRow ? this.parseVersionContent(novelId, compareRow.contentJson) : [];
    } else {
      const previousRow = await prisma.volumePlanVersion.findFirst({
        where: { novelId, version: { lt: target.version } },
        orderBy: { version: "desc" },
      });
      baseline = previousRow ? this.parseVersionContent(novelId, previousRow.contentJson) : [];
    }
    const candidate = this.parseVersionContent(novelId, target.contentJson);
    return buildVolumeDiff(baseline, candidate, {
      id: target.id,
      novelId,
      version: target.version,
      status: target.status,
      diffSummary: target.diffSummary,
    });
  }

  async analyzeVolumeImpact(novelId: string, input: VolumeImpactInput): Promise<VolumeImpactResult> {
    const workspace = await this.ensureVolumeWorkspace(novelId);
    let candidateVolumes = input.volumes
      ? mergeVolumeWorkspaceInput(novelId, workspace, { volumes: input.volumes }).volumes
      : workspace.volumes;
    let sourceVersion: number | null = null;

    if (!input.volumes && input.versionId) {
      const version = await prisma.volumePlanVersion.findFirst({
        where: { id: input.versionId, novelId },
      });
      if (!version) {
        throw new Error("卷级版本不存在。");
      }
      candidateVolumes = this.parseVersionContent(novelId, version.contentJson);
      sourceVersion = version.version;
    }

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
      },
    });

    return buildVolumeImpactResult(novelId, workspace.volumes, candidateVolumes, sourceVersion, {
      beatSheets: workspace.beatSheets,
      existingChapters,
    });
  }

  async syncVolumeChapters(novelId: string, input: VolumeSyncInput): Promise<VolumeSyncPreview> {
    return this.syncVolumeChaptersWithOptions(novelId, input);
  }

  async syncVolumeChaptersWithOptions(
    novelId: string,
    input: VolumeSyncInput,
    options: VolumeChapterSyncOptions & {hydrateCanonical?: boolean} = {},
  ): Promise<VolumeSyncPreview> {
    return new VolumeChapterSyncService({
      ensureVolumeWorkspace: (targetNovelId) => options.hydrateCanonical === false
        ? this.getVolumes(targetNovelId,{hydrateCanonical:false}) : this.ensureVolumeWorkspace(targetNovelId),
      ensureActiveVersionRecord: (tx, targetNovelId, document, diffSummary) => (
        this.ensureActiveVersionRecord(tx, targetNovelId, document, diffSummary)
      ),
      emitVolumeUpdated: (targetNovelId, reason) => this.emitVolumeUpdated(targetNovelId, reason),
      syncPayoffLedger: (targetNovelId) => this.syncPayoffLedger(targetNovelId),
    }).syncVolumeChaptersWithOptions(novelId, input, options);
  }

  async ensureChapterExecutionContract(
    novelId: string,
    chapterId: string,
    options: Pick<
      VolumeGenerateOptions,
      "provider" | "model" | "temperature" | "guidance" | "chapterTaskSheetQualityMode" | "entrypoint" | "taskId" | "signal"
    > & {
      taskStyleProfileId?: string;
    } = {},
  ) {
    return this.createChapterExecutionContractService().ensureChapterExecutionContract(novelId, chapterId, options);
  }

  /** Exposes the same native contract dependencies to caller-owned preparation/commit ports. */
  createChapterExecutionContractService(): ChapterExecutionContractService {
    return new ChapterExecutionContractService({
      storyMacroPlanService: this.storyMacroPlanService,
      styleBindingService: this.styleBindingService,
      ensureVolumeWorkspace: (targetNovelId) => this.ensureVolumeWorkspace(targetNovelId),
      findVolumeChapterMatch: (workspace, chapter) => this.findVolumeChapterMatch(workspace, chapter),
      ensureActiveVersionRecord: (tx, targetNovelId, document, diffSummary) => (
        this.ensureActiveVersionRecord(tx, targetNovelId, document, diffSummary)
      ),
      emitVolumeUpdated: (targetNovelId, reason) => this.emitVolumeUpdated(targetNovelId, reason),
    });
  }

  async migrateLegacyVolumes(novelId: string): Promise<VolumePlanDocument> {
    const workspace = await this.ensureVolumeWorkspace(novelId);
    this.emitVolumeUpdated(novelId, "legacy_migration");
    if (workspace.source === "legacy" && hasPayoffLedgerSourceSignals(workspace.volumes)) {
      this.syncPayoffLedger(novelId);
    }
    return workspace.source === "legacy" && workspace.volumes.length > 0
      ? { ...workspace, source: "volume" }
      : workspace;
  }

  async generateVolumes(novelId: string, options: VolumeGenerateOptions = {}): Promise<VolumePlanDocument> {
    return withHighMemoryVolumeGenerationGuard(novelId, options, async () => {
      const persistedWorkspace = options.entrypoint === "director_next" || options.persistIntermediateDocuments === false
        ? await this.getVolumes(novelId,{hydrateCanonical:false}) : await this.ensureVolumeWorkspace(novelId);
      const workspace = options.draftWorkspace
        ? mergeVolumeWorkspaceInput(novelId, persistedWorkspace, options.draftWorkspace)
        : options.draftVolumes
          ? mergeVolumeWorkspaceInput(novelId, persistedWorkspace, { volumes: options.draftVolumes })
          : persistedWorkspace;
      let effectiveBaselineWorkspace = structuredClone(workspace);
      const baselineActiveVersionId = persistedWorkspace.activeVersionId ?? null;
      const baselineExecChaptersById = await loadBaselineExecutionChapters(novelId);
      const baselinePlanTitlesByPlanId = new Map<string, string>(
        workspace.volumes.flatMap((volume) => volume.chapters.map((chapter) => [chapter.id, chapter.title] as const)),
      );
      let lastPersistedDocument: VolumePlanDocument | undefined;
      let accumulatedWriteGuardSummary: WriteGuardSummary | undefined;
      logMemoryUsage({
        event: "before_generate",
        component: "generateVolumes",
        novelId,
        taskId: options.taskId,
        stage: resolveVolumeGenerationTelemetryStage(options),
        itemKey: resolveVolumeGenerationTelemetryItemKey(options),
        scope: options.scope ?? "strategy",
        entrypoint: options.entrypoint,
        volumeId: options.targetVolumeId,
        chapterId: options.targetChapterId,
        volumeCount: workspace.volumes.length,
        chapterCount: workspace.volumes.reduce((sum, volume) => sum + volume.chapters.length, 0),
        beatSheetCount: workspace.beatSheets.length,
      });
      const generatedDocument = await generateVolumePlanDocument({
        novelId,
        workspace,
        options: {
          ...options,
          onIntermediateDocument: (
            options.onIntermediateDocument
            || options.scope === "chapter_list"
            || options.scope === "volume"
          )
            ? async (event) => {
              const shouldPersistIntermediate = options.persistIntermediateDocuments !== false
                && (event.isFinal !== false || options.persistIntermediateDocuments === true);
              const persistedDocument = shouldPersistIntermediate
                ? await this.persistWorkspaceDocument(novelId, event.document, {
                  emitEvent: false,
                  syncPayoffLedger: false,
                  ...(options.scope === "chapter_list" || options.scope === "chapter_detail"
                    ? { syncDerivedOutline: false }
                    : {}),
                  regenerationBaseline: {
                    baselineWorkspace: effectiveBaselineWorkspace,
                    baselineActiveVersionId,
                    baselineExecChaptersById,
                  },
                  memoryTelemetry: {
                    taskId: options.taskId,
                    stage: resolveVolumeGenerationTelemetryStage(options),
                    itemKey: event.scope === "chapter_detail" ? "chapter_detail_bundle" : event.scope,
                    scope: event.scope,
                    entrypoint: options.entrypoint,
                    volumeId: event.targetVolumeId ?? options.targetVolumeId,
                    chapterId: options.targetChapterId,
                  },
                })
                : event.document;
              if (shouldPersistIntermediate) {
                lastPersistedDocument = persistedDocument;
                if (persistedDocument.writeGuardSummary) {
                  effectiveBaselineWorkspace = advanceRegenerationBaseline(
                    effectiveBaselineWorkspace,
                    persistedDocument,
                    persistedDocument.writeGuardSummary,
                  );
                  accumulatedWriteGuardSummary = mergeWriteGuardSummaries(
                    accumulatedWriteGuardSummary,
                    persistedDocument.writeGuardSummary,
                  );
                }
              }
              await options.onIntermediateDocument?.({
                ...event,
                document: persistedDocument,
              });
            }
            : undefined,
        },
        storyMacroPlanService: this.storyMacroPlanService,
      });
      let finalDocument: VolumePlanDocument = lastPersistedDocument ?? generatedDocument;
      if (options.persistBeforeReturn && !lastPersistedDocument) {
        const persisted = await this.persistWorkspaceDocument(novelId, generatedDocument, {
          ...(options.scope === "chapter_list" || options.scope === "chapter_detail"
            ? { syncDerivedOutline: false }
            : {}),
          regenerationBaseline: {
            baselineWorkspace: effectiveBaselineWorkspace,
            baselineActiveVersionId,
            baselineExecChaptersById,
          },
          memoryTelemetry: {
            taskId: options.taskId,
            stage: resolveVolumeGenerationTelemetryStage(options),
            itemKey: resolveVolumeGenerationTelemetryItemKey(options),
            scope: options.scope ?? "strategy",
            entrypoint: options.entrypoint,
            volumeId: options.targetVolumeId,
            chapterId: options.targetChapterId,
          },
        });
        finalDocument = persisted;
        if (persisted.writeGuardSummary) {
          accumulatedWriteGuardSummary = mergeWriteGuardSummaries(
            accumulatedWriteGuardSummary,
            persisted.writeGuardSummary,
          );
        }
      }
      const versionSwitched = Boolean(
        accumulatedWriteGuardSummary?.items.some((item) => item.reason === "version_switched"),
      );
      const scopedChapterFieldsByPlanId = extractAppliedChapterFieldsByPlanId(accumulatedWriteGuardSummary);
      // W6: Skip post-generation chapter sync completely when zero chapter fields were applied,
      // and disable derived outline writes during chapter-only sync so custom/restored outlines stay intact.
      if (options.syncToChapterExecution && !versionSwitched && scopedChapterFieldsByPlanId.size > 0) {
        const latestBeforeSync = await this.getVolumes(novelId, { hydrateCanonical: false });
        if ((latestBeforeSync.activeVersionId ?? null) === (baselineActiveVersionId ?? null)) {
          const syncGuardOutcomes: WriteGuardItemOutcome[] = [];
          const syncPreview = await this.syncVolumeChaptersWithOptions(novelId, {
            volumes: latestBeforeSync.volumes,
            preserveContent: true,
            applyDeletes: false,
          }, {
            emitEvent: false,
            syncPayoffLedger: false,
            hydrateCanonical: false,
            syncDerivedOutline: false,
            expectedActiveVersionId: baselineActiveVersionId,
            preserveConcurrentVolumeEdits: true,
            scopedChapterFieldsByPlanId,
            baselinePlanTitlesByPlanId,
            baselineExecChaptersById,
            syncGuardOutcomes,
          });
          accumulatedWriteGuardSummary = mergeSyncGuardOutcomes(accumulatedWriteGuardSummary, syncGuardOutcomes);
          const synced = await this.getVolumes(novelId, { hydrateCanonical: false });
          finalDocument = syncPreview.warnings?.length ? { ...synced, warnings: syncPreview.warnings } : synced;
        }
      }
      logMemoryUsage({
        event: "before_return",
        component: "generateVolumes",
        novelId,
        taskId: options.taskId,
        stage: resolveVolumeGenerationTelemetryStage(options),
        itemKey: resolveVolumeGenerationTelemetryItemKey(options),
        scope: options.scope ?? "strategy",
        entrypoint: options.entrypoint,
        volumeId: options.targetVolumeId,
        chapterId: options.targetChapterId,
        volumeCount: finalDocument.volumes.length,
        chapterCount: finalDocument.volumes.reduce((sum, volume) => sum + volume.chapters.length, 0),
        beatSheetCount: finalDocument.beatSheets.length,
      });
      const resultDocument = accumulatedWriteGuardSummary
        ? { ...finalDocument, writeGuardSummary: accumulatedWriteGuardSummary }
        : finalDocument;
      if (options.persistBeforeReturn || lastPersistedDocument) {
        Object.defineProperty(resultDocument, Symbol.for("ai-novel.volumeGenerateAlreadyPersisted"), {
          value: true,
          enumerable: false,
        });
      }
      return resultDocument;
    });
  }

  async polishChapterTitles(
    novelId: string,
    volumeId: string,
    options: Pick<VolumeGenerateOptions, "provider" | "model" | "temperature" | "guidance" | "writingLanguage"> & {
      chapterOrders?: number[];
    } = {},
  ): Promise<{
    workspace: VolumePlanDocument;
    evaluatedCount: number;
    polishedCount: number;
    updatedOrders: number[];
    skippedOrders: PolishChapterTitleSkipDetail[];
    writeGuardSummary: WriteGuardSummary;
  }> {
    const emptyGuardSummary = summarizeWriteGuardOutcomes("title_polish", []);
    const [workspace, novel, draftedChapters, preservedFields] = await Promise.all([
      this.getVolumes(novelId, { hydrateCanonical: false }),
      prisma.novel.findUnique({
        where: { id: novelId },
        select: {
          title: true,
          styleTone: true,
          writingLanguage: true,
          genre: { select: { name: true } },
        },
      }),
      prisma.chapter.findMany({
        where: {
          novelId,
          AND: [{ content: { not: null } }, { content: { not: "" } }],
        },
        select: { id: true },
      }),
      readPreservedChapterFields(prisma, novelId),
    ]);
    if (!novel) {
      throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
    }
    const targetVolume = workspace.volumes.find(item => item.id === volumeId);
    if (!targetVolume) {
      throw new AppError("目标分卷不存在。", 404, { uiMessage: { key: "serviceErrors:targetVolumeNotFound" } });
    }
    const writingLanguage = options.writingLanguage
      ?? (novel.writingLanguage as VolumeGenerateOptions["writingLanguage"]);
    const draftedChapterIds = new Set(draftedChapters.map(item => item.id));
    const preservedChapterPlanIds = new Set<string>();
    for (const [planId, fields] of preservedFields.entries()) {
      if (fields.has("title")) {
        preservedChapterPlanIds.add(planId);
      }
    }
    const baselineActiveVersionId = workspace.activeVersionId ?? null;
    const baselineByOrder = new Map(
      targetVolume.chapters.map((chapter) => [
        chapter.chapterOrder,
        {
          planId: chapter.id,
          originalTitle: chapter.title,
          originalSummary: chapter.summary ?? "",
        },
      ]),
    );

    const result = await polishVolumeChapterTitles(workspace, targetVolume, {
      provider: options.provider,
      model: options.model,
      temperature: options.temperature,
      guidance: options.guidance,
      writingLanguage,
      targetChapterOrders: options.chapterOrders,
      draftedChapterIds,
      preservedChapterPlanIds,
      entrypoint: "manual_chapter_title_polish",
      nonBlocking: false,
      novelMeta: {
        title: novel.title,
        genreName: novel.genre?.name ?? null,
        styleTone: novel.styleTone ?? null,
      },
    });
    if (result.polishedCount === 0) {
      return {
        workspace,
        evaluatedCount: result.evaluatedCount,
        polishedCount: 0,
        updatedOrders: [],
        skippedOrders: [],
        writeGuardSummary: emptyGuardSummary,
      };
    }

    const polishedVolume = result.document.volumes.find((item) => item.id === volumeId);
    const updatedOrderSet = new Set(result.updatedOrders);
    const proposedPatches: ChapterTitlePolishPatch[] = [];
    for (const chapter of polishedVolume?.chapters ?? []) {
      if (!updatedOrderSet.has(chapter.chapterOrder)) {
        continue;
      }
      const baseline = baselineByOrder.get(chapter.chapterOrder);
      if (!baseline || baseline.originalTitle === chapter.title) {
        continue;
      }
      proposedPatches.push({
        planId: baseline.planId,
        chapterOrder: chapter.chapterOrder,
        originalTitle: baseline.originalTitle,
        originalSummary: baseline.originalSummary,
        nextTitle: chapter.title,
      });
    }

    if (proposedPatches.length === 0) {
      return {
        workspace,
        evaluatedCount: result.evaluatedCount,
        polishedCount: 0,
        updatedOrders: [],
        skippedOrders: [],
        writeGuardSummary: emptyGuardSummary,
      };
    }

    const committed = await runVolumeWorkspaceTransaction(async (tx) => {
      const [activeVersion, activeVolumes, latestDraftedRows, latestPreservedFields] = await Promise.all([
        getActiveVersionRow(novelId, tx),
        listActiveVolumeRows(novelId, tx),
        tx.chapter.findMany({
          where: {
            novelId,
            AND: [{ content: { not: null } }, { content: { not: "" } }],
          },
          select: { id: true, order: true },
        }),
        readPreservedChapterFields(tx, novelId),
      ]);

      const latestBase = activeVersion
        ? normalizeVolumeWorkspaceDocument(novelId, activeVersion.contentJson, { activeVersionId: activeVersion.id })
        : buildVolumeWorkspaceDocument({ novelId, volumes: activeVolumes });
      const latestWorkspace = activeVolumes.length > 0
        ? mergeSavedRouteRows(latestBase, activeVolumes)
        : latestBase;

      if ((activeVersion?.id ?? null) !== baselineActiveVersionId) {
        const versionSwitchedOutcomes = proposedPatches.map((patch) => evaluateWriteGuard({
          targetType: "chapter_plan",
          targetId: patch.planId,
          field: "title",
          label: `第 ${patch.chapterOrder} 章标题`,
          sourceVersion: baselineActiveVersionId,
          currentVersion: activeVersion?.id ?? null,
          expectedValue: patch.originalTitle,
          nextValue: patch.nextTitle,
          canRegenerate: true,
        }));
        return {
          workspace: latestWorkspace,
          appliedPatches: [],
          skippedOrders: proposedPatches
            .map((patch) => ({
              chapterOrder: patch.chapterOrder,
              planId: patch.planId,
              reason: "version_switched" as const,
            }))
            .sort((a, b) => a.chapterOrder - b.chapterOrder),
          writeGuardSummary: summarizeWriteGuardOutcomes("title_polish", versionSwitchedOutcomes),
        };
      }

      const latestVolume = latestWorkspace.volumes.find((item) => item.id === volumeId);
      const candidatePlanIds = new Set(proposedPatches.map((patch) => patch.planId));
      const candidateChapterIds = Array.from(new Set(
        (latestVolume?.chapters ?? [])
          .filter((chapter) => candidatePlanIds.has(chapter.id) && chapter.chapterId)
          .map((chapter) => chapter.chapterId!),
      ));
      const candidateOrders = Array.from(new Set([
        ...proposedPatches.map((patch) => patch.chapterOrder),
        ...(latestVolume?.chapters ?? [])
          .filter((chapter) => candidatePlanIds.has(chapter.id))
          .map((chapter) => chapter.chapterOrder),
      ]));
      const latestLinkedChapters = (candidateChapterIds.length > 0 || candidateOrders.length > 0)
        ? await tx.chapter.findMany({
          where: {
            novelId,
            OR: [
              ...(candidateChapterIds.length > 0 ? [{ id: { in: candidateChapterIds } }] : []),
              ...(candidateOrders.length > 0 ? [{ order: { in: candidateOrders } }] : []),
            ],
          },
          select: { id: true, order: true, title: true, content: true },
        })
        : [];

      const latestPreservedPlanIds = new Set<string>();
      for (const [planId, fields] of latestPreservedFields.entries()) {
        if (fields.has("title")) {
          latestPreservedPlanIds.add(planId);
        }
      }

      const patched = applyChapterTitlePatchesToLatestWorkspace({
        latestWorkspace,
        volumeId,
        patches: proposedPatches,
        latestDraftedChapterIds: new Set(latestDraftedRows.map((row) => row.id)),
        latestDraftedChapterOrders: new Set(latestDraftedRows.map((row) => row.order)),
        latestPreservedPlanIds,
        latestChaptersById: new Map(latestLinkedChapters.map((row) => [row.id, row])),
        latestChaptersByOrder: new Map(latestLinkedChapters.map((row) => [row.order, row])),
        sourceVersionId: baselineActiveVersionId,
        currentVersionId: activeVersion?.id ?? null,
        writingLanguage,
      });

      if (patched.appliedPatches.length === 0) {
        return {
          workspace: latestWorkspace,
          appliedPatches: patched.appliedPatches,
          skippedOrders: patched.skippedOrders,
          writeGuardSummary: patched.writeGuardSummary,
        };
      }

      if (activeVersion) {
        const claimed = await tx.volumePlanVersion.updateMany({
          where: {
            id: activeVersion.id,
            updatedAt: activeVersion.updatedAt,
            contentJson: activeVersion.contentJson,
          },
          data: { updatedAt: new Date() },
        });
        if (claimed.count !== 1) {
          throw new AppError("分卷规划在润色保存期间有新修改，请重试。", 409, { uiMessage: { key: "serviceErrors:theVolumePlanChangedWhileSavingTheRevisionTryAgain" } });
        }
      }

      const { versionId } = await this.ensureActiveVersionRecord(tx, novelId, patched.workspace);
      const persistedWorkspace: VolumePlanDocument = {
        ...patched.workspace,
        activeVersionId: versionId,
        source: "volume",
      };
      await persistActiveVolumeWorkspace(tx, novelId, persistedWorkspace, versionId, {
        previousDerivedOutline: latestWorkspace.derivedOutline,
        previousDerivedStructuredOutline: latestWorkspace.derivedStructuredOutline,
      });

      for (const patch of patched.appliedPatches) {
        if (!patch.linkedChapterId || patch.linkedChapterOriginalTitle === null) {
          continue;
        }
        const updated = await tx.chapter.updateMany({
          where: {
            id: patch.linkedChapterId,
            novelId,
            title: patch.linkedChapterOriginalTitle,
            OR: [{ content: null }, { content: "" }],
          },
          data: { title: patch.nextTitle },
        });
        if (updated.count !== 1) {
          throw new AppError("目标章节在润色提交瞬间已写入正文或被修改，已自动保留最新内容。", 409, { uiMessage: { key: "serviceErrors:theChapterWasDraftedOrChangedDuringSubmissionTheLatest" } });
        }
      }

      return {
        workspace: persistedWorkspace,
        appliedPatches: patched.appliedPatches,
        skippedOrders: patched.skippedOrders,
        writeGuardSummary: patched.writeGuardSummary,
      };
    });

    return {
      workspace: committed.workspace,
      evaluatedCount: result.evaluatedCount,
      polishedCount: committed.appliedPatches.length,
      updatedOrders: committed.appliedPatches.map((item) => item.chapterOrder),
      skippedOrders: committed.skippedOrders,
      writeGuardSummary: committed.writeGuardSummary,
    };
  }

  async listStorylineVersionsCompat(novelId: string): Promise<StorylineVersion[]> {
    return listStorylineVersionsCompat({
      novelId,
      listVolumeVersions: () => this.listVolumeVersionsWithContent(novelId),
      parseVersionContent: (contentJson) => this.parseVersionContent(novelId, contentJson),
    });
  }

  async createStorylineDraftCompat(novelId: string, input: { content: string; diffSummary?: string; baseVersion?: number }) {
    return createStorylineDraftCompat(
      {
        novelId,
        getLegacySource: () => getLegacyVolumeSource(novelId),
        createVolumeDraft: (draftInput) => this.createVolumeDraft(novelId, draftInput),
      },
      input,
    );
  }

  async activateStorylineVersionCompat(novelId: string, versionId: string): Promise<StorylineVersion> {
    return activateStorylineVersionCompat(
      {
        novelId,
        activateVolumeVersion: (targetVersionId) => this.activateVolumeVersion(novelId, targetVersionId),
        parseVersionContent: (contentJson) => this.parseVersionContent(novelId, contentJson),
      },
      versionId,
    );
  }

  async freezeStorylineVersionCompat(novelId: string, versionId: string): Promise<StorylineVersion> {
    return freezeStorylineVersionCompat(
      {
        novelId,
        freezeVolumeVersion: (targetVersionId) => this.freezeVolumeVersion(novelId, targetVersionId),
        parseVersionContent: (contentJson) => this.parseVersionContent(novelId, contentJson),
      },
      versionId,
    );
  }

  async getStorylineDiffCompat(novelId: string, versionId: string, compareVersion?: number): Promise<StorylineDiff> {
    return getStorylineDiffCompat(
      {
        getVolumeDiff: (targetVersionId, targetCompareVersion) => this.getVolumeDiff(novelId, targetVersionId, targetCompareVersion),
      },
      novelId,
      versionId,
      compareVersion,
    );
  }

  async analyzeStorylineImpactCompat(novelId: string, input: { content?: string; versionId?: string }) {
    return analyzeStorylineImpactCompat(
      {
        novelId,
        getLegacySource: () => getLegacyVolumeSource(novelId),
        analyzeVolumeImpact: (impactInput) => this.analyzeVolumeImpact(novelId, impactInput),
      },
      input,
    );
  }
}
