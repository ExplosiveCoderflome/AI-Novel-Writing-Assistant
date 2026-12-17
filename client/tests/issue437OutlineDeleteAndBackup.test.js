import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";
import zhOutlines from "../src/i18n/locales/zh-CN/features/outlines/messages.ts";
import enOutlines from "../src/i18n/locales/en/features/outlines/messages.ts";
import zhLayout from "../src/i18n/locales/zh-CN/features/layout/messages.ts";
import enLayout from "../src/i18n/locales/en/features/layout/messages.ts";
import zhSettings from "../src/i18n/locales/zh-CN/features/settingsPages/messages.ts";
import enSettings from "../src/i18n/locales/en/features/settingsPages/messages.ts";

test("issue #437 i18n keys have full zh-CN/en parity with no leaked CJK in English", () => {
  const outlineKeys = [
    "deleteOutlineAction",
    "deleteOutlineForTitle",
    "deleteOutlineDialogTitle",
    "deleteOutlineDialogDescription",
    "deleteOutlineBoundBookHint",
    "deleteOutlineUnsavedHint",
    "confirmDeleteOutline",
    "deletingOutline",
    "deleteOutlineSuccess",
    "deleteOutlineFailed",
    "archivedOutlinesHeading",
    "archivedOutlinesHint",
    "restoreOutlineAction",
    "restoringOutline",
    "restoreOutlineSuccess",
    "restoreOutlineFailed",
    "cancelAction",
  ];
  for (const key of outlineKeys) {
    assert.equal(typeof zhOutlines[key], "string", `zhOutlines.${key}`);
    assert.equal(typeof enOutlines[key], "string", `enOutlines.${key}`);
    assert.ok(zhOutlines[key].trim().length > 0);
    assert.ok(enOutlines[key].trim().length > 0);
    assert.equal(/[\u4e00-\u9fff]/.test(enOutlines[key]), false, `enOutlines.${key} leaked CJK`);
  }

  const backupKeys = [
    "dataBackupTitle",
    "dataBackupDescription",
    "dataBackupCurrentSummary",
    "dataBackupLoadingSummary",
    "dataBackupSafetyHint",
    "dataBackupAutoBackupDir",
    "dataBackupExportButton",
    "dataBackupExporting",
    "dataBackupImportButton",
    "dataBackupImporting",
    "dataBackupOpenBackupDir",
    "dataBackupExportSuccess",
    "dataBackupExportFailed",
    "dataBackupImportScheduled",
    "dataBackupImportFailed",
    "dataBackupLoadFailed",
  ];
  for (const key of backupKeys) {
    assert.equal(typeof zhLayout[key], "string", `zhLayout.${key}`);
    assert.equal(typeof enLayout[key], "string", `enLayout.${key}`);
    assert.ok(zhLayout[key].trim().length > 0);
    assert.ok(enLayout[key].trim().length > 0);
    assert.equal(/[\u4e00-\u9fff]/.test(enLayout[key]), false, `enLayout.${key} leaked CJK`);
  }

  assert.equal(/[\u4e00-\u9fff]/.test(enSettings.youAreUsingTheWebAppDesktopUpdatesAnd), false);
  assert.equal(/[\u4e00-\u9fff]/.test(enSettings.checkDesktopUpdatesOrImportLocalLegacyDataYour), false);
});

