import { parseChapterScenePlan, type ChapterSceneCard } from "@ai-novel/shared/types/chapterLengthControl";

/** `scene_1`-style keys only say where a scene sits, so they would match every chapter. */
const POSITIONAL_SCENE_KEY = /^scene[_-]?\d+$/i;

function readScenes(sceneCards: string | null | undefined, targetWordCount?: number | null): ChapterSceneCard[] {
  if (!sceneCards?.trim()) return [];
  const plan = parseChapterScenePlan(sceneCards)
    ?? parseChapterScenePlan(sceneCards, { targetWordCount });
  return plan?.scenes ?? [];
}

/** Scene titles of one chapter, offered to the author as scene targets. */
export function listChapterSceneTitles(sceneCards: string | null | undefined, targetWordCount?: number | null): string[] {
  return Array.from(new Set(readScenes(sceneCards, targetWordCount).map((scene) => scene.title)));
}

/** Every identifier a scene-scoped preference may use to name a scene of this chapter. */
export function deriveChapterSceneTags(sceneCards: string | null | undefined, targetWordCount?: number | null): string[] {
  const tags = readScenes(sceneCards, targetWordCount).flatMap((scene) => [
    scene.title,
    POSITIONAL_SCENE_KEY.test(scene.key) ? "" : scene.key,
    scene.purpose,
  ]);
  return Array.from(new Set(tags.filter(Boolean)));
}
