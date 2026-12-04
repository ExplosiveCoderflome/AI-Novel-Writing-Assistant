import {characterRenameSelection} from "@ai-novel/shared/types/characters/rename";
import {selectedOccurrences} from "../domain/replacement";
import type { PrismaClient } from "@prisma/client";
import type { CharacterRenamePage, CharacterRenameOperation, CharacterRenameOccurrence } from "@ai-novel/shared/types/characters/rename";
import { AppError } from "../../../../../middleware/errorHandler";
import {readRenameUiMessage, readRenameWarningMessages} from "../infrastructure/displaySnapshot";

export async function readRename(db: PrismaClient, novelId: string, characterId: string, id: string, cursor?: string): Promise<CharacterRenamePage> {
  const operation = await db.characterRenameOperation.findFirst({where: {id, novelId, characterId}});
  if (!operation) throw new AppError("找不到本角色的改名记录。", 404, {uiMessage: {key: "characterRename:recordMissing", fallback: "找不到本角色的改名记录。"}});
  const [items, rows] = await Promise.all([
    db.characterRenameItem.findMany({where: {operationId: id}, orderBy: {id: "asc"}, take: 101,
      ...(cursor ? {cursor: {id: cursor}, skip: 1} : {})}),
    db.characterRenameItem.findMany({where: {operationId: id}, select: {id: true, category: true, chapterId: true, status: true, occurrencesJson: true}}),
  ]);
  const selection = characterRenameSelection.parse(JSON.parse(operation.selectionJson));
  const counts = {total: rows.length, occurrences: 0, ambiguous: 0, applied: 0, conflicts: 0, excluded: 0, replaced: 0, remaining: 0};
  for (const row of rows) {
    const occurrences = JSON.parse(row.occurrencesJson) as CharacterRenameOccurrence[];
    counts.occurrences += occurrences.length;
    counts.ambiguous += occurrences.filter(match => match.ambiguous).length;
    if (row.status === "applied") {counts.applied++; counts.replaced += selectedOccurrences(row, selection).length;}
    if (row.status === "conflict") counts.conflicts++;
    if (row.status === "excluded") counts.excluded++;
  }
  counts.remaining = counts.occurrences - counts.replaced;
  return {
    operation: {id, novelId, characterId, mode: operation.mode as CharacterRenameOperation["mode"], oldName: operation.oldName, newName: operation.newName,
      effectiveFromChapterOrder: operation.effectiveFromChapterOrder, status: operation.status as CharacterRenameOperation["status"],
      warnings: JSON.parse(operation.warningsJson), warningUiMessages: readRenameWarningMessages(operation.warningUiMessagesJson), selection, counts,
      error: operation.error, errorUiMessage: readRenameUiMessage(operation.errorUiMessageJson), createdAt: operation.createdAt.toISOString()},
    items: items.slice(0, 100).map(item => ({id: item.id, category: item.category, title: item.title,
      titleUiMessage: readRenameUiMessage(item.titleUiMessageJson), field: item.field,
      chapterId: item.chapterId, chapterOrder: item.chapterOrder, status: item.status,
      occurrences: JSON.parse(item.occurrencesJson), error: item.error, errorUiMessage: readRenameUiMessage(item.errorUiMessageJson)})),
    nextCursor: items.length > 100 ? items[99].id : null,
  };
}
