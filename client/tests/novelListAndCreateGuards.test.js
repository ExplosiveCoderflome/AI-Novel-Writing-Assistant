import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  NETWORK_ERROR_TOAST_ID,
  resolveApiErrorToastPolicy,
} from "../src/lib/apiErrorToastPolicy.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("API error toast policy deduplicates concurrent network errors and auto-dismisses within 6s (#745)", () => {
  const networkWithGuidance = resolveApiErrorToastPolicy({
    status: undefined,
    title: "网络连接失败，请检查网络后重试。",
    isGenericServerError: false,
    attachGuidance: true,
    hasSourceAction: false,
  });
  const networkZeroStatus = resolveApiErrorToastPolicy({
    status: 0,
    title: "Network error",
    isGenericServerError: false,
    attachGuidance: false,
    hasSourceAction: false,
  });
  assert.equal(networkWithGuidance.id, NETWORK_ERROR_TOAST_ID);
  assert.equal(networkZeroStatus.id, NETWORK_ERROR_TOAST_ID);
  assert.ok(typeof networkWithGuidance.duration === "number" && networkWithGuidance.duration <= 6000);
  assert.equal(networkWithGuidance.closeButton, true);
  assert.ok(typeof networkZeroStatus.duration === "number" && networkZeroStatus.duration <= 6000);
  assert.equal(networkZeroStatus.closeButton, true);

  const server500 = resolveApiErrorToastPolicy({
    status: 500,
    title: "服务暂时不可用",
    isGenericServerError: true,
    attachGuidance: false,
    hasSourceAction: false,
  });
  assert.equal(server500.id, "api-error:500:服务暂时不可用");
  assert.equal(server500.duration, 4000);
  assert.equal(server500.closeButton, false);

  const server500Guidance = resolveApiErrorToastPolicy({
    status: 500,
    title: "服务暂时不可用",
    isGenericServerError: true,
    attachGuidance: true,
    hasSourceAction: false,
  });
  assert.equal(server500Guidance.id, server500.id);
  assert.equal(server500Guidance.duration, 10000);
  assert.equal(server500Guidance.closeButton, true);

  const conflictWithAction = resolveApiErrorToastPolicy({
    status: 409,
    title: "请先确认完稿检查",
    isGenericServerError: false,
    attachGuidance: false,
    hasSourceAction: true,
  });
  assert.equal(conflictWithAction.id, "api-error:409:请先确认完稿检查");
  assert.equal(conflictWithAction.duration, undefined);
});

