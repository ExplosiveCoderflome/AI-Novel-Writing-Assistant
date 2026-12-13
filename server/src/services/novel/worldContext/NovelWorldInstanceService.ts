import type { StoryWorldSlice, StoryWorldSliceScope } from "@ai-novel/shared/types/storyWorldSlice";
import type { WorldBindingSupport, WorldStructuredData } from "@ai-novel/shared/types/world";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  NovelWorldAssetSummary,
  NovelWorldHandbook,
  NovelWorldSyncRecordSummary,
  NovelWorldSyncDiff,
  NovelWorldSyncInput,
  NovelWorldSyncSection,
} from "@ai-novel/shared/types/novelWorld";
import { prisma } from "../../../db/prisma";
import { getWorldGenerationTimeoutMs } from "../../settings/worldGeneration/timeoutSettings";
import {
  applyStructuredWorldToLegacyFields,
  buildWorldBindingSupport,
  normalizeWorldStructuredData,
  WORLD_STRUCTURE_SCHEMA_VERSION,
} from "../../world/worldStructure";
import { normalizeLayerStates } from "../../world/worldServiceShared";
import { serializeNovelWorldAssetRows, type WorldAssetRow } from "./novelWorldAssets";
import { buildNovelWorldHandbook, formatWorldTimestampIso, parseCommercialTags } from "./novelWorldProjection";
import { parseSyncPendingChanges } from "./novelWorldSyncPending";
import { listNovelWorldSyncRecords } from "./novelWorldSyncRecords";
import { NovelWorldSyncService } from "./NovelWorldSyncService";
import {
  buildCanonicalStoryInputDigest,
  normalizeStoryWorldSlice,
} from "../storyWorldSlice/storyWorldSlicePersistence";
import { runNovelThemeWorldGeneration } from "./novelThemeWorldGeneration";

function buildGeneratedOpeningWorldSlice(input: {
  novelId: string;
  worldId: string;
  sourceWorldId?: string | null;
  worldUpdatedAt: string;
  storyInput: string;
  sliceScope?: StoryWorldSliceScope;
  structure: WorldStructuredData;
  bindingSupport: WorldBindingSupport;
}): StoryWorldSlice {
  const storyInputDigest = buildCanonicalStoryInputDigest(input.storyInput);
  const sliceScope = input.sliceScope ?? "opening";
  return normalizeStoryWorldSlice({
    raw: {
      coreWorldFrame: input.structure.profile.summary || input.structure.profile.identity,
      appliedRules: input.structure.rules.axioms.slice(0, 4).map((item) => ({
        id: item.id,
        whyItMatters: "这是当前阶段人物行动需要遵守的世界规则。",
      })),
      activeForces: input.structure.forces.slice(0, 4).map((item) => ({
        id: item.id,
        roleInStory: "这是当前阶段会直接施加行动压力的势力。",
        pressure: item.pressure,
      })),
      activeLocations: input.structure.locations.slice(0, 4).map((item, index) => ({
        id: item.id,
        storyUse: index === 0 ? "当前阶段主要故事舞台。" : "当前阶段可进入或产生冲突的地点。",
        risk: item.risk,
      })),
      conflictCandidates: input.bindingSupport.compatibleConflicts.slice(0, 4),
      pressureSources: input.bindingSupport.highPressureForces.slice(0, 4),
      recommendedEntryPoints: input.bindingSupport.recommendedEntryPoints.slice(0, 4),
      forbiddenCombinations: input.bindingSupport.forbiddenCombinations,
      storyScopeBoundary: sliceScope === "opening"
        ? "当前为开篇阶段切片：先聚焦眼前核心舞台、势力与规则，不把暂未展开的外部势力、远期舞台或更高格局当作全书禁令；远期世界细节按后续阶段需要再补齐。"
        : "按全书世界框架约束当前冲突与规则，远期细节按阶段演进逐步展开。",
    },
    storyId: input.novelId,
    worldId: input.worldId,
    sourceWorldId: input.sourceWorldId ?? null,
    sourceWorldUpdatedAt: input.worldUpdatedAt,
    storyInputDigest,
    builtFromStructuredData: true,
    builderMode: "story_macro",
    sliceScope,
    structure: input.structure,
    bindingSupport: input.bindingSupport,
    overrides: {},
  });
}

