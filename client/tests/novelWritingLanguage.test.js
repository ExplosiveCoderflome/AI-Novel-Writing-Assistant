import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("workspace rail translates step names and idle state while preserving project identity and navigation", async t => {
  const h = await setup(t, "/novels/rail-book/edit", [
    "export { default as Rail } from './components/layout/NovelWorkspaceRail';",
  ], req => {
    if (req.path === "/novels/rail-book") return { id: "rail-book", title: "保留作品名 Ω", chapters: [], characters: [], plotBeats: [] };
    if (req.path.includes("volume-workspace")) return { volumes: [], beatSheets: [] };
    if (req.path.includes("quality")) return { summary: null };
    if (req.path.includes("book-automation")) return { projection: null };
    return null;
  });
  try {
    await h.render(h.React.createElement(h.components.Rail, { novelId: "rail-book", collapsed: false, onToggle() {} }));
    await h.flush();
    assert.ok(h.document.body.textContent.includes("Project setup"));
    assert.ok(h.document.body.textContent.includes("Viewing"));
    assert.ok(h.document.body.textContent.includes("Idle"));
    assert.ok(h.document.body.textContent.includes("No director task is running."));
    assert.ok(h.document.body.textContent.includes("保留作品名 Ω"));
    const requests = h.calls.length;
    await h.flush(() => h.components.setLocale("zh-CN"));
    assert.ok(h.document.body.textContent.includes("项目设定"));
    assert.ok(h.document.body.textContent.includes("空闲"));
    await h.flush(() => h.components.setLocale("en"));
    assert.equal(h.calls.length, requests);
    assert.ok(!h.document.body.textContent.includes("待推进"));
    assert.equal(h.dom.window.location.pathname, "/novels/rail-book/edit");
  } finally { await h.close(); }
});

