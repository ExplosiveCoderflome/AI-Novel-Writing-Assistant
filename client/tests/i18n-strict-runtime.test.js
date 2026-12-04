import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { i18n, localizeMessage, localizeStreamFrame, presentApiError, presentErrorMessage, setLocale } from "../src/i18n/index.ts";

test("structured messages resolve actual plural variants and format only numeric values", async t => {
  t.after(() => setLocale("zh-CN"));
  for (const [locale, singular, plural] of [["en", "1 call", "2 calls"], ["zh-CN", "1 次调用", "2 次调用"]]) {
    await setLocale(locale);
    assert.equal(localizeMessage({ key: "autoDirector:cockpit.calls", params: { count: 1, quantity: "1" } }), singular);
    assert.equal(localizeMessage({ key: "autoDirector:cockpit.calls", params: { count: 2, quantity: "2" } }), plural);
    assert.equal(localizeMessage({ key: "onboarding:completion.modelsFound", params: { count: "unknown" } }, "尚未取得模型数量"), "尚未取得模型数量");
  }
  await setLocale("en");
  assert.equal(localizeMessage({ key: "onboarding:completion.modelsFound", params: { count: 1000 } }), "Found 1,000 available models.");
});

test("interpolation accepts literal facts with option names without changing lookup, locale or Intl formatting", async t => {
  await setLocale("en");
  t.after(() => setLocale("zh-CN"));
  const key = "strictRuntimeControlNames";
  i18n.addResource("en", "common", key, "{{ns}} · {{lng}} · {{returnDetails}} · {{count, number}}");
  t.after(() => delete i18n.getResourceBundle("en", "common")[key]);
  const params = Object.freeze({ ns: "errors", lng: "de-DE", returnDetails: "用户 {{count}} $t(errors:serverError)", count: 12345, useGrouping: false });
  assert.equal(localizeMessage({ key: "common:" + key, params }), "errors · de-DE · 用户 {{count}} $t(errors:serverError) · 12,345");
  assert.equal(localizeMessage({ key: "errors:requestStatus", params: { status: 403, skipInterpolation: true } }, "请求诊断"), "请求诊断");
  assert.equal(localizeMessage({ key: "errors:requestStatus", params: { status: 403, futureFact: "保留" } }), "The request failed with status 403");
  assert.equal(localizeMessage({ key: "autoDirector:cockpit" }, "保留原文"), "保留原文");
});

test("existing server diagnostic text survives coarse error codes and partially recognized validation metadata", async t => {
  t.after(() => setLocale("zh-CN"));
  await setLocale("en");
  const diagnostic = "存储适配器返回 E-7049";
  assert.deepEqual(presentApiError(500, { code: "INTERNAL_SERVER_ERROR", error: diagnostic }), {
    title: diagnostic, description: undefined, isGenericServerError: false,
  });
  assert.equal(presentApiError(500, { code: "INTERNAL_SERVER_ERROR" }).isGenericServerError, true);
  assert.equal(presentApiError(503, { error: "", uiMessage: { key: "future:provider", fallback: diagnostic } }).title, diagnostic);
  assert.equal(presentApiError(500, { error: "" }).title, "Server error. Try again later.");
  const detail = "标题不能为空，未来字段须保留诊断 E-41。";
  const data = { error: "请求参数校验失败。", message: detail, uiDetails: [{ key: "validation:required" }, { key: "validation:futureRule" }] };
  assert.equal(presentApiError(400, data).description, detail);
  const error = Object.assign(new Error("transport"), { response: { status: 400, data } });
  assert.equal(presentErrorMessage(error), "Check the request fields. " + detail);
  await setLocale("zh-CN");
  assert.equal(presentErrorMessage(error), "请求参数校验失败。 " + detail);
  assert.equal(error.message, "transport");
});

