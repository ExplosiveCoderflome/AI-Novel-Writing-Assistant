import { randomUUID } from "node:crypto";
import type { PrismaClient, Prisma, CharacterRenameOperation, CharacterRenameItem, RagOwnerType } from "@prisma/client";
import { characterAliases, createCharacterNameIndex } from "@ai-novel/shared/characters";
import type { CharacterRenameSelection } from "@ai-novel/shared/types/characters/rename";
import { AppError } from "../../../../../middleware/errorHandler";
import { readCharacterEditBoundary, lockNovelForCharacterEdit } from "../../../../../services/novel/characters/characterEditBoundary";
import {readForwardChapterBoundary} from "../../../../../services/novel/characters/forwardAdjustments/plans";
import { saveManualChapterContent } from "../../../../../services/novel/chapterEditor/persistence/ManualChapterStore";
import { selectedOccurrences, replaceOccurrences } from "../domain/replacement";
import {renameScanFingerprint} from "../domain/scanFingerprint";
import { renameDelegate, readRenameDocuments } from "../infrastructure/catalog";
import { projectVolumeRename, writeRenameVersion } from "../infrastructure/versions";
import { assertNoCharacterRename, assertDirectorRenameScope } from "./boundary";
import { ragConfig } from "../../../../../config/rag";
import type { UiMessage } from "@ai-novel/shared/types/api";
import {saveRenameUiMessage} from "../infrastructure/displaySnapshot";

function savedFailure(error: AppError): {error: string; errorUiMessageJson: string | null} {
  const uiMessage = error.details && typeof error.details === "object" && "uiMessage" in error.details
    ? error.details.uiMessage as UiMessage : undefined;
  return {error: error.message, errorUiMessageJson: saveRenameUiMessage(uiMessage)};
}

const leaseMs = 60_000;
const transactionOptions = {timeout: 60_000, maxWait: 10_000};
const versioned = new Set(["volumePlanVersion", "outlineProject", "outlineBinding"]);
class RenameLeaseChanged extends AppError {
  constructor() { super("本次改名执行权已有变化，请刷新记录。", 409, {uiMessage: {key: "characterRename:leaseChanged", fallback: "本次改名执行权已有变化，请刷新记录。"}}); }
}
/** Persisted rename JSON that cannot be resumed. Set releaseNovelLock when revert is also impossible. */
class CorruptRenameState extends AppError {
  readonly releaseNovelLock: boolean;
  constructor(key: "selectionCorrupt" | "aliasSnapshotCorrupt", fallback: string, releaseNovelLock = false) {
    super(fallback, 409, {uiMessage: {key: `characterRename:${key}`, fallback}});
    this.releaseNovelLock = releaseNovelLock;
  }
}

function parseOperationJson<T>(value: string, key: "selectionCorrupt" | "aliasSnapshotCorrupt", fallback: string, releaseNovelLock = false): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new CorruptRenameState(key, fallback, releaseNovelLock);
  }
}

async function queueIndexes(tx: Prisma.TransactionClient, operation: CharacterRenameOperation) {
  if (!ragConfig.enabled) return;
  const resources = await tx.characterRenameItem.findMany({where: {operationId: operation.id,
    status: {in: ["applied", "reverted"]}}, select: {model: true, entityId: true}});
  const owners: Record<string, RagOwnerType> = {novel: "novel", novelBible: "bible", character: "character",
    chapter: "chapter", chapterSummary: "chapter_summary", consistencyFact: "consistency_fact", characterTimeline: "character_timeline"};
  const jobs = new Map<string, {ownerType: RagOwnerType; ownerId: string}>();
  for (const row of [...resources, {model: "character", entityId: operation.characterId}, {model: "novel", entityId: operation.novelId}]) {
    const ownerType = owners[row.model];
    if (ownerType) jobs.set(`${ownerType}:${row.entityId}`, {ownerType, ownerId: row.entityId});
  }
  await tx.ragIndexJob.createMany({data: [...jobs.values()].map(owner => ({...owner, tenantId: ragConfig.defaultTenantId,
    jobType: "upsert", maxAttempts: ragConfig.workerMaxAttempts}))});
}

