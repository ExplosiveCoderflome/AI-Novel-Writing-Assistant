import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.resolve(here, rel), "utf8");

test("B-1: StoryBranchingSection syncs merge target chapter with forkOrder and excludes historical chapters", () => {
  const src = read("../src/pages/directorNext/workspace/studio/StoryBranchingSection.tsx");
  assert.match(src, /export function resolveDefaultMergeTargetChapterId/);
  assert.match(src, /const mergeableChapters = useMemo/);
  assert.match(src, /ch\.order > activeForkOrder/);
  assert.match(src, /expectedTargetChapterHash/);
  assert.doesNotMatch(src, /setTargetChapterId\([^)]*readableChapters\[readableChapters\.length - 1\]/);
});

test("B-3: useManualEditPreferenceProposal consumes dispatched batch IDs and guards concurrency", () => {
  const src = read("../src/components/chapterEditing/useManualEditPreferenceProposal.ts");
  assert.match(src, /requestSeqRef/);
  assert.match(src, /inFlightRef/);
  assert.match(src, /activeBatchIdsRef/);
  assert.match(src, /markObservationsConsumed\(requestNovelId,\s*batchIds\)/);
  assert.doesNotMatch(src, /markObservationsConsumed\(novelId\);/);
});

test("NB-8 / NB-9 / NB-11 / NB-12 / NB-13 / NB-48: studio UI contracts", () => {
  const secondDraft = read("../src/pages/directorNext/workspace/studio/SecondDraftSection.tsx");
  assert.match(secondDraft, /if \(data\.appliedIds\.length > 0\)/);
  assert.match(secondDraft, /case "character":/);
  assert.match(secondDraft, /case "final_reading":/);

  const prefs = read("../src/pages/directorNext/workspace/studio/AuthorPreferenceSection.tsx");
  assert.match(prefs, /enabled: Boolean\(novelId\) && !preview && novelId !== "preview"/);

  const safeRewrite = read("../src/pages/directorNext/workspace/studio/SafeChapterRewriteBox.tsx");
  assert.match(safeRewrite, /setReason\(e\.target\.value\);\s*setPreviewData\(null\);/);
  assert.match(safeRewrite, /setCandidateContent\(e\.target\.value\);\s*setPreviewData\(null\);/);

  for (const rel of [
    "../src/pages/directorNext/workspace/studio/ReaderAndRevisionStudioView.tsx",
    "../src/pages/directorNext/workspace/studio/ReaderCurveSection.tsx",
    "../src/pages/directorNext/workspace/studio/SecondDraftSection.tsx",
    "../src/pages/directorNext/workspace/studio/StoryBranchingSection.tsx",
    "../src/pages/directorNext/workspace/studio/BookLearningSection.tsx",
    "../src/pages/directorNext/workspace/studio/ManuscriptReviewPanel.tsx",
  ]) {
    const src = read(rel);
    assert.doesNotMatch(src, /[：；、“”]/, `${rel} must not hardcode CJK punctuation in JSX`);
  }
});

test("NB-40 / NB-42 / NB-47: AgentConversation retry dedup, bilingual fallback titles, async learning cancel", () => {
  const conv = read("../src/components/agentConversation/AgentConversation.tsx");
  assert.match(conv, /buildExtrasSignature/);
  assert.doesNotMatch(conv, /\{\s*\.\.\.previous,\s*\.\.\.extras\s*\}/);

  const sessionBar = read("../src/components/agentConversation/AssistantSessionBar.tsx");
  assert.match(sessionBar, /resolveSessionDisplayTitle/);
  assert.match(sessionBar, /fallbackTitleKind/);

  const learning = read("../src/pages/directorNext/workspace/studio/BookLearningSection.tsx");
  assert.match(learning, /async: true/);
  assert.match(learning, /runningComparative/);
  assert.match(learning, /cancelMutation\.mutate\(runningComparative\.id\)/);
  assert.match(learning, /latestComparative\.status !== "cancelled" && comparativeResult/);
});

