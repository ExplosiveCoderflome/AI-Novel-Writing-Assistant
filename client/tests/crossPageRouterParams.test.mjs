import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { webcrypto } from "node:crypto";
import vm from "node:vm";
import * as marketRadarShared from "../../shared/dist/types/marketRadar.js";
import { queryKeys } from "../src/api/queryKeys.ts";
import { stripLegacyTaskUrlParams } from "../src/lib/legacyTaskUrlParams.ts";

const ts = createRequire(import.meta.url)("typescript-legacy");
const clientRoot = new URL("../", import.meta.url);
const readClient = (relativePath) => readFileSync(new URL(relativePath, clientRoot), "utf8");

function loadTs(relativePath, modules) {
  const source = readClient(relativePath);
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  const exports = {};
  const fallback = new Proxy({}, {
    get: (_, prop) => (prop === "__esModule" ? true : () => undefined),
  });
  const requireFn = (id) => (Object.hasOwn(modules, id) ? modules[id] : fallback);
  vm.runInNewContext(compiled, {
    exports,
    React: modules.react,
    require: requireFn,
    URL,
    URLSearchParams,
    Uint8Array,
    crypto: webcrypto,
    console,
  });
  return exports;
}

const plain = (value) => JSON.parse(JSON.stringify(value));

function collectNodes(predicate, node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(predicate, child, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  for (const child of [node.props?.children ?? []].flat(Infinity)) {
    if (child && typeof child === "object") collectNodes(predicate, child, out);
  }
  return out;
}

function nodeText(node) {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (typeof node === "object") return nodeText(node.props?.children);
  return "";
}

function createHooksRuntime() {
  let frame = { values: [], deps: [] };
  let cursor = 0;
  let changed = false;
  const effects = [];
  const React = {
    Component: class {},
    Fragment: "Fragment",
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState(initial) {
      const index = cursor++;
      if (!(index in frame.values)) {
        frame.values[index] = typeof initial === "function" ? initial() : initial;
      }
      return [frame.values[index], (value) => {
        const next = typeof value === "function" ? value(frame.values[index]) : value;
        if (!Object.is(next, frame.values[index])) {
          frame.values[index] = next;
          changed = true;
        }
      }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in frame.values)) frame.values[index] = { current: initial };
      return frame.values[index];
    },
    useMemo(fn) {
      cursor++;
      return fn();
    },
    useCallback(fn) {
      cursor++;
      return fn;
    },
    useEffect(fn, deps) {
      const index = cursor++;
      const previous = frame.deps[index];
      if (!previous || !deps || deps.some((value, i) => !Object.is(value, previous[i]))) {
        frame.deps[index] = deps;
        effects.push(fn);
      }
    },
  };
  return {
    React,
    setCursor(value) { cursor = value; },
    resetChanged() { changed = false; },
    isChanged() { return changed; },
    markChanged() { changed = true; },
    takeEffects() { return effects.splice(0); },
  };
}

// ---------------------------------------------------------------------------
// Router aliases keep query/hash without producing malformed double-query URLs
// ---------------------------------------------------------------------------

function captureRouter(location) {
  let routes = null;
  const React = {
    lazy: (loader) => ({ __lazy: loader }),
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    Fragment: "Fragment",
  };
  const mod = loadTs("src/router/index.tsx", {
    react: React,
    "react-router-dom": {
      Navigate: "Navigate",
      useRoutes: (value) => { routes = value; return null; },
      useLocation: () => location,
    },
    "@/components/layout/AppLayout": { default: "AppLayout" },
    "@/config/featureFlags": { featureFlags: { manuscriptRevisionEnabled: false, worldWizardEnabled: true } },
  });
  mod.default();
  assert.ok(Array.isArray(routes), "router resolves its route table");
  return { mod, routes };
}

test("legacy redirect aliases keep query and hash through merged Navigate targets", () => {
  const location = { search: "?foo=1&tag=a", hash: "#section" };
  const { routes } = captureRouter(location);
  const root = routes.find((route) => route.path === "/");
  for (const [alias, target] of [
    ["chat", "/novels/opening-chat"],
    ["auto-director/follow-up-center", "/auto-director/follow-ups"],
    ["auto-director/followup-center", "/auto-director/follow-ups"],
    ["writing-formula", "/style-engine"],
  ]) {
    const route = root.children.find((child) => child.path === alias);
    assert.ok(route, `route ${alias} exists`);
    const rendered = route.element.type(route.element.props);
    assert.equal(rendered.type, "Navigate", `${alias} redirects through Navigate`);
    assert.equal(rendered.props.replace, true, `${alias} replaces history`);
    assert.equal(rendered.props.to, `${target}?foo=1&tag=a#section`, `${alias} preserves query and hash`);
  }
});

test("buildPreservedRedirectTarget merges existing target query params and never duplicates ? or #", () => {
  const { mod } = captureRouter({ search: "", hash: "" });
  const build = mod.buildPreservedRedirectTarget;
  assert.equal(typeof build, "function", "router exports buildPreservedRedirectTarget");

  assert.equal(build("/target?tab=list", { search: "?foo=1", hash: "" }), "/target?tab=list&foo=1");
  const merged = build("/target?tab=list", { search: "?foo=1&bar=2", hash: "#section" });
  assert.equal(merged, "/target?tab=list&foo=1&bar=2#section");
  assert.equal(merged.split("?").length, 2, "merged URL keeps a single question mark");

  assert.equal(build("/target?tab=list#own", { search: "?foo=1", hash: "#other" }), "/target?tab=list&foo=1#own");
  assert.equal(build("/target#own", { search: "?foo=1", hash: "#other" }), "/target?foo=1#own");
  assert.ok(!build("/target?tab=list", { search: "?foo=1", hash: "#section" }).includes("##"));
  assert.equal(build("/style-engine", { search: "", hash: "" }), "/style-engine");
  assert.equal(build("/style-engine", { search: "", hash: "#rules" }), "/style-engine#rules");

  const duplicates = build("/target?tag=a", { search: "?tag=b&tag=c", hash: "" });
  const parsed = new URL(duplicates, "http://local");
  assert.deepEqual(parsed.searchParams.getAll("tag"), ["a", "b", "c"]);
});

