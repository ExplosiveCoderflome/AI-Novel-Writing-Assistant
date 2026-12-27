import test from "node:test";
import assert from "node:assert/strict";
import fs, { readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

const read = (rel) => readFileSync(new URL("../src/" + rel, import.meta.url), "utf8");

test("A4: extractedDraftStorage manages independent extracted drafts and isolates Demo visitor namespaces", async () => {
  const clientRoot = fileURLToPath(new URL("..", import.meta.url));
  const bundlePath = path.join(clientRoot, "tests", `.extracted-draft-storage-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: clientRoot,
        loader: "ts",
        contents: `
export * from "./src/pages/directorNext/workspace/history/extractedDraftStorage";
export { buildReviewDraftStorageKey } from "./src/pages/directorNext/workspace/editing/reviewDraftStorage";
export { scopedBrowserKey, setDemoVisitorNamespace } from "./src/lib/demoSession";
`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      outfile: bundlePath,
      alias: { "@": path.join(clientRoot, "src") },
      define: { "import.meta.env": "{}" },
      logLevel: "silent",
    });

    const {
      buildExtractedDraftsStorageKey,
      buildReviewDraftStorageKey,
      collectLocalBookDraftLayers,
      listExtractedChapterDrafts,
      removeExtractedChapterDraft,
      saveExtractedChapterDraft,
      scopedBrowserKey,
      setDemoVisitorNamespace,
    } = await import(pathToFileURL(bundlePath).href);

    const storage = createMemoryStorage();
    try {
      setDemoVisitorNamespace("");
      const saved = saveExtractedChapterDraft(
        "novel-a4",
        {
          sourceSnapshotId: "snap-1",
          sourceSnapshotLabel: "里程碑 1",
          sourceSnapshotAt: "2026-12-26T00:00:00.000Z",
          chapterId: "ch-1",
          chapterOrder: 1,
          chapterTitle: "第一章",
          content: "从快照取回的独立草稿正文。",
          chapterExistsInCurrentBook: true,
        },
        storage,
      );
      assert.equal(saved.ok, true);
      assert.equal(listExtractedChapterDrafts("novel-a4", storage).length, 1);

      const layers = collectLocalBookDraftLayers(
        "novel-a4",
        [{ id: "ch-1", order: 1, title: "第一章" }],
        null,
        storage,
      );
      assert.equal(layers.length, 1);
      assert.equal(layers[0].kind, "extracted");
      assert.match(layers[0].content, /独立草稿正文/);

      removeExtractedChapterDraft("novel-a4", saved.draft.id, storage);
      assert.equal(listExtractedChapterDrafts("novel-a4", storage).length, 0);

      // Demo visitor namespace isolation: visitor-a writes extracted & review drafts.
      setDemoVisitorNamespace("visitor-a");
      const visitorAExtractedKey = buildExtractedDraftsStorageKey("novel-demo");
      assert.ok(visitorAExtractedKey.startsWith("demo:visitor-a:"));
      const demoSaved = saveExtractedChapterDraft(
        "novel-demo",
        {
          sourceSnapshotId: "snap-demo",
          sourceSnapshotLabel: "访客 A 存档",
          sourceSnapshotAt: "2026-12-26T00:00:00.000Z",
          chapterId: "ch-1",
          chapterOrder: 1,
          chapterTitle: "第一章",
          content: "访客 A 的取回草稿。",
          chapterExistsInCurrentBook: true,
        },
        storage,
      );
      assert.equal(demoSaved.ok, true);

      const visitorAReviewKey = scopedBrowserKey(buildReviewDraftStorageKey("novel-demo", "final_review"));
      assert.ok(visitorAReviewKey.startsWith("demo:visitor-a:"));
      storage.setItem(
        visitorAReviewKey,
        JSON.stringify({
          schemaVersion: 1,
          novelId: "novel-demo",
          scope: "final_review",
          savedAt: "2026-12-26T01:00:00.000Z",
          selectedChapterId: "ch-1",
          chapterBaselines: { "ch-1": "hash" },
          drafts: { "ch-1": { "1": "访客 A 的审稿草稿。" } },
          messages: {},
        }),
      );

      const visitorALayers = collectLocalBookDraftLayers(
        "novel-demo",
        [{ id: "ch-1", order: 1, title: "第一章" }],
        null,
        storage,
      );
      assert.equal(visitorALayers.length, 2);
      assert.ok(visitorALayers.some((item) => item.kind === "extracted" && item.content.includes("访客 A 的取回草稿")));
      assert.ok(visitorALayers.some((item) => item.kind === "review_draft" && item.content.includes("访客 A 的审稿草稿")));

      // Switching to visitor-b must not see visitor-a's extracted or review drafts.
      setDemoVisitorNamespace("visitor-b");
      assert.equal(listExtractedChapterDrafts("novel-demo", storage).length, 0);
      const visitorBLayers = collectLocalBookDraftLayers(
        "novel-demo",
        [{ id: "ch-1", order: 1, title: "第一章" }],
        null,
        storage,
      );
      assert.equal(visitorBLayers.length, 0);
    } finally {
      setDemoVisitorNamespace("");
    }
  } finally {
    if (fs.existsSync(bundlePath)) fs.unlinkSync(bundlePath);
  }
});

test("A4 & C2 UI contracts: 5 history layers, honest legacy coverage, readiness panel, legacy URL param stripping, and read-only run history", () => {
  const bookHistory = read("pages/directorNext/workspace/history/BookHistoryDialog.tsx");
  for (const tab of ["snapshots", "chapters", "drafts", "plans", "checkpoints"]) {
    assert.match(bookHistory, new RegExp(`id:\\s*"${tab}"`));
  }
  assert.match(bookHistory, /SnapshotRestoreChecklistPanel/);
  assert.match(bookHistory, /SnapshotRestoreGuardModal/);
  assert.match(bookHistory, /saveExtractedChapterDraft/);

  const finalReview = read("pages/directorNext/workspace/finalReview/FinalReviewDialog.tsx");
  assert.match(finalReview, /FinalDeliverySummaryPanel/);
  assert.match(finalReview, /readFinalDeliveryReadiness/);
  assert.match(finalReview, /export-saved-draft/);

  const directorPage = read("pages/directorNext/DirectorNovelPage.tsx");
  assert.match(directorPage, /stripLegacyTaskUrlParams/);
  assert.match(directorPage, /params\.get\("delivery"\)\s*===\s*"review"/);

  const runHistory = read("pages/directorNext/DirectorRunHistoryPage.tsx");
  assert.match(runHistory, /recoveryLocation/);
  assert.doesNotMatch(
    runHistory,
    /useMutation|postDirectorCommand|sendDirectorCommand|\b(?:resume|cancel|archive|replan|approve)\b/i,
  );
  assert.doesNotMatch(runHistory, /onClick=\{[^}]*\bretry\b/i);
});

test("A4 i18n: English locale renders all 16 checklist items, planning versions, and run checkpoints with zero Chinese characters", async () => {
  const clientRoot = fileURLToPath(new URL("..", import.meta.url));
  const bundlePath = path.join(clientRoot, "tests", `.history-i18n-ssr-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  const { nodeStyles } = await import("./support/nodeStyles.js");
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM("<main></main>", { url: "http://localhost/" });
  const restore = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const key of ["HTMLElement", "HTMLInputElement", "Node", "Element", "Event", "CustomEvent", "MutationObserver"]) {
    globals[key] = dom.window[key];
  }
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => (old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  try {
    await build({
      stdin: {
        resolveDir: clientRoot,
        loader: "tsx",
        contents: `
          import React, { act } from "react";
          import { createRoot } from "react-dom/client";
          import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
          import { I18nextProvider } from "react-i18next";
          import { i18n, setLocale } from "@/i18n";
          import { apiClient } from "@/api/client";
          import { SnapshotRestoreChecklistPanel } from "@/pages/directorNext/workspace/history/SnapshotRestoreChecklistPanel";
          import { BookHistoryDialog } from "@/pages/directorNext/workspace/history/BookHistoryDialog";

          const CHECKLIST_ITEMS = [
            { key: "chapter_directory", category: "direct_restore", group: "content", needsRebuild: false, detail: "记录 2 个章节条目", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.chapterDirectoryDirect", params: { count: 2 } } },
            { key: "chapter_titles", category: "direct_restore", group: "content", needsRebuild: false, detail: "记录 2 个章节标题", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.chapterTitlesDirect", params: { count: 2 } } },
            { key: "chapter_prose", category: "direct_restore", group: "content", needsRebuild: false, detail: "记录 1 章非空正文", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.chapterProseDirect", params: { written: 1, empty: 1 } } },
            { key: "planning", category: "no_record", group: "content", needsRebuild: false, detail: "未记录大纲与分卷规划。", legacyCaveat: "早期快照未记录分卷规划", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.planningNone" }, legacyCaveatUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.planningCaveatLegacy" } },
            { key: "characters_and_relations", category: "no_record", group: "content", needsRebuild: false, detail: "不含角色", legacyCaveat: "新旧快照均不包含", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.charactersAndRelationsRestore" }, legacyCaveatUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.charactersAndRelationsCaveat" } },
            { key: "world", category: "no_record", group: "content", needsRebuild: false, detail: "不含世界", legacyCaveat: "仅校验摘要", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.worldChecksumRestore" }, legacyCaveatUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.worldCaveatChecksum" } },
            { key: "events", category: "no_record", group: "content", needsRebuild: false, detail: "不含事件", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.eventsRestore" } },
            { key: "resources", category: "no_record", group: "content", needsRebuild: false, detail: "不含资源", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.resourcesRestore" } },
            { key: "foreshadowing", category: "no_record", group: "content", needsRebuild: false, detail: "不含伏笔", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.foreshadowingRestore" } },
            { key: "preferences", category: "no_record", group: "content", needsRebuild: false, detail: "不含偏好", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.preferencesRestore" } },
            { key: "confirmed_impacts", category: "no_record", group: "content", needsRebuild: false, detail: "不含影响", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.confirmedImpactsRestore" } },
            { key: "search_index", category: "rebuildable", group: "derived", needsRebuild: true, detail: "检索索引需重建", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.searchIndexNeedsRebuild" } },
            { key: "memory", category: "rebuildable", group: "derived", needsRebuild: true, detail: "长期记忆需重建", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.memoryNeedsRebuild" } },
            { key: "voice_evidence", category: "rebuildable", group: "derived", needsRebuild: false, detail: "未命中需重验", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.voiceEvidenceClean" } },
            { key: "chapter_receipts", category: "rebuildable", group: "derived", needsRebuild: true, detail: "需重建回执", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.chapterReceiptsNeedsRebuild" } },
            { key: "final_approval", category: "rebuildable", group: "derived", needsRebuild: false, detail: "无完稿确认", detailUiMessage: { key: "directorNext:historyAndCurve.checklistDetail.finalApprovalNone" } },
          ];

          export async function run() {
            await setLocale("en");
            const historyPayload = {
              novelId: "n-en",
              currentChapterCount: 2,
              historyLayers: { snapshotCount: 1, volumePlanVersionCount: 1, directorRunCount: 2 },
              snapshots: [{
                id: "s-1",
                novelId: "n-en",
                label: "Snapshot v1",
                triggerType: "manual",
                createdAt: "2026-12-26T00:00:00.000Z",
                source: "manual",
                schemaVersion: 1,
                isLegacySnapshot: true,
                scopeNote: "不含角色状态",
                hasOutlineData: false,
                chapterEntryCount: 2,
                coveredChapterCount: 1,
                writtenChapterCount: 1,
                emptyChapterCount: 1,
                hasVolumePlan: false,
                hasOutlineBinding: false,
                hasWorldSliceChecksum: false,
                coveredChapterRange: { from: 1, to: 1 },
                changedChapterCount: 0,
                missingCurrentChapterCount: 0,
                restoreChecklist: CHECKLIST_ITEMS,
                chapters: [{ chapterId: "c-1", chapterOrder: 1, title: "Opening", snapshotLength: 100, currentLength: 100, diffStatus: "same" }],
              }],
              chapterVersionSummaries: [{
                chapterId: "c-1", chapterOrder: 1, title: "Opening", versionCount: 1,
                latestSnapshotId: "s-1", latestSnapshotLabel: "Snapshot v1",
                latestSnapshotAt: "2026-12-26T00:00:00.000Z", latestSnapshotLength: 100,
                currentLength: 100, hasDiffFromLatest: false, existsInCurrentBook: true,
              }],
              planningVersions: [{
                id: "p-1", version: 2, status: "active", source: "volume_planning",
                diffSummary: "Updated arc 1", volumeCount: 2, chapterPlanCount: 12,
                affectedChapterRange: { from: 1, to: 12 },
                createdAt: "2026-12-26T00:00:00.000Z", updatedAt: "2026-12-26T00:00:00.000Z",
                restorableItems: ["分卷结构", "章纲规划"],
                missingItems: ["章节正文", "角色状态与关系", "世界设定", "时间线与伏笔台账"],
                restorableItemUiMessages: [
                  { key: "directorNext:historyAndCurve.planningRestorableVolumeStructure" },
                  { key: "directorNext:historyAndCurve.planningRestorableChapterPlans" },
                ],
                missingItemUiMessages: [
                  { key: "directorNext:historyAndCurve.planningMissingChapterProse" },
                  { key: "directorNext:historyAndCurve.planningMissingCharacters" },
                  { key: "directorNext:historyAndCurve.planningMissingWorld" },
                  { key: "directorNext:historyAndCurve.planningMissingLedgers" },
                ],
              }],
              runCheckpoints: [
                {
                  runId: "run-active-1234", driver: "auto", status: "paused", source: "director_v2_run",
                  pauseKind: "manual", pauseReason: "server_restarted", cursorStepId: "chapter_batch",
                  checkpointSummary: "暂停原因：服务重启后已安全暂停",
                  checkpointSummaryUiMessages: [
                    { key: "directorNext:historyAndCurve.checkpointPartCursorStep", params: { stepId: "chapter_batch" } },
                    { key: "directorNext:historyAndCurve.checkpointPartPausedServerRestart" },
                  ],
                  affectedChapterRange: { from: 1, to: 3 },
                  createdAt: "2026-12-26T00:00:00.000Z", updatedAt: "2026-12-26T00:00:00.000Z",
                  isCurrentEpoch: true,
                  restorableItems: ["步骤检查点与运行记录（仅在导演台恢复）"],
                  missingItems: ["完整历史正文副本（需通过作品快照取回）", "角色/世界完整回退"],
                  restorableItemUiMessages: [{ key: "directorNext:historyAndCurve.checkpointRestorableCurrent" }],
                  missingItemUiMessages: [
                    { key: "directorNext:historyAndCurve.checkpointMissingFullProse" },
                    { key: "directorNext:historyAndCurve.checkpointMissingCharacterWorld" },
                  ],
                },
                {
                  runId: "run-corrupt-5678", driver: "auto", status: "failed", source: "director_v2_run",
                  pauseKind: null, pauseReason: null, cursorStepId: null,
                  checkpointSummary: "运行契约损坏（仅只读展示）",
                  checkpointSummaryUiMessages: [
                    { key: "directorNext:historyAndCurve.checkpointPartCorruptContract" },
                    { key: "directorNext:historyAndCurve.checkpointPartFailureReason", params: { reason: "timeout" } },
                  ],
                  affectedChapterRange: null,
                  createdAt: "2026-12-25T00:00:00.000Z", updatedAt: "2026-12-25T00:00:00.000Z",
                  isCurrentEpoch: false,
                  restorableItems: ["运行历史记录（只读，契约数据已损坏）"],
                  missingItems: ["完整历史正文副本（需通过作品快照取回）", "角色/世界完整回退"],
                  restorableItemUiMessages: [{ key: "directorNext:historyAndCurve.checkpointRestorableCorrupt" }],
                  missingItemUiMessages: [
                    { key: "directorNext:historyAndCurve.checkpointMissingFullProse" },
                    { key: "directorNext:historyAndCurve.checkpointMissingCharacterWorld" },
                  ],
                },
              ],
            };

            apiClient.defaults.adapter = async (config) => ({
              config, status: 200, statusText: "OK", headers: {},
              data: { success: true, data: historyPayload },
            });
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            const root = createRoot(document.querySelector("main"));
            const flush = (fn) => act(async () => { await fn?.(); await new Promise((r) => setTimeout(r, 20)); });

            await flush(() => root.render(
              <I18nextProvider i18n={i18n}>
                <QueryClientProvider client={queryClient}>
                  <SnapshotRestoreChecklistPanel items={CHECKLIST_ITEMS} isLegacySnapshot />
                  <BookHistoryDialog
                    novelId="n-en"
                    currentChapters={[{ id: "c-1", order: 1, title: "Opening", content: "Hello" }]}
                    onClose={() => {}}
                  />
                </QueryClientProvider>
              </I18nextProvider>
            ));
            await flush();

            const snapshotsText = document.querySelector("main").textContent;
            const clickTab = async (prefix) => {
              const tab = [...document.querySelectorAll('[role="tab"]')].find((el) => el.textContent.startsWith(prefix));
              if (!tab) throw new Error("missing tab: " + prefix);
              await flush(() => tab.click());
            };

            await clickTab("Plan versions");
            const plansText = document.querySelector("main").textContent;
            await clickTab("Run checkpoints");
            const checkpointsText = document.querySelector("main").textContent;
            await clickTab("Chapter versions");
            const chaptersText = document.querySelector("main").textContent;
            await clickTab("Review drafts");
            const draftsText = document.querySelector("main").textContent;

            await flush(() => root.unmount());
            queryClient.clear();
            await setLocale("zh-CN");
            return { snapshotsText, plansText, checkpointsText, chaptersText, draftsText };
          }
        `,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(clientRoot, "src") },
      define: { "import.meta.env": "{}" },
      outfile: bundlePath,
      logLevel: "silent",
      plugins: [
        nodeStyles,
        {
          name: "dialog-stub",
          setup(builder) {
            builder.onResolve({ filter: /^@\/components\/ui\/dialog$/ }, () => ({ path: "dialog", namespace: "stub" }));
            builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
              resolveDir: clientRoot,
              loader: "jsx",
              contents: `import React from "react"; export function Dialog({ open, children }) { return open ? <div>{children}</div> : null; } export function AppDialogContent({ title, description, footer, children }) { return <section><h2>{title}</h2><p>{description}</p>{children}<footer>{footer}</footer></section>; }`,
            }));
          },
        },
      ],
    });

    const { run } = await import(pathToFileURL(bundlePath).href);
    const { snapshotsText, plansText, checkpointsText, chaptersText, draftsText } = await run();
    for (const [label, text] of [
      ["snapshots", snapshotsText],
      ["plans", plansText],
      ["checkpoints", checkpointsText],
      ["chapters", chaptersText],
      ["drafts", draftsText],
    ]) {
      assert.doesNotMatch(text, /[\u4e00-\u9fff]/, `${label} tab leaked Chinese text in English locale: ${text}`);
    }
    assert.match(snapshotsText, /2 chapter entries recorded/);
    assert.match(snapshotsText, /legacy snapshot did not record volume plans/i);
    assert.match(snapshotsText, /Search index must be rebuilt/);
    assert.match(plansText, /Volume structure/);
    assert.match(plansText, /Chapter plans/);
    assert.match(plansText, /Active/);
    assert.match(checkpointsText, /Current step: chapter_batch/);
    assert.match(checkpointsText, /safely paused after server restart/);
    assert.match(checkpointsText, /Corrupt run contract \(read-only\)/);
    assert.match(checkpointsText, /Full character\/world rollback/);
  } finally {
    restore.reverse().forEach((fn) => fn());
    dom.window.close();
    if (fs.existsSync(bundlePath)) fs.unlinkSync(bundlePath);
  }
});
