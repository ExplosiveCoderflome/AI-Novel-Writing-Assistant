import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";

test("Batch 1 UI: P1-4 experimental switches & telemetry, #638 foundation notice, #641 setup summary & fallback draft", async () => {
  const client = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(client, "tests", `.batch1-director-setup-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const restore = [];
  let handle;
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    localStorage: dom.window.localStorage,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const key of ["HTMLElement", "HTMLFormElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "SVGElement", "DocumentFragment", "Node", "Element", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "MutationObserver"]) {
    globals[key] = dom.window[key];
  }
  if (!dom.window.HTMLElement.prototype.scrollIntoView) dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  if (!dom.window.HTMLElement.prototype.hasPointerCapture) dom.window.HTMLElement.prototype.hasPointerCapture = () => false;
  if (!dom.window.HTMLElement.prototype.releasePointerCapture) dom.window.HTMLElement.prototype.releasePointerCapture = () => {};
  if (!dom.window.ResizeObserver) dom.window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globals.ResizeObserver = dom.window.ResizeObserver;
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => (old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  try {
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: {
        resolveDir: client,
        loader: "tsx",
        contents: `
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setLocale } from "./src/i18n";
import { apiClient } from "./src/api/client";
import { useLLMStore } from "./src/store/llmStore";
import Start from "./src/components/directorNext/DirectorStart";
import Panel from "./src/components/directorNext/DirectorPanel";

export async function mount(mode) {
  await setLocale("zh-CN");
  useLLMStore.setState({ provider: "deepseek", model: "deepseek-chat", temperature: 0.4 });
  const calls = [];
  apiClient.defaults.adapter = async (config) => {
    const body = config.data && JSON.parse(config.data);
    calls.push({ url: config.url, method: config.method, body });
    const data = config.url === "/settings/auto-director/chapter-budget"
      ? { tokenLimit: 30000 }
      : { runId: "run-b1", controlVersion: 1 };
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } };
  };
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  const setupSummary = {
    genreName: "悬疑惊悚",
    primaryStoryModeName: "线索推理",
    secondaryStoryModeName: null,
    estimatedChapterCount: 100,
    defaultChapterLength: 2600,
    aiFreedom: "medium",
    projectMode: "co_pilot",
    worldName: null,
    writingMode: "original",
    continuationSourceLabel: null,
    writingPlatform: "qidian_male",
    writingPlatformLabel: "起点男频",
    targetAudience: null,
    bookSellingPoint: null,
    competingFeel: null,
    first30ChapterPromise: null,
    styleTone: null,
    emotionIntensity: null,
    narrativePov: null,
    pacePreference: null,
  };
  const createdFoundation = {
    aiRecommended: true,
    recommendation: {
      summary: "推荐用悬疑推理主线推进。",
      genre: { id: "g1", name: "悬疑", path: "悬疑 / 都市悬疑", reason: "匹配", source: "ai_recommended" },
      primaryStoryMode: { id: "m1", name: "抽丝剥茧", path: "抽丝剥茧", reason: "稳定", source: "ai_recommended" },
      secondaryStoryMode: null,
      caution: "勿过早揭露真凶",
      recommendedAt: "2026-12-26T00:00:00.000Z",
    },
    promptBlock: "block",
    foundationBrief: "brief",
  };
  const panelView = {
    runId: "run-b1",
    novelId: "novel-b1",
    driver: "auto",
    mode: "running",
    headline: "正在写作",
    detail: null,
    nextActionGuidance: "等待完成",
    chapterProgress: null,
    nextLaunchRange: null,
    availableActions: [],
    progress: { done: 1, total: 3, source: "artifact_ledger" },
    debts: { count: 0, chapterOrders: [] },
    sourceRoute: "/lab/director/novel-b1",
    sourceTrace: { controlStatus: "running", controlVersion: 2, pauseKind: null, planVersion: "v2" },
    experimentalTelemetry: {
      adaptiveWindow: {
        status: "applied",
        fromChapterOrder: 1,
        toChapterOrder: 2,
        windowSummary: "第1章轻量日常，第2章深度回读",
        keyMilestones: [{ chapterOrder: 2, label: "旧信揭秘", whyCritical: "核心节点" }],
        totalAuthorizedBudgetTokens: 100000,
        totalAllocatedTokens: 48000,
        fallbackUsedCount: 0,
        decisions: [{
          chapterOrder: 1, riskLevel: "routine", allowQuietChapter: true, planningDepth: "lightweight",
          reviewScope: "light", distantProseQueries: [], approved: true, fallbackToStandard: false,
          clampedFields: [], blockingErrors: [], rejectedOverrides: [], effectiveTokenCap: 18000,
          effectiveModelCalls: 2, replayFingerprint: "fp1", rationale: "日常章节轻量处理",
        }],
        evaluatedAt: "2026-12-26T00:00:00.000Z",
      },
      characterAgencyDrafts: [{
        status: "completed",
        atChapterOrder: 2,
        triggerReason: "关键节点第 2 章：旧信揭秘",
        draftOnly: true,
        roundsExecuted: 1,
        totalModelCalls: 2,
        isolatedCharactersCount: 2,
        droppedExcessCharacterIds: [],
        turns: [{
          round: 1, characterId: "c1", characterName: "林舟", proposedAction: "前往渡口查验信件",
          groundingKnownFact: "旧信线索", usedResource: null, motivationExplanation: "查明真相",
          targetCharacterNames: ["渡口"], expectedWorldEffect: "现身渡口", respectsMoralLine: true,
        }],
        detectedCollisions: [{ round: 1, involvedCharacters: ["林舟", "沈晚"], sharedTarget: "渡口", summary: "两人同时现身渡口" }],
        generatedAt: "2026-12-26T00:00:00.000Z",
      }],
    },
  };
  const render = () => root.render(
    <MemoryRouter>
      <QueryClientProvider client={cache}>
        {mode === "panel" ? (
          <Panel view={panelView} novelId="novel-b1" preview timeline={[
            { seq: 1, type: "experimental_adaptive_window", payload: {}, createdAt: "2026-12-26T00:00:00Z" },
            { seq: 2, type: "experimental_character_agency_draft", payload: {}, createdAt: "2026-12-26T00:01:00Z" },
          ]} />
        ) : (
          <Start
            novelId="novel-b1"
            estimatedChapterCount={100}
            nextChapter={1}
            initialStory={mode === "saved" ? "作者已有简介" : "自动整理的故事方向草稿"}
            initialStoryFromAutoDraft={mode === "autodraft"}
            setupSummary={setupSummary}
            createdFoundation={mode === "autodraft" ? createdFoundation : null}
          />
        )}
      </QueryClientProvider>
    </MemoryRouter>
  );
  const flush = (fn) => act(async () => { await fn?.(); await new Promise((resolve) => setTimeout(resolve, 15)); });
  await flush(render);
  await flush();
  return { calls, flush, locale: (l) => flush(() => setLocale(l)), cleanup: async () => { await flush(() => root.unmount()); cache.clear(); await setLocale("zh-CN"); } };
}
`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(client, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
      plugins: [nodeStyles, {
        name: "batch1-stubs",
        setup(builder) {
          builder.onResolve({ filter: /^@\/components\/common\/LLMSelector$/ }, () => ({ path: "llm", namespace: "fixture" }));
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ resolveDir: client, loader: "tsx", contents: "export default function M(){return null;}" }));
        },
      }],
    });

    const { mount } = await import(pathToFileURL(output).href);
    const doc = dom.window.document;
    const changeTextarea = (node, value) => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(node, value);
      node.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    };

    // 1. Auto-draft + foundation notice + setup summary + default-off experimental switches
    handle = await mount("autodraft");
    assert.ok(doc.body.textContent.includes("已按 AI 推荐选择：悬疑 / 都市悬疑 · 抽丝剥茧"));
    assert.ok(doc.body.textContent.includes("勿过早揭露真凶"));
    assert.ok(doc.body.textContent.includes("已带入的创建设置"));
    assert.ok(doc.body.textContent.includes("未设置"));
    assert.ok(doc.body.textContent.includes("已根据创建表单自动整理"));
    assert.equal(handle.calls.filter((c) => c.url.includes("resource-recommendation")).length, 0);

    // Clearing story direction triggers inline empty-story guard
    const textarea = doc.querySelector("textarea");
    await handle.flush(() => changeTextarea(textarea, ""));
    assert.ok(doc.body.textContent.includes("尚未填写「故事方向」"));
    assert.ok(doc.body.textContent.includes("去填写故事方向"));

    // Restore story and submit with experimental switches OFF -> omitted from launchInput
    await handle.flush(() => changeTextarea(textarea, "修改后的故事方向"));
    await handle.flush(() => doc.querySelector("#director-start > button").click());
    const offLaunch = handle.calls.find((c) => c.method === "post").body;
    assert.equal(offLaunch.launchInput.experimental, undefined);

    // Toggle D4 + D8 ON -> included in launchInput.experimental
    const d4 = doc.querySelector('input[data-experimental-switch="adaptiveWindowStrategy"]');
    const d8 = doc.querySelector('input[data-experimental-switch="characterAgencyDraft"]');
    assert.equal(d4.checked, false);
    assert.equal(d8.checked, false);
    await handle.flush(() => { d4.click(); d8.click(); });
    await handle.flush(() => doc.querySelector("#director-start > button").click());
    const onPosts = handle.calls.filter((c) => c.method === "post");
    assert.deepEqual(onPosts[1].body.launchInput.experimental, {
      adaptiveWindowStrategy: true,
      characterAgencyDraft: true,
    });
    await handle.cleanup();
    handle = null;

    // 2. Existing saved description -> NO auto-draft hint
    handle = await mount("saved");
    assert.equal(doc.body.textContent.includes("已根据创建表单自动整理"), false);
    await handle.cleanup();
    handle = null;

    // 3. Panel renders D4 & D8 read-only telemetry in both zh-CN and en
    handle = await mount("panel");
    assert.ok(doc.body.textContent.includes("实验运行回执（只读）"));
    assert.ok(doc.body.textContent.includes("仅草案 · 不写正文"));
    assert.ok(doc.body.textContent.includes("第1章轻量日常，第2章深度回读"));
    assert.ok(doc.body.textContent.includes("两人同时现身渡口"));
    await handle.locale("en");
    assert.ok(doc.body.textContent.includes("Experimental receipts (read-only)"));
    assert.ok(doc.body.textContent.includes("Draft only · no prose writes"));
  } finally {
    if (handle) await handle.cleanup();
    restore.reverse().forEach((fn) => fn());
    dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
