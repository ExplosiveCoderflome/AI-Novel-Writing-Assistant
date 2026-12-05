import type {DirectorWorldMaterials} from "@ai-novel/shared/types/director/workspace";
import type {WorldFactionGraphEdge, WorldFactionGraphNode, WorldVisualizationPayload} from "@ai-novel/shared/types/world";

function controlledLocationsForForce(
  forceId: string,
  declared: string[] | undefined,
  structure: NonNullable<DirectorWorldMaterials["structure"]>,
  locationIds: Set<string>,
): string[] {
  const ids = new Set<string>();
  for (const id of declared ?? []) {
    if (locationIds.has(id)) ids.add(id);
  }
  for (const location of structure.locations) {
    if (location.controllingForceIds?.includes(forceId)) ids.add(location.id);
  }
  for (const control of structure.relations.locationControls ?? []) {
    if (control.forceId === forceId && locationIds.has(control.locationId)) ids.add(control.locationId);
  }
  return Array.from(ids);
}

/** Project saved structured facts. Layout may arrange nodes, but cannot invent world geography. */
export function projectSavedWorldVisualization(world: DirectorWorldMaterials | null): WorldVisualizationPayload | null {
  const structure = world?.structure;
  if (!structure) return null;
  const locationIds = new Set(structure.locations.map(location=>location.id));
  const factionNodes: WorldFactionGraphNode[] = [
    ...structure.forces.map(force => {
      const controlled = controlledLocationsForForce(force.id, force.controlledLocationIds, structure, locationIds);
      return {
        id: force.id,
        label: force.name,
        type: force.type || "other",
        ...(force.summary ? { summary: force.summary } : {}),
        ...(force.currentObjective ? { objective: force.currentObjective } : {}),
        ...(force.pressure ? { pressure: force.pressure } : {}),
        ...(force.leader ? { leader: force.leader } : {}),
        ...(force.baseOfPower ? { baseOfPower: force.baseOfPower } : {}),
        ...(force.narrativeRole ? { narrativeRole: force.narrativeRole } : {}),
        ...(force.factionId ? { factionId: force.factionId } : {}),
        ...(controlled.length ? { controlledLocationIds: controlled } : {}),
      };
    }),
    ...structure.factions.map(faction => ({
      id: faction.id,
      label: faction.name,
      type: "faction",
      ...(faction.doctrine || faction.position ? { summary: faction.doctrine || faction.position } : {}),
      ...(faction.position ? { position: faction.position } : {}),
      ...(faction.doctrine ? { doctrine: faction.doctrine } : {}),
      ...(faction.goals?.[0] ? { objective: faction.goals[0] } : {}),
    })),
  ];
  const forceIds = new Set(factionNodes.map(node=>node.id));
  const explicitForceEdges: WorldFactionGraphEdge[] = structure.relations.forceRelations
    .filter(relation=>forceIds.has(relation.sourceForceId) && forceIds.has(relation.targetForceId))
    .map(relation=>({
      source: relation.sourceForceId,
      target: relation.targetForceId,
      relation: relation.relation,
      ...(relation.tension ? { tension: relation.tension } : {}),
      ...(relation.detail ? { detail: relation.detail } : {}),
    }));
  const existingEdgePairs = new Set(explicitForceEdges.map(edge => `${edge.source}::${edge.target}`));
  const affiliationEdges: WorldFactionGraphEdge[] = structure.forces
    .filter(force => force.factionId && forceIds.has(force.factionId) && !existingEdgePairs.has(`${force.factionId}::${force.id}`) && !existingEdgePairs.has(`${force.id}::${force.factionId}`))
    .map(force => ({
      source: force.factionId!,
      target: force.id,
      relation: "统属",
      relationKind: "affiliation" as const,
    }));

  return {
    worldId: world.id ?? "",
    factionGraph: {
      nodes: factionNodes,
      edges: [...explicitForceEdges, ...affiliationEdges],
    },
    geographyMap: {
      nodes: structure.locations.map(location=>({
        id:location.id, label:location.name, x:location.x, y:location.y, directionHint:location.directionHint,
        ...(location.region ? { region: location.region } : {}),
        ...(location.type ? { landmarkKind: location.type } : {}),
        terrain:location.terrain, summary:location.summary, risk:location.risk,
        ...(location.riskLevel !== undefined ? { riskLevel: location.riskLevel } : {}),
        ...(location.entryConstraint ? { entryConstraint: location.entryConstraint } : {}),
        ...(location.exitCost ? { exitCost: location.exitCost } : {}),
        storyRelevance:location.storyRelevance || location.narrativeFunction,
        controllingForceIds: Array.from(new Set([
          ...location.controllingForceIds,
          ...structure.relations.locationControls.filter(control=>control.locationId===location.id).map(control=>control.forceId),
        ])),
      })),
      edges: (structure.relations.locationConnections ?? [])
        .filter(relation=>locationIds.has(relation.sourceLocationId) && locationIds.has(relation.targetLocationId))
        .map(relation=>({source:relation.sourceLocationId, target:relation.targetLocationId,
          relation:relation.connectionType,
          ...(relation.routeType ? { routeType: relation.routeType } : {}),
          distanceHint:relation.distanceHint, risk:relation.narrativeUse})),
    },
    powerTree: structure.rules.axioms.map(rule=>({level:rule.name, description:[rule.summary,
      rule.cost ? `代价：${rule.cost}` : "", rule.boundary ? `边界：${rule.boundary}` : ""].filter(Boolean).join("；")})),
    // The structure has no dated event collection. A conflict or rule is not a historical event.
    timeline: [],
  };
}
