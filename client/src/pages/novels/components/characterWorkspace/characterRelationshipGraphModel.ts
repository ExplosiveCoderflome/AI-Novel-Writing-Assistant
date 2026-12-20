import { compareCharacterNames, orderedCastLayout } from "./relationshipGraph/orderedLayout.ts";
import type { Character, CharacterRelation } from "@ai-novel/shared/types/novel";
import type { CharacterRelationStage } from "@ai-novel/shared/types/characterDynamics";
import type { UiMessage } from "@ai-novel/shared/types/api";
import { isProtagonistCharacter } from "./domain/identity";

export type RelationshipGraphMode = "all" | "current" | "tension" | "dynamic";

type RelationshipGraphMessages=Partial<Record<"label"|"sourceName"|"targetName",UiMessage>>;

function graphDefault(raw:string,key:string,field:keyof RelationshipGraphMessages,messages:RelationshipGraphMessages):string {
  messages[field]={key:"novelCharacterWorkspace:presentation."+key};
  return raw;
}

function reverseNameMessages(messages:RelationshipGraphMessages|undefined):RelationshipGraphMessages|undefined {
  if(!messages)return undefined;
  const result={...messages};
  if(messages.targetName)result.sourceName=messages.targetName;else delete result.sourceName;
  if(messages.sourceName)result.targetName=messages.sourceName;else delete result.targetName;
  return result;
}

// The visualization consumes a saved profile, without requiring persistence metadata.
export type RelationshipGraphCharacter = Pick<Character,
  "id" | "name" | "role" | "gender" | "castRole" | "storyFunction" | "relationToProtagonist" | "currentState" | "currentGoal">;

export interface RelationshipGraphNode {
  id: string;
  character: RelationshipGraphCharacter;
  x: number;
  y: number;
  relationCount: number;
  dynamicCount: number;
  isSelected: boolean;
}

export interface RelationshipGraphEdge {
  uiMessages?: RelationshipGraphMessages;
  id: string;
  source: string;
  target: string;
  sourceName: string;
  targetName: string;
  label: string;
  staticRelation?: CharacterRelation;
  dynamicStages: CharacterRelationStage[];
  isDynamic: boolean;
  isHighTension: boolean;
  weight: number;
}

export interface RelationshipGraphModel {
  nodes: RelationshipGraphNode[];
  edges: RelationshipGraphEdge[];
  totalEdgeCount: number;
  dynamicEdgeCount: number;
  highTensionEdgeCount: number;
}

const CANVAS_HEIGHT = 560;
const CURRENT_ROOT_X = 170;
const CURRENT_BRANCH_X = 560;
const CURRENT_BRANCH_Y_START = 140;
const CURRENT_BRANCH_Y_GAP = 182;

