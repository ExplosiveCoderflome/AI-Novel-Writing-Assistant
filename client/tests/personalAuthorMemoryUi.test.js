import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { mountEnvironment } from "./support/strictComponentHarness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

test("Personal Writing Memory is a top-level asset & navbar slide-over drawer with zero overlap against Style Engine or Anti-AI Rules", () => {
  const routerSrc = fs.readFileSync(path.join(clientRoot, "src/router/index.tsx"), "utf8");
  const sidebarSrc = fs.readFileSync(path.join(clientRoot, "src/components/layout/Sidebar.tsx"), "utf8");
  const navbarSrc = fs.readFileSync(path.join(clientRoot, "src/components/layout/Navbar.tsx"), "utf8");
  const shellSrc = fs.readFileSync(path.join(clientRoot, "src/pages/settings/components/SettingsShell.tsx"), "utf8");
  const overviewSrc = fs.readFileSync(path.join(clientRoot, "src/pages/settings/views/SettingsOverviewPage.tsx"), "utf8");
  const mobileSrc = fs.readFileSync(path.join(clientRoot, "src/components/layout/mobile/mobileSiteNavigation.ts"), "utf8");
  const pageSrc = fs.readFileSync(path.join(clientRoot, "src/pages/authorMemory/AuthorMemoryPage.tsx"), "utf8");
  const streamSrc = fs.readFileSync(path.join(clientRoot, "src/pages/authorMemory/AuthorMemoryStream.tsx"), "utf8");

  assert.match(routerSrc, /path:\s*"author-memory"/);
  assert.match(routerSrc, /AuthorMemoryPage/);
  assert.match(sidebarSrc, /title:\s*"assets",\s*items:\s*\[\s*\{\s*to:\s*"\/author-memory"/);
  assert.match(navbarSrc, /AuthorMemoryDrawer/);
  assert.doesNotMatch(shellSrc, /author-memory/);
  assert.doesNotMatch(overviewSrc, /author-memory/);
  assert.match(mobileSrc, /key:\s*"author-memory"/);

  // Calm Personal Agent layout: WorkspaceColumns + live preview, clear division links to Style Engine & Anti-AI Rules, zero KPI tiles or native <select>
  assert.match(pageSrc, /WorkspaceColumns/);
  assert.match(pageSrc, /AuthorMemoryLivePreview/);
  assert.match(streamSrc, /\/style-engine/);
  assert.match(streamSrc, /\/anti-ai-rules/);
  assert.doesNotMatch(pageSrc, /AssetLibraryStatusGrid/);
  assert.doesNotMatch(pageSrc, /mx-auto\s+w-full\s+max-w-/);
  assert.doesNotMatch(pageSrc, /<select[\s>]/);
  assert.doesNotMatch(streamSrc, /<select[\s>]/);
});

test("AuthorMemoryPage renders personal profile, toggles global inheritance, and updates rules", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/author-memory", [
    "export { default as AuthorMemoryPage } from './pages/authorMemory/AuthorMemoryPage';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");
  await components.setLocale("zh-CN");

  let profileState = {
    version: 1,
    defaultInheritForNovels: false,
    writingIdentity: "冷峻克制，重人物自洽",
    personalRedLines: ["不写强行降智的误会"],
    rules: [
      {
        id: "pap-1",
        dimension: "emotion",
        title: "用具体动作传达情绪",
        ruleStatement: "优先使用动作细节替代心理直白剖析。",
        rationale: "留白更有余韵",
        genreTags: ["悬疑"],
        active: true,
        source: "promoted_from_novel",
        sourceNovelId: "n-1",
        sourceNovelTitle: "旧雨录",
        createdAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
      },
    ],
    updatedAt: "2027-01-01T00:00:00.000Z",
  };

  const requests = [];
  const origGet = components.apiClient.get;
  const origPut = components.apiClient.put;
  const origPost = components.apiClient.post;
  const origPatch = components.apiClient.patch;
  components.apiClient.patch = async (url, body) => {
    requests.push({ method: "PATCH", url, body });
    if (body.expectedUpdatedAt !== profileState.rules[0].updatedAt) throw new Error("Stale memory");
    return { data: { success: true, data: { profile: profileState, rule: profileState.rules[0] } } };
  };
  t.after(() => { components.apiClient.patch = origPatch; });
  components.apiClient.get = async (url) => {
    requests.push({ method: "GET", url });
    if (url === "/author-memory") {
      return { data: { success: true, data: profileState } };
    }
    return { data: { success: true, data: null } };
  };
  components.apiClient.put = async (url, body) => {
    requests.push({ method: "PUT", url, body });
    if (url === "/author-memory/profile") {
      profileState = { ...profileState, ...body };
      return { data: { success: true, data: profileState } };
    }
    return { data: { success: true, data: profileState } };
  };
  components.apiClient.post = async (url, body) => {
    requests.push({ method: "POST", url, body });
    return { data: { success: true, data: { profile: profileState } } };
  };
  t.after(() => {
    components.apiClient.get = origGet;
    components.apiClient.put = origPut;
    components.apiClient.post = origPost;
  });

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });

  try {
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(
            MemoryRouter,
            { initialEntries: ["/author-memory"] },
            createElement(components.AuthorMemoryPage),
          ),
        ),
      );
    });
    await flush();

    assert.match(container.textContent, /我的创作记忆/);
    assert.match(container.textContent, /AI 眼中的你/);
    assert.match(container.textContent, /优先使用动作细节替代心理直白剖析/);
    assert.match(container.textContent, /记于《旧雨录》/);
    assert.match(container.textContent, /写法引擎/);
    assert.match(container.textContent, /反 AI 规则/);

    const toggleSwitch = container.querySelector('[role="switch"]');
    assert.ok(toggleSwitch, "inline default inheritance switch must render");
    await act(async () => {
      toggleSwitch.click();
    });
    await flush();

    const putCall = requests.find((req) => req.method === "PUT" && req.url === "/author-memory/profile");
    assert.ok(putCall, "clicking switch must PUT /author-memory/profile");
    assert.equal(putCall.body.defaultInheritForNovels, true);

    const edit = () => container.querySelector('article button[aria-label="编辑"]');
    await act(async () => edit().click());
    const tags = container.querySelector('article form input[type="text"]');
    assert.ok(tags);
    const view = document.defaultView;
    await act(async () => {
      Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, "value").set.call(tags, "历史");
      tags.dispatchEvent(new view.Event("input", { bubbles: true }));
    });
    // A background refresh must not advance an already open form's edit version.
    const original = profileState.rules[0];
    const newer = { ...original, ruleStatement: "新内容", updatedAt: "2027-01-01T00:01:00.000Z" };
    profileState = { ...profileState, rules: [newer] };
    await act(async () => queryClient.invalidateQueries());
    await flush();
    assert.match(container.textContent, /新内容/);
    await act(async () => tags.form.querySelector('button[type="submit"]').click());
    await flush();
    const patch = requests.find(req => req.method === "PATCH");
    assert.equal(patch.url, "/author-memory/rules/pap-1");
    assert.deepEqual(patch.body, { expectedUpdatedAt: original.updatedAt, genreTags: ["历史"] });
    assert.equal(container.querySelector('article form input[type="text"]').value, "历史");
    const cancel = Array.from(tags.form.querySelectorAll("button")).find(button => button.textContent === "取消");
    await act(async () => cancel.click());
    await act(async () => edit().click());
    const text = container.querySelector("article form textarea");
    assert.equal(text.value, newer.ruleStatement);
    await act(async () => {
      Object.getOwnPropertyDescriptor(view.HTMLTextAreaElement.prototype, "value").set.call(text, "新句子");
      text.dispatchEvent(new view.Event("input", { bubbles: true }));
    });
    await act(async () => text.form.querySelector('button[type="submit"]').click());
    await flush();
    assert.deepEqual(requests.filter(req => req.method === "PATCH").at(-1).body, {
      expectedUpdatedAt: newer.updatedAt, title: "新句子", ruleStatement: "新句子",
    });
    assert.equal(container.querySelector("article form"), null);
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
  }
});

