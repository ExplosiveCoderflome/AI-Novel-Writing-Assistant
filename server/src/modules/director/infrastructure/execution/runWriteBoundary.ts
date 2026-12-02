import type {Prisma} from "@prisma/client";

/** Transaction-local write permission; adapters must reject an occupied novel. */
export type RunWriteBoundary = (novelId: string, tx: Prisma.TransactionClient) => Promise<void>;

/** Standalone repositories still fail closed on the persisted rename lock. */
export const assertRunWriteBoundary: RunWriteBoundary = async (novelId, tx) => {
  const active = await tx.characterRenameOperation.findUnique({where: {activeNovelId: novelId},
    select: {id: true, oldName: true, newName: true}});
  if (active) throw Object.assign(new Error(`角色「${active.oldName} → ${active.newName}」的改名尚未结束，请打开该角色资料，完成或回退后继续创作。`), {statusCode: 409});
};