test("metadata-only stream status can be rendered while unknown and creative frames keep their original data", async t => {
  await setLocale("en");
  t.after(() => setLocale("zh-CN"));
  const known = Object.freeze({ type: "run_status", runId: "abc", status: "running", uiMessage: { key: "errors:requestStatus", params: { status: 409 } } });
  assert.deepEqual(localizeStreamFrame(known), { ...known, message: "The request failed with status 409" });
  const unknown = Object.freeze({ ...known, uiMessage: { key: "future:status" } });
  assert.equal(localizeStreamFrame(unknown), unknown);
  assert.equal(localizeStreamFrame({ ...unknown, message: "模型的原始诊断" }).message, "模型的原始诊断");
  for (const frame of [
    { type: "tool_result", result: { text: "服务器错误，请稍后重试。" } },
    { type: "approval_required", approvalId: "a", prompt: "作者的批准说明" },
    { type: "reasoning", content: "请求参数校验失败。" },
    { type: "done", fullContent: "这句话是小说原文。" },
  ]) assert.equal(localizeStreamFrame(frame), frame);
});

test("a live stream and rich React children survive a locale switch with original requests, callbacks and draft contents", async t => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", ".strict-ui-runtime-" + process.pid + ".mjs");
  t.after(() => rm(output, { force: true }));
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const restore = [];
  const requests = [];
  let stream;
  const fetch = (url, options) => {
    requests.push({ url, options });
    return Promise.resolve(new Response(new ReadableStream({ start(controller) { stream = controller; } })));
  };
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true, fetch })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restore.push(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  t.after(() => { restore.reverse().forEach(fn => fn()); dom.window.close(); });
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: { resolveDir: root, loader: "tsx", contents: `
      import React, {act} from "react";
      import {createRoot} from "react-dom/client";
      import {useSSE} from "./src/hooks/useSSE";
      import Text from "./src/components/i18n/LocalizedText";
      import {i18n, setLocale} from "./src/i18n";
      export async function mount() {
        await setLocale("zh-CN");
        i18n.addResource("zh-CN", "common", "strictRich", "{{ns}} · {{amount, number}} · {{lng}}");
        i18n.addResource("en", "common", "strictRich", "{{lng}} · {{amount, number}} · {{ns}}");
        const rawStatuses = [];
        let current;
        function View() {
          current = useSSE({onRunStatus: value => rawStatuses.push(value)});
          return <><label><Text namespace="common" messageKey="strictRich" values={{ns:<input defaultValue="草稿"/>, amount:12345, lng:"de-DE"}}/></label>
            <output>{current.latestRun?.message}</output><article>{current.content}</article></>;
        }
        const root = createRoot(document.getElementById("root"));
        const flush = fn => act(async () => { await fn(); });
        await flush(() => root.render(<View/>));
        return {flush, start: () => current.start, rawStatuses, switchTo: locale => flush(() => setLocale(locale)), cleanup: () => flush(() => root.unmount())};
      }` },
    bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
    define: { "import.meta.env": "{}" }, alias: { "@": path.join(root, "src") }, outfile: output, logLevel: "silent",
  });
  const ui = await (await import(pathToFileURL(output).href)).mount();
  try {
    const doc = dom.window.document;
    const draft = doc.querySelector("input");
    draft.value = "未保存的中文 {{count}}";
    const start = ui.start();
    const request = { instruction: "保留用户原文", content: draft.value };
    let done;
    await ui.flush(() => { done = start("/strict-fixture", request); });
    const raw = { type: "run_status", runId: "same-run", status: "running", message: "服务器错误，请稍后重试。", uiMessage: { key: "errors:serverError" } };
    await ui.flush(() => {
      for (const frame of [raw, { type: "chunk", content: "服务器错误，请稍后重试。" }]) {
        stream.enqueue(new TextEncoder().encode("data: " + JSON.stringify(frame) + "\n\n"));
      }
    });
    assert.equal(doc.querySelector("output").textContent, raw.message);
    await ui.switchTo("en");
    assert.equal(ui.start(), start);
    assert.equal(doc.querySelector("input"), draft);
    assert.equal(draft.value, request.content);
    assert.equal(doc.querySelector("label").textContent, "de-DE · 12,345 · ");
    assert.equal(doc.querySelector("output").textContent, "Server error. Try again later.");
    assert.equal(doc.querySelector("article").textContent, "服务器错误，请稍后重试。");
    assert.deepEqual(ui.rawStatuses, [raw]);
    assert.equal(requests.length, 1);
    assert.deepEqual(JSON.parse(requests[0].options.body), request);
    assert.equal(requests[0].options.signal.aborted, false);
    await ui.flush(() => { stream.close(); return done; });
  } finally { await ui.cleanup(); }
});
