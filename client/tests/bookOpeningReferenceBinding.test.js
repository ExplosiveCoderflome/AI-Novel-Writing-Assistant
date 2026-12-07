import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { webcrypto } from "node:crypto";
import vm from "node:vm";

const ts = createRequire(import.meta.url)("typescript-legacy");
const source = readFileSync(new URL("../src/pages/directorNext/openingAgent/BookOpeningAgentPage.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React,
} }).outputText;

// Exercise the actual component handlers and effects without a browser or external services.
function harness() {
  let params = new URLSearchParams("sessionId=A"), frame, cursor, changed, tree, mutations, activeSessionKey;
  const frames = new Map(), effects = [], pending = [], sent = [], launched = [];
  const brief = { workingTitle: "A", logline: "Story A", referenceBookAnalysisId: "ref-A",
    referenceBookTitle: "Book A", referenceClosenessMode: "same_genre_skeleton", referenceCarryoverSummary: "Old A plan" };
  const sessions = {
    A: { brief, turns: [], readyToLaunch: true },
    B: { brief: { ...brief, workingTitle: "B", referenceBookAnalysisId: null, referenceBookTitle: "", referenceClosenessMode: null }, turns: [] },
    C: { brief: { ...brief, referenceBookAnalysisId: "ref-B", referenceBookTitle: "Book B", referenceClosenessMode: "structure_only" }, turns: [] },
  };
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: initial => {
      const target = frame, index = cursor++;
      if (!(index in target.values)) target.values[index] = typeof initial === "function" ? initial() : initial;
      return [target.values[index], value => {
        const next = typeof value === "function" ? value(target.values[index]) : value;
        if (!Object.is(next, target.values[index])) { target.values[index] = next; changed = true; }
      }];
    },
    useRef: initial => { const index = cursor++; return frame.values[index] ??= { current: initial }; },
    useMemo: fn => { cursor++; return fn(); },
    useEffect: (fn, next) => {
      const index = cursor++, previous = frame.deps[index];
      if (!previous || next.some((value, i) => !Object.is(value, previous[i]))) {
        frame.deps[index] = next; effects.push(fn);
      }
    },
  };
  const modules = {
    react: React,
    "react-router-dom": { Link: "Link", useNavigate: () => () => {}, useSearchParams: () => [params, next => { params = new URLSearchParams(next); }] },
    "@tanstack/react-query": {
      useQueryClient: () => ({ invalidateQueries: async () => {} }),
      useQuery: ({ queryKey }) => ({ isPending: false, data: queryKey[0] === "director-book-opening-session"
        ? sessions[params.get("sessionId")] : queryKey[0] === "director-book-opening-sessions"
          ? Object.keys(sessions).map(sessionId => ({ sessionId, title: sessionId }))
          : { data: ["A", "B"].map(id => ({ id: `ref-${id}`, documentTitle: `Book ${id}` })) } }),
      useMutation: options => {
        mutations.push(options);
        return { isPending: false, mutate: input => {
          const result = Promise.resolve(options.mutationFn(input)).then(data => options.onSuccess?.(data)).finally(() => options.onSettled?.());
          pending.push(result);
        } };
      },
    },
    "@/i18n": { useTranslation: () => {}, getLocale: () => "en", i18n: { t: key => key, resolvedLanguage: "en" } },
    "@/api/bookAnalysis": {},
    "@/api/queryKeys": { queryKeys: { bookAnalysis: { list: id => ["analyses", id] } } },
    "@/api/directorBookOpeningAgent": {
      sendBookOpeningMessage: async (id, input) => { sent.push({ id, input }); return { success: true, data: { turnId: "new-turn" } }; },
      launchBookOpeningSession: async (id, input) => { launched.push({ id, input }); return { success: true, data: { title: "Novel", route: "/director" } }; },
    },
    "@/components/agentConversation/useAgentReplyPreview": { useAgentReplyPreview: () => null },
    "@/components/agentConversation/AgentThinking": {},
    "@/components/common/MarkdownViewer": {},
    "@/components/onboarding/CreationSetupContext": { useCreationSetup: () => ({ requireCreationSetup: () => true }) },
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/toast": { toast: { success() {}, error() {} } },
    "./BookOpeningBriefPanel": { BookOpeningBriefPanel: "BriefPanel" },
    "lucide-react": {},
  };
  const exports = {};
  vm.runInNewContext(compiled, { exports, React, require: id => {
    assert.ok(Object.hasOwn(modules, id), `Unexpected dependency: ${id}`); return modules[id];
  }, URLSearchParams, Uint8Array, crypto: webcrypto });
  function invoke(component, props, key) {
    frame = frames.get(key) ?? { values: [], deps: [] }; frames.set(key, frame); cursor = 0;
    return component(props);
  }
  function render() {
    for (let attempt = 0; attempt < 10; attempt++) {
      changed = false; mutations = [];
      const root = invoke(exports.default, {}, "root");
      if (activeSessionKey !== root.props.key) {
        frames.delete(`session:${activeSessionKey}`);
        activeSessionKey = root.props.key;
      }
      tree = typeof root.type === "function" ? invoke(root.type, root.props, `session:${root.props.key}`) : root;
      while (effects.length) effects.shift()();
      if (!changed) return;
    }
    assert.fail("Component effects did not settle");
  }
  function find(predicate, node = tree) {
    if (!node || typeof node !== "object") return null;
    if (predicate(node)) return node;
    for (const child of [node.props?.children ?? []].flat(Infinity)) {
      if (!child || typeof child !== "object") continue;
      const result = find(predicate, child); if (result) return result;
    }
    return null;
  }
  const select = () => find(node => node.type === "select" && node.props["aria-label"] === "bookOpeningReferenceSelectLabel");
  const panel = () => find(node => node.type === "BriefPanel");
  render();
  return { sent, launched, sessions, render, select, panel,
    choose(id) { select().props.onChange({ target: { value: id } }); render(); },
    switchSession(id) {
      find(node => node.type === "select" && node.props["aria-label"] === "bookOpeningHistorySelect").props.onChange({ target: { value: id } }); render();
    },
    async launch() { panel().props.onLaunch({}); await Promise.all(pending.splice(0)); },
    async send() { await mutations[0].mutationFn("Continue").then(mutations[0].onSuccess); render(); },
  };
}

