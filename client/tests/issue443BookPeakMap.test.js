import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import zhBookOverview from "../src/i18n/locales/zh-CN/features/directorNext/bookOverview.ts";
import enBookOverview from "../src/i18n/locales/en/features/directorNext/bookOverview.ts";

test("#443 Book Peak Map i18n keys stay aligned between zh-CN and en without Han leakage", () => {
  assert.deepEqual(Object.keys(enBookOverview).sort(), Object.keys(zhBookOverview).sort());
  const peakKeys = Object.keys(zhBookOverview).filter((key) => key.startsWith("peakMap") || key.startsWith("peakTier_") || key === "sectionPeakMap");
  assert.ok(peakKeys.length >= 20);
  for (const key of peakKeys) {
    const enValue = enBookOverview[key];
    assert.equal(typeof enValue, "string");
    assert.ok(enValue.trim().length > 0, `empty en translation for ${key}`);
    assert.doesNotMatch(enValue, /[\u4e00-\u9fff]/, `Han leakage in en.${key}: ${enValue}`);
  }
});

test("#443 BookPeakMapSection renders in BookOverviewDetail and ReviewDetail (volume_strategy) in zh-CN and en", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.issue443-book-peak-map-${process.pid}.mjs`);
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
import { ReviewDetail } from "./src/pages/directorNext/workspace/ReviewDetail";
import { buildPeakChartPoints } from "./src/pages/directorNext/workspace/assets/BookPeakMapSection";

const strategyPlan = {
  recommendedVolumeCount: 3,
  hardPlannedVolumeCount: 2,
  readerRewardLadder: "起势 -> 转折 -> 终局",
  escalationLadder: "外门 -> 内门 -> 大陆",
  midpointShift: "丹道大比揭黑幕",
  notes: "三卷峰谷分明",
  uncertainties: [],
  volumes: [
    {
      sortOrder: 1,
      planningMode: "hard",
      roleLabel: "外门起势",
      coreReward: "借废丹反压",
      escalationFocus: "外门压迫",
      uncertaintyLevel: "low",
      peakTier: "buildup",
      peakIntensity: 4,
      peakClimaxEvent: "废丹房考核借残丹反压管事",
      peakSource: "ai",
    },
    {
      sortOrder: 2,
      planningMode: "hard",
      roleLabel: "中段破局",
      coreReward: "揭黑幕破局",
      escalationFocus: "内门派系反扑",
      uncertaintyLevel: "medium",
      peakTier: "mid_turn",
      peakIntensity: 9,
      peakClimaxEvent: "丹道大比当众揭露宗门黑幕",
      peakSource: "user",
    },
    {
      sortOrder: 3,
      planningMode: "soft",
      roleLabel: "终局兑现",
      coreReward: "登顶大陆丹道",
      escalationFocus: "丹盟终战",
      uncertaintyLevel: "high",
      peakTier: "final_climax",
      peakIntensity: 10,
      peakClimaxEvent: "大陆丹会终局对决",
      peakSource: "user",
    },
  ],
};

const sampleBook = {
  novel: {
    id: "novel-peak-1",
    title: "废丹里爬出个丹圣",
    creationExperience: "simple",
    estimatedChapterCount: 120,
    defaultChapterLength: 2800,
    directorVersion: "v2",
    genreId: "g-1",
    genreName: "玄幻",
    primaryStoryModeId: "m-1",
    primaryStoryModeName: "升级成长",
    targetAudience: "玄幻男频读者",
    narrativePov: "third_person",
    writingLanguage: "zh-CN",
    bookSellingPoint: "丹道反制",
    volumeCount: 3,
  },
  materials: {
    description: "废丹房起势，一步步站上丹道巅峰。",
    story: {},
    world: null,
    characters: [],
    volumes: [],
    volumeCount: 3,
    bookGoal: null,
    endingFlavor: null,
    roadmap: null,
  },
  planning: {
    novelId: "novel-peak-1",
    source: "volume",
    activeVersionId: "ver-1",
    strategyPlan,
    critiqueReport: null,
    beatSheets: [],
    rebalanceDecisions: [],
    volumes: [
      { id: "v1", novelId: "novel-peak-1", sortOrder: 1, title: "第一卷 外门起势", summary: "蛰伏", openPayoffs: [], chapters: [] },
      { id: "v2", novelId: "novel-peak-1", sortOrder: 2, title: "第二卷 中段破局", summary: "破局", openPayoffs: [], chapters: [] },
      { id: "v3", novelId: "novel-peak-1", sortOrder: 3, title: "第三卷 终局兑现", summary: "终战", openPayoffs: [], chapters: [] },
    ],
  },
  chapters: [],
};

const review = {
  id: "rev-1",
  type: "volume_strategy",
  label: "分卷策略",
};

const renderAll = (locale) => {
  setLocale(locale);
  const qc = new QueryClient();
  const overviewHtml = renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <BookOverviewDetail book={sampleBook} />
    </QueryClientProvider>,
  );
  const reviewHtml = renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ReviewDetail
        book={sampleBook}
        review={review}
        readingDisplay={{ fontSize: 16, lineHeight: 2, width: "medium", fontFamily: "sans", theme: "default" }}
        onReadingDisplayChange={() => {}}
      />
    </QueryClientProvider>,
  );
  return { overviewHtml, reviewHtml };
};

export const zh = renderAll("zh-CN");
export const en = renderAll("en");
export const points = buildPeakChartPoints(strategyPlan.volumes);
        `,
      },
      bundle: true,
      format: "esm",
      platform: "node",
      outfile: output,
      jsx: "automatic",
      alias: {
        "@": path.join(root, "src"),
        "@ai-novel/shared": path.join(root, "..", "shared", "dist"),
      },
      packages: "external",
      logLevel: "silent",
    });

    const mod = await import(pathToFileURL(output).href);

    assert.equal(mod.points.length, 3);
    assert.ok(mod.points[0].y > mod.points[1].y);
    assert.ok(mod.points[1].y > mod.points[2].y);

    // zh-CN BookOverviewDetail + ReviewDetail
    for (const html of [mod.zh.overviewHtml, mod.zh.reviewHtml]) {
      assert.match(html, /全书卷级峰谷与高潮图/);
      assert.match(html, /蓄力铺垫/);
      assert.match(html, /中段大转折/);
      assert.match(html, /终局大高潮/);
      assert.match(html, /作者已锁定/);
      assert.match(html, /AI 排布/);
      assert.match(html, /丹道大比当众揭露宗门黑幕/);
      assert.match(html, /微调峰谷与高潮/);
      assert.match(html, /<polyline/);
    }

    // en BookOverviewDetail + ReviewDetail (check English punctuation without fullwidth colon)
    for (const html of [mod.en.overviewHtml, mod.en.reviewHtml]) {
      assert.match(html, /Whole-Book Volume Peak &amp; Climax Map/);
      assert.match(html, /Buildup &amp; Setup/);
      assert.match(html, /Midpoint Turn/);
      assert.match(html, /Finale Climax/);
      assert.match(html, /Author locked/);
      assert.match(html, /AI planned/);
      assert.match(html, /Core climax event: /);
      assert.doesNotMatch(html, /Core climax event：/);
      assert.match(html, /Edit peaks &amp; climaxes/);
    }
  } finally {
    fs.rmSync(output, { force: true });
  }
});
