import type { Prisma } from "@prisma/client";
import type { UiMessage } from "@ai-novel/shared/types/api";

export interface RenameDocument {
  model: string;
  id: string;
  category: string;
  title: string;
  titleUiMessage?: UiMessage;
  chapterId: string | null;
  chapterOrder: number | null;
  updatedAt: Date | null;
  fields: Record<string, string>;
}

interface CatalogEntry {
  model: string;
  category: string;
  fields: string[];
  where?: (novelId: string) => object;
}

// Product-owned current data only. Historical revisions and quoted evidence retain their source meaning.
export const renameCatalog: readonly CatalogEntry[] = [
  {model: "novel", category: "profile", fields: ["title", "description", "styleTone", "targetAudience", "commercialTagsJson", "bookSellingPoint", "competingFeel", "first30ChapterPromise", "outline", "structuredOutline", "storyWorldSliceJson", "storyWorldSliceOverridesJson"], where: novelId => ({id: novelId})},
  {model: "outlineBookBinding", category: "planning", fields: ["policyJson"]},
  {model: "bookContract", category: "profile", fields: ["readingPromise", "protagonistFantasy", "coreSellingPoint", "chapter3Payoff", "chapter10Payoff", "chapter30Payoff", "escalationLadder", "relationshipMainline", "absoluteRedLinesJson"]},
  {model: "storyMacroPlan", category: "planning", fields: ["storyInput", "expansionJson", "decompositionJson", "issuesJson", "lockedFieldsJson", "constraintEngineJson", "stateJson"]},
  {model: "novelBible", category: "profile", fields: ["coreSetting", "forbiddenRules", "mainPromise", "characterArcs", "worldRules", "rawContent"]},
  {model: "character", category: "profile", fields: ["role", "storyFunction", "relationToProtagonist", "personality", "background", "development", "identityLabel", "factionLabel", "stanceLabel", "powerLevel", "realm", "currentLocation", "availability", "outerGoal", "innerNeed", "fear", "wound", "misbelief", "secret", "moralLine", "firstImpression", "appearance", "physique", "attireStyle", "signatureDetail", "voiceTexture", "presenceImpression", "arcStart", "arcMidpoint", "arcClimax", "arcEnd", "currentState", "currentGoal", "prohibitionsJson"]},
  {model: "characterRelation", category: "profile", fields: ["surfaceRelation", "hiddenTension", "conflictSource", "secretAsymmetry", "dynamicLabel", "nextTurnPoint"]},
  {model: "volumePlan", category: "planning", fields: ["title", "summary", "openingHook", "primaryPressureSource", "coreSellingPoint", "midVolumeRisk", "payoffType", "openPayoffsJson", "mainPromise", "escalationMode", "protagonistChange", "climax", "nextVolumeHook", "resetPoint"]},
  {model: "volumeChapterPlan", category: "planning", fields: ["title", "summary", "purpose", "mustAvoid", "taskSheet", "sceneCards"], where: novelId => ({volume: {novelId}})},
  {model: "volumePlanVersion", category: "planning", fields: ["contentJson"], where: novelId => ({novelId, status: "active"})},
  {model: "storyPlan", category: "planning", fields: ["title", "phaseLabel", "objective", "participantsJson", "revealsJson", "riskNotesJson", "mustAdvanceJson", "mustPreserveJson", "hookTarget", "rawPlanJson"], where: novelId => ({novelId, status: {not: "stale"}})},
  {model: "chapterPlanScene", category: "planning", fields: ["title", "objective", "conflict", "reveal", "emotionBeat"], where: novelId => ({plan: {novelId}})},
  {model: "chapter", category: "prose", fields: ["title", "content", "expectation", "mustAvoid", "taskSheet", "sceneCards", "hook"]},
  {model: "chapterSummary", category: "derived", fields: ["summary", "keyEvents", "characterStates", "hook"]},
  {model: "storyStateSnapshot", category: "derived", fields: ["summary", "rawStateJson"]},
  {model: "characterState", category: "derived", fields: ["currentGoal", "emotion", "secretExposure", "knownFactsJson", "misbeliefsJson", "summary"], where: novelId => ({snapshot: {novelId}})},
  {model: "relationState", category: "derived", fields: ["summary"], where: novelId => ({snapshot: {novelId}})},
  {model: "informationState", category: "derived", fields: ["fact", "summary"], where: novelId => ({snapshot: {novelId}})},
  {model: "consistencyFact", category: "derived", fields: ["content"]},
  {model: "openConflict", category: "derived", fields: ["title", "summary", "resolutionHint"]},
  {model: "foreshadowState", category: "ledger", fields: ["title", "summary"], where: novelId => ({snapshot: {novelId}})},
  {model: "characterTimeline", category: "derived", fields: ["title", "content"]},
  {model: "characterForwardAdjustment", category: "derived", fields: ["beforeJson", "afterJson"]},
  {model: "characterMindSnapshot", category: "derived", fields: ["currentInterpretation", "privateIntent", "activePlan", "emotionalStance", "actionTendency", "decisionTrigger", "beliefsJson", "misbeliefsJson"]},
  {model: "characterFactionTrack", category: "derived", fields: ["factionLabel", "stanceLabel", "summary"]},
  {model: "characterRelationStage", category: "derived", fields: ["stageLabel", "stageSummary", "nextTurnPoint"]},
  {model: "payoffLedgerItem", category: "ledger", fields: ["title", "summary", "riskSignalsJson", "statusReason"]},
  {model: "characterResourceLedgerItem", category: "ledger", fields: ["name", "summary", "narrativeFunction", "ownerName", "holderCharacterName", "constraintsJson", "riskSignalsJson"]},
  {model: "characterResourceEvent", category: "ledger", fields: ["summary"]},
];