test("detach applies to the visible brief and immediate launch", async () => {
  const h = harness(); h.choose("");
  assert.equal(h.panel().props.brief.referenceBookAnalysisId, null);
  assert.equal(h.panel().props.brief.referenceCarryoverSummary, "");
  await h.launch(); assert.equal(h.launched[0].input.referenceBookAnalysisId, null);
});

test("reattaching a different book after detach is not overwritten by the saved binding", async () => {
  const h = harness(); h.choose(""); h.choose("ref-B");
  assert.equal(h.select().props.value, "ref-B");
  assert.equal(h.panel().props.brief.referenceBookTitle, "Book B");
  assert.equal(h.panel().props.brief.referenceCarryoverSummary, "");
  await h.launch(); assert.equal(h.launched[0].input.referenceBookAnalysisId, "ref-B");
});

test("history switches isolate original, bound and locally detached reference state", async () => {
  const h = harness(); h.choose(""); h.switchSession("C");
  assert.equal(h.select().props.value, "ref-B");
  await h.launch(); assert.equal(h.launched[0].input.referenceClosenessMode, "structure_only");
  h.switchSession("B"); assert.equal(h.select().props.value, "");
  await h.send(); assert.equal(h.sent[0].id, "B"); assert.equal(h.sent[0].input.referenceBookAnalysisId, null);
  h.switchSession("A"); assert.equal(h.select().props.value, "ref-A");
});

test("a completed AI turn can update closeness without a stale local selection overriding it", async () => {
  const h = harness(); h.choose("ref-A"); await h.send();
  h.sessions.A.brief = { ...h.sessions.A.brief, referenceClosenessMode: "structure_only" };
  h.sessions.A.turns = [{ id: "new-turn", status: "completed", payload: { brief: h.sessions.A.brief } }];
  h.render(); await h.launch();
  assert.equal(h.launched[0].input.referenceClosenessMode, "structure_only");
});
