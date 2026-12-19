import { createCharacterNameIndex } from "@ai-novel/shared/characters";
import {z} from "zod";
import type {Prisma} from "@prisma/client";
import {characterAppearanceSchema, type CharacterAppearance, type DirectorCharacterAppearances, type DirectorNovelCharacterAppearances} from "@ai-novel/shared/types/director/characterAppearances";
import {prisma} from "../../../../db/prisma";
import {withSqliteRetry} from "../../../../db/sqliteRetry";
import {AppError} from "../../../../middleware/errorHandler";
import {buildChapterArtifactContentHash, ChapterArtifactContentVersionError, type ManualRevisionProof} from "../../runtime/artifactSync/contracts";
import {authorizeManualRevision} from "../../runtime/artifactSync/authorization";
import {assertNovelDirectorVersion, readRunExecutionEpoch} from "../../../../modules/novel/director-routing";
import {readChapterAppearancePlans} from "./planning/chapterParticipation";

export const CHARACTER_APPEARANCE_ARTIFACT = "director_v2_character_appearances:v1";
const projectionSchema = z.object({schemaVersion: z.literal(1), records: z.array(characterAppearanceSchema),
  coverage: z.enum(["recorded", "untracked"])});
type AppearanceInput = ManualRevisionProof & {novelId: string; chapterId: string; content: string; contentHash: string;
  appearances?: CharacterAppearance[]; directorRunId?: string};

/** Also used inside candidate confirmation's transaction to bind deferred first appearances. */
export async function writeCharacterAppearances(tx: Prisma.TransactionClient, input: AppearanceInput) {
  if (buildChapterArtifactContentHash(input.content) !== input.contentHash) throw new ChapterArtifactContentVersionError();
  const chapter = await tx.chapter.findFirst({where: {id: input.chapterId, novelId: input.novelId, content: input.content}, select: {id: true}});
  if (!chapter) throw new ChapterArtifactContentVersionError();
  const locked = await tx.chapter.updateMany({where: {id: input.chapterId, novelId: input.novelId, content: input.content}, data: {content: input.content}});
  if (!locked.count) throw new ChapterArtifactContentVersionError();
  const characters = await tx.character.findMany({where: {novelId: input.novelId}, select: {id: true, name: true, aliasesJson: true}});
  const records: CharacterAppearance[] = [];
  const names = createCharacterNameIndex(characters);
  let complete = input.appearances !== undefined && !await tx.characterCandidate.count({where: {
    novelId: input.novelId, sourceChapterId: input.chapterId, status: "v2_pending",
  }});
  for (const item of input.appearances ?? []) {
    const character = names.resolve({id: item.characterId, name: item.characterName}).character;
    if (!character || !input.content.replace(/\s+/g, " ").includes(item.evidence.replace(/\s+/g, " ").trim())) {
      complete = false;
      continue;
    }
    if (!records.some(r => r.characterId === character.id && r.kind === item.kind)) records.push({...item, characterId: character.id});
  }
  const identity = {novelId: input.novelId, chapterId: input.chapterId, contentHash: input.contentHash,
    artifactType: CHARACTER_APPEARANCE_ARTIFACT, syncMode: "director_v2"};
  const data = {status: "succeeded", metadataJson: JSON.stringify({schemaVersion: 1, records, coverage: complete ? "recorded" : "untracked"})};
  await tx.chapterArtifactSyncCheckpoint.upsert({where: {novelId_chapterId_contentHash_artifactType_syncMode: identity},
    create: {...identity, ...data}, update: data});
}

