import { parseChapterScenePlan } from "@ai-novel/shared/types/chapterLengthControl";
import type { PlannerOutput } from "../plannerOutputNormalization";
import { compactPlannerText as compactText, takeUniquePlannerItems as takeUnique } from "../plannerStateDirectives";
import type { PreparedChapterPlan } from "./prepare";

function firstNonEmptySentence(text: string | null | undefined): string {
  const trimmed = text?.trim() ?? "";
  if (!trimmed) return "";
  const first = trimmed.split(/[。\n！？!?]/u).map((part) => part.trim()).find(Boolean);
  return first || trimmed.slice(0, 140);
}

function detectParticipantsFromContract(
  characters: PreparedChapterPlan["projection"]["characters"],
  haystack: string,
): string[] {
  if (!haystack.trim() || characters.length === 0) return [];
  const matched: string[] = [];
  for (const character of characters) {
    const name = character.name?.trim();
    if (name && haystack.includes(name)) {
      matched.push(name);
    }
  }
  return takeUnique(matched, 8);
}

/**
 * Deterministically projects a StoryPlan from an already-AI-generated chapter
 * execution contract (`taskSheet` + `sceneCards`), avoiding a redundant
 * `plannerChapterPlanPrompt` LLM call during chapter preparation.
 *
 * Returns `null` when no complete execution contract exists or when an explicit
 * replan requires fresh AI planning.
 */
export function deriveChapterPlannerOutputFromExecutionContract(
  prepared: PreparedChapterPlan,
): PlannerOutput | null {
  const { chapter, defaultMetadata, characters, anchoredVolumeChapter, replanContext } = prepared.projection;
  if (replanContext) return null;

  const taskSheet = chapter.taskSheet?.trim();
  if (!taskSheet || !chapter.sceneCards?.trim()) return null;

  const scenePlan = parseChapterScenePlan(chapter.sceneCards, {
    targetWordCount: chapter.targetWordCount ?? undefined,
  });
  if (!scenePlan || scenePlan.scenes.length === 0) return null;

  const readerExperience = scenePlan.readerExperience;
  const sceneTexts = scenePlan.scenes
    .map((scene) => [
      scene.title,
      scene.purpose,
      scene.entryState,
      scene.exitState,
      scene.resistance,
      scene.turn,
      scene.readerValue,
      ...scene.mustAdvance,
      ...scene.mustPreserve,
    ].filter(Boolean).join(" "))
    .join("\n");
  const participantHaystack = [
    chapter.title,
    chapter.expectation ?? "",
    taskSheet,
    sceneTexts,
  ].join("\n");

  const mustAdvance = takeUnique(
    scenePlan.scenes.flatMap((scene) => scene.mustAdvance ?? []),
    8,
  );
  const mustPreserve = takeUnique(
    [
      ...scenePlan.scenes.flatMap((scene) => scene.mustPreserve ?? []),
      ...(chapter.mustAvoid?.trim() ? [chapter.mustAvoid.trim()] : []),
    ],
    8,
  );
  const reveals = takeUnique(
    [
      readerExperience?.informationReveal ?? "",
      ...(anchoredVolumeChapter?.payoffRefs ?? []),
    ],
    6,
  );
  const riskNotes = takeUnique(
    [
      ...scenePlan.scenes.flatMap((scene) => scene.forbiddenExpansion ?? []),
      ...(chapter.mustAvoid?.trim() ? [chapter.mustAvoid.trim()] : []),
    ],
    8,
  );

  const objective = compactText(chapter.expectation)
    || compactText(anchoredVolumeChapter?.purpose)
    || compactText(readerExperience?.promisedReward)
    || firstNonEmptySentence(taskSheet)
    || `推进第${chapter.order}章主线。`;

  const hookTarget = compactText(readerExperience?.endingHook)
    || compactText(chapter.hook)
    || compactText(scenePlan.scenes.at(-1)?.exitState)
    || undefined;

  const planRole = readerExperience?.rewardLevel === "major"
    ? "payoff"
    : readerExperience?.rewardLevel === "setup"
      ? "setup"
      : defaultMetadata.planRole;

  return {
    title: chapter.title?.trim() || `第${chapter.order}章`,
    objective,
    participants: detectParticipantsFromContract(characters, participantHaystack),
    reveals,
    riskNotes,
    hookTarget,
    planRole,
    phaseLabel: defaultMetadata.phaseLabel ?? undefined,
    mustAdvance,
    mustPreserve,
    scenes: scenePlan.scenes.map((scene) => ({
      title: scene.title,
      objective: scene.purpose,
      conflict: compactText(scene.resistance) || compactText(scene.turn) || undefined,
      reveal: compactText(scene.readerValue) || compactText(scene.exitState) || undefined,
      emotionBeat: compactText(scene.emotionalShift) || undefined,
    })),
  };
}
