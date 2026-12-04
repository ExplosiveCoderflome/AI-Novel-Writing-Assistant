import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("home links, disclosure defaults and cached onboarding guidance change language without rewriting user text", async t => {
  const { require, dom, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { default as LanguageSelect } from './components/i18n/LanguageSelect';",
    "export { default as HomepageLink } from './components/layout/ProjectHomepageLink';",
    "export { default as Summary } from './pages/novels/components/CollapsibleSummary';",
    "export { default as SetupNotice } from './components/onboarding/CreationSetupNotice';",
    "export { default as FirstNovel } from './components/onboarding/FirstNovelJourneyStrip';",
    "export { default as Help } from './pages/help/HelpPage';",
    "export { queryKeys } from './api/queryKeys';",
  ]);
  const { HomepageLink, Summary, SetupNotice, FirstNovel, Help, LanguageSelect, queryKeys } = components;
  const { createElement: h, act } = require("react");
  const { createRoot } = require("react-dom/client");
  const { MemoryRouter } = require("react-router-dom");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  // Synthetic responses retain their fallback strings, opaque title and routing.
  const status = {
    readyForCreation: false, blockingReasons: ["还有 11 类创作任务没有可用模型路由。"],
    blockingReasonUiMessages: [{ key: "onboarding:completion.unroutedTasks", params: { count: 11 } }],
  };
  const journey = {
    graduated: false, currentMilestone: "environment", completedCount: 0, totalCount: 5,
    headline: "先完成一次快捷配置", headlineUiMessage: { key: "onboarding:completion.headlineSetup" },
    description: "合成说明", descriptionUiMessage: { key: "onboarding:journey.setupDescription" },
    reason: "合成原因", reasonUiMessage: { key: "onboarding:journey.setupReason" },
    primaryAction: { kind: "open_quick_setup", route: "/help", label: "快捷配置模型", labelUiMessage: { key: "onboarding:journey.setupAction" } },
    novel: { id: "synthetic-book", title: "合成作品原名", creationExperience: "simple" }, directorTask: null,
    milestones: [{
      key: "idea_direction", status: "completed", title: "灵感与方向", description: "测试里程碑",
      titleUiMessage: { key: "onboarding:journey.milestones.idea_direction.title" },
      descriptionUiMessage: { key: "onboarding:journey.milestones.idea_direction.description" },
      resultSummary: "《合成作品原名》", resultSummaryUiMessage: { key: "onboarding:journey.bookTitle", params: { title: "合成作品原名" } },
    }],
    optionalEnhancements: [{
      key: "knowledge", title: "知识库", description: "测试增强项", route: "/knowledge",
      titleUiMessage: { key: "onboarding:journey.enhancements.knowledge.title" },
      descriptionUiMessage: { key: "onboarding:journey.enhancements.knowledge.description" },
    }],
  };
  const setData = (key, data) => queries.setQueryData(key, { success: true, data });
  setData(queryKeys.settings.quickSetup, status);
  setData(queryKeys.onboarding.firstNovel, journey);
  const original = JSON.stringify({ status, journey });
  const root = createRoot(document.getElementById("root"));
  try {
    await act(async () => root.render(h(QueryClientProvider, { client: queries }, h(MemoryRouter, {},
      h(LanguageSelect), h(HomepageLink), h("details", {}, h("summary", {}, h(Summary, { title: "合成分组", description: "测试说明" }))),
      h(Summary, { title: "自定义", description: "自定义说明", collapsedLabel: "我的展开标签", expandedLabel: "我的收起标签" }),
      h(SetupNotice), h(FirstNovel), h(Help)))));
    const homepage = document.querySelector('a[href="https://biznovelstudio.com"]');
    const details = document.querySelector("details");
    const guide = document.querySelector('section[aria-label="第一本书向导"] p');
    const helpHeading = document.querySelector("h1");
    const select = document.querySelector('button[role="combobox"][aria-label="界面语言"]');
    assert.ok(select);
    const changeLanguage = async locale => {
      const targetLabel = locale === "en" ? "English" : "简体中文";
      await act(async () => {
        select.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      const option = [...document.querySelectorAll('[role="option"]')].find(node => node.textContent.trim() === targetLabel);
      assert.ok(option, `missing option ${targetLabel}`);
      await act(async () => {
        option.dispatchEvent(new dom.window.MouseEvent("pointermove", { bubbles: true }));
        option.dispatchEvent(new dom.window.MouseEvent("pointerup", { bubbles: true }));
        option.click();
      });
    };
    assert.equal(homepage.textContent, "项目首页");
    assert.match(details.textContent, /展开查看.*收起内容/);
    assert.match(document.body.textContent, /还有 11 类创作任务没有可用模型路由/);
    assert.match(guide.textContent, /先完成一次快捷配置/);
    assert.equal(helpHeading.textContent, journey.headline);
    await act(async () => details.querySelector("summary").click());
    assert.equal(details.open, true);

    await changeLanguage("en");
    assert.equal(homepage.textContent, "Project homepage");
    assert.equal(homepage.getAttribute("aria-label"), "Open project homepage");
    assert.equal(homepage.href, "https://biznovelstudio.com/");
    assert.equal(details.open, true);
    assert.match(details.textContent, /Show details.*Hide details/);
    assert.match(document.body.textContent, /我的展开标签我的收起标签/);
    assert.match(document.body.textContent, /11 types of writing tasks still need a model route/);
    assert.match(guide.textContent, /Start with quick setup/);
    assert.equal(helpHeading.textContent, "Start with quick setup");
    assert.match(document.body.textContent, /Choose one text model/);
    assert.match(document.body.textContent, /all need a reliable model connection/);
    assert.ok([...document.querySelectorAll("button")].some(button => button.textContent.trim() === "Set up a model"));
    assert.match(document.querySelector("li").textContent, /Idea and direction.*one-sentence idea.*“合成作品原名”/);
    assert.match(document.querySelector('a[href="/knowledge"]').textContent, /Knowledge base.*Add reference material/);
    assert.equal(JSON.stringify({ status, journey }), original);

    await act(async () => {
      setData(queryKeys.onboarding.firstNovel, {
        ...journey, headline: "旧版本的原始建议", headlineUiMessage: undefined,
        description: "外部错误原文", descriptionUiMessage: undefined,
      });
      setData(queryKeys.settings.quickSetup, { ...status, blockingReasons: ["自定义服务返回的信息"], blockingReasonUiMessages: undefined });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    assert.equal(helpHeading.textContent, "旧版本的原始建议");
    assert.match(guide.textContent, /旧版本的原始建议/);
    assert.match(document.body.textContent, /自定义服务返回的信息/);
    assert.match(document.body.textContent, /外部错误原文/);
    await changeLanguage("zh-CN");
    assert.equal(homepage.textContent, "项目首页");
    assert.equal(details.open, true);
    assert.equal(helpHeading.textContent, "旧版本的原始建议");
  } finally {
    await act(async () => root.unmount());
    queries.clear();
  }
});
