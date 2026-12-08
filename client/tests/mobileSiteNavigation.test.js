import test from "node:test";
import assert from "node:assert/strict";
import {
  MOBILE_ROUTE_PATTERNS,
  getMobileNavGroupForPath,
  getMobilePageTitle,
  getMobilePrimaryNavItems,
  getMobileMoreNavGroups,
  getMobileRouteClassName,
} from "../src/components/layout/mobile/mobileSiteNavigation.ts";

const routedPaths = [
  "/",
  "/help",
  "/novels",
  "/novels/create",
  "/novels/opening-chat",
  "/novels/demo/preview",
  "/novels/demo/edit",
  "/novels/demo/chapters/chapter-1",
  "/creative-hub",
  "/drama",
  "/chat-legacy",
  "/book-analysis",
  "/market-radar",
  "/tasks",
  "/auto-director/follow-ups",
  "/knowledge",
  "/genres",
  "/story-modes",
  "/titles",
  "/prompt-workbench",
  "/settings/models",
  "/settings/model-routes",
  "/settings/director",
  "/settings/knowledge",
  "/settings/maintenance",
  "/settings",
  "/worlds",
  "/worlds/generator",
  "/worlds/world-1/workspace",
  "/style-engine",
  "/anti-ai-rules",
  "/base-characters",
];

test("mobile route metadata covers every registered page", () => {
  assert.equal(MOBILE_ROUTE_PATTERNS.length, routedPaths.length);

  for (const path of routedPaths) {
    assert.notEqual(getMobilePageTitle(path), "更多功能");
    assert.match(getMobileNavGroupForPath(path), /^(home|novels|creation|tasks|more)$/);
    assert.match(getMobileRouteClassName(path), /^mobile-route-[a-z0-9-]+$/);
  }
});

test("mobile primary nav keeps core beginner actions visible", () => {
  assert.deepEqual(
    getMobilePrimaryNavItems().map((item) => [item.key, item.to, item.label]),
    [
      ["home", "/", "首页"],
      ["novels", "/novels", "小说"],
      ["creation", "/novels/opening-chat", "创作"],
      ["tasks", "/tasks", "运行记录"],
      ["more", "", "更多"],
    ],
  );
});

test("mobile more menu contains all non-primary registered pages", () => {
  const morePaths = getMobileMoreNavGroups().flatMap((group) => group.items.map((item) => item.to));

  assert.deepEqual(
    morePaths,
    [
      "/help",
      "/drama",
      "/book-analysis",
      "/market-radar",
      "/chat-legacy",
      "/knowledge",
      "/genres",
      "/story-modes",
      "/titles",
      "/style-engine",
      "/anti-ai-rules",
      "/base-characters",
      "/tasks",
      "/auto-director/follow-ups",
      "/worlds",
      "/worlds/generator",
      "/prompt-workbench",
      "/settings",
    ],
  );
});


test("mobile navigation translates by stable route and group identities", async t => {
  const { setLocale } = await import("../src/i18n/index.ts");
  t.after(() => setLocale("zh-CN"));
  await setLocale("zh-CN");
  const primary = getMobilePrimaryNavItems();
  const groups = getMobileMoreNavGroups();
  await setLocale("en");
  assert.equal(getMobilePageTitle("/tasks"), "Run history");
  assert.equal(getMobilePageTitle("/unknown"), "More tools");
  assert.equal(getMobilePageTitle("/novels/book-1/edit"), "Novel workspace");
  assert.deepEqual(getMobilePrimaryNavItems().map(({key,to,group}) => ({key,to,group})), primary.map(({key,to,group}) => ({key,to,group})));
  assert.deepEqual(getMobileMoreNavGroups().map(group => [group.key,group.items.map(item => [item.key,item.to,item.group])]), groups.map(group => [group.key,group.items.map(item => [item.key,item.to,item.group])]));
  assert.equal(getMobileMoreNavGroups()[0].title, "Writing tools");
  for (const item of getMobileMoreNavGroups().flatMap(group => group.items)) assert.doesNotMatch(item.label, /[\u4e00-\u9fff]/);
  assert.equal(primary.find(item => item.key === "tasks").label, "运行记录");
});