test("OutlineListPage deletes (archives) outlines with confirmation and restores them from Archived Outlines", async () => {
  const clientDir = fileURLToPath(new URL("../", import.meta.url));
  const bundlePath = path.join(clientDir, "tests", `.issue-437-outline-delete-${process.pid}.mjs`);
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
import OutlineListPage from "./src/pages/outlines/OutlineListPage";

export async function runOutlineArchiveAndRestore() {
  let active = [
    {
      id: "ol-1",
      title: "雪夜刀客",
      summary: "边关旧案",
      currentVersion: 3,
      updatedAt: "2026-12-16T08:00:00.000Z",
      boundNovelId: "novel-99",
      outlineCounts: { volumes: 2, chapters: 24 },
    },
    {
      id: "ol-2",
      title: "星港遗书",
      summary: "近未来悬疑",
      currentVersion: 1,
      updatedAt: "2026-12-15T08:00:00.000Z",
      boundNovelId: null,
      outlineCounts: { volumes: 1, chapters: 8 },
    },
  ];
  let archived: typeof active = [];
  const calls: string[] = [];

  const origGet = apiClient.get;
  const origDelete = apiClient.delete;
  const origPost = apiClient.post;
  (apiClient as any).get = async (url: string, config?: { params?: { status?: string } }) => {
    calls.push(\`GET \${url}\${config?.params?.status ? \`?status=\${config.params.status}\` : ""}\`);
    if (url === "/outlines" && config?.params?.status === "archived") {
      return { data: { success: true, data: archived } };
    }
    if (url === "/outlines") {
      return { data: { success: true, data: active } };
    }
    throw new Error(\`Unexpected GET \${url}\`);
  };
  (apiClient as any).delete = async (url: string) => {
    calls.push(\`DELETE \${url}\`);
    const id = url.replace("/outlines/", "");
    const target = active.find((item) => item.id === id);
    if (!target) throw new Error("Not found");
    active = active.filter((item) => item.id !== id);
    archived = [target, ...archived];
    return { data: { success: true, data: { ...target, status: "archived" } } };
  };
  (apiClient as any).post = async (url: string) => {
    calls.push(\`POST \${url}\`);
    const match = url.match(/^\\/outlines\\/([^/]+)\\/restore$/);
    if (!match) throw new Error(\`Unexpected POST \${url}\`);
    const target = archived.find((item) => item.id === match[1]);
    if (!target) throw new Error("Not found");
    archived = archived.filter((item) => item.id !== match[1]);
    active = [target, ...active];
    return { data: { success: true, data: { ...target, status: "active" } } };
  };

  const rootEl = document.getElementById("root")!;
  const root = createRoot(rootEl);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { gcTime: Infinity },
    },
  });
  const flush = async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  };

  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <OutlineListPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await flush();

    // Open delete confirmation dialog for bound outline "雪夜刀客"
    const deleteBtn = document.querySelector("button[aria-label='删除大纲「雪夜刀客」']") as HTMLButtonElement;
    assertDeleteBtn: if (!deleteBtn) throw new Error("Missing delete button for 雪夜刀客");
    await act(async () => { deleteBtn.click(); });
    await flush();

    const dialogText = document.querySelector("[role='dialog']")?.textContent ?? "";
    const mentionsBoundBookSafe = dialogText.includes("已生成的小说正文与资料不会被删除");

    // Confirm deletion
    const confirmBtn = [...document.querySelectorAll("[role='dialog'] button")].find(
      (btn) => btn.textContent?.trim() === "确认删除",
    ) as HTMLButtonElement;
    await act(async () => { confirmBtn.click(); });
    await flush();

    const activeStillHasDeleted = Boolean(document.querySelector("button[aria-label='删除大纲「雪夜刀客」']"));
    const archivedToggle = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent?.includes("已归档大纲（1）"),
    ) as HTMLButtonElement | undefined;
    const hasArchivedToggle = Boolean(archivedToggle);

    // Expand archived section and restore "雪夜刀客"
    await act(async () => { archivedToggle?.click(); });
    await flush();
    const restoreBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent?.trim() === "恢复到列表",
    ) as HTMLButtonElement;
    await act(async () => { restoreBtn.click(); });
    await flush();

    const restoredBackInActive = Boolean(document.querySelector("button[aria-label='删除大纲「雪夜刀客」']"));

    return {
      mentionsBoundBookSafe,
      activeStillHasDeleted,
      hasArchivedToggle,
      restoredBackInActive,
      calls,
    };
  } finally {
    await act(async () => root.unmount());
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    queryClient.clear();
    (apiClient as any).get = origGet;
    (apiClient as any).delete = origDelete;
    (apiClient as any).post = origPost;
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
  const restore = [];
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "MutationObserver", "getComputedStyle", "localStorage", "sessionStorage"]) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => (descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]));
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  const actDesc = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  restore.push(() => (actDesc ? Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", actDesc) : delete globalThis.IS_REACT_ACT_ENVIRONMENT));
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });

  try {
    const { runOutlineArchiveAndRestore } = await import(pathToFileURL(bundlePath).href);
    const result = await runOutlineArchiveAndRestore();
    assert.equal(result.mentionsBoundBookSafe, true);
    assert.equal(result.activeStillHasDeleted, false);
    assert.equal(result.hasArchivedToggle, true);
    assert.equal(result.restoredBackInActive, true);
    assert.ok(result.calls.includes("DELETE /outlines/ol-1"));
    assert.ok(result.calls.includes("POST /outlines/ol-1/restore"));
  } finally {
    for (const reset of restore.reverse()) reset();
    dom.window.close();
    if (fs.existsSync(bundlePath)) fs.unlinkSync(bundlePath);
  }
});

test("DesktopDataBackupCard displays local backup counts and triggers desktop export/import/openDir IPC", async () => {
  const clientDir = fileURLToPath(new URL("../", import.meta.url));
  const bundlePath = path.join(clientDir, "tests", `.issue-437-desktop-backup-card-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");

  await build({
    stdin: {
      resolveDir: clientDir,
      loader: "tsx",
      contents: `
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import DesktopDataBackupCard from "./src/components/layout/DesktopDataBackupCard";

export async function runDesktopBackupCard() {
  const rootEl = document.getElementById("root")!;
  const root = createRoot(rootEl);
  const flush = async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  };
  try {
    await act(async () => { root.render(<DesktopDataBackupCard />); });
    await flush();

    const text = document.body.textContent ?? "";
    const exportBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("导出完整备份包")) as HTMLButtonElement;
    const importBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("从备份包导入恢复")) as HTMLButtonElement;
    const openDirBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("打开自动备份目录")) as HTMLButtonElement;

    await act(async () => { exportBtn.click(); });
    await flush();
    const textAfterExport = document.body.textContent ?? "";

    await act(async () => { importBtn.click(); });
    await flush();
    await act(async () => { openDirBtn.click(); });
    await flush();

    return { text, textAfterExport };
  } finally {
    await act(async () => root.unmount());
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
  const ipcCalls = [];
  dom.window.__AI_NOVEL_RUNTIME__ = { mode: "desktop", isPackaged: true };
  dom.window.__AI_NOVEL_DESKTOP__ = {
    getDataBackupSnapshot: async () => {
      ipcCalls.push("snapshot");
      return {
        appDataDir: "C:/Users/demo/AppData/Local/AI-Novel-Writing-Assistant-v2",
        databasePath: "C:/Users/demo/AppData/Local/AI-Novel-Writing-Assistant-v2/data/dev.db",
        databaseExists: true,
        databaseBytes: 2 * 1024 * 1024,
        novelCount: 5,
        outlineCount: 3,
        imageFileCount: 12,
        imageBytes: 8 * 1024 * 1024,
        dataStorageFileCount: 2,
        backupDirectory: "C:/Users/demo/AppData/Local/AI-Novel-Writing-Assistant-v2/backups/full-restores",
      };
    },
    exportDataBackup: async () => {
      ipcCalls.push("export");
      return {
        cancelled: false,
        filePath: "Z:/NAS/Biz-Novel-Studio-backup-2026-12-17.zip",
        archiveBytes: 9 * 1024 * 1024,
        exportedAt: "2026-12-17T03:00:00.000Z",
        novelCount: 5,
        outlineCount: 3,
        imageFileCount: 12,
        dataStorageFileCount: 2,
      };
    },
    importDataBackup: async () => {
      ipcCalls.push("import");
      return { scheduled: true, cancelled: false, sourcePath: "Z:/NAS/Biz-Novel-Studio-backup-2026-12-17.zip" };
    },
    openDataBackupDirectory: async () => {
      ipcCalls.push("openDir");
    },
  };

  const restore = [];
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "Event", "MouseEvent", "localStorage", "sessionStorage"]) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => (descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]));
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  const actDesc = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  restore.push(() => (actDesc ? Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", actDesc) : delete globalThis.IS_REACT_ACT_ENVIRONMENT));
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });

  try {
    const { runDesktopBackupCard } = await import(pathToFileURL(bundlePath).href);
    const result = await runDesktopBackupCard();
    assert.match(result.text, /5 本小说/);
    assert.match(result.text, /3 份大纲/);
    assert.match(result.text, /12 个图片资源/);
    assert.match(result.text, /10\.0 MB/);
    assert.match(result.textAfterExport, /Z:\/NAS\/Biz-Novel-Studio-backup-2026-12-17\.zip/);
    assert.ok(ipcCalls.includes("snapshot"));
    assert.ok(ipcCalls.includes("export"));
    assert.ok(ipcCalls.includes("import"));
    assert.ok(ipcCalls.includes("openDir"));
  } finally {
    for (const reset of restore.reverse()) reset();
    dom.window.close();
    if (fs.existsSync(bundlePath)) fs.unlinkSync(bundlePath);
  }
});
