import type { Prisma } from "@prisma/client";
import {
  characterProfileDraftSchema, characterProfileFields, type CharacterProfileSave, type CharacterProfileWorkspace,
} from "@ai-novel/shared/types/director/characterProfile";
import { prisma } from "../../../../db/prisma";
import { withSqliteRetry } from "../../../../db/sqliteRetry";
import { ragConfig } from "../../../../config/rag";
import { novelEventBus } from "../../../../events/publisher";
import { AppError } from "../../../../middleware/errorHandler";
import { assertNovelDirectorVersion } from "../../../../modules/novel/director-routing";
import { lockNovelForCharacterEdit, readCharacterEditBoundary } from "../../../../services/novel/characters/characterEditBoundary";

const staleProfile = "角色资料有更新，请重新打开编辑窗口再保存。";
const protectedName = "请通过姓名旁的「修改姓名」核对影响范围并确认改名。";

const selection = {
  name: true, role: true, storyFunction: true, personality: true, background: true, outerGoal: true,
  innerNeed: true, fear: true, secret: true, moralLine: true, appearance: true, voiceTexture: true, updatedAt: true,
} as const;

async function readRenameBoundary(_db: Prisma.TransactionClient, _novelId: string) { return protectedName; }

export async function readCharacterProfile(db: Prisma.TransactionClient, novelId: string, characterId: string, lock = false) {
  if (lock) await lockNovelForCharacterEdit(db, novelId);
  await assertNovelDirectorVersion(novelId, "v2", undefined, db);
  const [character, boundary, renameBlockedReason] = await Promise.all([
    db.character.findFirst({where: {id: characterId, novelId}, select: selection}),
    readCharacterEditBoundary(db, novelId, lock),
    readRenameBoundary(db, novelId),
  ]);
  if (!character) throw new AppError("本书没有这个角色。", 404, { uiMessage: { key: "serviceErrors:thisCharacterIsntInTheBook" } });
  const workspace: CharacterProfileWorkspace = {
    fields: characterProfileDraftSchema.parse(Object.fromEntries(characterProfileFields.map(field => [field, character[field] ?? ""]))),
    editBlockedReason: boundary.reason,
    renameBlockedReason,
  };
  return {workspace, runId: boundary.run?.runId, updatedAt: character.updatedAt};
}

export async function saveCharacterProfile(novelId: string, characterId: string, {changes}: CharacterProfileSave) {
  const saved = await withSqliteRetry(() => prisma.$transaction(async tx => {
    const {workspace, updatedAt} = await readCharacterProfile(tx, novelId, characterId, true);
    if (workspace.editBlockedReason) throw new AppError(workspace.editBlockedReason, 409);
    if (changes.some(({field, before}) => workspace.fields[field] !== before)) throw new AppError(staleProfile, 409);
    const nextName = changes.find(change => change.field === "name")?.after;
    if (nextName !== undefined) {
      if (workspace.renameBlockedReason) throw new AppError(workspace.renameBlockedReason, 409);
      const existing = await tx.character.findFirst({where: {novelId, name: nextName, id: {not: characterId}}, select: {id: true}});
      if (existing) throw new AppError("本书已有同名角色，请换一个姓名。", 409, { uiMessage: { key: "serviceErrors:thisBookAlreadyHasACharacterWithThatNameChoose" } });
    }
    const data = Object.fromEntries(changes.map(({field, after}) => [field, after || null]));
    // Match original field values as well as the row timestamp, including two saves in the same millisecond.
    const originals = changes.map(({field, before}) => (before ? {[field]: before} : {OR: [{[field]: null}, {[field]: ""}]}));
    const updated = await tx.character.updateMany({where: {id: characterId, novelId, updatedAt, AND: originals}, data});
    if (updated.count !== 1) throw new AppError(staleProfile, 409);
    if (ragConfig.enabled) await tx.ragIndexJob.create({data: {
      tenantId: ragConfig.defaultTenantId, jobType: "upsert", ownerType: "character", ownerId: characterId, maxAttempts: ragConfig.workerMaxAttempts,
    }});
    return {...workspace, fields: {...workspace.fields, ...Object.fromEntries(changes.map(({field, after}) => [field, after]))}};
  }, {isolationLevel: "Serializable"}), {label: "director.character_profile"});
  await novelEventBus.emit({type: "character:changed", payload: {novelId, characterId}});
  return saved;
}