export class CharacterAppearanceService {
  async applyFinalChapter(input: AppearanceInput) {
    await withSqliteRetry(() => prisma.$transaction(async tx => {
      if (await authorizeManualRevision(tx, input)) {
        await writeCharacterAppearances(tx, input);
        return;
      }
      if (!input.directorRunId) throw new AppError("角色出场回填缺少本次创作归属。", 409, { uiMessage: { key: "serviceErrors:characterAppearancesLackALinkToThisRun" } });
      const run = await tx.directorNextRun.findFirst({where: {id: input.directorRunId, novelId: input.novelId}});
      if (!run) throw new AppError("角色出场记录不属于本次创作。", 409, { uiMessage: { key: "serviceErrors:theAppearanceRecordDoesntBelongToThisRun" } });
      const epoch = readRunExecutionEpoch(run.contractJson);
      const lock = await tx.novel.updateMany({where: {id: input.novelId, directorEpoch: epoch}, data: {directorEpoch: {increment: 0}}});
      if (!lock.count) throw new AppError("本书创作归属已变化。", 409, { uiMessage: { key: "serviceErrors:theRunAssignmentForThisBookChanged" } });
      await assertNovelDirectorVersion(input.novelId, "v2", epoch, tx);
      const current = await tx.directorNextRun.findFirst({where: {novelId: input.novelId}, orderBy: [{createdAt:"desc"},{id:"desc"}], select:{id:true}});
      if (current?.id !== run.id) throw new AppError("本次创作已被后续批次替换，不能回填角色出场记录。", 409, { uiMessage: { key: "serviceErrors:aLaterBatchReplacedThisRunCharacterAppearancesCantBe" } });
      const control = await tx.directorNextRunControl.findUnique({where: {runId: run.id}});
      if (!control || !["queued", "running"].includes(control.status)) throw new AppError("本次创作已停止，不能回填角色出场记录。", 409, { uiMessage: { key: "serviceErrors:thisRunStoppedCharacterAppearancesCantBeUpdated" } });
      const active = await tx.directorNextRunControl.updateMany({where: {runId: run.id, status: control.status, version: control.version}, data: {version: {increment: 0}}});
      if (!active.count) throw new AppError("本次创作状态已变化。", 409, { uiMessage: { key: "serviceErrors:theWritingRunStatusChanged" } });
      await writeCharacterAppearances(tx, input);
    }), {label: "director_v2.character_appearances"});
  }

  async read(novelId: string, characterId: string): Promise<DirectorCharacterAppearances> {
    await assertNovelDirectorVersion(novelId, "v2");
    const character = await prisma.character.findFirst({where: {id: characterId, novelId}, select: {id: true, name: true, aliasesJson: true}});
    if (!character) throw new AppError("本书没有这个角色。", 404, { uiMessage: { key: "serviceErrors:thisCharacterIsntInTheBook" } });
    const chapters = await this.readChapters(novelId, [character]);
    return {novelId, characterId, chapters: chapters.map(({plannedCharacterIds, ...chapter}) => ({
      ...chapter, planned: plannedCharacterIds.includes(characterId),
    }))};
  }

  async readNovel(novelId: string): Promise<DirectorNovelCharacterAppearances> {
    await assertNovelDirectorVersion(novelId, "v2");
    const characters = await prisma.character.findMany({where: {novelId}, select: {id: true, name: true, aliasesJson: true}});
    return {novelId, chapters: await this.readChapters(novelId, characters)};
  }

  private async readChapters(novelId: string, characters: Array<{id: string; name: string; aliasesJson?: string}>): Promise<DirectorNovelCharacterAppearances["chapters"]> {
    const [chapters, rows, {participants, initialPlans}] = await Promise.all([
      prisma.chapter.findMany({where: {novelId}, orderBy: {order: "asc"}, select: {id: true, title: true, order: true, content: true}}),
      prisma.chapterArtifactSyncCheckpoint.findMany({where: {novelId, artifactType: CHARACTER_APPEARANCE_ARTIFACT, syncMode: "director_v2", status: "succeeded"},
        select: {chapterId: true, contentHash: true, metadataJson: true}}),
      readChapterAppearancePlans(novelId, prisma),
    ]);
    const projections = new Map(rows.map(row => [`${row.chapterId}:${row.contentHash}`, row]));
    const characterIds = new Set(characters.map(character => character.id));
    const nameIndex = createCharacterNameIndex(characters);
    return chapters.map(chapter => {
      const row = projections.get(`${chapter.id}:${buildChapterArtifactContentHash(chapter.content ?? "")}`);
      let projection: z.infer<typeof projectionSchema> | null = null;
      if (row) {try {projection = projectionSchema.parse(JSON.parse(row.metadataJson ?? "null"));} catch {/* Historical invalid records remain untracked. */}}
      return {chapterId: chapter.id, chapterOrder: chapter.order, chapterTitle: chapter.title,
        plannedCharacterIds: participants.has(chapter.id)
          ? [...new Set((participants.get(chapter.id)?.names ?? []).flatMap(name => {
            const character = nameIndex.get(name);
            return character ? [character.id] : [];
          }))]
          : (initialPlans.get(chapter.order) ?? []).filter(id=>characterIds.has(id)),
        ...(participants.has(chapter.id) ? {planSource:"task" as const} : initialPlans.has(chapter.order) ? {planSource:"initial" as const} : {}),
        coverage: chapter.content?.trim() ? projection?.coverage ?? "untracked" : "unwritten",
        events: (projection?.records ?? []).filter(r => characterIds.has(r.characterId)),
      };
    });
  }
}

export const characterAppearanceService = new CharacterAppearanceService();
