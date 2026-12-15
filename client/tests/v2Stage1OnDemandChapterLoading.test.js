import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

let mod;
let bundlePath;

test.before(async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  bundlePath = path.join(root, "tests", `.v2-stage1-t06-on-demand-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: {
      resolveDir: root,
      loader: "ts",
      contents: `
export {
  hasChapterProse,
  isChapterContentUnloaded,
} from '@ai-novel/shared/types/director/workspaceStatus';
export {
  hasChapterSummaryMetadataChanged,
  isChapterProseResponseStaleForVersion,
  mergeLoadedChapterIntoWorkspace,
  mergeWorkspaceWithCachedProse,
  shouldApplyChapterProseResponse,
  shouldHydrateChapterEdition,
} from './src/pages/directorNext/workspace/chapterProseLoader';
export {
  findLatestReadableChapter,
  readableChapter,
  resolveSelection,
} from './src/pages/directorNext/workspace/model';
export { resolveWorkspaceChapterProvenance } from './src/pages/directorNext/workspace/chapterProvenance';
export { useWorkspaceChapterProse } from './src/pages/directorNext/workspace/useWorkspaceChapterProse';
`,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    outfile: bundlePath,
    alias: { "@": path.join(root, "src") },
    define: { "import.meta.env": "{}" },
    logLevel: "silent",
  });
  mod = await import(pathToFileURL(bundlePath).href);
});

test.after(() => {
  if (bundlePath && fs.existsSync(bundlePath)) {
    fs.unlinkSync(bundlePath);
  }
});

function makeChapter(overrides = {}) {
  return {
    id: "ch-1",
    order: 1,
    title: "第一章",
    content: null,
    hasContent: true,
    contentAvailability: "unloaded",
    contentHash: null,
    contentVersion: "ver-1",
    status: "completed",
    qualityDebt: null,
    wordCount: 3000,
    updatedAt: "2026-12-15T06:00:00.000Z",
    authorProvenance: "ai_generated",
    humanEditedAt: null,
    ...overrides,
  };
}

function makeWorkspace(chapters, manuscriptId = null) {
  return {
    proseMode: "summary",
    novel: {
      id: "novel-1",
      title: "千章长篇测试",
      estimatedChapterCount: 2000,
      directorVersion: "v2",
      directorEpoch: 0,
      activeManuscriptProjectId: manuscriptId,
      worldId: null,
    },
    revision: {
      novelId: "novel-1",
      directorVersion: "v2",
      directorEpoch: 0,
      activeManuscriptProjectId: manuscriptId,
      worldId: null,
      workspaceRevision: "rev-1",
      chaptersRevision: "ch-rev-1",
      planningRevision: "plan-rev-1",
      materialsRevision: "mat-rev-1",
      reviewRevision: "rev-rev-1",
      chapterCount: chapters.length,
      writtenChapterCount: chapters.filter((c) => c.hasContent).length,
      totalWordCount: chapters.reduce((sum, c) => sum + c.wordCount, 0),
      directorStatus: null,
      activeRunId: null,
    },
    chapters,
    materials: {
      description: null,
      characterCount: 0,
      volumeCount: 0,
      openQualityDebtCount: 0,
      story: {},
      world: null,
      characters: [],
      volumes: [],
    },
  };
}

test("T06 race guard blocks delayed responses after chapter switch, book switch, or manuscript switch", () => {
  const { shouldApplyChapterProseResponse, mergeLoadedChapterIntoWorkspace } = mod;

  // User clicked Ch 800 (seq 1), then quickly switched to Ch 801 (seq 2); seq 1 resolves late
  const staleBySeq = shouldApplyChapterProseResponse(
    {
      activeRequestSeq: 2,
      novelId: "novel-1",
      activeManuscriptProjectId: null,
      selectedChapterId: "ch-801",
    },
    {
      requestSeq: 1,
      novelId: "novel-1",
      expectedManuscriptProjectId: null,
      chapterId: "ch-800",
      responseManuscriptProjectId: null,
    },
  );
  assert.deepEqual(staleBySeq, { applyToCache: false, reason: "stale_request" });

  // Same seq, but user navigated to another book
  const bookChanged = shouldApplyChapterProseResponse(
    {
      activeRequestSeq: 2,
      novelId: "novel-2",
      activeManuscriptProjectId: null,
      selectedChapterId: "ch-801",
    },
    {
      requestSeq: 2,
      novelId: "novel-1",
      expectedManuscriptProjectId: null,
      chapterId: "ch-801",
      responseManuscriptProjectId: null,
    },
  );
  assert.deepEqual(bookChanged, { applyToCache: false, reason: "novel_changed" });

  // Manuscript switched on server before response landed
  const manuscriptChanged = shouldApplyChapterProseResponse(
    {
      activeRequestSeq: 3,
      novelId: "novel-1",
      activeManuscriptProjectId: "ms-2",
      selectedChapterId: "ch-801",
    },
    {
      requestSeq: 3,
      novelId: "novel-1",
      expectedManuscriptProjectId: "ms-2",
      chapterId: "ch-801",
      responseManuscriptProjectId: "ms-1",
    },
  );
  assert.deepEqual(manuscriptChanged, { applyToCache: false, reason: "manuscript_changed" });

  // Exact match succeeds
  const ok = shouldApplyChapterProseResponse(
    {
      activeRequestSeq: 4,
      novelId: "novel-1",
      activeManuscriptProjectId: "ms-2",
      selectedChapterId: "ch-801",
    },
    {
      requestSeq: 4,
      novelId: "novel-1",
      expectedManuscriptProjectId: "ms-2",
      chapterId: "ch-801",
      responseManuscriptProjectId: "ms-2",
    },
  );
  assert.deepEqual(ok, { applyToCache: true, reason: "ok" });

  // mergeLoadedChapterIntoWorkspace also refuses cross-manuscript payload
  const ws = makeWorkspace([makeChapter({ id: "ch-801", order: 801 })], "ms-2");
  const untouched = mergeLoadedChapterIntoWorkspace(ws, {
    ...makeChapter({ id: "ch-801", order: 801, content: "旧稿本正文", contentAvailability: "loaded" }),
    activeManuscriptProjectId: "ms-1",
  });
  assert.equal(untouched, ws);
  assert.equal(untouched.chapters[0].content, null);
});

test("T06 same-chapter version guard blocks delayed older prose from overwriting a newer cached chapter version", () => {
  const { shouldApplyChapterProseResponse, mergeLoadedChapterIntoWorkspace } = mod;

  // Scenario:
  // 1. Client started fetching Ch 1 (T1 = 06:00:00Z).
  // 2. Background update landed; workspace delta updated Ch 1 slot to T2 = 06:05:00Z (unloaded, 3400 chars).
  // 3. Delayed T1 prose response arrives.
  const guardDecision = shouldApplyChapterProseResponse(
    {
      activeRequestSeq: 1,
      novelId: "novel-1",
      activeManuscriptProjectId: null,
      selectedChapterId: "ch-1",
      selectedChapterUpdatedAt: "2026-12-15T06:05:00.000Z",
      selectedChapterWordCount: 3400,
    },
    {
      requestSeq: 1,
      novelId: "novel-1",
      expectedManuscriptProjectId: null,
      chapterId: "ch-1",
      responseManuscriptProjectId: null,
      responseUpdatedAt: "2026-12-15T06:00:00.000Z",
      responseWordCount: 3000,
    },
  );
  assert.deepEqual(guardDecision, { applyToCache: false, reason: "stale_version" });

  // Cache merge itself also refuses to overwrite a newer chapter slot with older prose
  const wsWithNewerSummary = makeWorkspace([
    makeChapter({
      id: "ch-1",
      order: 1,
      content: null,
      contentAvailability: "unloaded",
      updatedAt: "2026-12-15T06:05:00.000Z",
      wordCount: 3400,
      contentVersion: "ver-2",
    }),
  ]);
  const afterStaleResponse = mergeLoadedChapterIntoWorkspace(wsWithNewerSummary, {
    ...makeChapter({
      id: "ch-1",
      order: 1,
      content: "旧版本 T1 正文，绝不能回写！",
      contentAvailability: "loaded",
      updatedAt: "2026-12-15T06:00:00.000Z",
      wordCount: 3000,
      contentVersion: "ver-1",
    }),
    activeManuscriptProjectId: null,
  });
  assert.equal(afterStaleResponse, wsWithNewerSummary);
  assert.equal(afterStaleResponse.chapters[0].content, null);
  assert.equal(afterStaleResponse.chapters[0].contentAvailability, "unloaded");
  assert.equal(afterStaleResponse.chapters[0].updatedAt, "2026-12-15T06:05:00.000Z");

  // Fresh T2 prose response IS accepted cleanly
  const afterFreshResponse = mergeLoadedChapterIntoWorkspace(wsWithNewerSummary, {
    ...makeChapter({
      id: "ch-1",
      order: 1,
      content: "最新版本 T2 正文。",
      contentAvailability: "loaded",
      updatedAt: "2026-12-15T06:05:00.000Z",
      wordCount: 3400,
      contentVersion: "ver-2",
    }),
    activeManuscriptProjectId: null,
  });
  assert.equal(afterFreshResponse.chapters[0].content, "最新版本 T2 正文。");
  assert.equal(afterFreshResponse.chapters[0].contentAvailability, "loaded");
});

test("T06 edition hydration protects active inline edits and silently hydrates unloaded chapters", () => {
  const { shouldHydrateChapterEdition } = mod;

  const unloaded = makeChapter({ id: "ch-800", order: 800, content: null, contentAvailability: "unloaded" });
  const loaded = makeChapter({ id: "ch-800", order: 800, content: "第800章完整正文。", contentAvailability: "loaded" });
  const serverUpdated = makeChapter({
    id: "ch-800",
    order: 800,
    content: "后台更新后的第800章。",
    contentAvailability: "loaded",
    updatedAt: "2026-12-15T06:05:00.000Z",
  });

  // Unloaded -> loaded while reading silently hydrates
  assert.deepEqual(
    shouldHydrateChapterEdition({
      currentEdition: unloaded,
      incomingChapter: loaded,
      isEditing: false,
      followGeneration: false,
    }),
    { hydrate: true, reason: "unloaded_hydrated" },
  );

  // Active inline editing is NEVER overwritten
  assert.deepEqual(
    shouldHydrateChapterEdition({
      currentEdition: loaded,
      incomingChapter: serverUpdated,
      isEditing: true,
      followGeneration: true,
    }),
    { hydrate: false, reason: "editing" },
  );

  // Already-loaded chapter receiving background save keeps opened edition (shows non-intrusive notice instead)
  assert.deepEqual(
    shouldHydrateChapterEdition({
      currentEdition: loaded,
      incomingChapter: serverUpdated,
      isEditing: false,
      followGeneration: false,
    }),
    { hydrate: false, reason: "keep_opened_edition" },
  );
});

test("T06 delta cache merge preserves unchanged loaded prose and invalidates changed chapters or manuscripts", () => {
  const { mergeWorkspaceWithCachedProse, mergeLoadedChapterIntoWorkspace } = mod;

  const ch1Loaded = makeChapter({
    id: "ch-1",
    order: 1,
    content: "第一章已缓存正文。",
    contentAvailability: "loaded",
    contentHash: "hash-1",
    contentVersion: "cv-1",
  });
  const ch2Loaded = makeChapter({
    id: "ch-2",
    order: 2,
    content: "第二章旧正文。",
    contentAvailability: "loaded",
    contentHash: "hash-2",
    contentVersion: "cv-2",
  });

  const previous = {
    ...makeWorkspace([ch1Loaded, ch2Loaded]),
    executionPlans: [
      {
        id: "ch-1",
        order: 1,
        title: "第一章",
        taskSheet: "第一章执行任务单",
        sceneCards: "场景一",
        targetWordCount: 3000,
        mustAvoid: null,
      },
      {
        id: "ch-2",
        order: 2,
        title: "第二章",
        taskSheet: "第二章旧任务单",
        sceneCards: null,
        targetWordCount: 3000,
        mustAvoid: null,
      },
    ],
  };

  // Delta refresh arrives in summary mode: ch1 unchanged, ch2 updatedAt changed, ch3 newly written
  const incoming = {
    ...makeWorkspace([
      makeChapter({ id: "ch-1", order: 1, content: null, contentAvailability: "unloaded" }),
      makeChapter({
        id: "ch-2",
        order: 2,
        content: null,
        contentAvailability: "unloaded",
        updatedAt: "2026-12-15T06:10:00.000Z",
        wordCount: 3450,
      }),
      makeChapter({ id: "ch-3", order: 3, content: null, contentAvailability: "unloaded" }),
    ]),
    executionPlans: [],
  };

  const merged = mergeWorkspaceWithCachedProse(previous, incoming);
  assert.equal(merged.chapters[0].contentAvailability, "loaded");
  assert.equal(merged.chapters[0].content, "第一章已缓存正文。");
  assert.deepEqual(
    merged.executionPlans?.map((item) => item.id),
    ["ch-1"],
  );
  assert.equal(merged.chapters[1].contentAvailability, "unloaded");
  assert.equal(merged.chapters[1].content, null);
  assert.equal(merged.chapters[2].contentAvailability, "unloaded");

  // Single chapter fetch updates ONLY ch-2
  const afterCh2Fetch = mergeLoadedChapterIntoWorkspace(merged, {
    ...makeChapter({
      id: "ch-2",
      order: 2,
      content: "第二章最新正文。",
      contentAvailability: "loaded",
      updatedAt: "2026-12-15T06:10:00.000Z",
      wordCount: 3450,
    }),
    activeManuscriptProjectId: null,
  });
  assert.equal(afterCh2Fetch.chapters[0].content, "第一章已缓存正文。");
  assert.equal(afterCh2Fetch.chapters[1].content, "第二章最新正文。");
  assert.equal(afterCh2Fetch.chapters[2].content, null);

  // Manuscript change drops all previously cached prose
  const differentManuscript = makeWorkspace(
    [makeChapter({ id: "ch-1", order: 1, content: null, contentAvailability: "unloaded" })],
    "ms-new",
  );
  const mergedAcrossMs = mergeWorkspaceWithCachedProse(previous, differentManuscript);
  assert.equal(mergedAcrossMs.chapters[0].contentAvailability, "unloaded");
  assert.equal(mergedAcrossMs.chapters[0].content, null);
});

test("T06 workspace helpers never misclassify unloaded written chapters as empty", () => {
  const {
    readableChapter,
    findLatestReadableChapter,
    resolveSelection,
    resolveWorkspaceChapterProvenance,
  } = mod;

  const emptyCh = makeChapter({
    id: "ch-1",
    order: 1,
    content: null,
    hasContent: false,
    contentAvailability: "empty",
    wordCount: 0,
  });
  const unloadedWrittenCh = makeChapter({
    id: "ch-2",
    order: 2,
    content: null,
    hasContent: true,
    contentAvailability: "unloaded",
    wordCount: 2800,
    authorProvenance: "human_edited",
  });

  assert.equal(readableChapter(emptyCh), false);
  assert.equal(readableChapter(unloadedWrittenCh), true);
  assert.equal(findLatestReadableChapter([emptyCh, unloadedWrittenCh])?.id, "ch-2");
  assert.equal(resolveWorkspaceChapterProvenance(unloadedWrittenCh), "human_edited");
  assert.equal(resolveWorkspaceChapterProvenance(emptyCh), null);

  const ws = makeWorkspace([emptyCh, unloadedWrittenCh]);
  assert.deepEqual(resolveSelection(null, ws), { kind: "chapter", id: "ch-2" });
});

test("T06 hook regression (#426 P2): stale_version on active request ends loading with retry error while delayed stale response never clears newer request loading", async () => {
  const { useWorkspaceChapterProse } = mod;
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");

  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "http://localhost/" });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const newerSummaryChapter = makeChapter({
    id: "ch-stale-repro",
    order: 12,
    title: "第十二章",
    content: null,
    contentAvailability: "unloaded",
    updatedAt: "2026-12-15T10:05:00.000Z",
    wordCount: 3400,
    contentVersion: "ver-12-new",
  });
  const olderStalePayload = {
    ...makeChapter({
      id: "ch-stale-repro",
      order: 12,
      title: "第十二章",
      content: "旧版本正文，绝不能写入缓存。",
      contentAvailability: "loaded",
      updatedAt: "2026-12-15T10:00:00.000Z",
      wordCount: 3000,
      contentVersion: "ver-12-old",
    }),
    activeManuscriptProjectId: null,
  };
  const freshPayload = {
    ...makeChapter({
      id: "ch-stale-repro",
      order: 12,
      title: "第十二章",
      content: "最新版本的完整正文。",
      contentAvailability: "loaded",
      updatedAt: "2026-12-15T10:05:00.000Z",
      wordCount: 3400,
      contentVersion: "ver-12-new",
    }),
    activeManuscriptProjectId: null,
  };

  const queryClient = new QueryClient();
  queryClient.setQueryData(["directorBookWorkspace", "novel-1"], {
    success: true,
    data: makeWorkspace([newerSummaryChapter]),
  });

  const pendingResolvers = [];
  let callCount = 0;
  const loadChapterProse = (_novelId, _chapterId, _signal) => {
    callCount += 1;
    return new Promise((resolve) => {
      pendingResolvers.push(resolve);
    });
  };

  let latestState = null;
  function Harness(props) {
    latestState = useWorkspaceChapterProse({
      novelId: "novel-1",
      activeManuscriptProjectId: null,
      chapter: props.chapter,
      preview: false,
      loadChapterProse,
    });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById("root"));
  try {
    // 1. Mount with unloaded newer-version chapter -> triggers 1st request
    await React.act(async () => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(Harness, { chapter: newerSummaryChapter }),
        ),
      );
    });
    assert.equal(callCount, 1);
    assert.equal(latestState.loading, true);
    assert.equal(latestState.error, null);

    // 2. 1st request returns an older updatedAt -> rejected as stale_version
    // Must NOT write stale prose to cache, MUST stop loading, and MUST expose retryable error
    await React.act(async () => {
      pendingResolvers.shift()({ success: true, data: olderStalePayload });
    });
    assert.equal(latestState.loading, false, "Active request rejected as stale_version must stop loading");
    assert.ok(latestState.error, "Active request rejected as stale_version must surface an error for retry UI");
    const cachedAfterStale = queryClient.getQueryData(["directorBookWorkspace", "novel-1"]);
    assert.equal(cachedAfterStale.data.chapters[0].content, null, "Stale prose must never be written to cache");
    assert.equal(cachedAfterStale.data.chapters[0].contentAvailability, "unloaded");

    // 3. Re-rendering with the same chapter version does not get stuck in loading=true
    await React.act(async () => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(Harness, { chapter: { ...newerSummaryChapter } }),
        ),
      );
    });
    assert.equal(latestState.loading, false);
    assert.ok(latestState.error);

    // 4. Author triggers retry (req #2), then immediately triggers another retry (req #3).
    // If delayed req #2 resolves late with stale_version, it MUST NOT clear req #3's loading state!
    let retry2Promise;
    let retry3Promise;
    await React.act(async () => {
      retry2Promise = latestState.reloadChapterProse("ch-stale-repro");
    });
    assert.equal(callCount, 2);
    assert.equal(latestState.loading, true);
    assert.equal(latestState.error, null);

    await React.act(async () => {
      retry3Promise = latestState.reloadChapterProse("ch-stale-repro");
    });
    assert.equal(callCount, 3);
    assert.equal(latestState.loading, true);

    const resolveReq2 = pendingResolvers.shift();
    const resolveReq3 = pendingResolvers.shift();
    await React.act(async () => {
      resolveReq2({ success: true, data: olderStalePayload });
      await retry2Promise;
    });
    assert.equal(latestState.loading, true, "Superseded late response must never clear newer request loading state");
    assert.equal(latestState.error, null, "Superseded late response must not set an error over an active retry");

    // 5. Latest retry (req #3) resolves with fresh prose -> writes cache and ends loading cleanly
    await React.act(async () => {
      resolveReq3({ success: true, data: freshPayload });
      await retry3Promise;
    });
    assert.equal(latestState.loading, false);
    assert.equal(latestState.error, null);
    const cachedAfterFresh = queryClient.getQueryData(["directorBookWorkspace", "novel-1"]);
    assert.equal(cachedAfterFresh.data.chapters[0].content, "最新版本的完整正文。");
    assert.equal(cachedAfterFresh.data.chapters[0].contentAvailability, "loaded");
  } finally {
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    Object.defineProperty(globalThis, "navigator", { value: prev.navigator, configurable: true });
    globalThis.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
  }
});
