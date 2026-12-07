import type { ManuscriptUnit } from "@prisma/client";
import { supersedeChapterTimeline } from "../../../timeline/persistence/chapterVersion";
import type { ManuscriptDb } from "./ManuscriptWorkspaceService";

export interface ManuscriptMergeUndo {
  keeperUnitId: string;
  title: string;
  content: string | null;
  participants: string[];
  beforeWorkingRevisionId: string | null;
  afterWorkingRevisionId: string | null;
  afterHash: string;
}

/** Keep chapter IDs and avoid transient collisions on the unique novel/chapter order. */
export async function writeManuscriptChapterOrders(
  tx: ManuscriptDb, units: ManuscriptUnit[], orders: ReadonlyMap<string, number>,
): Promise<void> {
  for (const [index, unit] of units.entries()) {
    const temporaryOrder = -2000000 - index;
    await tx.manuscriptUnit.update({ where: { id: unit.id }, data: { displayOrder: temporaryOrder } });
    await tx.chapter.update({ where: { id: unit.chapterId! }, data: { order: temporaryOrder } });
  }
  for (const unit of units) {
    const order = orders.get(unit.id)!;
    await tx.manuscriptUnit.update({ where: { id: unit.id }, data: { displayOrder: order } });
    await tx.chapter.update({ where: { id: unit.chapterId! }, data: { order } });
  }
}

export async function invalidateManuscriptStructure(
  tx: ManuscriptDb, projectId: string, novelId: string, affectedChapterIds: string[], exceptProposalId?: string,
): Promise<void> {
  await tx.chapterArtifactSyncCheckpoint.updateMany({
    where: { novelId, chapterId: { in: affectedChapterIds }, status: { in: ["pending", "running", "succeeded", "failed"] } },
    data: { status: "superseded" },
  });
  for (const chapterId of affectedChapterIds) await supersedeChapterTimeline(tx, { novelId, chapterId });
  await tx.manuscriptRevisionProposal.updateMany({
    where: { projectId, status: { in: ["pending", "generating"] }, ...(exceptProposalId ? { id: { not: exceptProposalId } } : {}) },
    data: { status: "stale" },
  });
}
