import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  formatScopedRedLinesForBookEdit,
  parseBookEditRedLinesText,
} from "@ai-novel/shared/types/bookContractRedLines";
import {
  bookEditPlanSchema,
  type ApplyBookEditPlanResult,
  type BookEditOperation,
  type BookEditPlan,
  type BookEditWrittenChapterImpact,
  type QueuedBookEditBatch,
} from "@ai-novel/shared/types/director/bookEditAgent";
import type { VolumePlanDocument } from "@ai-novel/shared/types/novel";
import type { WorldForce } from "@ai-novel/shared/types/world";
import { ragConfig } from "../../../config/rag";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { novelEventBus } from "../../../events/publisher";
import { AppError } from "../../../middleware/errorHandler";
import { characterRenameBoundary } from "../../../modules/novel/characters/renaming";
import { BookContractService } from "../../../services/novel/BookContractService";
import { lockNovelForCharacterEdit, readCharacterEditBoundary } from "../../../services/novel/characters/characterEditBoundary";
import { invalidateChangedPageContracts } from "../../../services/novel/volume/pageContract";
import { normalizeVolumeWorkspaceDocument } from "../../../services/novel/volume/volumeWorkspaceDocument";
import { getActiveVersionRow, syncVolumeArc } from "../../../services/novel/volume/volumeWorkspacePersistence";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../../../services/novel/writeGuard";
import { buildWorldBindingSupport, normalizeWorldStructuredData } from "../../../services/world/worldStructure";
import { DIRECTOR_PLANNED_VOLUME_STATUSES } from "../planning";
import { readLegacyReplanEditBoundary } from "../recovery/legacyReplan";
import { captureWorkspaceReplanBaseline } from "../recovery/workspaceReplan";
import {
  drainQueuedBookEditsWithExecutor,
  enqueueBookEditBatch,
  readQueuedBookEditBatches,
  saveQueuedBookEditBatches,
  RetryableBookEditBoundaryError,
} from "./deferredQueue";
import { shouldInvalidateWorldSliceOnEdit } from "./executors/worldCrossStageContext";
import {
  fingerprintBookEditProse,
  formatCharacterRelationBeforeSummary,
  formatWorldForceBeforeSummary,
  isValidBookEditCastRole,
  isValidBookEditGender,
  parsePendingCharacterOpId,
} from "./snapshotFormatters";
import {
  applyBookGoalOps,
  applyBookRoadmapOps,
  archiveVolumePlanVersionBeforeBookEdit,
  type BookGoalOp,
  type BookRoadmapOp,
} from "./executors/bookGoalExecutor";
import {
  applyPayoffLedgerOps,
  applyResourceLedgerOps,
  type PayoffLedgerOp,
  type ResourceLedgerOp,
} from "./executors/ledgerExecutors";
import {
  applyOutlineStructureAndRangeOps,
  assertOutlineWorkspaceWriteForBookEdit,
  type ChapterPlanStructureOp,
  type OutlineRangeReplanOp,
} from "./executors/outlineRangeExecutor";
import { buildAssistantScopeKey } from "../../../modules/assistantSessions/scopes";
import {
  addBookSteeringDirective,
  readBookSteeringDirectives,
  removeBookSteeringDirective,
} from "./steeringDirectives";
import { assertBookEditFieldGuard, buildBookEditWriteGuardSummary } from "./writeGuardAdapter";
import { reevaluateBookEditPlanDependencies } from "./planImpactResolver";

type BookContractOp = Extract<BookEditOperation, { targetType: "book_contract" }>;
type CharacterOp = Extract<BookEditOperation, { targetType: "character" }>;
type CharacterCreateOp = Extract<BookEditOperation, { targetType: "character_create" }>;
type CharacterRelationOp = Extract<BookEditOperation, { targetType: "character_relation" }>;
type VolumeOp = Extract<BookEditOperation, { targetType: "volume" }>;
type ChapterPlanOp = Extract<BookEditOperation, { targetType: "chapter_plan" }>;
type WorldOp = Extract<BookEditOperation, { targetType: "world" }>;
type WorldForceOp = Extract<BookEditOperation, { targetType: "world_force" }>;
type DirectiveOp = Extract<BookEditOperation, { targetType: "steering_directive" }>;

const bookContractService = new BookContractService();

function normalizeLineList(text: string): string[] {
  return text
    .split(/\r?\n/g)
    .map(item => item.trim())
    .filter(Boolean);
}

async function applyBookContractOps(novelId: string, ops: BookContractOp[], tx: Prisma.TransactionClient) {
  if (ops.length === 0) return null;
  const current = await bookContractService.getByNovelId(novelId, tx);
  if (!current) {
    throw new AppError("当前作品尚未生成书级创作约定，无法应用书级约定修改。", 409, { uiMessage: { key: "serviceErrors:generateABookContractBeforeApplyingChangesToIt" } });
  }
  const next = {
    readingPromise: current.readingPromise,
    protagonistFantasy: current.protagonistFantasy,
    coreSellingPoint: current.coreSellingPoint,
    chapter3Payoff: current.chapter3Payoff,
    chapter10Payoff: current.chapter10Payoff,
    chapter30Payoff: current.chapter30Payoff,
    escalationLadder: current.escalationLadder,
    relationshipMainline: current.relationshipMainline,
    absoluteRedLines: [...current.absoluteRedLines],
    scopedAbsoluteRedLines: current.scopedAbsoluteRedLines ? [...current.scopedAbsoluteRedLines] : undefined,
  };
  for (const op of ops) {
    if (op.field === "absoluteRedLines") {
      const currentText = formatScopedRedLinesForBookEdit(
        current.scopedAbsoluteRedLines ?? current.absoluteRedLines,
      ).trim();
      assertBookEditFieldGuard({
        op,
        currentValue: currentText,
        message: "书级创作红线在生成方案后已变化，请重新生成方案后再应用。",
      });
      const parsedScoped = parseBookEditRedLinesText(op.after);
      next.scopedAbsoluteRedLines = parsedScoped;
      next.absoluteRedLines = parsedScoped.map((item) => item.text);
    } else {
      assertBookEditFieldGuard({
        op,
        currentValue: current[op.field] ?? "",
        message: `书级创作约定「${op.label}」已变化，请重新生成方案后再应用。`,
      });
      next[op.field] = op.after.trim();
    }
  }
  return bookContractService.write(novelId, next, tx);
}