function groups(items: CharacterRenameItem[]): CharacterRenameItem[][] {
  const grouped = new Map<string, CharacterRenameItem[]>();
  for (const item of items) {
    const key = `${item.model}:${item.entityId}`;
    grouped.set(key, [...(grouped.get(key) ?? []), item]);
  }
  return [...grouped.values()].sort((a, b) => Number(versioned.has(a[0].model)) - Number(versioned.has(b[0].model)));
}

async function assertLease(tx: Prisma.TransactionClient, operation: CharacterRenameOperation, owner: string) {
  await lockNovelForCharacterEdit(tx, operation.novelId, operation.id);
  const lock = await tx.characterRenameOperation.updateMany({where: {id: operation.id, activeNovelId: operation.novelId, leaseOwner: owner},
    data: {leaseExpiresAt: new Date(Date.now() + leaseMs)}});
  if (!lock.count) throw new RenameLeaseChanged();
}

async function claim(db: PrismaClient, novelId: string, characterId: string, id: string, owner: string, reverting: boolean, selection?: CharacterRenameSelection) {
  return db.$transaction(async tx => {
    await lockNovelForCharacterEdit(tx, novelId, id);
    await assertNoCharacterRename(tx, novelId, id);
    const operation = await tx.characterRenameOperation.findFirst({where: {id, novelId, characterId}});
    if (!operation) throw new AppError("找不到本角色的改名记录。", 404, {uiMessage: {key: "characterRename:recordMissing", fallback: "找不到本角色的改名记录。"}});
    const terminal = reverting ? ["reverted", "reverted_with_conflicts"] : ["completed", "completed_with_conflicts"];
    if (terminal.includes(operation.status)) return null;
    if (!reverting && ["rolling_back", "reverted", "reverted_with_conflicts"].includes(operation.status)) throw new AppError("本次改名进入回退流程，请完成回退。", 409, {uiMessage: {key: "characterRename:finishRevert", fallback: "本次改名进入回退流程，请完成回退。"}});
    if (operation.leaseOwner && operation.leaseExpiresAt && operation.leaseExpiresAt.getTime() > Date.now()) {
      throw new AppError("本次改名正在执行，请等待结果后刷新。", 409, {uiMessage: {key: "characterRename:renameBusy", fallback: "本次改名正在执行，请等待结果后刷新。"}});
    }
    const boundary = await readCharacterEditBoundary(tx, novelId, true, id);
    if (boundary.reason) throw new AppError(boundary.reason, 409);
    if (!reverting) await assertDirectorRenameScope(tx, novelId);
    const row = await tx.character.findFirst({where: {id: characterId, novelId}});
    if (!row) throw new AppError("本书没有这个角色。", 404, {uiMessage: {key: "characterRename:characterMissing", fallback: "本书没有这个角色。"}});
    const later = reverting && operation.metadataAppliedAt ? await tx.characterRenameOperation.findFirst({where: {novelId, characterId,
      metadataAppliedAt: {gt: operation.metadataAppliedAt}, status: {notIn: ["reverted", "reverted_with_conflicts"]}}}) : null;
    if (later) throw new AppError("请按从新到旧的顺序回退本角色的姓名修改。", 409, {uiMessage: {key: "characterRename:revertNewestFirst", fallback: "请按从新到旧的顺序回退本角色的姓名修改。"}});
    if (reverting && row.name !== operation.newName && row.name !== operation.oldName) {
      throw new AppError("角色存在后续改名，请先回退最近一次姓名修改。", 409, {uiMessage: {key: "characterRename:revertLaterName", fallback: "角色存在后续改名，请先回退最近一次姓名修改。"}});
    }
    if (!reverting && operation.status === "preview" && (row.name !== operation.oldName || row.updatedAt.getTime() !== operation.oldCharacterUpdatedAt.getTime())) {
      throw new AppError("扫描后角色资料有变化，请重新扫描。", 409, {uiMessage: {key: "characterRename:profileChangedAfterScan", fallback: "扫描后角色资料有变化，请重新扫描。"}});
    }
    return tx.characterRenameOperation.update({where: {id}, data: {activeNovelId: novelId, leaseOwner: owner,
      leaseExpiresAt: new Date(Date.now() + leaseMs), status: reverting ? "rolling_back" : "applying", error: null, errorUiMessageJson: null,
      ...(operation.status === "preview" && selection ? {selectionJson: JSON.stringify(selection)} : {})}});
  }, transactionOptions);
}