// ---------------------------------------------------------------------------
// Shared one-shot URL param consumption (StrictMode-safe, keeps hash/siblings)
// ---------------------------------------------------------------------------

function createOneShotHarness(url, options = {}) {
  const key = options.key ?? "delivery";
  const value = options.value ?? "review";
  let params = new URLSearchParams(url);
  let location = { pathname: options.pathname ?? "/lab/director/n1", hash: options.hash ?? "" };
  const navigations = [];
  let frame = { values: [], deps: [] };
  let cursor = 0;
  let changed = false;
  const effects = [];
  const navigate = (to, opts) => {
    navigations.push({ to, opts });
    if (typeof to === "string") {
      const parsed = new URL(to, "http://local");
      params = new URLSearchParams(parsed.search);
      location = { pathname: parsed.pathname, hash: parsed.hash };
    } else if (to && typeof to === "object") {
      if (to.pathname !== undefined) location = { ...location, pathname: to.pathname };
      if (to.hash !== undefined) location = { ...location, hash: to.hash };
      if (to.search !== undefined) params = new URLSearchParams(String(to.search).replace(/^\?/, ""));
    }
    changed = true;
  };
  const React = {
    useState(initial) {
      const index = cursor++;
      if (!(index in frame.values)) frame.values[index] = typeof initial === "function" ? initial() : initial;
      return [frame.values[index], (next) => {
        const resolved = typeof next === "function" ? next(frame.values[index]) : next;
        if (!Object.is(resolved, frame.values[index])) {
          frame.values[index] = resolved;
          changed = true;
        }
      }];
    },
    useEffect(fn, deps) {
      const index = cursor++;
      const previous = frame.deps[index];
      if (!previous || !deps || deps.some((item, i) => !Object.is(item, previous[i]))) {
        frame.deps[index] = deps;
        effects.push(fn);
      }
    },
  };
  const mod = loadTs("src/lib/oneShotUrlParams.ts", {
    react: React,
    "react-router-dom": {
      useLocation: () => location,
      useNavigate: () => navigate,
    },
  });
  let result = null;
  function render() {
    cursor = 0;
    result = mod.useOneShotSearchParamFlag(params, key, value);
  }
  function settle({ strict = false } = {}) {
    for (let attempt = 0; attempt < 10; attempt++) {
      changed = false;
      render();
      const queued = effects.splice(0);
      for (const fn of queued) {
        fn();
        if (strict && attempt === 0) fn();
      }
      if (!changed) return result;
    }
    assert.fail("one-shot hook effects did not settle");
  }
  return {
    mod,
    settle,
    get open() { return result[0]; },
    setOpen(value) { result[1](value); settle(); },
    get params() { return params; },
    get location() { return location; },
    navigations,
  };
}

test("delivery=review one-shot consumption removes only delivery with replace and keeps siblings plus hash", () => {
  const h = createOneShotHarness("delivery=review&chapterId=c1&tab=notes", {
    key: "delivery",
    value: "review",
    pathname: "/lab/director/n1",
    hash: "#final-review",
  });
  h.settle();
  assert.equal(h.open, true);
  assert.equal(h.params.get("delivery"), null);
  assert.equal(h.params.get("chapterId"), "c1");
  assert.equal(h.params.get("tab"), "notes");
  assert.equal(h.location.hash, "#final-review");
  assert.ok(h.navigations.length >= 1);
  for (const call of h.navigations) {
    assert.deepEqual(plain(call.opts), { replace: true });
    assert.deepEqual(plain(call.to), {
      pathname: "/lab/director/n1",
      search: "?chapterId=c1&tab=notes",
      hash: "#final-review",
    });
  }
});

test("StrictMode double effect keeps the one-shot flag open after URL cleanup", () => {
  const h = createOneShotHarness("delivery=review&chapterId=c1", {
    key: "delivery",
    value: "review",
    pathname: "/lab/director/n1",
    hash: "#final-review",
  });
  h.settle({ strict: true });
  assert.equal(h.open, true, "open state survives the StrictMode effect replay");
  assert.equal(h.params.get("delivery"), null);
  assert.equal(h.params.get("chapterId"), "c1");
  assert.ok(h.navigations.length >= 1);
  for (const call of h.navigations) {
    assert.deepEqual(plain(call.opts), { replace: true });
    assert.deepEqual(plain(call.to), {
      pathname: "/lab/director/n1",
      search: "?chapterId=c1",
      hash: "#final-review",
    });
  }
});

test("start=reference one-shot consumption keeps bookAnalysisId, marketBriefId and hash", () => {
  const h = createOneShotHarness("start=reference&bookAnalysisId=ba_1&marketBriefId=mb_1&taskId=t1", {
    key: "start",
    value: "reference",
    pathname: "/novels/auto-director",
    hash: "#idea",
  });
  h.settle({ strict: true });
  assert.equal(h.open, true);
  assert.equal(h.params.get("start"), null);
  assert.equal(h.params.get("bookAnalysisId"), "ba_1");
  assert.equal(h.params.get("marketBriefId"), "mb_1");
  assert.equal(h.params.get("taskId"), "t1");
  assert.equal(h.location.hash, "#idea");
  for (const call of h.navigations) {
    assert.deepEqual(plain(call.opts), { replace: true });
    assert.deepEqual(plain(call.to), {
      pathname: "/novels/auto-director",
      search: "?bookAnalysisId=ba_1&marketBriefId=mb_1&taskId=t1",
      hash: "#idea",
    });
  }
});

test("one-shot hook ignores other param values and leaves them untouched", () => {
  const h = createOneShotHarness("start=other&bookAnalysisId=ba_1", {
    key: "start",
    value: "reference",
    pathname: "/novels/auto-director",
    hash: "#idea",
  });
  h.settle({ strict: true });
  assert.equal(h.open, false);
  assert.equal(h.navigations.length, 0);
  assert.equal(h.params.get("start"), "other");
  assert.equal(h.params.get("bookAnalysisId"), "ba_1");
});

