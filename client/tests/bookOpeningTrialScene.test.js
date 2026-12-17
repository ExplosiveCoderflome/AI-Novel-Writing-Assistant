import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import zhOpening from "../src/i18n/locales/zh-CN/features/directorNext/openingAgent.ts";
import enOpening from "../src/i18n/locales/en/features/directorNext/openingAgent.ts";

test("T14+T15 client i18n keys for trial scenes stay 100% aligned between zh-CN and en", () => {
  const zhKeys = Object.keys(zhOpening).filter((key) => key.startsWith("bookOpeningTrial")).sort();
  const enKeys = Object.keys(enOpening).filter((key) => key.startsWith("bookOpeningTrial")).sort();
  assert.ok(zhKeys.length >= 25, "Expected complete trial scene i18n key coverage");
  assert.deepEqual(enKeys, zhKeys);
});

test("T14+T15 BookOpeningBriefPanel renders trial entry, adopted banner, and short-story handoff note in zh-CN and en", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.book-opening-trial-${process.pid}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: root,
        loader: "tsx",
        contents: `
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { setLocale } from "./src/i18n";
import {
  BookOpeningBriefPanel,
  buildShortStoryCreationHref,
  formatAdoptedTrialShortStoryNote,
} from "./src/pages/directorNext/openingAgent/BookOpeningBriefPanel";

const longBrief = {
  narrativeForm: "long_novel",
  workingTitle: "雨夜账房",
  alternateTitles: [],
  logline: "小账房在暴雨夜里靠核对盐税旧账揭穿黑幕。",
  positioning: "古代悬疑",
  sellingPoint: "数字推理反杀",
  coreConflict: "死账对不上尾数",
  protagonistPath: "以微末账房之身撕开真相",
  endingDirection: "当众亮出真账本",
  hookStrategy: "半页被雨泡糊的账单",
  progressionLoop: "",
  first30ChapterPromise: "前 30 章查清盐税第一案",
  targetAudience: "",
  toneKeywords: ["悬疑"],
  estimatedChapterCount: 80,
  defaultChapterLength: 3000,
  writingLanguage: "zh-CN",
  genreId: null,
  genreName: "悬疑",
  primaryStoryModeId: null,
  primaryStoryModeName: "",
  worldSetupMode: "skip",
  runMode: "stage_review",
  referenceBookAnalysisId: null,
  referenceBookTitle: "",
  referenceClosenessMode: null,
  referenceCarryoverSummary: "",
  mechanicsSummary: "",
  aiAssumptions: [],
};

const shortBrief = {
  ...longBrief,
  narrativeForm: "short_story",
  estimatedChapterCount: null,
  defaultChapterLength: null,
  first30ChapterPromise: "",
};

const preference = {
  trialId: "trial_short_1",
  sceneTitle: "漏水屋里的半页死账",
  pov: "first_person",
  pacing: "fast_hook",
  toneNote: "冷峻克制",
  voiceSummary: "第一人称贴身细节",
  pacingSummary: "开篇直接落入冲突",
  directionNote: "保持冷静动作描写，少解释心理。",
  adoptedAt: "2026-12-17T08:00:00.000Z",
};

export async function run(locale) {
  await setLocale(locale);
  const panelWithoutAdoption = renderToStaticMarkup(
    <MemoryRouter>
      <BookOpeningBriefPanel
        brief={longBrief}
        readyToLaunch
        missingNotes={[]}
        launchedNovelId={null}
        launchedTitle={null}
        trialCount={0}
        adoptedTrialPreference={null}
        isBusy={false}
        isLaunching={false}
        onOpenTrialDialog={() => {}}
        onLaunch={() => {}}
      />
    </MemoryRouter>,
  );
  const panelWithAdoption = renderToStaticMarkup(
    <MemoryRouter>
      <BookOpeningBriefPanel
        brief={longBrief}
        readyToLaunch
        missingNotes={[]}
        launchedNovelId={null}
        launchedTitle={null}
        trialCount={2}
        adoptedTrialPreference={preference}
        isBusy={false}
        isLaunching={false}
        onOpenTrialDialog={() => {}}
        onClearAdoptedTrial={() => {}}
        onLaunch={() => {}}
      />
    </MemoryRouter>,
  );
  return {
    panelWithoutAdoption,
    panelWithAdoption,
    zhNote: formatAdoptedTrialShortStoryNote(preference, "zh-CN"),
    enNote: formatAdoptedTrialShortStoryNote(preference, "en"),
    withoutTrialHref: buildShortStoryCreationHref(shortBrief, "雨夜账房", "作者补充"),
    withTrialHref: buildShortStoryCreationHref(shortBrief, "雨夜账房", "作者补充", preference),
  };
}
`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(root, "src") },
      define: { "import.meta.env": "{}" },
      loader: { ".webp": "dataurl", ".css": "empty" },
      outfile: output,
      logLevel: "silent",
    });

    const { run } = await import(pathToFileURL(output).href);
    const zh = await run("zh-CN");
    assert.match(zh.panelWithoutAdoption, /立项前试写一场戏/);
    assert.doesNotMatch(zh.panelWithoutAdoption, /已采用试写定调/);
    assert.match(zh.panelWithAdoption, /试写一场戏（已有 2 版）/);
    assert.match(zh.panelWithAdoption, /已采用试写定调/);
    assert.match(zh.panelWithAdoption, /第一人称/);
    assert.match(zh.panelWithAdoption, /快节奏强钩子/);
    assert.match(zh.panelWithAdoption, /不会直接占用正式第 1 章/);
    assert.match(zh.zhNote, /第一人称视角/);
    assert.match(zh.enNote, /First-person POV/);

    const withoutParams = new URLSearchParams(zh.withoutTrialHref.split("?")[1]);
    assert.doesNotMatch(withoutParams.get("idea") ?? "", /开篇试写定调参考/);
    const withParams = new URLSearchParams(zh.withTrialHref.split("?")[1]);
    assert.match(withParams.get("idea") ?? "", /开篇试写定调参考/);
    assert.match(withParams.get("idea") ?? "", /保持冷静动作描写/);

    const en = await run("en");
    assert.match(en.panelWithoutAdoption, /Try a sample scene first/);
    assert.match(en.panelWithAdoption, /Sample scene \(2 saved\)/);
    assert.match(en.panelWithAdoption, /Adopted trial style guide/);
    assert.match(en.panelWithAdoption, /without locking Chapter 1 prose/);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
