import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveMobileTerminalRoute } from "../src/mobile/terminal/routePolicy.ts";

const clientDir = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(clientDir, "tests", `.mobile-terminal-${process.pid}.mjs`);
const interactiveOutput = path.join(clientDir, "tests", `.mobile-terminal-interactive-${process.pid}.mjs`);
let render;
before(async () => {
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: {
      resolveDir: clientDir,
      loader: "tsx",
      contents: `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MobileTerminal} from './src/mobile/terminal';
import {queryKeys} from './src/api/queryKeys';
import {previewView} from './src/pages/directorNext/preview';
export function render(path, mode='running', legacyProjection=null,canEditChapters=true) {
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const chapter={id:'chapter',novelId:'book',order:1,title:'第一章',content:'已保存的正文。',updatedAt:'2026-11-09T00:00:00Z'};
 const catalog={canEditChapters,id:'book',title:'测试小说',directorVersion:legacyProjection?'v1':'v2',estimatedChapterCount:10,writtenChapterCount:1,chapters:[{id:'chapter',order:1,title:'第一章',hasContent:true,updatedAt:'2026-11-09T00:00:00Z'}]};
 client.setQueryData(['mobileShelf',1,''],{data:{items:[{id:'book',title:'测试小说',directorVersion:catalog.directorVersion,estimatedChapterCount:10,_count:{chapters:1},bookProgress:{writtenChapters:1,targetChapters:10}}],total:1,totalPages:1}});
 client.setQueryData(['mobileNovelCatalog','book'],{data:catalog});
 client.setQueryData(['mobileChapter','book','chapter'],{data:chapter});
 client.setQueryData(queryKeys.directorNext.summary('book'),{data:{...previewView(mode),novelId:'book'}});
 if(legacyProjection)client.setQueryData(['mobileBookAutomation','book'],{data:{projection:legacyProjection}});
 client.setQueryData(queryKeys.tasks.detail('novel_pipeline','past'),{data:{id:'past',kind:'novel_pipeline',title:'第 86 条记录',status:'succeeded',progress:1,sourceRoute:'/novels/book/edit'}});
 client.setQueryData(['mobileRecords',undefined],{data:{items:[{id:'run',kind:'novel_workflow',title:'章节任务',status:'failed',pendingManualRecovery:true,progress:0.5,sourceRoute:'/lab/director/book',lastError:'需要重试'}]}});
 client.setQueryData(['mobileNotifications'],{data:{items:[{itemType:'task',directorTaskId:'run',novelId:'book',novelTitle:'测试小说',reasonLabel:'暂停提醒',followUpSummary:'请查看本书任务'}]}});
 try{return renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><MobileTerminal/></MemoryRouter></QueryClientProvider>);}
 finally{client.clear();}
}
`,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    alias: { "@": path.join(clientDir, "src") },
    define: { "import.meta.env": "{}" },
    outfile: output,
  });
  ({ render } = await import(pathToFileURL(output).href));
});
after(() => {
  if (fs.existsSync(output)) fs.unlinkSync(output);
  if (fs.existsSync(interactiveOutput)) fs.unlinkSync(interactiveOutput);
});

test("mobile route policy includes reading and task entrypoints while excluding large workbenches", () => {
  for (const route of ["/settings/models", "/settings/model-routes", "/settings/maintenance", "/worlds/a/workspace", "/base-characters", "/comic", "/drama", "/book-analysis", "/create", "/novels/book/ai-usage", "/novels/auto-director"]) {
    assert.equal(resolveMobileTerminalRoute(route).kind, "desktop", route);
  }
  for (const route of ["/novels/book/edit", "/lab/director/book", "/novels/book/preview", "/novels/book/simple", "/novels/book/chapters/chapter"]) assert.equal(resolveMobileTerminalRoute(route).kind, "novel");
  assert.equal(resolveMobileTerminalRoute("/tasks").kind, "records");
  assert.equal(resolveMobileTerminalRoute("/auto-director/follow-ups").kind, "notifications");
});

