import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mountEnvironment } from "./support/strictComponentHarness.js";

const ZH_INTERRUPTED = "连接中断，未收到完整结果。";
const ZH_INCOMPLETE = "连接中断，未收到完成确认。请先核对已有内容，再决定是否重试。";
const EN_INTERRUPTED = "The connection was interrupted before a complete result arrived.";
const EN_INCOMPLETE = "The connection ended without confirmation. Check the existing content before retrying.";
const ZH_RECEIVED = "已接收的草稿";
const EN_RECEIVED = "Received draft";

const encoder = new TextEncoder();

function fakeStreamResponse() {
  let controller;
  const stream = new ReadableStream({
    start(next) {
      controller = next;
    },
  });
  return {
    response: new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    controller,
  };
}

function frameBytes(frame) {
  return encoder.encode("data: " + JSON.stringify(frame) + "\n\n");
}

function textBytes(text) {
  return encoder.encode(text);
}

async function bundleRender(name, source) {
  const clientRoot = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(clientRoot, "tests", `.sse-${name}-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: { resolveDir: clientRoot, loader: "tsx", contents: source },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    jsx: "automatic",
    alias: { "@": path.join(clientRoot, "src") },
    define: { "import.meta.env": "{}" },
    loader: { ".webp": "dataurl", ".css": "empty" },
    outfile: output,
    logLevel: "silent",
  });
  try {
    return await import(pathToFileURL(output).href);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
}

async function mountSSE(t) {
  let cleanup;
  t.after(() => cleanup?.());

  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export {useSSE} from './hooks/useSSE'; export {setLocale} from './i18n';",
  ]);
  const React = require("react");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const state = { current: null, onDone: [] };
  const hookOptions = {
    onDone: (fullContent) => {
      state.onDone.push(fullContent);
    },
  };
  function Fixture() {
    state.current = c.useSSE(hookOptions);
    return React.createElement("output", {}, state.current.error ?? "");
  }
  const flush = (fn) => React.act(async () => {
    await fn?.();
  });
  cleanup = () => flush(() => root.unmount());
  await flush(() => root.render(React.createElement(Fixture)));
  await flush(() => c.setLocale("zh-CN"));
  return { state, c, flush, document };
}

async function receive(t, packets) {
  const { response, controller } = fakeStreamResponse();
  t.mock.method(globalThis, "fetch", async () => response);
  const fixture = await mountSSE(t);
  await fixture.flush(async () => {
    const pending = fixture.state.current.start("/stream", {});
    for (const packet of packets) controller.enqueue(packet);
    controller.close();
    await pending;
  });
  assert.equal(fixture.state.current.isStreaming, false);
  return fixture;
}

const chunk = (content) => frameBytes({ type: "chunk", content });
const done = (fullContent) => frameBytes({ type: "done", fullContent });

test("the first terminal frame wins and completion fires only once", async (t) => {
  const { state } = await receive(t, [chunk("正文"), done("终稿"), chunk("迟到"), done("重复")]);
  assert.equal(state.current.content, "正文");
  assert.equal(state.current.isDone, true);
  assert.equal(state.current.error, null);
  assert.deepEqual(state.onDone, ["终稿"]);
});

test("a valid final event without a trailing blank line survives EOF", async (t) => {
  const { state } = await receive(t, [chunk("尾包"), textBytes('data: {"type":"done","fullContent":"尾包"}')]);
  assert.equal(state.current.content, "尾包");
  assert.deepEqual(state.onDone, ["尾包"]);
});

test("a CRLF stream split inside UTF-8 characters and frame separators stays intact", async (t) => {
  const input = textBytes('data: {"type":"chunk","content":"你好"}\r\n\r\ndata: {"type":"done","fullContent":"你好"}\r\n\r\n');
  const { state } = await receive(t, Array.from(input, byte => Uint8Array.of(byte)));
  assert.equal(state.current.content, "你好");
  assert.deepEqual(state.onDone, ["你好"]);
  assert.equal(state.current.error, null);
});

test("switching language after EOF keeps the draft and translates just the warning", async (t) => {
  const { state, flush, c, document } = await receive(t, [chunk("半篇正文")]);
  assert.equal(state.current.isDone, false);
  assert.equal(document.querySelector("output").textContent, ZH_INCOMPLETE);
  await flush(() => c.setLocale("en"));
  assert.equal(document.querySelector("output").textContent, EN_INCOMPLETE);
  assert.equal(state.current.content, "半篇正文");
  assert.deepEqual(state.onDone, []);
});

for (const [name, tail] of [
  ["the model quoting a completion event", []],
  ["a truncated final event", [textBytes('data: {"type":"done"')]],
  ["a done event without fullContent", [frameBytes({ type: "done" })]],
  ["a non-text chunk", [frameBytes({ type: "chunk", content: null })]],
]) {
  test(name + " cannot complete the stream", async (t) => {
    const partial = '正文中的 {"type":"done"}';
    const { state } = await receive(t, [chunk(partial), ...tail]);
    assert.equal(state.current.content, partial);
    assert.equal(state.current.error, ZH_INCOMPLETE);
    assert.equal(state.current.isDone, false);
    assert.deepEqual(state.onDone, []);
  });
}

test("empty EOF never invents a draft", async (t) => {
  const { state } = await receive(t, []);
  assert.equal(state.current.content, "");
  assert.equal(state.current.error, ZH_INTERRUPTED);
  assert.deepEqual(state.onDone, []);
});

test("a server error keeps its reason even if a late done frame follows", async (t) => {
  const failure = frameBytes({ type: "error", error: "请求未完成" });
  const { state } = await receive(t, [chunk("片段"), failure, done("迟到")]);
  assert.equal(state.current.content, "片段");
  assert.equal(state.current.error, "请求未完成");
  assert.deepEqual(state.onDone, []);
});

test("fetch rejection is localized without leaking the transport error", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new TypeError("internal network detail"); });
  const { state, flush, c } = await mountSSE(t);
  await flush(() => state.current.start("/stream", {}));
  assert.equal(state.current.isStreaming, false);
  assert.equal(state.current.error, ZH_INTERRUPTED);
  await flush(() => c.setLocale("en"));
  assert.equal(state.current.error, EN_INTERRUPTED);
});

for (const [name, error, cancel] of [
  ["read failure", new TypeError("internal error"), false],
  ["transport AbortError", new DOMException("transport closed", "AbortError"), false],
  ["user cancellation", new DOMException("cancelled", "AbortError"), true],
]) {
  test(name + " preserves text and only the user's stop is silent", async (t) => {
    const { response, controller } = fakeStreamResponse();
    t.mock.method(globalThis, "fetch", async () => response);
    const { state, flush } = await mountSSE(t);
    let pending;
    await flush(() => { pending = state.current.start("/stream", {}); });
    await flush(() => controller.enqueue(chunk("半篇")));
    await flush(async () => {
      if (cancel) state.current.abort();
      controller.error(error);
      await pending;
    });
    assert.equal(state.current.isStreaming, false);
    assert.equal(state.current.content, "半篇");
    assert.equal(state.current.error, cancel ? null : ZH_INCOMPLETE);
    assert.deepEqual(state.onDone, []);
  });
}

test("a superseded request cannot change the new draft, completion or abort controller", async (t) => {
  const first = fakeStreamResponse();
  const next = fakeStreamResponse();
  const signals = [];
  t.mock.method(globalThis, "fetch", async (_, { signal }) => {
    signals.push(signal);
    return signals.length === 1 ? first.response : next.response;
  });
  const { state, flush } = await mountSSE(t);
  let firstPending, nextPending;
  await flush(() => { firstPending = state.current.start("/first", {}); });
  await flush(() => first.controller.enqueue(chunk("旧流")));
  await flush(() => { nextPending = state.current.start("/next", {}); });
  assert.equal(state.current.content, "");
  await flush(() => next.controller.enqueue(chunk("新流")));
  await flush(async () => {
    first.controller.enqueue(done("迟到"));
    await firstPending;
  });
  assert.equal(state.current.content, "新流");
  assert.equal(state.current.error, null);
  assert.equal(state.current.isStreaming, true);
  assert.deepEqual(state.onDone, []);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
  await flush(() => state.current.abort());
  assert.equal(signals[1].aborted, true);
  next.controller.close();
  await nextPending;
});

test("a completed stream releases the reader even if the peer keeps the socket open", async (t) => {
  const { response, controller } = fakeStreamResponse();
  t.mock.method(globalThis, "fetch", async () => response);
  const { state, flush } = await mountSSE(t);
  let returned = false;
  await flush(() => {
    void state.current.start("/stream", {}).then(() => { returned = true; });
  });
  await flush(() => controller.enqueue(frameBytes({ type: "done", fullContent: "终稿" })));
  assert.deepEqual(state.onDone, ["终稿"]);
  assert.equal(returned, true);
  assert.equal(response.body.locked, false);
});

test("StreamOutput shows the interruption notice next to received text", async () => {
  const { render } = await bundleRender("stream-output", `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import StreamOutput from './src/components/common/StreamOutput';
import {setLocale} from './src/i18n';
export async function render(locale, props){ await setLocale(locale); return renderToStaticMarkup(<StreamOutput {...props} />); }
`);
  const withText = await render("zh-CN", { isStreaming: false, content: "半篇正文", error: ZH_INCOMPLETE });
  assert.ok(withText.includes("半篇正文"));
  assert.match(withText, /role="alert"/);
  assert.ok(withText.includes(ZH_INCOMPLETE));
  const empty = await render("zh-CN", { isStreaming: false, content: "", error: ZH_INTERRUPTED });
  assert.ok(empty.includes(ZH_INTERRUPTED));
  assert.doesNotMatch(empty, /等待流式输出/);
  const normal = await render("zh-CN", { isStreaming: false, content: "完整正文" });
  assert.doesNotMatch(normal, /role="alert"/);
  assert.ok(normal.includes("完整正文"));
});

test("WorldLayersTab shows the refine interruption notice next to received text", async () => {
  const { render } = await bundleRender("world-layers", `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import WorldLayersTab from './src/pages/worlds/components/workspace/WorldLayersTab';
import {setLocale} from './src/i18n';
const noop = () => {};
const props = {world:{}, selectedLayer:'foundation', setSelectedLayer:noop, layerDrafts:{}, setLayerDrafts:noop, layerStates:{}, isInitialLayerGeneration:false, generateAllPending:false, generateLayerPending:false, saveLayerPending:false, confirmLayerPending:false, onGenerateAll:noop, onGenerateLayer:noop, onSaveLayer:noop, onConfirmLayer:noop, refineAttribute:'background', setRefineAttribute:noop, refineMode:'replace', setRefineMode:noop, refineLevel:'light', setRefineLevel:noop, onStartRefine:noop, refineStreaming:false, refineContent:'半篇世界观精修', onAbortRefine:noop};
export async function render(locale, overrides){ await setLocale(locale); return renderToStaticMarkup(<WorldLayersTab {...props} {...overrides} />); }
`);
  const html = await render("zh-CN", { refineError: ZH_INCOMPLETE });
  assert.match(html, /role="alert"/);
  assert.ok(html.includes(ZH_INCOMPLETE));
  assert.ok(html.includes("半篇世界观精修"));
  const withoutError = await render("zh-CN", { refineError: null });
  assert.doesNotMatch(withoutError, /role="alert"/);
});

test("PromptTestRunResultPanel keeps received output next to the interruption notice", async () => {
  const { render } = await bundleRender("prompt-test-run", `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PromptTestRunResultPanel} from './src/pages/promptWorkbench/components/PromptPreviewPanel';
import {setLocale} from './src/i18n';
export async function render(locale, props){ await setLocale(locale); return renderToStaticMarkup(<PromptTestRunResultPanel {...props} />); }
`);
  const withOutput = await render("zh-CN", {
    result: null,
    isPending: false,
    error: ZH_INCOMPLETE,
    streamOutput: "半篇测试输出",
  });
  assert.ok(withOutput.includes(ZH_INCOMPLETE));
  assert.ok(withOutput.includes("半篇测试输出"));
  const withoutOutput = await render("zh-CN", {
    result: null,
    isPending: false,
    error: ZH_INCOMPLETE,
    streamOutput: "",
  });
  assert.ok(withoutOutput.includes(ZH_INCOMPLETE));
  assert.doesNotMatch(withoutOutput, /<pre/);
});

test("ResultPanel labels interrupted chapter output as a received draft instead of a saved version", async () => {
  const { render } = await bundleRender("result-panel", `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ResultPanel from './src/pages/novels/components/chapterExecution/components/ResultPanel';
import {setLocale} from './src/i18n';
const noop = () => {};
const chapter = {id:'c1', order:1, title:'第一章', content:'已保存的正文', generationState:'draft', chapterStatus:'draft', updatedAt:'2027-01-01T00:00:00Z'};
const base = {selectedChapter:chapter, onOpenReferencePanel:noop, streamContent:'', isStreaming:false, streamingChapterId:null, chapterRunStatus:null, onAbortStream:noop, onRunFullAudit:noop, isRunningFullAudit:false, onAutoRepair:noop, isRepairStreaming:false, repairStreamingChapterId:null};
export async function render(locale, overrides){ await setLocale(locale); return renderToStaticMarkup(<ResultPanel {...base} {...overrides} />); }
`);
  const saved = await render("zh-CN", {});
  assert.ok(saved.includes("已保存的正文"));
  assert.ok(saved.includes("已保存版本"));

  const interrupted = await render("zh-CN", {
    streamContent: "半篇正文",
    streamError: ZH_INCOMPLETE,
    streamingChapterId: "c1",
    isStreaming: false,
  });
  assert.ok(interrupted.includes("半篇正文"));
  assert.match(interrupted, /role="alert"/);
  assert.ok(interrupted.includes(ZH_INCOMPLETE));
  assert.ok(interrupted.includes(ZH_RECEIVED));
  assert.doesNotMatch(interrupted, /已保存版本/);
  assert.equal(interrupted.includes("已保存的正文"), false);

  const english = await render("en", {
    streamContent: "Half draft",
    streamingChapterId: "c1",
    isStreaming: false,
  });
  const other = await render("zh-CN", { streamContent: "别章的残稿", streamingChapterId: "c2" });
  assert.ok(other.includes("已保存的正文"));
  assert.ok(!other.includes("别章的残稿"));
  assert.ok(!other.includes(ZH_RECEIVED));
  assert.ok(english.includes(EN_RECEIVED));
  assert.doesNotMatch(english, /Saved version/);
});

test("usePromptPreview keeps partial output visible with the interruption error", async (t) => {
  const { require, components: c } = await mountEnvironment(t, "http://localhost/prompt-workbench", [
    "export {usePromptPreview} from './pages/promptWorkbench/hooks/usePromptPreview';",
    "export {setLocale} from './i18n';",
  ]);
  const React = require("react");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const flush = (fn) => React.act(async () => {
    await fn?.();
  });
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { gcTime: 0 } } });
  let prompt = {
    id: "fixture.prompt",
    key: "fixture.prompt@v1",
    version: "v1",
    outputType: "text",
    contextPolicy: { maxTokensBudget: 1000 },
  };
  const state = { current: null };
  function Fixture() {
    state.current = c.usePromptPreview({
      prompt,
      entrypoint: "prompt_workbench",
      slotOverrides: {},
    });
    return null;
  }
  const { response, controller } = fakeStreamResponse();
  t.mock.method(globalThis, "fetch", async () => response);
  try {
    await flush(() => root.render(React.createElement(QueryClientProvider, { client: cache }, React.createElement(Fixture))));
    await flush(() => c.setLocale("zh-CN"));
    await flush(() => {
      state.current.generateTestRun();
    });
    await flush(() => {
      controller.enqueue(frameBytes({ type: "chunk", content: "半篇测试输出" }));
    });
    await flush(() => controller.close());
    assert.equal(state.current.testRunError, ZH_INCOMPLETE);
    assert.equal(state.current.testRunStreamOutput, "半篇测试输出");
    assert.equal(state.current.isTestRunPending, false);
    prompt = { ...prompt, key: "another.prompt@v1" };
    await flush(() => root.render(React.createElement(QueryClientProvider, { client: cache }, React.createElement(Fixture))));
    assert.equal(state.current.testRunStreamOutput, "");
    assert.equal(state.current.testRunError, null);
  } finally {
    await flush(() => root.unmount());
    await c.setLocale("zh-CN");
  }
});

test("rewrite starts generation without clearing the saved chapter in a separate request", async (t) => {
  const { require, components, document } = await mountEnvironment(t, "http://localhost/", [
    "export {useChapterExecutionActions} from './pages/novels/hooks/useChapterExecutionActions';",
    "export {apiClient} from './api/client';",
  ]);
  const React = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const requests = [];
  components.apiClient.defaults.adapter = async config => {
    requests.push([config.method, config.url]);
    return { config, status: 200, headers: {}, data: { success: true } };
  };
  const generate = t.mock.fn();
  function Fixture() {
    const actions = components.useChapterExecutionActions({
      novelId: "book",
      selectedChapterId: "chapter",
      selectedChapter: { id: "chapter", content: "原稿" },
      onGenerateChapter: generate,
      onMessage() {},
      invalidateNovelDetail: async () => {},
    });
    return React.createElement("button", { onClick: actions.rewriteChapter }, "rewrite");
  }
  try {
    await React.act(async () => root.render(React.createElement(QueryClientProvider, { client },
      React.createElement(Fixture))));
    await React.act(async () => document.querySelector("button").click());
    assert.equal(generate.mock.callCount(), 1);
    assert.deepEqual(requests.filter(([, url]) => url.includes("/chapters/")), []);
  } finally {
    await React.act(async () => root.unmount());
    client.clear();
  }
});

test("a later save retires only the interrupted draft for the changed chapter", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { useSSE } from './hooks/useSSE';",
    "export { useCurrentChapterStream } from './pages/novels/hooks/useCurrentChapterStream';",
  ]);
  const React = require("react");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const { response, controller } = fakeStreamResponse();
  t.mock.method(globalThis, "fetch", async () => response);
  const target = { chapterId: "a", chapterLabel: "A", sourceContent: "原稿" };
  let stream, owner;
  function Fixture({ chapters }) {
    const [active, setActive] = React.useState(target);
    stream = c.useSSE();
    owner = c.useCurrentChapterStream(chapters, active, setActive, stream);
    return React.createElement("output", {}, owner ? stream.content : chapters[0]?.content);
  }
  const render = chapters => React.act(async () => root.render(React.createElement(Fixture, { chapters })));
  const original = { id: "a", content: "原稿" };
  const revised = { id: "a", content: "新正文" };
  try {
    await render([original]);
    let pending;
    await React.act(async () => { pending = stream.start("/stream", {}); });
    await React.act(async () => controller.enqueue(chunk("中断草稿")));
    await render([revised]);
    assert.equal(stream.isStreaming, true);
    assert.equal(owner, target);
    await render([original]);
    await React.act(async () => { controller.close(); await pending; });
    assert.ok(stream.error);

    // Failed repair, unrelated save and temporarily missing query data must keep the draft.
    await render([{ id: "b", content: "另一章" }, { ...original, updatedAt: "later" }]);
    await render([]);
    await render([original]);
    assert.equal(owner, target);
    assert.equal(stream.content, "中断草稿");
    assert.ok(stream.error);

    await render([revised]);
    assert.equal(owner, null);
    assert.equal(stream.content, "");
    assert.equal(stream.error, null);
    assert.equal(document.querySelector("output").textContent, "新正文");
    await render([original]);
    assert.equal(owner, null);
  } finally {
    await React.act(async () => root.unmount());
  }
});

test("finished repair comparisons belong to their original chapter until cleared", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { useRepairStreamTarget } from './pages/novels/hooks/useCurrentChapterStream';",
  ]);
  const React = require("react");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  let target;
  function Fixture() {
    target = c.useRepairStreamTarget();
    return null;
  }
  try {
    await React.act(async () => root.render(React.createElement(Fixture)));
    await React.act(async () => target.setActiveRepairStream({ chapterId: "a", chapterLabel: "A", sourceContent: "draft" }));
    await React.act(async () => target.finishRepairStream());
    assert.equal(target.activeRepairStream, null);
    assert.equal(target.repairResultChapterId, "a");
    await React.act(async () => target.setActiveRepairStream({ chapterId: "b", chapterLabel: "B", sourceContent: "other" }));
    assert.equal(target.repairResultChapterId, "b");
    await React.act(async () => target.setActiveRepairStream(null));
    assert.equal(target.repairResultChapterId, null);
  } finally {
    await React.act(async () => root.unmount());
  }
});