async function writeGroup(tx: Prisma.TransactionClient, operation: CharacterRenameOperation,
  items: CharacterRenameItem[], reverting: boolean) {
  const first = items[0];
  // Revert restores beforeText and does not need the author selection; keep apply-only so corrupt
  // selectionJson cannot wedge both apply and revert behind the novel lock.
  const selection = reverting
    ? null
    : parseOperationJson<CharacterRenameSelection>(operation.selectionJson, "selectionCorrupt", "本次改名的确认选择已损坏，请回退后重新扫描。");
  const changes: {item: CharacterRenameItem; next: string; before: string | null}[] = [];
  for (const item of items) {
    const matches = selection ? selectedOccurrences(item, selection) : [];
    let next = reverting ? item.beforeText : replaceOccurrences(item.beforeText, operation.newName, matches);
    const before = reverting ? item.afterText : item.beforeText;
    if (item.model === "volumePlanVersion") {
      const changedRows = await tx.characterRenameItem.count({where: {operationId: operation.id,
        model: {in: ["volumePlan", "volumeChapterPlan"]}, status: reverting ? "reverted" : "applied"}});
      if (changedRows) next = await projectVolumeRename(tx, operation.novelId, next);
    }
    if (next !== before) changes.push({item, next, before});
  }
  if (!changes.length) {
    await tx.characterRenameItem.updateMany({where: {id: {in: items.map(item => item.id)}}, data: {status: reverting ? "reverted" : "excluded"}});
    return;
  }
  if (versioned.has(first.model)) {
    const written = await writeRenameVersion(tx, operation.novelId, changes[0].item, changes[0].next, reverting);
    await tx.characterRenameItem.update({where: {id: first.id}, data: {status: reverting ? "reverted" : "applied",
      ...(!reverting ? {afterText: written.content, appliedEntityId: written.entityId} : {}), error: null, errorUiMessageJson: null}});
    return;
  }
  const delegate = renameDelegate(tx, first.model);
  const expected = Object.fromEntries(changes.map(change => [change.item.field, change.before]));
  const data = Object.fromEntries(changes.map(change => [change.item.field, change.next]));
  const where = {id: first.entityId, ...expected,
    ...(!reverting && first.model !== "novel" && first.expectedUpdatedAt ? {updatedAt: first.expectedUpdatedAt} : {})};
  if (first.model === "chapter" && typeof data.content === "string") {
    const chapter = await tx.chapter.findFirst({where: {...where, novelId: operation.novelId}});
    if (!chapter) throw new AppError("本章正文或版本已有变化，已跳过。", 409, {uiMessage: {key: "characterRename:proseChanged", fallback: "本章正文或版本已有变化，已跳过。"}});
    if (chapter.authorProvenance === "human_locked") throw new AppError("本章已人工锁定，已跳过正文替换。", 409, {uiMessage: {key: "characterRename:proseLocked", fallback: "本章已人工锁定，已跳过正文替换。"}});
    await saveManualChapterContent(tx, chapter, data.content, operation.id);
    const {content: _content, ...rest} = data;
    if (Object.keys(rest).length) await tx.chapter.update({where: {id: chapter.id}, data: rest});
  } else {
    const result = await delegate.updateMany({where, data});
    if (result.count !== 1) throw new AppError("资料原文或版本已有变化，已跳过。", 409, {uiMessage: {key: "characterRename:sourceChanged", fallback: "资料原文或版本已有变化，已跳过。"}});
  }
  for (const item of items) {
    const changed = changes.find(change => change.item.id === item.id);
    await tx.characterRenameItem.update({where: {id: item.id}, data: {status: reverting ? "reverted" : changed ? "applied" : "excluded",
      ...(!reverting && changed ? {afterText: changed.next} : {}), error: null, errorUiMessageJson: null}});
  }
}

