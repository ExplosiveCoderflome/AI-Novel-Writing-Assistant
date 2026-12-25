export { bookOpeningAgentRouter } from "./router";
export { bookOpeningAgentService, BookOpeningAgentService, bookOpeningScopeKey } from "./service";
export { buildOpeningConfirmRequest, launchBookFromOpeningSession } from "./launch";
export {
  adoptOpeningTrialScene,
  bookOpeningTrialScopeKey,
  buildTrialScenePayload,
  clearAdoptedOpeningTrialScene,
  countTrialSceneWords,
  deleteOpeningTrialScene,
  discardAllOpeningTrialScenes,
  formatTrialPreferenceForLaunch,
  listOpeningTrialScenes,
  parseTrialScenePayload,
  toTrialPreference,
} from "./trial";
export {
  buildOpeningTurnPayload,
  clampOpeningText,
  createEmptyOpeningBrief,
  formatBookOpeningTurnFailure,
  isOpeningBriefLaunchable,
  mergeBookOpeningBrief,
  parseOpeningTurnPayload,
  renderCurrentBriefText,
  renderOpeningCatalogText,
} from "./brief";
export {
  BOOK_OPENING_HISTORY_EARLY_AUTHOR_MAX_CHARS,
  BOOK_OPENING_HISTORY_RECENT_ASSISTANT_MAX_CHARS,
  BOOK_OPENING_HISTORY_RECENT_FULL_TURNS,
  BOOK_OPENING_HISTORY_TOTAL_CHAR_BUDGET,
  buildBookOpeningHistory,
} from "./history";
export {
  resolveBookOpeningPromptVersion,
  selectBookOpeningAgentPrompt,
  type BookOpeningPromptVersion,
} from "../../../prompting/prompts/novel/director/bookOpeningAgent.prompt";
