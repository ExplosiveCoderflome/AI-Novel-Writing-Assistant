import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  bookEditPlanSchema,
  type ApplyBookEditPlanResult,
  type BookEditOperation,
  type BookEditPlan,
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
import { assertOutlineWorkspaceWrite } from "../../../modules/planning/outline/constraints";
import { BookContractService } from "../../../services/novel/BookContractService";
import { lockNovelForCharacterEdit, readCharacterEditBoundary } from "../../../services/novel/characters/characterEditBoundary";
import { normalizeVolumeWorkspaceDocument } from "../../../services/novel/volume/volumeWorkspaceDocument";
import { getActiveVersionRow, syncVolumeArc } from "../../../services/novel/volume/volumeWorkspacePersistence";
import { buildWorldBindingSupport, normalizeWorldStructuredData } from "../../../services/world/worldStructure";
import { DIRECTOR_PLANNED_VOLUME_STATUSES } from "../planning";
import {
  drainQueuedBookEditsWithExecutor,
  enqueueBookEditBatch,
  readQueuedBookEditBatches,
  RetryableBookEditBoundaryError,
} from "./deferredQueue";
import {
  formatCharacterRelationBeforeSummary,
  formatWorldForceBeforeSummary,
} from "./snapshot";
import {
  applyPayoffLedgerOps,
  applyResourceLedgerOps,
  type PayoffLedgerOp,
  type ResourceLedgerOp,
} from "./executors/ledgerExecutors";
import {
  applyOutlineStructureAndRangeOps,
  type ChapterPlanStructureOp,
  type OutlineRangeReplanOp,
} from "./executors/outlineRangeExecutor";
import {
  addBookSteeringDirective,
  readBookSteeringDirectives,
  removeBookSteeringDirective,
} from "./steeringDirectives";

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

