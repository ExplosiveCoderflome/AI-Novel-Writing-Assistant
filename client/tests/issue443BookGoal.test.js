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

test("book goal drafts keep oversized author text for correction before normalization", () => {
  const { createEmptyBookGoal, exceedsBookGoalLimits, BOOK_GOAL_LIMITS } =
    createRequire(import.meta.url)("@ai-novel/shared/types/director/bookGoal");
  const draft = createEmptyBookGoal();
  for (const [obj, key, limit] of [
    [draft, "authorStatement", BOOK_GOAL_LIMITS.authorStatement],
    [draft, "scaleLabel", BOOK_GOAL_LIMITS.scaleLabel],
    [draft.items[0], "value", BOOK_GOAL_LIMITS.itemValue],
  ]) {
    obj[key] = "甲".repeat(limit);
    assert.equal(exceedsBookGoalLimits(draft), false);
    obj[key] += "不可飞升";
    assert.equal(exceedsBookGoalLimits(draft), true);
    assert.ok(obj[key].endsWith("不可飞升"));
    obj[key] = "";
  }
});

test("BookGoal and Opening Ending i18n keys exist in both zh-CN and en without Han leakage in English", () => {
  const zhOverview = loadTsModule("../src/i18n/locales/zh-CN/features/directorNext/bookOverview.ts").default;
  const enOverview = loadTsModule("../src/i18n/locales/en/features/directorNext/bookOverview.ts").default;
  const zhOpening = loadTsModule("../src/i18n/locales/zh-CN/features/directorNext/openingAgent.ts").default;
  const enOpening = loadTsModule("../src/i18n/locales/en/features/directorNext/openingAgent.ts").default;

  const requiredOverviewKeys = [
    "bookGoalOverLimit",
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
    "bookOpeningEndingCompareCta",
    "bookOpeningEndingCompareTitle",
    "bookOpeningEndingCompareDesc",
    "bookOpeningEndingCompareDiffLabel",
    "bookOpeningEndingCompareEndStateLabel",
    "bookOpeningEndingCompareStagesLabel",
    "bookOpeningEndingCompareStageBadge",
    "bookOpeningEndingCompareStagesEmpty",
    "bookOpeningEndingCompareWhyFitsLabel",
    "bookOpeningEndingCompareSelectCta",
    "bookOpeningEndingCompareSelectedCta",
    "bookOpeningEndingCompareFooterHint",
    "bookOpeningEndingCompareClose",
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

  const sharedI18nMock = {
    formatNumber: (n) => String(n),
    useTranslation: () => {},
    i18n: { t: (key) => key, resolvedLanguage: "zh-CN" },
  };
  const { BookEndingComparisonDialog } = loadTsModule(
    "../src/pages/directorNext/openingAgent/BookEndingComparisonDialog.tsx",
    {
      react: React,
      "lucide-react": { Check: "Check", Columns2: "Columns2" },
      "@/components/ui/button": { Button: "Button" },
      "@/components/ui/dialog": {
        Dialog: ({ open, children }) => (open ? { type: "Dialog", props: { open, children } } : null),
        AppDialogContent: ({ title, description, footer, children }) => ({
          type: "AppDialogContent",
          props: { title, description, footer, children },
        }),
      },
      "@/i18n": sharedI18nMock,
    },
  );

  const { BookOpeningBriefPanel } = loadTsModule(
    "../src/pages/directorNext/openingAgent/BookOpeningBriefPanel.tsx",
    {
      react: React,
      "lucide-react": { ArrowRight: "ArrowRight", BookOpenText: "BookOpenText", Check: "Check", CheckCircle2: "CheckCircle2", Columns2: "Columns2", Feather: "Feather", Loader2: "Loader2", Sparkles: "Sparkles" },
      "react-router-dom": { Link: "Link" },
      "@/components/ui/button": { Button: "Button" },
      "@/components/ui/input": { Input: "Input" },
      "@/i18n": sharedI18nMock,
      "./BookEndingComparisonDialog": { BookEndingComparisonDialog },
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
      routeDifferenceHighlight: "中期果断走出宗门，逐级跨向九州丹盟格局。",
      stageRoadmapPreview: [
        { stageName: "宗门求生", stageScope: "外门废丹房", keyTurn: "凭借废丹翻身立稳脚跟" },
        { stageName: "九州丹会", stageScope: "中州丹域", keyTurn: "在九州丹会夺魁扬名" },
        { stageName: "丹道登顶", stageScope: "丹盟总坛", keyTurn: "解开残魂宿命重定丹道" },
      ],
    },
    {
      id: "opt_2",
      title: "公审丹炉重塑宗门",
      scaleLabel: "宗门规则内破局",
      summary: "在宗门丹会以完整证据链扳倒亲传弟子，执掌丹堂并守住宗门根基。",
      protagonistEndState: "执掌青玄宗丹堂",
      whyItFits: "紧扣开篇宗门规则博弈",
      pacingFitNote: "420 章需规划多轮宗门内外事件",
      routeDifferenceHighlight: "全程聚焦宗门内部经营与制度改革，不扩地图。",
      stageRoadmapPreview: [
        { stageName: "废丹查案", stageScope: "外门丹房", keyTurn: "收集假丹证据" },
        { stageName: "丹会公审", stageScope: "青玄宗丹堂", keyTurn: "当众扳倒亲传弟子执掌丹堂" },
      ],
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

  // 6. P2 side-by-side comparison modal shows stage roadmap preview differences and selects cleanly as AI draft.
  assert.match(JSON.stringify(tree), /宗门求生 → 九州丹会 → 丹道登顶/);
  const compareTrigger = findAll((n) => n.type === "Button" && JSON.stringify(n.props?.children).includes("bookOpeningEndingCompareCta"));
  assert.equal(compareTrigger.length, 1);
  compareTrigger[0].props.onClick();
  renderPanel();
  const dialogNode = findAll((n) => n.type === BookEndingComparisonDialog);
  assert.equal(dialogNode.length, 1);
  assert.equal(dialogNode[0].props.open, true);
  const renderedDialog = BookEndingComparisonDialog(dialogNode[0].props);
  const dialogJson = JSON.stringify(renderedDialog);
  assert.match(dialogJson, /中期果断走出宗门/);
  assert.match(dialogJson, /全程聚焦宗门内部经营/);
  assert.match(dialogJson, /丹会公审/);
  // Selecting opt_2 inside the comparison dialog fills the draft and keeps endingDirectionAuthorConfirmed: false
  const selectButtons = findAll(
    (n) => n.type === "Button" && JSON.stringify(n.props?.children).includes("bookOpeningEndingCompareSelectCta"),
    renderedDialog,
  );
  assert.equal(selectButtons.length, 2);
  selectButtons[1].props.onClick();
  renderPanel();
  const launchButtons5 = findAll((n) => n.type === "Button" && JSON.stringify(n.props?.children).includes("bookOpeningLaunchCta"));
  launchButtons5[0].props.onClick();
  assert.match(launched[4].endingDirection, /公审丹炉重塑宗门/);
  assert.equal(launched[4].endingDirectionAuthorConfirmed, false);
});

test("book goal editor keeps its opening snapshot through refresh, AI processing and clearing", () => {
  const { normalizeBookGoal } = createRequire(import.meta.url)("@ai-novel/shared/types/director/bookGoal");
  const initial = normalizeBookGoal({ authorStatement: "主角留在山门" });
  const newer = normalizeBookGoal({ authorStatement: "主角已经离开" });
  const states = [];
  let cursor, mutationIndex, pending;
  const saves = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useEffect: () => {},
    useState(value) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof value === "function" ? value() : value;
      return [states[index], (next) => { states[index] = typeof next === "function" ? next(states[index]) : next; }];
    },
  };
  const { BookGoalSection } = loadTsModule("../src/pages/directorNext/workspace/assets/BookGoalSection.tsx", {
    react,
    "@tanstack/react-query": {
      useQueryClient: () => ({}),
      useMutation: () => ({ isPending: mutationIndex++ === pending, mutate: (input) => saves.push(input) }),
    },
    "lucide-react": {},
    "../../openingAgent/BookEndingComparisonDialog": {},
    "@/api/directorNext": {},
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/input": { Input: "Input" },
    "@/components/ui/select": { Select: "Select" },
    "@/components/ui/toast": {},
    "@/i18n": { i18n: { t: (key) => key }, useTranslation: () => ({}) },
  });
  function render(bookGoal, pendingIndex) {
    cursor = mutationIndex = 0;
    pending = pendingIndex;
    const nodes = [];
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node?.props) return;
      nodes.push(node);
      visit(node.props.children);
    }
    visit(BookGoalSection({ novelId: "test", bookGoal, writingLanguage: "zh-CN" }));
    return {
      fieldset: nodes.find((node) => node.type === "fieldset")?.props,
      button: (name) => nodes.find((node) => node.type === "Button" && node.props.children.includes("bookOverview." + name))?.props,
      statement: nodes.find((node) => node.type === "textarea")?.props,
    };
  }
  render(initial).button("bookGoalEditCta").onClick();
  assert.equal(render(newer, 2).fieldset.disabled, true);
  assert.equal(render(newer, 0).fieldset.disabled, true);
  const enabled = render(newer);
  assert.equal(enabled.fieldset.disabled, false);
  assert.equal(enabled.statement.value, initial.authorStatement);
  enabled.statement.onChange({ target: { value: "字".repeat(1501) } });
  assert.equal(render(newer).button("bookGoalSaveCta").disabled, true);
  render(newer).button("bookGoalClearCta").onClick();
  render(newer).button("bookGoalSaveCta").onClick();
  assert.equal(saves[0].bookGoal, null);
  assert.equal(saves[0].expectedBookGoal, initial);
});
