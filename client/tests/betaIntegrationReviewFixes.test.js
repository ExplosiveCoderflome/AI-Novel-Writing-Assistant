import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("NovelWorkspace blocks chapter jump when inline draft cannot be saved to localStorage (#507 P1)", async (t) => {
  const { require, document, components, dom } = await mountEnvironment(t, "http://localhost/", [
    "export { NovelWorkspace } from './pages/directorNext/workspace/NovelWorkspace';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement, useState } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const book = {
    novel: { id: "novel-guard", title: "测试书", estimatedChapterCount: 2, writingLanguage: "zh-CN" },
    chapters: [
      { id: "ch-1", order: 1, title: "第一章", content: "第一章原始正文", wordCount: 7, status: "completed", updatedAt: "2026-12-22T00:00:00Z", contentVersion: "v1", qualityDebt: null },
      { id: "ch-2", order: 2, title: "第二章", content: "第二章原始正文", wordCount: 7, status: "completed", updatedAt: "2026-12-22T00:00:00Z", contentVersion: "v1", qualityDebt: null },
    ],
    materials: {
      description: "",
      characterCount: 0,
      volumeCount: 0,
      openQualityDebtCount: 0,
      story: {},
      world: null,
      characters: [],
      volumes: [],
    },
    planning: { volumes: [], beatSheets: [] },
    reviewContexts: {},
  };

  const leaveGuardRef = { current: null };
  let triggerOpenChapter;
  let triggerReplanTarget;
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const root = createRoot(document.getElementById("root"));

  function Host() {
    const [openChapterRequest, setOpenChapterRequest] = useState(null);
    const [replanTarget, setReplanTarget] = useState(undefined);
    triggerOpenChapter = (chapterId) => setOpenChapterRequest({ chapterId, nonce: Date.now() });
    triggerReplanTarget = (target) => setReplanTarget(target);
    return createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(components.NovelWorkspace, {
        book,
        initialChapterId: "ch-1",
        leaveGuardRef,
        openChapterRequest,
        replanTarget,
      }),
    );
  }

  const originalStorageDesc = Object.getOwnPropertyDescriptor(dom.window, "localStorage");
  const backingStore = new Map();
  let failStorageWrites = false;
  const mockStorage = {
    getItem: (key) => (backingStore.has(key) ? backingStore.get(key) : null),
    setItem: (key, value) => {
      if (failStorageWrites) {
        throw new Error("QuotaExceededError: storage full");
      }
      backingStore.set(key, String(value));
    },
    removeItem: (key) => { backingStore.delete(key); },
    clear: () => { backingStore.clear(); },
    key: (index) => Array.from(backingStore.keys())[index] ?? null,
    get length() { return backingStore.size; },
  };
  Object.defineProperty(dom.window, "localStorage", { configurable: true, value: mockStorage });
  try {
    await act(async () => root.render(createElement(Host)));

    // Enter inline editing on chapter 1
    const editBtn = [...document.querySelectorAll("button")].find((el) => el.textContent?.includes("直接编辑"));
    assert.ok(editBtn, "direct edit button should render");
    await act(async () => { editBtn.click(); });

    // Simulate localStorage full before editing
    failStorageWrites = true;

    const textarea = document.querySelector("#inline-chapter-body");
    assert.ok(textarea, "inline chapter textarea should be visible");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(textarea, "第一章未保存的重要新正文");
      textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });

    // Attempt to jump to chapter 2 via quality debt openChapterRequest
    let allowLeave = true;
    await act(async () => {
      allowLeave = leaveGuardRef.current?.() ?? true;
    });
    assert.equal(allowLeave, false, "leaveGuardRef must reject leaving when localStorage save fails");
    await act(async () => { triggerOpenChapter("ch-2"); });
    await act(async () => { triggerReplanTarget({ chapterId: "ch-2", planId: null }); });

    // Chapter 1 editor and unsaved prose must remain intact (not destroyed!)
    const remainingTextarea = document.querySelector("#inline-chapter-body");
    assert.ok(remainingTextarea, "chapter 1 inline editor must stay mounted when draft save fails");
    assert.equal(remainingTextarea.value, "第一章未保存的重要新正文");
    assert.match(document.body.textContent ?? "", /QuotaExceededError/);
  } finally {
    if (originalStorageDesc) {
      Object.defineProperty(dom.window, "localStorage", originalStorageDesc);
    }
    await act(async () => root.unmount());
    queryClient.clear();
  }
});

