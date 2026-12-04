import test from "node:test";
import assert from "node:assert/strict";
import { explainModelError } from "@ai-novel/shared/errors";
import { normalizeDemoProfile } from "../src/lib/demo/model.ts";
import { readModelFeedback } from "../src/lib/demo/feedback.ts";
import { applyTabModelToJourney } from "../src/components/onboarding/demoJourney.ts";
import { localizeMessage, presentErrorMessage, createUiMessageError, setLocale } from "../src/i18n/index.ts";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("cached provider errors keep their descriptor, status and safe guidance across UI languages", async t => {
  t.after(() => setLocale("zh-CN"));
  const explanation = explainModelError({status: 402, message: "Insufficient Balance fixture-secret"});
  const error = createUiMessageError(explanation.uiMessage);
  await setLocale("en");
  assert.match(presentErrorMessage(error), /insufficient funds.*402.*top up/);
  assert.doesNotMatch(presentErrorMessage(error), /fixture-secret|{{/);
  await setLocale("zh-CN");
  assert.match(presentErrorMessage(error), /账户余额不足.*402.*充值/);
  // Application validation status alone must not turn a domain error into a provider error.
  assert.equal(presentErrorMessage(Object.assign(new Error("保留作者的原始诊断"), {status: 422})), "保留作者的原始诊断");
});

test("Demo validation and version-scoped feedback translate without reissuing model requests", async t => {
  t.after(() => setLocale("zh-CN"));
  let failure;
  try { normalizeDemoProfile({baseURL: "http://invalid.example", model: "fixture", contextWindow: 8}); }
  catch (error) { failure = error; }
  assert.ok(failure instanceof Error);
  const original = failure.message;
  const feedback = readModelFeedback({profileVersion: "v1", lastFailure: {
    code: "DEMO_UPSTREAM_AUTH", at: 10, message: "untrusted fixture-secret",
  }}, "v1");
  await setLocale("en");
  assert.match(presentErrorMessage(failure), /public HTTPS/);
  assert.match(localizeMessage(feedback.lastFailure.uiMessage), /rejected your API Key/);
  assert.doesNotMatch(localizeMessage(feedback.lastFailure.uiMessage), /fixture-secret/);
  await setLocale("zh-CN");
  assert.equal(presentErrorMessage(failure), original);
  assert.equal(failure.message, original);
  assert.equal(readModelFeedback({profileVersion: "other"}, "v1"), null);
});

test("tab-local onboarding overrides stale server messages while leaving an existing recovery route intact", async t => {
  t.after(() => setLocale("zh-CN"));
  const original = {
    graduated: false, directorTask: null, novel: null, headline: "server headline",
    headlineUiMessage: {key: "errors:serverError"},
    milestones: [{key: "environment", status: "completed", description: "server description", resultSummary: "server summary",
      descriptionUiMessage: {key: "errors:serverError"}, resultSummaryUiMessage: {key: "errors:serverError"}}],
    primaryAction: {kind: "navigate", label: "recover", route: "/create?taskId=saved%2Fid"},
  };
  const snapshot = JSON.stringify(original);
  await setLocale("en");
  const initial = applyTabModelToJourney(original, false);
  assert.equal(localizeMessage(initial.headlineUiMessage), "Connect a model to start your first work");
  assert.equal(localizeMessage(initial.milestones[0].resultSummaryUiMessage), "No model connected in this tab");
  const recovery = applyTabModelToJourney({...original, directorTask: {id: "saved/id"}}, false);
  assert.equal(recovery.primaryAction, original.primaryAction);
  assert.equal(recovery.primaryAction.route, "/create?taskId=saved%2Fid");
  assert.equal(JSON.stringify(original), snapshot);
});

test("a streaming HTTP failure containing only message keeps its diagnostics and changes language without reconnecting", async t => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return Response.json({message: "402 Insufficient Balance"}, {status: 502});
  });
  const {require, document, components: c} = await mountEnvironment(t, "http://localhost/", [
    "export {useSSE} from './hooks/useSSE'; export {setLocale} from './i18n';",
  ]);
  const React = require("react"), root = require("react-dom/client").createRoot(document.getElementById("root"));
  let current;
  function Fixture() { current = c.useSSE(); return React.createElement("output", {}, current.error); }
  const flush = fn => React.act(async () => { await fn(); });
  try {
    await c.setLocale("en");
    await flush(() => root.render(React.createElement(Fixture)));
    await flush(() => current.start("/controlled-stream", {idea: "用户原文"}));
    assert.match(document.querySelector("output").textContent, /insufficient funds.*402/);
    await flush(() => c.setLocale("zh-CN"));
    assert.match(document.querySelector("output").textContent, /账户余额不足.*402/);
    assert.equal(current.isStreaming, false);
    assert.equal(requests, 1);
  } finally { await flush(() => root.unmount()); }
});

