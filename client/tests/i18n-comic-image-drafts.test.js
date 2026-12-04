import assert from "node:assert/strict";
import { unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { nodeStyles } from "./support/nodeStyles.js";

const client = fileURLToPath(new URL("../", import.meta.url));
const output = fileURLToPath(new URL(`.comic-image-drafts-${process.pid}.mjs`, import.meta.url));
const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
const { build } = createRequire(import.meta.resolve("vite"))("esbuild");

test("character assets, comic settings and image generation use live labels", async t => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/", pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  const globals = { window, document, navigator: window.navigator, localStorage: window.localStorage,
    getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  };
  for (const name of ["HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement", "HTMLSelectElement", "HTMLFormElement", "DocumentFragment", "Node", "NodeFilter", "Element", "Event", "CustomEvent", "MutationObserver"]) globals[name] = window[name];
  window.HTMLElement.prototype.scrollIntoView ??= () => {};
  window.HTMLElement.prototype.hasPointerCapture ??= () => false;
  const restore = Object.entries(globals).map(([key, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    return () => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key];
  });
  let harness;
  try {
    await build({
      stdin: { loader: "tsx", resolveDir: client, contents: `
        import React, { act } from "react";
        import { createRoot } from "react-dom/client";
        import { MemoryRouter, Route, Routes } from "react-router-dom";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import { setLocale } from "./src/i18n";
        import { apiClient } from "./src/api/client";
        import { queryKeys } from "./src/api/queryKeys";
        import CharacterLibrary from "./src/pages/characters/CharacterLibrary";
        import ComicWorkspacePage from "./src/pages/comic/ComicWorkspacePage";
        import ComicProjectPage from "./src/pages/comic/ComicProjectPage";
        import { ScenesPanel } from "./src/pages/comic/project/ScenesPanel";
        import { ImageGenerationConfirmDialog } from "./src/components/image/ImageGenerationConfirmDialog";

        export function createHarness() {
          const root = createRoot(document.getElementById("root"));
          const cache = new QueryClient({ defaultOptions: { queries: { retry:false, gcTime:Infinity, staleTime:Infinity }, mutations: { gcTime: Infinity } } });
          cache.setQueryData(queryKeys.baseCharacters.all, { data: [] });
          const scene = { id: "scene-1", name: "场景原名", sceneType: "interior", bible: '{"palette":"原调色板"}', sheetData: null };
          const project = { id: "book", title: "漫画原名", sourceType: "original", status: "outlined", characters: [],
            sourceBundle:{id:"bundle"}, stylePreset:'{"format":"4koma","style":"手绘混合画风"}' };
          const episode = { id: "episode", order: 1, projectId: "book", title: "第一话原名", outline:"原大纲", scriptConfig:'{"densityMode":"relaxed"}' };
          const panel = { id: "panel", episodeId: "episode", order: 1, panelType: "action", action:"冲进门", densityLevel:"high",
            visualPrompt:"原画面提示", imageData:'{"status":"done","prompt":"模型提示原文","referenceImages":[{"kind":"asset","label":"自定义资产","url":"/asset.png"}]}' };
          cache.setQueryData(["comic","project","book"], project);
          cache.setQueryData(["comic","episodes","book"], [episode]);
          cache.setQueryData(["comic","panels","episode"], [panel]);
          cache.setQueryData(["comic","scenes","book"], [scene]);
          cache.setQueryData(["comic","projects"], []);
          cache.setQueryData(["settings","api-keys"], { data: ["primary","alternate"].map(provider => ({
            provider, displayName: provider, supportsImageGeneration:true, isConfigured:true
          })) });
          const preview = { kind: "scene", title: "参考图原题", prompt: "AI原提示", negativePrompt: "原负面词", provider: "primary", size: "768x1344",
            referenceImages: [{ kind: "character_sheet", label: "三视图", url: "/keep.png" }, { kind: "asset", label: "用户资产", url: "/skip.png" }] };
          const requests = [], overrides = [];
          apiClient.defaults.adapter = async config => {
            const payload = config.data && JSON.parse(config.data);
            requests.push({ method: config.method, url: config.url, payload });
            let data = [];
            if (config.url === "/images/prompt-assist") data = { summary:"AI原解读", details:[], changes:[], risks:[] };
            if (config.url === "/comic/projects" && config.method === "post") data = { id: "new" };
            if (config.url === "/comic/projects/book/scenes") data = [scene];
            if (config.url === "/comic/projects/book/episodes") data = [episode];
            if (config.url === "/comic/episodes/episode/generate-script") data = episode;
            if (config.url === "/comic/episodes/episode/panels") data = [panel];
            return { config, status:200, statusText:"OK", headers:{}, data:{ success:true, data } };
          };
          const flush = work => act(async () => { await work(); await new Promise(resolve => setTimeout(resolve, 5)); });
          return { requests, overrides, flush,
            language: locale => flush(() => setLocale(locale)),
            show: page => flush(() => root.render(<QueryClientProvider client={cache}><MemoryRouter key={page} initialEntries={["/comic/projects/book"]}>
              {page === "image" ? <ImageGenerationConfirmDialog open preview={preview} onCancel={() => {}} onConfirm={value => overrides.push(value)} />
               : page === "wizard" ? <ComicWorkspacePage /> : page === "scene" ? <ScenesPanel project={{ id:"book" }} provider="" />
               : page === "project" ? <Routes><Route path="/comic/projects/:id" element={<ComicProjectPage />} /></Routes> : <CharacterLibrary />}
            </MemoryRouter></QueryClientProvider>)),
            cleanup: async () => { await flush(() => root.unmount()); cache.clear(); await setLocale("zh-CN"); }
          };
        }
      ` },
      bundle: true, jsx: "automatic", format: "esm", platform: "node", packages: "external",
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
      define: { "import.meta.env": "{}" }, plugins: [nodeStyles], outfile: output, logLevel: "silent",
    });
    harness = (await import(pathToFileURL(output).href)).createHarness();
    const { flush } = harness;
    const button = (label, contains = false) => {
      const node = [...document.querySelectorAll("button")].find(item =>
        contains ? item.textContent.includes(label) : item.textContent.trim() === label);
      assert.ok(node, label);
      return node;
    };
    const click = (label, contains) => flush(() => button(label, contains).click());
    const input = (node, value) => flush(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value").set.call(node, value);
      node.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    async function choose(trigger, label) {
      await flush(() => trigger.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      const option = [...document.querySelectorAll('[role="option"]')].find(node => node.textContent.trim() === label);
      assert.ok(option, label);
      await flush(() => option.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    }
    const writes = () => harness.requests.filter(request => request.method !== "get");

    await t.test("the character inventory translates its empty status details", async () => {
      await harness.language("zh-CN");
      await harness.show("characters");
      assert.match(document.body.textContent, /创建后即可用于新小说/);
      await harness.language("en");
      for (const text of ["Reusable characters", "Create a character to use in a new novel", "Character types", "Characters with portraits", "Incomplete profiles"]) {
        assert.ok(document.body.textContent.includes(text), text);
      }
    });

    await t.test("the image dialog keeps the prompt, custom size, model and reference choices", async () => {
      await harness.language("zh-CN");
      await harness.show("image");
      const dialog = document.querySelector('[role="dialog"]');
      const [model, size] = dialog.querySelectorAll('[role="combobox"]');
      const [prompt, instruction, negative] = dialog.querySelectorAll("textarea");
      assert.equal(prompt.value, "AI原提示");
      assert.equal(size.textContent, "768x1344");
      await input(prompt, "保留手写提示");
      await input(instruction, "保留优化要求");
      await input(negative, "保留负面词");
      await choose(model, "alternate");
      await choose(size, "1024×1536（竖版 2:3，漫画/角色）");
      await flush(() => dialog.querySelectorAll('button[title="本次不发送这张参考图"]')[1].click());
      const before = harness.requests.length;
      await harness.language("en");
      assert.equal(harness.requests.length, before);
      assert.deepEqual([prompt.value, instruction.value, negative.value], ["保留手写提示", "保留优化要求", "保留负面词"]);
      assert.equal(model.textContent, "alternate");
      assert.match(size.textContent, /portrait, 2:3/);
      assert.match(dialog.textContent, /Three-view sheet/);
      assert.equal(dialog.querySelector("img").alt, "三视图");
      assert.doesNotMatch(dialog.textContent, /用户资产/);
      await click("Explain Prompt");
      const assist = writes().find(request => request.url === "/images/prompt-assist");
      assert.deepEqual(assist.payload, { action:"explain", title:"参考图原题", kind:"scene", prompt:"保留手写提示", negativePrompt:"保留负面词",
        provider:"alternate", size:"1024x1536", referenceImages:[{kind:"character_sheet",label:"三视图"}] });
      assert.match(dialog.textContent, /AI原解读/);
      await click("Start Generation");
      assert.deepEqual(harness.overrides, [{ promptOverride:"保留手写提示", negativePromptOverride:"保留负面词", providerOverride:"alternate",
        sizeOverride:"1024x1536", excludedReferenceImageUrls:["/skip.png"] }]);
    });

    await t.test("comic creation sends the chosen format's original model keywords", async () => {
      await harness.language("zh-CN");
      await harness.show("wizard");
      await click("新建项目");
      await input(document.querySelector('input[placeholder="漫画标题"]'), "作品原名");
      await click("下一步");
      await input(document.querySelector("textarea"), "未保存的故事灵感");
      await harness.language("en");
      assert.equal(document.querySelector("textarea").value, "未保存的故事灵感");
      await click("Next");
      await click("Four-panel strip", true);
      assert.match(button("Four-panel strip", true).textContent, /SetupBuildTwistPayoff/);
      await click("Next");
      await click("Chinese ink wash");
      const before = writes().length;
      await harness.language("zh-CN");
      assert.equal(writes().length, before);
      assert.match(button("水墨国风").className, /border-primary/);
      await click("创建项目");
      const payload = writes().find(request => request.url === "/comic/projects").payload;
      assert.deepEqual({ ...payload, stylePreset: JSON.parse(payload.stylePreset) }, {
        title:"作品原名", inspiration:"未保存的故事灵感", sourceType:"original", comicFormat:"4koma",
        stylePreset: { style:"ink_traditional", format:"4koma", imageSize:"1024x1536",
          promptKeywords:"4-koma manga layout, four equal vertical panels in one image, sequential comic strip" },
      });
    });

    await t.test("the project keeps custom art styles, episode instructions and panel scripts", async () => {
      await harness.language("zh-CN");
      await harness.show("project");
      await click("紧凑");
      await click("分格生成要求");
      await input(document.querySelector("textarea"), "把反应留到最后一格");
      const before = harness.requests.length;
      await harness.language("en");
      assert.equal(harness.requests.length, before);
      for (const text of ["Four-panel strip", "Outline ready", "Original story", "Relaxed density", "手绘混合画风"]) {
        assert.ok(document.body.textContent.includes(text), text);
      }
      assert.match(button("Compact").className, /bg-primary/);
      await click("Generate panel script");
      const request = writes().find(request => request.url === "/comic/episodes/episode/generate-script");
      assert.deepEqual(request.payload, { targetPanelCount:16, densityMode:"compact", scriptPromptInstruction:"把反应留到最后一格" });
      const tab = [...document.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === "Panels");
      await flush(() => tab.dispatchEvent(new window.KeyboardEvent("keydown", { key:"Enter", bubbles:true })));
      assert.match(document.body.textContent, /High density/);
      const card = [...document.querySelectorAll('div[role="button"]')].find(card => card.textContent.includes("Action"));
      await flush(() => card.click());
      const dialog = document.querySelector('[role="dialog"]');
      assert.match(dialog.textContent, /Asset/);
      assert.match(dialog.textContent, /自定义资产/);
      assert.equal(dialog.querySelectorAll("textarea")[1].value, "模型提示原文");
      await click("Edit");
      const draft = dialog.querySelector("textarea");
      await input(draft, "我的画面提示");
      await harness.language("zh-CN");
      assert.equal(draft.value, "我的画面提示");
      assert.match(dialog.textContent, /高密度/);
    });

    await t.test("saving a scene keeps its type code and the author's field values", async () => {
      await harness.language("zh-CN");
      await harness.show("scene");
      const palette = document.querySelector('input[placeholder="如：暗金与朱红"]');
      await input(palette, "自定义色板");
      await choose(document.querySelector('[role="combobox"]'), "室外");
      const before = writes().length;
      await harness.language("en");
      assert.equal(writes().length, before);
      assert.equal(palette.value, "自定义色板");
      assert.equal(palette.placeholder, "e.g. antique gold and vermilion");
      assert.equal(document.querySelector('[role="combobox"]').textContent, "Exterior");
      await click("Save Scene Bible");
      const save = writes().find(request => request.url === "/comic/scenes/scene-1");
      assert.deepEqual(save.payload, { name:"场景原名", sceneType:"exterior", bible:{ palette:"自定义色板" } });
    });
  } finally {
    if (harness) await harness.cleanup();
    restore.reverse().forEach(undo => undo());
    dom.window.close();
    await unlink(output).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
});
