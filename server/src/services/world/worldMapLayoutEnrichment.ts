import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  WorldLocationConnectionRelation,
  WorldStructuredData,
} from "@ai-novel/shared/types/world";
import { prisma } from "../../db/prisma";
import { withSqliteRetry } from "../../db/sqliteRetry";
import { AppError } from "../../middleware/errorHandler";
import { assertNovelDirectorVersion } from "../../modules/novel/director-routing";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { worldMapLayoutPrompt } from "../../prompting/prompts/world/worldMapLayout.prompts";
import { normalizeWorldStructuredData } from "./worldStructure";

export interface WorldMapLayoutEnrichmentResult {
  updatedLocations: number;
  addedConnections: number;
  addedForceRelations: number;
}

const enrichingBooks = new Set<string>();
const terminalStatuses = ["completed", "failed", "cancelled"];

function pairKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

function clampCoord(value: number): number {
  return Math.max(8, Math.min(92, Math.round(value)));
}

export class WorldMapLayoutEnrichmentService {
  async enrich(
    novelId: string,
    input: { provider: LLMProvider; model: string },
  ): Promise<WorldMapLayoutEnrichmentResult> {
    if (enrichingBooks.has(novelId)) {
      throw new AppError("本书正在规划世界地图布局，请稍候完成。", 409, { uiMessage: { key: "serviceErrors:theWorldMapLayoutIsBeingPlannedPleaseWait" } });
    }
    enrichingBooks.add(novelId);
    try {
      return await this.enrichOnce(novelId, input);
    } finally {
      enrichingBooks.delete(novelId);
    }
  }