export function buildRelationshipGraphModel(input: {
  characters: RelationshipGraphCharacter[];
  staticRelations: CharacterRelation[];
  dynamicRelations: CharacterRelationStage[];
  selectedCharacterId: string;
  mode: RelationshipGraphMode;
}): RelationshipGraphModel {
  const characterById = new Map(input.characters.map((character) => [character.id, character]));
  const protagonist = input.characters.find(isProtagonistCharacter) ?? input.characters[0] ?? null;
  const edgesByPair = new Map<string, RelationshipGraphEdge>();

  for (const relation of input.staticRelations) {
    if (!characterById.has(relation.sourceCharacterId) || !characterById.has(relation.targetCharacterId)) {
      continue;
    }
    const pairKey = getPairKey(relation.sourceCharacterId, relation.targetCharacterId);
    const highTension = isStaticRelationHighTension(relation);
    const uiMessages: RelationshipGraphMessages = {};
    edgesByPair.set(pairKey, {
      id: pairKey,
      source: relation.sourceCharacterId,
      target: relation.targetCharacterId,
      sourceName: relation.sourceCharacterName || characterById.get(relation.sourceCharacterId)?.name || graphDefault("未知角色","unknownCharacter","sourceName",uiMessages),
      targetName: relation.targetCharacterName || characterById.get(relation.targetCharacterId)?.name || graphDefault("未知角色","unknownCharacter","targetName",uiMessages),
      label: compactText(relation.dynamicLabel) || compactText(relation.surfaceRelation) || graphDefault("关系","graphRelation","label",uiMessages),
      uiMessages,
      staticRelation: relation,
      dynamicStages: [],
      isDynamic: false,
      isHighTension: highTension,
      weight: highTension ? 2.4 : 1.4,
    });
  }

  for (const stage of input.dynamicRelations) {
    if (!characterById.has(stage.sourceCharacterId) || !characterById.has(stage.targetCharacterId)) {
      continue;
    }
    const pairKey = getPairKey(stage.sourceCharacterId, stage.targetCharacterId);
    const existing = edgesByPair.get(pairKey);
    const stageTension = isDynamicStageHighTension(stage);
    if (existing) {
      existing.dynamicStages.push(stage);
      existing.isDynamic = true;
      existing.isHighTension = existing.isHighTension || stageTension;
      existing.weight += stage.isCurrent ? 1.2 : 0.8;
      existing.label = stage.isCurrent ? stage.stageLabel : existing.label;
      if(stage.isCurrent&&existing.uiMessages)delete existing.uiMessages.label;
    } else {
      const uiMessages: RelationshipGraphMessages = {};
      edgesByPair.set(pairKey, {
        id: pairKey,
        source: stage.sourceCharacterId,
        target: stage.targetCharacterId,
        sourceName: stage.sourceCharacterName || characterById.get(stage.sourceCharacterId)?.name || graphDefault("未知角色","unknownCharacter","sourceName",uiMessages),
        targetName: stage.targetCharacterName || characterById.get(stage.targetCharacterId)?.name || graphDefault("未知角色","unknownCharacter","targetName",uiMessages),
        label: compactText(stage.stageLabel) || graphDefault("关系阶段","graphStage","label",uiMessages),
        uiMessages,
        dynamicStages: [stage],
        isDynamic: true,
        isHighTension: stageTension,
        weight: stage.isCurrent ? 2.2 : 1.6,
      });
    }
  }

  if (protagonist) {
    for (const character of input.characters) {
      if (character.id === protagonist.id || !compactText(character.relationToProtagonist)) {
        continue;
      }
      const pairKey = getPairKey(protagonist.id, character.id);
      if (!edgesByPair.has(pairKey)) {
        const uiMessages: RelationshipGraphMessages = {};
        edgesByPair.set(pairKey, {
          id: pairKey,
          source: protagonist.id,
          target: character.id,
          sourceName: protagonist.name,
          targetName: character.name,
          label: compactText(character.relationToProtagonist) || graphDefault("与主角关系","graphProtagonistRelation","label",uiMessages),
          uiMessages,
          dynamicStages: [],
          isDynamic: false,
          isHighTension: /敌|压|冲突|背叛|利用|怀疑|监视|威胁|秘密|隐瞒/.test(character.relationToProtagonist ?? ""),
          weight: 1.1,
        });
      }
    }
  }

  const allEdges = Array.from(edgesByPair.values());
  const filteredEdges = normalizeCurrentModeEdges(
    filterEdges(allEdges, input.mode, input.selectedCharacterId),
    input.mode,
    input.selectedCharacterId,
  );
  const visibleNodeIds = new Set<string>();
  for (const edge of filteredEdges) {
    visibleNodeIds.add(edge.source);
    visibleNodeIds.add(edge.target);
  }
  if (input.mode !== "all" && input.selectedCharacterId) {
    visibleNodeIds.add(input.selectedCharacterId);
  }
  if (input.mode === "all" || visibleNodeIds.size === 0) {
    input.characters.forEach((character) => visibleNodeIds.add(character.id));
  }

  const relationStats = computeRelationStats(allEdges);
  const visibleCharacters = input.characters.filter((character) => visibleNodeIds.has(character.id));
  const layout = input.mode === "current" && input.selectedCharacterId
    ? computeCurrentCharacterTreeLayout(visibleCharacters, filteredEdges, input.selectedCharacterId)
    : orderedCastLayout(visibleCharacters);
  const nodes = Array.from(layout, ([id, position]) => {
    const character = characterById.get(id)!;
    const stats = relationStats.get(id) ?? { relationCount: 0, dynamicCount: 0 };
    return { id, character, ...position, ...stats, isSelected: id === input.selectedCharacterId };
  });

  return {
    nodes,
    edges: filteredEdges,
    totalEdgeCount: allEdges.length,
    dynamicEdgeCount: allEdges.filter((edge) => edge.isDynamic).length,
    highTensionEdgeCount: allEdges.filter((edge) => edge.isHighTension).length,
  };
}

function filterEdges(
  edges: RelationshipGraphEdge[],
  mode: RelationshipGraphMode,
  selectedCharacterId: string,
): RelationshipGraphEdge[] {
  if (mode === "current") {
    return selectedCharacterId
      ? edges.filter((edge) => edge.source === selectedCharacterId || edge.target === selectedCharacterId)
      : edges;
  }
  if (mode === "tension") {
    return edges.filter((edge) => edge.isHighTension);
  }
  if (mode === "dynamic") {
    return edges.filter((edge) => edge.isDynamic);
  }
  return edges;
}