async function applyCharacterOps(
  novelId: string,
  ops: CharacterOp[],
  tx: Prisma.TransactionClient,
): Promise<string[]> {
  if (ops.length === 0) return [];
  const touchedIds = new Set<string>();
  const grouped = new Map<string, CharacterOp[]>();
  for (const op of ops) {
    const list = grouped.get(op.characterId) ?? [];
    list.push(op);
    grouped.set(op.characterId, list);
  }
  for (const [characterId, charOps] of grouped.entries()) {
    const row = await tx.character.findFirst({ where: { id: characterId, novelId } });
    if (!row) {
      throw new AppError(`找不到角色「${charOps[0].characterName}」，无法应用修改。`, 409, { uiMessage: { key: "serviceErrors:couldntApplyTheEditCharacterNotFound", params: { value: String(charOps[0].characterName) } } });
    }
    const data: Record<string, unknown> = {};
    for (const op of charOps) {
      const currentValue = (row[op.field] ?? "").trim();
      assertBookEditFieldGuard({
        op,
        currentValue,
        message: `角色「${op.characterName}」的「${op.label}」已变化，请重新生成方案后再应用。`,
      });
      const nextVal = op.after.trim();
      if (op.field === "role" && !nextVal) {
        throw new AppError(`角色「${op.characterName}」的角色定位不能为空，请重新生成方案后再应用。`, 400, { uiMessage: { key: "serviceErrors:theRoleForCantBeEmptyRegenerateTheEditPlan", params: { value: String(op.characterName) } } });
      }
      if (op.field === "castRole" && nextVal && !isValidBookEditCastRole(nextVal)) {
        throw new AppError(`角色「${op.characterName}」的角色分类无效，请重新生成方案后再应用。`, 400, { uiMessage: { key: "serviceErrors:invalidCharacterCastRoleRegenerateTheEditPlan", params: { value: String(op.characterName) } } });
      }
      if (op.field === "gender" && nextVal && !isValidBookEditGender(nextVal)) {
        throw new AppError(`角色「${op.characterName}」的性别设置无效，请重新生成方案后再应用。`, 400, { uiMessage: { key: "serviceErrors:invalidCharacterGenderRegenerateTheEditPlan", params: { value: String(op.characterName) } } });
      }
      data[op.field] = op.field === "role"
        ? nextVal
        : op.field === "gender"
          ? (nextVal || "unknown")
          : (nextVal || null);
      if (op.field === "currentGoal") {
        data.lastEvolvedAt = new Date();
      }
    }
    const updated = await tx.character.updateMany({
      where: { id: characterId, novelId, updatedAt: row.updatedAt },
      data,
    });
    if (updated.count !== 1) {
      throw new AppError(`角色「${charOps[0].characterName}」保存冲突，请重试。`, 409, { uiMessage: { key: "serviceErrors:conflictingChangesToTrySavingAgain", params: { value: String(charOps[0].characterName) } } });
    }
    touchedIds.add(characterId);
  }
  if (ragConfig.enabled && touchedIds.size > 0) {
    await tx.ragIndexJob.createMany({
      data: [...touchedIds].map(ownerId => ({
        tenantId: ragConfig.defaultTenantId,
        jobType: "upsert",
        ownerType: "character",
        ownerId,
        maxAttempts: ragConfig.workerMaxAttempts,
      })),
    });
  }
  return [...touchedIds];
}

async function applyVolumeOps(
  novelId: string,
  ops: VolumeOp[],
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (ops.length === 0) return;
  const version = await getActiveVersionRow(novelId, tx);
  if (!version) {
    throw new AppError("当前作品尚未保存分卷规划，无法修改分卷大纲。", 409, { uiMessage: { key: "serviceErrors:saveAVolumePlanBeforeEditingTheVolumeOutline" } });
  }
  const snapshot = JSON.parse(version.contentJson) as VolumePlanDocument;
  const original = normalizeVolumeWorkspaceDocument(novelId, snapshot);
  const hasRows = await tx.volumePlan.count({ where: { novelId } });

  for (const op of ops) {
    const matches = snapshot.volumes.filter(vol => vol.id === op.volumeId);
    if (matches.length !== 1) {
      throw new AppError(`第 ${op.volumeOrder} 卷的「${op.label}」已变化，请重新生成方案后再应用。`, 409, { uiMessage: { key: "serviceErrors:inVolumeChangedRegenerateThePlanBeforeApplyingIt", params: { value: String(op.volumeOrder), second: String(op.label) } } });
    }
    assertBookEditFieldGuard({
      op,
      currentValue: matches[0][op.field] ?? "",
      message: `第 ${op.volumeOrder} 卷的「${op.label}」已变化，请重新生成方案后再应用。`,
    });
    const nextVal = op.after.trim();
    if (op.field === "title") {
      matches[0].title = nextVal;
    } else {
      matches[0][op.field] = nextVal || null;
    }
    if (hasRows) {
      const row = await tx.volumePlan.findFirst({
        where: { id: op.volumeId, novelId, status: { in: [...DIRECTOR_PLANNED_VOLUME_STATUSES] } },
      });
      if (!row || (row[op.field]?.trim() ?? "") !== op.before.trim() || (row.sourceVersionId && row.sourceVersionId !== version.id)) {
        throw new AppError(`第 ${op.volumeOrder} 卷的「${op.label}」已变化，请刷新后重试。`, 409, { uiMessage: { key: "serviceErrors:inVolumeChangedRefreshAndTryAgain", params: { value: String(op.volumeOrder), second: String(op.label) } } });
      }
      const saved = await tx.volumePlan.updateMany({
        where: { id: op.volumeId, novelId, updatedAt: row.updatedAt },
        data: { [op.field]: op.field === "title" ? nextVal : (nextVal || null) },
      });
      if (saved.count !== 1) {
        throw new AppError(`第 ${op.volumeOrder} 卷保存冲突，请重试。`, 409, { uiMessage: { key: "serviceErrors:conflictingChangesToVolumeTrySavingAgain", params: { value: String(op.volumeOrder) } } });
      }
    }
  }

  const document = normalizeVolumeWorkspaceDocument(novelId, snapshot);
  await assertOutlineWorkspaceWriteForBookEdit(tx, novelId, document);
  snapshot.derivedOutline = document.derivedOutline;
  snapshot.derivedStructuredOutline = document.derivedStructuredOutline;
  await archiveVolumePlanVersionBeforeBookEdit(novelId, version, tx);
  const saved = await tx.volumePlanVersion.updateMany({
    where: { id: version.id, novelId, status: "active", contentJson: version.contentJson },
    data: { contentJson: JSON.stringify(snapshot) },
  });
  if (saved.count !== 1) {
    throw new AppError("分卷规划版本保存冲突，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:theSavedVolumePlanConflictsWithThisVersionRefreshAnd" } });
  }
  const ARC_SYNC_FIELDS = new Set<"summary" | "mainPromise" | "climax" | "nextVolumeHook">([
    "summary",
    "mainPromise",
    "climax",
    "nextVolumeHook",
  ]);
  for (const volume of document.volumes) {
    const fields = ops
      .filter(op => op.volumeId === volume.id)
      .map(op => op.field)
      .filter((field): field is "summary" | "mainPromise" | "climax" | "nextVolumeHook" =>
        ARC_SYNC_FIELDS.has(field as "summary" | "mainPromise" | "climax" | "nextVolumeHook"),
      );
    if (fields.length) await syncVolumeArc(tx, novelId, volume, fields);
  }
  await tx.novel.updateMany({
    where: { id: novelId, OR: [{ outline: null }, { outline: original.derivedOutline }] },
    data: { outline: document.derivedOutline },
  });
  await tx.novel.updateMany({
    where: { id: novelId, OR: [{ structuredOutline: null }, { structuredOutline: original.derivedStructuredOutline }] },
    data: { structuredOutline: document.derivedStructuredOutline },
  });
}