async function applyMetadata(db: PrismaClient, operation: CharacterRenameOperation, owner: string) {
  await db.$transaction(async tx => {
    await assertLease(tx, operation, owner);
    const character = await tx.character.findUniqueOrThrow({where: {id: operation.characterId}});
    if (character.name === operation.newName) return;
    if (character.name !== operation.oldName || character.updatedAt.getTime() !== operation.oldCharacterUpdatedAt.getTime()) {
      throw new AppError("角色资料有变化，请重新扫描。", 409, {uiMessage: {key: "characterRename:profileChanged", fallback: "角色资料有变化，请重新扫描。"}});
    }
    if (operation.sourceFingerprint) {
      const sources = [];
      for await (const source of readRenameDocuments(tx, operation.novelId)) sources.push(source);
      if (renameScanFingerprint(sources) !== operation.sourceFingerprint) throw new AppError("扫描后有资料或章节范围发生变化，请回退本次记录后重新扫描。", 409, {uiMessage: {key: "characterRename:scopeChanged", fallback: "扫描后有资料或章节范围发生变化，请回退本次记录后重新扫描。"}});
    }
    if (operation.mode === "story" && (await readForwardChapterBoundary(tx, operation.novelId)).next !== operation.effectiveFromChapterOrder) {
      throw new AppError("章节进度有变化，请回退本次记录后重新选择生效章节。", 409, {uiMessage: {key: "characterRename:chapterProgressChanged", fallback: "章节进度有变化，请回退本次记录后重新选择生效章节。"}});
    }
    const others = await tx.character.findMany({where: {novelId: operation.novelId, id: {not: operation.characterId}}});
    const collision = createCharacterNameIndex(others).resolve({name: operation.newName});
    if (collision.character || collision.ambiguous) throw new AppError("本书出现同名或曾用名冲突，请重新扫描。", 409, {uiMessage: {key: "characterRename:identityCollision", fallback: "本书出现同名或曾用名冲突，请重新扫描。"}});
    const pending = await tx.characterRenameItem.findMany({where: {operationId: operation.id, model: {not: "chapter"}, status: "pending"}});
    for (const group of groups(pending)) await writeGroup(tx, operation, group, false);
    const aliases = [...new Set([...characterAliases(character), operation.oldName])].filter(name => name !== operation.newName);
    await tx.character.update({where: {id: character.id}, data: {name: operation.newName, aliasesJson: JSON.stringify(aliases)}});
    if (operation.mode === "story") {
      const last = await tx.characterForwardAdjustment.findFirst({where: {characterId: character.id}, orderBy: {revision: "desc"}});
      await tx.characterForwardAdjustment.create({data: {id: operation.id, novelId: operation.novelId, characterId: character.id,
        revision: (last?.revision ?? 0) + 1, effectiveFromChapterOrder: operation.effectiveFromChapterOrder!,
        beforeJson: JSON.stringify({name: operation.oldName}), afterJson: JSON.stringify({name: operation.newName})}});
    }
    const previous = await tx.characterRenameOperation.findFirst({where: {characterId: character.id, metadataAppliedAt: {not: null}}, orderBy: {metadataAppliedAt: "desc"}});
    await tx.characterRenameOperation.update({where: {id: operation.id}, data: {metadataAppliedAt: new Date(Math.max(Date.now(), (previous?.metadataAppliedAt?.getTime() ?? 0) + 1))}});
    // RAG rebuild is queued once in the final success transaction (apply or revert).
  }, transactionOptions);
}

