import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zhReaderStudio from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import enReaderStudio from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";
import zhChapterEditor from "../src/i18n/locales/zh-CN/features/chapterEditor/messages.ts";
import enChapterEditor from "../src/i18n/locales/en/features/chapterEditor/messages.ts";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

async function flushUi(act, rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

test("Stage B1: unifiedEditor & panelTab i18n keys match 1:1 without leaked CJK or internal jargon", () => {
  const zhKeys = Object.keys(zhReaderStudio.unifiedEditor).sort();
  const enKeys = Object.keys(enReaderStudio.unifiedEditor).sort();
  assert.deepEqual(zhKeys, enKeys);
  assert.ok(zhKeys.length >= 8);

  const enSerialized = JSON.stringify(enReaderStudio.unifiedEditor);
  assert.doesNotMatch(enSerialized, /[\u4e00-\u9fff]/, "en unifiedEditor bundle must not leak CJK");
  assert.doesNotMatch(JSON.stringify(zhReaderStudio.unifiedEditor), /PromptAsset|SQLite|Prisma|Dialog|v1\.0/i);

  for (const key of ["panelModeTabsLabel", "panelTabPolish", "panelTabSafeRewrite"]) {
    assert.ok(typeof zhChapterEditor[key] === "string" && zhChapterEditor[key].length > 0, `zh ${key}`);
    assert.ok(typeof enChapterEditor[key] === "string" && enChapterEditor[key].length > 0, `en ${key}`);
    assert.doesNotMatch(enChapterEditor[key], /[\u4e00-\u9fff]/, `en ${key} must not leak CJK`);
  }
});

test("Stage B1: DirectorChapterEditor embeds in-place inside NovelWorkspace, supports zero-unmount fullscreen, and wires leave guard", () => {
  const editorSrc = read("../src/pages/directorNext/workspace/editing/DirectorChapterEditor.tsx");
  const workspaceSrc = read("../src/pages/directorNext/workspace/NovelWorkspace.tsx");
  const pageSrc = read("../src/pages/directorNext/DirectorNovelPage.tsx");

  assert.doesNotMatch(editorSrc, /from\s+["']@\/components\/ui\/dialog["']/, "DirectorChapterEditor must not force a fullscreen Dialog modal");
  assert.match(editorSrc, /presentation\s*=\s*["']embedded["']/, "DirectorChapterEditor should default to embedded mode");
  assert.match(editorSrc, /data-unified-chapter-editor=\{isFullscreen \? ["']fullscreen["'] : ["']embedded["']\}/);
  assert.match(editorSrc, /registerLeaveGuard/, "DirectorChapterEditor must register unified leave guard");
  assert.match(editorSrc, /<SafeChapterRewriteBox/, "DirectorChapterEditor must integrate SafeChapterRewriteBox");
  assert.match(editorSrc, /onRewriteApplied=/, "SafeChapterRewriteBox apply path must be distinct from undo");
  assert.match(editorSrc, /onRewriteUndone=/, "SafeChapterRewriteBox undo must not reuse apply/save side effects");
  assert.match(editorSrc, /<ChapterModeSwitch/, "DirectorChapterEditor must render unified ChapterModeSwitch");
  const panelSrc = read("../src/pages/novels/components/chapterEditor/ChapterEditorDirectorPanel.tsx");
  assert.match(panelSrc, /hidden=\{effectivePanelTab !== "safe_rewrite"\}/, "SafeChapterRewriteBox must stay mounted via hidden");

  assert.match(workspaceSrc, /showEmbeddedEditor[\s\S]*renderEmbeddedChapterEditor/);
  assert.match(workspaceSrc, /onEditingChapterNavigate\?\.\(item\)/);
  assert.match(pageSrc, /renderEmbeddedChapterEditor=/);
  assert.match(pageSrc, /presentation="embedded"/);
});

test("Stage B1 behavioral: ChapterModeSwitch toggles Read/Edit and Fullscreen cleanly", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ChapterModeSwitch } from './pages/directorNext/workspace/editing/ChapterModeSwitch';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  await components.setLocale("zh-CN");

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  try {
    let switchedToEditing = 0;
    let switchedToReading = 0;
    let toggledFullscreen = 0;

    await act(async () => {
      root.render(createElement(components.ChapterModeSwitch, {
        mode: "reading",
        onSelectEditing: () => { switchedToEditing += 1; },
        onSelectReading: () => { switchedToReading += 1; },
      }));
    });
    await flushUi(act);

    const tabs = [...container.querySelectorAll('[role="tab"]')];
    assert.equal(tabs.length, 2);
    assert.equal(tabs[0].getAttribute("aria-selected"), "true");
    assert.equal(tabs[1].getAttribute("aria-selected"), "false");

    await act(async () => { tabs[1].click(); });
    assert.equal(switchedToEditing, 1);
    assert.equal(switchedToReading, 0);

    await act(async () => {
      root.render(createElement(components.ChapterModeSwitch, {
        mode: "editing",
        showFullscreenToggle: true,
        isFullscreen: false,
        onSelectEditing: () => { switchedToEditing += 1; },
        onSelectReading: () => { switchedToReading += 1; },
        onToggleFullscreen: () => { toggledFullscreen += 1; },
      }));
    });
    await flushUi(act);

    const editTabs = [...container.querySelectorAll('[role="tab"]')];
    assert.equal(editTabs[0].getAttribute("aria-selected"), "false");
    assert.equal(editTabs[1].getAttribute("aria-selected"), "true");

    const fullscreenBtn = [...container.querySelectorAll("button")].find((btn) => btn.textContent?.includes("沉浸全屏"));
    assert.ok(fullscreenBtn, "Fullscreen button should render in editing mode");
    assert.equal(fullscreenBtn.getAttribute("aria-pressed"), "false");

    await act(async () => { fullscreenBtn.click(); });
    assert.equal(toggledFullscreen, 1);

    await act(async () => { editTabs[0].click(); });
    assert.equal(switchedToReading, 1);
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
  }
});

test("Stage B1 behavioral: ChapterEditorDirectorPanel switches to integrated SafeChapterRewriteBox with fixed chapter and dirty guard", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { default as ChapterEditorDirectorPanel } from './pages/novels/components/chapterEditor/ChapterEditorDirectorPanel';",
    "export { SafeChapterRewriteBox } from './pages/directorNext/workspace/studio/SafeChapterRewriteBox';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  try {
    const safeRewriteNode = createElement(components.SafeChapterRewriteBox, {
      novelId: "novel-b1",
      chapters: [],
      fixedChapter: { id: "ch-12", order: 12, title: "雨夜旧信" },
      compact: true,
      isEditorDirty: true,
    });

    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.ChapterEditorDirectorPanel, {
          workspace: null,
          workspaceStatus: "ready",
          actionContext: "chapter",
          selectedDiagnosticCard: null,
          cursorTargetDescription: "",
          selectionTargetDescription: "",
          revisionScope: "chapter",
          revisionInstruction: "",
          canRunSelectionRevision: false,
          isGenerating: false,
          onInstructionChange: () => {},
          onScopeChange: () => {},
          onRunSelectedDiagnostic: () => {},
          onRunFreeform: () => {},
          onRunCursorOperation: () => {},
          onRunSelectionOperation: () => {},
          focusedReview: {
            instruction: "", onInstructionChange() {}, onRun() {}, result: null, isPending: false,
            focus: { issueIndex: null, candidateCursor: 0 }, selection: null, locked: false,
            onUseSuggestion() {}, onLocateIssue() {}, onProgress() {},
            notebook: { record: { current: null, progress: [] }, warning: null, saved: false },
          },
          session: { status: "idle", viewMode: "block", mode: "revision" },
          activeCandidate: null,
          diffChanges: [],
          selectedDiffChangeIds: new Set(),
          hasSelectedChanges: false,
          isApplying: false,
          onSelectCandidate: () => {},
          onToggleDiffChange: () => {},
          onSelectAllChanges: () => {},
          onChangeViewMode: () => {},
          onAccept: () => {},
          onReject: () => {},
          onRegenerate: () => {},
          safeRewriteNode,
        }),
      ));
    });
    await flushUi(act);

    const modeTabs = [...container.querySelectorAll('[role="tab"]')];
    assert.equal(modeTabs.length, 2);
    assert.ok(modeTabs[0].textContent?.includes("精修与续写"));
    assert.ok(modeTabs[1].textContent?.includes("整章安全重写"));

    await act(async () => { modeTabs[1].click(); });
    await flushUi(act);

    const bodyText = container.textContent ?? "";
    assert.ok(bodyText.includes("当前章节：第 12 章 · 雨夜旧信"), "fixed chapter badge must render");
    assert.ok(bodyText.includes("整章精修与整章重写的区别"), "polish vs rewrite distinction must render");
    assert.ok(bodyText.includes("当前编辑区有未保存改动"), "dirty editor guard must render");
    assert.equal(container.querySelector('[role="combobox"]'), null, "fixed chapter mode should not render redundant chapter dropdown");
  } finally {
    await act(async () => { root.unmount(); });
    queryClient.clear();
    container.remove();
  }
});