async function applyChapterPlanOps(
  novelId: string,
  ops: ChapterPlanOp[],
  impacts: BookEditWrittenChapterImpact[],
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (ops.length === 0) return;
  const version = await getActiveVersionRow(novelId, tx);
  if (!version) {
    throw new AppError("当前作品尚未保存分卷章节规划，无法修改章节大纲。", 409, { uiMessage: { key: "serviceErrors:saveAChapterPlanForTheVolumesBeforeEditingChapter" } });
  }
  const snapshot = JSON.parse(version.contentJson) as VolumePlanDocument;
  const original = normalizeVolumeWorkspaceDocument(novelId, version.contentJson);
  const unwrittenChapterIds = new Map<string, string>();
  const grouped = new Map<string, ChapterPlanOp[]>();
  for (const op of ops) {
    const list = grouped.get(op.planId) ?? [];
    list.push(op);
    grouped.set(op.planId, list);
  }

  for (const [planId, planOps] of grouped.entries()) {
    const first = planOps[0];
    const dbRow = await tx.volumeChapterPlan.findFirst({
      where: { id: planId, volumeId: first.volumeId },
    });

    const matches = snapshot.volumes
      .filter(v => v.id === first.volumeId)
      .flatMap(v => v.chapters.filter(ch => ch.id === planId && ch.chapterOrder === first.chapterOrder));
    if (matches.length !== 1) {
      throw new AppError(`无法在当前规划版本中定位第 ${first.chapterOrder} 章，请刷新后重试。`, 409, { uiMessage: { key: "serviceErrors:chapterIsntInTheCurrentPlanRefreshAndTryAgain", params: { value: String(first.chapterOrder) } } });
    }
    const targetPlan = matches[0];
    const linkedId = targetPlan.chapterId ?? dbRow?.chapterId;
    const linkedChapter = await tx.chapter.findFirst({
      where: { novelId, order: first.chapterOrder, ...(linkedId ? { id: linkedId } : {}) },
      select: { id: true, content: true, updatedAt: true },
    });
    if (linkedId && !linkedChapter) {
      throw new AppError(`第 ${first.chapterOrder} 章与当前章纲的对应关系已变化，请刷新后重试。`, 409, { uiMessage: { key: "serviceErrors:theOutlineLinkedToChapterChangedRefreshAndTryAgain", params: { value: String(first.chapterOrder) } } });
    }
    const content = linkedChapter?.content;
    const hasWrittenProse = Boolean(content?.trim());
    const impact = impacts.find(item => item.chapterOrder === first.chapterOrder);
    if ((hasWrittenProse || impact?.proseFingerprint)
      && (!content?.trim() || !impact || impact.chapterId !== linkedChapter?.id
        || impact.proseFingerprint !== fingerprintBookEditProse(content))) {
      throw new AppError(`第 ${first.chapterOrder} 章有正文变更，请重新预览章纲修改和可能受影响的正文。`, 409, { uiMessage: { key: "serviceErrors:chapterHasNewTextPreviewTheOutlineEditsAndAffected", params: { value: String(first.chapterOrder) } } });
    }
    if (linkedChapter && !hasWrittenProse) unwrittenChapterIds.set(targetPlan.id, linkedChapter.id);
    const rowUpdate: Record<string, string | null> = {};
    const chapterMirror: Record<string, string | null> = {};

    for (const op of planOps) {
      const currentVal = (dbRow?.[op.field] ?? targetPlan[op.field] ?? "").trim();
      assertBookEditFieldGuard({
        op,
        currentValue: currentVal,
        message: `第 ${op.chapterOrder} 章的「${op.label}」已变化，请重新生成方案后再应用。`,
      });
      const nextVal = op.after.trim();
      if (op.field === "title" || op.field === "summary") {
        targetPlan[op.field] = nextVal;
        rowUpdate[op.field] = nextVal;
        if (op.field === "title") chapterMirror.title = nextVal;
      } else {
        targetPlan[op.field] = nextVal || null;
        rowUpdate[op.field] = nextVal || null;
        if (op.field === "taskSheet" || op.field === "mustAvoid") {
          chapterMirror[op.field] = nextVal || null;
        }
      }
    }

    targetPlan.updatedAt = new Date().toISOString();
    if (dbRow) {
      const updated = await tx.volumeChapterPlan.updateMany({
        where: { id: dbRow.id, volumeId: dbRow.volumeId, updatedAt: dbRow.updatedAt },
        data: rowUpdate,
      });
      if (updated.count !== 1) {
        throw new AppError(`第 ${first.chapterOrder} 章计划保存冲突，请重试。`, 409, { uiMessage: { key: "serviceErrors:conflictingChangesToThePlanForChapterTrySavingAgain", params: { value: String(first.chapterOrder) } } });
      }
    }

    if (linkedChapter) {
      const updatesExecutionMirror = !hasWrittenProse && Object.keys(chapterMirror).length > 0;
      // Keep the checked prose stable through commit, including changes with no chapter mirror fields.
      const updated = await tx.chapter.updateMany({
        where: { id: linkedChapter.id, novelId, content: linkedChapter.content, updatedAt: linkedChapter.updatedAt },
        data: updatesExecutionMirror ? chapterMirror : { updatedAt: linkedChapter.updatedAt },
      });
      if (updated.count !== 1) throw new AppError("本章正文有新变化，请刷新后再应用章纲。", 409, { uiMessage: { key: "serviceErrors:theManuscriptChangedRefreshBeforeApplyingTheChapterOutline" } });
    }
  }

  const normalized = normalizeVolumeWorkspaceDocument(novelId, snapshot);
  await assertOutlineWorkspaceWriteForBookEdit(tx, novelId, normalized);
  const withUnwrittenTargets = (document: VolumePlanDocument): VolumePlanDocument => ({
    ...document,
    volumes: document.volumes.map(volume => ({
      ...volume,
      chapters: volume.chapters.flatMap(plan => {
        const chapterId = unwrittenChapterIds.get(plan.id);
        return chapterId ? [{ ...plan, chapterId }] : [];
      }),
    })),
  });
  await invalidateChangedPageContracts(tx, novelId, withUnwrittenTargets(original), withUnwrittenTargets(normalized), { includePrepared: true });
  snapshot.derivedOutline = normalized.derivedOutline;
  snapshot.derivedStructuredOutline = normalized.derivedStructuredOutline;
  await captureWorkspaceReplanBaseline(tx, novelId, normalized);
  const savedVersion = await tx.volumePlanVersion.updateMany({
    where: { id: version.id, novelId, status: "active", contentJson: version.contentJson },
    data: { contentJson: JSON.stringify(snapshot) },
  });
  if (savedVersion.count !== 1) {
    throw new AppError("卷规划版本在保存时发生变化，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:theVolumePlanChangedWhileSavingRefreshAndTryAgain" } });
  }
  await tx.novel.updateMany({
    where: { id: novelId, OR: [{ outline: null }, { outline: original.derivedOutline }] },
    data: { outline: normalized.derivedOutline },
  });
  await tx.novel.updateMany({
    where: { id: novelId, OR: [{ structuredOutline: null }, { structuredOutline: original.derivedStructuredOutline }] },
    data: { structuredOutline: normalized.derivedStructuredOutline },
  });
}

