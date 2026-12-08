import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { QueryClient } from "@tanstack/react-query";
import { i18n as uiI18n } from "../src/i18n/index.ts";
import { BOOK_ANALYSIS_PRESETS, BOOK_ANALYSIS_SECTIONS } from "@ai-novel/shared/types/bookAnalysis";
import { creativeCarryoverClosenessModeSchema } from "@ai-novel/shared/types/creativeCarryoverContract";
import { isReadableBookAnalysisSection } from "../src/pages/bookAnalysis/bookAnalysisWorkspaceViewModel.ts";

const routerSource = fs.readFileSync(new URL("../src/router/index.tsx", import.meta.url), "utf8");
const createSource = fs.readFileSync(
  new URL("../src/pages/creationStudio/CreationStudioPage.tsx", import.meta.url),
  "utf8",
);
const storySource = fs.readFileSync(
  new URL("../src/pages/shortStory/ShortStoryStudioPage.tsx", import.meta.url),
  "utf8",
);
const novelListHeaderSource = fs.readFileSync(
  new URL("../src/pages/novels/components/list/NovelListHeader.tsx", import.meta.url),
  "utf8",
);
const homeStarterSource = fs.readFileSync(
  new URL("../src/pages/home/components/HomeNextActionPanel.tsx", import.meta.url),
  "utf8",
);

test("creation and continuous story routes are public application routes", () => {
  assert.match(routerSource, /path: "create"/);
  assert.match(routerSource, /path: "novels\/:id\/story"/);
});

test("direction confirmation reuses a stable idempotency key", () => {
  assert.match(createSource, /idempotencyKey: `creation:\$\{taskId\}:\$\{selectedDirection\.id\}`/);
  assert.doesNotMatch(createSource, /randomUUID|Math\.random/);
});

