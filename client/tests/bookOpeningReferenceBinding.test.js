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
function harness(options = {}) {
  let params = new URLSearchParams(options.url ?? "sessionId=A"), frame, cursor, changed, tree, mutations, activeSessionKey;
  let listPending = options.listPending ?? false;
  let creationSetupLoading = options.creationSetupLoading ?? false;
  let creationSetupReady = options.creationSetupReady ?? true;
  let requireSetupCalls = 0;
  const frames = new Map(), effects = [], pending = [], sent = [], launched = [], inspirations = [];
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
    "react-router-dom": {
      Link: "Link",
      useLocation: () => ({ pathname: "/novels/opening-chat", search: params.toString() ? `?${params.toString()}` : "", hash: "" }),
      useNavigate: () => (to) => {
        if (to && typeof to === "object" && to.search !== undefined) {
          const updated = new URLSearchParams(String(to.search).replace(/^\?/, ""));
          if (updated.toString() !== params.toString()) { params = updated; changed = true; }
        }
      },
      useSearchParams: () => [params, next => {
        const updated = new URLSearchParams(typeof next === "function" ? next(params) : next);
        if (updated.toString() !== params.toString()) { params = updated; changed = true; }
      }],
    },
    "@/lib/oneShotUrlParams": {
      replaceSearchParamsKeepingHash: (navigate, location, searchParams, removeKeys) => {
        const next = new URLSearchParams(searchParams);
        for (const key of removeKeys) next.delete(key);
        const search = next.toString();
        navigate(
          { pathname: location.pathname, search: search ? `?${search}` : "", hash: location.hash },
          location.state != null ? { replace: true, state: location.state } : { replace: true },
        );
      },
    },
    "@tanstack/react-query": {
      useQueryClient: () => ({ invalidateQueries: async () => {} }),
      useQuery: ({ queryKey }) => ({ isPending: queryKey[0] === "director-book-opening-sessions" && listPending, data: queryKey[0] === "director-book-opening-session"
        ? sessions[queryKey[1]] : queryKey[0] === "assistant-vision-capability"
          ? null : queryKey[0] === "director-book-opening-sessions"
            ? (listPending ? undefined : options.summaries ?? Object.entries(sessions).map(([sessionId, state]) => ({ sessionId, title: sessionId, readyToLaunch: state.readyToLaunch, launchedNovelId: null })))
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
    "@/api/novelDirector": {
      generateDirectorIdeaInspirations: async (input) => {
        inspirations.push(input);
        return { success: true, data: { ideas: [{ angle: "爽点强钩子", text: "测试灵感", tags: ["反差"] }] } };
      },
    },
    "@/api/queryKeys": { queryKeys: { bookAnalysis: { list: id => ["analyses", id] } } },
    "@/api/directorBookOpeningAgent": {
      sendBookOpeningMessage: async (id, input) => { sent.push({ id, input }); return { success: true, data: { turnId: "new-turn" } }; },
      launchBookOpeningSession: async (id, input) => { launched.push({ id, input }); return { success: true, data: { title: "Novel", route: "/director" } }; },
      suggestBookOpeningEndingOptions: async () => ({ success: true, data: { options: [], note: null } }),
    },
    "@/api/assistantSessions": { getAssistantVisionCapability: async () => ({ success: true, data: null }) },
    "@/components/agentConversation/AssistantAttachmentBar": { AssistantAttachmentBar: "AssistantAttachmentBar" },
    "@/components/agentConversation/AssistantContextPanel": { AssistantContextPanel: "AssistantContextPanel" },
    "@/components/agentConversation/AssistantSessionBar": { AssistantSessionBar: "AssistantSessionBar" },
    "@/components/agentConversation/AssistantTurnAttachments": { AssistantTurnAttachments: "AssistantTurnAttachments" },
    "@/components/agentConversation/useAssistantAttachments": {
      useAssistantAttachments: () => ({
        attachments: [],
        uploading: false,
        hasImages: false,
        imageFallbackMode: "require_vision",
        setImageFallbackMode: () => {},
        addFiles: async () => {},
        handlePaste: () => {},
        removeAttachment: () => {},
        clearAttachments: () => {},
      }),
    },
    "@/components/agentConversation/useAgentReplyPreview": { useAgentReplyPreview: () => null },
    "@/components/agentConversation/AgentThinking": {},
    "@/components/common/MarkdownViewer": { default: "MarkdownViewer" },
    "@/components/common/SelectControl": { default: "SelectControl" },
    "@/components/layout/resizableWorkspace": { WorkspaceColumns: "WorkspaceColumns" },
    "@/components/onboarding/CreationSetupContext": {
      useCreationSetup: () => ({
        loading: creationSetupLoading,
        readyForCreation: creationSetupReady,
        requireCreationSetup: () => {
          requireSetupCalls += 1;
          return creationSetupReady;
        },
      }),
    },
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/toast": { toast: { success() {}, error() {} } },
    "@/store/llmStore": { useLLMStore: (selector) => selector({ provider: "", model: "", temperature: 0.7 }) },
    "./BookOpeningBriefPanel": { BookOpeningBriefPanel: "BriefPanel" },
    "./BookOpeningIdeaInspirationSection": { BookOpeningIdeaInspirationSection: "IdeaInspirationSection" },
    "./BookOpeningTrialDialog": { BookOpeningTrialDialog: "TrialDialog" },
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
  function findAll(predicate, node = tree, out = []) {
    if (!node || typeof node !== "object") return out;
    if (predicate(node)) out.push(node);
    for (const child of [node.props?.children ?? []].flat(Infinity)) {
      if (!child || typeof child !== "object") continue;
      findAll(predicate, child, out);
    }
    return out;
  }
  const select = () => find(node => node.type === "SelectControl" && node.props["aria-label"] === "bookOpeningReferenceSelectLabel");
  const panel = () => find(node => node.type === "BriefPanel");
  render();
  return { sent, launched, inspirations, sessions, render, select, panel, findAll,
    get params() { return params; },
    get requireSetupCalls() { return requireSetupCalls; },
    async flushPending() { await Promise.all(pending.splice(0)); render(); },
    finishSessionList() { listPending = false; render(); },
    finishCreationSetup(ready) { creationSetupLoading = false; creationSetupReady = ready; render(); },
    choose(id) { select().props.onChange({ target: { value: id } }); render(); },
    switchSession(id) {
      find(node => node.type === "AssistantSessionBar").props.onSelectSession(id); render();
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

test("bare entry waits for history and restores the latest unlaunched conversation", async () => {
  const h = harness({url: "", listPending: true, summaries: [
    {sessionId: "C", launchedNovelId: "book"}, {sessionId: "B", launchedNovelId: null},
  ]});
  assert.equal(h.panel(), null);
  assert.equal(h.params.has("sessionId"), false);
  h.finishSessionList();
  assert.equal(h.params.get("sessionId"), "B");
  await h.send(); await h.send();
  assert.deepEqual(h.sent.map(turn => turn.id), ["B", "B"]);
});

test("a new conversation fixes its identity before the first message", async () => {
  const h = harness({url: "", summaries: []});
  const id = h.params.get("sessionId");
  assert.match(id, /^open_/);
  await h.send(); await h.send(); h.render();
  assert.deepEqual(h.sent.map(turn => turn.id), [id, id]);
  assert.equal(h.params.get("sessionId"), id);
});

test("reference entry creates a fresh identity and keeps reference parameters", async () => {
  const h = harness({url: "referenceBookAnalysisId=ref-B&closeness=structure_only", listPending: true});
  const id = h.params.get("sessionId");
  assert.match(id, /^open_/);
  assert.equal(h.params.get("referenceBookAnalysisId"), "ref-B");
  assert.equal(h.params.get("closeness"), "structure_only");
  await h.send();
  assert.equal(h.sent[0].id, id);
  assert.equal(h.sent[0].input.referenceBookAnalysisId, "ref-B");
  assert.equal(h.sent[0].input.referenceClosenessMode, "structure_only");
});

test("an empty current brief offers another conversation without borrowing its brief", () => {
  const h = harness();
  h.sessions.B = {brief: null, turns: [{id: "turn-B", requestText: "Continue", status: "failed"}]};
  h.switchSession("B");
  assert.equal(h.panel().props.brief, null);
  assert.equal(h.panel().props.hasConversation, true);
  assert.equal(h.panel().props.otherSession.sessionId, "A");
});

test("failed turn displays its failure reason once in the destructive notice without duplicating in MarkdownViewer", () => {
  const h = harness();
  const reason = "本轮开书构思未能保存：参考承接方案超出长度上限，请重试。";
  h.sessions.B = {
    brief: null,
    turns: [{ id: "turn-fail", requestText: "开始构思", replyText: reason, status: "failed", payload: null }],
  };
  h.switchSession("B");
  assert.equal(h.findAll(node => node.type === "MarkdownViewer").length, 0);
  const destructive = h.findAll(node => typeof node.props?.className === "string" && node.props.className.includes("text-destructive"));
  assert.equal(destructive.length, 1);
  assert.deepEqual(destructive[0].props.children, [reason]);
});

test("inspire entry creates a fresh session and auto-generates AI ideas with forwarded language and preferences", async () => {
  const h = harness({
    url: "inspire=1&writingLanguage=zh-CN&genreLabel=悬疑&storyModeLabel=智斗推演",
    listPending: true,
  });
  await h.flushPending();
  const id = h.params.get("sessionId");
  assert.match(id, /^open_/);
  assert.equal(h.params.get("inspire"), null);
  assert.equal(h.inspirations.length, 1);
  assert.equal(h.inspirations[0].writingLanguage, "zh-CN");
  assert.equal(h.inspirations[0].genreLabel, "悬疑");
  assert.equal(h.inspirations[0].primaryStoryModeLabel, "智斗推演");
});

test("inspire entry waits for creation setup status before consuming inspire=1", async () => {
  const h = harness({
    url: "inspire=1&writingLanguage=zh-CN",
    creationSetupLoading: true,
    creationSetupReady: false,
  });
  assert.equal(h.requireSetupCalls, 0);
  assert.equal(h.params.get("inspire"), "1");
  assert.equal(h.inspirations.length, 0);

  h.finishCreationSetup(true);
  await h.flushPending();
  assert.equal(h.requireSetupCalls, 1);
  assert.equal(h.params.get("inspire"), null);
  assert.equal(h.inspirations.length, 1);
  assert.equal(h.inspirations[0].writingLanguage, "zh-CN");
});
