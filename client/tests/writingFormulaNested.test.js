import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { unlink } from "node:fs/promises";
import path from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = new URL(`./.rules-${process.pid}.mjs`, import.meta.url);

function hasLoneSurrogate(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

async function loadRules() {
  try {
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: {
        resolveDir: root,
        loader: "ts",
        contents: `
export { setLocale } from "./src/i18n/index.ts";
export { buildReadableRuleEntries, buildReadableRuleSummary } from "./src/pages/writingFormula/writingFormulaRulePresentation.ts";
`,
      },
      absWorkingDir: root,
      alias: { "@": path.join(root, "src") },
      platform: "node",
      format: "esm",
      bundle: true,
      packages: "external",
      define: { "import.meta.env": "{}" },
      outfile: fileURLToPath(output),
      logLevel: "silent",
    });
    return await import(pathToFileURL(fileURLToPath(output)).href);
  } finally {
    await unlink(fileURLToPath(output)).catch(() => {});
  }
}

const { setLocale, buildReadableRuleEntries: entries, buildReadableRuleSummary: summary } = await loadRules();

test("嵌套写法规则展开且摘要优先写法，存在顶层摘要时不重复且不误截断", async () => {
  await setLocale("zh-CN");
  const rules = {
    推进方式: { 应该避免什么: "避免脱离即时生存危机", 应该怎么写: "采用办差与行军动线挂载法", 优先保留什么: "后方政治暗箭" },
    信息释放: { 线索: "军报".repeat(160) },
  };
  for (const section of ["narrativeRules", "characterRules", "languageRules", "rhythmRules"]) {
    const text = summary(section, rules, "空回退");
    assert.match(text, /采用办差与行军动线挂载法.*军报/);
    assert.ok(Array.from(text).length <= 150);
    assert.doesNotMatch(text, /空回退|object Object|避免脱离/);
    const [first, second] = entries(section, rules);
    assert.equal(first.label, "推进方式");
    assert.equal(
      first.value,
      "应该避免什么：避免脱离即时生存危机\n应该怎么写：采用办差与行军动线挂载法\n优先保留什么：后方政治暗箭",
    );
    assert.ok(second.value.includes(rules.信息释放.线索));
  }

  // [NB2] Existing summary from withRuleSummary is returned once without duplicating grouped fields.
  const generatedSummary = "推进方式：采用办差与行军动线挂载法；信息释放：载体：军报";
  const withGeneratedSummary = { summary: generatedSummary, 推进方式: rules.推进方式, 信息释放: { 载体: "军报" } };
  assert.equal(summary("narrativeRules", withGeneratedSummary, "空回退"), generatedSummary);

  // [NB2] Long top-level summary (70 chars) is preserved intact even alongside nested objects.
  const longSummary = "以即时生存压力为唯一推进轴，每次信息释放都绑定到具体办差动作与资源损耗之上，章末保留未解决的外部威胁和人物代价，不写空转抒情与总结句。";
  assert.ok(longSummary.length > 60);
  assert.equal(summary("narrativeRules", { summary: longSummary, 推进方式: rules.推进方式 }, "空回退"), longSummary);
});