test("AuthorPreferenceSection renders inherited personal memory without Router, promotes book rules, and mutes inherited rules locally", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { AuthorPreferenceSection } from './pages/directorNext/workspace/studio/AuthorPreferenceSection';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const requests = [];
  const origGet = components.apiClient.get;
  const origPost = components.apiClient.post;
  const origPut = components.apiClient.put;
  components.apiClient.get = async (url) => {
    requests.push({ method: "GET", url });
    return {
      data: {
        success: true,
        data: {
          novelId: "novel-ui-1",
          totalActive: 1,
          groups: [
            {
              scope: "book",
              rules: [
                {
                  id: "book-rule-1",
                  novelId: "novel-ui-1",
                  dimension: "dialogue",
                  title: "对白多留潜台词",
                  ruleStatement: "人物对话尽量克制，少解释意图。",
                  scope: "book",
                  exceptions: [],
                  examples: [],
                  active: true,
                  crossBookAllowed: false,
                  confirmedAt: "2027-01-01T00:00:00.000Z",
                },
              ],
            },
          ],
          characters: [],
          sceneTagOptions: [],
          personalMemory: {
            globalDefaultInherit: true,
            inheritMode: "default",
            effectiveInherited: true,
            novelGenreName: "东方奇幻",
            writingIdentity: "偏爱克制冷峻的节奏",
            muteWritingIdentity: false,
            personalRedLines: ["不写廉价机械降神"],
            mutedRedLines: [],
            rules: [
              {
                id: "pap-uni",
                dimension: "emotion",
                title: "用动作表达情绪",
                ruleStatement: "优先使用日常细节表现悲伤。",
                rationale: null,
                genreTags: [],
                active: true,
                source: "manual",
                createdAt: "2027-01-01T00:00:00.000Z",
                updatedAt: "2027-01-01T00:00:00.000Z",
                mutedForBook: false,
                genreMatched: true,
              },
              {
                id: "pap-suspense",
                dimension: "plot",
                title: "物证客观呈现",
                ruleStatement: "不提前点破真相。",
                rationale: null,
                genreTags: ["悬疑"],
                active: true,
                source: "manual",
                createdAt: "2027-01-01T00:00:00.000Z",
                updatedAt: "2027-01-01T00:00:00.000Z",
                mutedForBook: false,
                genreMatched: false,
              },
            ],
          },
        },
      },
    };
  };
  components.apiClient.post = async (url, body) => {
    requests.push({ method: "POST", url, body });
    return { data: { success: true, data: { created: true } } };
  };
  components.apiClient.put = async (url, body) => {
    requests.push({ method: "PUT", url, body });
    return { data: { success: true, data: {} } };
  };
  t.after(() => {
    components.apiClient.get = origGet;
    components.apiClient.post = origPost;
    components.apiClient.put = origPut;
  });

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });

  try {
    // Deliberately render OUTSIDE Router to ensure MemorySettingsLink uses Router-safe fallback
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(components.AuthorPreferenceSection, { novelId: "novel-ui-1" }),
        ),
      );
    });
    await flush();

    assert.match(container.textContent, /本书继承的个人创作记忆/);
    assert.match(container.textContent, /偏爱克制冷峻的节奏/);
    assert.match(container.textContent, /用动作表达情绪/);
    assert.match(container.textContent, /题材未匹配（本书不生效）/);

    const promoteBtn = Array.from(container.querySelectorAll("button"))
      .find((btn) => btn.textContent?.includes("存为长期偏好"));
    assert.ok(promoteBtn, "promote-to-personal button must render on book rule");
    await act(async () => { promoteBtn.click(); });
    await flush();
    assert.ok(
      requests.some((req) => req.method === "POST" && req.url === "/novels/novel-ui-1/v1/preferences/book-rule-1/promote-to-personal"),
      "clicking promote must POST promote-to-personal",
    );

    const inheritedRuleNode = container.querySelector('[data-testid="inherited-personal-rule"]');
    const muteBtn = Array.from(inheritedRuleNode.querySelectorAll("button"))
      .find((btn) => btn.textContent?.includes("本书暂不启用"));
    assert.ok(muteBtn, "mute-for-book button must render on active genre-matched personal rule");
    await act(async () => { muteBtn.click(); });
    await flush();
    const policyPut = requests.find((req) => req.method === "PUT" && req.url === "/novels/novel-ui-1/v1/preferences/personal-policy");
    assert.ok(policyPut, "muting an inherited rule must PUT personal-policy");
    assert.deepEqual(policyPut.body.mutedPersonalRuleIds, ["pap-uni"]);
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
  }
});

