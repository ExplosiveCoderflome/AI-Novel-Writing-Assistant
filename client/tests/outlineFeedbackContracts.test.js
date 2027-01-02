import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (relative) => readFile(new URL(relative, import.meta.url), "utf8");

test("A3 产品反馈面板使用既有合同，默认关闭，并在未绑定或移动端隐藏", async () => {
  const [flags, api, panel, workspace, list, wiki] = await Promise.all([
    read("../src/config/featureFlags.ts"),
    read("../src/api/outlines.ts"),
    read("../src/pages/outlines/OutlineFeedbackPanel.tsx"),
    read("../src/pages/outlines/OutlineWorkspacePage.tsx"),
    read("../src/pages/outlines/library/OutlineLibrary.tsx"),
    read("../../docs/wiki/workflows/outline-text-feedback.md"),
  ]);

  assert.match(flags, /outlineFeedbackEnabled:\s*isEnabled\(import\.meta\.env\.VITE_OUTLINE_FEEDBACK_ENABLED,\s*false\)/);
  assert.match(api, /@ai-novel\/shared\/types\/outlineFeedback/);
  assert.match(api, /get\(`\/outlines\/\$\{id\}\/feedback`/);
  assert.match(api, /patch\(`\/outlines\/\$\{id\}\/feedback\/settings`/);
  assert.match(api, /post\(`\/outlines\/\$\{id\}\/feedback\/analyze`/);
  assert.match(api, /post\(`\/outlines\/\$\{id\}\/feedback\/\$\{runId\}\/retry`/);
  assert.match(api, /post\(`\/outlines\/\$\{id\}\/feedback\/\$\{runId\}\/adopt`/);
  assert.match(api, /post\(`\/outlines\/\$\{id\}\/feedback\/\$\{runId\}\/reject`/);
  assert.doesNotMatch(api, /export interface OutlineFeedbackStatus/);

  assert.match(panel, /shouldShowOutlineFeedbackPanel/);
  assert.match(panel, /flagEnabled && options\.bound && !options\.isMobile/);
  assert.match(panel, /adoptOutlineFeedback/);
  assert.match(panel, /rejectOutlineFeedback/);
  assert.match(panel, /getOutlineFeedbackStatus/);
  assert.match(panel, /uiI18n\.t\("accept"/);
  assert.match(panel, /uiI18n\.t\("reject"/);
  assert.match(panel, /pending.*completed.*failed|RUN_STATUS_LABEL/);
assert.doesNotMatch(panel, /useEffect\([\s\S]{0,200}analyze\.mutate/);
  assert.doesNotMatch(panel, /useEffect\([\s\S]{0,200}adoptOutlineFeedback/);

  assert.match(workspace, /OutlineFeedbackPanel/);
  assert.match(workspace, /bound=\{\!\!bindingQuery\.data\}/);
  assert.match(list, /outlineFeedbackEnabled && !isMobileViewport && item\.boundNovelId/);
  assert.match(list, /#outline-feedback-panel/);

  assert.match(wiki, /VITE_OUTLINE_FEEDBACK_ENABLED/);
  assert.match(wiki, /默认关闭/);
  assert.doesNotMatch(wiki, /当前 `client\/` \*\*未交付\*\*/);
  assert.match(wiki, /不得用该页截图冒充反馈面板/);
});

test("#562 / #619 / #631 / #527 Quick Wins contracts stay wired", async () => {
  const [feedbackPanel, settingsPage, bookOverview, liveWiki] = await Promise.all([
    read("../src/pages/outlines/OutlineFeedbackPanel.tsx"),
    read("../src/pages/settings/SettingsPage.tsx"),
    read("../src/pages/directorNext/workspace/assets/BookOverviewDetail.tsx"),
    read("../../docs/wiki/workflows/llm-live-execution.md"),
  ]);

  // #562: Outline feedback analysis provider/model controls using global Select
  assert.match(feedbackPanel, /from "@\/components\/ui\/select"/);
  assert.match(feedbackPanel, /getAPIKeySettings/);
  assert.match(feedbackPanel, /feedbackAnalysisProvider/);
  assert.match(feedbackPanel, /feedbackAnalysisModel/);
  assert.match(feedbackPanel, /feedbackModelFollowDefault/);

  // #619: Clear stale providerTestResults on save/switch/delete/remove/reasoning update + token guard
  assert.match(settingsPage, /const clearProviderTestResult =/);
  assert.match(settingsPage, /removeProviderMutation[\s\S]{0,200}deleteCustomProvider\(provider\.provider\)/);
  assert.match(settingsPage, /removeProviderMutation[\s\S]{0,400}clearProviderTestResult\(provider\.provider\)/);
  assert.match(settingsPage, /modelControlsMutation[\s\S]{0,1200}variables\.reasoningEnabled !== undefined \|\| variables\.reasoningEffort !== undefined[\s\S]{0,120}clearProviderTestResult\(variables\.provider\)/);
  assert.match(settingsPage, /providerTestTokenRef\.current\[provider\.provider\] !== requestToken/);

  // #527: BookOverviewDetail exposes bound style profiles and effective anti-AI rules with links
  assert.match(bookOverview, /getStyleBindings/);
  assert.match(bookOverview, /getEffectiveAntiAiRules/);
  assert.match(bookOverview, /to="\/style-engine"/);
  assert.match(bookOverview, /to="\/anti-ai-rules"/);

  // #631: Live execution wiki aligns with unified top-bar entry
  assert.match(liveWiki, /统一收口到全局顶栏“AI 实况”/);
  assert.doesNotMatch(liveWiki, /自动导演、简易章节书架等长时运行主界面应提供按 `taskId` 订阅的就地实况入口/);
});