async function applyBookContractOps(novelId: string, ops: BookContractOp[]): Promise<void> {
  if (ops.length === 0) return;
  const current = await bookContractService.getByNovelId(novelId);
  if (!current) {
    throw new AppError("当前作品尚未生成书级创作约定，无法应用书级约定修改。", 409);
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
  };
  for (const op of ops) {
    if (op.field === "absoluteRedLines") {
      const currentText = current.absoluteRedLines.join("\n").trim();
      if (currentText !== op.before.trim()) {
        throw new AppError("书级创作红线在生成方案后已变化，请重新生成方案后再应用。", 409);
      }
      next.absoluteRedLines = normalizeLineList(op.after);
    } else {
      if ((current[op.field] ?? "").trim() !== op.before.trim()) {
        throw new AppError(`书级创作约定「${op.label}」已变化，请重新生成方案后再应用。`, 409);
      }
      next[op.field] = op.after.trim();
    }
  }
  await bookContractService.upsert(novelId, next);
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
      throw new AppError(`找不到角色「${charOps[0].characterName}」，无法应用修改。`, 409);
    }
    const data: Record<string, unknown> = {};
    for (const op of charOps) {
      const currentValue = (row[op.field] ?? "").trim();
      if (currentValue !== op.before.trim()) {
        throw new AppError(`角色「${op.characterName}」的「${op.label}」已变化，请重新生成方案后再应用。`, 409);
      }
      const nextVal = op.after.trim();
      if (op.field === "role" && !nextVal) {
        throw new AppError(`角色「${op.characterName}」的角色定位不能为空，请重新生成方案后再应用。`, 400);
      }
      data[op.field] = op.field === "role" ? nextVal : (nextVal || null);
      if (op.field === "currentGoal") {
        data.lastEvolvedAt = new Date();
      }
    }
    const updated = await tx.character.updateMany({
      where: { id: characterId, novelId, updatedAt: row.updatedAt },
      data,
    });
    if (updated.count !== 1) {
      throw new AppError(`角色「${charOps[0].characterName}」保存冲突，请重试。`, 409);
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
    throw new AppError("当前作品尚未保存分卷规划，无法修改分卷大纲。", 409);
  }
  const snapshot = JSON.parse(version.contentJson) as VolumePlanDocument;
  const original = normalizeVolumeWorkspaceDocument(novelId, snapshot);
  const hasRows = await tx.volumePlan.count({ where: { novelId } });

  for (const op of ops) {
    const matches = snapshot.volumes.filter(vol => vol.id === op.volumeId);
    if (matches.length !== 1 || (matches[0][op.field]?.trim() ?? "") !== op.before.trim()) {
      throw new AppError(`第 ${op.volumeOrder} 卷的「${op.label}」已变化，请重新生成方案后再应用。`, 409);
    }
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
        throw new AppError(`第 ${op.volumeOrder} 卷的「${op.label}」已变化，请刷新后重试。`, 409);
      }
      const saved = await tx.volumePlan.updateMany({
        where: { id: op.volumeId, novelId, updatedAt: row.updatedAt },
        data: { [op.field]: op.field === "title" ? nextVal : (nextVal || null) },
      });
      if (saved.count !== 1) {
        throw new AppError(`第 ${op.volumeOrder} 卷保存冲突，请重试。`, 409);
      }
    }
  }

  const document = normalizeVolumeWorkspaceDocument(novelId, snapshot);
  await assertOutlineWorkspaceWrite(tx, novelId, document);
  snapshot.derivedOutline = document.derivedOutline;
  snapshot.derivedStructuredOutline = document.derivedStructuredOutline;
  const saved = await tx.volumePlanVersion.updateMany({
    where: { id: version.id, novelId, status: "active", contentJson: version.contentJson },
    data: { contentJson: JSON.stringify(snapshot) },
  });
  if (saved.count !== 1) {
    throw new AppError("分卷规划版本保存冲突，请刷新后重试。", 409);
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
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (ops.length === 0) return;
  const version = await getActiveVersionRow(novelId, tx);
  if (!version) {
    throw new AppError("当前作品尚未保存分卷章节规划，无法修改章节大纲。", 409);
  }
  const snapshot = JSON.parse(version.contentJson) as VolumePlanDocument;
  const grouped = new Map<string, ChapterPlanOp[]>();
  for (const op of ops) {
    const list = grouped.get(op.planId) ?? [];
    list.push(op);
    grouped.set(op.planId, list);
  }

  for (const [planId, planOps] of grouped.entries()) {
    const first = planOps[0];
    const linkedChapter = await tx.chapter.findFirst({
      where: { novelId, order: first.chapterOrder },
      select: { id: true, content: true },
    });
    if (linkedChapter?.content?.trim()) {
      throw new AppError(`第 ${first.chapterOrder} 章已写出正文，受保护正文不会被大纲改动覆盖，请前往正文页手动核对。`, 409);
    }

    const dbRow = await tx.volumeChapterPlan.findFirst({
      where: { id: planId, volumeId: first.volumeId },
    });

    const matches = snapshot.volumes
      .filter(v => v.id === first.volumeId)
      .flatMap(v => v.chapters.filter(ch => ch.id === planId && ch.chapterOrder === first.chapterOrder));
    if (matches.length !== 1) {
      throw new AppError(`无法在当前规划版本中定位第 ${first.chapterOrder} 章，请刷新后重试。`, 409);
    }
    const targetPlan = matches[0];
    const rowUpdate: Record<string, string | null> = {};
    const chapterMirror: Record<string, string | null> = {};

    for (const op of planOps) {
      const currentVal = (dbRow?.[op.field] ?? targetPlan[op.field] ?? "").trim();
      if (currentVal !== op.before.trim()) {
        throw new AppError(`第 ${op.chapterOrder} 章的「${op.label}」已变化，请重新生成方案后再应用。`, 409);
      }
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

    if (dbRow) {
      const updated = await tx.volumeChapterPlan.updateMany({
        where: { id: dbRow.id, volumeId: dbRow.volumeId, updatedAt: dbRow.updatedAt },
        data: rowUpdate,
      });
      if (updated.count !== 1) {
        throw new AppError(`第 ${first.chapterOrder} 章计划保存冲突，请重试。`, 409);
      }
    }

    if (linkedChapter && Object.keys(chapterMirror).length > 0) {
      await tx.chapter.updateMany({
        where: { id: linkedChapter.id, novelId, OR: [{ content: null }, { content: "" }] },
        data: chapterMirror,
      });
    }
  }

  const normalized = normalizeVolumeWorkspaceDocument(novelId, snapshot);
  await assertOutlineWorkspaceWrite(tx, novelId, normalized);
  snapshot.derivedOutline = normalized.derivedOutline;
  snapshot.derivedStructuredOutline = normalized.derivedStructuredOutline;
  const savedVersion = await tx.volumePlanVersion.updateMany({
    where: { id: version.id, novelId, status: "active", contentJson: version.contentJson },
    data: { contentJson: JSON.stringify(snapshot) },
  });
  if (savedVersion.count !== 1) {
    throw new AppError("卷规划版本在保存时发生变化，请刷新后重试。", 409);
  }
}

function parseJsonSafe(raw: string | null | undefined): unknown {
  if (!raw?.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function applyCharacterCreateOps(
  novelId: string,
  ops: CharacterCreateOp[],
  tx: Prisma.TransactionClient,
): Promise<string[]> {
  if (ops.length === 0) return [];
  const createdIds: string[] = [];
  for (const op of ops) {
    const name = op.name.trim();
    const existing = await tx.character.findFirst({
      where: { novelId, name },
      select: { id: true },
    });
    if (existing) {
      throw new AppError(`角色「${name}」已存在，无需重复新增。`, 409);
    }
    const created = await tx.character.create({
      data: {
        novelId,
        name,
        role: op.role.trim() || "配角",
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
  return createdIds;
}

async function applyCharacterRelationOps(
  novelId: string,
  ops: CharacterRelationOp[],
  tx: Prisma.TransactionClient,
): Promise<string[]> {
  if (ops.length === 0) return [];
  const touchedCharacterIds = new Set<string>();
  for (const op of ops) {
    const existing = op.relationId
      ? await tx.characterRelation.findFirst({ where: { id: op.relationId, novelId } })
      : await tx.characterRelation.findFirst({
        where: {
          novelId,
          OR: [
            { sourceCharacterId: op.sourceCharacterId, targetCharacterId: op.targetCharacterId },
            { sourceCharacterId: op.targetCharacterId, targetCharacterId: op.sourceCharacterId },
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
        throw new AppError(`角色关系「${op.sourceCharacterName} ↔ ${op.targetCharacterName}」保存冲突，请重试。`, 409);
      }
      touchedCharacterIds.add(existing.sourceCharacterId);
      touchedCharacterIds.add(existing.targetCharacterId);
    } else {
      await tx.characterRelation.create({
        data: {
          novelId,
          sourceCharacterId: op.sourceCharacterId,
          targetCharacterId: op.targetCharacterId,
          surfaceRelation: op.surfaceRelation.trim() || "关联人物",
          hiddenTension: op.hiddenTension.trim() || null,
          conflictSource: op.conflictSource.trim() || null,
          secretAsymmetry: op.secretAsymmetry.trim() || null,
          dynamicLabel: op.dynamicLabel.trim() || null,
          nextTurnPoint: op.nextTurnPoint.trim() || null,
        },
      });
      touchedCharacterIds.add(op.sourceCharacterId);
      touchedCharacterIds.add(op.targetCharacterId);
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
    throw new AppError("当前作品尚未绑定世界观档案，无法应用世界观或势力修改。", 409);
  }

  const rawStructured = localRow ? localRow.structuredDataJson : libraryRow!.structureJson;
  const structured = normalizeWorldStructuredData(parseJsonSafe(rawStructured));
  let nextTitle = localRow ? (localRow.title ?? "") : libraryRow!.name;
  let nextCoverSummary = localRow
    ? (localRow.coverSummary ?? "")
    : (libraryRow!.overviewSummary ?? libraryRow!.description ?? "");

  for (const op of worldOps) {
    if (op.worldId !== targetWorldId) {
      throw new AppError("世界观档案已切换，请重新生成修改方案后再应用。", 409);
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
      throw new AppError(`世界观「${op.label}」在生成方案后已变化，请重新生成方案后再应用。`, 409);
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
      throw new AppError("世界观档案已切换，请重新生成修改方案后再应用。", 409);
    }
    if (op.action === "add") {
      const name = op.name.trim();
      if (structured.forces.some(item => item.name.trim() === name)) {
        throw new AppError(`世界观中已存在势力「${name}」，无需重复新增。`, 409);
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
        throw new AppError(`找不到势力「${op.name}」，请刷新后重试。`, 409);
      }
      if (op.before !== undefined) {
        const currentBefore = formatWorldForceBeforeSummary(target);
        if (currentBefore.trim() !== op.before.trim()) {
          throw new AppError(`势力「${target.name}」在生成方案后已变化，请重新生成方案后再应用。`, 409);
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
  if (localRow) {
    const updated = await tx.novelWorld.updateMany({
      where: { id: localRow.id, novelId, updatedAt: localRow.updatedAt },
      data: {
        title: nextTitle || localRow.title,
        coverSummary: nextCoverSummary || null,
        structuredDataJson: JSON.stringify(structured),
        bindingContractJson: JSON.stringify(bindingSupport),
        ...(nextStorySliceJson !== localRow.storySliceJson ? { storySliceJson: nextStorySliceJson } : {}),
        storySliceDigest: null,
      },
    });
    if (updated.count !== 1) {
      throw new AppError("世界观档案保存冲突，请重试。", 409);
    }
  } else if (libraryRow) {
    // Fork into a book-local NovelWorld copy instead of mutating a library World that may be shared across novels.
    const existingLocalForNovel = await tx.novelWorld.findUnique({ where: { novelId } });
    if (existingLocalForNovel) {
      throw new AppError("本书已切换为独立世界观档案，请重新生成修改方案后再应用。", 409);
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
  }
}

async function assertStepBoundarySafe(
  tx: Prisma.TransactionClient,
  novelId: string,
  options?: { hasOutlineStructureOps?: boolean },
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
    where: { novelId, OR: [{ pendingManualRecovery: true }, { status: { in: ["queued", "running"] } }] },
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

async function applyStructuralOperationSet(params: {
  novelId: string;
  contractOps: BookContractOp[];
  characterOps: CharacterOp[];
  characterCreateOps: CharacterCreateOp[];
  characterRelationOps: CharacterRelationOp[];
  volumeOps: VolumeOp[];
  chapterPlanOps: ChapterPlanOp[];
  chapterPlanStructureOps: ChapterPlanStructureOp[];
  outlineRangeReplanOps: OutlineRangeReplanOp[];
  worldOps: WorldOp[];
  worldForceOps: WorldForceOp[];
  payoffLedgerOps: PayoffLedgerOp[];
  resourceLedgerOps: ResourceLedgerOp[];
  allowActiveRunStepBoundary?: boolean;
  retryableBoundaryErrors?: boolean;
}): Promise<string[]> {
  const {
    novelId,
    contractOps,
    characterOps,
    characterCreateOps,
    characterRelationOps,
    volumeOps,
    chapterPlanOps,
    chapterPlanStructureOps,
    outlineRangeReplanOps,
    worldOps,
    worldForceOps,
    payoffLedgerOps,
    resourceLedgerOps,
    allowActiveRunStepBoundary,
    retryableBoundaryErrors,
  } = params;
  let touchedCharacterIds: string[] = [];

  if (
    characterOps.length > 0
    || characterCreateOps.length > 0
    || characterRelationOps.length > 0
    || volumeOps.length > 0
    || chapterPlanOps.length > 0
    || chapterPlanStructureOps.length > 0
    || outlineRangeReplanOps.length > 0
    || worldOps.length > 0
    || worldForceOps.length > 0
    || payoffLedgerOps.length > 0
    || resourceLedgerOps.length > 0
  ) {
    touchedCharacterIds = await withSqliteRetry(() => prisma.$transaction(async tx => {
      await lockNovelForCharacterEdit(tx, novelId);
      if (allowActiveRunStepBoundary) {
        await assertStepBoundarySafe(tx, novelId, {
          hasOutlineStructureOps: chapterPlanStructureOps.length > 0 || outlineRangeReplanOps.length > 0,
        });
      } else {
        const boundary = await readCharacterEditBoundary(tx, novelId, true);
        if (boundary.reason) {
          throw retryableBoundaryErrors
            ? new RetryableBookEditBoundaryError(boundary.reason)
            : new AppError(boundary.reason, 409);
        }
      }
      const editedCharIds = await applyCharacterOps(novelId, characterOps, tx);
      const createdCharIds = await applyCharacterCreateOps(novelId, characterCreateOps, tx);
      const relationCharIds = await applyCharacterRelationOps(novelId, characterRelationOps, tx);
      await applyVolumeOps(novelId, volumeOps, tx);
      await applyChapterPlanOps(novelId, chapterPlanOps, tx);
      await applyOutlineStructureAndRangeOps(novelId, chapterPlanStructureOps, outlineRangeReplanOps, tx);
      await applyWorldMutations(novelId, worldOps, worldForceOps, tx);
      await applyPayoffLedgerOps(novelId, payoffLedgerOps, tx);
      await applyResourceLedgerOps(novelId, resourceLedgerOps, tx);
      return Array.from(new Set([...editedCharIds, ...createdCharIds, ...relationCharIds]));
    }, { isolationLevel: "Serializable" }), { label: "director.book_edit_agent.apply" });
  }

  if (contractOps.length > 0) {
    await applyBookContractOps(novelId, contractOps);
  }

  for (const characterId of touchedCharacterIds) {
    await novelEventBus.emit({ type: "character:changed", payload: { novelId, characterId } });
  }

  return touchedCharacterIds;
}

async function markTurnOperationsApplied(novelId: string, turnId: string, appliedIds: string[]): Promise<void> {
  if (appliedIds.length === 0) return;
  const scopeKey = JSON.stringify(["director-book-edit", novelId]);
  const turn = await prisma.agentConversationTurn.findFirst({
    where: { id: turnId, scopeKey, status: "completed" },
    select: { resultPayloadJson: true },
  });
  if (!turn?.resultPayloadJson) return;
  try {
    const parsed = bookEditPlanSchema.safeParse(JSON.parse(turn.resultPayloadJson));
    if (!parsed.success) return;
    const nextApplied = Array.from(new Set([...parsed.data.appliedOperationIds, ...appliedIds]));
    const nextPlan: BookEditPlan = {
      ...parsed.data,
      appliedOperationIds: nextApplied,
      status: nextApplied.length >= parsed.data.operations.length ? "applied" : "partially_applied",
    };
    await prisma.agentConversationTurn.updateMany({
      where: { id: turnId, scopeKey, status: "completed" },
      data: { resultPayloadJson: JSON.stringify(nextPlan) },
    });
  } catch {
    // Best-effort plan status mirror after queued batch drain.
  }
}

export async function executeBookEditOperations(params: {
  novelId: string;
  turnId: string;
  scopeKey: string;
  plan: BookEditPlan;
  operationIds: string[];
  mode?: "immediate" | "queue_if_busy";
}): Promise<ApplyBookEditPlanResult> {
  const { novelId, turnId, scopeKey, plan, operationIds, mode = "immediate" } = params;
  const alreadyApplied = new Set(plan.appliedOperationIds);
  const selectedOps: BookEditOperation[] = [];
  const skippedIds: string[] = [];

  for (const opId of operationIds) {
    if (alreadyApplied.has(opId)) {
      skippedIds.push(opId);
      continue;
    }
    const found = plan.operations.find(item => item.id === opId);
    if (!found) {
      throw new AppError(`找不到修改项 ${opId}。`, 400);
    }
    selectedOps.push(found);
  }

  if (selectedOps.length === 0) {
    const [directives, queuedBatches] = await Promise.all([
      readBookSteeringDirectives(novelId),
      readQueuedBookEditBatches(novelId),
    ]);
    return {
      appliedIds: [],
      skippedIds,
      queuedIds: [],
      queuedBatch: null,
      warnings: ["所选修改项此前已应用。"],
      directives,
      queuedBatches,
      plan,
    };
  }

  const contractOps = selectedOps.filter((op): op is BookContractOp => op.targetType === "book_contract");
  const characterOps = selectedOps.filter((op): op is CharacterOp => op.targetType === "character");
  const characterCreateOps = selectedOps.filter((op): op is CharacterCreateOp => op.targetType === "character_create");
  const characterRelationOps = selectedOps.filter((op): op is CharacterRelationOp => op.targetType === "character_relation");
  const volumeOps = selectedOps.filter((op): op is VolumeOp => op.targetType === "volume");
  const chapterPlanOps = selectedOps.filter((op): op is ChapterPlanOp => op.targetType === "chapter_plan");
  const chapterPlanStructureOps = selectedOps.filter((op): op is ChapterPlanStructureOp => op.targetType === "chapter_plan_structure");
  const outlineRangeReplanOps = selectedOps.filter((op): op is OutlineRangeReplanOp => op.targetType === "outline_range_replan");
  const worldOps = selectedOps.filter((op): op is WorldOp => op.targetType === "world");
  const worldForceOps = selectedOps.filter((op): op is WorldForceOp => op.targetType === "world_force");
  const payoffLedgerOps = selectedOps.filter((op): op is PayoffLedgerOp => op.targetType === "payoff_ledger");
  const resourceLedgerOps = selectedOps.filter((op): op is ResourceLedgerOp => op.targetType === "resource_ledger");
  const directiveOps = selectedOps.filter((op): op is DirectiveOp => op.targetType === "steering_directive");

  const structuralOps: BookEditOperation[] = [
    ...contractOps,
    ...characterOps,
    ...characterCreateOps,
    ...characterRelationOps,
    ...volumeOps,
    ...chapterPlanOps,
    ...chapterPlanStructureOps,
    ...outlineRangeReplanOps,
    ...worldOps,
    ...worldForceOps,
    ...payoffLedgerOps,
    ...resourceLedgerOps,
  ];

  const warnings: string[] = [];
  const appliedIds: string[] = [];
  const queuedIds: string[] = [];
  let queuedBatch: QueuedBookEditBatch | null = null;
  let queuedBatches = await readQueuedBookEditBatches(novelId);

  if (structuralOps.length > 0) {
    const boundary = await readCharacterEditBoundary(prisma, novelId, false);
    if (boundary.reason) {
      if (mode === "queue_if_busy") {
        const queued = await enqueueBookEditBatch(novelId, {
          turnId,
          summary: plan.summary,
          operations: structuralOps,
        });
        queuedBatch = queued.batch;
        queuedBatches = queued.batches;
        queuedIds.push(...structuralOps.map(op => op.id));
        warnings.push("当前自动导演正在执行步骤，所选结构修改已加入安全边界队列，将在本步完成后自动生效。");
      } else {
        throw new AppError(
          `${boundary.reason}（可选择“加入安全边界队列”在本步完成后自动生效，或先单独勾选“后续创作纠偏指令”立即生效。）`,
          409,
        );
      }
    } else {
      await applyStructuralOperationSet({
        novelId,
        contractOps,
        characterOps,
        characterCreateOps,
        characterRelationOps,
        volumeOps,
        chapterPlanOps,
        chapterPlanStructureOps,
        outlineRangeReplanOps,
        worldOps,
        worldForceOps,
        payoffLedgerOps,
        resourceLedgerOps,
      });
      appliedIds.push(...structuralOps.map(op => op.id));
    }
  }

  let directives = await readBookSteeringDirectives(novelId);
  for (const op of directiveOps) {
    if (op.action === "add") {
      const added = await addBookSteeringDirective(novelId, {
        scope: op.scope,
        title: op.title,
        content: op.content,
        sourceTurnId: turnId,
      });
      directives = added.directives;
      appliedIds.push(op.id);
    } else if (op.action === "remove" && op.directiveId) {
      try {
        directives = await removeBookSteeringDirective(novelId, op.directiveId);
      } catch {
        warnings.push(`纠偏指令「${op.title}」此前已移除。`);
      }
      appliedIds.push(op.id);
    }
  }

  const nextApplied = Array.from(new Set([...plan.appliedOperationIds, ...appliedIds]));
  const nextPlan: BookEditPlan = {
    ...plan,
    appliedOperationIds: nextApplied,
    status: nextApplied.length >= plan.operations.length
      ? "applied"
      : nextApplied.length > 0
        ? "partially_applied"
        : plan.status,
  };

  if (appliedIds.length > 0) {
    await prisma.agentConversationTurn.updateMany({
      where: { id: turnId, scopeKey, status: "completed" },
      data: { resultPayloadJson: JSON.stringify(nextPlan) },
    });
  }

  return {
    appliedIds,
    skippedIds,
    queuedIds,
    queuedBatch,
    warnings,
    directives,
    queuedBatches,
    plan: nextPlan,
  };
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
    const contractOps = batch.operations.filter((op): op is BookContractOp => op.targetType === "book_contract");
    const characterOps = batch.operations.filter((op): op is CharacterOp => op.targetType === "character");
    const characterCreateOps = batch.operations.filter((op): op is CharacterCreateOp => op.targetType === "character_create");
    const characterRelationOps = batch.operations.filter((op): op is CharacterRelationOp => op.targetType === "character_relation");
    const volumeOps = batch.operations.filter((op): op is VolumeOp => op.targetType === "volume");
    const chapterPlanOps = batch.operations.filter((op): op is ChapterPlanOp => op.targetType === "chapter_plan");
    const chapterPlanStructureOps = batch.operations.filter((op): op is ChapterPlanStructureOp => op.targetType === "chapter_plan_structure");
    const outlineRangeReplanOps = batch.operations.filter((op): op is OutlineRangeReplanOp => op.targetType === "outline_range_replan");
    const worldOps = batch.operations.filter((op): op is WorldOp => op.targetType === "world");
    const worldForceOps = batch.operations.filter((op): op is WorldForceOp => op.targetType === "world_force");
    const payoffLedgerOps = batch.operations.filter((op): op is PayoffLedgerOp => op.targetType === "payoff_ledger");
    const resourceLedgerOps = batch.operations.filter((op): op is ResourceLedgerOp => op.targetType === "resource_ledger");

    await applyStructuralOperationSet({
      novelId,
      contractOps,
      characterOps,
      characterCreateOps,
      characterRelationOps,
      volumeOps,
      chapterPlanOps,
      chapterPlanStructureOps,
      outlineRangeReplanOps,
      worldOps,
      worldForceOps,
      payoffLedgerOps,
      resourceLedgerOps,
      allowActiveRunStepBoundary: options?.allowActiveRunStepBoundary,
      retryableBoundaryErrors: true,
    });
    await markTurnOperationsApplied(novelId, batch.turnId, batch.operations.map(op => op.id));
  });
}