test("mobile shelf and chapter expose progress, reading, navigation and small edits without configuration controls", () => {
  assert.match(render("/novels"), /已写 1 \/ 10 章/);
  const html = render("/novels/book/chapters/chapter");
  assert.match(html, /已保存的正文/);
  assert.match(html, /小改正文/);
  assert.match(html, /章节目录与状态/);
  assert.match(html, /上一章/);
  assert.match(html, /下一章/);
  assert.match(html, /刷新内容/);
  assert.match(html, /暂停任务/);
  assert.doesNotMatch(html, /导出|批量拆章|配置连接|API Key|角色表单/);
  assert.match(render("/settings/models"), /请在电脑端打开此工具/);
});

test("imported manuscripts remain readable without editing or director controls", () => {
  const html = render("/novels/book/edit", "running", null, false);
  assert.match(html, /已保存的正文/);
  assert.match(html, /只读.*电脑端.*原稿修订/);
  assert.doesNotMatch(html, /小改正文|本书任务|暂停任务/);
});

test("mobile recovery stays on the novel and running records only navigate", () => {
  const paused = render("/lab/director/book", "manual");
  assert.match(paused, /本书任务/);
  assert.match(paused, /继续|恢复/);
  const records = render("/tasks");
  assert.match(records, /打开来源页面/);
  assert.match(records, /href="\/lab\/director\/book"/);
  assert.doesNotMatch(records, />重试<|>取消<|>继续<|>暂停</);
  assert.match(render("/auto-director/follow-ups"), /暂停提醒/);
});

test("mobile records and legacy task controls reuse task-center and dashboard projections", () => {
  const records = render("/tasks");
  assert.match(records, /需要恢复/);

  const notifications = render("/auto-director/follow-ups");
  assert.match(notifications, /href="\/novels\/book\/edit"/);
  assert.doesNotMatch(notifications, /directorTaskId|workspaceTaskId/);

  const projection = {
    userHeadline: "等待恢复",
    detail: "从本书保存进度继续",
    primaryAction: null,
    secondaryActions: [],
    latestTask: { id: "legacy", status: "running", pendingManualRecovery: true, lastError: null },
    dashboardView: { mode: "recovering" },
  };
  assert.doesNotMatch(render("/novels/book/edit", "running", projection), />暂停任务</);
  assert.match(render("/novels/book/edit", "running", { ...projection, dashboardView: { mode: "running" } }), />暂停任务</);
});

test("mobile task links open the named historic record independently of the first page", () => {
  const html = render("/tasks?kind=novel_pipeline&id=past");
  assert.match(html, /第 86 条记录/);
  assert.match(html, /查看全部运行记录/);
  assert.doesNotMatch(html, /章节任务/);
});

