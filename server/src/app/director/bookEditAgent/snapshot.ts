import type { PrismaClient } from "@prisma/client";
import type {
  BookEditChapterPlanField,
  BookEditCharacterField,
  BookEditContractField,
  BookEditVolumeField,
  BookEditWorldField,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { formatScopedRedLinesForBookEdit, parseScopedRedLines } from "@ai-novel/shared/types/bookContractRedLines";
import { normalizeWritingLanguage, type VolumePlanDocument } from "@ai-novel/shared/types/novel";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { readPreservedChapterFields } from "../../../modules/planning/outline/openBook/domain/protection";
import { normalizeVolumeWorkspaceDocument } from "../../../services/novel/volume/volumeWorkspaceDocument";
import { normalizeWorldStructuredData } from "../../../services/world/worldStructure";
import { extractBookEditCrossStageContext } from "./executors/worldCrossStageContext";
import { directorVolumeChapterPlanFilter } from "../planning";
import { fingerprintOutlineChapterReplacement } from "./executors/outlineRangeExecutor";
import { readBookSteeringDirectives } from "./steeringDirectives";
import { novelContextReader } from "../../../services/novel/context";
import {
  fingerprintBookEditProse,
  formatCharacterRelationBeforeSummary,
  formatWorldForceBeforeSummary,
} from "./snapshotFormatters";
import type { BookEditSnapshot } from "./snapshot/contracts";

export type { BookEditSnapshot } from "./snapshot/contracts";
export { renderBookEditSnapshotText } from "./snapshot/projection";
export { resolveRawOutputToBookEditPlan } from "./snapshot/planResolver";
export {
  fingerprintBookEditProse,
  formatCharacterRelationBeforeSummary,
  formatWorldForceBeforeSummary,
};

function parseRedLines(json: string | null | undefined): string {
  return formatScopedRedLinesForBookEdit(parseScopedRedLines(json, 20));
}

function cleanStr(value: string | null | undefined): string {
  return (value ?? "").trim();
}

export async function loadBookEditSnapshot(
  novelId: string,
  db: PrismaClient = prisma,
): Promise<BookEditSnapshot> {
  const novel = await db.novel.findUnique({
    where: { id: novelId },
    include: {
      bookContract: true,
      storyMacroPlan: { select: { decompositionJson: true, constraintEngineJson: true, stateJson: true } },
      novelWorld: true,
      world: true,
      characters: { orderBy: { createdAt: "asc" } },
      chapters: {
        orderBy: { order: "asc" },
        select: { id: true, order: true, title: true, content: true, taskSheet: true, mustAvoid: true },
      },
      volumePlans: {
        where: directorVolumeChapterPlanFilter(novelId),
        orderBy: { sortOrder: "asc" },
        include: {
          chapters: { orderBy: { chapterOrder: "asc" } },
        },
      },
    },
  });
  if (!novel) throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });

  const [version, directives, relationRows, payoffRows, totalPayoffCount, resourceRows, totalResourceCount, outlineBinding, preservedFieldsMap] = await Promise.all([
    db.volumePlanVersion.findFirst({
      where: { novelId, status: "active" },
      orderBy: { version: "desc" },
      select: { id: true, contentJson: true },
    }),
    readBookSteeringDirectives(novelId, db),
    db.characterRelation.findMany({
      where: { novelId },
      include: {
        sourceCharacter: { select: { name: true } },
        targetCharacter: { select: { name: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    db.payoffLedgerItem.findMany({
      where: { novelId },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: 100,
    }),
    db.payoffLedgerItem.count({ where: { novelId } }),
    db.characterResourceLedgerItem.findMany({
      where: { novelId },
      include: {
        holderCharacter: { select: { id: true, name: true } },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: 100,
    }),
    db.characterResourceLedgerItem.count({ where: { novelId } }),
    db.outlineBookBinding?.findUnique({
      where: { novelId },
      select: { id: true },
    }) ?? Promise.resolve(null),
    db.outlineBookBinding ? readPreservedChapterFields(db, novelId) : Promise.resolve(new Map<string, ReadonlySet<string>>()),
  ]);

  const doc: VolumePlanDocument = normalizeVolumeWorkspaceDocument(
    novelId,
    version?.contentJson ?? { volumes: novel.volumePlans },
    { source: novel.volumePlans.length ? "volume" : "empty" },
  );

  const chapterByOrder = new Map(novel.chapters.map(ch => [ch.order, ch]));
  const chapterById = new Map(novel.chapters.map(ch => [ch.id, ch]));

  const bookContract: Record<BookEditContractField, string> | null = novel.bookContract
    ? {
      readingPromise: novel.bookContract.readingPromise ?? "",
      protagonistFantasy: novel.bookContract.protagonistFantasy ?? "",
      coreSellingPoint: novel.bookContract.coreSellingPoint ?? "",
      chapter3Payoff: novel.bookContract.chapter3Payoff ?? "",
      chapter10Payoff: novel.bookContract.chapter10Payoff ?? "",
      chapter30Payoff: novel.bookContract.chapter30Payoff ?? "",
      escalationLadder: novel.bookContract.escalationLadder ?? "",
      relationshipMainline: novel.bookContract.relationshipMainline ?? "",
      absoluteRedLines: parseRedLines(novel.bookContract.absoluteRedLinesJson),
    }
    : null;

  const characters = novel.characters.map(character => ({
    id: character.id,
    name: character.name,
    fields: {
      role: character.role ?? "",
      castRole: character.castRole ?? "",
      gender: character.gender ?? "",
      relationToProtagonist: character.relationToProtagonist ?? "",
      storyFunction: character.storyFunction ?? "",
      personality: character.personality ?? "",
      background: character.background ?? "",
      outerGoal: character.outerGoal ?? "",
      innerNeed: character.innerNeed ?? "",
      fear: character.fear ?? "",
      secret: character.secret ?? "",
      moralLine: character.moralLine ?? "",
      appearance: character.appearance ?? "",
      voiceTexture: character.voiceTexture ?? "",
      currentGoal: character.currentGoal ?? "",
    },
  }));

  const volumes = doc.volumes.map(volume => ({
    id: volume.id,
    order: volume.sortOrder,
    title: volume.title,
    fields: {
      title: volume.title ?? "",
      summary: volume.summary ?? "",
      mainPromise: volume.mainPromise ?? "",
      escalationMode: volume.escalationMode ?? "",
      protagonistChange: volume.protagonistChange ?? "",
      climax: volume.climax ?? "",
      nextVolumeHook: volume.nextVolumeHook ?? "",
    },
  }));

  const planRows = novel.volumePlans.flatMap(vol => vol.chapters);
  const planRowById = new Map(planRows.map(row => [row.id, row]));

  const chapterPlans: BookEditSnapshot["chapterPlans"] = [];
  for (const volume of doc.volumes) {
    for (const plan of volume.chapters) {
      const dbRow = planRowById.get(plan.id);
      const linkedChapter = (plan.chapterId ? chapterById.get(plan.chapterId) : null)
        ?? (dbRow?.chapterId ? chapterById.get(dbRow.chapterId) : null)
        ?? chapterByOrder.get(plan.chapterOrder)
        ?? null;
      const hasWrittenProse = Boolean(linkedChapter?.content?.trim());
      chapterPlans.push({
        planId: plan.id,
        volumeId: volume.id,
        chapterOrder: plan.chapterOrder,
        hasWrittenProse,
        linkedChapterId: linkedChapter?.id ?? null,
        replacementFingerprint: fingerprintOutlineChapterReplacement(plan, dbRow),
        fields: {
          title: dbRow?.title ?? plan.title ?? "",
          summary: dbRow?.summary ?? plan.summary ?? "",
          purpose: dbRow?.purpose ?? plan.purpose ?? "",
          taskSheet: dbRow?.taskSheet ?? plan.taskSheet ?? linkedChapter?.taskSheet ?? "",
          mustAvoid: dbRow?.mustAvoid ?? plan.mustAvoid ?? linkedChapter?.mustAvoid ?? "",
        },
      });
    }
  }
  chapterPlans.sort((a, b) => a.chapterOrder - b.chapterOrder);

  const writtenChapters = novel.chapters
    .filter(ch => Boolean(ch.content?.trim()))
    .map(ch => ({
      chapterId: ch.id,
      order: ch.order,
      title: ch.title,
      wordCount: Array.from(ch.content!.trim()).length,
      proseFingerprint: fingerprintBookEditProse(ch.content!),
    }));

  let world: BookEditSnapshot["world"] = null;
  const worldSource = novel.novelWorld
    ? {
      id: novel.novelWorld.id,
      name: novel.novelWorld.title?.trim() || "本书世界",
      coverSummary: novel.novelWorld.coverSummary?.trim() || "",
      rawJson: novel.novelWorld.structuredDataJson,
      source: "novel_world" as const,
    }
    : novel.world
      ? {
        id: novel.world.id,
        name: novel.world.name?.trim() || "本书世界",
        coverSummary: novel.world.overviewSummary?.trim() || novel.world.description?.trim() || "",
        rawJson: novel.world.structureJson,
        source: "library_world" as const,
      }
      : null;

  if (worldSource) {
    let structured = null;
    if (worldSource.rawJson?.trim()) {
      try {
        structured = normalizeWorldStructuredData(JSON.parse(worldSource.rawJson));
      } catch {
        structured = null;
      }
    }
    world = {
      id: worldSource.id,
      name: worldSource.name,
      source: worldSource.source,
      fields: {
        title: worldSource.name,
        summary: structured?.profile.summary?.trim() || worldSource.coverSummary || "",
        identity: structured?.profile.identity?.trim() || "",
        tone: structured?.profile.tone?.trim() || "",
        coreConflict: structured?.profile.coreConflict?.trim() || "",
        rulesSummary: structured?.rules.summary?.trim() || "",
      },
      forces: (structured?.forces ?? []).map(force => ({
        id: force.id,
        name: force.name,
        type: force.type ?? "",
        summary: force.summary ?? "",
        baseOfPower: force.baseOfPower ?? "",
        currentObjective: force.currentObjective ?? "",
        pressure: force.pressure ?? "",
        leader: force.leader ?? "",
        narrativeRole: force.narrativeRole ?? "",
      })),
    };
  }

  const characterRelations: NonNullable<BookEditSnapshot["characterRelations"]> = relationRows.map(rel => ({
    id: rel.id,
    sourceCharacterId: rel.sourceCharacterId,
    sourceCharacterName: rel.sourceCharacter.name,
    targetCharacterId: rel.targetCharacterId,
    targetCharacterName: rel.targetCharacter.name,
    surfaceRelation: rel.surfaceRelation ?? "",
    hiddenTension: rel.hiddenTension ?? "",
    conflictSource: rel.conflictSource ?? "",
    secretAsymmetry: rel.secretAsymmetry ?? "",
    dynamicLabel: rel.dynamicLabel ?? "",
    nextTurnPoint: rel.nextTurnPoint ?? "",
  }));

  const payoffs: NonNullable<BookEditSnapshot["payoffs"]> = payoffRows.map(row => ({
    id: row.id,
    title: row.title,
    summary: row.summary,
    scopeType: row.scopeType,
    currentStatus: row.currentStatus,
    targetStartChapterOrder: row.targetStartChapterOrder ?? null,
    targetEndChapterOrder: row.targetEndChapterOrder ?? null,
    statusReason: row.statusReason ?? null,
  }));

  const resources: NonNullable<BookEditSnapshot["resources"]> = resourceRows.map(row => ({
    id: row.id,
    name: row.name,
    summary: row.summary,
    resourceType: row.resourceType,
    narrativeFunction: row.narrativeFunction,
    status: row.status,
    holderCharacterId: row.holderCharacter?.id ?? row.holderCharacterId ?? null,
    holderCharacterName: row.holderCharacter?.name ?? row.holderCharacterName ?? row.ownerName ?? null,
    readerKnows: row.readerKnows,
    holderKnows: row.holderKnows,
  }));

  const preservedChapterFields: Record<string, string[]> = {};
  for (const [planId, fields] of preservedFieldsMap.entries()) {
    if (fields.size > 0) preservedChapterFields[planId] = Array.from(fields);
  }

  // `bookContract.absoluteRedLines` already preserves `[whole_book]` and `[stage:<stageId>]`
  // entries via `formatScopedRedLinesForBookEdit`, so `unifiedHardForbiddenRules` only supplements
  // extra whole-book hard bans from BookGoal / StoryMacroPlan without duplicating stage entries.
  const unifiedIntent = db === prisma
    ? await novelContextReader.readCreativeIntent({ novelId }).catch(() => null)
    : null;
  const unifiedHardForbiddenRules = unifiedIntent?.data.forbiddenRules.length
    ? unifiedIntent.data.forbiddenRules
    : undefined;

  return {
    novelId,
    title: novel.title,
    description: novel.description ?? "",
    writingLanguage: normalizeWritingLanguage(novel.writingLanguage),
    estimatedChapterCount: novel.estimatedChapterCount ?? null,
    activeVolumeVersionId: version?.id ?? null,
    bookContract,
    world,
    directives,
    characters,
    characterRelations,
    volumes,
    chapterPlans,
    writtenChapters,
    payoffs,
    resources,
    hasOutlineBinding: Boolean(outlineBinding),
    preservedChapterFields,
    totalPayoffCount,
    totalResourceCount,
    crossStageContext: extractBookEditCrossStageContext({
      bookGoalJson: novel.bookGoalJson,
      storySliceJson: novel.novelWorld ? novel.novelWorld.storySliceJson : novel.storyWorldSliceJson,
      generationPolicyJson: novel.novelWorld?.generationPolicyJson,
      storyMacroPlan: novel.storyMacroPlan,
    }),
    unifiedHardForbiddenRules,
  };
}
