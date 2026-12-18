import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const ts = createRequire(import.meta.url)("typescript-legacy");

function loadTsModule(relativeUrl, mockModules = {}) {
  const source = readFileSync(new URL(relativeUrl, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  const exports = {};
  const module = { exports };
  const React = mockModules.react ?? {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  };
  vm.runInNewContext(compiled, {
    exports,
    module,
    React,
    URLSearchParams,
    require: (id) => {
      if (Object.hasOwn(mockModules, id)) return mockModules[id];
      if (id.startsWith("@ai-novel/shared/")) {
        return createRequire(import.meta.url)(id);
      }
      throw new Error(`Unexpected module dependency in test: ${id}`);
    },
  });
  return module.exports;
}

test("BookGoal and Opening Ending i18n keys exist in both zh-CN and en without Han leakage in English", () => {
  const zhOverview = loadTsModule("../src/i18n/locales/zh-CN/features/directorNext/bookOverview.ts").default;
  const enOverview = loadTsModule("../src/i18n/locales/en/features/directorNext/bookOverview.ts").default;
  const zhOpening = loadTsModule("../src/i18n/locales/zh-CN/features/directorNext/openingAgent.ts").default;
  const enOpening = loadTsModule("../src/i18n/locales/en/features/directorNext/openingAgent.ts").default;

  const requiredOverviewKeys = [
    "bookGoalEditCta",
    "bookGoalWriteOwnCta",
    "bookGoalRecommendCta",
    "bookGoalOrganizeCta",
    "bookGoalSaveCta",
    "bookGoalSource_author_locked",
    "bookGoalSource_ai_suggested",
    "bookGoalSource_open",
    "bookGoalItem_protagonist_end_state",
    "bookGoalItem_final_conflict",
    "bookGoalItem_world_reach",
    "bookGoalItem_core_relationship_end",
    "bookGoalItem_must_deliver",
    "bookGoalItem_avoid",
    "bookGoalItem_final_emotion",
    "bookGoalScaleWarningTitle",
  ];
  for (const key of requiredOverviewKeys) {
    assert.ok(typeof zhOverview[key] === "string" && zhOverview[key].length > 0, `Missing zh-CN bookOverview.${key}`);
    assert.ok(typeof enOverview[key] === "string" && enOverview[key].length > 0, `Missing en bookOverview.${key}`);
    assert.doesNotMatch(enOverview[key], /\p{Script=Han}/u, `Unexpected Han text in en bookOverview.${key}`);
  }

  const requiredOpeningKeys = [
    "bookOpeningEndingSectionTitle",
    "bookOpeningEndingBadgeAuthor",
    "bookOpeningEndingBadgeAi",
    "bookOpeningEndingBadgeOpen",
    "bookOpeningEndingPlaceholder",
    "bookOpeningEndingSuggestCta",
    "bookOpeningEndingLeaveOpenCta",
    "bookOpeningEndingOptionApply",
    "bookOpeningEndingOptionSelected",
  ];
  for (const key of requiredOpeningKeys) {
    assert.ok(typeof zhOpening[key] === "string" && zhOpening[key].length > 0, `Missing zh-CN openingAgent.${key}`);
    assert.ok(typeof enOpening[key] === "string" && enOpening[key].length > 0, `Missing en openingAgent.${key}`);
    assert.doesNotMatch(enOpening[key], /\p{Script=Han}/u, `Unexpected Han text in en openingAgent.${key}`);
  }
});

test("BookOpeningBriefPanel lets authors pick a recommended ending, customize it, or leave open without blocking launch", () => {
  const states = [];
  let cursor = 0;
  let tree = null;
  const launched = [];
  const suggested = [];

  const React = {
    Fragment: "Fragment",
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: (initial) => {
      const idx = cursor++;
      if (!(idx in states)) states[idx] = typeof initial === "function" ? initial() : initial;
      return [states[idx], (next) => {
        states[idx] = typeof next === "function" ? next(states[idx]) : next;
      }];
    },
    useEffect: () => {},
  };

  const { BookOpeningBriefPanel } = loadTsModule(
    "../src/pages/directorNext/openingAgent/BookOpeningBriefPanel.tsx",
    {
      react: React,
      "lucide-react": { ArrowRight: "ArrowRight", BookOpenText: "BookOpenText", Check: "Check", CheckCircle2: "CheckCircle2", Feather: "Feather", Loader2: "Loader2", Sparkles: "Sparkles" },
      "react-router-dom": { Link: "Link" },
      "@/components/ui/button": { Button: "Button" },
      "@/components/ui/input": { Input: "Input" },
      "@/i18n": {
        formatNumber: (n) => String(n),
        useTranslation: () => {},
        i18n: { t: (key) => key, resolvedLanguage: "zh-CN" },
      },
    },
  );

  const brief = {
    narrativeForm: "long_novel",
    workingTitle: "废丹里爬出个丹圣",
    alternateTitles: [],
    logline: "杂役周鸣靠丹道自救一步步翻身。",
    positioning: "",
    sellingPoint: "规则内丹道反杀",
    coreConflict: "杂役对抗亲传弟子",
    protagonistPath: "步步破境",
    endingDirection: "AI 暂定的宗门对质结局",
    hookStrategy: "炸炉唤出残魂",
    progressionLoop: "",
    first30ChapterPromise: "前30章立住立足点",
    targetAudience: "玄幻读者",
    toneKeywords: ["智斗"],
    estimatedChapterCount: 420,
    defaultChapterLength: 2800,
    writingLanguage: "zh-CN",
    genreId: null,
    genreName: "玄幻",
    primaryStoryModeId: null,
    primaryStoryModeName: "升级成长",
    worldSetupMode: "auto_generate",
    runMode: "stage_review",
    referenceBookAnalysisId: null,
    referenceBookTitle: "",
    referenceClosenessMode: null,
    referenceCarryoverSummary: "",
    mechanicsSummary: "",
    aiAssumptions: [],
  };

  const endingOptions = [
    {
      id: "opt_1",
      title: "出宗登顶九州丹道",
      scaleLabel: "九州丹道巅峰",
      summary: "离开青玄宗，参与九州丹盟争锋，最终站上世界丹道巅峰并解开残魂宿命。",
      protagonistEndState: "成为九州公认丹道宗师",
      whyItFits: "充分支撑 420 章长篇的阶段递进",
      pacingFitNote: null,
    },
    {
      id: "opt_2",
      title: "公审丹炉重塑宗门",
      scaleLabel: "宗门规则内破局",
      summary: "在宗门丹会以完整证据链扳倒亲传弟子，执掌丹堂并守住宗门根基。",
      protagonistEndState: "执掌青玄宗丹堂",
      whyItFits: "紧扣开篇宗门规则博弈",
      pacingFitNote: "420 章需规划多轮宗门内外事件",
    },
  ];

  const renderPanel = () => {
    cursor = 0;
    tree = BookOpeningBriefPanel({
      brief,
      readyToLaunch: true,
      missingNotes: [],
      launchedNovelId: null,
      launchedTitle: null,
      endingOptions,
      isBusy: false,
      isLaunching: false,
      onSuggestEndingOptions: (input) => suggested.push(input),
      onLaunch: (payload) => launched.push(payload),
    });
  };

  const findAll = (predicate, node = tree, out = []) => {
    if (!node || typeof node !== "object") return out;
    if (predicate(node)) out.push(node);
    for (const child of [node.props?.children ?? []].flat(Infinity)) {
      if (child && typeof child === "object") findAll(predicate, child, out);
    }
    return out;
  };

  // 1. Untouched AI draft -> launch carries endingDirectionAuthorConfirmed: false
  renderPanel();
  const launchButtons1 = findAll((n) => n.type === "Button" && JSON.stringify(n.props?.children).includes("bookOpeningLaunchCta"));
  assert.equal(launchButtons1.length, 1);
  launchButtons1[0].props.onClick();
  assert.equal(launched[0].endingDirection, "AI 暂定的宗门对质结局");
  assert.equal(launched[0].endingDirectionAuthorConfirmed, false);

  // 2. Click recommend ending button
  const suggestButtons = findAll((n) => n.type === "Button" && JSON.stringify(n.props?.children).includes("bookOpeningEndingSuggestCta"));
  assert.equal(suggestButtons.length, 1);
  suggestButtons[0].props.onClick();
  assert.equal(suggested.length, 1);
  assert.equal(suggested[0].estimatedChapterCount, 420);

  assert.equal(suggested[0].currentEndingIdea, "AI 暂定的宗门对质结局");

  // 3. Clicking or tweaking an AI recommendation stays unconfirmed.
  const optionButtons = findAll((n) => n.type === "button" && JSON.stringify(n.props?.children).includes("出宗登顶九州丹道"));
  assert.equal(optionButtons.length, 1);
  optionButtons[0].props.onClick();
  renderPanel();
  const textareas = findAll((n) => n.type === "textarea");
  assert.equal(textareas.length, 1);
  assert.match(textareas[0].props.value, /出宗登顶九州丹道/);
  textareas[0].props.onChange({ target: { value: `${textareas[0].props.value}；不要后宫。` } });
  renderPanel();
  const launchButtons2 = findAll((n) => n.type === "Button" && JSON.stringify(n.props?.children).includes("bookOpeningLaunchCta"));
  launchButtons2[0].props.onClick();
  assert.match(launched[1].endingDirection, /不要后宫/);
  assert.equal(launched[1].endingDirectionAuthorConfirmed, false);

  // 4. Leave open, then ask again: the cleared field is sent as an empty string.
  const clearButtons = findAll((n) => n.type === "button" && JSON.stringify(n.props?.children).includes("bookOpeningEndingLeaveOpenCta"));
  assert.equal(clearButtons.length, 1);
  clearButtons[0].props.onClick();
  renderPanel();
  const suggestAfterClear = findAll((n) => n.type === "Button" && JSON.stringify(n.props?.children).includes("bookOpeningEndingSuggestCta"));
  suggestAfterClear[0].props.onClick();
  assert.equal(suggested.at(-1).currentEndingIdea, "");
  const launchButtons3 = findAll((n) => n.type === "Button" && JSON.stringify(n.props?.children).includes("bookOpeningLaunchCta"));
  launchButtons3[0].props.onClick();
  assert.equal(launched[2].endingDirection, "");
  assert.equal(launched[2].endingDirectionAuthorConfirmed, false);

  // 5. Text written after the field was cleared is the author's own ending.
  renderPanel();
  const ownDraft = findAll((n) => n.type === "textarea");
  ownDraft[0].props.onChange({ target: { value: "我自己写下的终局" } });
  renderPanel();
  const launchButtons4 = findAll((n) => n.type === "Button" && JSON.stringify(n.props?.children).includes("bookOpeningLaunchCta"));
  launchButtons4[0].props.onClick();
  assert.equal(launched[3].endingDirection, "我自己写下的终局");
  assert.equal(launched[3].endingDirectionAuthorConfirmed, true);
});
