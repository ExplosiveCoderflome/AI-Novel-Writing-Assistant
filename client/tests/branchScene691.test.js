import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zh from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";

test("#691 reopen a saved trial, explicitly choose the second duplicate, confirm and undo", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { StoryBranchingSection } from './pages/directorNext/workspace/studio/StoryBranchingSection';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  await components.setLocale("zh-CN");
  const requests = [];
  let updated = 0;
  const conflicts = ["SECOND_DRAFT_LINKED_UPDATE_CONFLICT", "CHAPTER_CONTENT_VERSION_CONFLICT"];
  const previous = components.apiClient.defaults.adapter;
  t.after(() => {
    components.apiClient.defaults.adapter = previous;
  });
  components.apiClient.defaults.adapter = async (config) => {
    const path = config.url.split("/").at(-1);
    const body = config.data ? JSON.parse(config.data) : null;
    requests.push({ path, body });
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (path === "draft") return ok({
      sessionId: "trial", novelId: "book", savedDraft: true, status: "draft", forkAfterChapterOrder: 1,
      authorQuestion: "如果不拆信呢？", comparisonSummary: "两条路线",
      routes: [{ branchId: "route", label: "保留信件", trialSceneDraft: "她收起信。", requiredEarlierSetups: [],
        advantages: [], risksAndCosts: [], summary: "她没看信。" }],
    });
    if (path === "scene-target") return ok({
      ...body, targetChapterOrder: 2, targetHash: "hash", targetUpdatedAt: "2027-01-01T00:00:00.000Z",
      trialScene: "她收起信。", paragraphs: [{ offset: 0, text: "她拆信。" }, { offset: 6, text: "她拆信。" }],
    });
    if (path === "apply-scene" && conflicts.length) {
      const code = conflicts.shift();
      throw Object.assign(new Error("Conflict"), { config, response: {
        status: 409, data: { success: false, code, error: "Conflict" },
      } });
    }
    if (path === "apply-scene") return ok({
      appliedIds: ["trial"], failedItems: [], undoReceipt: { receiptId: "undo", entries: [{ chapterOrder: 2 }] },
    });
    if (path === "undo") return ok({ restoredProposalIds: ["trial"], blockedItems: [] });
    throw new Error("Unexpected request " + path);
  };

  const chapters = [1, 2].map((order) => ({
    id: "c" + order, order, title: "信件", content: "她拆信。", wordCount: 4, status: "completed",
  }));
  await act(async () => root.render(createElement(QueryClientProvider, { client },
    createElement(components.StoryBranchingSection, { novelId: "book", chapters, onApplied: () => { updated++; } }))));
  const findButton = (text) => [...document.querySelectorAll("button")].find((item) => item.textContent.includes(text));
  async function click(element) {
    assert.ok(element);
    await act(async () => element.click());
    for (let i = 0; i < 3; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  const copy = zh.branching;
  await click(findButton(copy.reopen));
  await click(findButton(copy.previewMergeAction));
  const confirm = copy.confirmMergeAction.replace("{{order}}", "2");
  assert.equal(findButton(confirm), undefined);
  const radios = document.querySelectorAll('input[type="radio"]');
  assert.equal(radios.length, 2);
  assert.ok([...radios].every((radio) => !radio.checked));
  await click(radios[1]);
  assert.equal(requests.some((item) => item.path === "apply-scene"), false);
  await click(findButton(confirm));
  assert.deepEqual(requests.find((item) => item.path === "apply-scene").body, {
    sessionId: "trial", branchId: "route", targetChapterId: "c2", targetChapterOrder: 2,
    targetHash: "hash", targetUpdatedAt: "2027-01-01T00:00:00.000Z", offset: 6, original: "她拆信。", confirmed: true,
  });
  assert.equal(updated, 0);
  assert.equal(document.querySelectorAll('input[type="radio"]')[1].checked, true);
  assert.equal(requests.filter((item) => item.path === "apply-scene").length, 1);
  await click(findButton(confirm));
  const attempts = requests.filter((item) => item.path === "apply-scene");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[1].body, attempts[0].body);
  assert.equal(updated, 0);
  assert.equal(findButton(confirm), undefined, "a chapter version conflict requires a new preview");
  await click(findButton(copy.previewMergeAction));
  assert.equal(findButton(confirm), undefined);
  await click(document.querySelectorAll('input[type="radio"]')[1]);
  await click(findButton(confirm));
  assert.equal(updated, 1);
  await click(findButton(copy.undo));
  assert.equal(requests.at(-1).body.receipt.receiptId, "undo");
  assert.equal(updated, 2);
  assert.equal(findButton(copy.previewMergeAction), undefined);
  await act(async () => root.unmount());
  client.clear();
});
