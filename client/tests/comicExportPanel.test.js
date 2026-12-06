import assert from "node:assert/strict";
import { unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
const { build } = createRequire(import.meta.resolve("vite"))("esbuild");

test("comic exports select a late-loaded episode, download PNG or ZIP, and validate slice height", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/", pretendToBeVisual: true });
  const { window } = dom;
  const globals = { window, document: window.document, navigator: window.navigator, localStorage: window.localStorage,
    getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } };
  for (const name of ["HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement", "HTMLFormElement", "DocumentFragment", "Node", "NodeFilter", "Element", "Event", "CustomEvent", "MutationObserver"]) globals[name] = window[name];
  window.HTMLElement.prototype.scrollIntoView ??= () => {};
  window.HTMLElement.prototype.hasPointerCapture ??= () => false;
  const restore = Object.entries(globals).map(([key, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    return () => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key];
  });
  const output = fileURLToPath(new URL(`.comic-export-${process.pid}.mjs`, import.meta.url));
  let harness;
  try {
    await build({ stdin: { loader: "tsx", resolveDir: fileURLToPath(new URL("../", import.meta.url)), contents: `
      import React, { act } from "react";
      import { createRoot } from "react-dom/client";
      import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
      import { ExportPanel } from "./src/pages/comic/project/export/ExportPanel";
      import { apiClient } from "./src/api/client";
      import { setLocale } from "./src/i18n";
      export async function createHarness() {
        await setLocale("en");
        const root = createRoot(document.getElementById("root"));
        const cache = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
        const requests = [], downloads = [];
        let fail = false;
        apiClient.defaults.adapter = async config => {
          requests.push({ url:config.url, data:config.data ? JSON.parse(config.data) : null, responseType: config.responseType });
          if (fail && config.method === "get") throw new Error("download failed");
          const slices = config.data && JSON.parse(config.data).format === "sliced";
          return { config, status:200, statusText:"OK", headers:{}, data: config.method === "post"
            ? { success:true, data:{ jobId:"job", artifacts:(slices ? ["slice-001.png","slice-002.png"] : ["episode-1.png"])
              .map(name => ({ url:"/api/comic/export-jobs/job/artifacts/" + name })) } }
            : new Blob(["image bytes"]) };
        };
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function() { downloads.push({ href:this.href, name:this.download }); };
        const flush = work => act(async () => { await work(); await new Promise(resolve => setTimeout(resolve, 10)); });
        return { requests, downloads, flush, fail: () => { fail = true; },
          show: episodes => flush(() => root.render(<QueryClientProvider client={cache}><ExportPanel episodes={episodes} /></QueryClientProvider>)),
          cleanup: async () => { await flush(() => root.unmount()); HTMLAnchorElement.prototype.click = click; cache.clear(); }
        };
      }
    ` }, bundle:true, jsx:"automatic", format:"esm", platform:"node", packages:"external",
      alias: { "@":fileURLToPath(new URL("../src", import.meta.url)) }, define: { "import.meta.env":"{}" }, outfile:output, logLevel:"silent" });
    Object.defineProperty(globalThis, "HTMLAnchorElement", { configurable:true, value:window.HTMLAnchorElement });
    const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL, originalTimer = globalThis.setTimeout;
    // Keep normal React timers; release the download blob without a 30-second test-process delay.
    URL.createObjectURL = () => "blob:comic-test";
    URL.revokeObjectURL = () => {};
    globalThis.setTimeout = (callback, ms, ...args) => ms === 30000 ? originalTimer(callback, 0, ...args) : originalTimer(callback, ms, ...args);
    restore.push(() => { URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke; globalThis.setTimeout = originalTimer; delete globalThis.HTMLAnchorElement; });
    window.open = () => { throw new Error("exports must not open a preview window"); };
    harness = await (await import(pathToFileURL(output).href)).createHarness();
    const button = () => [...document.querySelectorAll("button")].find(node => node.textContent.trim() === "Export and download");
    await harness.show([]);
    assert.equal(button().disabled, true);
    await harness.show([{ id:"episode", order:1, title:"Chapter" }]);
    assert.equal(button().disabled, false);
    await harness.flush(() => button().click());
    assert.equal(harness.downloads[0].name, "episode-1.png");
    assert.equal(harness.requests[0].url, "/comic/episodes/episode/export");
    assert.equal(harness.requests[1].responseType, "blob");
    const trigger = document.getElementById("comic-export-format");
    await harness.flush(() => trigger.dispatchEvent(new window.KeyboardEvent("keydown", { key:"Enter", bubbles:true })));
    const option = [...document.querySelectorAll('[role="option"]')].find(node => node.textContent === "Split images");
    await harness.flush(() => option.dispatchEvent(new window.KeyboardEvent("keydown", { key:"Enter", bubbles:true })));
    const height = document.getElementById("comic-export-height");
    const input = value => harness.flush(() => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(height, value);
      height.dispatchEvent(new window.Event("input", { bubbles:true }));
    });
    await input("0"); assert.equal(button().disabled, true);
    await input("16001"); assert.equal(button().disabled, true);
    await input("16000"); assert.equal(button().disabled, false);
    await harness.flush(() => button().click());
    assert.deepEqual(harness.requests[2].data, { format:"sliced", spec:{ sliceMaxHeight:16000 } });
    assert.equal(harness.requests[3].url, "/comic/export-jobs/job/archive");
    assert.equal(harness.downloads[1].name, "comic-job.zip");
    harness.fail();
    await harness.flush(() => button().click());
    assert.equal(harness.downloads.length, 2);
  } finally {
    await harness?.cleanup();
    for (const undo of restore.reverse()) undo();
    dom.window.close();
    await unlink(output).catch(() => {});
  }
});
