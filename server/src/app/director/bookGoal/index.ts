export { bookGoalRouter } from "./router";
export {
  DirectorBookGoalService,
  directorBookGoalService,
  attachTentativeBookGoalStatement,
  buildFallbackBookGoalFromStatement,
  buildOpeningBriefBookGoalContext,
  enforceBookGoalSourceSafety,
  resolveSuppliedEndingIdea,
  formatBookGoalForPrompt,
  loadNovelContextForBookGoal,
  organizeBookGoalFromInput,
  suggestBookEndingOptionsFromContext,
} from "./service";
