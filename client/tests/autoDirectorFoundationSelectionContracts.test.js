import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("auto-director idea stage uses shared tree dialogs for optional creation foundations", () => {
  const source = read("src/pages/novels/autoDirector/StageIdea.tsx");

  assert.match(source, /CreationFoundationPickerDialog/);
  assert.match(source, /"creativePreferencesOptional"/);
  assert.match(source, /"chooseAGenre"/);
  assert.match(source, /"chooseTheMainProgressionMode"/);
  assert.doesNotMatch(source, /<select/);
});

test("changing a creation foundation invalidates persisted and local candidates", () => {
  const source = read("src/pages/novels/autoDirector/useAutoDirectorCreateController.ts");

  assert.match(source, /window\.confirm\(uiI18n\.t\("resetDirection", \{ ns: "interaction" \}\)\)/);
  assert.match(read("src/i18n/locales/zh-CN/interaction.ts"), /"resetDirection": ".*旧方向需要重新适配/);
  assert.match(source, /productionFoundation: null/);
  assert.match(source, /batches: \[\]/);
  assert.match(source, /setBatches\(\[\]\)/);
  assert.match(source, /powerSystemPreference/);
});

test("candidate cards disclose whether foundations came from the user or AI", () => {
  const source = read("src/pages/novels/components/directorWorkspace/candidates/CandidateBatches.tsx");

  assert.match(source, /presentation\.yourChoice/);
  assert.match(source, /presentation\.aiSuggestion/);
  assert.match(source, /candidate\.productionFoundation\.genre\.source/);
});

test("idea inspirations receive readable genre and story-mode context", () => {
  const page = read("src/pages/novels/autoDirector/AutoDirectorCreatePage.tsx");
  const controller = read("src/pages/novels/autoDirector/useAutoDirectorCreateController.ts");

  assert.match(page, /storyModeOptions,/);
  assert.match(controller, /primaryStoryModeLabel: primaryStoryMode\?\.path/);
  assert.match(controller, /primaryStoryModeDescription: primaryStoryMode\?\.description/);
  assert.match(controller, /secondaryStoryModeLabel: secondaryStoryMode\?\.path/);
});
