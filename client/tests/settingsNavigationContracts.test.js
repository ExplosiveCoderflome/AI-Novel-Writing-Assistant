import assert from "node:assert/strict";
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url);
const read = (filePath) => readFile(new URL(filePath, root), "utf8");

test("设置路由通过持久化 SettingsLayout 承载全部子页", async () => {
  const source = await read("src/router/index.tsx");
  assert.match(source, /path: "settings",\s*element: <SettingsLayout \/>/);
  assert.match(source, /index: true, element: <SettingsOverviewPage \/>/);
  assert.match(source, /path: "models", element: <ModelsSettingsPage \/>/);
  assert.match(source, /path: "director", element: <DirectorSettingsPage \/>/);
  assert.match(source, /path: "knowledge", element: <KnowledgeSettingsPage \/>/);
  assert.match(source, /path: "maintenance", element: <MaintenanceSettingsPage \/>/);
  assert.match(source, /path: "model-routes", element: <ModelRoutesSettingsPage \/>/);
  assert.match(source, /path: "appearance", element: <AppearanceSettingsPage \/>/);
});

test("系统导航只保留设置入口，设置页提供稳定二级导航", async () => {
  const [sidebar, shell, appLayout] = await Promise.all([
    read("src/components/layout/Sidebar.tsx"),
    read("src/pages/settings/components/SettingsShell.tsx"),
    read("src/components/layout/AppLayout.tsx"),
  ]);
  assert.doesNotMatch(sidebar, /to: "\/settings\/model-routes"/);
  for (const destination of ["/settings", "/settings/models", "/settings/director", "/settings/knowledge", "/settings/maintenance"]) {
    assert.ok(shell.includes(`to: "${destination}"`));
  }
  assert.match(appLayout, /pageTransitionKey = isSettingsRoute \? "\/settings" : location\.pathname/);
  assert.match(appLayout, /key=\{pageTransitionKey\}/);
});

test("切换设置子路由时左侧导航 DOM 节点保持挂载不重建", async () => {
  const clientDir = fileURLToPath(root);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM("<main></main>", { url: "http://localhost/settings" });
  const restore = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    Element: dom.window.Element,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => (old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  const output = path.join(clientDir, "tests", `.settings-layout-persist-${process.pid}.mjs`);
  let cleanup;
  try {
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: {
        resolveDir: clientDir,
        loader: "tsx",
        contents: `
          import React, { act } from "react";
          import { createRoot } from "react-dom/client";
          import { MemoryRouter, Route, Routes } from "react-router-dom";
          import { SettingsLayout, SettingsShell } from "./src/pages/settings/components/SettingsShell";

          function PageA() {
            return <SettingsShell title="概览标题" description="概览说明"><div>overview-body</div></SettingsShell>;
          }
          function PageB() {
            return <SettingsShell title="路由标题" description="路由说明"><div>routes-body</div></SettingsShell>;
          }

          export async function mount() {
            const root = createRoot(document.querySelector("main"));
            const flush = (fn) => act(async () => { await fn?.(); await new Promise((r) => setTimeout(r, 10)); });
            await flush(() => root.render(
              <MemoryRouter initialEntries={["/settings"]}>
                <Routes>
                  <Route path="/settings" element={<SettingsLayout />}>
                    <Route index element={<PageA />} />
                    <Route path="model-routes" element={<PageB />} />
                  </Route>
                </Routes>
              </MemoryRouter>,
            ));
            return { flush, cleanup: () => flush(() => root.unmount()) };
          }
        `,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(clientDir, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
      plugins: [{
        name: "stub-i18n-and-fallback",
        setup(builder) {
          builder.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, (args) => ({ path: args.path, external: true }));
          builder.onResolve({ filter: /^@\/i18n$/ }, () => ({ path: "i18n", namespace: "stub" }));
          builder.onResolve({ filter: /^@\/components\/layout\/AppRouteFallback$/ }, () => ({ path: "fallback", namespace: "stub" }));
          builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path: stub }) => ({
            loader: "jsx",
            contents: stub === "i18n"
              ? 'export function useTranslation(){ return { t: (k) => k }; }'
              : 'export default function Fallback(){ return <div>loading</div>; }',
          }));
        },
      }],
    });

    const { mount } = await import(pathToFileURL(output).href);
    const h = await mount();
    cleanup = h.cleanup;

    const initialNav = document.querySelector("nav");
    assert.ok(initialNav, "left settings nav should render");
    assert.equal(document.querySelectorAll("nav").length, 1, "must not duplicate nested nav");
    assert.ok(document.body.textContent.includes("overview-body"));

    const routesLink = document.querySelector('a[href="/settings/model-routes"]');
    assert.ok(routesLink);
    await h.flush(() => routesLink.click());

    assert.ok(document.body.textContent.includes("routes-body"));
    assert.equal(document.querySelectorAll("nav").length, 1, "still only one nav after route change");
    assert.equal(document.querySelector("nav"), initialNav, "left nav DOM node must stay mounted across settings tabs");
  } finally {
    if (cleanup) await cleanup();
    restore.reverse().forEach((reset) => reset());
    dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});

test("自动导演设置页保留浏览器暂停通知开关与权限申请入口", async () => {
  const [section, card] = await Promise.all([
    read("src/pages/settings/AutoDirectorSettingsSection.tsx"),
    read("src/pages/settings/AutoDirectorBrowserNotificationSettingsCard.tsx"),
  ]);
  assert.match(section, /AutoDirectorBrowserNotificationSettingsCard/);
  assert.match(card, /setAutoDirectorPauseNotificationEnabled/);
  assert.match(card, /requestBrowserNotificationPermission/);
});
