import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import zhBookOverview from "../src/i18n/locales/zh-CN/features/directorNext/bookOverview.ts";
import enBookOverview from "../src/i18n/locales/en/features/directorNext/bookOverview.ts";
import zhMessages from "../src/i18n/locales/zh-CN/features/directorNext/messages.ts";
import enMessages from "../src/i18n/locales/en/features/directorNext/messages.ts";
import {
  BOOK_OVERVIEW_CHAPTER_COUNT_BOUNDS,
  BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS,
  formatBookHeaderSummary,
  resolveBookOverviewIntegerPatch,
  resolveCurrentRoadmapStageIndex,
} from "../src/pages/directorNext/workspace/assets/bookOverviewSummary.ts";

test("#443 P0-1 client i18n keys for bookOverview and endingFlavor stay aligned between zh-CN and en", () => {
  assert.deepEqual(Object.keys(enBookOverview).sort(), Object.keys(zhBookOverview).sort());
  assert.equal(zhMessages.endingFlavor, "结局气质");
  assert.equal(enMessages.endingFlavor, "Ending tone & resonance");
  assert.match(enBookOverview.totalWordsWan, /10,000/);
  assert.doesNotMatch(enBookOverview.totalWordsWan, /\{\{wan\}\}0k/);
  assert.equal(enBookOverview.adjustScopePrompt.includes("chapter count"), true);
  assert.equal(zhBookOverview.adjustScopePrompt.includes("预计章数"), true);
});

test("#443 P0-1 formatBookHeaderSummary and resolveCurrentRoadmapStageIndex compute accurate summaries", () => {
  const zhSummary = formatBookHeaderSummary(
    {
      genreName: "玄幻",
      primaryStoryModeName: "升级成长",
      estimatedChapterCount: 420,
      defaultChapterLength: 2800,
    },
    "zh-CN",
  );
  assert.equal(zhSummary, "玄幻 · 升级成长 · 420 章 · 每章约 2,800 字 · 约 118 万字");

  const enSummary = formatBookHeaderSummary(
    {
      genreName: "Fantasy",
      writingLanguage: "en",
      primaryStoryModeName: "Progression",
      secondaryStoryModeName: "Rule Counterplay",
      estimatedChapterCount: 420,
      defaultChapterLength: 2800,
    },
    "en",
  );
  assert.equal(enSummary, "Fantasy · Progression / Rule Counterplay · 420 chapters · ~2,800 words/ch · ~1,176,000 words");

  assert.equal(formatBookHeaderSummary({}, "zh-CN"), null);

  const roadmap = {
    stageScopeMode: "expanding",
    bookBounds: "全书格局",
    openingScope: "开篇舞台",
    futurePossibilities: [],
    changeAxes: [],
    stages: [
      { stageId: "s1", name: "阶段一", stageScope: "", changeFocus: "", triggerAndDecision: "", costAndConsequence: "", exitEvidence: "" },
      { stageId: "s2", name: "阶段二", stageScope: "", changeFocus: "", triggerAndDecision: "", costAndConsequence: "", exitEvidence: "" },
      { stageId: "s3", name: "阶段三", stageScope: "", changeFocus: "", triggerAndDecision: "", costAndConsequence: "", exitEvidence: "" },
    ],
  };
  assert.equal(resolveCurrentRoadmapStageIndex(roadmap, { writtenChapterCount: 5, estimatedChapterCount: 300 }), 0);
  assert.equal(resolveCurrentRoadmapStageIndex(roadmap, { writtenChapterCount: 150, estimatedChapterCount: 300 }), 1);
  assert.equal(resolveCurrentRoadmapStageIndex(roadmap, { writtenChapterCount: 300, estimatedChapterCount: 300 }), 2);
  assert.equal(resolveCurrentRoadmapStageIndex(roadmap, { writtenChapterCount: 40, estimatedChapterCount: null }), null);
  assert.equal(resolveCurrentRoadmapStageIndex(roadmap, { writtenChapterCount: 0, estimatedChapterCount: null }), 0);
  assert.equal(resolveCurrentRoadmapStageIndex(null, { writtenChapterCount: 10, estimatedChapterCount: 100 }), null);

  assert.deepEqual(resolveBookOverviewIntegerPatch("", 420, BOOK_OVERVIEW_CHAPTER_COUNT_BOUNDS), { ok: true, value: null });
  assert.deepEqual(resolveBookOverviewIntegerPatch("8", 8, { min: 12, max: 2000 }), { ok: true, value: undefined });
  assert.deepEqual(resolveBookOverviewIntegerPatch("9", 8, { min: 12, max: 2000 }), { ok: false, reason: "out_of_range" });
  assert.deepEqual(resolveBookOverviewIntegerPatch("24", 8, BOOK_OVERVIEW_CHAPTER_COUNT_BOUNDS), { ok: true, value: 24 });
  assert.deepEqual(resolveBookOverviewIntegerPatch("abc", 2800, BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS), { ok: false, reason: "invalid" });
  assert.deepEqual(resolveBookOverviewIntegerPatch("100", 2800, BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS), { ok: false, reason: "out_of_range" });
  assert.deepEqual(resolveBookOverviewIntegerPatch("", 2800, BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS), { ok: true, value: null });
  assert.deepEqual(resolveBookOverviewIntegerPatch("", null, BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS), { ok: true, value: undefined });
});

