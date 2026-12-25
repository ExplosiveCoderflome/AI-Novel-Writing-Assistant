import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import zhReaderStudio from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import enReaderStudio from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";
import zhModelManagement from "../src/i18n/locales/zh-CN/features/settingsPages/modelManagement.ts";
import enModelManagement from "../src/i18n/locales/en/features/settingsPages/modelManagement.ts";
import zhBookOverview from "../src/i18n/locales/zh-CN/features/directorNext/bookOverview.ts";
import enBookOverview from "../src/i18n/locales/en/features/directorNext/bookOverview.ts";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

function collectLeafKeys(obj, prefix = "") {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

test("readerStudio zh-CN and en locale bundles have identical key parity and author-facing copy", () => {
  const zhKeys = collectLeafKeys(zhReaderStudio);
  const enKeys = collectLeafKeys(enReaderStudio);
  assert.deepEqual(zhKeys, enKeys, "zh-CN and en readerStudio keys must match 1:1");
  assert.ok(zhKeys.length >= 40);

  // Author-facing copy guard: no internal implementation jargon like PromptAsset/SQLite/F4/v1.0
  const allZhText = JSON.stringify(zhReaderStudio);
  assert.doesNotMatch(allZhText, /PromptAsset|SQLite|Prisma|F[0-5]|v1\.0/i);
});

test("NovelWorkspace mounts reader_studio lazily with zero nested card bloat and wires D1/D2/D3/D7 APIs", () => {
  const workspaceSrc = read("../src/pages/directorNext/workspace/NovelWorkspace.tsx");
  const directorySrc = read("../src/pages/directorNext/workspace/ResourceDirectory.tsx");
  const apiSrc = read("../src/api/novel/v1Studio.ts");
  const viewSrc = read("../src/pages/directorNext/workspace/studio/ReaderAndRevisionStudioView.tsx");
  const readerSrc = read("../src/pages/directorNext/workspace/studio/ReaderCurveSection.tsx");
  const secondDraftSrc = read("../src/pages/directorNext/workspace/studio/SecondDraftSection.tsx");
  const prefsSrc = read("../src/pages/directorNext/workspace/studio/AuthorPreferenceSection.tsx");

  assert.match(workspaceSrc, /ReaderAndRevisionStudioView/);
  assert.match(workspaceSrc, /selected\.kind === "reader_studio"/);
  assert.match(directorySrc, /kind: "reader_studio"/);

  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/understanding/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/reader\/cold-read/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/preferences/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/plan/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/apply/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/undo/);
  assert.match(apiSrc, /\/safe-rewrite-preview/);

  assert.match(viewSrc, /getNovelConfirmedUnderstanding/);
  assert.match(readerSrc, /runNovelIndependentReader/);
  assert.match(readerSrc, /result\.disclaimer/);
  assert.match(readerSrc, /onHandoffToBookEdit/);
  assert.match(secondDraftSrc, /applyNovelSecondDraftProposals/);
  assert.match(secondDraftSrc, /undoNovelSecondDraftReceipt/);
  assert.match(secondDraftSrc, /SafeChapterRewriteBox/);
  assert.match(prefsSrc, /confirmNovelAuthorPreference/);
  assert.match(prefsSrc, /revokeNovelAuthorPreference/);

  // D5 Story Branching & D7 Safe Whole-Chapter Rewrite UI wiring
  const safeRewriteSrc = read("../src/pages/directorNext/workspace/studio/SafeChapterRewriteBox.tsx");
  const branchingSrc = read("../src/pages/directorNext/workspace/studio/StoryBranchingSection.tsx");
  assert.match(viewSrc, /StoryBranchingSection/);
  assert.match(viewSrc, /activeTab === "branching"/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/branching\/explore/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/branching\/preview-merge/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/branching\/merge/);
  assert.match(safeRewriteSrc, /previewSafeWholeChapterRewrite/);
  assert.match(safeRewriteSrc, /undoNovelSecondDraftReceipt/);
  assert.match(branchingSrc, /exploreNovelStoryBranches/);
  assert.match(branchingSrc, /previewNovelStoryBranchMerge/);
  assert.match(branchingSrc, /mergeNovelStoryBranchScene/);
  assert.match(viewSrc, /visitedTabs/, "inactive tabs must stay mounted so second-draft plan and undo receipt survive tab switches");
  assert.match(viewSrc, /hidden=\{activeTab !== "second_draft"\}/);
});

test("F5 ModelRoutePreflightBadge and settings API wire preflight check with 1:1 zh/en i18n", () => {
  const zhPreflightKeys = collectLeafKeys(zhModelManagement.routePreflight);
  const enPreflightKeys = collectLeafKeys(enModelManagement.routePreflight);
  assert.deepEqual(zhPreflightKeys, enPreflightKeys, "zh-CN and en routePreflight keys must match 1:1");
  assert.ok(zhPreflightKeys.length >= 15);

  const settingsApiSrc = read("../src/api/settings.ts");
  const preflightBadgeSrc = read("../src/pages/settings/models/routes/ModelRoutePreflightBadge.tsx");
  const modelRoutesPageSrc = read("../src/pages/settings/ModelRoutesPage.tsx");

  assert.match(settingsApiSrc, /\/llm\/model-routes\/preflight/);
  assert.match(preflightBadgeSrc, /preflightModelRoute/);
  assert.match(preflightBadgeSrc, /modelManagement\.routePreflight\.summaryLine/);
  assert.match(modelRoutesPageSrc, /ModelRoutePreflightBadge/);
});

test("R3 BeginnerAuthorFocusStrip and #646 ApprovalPreference scope notice are wired cleanly with 1:1 i18n", () => {
  const zhFocusKeys = collectLeafKeys(zhBookOverview.focusStrip);
  const enFocusKeys = collectLeafKeys(enBookOverview.focusStrip);
  assert.deepEqual(zhFocusKeys, enFocusKeys, "zh-CN and en bookOverview.focusStrip keys must match 1:1");
  assert.ok(zhFocusKeys.length >= 10);

  const overviewSrc = read("../src/pages/directorNext/workspace/assets/BookOverviewDetail.tsx");
  const focusStripSrc = read("../src/pages/directorNext/workspace/assets/BeginnerAuthorFocusStrip.tsx");
  const approvalCardSrc = read("../src/pages/settings/AutoDirectorApprovalPreferenceCard.tsx");

  assert.match(overviewSrc, /BeginnerAuthorFocusStrip/);
  assert.match(focusStripSrc, /kind: "production_flow"/);
  assert.match(focusStripSrc, /kind: "reader_studio"/);
  assert.match(focusStripSrc, /onHandoffToBookEdit/);
  assert.match(approvalCardSrc, /approvalPreferencesScopeNote/);
  assert.doesNotMatch(approvalCardSrc, /"收起审批授权偏好"/);
});
