import type {AIFreedom, EmotionIntensity, NarrativePov, PacePreference, ProjectMode, SimpleCreationShelfProjection} from "../novel.js";
import type {Character} from "../novelCharacter.js";
import type {BookGoal} from "./bookGoal.js";
import type {BookRoadmap} from "../storyMacro.js";
import type {StoryWorldSlice} from "../storyWorldSlice.js";
import type {World, WorldStructuredData} from "../world.js";
import type {PayoffLedgerItem} from "../payoffLedger.js";
import type {CharacterResourceLedgerItem, CharacterResourceEvent, CharacterResourceProposalSummary} from "../characterResource.js";

/** Saved whole-book facts only; reading never initializes, repairs or confirms them. */
export interface DirectorWorkspaceLedgers {
  novelId: string;
  payoffs: PayoffLedgerItem[];
  resources: CharacterResourceLedgerItem[];
  resourceEvents: CharacterResourceEvent[];
  pendingResources: CharacterResourceProposalSummary[];
  warnings: string[];
}

type ShelfMaterials = SimpleCreationShelfProjection["materials"];

export type DirectorWorldMaterials = NonNullable<ShelfMaterials["world"]> & {
  id?: string;
  source?: "novel" | "library";
  structure?: WorldStructuredData | null;
  storySlice?: StoryWorldSlice | null;
  warnings?: string[];
  legacyLayers?: Pick<World, "background" | "geography" | "cultures" | "magicSystem" | "politics"
    | "races" | "religions" | "technology" | "conflicts" | "history" | "economy" | "factions" | "axioms">;
};

export type DirectorCharacterMaterials = ShelfMaterials["characters"][number] & Pick<Character,
  "baseCharacterId" | "gender" | "castRole" | "currentState" | "background" | "development" | "relationToProtagonist" | "identityLabel" | "factionLabel" | "stanceLabel"
  | "powerLevel" | "realm" | "outerGoal" | "innerNeed" | "fear" | "wound" | "misbelief" | "secret" | "moralLine"
  | "firstImpression" | "appearance" | "physique" | "attireStyle" | "signatureDetail" | "voiceTexture"
  | "presenceImpression" | "arcStart" | "arcMidpoint" | "arcClimax" | "arcEnd">;

export type DirectorWorkspaceMaterials = Omit<ShelfMaterials, "world" | "characters" | "story"> & {
  world: DirectorWorldMaterials | null;
  characters: DirectorCharacterMaterials[];
  story: ShelfMaterials["story"] & {
    chapter3Payoff?: string | null;
    chapter10Payoff?: string | null;
    chapter30Payoff?: string | null;
    escalationLadder?: string | null;
    relationshipMainline?: string | null;
    absoluteRedLines?: string[];
    scopedAbsoluteRedLines?: import("../bookContractRedLines.js").ScopedRedLine[];
  };
  bookGoal?: BookGoal | null;
  roadmap?: BookRoadmap | null;
  macroCurrentPhase?: number | null;
  endingFlavor?: string | null;
};

/** Read-only summary of creation setup carried into Director V2 start screen (#641). */
export interface DirectorStartSetupSummary {
  genreName: string | null;
  primaryStoryModeName: string | null;
  secondaryStoryModeName: string | null;
  estimatedChapterCount: number | null;
  defaultChapterLength: number | null;
  aiFreedom: AIFreedom | null;
  projectMode: ProjectMode | null;
  worldName: string | null;
  writingMode: "original" | "continuation";
  continuationSourceLabel: string | null;
  writingPlatform: string | null;
  writingPlatformLabel: string | null;
  targetAudience: string | null;
  bookSellingPoint: string | null;
  competingFeel: string | null;
  first30ChapterPromise: string | null;
  styleTone: string | null;
  emotionIntensity: EmotionIntensity | null;
  narrativePov: NarrativePov | null;
  pacePreference: PacePreference | null;
}

export type DirectorStartStoryInputSource = "saved" | "auto_draft" | "empty";
