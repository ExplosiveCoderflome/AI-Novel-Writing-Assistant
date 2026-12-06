export { bookEditAgentRouter } from "./router";
export { BookEditAgentService, bookEditAgentService, bookEditScopeKey } from "./service";
export {
  readBookSteeringDirectives,
  saveBookSteeringDirectives,
  addBookSteeringDirective,
  toggleBookSteeringDirective,
  removeBookSteeringDirective,
  formatActiveSteeringDirectivesForPrompt,
  STEERING_DIRECTIVES_ARTIFACT_TYPE,
  STEERING_DIRECTIVES_SCOPE,
} from "./steeringDirectives";
export {
  loadBookEditSnapshot,
  renderBookEditSnapshotText,
  resolveRawOutputToBookEditPlan,
  type BookEditSnapshot,
} from "./snapshot";
