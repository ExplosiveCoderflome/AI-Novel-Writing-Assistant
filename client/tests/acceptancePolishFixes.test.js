import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("KnowledgeLibraryOverview and KnowledgeDocumentsTab clarify direct-read availability vs vector indexing", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(
    t,
    "http://localhost/",
    [
      "export { default as KnowledgeLibraryOverview } from './pages/knowledge/components/KnowledgeLibraryOverview';",
      "export { default as KnowledgeDocumentsTab } from './pages/knowledge/components/KnowledgeDocumentsTab';",
      "export { setLocale } from './i18n';",
    ],
    { visual: true },
  );
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");

  await components.setLocale("zh-CN");
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  try {
    let openedSettings = 0;
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(
            MemoryRouter,
            null,
            createElement(components.KnowledgeLibraryOverview, {
              activeJobCount: 0,
              enabledCount: 1,
              failedIndexDocumentCount: 0,
              failedJobCount: 0,
              hasFilters: false,
              isError: false,
              isLoading: false,
              searchableDocumentCount: 0,
              visibleDocumentCount: 1,
              onClearFilters: () => {},
              onOpenDocuments: () => {},
              onOpenOps: () => {},
              onOpenSettings: () => { openedSettings += 1; },
              onRetry: () => {},
              onUpload: () => {},
            }),
            createElement(components.KnowledgeDocumentsTab, {
              uploadTitle: "",
              onUploadTitleChange: () => {},
              uploadDialogOpen: false,
              onUploadDialogOpenChange: () => {},
              uploadBusy: false,
              onUploadFile: async () => {},
              keyword: "",
              onKeywordChange: () => {},
              status: "",
              onStatusChange: () => {},
              hasFilters: false,
              onClearFilters: () => {},
              isLoading: false,
              errorMessage: "",
              onRetry: () => {},
              documents: [{
                id: "doc-1",
                title: "参考书稿",
                fileName: "ref.txt",
                kind: "user_upload",
                status: "enabled",
                activeVersionId: "v1",
                activeVersionNumber: 1,
                versionCount: 1,
                bookAnalysisCount: 0,
                latestIndexStatus: "idle",
                latestIndexError: null,
                updatedAt: new Date().toISOString(),
              }],
              latestKnowledgeDocumentJobs: new Map(),
              onSelectDocument: () => {},
              onUpdateStatus: () => {},
              onReindexDocument: () => {},
              onOpenRecallTest: () => {},
              onCreateBookAnalysis: () => {},
              creatingBookAnalysisDocId: null,
              reindexingDocId: null,
            }),
          ),
        ),
      );
    });

    const body = document.body.textContent ?? "";
    assert.ok(body.includes("向量已索引"), "searchable counter label must clarify vector indexing");
    assert.ok(body.includes("资料已启用，可直接用于拆书与对比学习"), "enabled unindexed docs must show direct-read info guidance");
    assert.equal(body.includes("列表中还没有已启用且完成索引的资料"), false, "warning banner must not mislead when enabled docs exist");
    assert.ok(body.includes("空闲"), "ragIdle badge text must remain preserved");
    assert.ok(body.includes("原文已就绪，可直接用于拆书与对比学习"), "document card must explain direct-read readiness");

    const configBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("配置语义检索"));
    assert.ok(configBtn, "info guidance must offer quick link to retrieval settings");
    await act(async () => { configBtn.click(); });
    assert.equal(openedSettings, 1);
  } finally {
    await act(async () => root.unmount());
    qc.clear();
  }
});

test("BookLearningSection renders chapter count in reference source options and clarifies direct read", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(
    t,
    "http://localhost/",
    [
      "export { BookLearningSection } from './pages/directorNext/workspace/studio/BookLearningSection';",
      "export { apiClient } from './api/client';",
      "export { setLocale } from './i18n';",
    ],
    { visual: true },
  );
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

  await components.setLocale("zh-CN");
  const origAdapter = components.apiClient.defaults.adapter;
  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.includes("/learning/sources")) {
      return ok([{
        sourceType: "knowledge_document",
        sourceRefId: "doc-3ch",
        title: "三章参考稿",
        chapterCount: 3,
        subtitle: "知识库已启用参考文档 · 已识别 3 章（原文直读）",
      }]);
    }
    return ok([]);
  };

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  try {
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(components.BookLearningSection, { novelId: "n1", maxReadableChapterOrder: 3 }),
        ),
      );
    });
    for (let i = 0; i < 4; i += 1) {
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    }

    const body = document.body.textContent ?? "";
    assert.ok(body.includes("无需先建立向量索引"));
    const trigger = document.querySelector('[role="combobox"]');
    assert.ok(trigger);
    await act(async () => {
      trigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    for (let i = 0; i < 2; i += 1) {
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    }
    const option = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.trim() === "三章参考稿（3 章）");
    assert.ok(option);
    assert.equal(option.textContent?.trim(), "三章参考稿（3 章）");
  } finally {
    components.apiClient.defaults.adapter = origAdapter;
    await act(async () => root.unmount());
    qc.clear();
  }
});

