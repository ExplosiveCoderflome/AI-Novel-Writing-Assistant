import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import zhAgent from "../src/i18n/locales/zh-CN/features/agentConversation/messages.ts";
import enAgent from "../src/i18n/locales/en/features/agentConversation/messages.ts";
import zhErrors from "../src/i18n/locales/zh-CN/serviceErrors.ts";
import enErrors from "../src/i18n/locales/en/serviceErrors.ts";
import zhPromptWb from "../src/i18n/locales/zh-CN/features/promptWorkbench/messages.ts";
import enPromptWb from "../src/i18n/locales/en/features/promptWorkbench/messages.ts";
import { atlasScopes } from "../src/pages/promptWorkbench/creationFlow/atlas/atlasTopics.ts";
import {
  ASSISTANT_ATTACHMENT_LIMITS,
  ASSISTANT_CONTEXT_SECTIONS_BY_KIND,
  createDefaultAssistantContextConfig,
} from "../../shared/dist/types/assistantEnhancements.js";
import { nodeStyles } from "./support/nodeStyles.js";

test("#508 agentConversation i18n keys stay 1:1 aligned between zh-CN and en", () => {
  const zhKeys = Object.keys(zhAgent).sort();
  const enKeys = Object.keys(enAgent).sort();
  assert.deepEqual(enKeys, zhKeys);

  // Every context section across all 3 assistants has both zh-CN and en labels
  for (const sections of Object.values(ASSISTANT_CONTEXT_SECTIONS_BY_KIND)) {
    for (const section of sections) {
      const key = `contextSection_${section}`;
      assert.equal(typeof zhAgent[key], "string", `missing zh-CN ${key}`);
      assert.equal(typeof enAgent[key], "string", `missing en ${key}`);
    }
  }
});

test("#508 assistant serviceErrors keys match between zh-CN and en", () => {
  const zhKeys = Object.keys(zhErrors).filter((key) => key.startsWith("assistant")).sort();
  const enKeys = Object.keys(enErrors).filter((key) => key.startsWith("assistant")).sort();
  assert.ok(zhKeys.length >= 16);
  assert.deepEqual(enKeys, zhKeys);
});

test("#508 default assistant context configs and attachment limits stay consistent", () => {
  for (const kind of ["book_opening", "book_edit", "outline_workbench"]) {
    const cfg = createDefaultAssistantContextConfig(kind);
    assert.equal(cfg.autoSummarize, true);
    assert.equal(cfg.maxHistoryTurns, 12);
    assert.deepEqual(cfg.includedSections, [...ASSISTANT_CONTEXT_SECTIONS_BY_KIND[kind]]);
  }
  assert.ok(ASSISTANT_ATTACHMENT_LIMITS.maxDocumentBytes > 0);
  assert.ok(ASSISTANT_ATTACHMENT_LIMITS.maxImageBytes > 0);
  assert.ok(ASSISTANT_ATTACHMENT_LIMITS.maxImageThumbnailDataUrlLength > 0);
  assert.ok(ASSISTANT_ATTACHMENT_LIMITS.maxTurnJsonBodyBytes >= (
    ASSISTANT_ATTACHMENT_LIMITS.maxImagesPerTurn * ASSISTANT_ATTACHMENT_LIMITS.maxImageDataUrlLength
    + ASSISTANT_ATTACHMENT_LIMITS.maxImagesPerTurn * ASSISTANT_ATTACHMENT_LIMITS.maxImageThumbnailDataUrlLength
  ));
  assert.ok(ASSISTANT_ATTACHMENT_LIMITS.maxDocumentChars <= ASSISTANT_ATTACHMENT_LIMITS.maxTotalDocumentChars);
});