test("#443 P0-1 renders BookOverviewDetail, ResourceDirectory entry order, and OutlinePreparationReview endingFlavor in zh-CN and en", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.issue443-book-overview-${process.pid}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: root,
        loader: "tsx",
        contents: `
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setLocale } from "./src/i18n";
import { BookOverviewDetail } from "./src/pages/directorNext/workspace/assets/BookOverviewDetail";
import { ResourceDirectory } from "./src/pages/directorNext/workspace/ResourceDirectory";
import { OutlinePreparationReview } from "./src/pages/directorNext/workspace/OutlinePreparationReview";

const sampleBook = {
  novel: {
    id: "novel-443",
    title: "废丹里爬出个丹圣",
    creationExperience: "simple",
    estimatedChapterCount: 420,
    defaultChapterLength: 2800,
    directorVersion: "v2",
    genreId: "g-1",
    genreName: "玄幻",
    primaryStoryModeId: "m-1",
    primaryStoryModeName: "升级成长",
    secondaryStoryModeId: "m-2",
    secondaryStoryModeName: "规则反制",
    targetAudience: "玄幻男频读者",
    narrativePov: "third_person",
    writingLanguage: "zh-CN",
    bookSellingPoint: "刀尖平衡的丹道自救与反制",
    volumeCount: 8,
  },
  chapters: [
    { id: "c-1", order: 1, title: "第一章", status: "completed", wordCount: 2800, hasContent: true, content: "正文" },
  ],
  planning: { volumes: [], beatSheets: [] },
  materials: {
    description: "杂役周鸣唤醒丹圣残魂，以丹道破局翻身。",
    characterCount: 0,
    volumeCount: 8,
    openQualityDebtCount: 0,
    story: { coreSellingPoint: "刀尖平衡的丹道自救与反制" },
    world: null,
    characters: [],
    volumes: [],
    endingFlavor: "温暖而悠远的余味",
    macroCurrentPhase: 1,
    roadmap: {
      stageScopeMode: "expanding",
      bookBounds: "从宗门杂役走向天下丹道",
      openingScope: "宗门废弃丹房",
      futurePossibilities: ["王朝丹会"],
      changeAxes: ["丹道能力", "地位"],
      stages: [
        { stageId: "s1", name: "绝境求生", stageScope: "废弃丹房", changeFocus: "压毒", triggerAndDecision: "发作", costAndConsequence: "暴露", exitEvidence: "稳住" },
        { stageId: "s2", name: "走出山门", stageScope: "王朝丹堂", changeFocus: "破局", triggerAndDecision: "摊牌", costAndConsequence: "树敌", exitEvidence: "立足" },
      ],
    },
  },
  outlinePreparation: {
    storyMacro: {
      expansion: { expanded_premise: "展开前提" },
      decomposition: { ending_flavor: "温暖而悠远的余味" },
      constraints: [],
    },
  },
};

export async function render(locale) {
  await setLocale(locale);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const overview = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <BookOverviewDetail book={sampleBook} onHandoffToBookEdit={() => {}} />
    </QueryClientProvider>,
  );
  const directory = renderToStaticMarkup(
    <ResourceDirectory book={sampleBook} selected={{ kind: "book_overview" }} onSelect={() => {}} />,
  );
  const macroReview = renderToStaticMarkup(
    <OutlinePreparationReview book={sampleBook} review={{ type: "story_macro", label: "story", ready: true }} />,
  );
  return { overview, directory, macroReview };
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

    const { render } = await import(pathToFileURL(output).href);
    const zh = await render("zh-CN");
    assert.match(zh.overview, /玄幻/);
    assert.match(zh.overview, /升级成长/);
    assert.match(zh.overview, /约 118 万字/);
    assert.match(zh.overview, /走出山门/);
    assert.match(zh.overview, /当前阶段/);
    assert.match(zh.overview, /温暖而悠远的余味/);
    assert.ok(
      zh.directory.indexOf("作品信息与全书目标") >= 0
      && zh.directory.indexOf("作品信息与全书目标") < zh.directory.indexOf("创作流程图"),
      "Book overview entry must appear before Production Flow in ResourceDirectory",
    );
    assert.match(zh.macroReview, /结局气质/);
    assert.doesNotMatch(zh.macroReview, /结局方向/);

    const en = await render("en");
    assert.match(en.overview, /Book Info|Basic Book Info/);
    assert.match(en.overview, /Current stage/);
    assert.match(en.macroReview, /Ending tone &amp; resonance|Ending tone & resonance/);
    assert.doesNotMatch(en.macroReview, /Ending direction/);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});

test("summary formats the book's unit independently of UI language and handles a single chapter", () => {
  const book = {estimatedChapterCount: 1, defaultChapterLength: 2800};
  assert.equal(formatBookHeaderSummary(book, "en"), "1 chapter · ~2,800 characters/ch · ~2,800 characters");
  assert.equal(formatBookHeaderSummary({...book, writingLanguage: "en"}, "zh-CN"), "1 章 · 每章约 2,800 词 · 约 2,800 词");
});
