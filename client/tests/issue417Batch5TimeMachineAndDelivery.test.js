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