test("#508 review #3: agent.conversation.compress_summary is wired into Prompt Workbench atlas and i18n", () => {
  const guidanceTopic = atlasScopes
    .find((scope) => scope.id === "tools")
    ?.topics.find((topic) => topic.id === "guidance");
  assert.ok(guidanceTopic);
  assert.ok(guidanceTopic.prompts.some(([id]) => id === "agent.conversation.compress_summary"));
  assert.equal(zhPromptWb.flowCompressAssistantConversationHistory, "压缩助手历史对话");
  assert.equal(enPromptWb.flowCompressAssistantConversationHistory, "Compress assistant conversation history");

  const catalogSource = readFileSync(
    new URL("../src/pages/promptWorkbench/creationFlow/presentation/atlasCatalog.ts", import.meta.url),
    "utf8",
  );
  assert.match(catalogSource, /"agent\.conversation\.compress_summary":\s*"flowCompressAssistantConversationHistory"/);

  const previewSource = readFileSync(
    new URL("../src/pages/promptWorkbench/hooks/usePromptPreview.ts", import.meta.url),
    "utf8",
  );
  assert.match(previewSource, /prompt\.id === "agent\.conversation\.compress_summary"/);
});

test("#508 review #5: BookOpeningAgentPage forwards writingLanguage to AssistantContextPanel", () => {
  const pageSource = readFileSync(
    new URL("../src/pages/directorNext/openingAgent/BookOpeningAgentPage.tsx", import.meta.url),
    "utf8",
  );
  const matches = pageSource.match(/writingLanguage=\{state\?\.brief\?\.writingLanguage \?\? initialWritingLanguage\}/g) ?? [];
  assert.equal(matches.length, 2);
});

async function until(check) {
  for (let i = 0; i < 60; i += 1) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("Timed out waiting for UI state");
}