test("buildReplacedSearchTarget removes requested keys and preserves all other params", () => {
  const h = createOneShotHarness("", {});
  const target = h.mod.buildReplacedSearchTarget(
    { pathname: "/novels/opening-chat", hash: "#chat" },
    new URLSearchParams("referenceBookAnalysisId=ref-1&closeness=structure_only&sessionId=A&foo=bar"),
    ["referenceBookAnalysisId", "closeness"],
  );
  assert.deepEqual(plain(target), {
    pathname: "/novels/opening-chat",
    search: "?sessionId=A&foo=bar",
    hash: "#chat",
  });
  assert.deepEqual(
    plain(h.mod.buildReplacedSearchTarget({ pathname: "/p", hash: "" }, new URLSearchParams("a=1"), ["a"])),
    { pathname: "/p", search: "", hash: "" },
  );
});

// ---------------------------------------------------------------------------
// Auto-director links keep reference context / marketBriefId and consume start=reference
// ---------------------------------------------------------------------------

function loadAutoDirectorHelpers() {
  const React = {
    Component: class {},
    Fragment: "Fragment",
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}],
    useRef: (initial) => ({ current: initial }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useEffect: () => {},
  };
  return loadTs("src/pages/novels/autoDirector/AutoDirectorCreatePage.tsx", { react: React });
}

test("auto-director manual create link keeps reference context only when present", () => {
  const mod = loadAutoDirectorHelpers();
  assert.equal(typeof mod.buildManualCreateHref, "function", "AutoDirectorCreatePage exports buildManualCreateHref");
  const href = mod.buildManualCreateHref({
    bookAnalysisId: "ba_1",
    sourceDocumentId: "doc_1",
    referenceMode: "adaptation",
    referenceTitle: "测试参考作品",
  });
  const url = new URL(href, "http://local");
  assert.equal(url.pathname, "/novels/create");
  assert.equal(url.searchParams.get("bookAnalysisId"), "ba_1");
  assert.equal(url.searchParams.get("sourceDocumentId"), "doc_1");
  assert.equal(url.searchParams.get("referenceMode"), "adaptation");
  assert.equal(url.searchParams.get("referenceTitle"), "测试参考作品");

  assert.equal(mod.buildManualCreateHref({}), "/novels/create");
  assert.equal(mod.buildManualCreateHref({
    bookAnalysisId: "",
    sourceDocumentId: "",
    referenceMode: "",
    referenceTitle: "",
  }), "/novels/create");

  const partial = new URL(mod.buildManualCreateHref({ referenceTitle: "A&B" }), "http://local");
  assert.equal(partial.pathname, "/novels/create");
  assert.equal(partial.searchParams.get("referenceTitle"), "A&B");
  assert.equal(partial.searchParams.get("bookAnalysisId"), null);
});

test("auto-director return-to-radar link keeps marketBriefId", () => {
  const mod = loadAutoDirectorHelpers();
  assert.equal(typeof mod.buildMarketRadarHref, "function", "AutoDirectorCreatePage exports buildMarketRadarHref");
  assert.equal(mod.buildMarketRadarHref("mb_1"), "/market-radar?marketBriefId=mb_1");
  assert.equal(mod.buildMarketRadarHref(""), "/market-radar");
  assert.equal(mod.buildMarketRadarHref(undefined), "/market-radar");
  assert.equal(mod.buildMarketRadarHref("mb 1/2"), "/market-radar?marketBriefId=mb%201%2F2");
});

