import assert from "node:assert/strict";
import { unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const client = fileURLToPath(new URL("../../../", import.meta.url));

test("changing display language preserves range edits, thread identity and creative requests", async () => {
  const { JSDOM } = createRequire(path.join(client, "../site/package.json"))("jsdom");
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  const dom = new JSDOM("<main></main>", { url: "http://localhost" });
  const output = path.join(client, "tests", `.workbench-locale-${process.pid}.mjs`);
  const restore = [];
  let app;
  try {
    for (const [key, value] of Object.entries({
      window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
      getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
      HTMLFormElement: dom.window.HTMLFormElement, DocumentFragment: dom.window.DocumentFragment,
      navigator: dom.window.navigator, localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      const previous = Object.getOwnPropertyDescriptor(globalThis, key);
      restore.push(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
      Object.defineProperty(globalThis, key, { value, configurable: true });
    }
    await build({
      stdin: { loader: "tsx", resolveDir: client, contents: `
        import { act } from "react";
        import { createRoot } from "react-dom/client";
        import { localizeMessage, setLocale } from "./src/i18n";
        import Range from "./src/pages/bookAnalysis/components/BookAnalysisSourceRangePicker";
        import Threads from "./src/pages/creativeHub/components/CreativeHubThreadList";
        import ToolResult from "./src/pages/creativeHub/components/CreativeHubToolResultCard";
        import { resolveCreativeHubWorkspacePresentation as present } from "./src/pages/creativeHub/presentation/creativeHubWorkspaceViewModel";
        import { resolveBookAnalysisNextAction as next } from "./src/pages/bookAnalysis/bookAnalysisWorkspaceViewModel";
        import { buildRunArtifactMessages, createRunArtifactEvent } from "./src/pages/creativeHub/lib/creativeHubSyntheticMessages";
        export async function mount(el) {
          const root = createRoot(el);
          const calls = [];
          const noop = () => {};
          const chapters = [0, 1].map(i => ({ id: String(i), chapterIndex: i, title: "原章名" + i,
            startOffset: i * 20, endOffset: (i + 1) * 20 }));
          const thread = { id: "thread-42", status: "idle", title: "作者的线程", resourceBindings: { novelId: "book" } };
          const trace = createRunArtifactEvent({event:"creative_hub/tool_result", data: {
            runId: "run-42", success: true, toolName: "tool_name", outputSummary: "原始工具结果"
          }}, "run-42", 1);
          await setLocale("zh-CN");
          await act(() => root.render(<>
            <Range selectedRange={{startChapterIndex: 1, endChapterIndex: 1}} sourceChapters={chapters}
              sourceCharCount={40} sourceSelected chaptersRequested onRequestChapters={noop} onRangeChange={r => calls.push(r)}/>
            <Threads threads={[thread]} activeThreadId={thread.id} onSelect={id => calls.push(id)}/>
            <ToolResult toolName="create_novel" output={{title:"作者的书名"}} summary="工具摘要原文"
              success onQuickAction={prompt => calls.push(prompt)}/>
          </>));
          return {
            calls,
            locale: lang => act(() => setLocale(lang)), close: () => act(() => root.unmount()),
            click: el => act(() => el.click()),
            edit: (input, value) => act(() => {
              Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set.call(input,value);
              input.dispatchEvent(new window.Event("input", {bubbles:true}));
            }),
            recommendation: suggestion => present({ thread, currentNovelTitle: "未绑定小说", isRunning: false,
              latestTurnSummary: suggestion ? {nextSuggestion:suggestion} : null
            }, (k,params) => localizeMessage({key:"creativeHub:display."+k,params}) || undefined).recommendation,
            analysis: () => next({analysesCount:1, analysis:{id:"analysis-42",status:"running",progress:.5,
              sections:[{id:"section-2",status:"succeeded",aiContent:"拆书原文"}]}
            }, (k,params) => localizeMessage({key:"bookAnalysis:display."+k,params}) || undefined),
            trace: () => buildRunArtifactMessages([{runId:trace.runId,debugEntries:[trace.entry]}], false)[0][0].tool_calls[0].args.entries[0],
          };
        }
      ` },
      bundle: true, platform: "node", packages: "external", format: "esm", jsx: "automatic",
      alias: { "@": path.join(client, "src") }, define: {"import.meta.env":"{}"}, outfile: output,
    });
    const { mount } = await import(pathToFileURL(output).href);
    const doc = dom.window.document;
    app = await mount(doc.querySelector("main"));
    const button = text => [...doc.querySelectorAll("button")].find(el => el.textContent.trim() === text);
    const thread = doc.querySelector('[aria-current="true"]');
    const initial = app.recommendation("创作建议原文");
    const analysis = app.analysis();
    assert.equal(app.trace().kind, "工具完成");
    assert.equal(app.recommendation("").action, "open_production");
    await app.click(button("按字数"));
    const input = doc.querySelector("input");
    await app.edit(input, "12k");
    await app.click(doc.querySelector('button[aria-controls]'));
    const quickAction = button("查看当前进度");
    assert.ok(quickAction);
    await app.locale("en");
    assert.equal(input, doc.querySelector("input"));
    assert.equal(input.value, "12k");
    assert.equal(doc.querySelector('[aria-current="true"]'), thread);
    assert.match(thread.textContent, /作者的线程.*Idle/);
    assert.match(doc.body.textContent, /Chapters 2–2/);
    assert.match(doc.body.textContent, /作者的书名/);
    assert.match(doc.body.textContent, /工具摘要原文/);
    assert.equal(app.recommendation("").action, "open_production");
    const english = app.recommendation("创作建议原文");
    assert.equal(english.prompt, initial.prompt);
    assert.equal(english.description, "创作建议原文");
    assert.equal(english.actionLabel, "View suggestion");
    assert.equal(app.analysis().action, analysis.action);
    assert.match(app.analysis().description, /50% complete/);
    const trace = app.trace();
    assert.equal(trace.id, "tool_result_1");
    assert.equal(trace.kind, "Tool completed");
    assert.equal(trace.summary, "原始工具结果");
    assert.deepEqual(app.calls, []);
    assert.equal(button("View progress"), quickAction);
    await app.click(quickAction);
    await app.click(thread);
    assert.deepEqual(app.calls, ["这本书当前写到哪一章", "thread-42"]);
  } finally {
    await app?.close();
    for (const reset of restore.reverse()) reset();
    dom.window.close();
    await unlink(output).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
});