export async function executeRename(db: PrismaClient, novelId: string, characterId: string, id: string,
  reverting: boolean, selection?: CharacterRenameSelection): Promise<void> {
  const owner = randomUUID();
  const operation = await claim(db, novelId, characterId, id, owner, reverting, selection);
  if (!operation) return;
  try {
    if (!reverting) await applyMetadata(db, operation, owner);
    const items = await db.characterRenameItem.findMany({where: {operationId: id,
      ...(reverting ? {status: "applied"} : {model: "chapter", status: "pending"})}, orderBy: {id: "asc"}});
    for (const group of groups(items)) {
      try {
        await db.$transaction(async tx => {await assertLease(tx, operation, owner); await writeGroup(tx, operation, group, reverting);}, transactionOptions);
      } catch (error) {
        if (error instanceof RenameLeaseChanged || !(error instanceof AppError) || error.statusCode !== 409) throw error;
        await db.$transaction(async tx => {
          await assertLease(tx, operation, owner);
          await tx.characterRenameItem.updateMany({where: {operationId: id, id: {in: group.map(item => item.id)}, status: reverting ? "applied" : "pending"},
            data: {status: "conflict", ...savedFailure(error)}});
        }, transactionOptions);
      }
    }
    await db.$transaction(async tx => {
      await assertLease(tx, operation, owner);
      const conflicts = await tx.characterRenameItem.count({where: {operationId: id, status: "conflict"}});
      if (reverting) {
        const current = await tx.character.findUniqueOrThrow({where: {id: characterId}});
        if (current.name !== operation.oldName && current.name !== operation.newName) throw new AppError("角色有新的改名记录，无法覆盖。", 409, {uiMessage: {key: "characterRename:newerRecord", fallback: "角色有新的改名记录，无法覆盖。"}});
        const baseline = parseOperationJson<string[]>(operation.oldAliasesJson, "aliasSnapshotCorrupt",
          "本次改名保存的曾用名快照已损坏，请联系维护或从备份恢复后再回退。", true);
        const extras = characterAliases(current).filter(name => name !== operation.oldName && name !== operation.newName);
        const aliases = [...new Set([...baseline, ...extras, ...(conflicts ? [operation.newName] : [])])].filter(name => name !== operation.oldName);
        await tx.character.update({where: {id: characterId}, data: {name: operation.oldName, aliasesJson: JSON.stringify(aliases)}});
        if (operation.mode === "story" && current.name === operation.newName) {
          const last = await tx.characterForwardAdjustment.findFirst({where: {characterId}, orderBy: {revision: "desc"}});
          await tx.characterForwardAdjustment.create({data: {id: `${operation.id}-revert`, novelId, characterId,
            revision: (last?.revision ?? 0) + 1, effectiveFromChapterOrder: operation.effectiveFromChapterOrder!,
            beforeJson: JSON.stringify({name: operation.newName}), afterJson: JSON.stringify({name: operation.oldName})}});
        }
      }
      await queueIndexes(tx, operation);
      await tx.characterRenameOperation.update({where: {id}, data: {status: reverting
        ? conflicts ? "reverted_with_conflicts" : "reverted" : conflicts ? "completed_with_conflicts" : "completed",
        activeNovelId: null, leaseOwner: null, leaseExpiresAt: null, error: null, errorUiMessageJson: null}});
    }, transactionOptions);
  } catch (error) {
    // Ordinary interruptions keep activeNovelId so the author must resume/revert from the character page.
    // Only corrupt state that also blocks revert releases the novel lock; selectionJson corruption stays occupied for revert.
    await db.characterRenameOperation.updateMany({where: {id, leaseOwner: owner}, data: {
      status: reverting ? "rolling_back" : "partial", leaseOwner: null, leaseExpiresAt: null,
      ...(error instanceof CorruptRenameState && error.releaseNovelLock ? {activeNovelId: null} : {}),
      ...(error instanceof AppError ? savedFailure(error) : {error: "本次姓名修改中断，可从角色资料继续或回退。",
        errorUiMessageJson: saveRenameUiMessage({key: "characterRename:interrupted"})}),
    }});
    throw error;
  }
}