test("auto-director page wires the one-shot start flag and contextual links", () => {
  const source = readClient("src/pages/novels/autoDirector/AutoDirectorCreatePage.tsx");
  assert.match(source, /useOneShotSearchParamFlag\(\s*searchParams,\s*"start",\s*"reference",?\s*\)/);
  assert.match(source, /const marketRadarHref = buildMarketRadarHref\(marketBriefId\);/);
  assert.match(source, /buildManualCreateHref\(\{/);
  assert.equal((source.match(/to=\{marketRadarHref\}/g) ?? []).length, 2);
});

// ---------------------------------------------------------------------------
// Market radar reads marketBriefId with graceful fallback and stale-response guard
// ---------------------------------------------------------------------------

function createMarketRadarHarness(options = {}) {
  let params = new URLSearchParams(options.url ?? "");
  let tree = null;
  const queries = [];
  const briefApiCalls = [];
  const toasts = [];
  const briefs = options.briefs ?? {};
  const report = options.report ?? {
    id: "report-1",
    summary: "市场总结",
    createdAt: "2026-12-01T00:00:00.000Z",
    platformStatuses: [],
    signals: [
      { id: "sig-1", kind: "genre", label: "信号一", summary: "s1", direction: "current", heat: 80, crowding: 30, recommended: true },
      { id: "sig-2", kind: "protagonist", label: "信号二", summary: "s2", direction: "rising", heat: 70, crowding: 20, recommended: false },
      { id: "sig-3", kind: "advantage", label: "信号三", summary: "s3", direction: "stable", heat: 60, crowding: 25, recommended: false },
      { id: "sig-4", kind: "opportunity", label: "信号四", summary: "s4", direction: "rising", heat: 90, crowding: 10, recommended: true },
    ],
    analyzedItemIds: [],
    analyzedLists: [],
  };
  const scanRun = {
    id: "run-1",
    status: "succeeded",
    progress: 1,
    reused: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    finishedAt: "2026-12-01T00:01:00.000Z",
    lastError: null,
    model: "model",
    provider: "provider",
    rankingItems: [],
    platformStatuses: [],
    report,
  };
  const runtime = createHooksRuntime();
  const React = runtime.React;
  const useQuery = (queryOptions) => {
    queries.push(queryOptions);
    const [root, kind, arg] = queryOptions.queryKey ?? [];
    if (root !== "market-radar") return { data: undefined, isError: false, isPending: false };
    if (kind === "saved-topics") return { data: { data: [] }, isError: false, isPending: false };
    if (kind === "sources") return { data: { data: [] }, isError: false, isPending: false };
    if (kind === "latest") return { isPending: false, data: { data: scanRun } };
    if (kind === "scan") return { data: undefined, isError: false, isPending: false };
    if (kind === "brief") {
      if (!queryOptions.enabled) return { data: undefined, isError: false, isPending: false };
      briefApiCalls.push(arg);
      if (Object.hasOwn(briefs, arg)) {
        const fixture = briefs[arg];
        if (fixture instanceof Error) return { isError: true, error: fixture, data: undefined, isPending: false };
        return { data: { data: fixture }, isError: false, isPending: false };
      }
      return { isError: true, error: new Error("brief unavailable"), data: undefined, isPending: false };
    }
    return { data: undefined, isError: false, isPending: false };
  };
  const modules = {
    react: React,
    "react-router-dom": {
      useNavigate: () => () => {},
      useSearchParams: () => [params, (next) => {
        const updated = new URLSearchParams(typeof next === "function" ? next(params) : next);
        if (updated.toString() !== params.toString()) {
          params = updated;
          runtime.markChanged();
        }
      }],
    },
    "@tanstack/react-query": {
      useQuery,
      useMutation: () => ({ isPending: false, mutate: () => {}, variables: undefined }),
      useQueryClient: () => ({
        invalidateQueries: async () => {},
        setQueryData: () => {},
        getQueryData: () => undefined,
      }),
    },
    "@/i18n": {
      useTranslation: () => {},
      i18n: { t: (key) => key, resolvedLanguage: "zh-CN" },
      toUiText: (value) => String(value),
    },
    "@/components/i18n/LocalizedText": { default: "UiText" },
    "@/api/marketRadar": {
      createMarketCreativeBrief: async () => ({ success: true, data: null }),
      getLatestMarketRadarScan: async () => ({ success: true, data: scanRun }),
      getSavedMarketTopics: async () => ({ success: true, data: [] }),
      saveMarketTopic: async () => ({ success: true }),
      deleteSavedMarketTopic: async () => ({ success: true }),
      getMarketRadarScan: async () => ({ success: true, data: scanRun }),
      getMarketRadarSources: async () => ({ success: true, data: [] }),
      startMarketRadarAnalysis: async () => ({ success: true, data: scanRun }),
      startMarketRadarScan: async () => ({ success: true, data: scanRun }),
      getMarketCreativeBrief: async (id) => {
        briefApiCalls.push(id);
        return { success: Object.hasOwn(briefs, id), data: briefs[id] };
      },
      retryMarketCreativeBriefFoundation: async () => ({ success: true, data: null }),
    },
    "@/api/queryKeys": { queryKeys },
    "@/components/ui/badge": { Badge: "Badge" },
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/card": { Card: "Card", CardContent: "CardContent", CardDescription: "CardDescription", CardHeader: "CardHeader", CardTitle: "CardTitle" },
    "@/components/ui/select": { Select: "Select", SelectContent: "SelectContent", SelectItem: "SelectItem", SelectTrigger: "SelectTrigger", SelectValue: "SelectValue" },
    "@/components/ui/tabs": { Tabs: "Tabs", TabsList: "TabsList", TabsTrigger: "TabsTrigger" },
    "@/components/ui/toast": {
      toast: {
        success: (message) => toasts.push(["success", message]),
        error: (message) => toasts.push(["error", message]),
        info: (message) => toasts.push(["info", message]),
      },
    },
    "@/lib/utils": { cn: (...values) => values.filter(Boolean).join(" ") },
    "lucide-react": new Proxy({}, { get: (_, name) => String(name) }),
    "@ai-novel/shared/types/marketRadar": marketRadarShared,
  };
  const exports = loadTs("src/pages/marketRadar/MarketRadarPage.tsx", modules);
  function render() {
    for (let attempt = 0; attempt < 12; attempt++) {
      runtime.resetChanged();
      runtime.setCursor(0);
      tree = exports.default({});
      for (const fn of runtime.takeEffects()) fn();
      if (!runtime.isChanged()) return;
    }
    assert.fail("MarketRadarPage effects did not settle");
  }
  render();
  return {
    exports,
    queries,
    briefApiCalls,
    toasts,
    tree: () => tree,
    text: nodeText,
    render,
    setUrl(search) {
      params = new URLSearchParams(search);
      render();
    },
    tabs: () => collectNodes((node) => node.type === "Tabs", tree)[0] ?? null,
    signalArticles: () => collectNodes((node) => node.type === "article", tree),
    briefQuery: () => queries.find((query) => Array.isArray(query.queryKey) && query.queryKey[0] === "market-radar" && query.queryKey[1] === "brief"),
  };
}

const marketBriefFixture = {
  id: "mb_1",
  reportId: "report-1",
  influenceMode: "differentiate",
  selectedSignals: [
    { id: "sig-2", kind: "protagonist", label: "信号二", summary: "s2", direction: "rising", heat: 70, crowding: 20, recommended: false },
    { id: "sig-3", kind: "advantage", label: "信号三", summary: "s3", direction: "stable", heat: 60, crowding: 25, recommended: false },
  ],
  summary: "简报",
  promptBlock: "",
  createdAt: "2026-12-01T00:00:00.000Z",
};

test("market radar restores and highlights brief signals when marketBriefId matches the current report", () => {
  const h = createMarketRadarHarness({ url: "marketBriefId=mb_1", briefs: { mb_1: marketBriefFixture } });
  const briefQuery = h.briefQuery();
  assert.ok(briefQuery, "brief query is registered");
  assert.equal(briefQuery.enabled, true);
  assert.equal(briefQuery.retry, false);
  assert.equal(briefQuery.queryKey[2], "mb_1");
  assert.equal(h.tabs().props.value, "analysis");
  const selected = h.signalArticles()
    .filter((article) => String(article.props.className).includes("ring-2"))
    .map((article) => h.text(article));
  assert.equal(selected.length, 2);
  assert.ok(selected.some((content) => content.includes("信号二")));
  assert.ok(selected.some((content) => content.includes("信号三")));
  assert.equal(h.toasts.length, 0);
});

test("market radar does not query or retry without marketBriefId and falls back to rankings", () => {
  const h = createMarketRadarHarness({ url: "" });
  const briefQuery = h.briefQuery();
  assert.ok(briefQuery, "brief query is registered");
  assert.equal(briefQuery.enabled, false);
  assert.equal(briefQuery.retry, false);
  assert.equal(h.briefApiCalls.length, 0);
  assert.equal(h.tabs().props.value, "rankings");
  assert.equal(h.signalArticles().length, 0);
  assert.equal(h.toasts.length, 0);
  assert.ok(h.text(h.tree()).includes("hotTopicsRadarTitle"), "page still renders its header");
});

test("market radar degrades gracefully when the brief request fails without retrying or toasting", () => {
  const h = createMarketRadarHarness({ url: "marketBriefId=missing" });
  const briefQuery = h.briefQuery();
  assert.equal(briefQuery.enabled, true);
  assert.equal(briefQuery.retry, false);
  assert.equal(h.tabs().props.value, "rankings");
  assert.equal(h.signalArticles().length, 0);
  assert.equal(h.toasts.length, 0);
  assert.ok(h.text(h.tree()).includes("hotTopicsRadarTitle"), "page does not blank out on brief failure");
});

test("market radar ignores briefs from another report or a stale response for another brief id", () => {
  const crossReport = { ...marketBriefFixture, id: "mb_cross", reportId: "report-old" };
  const crossHarness = createMarketRadarHarness({
    url: "marketBriefId=mb_cross",
    briefs: { mb_cross: crossReport },
  });
  assert.equal(crossHarness.tabs().props.value, "rankings");
  assert.equal(crossHarness.signalArticles().length, 0);
  assert.equal(crossHarness.toasts.length, 0);

  const staleResponse = {
    ...marketBriefFixture,
    id: "mb_old",
    reportId: "report-1",
    selectedSignals: [{ ...marketBriefFixture.selectedSignals[0], id: "sig-4" }],
  };
  const staleHarness = createMarketRadarHarness({
    url: "marketBriefId=mb_2",
    briefs: { mb_2: staleResponse },
  });
  assert.equal(staleHarness.tabs().props.value, "rankings");
  assert.equal(staleHarness.signalArticles().length, 0);
  assert.equal(staleHarness.toasts.length, 0);
});

test("market radar applies a new valid marketBriefId after changing query parameters", () => {
  const secondBrief = {
    ...marketBriefFixture,
    id: "mb_2",
    selectedSignals: [{ ...marketBriefFixture.selectedSignals[0], id: "sig-4", label: "信号四" }],
  };
  const h = createMarketRadarHarness({
    url: "marketBriefId=mb_1",
    briefs: { mb_1: marketBriefFixture, mb_2: secondBrief },
  });
  assert.equal(h.tabs().props.value, "analysis");
  h.setUrl("marketBriefId=mb_2&tab=analysis");
  assert.equal(h.tabs().props.value, "analysis");
  const selected = h.signalArticles()
    .filter((article) => String(article.props.className).includes("ring-2"))
    .map((article) => h.text(article));
  assert.equal(selected.length, 1);
  assert.ok(selected[0].includes("信号四"));
  assert.equal(h.toasts.length, 0);
});

test("resolveMarketBriefSignalSelection rejects mismatched brief ids and cross-report signals", () => {
  const { exports } = createMarketRadarHarness({ url: "" });
  const resolve = exports.resolveMarketBriefSignalSelection;
  assert.equal(typeof resolve, "function", "MarketRadarPage exports resolveMarketBriefSignalSelection");
  const report = { id: "report-1", signals: [{ id: "sig-1" }, { id: "sig-2" }] };
  const brief = { id: "mb_1", reportId: "report-1", selectedSignals: [{ id: "sig-2" }, { id: "sig-404" }] };
  assert.deepEqual(Array.from(resolve(report, brief, "mb_1")), ["sig-2"]);
  assert.deepEqual(Array.from(resolve(report, { ...brief, id: "mb_old" }, "mb_1")), []);
  assert.deepEqual(Array.from(resolve(report, { ...brief, reportId: "report-old" }, "mb_1")), []);
  assert.deepEqual(Array.from(resolve(report, null, "mb_1")), []);
});

// ---------------------------------------------------------------------------
// Director page consumes delivery=review once under StrictMode
// ---------------------------------------------------------------------------

function createDirectorHarness(options = {}) {
  let params = new URLSearchParams(options.url ?? "delivery=review&chapterId=c1");
  const locationState = { pathname: "/lab/director/n1", hash: options.hash ?? "" };
  const navigations = [];
  const setParamsCalls = [];
  const queries = [];
  const runtime = createHooksRuntime();
  let tree = null;
  const navigate = (to, opts) => {
    navigations.push({ to, opts });
    if (typeof to === "string") {
      const parsed = new URL(to, "http://local");
      params = new URLSearchParams(parsed.search);
      locationState.pathname = parsed.pathname;
      locationState.hash = parsed.hash;
    } else if (to && typeof to === "object") {
      if (to.pathname !== undefined) locationState.pathname = to.pathname;
      if (to.hash !== undefined) locationState.hash = to.hash;
      if (to.search !== undefined) params = new URLSearchParams(String(to.search).replace(/^\?/, ""));
    }
    runtime.markChanged();
  };
  const setParams = (next, opts) => {
    setParamsCalls.push({ next, opts });
    const updated = new URLSearchParams(typeof next === "function" ? next(params) : next);
    if (updated.toString() !== params.toString()) {
      params = updated;
      runtime.markChanged();
    }
  };
  const book = options.book ?? {
    novel: { id: "n1", title: "测试书", directorVersion: "v2" },
    revision: { directorVersion: "v2", workspaceRevision: 1 },
    chapters: [],
    materials: {},
    planning: undefined,
    outlineBinding: null,
    reviewContexts: [],
    bookCompletion: {
      status: "completed",
      completedChapters: 3,
      targetChapters: 3,
      firstChapterId: null,
      finalReviewRoute: "/lab/director/n1?delivery=review",
    },
  };
  const emptyQuery = { data: undefined, isError: false, isLoading: false, isPending: false, dataUpdatedAt: 0, refetch: async () => {} };
  const oneShot = loadTs("src/lib/oneShotUrlParams.ts", {
    react: runtime.React,
    "react-router-dom": {
      useLocation: () => ({ pathname: locationState.pathname, hash: locationState.hash, search: params.toString() ? `?${params.toString()}` : "" }),
      useNavigate: () => navigate,
    },
  });
  const modules = {
    react: runtime.React,
    "react-router-dom": {
      Link: "Link",
      useParams: () => ({ novelId: "n1" }),
      useSearchParams: () => [params, setParams],
      useLocation: () => ({
        pathname: locationState.pathname,
        search: params.toString() ? `?${params.toString()}` : "",
        hash: locationState.hash,
        state: null,
      }),
      useNavigate: () => navigate,
    },
    "@tanstack/react-query": {
      useQuery: (queryOptions) => {
        queries.push(queryOptions);
        if (queryOptions.queryKey[0] === "directorBookWorkspace") {
          return {
            data: book ? { success: true, data: book } : undefined,
            isError: false,
            isLoading: false,
            isPending: false,
            dataUpdatedAt: 0,
            refetch: async () => {},
          };
        }
        return emptyQuery;
      },
      useQueryClient: () => ({
        getQueryData: () => undefined,
        setQueryData: () => {},
        invalidateQueries: async () => {},
        refetchQueries: async () => {},
      }),
    },
    "@/i18n": {
      i18n: { t: (key) => key, resolvedLanguage: "zh-CN" },
      useTranslation: () => {},
      toUiText: (value) => String(value),
    },
    "@/components/i18n/LocalizedText": { default: "UiText" },
    "@/api/directorNext": new Proxy({}, { get: (_, name) => async () => ({ success: true, data: undefined, name: String(name) }) }),
    "@/api/novel": { updateNovelSecondDraftSession: async () => ({ success: true }) },
    "@/store/llmStore": { useLLMStore: () => ({ provider: "", model: "", temperature: 0 }) },
    "./polling": { directorPollInterval: () => 0, resolveDirectorSummaryPollInterval: 0 },
    "@/api/queryKeys": {
      queryKeys: {
        directorNext: {
          summary: (id) => ["directorNext", "summary", id],
          detail: (id) => ["directorNext", "detail", id],
        },
      },
    },
    "@/components/ui/button": { Button: "Button" },
    "@/components/directorNext/DirectorPanel": {
      default: "DirectorPanel",
      canLaunchDirectorRun: () => false,
      resolveReplanNavigation: () => ({ target: null, clear: false }),
    },
    "@/components/directorNext/DirectorBadge": { default: "DirectorBadge" },
    "@/components/outlines/OutlineBookSource": { OutlineBookSource: "OutlineBookSource" },
    "@/components/outlines/OutlineWritingControls": { default: "OutlineWritingControls" },
    "@/components/directorNext/DirectorStart": { default: "DirectorStart" },
    "@/components/layout/resizableWorkspace": { ResizableWorkspace: "ResizableWorkspace" },
    "./preview": { previewStates: [], previewTimeline: [], previewView: () => ({}) },
    "./workspace": { NovelWorkspace: "NovelWorkspace", previewBook: {}, resolveSavedReview: () => null },
    "./workspace/assets/bookOverviewSummary": { formatBookHeaderSummary: () => "" },
    "./generation": {
      useGenerationFollow: () => ({ enabled: false, setEnabled: () => {}, snapshot: null, disconnected: false }),
      useWorkspaceActivity: () => {},
    },
    "@/components/directorVersion/DirectorVersionControl": { default: "DirectorVersionControl" },
    "lucide-react": new Proxy({}, { get: (_, name) => String(name) }),
    "./components/ActionTooltip": { ActionTooltip: "ActionTooltip" },
    "./components/DirectorHeaderTools": { DirectorHeaderTools: "DirectorHeaderTools" },
    "./workspace/editing": {
      DirectorChapterEditor: "DirectorChapterEditor",
      DirectorChapterPlanEditor: "DirectorChapterPlanEditor",
      DirectorReviewAssetEditor: "DirectorReviewAssetEditor",
    },
    "./workspace/bookEditAgent": { BookEditAgentDrawer: "BookEditAgentDrawer" },
    "./workspace/history/BookHistoryDialog": { BookHistoryDialog: "BookHistoryDialog" },
    "./workspace/batchSummary": {
      BatchStageSummaryDialog: "BatchStageSummaryDialog",
      applySideBySideDrawerElementStyles: () => {},
      computeSideBySideDrawerGeometry: () => ({ bookEditWidth: 0, stageSummaryWidth: 0 }),
      readSavedBookEditDrawerWidth: () => 0,
      readSavedStageSummaryDrawerWidth: () => 0,
      setDrawerElementsResizing: () => {},
    },
    "./workspace/finalReview/FinalReviewDialog": { FinalReviewDialog: "FinalReviewDialog" },
    "@/pages/novels/components/NovelBookDeliveryActions": { default: "NovelBookDeliveryActions" },
    "@/components/ui/toast": { toast: { success() {}, error() {}, info() {} } },
    "@ai-novel/shared/types/director/workspaceStatus": { hasChapterProse: (chapter) => Boolean(chapter?.content) },
    "./workspace/workspaceFocus": { describeWorkspaceFocus: () => null, withFocusSelection: (value) => value },
    "./workspace/session": { loadBookSessionFromStorage: () => null },
    "./workspace/chapterProseLoader": {
      mergeLoadedChapterIntoWorkspace: (workspace) => workspace,
      mergeWorkspaceWithCachedProse: (_cached, fresh) => fresh,
    },
    "@/pages/outlines/openBook/model": { nextUnwrittenChapter: () => 1 },
    "@/lib/legacyTaskUrlParams": { stripLegacyTaskUrlParams },
    "@/lib/oneShotUrlParams": oneShot,
  };
  const exports = loadTs("src/pages/directorNext/DirectorNovelPage.tsx", modules);
  function settle({ strict = false } = {}) {
    for (let attempt = 0; attempt < 12; attempt++) {
      runtime.resetChanged();
      runtime.setCursor(0);
      tree = exports.default({});
      const queued = runtime.takeEffects();
      for (const fn of queued) {
        fn();
        if (strict && attempt === 0) fn();
      }
      if (!runtime.isChanged()) return;
    }
    assert.fail("DirectorNovelPage effects did not settle");
  }
  settle({ strict: options.strict ?? false });
  return {
    settle,
    get params() { return params; },
    navigations,
    setParamsCalls,
    queries,
    findByType: (type) => collectNodes((node) => node.type === type, tree)[0] ?? null,
  };
}

test("director page consumes delivery=review once under StrictMode, keeps chapterId and hash, and does not reopen after refresh", () => {
  const h = createDirectorHarness({
    url: "delivery=review&chapterId=c1",
    hash: "#final-review",
    strict: true,
  });
  assert.equal(h.params.get("delivery"), null);
  assert.equal(h.params.get("chapterId"), "c1");
  assert.ok(h.findByType("FinalReviewDialog"), "final review dialog stays open after StrictMode effect replay");
  assert.ok(h.navigations.length >= 1);
  for (const call of h.navigations) {
    assert.deepEqual(plain(call.opts), { replace: true });
    assert.deepEqual(plain(call.to), {
      pathname: "/lab/director/n1",
      search: "?chapterId=c1",
      hash: "#final-review",
    });
  }
  const dialog = h.findByType("FinalReviewDialog");
  dialog.props.onClose();
  h.settle();
  assert.equal(h.findByType("FinalReviewDialog"), null);
  assert.equal(h.params.get("chapterId"), "c1");

  const refreshed = createDirectorHarness({
    url: `chapterId=c1&${h.params.toString()}`,
    hash: "#final-review",
  });
  assert.equal(refreshed.params.get("delivery"), null);
  assert.equal(refreshed.params.get("chapterId"), "c1");
  assert.equal(refreshed.findByType("FinalReviewDialog"), null);
});

test("director page opens final review from the button without persisting delivery in the URL", () => {
  const h = createDirectorHarness({ url: "chapterId=c1", hash: "#top" });
  assert.equal(h.findByType("FinalReviewDialog"), null);
  const actions = h.findByType("NovelBookDeliveryActions");
  assert.ok(actions && typeof actions.props.onFinalReview === "function");
  actions.props.onFinalReview();
  h.settle();
  assert.ok(h.findByType("FinalReviewDialog"));
  assert.equal(h.params.get("delivery"), null);
  assert.equal(h.params.get("chapterId"), "c1");
  assert.equal(h.navigations.length, 0);
});

test("director page ignores non-review delivery values", () => {
  const h = createDirectorHarness({ url: "delivery=draft&chapterId=c1", strict: true });
  assert.equal(h.params.get("delivery"), "draft");
  assert.equal(h.params.get("chapterId"), "c1");
  assert.equal(h.findByType("FinalReviewDialog"), null);
  assert.equal(h.navigations.length, 0);
});

// ---------------------------------------------------------------------------
// Book opening consumes one-shot reference params only after a successful send
// ---------------------------------------------------------------------------

function createBookOpeningHarness(options = {}) {
  let params = new URLSearchParams(options.url ?? "sessionId=A");
  const locationState = { pathname: "/novels/opening-chat", hash: options.hash ?? "" };
  const navigations = [];
  const effects = [];
  const mutations = [];
  const pending = [];
  const sent = [];
  const frames = new Map();
  let activeSessionKey = null;
  let frame = { values: [], deps: [] };
  let cursor = 0;
  let changed = false;
  let tree = null;
  const navigate = (to, opts) => {
    navigations.push({ to, opts });
    if (typeof to === "string") {
      const parsed = new URL(to, "http://local");
      params = new URLSearchParams(parsed.search);
      locationState.pathname = parsed.pathname;
      locationState.hash = parsed.hash;
    } else if (to && typeof to === "object") {
      if (to.pathname !== undefined) locationState.pathname = to.pathname;
      if (to.hash !== undefined) locationState.hash = to.hash;
      if (to.search !== undefined) params = new URLSearchParams(String(to.search).replace(/^\?/, ""));
    }
    changed = true;
  };
  const setSearchParams = (next, opts) => {
    const updated = new URLSearchParams(typeof next === "function" ? next(params) : next);
    if (updated.toString() !== params.toString()) {
      params = updated;
      changed = true;
    }
  };
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState(initial) {
      const target = frame;
      const index = cursor++;
      if (!(index in target.values)) target.values[index] = typeof initial === "function" ? initial() : initial;
      return [target.values[index], (value) => {
        const next = typeof value === "function" ? value(target.values[index]) : value;
        if (!Object.is(next, target.values[index])) {
          target.values[index] = next;
          changed = true;
        }
      }];
    },
    useRef(initial) {
      const index = cursor++;
      return (frame.values[index] ??= { current: initial });
    },
    useMemo(fn) {
      cursor++;
      return fn();
    },
    useEffect(fn, deps) {
      const index = cursor++;
      const previous = frame.deps[index];
      if (!previous || deps.some((value, i) => !Object.is(value, previous[i]))) {
        frame.deps[index] = deps;
        effects.push(fn);
      }
    },
  };
  const brief = {
    workingTitle: "A",
    logline: "Story A",
    referenceBookAnalysisId: "ref-A",
    referenceBookTitle: "Book A",
    referenceClosenessMode: "same_genre_skeleton",
    referenceCarryoverSummary: "Old A plan",
  };
  const sessions = {
    A: { brief, turns: [], readyToLaunch: true },
    B: { brief: { ...brief, workingTitle: "B", referenceBookAnalysisId: null, referenceBookTitle: "", referenceClosenessMode: null }, turns: [] },
  };
  const oneShot = loadTs("src/lib/oneShotUrlParams.ts", {
    react: React,
    "react-router-dom": {
      useLocation: () => ({ ...locationState, search: params.toString() ? `?${params.toString()}` : "", state: null }),
      useNavigate: () => navigate,
    },
  });
  const modules = {
    react: React,
    "react-router-dom": {
      Link: "Link",
      useLocation: () => ({ ...locationState, search: params.toString() ? `?${params.toString()}` : "", state: null }),
      useNavigate: () => navigate,
      useSearchParams: () => [params, setSearchParams],
    },
    "@tanstack/react-query": {
      useQueryClient: () => ({ invalidateQueries: async () => {} }),
      useQuery: ({ queryKey }) => ({
        isPending: false,
        data: queryKey[0] === "director-book-opening-sessions"
          ? [
            { sessionId: "A", title: "A", readyToLaunch: true, launchedNovelId: null },
            { sessionId: "B", title: "B", readyToLaunch: false, launchedNovelId: null },
          ]
          : queryKey[0] === "director-book-opening-session"
            ? sessions[queryKey[1]]
            : queryKey[0] === "assistant-vision-capability"
              ? null
              : { data: [{ id: "ref-A", documentTitle: "Book A" }, { id: "ref-B", documentTitle: "Book B" }] },
      }),
      useMutation: (mutationOptions) => {
        mutations.push(mutationOptions);
        return {
          isPending: false,
          mutate: (input) => {
            Promise.resolve()
              .then(() => mutationOptions.mutationFn(input))
              .then((data) => mutationOptions.onSuccess?.(data), (error) => mutationOptions.onError?.(error))
              .finally(() => mutationOptions.onSettled?.());
          },
        };
      },
    },
    "@/i18n": { useTranslation: () => {}, getLocale: () => "en", i18n: { t: (key) => key, resolvedLanguage: "en" } },
    "@/api/bookAnalysis": {},
    "@/api/queryKeys": { queryKeys: { bookAnalysis: { list: (id) => ["analyses", id] } } },
    "@/api/directorBookOpeningAgent": {
      sendBookOpeningMessage: async (id, input) => {
        sent.push({ id, input });
        return options.sendFails
          ? { success: false, error: "send failed" }
          : { success: true, data: { turnId: "new-turn" } };
      },
      launchBookOpeningSession: async () => ({ success: true, data: { title: "Novel", route: "/director" } }),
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
    "@/components/agentConversation/AgentThinking": { AgentThinking: "AgentThinking" },
    "@/components/common/MarkdownViewer": { default: "MarkdownViewer" },
    "@/components/onboarding/CreationSetupContext": { useCreationSetup: () => ({ requireCreationSetup: () => true }) },
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/toast": { toast: { success() {}, error() {} } },
    "@/store/llmStore": { useLLMStore: (selector) => selector({ provider: "", model: "", temperature: 0.7 }) },
    "./BookOpeningBriefPanel": { BookOpeningBriefPanel: "BriefPanel" },
    "./BookOpeningTrialDialog": { BookOpeningTrialDialog: "TrialDialog" },
    "@/lib/oneShotUrlParams": oneShot,
    "lucide-react": new Proxy({}, { get: (_, name) => String(name) }),
  };
  const exports = loadTs("src/pages/directorNext/openingAgent/BookOpeningAgentPage.tsx", modules);
  function invoke(component, props, key) {
    frame = frames.get(key) ?? { values: [], deps: [] };
    frames.set(key, frame);
    cursor = 0;
    return component(props);
  }
  function render() {
    for (let attempt = 0; attempt < 12; attempt++) {
      changed = false;
      mutations.length = 0;
      const root = invoke(exports.default, {}, "root");
      if (activeSessionKey !== root.props.key) {
        frames.delete(`session:${activeSessionKey}`);
        activeSessionKey = root.props.key;
      }
      tree = typeof root.type === "function"
        ? invoke(root.type, root.props, `session:${root.props.key}`)
        : root;
      while (effects.length) effects.shift()();
      if (!changed) return;
    }
    assert.fail("BookOpeningAgentPage effects did not settle");
  }
  render();
  return {
    get params() { return params; },
    get location() { return locationState; },
    sent,
    navigations,
    render,
    async send() {
      const mutation = mutations[0];
      assert.ok(mutation, "send mutation is registered");
      try {
        const data = await mutation.mutationFn("Continue");
        mutation.onSuccess?.(data);
      } catch (error) {
        mutation.onError?.(error);
      }
      await mutation.onSettled?.();
      render();
    },
  };
}

test("book opening consumes referenceBookAnalysisId and closeness only after a successful send", async () => {
  const h = createBookOpeningHarness({
    url: "sessionId=A&referenceBookAnalysisId=ref-B&closeness=structure_only",
    hash: "#chat",
  });
  assert.equal(h.params.get("sessionId"), "A");
  assert.equal(h.params.get("referenceBookAnalysisId"), "ref-B");
  assert.equal(h.params.get("closeness"), "structure_only");
  await h.send();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].id, "A");
  assert.equal(h.sent[0].input.referenceBookAnalysisId, "ref-B");
  assert.equal(h.sent[0].input.referenceClosenessMode, "structure_only");
  assert.equal(h.params.get("referenceBookAnalysisId"), null);
  assert.equal(h.params.get("closeness"), null);
  assert.equal(h.params.get("sessionId"), "A");
  assert.equal(h.location.hash, "#chat");
  assert.ok(h.navigations.length >= 1);
  for (const call of h.navigations) {
    assert.deepEqual(plain(call.opts), { replace: true });
    assert.deepEqual(plain(call.to), {
      pathname: "/novels/opening-chat",
      search: "?sessionId=A",
      hash: "#chat",
    });
  }
});

test("book opening keeps reference params when send fails and leaves unrelated params alone", async () => {
  const failed = createBookOpeningHarness({
    url: "sessionId=A&referenceBookAnalysisId=ref-B&closeness=structure_only",
    sendFails: true,
  });
  await failed.send();
  assert.equal(failed.params.get("referenceBookAnalysisId"), "ref-B");
  assert.equal(failed.params.get("closeness"), "structure_only");
  assert.equal(failed.params.get("sessionId"), "A");
  assert.equal(failed.navigations.length, 0);

  const plain = createBookOpeningHarness({ url: "sessionId=A&foo=bar" });
  await plain.send();
  assert.equal(plain.params.get("foo"), "bar");
  assert.equal(plain.params.get("sessionId"), "A");
});
