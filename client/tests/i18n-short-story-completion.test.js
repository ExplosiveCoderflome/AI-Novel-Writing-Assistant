import test from "node:test";
import assert from "node:assert/strict";
import { unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const clientRoot = fileURLToPath(new URL("../", import.meta.url));
const queryKey = ["short-story", "story-id"];
const sourceIssue = {
  code: "model-code", category: "style_expression", description: "模型建议 <原文> {{description}}",
  repairInstruction: "保留模型措辞 $t(common:save)", affectedSegmentOrders: [1000],
};

function completedStory() {
  return {
    novel: { id: "story-id", title: "用户原作" },
    continuousContent: "保存的中文正文",
    intent: { understanding: "用户选定的方向", direction: { premise: "原始故事前提" } },
    segments: [{ id: "segment-id", version: 7, order: 1000, status: "completed", content: "保存的中文正文" }],
    plan: {
      status: "completed", qualityDebt: [],
      auditResult: { expressionReviewCompleted: true, issues: Array(7).fill(sourceIssue) },
    },
    production: { status: "succeeded", progress: 1, recoveryAction: null },
    reference: {
      analysisId: "analysis-id", documentVersionNumber: 1000, sourceState: "available",
      sourceTitle: "中文参考书", goal: "保留参考目标", endingEvidence: "available",
      structureLessons: ["参考结构原文"], pacingLessons: ["参考节奏原文"],
      styleLessons: [], endingLessons: [], originalityConstraints: ["原创限制原文"],
    },
  };
}

test("short story review, editor and revision actions retain manuscript and proposal context", async (t) => {
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/", pretendToBeVisual: true });
  const { document, Event, HTMLTextAreaElement } = dom.window;
  const restore = [];
  let unmount;
  t.after(async () => {
    try {
      await unmount?.();
    } finally {
      restore.reverse().forEach((reset) => reset());
      dom.window.close();
    }
  });
  const dialogGlobals = Object.fromEntries([
    "CustomEvent", "HTMLElement", "HTMLInputElement", "MutationObserver", "Node", "NodeFilter", "getComputedStyle",
  ].map((name) => [name, dom.window[name]]));
  for (const [name, value] of Object.entries({ window: dom.window, document, IS_REACT_ACT_ENVIRONMENT: true, ...dialogGlobals })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }

  const output = path.join(clientRoot, "tests", ".short-story-completion-" + process.pid + ".mjs");
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: {
      resolveDir: clientRoot, loader: "tsx",
      contents: [
        "import { QueryClientProvider } from '@tanstack/react-query';",
        "import { MemoryRouter, Route, Routes } from 'react-router-dom';",
        "import Story from './src/pages/shortStory/ShortStoryStudioPage';",
        "export { apiClient } from './src/api/client';",
        "export { setLocale } from './src/i18n';",
        "export function renderPage(client) { return <QueryClientProvider client={client}>",
        "<MemoryRouter initialEntries={['/novels/story-id/story']}><Routes>",
        "<Route path='/novels/:id/story' element={<Story />} />",
        "</Routes></MemoryRouter></QueryClientProvider>; }",
      ].join("\n"),
    },
    bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
    alias: { "@": path.join(clientRoot, "src") }, define: { "import.meta.env": "{}" },
    loader: { ".webp": "dataurl" }, outfile: output, logLevel: "silent",
  });
  t.after(() => unlink(output));
  const { QueryClient } = await import("@tanstack/react-query");
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { renderPage, apiClient, setLocale } = await import(pathToFileURL(output).href);
  const story = completedStory();
  let currentProjection = story;
  let projectionUnavailable = false;
  const preview = (intentVersionId, mode, understoodGoal) => ({
    intentVersionId, mode, understoodGoal, affectedSegmentIds: ["segment-id"],
    recommendedStrategy: "local_patch", summary: "提案摘要",
  });
  const requests = [];
  apiClient.defaults.adapter = async (config) => {
    requests.push([config.method, config.url, config.data && JSON.parse(config.data)]);
    if (config.method === "get" && projectionUnavailable) throw new Error("作品读取失败");
    if (config.method === "delete") {
      currentProjection = { ...currentProjection, pendingRevision: null };
    }
    if (config.method === "post" && config.url.endsWith("/applied-revision/undo")) {
      currentProjection = { ...story, continuousContent: "修订前正文" };
    }
    let data = config.method === "get" ? currentProjection : {};
    if (config.method === "post" && config.url.endsWith("/revision-preview")) {
      projectionUnavailable = true;
      data = preview("just-created-revision", "revision", "刚生成的修订方案");
    }
    if (config.method === "post" && config.url.endsWith("/replan-preview")) {
      projectionUnavailable = true;
      data = preview("just-created-replan", "replan", "刚生成的重规划方案");
    }
    return { data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config };
  };
  const queryClient = new QueryClient({ defaultOptions: {
    queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    mutations: { retry: false, gcTime: Infinity },
  } });
  const root = createRoot(document.getElementById("root"));
  unmount = async () => {
    await act(() => root.unmount());
    queryClient.clear();
  };
  const flush = (callback) => act(async () => {
    await callback();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  const button = (label) => {
    const result = [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === label);
    assert.ok(result, label);
    return result;
  };
  const input = (node, value) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const review = () => document.querySelector('[aria-live="polite"]').textContent;
  const showStory = (data) => flush(() => queryClient.setQueryData(queryKey, { data }));

  queryClient.setQueryData(queryKey, { data: story });
  await setLocale("zh-CN");
  await flush(() => root.render(renderPage(queryClient)));
  const reference = document.querySelector("details");
  reference.open = true;
  const referenceRow = reference.querySelector("div");
  assert.ok(review().includes("表达检查"));
  assert.ok(review().includes("7 条提醒"));
  assert.ok(review().includes("还有 1 条提醒"));
  assert.equal(referenceRow.firstElementChild.textContent, "结构");
  await flush(() => button("直接编辑").click());
  const [manuscript, revision] = document.querySelectorAll("textarea");
  await flush(() => {
    input(manuscript, "未保存正文 <原文>");
    input(revision, "只调整对话，保留结尾");
  });
  await flush(() => setLocale("en"));

  assert.equal(document.querySelector("textarea"), manuscript);
  assert.equal(manuscript.getAttribute("aria-label"), "Story manuscript, section 1,000");
  assert.equal(manuscript.value, "未保存正文 <原文>");
  assert.equal(revision.labels[0].textContent, "Revise the story in one sentence");
  assert.equal(revision.value, "只调整对话，保留结尾");
  assert.equal(button("Preview revision scope").disabled, true);
  assert.deepEqual(requests, []);
  assert.equal(reference.open, true);
  assert.equal(reference.querySelector("div"), referenceRow);
  assert.equal(reference.querySelector("li").textContent, "参考结构原文");
  assert.equal(reference.closest("section").querySelector("a").getAttribute("href"), "/book-analysis/analysis-id");
  for (const text of ["Structure", "Pacing", "Writing style", "Ending payoff", "Originality guidelines", "原创限制原文"]) {
    assert.ok(reference.textContent.includes(text), text);
  }
  for (const text of ["Style review", "7 notes", "There is 1 more note.", "Section 1,000 · " + sourceIssue.description, "Suggestion: " + sourceIssue.repairInstruction]) {
    assert.ok(review().includes(text), text);
  }
  await flush(() => setLocale("zh-CN"));
  assert.equal(document.querySelector("textarea"), manuscript);
  assert.equal(revision.value, "只调整对话，保留结尾");
  await showStory({ ...story, segments: [{ ...story.segments[0], version: 8, content: "另一处保存的内容" }] });
  assert.equal(manuscript.value, "未保存正文 <原文>");
  await flush(() => button("保存修改").click());
  assert.deepEqual(requests.filter(([method]) => method !== "get"), [
    ["put", "/novels/story-id/short-story/segments/segment-id", { content: "未保存正文 <原文>", expectedVersion: 7 }],
  ]);
  assert.equal(story.segments[0].content, "保存的中文正文");
  await flush(() => setLocale("en"));

  const withAudit = (issues) => ({ ...story, plan: { ...story.plan, auditResult: { expressionReviewCompleted: true, issues } } });
  await showStory(withAudit([{ ...sourceIssue, affectedSegmentOrders: [] }]));
  assert.ok(review().includes("1 note"));
  assert.ok(review().includes(sourceIssue.description));
  assert.ok(!review().includes("Section "));
  await showStory(withAudit([]));
  assert.ok(review().includes("The review found no style issues."));
  await showStory({ ...story, plan: null });
  assert.ok(review().includes("No review yet"));
  await showStory({ ...story, plan: null, segments: [] });
  assert.ok(review().includes("Waiting for a draft"));
  await showStory({ ...story, production: { status: "running", progress: 0.555, currentAction: "原始进度说明" } });
  assert.ok(review().includes("Review after drafting"));
  assert.ok(document.body.textContent.includes("原始进度说明"));
  assert.ok(document.body.textContent.includes("56%"));
  const diagnostic = {
    id: "diagnostic-id", message: "上游保留的诊断文字", attempts: 1234, retryAt: "invalid-date",
    provider: "original-provider", model: "original-model", response: { finishReason: "length", httpStatus: 429 },
  };
  await showStory({ ...story, production: { status: "failed", recoveryAction: "retry_generation", diagnostic } });
  for (const text of ["上游保留的诊断文字", "Attempts: 1,234", "Unknown time", "original-provider", "length", "429"]) {
    assert.ok(document.body.textContent.includes(text), text);
  }
  await flush(() => setLocale("zh-CN"));
  assert.ok(document.body.textContent.includes("上游保留的诊断文字"));
  assert.ok(document.body.textContent.includes("可重试时间"));
  assert.equal(requests.filter(([method]) => method !== "get").length, 1);

  currentProjection = {
    ...story,
    pendingRevision: preview("restored-proposal", "revision", "刷新后可见的待确认方案"),
    undoableRevision: { intentVersionId: "applied-revision" },
  };
  await flush(() => queryClient.invalidateQueries({ queryKey }));
  assert.ok(document.body.textContent.includes("刷新后可见的待确认方案"));
  await flush(() => button("直接编辑").click());
  await flush(() => input(document.querySelector("article textarea"), "还没保存的正文"));
  assert.equal(button("撤回最近一次修订").disabled, true);
  assert.equal(button("先不修改").disabled, true);
  assert.equal(document.querySelector("article textarea").value, "还没保存的正文");
  await flush(() => button("取消").click());
  await flush(() => button("先不修改").click());
  assert.equal(document.body.textContent.includes("刷新后可见的待确认方案"), false);
  assert.deepEqual(requests.filter(([method]) => method === "delete"), [
    ["delete", "/novels/story-id/short-story/revisions/restored-proposal", undefined],
  ]);
  await flush(() => button("撤回最近一次修订").click());
  assert.ok(document.querySelector('[role="dialog"]'));
  assert.equal(requests.some(([method]) => method === "post"), false);
  await flush(() => button("确认撤回").click());
  assert.deepEqual(requests.filter(([method]) => method === "post"), [
    ["post", "/novels/story-id/short-story/revisions/applied-revision/undo", { confirmed: true }],
  ]);
  assert.ok(document.body.textContent.includes("修订前正文"));

  await flush(() => input(document.getElementById("short-story-revision-instruction"), "改对话"));
  await flush(() => button("预览修改范围").click());
  assert.ok(document.body.textContent.includes("刚生成的修订方案"));
  await flush(() => button("先不修改").click());
  assert.ok(requests.some(([method, url]) => method === "delete" && url.endsWith("/just-created-revision")));
  await flush(() => root.render(null));
  await flush(() => root.render(renderPage(queryClient)));
  assert.equal(document.body.textContent.includes("刚生成的修订方案"), false);

  currentProjection = { ...story, production: { status: "waiting_approval", recoveryAction: "preview_replan" } };
  await showStory(currentProjection);
  await flush(() => button("查看调整方案").click());
  assert.ok(document.body.textContent.includes("刚生成的重规划方案"));
  projectionUnavailable = false;
  await flush(() => queryClient.invalidateQueries({ queryKey }));
  assert.equal(document.body.textContent.includes("刚生成的重规划方案"), false);
});