test("rename scope and a Demo key draft retain their identities when the interface language changes", async t => {
  const env = await mountEnvironment(t, "http://localhost/", [
    "export {setLocale} from './i18n';",
    "export {CharacterRenamePreview as Preview} from './pages/directorNext/workspace/characters/renaming/CharacterRenamePreview';",
    "export {DemoModelForm as ModelForm} from './components/layout/demo/DemoModelForm';",
    "export {DemoModelContext as ModelContext} from './components/layout/demo/useDemoModelConnection';",
  ]);
  const {components: c, document, dom, require} = env;
  const React = require("react"), root = require("react-dom/client").createRoot(document.getElementById("root"));
  const flush = fn => React.act(async () => { await fn?.(); });
  const calls = [];
  const selection = {excludedCategories: [], excludedChapterIds: [], excludedItemIds: [], includedAmbiguousIds: []};
  const result = {operation: {status: "preview"}, items: [{id: "stable-item", category: "prose", chapterId: "chapter/stable",
    chapterOrder: 2, title: "第 2 章 · 作者章节标题 Ω",
    titleUiMessage: {key: "characterRename:chapterResourceTitle", params: {order: 2, title: "作者章节标题 Ω"}},
    field: "content", status: "pending", error: "本章正文或版本已有变化，已跳过。", errorUiMessage: {key: "characterRename:proseChanged"},
    occurrences: [{id: "match", ambiguous: false, context: "保留原始正文 林默", start: 7, end: 9}]}]};
  const before = JSON.stringify({selection, result});
  const connection = {profile: {baseURL: "https://api.deepseek.com/v1", model: "fixture-model", contextWindow: 1000},
    canReuseKey: false, saving: false, feedback: null, update: async (...args) => calls.push(args)};
  function Fixture() {
    const [chosen, choose] = React.useState(selection);
    return React.createElement(React.Fragment, {},
      React.createElement(c.Preview, {result, selection: chosen, onSelection: choose, disabled: false}),
      React.createElement(c.ModelContext.Provider, {value: connection}, React.createElement(c.ModelForm)));
  }
  try {
    await c.setLocale("en");
    await flush(() => root.render(React.createElement(Fixture)));
    assert.match(document.body.textContent, /Chapter prose \(1 matches\)/);
    assert.ok(document.body.textContent.includes("Chapter 2 · 作者章节标题 Ω"));
    assert.ok(document.body.textContent.includes("This chapter’s prose or version changed and was skipped."));
    const category = document.querySelector('input[type="checkbox"]');
    await flush(() => category.click());
    assert.equal(category.checked, false);
    const key = document.querySelector('input[type="password"]');
    await flush(() => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(key, "fixture-tab-key");
      key.dispatchEvent(new dom.window.Event("input", {bubbles: true}));
    });
    await flush(() => c.setLocale("zh-CN"));
    assert.equal(document.querySelector('input[type="password"]'), key);
    assert.equal(key.value, "fixture-tab-key");
    assert.equal(document.querySelector('input[type="checkbox"]'), category);
    assert.equal(category.checked, false);
    assert.match(document.body.textContent, /章节正文（1 处）/);
    assert.ok(document.body.textContent.includes("第 2 章 · 作者章节标题 Ω"));
    assert.ok(document.body.textContent.includes("本章正文或版本已有变化，已跳过。"));
    assert.ok(document.body.textContent.includes("保留原始正文 林默"));
    assert.equal(calls.length, 0);
    assert.equal(JSON.stringify({selection, result}), before);
  } finally { await flush(() => root.unmount()); }
});
