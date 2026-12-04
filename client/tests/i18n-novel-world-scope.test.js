import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

test("book world scope controls translate while world content and saved override values remain original",async()=>{
  const root=fileURLToPath(new URL("..",import.meta.url));
  const output=path.join(root,"tests",`.world-scope-${process.pid}.mjs`);
  const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';
import {setLocale} from './src/i18n';
import {NovelWorldUsageSummary,NovelWorldUsageDetails} from './src/pages/novels/components/NovelWorldUsageCard';
import Manager from './src/pages/novels/components/NovelWorldManagerCard';
import Injection from './src/pages/novels/components/WorldInjectionHint';
const noop=()=>{};const force={id:'force-stable',name:'用户中文组织',summary:'用户中文组织说明'};
const location={id:'location-stable',name:'用户中文地点',summary:'用户中文地点说明'};
const rule={id:'rule-stable',name:'用户中文规则',summary:'用户中文规则说明'};
const slice={coreWorldFrame:'模型中文世界底色',activeForces:[force],activeLocations:[location],appliedRules:[rule],pressureSources:['模型中文压力'],storyScopeBoundary:'模型中文边界'};
const overrides={primaryLocationId:location.id,requiredForceIds:[force.id],requiredLocationIds:[location.id],requiredRuleIds:[rule.id],scopeNote:'用户中文未保存边界'};
const view={hasWorld:true,worldId:'world-stable',worldName:'用户中文世界',slice,overrides,availableForces:[force],availableLocations:[location],availableRules:[rule],storyInputSource:'explicit'};
const draft={...overrides,setPrimaryLocationId:noop,setRequiredForceIds:noop,setRequiredLocationIds:noop,setRequiredRuleIds:noop,setScopeNote:noop,savePayload:overrides};
const novelWorld={id:'novel-world-stable',title:'用户中文世界',sourceType:'imported',sourceWorldId:'world-stable',hasStorySlice:true,syncEnabled:true,syncDirection:'pull',syncPendingSections:['rules'],lastSyncedAt:'2026-11-30T00:00:00Z',coverSummary:'模型中文世界摘要'};
export async function render(locale){await setLocale(locale);const before=JSON.stringify({view,draft,novelWorld});const props={view,message:'上游中文原始说明',isRefreshing:false,isSaving:false,onRefresh:noop,onSave:noop,draft};const wrap=child=>renderToStaticMarkup(<MemoryRouter>{child}</MemoryRouter>);return {
summary:wrap(<NovelWorldUsageSummary {...props}/>),details:wrap(<NovelWorldUsageDetails {...props}/>),empty:wrap(<NovelWorldUsageSummary {...props} view={null} draft={{...draft,primaryLocationId:'__none__',scopeNote:''}}/>),
manager:wrap(<Manager view={{novelWorld,handbook:null}} worldOptions={[{id:'world-stable',name:'用户中文世界'}]} selectedWorldId='world-stable' usageView={view} usageMessage='' onRefreshWorldSlice={noop} onSaveWorldSliceOverrides={noop}/>),
hint:wrap(<Injection worldInjectionSummary='原始中文生成上下文'/>),missing:wrap(<Injection worldInjectionSummary={null}/>),unchanged:before===JSON.stringify({view,draft,novelWorld})};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},define:{"import.meta.env":"{}"},loader:{".webp":"dataurl"},outfile:output,logLevel:"silent"});
    const {render}=await import(pathToFileURL(output).href);
    const en=await render("en");
    assert.match(en.summary,/World scope for chapter writing/);
    assert.match(en.summary,/Main setting/);
    assert.match(en.summary,/1 organization/);
    assert.match(en.summary,/1 location/);
    assert.match(en.summary,/1 rule/);
    assert.match(en.summary,/用户中文地点/);
    assert.match(en.summary,/用户中文未保存边界/);
    assert.match(en.details,/Your manually entered story idea/);
    assert.match(en.details,/Required organizations/);
    assert.match(en.details,/用户中文组织说明/);
    assert.match(en.details,/模型中文压力/);
    assert.match(en.details,/value="location-stable"|用户中文地点/);
    assert.match(en.empty,/Not specified/);
    assert.match(en.manager,/From the world library/);
    assert.match(en.manager,/Pull from the world library only/);
    assert.match(en.manager,/模型中文世界摘要/);
    assert.match(en.hint,/This generation uses the book/);
    assert.match(en.hint,/原始中文生成上下文/);
    assert.match(en.missing,/No book world is available/);
    assert.ok(en.unchanged);
    const zh=await render("zh-CN");
    assert.match(zh.summary,/章节生成使用范围/);
    assert.match(zh.summary,/1 个/);
    assert.match(zh.details,/来自你这次手动输入的故事想法/);
    assert.ok(zh.unchanged);
  } finally {if(fs.existsSync(output))fs.unlinkSync(output);}
});

test("switching locale preserves the real world-scope draft and memoized save payload",async()=>{
  const root=fileURLToPath(new URL("..",import.meta.url));
  const output=path.join(root,"tests",`.world-scope-draft-${process.pid}.mjs`);
  const {JSDOM}=createRequire(new URL("../../site/package.json",import.meta.url))("jsdom");
  const dom=new JSDOM('<div id="root"></div>',{url:"http://localhost/"});
  const restore=[];let h;
  for(const [name,value]of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true})){
    const before=Object.getOwnPropertyDescriptor(globalThis,name);
    restore.push(()=>before?Object.defineProperty(globalThis,name,before):delete globalThis[name]);
    Object.defineProperty(globalThis,name,{configurable:true,value});
  }
  try {
    const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React,{act} from 'react';import {createRoot} from 'react-dom/client';
import {setLocale,useTranslation} from './src/i18n';import {useNovelWorldUsageDraft} from './src/pages/novels/components/NovelWorldUsageCard';
export async function mount(){await setLocale('zh-CN');const view={overrides:{primaryLocationId:'location-stable',requiredForceIds:['force-stable'],requiredLocationIds:[],requiredRuleIds:[],scopeNote:'已保存中文边界'}};let draft;const root=createRoot(document.getElementById('root'));function Harness(){useTranslation('novelWorldUsageCard');draft=useNovelWorldUsageDraft({view});return null;}const flush=fn=>act(async()=>{await fn?.()});await flush(()=>root.render(<Harness/>));return {get draft(){return draft},flush,locale:value=>flush(()=>setLocale(value)),cleanup:async()=>{await flush(()=>root.unmount());await setLocale('zh-CN')}};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},outfile:output,logLevel:"silent"});
    h=await (await import(pathToFileURL(output).href)).mount();
    await h.flush(()=>{h.draft.setScopeNote(" 用户中文未保存边界 ");h.draft.setRequiredRuleIds(()=>["rule-stable"]);});
    const payload=h.draft.savePayload;
    await h.locale("en");
    assert.equal(h.draft.scopeNote," 用户中文未保存边界 ");
    assert.equal(h.draft.primaryLocationId,"location-stable");
    assert.equal(h.draft.savePayload,payload);
    assert.deepEqual(payload,{primaryLocationId:"location-stable",requiredForceIds:["force-stable"],requiredLocationIds:[],requiredRuleIds:["rule-stable"],scopeNote:"用户中文未保存边界"});
    await h.locale("zh-CN");
    assert.equal(h.draft.savePayload,payload);
  } finally {
    await h?.cleanup();restore.reverse().forEach(fn=>fn());dom.window.close();
    if(fs.existsSync(output))fs.unlinkSync(output);
  }
});
