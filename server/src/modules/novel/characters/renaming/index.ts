export { assertNoCharacterRename, characterRenameBoundary } from "./application/boundary";
export { readRenamedOutline } from "./infrastructure/catalog";
/** Keep HTTP construction out of domain/runtime guard imports. */
export function characterRenameRouter() {
  return (require("./http/routes") as typeof import("./http/routes")).characterRenameRouter();
}
