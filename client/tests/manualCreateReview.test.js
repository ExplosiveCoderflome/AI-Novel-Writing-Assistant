import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { presentApiError, setLocale } from "../src/i18n/index.ts";
import { resources } from "../src/i18n/resources.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
test("manual creation and draft restoration preserve platform and collaboration while request uses current model", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manual-create-client-"));
  try {
    const output = path.join(dir, "payload.mjs");
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({ stdin: { resolveDir: root, contents: `export * from './src/pages/novels/basicInfo/domain/payload'; export * from './src/pages/novels/basicInfo/domain/form';` },
      bundle: true, platform: "node", format: "esm", outfile: output, logLevel: "silent" });
    const { createDefaultNovelBasicFormState, patchNovelBasicForm, buildNovelCreatePayload, buildNovelUpdatePayload, buildManualNovelCreatePayload } = await import(pathToFileURL(output).href);
    const form = patchNovelBasicForm(createDefaultNovelBasicFormState(), { title: "测试作品", writingPlatformPreference: "fanqie_free", projectMode: "draft_mode", aiFreedom: "high" });
    const persistedDraft = JSON.parse(JSON.stringify({ basicForm: form }));
    const restored = patchNovelBasicForm(createDefaultNovelBasicFormState(), persistedDraft.basicForm);
    assert.equal(restored.writingPlatformPreference, "fanqie_free");
    assert.equal(buildNovelCreatePayload(restored).writingPlatformPreference, "fanqie_free");
    assert.equal(buildNovelCreatePayload(restored).projectMode, "draft_mode");
    assert.equal(buildNovelCreatePayload(restored).aiFreedom, "high");
    assert.equal(Object.hasOwn(buildNovelUpdatePayload(restored), "writingPlatformPreference"), false);
    for (const selection of [{ provider: "custom", model: "selected-model", temperature: 0 }, { provider: " ", model: " " }]) {
      const payload = buildManualNovelCreatePayload(restored, "manual-task", selection);
      assert.equal(payload.provider, selection.provider.trim() || undefined);
      assert.equal(payload.model, selection.model.trim() || undefined);
      assert.equal(payload.temperature, selection.temperature);
      assert.equal(payload.manualWorkflowTaskId, "manual-task");
      assert.equal(payload.writingPlatformPreference, "fanqie_free");
      assert.equal(payload.entrypoint, "novel_create");
      assert.equal(Object.hasOwn(restored, "provider"), false);
    }
    const read = file => fs.readFileSync(path.join(root, "src", file), "utf8");
    assert.match(read("pages/novels/NovelCreate.tsx"), /buildManualNovelCreatePayload\(basicForm, task\.data\.id, llmSelection(?:,\s*appliedRecommendation)?\)/);
    assert.match(read("pages/novels/hooks/useNovelEditInitialization.ts"), /writingPlatformPreference: detail\.writingPlatform \?\? "ai_recommend"/);
    assert.match(read("pages/novels/components/creationResources/recommendations/ResourceRecommendationCard.tsx"), /temperature: 0\.3/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("each setup error displays its specific action in Chinese and English", async t => {
  t.after(() => setLocale("zh-CN"));
  const keys = ["novelResourcesNotReady", "novelRecommendationUnavailable", "novelGenreUnavailable", "novelPrimaryModeUnavailable",
    "novelSecondaryModeUnavailable", "novelStoryModesMustDiffer", "novelRecommendationIncomplete", "novelRecommendationDuplicate",
    "continuationOriginalHasSource", "continuationSourceRequired", "continuationSingleSource", "continuationSelfSource",
    "continuationNovelMissing", "continuationDocumentMissing", "continuationDocumentNoVersion", "continuationDocumentAnalysisUnavailable",
    "continuationSelectSourceFirst", "continuationNovelNoDocuments", "continuationNovelAnalysisUnavailable"];
  for (const locale of ["zh-CN", "en"]) {
    await setLocale(locale);
    const titles = new Set();
    for (const key of keys) {
      const result = presentApiError(409, { error: "服务端原始提示", uiMessage: { key: `serviceErrors:${key}` } });
      assert.equal(result.title, resources[locale].serviceErrors[key]);
      assert.equal(result.isGenericServerError, false);
      assert.ok(!result.title.includes("serviceErrors:"));
      titles.add(result.title);
    }
    assert.equal(titles.size, keys.length);
  }
});
