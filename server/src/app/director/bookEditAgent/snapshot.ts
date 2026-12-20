import type { PrismaClient } from "@prisma/client";
import type {
  BookEditChapterPlanField,
  BookEditCharacterField,
  BookEditContractField,
  BookEditInspectedSource,
  BookEditOperation,
  BookEditPlan,
  BookEditSuggestedAction,
  BookEditVolumeField,
  BookEditWorldField,
  BookEditWrittenChapterImpact,
  BookSteeringDirective,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { formatScopedRedLinesForBookEdit, parseScopedRedLines } from "@ai-novel/shared/types/bookContractRedLines";
import { normalizeWritingLanguage, type VolumePlanDocument, type WritingLanguage } from "@ai-novel/shared/types/novel";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { readPreservedChapterFields } from "../../../modules/planning/outline/openBook/domain/protection";
import type { BookEditAgentRawOutput } from "../../../prompting/prompts/novel/director/bookEditAgent.prompt";
import { normalizeVolumeWorkspaceDocument } from "../../../services/novel/volume/volumeWorkspaceDocument";
import { normalizeWorldStructuredData } from "../../../services/world/worldStructure";
import {
  extractBookEditCrossStageContext,
  formatBookEditCrossStageLines,
  type BookEditCrossStageContext,
} from "./executors/worldCrossStageContext";
import {
  resolveBookGoalOperation,
  resolveBookRoadmapOperation,
} from "./executors/bookGoalExecutor";
import { directorVolumeChapterPlanFilter } from "../planning";
import {
  formatPayoffLedgerBeforeSummary,
  formatResourceLedgerBeforeSummary,
} from "./executors/ledgerExecutors";
import { fingerprintOutlineChapterReplacement, fingerprintOutlineRange, formatOutlineRangeBeforeSummary } from "./executors/outlineRangeExecutor";
import { readBookSteeringDirectives } from "./steeringDirectives";
import { enrichResolvedBookEditPlan, type RawOperationImpactMeta } from "./planImpactResolver";
import {
  CHAPTER_PLAN_FIELD_LABELS,
  CHARACTER_FIELD_LABELS,
  CONTRACT_FIELD_LABELS,
  VOLUME_FIELD_LABELS,
  WORLD_FIELD_LABELS,
  buildPendingCharacterIndex,
  fingerprintBookEditProse,
  formatCharacterRelationBeforeSummary,
  formatWorldForceBeforeSummary,
  isValidBookEditCastRole,
  isValidBookEditGender,
} from "./snapshotFormatters";

export {
  fingerprintBookEditProse,
  formatCharacterRelationBeforeSummary,
  formatWorldForceBeforeSummary,
};

export interface BookEditSnapshot {
  novelId: string;
  title: string;
  description: string;
  writingLanguage: WritingLanguage;
  estimatedChapterCount: number | null;
  activeVolumeVersionId?: string | null;
  bookContract: Record<BookEditContractField, string> | null;
  world: {
    id: string;
    name: string;
    source: "novel_world" | "library_world";
    fields: Record<BookEditWorldField, string>;
    forces: Array<{
      id: string;
      name: string;
      type: string;
      summary: string;
      baseOfPower: string;
      currentObjective: string;
      pressure: string;
      leader: string;
      narrativeRole: string;
    }>;
  } | null;
  directives: BookSteeringDirective[];
  characters: Array<{
    id: string;
    name: string;
    fields: Record<BookEditCharacterField, string>;
  }>;
  characterRelations?: Array<{
    id: string;
    sourceCharacterId: string;
    sourceCharacterName: string;
    targetCharacterId: string;
    targetCharacterName: string;
    surfaceRelation: string;
    hiddenTension: string;
    conflictSource: string;
    secretAsymmetry: string;
    dynamicLabel: string;
    nextTurnPoint: string;
  }>;
  volumes: Array<{
    id: string;
    order: number;
    title: string;
    fields: Record<BookEditVolumeField, string>;
  }>;
  chapterPlans: Array<{
    planId: string;
    volumeId: string;
    chapterOrder: number;
    hasWrittenProse: boolean;
    linkedChapterId: string | null;
    replacementFingerprint?: string;
    fields: Record<BookEditChapterPlanField, string>;
  }>;
  writtenChapters: Array<{
    chapterId: string;
    order: number;
    title: string;
    wordCount: number;
    proseFingerprint?: string;
  }>;
  payoffs?: Array<{
    id: string;
    title: string;
    summary: string;
    scopeType: "book" | "volume" | "chapter";
    currentStatus: "setup" | "hinted" | "pending_payoff" | "paid_off" | "failed" | "overdue";
    targetStartChapterOrder: number | null;
    targetEndChapterOrder: number | null;
    statusReason: string | null;
  }>;
  resources?: Array<{
    id: string;
    name: string;
    summary: string;
    resourceType: string;
    narrativeFunction: string;
    status: string;
    holderCharacterId: string | null;
    holderCharacterName: string | null;
    readerKnows: boolean;
    holderKnows: boolean;
  }>;
  hasOutlineBinding?: boolean;
  preservedChapterFields?: Record<string, string[]>;
  totalPayoffCount?: number;
  totalResourceCount?: number;
  crossStageContext?: BookEditCrossStageContext;
}

function parseRedLines(json: string | null | undefined): string {
  return formatScopedRedLinesForBookEdit(parseScopedRedLines(json, 20));
}

function cleanStr(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function clip(value: string, maxLen: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen)}…`;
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
  };
}

export function renderBookEditSnapshotText(snapshot: BookEditSnapshot): string {
  const isEn = snapshot.writingLanguage === "en";
  const sections: string[] = [
    isEn
      ? `Book: ${snapshot.title} (language=${snapshot.writingLanguage}, targetChapters=${snapshot.estimatedChapterCount ?? "unset"}, writtenChapters=${snapshot.writtenChapters.length})`
      : `作品：《${snapshot.title}》（创作语言：简体中文，预计总章数：${snapshot.estimatedChapterCount ?? "未设"}，已写正文章数：${snapshot.writtenChapters.length}）`,
    snapshot.description ? (isEn ? `Premise: ${clip(snapshot.description, 400)}` : `故事简介：${clip(snapshot.description, 400)}`) : "",
  ];

  if (snapshot.bookContract) {
    sections.push(
      isEn ? "Book Contract:" : "书级创作约定：",
      ...(Object.entries(snapshot.bookContract) as Array<[BookEditContractField, string]>)
        .filter(([, v]) => v.trim().length > 0)
        .map(([k, v]) => (isEn ? `- ${k}: ${clip(v, 220)}` : `- ${CONTRACT_FIELD_LABELS[k]}（${k}）：${clip(v, 220)}`)),
    );
  }
  const crossStageLines = formatBookEditCrossStageLines(snapshot.crossStageContext, isEn);
  if (crossStageLines.length > 0) {
    sections.push(...crossStageLines);
  }

  if (snapshot.world) {
    const worldDetails = (Object.entries(snapshot.world.fields) as Array<[BookEditWorldField, string]>)
      .filter(([, v]) => v.trim().length > 0)
      .map(([k, v]) => (isEn ? `${k}=${clip(v, 140)}` : `${WORLD_FIELD_LABELS[k]}：${clip(v, 140)}`))
      .join("｜");
    sections.push(
      isEn ? "Book World Setting:" : "本书世界观设定：",
      `- [worldId=${snapshot.world.id}] ${snapshot.world.name}：${worldDetails || (isEn ? "not yet detailed" : "暂未细化")}`,
    );
    if (snapshot.world.forces.length > 0) {
      sections.push(
        isEn ? "World Forces / Organizations (editable via world_force):" : "世界观已有势力与组织（可通过 world_force 新增或修改）：",
        ...snapshot.world.forces.slice(0, 20).map(force => {
          const extras = [
            force.type && (isEn ? `type=${force.type}` : `类型：${force.type}`),
            force.summary && (isEn ? `summary=${clip(force.summary, 90)}` : `简介：${clip(force.summary, 90)}`),
            force.pressure && (isEn ? `pressure=${clip(force.pressure, 70)}` : `施压方式：${clip(force.pressure, 70)}`),
            force.leader && (isEn ? `leader=${force.leader}` : `首领：${force.leader}`),
          ].filter(Boolean).join("｜");
          return `- [forceId=${force.id}, worldId=${snapshot.world!.id}] ${force.name}：${extras || (isEn ? "no details yet" : "暂未细化")}`;
        }),
      );
    } else {
      sections.push(
        isEn
          ? `World Forces / Organizations: none yet (you can add new forces via world_force with worldId=${snapshot.world.id}).`
          : `世界观已有势力与组织：暂无（可使用 world_force 搭配 worldId=${snapshot.world.id} 新增势力）。`,
      );
    }
  }

  if (snapshot.directives.length > 0) {
    sections.push(
      isEn ? "Saved Steering Directives:" : "已保存的后续创作纠偏指令：",
      ...snapshot.directives.map(d => (
        isEn
          ? `- [directiveId=${d.id}, scope=${d.scope}, enabled=${d.enabled}] ${d.title}: ${clip(d.content, 200)}`
          : `- [directiveId=${d.id}, 生效=${d.enabled ? "是" : "否"}] ${d.title}：${clip(d.content, 200)}`
      )),
    );
  }

  if (snapshot.characters.length > 0) {
    sections.push(
      isEn ? "Characters:" : "角色档案：",
      ...snapshot.characters.slice(0, 24).map(c => {
        const details = (Object.entries(c.fields) as Array<[BookEditCharacterField, string]>)
          .filter(([k, v]) => Boolean(v.trim()) && ["role", "castRole", "gender", "relationToProtagonist", "storyFunction", "personality", "outerGoal", "currentGoal", "secret", "moralLine", "voiceTexture"].includes(k))
          .map(([k, v]) => (isEn ? `${k}=${clip(v, 80)}` : `${CHARACTER_FIELD_LABELS[k]}：${clip(v, 80)}`))
          .join("｜");
        return `- [characterId=${c.id}] ${c.name}：${details}`;
      }),
    );
  }

  if (snapshot.characterRelations && snapshot.characterRelations.length > 0) {
    sections.push(
      isEn ? "Character Relations (editable via character_relation):" : "角色关系档案（可通过 character_relation 新增或调整）：",
      ...snapshot.characterRelations.slice(0, 20).map(rel => {
        const extras = [
          rel.surfaceRelation && (isEn ? `surface=${clip(rel.surfaceRelation, 70)}` : `表面关系：${clip(rel.surfaceRelation, 70)}`),
          rel.dynamicLabel && (isEn ? `dynamic=${rel.dynamicLabel}` : `关系定位：${rel.dynamicLabel}`),
          rel.hiddenTension && (isEn ? `tension=${clip(rel.hiddenTension, 80)}` : `暗流张力：${clip(rel.hiddenTension, 80)}`),
          rel.nextTurnPoint && (isEn ? `nextTurn=${clip(rel.nextTurnPoint, 80)}` : `下个转折：${clip(rel.nextTurnPoint, 80)}`),
        ].filter(Boolean).join("｜");
        return `- [relationId=${rel.id}, sourceCharacterId=${rel.sourceCharacterId}, targetCharacterId=${rel.targetCharacterId}] ${rel.sourceCharacterName} ↔ ${rel.targetCharacterName}：${extras}`;
      }),
    );
  }

  if (snapshot.volumes.length > 0) {
    sections.push(
      isEn ? "Volumes:" : "分卷大纲：",
      ...snapshot.volumes.slice(0, 12).map(v => {
        const details = (Object.entries(v.fields) as Array<[BookEditVolumeField, string]>)
          .filter(([k, val]) => Boolean(val.trim()) && ["summary", "mainPromise", "climax", "protagonistChange"].includes(k))
          .map(([k, val]) => (isEn ? `${k}=${clip(val, 120)}` : `${VOLUME_FIELD_LABELS[k]}：${clip(val, 120)}`))
          .join("｜");
        return `- [volumeId=${v.id}, 第 ${v.order} 卷] ${v.title}：${details || (isEn ? "not yet detailed" : "暂未细化")}`;
      }),
    );
  }

  if (snapshot.chapterPlans.length > 0) {
    const unwritten = snapshot.chapterPlans.filter(p => !p.hasWrittenProse).slice(0, 25);
    const writtenPlans = snapshot.chapterPlans.filter(p => p.hasWrittenProse).slice(-12);
    if (writtenPlans.length > 0) {
      sections.push(
        isEn
          ? "Already-written chapters (prose protected; chapter_plan can revise unlocked planning fields only with the author's explicit request; record affected text in writtenChapterImpacts):"
          : "已写章节（正文受保护。作者明确要求修改章纲时可调整未锁定字段，同时在 writtenChapterImpacts 说明需核对的正文）：",
        ...writtenPlans.map(p => {
          const locked = snapshot.preservedChapterFields?.[p.planId] ?? [];
          const suffix = locked.length ? `, lockedFields=[${locked.join(",")}]` : "";
          return `- [planId=${p.planId}, volumeId=${p.volumeId}, chapterId=${p.linkedChapterId ?? "unknown"}, 第 ${p.chapterOrder} 章, hasWrittenProse=true${suffix}] ${p.fields.title}：${clip(p.fields.summary, 100)}`;
        }),
      );
    }
    if (unwritten.length > 0) {
      sections.push(
        snapshot.hasOutlineBinding
          ? (isEn
            ? "Unwritten Chapter Plans (OUTLINE-BOUND BOOK: chapter slots and lockedFields are protected by the source outline—do NOT emit chapter_plan_structure, do NOT edit any lockedFields listed on a chapter, and do NOT emit outline_range_replan across chapters with lockedFields; direct the author to the Outline workspace to edit locked titles/summaries, while you may still emit chapter_plan edits on unlocked fields such as taskSheet or mustAvoid):"
            : "未写章节大纲（本书由独立大纲开书并受槽位与保留字段保护：禁止输出 chapter_plan_structure 增删章，禁止修改各章标注的 lockedFields 锁定字段，也禁止对含锁定字段的章节输出 outline_range_replan；若作者想改被锁定的章名/摘要，请引导其前往「独立大纲」页修改，本助手可直接修改未锁定的 taskSheet 任务单与 mustAvoid 避坑要求）：")
          : (isEn
            ? "Unwritten Chapter Plans (single-chapter edits: chapter_plan; insert/remove: chapter_plan_structure; multi-chapter arc replan: outline_range_replan):"
            : "未写章节大纲（未写，单章修改请用 chapter_plan，增删章请用 chapter_plan_structure，整段多章重排请用 outline_range_replan）："),
        ...unwritten.map(p => {
          const locked = snapshot.preservedChapterFields?.[p.planId] ?? [];
          const extras = [
            p.fields.summary && `${isEn ? "summary" : "摘要"}：${clip(p.fields.summary, 120)}`,
            p.fields.purpose && `${isEn ? "purpose" : "作用"}：${clip(p.fields.purpose, 80)}`,
            p.fields.taskSheet && `${isEn ? "taskSheet" : "任务单"}：${clip(p.fields.taskSheet, 120)}`,
          ].filter(Boolean).join("｜");
          const lockedSuffix = locked.length > 0 ? `, lockedFields=[${locked.join(",")}]` : "";
          return `- [planId=${p.planId}, volumeId=${p.volumeId}, 第 ${p.chapterOrder} 章, hasWrittenProse=false${lockedSuffix}] ${p.fields.title}：${extras}`;
        }),
      );
    }
  } else if (snapshot.writtenChapters.length > 0) {
    sections.push(
      isEn ? "Written Chapters (PROTECTED):" : "已写正文（受保护）：",
      ...snapshot.writtenChapters.slice(-15).map(ch => `- [chapterId=${ch.chapterId}, 第 ${ch.order} 章] ${ch.title}（${ch.wordCount} 字）`),
    );
  }

  if (snapshot.payoffs && snapshot.payoffs.length > 0) {
    const shownPayoffs = snapshot.payoffs.slice(0, 32);
    const totalPayoffs = snapshot.totalPayoffCount ?? snapshot.payoffs.length;
    const payoffHeader = totalPayoffs > shownPayoffs.length
      ? (isEn
        ? `Foreshadowing & Payoff Ledger (showing latest ${shownPayoffs.length} of ${totalPayoffs}; editable via payoff_ledger):`
        : `伏笔与回收台账（共 ${totalPayoffs} 条，当前展示最新 ${shownPayoffs.length} 条；可通过 payoff_ledger 新增或更新）：`)
      : (isEn
        ? "Foreshadowing & Payoff Ledger (editable via payoff_ledger):"
        : "伏笔与回收台账（可通过 payoff_ledger 新增或更新）：");
    sections.push(
      payoffHeader,
      ...shownPayoffs.map(item =>
        `- [ledgerId=${item.id}] ${item.title}：${clip(formatPayoffLedgerBeforeSummary(item), 150)}`,
      ),
    );
  }

  if (snapshot.resources && snapshot.resources.length > 0) {
    const shownResources = snapshot.resources.slice(0, 32);
    const totalResources = snapshot.totalResourceCount ?? snapshot.resources.length;
    const resourceHeader = totalResources > shownResources.length
      ? (isEn
        ? `Key Items & Resources Ledger (showing latest ${shownResources.length} of ${totalResources}; editable via resource_ledger):`
        : `关键道具与资源台账（共 ${totalResources} 条，当前展示最新 ${shownResources.length} 条；可通过 resource_ledger 新增或更新）：`)
      : (isEn
        ? "Key Items & Resources Ledger (editable via resource_ledger):"
        : "关键道具与资源台账（可通过 resource_ledger 新增或更新）：");
    sections.push(
      resourceHeader,
      ...shownResources.map(item =>
        `- [resourceId=${item.id}] ${item.name}：${clip(formatResourceLedgerBeforeSummary(item), 150)}`,
      ),
    );
  }

  return sections.filter(Boolean).join("\n");
}

export function resolveRawOutputToBookEditPlan(
  raw: BookEditAgentRawOutput,
  snapshot: BookEditSnapshot,
  planId: string,
  inspectedSources: BookEditInspectedSource[] = [],
): BookEditPlan | null {
  const charById = new Map(snapshot.characters.map(c => [c.id, c]));
  const relationById = new Map((snapshot.characterRelations ?? []).map(r => [r.id, r]));
  const payoffById = new Map((snapshot.payoffs ?? []).map(p => [p.id, p]));
  const resourceById = new Map((snapshot.resources ?? []).map(r => [r.id, r]));
  const volById = new Map(snapshot.volumes.map(v => [v.id, v]));
  const planById = new Map(snapshot.chapterPlans.map(p => [p.planId, p]));
  const directiveById = new Map(snapshot.directives.map(d => [d.id, d]));
  const writtenById = new Map(snapshot.writtenChapters.map(ch => [ch.chapterId, ch]));
  const maxWrittenOrder = snapshot.writtenChapters.reduce((max, ch) => Math.max(max, ch.order), 0);

  const operations: BookEditOperation[] = [];
  const rawMetaByOpId = new Map<string, RawOperationImpactMeta>();
  const impactMap = new Map<string, BookEditWrittenChapterImpact>();
  const pendingCharacters = buildPendingCharacterIndex(raw.operations, snapshot.characters);

  for (const rawImpact of raw.writtenChapterImpacts) {
    const written = writtenById.get(rawImpact.chapterId);
    if (!written) continue;
    impactMap.set(written.chapterId, {
      chapterId: written.chapterId,
      chapterOrder: written.order,
      chapterTitle: written.title,
      proseFingerprint: written.proseFingerprint,
      reason: rawImpact.reason,
    });
  }

  let seq = 0;
  for (const op of raw.operations) {
    seq += 1;
    const id = `op_${seq}`;
    rawMetaByOpId.set(id, op);
    if (op.targetType === "book_goal") {
      const resolved = resolveBookGoalOperation({
        id,
        field: op.field,
        after: op.after,
        source: op.source,
        reason: op.reason,
        currentGoal: snapshot.crossStageContext?.bookGoal,
      });
      if (resolved) operations.push(resolved);
      continue;
    }

    if (op.targetType === "book_roadmap") {
      const resolved = resolveBookRoadmapOperation({
        id,
        stageScopeMode: op.stageScopeMode,
        bookBounds: op.bookBounds,
        stages: op.stages,
        reason: op.reason,
        currentRoadmap: snapshot.crossStageContext?.macroRoadmap,
        isEn: snapshot.writingLanguage === "en",
      });
      if (resolved) operations.push(resolved);
      continue;
    }

    if (op.targetType === "book_contract") {
      if (!snapshot.bookContract) continue;
      const before = snapshot.bookContract[op.field] ?? "";
      const after = op.after.trim();
      if (before.trim() === after) continue;
      operations.push({
        id,
        targetType: "book_contract",
        field: op.field,
        label: CONTRACT_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "character") {
      const target = charById.get(op.characterId);
      if (!target) continue;
      const before = target.fields[op.field] ?? "";
      const after = op.after.trim();
      if (op.field === "castRole" && after && !isValidBookEditCastRole(after)) continue;
      if (op.field === "gender" && after && !isValidBookEditGender(after)) continue;
      if (before.trim() === after) continue;
      operations.push({
        id,
        targetType: "character",
        characterId: target.id,
        characterName: target.name,
        field: op.field,
        label: CHARACTER_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "volume") {
      const target = volById.get(op.volumeId);
      if (!target) continue;
      const before = target.fields[op.field] ?? "";
      const after = op.after.trim();
      if (before.trim() === after) continue;
      operations.push({
        id,
        targetType: "volume",
        volumeId: target.id,
        volumeOrder: target.order,
        volumeTitle: target.title,
        field: op.field,
        label: VOLUME_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "chapter_plan") {
      const target = planById.get(op.planId);
      if (!target) continue;
      if (snapshot.preservedChapterFields?.[target.planId]?.includes(op.field)) {
        console.warn("[book-edit-agent] dropped chapter_plan op on outline-preserved field:", target.planId, op.field);
        continue;
      }
      const before = target.fields[op.field] ?? "";
      const after = op.after.trim();
      if (before.trim() === after) continue;
      // Preview the prose impact separately. This operation writes only the chapter plan.
      if (target.hasWrittenProse) {
        const written = target.linkedChapterId ? writtenById.get(target.linkedChapterId) : null;
        if (written && !impactMap.has(written.chapterId)) {
          impactMap.set(written.chapterId, {
            chapterId: written.chapterId,
            chapterOrder: written.order,
            chapterTitle: written.title,
            proseFingerprint: written.proseFingerprint,
            reason: op.reason,
          });
        }
      }
      operations.push({
        id,
        targetType: "chapter_plan",
        planId: target.planId,
        volumeId: target.volumeId,
        chapterOrder: target.chapterOrder,
        chapterTitle: target.fields.title || `第 ${target.chapterOrder} 章`,
        field: op.field,
        label: CHAPTER_PLAN_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "world") {
      if (!snapshot.world || snapshot.world.id !== op.worldId) continue;
      const before = snapshot.world.fields[op.field] ?? "";
      const after = op.after.trim();
      if (before.trim() === after) continue;
      operations.push({
        id,
        targetType: "world",
        worldId: snapshot.world.id,
        worldName: snapshot.world.name,
        field: op.field,
        label: WORLD_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "world_force") {
      if (!snapshot.world || snapshot.world.id !== op.worldId) continue;
      if (op.action === "update") {
        const existing = op.forceId ? snapshot.world.forces.find(item => item.id === op.forceId) : null;
        if (!existing) continue;
        const beforeParts = formatWorldForceBeforeSummary(existing);
        operations.push({
          id,
          targetType: "world_force",
          action: "update",
          worldId: snapshot.world.id,
          worldName: snapshot.world.name,
          forceId: existing.id,
          name: cleanStr(op.name) || existing.name,
          forceType: cleanStr(op.forceType) || existing.type,
          summary: cleanStr(op.summary) || existing.summary,
          baseOfPower: cleanStr(op.baseOfPower) || existing.baseOfPower,
          currentObjective: cleanStr(op.currentObjective) || existing.currentObjective,
          pressure: cleanStr(op.pressure) || existing.pressure,
          ...(cleanStr(op.leader) ? { leader: cleanStr(op.leader) } : existing.leader ? { leader: existing.leader } : {}),
          narrativeRole: cleanStr(op.narrativeRole) || existing.narrativeRole,
          before: beforeParts,
          reason: op.reason,
        });
      } else {
        const name = cleanStr(op.name);
        if (!name) continue;
        operations.push({
          id,
          targetType: "world_force",
          action: "add",
          worldId: snapshot.world.id,
          worldName: snapshot.world.name,
          name,
          forceType: cleanStr(op.forceType) || "势力",
          summary: cleanStr(op.summary),
          baseOfPower: cleanStr(op.baseOfPower),
          currentObjective: cleanStr(op.currentObjective),
          pressure: cleanStr(op.pressure),
          ...(cleanStr(op.leader) ? { leader: cleanStr(op.leader) } : {}),
          narrativeRole: cleanStr(op.narrativeRole),
          reason: op.reason,
        });
      }
      continue;
    }

    if (op.targetType === "character_create") {
      if (!pendingCharacters.acceptedOpIds.has(id)) continue;
      const name = cleanStr(op.name);
      const castRole = op.castRole && isValidBookEditCastRole(op.castRole) ? op.castRole : undefined;
      const gender = op.gender && isValidBookEditGender(op.gender) ? op.gender : undefined;
      operations.push({
        id,
        targetType: "character_create",
        name,
        role: cleanStr(op.role) || "配角",
        ...(castRole ? { castRole } : {}),
        ...(gender ? { gender } : {}),
        relationToProtagonist: cleanStr(op.relationToProtagonist),
        storyFunction: cleanStr(op.storyFunction),
        personality: cleanStr(op.personality),
        background: cleanStr(op.background),
        outerGoal: cleanStr(op.outerGoal),
        currentGoal: cleanStr(op.currentGoal),
        secret: cleanStr(op.secret),
        voiceTexture: cleanStr(op.voiceTexture),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "character_relation") {
      const sourceChar = pendingCharacters.resolveEndpoint(op.sourceCharacterId, charById);
      const targetChar = pendingCharacters.resolveEndpoint(op.targetCharacterId, charById);
      if (!sourceChar || !targetChar || sourceChar.id === targetChar.id) continue;
      const hasPendingEndpoint = Boolean(sourceChar.pendingOpId || targetChar.pendingOpId);
      const existingById = !hasPendingEndpoint && op.relationId ? relationById.get(op.relationId) : undefined;
      const existingByPair = !hasPendingEndpoint
        ? (snapshot.characterRelations ?? []).find(rel =>
          (rel.sourceCharacterId === sourceChar.id && rel.targetCharacterId === targetChar.id)
          || (rel.sourceCharacterId === targetChar.id && rel.targetCharacterId === sourceChar.id),
        )
        : undefined;
      const existing = existingById ?? existingByPair;
      const action: "add" | "update" = hasPendingEndpoint ? "add" : (existing ? "update" : op.action);
      if (action === "update" && !existing) continue;
      if (hasPendingEndpoint) {
        const currentMeta = rawMetaByOpId.get(id) ?? {};
        const mergedDeps = new Set<string>();
        if (sourceChar.pendingOpId) mergedDeps.add(sourceChar.pendingOpId);
        if (targetChar.pendingOpId) mergedDeps.add(targetChar.pendingOpId);
        for (const dep of currentMeta.dependsOn ?? []) {
          mergedDeps.add(dep);
        }
        rawMetaByOpId.set(id, { ...currentMeta, dependsOn: [...mergedDeps] });
      }
      const beforeParts = existing
        ? formatCharacterRelationBeforeSummary(existing)
        : undefined;
      operations.push({
        id,
        targetType: "character_relation",
        action,
        ...(existing ? { relationId: existing.id } : {}),
        sourceCharacterId: existing ? existing.sourceCharacterId : sourceChar.id,
        sourceCharacterName: existing ? existing.sourceCharacterName : sourceChar.name,
        targetCharacterId: existing ? existing.targetCharacterId : targetChar.id,
        targetCharacterName: existing ? existing.targetCharacterName : targetChar.name,
        surfaceRelation: cleanStr(op.surfaceRelation) || existing?.surfaceRelation || "关联人物",
        hiddenTension: cleanStr(op.hiddenTension) || existing?.hiddenTension || "",
        conflictSource: cleanStr(op.conflictSource) || existing?.conflictSource || "",
        secretAsymmetry: cleanStr(op.secretAsymmetry) || existing?.secretAsymmetry || "",
        dynamicLabel: cleanStr(op.dynamicLabel) || existing?.dynamicLabel || "",
        nextTurnPoint: cleanStr(op.nextTurnPoint) || existing?.nextTurnPoint || "",
        ...(beforeParts ? { before: beforeParts } : {}),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "payoff_ledger") {
      const existingById = op.ledgerId ? payoffById.get(op.ledgerId) : undefined;
      const existingByTitle = (snapshot.payoffs ?? []).find(item => item.title.trim() === cleanStr(op.title));
      const existing = existingById ?? existingByTitle;
      const action: "add" | "update" = existing ? "update" : op.action;
      if (action === "update" && !existing) continue;
      operations.push({
        id,
        targetType: "payoff_ledger",
        action,
        ...(existing ? { ledgerId: existing.id } : {}),
        title: cleanStr(op.title) || existing!.title,
        summary: cleanStr(op.summary) || existing?.summary || "",
        ...(op.scopeType != null
          ? { scopeType: op.scopeType }
          : action === "add"
            ? { scopeType: "book" as const }
            : {}),
        ...(op.currentStatus != null
          ? { currentStatus: op.currentStatus }
          : action === "add"
            ? { currentStatus: "setup" as const }
            : {}),
        ...(op.targetStartChapterOrder !== undefined ? { targetStartChapterOrder: op.targetStartChapterOrder } : {}),
        ...(op.targetEndChapterOrder !== undefined ? { targetEndChapterOrder: op.targetEndChapterOrder } : {}),
        ...(op.statusReason != null ? { statusReason: cleanStr(op.statusReason) } : {}),
        ...(existing ? { before: formatPayoffLedgerBeforeSummary(existing) } : {}),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "resource_ledger") {
      const existingById = op.resourceId ? resourceById.get(op.resourceId) : undefined;
      const existingByName = (snapshot.resources ?? []).find(item => item.name.trim() === cleanStr(op.name));
      const existing = existingById ?? existingByName;
      const action: "add" | "update" = existing ? "update" : op.action;
      if (action === "update" && !existing) continue;
      const holder = op.holderCharacterId ? charById.get(op.holderCharacterId) : null;
      if (op.holderCharacterId && !holder) continue;
      operations.push({
        id,
        targetType: "resource_ledger",
        action,
        ...(existing ? { resourceId: existing.id } : {}),
        name: cleanStr(op.name) || existing!.name,
        summary: cleanStr(op.summary) || existing?.summary || "",
        ...(op.resourceType != null
          ? { resourceType: op.resourceType }
          : action === "add"
            ? { resourceType: "clue" as const }
            : {}),
        ...(op.narrativeFunction != null
          ? { narrativeFunction: op.narrativeFunction }
          : action === "add"
            ? { narrativeFunction: "clue" as const }
            : {}),
        ...(op.status != null
          ? { status: op.status }
          : action === "add"
            ? { status: "available" as const }
            : {}),
        ...(holder
          ? { holderCharacterId: holder.id, holderCharacterName: holder.name }
          : op.holderCharacterId === null
            ? { holderCharacterId: null, holderCharacterName: null }
            : {}),
        ...(op.readerKnows != null ? { readerKnows: op.readerKnows } : {}),
        ...(op.holderKnows != null ? { holderKnows: op.holderKnows } : {}),
        ...(existing ? { before: formatResourceLedgerBeforeSummary(existing) } : {}),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "chapter_plan_structure") {
      if (snapshot.hasOutlineBinding) {
        console.warn("[book-edit-agent] dropped chapter_plan_structure on outline-bound novel:", snapshot.novelId);
        continue;
      }
      if (op.chapterOrder <= maxWrittenOrder) {
        console.warn("[book-edit-agent] dropped chapter_plan_structure inside written range:", op.chapterOrder, "<=", maxWrittenOrder);
        continue;
      }
      const rawVolumeId = cleanStr(op.volumeId);
      if (op.action === "remove") {
        const targetPlan = (op.planId ? planById.get(op.planId) : undefined)
          ?? (rawVolumeId ? snapshot.chapterPlans.find(p => p.volumeId === rawVolumeId && p.chapterOrder === op.chapterOrder) : undefined)
          ?? snapshot.chapterPlans.find(p => p.chapterOrder === op.chapterOrder);
        if (!targetPlan || targetPlan.hasWrittenProse || targetPlan.chapterOrder <= maxWrittenOrder) {
          console.warn("[book-edit-agent] dropped chapter_plan_structure remove:", op.planId, op.chapterOrder);
          continue;
        }
        const volume = volById.get(targetPlan.volumeId) ?? (rawVolumeId ? volById.get(rawVolumeId) : undefined);
        if (!volume) continue;
        operations.push({
          id,
          targetType: "chapter_plan_structure",
          action: "remove",
          volumeId: volume.id,
          volumeOrder: volume.order,
          planId: targetPlan.planId,
          chapterOrder: targetPlan.chapterOrder,
          title: targetPlan.fields.title || cleanStr(op.title) || `第 ${targetPlan.chapterOrder} 章`,
          summary: targetPlan.fields.summary,
          purpose: targetPlan.fields.purpose,
          taskSheet: targetPlan.fields.taskSheet,
          mustAvoid: targetPlan.fields.mustAvoid,
          before: targetPlan.fields.title,
          reason: op.reason,
        });
      } else {
        const title = cleanStr(op.title);
        if (!title) continue;
        const neighborPlan = snapshot.chapterPlans.find(p => p.chapterOrder === op.chapterOrder)
          ?? snapshot.chapterPlans.find(p => p.chapterOrder === op.chapterOrder - 1)
          ?? snapshot.chapterPlans[snapshot.chapterPlans.length - 1];
        const volume = (rawVolumeId ? volById.get(rawVolumeId) : undefined)
          ?? (neighborPlan ? volById.get(neighborPlan.volumeId) : undefined)
          ?? snapshot.volumes[snapshot.volumes.length - 1];
        if (!volume) continue;
        operations.push({
          id,
          targetType: "chapter_plan_structure",
          action: "insert",
          volumeId: volume.id,
          volumeOrder: volume.order,
          chapterOrder: op.chapterOrder,
          title,
          summary: cleanStr(op.summary) || title,
          purpose: cleanStr(op.purpose),
          taskSheet: cleanStr(op.taskSheet),
          mustAvoid: cleanStr(op.mustAvoid),
          reason: op.reason,
        });
      }
      continue;
    }

    if (op.targetType === "outline_range_replan") {
      const fromOrder = op.fromChapterOrder ?? op.fromChapter ?? 0;
      const toOrder = op.toChapterOrder ?? op.toChapter ?? 0;
      if (fromOrder <= maxWrittenOrder || toOrder < fromOrder) {
        console.warn("[book-edit-agent] dropped outline_range_replan inside written range:", fromOrder, toOrder, "maxWritten=", maxWrittenOrder);
        continue;
      }
      const rawVolumeId = cleanStr(op.volumeId);
      const exactVol = rawVolumeId ? volById.get(rawVolumeId) : undefined;
      const exactVolRange = exactVol
        ? snapshot.chapterPlans
          .filter(p => p.volumeId === exactVol.id && p.chapterOrder >= fromOrder && p.chapterOrder <= toOrder)
          .sort((a, b) => a.chapterOrder - b.chapterOrder)
        : [];
      const anyVolRange = snapshot.chapterPlans
        .filter(p => p.chapterOrder >= fromOrder && p.chapterOrder <= toOrder)
        .sort((a, b) => a.chapterOrder - b.chapterOrder);
      const inRange = exactVolRange.length > 0 ? exactVolRange : anyVolRange;
      if (inRange.length === 0 || inRange.some(p => p.hasWrittenProse)) {
        console.warn("[book-edit-agent] dropped outline_range_replan: no valid unwritten chapters in range", fromOrder, toOrder);
        continue;
      }
      const normalizedChapters = op.chapters.map(draft => ({
        title: cleanStr(draft.title),
        summary: cleanStr(draft.summary),
        purpose: cleanStr(draft.purpose),
        taskSheet: cleanStr(draft.taskSheet),
        mustAvoid: cleanStr(draft.mustAvoid),
      })).filter(draft => draft.title && draft.summary);
      if (normalizedChapters.length === 0) continue;
      if (snapshot.hasOutlineBinding) {
        const hasLockedChapter = inRange.some(p => (snapshot.preservedChapterFields?.[p.planId]?.length ?? 0) > 0);
        if (hasLockedChapter || normalizedChapters.length !== inRange.length) {
          console.warn(
            "[book-edit-agent] dropped outline_range_replan on outline-bound novel:",
            { hasLockedChapter, nextCount: normalizedChapters.length, prevCount: inRange.length },
          );
          continue;
        }
      }

      const distinctVolumeIds = Array.from(new Set(inRange.map(p => p.volumeId)));
      if (distinctVolumeIds.length !== 1) {
        const primaryVolumeId = exactVol && distinctVolumeIds.includes(exactVol.id) ? exactVol.id : inRange[0].volumeId;
        const primaryVolume = volById.get(primaryVolumeId);
        const primaryRange = inRange.filter(p => p.volumeId === primaryVolumeId);
        if (!primaryVolume || primaryRange.length === 0) continue;
        const replacements = normalizedChapters.slice(0, primaryRange.length);
        operations.push({
          id,
          targetType: "outline_range_replan",
          volumeId: primaryVolume.id,
          volumeOrder: primaryVolume.order,
          fromChapterOrder: primaryRange[0].chapterOrder,
          toChapterOrder: primaryRange[primaryRange.length - 1].chapterOrder,
          chapters: replacements,
          before: formatOutlineRangeBeforeSummary(
            primaryRange.map(p => ({ chapterOrder: p.chapterOrder, title: p.fields.title })),
          ),
          beforeFingerprint: fingerprintOutlineRange(primaryRange, replacements.length !== primaryRange.length),
          reason: op.reason,
        });
        continue;
      }
      const resolvedVolume = volById.get(distinctVolumeIds[0]);
      if (!resolvedVolume) continue;
      if (rawVolumeId && resolvedVolume.id !== rawVolumeId) {
        console.warn("[book-edit-agent] normalized volumeId mismatch on outline_range_replan:", rawVolumeId, "->", resolvedVolume.id);
      }
      operations.push({
        id,
        targetType: "outline_range_replan",
        volumeId: resolvedVolume.id,
        volumeOrder: resolvedVolume.order,
        fromChapterOrder: inRange[0].chapterOrder,
        toChapterOrder: inRange[inRange.length - 1].chapterOrder,
        chapters: normalizedChapters,
        before: formatOutlineRangeBeforeSummary(
          inRange.map(p => ({ chapterOrder: p.chapterOrder, title: p.fields.title })),
        ),
        beforeFingerprint: fingerprintOutlineRange(inRange, normalizedChapters.length !== inRange.length),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "steering_directive") {
      if (op.action === "remove") {
        if (!op.directiveId || !directiveById.has(op.directiveId)) continue;
      }
      operations.push({
        id,
        targetType: "steering_directive",
        action: op.action,
        ...(op.directiveId ? { directiveId: op.directiveId } : {}),
        scope: op.scope,
        title: op.title,
        content: op.content,
        reason: op.reason,
      });
    }
  }

  const suggestedActions: BookEditSuggestedAction[] = [];
  const writtenOrders = new Set(snapshot.writtenChapters.map(chapter => chapter.order));
  let nextUnwritten = 1;
  while (writtenOrders.has(nextUnwritten)) nextUnwritten++;
  for (const rawAction of raw.suggestedActions ?? []) {
    if (rawAction.kind === "start_chapter_writing") {
      const from = Math.max(1, rawAction.fromChapter);
      if (snapshot.hasOutlineBinding) {
        if (from !== nextUnwritten || from > (snapshot.estimatedChapterCount ?? 0)
          || suggestedActions.some(action => action.kind === "start_chapter_writing")) continue;
        const english = snapshot.writingLanguage === "en";
        suggestedActions.push({
          kind: "start_chapter_writing",
          fromChapter: from,
          toChapter: from,
          driver: "assisted",
          label: english ? `Review chapter ${from} before writing` : `核对并开写第 ${from} 章`,
          reason: english ? "This outline-bound book writes one chapter at a time." : "按大纲创作需逐章核对后开写。",
        });
        continue;
      }
      const to = Math.max(from, rawAction.toChapter);
      suggestedActions.push({
        kind: "start_chapter_writing",
        fromChapter: from,
        toChapter: to,
        ...(rawAction.driver ? { driver: rawAction.driver } : {}),
        label: rawAction.label.trim(),
        reason: rawAction.reason.trim(),
      });
    } else if (rawAction.kind === "pause_active_run") {
      suggestedActions.push({
        kind: "pause_active_run",
        label: rawAction.label.trim(),
        reason: rawAction.reason.trim(),
      });
    } else if (rawAction.kind === "open_character_rename") {
      const target = charById.get(rawAction.characterId);
      if (!target) continue;
      suggestedActions.push({
        kind: "open_character_rename",
        characterId: target.id,
        characterName: target.name,
        ...(rawAction.suggestedNewName?.trim() ? { suggestedNewName: rawAction.suggestedNewName.trim() } : {}),
        label: rawAction.label.trim(),
        reason: rawAction.reason.trim(),
      });
    }
  }

  const writtenChapterImpacts = [...impactMap.values()].sort((a, b) => a.chapterOrder - b.chapterOrder);
  if (
    operations.length === 0
    && writtenChapterImpacts.length === 0
    && inspectedSources.length === 0
    && suggestedActions.length === 0
  ) {
    return null;
  }

  const basePlan: BookEditPlan = {
    planId,
    summary: raw.planSummary.trim() || (operations.length > 0
      ? (snapshot.writingLanguage === "en" ? `Proposed ${operations.length} book edit(s)` : `共整理 ${operations.length} 项修改建议`)
      : suggestedActions.length > 0
        ? (snapshot.writingLanguage === "en" ? "Suggested workflow actions" : "建议的快捷推进动作")
        : (snapshot.writingLanguage === "en" ? "Verified book evidence" : "已查阅本书相关资料")),
    operations,
    writtenChapterImpacts,
    appliedOperationIds: [],
    status: "proposed",
    ...(snapshot.activeVolumeVersionId ? { sourceVolumeVersionId: snapshot.activeVolumeVersionId } : {}),
    ...(inspectedSources.length > 0 ? { inspectedSources } : {}),
    ...(suggestedActions.length > 0 ? { suggestedActions } : {}),
  };
  return enrichResolvedBookEditPlan({
    plan: basePlan,
    rawMetaByOpId,
    rawPreservedSummary: raw.preservedSummary,
    crossStageContext: snapshot.crossStageContext,
    isEn: snapshot.writingLanguage === "en",
  });
}
