import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const clientRoot = resolve(import.meta.dirname, "..");
const read = (relativePath) => readFileSync(resolve(clientRoot, relativePath), "utf8");

test("title studio aligns with asset library header, full-width layout, and resizable factory workspace", () => {
  const page = read("src/pages/titles/TitleStudioPage.tsx");
  const factory = read("src/pages/titles/components/TitleFactoryPanel.tsx");

  assert.match(page, /AssetLibraryHeader/);
  assert.doesNotMatch(page, /max-w-6xl/);
  assert.doesNotMatch(page, /rounded-full/);
  assert.match(page, /TabsTrigger value="factory"/);
  assert.match(page, /TabsTrigger value="library"/);
  assert.match(factory, /WorkspaceColumns/);
  assert.match(factory, /layoutId="title-studio-factory"/);
  assert.match(factory, /lg:workspace-split/);
  assert.match(factory, /TabsTrigger value="novel"/);
  assert.doesNotMatch(factory, /rounded-full/);
  assert.doesNotMatch(factory, /rounded-3xl/);
  assert.doesNotMatch(factory, /<h2[^>]*>\{modeCopy\.title\}<\/h2>/);
  assert.match(factory, /layout="grid"/);
  assert.match(factory, /generateMutation\.error/);
});

test("title suggestions use studio grid cards without changing embedded lists and keep library actions", () => {
  const suggestions = read("src/pages/titles/components/TitleSuggestionList.tsx");
  const library = read("src/pages/titles/components/TitleLibraryPanel.tsx");

  assert.match(suggestions, /layout\?: "list" \| "grid"/);
  assert.match(suggestions, /layout = "list"/);
  assert.match(suggestions, /xl:grid-cols-2/);
  assert.match(suggestions, /uiI18n\.t\("yourFirstTitleIdeasWillAppearHere"/);
  assert.match(suggestions, /primaryActionKind\?: "copy" \| "custom"/);
  assert.doesNotMatch(suggestions, /primaryActionLabel\s*[!=]==?/);
  assert.doesNotMatch(suggestions, /rounded-3xl/);
  assert.doesNotMatch(suggestions, /rounded-full/);
  assert.match(library, /AssetLibraryEmptyState/);
  assert.match(library, /grid gap-3 md:grid-cols-2/);
  assert.match(library, /markUsedMutation\.mutate/);
  assert.match(library, /deleteMutation\.mutate/);
  assert.doesNotMatch(library, /rounded-full/);
});