function parseJsonSafe(raw: string | null | undefined): unknown {
  if (!raw?.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

interface CreatedCharacterLookup {
  createdIds: string[];
  createdByOpId: Map<string, string>;
  createdByName: Map<string, string>;
}

async function applyCharacterCreateOps(
  novelId: string,
  ops: CharacterCreateOp[],
  tx: Prisma.TransactionClient,
): Promise<CreatedCharacterLookup> {
  const createdIds: string[] = [];
  const createdByOpId = new Map<string, string>();
  const createdByName = new Map<string, string>();
  if (ops.length === 0) return { createdIds, createdByOpId, createdByName };
  for (const op of ops) {
    const name = op.name.trim();
    const existing = await tx.character.findFirst({
      where: { novelId, name },
      select: { id: true },
    });
    if (existing) {
      throw new AppError(`角色「${name}」已存在，无需重复新增。`, 409, { uiMessage: { key: "serviceErrors:isAlreadyInTheCast", params: { value: String(name) } } });
    }
    const created = await tx.character.create({
      data: {
        novelId,
        name,
        role: op.role.trim() || "配角",
        castRole: op.castRole ?? null,
        gender: op.gender ?? "unknown",
        relationToProtagonist: op.relationToProtagonist?.trim() || null,
        storyFunction: op.storyFunction.trim() || null,
        personality: op.personality.trim() || null,
        background: op.background.trim() || null,
        outerGoal: op.outerGoal.trim() || null,
        currentGoal: op.currentGoal.trim() || null,
        secret: op.secret.trim() || null,
        voiceTexture: op.voiceTexture.trim() || null,
        currentState: "已建档，待后续章节登场",
      },
      select: { id: true },
    });
    createdIds.push(created.id);
    createdByOpId.set(op.id, created.id);
    createdByName.set(name, created.id);
  }
  if (ragConfig.enabled && createdIds.length > 0) {
    await tx.ragIndexJob.createMany({
      data: createdIds.map(ownerId => ({
        tenantId: ragConfig.defaultTenantId,
        jobType: "upsert",
        ownerType: "character",
        ownerId,
        maxAttempts: ragConfig.workerMaxAttempts,
      })),
    });
  }
  return { createdIds, createdByOpId, createdByName };
}

async function resolveRelationCharacterId(
  novelId: string,
  refId: string,
  refName: string,
  createdLookup: CreatedCharacterLookup,
  tx: Prisma.TransactionClient,
): Promise<string> {
  const pendingOpId = parsePendingCharacterOpId(refId);
  if (pendingOpId) {
    const fromBatch = createdLookup.createdByOpId.get(pendingOpId)
      ?? createdLookup.createdByName.get(refName.trim());
    if (fromBatch) return fromBatch;
    const fromDb = await tx.character.findFirst({
      where: { novelId, name: refName.trim() },
      select: { id: true },
    });
    if (fromDb) return fromDb.id;
    throw new AppError(
      `角色「${refName}」尚未创建，请先勾选并应用对应的新增角色项后再建立关系。`,
      409,
      { uiMessage: { key: "serviceErrors:createCharacterBeforeApplyingRelation", params: { value: String(refName) } } },
    );
  }
  const existing = await tx.character.findFirst({
    where: { id: refId, novelId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(
      `找不到角色「${refName}」，无法应用修改。`,
      409,
      { uiMessage: { key: "serviceErrors:couldntApplyTheEditCharacterNotFound", params: { value: String(refName) } } },
    );
  }
  return existing.id;
}

async function applyCharacterRelationOps(
  novelId: string,
  ops: CharacterRelationOp[],
  createdLookup: CreatedCharacterLookup,
  tx: Prisma.TransactionClient,
): Promise<string[]> {
  if (ops.length === 0) return [];
  const touchedCharacterIds = new Set<string>();
  for (const op of ops) {
    const sourceCharacterId = await resolveRelationCharacterId(
      novelId,
      op.sourceCharacterId,
      op.sourceCharacterName,
      createdLookup,
      tx,
    );
    const targetCharacterId = await resolveRelationCharacterId(
      novelId,
      op.targetCharacterId,
      op.targetCharacterName,
      createdLookup,
      tx,
    );
    if (sourceCharacterId === targetCharacterId) continue;

    const existing = op.relationId
      ? await tx.characterRelation.findFirst({ where: { id: op.relationId, novelId } })
      : await tx.characterRelation.findFirst({
        where: {
          novelId,
          OR: [
            { sourceCharacterId, targetCharacterId },
            { sourceCharacterId: targetCharacterId, targetCharacterId: sourceCharacterId },
          ],
        },
      });

    if (existing) {
      if (op.action === "update" && op.before !== undefined) {
        const currentBefore = formatCharacterRelationBeforeSummary(existing);
        if (currentBefore.trim() !== op.before.trim()) {
          throw new AppError(
            `角色关系「${op.sourceCharacterName} ↔ ${op.targetCharacterName}」在生成方案后已变化，请重新生成方案后再应用。`,
            409,
            { uiMessage: { key: "serviceErrors:theRelationshipBetweenAndChangedRegenerateThePlanBeforeApplying", params: { value: String(op.sourceCharacterName), second: String(op.targetCharacterName) } } },
          );
        }
      }
      const updated = await tx.characterRelation.updateMany({
        where: { id: existing.id, novelId, updatedAt: existing.updatedAt },
        data: {
          surfaceRelation: op.surfaceRelation.trim() || existing.surfaceRelation,
          hiddenTension: op.hiddenTension.trim() || existing.hiddenTension,
          conflictSource: op.conflictSource.trim() || existing.conflictSource,
          secretAsymmetry: op.secretAsymmetry.trim() || existing.secretAsymmetry,
          dynamicLabel: op.dynamicLabel.trim() || existing.dynamicLabel,
          nextTurnPoint: op.nextTurnPoint.trim() || existing.nextTurnPoint,
        },
      });
      if (updated.count !== 1) {
        throw new AppError(`角色关系「${op.sourceCharacterName} ↔ ${op.targetCharacterName}」保存冲突，请重试。`, 409, { uiMessage: { key: "serviceErrors:conflictingChangesToTheRelationshipBetweenAndTryAgain", params: { value: String(op.sourceCharacterName), second: String(op.targetCharacterName) } } });
      }
      touchedCharacterIds.add(existing.sourceCharacterId);
      touchedCharacterIds.add(existing.targetCharacterId);
    } else {
      await tx.characterRelation.create({
        data: {
          novelId,
          sourceCharacterId,
          targetCharacterId,
          surfaceRelation: op.surfaceRelation.trim() || "关联人物",
          hiddenTension: op.hiddenTension.trim() || null,
          conflictSource: op.conflictSource.trim() || null,
          secretAsymmetry: op.secretAsymmetry.trim() || null,
          dynamicLabel: op.dynamicLabel.trim() || null,
          nextTurnPoint: op.nextTurnPoint.trim() || null,
        },
      });
      touchedCharacterIds.add(sourceCharacterId);
      touchedCharacterIds.add(targetCharacterId);
    }
  }
  return [...touchedCharacterIds];
}

function mergeForceIntoStorySlice(
  storySliceJson: string | null | undefined,
  force: WorldForce,
): string | null | undefined {
  if (!storySliceJson?.trim()) return storySliceJson;
  const parsed = parseJsonSafe(storySliceJson);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return storySliceJson;
  const slice = parsed as Record<string, unknown>;
  const existing = Array.isArray(slice.activeForces) ? [...(slice.activeForces as Array<Record<string, unknown>>)] : [];
  const nextEntry = {
    id: force.id,
    name: force.name,
    roleInStory: force.narrativeRole || force.summary || "本书新引入的关键势力。",
    pressure: force.pressure || "",
    summary: force.summary || "",
    type: force.type || "势力",
  };
  const idx = existing.findIndex(item => item && item.id === force.id);
  if (idx >= 0) existing[idx] = { ...existing[idx], ...nextEntry };
  else existing.push(nextEntry);
  return JSON.stringify({ ...slice, activeForces: existing });
}

async function applyWorldMutations(
  novelId: string,
  worldOps: WorldOp[],
  forceOps: WorldForceOp[],
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (worldOps.length === 0 && forceOps.length === 0) return;
  const targetWorldId = worldOps[0]?.worldId ?? forceOps[0]!.worldId;

  const localRow = await tx.novelWorld.findFirst({
    where: { id: targetWorldId, novelId },
  });
  const libraryRow = !localRow
    ? await tx.world.findFirst({
      where: {
        id: targetWorldId,
        novels: { some: { id: novelId } },
      },
    })
    : null;

  if (!localRow && !libraryRow) {
    throw new AppError("当前作品尚未绑定世界观档案，无法应用世界观或势力修改。", 409, { uiMessage: { key: "serviceErrors:linkAWorldBeforeApplyingChangesToWorldbuildingOrOrganizations" } });
  }

  const rawStructured = localRow ? localRow.structuredDataJson : libraryRow!.structureJson;
  const structured = normalizeWorldStructuredData(parseJsonSafe(rawStructured));
  let nextTitle = localRow ? (localRow.title ?? "") : libraryRow!.name;
  let nextCoverSummary = localRow
    ? (localRow.coverSummary ?? "")
    : (libraryRow!.overviewSummary ?? libraryRow!.description ?? "");

  for (const op of worldOps) {
    if (op.worldId !== targetWorldId) {
      throw new AppError("世界观档案已切换，请重新生成修改方案后再应用。", 409, { uiMessage: { key: "serviceErrors:theLinkedWorldChangedRegenerateTheEditPlanBeforeApplying" } });
    }
    const currentValue = (() => {
      switch (op.field) {
        case "title":
          return nextTitle;
        case "summary":
          return structured.profile.summary || nextCoverSummary || "";
        case "identity":
          return structured.profile.identity || "";
        case "tone":
          return structured.profile.tone || "";
        case "coreConflict":
          return structured.profile.coreConflict || "";
        case "rulesSummary":
          return structured.rules.summary || "";
      }
    })();
    if (currentValue.trim() !== op.before.trim()) {
      throw new AppError(`世界观「${op.label}」在生成方案后已变化，请重新生成方案后再应用。`, 409, { uiMessage: { key: "serviceErrors:theWorldChangedRegenerateThePlanBeforeApplyingIt", params: { value: String(op.label) } } });
    }
    const nextVal = op.after.trim();
    switch (op.field) {
      case "title":
        nextTitle = nextVal;
        break;
      case "summary":
        structured.profile.summary = nextVal;
        nextCoverSummary = nextVal;
        break;
      case "identity":
        structured.profile.identity = nextVal;
        break;
      case "tone":
        structured.profile.tone = nextVal;
        break;
      case "coreConflict":
        structured.profile.coreConflict = nextVal;
        break;
      case "rulesSummary":
        structured.rules.summary = nextVal;
        break;
    }
  }

  let nextStorySliceJson = localRow?.storySliceJson;
  for (const op of forceOps) {
    if (op.worldId !== targetWorldId) {
      throw new AppError("世界观档案已切换，请重新生成修改方案后再应用。", 409, { uiMessage: { key: "serviceErrors:theLinkedWorldChangedRegenerateTheEditPlanBeforeApplying" } });
    }
    if (op.action === "add") {
      const name = op.name.trim();
      if (structured.forces.some(item => item.name.trim() === name)) {
        throw new AppError(`世界观中已存在势力「${name}」，无需重复新增。`, 409, { uiMessage: { key: "serviceErrors:theOrganizationAlreadyExistsInThisWorld", params: { value: String(name) } } });
      }
      const createdForce: WorldForce = {
        id: `force_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
        name,
        type: op.forceType.trim() || "势力",
        summary: op.summary.trim(),
        baseOfPower: op.baseOfPower.trim(),
        currentObjective: op.currentObjective.trim(),
        pressure: op.pressure.trim(),
        leader: op.leader?.trim() || null,
        narrativeRole: op.narrativeRole.trim(),
      };
      structured.forces.push(createdForce);
      nextStorySliceJson = mergeForceIntoStorySlice(nextStorySliceJson, createdForce);
    } else {
      const target = op.forceId ? structured.forces.find(item => item.id === op.forceId) : null;
      if (!target) {
        throw new AppError(`找不到势力「${op.name}」，请刷新后重试。`, 409, { uiMessage: { key: "serviceErrors:organizationNotFoundRefreshAndTryAgain", params: { value: String(op.name) } } });
      }
      if (op.before !== undefined) {
        const currentBefore = formatWorldForceBeforeSummary(target);
        if (currentBefore.trim() !== op.before.trim()) {
          throw new AppError(`势力「${target.name}」在生成方案后已变化，请重新生成方案后再应用。`, 409, { uiMessage: { key: "serviceErrors:theOrganizationChangedRegenerateThePlanBeforeApplyingIt", params: { value: String(target.name) } } });
        }
      }
      target.name = op.name.trim() || target.name;
      if (op.forceType.trim()) target.type = op.forceType.trim();
      if (op.summary.trim()) target.summary = op.summary.trim();
      if (op.baseOfPower.trim()) target.baseOfPower = op.baseOfPower.trim();
      if (op.currentObjective.trim()) target.currentObjective = op.currentObjective.trim();
      if (op.pressure.trim()) target.pressure = op.pressure.trim();
      if (op.leader !== undefined) target.leader = op.leader.trim() || null;
      if (op.narrativeRole.trim()) target.narrativeRole = op.narrativeRole.trim();
      nextStorySliceJson = mergeForceIntoStorySlice(nextStorySliceJson, target);
    }
  }

  const bindingSupport = buildWorldBindingSupport(structured);
  const invalidateSlice = shouldInvalidateWorldSliceOnEdit(worldOps);
  if (localRow) {
    const updated = await tx.novelWorld.updateMany({
      // SQLite CURRENT_TIMESTAMP and Prisma serialize the same instant differently.
      // Compare the source and the exact snapshot this edit reads or replaces.
      where: {
        id: localRow.id,
        novelId,
        sourceWorldId: localRow.sourceWorldId,
        sourceType: localRow.sourceType,
        title: localRow.title,
        coverSummary: localRow.coverSummary,
        structuredDataJson: localRow.structuredDataJson,
        bindingContractJson: localRow.bindingContractJson,
        storySliceJson: localRow.storySliceJson,
        storySliceDigest: localRow.storySliceDigest,
      },
      data: {
        title: nextTitle || localRow.title,
        coverSummary: nextCoverSummary || null,
        structuredDataJson: JSON.stringify(structured),
        bindingContractJson: JSON.stringify(bindingSupport),
        ...(invalidateSlice
          ? { storySliceJson: null, storySliceBuiltAt: null }
          : (nextStorySliceJson !== localRow.storySliceJson ? { storySliceJson: nextStorySliceJson } : {})),
        storySliceDigest: null,
      },
    });
    if (updated.count !== 1) {
      throw new AppError("世界观档案保存冲突，请重试。", 409, { uiMessage: { key: "serviceErrors:theWorldProfileHasConflictingChangesTryAgain" } });
    }
    if (invalidateSlice) {
      await tx.novel.update({
        where: { id: novelId },
        data: { storyWorldSliceJson: null },
      });
    }
  } else if (libraryRow) {
    // Fork into a book-local NovelWorld copy instead of mutating a library World that may be shared across novels.
    const existingLocalForNovel = await tx.novelWorld.findUnique({ where: { novelId } });
    if (existingLocalForNovel) {
      throw new AppError("本书已切换为独立世界观档案，请重新生成修改方案后再应用。", 409, { uiMessage: { key: "serviceErrors:thisBookNowHasItsOwnWorldRegenerateTheEdit" } });
    }
    await tx.novelWorld.create({
      data: {
        id: `novel_world_${novelId}`,
        novelId,
        sourceWorldId: libraryRow.id,
        sourceType: "library_copy",
        title: nextTitle || libraryRow.name,
        coverSummary: nextCoverSummary || null,
        structuredDataJson: JSON.stringify(structured),
        bindingContractJson: JSON.stringify(bindingSupport),
        syncEnabled: false,
        syncDirection: "none",
      },
    });
    await tx.novel.update({
      where: { id: novelId },
      data: { storyWorldSliceJson: null },
    });
  }
}

async function assertStepBoundarySafe(
  tx: Prisma.TransactionClient,
  novelId: string,
  options?: { hasOutlineStructureOps?: boolean; pausedReplanJobId?: string },
): Promise<void> {
  const renameReason = await characterRenameBoundary(tx, novelId);
  if (renameReason) throw new RetryableBookEditBoundaryError(renameReason);
  if (options?.hasOutlineStructureOps) {
    const activeRun = await tx.directorNextRunControl.findFirst({
      where: { novelId, status: { in: ["queued", "running", "waiting_gate", "paused"] } },
      select: { runId: true, status: true },
    });
    if (activeRun) {
      throw new RetryableBookEditBoundaryError(
        "自动导演仍在执行当前创作范围，大纲插删与整段重排将在本轮运行结束后自动生效，以避免与已同步章节范围冲突。",
      );
    }
  }
  const otherJob = await tx.generationJob.findFirst({
    where: {
      novelId,
      ...(options?.pausedReplanJobId ? { id: { not: options.pausedReplanJobId } } : {}),
      OR: [{ pendingManualRecovery: true }, { status: { in: ["queued", "running"] } }],
    },
    select: { id: true },
  });
  if (otherJob) throw new RetryableBookEditBoundaryError("当前有正在执行的正文任务，将在下次安全边界重试。");
  const sideEffects = await tx.novelSideEffectJob.findFirst({
    where: {
      novelId,
      status: { in: ["pending", "running"] },
      jobType: {
        in: [
          "chapter.manualSync",
          "chapter.timelineFinalization",
          "character.volumeRebuild",
          "character.postDraftEnrichment",
          "character.v2DeferredEnrichment",
          "payoff.bookContractSync",
        ],
      },
    },
    select: { id: true },
  });
  if (sideEffects) throw new RetryableBookEditBoundaryError("本书资料仍在后台同步，将在下次安全边界重试。");
}

async function applyOperationSet(params: {
  novelId: string;
  turnId: string;
  scopeKey: string;
  sessionId?: string;
  operationIds: string[];
  mode?: "immediate" | "queue_if_busy";
  allowMissingDependencies?: boolean;
  queuedBatchId?: string;
  allowActiveRunStepBoundary?: boolean;
}): Promise<ApplyBookEditPlanResult> {
  const {
    novelId,
    turnId,
    scopeKey,
    operationIds,
    mode = "immediate",
    allowMissingDependencies = false,
    queuedBatchId,
  } = params;
  const saved = await withSqliteRetry(() => prisma.$transaction(async tx => {
    await lockNovelForCharacterEdit(tx, novelId);
    const turn = await tx.agentConversationTurn.findFirst({
      where: { id: turnId, scopeKey, status: "completed" },
      select: { resultPayloadJson: true },
    });
    const parsed = bookEditPlanSchema.safeParse(parseJsonSafe(turn?.resultPayloadJson));
    if (!parsed.success || !turn?.resultPayloadJson) {
      throw new AppError("找不到可应用的修改方案，请重新生成方案。", 404, { uiMessage: { key: "serviceErrors:noApplicableEditPlanWasFoundGenerateANewOne" } });
    }

    const plan: BookEditPlan = parsed.data;
    const alreadyApplied = new Set(plan.appliedOperationIds);
    const selected: BookEditOperation[] = [];
    const skippedOps: BookEditOperation[] = [];
    const skippedIds: string[] = [];
    for (const opId of new Set(operationIds)) {
      const operation = plan.operations.find(item => item.id === opId);
      if (!operation) throw new AppError(`找不到修改项 ${opId}。`, 400, { uiMessage: { key: "serviceErrors:editNotFound", params: { value: String(opId) } } });
      if (alreadyApplied.has(opId)) {
        skippedIds.push(opId);
        skippedOps.push(operation);
      } else {
        selected.push(operation);
      }
    }

    let queuedBatches = await readQueuedBookEditBatches(novelId, tx);
    const currentQueuedBatch = queuedBatchId
      ? queuedBatches.find(item => item.id === queuedBatchId && item.status === "queued") ?? null
      : null;
    if (queuedBatchId && !currentQueuedBatch) {
      throw new AppError("这批排队修改已处理，请查看最新结果。", 409, { uiMessage: { key: "serviceErrors:theseQueuedEditsHaveAlreadyBeenProcessedCheckTheLatest" } });
    }

    const missingWarningsAll = selected.length > 0
      ? reevaluateBookEditPlanDependencies(plan, {
        selectedOperationIds: new Set(selected.map(op => op.id)),
      }).filter(warning => warning.status === "missing_upstream")
      : [];
    const acknowledgedMissingForSubmit: Record<string, string[]> = {};
    if (!queuedBatchId && allowMissingDependencies) {
      for (const warning of missingWarningsAll) {
        if (warning.missingDependencyIds.length > 0) {
          acknowledgedMissingForSubmit[warning.operationId] = [...warning.missingDependencyIds];
        }
      }
    }

    if (selected.length > 0) {
      let unacknowledgedWarnings = missingWarningsAll;
      if (queuedBatchId) {
        const ackMap = currentQueuedBatch?.acknowledgedMissingDependencies;
        if (ackMap) {
          unacknowledgedWarnings = missingWarningsAll.flatMap((warning) => {
            const ackedForOp = new Set(ackMap[warning.operationId] ?? []);
            const remainingMissing = warning.missingDependencyIds.filter((depId) => !ackedForOp.has(depId));
            if (remainingMissing.length === 0) return [];
            return [{ ...warning, missingDependencyIds: remainingMissing }];
          });
        } else if (currentQueuedBatch?.allowMissingDependencies || allowMissingDependencies) {
          unacknowledgedWarnings = [];
        }
      } else if (allowMissingDependencies) {
        unacknowledgedWarnings = [];
      }

      if (unacknowledgedWarnings.length > 0) {
        throw new AppError(
          queuedBatchId
            ? `前置依赖修改尚未生效，已暂停应用本批后续修改：${unacknowledgedWarnings.map(item => item.message).join("；")}`
            : `所选修改项依赖尚未采纳的前置项：${unacknowledgedWarnings.map(item => item.message).join("；")} 请先补选前置项，或明确确认跳过前置依赖后再提交。`,
          409,
          { uiMessage: queuedBatchId ? { key: "serviceErrors:remainingEditsPausedBecausePrerequisitesHaventTakenEffect", params: { value: unacknowledgedWarnings.map(item => item.message).join("；") } } : { key: "serviceErrors:missingPrerequisitesIncludeThemOrConfirmYouWantToProceed", params: { value: unacknowledgedWarnings.map(item => item.message).join("；") } }, dependencyWarnings: unacknowledgedWarnings },
        );
      }
    }
    let queuedBatch: QueuedBookEditBatch | null = null;
    const queuedOps: BookEditOperation[] = [];
    const queuedIds: string[] = [];
    const warnings: string[] = [];
    let directivesToApply = selected.filter((op): op is DirectiveOp => op.targetType === "steering_directive");
    let materials = selected.filter(op => op.targetType !== "steering_directive");
    if (materials.length > 0) {
      if (params.allowActiveRunStepBoundary) {
        await assertStepBoundarySafe(tx, novelId, {
          hasOutlineStructureOps: materials.some(op => op.targetType === "chapter_plan_structure" || op.targetType === "outline_range_replan"),
        });
      } else {
        const boundary = await readCharacterEditBoundary(tx, novelId, true);
        const first = materials[0];
        const pause = boundary.reason && first.targetType === "chapter_plan"
          && materials.every(op => op.targetType === "chapter_plan" && op.planId === first.planId)
          ? await readLegacyReplanEditBoundary(tx, novelId, first.planId) : null;
        if (pause) {
          await assertStepBoundarySafe(tx, novelId, { pausedReplanJobId: pause.jobId });
        } else if (boundary.reason) {
          if (queuedBatchId) throw new RetryableBookEditBoundaryError(boundary.reason);
          if (mode !== "queue_if_busy") {
            throw new AppError(`${boundary.reason}（可选择“加入安全边界队列”，或先单独应用后续创作要求。）`, 409, { uiMessage: { key: "serviceErrors:youCanQueueTheEditsForASafeStoppingPoint", params: { value: String(boundary.reason) } } });
          }
          // Any steering_directive that transitively depends on queued material operations MUST be
          // queued in the same batch so it cannot go live before its prerequisite material changes.
          const queuedIdSet = new Set(materials.map(op => op.id));
          let addedDependentDirective = true;
          while (addedDependentDirective) {
            addedDependentDirective = false;
            for (const dirOp of directivesToApply) {
              if (queuedIdSet.has(dirOp.id)) continue;
              if ((dirOp.dependsOn ?? []).some(depId => queuedIdSet.has(depId))) {
                queuedIdSet.add(dirOp.id);
                addedDependentDirective = true;
              }
            }
          }
          const dependentDirectives = directivesToApply.filter(op => queuedIdSet.has(op.id));
          directivesToApply = directivesToApply.filter(op => !queuedIdSet.has(op.id));
          const opsToQueue: BookEditOperation[] = [...materials, ...dependentDirectives];
          const pendingOperations = new Set(queuedBatches
            .filter(batch => batch.turnId === turnId && batch.status === "queued")
            .flatMap(batch => batch.operations.map(op => op.id)));
          const unqueued = opsToQueue.filter(op => !pendingOperations.has(op.id));
          if (unqueued.length > 0) {
            const unqueuedIdSet = new Set(unqueued.map(op => op.id));
            const scopedAck: Record<string, string[]> = {};
            for (const [opId, depIds] of Object.entries(acknowledgedMissingForSubmit)) {
              if (unqueuedIdSet.has(opId) && depIds.length > 0) {
                scopedAck[opId] = depIds;
              }
            }
            const queued = await enqueueBookEditBatch(novelId, {
              turnId,
              sessionId: params.sessionId,
              summary: plan.summary,
              operations: unqueued,
              ...(Object.keys(scopedAck).length > 0 ? { acknowledgedMissingDependencies: scopedAck } : {}),
            }, tx);
            queuedBatch = queued.batch;
            queuedBatches = queued.batches;
          } else {
            queuedBatch = queuedBatches.find(batch => batch.turnId === turnId && batch.status === "queued") ?? null;
          }
          queuedOps.push(...opsToQueue);
          queuedIds.push(...opsToQueue.map(op => op.id));
          warnings.push(
            dependentDirectives.length > 0
              ? "所选资料修改及其依赖的后续创作要求已一并加入安全边界队列。"
              : "所选资料修改已加入安全边界队列。",
          );
          materials = [];
        }
      }
    }

    const touchesVolumePlanning = materials.some(
      op => op.targetType === "volume"
        || op.targetType === "chapter_plan"
        || op.targetType === "chapter_plan_structure"
        || op.targetType === "outline_range_replan",
    );
    if (touchesVolumePlanning && plan.sourceVolumeVersionId) {
      const currentActiveVersion = await getActiveVersionRow(novelId, tx);
      if (!currentActiveVersion || currentActiveVersion.id !== plan.sourceVolumeVersionId) {
        const versionOutcome = evaluateWriteGuard({
          targetType: "volume_plan",
          targetId: novelId,
          field: "activeVersionId",
          label: "分卷规划版本",
          sourceVersion: plan.sourceVolumeVersionId,
          currentVersion: currentActiveVersion?.id ?? null,
          conflictMode: "conflict",
          canRegenerate: true,
        });
        throw new AppError(
          "当前激活的分卷规划版本已切换，该改书方案基于旧版本生成，请重新预览后再应用。",
          409,
          { uiMessage: { key: "serviceErrors:theActiveVolumePlanChangedPreviewTheEditsAgainstThe" }, writeGuardSummary: summarizeWriteGuardOutcomes("book_edit", [versionOutcome]) },
        );
      }
    }

    await applyBookGoalOps(novelId, materials.filter((op): op is BookGoalOp => op.targetType === "book_goal"), tx);
    await applyBookRoadmapOps(novelId, materials.filter((op): op is BookRoadmapOp => op.targetType === "book_roadmap"), tx);
    const contract = await applyBookContractOps(novelId, materials.filter((op): op is BookContractOp => op.targetType === "book_contract"), tx);
    const edited = await applyCharacterOps(novelId, materials.filter((op): op is CharacterOp => op.targetType === "character"), tx);
    const created = await applyCharacterCreateOps(novelId, materials.filter((op): op is CharacterCreateOp => op.targetType === "character_create"), tx);
    const related = await applyCharacterRelationOps(novelId, materials.filter((op): op is CharacterRelationOp => op.targetType === "character_relation"), created, tx);
    await applyVolumeOps(novelId, materials.filter((op): op is VolumeOp => op.targetType === "volume"), tx);
    await applyChapterPlanOps(novelId, materials.filter((op): op is ChapterPlanOp => op.targetType === "chapter_plan"),
      plan.writtenChapterImpacts, tx);
    await applyOutlineStructureAndRangeOps(novelId,
      materials.filter((op): op is ChapterPlanStructureOp => op.targetType === "chapter_plan_structure"),
      materials.filter((op): op is OutlineRangeReplanOp => op.targetType === "outline_range_replan"), tx);
    await applyWorldMutations(novelId,
      materials.filter((op): op is WorldOp => op.targetType === "world"),
      materials.filter((op): op is WorldForceOp => op.targetType === "world_force"), tx);
    await applyPayoffLedgerOps(novelId, materials.filter((op): op is PayoffLedgerOp => op.targetType === "payoff_ledger"), tx);
    await applyResourceLedgerOps(novelId, materials.filter((op): op is ResourceLedgerOp => op.targetType === "resource_ledger"), tx);

    let directives = await readBookSteeringDirectives(novelId, tx);
    for (const op of directivesToApply) {
      if (op.action === "add") {
        const added = await addBookSteeringDirective(novelId, {
          scope: op.scope,
          title: op.title,
          content: op.content,
          sourceTurnId: turnId,
        }, tx);
        directives = added.directives;
      } else if (op.directiveId && directives.some(item => item.id === op.directiveId)) {
        directives = await removeBookSteeringDirective(novelId, op.directiveId, tx);
      } else {
        warnings.push(`纠偏指令「${op.title}」此前已移除。`);
      }
    }

    const appliedOps = [...materials, ...directivesToApply];
    const appliedIds = appliedOps.map(op => op.id);
    const writeGuardSummary = buildBookEditWriteGuardSummary({
      appliedOps,
      skippedOps,
      queuedOps,
    });
    let nextPlan = plan;
    if (appliedIds.length) {
      const appliedOperationIds = Array.from(new Set([...plan.appliedOperationIds, ...appliedIds]));
      const nextStatus = appliedOperationIds.length >= plan.operations.length ? "applied" : "partially_applied";
      const remainingDependencies = reevaluateBookEditPlanDependencies({
        operations: plan.operations,
        appliedOperationIds,
      });
      nextPlan = bookEditPlanSchema.parse({
        ...plan,
        appliedOperationIds,
        status: nextStatus,
        dependencyWarnings: remainingDependencies.length > 0 ? remainingDependencies : undefined,
      });
      const written = await tx.agentConversationTurn.updateMany({
        where: { id: turnId, scopeKey, status: "completed", resultPayloadJson: turn.resultPayloadJson },
        data: { resultPayloadJson: JSON.stringify(nextPlan) },
      });
      if (written.count !== 1) throw new AppError("改稿确认遇到新修改，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:newEditsArrivedDuringConfirmationRefreshAndTryAgain" } });
    } else if (!queuedIds.length) {
      warnings.push("所选修改项此前已应用。");
    }
    if (queuedBatchId) {
      queuedBatches = await saveQueuedBookEditBatches(novelId, queuedBatches.map(batch =>
        batch.id === queuedBatchId ? { ...batch, status: "applied", appliedAt: new Date().toISOString(), error: null } : batch,
      ), tx);
    }
    return {
      contract,
      characterIds: Array.from(new Set([...edited, ...created.createdIds, ...related])),
      result: {
        appliedIds,
        skippedIds,
        queuedIds,
        queuedBatch,
        warnings,
        directives,
        queuedBatches,
        plan: nextPlan,
        writeGuardSummary,
      },
    };
  }, { isolationLevel: "Serializable" }), { label: "director.book_edit_agent.apply" });

  if (saved.contract) bookContractService.notifyUpdated(saved.contract);
  for (const characterId of saved.characterIds) {
    await novelEventBus.emit({ type: "character:changed", payload: { novelId, characterId } });
  }
  return saved.result;
}

export async function executeBookEditOperations(params: {
  novelId: string;
  turnId: string;
  scopeKey: string;
  sessionId?: string;
  operationIds: string[];
  mode?: "immediate" | "queue_if_busy";
  allowMissingDependencies?: boolean;
}): Promise<ApplyBookEditPlanResult> {
  return applyOperationSet(params);
}

export async function drainQueuedBookEdits(
  novelId: string,
  options?: { allowActiveRunStepBoundary?: boolean },
): Promise<{
  appliedBatchIds: string[];
  failedBatchIds: string[];
  deferredBatchIds: string[];
  batches: QueuedBookEditBatch[];
}> {
  return drainQueuedBookEditsWithExecutor(novelId, async batch => {
    let scopeKey = buildAssistantScopeKey("book_edit", novelId, batch.sessionId);
    if (!batch.sessionId) {
      const turn = await prisma.agentConversationTurn.findUnique({
        where: { id: batch.turnId },
        select: { scopeKey: true },
      });
      if (turn) {
        const prefix = `["director-book-edit",${JSON.stringify(novelId)}`;
        if (turn.scopeKey === `${prefix}]` || turn.scopeKey.startsWith(`${prefix},`)) {
          scopeKey = turn.scopeKey;
        }
      }
    }
    await applyOperationSet({
      novelId,
      turnId: batch.turnId,
      scopeKey,
      sessionId: batch.sessionId,
      operationIds: batch.operations.map(op => op.id),
      queuedBatchId: batch.id,
      allowActiveRunStepBoundary: options?.allowActiveRunStepBoundary,
    });
  });
}