test("BookFeedbackRulesDrawer promotes editor-marked AI traces to global Anti-AI Rules and excerpt-free My Memory", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { BookFeedbackRulesDrawer } from './pages/directorNext/workspace/editing/BookFeedbackRulesDrawer';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const posts = [];
  const origPost = components.apiClient.post;
  components.apiClient.post = async (url, body) => {
    posts.push({ url, body });
    return { data: { success: true, data: { created: true } } };
  };
  t.after(() => {
    components.apiClient.post = origPost;
  });

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });

  try {
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(components.BookFeedbackRulesDrawer, {
            novelId: "novel-fb-1",
            summary: {
              profileId: "sp-1",
              profileName: "《雨夜》作者写法纠偏",
              isBookOwned: true,
              contrastPairs: [
                {
                  aiPattern: "他深吸一口气，眼神中闪过一丝复杂的情绪（甲书私密原句）",
                  preferred: "用具体手部动作和沉默停顿表现犹豫",
                  note: "AI 味太重 · 避免直白心理总结",
                },
              ],
            },
            removingPattern: null,
            onRemove: () => {},
          }),
        ),
      );
    });
    await flush();

    const antiAiBtn = Array.from(container.querySelectorAll("button"))
      .find((btn) => btn.textContent?.includes("加入全局反 AI 规则"));
    assert.ok(antiAiBtn, "Add to Anti-AI Rules button must render");
    await act(async () => { antiAiBtn.click(); });
    await flush();

    const antiAiPost = posts.find((item) => item.url === "/anti-ai-rules/from-feedback");
    assert.ok(antiAiPost, "clicking button must POST /anti-ai-rules/from-feedback");
    assert.equal(antiAiPost.body.globalBaselineEnabled, true);

    const memoryBtn = Array.from(container.querySelectorAll("button"))
      .find((btn) => btn.textContent?.includes("存入我的记忆"));
    assert.ok(memoryBtn, "Save to My Memory button must render");
    await act(async () => { memoryBtn.click(); });
    await flush();

    const memoryPost = posts.find((item) => item.url === "/author-memory/rules");
    assert.ok(memoryPost, "clicking Save to My Memory must POST /author-memory/rules");
    assert.equal(memoryPost.body.memoryKind, "craft");
    assert.ok(!JSON.stringify(memoryPost.body).includes("甲书私密原句"), "private manuscript excerpt must be stripped before entering My Memory");
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
  }
});
