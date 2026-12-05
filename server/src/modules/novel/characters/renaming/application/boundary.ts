import type { Prisma } from "@prisma/client";
import { AppError } from "../../../../../middleware/errorHandler";

export async function characterRenameBoundary(db: Prisma.TransactionClient, novelId: string, operationId?: string): Promise<string | null> {
  const active = await db.characterRenameOperation.findUnique({where: {activeNovelId: novelId}, select: {id: true, oldName: true, newName: true}});
  return active && active.id !== operationId ? `角色「${active.oldName} → ${active.newName}」的改名尚未结束，请打开该角色资料，完成或回退后继续创作。` : null;
}
export async function assertNoCharacterRename(db: Prisma.TransactionClient, novelId: string, operationId?: string) {
  const reason = await characterRenameBoundary(db, novelId, operationId);
  if (reason) throw new AppError(reason, 409);
}

/** Manuscript copies own separate text, revisions and chapter order; base-book replacement cannot cover them. */
export async function assertDirectorRenameScope(db: Prisma.TransactionClient, novelId: string) {
  if (await db.manuscriptProject.findUnique({where: {novelId}, select: {id: true}})) {
    throw new AppError("这本小说使用原稿修订工作区，姓名修改暂不支持同步修订副本，请保留当前姓名。", 409, {uiMessage: {key: "characterRename:revisionUnsupported", fallback: "这本小说使用原稿修订工作区，姓名修改暂不支持同步修订副本，请保留当前姓名。"}});
  }
}
