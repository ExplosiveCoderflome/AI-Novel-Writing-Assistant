import type { Prisma } from "@prisma/client";
import type { VolumeChapterPlan, VolumePlanDocument } from "@ai-novel/shared/types/novel";
import type { OutlineBookMapping } from "@ai-novel/shared/types/outlineOpenBook";
import { normalizeVolumeWorkspaceDocument } from "../volumeWorkspaceDocument";

export type PageContractDb = Pick<Prisma.TransactionClient,
  "volumePlanVersion" | "outlineBookBinding" | "directorNextArtifact">;

/** Adoption of an outline chapter, or an assisted director approval, owns confirmation.
 * An active version alone is not approval (notably in unbound full-book autopilot).
 */
export async function readPageChapterConfirmation(db: PageContractDb, novelId: string) {
  const binding = await db.outlineBookBinding.findUnique({where: {novelId}, select: {mappingJson: true}});
  const mapping = binding ? JSON.parse(binding.mappingJson) as OutlineBookMapping : null;
  const approvals = await db.directorNextArtifact.findMany({
    where: {novelId, type: "chapter_task_sheet", producedByRun: {driver: "assisted"}},
    orderBy: {version: "desc"},
    select: {scope: true, status: true, producedByRun: {select: {contractJson: true}}},
  });
  const scopes = new Set<string>();
  const ranges: {chapterRange?: {from: number; to: number}; launchInput?: {targetVolumeId?: string}}[] = [];
  for (const approval of approvals) {
    if (scopes.has(approval.scope)) continue;
    scopes.add(approval.scope);
    if (!["confirmed", "user_edited"].includes(approval.status)) continue;
    const contract = JSON.parse(approval.producedByRun!.contractJson) as {
      chapterRange?: {from: number; to: number}; launchInput?: {targetVolumeId?: string};
    };
    ranges.push(contract);
  }
  return (plan: VolumeChapterPlan) => Boolean(mapping?.chapters.some(item => item.planId === plan.id
    && item.chapterId === plan.chapterId && item.chapterOrder === plan.chapterOrder && item.volumeId === plan.volumeId)
    || ranges.some(contract => contract.chapterRange && plan.chapterOrder >= contract.chapterRange.from
      && plan.chapterOrder <= contract.chapterRange.to
      && (!contract.launchInput?.targetVolumeId || plan.volumeId === contract.launchInput.targetVolumeId)));
}

export async function isConfirmedPageChapter(db: PageContractDb, novelId: string, plan: VolumeChapterPlan) {
  return (await readPageChapterConfirmation(db, novelId))(plan);
}

export function findPageChapter(document: VolumePlanDocument, chapterId: string) {
  const matches = document.volumes.flatMap(volume => volume.chapters).filter(plan => plan.chapterId === chapterId);
  if (matches.length > 1) throw new Error("本章对应多个卷章细纲，请返回章节规划核对。");
  return matches[0] ?? null;
}

export async function readPageChapterSource(db: PageContractDb, novelId: string, chapterId: string) {
  const version = await db.volumePlanVersion.findFirst({where: {novelId, status: "active"}, orderBy: {version: "desc"}});
  if (!version) return null;
  const document = normalizeVolumeWorkspaceDocument(novelId, version.contentJson, {activeVersionId: version.id, source: "volume"});
  const plan = findPageChapter(document, chapterId);
  return plan ? {plan, versionId: version.id, versionContent: version.contentJson, confirmed: await isConfirmedPageChapter(db, novelId, plan)} : null;
}

export async function readConfirmedPageChapter(db: PageContractDb, novelId: string, chapterId: string) {
  const source = await readPageChapterSource(db, novelId, chapterId);
  return source?.confirmed ? source.plan : null;
}