test("B-1 behavioral: resolveDefaultMergeTargetChapterId picks next chapter after fork and never falls back to historical/last chapter", () => {
  const src = read("../src/pages/directorNext/workspace/studio/StoryBranchingSection.tsx");
  const match = src.match(/export function resolveDefaultMergeTargetChapterId\([\s\S]*?\n\}/);
  assert.ok(match, "resolveDefaultMergeTargetChapterId must remain exported");
  const jsBody = match[0]
    .replace(/^export function /, "function ")
    .replace(/previewTargetOrders\?:\s*readonly\s+number\[\]/g, "previewTargetOrders")
    .replace(/readableChapters:\s*readonly\s+WorkspaceChapter\[\]/g, "readableChapters")
    .replace(/forkOrder:\s*number/g, "forkOrder")
    .replace(/\):\s*string\s*\{/, ") {");
  const resolve = new Function(`${jsBody}; return resolveDefaultMergeTargetChapterId;`)();
  const chapters = [
    { id: "c1", order: 1 },
    { id: "c2", order: 2 },
    { id: "c3", order: 3 },
    { id: "c4", order: 4 },
    { id: "c5", order: 5 },
  ];
  assert.equal(resolve(chapters, 2), "c3");
  assert.equal(resolve(chapters, 1), "c2");
  assert.equal(resolve(chapters, 5), "");
  assert.equal(resolve(chapters, 2, [4]), "c4");
  assert.equal(resolve(chapters, 2, [1]), "c3");
});

test("B-3 behavioral: selective markObservationsConsumed preserves newer manual edits saved while proposal is in flight", async () => {
  const {
    extractManualEditObservation,
    getProposalReadyObservations,
    loadEditObservationState,
    markObservationsConsumed,
    recordEditObservation,
  } = await import("../src/lib/authorPreferences/editObservationQueue.ts");

  const map = new Map();
  const storage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    clear: () => { map.clear(); },
  };
  const novelId = "pr660-b3-novel";

  const obs1 = extractManualEditObservation({
    chapterId: "c1",
    chapterOrder: 1,
    beforeContent: "他慢慢走过去解释道。",
    afterContent: "他停步。",
  });
  const obs2 = extractManualEditObservation({
    chapterId: "c2",
    chapterOrder: 2,
    beforeContent: "她哭着说自己很难过。",
    afterContent: "她攥紧袖口没作声。",
  });
  const obs3 = extractManualEditObservation({
    chapterId: "c3",
    chapterOrder: 3,
    beforeContent: "天色非常阴沉。",
    afterContent: "云压得很低。",
  });
  assert.ok(obs1 && obs2 && obs3);

  recordEditObservation(novelId, obs1, storage);
  recordEditObservation(novelId, obs2, storage);

  const dispatchedBatch = getProposalReadyObservations(loadEditObservationState(novelId, storage));
  assert.ok(dispatchedBatch);
  assert.equal(dispatchedBatch.length, 2);
  const dispatchedIds = dispatchedBatch.map((item) => item.observationId);

  // Author makes a 3rd edit while proposal request is still in flight
  recordEditObservation(novelId, obs3, storage);

  // Consuming only dispatchedIds must keep the 3rd edit unconsumed
  const after = markObservationsConsumed(novelId, dispatchedIds, storage);
  assert.equal(after.pending.length, 1);
  assert.equal(after.pending[0].chapterOrder, 3);
});

test("PR #677 NB-1 / NB-2 / NB-3: UI contracts and English localization of chapter_order_gap", async (t) => {
  const branchingSrc = read("../src/pages/directorNext/workspace/studio/StoryBranchingSection.tsx");
  assert.match(branchingSrc, /previewMergeMutation\.mutate\(\{\s*branchId:\s*route\.branchId,\s*targetChapterId:\s*nextTargetId\s*\}\)/);
  assert.match(branchingSrc, /previewMatchesTarget/);

  const learningSrc = read("../src/pages/directorNext/workspace/studio/BookLearningSection.tsx");
  assert.match(learningSrc, /latestComparative\.status === "failed"/);
  assert.match(learningSrc, /comparativeFailedHeading/);
  assert.match(learningSrc, /comparativeFailedFallback/);

  const { mountEnvironment } = await import("./support/strictComponentHarness.js");
  const { components } = await mountEnvironment(t, "http://localhost/", [
    "export { localizeMessage, setLocale } from './i18n';",
  ], { visual: false });

  await components.setLocale("en");
  const localizedEn = components.localizeMessage(
    {
      key: "directorNext:deliveryIssues.chapter_order_gap.detail",
      params: { orders: "2", count: 1 },
    },
    "底层章节顺序不连续，缺失第 2 章。",
  );
  assert.match(localizedEn, /2/);
  assert.doesNotMatch(localizedEn, /[\u4e00-\u9fff]/, "English locale must not fall back to Chinese when orders param is provided");

  const fallbackWithoutParams = components.localizeMessage(
    { key: "directorNext:deliveryIssues.chapter_order_gap.detail" },
    "底层章节顺序不连续。",
  );
  assert.equal(fallbackWithoutParams, "底层章节顺序不连续。");
});
