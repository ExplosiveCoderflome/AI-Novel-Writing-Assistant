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
  bundlePath = path.join(root, "tests", `.v2-stage2-t09-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: {
      resolveDir: root,
      loader: "ts",
      contents: `
export {
  buildChapterSyncAttentionSummary,
  summarizeChapterSyncRetryOutcome,
} from './src/pages/directorNext/workspace/changes/chapterChangeReportViewModel';
export { default as zhDialogueAndChanges } from './src/i18n/locales/zh-CN/features/directorNext/dialogueAndChanges';
export { default as enDialogueAndChanges } from './src/i18n/locales/en/features/directorNext/dialogueAndChanges';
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

function makeReport(overrides = {}) {
  return {
    novelId: "novel-1",
    chapterId: "ch-1",
    chapterOrder: 1,
    chapterTitle: "第一章",
    proseSaved: true,
    wordCount: 2500,
    contentHash: "hash-v1",
    syncStatus: "complete",
    syncStatusMessage: "正文已保存，章节资料已同步。",
    recap: "本章摘要。",
    counts: {
      characterChanges: 1,
      relationChanges: 0,
      newForeshadows: 1,
      resolvedForeshadows: 0,
      resourceChanges: 0,
      appliedInfluences: 0,
    },
    highlights: [],
    dialogueInfluences: [],
    characterChanges: [],
    relationChanges: [],
    foreshadowChanges: [],
    resourceChanges: [],
    syncSteps: [
      { key: "artifact_sync", label: "章节资料与伏笔整理", status: "complete", reason: null, retryable: false },
      { key: "timeline_sync", label: "事件与时间线整理", status: "skipped", reason: null, retryable: false },
      { key: "voice_reverification", label: "角色声线原句核验", status: "complete", reason: null, retryable: false },
    ],
    evidenceFreshness: {
      status: "fresh",
      proseContentHash: "hash-v1",
      syncedContentHash: "hash-v1",
      reason: null,
      hasStaleItems: false,
    },
    nextChapterBasis: null,
    retrySync: {
      canRetry: false,
      retryableSteps: [],
      hasPendingRestoreFollowUp: false,
    },
    ...overrides,
  };
}

test("T09 client view model hides sync attention when clean and surfaces failed/stale steps with retry action", () => {
  const { buildChapterSyncAttentionSummary, summarizeChapterSyncRetryOutcome } = mod;

  const clean = buildChapterSyncAttentionSummary(makeReport());
  assert.equal(clean.showSyncSection, false);
  assert.equal(clean.canRetry, false);
  assert.equal(clean.staleBannerVisible, false);
  assert.deepEqual(clean.visibleSteps.map((s) => s.key), ["artifact_sync", "voice_reverification"]);

  const partial = buildChapterSyncAttentionSummary(makeReport({
    syncStatus: "partial",
    syncSteps: [
      {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "failed",
        reason: "模型超时",
        retryable: true,
      },
      {
        key: "timeline_sync",
        label: "事件与时间线整理",
        status: "complete",
        reason: null,
        retryable: false,
      },
    ],
    evidenceFreshness: {
      status: "stale",
      proseContentHash: "hash-v2",
      syncedContentHash: "hash-v1",
      reason: "正文已更新，旧版回顾已失效。",
      hasStaleItems: true,
    },
    retrySync: {
      canRetry: true,
      retryableSteps: ["artifact_sync"],
      hasPendingRestoreFollowUp: false,
    },
  }));
  assert.equal(partial.showSyncSection, true);
  assert.equal(partial.canRetry, true);
  assert.equal(partial.staleBannerVisible, true);
  assert.equal(partial.staleReason, "正文已更新，旧版回顾已失效。");

  assert.deepEqual(
    summarizeChapterSyncRetryOutcome({
      novelId: "n1",
      chapterId: "c1",
      contentHash: "h2",
      steps: [
        { key: "artifact_sync", label: "章节资料与伏笔整理", outcome: "queued", reason: "ok" },
        { key: "timeline_sync", label: "事件与时间线整理", outcome: "skipped", reason: "already done" },
      ],
      report: makeReport(),
    }),
    { kind: "queued_or_done", actedCount: 1, failedReason: null },
  );

  assert.deepEqual(
    summarizeChapterSyncRetryOutcome({
      novelId: "n1",
      chapterId: "c1",
      contentHash: "h2",
      steps: [{ key: "artifact_sync", label: "章节资料与伏笔整理", outcome: "skipped", reason: "already syncing" }],
      report: makeReport(),
    }),
    { kind: "already_up_to_date", actedCount: 0, failedReason: null },
  );

  assert.deepEqual(
    summarizeChapterSyncRetryOutcome({
      novelId: "n1",
      chapterId: "c1",
      contentHash: "h2",
      steps: [{ key: "artifact_sync", label: "章节资料与伏笔整理", outcome: "failed", reason: "数据库忙" }],
      report: makeReport(),
    }),
    { kind: "failed", actedCount: 0, failedReason: "数据库忙" },
  );
});

test("T09 bilingual i18n keys match exactly between zh-CN and en dialogueAndChanges", () => {
  const { zhDialogueAndChanges, enDialogueAndChanges } = mod;
  assert.deepEqual(
    Object.keys(zhDialogueAndChanges).sort(),
    Object.keys(enDialogueAndChanges).sort(),
  );
});