  private async enrichOnce(
    novelId: string,
    input: { provider: LLMProvider; model: string },
  ): Promise<WorldMapLayoutEnrichmentResult> {
    await assertNovelDirectorVersion(novelId, "v2");
    const [novel, novelWorld, run] = await Promise.all([
      prisma.novel.findUniqueOrThrow({
        where: { id: novelId },
        select: { id: true, title: true, worldId: true, directorEpoch: true },
      }),
      prisma.novelWorld.findUnique({ where: { novelId } }),
      prisma.directorNextRun.findFirst({
        where: { novelId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: { control: true },
      }),
    ]);

    if (
      run?.control
      && (!terminalStatuses.includes(run.control.status)
        || (run.control.leaseExpiresAt && run.control.leaseExpiresAt > new Date()))
    ) {
      throw new AppError("请先等待当前创作结束，再优化世界地图布局。", 409, { uiMessage: { key: "serviceErrors:waitForWritingToFinishBeforeOptimizingTheMapLayout" } });
    }

    const libraryWorld = !novelWorld && novel.worldId
      ? await prisma.world.findUnique({ where: { id: novel.worldId } })
      : null;

    if (!novelWorld && !libraryWorld) {
      throw new AppError("本书尚未保存世界设定，无法规划地图布局。", 409, { uiMessage: { key: "serviceErrors:saveThisBooksWorldbuildingBeforePlanningAMap" } });
    }

    const rawStructure = novelWorld ? novelWorld.structuredDataJson : libraryWorld?.structureJson;
    if (!rawStructure?.trim()) {
      throw new AppError("本书尚未保存结构化地点资料，请先完善世界设定。", 409, { uiMessage: { key: "serviceErrors:addStructuredLocationsToTheWorldBeforePlanningAMap" } });
    }

    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(rawStructure);
    } catch {
      throw new AppError("世界结构资料读取失败，无法规划地图布局。", 422, { uiMessage: { key: "serviceErrors:couldntLoadTheWorldStructureToPlanTheMap" } });
    }

    const structure: WorldStructuredData = normalizeWorldStructuredData(parsedRaw);
    if (!structure.locations.length) {
      throw new AppError("本书暂无可定位的地点资料。", 409, { uiMessage: { key: "serviceErrors:noLocationsCanBePlacedOnTheMapYet" } });
    }

    const forceNameById = new Map(structure.forces.map((force) => [force.id, force.name]));
    const existingConnections = structure.relations.locationConnections ?? [];
    const existingForceRelations = structure.relations.forceRelations ?? [];

    const generated = await runStructuredPrompt({
      asset: worldMapLayoutPrompt,
      promptInput: {
        worldName: novelWorld?.title?.trim() || libraryWorld?.name || novel.title,
        worldSummary: structure.profile.summary || novelWorld?.coverSummary || libraryWorld?.overviewSummary || "",
        locations: structure.locations.map((loc) => ({
          id: loc.id,
          name: loc.name,
          region: loc.region,
          terrain: loc.terrain,
          summary: loc.summary,
          narrativeFunction: loc.narrativeFunction,
          x: loc.x,
          y: loc.y,
          directionHint: loc.directionHint,
          controllingForces: loc.controllingForceIds
            .map((id) => forceNameById.get(id))
            .filter((name): name is string => Boolean(name)),
        })),
        existingConnections: existingConnections.map((conn) => ({
          sourceLocationId: conn.sourceLocationId,
          targetLocationId: conn.targetLocationId,
          connectionType: conn.connectionType,
        })),
        forces: structure.forces.map((force) => ({
          id: force.id,
          name: force.name,
          type: force.type,
          summary: force.summary,
          currentObjective: force.currentObjective,
          pressure: force.pressure,
        })),
        hasExistingForceRelations: existingForceRelations.length > 0,
      },
      options: {
        ...input,
        temperature: 0.3,
        maxTokens: Math.min(4800, 900 + structure.locations.length * 180 + structure.forces.length * 80),
        novelId,
        taskId: run?.id,
        stage: "world_map_layout",
        scope: "world_map_layout",
        itemKey: "world_map_layout",
        entrypoint: "director_next",
      },
    });

    const locationById = new Map(generated.output.locations.map((item) => [item.id, item]));
    const validLocationIds = new Set(structure.locations.map((loc) => loc.id));
    const validForceIds = new Set([
      ...structure.forces.map((force) => force.id),
      ...structure.factions.map((faction) => faction.id),
    ]);

    let updatedLocations = 0;
    const nextLocations = structure.locations.map((loc) => {
      const suggestion = locationById.get(loc.id);
      if (!suggestion) return loc;
      updatedLocations += 1;
      return {
        ...loc,
        x: clampCoord(suggestion.x),
        y: clampCoord(suggestion.y),
        directionHint: suggestion.directionHint,
        region: loc.region?.trim() ? loc.region : suggestion.region?.trim() || loc.region,
        type: loc.type?.trim() ? loc.type : suggestion.landmarkKind || loc.type,
      };
    });

    const existingConnectionPairs = new Set(
      existingConnections
        .filter((conn) => validLocationIds.has(conn.sourceLocationId) && validLocationIds.has(conn.targetLocationId))
        .map((conn) => pairKey(conn.sourceLocationId, conn.targetLocationId)),
    );

    const addedConnectionsList: WorldLocationConnectionRelation[] = [];
    for (const conn of generated.output.connections ?? []) {
      if (conn.sourceLocationId === conn.targetLocationId) continue;
      if (!validLocationIds.has(conn.sourceLocationId) || !validLocationIds.has(conn.targetLocationId)) continue;
      const key = pairKey(conn.sourceLocationId, conn.targetLocationId);
      if (existingConnectionPairs.has(key)) continue;
      existingConnectionPairs.add(key);
      addedConnectionsList.push({
        id: `conn-${Date.now()}-${addedConnectionsList.length + 1}`,
        sourceLocationId: conn.sourceLocationId,
        targetLocationId: conn.targetLocationId,
        connectionType: conn.connectionType,
        ...(conn.routeType ? { routeType: conn.routeType } : {}),
        distanceHint: conn.distanceHint || "",
        narrativeUse: conn.narrativeUse || "",
      });
    }

    const existingForcePairs = new Set(
      existingForceRelations.map((rel) => pairKey(rel.sourceForceId, rel.targetForceId)),
    );
    const addedForceRelationsList = existingForceRelations.length === 0
      ? (generated.output.forceRelations ?? []).flatMap((rel, index) => {
        if (rel.sourceForceId === rel.targetForceId) return [];
        if (!validForceIds.has(rel.sourceForceId) || !validForceIds.has(rel.targetForceId)) return [];
        const key = pairKey(rel.sourceForceId, rel.targetForceId);
        if (existingForcePairs.has(key)) return [];
        existingForcePairs.add(key);
        return [{
          id: `frel-${Date.now()}-${index + 1}`,
          sourceForceId: rel.sourceForceId,
          targetForceId: rel.targetForceId,
          relation: rel.relation,
          tension: rel.tension || "",
          detail: rel.detail || "",
        }];
      })
      : [];

    const nextStructure: WorldStructuredData = {
      ...structure,
      locations: nextLocations,
      relations: {
        ...structure.relations,
        locationConnections: [...existingConnections, ...addedConnectionsList],
        forceRelations: [...existingForceRelations, ...addedForceRelationsList],
      },
    };
    const serialized = JSON.stringify(nextStructure);

    await withSqliteRetry(
      () => prisma.$transaction(async (tx) => {
        await assertNovelDirectorVersion(novelId, "v2", novel.directorEpoch, tx);
        if (novelWorld) {
          const saved = await tx.novelWorld.updateMany({
            where: { id: novelWorld.id, structuredDataJson: novelWorld.structuredDataJson },
            data: { structuredDataJson: serialized },
          });
          if (saved.count !== 1) {
            throw new AppError("本书世界设定已被其他操作更新，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:theBooksWorldbuildingChangedElsewhereRefreshAndTryAgain" } });
          }
        } else if (libraryWorld) {
          const saved = await tx.world.updateMany({
            where: { id: libraryWorld.id, structureJson: libraryWorld.structureJson },
            data: { structureJson: serialized, version: { increment: 1 } },
          });
          if (saved.count !== 1) {
            throw new AppError("关联世界设定已被其他操作更新，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:theLinkedWorldChangedElsewhereRefreshAndTryAgain" } });
          }
        }
      }),
      { label: "director_v2.world_map_layout" },
    );

    return {
      updatedLocations,
      addedConnections: addedConnectionsList.length,
      addedForceRelations: addedForceRelationsList.length,
    };
  }
}

export const worldMapLayoutEnrichmentService = new WorldMapLayoutEnrichmentService();