test("#508 review P1-2 & #5 client DOM: outline starter/review propagate active sessionId and context panel forwards writingLanguage", async (t) => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const bundle = new URL(`./.assistant-508-dom-${process.pid}.mjs`, import.meta.url);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM("<main></main>", { url: "http://localhost/" });
  const globals = new Map();
  for (const [key, value] of Object.entries({
    window: dom.window,
    DocumentFragment: dom.window.DocumentFragment,
    Element: dom.window.Element,
    Node: dom.window.Node,
    HTMLElement: dom.window.HTMLElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    FormData: dom.window.FormData,
    sessionStorage: dom.window.sessionStorage,
    localStorage: dom.window.localStorage,
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

  let runtime, mounted;
  t.after(async () => {
    if (mounted) {
      await runtime?.act(async () => mounted.app.unmount()).catch(() => {});
      mounted.cache.clear();
      mounted = undefined;
    }
    dom.window.close();
    for (const [key, old] of globals) {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    }
    await unlink(bundle).catch((err) => { if (err.code !== "ENOENT") throw err; });
  });

  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: {
      resolveDir: root,
      loader: "tsx",
      contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { MemoryRouter, Route, Routes } from "react-router-dom";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import Workspace from "./src/pages/outlines/OutlineWorkspacePage";
        import { AssistantContextPanel } from "./src/components/agentConversation/AssistantContextPanel";
        export { atlasPromptTitleById } from "./src/pages/promptWorkbench/creationFlow/presentation/atlasCatalog";
        export { apiClient } from "./src/api/client";
        export { act } from "react";
        export { setLocale } from "./src/i18n";
        export function mountWorkspace(path) {
          const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
          const app = createRoot(document.querySelector("main"));
          app.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={[path]}><Routes><Route path="/outlines/:id" element={<Workspace />} /></Routes></MemoryRouter></QueryClientProvider>);
          return { app, cache };
        }
        export function mountContextPanel(props) {
          const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
          const app = createRoot(document.querySelector("main"));
          app.render(<QueryClientProvider client={cache}><AssistantContextPanel {...props} /></QueryClientProvider>);
          return { app, cache };
        }
      `,
    },
    bundle: true,
    platform: "node",
    packages: "external",
    format: "esm",
    outfile: fileURLToPath(bundle),
    plugins: [nodeStyles],
    alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    define: { "import.meta.env": "{}" },
  });
  runtime = await import(bundle.href);
  await runtime.act(async () => runtime.setLocale("zh-CN"));
  assert.equal(
    runtime.atlasPromptTitleById("agent.conversation.compress_summary", "fallback"),
    "压缩助手历史对话",
  );

  const blankDoc = {
    schemaVersion: 1,
    story: { nodeId: "s", title: "新大纲", premise: "", synopsis: "", theme: "", tone: "", endingDirection: "" },
    volumes: [], chapters: [], characters: [], payoffs: [], facts: [],
  };
  const convReads = [];
  const convWrites = [];
  const sessionTurns = {
    default: [{ id: "def-turn-1", requestText: "默认会话旧问题", replyText: "默认会话旧回复", status: "completed", contextVersion: "1", createdAt: new Date().toISOString(), result: null }],
    outline_clean_1: [],
    outline_branch_1: [{
      id: "branch-turn-1",
      requestText: "支线会话初稿",
      replyText: "支线初稿回复",
      status: "completed",
      contextVersion: "1",
      createdAt: new Date().toISOString(),
      result: { id: "prop-branch-1", kind: "initial_generation", baseVersion: 1, status: "pending", draftSummary: { title: "支线大纲", volumeCount: 0, chapterCount: 0, characterCount: 0 } },
    }],
  };
  const compressCalls = [];

  runtime.apiClient.defaults.adapter = async (config) => {
    const { url, method, params } = config;
    const body = config.data ? JSON.parse(config.data) : undefined;
    const reply = (data) => ({ config, data: { success: true, data }, headers: {}, status: 200, statusText: "OK" });
    if (url === "/outlines/p") return reply({ id: "p", title: "新大纲", currentVersion: 1, document: blankDoc });
    if (url.endsWith("/book-binding")) return reply(null);
    if (url.endsWith("/revisions")) return reply([{ id: "r1", version: 1 }]);
    if (url.endsWith("/proposals")) return reply([]);
    if (url.includes("/assistant-sessions/") && url.endsWith("/sessions")) return reply([]);
    if (url.includes("/assistant-sessions/vision-capability")) return reply(null);
    if (url.includes("/compress")) {
      compressCalls.push({ url, body });
      return reply({
        summaryText: "Compressed",
        keyDecisions: [],
        openQuestions: [],
        summarizedUpToTurnId: "t1",
        summarizedTurnCount: 2,
        updatedAt: new Date().toISOString(),
      });
    }
    if (url === "/outlines/p/conversation" && method === "get") {
      const sid = params?.sessionId ?? "default";
      convReads.push(sid);
      return reply(structuredClone(sessionTurns[sid] ?? []));
    }
    if (url === "/outlines/p/conversation/turns" && method === "post") {
      const sid = body.sessionId ?? "default";
      convWrites.push({ sid, body });
      const turn = { id: body.requestId, requestText: body.requestText, replyText: null, status: "running", contextVersion: "1", createdAt: new Date().toISOString(), result: null };
      sessionTurns[sid] = [...(sessionTurns[sid] ?? []), turn];
      return reply({ turnId: body.requestId });
    }
    if (url === "/outlines/p/proposals/prop-branch-1") {
      return reply({
        id: "prop-branch-1",
        projectId: "p",
        baseVersion: 1,
        kind: "initial_generation",
        status: "pending",
        sessionId: "outline_branch_1",
        proposalJson: JSON.stringify({
          storyFields: { title: "支线大纲", premise: "前提", synopsis: "梗概", theme: "", tone: "", endingDirection: "" },
          volumes: [], chapters: [], characters: [], payoffs: [], facts: [],
        }),
      });
    }
    return reply([]);
  };

  // 1. Blank outline switched to clean session must NOT show default history, and IdeaStarter actions must send sessionId
  window.localStorage.setItem("outline-conversation-session:p", "outline_clean_1");
  await runtime.act(async () => { mounted = runtime.mountWorkspace("/outlines/p"); });
  const textarea = await until(() => document.querySelector("#outline-story-idea"));
  assert.ok(!document.body.textContent.includes("默认会话旧回复"));
  assert.ok(convReads.every((sid) => sid === "outline_clean_1"));

  await runtime.act(async () => {
    const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "先帮我想一想");
    btn.click();
  });
  await until(() => convWrites.length === 1);
  assert.equal(convWrites[0].sid, "outline_clean_1");
  assert.equal(convWrites[0].body.sessionId, "outline_clean_1");
  assert.equal(sessionTurns.default.length, 1, "default session must stay untouched");

  const storedKey = Object.keys(window.sessionStorage).find((k) => k.includes("outline-active-turn:p"));
  assert.ok(storedKey);
  assert.equal(JSON.parse(window.sessionStorage.getItem(storedKey)).sessionId, "outline_clean_1");

  await runtime.act(async () => mounted.app.unmount());
  mounted.cache.clear();
  window.sessionStorage.clear();
  convReads.length = 0;
  convWrites.length = 0;

  // 2. Clean session generate_initial action also propagates sessionId
  await runtime.act(async () => { mounted = runtime.mountWorkspace("/outlines/p"); });
  sessionTurns.outline_clean_1 = [];
  const textarea2 = await until(() => document.querySelector("#outline-story-idea"));
  await runtime.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setter.call(textarea2, "一个关于时间邮局的故事");
    textarea2.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await runtime.act(async () => {
    const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "根据这个想法生成初稿");
    btn.click();
  });
  await until(() => convWrites.length === 1);
  assert.equal(convWrites[0].body.action, "generate_initial");
  assert.equal(convWrites[0].body.sessionId, "outline_clean_1");

  await runtime.act(async () => mounted.app.unmount());
  mounted.cache.clear();
  window.sessionStorage.clear();
  convReads.length = 0;
  convWrites.length = 0;

  // 3. Review reading of a non-default session proposal reads that session's history and sends follow-ups to it
  window.localStorage.setItem("outline-conversation-session:p", "default");
  await runtime.act(async () => { mounted = runtime.mountWorkspace("/outlines/p?proposalId=prop-branch-1"); });
  const followBtn = await until(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("我想换个方向")));
  await until(() => convReads.includes("outline_branch_1"));
  assert.ok(convReads.includes("outline_branch_1"), "review reading must load the proposal's owning session history");

  await runtime.act(async () => followBtn.click());
  const followTextarea = await until(() => document.querySelector(".outline-review-followup textarea"));
  await runtime.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setter.call(followTextarea, "把节奏再收紧一点");
    followTextarea.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await runtime.act(async () => {
    document.querySelector(".outline-review-followup").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
  await until(() => convWrites.length === 1);
  assert.equal(convWrites[0].sid, "outline_branch_1");
  assert.equal(convWrites[0].body.sessionId, "outline_branch_1");
  assert.equal(convWrites[0].body.parentResultId, "prop-branch-1");
  assert.equal(window.localStorage.getItem("outline-conversation-session:p"), "outline_branch_1");

  await runtime.act(async () => mounted.app.unmount());
  mounted.cache.clear();

  // 4. AssistantContextPanel forwards explicit writingLanguage on manual compress
  await runtime.act(async () => {
    mounted = runtime.mountContextPanel({
      assistantKind: "book_opening",
      resourceId: "global",
      sessionId: "open_en_1",
      writingLanguage: "en",
      open: true,
      onOpenChange: () => {},
      onChanged: () => {},
    });
  });
  const compressBtn = await until(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("立即压缩摘要")));
  await runtime.act(async () => compressBtn.click());
  await until(() => compressCalls.length === 1);
  assert.deepEqual(compressCalls[0].body, { writingLanguage: "en" });

  await runtime.act(async () => mounted.app.unmount());
  mounted.cache.clear();
  mounted = undefined;
});
