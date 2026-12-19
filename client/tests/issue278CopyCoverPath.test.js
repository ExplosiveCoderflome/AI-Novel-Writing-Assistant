import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";
import zhNovelCoverMessages from "../src/i18n/locales/zh-CN/features/novelCover/messages.ts";
import enNovelCoverMessages from "../src/i18n/locales/en/features/novelCover/messages.ts";
import zhNovelCoverPresentation from "../src/i18n/locales/zh-CN/features/novelCover/presentation.ts";
import enNovelCoverPresentation from "../src/i18n/locales/en/features/novelCover/presentation.ts";
import zhNovelListMessages from "../src/i18n/locales/zh-CN/features/novelList/messages.ts";
import enNovelListMessages from "../src/i18n/locales/en/features/novelList/messages.ts";
import zhNovelListPresentation from "../src/i18n/locales/zh-CN/features/novelList/presentation.ts";
import enNovelListPresentation from "../src/i18n/locales/en/features/novelList/presentation.ts";
import {
  copyCoverLocalPath,
  normalizeCoverLocalPath,
} from "../src/pages/novels/components/cover/coverPathClipboard.ts";

function installDomGlobals(dom) {
  const restore = [];
  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "SVGElement",
    "HTMLButtonElement",
    "HTMLFormElement",
    "HTMLInputElement",
    "HTMLSelectElement",
    "HTMLTextAreaElement",
    "DocumentFragment",
    "Element",
    "Node",
    "NodeFilter",
    "Event",
    "CustomEvent",
    "MouseEvent",
    "KeyboardEvent",
    "MutationObserver",
    "getComputedStyle",
    "localStorage",
    "sessionStorage",
  ]) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => (descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]));
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  const actDesc = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  restore.push(() => (actDesc ? Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", actDesc) : delete globalThis.IS_REACT_ACT_ENVIRONMENT));
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });
  return () => {
    for (const reset of restore.reverse()) reset();
  };
}

function assertI18nParity(zhMap, enMap, keys, label) {
  for (const key of keys) {
    assert.equal(typeof zhMap[key], "string", `${label}.zh.${key}`);
    assert.equal(typeof enMap[key], "string", `${label}.en.${key}`);
    assert.ok(zhMap[key].trim().length > 0, `${label}.zh.${key} empty`);
    assert.ok(enMap[key].trim().length > 0, `${label}.en.${key} empty`);
    assert.equal(/[\u4e00-\u9fff]/.test(enMap[key]), false, `${label}.en.${key} leaked CJK`);
  }
}

test("issue #278 i18n keys have full zh-CN/en parity with no leaked CJK in English", () => {
  assertI18nParity(zhNovelCoverMessages, enNovelCoverMessages, ["copyPath", "copiedPath"], "novelCover.messages");
  assertI18nParity(
    zhNovelCoverPresentation,
    enNovelCoverPresentation,
    ["coverPathCopied", "couldNotCopyCoverPath"],
    "novelCover.presentation",
  );
  assertI18nParity(zhNovelListMessages, enNovelListMessages, ["copyCoverPath"], "novelList.messages");
  assertI18nParity(
    zhNovelListPresentation,
    enNovelListPresentation,
    ["coverPathCopied", "couldNotCopyCoverPath"],
    "novelList.presentation",
  );
});

