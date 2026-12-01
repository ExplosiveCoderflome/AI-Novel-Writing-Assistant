import {assertNovelDirectorVersion} from "../../../../novel/director-routing";
import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { characterAliases, createCharacterNameIndex, normalizeCharacterName } from "@ai-novel/shared/characters";
import type { CharacterRenamePreviewInput } from "@ai-novel/shared/types/characters/rename";
import { AppError } from "../../../../../middleware/errorHandler";
import { readCharacterEditBoundary } from "../../../../../services/novel/characters/characterEditBoundary";
import { readForwardChapterBoundary } from "../../../../../services/novel/characters/forwardAdjustments/plans";
import {renameScanFingerprint} from "../domain/scanFingerprint";
import { nameOccurrences } from "../domain/replacement";
import { readRenameDocuments, type RenameDocument } from "../infrastructure/catalog";
import { assertNoCharacterRename, assertDirectorRenameScope } from "./boundary";

export async function previewRename(db: PrismaClient, novelId: string, characterId: string, input: CharacterRenamePreviewInput) {
  const requestHash = createHash("sha256").update(JSON.stringify([characterId, input.newName, input.mode,
    input.effectiveFromChapterOrder, input.ambiguousName])).digest("hex");
  const previous = await db.characterRenameOperation.findUnique({where: {novelId_requestId: {novelId, requestId: input.requestId}}});
  if (previous) {
    if (previous.requestHash !== requestHash) throw new AppError("这次改名请求的内容有变化，请重新扫描。", 409);
    return previous.id;
  }
  await assertNovelDirectorVersion(novelId, "v2", undefined, db);
  await assertDirectorRenameScope(db, novelId);
  await assertNoCharacterRename(db, novelId);
  const boundary = await readCharacterEditBoundary(db, novelId, false);
  if (boundary.reason) throw new AppError(boundary.reason, 409);
  const characters = await db.character.findMany({where: {novelId}});
  const character = characters.find(person => person.id === characterId);
  if (!character) throw new AppError("本书没有这个角色。", 404);
  if (normalizeCharacterName(character.name) === normalizeCharacterName(input.newName)) throw new AppError("请填写不同的新姓名。", 400);
  const others = characters.filter(person => person.id !== characterId);
  const identity = createCharacterNameIndex(others).resolve({name: input.newName});
  if (identity.character || identity.ambiguous) throw new AppError("新姓名与本书其他角色的姓名或曾用名重复，请换一个姓名。", 409);
  const warnings = others.filter(person => person.name.includes(input.newName) || input.newName.includes(person.name))
    .map(person => `新姓名与「${person.name}」存在包含关系，请核对称呼。`);
  const forward = input.mode === "story" ? await readForwardChapterBoundary(db, novelId) : null;
  if (forward && input.effectiveFromChapterOrder !== undefined && input.effectiveFromChapterOrder !== forward.next) {
    throw new AppError(`剧情内改名须从下一个未完成章节（第 ${forward.next} 章）生效。`, 409);
  }
  const documents: RenameDocument[] = [];
  let newNameExists = false;
  if (input.mode === "setting") {
    for await (const document of readRenameDocuments(db, novelId)) {
      documents.push(document);
      newNameExists ||= Object.values(document.fields).some(value => value.includes(input.newName));
    }
  }
  if (newNameExists) warnings.push("新姓名在本书的已有文本中出现，替换位置需逐条确认。");
  if (input.mode === "story") warnings.push("已有正文保留原名，后续章节按生效章号使用新名；其他人物仍可按剧情使用旧称呼。");
  const id = randomUUID();
  const items = documents.flatMap(document => Object.entries(document.fields).flatMap(([field, beforeText]) => {
    let structured = /Json$/.test(field);
    if (/^[\[{]/.test(beforeText.trim())) {
      try { JSON.parse(beforeText); structured = true; } catch { /* Narrative text can begin with a bracket. */ }
    }
    let occurrences = nameOccurrences(beforeText, {oldName: character.name, newName: input.newName,
      otherNames: others.flatMap(person => [person.name, ...characterAliases(person)]), ambiguousName: input.ambiguousName, newNameExists},
    structured);
    if (document.model === "volumePlanVersion") occurrences = occurrences.filter(match => match.path?.[0] !== "volumes");
    return occurrences.length || document.model === "volumePlanVersion" ? [{id: randomUUID(), operationId: id, model: document.model, entityId: document.id,
      field, category: document.category, title: document.title, chapterId: document.chapterId, chapterOrder: document.chapterOrder,
      beforeText, expectedUpdatedAt: document.updatedAt, occurrencesJson: JSON.stringify(occurrences)}] : [];
  }));
  try { await db.$transaction(async tx => {
    await assertNoCharacterRename(tx, novelId);
    const current = await tx.character.findFirst({where: {id: characterId, novelId, updatedAt: character.updatedAt, name: character.name}});
    if (!current) throw new AppError("角色资料在扫描期间有变化，请重新扫描。", 409);
    await tx.characterRenameOperation.create({data: {id, novelId, characterId, requestId: input.requestId, requestHash,
      sourceFingerprint: input.mode === "setting" ? renameScanFingerprint(documents) : null,
      mode: input.mode, oldName: character.name, newName: input.newName, oldAliasesJson: character.aliasesJson,
      oldCharacterUpdatedAt: character.updatedAt, effectiveFromChapterOrder: forward?.next, warningsJson: JSON.stringify(warnings)}});
    for (let offset = 0; offset < items.length; offset += 100) await tx.characterRenameItem.createMany({data: items.slice(offset, offset + 100)});
  }, {timeout: 60_000}); } catch (error) {
    const replay = await db.characterRenameOperation.findUnique({where: {novelId_requestId: {novelId, requestId: input.requestId}}}).catch(() => null);
    if (replay?.requestHash === requestHash) return replay.id;
    throw error;
  }
  return id;
}