test("workbench summary classifies Director V2, short stories, and V1 tasks exhaustively so bucket totals match (#744)", async (t) => {
  const output = path.join(root, "tests", `.novel-list-summary-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: root,
        loader: "ts",
        contents: `export { setLocale } from './src/i18n'; export { buildNovelListSummary, buildNovelListSummaryItems, buildWorkflowDisplay, classifyNovelListStatus } from './src/pages/novels/components/list/novelListViewModel';`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      alias: { "@": path.join(root, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
    });
    const {
      setLocale,
      buildNovelListSummary,
      buildNovelListSummaryItems,
      buildWorkflowDisplay,
      classifyNovelListStatus,
    } = await import(pathToFileURL(output).href);
    t.after(() => setLocale("zh-CN"));

    const novels = [
      // 3 short stories: completed, failed (incomplete), running
      {
        id: "ss-done",
        narrativeForm: "short_story",
        bookProgress: { writtenChapters: 0, targetChapters: null, director: null, writtenWords: 12000, shortStoryCompleted: true },
        latestCreationStudioTask: { status: "succeeded", progress: 1 },
      },
      {
        id: "ss-failed",
        narrativeForm: "short_story",
        bookProgress: { writtenChapters: 0, targetChapters: null, director: null, writtenWords: 0, shortStoryCompleted: false },
        latestCreationStudioTask: { status: "failed", progress: 0.2 },
      },
      {
        id: "ss-running",
        narrativeForm: "short_story",
        bookProgress: { writtenChapters: 0, targetChapters: null, director: null, writtenWords: 0, shortStoryCompleted: false },
        latestCreationStudioTask: { status: "running", progress: 0.4 },
      },
      // 3 Director V2 long novels: freshly created (no run), waiting_gate, paused
      {
        id: "v2-fresh",
        narrativeForm: "long_novel",
        directorVersion: "v2",
        workspaceSourceRoute: "/lab/director/v2-fresh",
        bookProgress: { writtenChapters: 0, targetChapters: 60, director: null },
        latestAutoDirectorTask: null,
      },
      {
        id: "v2-waiting",
        narrativeForm: "long_novel",
        directorVersion: "v2",
        workspaceSourceRoute: "/lab/director/v2-waiting",
        bookProgress: { writtenChapters: 0, targetChapters: 60, director: { runId: "r1", status: "waiting_gate" } },
        latestAutoDirectorTask: null,
      },
      {
        id: "v2-paused",
        narrativeForm: "long_novel",
        directorVersion: "v2",
        workspaceSourceRoute: "/lab/director/v2-paused",
        bookProgress: { writtenChapters: 2, targetChapters: 60, director: { runId: "r2", status: "paused" } },
        latestAutoDirectorTask: null,
      },
    ];

    assert.equal(classifyNovelListStatus(novels[0]), "ready");
    assert.equal(classifyNovelListStatus(novels[1]), "issue");
    assert.equal(classifyNovelListStatus(novels[2]), "running");
    assert.equal(classifyNovelListStatus(novels[3]), "ready");
    assert.equal(classifyNovelListStatus(novels[4]), "waiting");
    assert.equal(classifyNovelListStatus(novels[5]), "issue");
    for (const status of ["queued", "running", "waiting_approval"]) {
      const paused = { status, pendingManualRecovery: true };
      assert.equal(classifyNovelListStatus({ directorVersion: "v1", latestAutoDirectorTask: paused }), "issue");
      assert.equal(classifyNovelListStatus({ narrativeForm: "short_story", latestCreationStudioTask: paused }), "issue");
      assert.equal(classifyNovelListStatus({ ...novels[0], latestCreationStudioTask: paused }), "ready");
      assert.equal(buildWorkflowDisplay({ directorVersion: "v1", latestAutoDirectorTask: paused }).running, false);
      assert.equal(buildWorkflowDisplay({ narrativeForm: "short_story", latestCreationStudioTask: paused }).running, false);
    }

    const summary = buildNovelListSummary(novels);
    const byId = Object.fromEntries(summary.map((item) => [item.id, item.value]));
    assert.deepEqual(byId, { running: 1, waiting: 1, ready: 2, issue: 2 });
    assert.equal(summary.reduce((sum, item) => sum + item.value, 0), novels.length);

    // Server-aggregated multi-page summary maps cleanly and translates live across locales.
    const multiPage = buildNovelListSummaryItems({ running: 2, waiting: 3, ready: 28, issue: 2 });
    assert.equal(multiPage.reduce((sum, item) => sum + item.value, 0), 35);
    await setLocale("en");
    assert.equal(multiPage.find((item) => item.id === "ready")?.label, "Ready to continue");
    await setLocale("zh-CN");
    assert.equal(multiPage.find((item) => item.id === "ready")?.label, "可继续");
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});

test("manual create holds submit lock through invalidation and navigation while releasing on failure (#747)", () => {
  const createSrc = fs.readFileSync(path.join(root, "src/pages/novels/NovelCreate.tsx"), "utf8");
  const formSrc = fs.readFileSync(path.join(root, "src/pages/novels/components/NovelBasicInfoForm.tsx"), "utf8");

  assert.match(createSrc, /submitLockRef\.current \|\| createNovelMutation\.isPending \|\| isSubmittingNavigation/);
  assert.match(createSrc, /isSubmitting=\{createNovelMutation\.isPending \|\| isSubmittingNavigation\}/);
  assert.match(createSrc, /onError:\s*\(\)\s*=>\s*\{\s*submitLockRef\.current = false;\s*setIsSubmittingNavigation\(false\);/s);
  assert.match(formSrc, /if \(isSubmitting\) return;\s*onSubmit\(\);/s);
});

test("novel list search limit uses neutral limit-reached copy at 120 chars (#757) and title form enforces shared 120-char bound (#758)", () => {
  const zhList = fs.readFileSync(path.join(root, "src/i18n/locales/zh-CN/features/novelList/messages.ts"), "utf8");
  const enList = fs.readFileSync(path.join(root, "src/i18n/locales/en/features/novelList/messages.ts"), "utf8");
  assert.match(zhList, /"searchLimit":\s*"已达 120 字上限（120\/120）"/);
  assert.match(enList, /"searchLimit":\s*"120-character limit reached \(120\/120\)"/);

  const studioSrc = fs.readFileSync(path.join(root, "src/pages/novels/components/basicInfoForm/BookPositioningStudio.tsx"), "utf8");
  const formSrc = fs.readFileSync(path.join(root, "src/pages/novels/components/NovelBasicInfoForm.tsx"), "utf8");
  assert.match(studioSrc, /NOVEL_TITLE_MAX_LENGTH/);
  assert.match(studioSrc, /aria-invalid=\{basicForm\.title\.trim\(\)\.length > NOVEL_TITLE_MAX_LENGTH\}/);
  assert.match(studioSrc, /aria-describedby="basic-title-limit"/);
  assert.match(formSrc, /const invalidTitle = !isUnchangedLegacyTitle && basicForm\.title\.trim\(\)\.length > NOVEL_TITLE_MAX_LENGTH/);
  assert.match(formSrc, /invalidPenName \|\| invalidTitle/);

  const payloadSrc = fs.readFileSync(path.join(root, "src/pages/novels/basicInfo/domain/payload.ts"), "utf8");
  assert.match(payloadSrc, /omitUnchangedLegacyTitle/);
});
