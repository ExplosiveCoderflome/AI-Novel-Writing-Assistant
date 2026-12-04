import {i18n} from "@/i18n";
import type {CharacterProfileField} from "@ai-novel/shared/types/director/characterProfile";
import type {characterForwardFieldNames} from "@ai-novel/shared/types/characterForwardAdjustment";
const fieldKeys = {
  "name": "profileName",
  "role": "characterIdentity",
  "storyFunction": "discussionStoryFunction",
  "personality": "discussionPersonality",
  "background": "profileBackground",
  "outerGoal": "profileExternalGoal",
  "innerNeed": "profileInnerNeed",
  "fear": "profileFear",
  "secret": "profileSecret",
  "moralLine": "profileMoralBoundary",
  "appearance": "profileAppearance",
  "voiceTexture": "profileVoice",
  "currentState": "profileCurrentState",
  "currentGoal": "discussionCurrentGoal",
  "development": "profileCharacterArc",
  "relationToProtagonist": "profileRelationshipToTheProtagonist",
  "identityLabel": "profileIdentity",
  "factionLabel": "profileFaction",
  "stanceLabel": "profileStance",
  "wound": "profilePastWound",
  "misbelief": "profileMisbelief",
  "firstImpression": "profileFirstImpression",
  "physique": "profilePhysique",
  "attireStyle": "profileAttire",
  "signatureDetail": "profileSignatureDetail",
  "presenceImpression": "profilePresence",
  "powerLevel": "profilePowerLevel",
  "realm": "profileRealm",
  "arcStart": "profileStartingPoint",
  "arcMidpoint": "profileMidpointTurn",
  "arcClimax": "profileDefiningChoice",
  "arcEnd": "profileArcEndpoint"
} as const;
const resourceKeys = {
  "synopsis": "profileSynopsis",
  "world": "storyWorldSetting",
  "relationship": "profileRelationships",
  "volume_plan": "profileVolumePlanning",
  "chapter_plan": "profileChapterPlanning",
  "prose": "profileManuscript"
} as const;
/** Display labels only. Saved keys, values and AI context retain their original contracts. */
export function characterFieldLabel(field: string): string {
 return Object.hasOwn(fieldKeys, field) ? i18n.t(fieldKeys[field as keyof typeof fieldKeys], {ns:"directorNext"}) : field;
}
export function characterProfileResourceLabel(type: string): string {
 return Object.hasOwn(resourceKeys, type) ? i18n.t(resourceKeys[type as keyof typeof resourceKeys], {ns:"directorNext"}) : type;
}
function labels<K extends string>(fields: readonly K[]): Record<K,string> {
 const result={} as Record<K,string>;
 for(const field of fields)Object.defineProperty(result,field,{enumerable:true,get:()=>characterFieldLabel(field)});
 return result;
}
export const characterProfileLabels=labels<CharacterProfileField>(["name","role","storyFunction","personality","background","outerGoal","innerNeed","fear","secret","moralLine","appearance","voiceTexture"]);
export const characterForwardFieldLabels=labels<typeof characterForwardFieldNames[number]>(["currentState","currentGoal","development"]);

export {appearanceLabels} from "./timeline";