test("mobile novel loads lightweight catalog + single chapter on demand, remembers scroll per chapter, saves with baseline, and shows offline status", async () => {
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");

  await build({
    stdin: {
      resolveDir: clientDir,
      loader: "tsx",
      contents: `
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MobileTerminal } from "./src/mobile/terminal";

export async function runInteractiveMobileTest(apiMock: {
  calls: Array<{ kind: string; id?: string; chapterId?: string; payload?: unknown }>;
  chapters: Record<string, { id: string; novelId: string; order: number; title: string; content: string; updatedAt: string }>;
  failNextSave: boolean;
}) {
  (globalThis as Record<string, unknown>).__mobileApiMock = apiMock;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rootEl = document.getElementById("root")!;
  const root = createRoot(rootEl);
  const scrollHistory: number[] = [];
  let currentScrollY = 0;
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => currentScrollY });
  window.scrollTo = (_x: number, y?: number) => {
    currentScrollY = typeof y === "number" ? y : 0;
    scrollHistory.push(currentScrollY);
  };
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  window.requestAnimationFrame = (cb: FrameRequestCallback) => {
    frames.set(++frameId, cb);
    return frameId;
  };
  window.cancelAnimationFrame = (id) => { frames.delete(id); };
  const runFrame = () => {
    for (const [id, cb] of [...frames]) {
      if (frames.delete(id)) cb(0);
    }
  };

  const waitForRender = async (text: string, expectFrame = false) => {
    const deadline = Date.now() + 5000;
    while (!rootEl.textContent?.includes(text) || (expectFrame && !frames.size)) {
      if (Date.now() >= deadline) throw new Error("Mobile render did not settle for " + text);
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 5));
      });
    }
  };

  try {
    await act(async () => {
      root.render(
        <React.StrictMode><QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/novels/long-book/edit"]}>
            <MobileTerminal />
          </MemoryRouter>
        </QueryClientProvider></React.StrictMode>,
      );
    });
    await waitForRender(apiMock.chapters["ch-2"].content, true);
    await waitForRender("正在推进第 3 章");

    runFrame();
    const initialScroll = currentScrollY;
    const initialCalls = apiMock.calls.map((c) => c.kind + (c.chapterId ? ":" + c.chapterId : ""));
    const initialBody = rootEl.textContent ?? "";

    // Scroll down on chapter 2, then flip to previous chapter (chapter 1)
    currentScrollY = 420;
    await act(async () => {
      window.dispatchEvent(new Event("scroll"));
    });
    const prevButton = Array.from(rootEl.querySelectorAll("button")).find((btn) => btn.textContent?.includes("上一章"));
    assertButton(prevButton);
    await act(async () => { prevButton.click(); });
    await waitForRender(apiMock.chapters["ch-1"].content, true);
    const afterPrevText = rootEl.textContent ?? "";
    const savedCh2Scroll = sessionStorage.getItem("ai-novel:mobile-scroll:v1:long-book:ch-2");

    // Return before chapter 1's restoration frame. Its old position must survive.
    const nextButton = Array.from(rootEl.querySelectorAll("button")).find((btn) => btn.textContent?.includes("下一章"));
    assertButton(nextButton);
    await act(async () => { nextButton.click(); });
    await waitForRender(apiMock.chapters["ch-2"].content, true);
    runFrame();
    const restoredCh2Scroll = currentScrollY;
    const savedCh1Scroll = sessionStorage.getItem("ai-novel:mobile-scroll:v1:long-book:ch-1");

    // Edit and save chapter 2: first simulate a save failure (must NOT show 正文已保存)
    const editBtn = Array.from(rootEl.querySelectorAll("button")).find((btn) => btn.textContent?.includes("小改正文"));
    assertButton(editBtn);
    await act(async () => { editBtn.click(); });
    const textarea = rootEl.querySelector("textarea") as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(textarea, "第二章已修改正文。");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    apiMock.failNextSave = true;
    const saveBtnFail = Array.from(rootEl.querySelectorAll("button")).find((btn) => btn.textContent?.includes("保存正文"));
    assertButton(saveBtnFail);
    await act(async () => { saveBtnFail.click(); });
    await waitForRender("保存冲突");
    const textAfterFailedSave = rootEl.textContent ?? "";

    const catalogKey = ["mobileNovelCatalog", "long-book"];
    const editable = client.getQueryData(catalogKey) as any;
    await act(async () => {
      client.setQueryData(catalogKey, { ...editable, data: { ...editable.data, canEditChapters: false } });
    });
    await waitForRender("展开本机未保存的草稿");
    const readOnlyText = rootEl.textContent ?? "";
    await act(async () => { client.setQueryData(catalogKey, editable); });
    await waitForRender("保存正文");

    // Now succeed save
    apiMock.failNextSave = false;
    const saveBtnOk = Array.from(rootEl.querySelectorAll("button")).find((btn) => btn.textContent?.includes("保存正文"));
    assertButton(saveBtnOk);
    await act(async () => { saveBtnOk.click(); });
    await waitForRender("正文已保存");
    const textAfterSuccessSave = rootEl.textContent ?? "";

    // Offline / online notice
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    const textWhileOffline = rootEl.textContent ?? "";
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    const textBackOnline = rootEl.textContent ?? "";

    return {
      initialCalls,
      scrollHistory,
      initialScroll,
      savedCh1Scroll,
      initialBody,
      afterPrevText,
      savedCh2Scroll,
      restoredCh2Scroll,
      readOnlyText,
      textAfterFailedSave,
      textAfterSuccessSave,
      textWhileOffline,
      textBackOnline,
      allCalls: apiMock.calls,
    };
  } finally {
    await act(async () => { root.unmount(); });
    client.clear();
  }
}

function assertButton(button: HTMLButtonElement | undefined): asserts button is HTMLButtonElement {
  if (!button) throw new Error("Expected button not found");
}
`,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    alias: { "@": path.join(clientDir, "src") },
    define: { "import.meta.env": "{}" },
    outfile: interactiveOutput,
    plugins: [
      {
        name: "stub-mobile-apis",
        setup(b) {
          b.onResolve({ filter: /^@\/api\/novel$/ }, () => ({ path: "mobile-novel-api", namespace: "mobile-stub" }));
          b.onLoad({ filter: /^mobile-novel-api$/, namespace: "mobile-stub" }, () => ({
            loader: "ts",
            contents: `
const mock = () => (globalThis as any).__mobileApiMock;
export async function getNovelList() {
  return { success: true, data: { items: [], total: 0, totalPages: 1 } };
}
export async function getNovelDetail(id: string) {
  mock().calls.push({ kind: "getNovelDetail", id });
  throw new Error("MobileNovel must not call full getNovelDetail");
}
export async function getNovelChapterCatalog(id: string) {
  mock().calls.push({ kind: "getNovelChapterCatalog", id });
  const chapters = Object.values(mock().chapters).map((ch: any) => ({
    id: ch.id,
    order: ch.order,
    title: ch.title,
    hasContent: Boolean(ch.content?.trim()),
    updatedAt: ch.updatedAt,
  }));
  return {
    success: true,
    data: {
      id,
      title: "二十章长篇样书",
      canEditChapters: true,
      directorVersion: "v2",
      estimatedChapterCount: 20,
      writtenChapterCount: chapters.filter((c: any) => c.hasContent).length,
      chapters,
    },
  };
}
export async function getNovelChapter(id: string, chapterId: string) {
  mock().calls.push({ kind: "getNovelChapter", id, chapterId });
  // Exercise rendering when the chapter arrives after the initial catalog update.
  await new Promise(resolve => setTimeout(resolve, 45));
  return { success: true, data: { ...mock().chapters[chapterId] } };
}
export async function updateNovelChapter(id: string, chapterId: string, payload: any) {
  mock().calls.push({ kind: "updateNovelChapter", id, chapterId, payload });
  if (mock().failNextSave) {
    throw new Error("保存冲突，请重试");
  }
  const updated = {
    ...mock().chapters[chapterId],
    content: payload.content,
    updatedAt: "2026-12-20T05:00:00.000Z",
  };
  mock().chapters[chapterId] = updated;
  return { success: true, data: updated };
}
`,
          }));
          b.onResolve({ filter: /^@\/api\/directorNext$/ }, () => ({ path: "mobile-director-api", namespace: "mobile-stub" }));
          b.onLoad({ filter: /^mobile-director-api$/, namespace: "mobile-stub" }, () => ({
            loader: "ts",
            contents: `
export function createDirectorCommandKey() { return "cmd-key"; }
export async function submitDirectorCommand() { return { success: true, data: {} }; }
export async function getDirectorSummary(novelId: string) {
  (globalThis as any).__mobileApiMock.calls.push({ kind: "getDirectorSummary", id: novelId });
  return {
    success: true,
    data: {
      novelId,
      runId: "run-1",
      mode: "running",
      headline: "正在推进第 3 章",
      detail: "独立轮询任务进度",
      progress: { done: 2, total: 5 },
      chapterProgress: { done: 2, total: 20 },
      availableActions: [],
      sourceTrace: { controlVersion: 1 },
    },
  };
}
`,
          }));
        },
      },
    ],
  });

  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  Object.defineProperty(dom.window.navigator, "language", { configurable: true, value: "zh-CN" });
  Object.defineProperty(dom.window.navigator, "languages", { configurable: true, value: ["zh-CN"] });
  Object.defineProperty(dom.window.navigator, "onLine", { configurable: true, value: true });
  const restore = [];
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLFormElement", "HTMLInputElement", "HTMLSelectElement", "HTMLButtonElement", "HTMLTextAreaElement", "Element", "Node", "Event", "MouseEvent", "KeyboardEvent", "getComputedStyle", "localStorage", "sessionStorage"]) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => (descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]));
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  const actDesc = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  restore.push(() => (actDesc ? Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", actDesc) : delete globalThis.IS_REACT_ACT_ENVIRONMENT));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const apiMock = {
    calls: [],
    failNextSave: false,
    chapters: {
      "ch-1": { id: "ch-1", novelId: "long-book", order: 1, title: "第一章", content: "第一章正文内容。", updatedAt: "2026-12-20T01:00:00.000Z" },
      "ch-2": { id: "ch-2", novelId: "long-book", order: 2, title: "第二章", content: "第二章原始正文。", updatedAt: "2026-12-20T02:00:00.000Z" },
      "ch-3": { id: "ch-3", novelId: "long-book", order: 3, title: "第三章", content: "", updatedAt: "2026-12-20T03:00:00.000Z" },
    },
  };

  try {
    const { runInteractiveMobileTest } = await import(pathToFileURL(interactiveOutput).href);
    sessionStorage.setItem("ai-novel:mobile-scroll:v1:long-book:ch-1", "180");
    sessionStorage.setItem("ai-novel:mobile-scroll:v1:long-book:ch-2", "235");
    const result = await runInteractiveMobileTest(apiMock);
    assert.equal(result.initialScroll, 235);
    assert.equal(result.savedCh1Scroll, "180");

    // First open fetches ONLY catalog + latest written chapter (ch-2) + independent task summary, NEVER full getNovelDetail or ch-1/ch-3
    assert.equal(result.initialCalls.includes("getNovelDetail"), false);
    assert.equal(result.initialCalls.includes("getNovelChapterCatalog"), true);
    assert.equal(result.initialCalls.includes("getNovelChapter:ch-2"), true);
    assert.equal(result.initialCalls.includes("getNovelChapter:ch-1"), false);
    assert.equal(result.initialCalls.includes("getNovelChapter:ch-3"), false);
    assert.equal(result.initialCalls.includes("getDirectorSummary"), true);
    assert.match(result.initialBody, /第二章原始正文/);
    assert.match(result.initialBody, /正在推进第 3 章/);

    // Previous chapter loads ch-1 on demand and saves ch-2 scroll position
    assert.match(result.afterPrevText, /第一章正文内容/);
    assert.equal(result.savedCh2Scroll, "420");
    // Returning to ch-2 restores saved scroll position 420
    assert.equal(result.restoredCh2Scroll, 420);
    assert.deepEqual(result.scrollHistory, [235, 420]);

    // Failed save shows error and NEVER claims 正文已保存
    assert.match(result.textAfterFailedSave, /保存冲突/);
    assert.doesNotMatch(result.textAfterFailedSave, /正文已保存/);

    assert.match(result.readOnlyText, /第二章已修改正文/);
    assert.doesNotMatch(result.readOnlyText, /小改正文|保存正文|本书任务/);

    // Successful save passes optimistic baseline and displays 正文已保存 without ever loading ch-3
    const saveCall = result.allCalls.filter((c) => c.kind === "updateNovelChapter").at(-1);
    assert.equal(saveCall.payload.expectedUpdatedAt, "2026-12-20T02:00:00.000Z");
    assert.equal(saveCall.payload.expectedContent, "第二章原始正文。");
    assert.match(result.textAfterSuccessSave, /正文已保存/);
    assert.match(result.textAfterSuccessSave, /第二章已修改正文/);
    assert.equal(result.allCalls.some((c) => c.chapterId === "ch-3"), false);
    assert.equal(result.allCalls.some((c) => c.kind === "getNovelDetail"), false);

    // Offline banner toggles cleanly
    assert.match(result.textWhileOffline, /当前设备处于离线状态/);
    assert.doesNotMatch(result.textBackOnline, /当前设备处于离线状态/);
  } finally {
    for (const reset of restore.reverse()) reset();
    dom.window.close();
  }
});
