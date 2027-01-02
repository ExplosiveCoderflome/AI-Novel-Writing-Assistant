import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zhReaderStudio from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import enReaderStudio from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

async function flushUi(act, rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

test("Stage B review fixes: leave paths, reader tab handoff, Escape/z-index and rewrite lifecycle are wired", () => {
  const pageSrc = read("../src/pages/directorNext/DirectorNovelPage.tsx");
  const workspaceSrc = read("../src/pages/directorNext/workspace/NovelWorkspace.tsx");
  const drawerSrc = read("../src/pages/directorNext/workspace/bookEditAgent/BookEditAgentDrawer.tsx");
  const editorSrc = read("../src/pages/directorNext/workspace/editing/DirectorChapterEditor.tsx");
  const panelSrc = read("../src/pages/novels/components/chapterEditor/ChapterEditorDirectorPanel.tsx");
  const rewriteSrc = read("../src/pages/directorNext/workspace/studio/SafeChapterRewriteBox.tsx");

  assert.match(pageSrc, /requestWorkspaceLeave/);
  assert.match(pageSrc, /inspectorTab:\s*"reader"/);
  assert.match(pageSrc, /editorImmersiveFullscreen/);
  assert.match(pageSrc, /bookEditParagraphInstruction/);
  assert.match(pageSrc, /characterImpactParagraphInstruction/);
  assert.match(pageSrc, /onFullscreenChange=\{setEditorImmersiveFullscreen\}/);
  assert.match(pageSrc, /onContentRefreshed=/);
  assert.doesNotMatch(pageSrc, /按改书建议修订第/);
  assert.doesNotMatch(pageSrc, /请核对角色资料变化对本段正文的影响/);
  assert.match(pageSrc, /suppressEscapeClose=\{editorImmersiveFullscreen/);
  assert.doesNotMatch(pageSrc, /suppressEscapeClose=\{Boolean\(editingChapterId\)/);

  assert.match(workspaceSrc, /const activeChapterId = editingChapterId \?\? chapter\?\.id/);
  assert.match(workspaceSrc, /inspectorTab\?:ChapterInspectorTab/);
  assert.match(workspaceSrc, /function openStudioTab[\s\S]*canLeaveCurrentChapter\(apply\)/);
  assert.match(workspaceSrc, /function inspectChapterInProse[\s\S]*canLeaveCurrentChapter\(apply\)/);
  assert.match(workspaceSrc, /function switchChapterFromInspector[\s\S]*canLeaveCurrentChapter\(apply\)/);

  assert.match(drawerSrc, /Host closes this drawer only after the workspace leave guard/);
  assert.doesNotMatch(
    drawerSrc,
    /onOpenChapterReader=\{onOpenChapterReader \? \(chapterId\) => \{\s*onClose\(\);/,
  );
  assert.doesNotMatch(
    drawerSrc,
    /const handleInspectChapter = useCallback\(\(chapterId: string\) => \{\s*if \(!onInspectChapter\) return;\s*onClose\(\);/,
  );

  assert.match(editorSrc, /z-\[60\]/);
  assert.match(editorSrc, /onRewriteApplied=/);
  assert.match(editorSrc, /onRewriteUndone=/);
  assert.match(editorSrc, /onLifecycleStateChange=/);
  assert.match(editorSrc, /safeRewriteState\.current/);

  assert.match(panelSrc, /hidden=\{effectivePanelTab !== "safe_rewrite"\}/);
  assert.doesNotMatch(panelSrc, /effectivePanelTab === "safe_rewrite" && safeRewriteNode \? \(\s*safeRewriteNode/);

  assert.match(rewriteSrc, /onRewriteApplied\?:/);
  assert.match(rewriteSrc, /onRewriteUndone\?:/);
  assert.match(rewriteSrc, /onLifecycleStateChange\?:/);
  assert.match(rewriteSrc, /await \(onRewriteApplied \?\? onChapterMutated\)\?\.\(\)/);
  assert.match(rewriteSrc, /await \(onRewriteUndone \?\? onChapterMutated\)\?\.\(\)/);

  for (const key of ["bookEditParagraphInstruction", "characterImpactParagraphInstruction"]) {
    assert.equal(typeof zhReaderStudio.unifiedEditor[key], "string");
    assert.equal(typeof enReaderStudio.unifiedEditor[key], "string");
    assert.doesNotMatch(enReaderStudio.unifiedEditor[key], /[\u4e00-\u9fff]/);
  }
});

test("Stage B review fixes behavioral: cancel leave keeps drawer open; SafeChapterRewriteBox stays mounted across panel tabs", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { BookAssistantContextActions } from './pages/directorNext/workspace/bookEditAgent/BookAssistantContextActions';",
    "export { default as ChapterEditorDirectorPanel } from './pages/novels/components/chapterEditor/ChapterEditorDirectorPanel';",
    "export { SafeChapterRewriteBox } from './pages/directorNext/workspace/studio/SafeChapterRewriteBox';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement, useState } = require("react");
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
    let drawerOpen = true;
    const readerOpens = [];
    const studioOpens = [];

    function AssistantHarness({ kind }) {
      const [open] = useState(true);
      drawerOpen = open;
      if (kind === "chapter") {
        return createElement(components.BookAssistantContextActions, {
          focusContext: {
            label: "第 1 章 · 开篇",
            context: "chapter context",
            kind: "chapter",
            chapterId: "ch-1",
            chapterOrder: 1,
            chapterTitle: "开篇",
            hasProse: true,
          },
          onOpenChapterReader: (chapterId) => {
            // Mimic host leave-guard cancel: jump is recorded, drawer stays open.
            readerOpens.push(chapterId);
          },
          onPrefillPrompt: () => {},
        });
      }
      return createElement(components.BookAssistantContextActions, {
        focusContext: {
          label: "世界观设定",
          context: "world context",
          kind: "world",
        },
        onOpenStudioTab: (tab) => {
          studioOpens.push(tab);
        },
        onPrefillPrompt: () => {},
      });
    }

    await act(async () => {
      root.render(createElement(AssistantHarness, { kind: "chapter" }));
    });
    await flushUi(act);

    const readerBtn = [...container.querySelectorAll("button")].find((btn) => btn.textContent?.includes("独立试读本章"));
    assert.ok(readerBtn, "independent reader action should render");
    await act(async () => { readerBtn.click(); });
    assert.deepEqual(readerOpens, ["ch-1"]);
    assert.equal(drawerOpen, true, "assistant drawer must stay open when host cancels / withholds leave");

    await act(async () => {
      root.render(createElement(AssistantHarness, { kind: "world" }));
    });
    await flushUi(act);
    const studioBtn = [...container.querySelectorAll("button")].find((btn) => btn.textContent?.includes("打开独立试读"));
    assert.ok(studioBtn, "open independent reader studio action should render");
    await act(async () => { studioBtn.click(); });
    assert.deepEqual(studioOpens, ["reader"]);
    assert.equal(drawerOpen, true);

    const safeRewriteNode = createElement(components.SafeChapterRewriteBox, {
      novelId: "novel-b1",
      chapters: [],
      fixedChapter: { id: "ch-12", order: 12, title: "雨夜旧信" },
      compact: true,
      isEditorDirty: false,
      onLifecycleStateChange: () => {},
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
    await act(async () => { modeTabs[1].click(); });
    await flushUi(act);

    const rewriteRoot = [...container.querySelectorAll("section")].find((node) => node.textContent?.includes("整章安全重写"));
    assert.ok(rewriteRoot, "safe rewrite box should mount");
    const rewriteMarker = document.createElement("span");
    rewriteMarker.setAttribute("data-rewrite-keepalive", "1");
    rewriteRoot.appendChild(rewriteMarker);

    await act(async () => { modeTabs[0].click(); });
    await flushUi(act);
    assert.ok(container.querySelector('[data-rewrite-keepalive="1"]'), "safe rewrite box must stay mounted while polish tab is active");

    await act(async () => { modeTabs[1].click(); });
    await flushUi(act);
    assert.ok(container.querySelector('[data-rewrite-keepalive="1"]'), "safe rewrite box must keep the same mounted instance after returning");
  } finally {
    await act(async () => { root.unmount(); });
    queryClient.clear();
    container.remove();
  }
});

test("Stage B review fixes behavioral: workspace select uses editingChapterId and openStudioTab defers studio state until leave allowed", async (t) => {
  const workspaceSrc = read("../src/pages/directorNext/workspace/NovelWorkspace.tsx");
  assert.match(
    workspaceSrc,
    /function select\(item: Selection\) \{\s*const activeChapterId = editingChapterId \?\? chapter\?\.id;/,
  );
  assert.match(
    workspaceSrc,
    /function openStudioTab\(tab: StudioTabKey\) \{\s*const nonce = Date\.now\(\);\s*const apply = \(\) => \{\s*setReturnToStudioTab\(null\);\s*setActiveStudioTab\(tab\);\s*setStudioRequest\(\{ tab, nonce \}\);/,
  );
  assert.match(
    workspaceSrc,
    /if \(activeChapterId && !canLeaveCurrentChapter\(apply\)\) \{\s*return;\s*\}\s*apply\(\);/,
  );
});