test("short story entry sits beside auto director and explicitly prefers short form", () => {
  assert.match(novelListHeaderSource, /getPrimaryCreateLabel\(\)/);
  assert.match(novelListHeaderSource, /uiI18n\.t\("createAShortStory"/);
  assert.match(homeStarterSource, /<Link to=\{DIRECTOR_CREATE_LINK\}[\s\S]*?"createLongNovel"/);
  assert.match(homeStarterSource, /<Link to=\{SHORT_STORY_CREATE_LINK\}[\s\S]*?"createShortStory"/);
  assert.match(createSource, /preferredNarrativeForm: shortStoryEntry \? "short_story" : undefined/);
});

test("creation entry uses a focused editorial canvas instead of a stacked form card", () => {
  assert.match(createSource, /"fromIdeaToShortStory"/);
  assert.match(createSource, /"whereStoryBegins"/);
  assert.match(createSource, /"generateCreationDirections"/);
  assert.match(createSource, /aria-labelledby="creation-idea-heading"/);
  assert.match(createSource, /max-w-4xl/);
  assert.match(createSource, /min-h-\[180px\]/);
  assert.match(createSource, /"targetPlatform"/);
  assert.match(createSource, /writingPlatformPreference: initialPlatformPreference/);
  assert.match(createSource, /from "@\/components\/ui\/select"/);
  assert.match(createSource, /<SelectTrigger aria-label=\{uiI18n\.t\("selectTargetPlatform"/);
  assert.doesNotMatch(createSource, /CardHeader|CardTitle/);
});

test("a ready reference can generate directions without an idea but original creation cannot", () => {
  assert.match(createSource, /const canGenerateWithoutIdea = referenceRequested && referenceSelectionReady/);
  assert.match(createSource, /disabled=\{\(!idea\.trim\(\) && !canGenerateWithoutIdea\)/);
  assert.match(createSource, /!referenceUnavailable && Boolean\(referenceGoal\.trim\(\)\) && referenceSections\.length > 0/);
  assert.match(createSource, /"referenceIdeaOptionalHint"/);
});

test("short story studio keeps internal production language out of the primary reading surface", () => {
  assert.match(storySource, /uiI18n\.t\("completeDraft"/);
  assert.match(storySource, /uiI18n\.t\("editDirectly"/);
  assert.match(storySource, /uiI18n\.t\("continueGeneration"/);
  assert.doesNotMatch(storySource, />checkpoint<|>replan_required<|>short_story_draft</);
});

function referenceSectionPredicate() {
  const match = createSource.match(/const availableReferenceSections = sourceAnalysis\?\.sections\.filter\(([\s\S]*?)\n  \) \?\? \[\];/);
  assert.ok(match, "reference options must share one availability predicate");
  return vm.runInNewContext(`(${match[1]})`, { isReadableBookAnalysisSection });
}

function interpretCallback(name, context) {
  const mutationStart = createSource.indexOf("const interpretMutation");
  const start = createSource.indexOf(`    ${name}:`, mutationStart);
  const end = createSource.indexOf(name === "onSuccess" ? "\n    onError:" : "\n  });", start);
  assert.ok(start >= 0 && end > start, `missing interpret ${name} callback`);
  const callback = createSource.slice(start, end)
    .replace(new RegExp(`^\\s*${name}: `), "")
    .replace(/,\s*$/, "");
  return vm.runInNewContext(`(${callback})`, {uiI18n, ...context});
}

test("quick, standard and complete analyses default to exactly their readable generated sections", () => {
  const predicate = referenceSectionPredicate();
  for (const preset of BOOK_ANALYSIS_PRESETS) {
    const sections = BOOK_ANALYSIS_SECTIONS.map((section) => {
      const generated = preset.sectionKeys.includes(section.key);
      return {
        sectionKey: section.key,
        status: generated ? "succeeded" : "idle",
        frozen: !generated,
        aiContent: generated ? `${section.title}内容` : null,
        editedContent: null,
        structuredData: null,
      };
    });
    assert.deepEqual(
      sections.filter(predicate).map((section) => section.sectionKey),
      preset.sectionKeys,
      preset.key,
    );
  }
});

test("reference options retain readable frozen sections and reject empty or unavailable ones", () => {
  const predicate = referenceSectionPredicate();
  const base = { sectionKey: "timeline", editedContent: null, aiContent: null, structuredData: null };
  assert.equal(predicate({ ...base, status: "idle", frozen: true, editedContent: "保留的时间线" }), true);
  assert.equal(predicate({ ...base, status: "idle", frozen: true, structuredData: { timeNodes: [{ label: "开端" }] } }), true);
  assert.equal(predicate({ ...base, status: "idle", frozen: true }), false);
  assert.equal(predicate({ ...base, status: "failed", frozen: false, aiContent: "失败状态的内容" }), false);
  assert.match(createSource, /selectedKeys\.filter\(\(key\) => availableKeys\.has\(key\)\)/);
});

test("a successful same-task retry replaces the failed ApiResponse cache with readable directions", () => {
  const queryClient = new QueryClient();
  const queryKey = ["creation-studio", "task-1"];
  queryClient.setQueryData(queryKey, { success: true, data: { taskId: "task-1", status: "failed", interpretation: null } });
  const response = {
    success: true,
    data: {
      taskId: "task-1",
      status: "waiting_approval",
      interpretation: { directions: [{ id: "direction-1" }, { id: "direction-2" }] },
    },
  };
  let route;
  const onSuccess = interpretCallback("onSuccess", {
    queryClient,
    referenceRequested: true,
    setSearchParams: (params) => { route = params; },
    toast: { success() {}, error() {} },
  });
  onSuccess(response);
  assert.deepEqual(queryClient.getQueryData(queryKey), response);
  assert.equal(queryClient.getQueryData(queryKey).data.interpretation.directions[0].id, "direction-1");
  assert.equal(route.taskId, "task-1");
  queryClient.clear();
});

test("a failed same-task retry invalidates the existing task query", async () => {
  let invalidatedKey;
  const onError = interpretCallback("onError", {
    taskId: "task-1",
    queryClient: { invalidateQueries: async ({ queryKey }) => { invalidatedKey = queryKey; } },
    toast: { error() {} },
  });
  await onError(new Error("network unavailable"));
  assert.deepEqual(Array.from(invalidatedKey), ["creation-studio", "task-1"]);
});

test("short-story creation and regeneration send the selected or restored reference closeness", () => {
  const start = createSource.indexOf("  const requestedCloseness =");
  const end = createSource.indexOf("\n  const requestedDocumentId", start);
  assert.ok(start >= 0 && end > start);
  const resolve = (mode, saved) => vm.runInNewContext(createSource.slice(start, end) + "\nreferenceClosenessMode;", {
    searchParams: new URLSearchParams(mode ? {referenceClosenessMode: mode} : {}),
    task: saved ? {referenceSelection: {closenessMode: saved}} : null,
    creativeCarryoverClosenessModeSchema,
  });
  const mutationStart = createSource.indexOf("const interpretMutation");
  const callbackStart = createSource.indexOf("mutationFn: ", mutationStart) + "mutationFn: ".length;
  const callbackEnd = createSource.indexOf("    onSuccess:", callbackStart);
  const callback = createSource.slice(callbackStart, callbackEnd).trim().replace(/,$/, "").replace(/ as const/g, "");
  for (const expected of ["structure_only", "same_genre_skeleton"]) {
    assert.equal(resolve(expected), expected);
    assert.equal(resolve(undefined, expected), expected, "saved tasks retain the choice after URL parameters are cleared");
    assert.equal(resolve("unknown", expected), expected, "an invalid query value cannot replace the saved choice");
    for (const taskId of ["", "saved-task"]) {
      let request;
      const run = vm.runInNewContext(`(${callback})`, {
        taskId, referenceRequested: true, referenceAnalysisId: "analysis", referenceDocumentId: "document",
        referenceSections: ["plot_structure"], referenceGoal: "学习参考写法", referenceClosenessMode: resolve(expected),
        writingLanguage: "zh-CN", targetWordCount: 3000, initialPlatformPreference: "ai_recommend",
        shortStoryEntry: true, longNovelEntry: false, narrativeForm: "short_story", idea: "新故事",
        interpretCreationIdea: input => {request = input;}, regenerateCreationDirections: (_id, input) => {request = input;},
      });
      run();
      assert.equal(request.reference.closenessMode, expected);
    }
  }
  assert.equal(resolve(undefined), undefined, "legacy references keep their existing unspecified mode");
});
