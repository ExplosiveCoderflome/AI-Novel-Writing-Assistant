import { LOCALE_STORAGE_KEY } from "../../i18n/locale.ts";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { applyTabModelToJourney } from "./demoJourney.ts";

const clientDir = fileURLToPath(new URL("../../../", import.meta.url));
const requireClient = createRequire(path.join(clientDir, "package.json"));
const { build } = createRequire(requireClient.resolve("vite"))("esbuild");
const { JSDOM } = createRequire(path.join(clientDir, "../site/package.json"))("jsdom");
const originals = new Map();
let dom, ui;

before(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  dom.window.localStorage.setItem(LOCALE_STORAGE_KEY, "zh-CN");
  const globals = ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLFormElement",
    "HTMLSelectElement", "DocumentFragment", "Element", "Node", "NodeFilter", "Event", "CustomEvent",
    "MutationObserver", "getComputedStyle", "sessionStorage", "localStorage", "IS_REACT_ACT_ENVIRONMENT"];
  for (const name of globals) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value: name === "IS_REACT_ACT_ENVIRONMENT" || dom.window[name] });
  }
  const result = await build({
    stdin: { resolveDir: clientDir, loader: "tsx", contents: `
      import React, {act} from "react";
      import {createRoot} from "react-dom/client";
      import {MemoryRouter, Route, Routes, useLocation} from "react-router-dom";
      import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
      import {apiClient} from "@/api/client";
      import {CreationSetupProvider} from "@/components/onboarding/CreationSetupContext";
      import {DemoModelContext} from "@/components/layout/demo/useDemoModelConnection";
      import Studio from "@/pages/creationStudio/CreationStudioPage";
      import Shelf from "@/pages/novels/simpleCreation/SimpleNovelShelfPage";
      function Address() { const loc = useLocation(); return <output>{loc.pathname}{loc.search}</output>; }
      export async function mount(route, adapter, demoModel = null) {
        apiClient.defaults.adapter = adapter;
        const cache = new QueryClient({defaultOptions:{queries:{retry:false, gcTime:0},mutations:{gcTime:0}}});
        const root = createRoot(document.getElementById("root"));
        const content = <MemoryRouter initialEntries={[route]}><QueryClientProvider client={cache}>
          <Address/><Routes><Route path="/create" element={<Studio/>}/>
          <Route path="/novels/:id/simple" element={<Shelf/>}/><Route path="*" element={<CreationSetupProvider><span/></CreationSetupProvider>}/></Routes>
        </QueryClientProvider></MemoryRouter>;
        const render = model => act(async () => root.render(model
          ? <DemoModelContext.Provider value={model}><CreationSetupProvider>{content}</CreationSetupProvider></DemoModelContext.Provider> : content));
        await render(demoModel);
        return Object.assign(async () => { await act(async () => root.unmount()); cache.clear(); }, {render});
      }
      export const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
      export const click = el => act(async () => el.click());
    ` },
    alias: { "@": path.join(clientDir, "src") }, define: { "import.meta.env": "{}" },
    bundle: true, packages: "external", platform: "node", format: "cjs", write: false, loader: { ".webp": "empty", ".css": "empty" },
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", result.outputFiles[0].text)(requireClient, module, module.exports);
  ui = module.exports;
});

