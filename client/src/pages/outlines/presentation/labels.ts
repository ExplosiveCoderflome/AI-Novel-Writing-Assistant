import {i18n} from "@/i18n";

export const fieldMessageKeys = {
  "beats": "currentBeatsWithinTheVolume",
  "beatKey": "currentAssignedBeat",
  "chapterSpanHint": "currentChapterRangeWithinTheVolume",
  "mustDeliver": "currentRequiredPayoffs",
  "key": "currentBeatRole",
  "label": "currentRoleName",
  "title": "currentTitle",
  "name": "currentName",
  "premise": "currentStoryIdea",
  "synopsis": "currentStorySummary",
  "theme": "currentTheme",
  "tone": "currentTone",
  "endingDirection": "currentEndingDirection",
  "targetAudience": "currentTargetReaders",
  "genre": "currentGenre",
  "notes": "currentWritingNotes",
  "summary": "currentSummary",
  "promise": "currentCorePromise",
  "pressure": "currentMainPressure",
  "protagonistChange": "currentProtagonistChange",
  "climax": "currentClimax",
  "endingHook": "currentEndingHook",
  "purpose": "currentChapterPurpose",
  "conflict": "currentMainConflict",
  "emotionalBeat": "currentEmotionAndInformationProgression",
  "role": "currentIdentityAndStoryRole",
  "goal": "currentGoal",
  "motivation": "currentMotivation",
  "secret": "currentSecret",
  "arcDirection": "currentCharacterArc",
  "content": "currentContent",
  "kind": "currentType",
  "setupDescription": "currentSetupDescription",
  "payoffDescription": "currentPayoffDescription",
  "category": "currentCategory",
  "scope": "scope",
  "immutable": "currentMustBePreserved",
  "planningDepth": "currentPlanningDetail",
  "volumeNodeId": "belongsToVolume",
  "parent": "currentParentNode",
  "order": "currentOrder",
  "chapterNodeIds": "currentChaptersIncluded",
  "chapterRefs": "currentChapterReferences",
  "characterNodeIds": "linkedCharacters",
  "payoffNodeIds": "currentLinkedSetups",
  "appearanceNodeIds": "currentPlannedAppearances",
  "setupChapterNodeIds": "plannedSetupChapters",
  "payoffChapterNodeIds": "plannedPayoffChapters",
  "relatedNodeIds": "linkedNodes"
} as const;
export const valueMessageKeys = {
  "rough": "roughOutline",
  "detailed": "detailedOutline",
  "story": "wholeBook",
  "volume": "currentVolume",
  "chapter": "currentChapterf12d1c",
  "character": "currentCharacter",
  "payoff": "currentSetup",
  "fact": "fixedSettings",
  "other": "currentOther",
  "hook": "currentHook",
  "foreshadowing": "currentSetup",
  "promise": "currentPromise",
  "mystery": "currentMystery"
} as const;

export const outlineFieldLabels: Record<string,string> = {};
for (const [field, key] of Object.entries(fieldMessageKeys)) Object.defineProperty(outlineFieldLabels, field, {enumerable: true, get: () => i18n.t(key, {ns: "outlines"})});

export function outlineValueLabels(): Record<string,string> {
 return Object.fromEntries(Object.entries(valueMessageKeys).map(([value,key]) => [value,i18n.t(key, {ns: "outlines"})]));
}
