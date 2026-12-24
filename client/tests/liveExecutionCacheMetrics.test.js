import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath, pathToFileURL} from "node:url";

test("cache token metrics render once in collapsed, expanded, and brief views", async () => {
  const {JSDOM} = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', {url: "http://localhost/", pretendToBeVisual: true});
  const rootPath = fileURLToPath(new URL("../", import.meta.url));
  const output = path.join(rootPath, "tests", `.live-cache-metrics-${process.pid}-${Date.now()}.mjs`);
  const restore = [];
  let mounted;
  try {
    for (const [name, value] of Object.entries({
      window: dom.window,
      document: dom.window.document,
      navigator: dom.window.navigator,
      Event: dom.window.Event,
      MouseEvent: dom.window.MouseEvent,
      KeyboardEvent: dom.window.KeyboardEvent,
      CustomEvent: dom.window.CustomEvent,
      NodeFilter: dom.window.NodeFilter,
      getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
      IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      const original = Object.getOwnPropertyDescriptor(globalThis, name);
      restore.push(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
      Object.defineProperty(globalThis, name, {configurable: true, value});
    }
    const {build} = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: {
        resolveDir: rootPath,
        loader: "tsx",
        contents: `
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import LiveExecutionDialog from './src/components/liveExecution/LiveExecutionDialog';
import {setLocale} from './src/i18n';
export async function mount(){
  await setLocale('zh-CN');
  const session={context:{interactionId:'session-stable',label:'正文',mode:'structured',promptText:'rendered prompt',provider:'测试服务',model:'测试模型'},seq:1,phase:'completed',phaseMessage:'完成',preview:'正文',reasoning:'',totalChars:2,totalReasoningChars:0,startedAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:01Z',completedAt:'2026-12-01T00:00:01Z',tokenUsage:{promptTokens:100,completionTokens:20,reasoningTokens:0,totalTokens:120,inputCache:{cacheUsageStatus:'reported',cacheHitTokens:12,cacheMissTokens:88}}};
  globalThis.__liveDisplayFeed={clearSessions:()=>{},connected:true,connectionState:'connected',sessions:[session]};
  const root=createRoot(document.getElementById('root'));
  const flush=fn=>act(async()=>{fn?.();await new Promise(resolve=>setTimeout(resolve,0));});
  await flush(()=>root.render(<LiveExecutionDialog/>));
  return {flush,english:()=>act(async()=>{await setLocale('en')}),cleanup:async()=>{await flush(()=>root.unmount());delete globalThis.__liveDisplayFeed;await setLocale('zh-CN')}};
}
`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: {"@": path.join(rootPath, "src")},
      define: {"import.meta.env": "{}"},
      outfile: output,
      logLevel: "silent",
      plugins: [{
        name: "stub-live-feed",
        setup(builder) {
          builder.onLoad({filter: /hooks[\\/]useLlmLiveFeed\.ts$/}, () => ({
            contents: "export function useLlmLiveFeed(){return globalThis.__liveDisplayFeed}",
            loader: "ts",
          }));
        },
      }],
    });
    mounted = await (await import(pathToFileURL(output).href)).mount();
    const document = dom.window.document;
    const countText = text => document.body.textContent.split(text).length - 1;
    const countHits = () => countText("缓存命中 Tokens");
    const countMisses = () => countText("缓存未命中 Tokens");

    await mounted.flush(() => document.querySelector("button[title='查看 AI 创作实况']").click());
    assert.equal(countText("查看发送 Prompt"), 1);
    assert.equal(countHits(), 1, "expanded detail has one cache-hit line");
    assert.equal(countMisses(), 1, "expanded detail has one cache-miss line");

    await mounted.flush(() => document.querySelector("button[aria-expanded='true']").click());
    assert.equal(countHits(), 1, "collapsed header has one cache-hit line");
    assert.equal(countMisses(), 1, "collapsed header has one cache-miss line");

    await mounted.flush(() => document.querySelector("button[aria-label='切换到简略模式']").click());
    assert.equal(countHits(), 1, "brief view has one cache-hit line");
    assert.equal(countMisses(), 1, "brief view has one cache-miss line");
    await mounted.english();
    assert.equal(countText("Cache hit tokens 12"), 1);
    assert.equal(countText("Cache miss tokens 88"), 1);
  } finally {
    await mounted?.cleanup();
    if (fs.existsSync(output)) fs.unlinkSync(output);
    dom.window.close();
    restore.reverse().forEach(restoreGlobal => restoreGlobal());
  }
});