export interface NovelWorldInstanceRow {
  id: string;
  novelId: string;
  sourceWorldId: string | null;
  sourceType: string;
  title: string | null;
  coverSummary: string | null;
  structuredDataJson: string | null;
  bindingContractJson: string | null;
  storySliceJson: string | null;
  storySliceOverridesJson: string | null;
  storySliceSchemaVersion: number;
  storySliceBuiltAt: Date | string | null;
  storySliceDigest: string | null;
  syncEnabled: boolean;
  syncDirection: string;
  syncBaseVersion: number | null;
  lastSyncedAt: Date | string | null;
  syncPendingChangesJson: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface NovelWorldInstanceView {
  hasNovelWorld: boolean;
  novelWorld: {
    id: string;
    novelId: string;
    sourceWorldId: string | null;
    sourceType: string;
    title: string | null;
    coverSummary: string | null;
    syncEnabled: boolean;
    syncDirection: string;
    syncBaseVersion: number | null;
    lastSyncedAt: string | null;
    syncPendingChangeCount: number;
    syncPendingSections: NovelWorldSyncSection[];
    syncPendingSummary: string | null;
    hasStructuredData: boolean;
    hasStorySlice: boolean;
    storySliceBuiltAt: string | null;
    createdAt: string;
    updatedAt: string;
  } | null;
  handbook?: NovelWorldHandbook | null;
  assets: NovelWorldAssetSummary[];
  syncHistory: NovelWorldSyncRecordSummary[];
}

interface LegacyNovelWorldSourceRow {
  novelId: string;
  worldId: string | null;
  storyWorldSliceJson: string | null;
  storyWorldSliceOverridesJson: string | null;
  storyWorldSliceSchemaVersion: number;
  novelCreatedAt: Date | string;
  novelUpdatedAt: Date | string;
  worldName: string | null;
  worldSummary: string | null;
  structureJson: string | null;
  bindingSupportJson: string | null;
  worldVersion: number | null;
}

export class NovelWorldInstanceService {
  private readonly syncService = new NovelWorldSyncService((novelId) => this.ensureFromLegacyNovel(novelId));

  private serializeView(
    row: NovelWorldInstanceRow | null,
    assets: NovelWorldAssetSummary[] = serializeNovelWorldAssetRows([]),
    syncHistory: NovelWorldSyncRecordSummary[] = [],
  ): NovelWorldInstanceView {
    if (!row) {
      return {
        hasNovelWorld: false,
        novelWorld: null,
        handbook: null,
        assets: [],
        syncHistory: [],
      };
    }
    const syncPending = parseSyncPendingChanges(row.syncPendingChangesJson);
    return {
      hasNovelWorld: true,
      novelWorld: {
        id: row.id,
        novelId: row.novelId,
        sourceWorldId: row.sourceWorldId,
        sourceType: row.sourceType,
        title: row.title,
        coverSummary: row.coverSummary,
        syncEnabled: row.syncEnabled,
        syncDirection: row.syncDirection,
        syncBaseVersion: row.syncBaseVersion,
        lastSyncedAt: formatWorldTimestampIso(row.lastSyncedAt),
        syncPendingChangeCount: syncPending.differenceCount,
        syncPendingSections: syncPending.sections,
        syncPendingSummary: syncPending.summary,
        hasStructuredData: Boolean(row.structuredDataJson?.trim()),
        hasStorySlice: Boolean(row.storySliceJson?.trim()),
        storySliceBuiltAt: formatWorldTimestampIso(row.storySliceBuiltAt),
        createdAt: formatWorldTimestampIso(row.createdAt) ?? new Date(row.createdAt).toISOString(),
        updatedAt: formatWorldTimestampIso(row.updatedAt) ?? new Date(row.updatedAt).toISOString(),
      },
      handbook: buildNovelWorldHandbook(row),
      assets,
      syncHistory,
    };
  }

  private async getAssetSummaries(row: NovelWorldInstanceRow | null): Promise<NovelWorldAssetSummary[]> {
    if (!row) {
      return [];
    }
    try {
      const rows = await prisma.$queryRaw<WorldAssetRow[]>`
        SELECT
          "id",
          "assetType",
          "title",
          "description",
          "status",
          "thumbnailUrl",
          "version",
          "renderDataJson",
          "updatedAt"
        FROM "WorldAsset"
        WHERE "novelWorldId" = ${row.id}
           OR (${row.sourceWorldId} IS NOT NULL AND "worldId" = ${row.sourceWorldId})
        ORDER BY "updatedAt" DESC
      `;
      return serializeNovelWorldAssetRows(rows);
    } catch {
      return serializeNovelWorldAssetRows([]);
    }
  }

