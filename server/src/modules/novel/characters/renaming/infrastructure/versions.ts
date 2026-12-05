import { randomUUID } from "node:crypto";
import type { Prisma, CharacterRenameItem } from "@prisma/client";
import { AppError } from "../../../../../middleware/errorHandler";
import { readRenamedOutline } from "./catalog";

function parseVolumeJson<T>(value: string, key: "volumeContentCorrupt" | "volumeFieldCorrupt", fallback: string): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new AppError(fallback, 409, {uiMessage: {key: `characterRename:${key}`, fallback}});
  }
}

/** Copies the selected row results into their version projection, so chapter/category exclusions cannot diverge. */
export async function projectVolumeRename(tx: Prisma.TransactionClient, novelId: string, content: string): Promise<string> {
  const document = parseVolumeJson<{volumes?: Array<Record<string, unknown> & {id: string; chapters?: Array<Record<string, unknown> & {id: string}>}>}>(
    content, "volumeContentCorrupt", "卷规划内容已损坏，请重新扫描后再改名。");
  const volumes = await tx.volumePlan.findMany({where: {novelId}, include: {chapters: true}});
  function merge(snapshot: Record<string, unknown>, row: Record<string, unknown>) {
    for (const key of Object.keys(snapshot)) {
      if (["id", "novelId", "volumeId", "chapterId", "createdAt", "updatedAt", "sourceVersionId", "chapters"].includes(key)) continue;
      if (row[key] !== undefined) snapshot[key] = row[key];
      else if (typeof row[`${key}Json`] === "string") {
        snapshot[key] = parseVolumeJson(row[`${key}Json`] as string, "volumeFieldCorrupt", "卷规划字段已损坏，请重新扫描后再改名。");
      }
    }
  }
  for (const volume of document.volumes ?? []) {
    const row = volumes.find(value => value.id === volume.id);
    if (!row) throw new AppError("卷规划归属有变化，请重新扫描。", 409, {uiMessage: {key: "characterRename:volumeOwnerChanged", fallback: "卷规划归属有变化，请重新扫描。"}});
    merge(volume, row);
    for (const chapter of volume.chapters ?? []) {
      const plan = row.chapters.find(value => value.id === chapter.id);
      if (!plan) throw new AppError("章节规划归属有变化，请重新扫描。", 409, {uiMessage: {key: "characterRename:chapterOwnerChanged", fallback: "章节规划归属有变化，请重新扫描。"}});
      merge(chapter, plan);
    }
  }
  return JSON.stringify(document);
}

function equivalentVersion(actual: string, expected: string | null): boolean {
  if (!expected) return false;
  const normalize = (value: string) => {
    let document: {activeVersionId?: unknown; volumes?: Array<{sourceVersionId?: unknown}>};
    try {
      document = JSON.parse(value);
    } catch {
      // Malformed JSON is treated as a version mismatch so callers surface the existing 409 path.
      return null;
    }
    delete document.activeVersionId;
    for (const volume of document.volumes ?? []) delete volume.sourceVersionId;
    return JSON.stringify(document);
  };
  const left = normalize(actual);
  const right = normalize(expected);
  return left !== null && right !== null && left === right;
}

/** Current source documents advance by revision. Original source revisions keep their identity and checksum. */
export async function writeRenameVersion(tx: Prisma.TransactionClient, novelId: string,
  item: CharacterRenameItem, content: string, reverting: boolean): Promise<{entityId: string; content: string}> {
  const expected = reverting ? item.afterText : item.beforeText;
  if (item.model === "outlineBinding") {
    const binding = await tx.outlineBookBinding.findFirst({where: {id: item.entityId, novelId}});
    if (!binding) throw new AppError("本书大纲采用关系已有变化。", 409, {uiMessage: {key: "characterRename:outlineBindingChanged", fallback: "本书大纲采用关系已有变化。"}});
    const source = await tx.outlineRevision.findUniqueOrThrow({where: {id: binding.revisionId}});
    if (await readRenamedOutline(tx, binding.id, source.documentJson) !== expected) throw new AppError("本书采用的大纲已有变化。", 409, {uiMessage: {key: "characterRename:adoptedOutlineChanged", fallback: "本书采用的大纲已有变化。"}});
    return {entityId: binding.id, content};
  }
  if (item.model === "outlineProject") {
    const project = await tx.outlineProject.findFirst({where: {id: item.entityId, boundNovelId: novelId}});
    const current = project?.currentRevisionId ? await tx.outlineRevision.findUnique({where: {id: project.currentRevisionId}}) : null;
    if (!project || current?.documentJson !== expected) throw new AppError("大纲已有新的修改，请重新核对。", 409, {uiMessage: {key: "characterRename:outlineChanged", fallback: "大纲已有新的修改，请重新核对。"}});
    const revision = await tx.outlineRevision.create({data: {id: randomUUID(), projectId: project.id,
      version: project.currentVersion + 1, parentRevisionId: project.currentRevisionId, documentJson: content,
      sourceType: "character_rename", diffSummary: reverting ? "回退角色姓名修改" : "角色姓名修改"}});
    const written = await tx.outlineProject.updateMany({where: {id: project.id, currentVersion: project.currentVersion,
      currentRevisionId: project.currentRevisionId}, data: {currentVersion: revision.version, currentRevisionId: revision.id}});
    if (!written.count) throw new AppError("大纲版本已有变化。", 409, {uiMessage: {key: "characterRename:outlineVersionChanged", fallback: "大纲版本已有变化。"}});
    return {entityId: revision.id, content};
  }
  const current = await tx.volumePlanVersion.findFirst({where: {novelId, status: "active"}, orderBy: {version: "desc"}});
  if (!current || !equivalentVersion(current.contentJson, expected)) throw new AppError("卷规划已有新的修改，请重新核对。", 409, {uiMessage: {key: "characterRename:volumeChanged", fallback: "卷规划已有新的修改，请重新核对。"}});
  const latest = await tx.volumePlanVersion.findFirst({where: {novelId}, orderBy: {version: "desc"}});
  const id = randomUUID();
  const document = parseVolumeJson<Record<string, unknown> & {volumes?: Array<Record<string, unknown> & {id: string}>}>(
    content, "volumeContentCorrupt", "卷规划内容已损坏，请重新扫描后再改名。");
  document.activeVersionId = id;
  for (const volume of document.volumes ?? []) volume.sourceVersionId = id;
  const nextContent = JSON.stringify(document);
  await tx.volumePlanVersion.updateMany({where: {id: current.id, status: "active", contentJson: current.contentJson}, data: {status: "frozen"}});
  await tx.volumePlanVersion.create({data: {id, novelId, version: (latest?.version ?? 0) + 1, status: "active", contentJson: nextContent,
    diffSummary: reverting ? "回退角色姓名修改" : "角色姓名修改"}});
  await tx.volumePlan.updateMany({where: {novelId, id: {in: (document.volumes ?? []).map((volume: {id: string}) => volume.id)}}, data: {sourceVersionId: id}});
  return {entityId: id, content: nextContent};
}