test("数组、多层嵌套、DAG 共享引用、非有限数值与代理对边界安全", async () => {
  await setLocale("zh-CN");
  const loop = {};
  loop.self = loop;
  const shared = { 动作: "拔刀" };
  let deep = { 末梢: "深层值" };
  for (let depth = 0; depth < 30; depth += 1) deep = { 层: deep };
  const data = entries("languageRules", {
    summary: "短句",
    progression: "行军",
    allowSwearing: false,
    roughness: Number.NaN,
    无效数值: Number.NaN,
    正无穷: Number.POSITIVE_INFINITY,
    负无穷: Number.NEGATIVE_INFINITY,
    空: { a: null, b: " ", c: undefined, d: {}, e: [] },
    五层: { 一: { 二: { 三: { 四: { 五: "五层值" } } } } },
    三层结构: { 开场: { 动作: "拔刀", 镜头: "特写" }, 收尾: "留白" },
    多对象数组: [{ 动作: "拔刀", 节奏: "快" }, { 动作: "收刀", 节奏: "慢" }],
    共享对象: { 甲: shared, 乙: shared },
    共享数组: [shared, shared],
    loop,
    超深: deep,
    contrastPairs: [{ aiPattern: "抽象", preferred: "具象" }],
    示例: [null, " ", {}, [], 0, false, { 动作: "拔刀" }],
  });
  const byKey = new Map(data.map((item) => [item.key, item.value]));
  assert.equal(byKey.has("空"), false);
  assert.equal(byKey.has("超深"), false);
  assert.equal(byKey.has("roughness"), false);
  assert.equal(byKey.has("无效数值"), false);
  assert.equal(byKey.has("正无穷"), false);
  assert.equal(byKey.has("负无穷"), false);

  // [NB3] Multi-field object array and 3-level nested object stay visually coherent.
  assert.equal(byKey.get("多对象数组"), "动作：拔刀；节奏：快\n动作：收刀；节奏：慢");
  assert.equal(byKey.get("三层结构"), "开场：动作：拔刀；镜头：特写\n收尾：留白");

  // DAG shared reference reuse.
  assert.equal(byKey.get("共享对象"), "甲：动作：拔刀\n乙：动作：拔刀");
  assert.equal(byKey.get("共享数组"), "动作：拔刀 / 动作：拔刀");

  const text = data.map((item) => item.value).join(" ");
  assert.match(text, /短句/);
  assert.match(text, /行军/);
  assert.match(text, /五层值/);
  assert.match(text, /避免「抽象」→ 改用「具象」/);
  assert.match(text, /动作：拔刀/);
  assert.match(text, /0/);
  assert.match(text, /否|No/);
  assert.doesNotMatch(text, /object Object|\bnull\b|\bundefined\b|\bNaN\b|\bInfinity\b/);
  assert.doesNotMatch(text, /[；、]\s*[；、]|：\s*(?:\n|$)/);

  // [NB7.3] Surrogate-pair safe truncation in summary.
  for (const ch of ["😀", "𠀀"]) {
    const truncated = summary("narrativeRules", { 长规则: { 应该怎么写: ch.repeat(60) } }, "空回退");
    assert.ok(truncated.endsWith("…"));
    assert.equal(Array.from(truncated).length, 46);
    assert.equal(hasLoneSurrogate(truncated), false);
  }
});

test("英文界面下嵌套规则、contrastPairs 与英文分组优先键正确本地化", async () => {
  await setLocale("en");
  const data = entries("languageRules", {
    contrastPairs: [{ aiPattern: "抽象", preferred: "具象" }],
    多对象数组: [{ 动作: "拔刀", 节奏: "快" }, { 动作: "收刀", 节奏: "慢" }],
  });
  const byKey = new Map(data.map((item) => [item.key, item.value]));
  assert.equal(byKey.get("contrastPairs"), "Avoid “抽象” → Use “具象”");
  assert.equal(byKey.get("多对象数组"), "动作: 拔刀; 节奏: 快\n动作: 收刀; 节奏: 慢");

  const flatSummary = summary("narrativeRules", { progressionMode: "goal_driven", multiPov: false }, "Empty");
  assert.equal(flatSummary, "Progression mode: Goal-driven progression; Multiple viewpoints: Prefer a single viewpoint");

  const groupedSummary = summary("narrativeRules", { progression: { howToWrite: "Keep scenes tight", avoid: "Info dumps" } }, "Empty");
  assert.equal(groupedSummary, "progression: Keep scenes tight");
  assert.doesNotMatch(groupedSummary, /Info dumps/);
});

