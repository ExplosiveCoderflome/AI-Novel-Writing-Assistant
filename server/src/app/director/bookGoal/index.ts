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
  organizeBookGoalFromInput,
  suggestBookEndingOptionsFromContext,
} from "./service";