test("DirectorStart respects initialDriver=auto and updates when remounted with a different driver", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(
    t,
    "http://localhost/",
    [
      "export { default as DirectorStart } from './components/directorNext/DirectorStart';",
      "export { apiClient } from './api/client';",
      "export { useLLMStore } from './store/llmStore';",
      "export { setLocale } from './i18n';",
    ],
    { visual: true },
  );
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");

  await components.setLocale("zh-CN");
  components.useLLMStore.setState({ provider: "openai", model: "gpt-test", temperature: 0.4 });
  const origAdapter = components.apiClient.defaults.adapter;
  components.apiClient.defaults.adapter = async (config) => ({
    config,
    status: 200,
    statusText: "OK",
    headers: {},
    data: { success: true, data: config.url === "/settings/auto-director/chapter-budget" ? { tokenLimit: 30000 } : [] },
  });

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  try {
    const renderWithDriver = (driver) => act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement(
            QueryClientProvider,
            { client: qc },
            createElement(components.DirectorStart, {
              key: "run-1:" + driver,
              novelId: "n1",
              estimatedChapterCount: 30,
              nextChapter: 1,
              initialStory: "测试故事",
              suggestedRange: { from: 1, to: 3 },
              initialDriver: driver,
            }),
          ),
        ),
      );
    });

    const getAssistedCheckbox = () => {
      const label = [...document.querySelectorAll("label")].find((l) => l.textContent?.includes("按阶段确认结果"));
      assert.ok(label, "assisted mode checkbox label must render");
      return label.querySelector('input[type="checkbox"]');
    };

    await renderWithDriver("auto");
    assert.equal(getAssistedCheckbox().checked, false, "initialDriver=auto must leave confirm-per-stage unchecked");

    await renderWithDriver("assisted");
    assert.equal(getAssistedCheckbox().checked, true, "remounting with initialDriver=assisted must check confirm-per-stage");
  } finally {
    components.apiClient.defaults.adapter = origAdapter;
    await act(async () => root.unmount());
    qc.clear();
  }
});

test("DirectorRunHistoryPage, presentApiError, and localizeStreamFrame localize restart pause without exposing server_restarted", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(
    t,
    "http://localhost/",
    [
      "export { default as DirectorRunHistoryPage } from './pages/directorNext/DirectorRunHistoryPage';",
      "export { apiClient } from './api/client';",
      "export { setLocale, presentApiError, localizeStreamFrame } from './i18n';",
    ],
    { visual: true },
  );
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");

  const uiMessage = { key: "serviceErrors:directorRunPausedAfterServerRestart" };
  const fallbackZh = "服务重启前该创作仍在运行或排队，为避免重启或迁移数据库后在后台静默消耗模型额度，系统已自动暂停。核对当前进度后点击“从保存进度继续”即可接着推进。";

  await components.setLocale("zh-CN");
  const apiZh = components.presentApiError(409, { error: fallbackZh, uiMessage });
  assert.match(apiZh.title, /服务重启/);
  assert.doesNotMatch(apiZh.title, /server_restarted/);
  const streamZh = components.localizeStreamFrame({ type: "error", error: fallbackZh, uiMessage });
  assert.match(streamZh.error, /服务重启/);
  assert.doesNotMatch(streamZh.error, /server_restarted/);

  await components.setLocale("en");
  const apiEn = components.presentApiError(409, { error: fallbackZh, uiMessage });
  assert.match(apiEn.title, /server restarted/i);
  assert.doesNotMatch(apiEn.title, /server_restarted/);
  assert.doesNotMatch(apiEn.title, /\p{Script=Han}/u);
  const streamEn = components.localizeStreamFrame({ type: "error", error: fallbackZh, uiMessage });
  assert.match(streamEn.error, /server restarted/i);
  assert.doesNotMatch(streamEn.error, /server_restarted/);
  assert.doesNotMatch(streamEn.error, /\p{Script=Han}/u);

  const origAdapter = components.apiClient.defaults.adapter;
  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.includes("/director-next/records")) {
      return ok([{
        runId: "run-restart-1",
        novelId: "novel-1",
        mode: "paused",
        statusLabel: "暂停中",
        headline: "创作结果需要检查",
        detail: fallbackZh,
        detailUiMessage: uiMessage,
        progressLabel: "创作进度暂时无法读取",
        sourceRoute: "/lab/director/novel-1",
        directorRoute: "/lab/director/novel-1",
      }]);
    }
    return ok([]);
  };

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  try {
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement(QueryClientProvider, { client: qc }, createElement(components.DirectorRunHistoryPage)),
        ),
      );
    });
    for (let i = 0; i < 4; i += 1) {
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    }
    const bodyEn = document.body.textContent ?? "";
    assert.match(bodyEn, /server restarted/i);
    assert.doesNotMatch(bodyEn, /server_restarted/);

    await act(async () => { await components.setLocale("zh-CN"); });
    const bodyZh = document.body.textContent ?? "";
    assert.match(bodyZh, /服务重启前该创作仍在运行或排队/);
    assert.doesNotMatch(bodyZh, /server_restarted/);
  } finally {
    components.apiClient.defaults.adapter = origAdapter;
    await act(async () => root.unmount());
    qc.clear();
  }
});
