import { z } from "zod";

export interface CharacterAgencyProfile {
  characterId: string;
  name: string;
  longTermGoal: string;
  currentGoal: string;
  knownFacts: string[];
  misconceptions: string[];
  hiddenSecrets: string[];
  coreDesire: string;
  greatestFear: string;
  moralLine: string;
  availableResources: string[];
  currentRelations: string[];
}

export const characterAgencyActionOutputSchema = z.object({
  proposedAction: z.string().min(1),
  groundingKnownFact: z.string().min(1),
  usedResource: z.string().optional().nullable(),
  motivationExplanation: z.string().min(1),
  targetCharacterNames: z.array(z.string().min(1)).max(5).default([]),
  expectedWorldEffect: z.string().min(1),
  respectsMoralLine: z.boolean(),
});

export type CharacterAgencyActionModelOutput = z.infer<typeof characterAgencyActionOutputSchema>;

export interface CharacterAgencyRoundTurn {
  round: number;
  characterId: string;
  characterName: string;
  proposedAction: string;
  groundingKnownFact: string;
  usedResource: string | null;
  motivationExplanation: string;
  targetCharacterNames: string[];
  expectedWorldEffect: string;
  respectsMoralLine: boolean;
}

export interface CharacterAgencyCollision {
  round: number;
  involvedCharacters: string[];
  sharedTarget: string;
  summary: string;
}

export interface CharacterAgencySimulationResult {
  novelId: string;
  atChapterOrder: number;
  /** Strictly true: simulation operates purely in draft memory with zero mainline DB writes. */
  draftOnly: true;
  maxCharactersCap: number;
  maxRoundsCap: number;
  roundsExecuted: number;
  totalModelCalls: number;
  isolatedCharactersCount: number;
  droppedExcessCharacterIds: string[];
  turns: CharacterAgencyRoundTurn[];
  detectedCollisions: CharacterAgencyCollision[];
}