test("coverPathClipboard normalizes paths, uses Clipboard API, and falls back to execCommand cleanly", async () => {
  assert.equal(normalizeCoverLocalPath(null), null);
  assert.equal(normalizeCoverLocalPath(undefined), null);
  assert.equal(normalizeCoverLocalPath("   "), null);
  assert.equal(normalizeCoverLocalPath("  C:\\covers\\book-1.png  "), "C:\\covers\\book-1.png");

  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
  const restoreGlobals = installDomGlobals(dom);
  try {
    assert.equal(await copyCoverLocalPath("   "), false);

    const clipboardWrites = [];
    Object.defineProperty(dom.window.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          clipboardWrites.push(text);
        },
      },
    });
    assert.equal(await copyCoverLocalPath("  C:\\covers\\primary.png  "), true);
    assert.deepEqual(clipboardWrites, ["C:\\covers\\primary.png"]);

    // Fallback when Clipboard API rejects
    Object.defineProperty(dom.window.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("Permission denied");
        },
      },
    });
    const execCalls = [];
    let execReturn = true;
    Object.defineProperty(dom.window.document, "execCommand", {
      configurable: true,
      value: (command) => {
        const textarea = dom.window.document.querySelector("textarea");
        execCalls.push({ command, value: textarea?.value ?? null });
        return execReturn;
      },
    });
    assert.equal(await copyCoverLocalPath("  C:\\covers\\fallback.png  "), true);
    assert.deepEqual(execCalls, [{ command: "copy", value: "C:\\covers\\fallback.png" }]);
    assert.equal(dom.window.document.querySelectorAll("textarea").length, 0);

    // Fallback returns false when execCommand returns false and still cleans up
    execReturn = false;
    assert.equal(await copyCoverLocalPath("C:\\covers\\fail.png"), false);
    assert.equal(dom.window.document.querySelectorAll("textarea").length, 0);

    // Fallback when Clipboard API is absent
    Object.defineProperty(dom.window.navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    execReturn = true;
    assert.equal(await copyCoverLocalPath("C:\\covers\\legacy.png"), true);
    assert.equal(execCalls.at(-1)?.value, "C:\\covers\\legacy.png");
    assert.equal(dom.window.document.querySelectorAll("textarea").length, 0);
  } finally {
    restoreGlobals();
    dom.window.close();
  }
});