const resourceLabels: Record<string, string> = {bookContract: "全书阅读承诺", storyMacroPlan: "故事宏观规划", consistencyFact: "连续性事实", openConflict: "待解决冲突", foreshadowState: "伏笔状态", novel: "小说资料", outlineBookBinding: "大纲保留设置", novelBible: "故事设定", character: "角色资料", characterRelation: "人物关系",
  volumePlan: "卷规划", volumeChapterPlan: "章节规划", volumePlanVersion: "卷章规划版本", storyPlan: "故事计划", chapterPlanScene: "章节场景",
  chapterSummary: "章节摘要", storyStateSnapshot: "故事状态", characterState: "角色状态", relationState: "关系状态", informationState: "信息状态",
  characterTimeline: "角色时间线", characterForwardAdjustment: "按章调整", characterMindSnapshot: "角色心智", characterFactionTrack: "角色阵营",
  characterRelationStage: "关系阶段", payoffLedgerItem: "伏笔台账", characterResourceLedgerItem: "资源台账", characterResourceEvent: "资源事件"};

export interface DataRow {
  id: string;
  updatedAt?: Date;
  [key: string]: unknown;
}
export interface RenameDelegate {
  findMany(input: object): Promise<DataRow[]>;
  findFirst(input: object): Promise<DataRow | null>;
  updateMany(input: object): Promise<{count: number}>;
}
export function renameDelegate(db: Prisma.TransactionClient, model: string): RenameDelegate {
  if (!renameCatalog.some(entry => entry.model === model)) throw new Error("Unsupported rename resource");
  return (db as unknown as Record<string, RenameDelegate>)[model];
}

export async function* readRenameDocuments(db: Prisma.TransactionClient, novelId: string): AsyncGenerator<RenameDocument> {
  for (const entry of renameCatalog) {
    let cursor: string | undefined;
    while (true) {
      const rows = await renameDelegate(db, entry.model).findMany({where: entry.where?.(novelId) ?? {novelId},
        orderBy: {id: "asc"}, take: 200, ...(cursor ? {cursor: {id: cursor}, skip: 1} : {})});
      for (const row of rows) {
        const chapterId = entry.model === "chapter" ? row.id : typeof row.chapterId === "string" ? row.chapterId : null;
        const order = typeof row.chapterOrder === "number" ? row.chapterOrder : entry.model === "chapter" && typeof row.order === "number" ? row.order : null;
        const sourceTitle = row.title ?? row.name;
        yield {model: entry.model, id: row.id, category: entry.category,
          title: `${entry.model === "chapter" ? `第 ${order} 章 · ` : ""}${String(row.title ?? row.name ?? resourceLabels[entry.model] ?? "关联资料")}`,
          titleUiMessage: entry.model === "chapter" ? {key: "characterRename:chapterResourceTitle", params: {order: order ?? "", title: String(sourceTitle ?? "")}}
            : sourceTitle == null ? {key: `characterRename:resources.${entry.model}`} : undefined,
          chapterId, chapterOrder: order, updatedAt: row.updatedAt ?? null,
          fields: Object.fromEntries(entry.fields.flatMap(field => typeof row[field] === "string" && row[field]
            ? [[field, row[field] as string]] : []))};
      }
      if (rows.length < 200) break;
      cursor = rows.at(-1)!.id;
    }
  }
  const binding = await db.outlineBookBinding.findUnique({where: {novelId}});
  if (binding) {
    const project = await db.outlineProject.findUnique({where: {id: binding.projectId}});
    const revision = project?.currentRevisionId ? await db.outlineRevision.findUnique({where: {id: project.currentRevisionId}}) : null;
    if (project && revision) yield {model: "outlineProject", id: project.id, category: "planning", title: `独立大纲 · ${project.title}`,
      titleUiMessage: {key: "characterRename:independentOutlineTitle", params: {title: project.title}},
      chapterId: null, chapterOrder: null, updatedAt: project.updatedAt, fields: {documentJson: revision.documentJson}};
    const source = await db.outlineRevision.findUnique({where: {id: binding.revisionId}});
    if (source) yield {model: "outlineBinding", id: binding.id, category: "planning", title: "本书采用的大纲",
      titleUiMessage: {key: "characterRename:adoptedOutlineTitle"},
      chapterId: null, chapterOrder: null, updatedAt: binding.updatedAt,
      fields: {documentJson: await readRenamedOutline(db, binding.id, source.documentJson)}};
  }
}

export async function readRenamedOutline(db: Pick<Prisma.TransactionClient, "characterRenameItem">, bindingId: string, original: string): Promise<string> {
  const latest = await db.characterRenameItem.findFirst({
    where: {model: "outlineBinding", entityId: bindingId, field: "documentJson", status: "applied",
      operation: {status: {in: ["applying", "partial", "completed", "completed_with_conflicts", "rolling_back"]}}},
    orderBy: [{operation: {createdAt: "desc"}}, {id: "desc"}], select: {afterText: true},
  });
  return latest?.afterText ?? original;
}
