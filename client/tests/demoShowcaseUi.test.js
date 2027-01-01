import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDemoRouteAvailable } from "../src/lib/demoRoutePolicy.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("demoRoutePolicy blocks AI-only creation and export-heavy routes while keeping showcase layers browsable", () => {
  for (const blocked of [
    "/novels/auto-director",
    "/novels/opening-chat",
    "/novels/create",
    "/create",
    "/comic",
    "/comic/projects/1",
    "/settings",
    "/knowledge",
    "/book-analysis",
    "/creative-hub",
    "/prompt-workbench",
  ]) {
    assert.equal(isDemoRouteAvailable(blocked), false, `${blocked} must be unavailable in showcase demo`);
  }

  for (const allowed of [
    "/novels",
    "/novels/demo-sample-novel-zh/edit",
    "/novels/demo-sample-novel-zh/chapters/demo-sample-ch-zh-1",
    "/novels/demo-sample-novel-zh/preview",
    "/worlds",
    "/worlds/demo-sample-world-zh",
    "/base-characters",
    "/style-engine",
    "/anti-ai-rules",
    "/outlines",
    "/tasks",
    "/help",
  ]) {
    assert.equal(isDemoRouteAvailable(allowed), true, `${allowed} must remain browsable in showcase demo`);
  }
});

test("DemoRuntime, DemoShowcaseBanner, DemoAiUnavailableNotice, and NovelListHeader render bilingual showcase UX without API key prompts", async () => {
  const output = path.join(root, "tests", `.demo-showcase-ui-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: root,
        loader: "tsx",
        contents: `
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { setLocale } from './src/i18n';
import { DemoRuntime } from './src/components/layout/demo/DemoRuntime';
import { DemoShowcaseBanner } from './src/components/layout/demo/DemoShowcaseBanner';
import { DemoAiUnavailableNotice } from './src/components/layout/demo/DemoAiUnavailableNotice';
import { NovelListHeader } from './src/pages/novels/components/list/NovelListHeader';

const session = {
  visitorId: 'visitor-showcase-1',
  expiresAt: '2026-12-31T20:00:00.000Z',
  compliance: { reportUrl: null, nightlyWipeEnabled: true, nightlyWipeHourUtc8: 4, nextWipeAt: null },
};

export async function render(locale) {
  await setLocale(locale);
  const noop = () => {};
  const shelfHtml = renderToStaticMarkup(
    <MemoryRouter initialEntries={['/novels']}>
      <DemoRuntime session={session}>
        <NovelListHeader
          page={1}
          totalPages={1}
          totalNovels={2}
          recoveryCandidateCount={0}
          summary={[]}
          onOpenRecovery={noop}
          view="shelf"
          onViewChange={noop}
        />
        <DemoShowcaseBanner featuredNovel={{ id: 'demo-sample-novel-zh', title: '雾港守灯人（示例）' }} />
        <DemoAiUnavailableNotice />
      </DemoRuntime>
    </MemoryRouter>,
  );
  const blockedRouteHtml = renderToStaticMarkup(
    <MemoryRouter initialEntries={['/novels/auto-director']}>
      <DemoRuntime session={session}>
        <div>should-not-render</div>
      </DemoRuntime>
    </MemoryRouter>,
  );
  return { shelfHtml, blockedRouteHtml };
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
    assert.match(zh.shelfHtml, /在线展示沙盒/);
    assert.match(zh.shelfHtml, /在线演示不提供 AI 生成/);
    assert.match(zh.shelfHtml, /下载本地版/);
    assert.match(zh.shelfHtml, /查看世界观/);
    assert.match(zh.shelfHtml, /查看角色档案/);
    assert.match(zh.shelfHtml, /查看分卷大纲/);
    assert.match(zh.shelfHtml, /查看伏笔账本/);
    assert.match(zh.shelfHtml, /查看写法样本/);
    assert.match(zh.shelfHtml, /编辑正文章节/);
    assert.match(zh.shelfHtml, /disabled=""[^>]*>.*?AI 自动导演开书/);
    assert.doesNotMatch(zh.shelfHtml, /连接自己的模型|免费体验模型|选择体验模型/);
    assert.match(zh.blockedRouteHtml, /在线演示仅开放浏览与手动编辑/);
    assert.doesNotMatch(zh.blockedRouteHtml, /should-not-render/);

    const en = await render("en");
    assert.match(en.shelfHtml, /Interactive Showcase Sandbox/);
    assert.match(en.shelfHtml, /Online demo does not include AI generation/);
    assert.match(en.shelfHtml, /Download Local App/);
    assert.match(en.shelfHtml, /Worldbuilding/);
    assert.match(en.shelfHtml, /Payoff Ledger/);
    assert.match(en.blockedRouteHtml, /Online demo supports browsing and manual editing only/);
    assert.doesNotMatch(en.blockedRouteHtml, /should-not-render/);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