test("NovelCoverCard, NovelCoverDialog, NovelShelfCard, and NovelContinueCard support one-click cover path copy", async () => {
  const clientDir = fileURLToPath(new URL("../", import.meta.url));
  const bundlePath = path.join(clientDir, "tests", `.issue-278-copy-cover-path-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");

  await build({
    stdin: {
      resolveDir: clientDir,
      loader: "tsx",
      contents: `
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { apiClient } from "./src/api/client";
import { setLocale } from "./src/i18n";
import { NovelCoverCard } from "./src/pages/novels/components/cover/NovelCoverCard";
import { NovelCoverDialog } from "./src/pages/novels/components/cover/NovelCoverDialog";
import { NovelContinueCard, NovelShelfCard } from "./src/pages/novels/components/list/NovelShelfCard";
import { createDefaultNovelBasicFormState } from "./src/pages/novels/novelBasicInfo.shared";

function makeAsset(id: string, isPrimary: boolean, localPath: string | null) {
  return {
    id,
    taskId: "task-1",
    sceneType: "novel_cover",
    novelId: "novel-1",
    baseCharacterId: null,
    bookAnalysisCharacterId: null,
    provider: "openai",
    model: "gpt-image-1",
    url: \`/api/images/assets/\${id}/file\`,
    localPath,
    sourceUrl: null,
    mimeType: "image/png",
    width: 1024,
    height: 1536,
    seed: null,
    prompt: "cover prompt",
    isPrimary,
    sortOrder: isPrimary ? 0 : 1,
    metadata: null,
    createdAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:00.000Z",
  };
}

function makeNovel(id: string, title: string, localPath: string | null) {
  return {
    id,
    title,
    penName: "测试作者",
    description: "",
    status: "draft",
    writingLanguage: "zh-CN",
    writingMode: "original",
    narrativeForm: "long_novel",
    directorVersion: "v2",
    projectStatus: "in_progress",
    storylineStatus: "in_progress",
    outlineStatus: "in_progress",
    updatedAt: "2026-12-19T00:00:00.000Z",
    createdAt: "2026-12-18T00:00:00.000Z",
    genre: { id: "g1", name: "玄幻" },
    bookProgress: { writtenChapters: 2, writtenWords: 4000, director: null },
    primaryCover: localPath === null ? {
      ...makeAsset(\`cov-\${id}\`, true, null),
    } : {
      ...makeAsset(\`cov-\${id}\`, true, localPath),
    },
    coverGeneration: null,
    latestAutoDirectorTask: null,
    latestCreationStudioTask: null,
  };
}

export async function runCopyCoverPathUiTests(copied: string[]) {
  await setLocale("zh-CN");
  const origGet = apiClient.get;
  let mockAssets = [
    makeAsset("asset-1", true, "C:\\\\covers\\\\primary-1.png"),
    makeAsset("asset-2", false, null),
  ];

  (apiClient as any).get = async (url: string) => {
    if (url === "/images/assets") {
      return { data: { success: true, data: mockAssets } };
    }
    if (url === "/settings/api-keys") {
      return { data: { success: true, data: [] } };
    }
    throw new Error(\`Unexpected GET \${url}\`);
  };

  const basicForm = { ...createDefaultNovelBasicFormState("zh-CN"), title: "测试书名" };
  const rootEl = document.getElementById("root")!;
  const flush = async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  };
  const renderWithProviders = async (element: React.ReactElement) => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { gcTime: Infinity },
      },
    });
    const root = createRoot(rootEl);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>{element}</MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await flush();
    return async () => {
      await act(async () => root.unmount());
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      queryClient.clear();
    };
  };

  try {
    // 1. NovelCoverCard with localPath
    let cleanup = await renderWithProviders(
      <NovelCoverCard
        novelId="novel-1"
        basicForm={basicForm}
        genreOptions={[]}
        storyModeOptions={[]}
        worldOptions={[]}
      />,
    );
    const cardPathVisible = rootEl.textContent?.includes("C:\\\\covers\\\\primary-1.png") ?? false;
    const cardCopyBtn = [...rootEl.querySelectorAll("button")].find((btn) => btn.textContent?.trim() === "复制路径") as HTMLButtonElement | undefined;
    if (!cardCopyBtn) throw new Error("NovelCoverCard missing 复制路径 button");
    await act(async () => { cardCopyBtn.click(); });
    await flush();
    const cardButtonSwitchedToCopied = [...rootEl.querySelectorAll("button")].some((btn) => btn.textContent?.trim() === "已复制");
    await cleanup();

    // 2. NovelCoverCard without localPath
    mockAssets = [makeAsset("asset-no-path", true, null)];
    cleanup = await renderWithProviders(
      <NovelCoverCard
        novelId="novel-2"
        basicForm={basicForm}
        genreOptions={[]}
        storyModeOptions={[]}
        worldOptions={[]}
      />,
    );
    const cardWithoutPathHasCopyButton = [...rootEl.querySelectorAll("button")].some((btn) => btn.textContent?.trim() === "复制路径");
    await cleanup();

    // 3. NovelCoverDialog with mixed assets
    mockAssets = [
      makeAsset("asset-with-path", true, "  C:\\\\covers\\\\dialog-1.png  "),
      makeAsset("asset-without-path", false, null),
    ];
    cleanup = await renderWithProviders(
      <NovelCoverDialog
        open
        novelId="novel-3"
        basicForm={basicForm}
        genreOptions={[]}
        storyModeOptions={[]}
        worldOptions={[]}
        onOpenChange={() => {}}
      />,
    );
    const dialogRoot = document.querySelector("[role='dialog']");
    if (!dialogRoot) throw new Error("NovelCoverDialog did not render dialog");
    const dialogCopyButtons = [...dialogRoot.querySelectorAll("button")].filter((btn) => btn.textContent?.trim() === "复制路径") as HTMLButtonElement[];
    const dialogInitialCopyButtonCount = dialogCopyButtons.length;
    await act(async () => { dialogCopyButtons[0]?.click(); });
    await flush();
    const dialogCopiedCount = [...dialogRoot.querySelectorAll("button")].filter((btn) => btn.textContent?.trim() === "已复制").length;
    const dialogRemainingCopyCount = [...dialogRoot.querySelectorAll("button")].filter((btn) => btn.textContent?.trim() === "复制路径").length;
    await cleanup();

    // 4. NovelShelfCard and NovelContinueCard overflow menu
    const callbackPaths: string[] = [];
    const onCopy = (localPath: string) => callbackPaths.push(localPath);
    const noop = () => {};

    cleanup = await renderWithProviders(
      <NovelShelfCard
        novel={makeNovel("s1", "书架作品", "  C:\\\\covers\\\\shelf.png  ") as any}
        onManageCover={noop}
        onCopyCoverPath={onCopy}
        onDownload={noop}
        onDelete={noop}
      />,
    );
    await act(async () => {
      (rootEl.querySelector("button[aria-label='更多操作']") as HTMLButtonElement)?.click();
    });
    await flush();
    const shelfMenuBtn = [...rootEl.querySelectorAll("[role='menuitem']")].find((el) => el.textContent?.trim() === "复制封面路径") as HTMLButtonElement | undefined;
    if (!shelfMenuBtn) throw new Error("NovelShelfCard missing 复制封面路径 menuitem");
    await act(async () => { shelfMenuBtn.click(); });
    await flush();
    await cleanup();

    cleanup = await renderWithProviders(
      <NovelContinueCard
        novel={makeNovel("c1", "继续作品", "C:\\\\covers\\\\continue.png") as any}
        onManageCover={noop}
        onCopyCoverPath={onCopy}
        onDownload={noop}
        onDelete={noop}
      />,
    );
    await act(async () => {
      (rootEl.querySelector("button[aria-label='更多操作']") as HTMLButtonElement)?.click();
    });
    await flush();
    const continueMenuBtn = [...rootEl.querySelectorAll("[role='menuitem']")].find((el) => el.textContent?.trim() === "复制封面路径") as HTMLButtonElement | undefined;
    if (!continueMenuBtn) throw new Error("NovelContinueCard missing 复制封面路径 menuitem");
    await act(async () => { continueMenuBtn.click(); });
    await flush();
    await cleanup();

    // Omitted when localPath is null
    cleanup = await renderWithProviders(
      <NovelShelfCard
        novel={makeNovel("s2", "无路径作品", null) as any}
        onManageCover={noop}
        onCopyCoverPath={onCopy}
        onDownload={noop}
        onDelete={noop}
      />,
    );
    await act(async () => {
      (rootEl.querySelector("button[aria-label='更多操作']") as HTMLButtonElement)?.click();
    });
    await flush();
    const nullPathMenuPresent = [...rootEl.querySelectorAll("[role='menuitem']")].some((el) => el.textContent?.trim() === "复制封面路径");
    await cleanup();

    // Omitted when onCopyCoverPath is omitted (demo mode)
    cleanup = await renderWithProviders(
      <NovelContinueCard
        novel={makeNovel("c2", "演示作品", "C:\\\\covers\\\\demo.png") as any}
        onDownload={noop}
        onDelete={noop}
      />,
    );
    await act(async () => {
      (rootEl.querySelector("button[aria-label='更多操作']") as HTMLButtonElement)?.click();
    });
    await flush();
    const demoMenuPresent = [...rootEl.querySelectorAll("[role='menuitem']")].some((el) => el.textContent?.trim() === "复制封面路径");
    await cleanup();

    return {
      cardPathVisible,
      cardButtonSwitchedToCopied,
      cardWithoutPathHasCopyButton,
      dialogInitialCopyButtonCount,
      dialogCopiedCount,
      dialogRemainingCopyCount,
      callbackPaths,
      nullPathMenuPresent,
      demoMenuPresent,
      copied,
    };
  } finally {
    (apiClient as any).get = origGet;
  }
}
      `,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    alias: { "@": path.join(clientDir, "src") },
    define: { "import.meta.env": "{}" },
    outfile: bundlePath,
    plugins: [nodeStyles],
  });

  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  dom.window.matchMedia = () => ({ matches: false, media: "", addEventListener() {}, removeEventListener() {} });
  Object.defineProperty(dom.window.navigator, "language", { configurable: true, value: "zh-CN" });
  Object.defineProperty(dom.window.navigator, "languages", { configurable: true, value: ["zh-CN"] });
  const copied = [];
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text) => {
        copied.push(text);
      },
    },
  });
  const restoreGlobals = installDomGlobals(dom);

  try {
    const { runCopyCoverPathUiTests } = await import(pathToFileURL(bundlePath).href);
    const result = await runCopyCoverPathUiTests(copied);
    assert.equal(result.cardPathVisible, true);
    assert.equal(result.cardButtonSwitchedToCopied, true);
    assert.equal(result.cardWithoutPathHasCopyButton, false);
    assert.equal(result.dialogInitialCopyButtonCount, 1);
    assert.equal(result.dialogCopiedCount, 1);
    assert.equal(result.dialogRemainingCopyCount, 0);
    assert.deepEqual(result.copied, ["C:\\covers\\primary-1.png", "C:\\covers\\dialog-1.png"]);
    assert.deepEqual(result.callbackPaths, ["C:\\covers\\shelf.png", "C:\\covers\\continue.png"]);
    assert.equal(result.nullPathMenuPresent, false);
    assert.equal(result.demoMenuPresent, false);
  } finally {
    restoreGlobals();
    dom.window.close();
    if (fs.existsSync(bundlePath)) fs.unlinkSync(bundlePath);
  }
});
