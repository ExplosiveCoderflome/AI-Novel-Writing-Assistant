import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  CharacterAgencyCollision,
  CharacterAgencyProfile,
  CharacterAgencyRoundTurn,
  CharacterAgencySimulationResult,
} from "@ai-novel/shared/types/novel/characterAgency";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { characterAgencyTurnPrompt } from "../../../prompting/prompts/novel/agency/characterAgency.prompts";

export const MAX_AGENCY_SIMULATION_CHARACTERS = 5;
export const MAX_AGENCY_SIMULATION_ROUNDS = 2;

/**
 * Bounded, strictly isolated, draft-only character agency simulation (D8 P1).
 *
 * Hard Safeguards:
 * - Capped at 5 core characters and 2 simulation rounds to keep token cost bounded.
 * - Each character turn receives ONLY that single character's own profile (strict secret
 *   isolation — sibling characters' `hiddenSecrets` NEVER enter another character's prompt!).
 * - Zero writes to chapters, world state, or character records.
 */
export async function simulateCharacterAgencyDraft(input: {
  novelId: string;
  atChapterOrder: number;
  publicSituationSummary: string;
  characters: CharacterAgencyProfile[];
  rounds?: number;
  provider?: LLMProvider;
  model?: string;
  taskId?: string;
  runId?: string;
  chapterId?: string;
  stage?: string;
  entrypoint?: string;
  signal?: AbortSignal;
  runModelCall?: <T>(
    meta: { round: number; characterId: string; callIndex: number },
    fn: () => Promise<T>,
  ) => Promise<T>;
}): Promise<CharacterAgencySimulationResult> {
  const roundsToRun = Math.max(1, Math.min(MAX_AGENCY_SIMULATION_ROUNDS, Math.floor(input.rounds ?? 1)));
  const activeCharacters = input.characters.slice(0, MAX_AGENCY_SIMULATION_CHARACTERS);
  const droppedExcessCharacterIds = input.characters
    .slice(MAX_AGENCY_SIMULATION_CHARACTERS)
    .map((c) => c.characterId);

  const novel = await prisma.novel.findUnique({
    where: { id: input.novelId },
    select: { title: true },
  });
  const bookTitle = novel?.title ?? "当前作品";

  const turns: CharacterAgencyRoundTurn[] = [];
  const detectedCollisions: CharacterAgencyCollision[] = [];
  let publicEventsFromPreviousRound: string[] = [];
  let totalModelCalls = 0;

  for (let round = 1; round <= roundsToRun; round += 1) {
    const roundTurns: CharacterAgencyRoundTurn[] = [];
    for (const character of activeCharacters) {
      totalModelCalls += 1;
      const callIndex = totalModelCalls;
      const invoke = () => runStructuredPrompt({
        asset: characterAgencyTurnPrompt,
        promptInput: {
          bookTitle,
          atChapterOrder: input.atChapterOrder,
          round,
          publicSituationSummary: input.publicSituationSummary,
          character,
          publicEventsFromPreviousRound,
        },
        options: {
          novelId: input.novelId,
          ...(input.taskId ? { taskId: input.taskId } : {}),
          ...(input.runId ? { runId: input.runId } : {}),
          ...(input.chapterId ? { chapterId: input.chapterId } : {}),
          stage: input.stage ?? "experimental_character_agency",
          entrypoint: input.entrypoint ?? "director_v2",
          ...(input.signal ? { signal: input.signal } : {}),
          provider: input.provider,
          model: input.model,
          temperature: 0.45,
        },
      });
      const result = input.runModelCall
        ? await input.runModelCall({ round, characterId: character.characterId, callIndex }, invoke)
        : await invoke();

      const out = result.output;
      roundTurns.push({
        round,
        characterId: character.characterId,
        characterName: character.name,
        proposedAction: out.proposedAction,
        groundingKnownFact: out.groundingKnownFact,
        usedResource: out.usedResource ?? null,
        motivationExplanation: out.motivationExplanation,
        targetCharacterNames: out.targetCharacterNames,
        expectedWorldEffect: out.expectedWorldEffect,
        respectsMoralLine: out.respectsMoralLine,
      });
    }

    turns.push(...roundTurns);

    // Detect action collisions when >= 2 characters target the same character/entity in the same round
    const actorsByTarget = new Map<string, string[]>();
    for (const t of roundTurns) {
      for (const target of t.targetCharacterNames) {
        const list = actorsByTarget.get(target) ?? [];
        if (!list.includes(t.characterName)) list.push(t.characterName);
        actorsByTarget.set(target, list);
      }
    }
    for (const [sharedTarget, actors] of actorsByTarget.entries()) {
      if (actors.length >= 2) {
        detectedCollisions.push({
          round,
          involvedCharacters: actors,
          sharedTarget,
          summary: `第 ${round} 轮中，${actors.join("、")} 同时对「${sharedTarget}」采取行动，存在直接冲突或交汇机会`,
        });
      }
    }

    // Only publicly observable world effects carry to the next round — NEVER private motivations or secrets!
    publicEventsFromPreviousRound = roundTurns.map(
      (t) => `${t.characterName} 行动引发了可见动向：${t.expectedWorldEffect}`,
    );
  }

  return {
    novelId: input.novelId,
    atChapterOrder: input.atChapterOrder,
    draftOnly: true,
    maxCharactersCap: MAX_AGENCY_SIMULATION_CHARACTERS,
    maxRoundsCap: MAX_AGENCY_SIMULATION_ROUNDS,
    roundsExecuted: roundsToRun,
    totalModelCalls,
    isolatedCharactersCount: activeCharacters.length,
    droppedExcessCharacterIds,
    turns,
    detectedCollisions,
  };
}