test("DirectorStart disables launch submission while world template import is pending (#507 P2)", async (t) => {
  const { require, document, components, dom } = await mountEnvironment(t, "http://localhost/", [
    "export { default as DirectorStart } from './components/directorNext/DirectorStart';",
    "export { apiClient } from './api/client';",
    "export { useLLMStore } from './store/llmStore';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");
  await components.setLocale("zh-CN");
  components.useLLMStore.setState({ provider: "openai", model: "gpt-test", temperature: 0.4 });

  let resolveImport;
  let markImportStarted;
  const importStarted = new Promise((resolve) => { markImportStarted = resolve; });
  let capturedCommandPayload = null;
  const originalAdapter = components.apiClient.defaults.adapter;
  components.apiClient.defaults.adapter = async (config) => {
    if (config.url === "/worlds") {
      return {
        config,
        status: 200,
        statusText: "OK",
        headers: {},
        data: { success: true, data: [{ id: "world-tpl-1", name: "测试世界样本" }] },
      };
    }
    if (config.url?.includes("/novel-world/import")) {
      await new Promise((resolve) => {
        resolveImport = resolve;
        markImportStarted?.();
      });
      return {
        config,
        status: 200,
        statusText: "OK",
        headers: {},
        data: { success: true, data: { id: "nw-1", worldId: "world-tpl-1" } },
      };
    }
    if (config.url?.includes("/director-next/commands")) {
      capturedCommandPayload = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      return {
        config,
        status: 200,
        statusText: "OK",
        headers: {},
        data: { success: true, data: { runId: "run-1" } },
      };
    }
    if (config.url === "/settings/auto-director/chapter-budget") {
      return {
        config,
        status: 200,
        statusText: "OK",
        headers: {},
        data: { success: true, data: { tokenLimit: 30000 } },
      };
    }
    return {
      config,
      status: 200,
      statusText: "OK",
      headers: {},
      data: { success: true, data: [] },
    };
  };

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const root = createRoot(document.getElementById("root"));
  try {
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement(
            QueryClientProvider,
            { client: queryClient },
            createElement(components.DirectorStart, {
              novelId: "novel-race",
              estimatedChapterCount: 20,
              nextChapter: 1,
              initialStory: "一段故事方向",
              worldId: null,
            }),
          ),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    // Open the advanced disclosure section so world template controls render
    const disclosureBtn = [...document.querySelectorAll("button")].find((el) => el.getAttribute("aria-expanded") === "false");
    if (disclosureBtn) {
      await act(async () => { disclosureBtn.click(); });
    }

    // Select world template
    const worldTrigger = document.querySelector('[aria-label="或从世界样本库直接导入"]');
    assert.ok(worldTrigger, "world template selector should render");
    await act(async () => {
      worldTrigger.focus();
      worldTrigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const option = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.trim() === "测试世界样本");
    assert.ok(option, "world template option should render");
    await act(async () => { option.click(); });

    // Click import (stays pending until resolveImport is called)
    const importBtn = [...document.querySelectorAll("button")].find((el) => el.textContent?.trim() === "导入为本书世界");
    assert.ok(importBtn);
    await act(async () => {
      importBtn.click();
      await Promise.race([
        importStarted,
        new Promise((resolve) => setTimeout(resolve, 200)),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    const submitBtn = document.querySelector("#director-start > button");
    assert.ok(submitBtn, "director start submit button should render");
    assert.equal(submitBtn.disabled, true, "submit button must be disabled while world import is in flight");

    // Finish import and confirm submit re-enables and launches with worldMode="reuse"
    await act(async () => {
      resolveImport?.();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.equal(submitBtn.disabled, false, "submit button should re-enable after world import completes");
    await act(async () => {
      submitBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.equal(capturedCommandPayload?.launchInput?.worldMode, "reuse");
  } finally {
    resolveImport?.();
    components.apiClient.defaults.adapter = originalAdapter;
    await act(async () => root.unmount());
    queryClient.clear();
  }
});