after(() => {
  dom?.window.close();
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

function success(config, data) {
  return { config, data: { success: true, data }, status: 200, statusText: "OK", headers: {} };
}
async function until(check) {
  for (let i = 0; i < 100 && !check(); i++) await ui.tick();
  assert.ok(check(), document.body.textContent);
}
function button(label) {
  return [...document.querySelectorAll("button")].find(el => el.textContent.trim() === label);
}

test("refreshed ready status retains the first-book link and navigation closes the live setup dialog", async () => {
  const provider = { id: "ollama", name: "Ollama", kind: "builtin", requiresApiKey: false, configured: false,
    defaultBaseURL: "http://localhost", defaultModel: "fiction", models: ["fiction"] };
  let completed = false, readyReads = 0;
  const unmount = await ui.mount("/", async config => {
    if (config.url.endsWith("/status")) {
      if (completed) readyReads++;
      return success(config, { readyForCreation: completed, providers: [provider], selectedProvider: "ollama",
        selectedModel: "fiction", routeCoverage: { configured: 6, total: 6 }, blockingReasons: [] });
    }
    assert.equal(config.url, "/settings/quick-setup/complete");
    completed = true;
    return success(config, { model: "fiction", provider: "ollama" });
  });
  try {
    await until(() => button("填写连接信息") && !button("填写连接信息").disabled);
    await ui.click(button("填写连接信息"));
    await ui.click(button("检测并完成配置"));
    const handoff = () => document.querySelector('[role="dialog"] a[href="/novels/auto-director"]');
    await until(() => readyReads && handoff());
    await ui.click(handoff());
    assert.equal(document.querySelector("output").textContent, "/novels/auto-director");
    assert.equal(document.querySelector('[role="dialog"]'), null);
  } finally { await unmount(); }
});

for (const [route, resource] of [["/create?taskId=saved-task", "创作任务"], ["/novels/book/simple?chapterId=first", "章节书架"]]) {
  test(`${resource} distinguishes failed reads and missing resources, and retries the same source`, async () => {
    const requests = [];
    const unmount = await ui.mount(route, async config => {
      requests.push(config.url);
      const status = requests.length === 1 ? 503 : 404;
      throw Object.assign(new Error("暂时没有响应"), { config, response: { status, data: { error: "暂时没有响应" } } });
    });
    try {
      await until(() => document.body.textContent.includes(`暂时无法读取${resource}`));
      assert.match(document.body.textContent, /暂时没有响应/);
      await ui.click(button("重新读取"));
      await until(() => document.body.textContent.includes(`找不到这个${resource}`));
      assert.deepEqual(requests, [requests[0], requests[0]]);
      assert.equal(document.querySelector("output").textContent, route);
      assert.equal(document.querySelector("textarea"), null);
    } finally { await unmount(); }
  });
}

test("a Demo tab without a key can open an existing recovery task or finished manuscript", () => {
  const journey = {
    graduated: false, directorTask: null, novel: null, currentMilestone: "idea_direction",
    primaryAction: { kind: "navigate", route: "/novels/auto-director" },
    milestones: [{ key: "environment", status: "completed" }, { key: "idea_direction", status: "current" }],
  };
  const first = applyTabModelToJourney(journey, false);
  assert.equal(first.primaryAction.kind, "open_quick_setup");
  assert.deepEqual(first.milestones.map(step => step.status), ["current", "pending"]);
  assert.equal(first.completedCount, 0);
  const recovery = { ...journey, directorTask: { id: "existing" }, primaryAction: { kind: "resume", route: "/create?taskId=existing" } };
  assert.deepEqual(applyTabModelToJourney(recovery, false).primaryAction, recovery.primaryAction);
  const finished = { ...journey, graduated: true, novel: { id: "story" }, primaryAction: { kind: "navigate", route: "/novels/story/story" } };
  assert.deepEqual(applyTabModelToJourney(finished, false).primaryAction, finished.primaryAction);
});

test("connecting a Demo key lets the saved idea retry its original task", async () => {
  const requests = [];
  let settingsOpened = 0;
  const model = { phase: "setup", openSettings: () => { settingsOpened++; } };
  const failed = { taskId: "original", status: "failed", idea: "邮差只收到了明天的信", error: "需要重新连接模型" };
  const unmount = await ui.mount("/create?taskId=original", async config => {
    requests.push([config.method, config.url]);
    return success(config, failed);
  }, model);
  try {
    const idea = () => document.querySelector("textarea")?.value;
    await until(() => idea() === failed.idea);
    await ui.click(button("重新生成创作方向"));
    assert.equal(settingsOpened, 1);
    assert.deepEqual(requests, [["get", "/creation-studio/original"]]);
    await unmount.render({ ...model, phase: "ready" });
    await ui.click(button("重新生成创作方向"));
    await until(() => requests.length > 1);
    assert.deepEqual(requests[1], ["post", "/creation-studio/original/regenerate"]);
    assert.equal(idea(), failed.idea);
    assert.equal(document.querySelector("output").textContent, "/create?taskId=original");
  } finally { await unmount(); }
});

test("a first-chapter link selects that chapter and allows reading another chapter in the same shelf", async () => {
  const chapters = ["first", "seventh"].map((id, index) => ({
    id, order: index ? 7 : 1, title: id, content: `正文-${id}`, status: "completed", wordCount: 5, updatedAt: "2026-11-01",
  }));
  const shelf = { novel: { id: "book", title: "书", creationExperience: "simple" }, chapters,
    progress: { status: "completed", percent: 100, completedChapters: 2, totalChapters: 2 },
    materials: { story: {}, characters: [], volumes: [], openQualityDebtCount: 0 } };
  const unmount = await ui.mount("/novels/book/simple?chapterId=first", async config =>
    success(config, config.url.endsWith("/simple-shelf") ? shelf : null));
  try {
    await until(() => document.querySelector("main article")?.textContent === "正文-first");
    const seventh = [...document.querySelectorAll("aside button")].find(el => el.textContent.includes("seventh"));
    await ui.click(seventh);
    assert.equal(document.querySelector("main article").textContent, "正文-seventh");
    assert.equal(document.querySelector("output").textContent, "/novels/book/simple?chapterId=seventh");
  } finally { await unmount(); }
});