function normalizeCurrentModeEdges(
  edges: RelationshipGraphEdge[],
  mode: RelationshipGraphMode,
  selectedCharacterId: string,
): RelationshipGraphEdge[] {
  if (mode !== "current" || !selectedCharacterId) {
    return edges;
  }

  return edges.map((edge) => {
    if (edge.source === selectedCharacterId) {
      return edge;
    }
    if (edge.target !== selectedCharacterId) {
      return edge;
    }
    return {
      ...edge,
      id: `${edge.id}::from-current`,
      source: selectedCharacterId,
      target: edge.source,
      sourceName: edge.targetName,
      targetName: edge.sourceName,
      uiMessages: reverseNameMessages(edge.uiMessages),
    };
  });
}

function computeRelationStats(edges: RelationshipGraphEdge[]) {
  const stats = new Map<string, { relationCount: number; dynamicCount: number }>();
  for (const edge of edges) {
    for (const characterId of [edge.source, edge.target]) {
      const current = stats.get(characterId) ?? { relationCount: 0, dynamicCount: 0 };
      current.relationCount += 1;
      if (edge.isDynamic) {
        current.dynamicCount += 1;
      }
      stats.set(characterId, current);
    }
  }
  return stats;
}

function computeCurrentCharacterTreeLayout(
  characters: RelationshipGraphCharacter[],
  edges: RelationshipGraphEdge[],
  selectedCharacterId: string,
) {
  const characterById = new Map(characters.map((character) => [character.id, character]));
  const relatedIds = Array.from(new Set(edges
    .filter((edge) => edge.source === selectedCharacterId)
    .map((edge) => edge.target)
    .filter((id) => id !== selectedCharacterId && characterById.has(id))));
  const edgeByTarget = new Map(edges.map((edge) => [edge.target, edge]));
  const sortedRelatedIds = relatedIds.sort((first, second) => {
    const firstEdge = edgeByTarget.get(first);
    const secondEdge = edgeByTarget.get(second);
    const firstPriority = getCurrentTreePriority(characterById.get(first), firstEdge);
    const secondPriority = getCurrentTreePriority(characterById.get(second), secondEdge);
    if (firstPriority !== secondPriority) {
      return secondPriority - firstPriority;
    }
    return compareCharacterNames(characterById.get(first)!, characterById.get(second)!);
  });
  const branchCenterY = sortedRelatedIds.length <= 1
    ? CANVAS_HEIGHT / 2
    : CURRENT_BRANCH_Y_START + ((sortedRelatedIds.length - 1) * CURRENT_BRANCH_Y_GAP) / 2;
  const layout = new Map<string, { x: number; y: number }>();

  if (characterById.has(selectedCharacterId)) {
    layout.set(selectedCharacterId, {
      x: CURRENT_ROOT_X,
      y: branchCenterY,
    });
  }

  sortedRelatedIds.forEach((characterId, index) => {
    layout.set(characterId, {
      x: CURRENT_BRANCH_X,
      y: sortedRelatedIds.length <= 1
        ? CANVAS_HEIGHT / 2
        : CURRENT_BRANCH_Y_START + index * CURRENT_BRANCH_Y_GAP,
    });
  });

  const orphanCharacters = characters.filter((character) => !layout.has(character.id)).sort(compareCharacterNames);
  orphanCharacters.forEach((character, index) => {
    layout.set(character.id, {
      x: CURRENT_BRANCH_X,
      y: CURRENT_BRANCH_Y_START + (sortedRelatedIds.length + index) * CURRENT_BRANCH_Y_GAP,
    });
  });

  return layout;
}

function getCurrentTreePriority(character: RelationshipGraphCharacter | undefined, edge: RelationshipGraphEdge | undefined): number {
  let priority = edge?.weight ?? 0;
  if (edge?.isHighTension) {
    priority += 5;
  }
  if (edge?.isDynamic) {
    priority += 4;
  }
  if (character && isProtagonistCharacter(character)) {
    priority += 3;
  }
  if (character?.castRole === "antagonist" || character?.castRole === "pressure_source") {
    priority += 2;
  }
  if (character?.castRole === "ally" || character?.castRole === "mentor") {
    priority += 1;
  }
  return priority;
}

function getPairKey(first: string, second: string): string {
  return [first, second].sort().join("__");
}

function compactText(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function isStaticRelationHighTension(relation: CharacterRelation): boolean {
  const text = [
    relation.surfaceRelation,
    relation.hiddenTension,
    relation.conflictSource,
    relation.secretAsymmetry,
    relation.dynamicLabel,
    relation.nextTurnPoint,
  ].filter(Boolean).join(" ");
  return /敌|压|冲突|背叛|利用|怀疑|监视|威胁|秘密|隐瞒|对立|反转|代价/.test(text)
    || (relation.conflictScore ?? 0) >= 0.55;
}

function isDynamicStageHighTension(stage: CharacterRelationStage): boolean {
  const text = [stage.stageLabel, stage.stageSummary, stage.nextTurnPoint].filter(Boolean).join(" ");
  return /敌|压|冲突|背叛|利用|怀疑|监视|威胁|秘密|隐瞒|对立|反转|代价|升级/.test(text);
}