  async getByNovelId(novelId: string): Promise<NovelWorldInstanceRow | null> {
    const rows = await prisma.$queryRaw<NovelWorldInstanceRow[]>`
      SELECT
        "id",
        "novelId",
        "sourceWorldId",
        "sourceType",
        "title",
        "coverSummary",
        "structuredDataJson",
        "bindingContractJson",
        "storySliceJson",
        "storySliceOverridesJson",
        "storySliceSchemaVersion",
        "storySliceBuiltAt",
        "storySliceDigest",
        "syncEnabled",
        "syncDirection",
        "syncBaseVersion",
        "lastSyncedAt",
        "syncPendingChangesJson",
        "createdAt",
        "updatedAt"
      FROM "NovelWorld"
      WHERE "novelId" = ${novelId}
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  async getNovelWorldView(novelId: string): Promise<NovelWorldInstanceView> {
    const row = await this.ensureFromLegacyNovel(novelId);
    return this.serializeView(row, await this.getAssetSummaries(row), await listNovelWorldSyncRecords(row?.id));
  }

  async ensureFromLegacyNovel(novelId: string): Promise<NovelWorldInstanceRow | null> {
    const existing = await this.getByNovelId(novelId);
    if (existing) {
      return existing;
    }

    const rows = await prisma.$queryRaw<LegacyNovelWorldSourceRow[]>`
      SELECT
        n."id" AS "novelId",
        n."worldId" AS "worldId",
        n."storyWorldSliceJson" AS "storyWorldSliceJson",
        n."storyWorldSliceOverridesJson" AS "storyWorldSliceOverridesJson",
        n."storyWorldSliceSchemaVersion" AS "storyWorldSliceSchemaVersion",
        n."createdAt" AS "novelCreatedAt",
        n."updatedAt" AS "novelUpdatedAt",
        w."name" AS "worldName",
        COALESCE(w."overviewSummary", w."description") AS "worldSummary",
        w."structureJson" AS "structureJson",
        w."bindingSupportJson" AS "bindingSupportJson",
        w."version" AS "worldVersion"
      FROM "Novel" n
      LEFT JOIN "World" w ON w."id" = n."worldId"
      WHERE n."id" = ${novelId}
      LIMIT 1
    `;
    const source = rows[0];
    if (!source) {
      throw new Error("小说不存在。");
    }
    if (!source.worldId && !source.storyWorldSliceJson && !source.storyWorldSliceOverridesJson) {
      return null;
    }

    const novelWorldId = `novel_world_${source.novelId}`;
    const sourceType = source.worldId ? "imported" : "manual";
    const storySliceBuiltAt = source.storyWorldSliceJson ? source.novelUpdatedAt : null;
    await prisma.$executeRaw`
      INSERT INTO "NovelWorld" (
        "id",
        "novelId",
        "sourceWorldId",
        "sourceType",
        "title",
        "coverSummary",
        "structuredDataJson",
        "bindingContractJson",
        "storySliceJson",
        "storySliceOverridesJson",
        "storySliceSchemaVersion",
        "storySliceBuiltAt",
        "storySliceDigest",
        "syncEnabled",
        "syncDirection",
        "syncBaseVersion",
        "createdAt",
        "updatedAt"
      ) VALUES (
        ${novelWorldId},
        ${source.novelId},
        ${source.worldId},
        ${sourceType},
        ${source.worldName},
        ${source.worldSummary},
        ${source.structureJson},
        ${source.bindingSupportJson},
        ${source.storyWorldSliceJson},
        ${source.storyWorldSliceOverridesJson},
        ${source.storyWorldSliceSchemaVersion},
        ${storySliceBuiltAt},
        ${null},
        ${false},
        ${"none"},
        ${source.worldVersion},
        ${source.novelCreatedAt},
        ${source.novelUpdatedAt}
      )
      ON CONFLICT ("novelId") DO NOTHING
    `;
    return this.getByNovelId(novelId);
  }

  async persistStorySlice(novelId: string, slice: StoryWorldSlice | null, overridesJson?: string | null): Promise<void> {
    const novelWorld = await this.ensureFromLegacyNovel(novelId);
    if (!novelWorld) {
      return;
    }
    const sliceJson = slice ? JSON.stringify(slice) : null;
    const builtAt = slice?.metadata.builtAt ?? null;
    const digest = slice?.metadata.storyInputDigest ?? null;
    await prisma.$executeRaw`
      UPDATE "NovelWorld"
      SET
        "storySliceJson" = ${sliceJson},
        "storySliceOverridesJson" = COALESCE(${overridesJson ?? null}, "storySliceOverridesJson"),
        "storySliceSchemaVersion" = ${slice?.metadata.schemaVersion ?? novelWorld.storySliceSchemaVersion},
        "storySliceBuiltAt" = ${builtAt},
        "storySliceDigest" = ${digest}
      WHERE "novelId" = ${novelId}
    `;
  }

  async importFromWorldLibrary(input: {
    novelId: string;
    worldId: string;
    syncEnabled?: boolean;
    syncDirection?: "push" | "pull" | "bidirectional" | "none";
  }): Promise<NovelWorldInstanceView> {
    const world = await prisma.world.findUnique({
      where: { id: input.worldId },
      select: {
        id: true,
        name: true,
        description: true,
        overviewSummary: true,
        structureJson: true,
        bindingSupportJson: true,
        version: true,
      },
    });
    if (!world) {
      throw new Error("世界不存在。");
    }
    const novel = await prisma.novel.findUnique({
      where: { id: input.novelId },
      select: { id: true },
    });
    if (!novel) {
      throw new Error("小说不存在。");
    }

    const novelWorldId = `novel_world_${input.novelId}`;
    const syncEnabled = input.syncEnabled ?? false;
    const syncDirection = input.syncDirection ?? "none";
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.novel.update({
        where: { id: input.novelId },
        data: {
          worldId: world.id,
          storyWorldSliceJson: null,
          storyWorldSliceOverridesJson: null,
        },
      });
      await tx.$executeRaw`
        INSERT INTO "NovelWorld" (
          "id",
          "novelId",
          "sourceWorldId",
          "sourceType",
          "title",
          "coverSummary",
          "structuredDataJson",
          "bindingContractJson",
          "storySliceJson",
          "storySliceOverridesJson",
          "storySliceSchemaVersion",
          "storySliceBuiltAt",
          "storySliceDigest",
          "syncEnabled",
          "syncDirection",
          "syncBaseVersion",
          "createdAt",
          "updatedAt"
        ) VALUES (
          ${novelWorldId},
          ${input.novelId},
          ${world.id},
          ${"imported"},
          ${world.name},
          ${world.overviewSummary ?? world.description},
          ${world.structureJson},
          ${world.bindingSupportJson},
          ${null},
          ${null},
          ${1},
          ${null},
          ${null},
          ${syncEnabled},
          ${syncDirection},
          ${world.version},
          ${now},
          ${now}
        )
        ON CONFLICT ("novelId") DO UPDATE SET
          "sourceWorldId" = EXCLUDED."sourceWorldId",
          "sourceType" = EXCLUDED."sourceType",
          "title" = EXCLUDED."title",
          "coverSummary" = EXCLUDED."coverSummary",
          "structuredDataJson" = EXCLUDED."structuredDataJson",
          "bindingContractJson" = EXCLUDED."bindingContractJson",
          "storySliceJson" = NULL,
          "storySliceOverridesJson" = NULL,
          "storySliceBuiltAt" = NULL,
          "storySliceDigest" = NULL,
          "syncEnabled" = EXCLUDED."syncEnabled",
          "syncDirection" = EXCLUDED."syncDirection",
          "syncBaseVersion" = EXCLUDED."syncBaseVersion",
          "updatedAt" = ${now}
      `;
    });

    return this.getNovelWorldView(input.novelId);
  }

  async generateFromNovelTheme(input: {
    novelId: string;
    /**
     * Kept for request compatibility. A world generated inside a novel is
     * always created in the world library and bound back to the novel.
     */
    saveToLibrary?: boolean;
    provider?: LLMProvider;
    model?: string;
    temperature?: number;
    storyMacroContext?: string;
    bookContractContext?: string;
    openingOnly?: boolean;
  }): Promise<NovelWorldInstanceView> {
    const novel = await prisma.novel.findUnique({
      where: { id: input.novelId },
      select: {
        id: true,
        title: true,
        description: true,
        targetAudience: true,
        bookSellingPoint: true,
        first30ChapterPromise: true,
        commercialTagsJson: true,
        genre: { select: { name: true } },
        primaryStoryMode: { select: { name: true } },
        secondaryStoryMode: { select: { name: true } },
        storyMacroPlan: { select: { storyInput: true } },
      },
    });
    if (!novel) {
      throw new Error("小说不存在。");
    }

    const timeoutMs = await getWorldGenerationTimeoutMs();
    const result = await runNovelThemeWorldGeneration(
      {
        novelTitle: novel.title,
        description: novel.description ?? "",
        targetAudience: novel.targetAudience ?? "",
        bookSellingPoint: novel.bookSellingPoint ?? "",
        first30ChapterPromise: novel.first30ChapterPromise ?? "",
        commercialTags: parseCommercialTags(novel.commercialTagsJson),
        genreName: novel.genre?.name ?? "",
        primaryStoryModeName: novel.primaryStoryMode?.name ?? "",
        secondaryStoryModeName: novel.secondaryStoryMode?.name ?? "",
        storyMacroContext: input.storyMacroContext,
        bookContractContext: input.bookContractContext,
        openingOnly: input.openingOnly,
      },
      {
        novelId: input.novelId,
        provider: input.provider,
        model: input.model,
        temperature: input.temperature ?? 0.5,
        timeoutMs,
        entrypoint: "novel-world-generate",
      },
    );

    const structuredData = normalizeWorldStructuredData(result.output.structuredData);
    structuredData.metadata = {
      ...structuredData.metadata,
      schemaVersion: WORLD_STRUCTURE_SCHEMA_VERSION,
      seededFrom: "novel-theme",
      lastGeneratedAt: new Date().toISOString(),
    };
    const bindingSupport = buildWorldBindingSupport(structuredData);
    const title = result.output.title.trim() || `${novel.title}世界`;
    const coverSummary = result.output.coverSummary.trim() || structuredData.profile.summary || null;
    const worldType = result.output.worldType.trim() || structuredData.profile.identity || "custom";
    const structuredFields = applyStructuredWorldToLegacyFields(structuredData, {
      id: "",
      name: title,
      worldType,
      description: coverSummary,
      overviewSummary: coverSummary,
      axioms: null,
      background: null,
      geography: null,
      cultures: null,
      magicSystem: null,
      politics: null,
      races: null,
      religions: null,
      technology: null,
      conflicts: null,
      history: null,
      economy: null,
      factions: null,
      selectedElements: null,
      structureJson: null,
      bindingSupportJson: null,
      structureSchemaVersion: WORLD_STRUCTURE_SCHEMA_VERSION,
    }, bindingSupport);
    const structuredDataJson = structuredFields.structureJson as string;
    const bindingContractJson = structuredFields.bindingSupportJson as string;
    const novelWorldId = `novel_world_${input.novelId}`;
    const generationPolicyJson = JSON.stringify({
      promptId: result.meta.invocation.promptId,
      promptVersion: result.meta.invocation.promptVersion,
      provider: result.meta.provider ?? input.provider ?? null,
      model: result.meta.model ?? input.model ?? null,
      temperature: input.temperature ?? 0.5,
      saveToLibrary: true,
      generationScope: input.openingOnly ? "opening_slice" : "book_world",
    });
    const generatedFromThemeJson = JSON.stringify({
      novelTitle: novel.title,
      description: novel.description ?? null,
      targetAudience: novel.targetAudience ?? null,
      bookSellingPoint: novel.bookSellingPoint ?? null,
      first30ChapterPromise: novel.first30ChapterPromise ?? null,
      commercialTags: parseCommercialTags(novel.commercialTagsJson),
      genreName: novel.genre?.name ?? null,
      primaryStoryModeName: novel.primaryStoryMode?.name ?? null,
      secondaryStoryModeName: novel.secondaryStoryMode?.name ?? null,
      storyMacroContext: input.storyMacroContext ?? null,
      bookContractContext: input.bookContractContext ?? null,
    });

    await prisma.$transaction(async (tx) => {
      const world = await tx.world.create({
        data: {
          name: title,
          description: (structuredFields.description as string | null | undefined) ?? coverSummary,
          worldType,
          templateKey: "custom",
          axioms: structuredFields.axioms as string | null | undefined,
          geography: structuredFields.geography as string | null | undefined,
          politics: structuredFields.politics as string | null | undefined,
          conflicts: structuredFields.conflicts as string | null | undefined,
          factions: structuredFields.factions as string | null | undefined,
          status: "draft",
          layerStates: JSON.stringify(normalizeLayerStates(undefined)),
          overviewSummary: (structuredFields.overviewSummary as string | null | undefined) ?? coverSummary,
          structureJson: structuredDataJson,
          bindingSupportJson: bindingContractJson,
          structureSchemaVersion: WORLD_STRUCTURE_SCHEMA_VERSION,
        },
      });
      const sourceWorldId = world.id;
      const savedToLibraryAt = new Date();
      const canonicalStoryInput = novel.storyMacroPlan?.storyInput?.trim()
        || novel.description?.trim()
        || "";
      const openingSlice = buildGeneratedOpeningWorldSlice({
        novelId: input.novelId,
        worldId: novelWorldId,
        sourceWorldId,
        worldUpdatedAt: savedToLibraryAt.toISOString(),
        storyInput: canonicalStoryInput,
        sliceScope: input.openingOnly ? "opening" : "book",
        structure: structuredData,
        bindingSupport,
      });
      const openingSliceJson = JSON.stringify(openingSlice);
      await tx.worldSnapshot.create({
        data: {
          worldId: world.id,
          label: "novel-theme-generated",
          data: JSON.stringify(world),
        },
      });

      await tx.novel.update({
        where: { id: input.novelId },
        data: {
          worldId: sourceWorldId,
          storyWorldSliceJson: openingSliceJson,
          storyWorldSliceOverridesJson: null,
        },
      });

      await tx.$executeRaw`
        INSERT INTO "NovelWorld" (
          "id",
          "novelId",
          "sourceWorldId",
          "sourceType",
          "title",
          "coverSummary",
          "structuredDataJson",
          "bindingContractJson",
          "storySliceJson",
          "storySliceOverridesJson",
          "storySliceSchemaVersion",
          "storySliceBuiltAt",
          "storySliceDigest",
          "syncEnabled",
          "syncDirection",
          "syncBaseVersion",
          "generationPolicyJson",
          "generatedFromThemeJson",
          "savedToLibraryAt",
          "createdAt",
          "updatedAt"
        ) VALUES (
          ${novelWorldId},
          ${input.novelId},
          ${sourceWorldId},
          ${"generated"},
          ${title},
          ${coverSummary},
          ${structuredDataJson},
          ${bindingContractJson},
          ${openingSliceJson},
          ${null},
          ${1},
          ${savedToLibraryAt},
          ${openingSlice.metadata.storyInputDigest},
          ${true},
          ${"bidirectional"},
          ${1},
          ${generationPolicyJson},
          ${generatedFromThemeJson},
          ${savedToLibraryAt},
          ${savedToLibraryAt},
          ${savedToLibraryAt}
        )
        ON CONFLICT ("novelId") DO UPDATE SET
          "sourceWorldId" = EXCLUDED."sourceWorldId",
          "sourceType" = EXCLUDED."sourceType",
          "title" = EXCLUDED."title",
          "coverSummary" = EXCLUDED."coverSummary",
          "structuredDataJson" = EXCLUDED."structuredDataJson",
          "bindingContractJson" = EXCLUDED."bindingContractJson",
          "storySliceJson" = EXCLUDED."storySliceJson",
          "storySliceOverridesJson" = NULL,
          "storySliceBuiltAt" = EXCLUDED."storySliceBuiltAt",
          "storySliceDigest" = EXCLUDED."storySliceDigest",
          "syncEnabled" = EXCLUDED."syncEnabled",
          "syncDirection" = EXCLUDED."syncDirection",
          "syncBaseVersion" = EXCLUDED."syncBaseVersion",
          "generationPolicyJson" = EXCLUDED."generationPolicyJson",
          "generatedFromThemeJson" = EXCLUDED."generatedFromThemeJson",
          "savedToLibraryAt" = EXCLUDED."savedToLibraryAt",
          "updatedAt" = ${savedToLibraryAt}
      `;
    });

    return this.getNovelWorldView(input.novelId);
  }

  async getSyncDiff(novelId: string): Promise<NovelWorldSyncDiff> {
    return this.syncService.getSyncDiff(novelId);
  }

  async syncWithLibrary(novelId: string, input: NovelWorldSyncInput): Promise<NovelWorldSyncDiff> {
    return this.syncService.syncWithLibrary(novelId, input);
  }
}
