import type { AuthorEditSignalSource } from "@ai-novel/shared/types/novel/authorPersonalization";
import type { StoryBranchSession } from "@ai-novel/shared/types/novel";
import {
  extractManualEditObservation,
  recordEditObservation,
  type EditObservationQueueState,
} from "./editObservationQueue.ts";

/**
 * An explicit author decision. `beforeText` is the version the author did not keep
 * and `afterText` the version they chose.
 */
export interface AuthorDecisionSignal {
  signalSource: Extract<AuthorEditSignalSource, "active_approval" | "rejected_suggestion" | "route_choice">;
  chapterId: string;
  chapterOrder: number;
  beforeText: string;
  afterText: string;
  characterId?: string | null;
  sceneTag?: string | null;
}

export function recordAuthorDecisionSignal(
  novelId: string,
  signal: AuthorDecisionSignal,
  storage?: Storage | null,
): EditObservationQueueState | null {
  if (!novelId) return null;
  const observation = extractManualEditObservation({
    chapterId: signal.chapterId,
    chapterOrder: signal.chapterOrder,
    beforeContent: signal.beforeText,
    afterContent: signal.afterText,
    signalSource: signal.signalSource,
    characterId: signal.characterId,
    sceneTag: signal.sceneTag,
  });
  return observation ? recordEditObservation(novelId, observation, storage) : null;
}

/** Returns null when there is no alternative route to compare the choice against. */
export function buildRouteChoiceSignal(
  session: Pick<StoryBranchSession, "forkChapterId" | "forkAfterChapterOrder" | "routes">,
  branchId: string,
): AuthorDecisionSignal | null {
  const chosen = session.routes.find((route) => route.branchId === branchId);
  const others = session.routes.filter((route) => route.branchId !== branchId);
  if (!chosen || others.length === 0) return null;
  const describe = (route: StoryBranchSession["routes"][number]) => `${route.label} - ${route.summary}`;
  return {
    signalSource: "route_choice",
    chapterId: session.forkChapterId,
    chapterOrder: session.forkAfterChapterOrder,
    beforeText: others.map(describe).join(" / "),
    afterText: describe(chosen),
  };
}
