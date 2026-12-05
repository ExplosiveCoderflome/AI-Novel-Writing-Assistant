import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

test("novel editor orchestration stays within owned module boundaries", () => {
  const files = [
    "src/pages/novels/NovelEdit.tsx",
    "src/pages/novels/novelEditor/application/useNovelEditorContext.tsx",
    "src/pages/novels/novelEditor/director/useNovelEditorDirectorCommands.ts",
    "src/pages/novels/novelEditor/director/useNovelEditorDirectorPresentation.ts",
  ];
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.ok(source.split(/\r?\n/).length <= 1300, `${file} exceeds the project source limit`);
  }
  const page = fs.readFileSync(path.join(root, files[0]), "utf8");
  assert.match(page, /from "\.\/novelEditor"/);
  assert.doesNotMatch(page, /from "\.\/novelEditor\//);
});

test("director state projection preserves recovery targets and background activity data", async () => {
  const output = path.join(root, "tests", `.novel-editor-boundaries-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: { resolveDir: root, contents: `
export {mapDashboardModeToTakeoverMode,resolveDirectorConsistencyIssue,resolveActiveStructuredOutlineChapterId,takeoverDismissStorageKey} from './src/pages/novels/novelEditor/director/stateProjection';
export {parsePipelineBackgroundActivities} from './src/pages/novels/novelEditor/production/backgroundActivities';
` },
      bundle: true, platform: "node", format: "esm", packages: "external",
      alias: { "@": path.join(root, "src") }, outfile: output, logLevel: "silent",
    });
    const state = await import(pathToFileURL(output).href);
    assert.equal(state.mapDashboardModeToTakeoverMode("recovering"), "action_required");
    assert.equal(state.mapDashboardModeToTakeoverMode("waiting_user"), "waiting");
    assert.equal(state.mapDashboardModeToTakeoverMode("failed"), "failed");
    assert.equal(state.mapDashboardModeToTakeoverMode("completed"), "running");
    assert.equal(state.mapDashboardModeToTakeoverMode(undefined), null);
    assert.equal(state.resolveDirectorConsistencyIssue({ checkpointType: "chapter_batch_ready", characterCount: 0, chapterCount: 0 }), "missing_characters");
    assert.equal(state.resolveDirectorConsistencyIssue({ checkpointType: "chapter_batch_ready", characterCount: 1, chapterCount: 0 }), "missing_chapters");
    assert.equal(state.resolveDirectorConsistencyIssue({ checkpointType: "step_review_required", characterCount: 0, chapterCount: 0 }), null);
    const steps = [
      { idempotencyKey: "active", nodeKey: "structured_outline.chapter_detail_bundle", targetType: "chapter", targetId: " chapter-active ", status: "running" },
      { idempotencyKey: "newer", nodeKey: "structured_outline.chapter_detail_bundle", targetType: "chapter", targetId: "chapter-newer", status: "running" },
      { idempotencyKey: "queued", nodeKey: "structured_outline.chapter_detail_bundle", targetType: "chapter", targetId: "chapter-queued", status: "queued" },
    ];
    assert.equal(state.resolveActiveStructuredOutlineChapterId({ activeStep: { idempotencyKey: "active" }, runtime: { steps } }), "chapter-active");
    assert.equal(state.resolveActiveStructuredOutlineChapterId({ runtime: { steps } }), "chapter-newer");
    assert.equal(state.resolveActiveStructuredOutlineChapterId(null), "");
    assert.equal(state.takeoverDismissStorageKey("novel-stable"), "novel-edit:takeover-dismissed:novel-stable");
    const activity = { kind: "character_resources", status: "failed", chapterId: " chapter-original ", chapterTitle: " 用户中文章节 ", chapterOrder: 2, updatedAt: "2026-11-30T02:00:00Z", error: " 原始错误信息 " };
    const payload = JSON.stringify({ backgroundSync: { activities: [
      { ...activity, kind: "state_snapshot", updatedAt: "2026-11-30T01:00:00Z" },
      { ...activity, status: "completed" }, { ...activity, kind: "unknown" },
      null, { ...activity, chapterId: " " }, activity,
    ] } });
    const result = state.parsePipelineBackgroundActivities(payload);
    assert.equal(result.length, 2);
    assert.deepEqual(result[0], { ...activity, chapterId: "chapter-original", chapterTitle: "用户中文章节", error: "原始错误信息" });
    assert.equal(result[1].kind, "state_snapshot");
    assert.deepEqual(state.parsePipelineBackgroundActivities("broken-json"), []);
    assert.deepEqual(state.parsePipelineBackgroundActivities('{"backgroundSync":{"activities":{}}}'), []);
    assert.deepEqual(state.parsePipelineBackgroundActivities(null), []);
    assert.equal(payload.includes(" 用户中文章节 "), true);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