// The only server data in these interaction tests are synthetic fixtures.
async function setup(t, route, entries, respond, options) {
  const env = await mountEnvironment(t, "http://localhost" + route, [
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
    ...entries,
  ], options);
  const { components, document, dom, require } = env;
  const React = require("react");
  const { BrowserRouter } = require("react-router-dom");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const queries = new QueryClient({ defaultOptions: {
    queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    mutations: { retry: false, gcTime: Infinity },
  } });
  const calls = [];
  components.apiClient.defaults.adapter = async config => {
    const request = { path: config.url, method: config.method, body: config.data && JSON.parse(config.data) };
    calls.push(request);
    const data = respond(request);
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } };
  };
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const flush = fn => React.act(async () => {
    await fn?.();
    await new Promise(resolve => setTimeout(resolve, 8));
  });
  const render = element => flush(() => root.render(React.createElement(QueryClientProvider, { client: queries },
    React.createElement(BrowserRouter, {}, element))));
  const language = () => {
    const label = [...document.querySelectorAll("label[for]")].find(node =>
      ["Writing language", "作品创作语言"].includes(node.textContent));
    assert.ok(label, "the work's writing language has an accessible label");
    return document.getElementById(label.htmlFor);
  };
  const change = (element, next) => flush(() => {
    const prototype = Object.getPrototypeOf(element);
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, next);
    element.dispatchEvent(new dom.window.Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
  const button = text => {
    const result = [...document.querySelectorAll("button")].find(element => {
      const copy = element.cloneNode(true);
      copy.querySelectorAll('[aria-hidden="true"]').forEach(child => child.remove());
      return copy.textContent.trim() === text;
    });
    assert.ok(result, text);
    return result;
  };
  const close = async () => {
    await flush(() => root.unmount());
    queries.clear();
  };
  await components.setLocale("en");
  return { ...env, React, calls, flush, render, language, change, button, close };
}

test("manual creation preselects English once and saves the author's independent language in the draft and book", async t => {
  const h = await setup(t, "/novels/create", ["export { default as Page } from './pages/novels/NovelCreate';"], req => {
    if (req.path === "/novel-workflows/bootstrap") return { id: req.body.workflowTaskId, meta: {} };
    if (req.path === "/novels") return req.method === "post" ? { id: "synthetic-book" } : { items: [], totalPages: 1 };
    return [];
  });
  try {
    await h.render(h.React.createElement(h.components.Page));
    const lang = h.language();
    assert.equal(lang.value, "en");
    await h.change(lang, "zh-CN");
    await h.flush(() => h.components.setLocale("zh-CN"));
    await h.flush(() => h.components.setLocale("en"));
    assert.equal(h.language(), lang);
    assert.equal(lang.value, "zh-CN");
    await h.change(h.document.getElementById("basic-title"), "Synthetic 夜班");
    await h.flush(() => h.button("Create and open project").click());
    await h.flush();
    const draft = h.calls.find(req => req.path === "/novel-workflows/bootstrap");
    const book = h.calls.find(req => req.path === "/novels" && req.method === "post");
    assert.equal(draft.body.seedPayload.basicForm.writingLanguage, "zh-CN");
    assert.equal(book.body.writingLanguage, "zh-CN");
    assert.equal(book.body.title, "Synthetic 夜班");
  } finally { await h.close(); }
});

test("a restored manual creation task keeps its saved language and defaults a legacy draft to Chinese", async t => {
  const h = await setup(t, "/novels/create?workflowTaskId=legacy", [
    "export { default as Page } from './pages/novels/NovelCreate';",
  ], req => {
    if (req.path === "/novel-workflows/bootstrap") {
      const saved = req.body.workflowTaskId === "saved";
      return { id: req.body.workflowTaskId, meta: { seedPayload: { basicForm: {
        title: saved ? "Saved draft" : "旧草稿", ...(saved ? { writingLanguage: "en" } : {}),
      } } } };
    }
    return req.path === "/novels" ? { items: [], totalPages: 1 } : [];
  });
  try {
    await h.render(h.React.createElement(h.components.Page));
    await h.flush();
    assert.equal(h.document.getElementById("basic-title").value, "旧草稿");
    assert.equal(h.language().value, "zh-CN");
    await h.flush(() => {
      h.dom.window.history.pushState(null, "", "/novels/create?workflowTaskId=saved");
      h.dom.window.dispatchEvent(new h.dom.window.PopStateEvent("popstate"));
    });
    await h.flush();
    assert.equal(h.document.getElementById("basic-title").value, "Saved draft");
    assert.equal(h.language().value, "en");
  } finally { await h.close(); }
});

test("the edit form hydrates legacy and stored book languages and sends the author's new selection to the update API", async t => {
  const h = await setup(t, "/novels/synthetic/edit", [
    "export { useNovelEditInitialization } from './pages/novels/hooks/useNovelEditInitialization';",
    "export { createDefaultNovelBasicFormState, buildNovelUpdatePayload } from './pages/novels/novelBasicInfo.shared';",
    "export { WritingLanguageField } from './components/creation/WritingLanguageField';",
    "export { updateNovel } from './api/novel';",
  ], () => ({ id: "synthetic" }));
  const c = h.components;
  const empty = [];
  const noop = () => {};
  function Edit({ detail }) {
    const [basicForm, setBasicForm] = h.React.useState(() => c.createDefaultNovelBasicFormState("en"));
    c.useNovelEditInitialization({
      detail, basicForm, setBasicForm, chapters: empty, characters: empty, baseCharacters: empty,
      sourceNovelBookAnalysisOptions: empty, setVolumeDraft: noop, setPipelineForm: noop,
      setSelectedChapterId: noop, setSelectedCharacterId: noop, setSelectedBaseCharacterId: noop, setCharacterForm: noop,
    });
    return h.React.createElement(h.React.Fragment, {},
      h.React.createElement(c.WritingLanguageField, { value: basicForm.writingLanguage,
        onChange: writingLanguage => setBasicForm({ ...basicForm, writingLanguage }) }),
      h.React.createElement("button", { onClick: () => c.updateNovel(detail.id, c.buildNovelUpdatePayload(basicForm)) }, "Save"));
  }
  const legacy = { id: "synthetic", title: "既有中文书名", description: "Original author text", chapters: [] };
  try {
    await h.render(h.React.createElement(Edit, { detail: legacy }));
    assert.equal(h.language().value, "zh-CN");
    await h.render(h.React.createElement(Edit, { detail: { ...legacy, writingLanguage: "en" } }));
    assert.equal(h.language().value, "en");
    await h.change(h.language(), "zh-CN");
    await h.flush(() => h.button("Save").click());
    const saved = h.calls.find(req => req.path === "/novels/synthetic" && req.method === "put");
    assert.equal(saved.body.writingLanguage, "zh-CN");
    assert.equal(saved.body.title, legacy.title);
    assert.equal(saved.body.description, legacy.description);
  } finally { await h.close(); }
});

test("the director uses the work language for reference borrowing and hands off inspiration to opening chat before task creation", async t => {
  const carryoverPath = "/novels/director/creative-carryover-contracts";
  const h = await setup(t, "/novels/auto-director?referenceMode=adaptation&bookAnalysisId=synthetic&styleProfileId=synthetic-style", [
    "export { default as Page } from './pages/novels/autoDirector/AutoDirectorCreatePage';",
    "export { default as OpeningChat } from './pages/directorNext/openingAgent/BookOpeningAgentPage';",
  ], req => {
    if (req.path === carryoverPath) return { status: "insufficient_material", bookAnalysisId: "synthetic", analysisTitle: "Synthetic reference", missingSectionTitles: [] };
    if (req.path === "/novels/director-versions") return { availableVersions: ["v1", "v2"], defaultVersion: "v2" };
    if (req.path.startsWith("/director-next/book-opening-agent/sessions/")) return { sessionId: "open_synthetic", turns: [], brief: null, readyToLaunch: false, missingNotes: [] };
    if (req.path === "/director-next/book-opening-agent/sessions") return [];
    return req.path === "/novels/director/idea-inspirations" ? { ideas: [] } : [];
  });
  const { Routes, Route } = h.require("react-router-dom");
  try {
    await h.render(h.React.createElement(Routes, {},
      h.React.createElement(Route, { path: "/novels/auto-director", element: h.React.createElement(h.components.Page) }),
      h.React.createElement(Route, { path: "/novels/opening-chat", element: h.React.createElement(h.components.OpeningChat) }),
    ));
    assert.equal(h.language().value, "en");
    await h.change(h.language(), "zh-CN");
    await h.flush(() => h.button("Suggest a few ideas").click());
    await h.flush();
    assert.equal(h.dom.window.location.pathname, "/novels/opening-chat");
    const carryover = h.calls.filter(req => req.path === carryoverPath);
    assert.deepEqual(carryover.map(req => req.body.writingLanguage), ["en", "zh-CN"]);
    assert.ok(carryover.every(req => req.body.bookAnalysisId === "synthetic"));
    const inspiration = h.calls.find(req => req.path === "/novels/director/idea-inspirations");
    assert.ok(inspiration, "opening chat auto-generates ideas on arrival");
    assert.equal(inspiration.body.writingLanguage, "zh-CN");
    assert.equal(inspiration.body.workflowTaskId, undefined);
  } finally { await h.close(); }
});

test("title, framing and resource assistants receive the language selected in the manual creation form", async t => {
  const h = await setup(t, "/novels/create", ["export { default as Page } from './pages/novels/NovelCreate';"], req => {
    if (req.path === "/novels") return { items: [], totalPages: 1 };
    if (req.path === "/title-library/generate") return { titles: [] };
    return req.method === "post" ? null : [];
  }, { visual: true });
  try {
    await h.render(h.React.createElement(h.components.Page));
    await h.change(h.document.getElementById("basic-title"), "Synthetic 夜班");
    await h.change(h.document.getElementById("basic-description"), "A synthetic premise for a midnight shift.");
    await h.change(h.language(), "zh-CN");
    await h.flush(() => h.button("Help me fill this in").click());
    await h.flush(() => h.button("Recommend resources with AI").click());
    await h.flush(() => h.button("Quick title selection").click());
    await h.flush(() => h.button("Generate title ideas").click());
    const posts = h.calls.filter(req => req.method === "post");
    assert.deepEqual(posts.map(req => req.path), [
      "/novels/framing/suggest", "/novels/resource-recommendation", "/title-library/generate",
    ]);
    assert.deepEqual(posts.map(req => req.body.writingLanguage), ["zh-CN", "zh-CN", "zh-CN"]);
  } finally { await h.close(); }
});

test("short story interpretation, regenerated directions and confirmation carry the chosen writing language", async t => {
  const path = "/creation-studio/synthetic-task";
  const interpretation = {
    understanding: "Synthetic premise", recommendationReason: "Contained timeline",
    recommendedNarrativeForm: "short_story", recommendedTargetWordCount: 8000,
    recommendedWritingPlatform: "fanqie_free", writingPlatformReason: "Synthetic fixture",
    directions: ["direction-a", "direction-b"].map(id => ({ id, title: id, premise: "Synthetic", styleKeywords: [] })),
  };
  let task;
  const h = await setup(t, "/creation-studio?form=short_story", [
    "export { default as Page } from './pages/creationStudio/CreationStudioPage';",
  ], req => {
    if (req.path === "/creation-studio/interpret" || req.path === path + "/regenerate") {
      task = { taskId: "synthetic-task", idea: req.body.idea ?? task.idea,
        writingLanguage: req.body.writingLanguage, status: "waiting_approval", interpretation };
    }
    return req.path === path + "/confirm" ? {} : task;
  });
  try {
    await h.render(h.React.createElement(h.components.Page));
    assert.equal(h.language().value, "en");
    await h.change(h.document.querySelector("textarea"), "Synthetic 纸船 in the harbour");
    await h.flush(() => h.button("Generate creation directions").click());
    await h.flush();
    const first = h.calls.find(req => req.path === "/creation-studio/interpret");
    assert.equal(first.body.writingLanguage, "en");
    assert.equal(first.body.idea, "Synthetic 纸船 in the harbour");
    await h.change(h.language(), "zh-CN");
    assert.equal(h.button("Confirm this direction and start").disabled, true);
    await h.flush(() => h.button("Update directions").click());
    await h.flush();
    assert.equal(h.calls.find(req => req.path === path + "/regenerate").body.writingLanguage, "zh-CN");
    assert.equal(h.button("Confirm this direction and start").disabled, false);
    await h.flush(() => h.button("Confirm this direction and start").click());
    const confirmed = h.calls.find(req => req.path === path + "/confirm");
    assert.equal(confirmed.body.writingLanguage, "zh-CN");
    assert.equal(confirmed.body.directionId, "direction-a");
    assert.equal(confirmed.body.narrativeForm, "short_story");
  } finally { await h.close(); }
});