test("写法列表详情与编辑面板在中英文下均展开嵌套规则且使用语义低边框样式", async () => {
  const temp = path.join(root, "tests", `.nested-landing-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: root,
        loader: "tsx",
        contents: `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {setLocale} from './src/i18n';
import Landing from './src/pages/writingFormula/components/WritingFormulaLanding';
import EditorPanel from './src/pages/writingFormula/components/WritingFormulaEditorPanel';
import {buildLandingProfileItems} from './src/pages/writingFormula/writingFormulaLandingItems';
const narrativeRules={summary:'请求摘要',progressionMode:'goal_driven',推进方式:{应该怎么写:'采用办差与行军动线挂载法',应该避免什么:'避免脱离即时生存危机'}};
const profile={id:'style-nested',name:'测试历史写法',description:'测试读感',sourceType:'manual',sourceRefId:null,
 narrativeRules,characterRules:{summary:'人物摘要'},languageRules:{summary:'语言摘要'},rhythmRules:{summary:'节奏摘要'},
 tags:[],applicableGenres:[],antiAiRules:[],sourceContent:'来源',extractedFeatures:[],extractionPresets:[],
 selectedExtractionPresetKey:null,extractionAntiAiRuleKeys:[],updatedAt:'2026-11-30T08:05:00Z'};
const editor={name:profile.name,description:profile.description,category:'',tags:'',applicableGenres:'',sourceContent:'',
 extractedFeatures:[],analysisMarkdown:'',narrativeRules:JSON.stringify(narrativeRules),characterRules:'{}',languageRules:'{}',rhythmRules:'{}',antiAiRuleIds:[]};
const noop=()=>{};
export async function render(locale){
 await setLocale(locale);
 const items=buildLandingProfileItems({profiles:[profile],allBindings:[],novelTitleMap:{}});
 const landing=renderToStaticMarkup(<Landing onOpenCreate={noop} onSelectProfile={noop} onEditProfile={noop} onOpenWorkbench={noop} onUseProfileForClean={noop} onDeleteProfile={noop} onOpenPromptLab={noop} onRetry={noop} loading={false} deletePending={false} profileItems={items} selectedProfileId={profile.id}/>);
 const panel=renderToStaticMarkup(<EditorPanel selectedProfile={profile} editor={editor} antiAiRules={[]} savePending={false} deletePending={false} reextractPending={false} onEditorChange={noop} onToggleExtractedFeature={noop} onReextractFeatures={noop} onToggleAntiAiRule={noop} onSave={noop} onDelete={noop}/>);
 return {landing,panel};
}
`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(root, "src") },
      define: { "import.meta.env": "{}" },
      outfile: temp,
      logLevel: "silent",
    });
    const { render } = await import(pathToFileURL(temp).href);
    const zh = await render("zh-CN");
    assert.match(zh.landing, /采用办差与行军动线挂载法/);
    assert.match(zh.landing, /避免脱离即时生存危机/);
    assert.match(zh.landing, /应该怎么写/);
    assert.match(zh.landing, /bg-muted\/30/);
    assert.match(zh.landing, /text-muted-foreground/);
    assert.match(zh.landing, /text-foreground/);
    assert.match(zh.landing, /break-words/);
    assert.doesNotMatch(zh.landing, /bg-white|text-slate-|object Object|writingFormula:|presentation\./);

    assert.match(zh.panel, /<dl[^>]*bg-muted\/30/);
    assert.match(zh.panel, /采用办差与行军动线挂载法/);
    assert.doesNotMatch(zh.panel, /<dl[^>]*bg-white|<dl[^>]*text-slate-|object Object/);

    const en = await render("en");
    assert.match(en.landing, /Progression mode/);
    assert.match(en.landing, /Goal-driven progression/);
    assert.match(en.landing, /采用办差与行军动线挂载法/);
    assert.doesNotMatch(en.landing, /bg-white|text-slate-|object Object|writingFormula:|presentation\./);
    assert.match(en.panel, /<dl[^>]*bg-muted\/30/);
    assert.match(en.panel, /Goal-driven progression/);
    assert.doesNotMatch(en.panel, /object Object/);
  } finally {
    await unlink(temp).catch(() => {});
  }
});
