import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import {nodeStyles} from "./support/nodeStyles.js";

test("A2 renders one-chapter confirmation and planned ledger without changing legacy range/drive actions",async()=>{
  const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
  const root=fileURLToPath(new URL("..",import.meta.url)),output=path.join(root,"tests",`.a2-ui-${Date.now()}.mjs`);
  try {
    await build({stdin:{contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {presentOutlineOpenBookError} from './src/pages/outlines/openBook/errorPresentation';
import DirectorPanel from './src/components/directorNext/DirectorPanel';import OutlineWritingControls,{outlinePreparationSteps} from './src/components/outlines/OutlineWritingControls';
import {ForeshadowLedger} from './src/pages/directorNext/workspace/ledgers/ForeshadowLedger';import {previewBook} from './src/pages/directorNext/workspace/previewBook';import {previewView} from './src/pages/directorNext/preview';import {formatOutlineValue} from './src/pages/outlines/outlineNodes';
const render=node=>renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider></MemoryRouter>);
const view={...previewView('completed'),availableActions:[{id:'open_run',kind:'command',command:'open_run',primary:true,label:'选择并继续写第3–5章'},{id:'handoff',kind:'command',command:'handoff',toDriver:'auto',label:'交给AI持续推进'}]};
export const bound=render(<DirectorPanel view={view} novelId='book' outlineBound/>),legacy=render(<DirectorPanel view={view} novelId='book'/>);
const book={...previewBook,novel:{...previewBook.novel,id:'book',estimatedChapterCount:12},chapters:[{id:'c1',order:1,title:'首章',content:'手改正文'},{id:'c3',order:3,title:'远期章',content:'已人工写好的正文'},{id:'c9',order:9,title:'未写的远期章',content:null}],outlineBinding:{plannedPayoffs:[{nodeId:'hidden-id',title:'计划伏笔',state:'planned',setupDescription:'埋设说明',payoffDescription:'回收说明',setupChapterOrders:[1,2],payoffChapterOrders:[9,12],ledgerKey:'must-not-render'}]}};
export const controls=render(<OutlineWritingControls book={book} initialStory='源纲'/>),plans=render(<ForeshadowLedger book={book} items={[]} onSelect={()=>{}}/>),steps=outlinePreparationSteps;
export const completedControls=render(<OutlineWritingControls book={{...book,novel:{...book.novel,estimatedChapterCount:1}}} initialStory='源纲'/>);
export const kinds=[formatOutlineValue('mystery','kind'),formatOutlineValue('promise','kind')];
export const issue=presentOutlineOpenBookError('OUTLINE_OPEN_INVALID: source-chapter.characterNodeIds 引用类型错误：source-volume',{story:{nodeId:'story',title:'总纲'},volumes:[{nodeId:'source-volume',title:'首卷'}],chapters:[{nodeId:'source-chapter',title:'来信'}],characters:[],payoffs:[],facts:[]});
`,resolveDir:root,loader:"tsx"},bundle:true,platform:"node",format:"esm",packages:"external",plugins:[nodeStyles],alias:{"@":path.join(root,"src")},define:{"import.meta.env":"{}"},outfile:output});
    const result=await import(pathToFileURL(output).href);
    assert.match(result.bound,/选择下一章并确认/);assert.doesNotMatch(result.bound,/选择并继续写第3–5章|交给AI持续推进/);
    assert.match(result.legacy,/选择并继续写第3–5章/);assert.match(result.legacy,/交给AI持续推进/);
    assert.match(result.controls,/id="director-start"/);assert.match(result.controls,/准备第 2 章/);assert.match(result.controls,/本次仅生成第 2 章/);assert.match(result.controls,/开始写第 2 章/);
    assert.doesNotMatch(result.controls,/起始章|结束章|全自动推进/);assert.ok(!result.steps.includes("chapter_batch"));assert.ok(result.steps.includes("execution_contract_sync"));
    assert.match(result.controls,/<dt>当前章<\/dt><dd>2<\/dd>/);assert.doesNotMatch(result.controls,/<input[^>]+aria-label="当前章"/);
    assert.match(result.completedControls,/目标范围内的章节都有正文/);assert.doesNotMatch(result.completedControls,/本次仅生成|开始写第/);
    for(const text of ["计划 · 未见正文证据","第 1 章、第 2 章","第 9 章、第 12 章","共 0 项 · 已兑现 0 项"]) assert.ok(result.plans.includes(text),text);
    assert.doesNotMatch(result.plans,/must-not-render|hidden-id/);assert.deepEqual(result.kinds,["悬念","承诺"]);assert.equal(result.issue.nodeId,"source-chapter");assert.match(result.issue.message,/来信.*关联人物.*首卷/);assert.doesNotMatch(result.issue.message,/source-chapter|source-volume|characterNodeIds|OUTLINE_OPEN_INVALID/);
  } finally {fs.rmSync(output,{force:true});}
});

test("source revision review presents effective differences and submits only selected field identifiers", async () => {
  const {build} = createRequire(import.meta.resolve("vite"))("esbuild");
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.outline-sync-ui-${Date.now()}.mjs`);
  try {
    await build({
      stdin: {contents: `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {apiClient} from './src/api/client';
import {applyOutlineSourceChanges} from './src/api/outlines';
import {OutlineBookSource} from './src/components/outlines/OutlineBookSource';
import DirectorPanel,{canLaunchDirectorRun} from './src/components/directorNext/DirectorPanel';
import {previewView} from './src/pages/directorNext/preview';
const query = new QueryClient();
query.setQueryData(['outline-revision', 'outline', 'origin'], {document:{
  story:{nodeId:'story', title:'故事'}, volumes:[{nodeId:'volume', title:'雨夜'}],
  chapters:[], characters:[], payoffs:[], facts:[]
}});
const binding = {
  projectId:'outline', novelId:'book', revisionId:'origin', revisionVersion:2, currentVersion:3,
  currentRevisionId:'new', policyVersion:4, policy:{rules:[]},
  mapping:{volumes:[{nodeId:'volume',chapterQuota:3,from:1,to:3}],chapters:[]}, setupState:{rag:'queued'}
};
const renderUi=(node)=>renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={query}>{node}</QueryClientProvider></MemoryRouter>);
const render=(data)=>renderUi(<OutlineBookSource binding={{...binding,...data}}/>);
const syncableChanges=[
  {nodeId:'story',field:'synopsis',before:'本书采用的梗概',after:'新修订的梗概'},
  {nodeId:'volume',field:'summary',before:'本书采用的卷摘要',after:'新修订的卷摘要'}
];
const sourceDifferences=[
  {nodeId:'story',kind:'updated',before:{synopsis:'开书时的梗概'},after:{synopsis:'新修订的梗概'}},
  {nodeId:'volume',kind:'updated',before:{summary:'开书时的卷摘要'},after:{summary:'新修订的卷摘要'}}
];
const addedChapter={nodeId:'new-chapter',kind:'added',after:{title:'新增章节'}};
const adoptedRules=syncableChanges.map(({nodeId,field,after})=>({nodeId,field,mode:'preserve',value:after}));
export const pending=render({syncableChanges,sourceDifferences:[...sourceDifferences,addedChapter]});
export const partial=render({syncableChanges:syncableChanges.slice(1),sourceDifferences,policy:{rules:adoptedRules.slice(0,1)}});
export const reverted=render({currentVersion:4,currentRevisionId:'reverted',sourceDifferences:[],
  syncableChanges:[{nodeId:'story',field:'synopsis',before:'本书采用的梗概',after:'开书时的梗概'}]
});
export const matched=render({syncableChanges:[],sourceDifferences,policy:{rules:adoptedRules}});
export const remaining=render({syncableChanges:[],policy:{rules:adoptedRules},sourceDifferences:[
  {...sourceDifferences[0],before:{...sourceDifferences[0].before,title:'原大纲标题'},
    after:{...sourceDifferences[0].after,title:'新大纲标题'}},
  {nodeId:'volume',kind:'moved',before:{node:sourceDifferences[1].before,order:1},
    after:{node:sourceDifferences[1].after,order:2}},
  addedChapter
]});
const availableActions=[{id:'open_run',kind:'command',command:'open_run',primary:true,label:'选择下一章'}];
const ready={...previewView('completed'),availableActions};
const withoutLaunch={...ready,availableActions:[]};
const running={...previewView('running'),availableActions};
export const preparationAvailability=[ready,withoutLaunch,running].map(view=>{
  const panel=renderUi(<DirectorPanel view={view} novelId='book' outlineBound startForm={<section id="director-start"/>}/>);
  return {allowed:canLaunchDirectorRun(view),mounted:panel.includes('id="director-start"')};
});
export let request, receipt;
const previousAdapter=apiClient.defaults.adapter;
apiClient.defaults.adapter=async (config)=>{
  request={method:config.method,url:config.url,body:JSON.parse(config.data),presentation:config.errorPresentation};
  return {status:200,statusText:'OK',headers:{},config,data:{data:{policyVersion:5,
    policy:{rules:[{nodeId:'volume',field:'summary',mode:'preserve',value:'新修订的卷摘要'}]}
  }}};
};
try {
  receipt = await applyOutlineSourceChanges('outline',{
    sourceRevisionId:'new',expectedPolicyVersion:4,fields:[{nodeId:'volume',field:'summary'}]
  });
} finally {apiClient.defaults.adapter=previousAdapter;}
`,resolveDir:root,loader:"tsx"},
      bundle:true,platform:"node",format:"esm",packages:"external",plugins:[nodeStyles],
      alias:{"@":path.join(root,"src")},define:{"import.meta.env":"{}"},outfile:output,
    });
    const result = await import(pathToFileURL(output).href);
    assert.match(result.pending, /开书来源 v2/);
    assert.match(result.pending, /源大纲修订 v3 · 3 项剩余差异/);
    assert.match(result.pending, /本书采用的梗概.*新修订的梗概/);
    assert.match(result.pending, /卷摘要 · 雨夜/);
    assert.match(result.pending, /新增章节/);
    assert.match(result.pending, /<button[^>]+disabled[^>]*>应用选中的修订/);
    assert.doesNotMatch(result.pending, /开书时的梗概|开书时的卷摘要/);
    assert.equal([...result.pending.matchAll(/type="checkbox"/g)].length, 2);
    assert.match(result.partial, /源大纲修订 v3 · 1 项剩余差异/);
    assert.match(result.partial, /本书采用的卷摘要.*新修订的卷摘要/);
    assert.equal([...result.partial.matchAll(/type="checkbox"/g)].length, 1);
    assert.match(result.reverted, /源大纲修订 v4 · 1 项剩余差异/);
    assert.match(result.reverted, /本书采用的梗概.*开书时的梗概/);
    assert.match(result.matched, /<p[^>]*>源大纲修订 v3 · 0 项剩余差异<\/p>/);
    assert.match(result.matched, /可应用的故事梗概和卷摘要与本书一致/);
    assert.doesNotMatch(result.matched, /应用选中的修订|type="checkbox"|其他差异|开书时的梗概|开书时的卷摘要/);
    assert.match(result.remaining, /源大纲修订 v3 · 3 项剩余差异/);
    assert.match(result.remaining, /其他差异（仅供查看）.*原大纲标题.*新大纲标题.*新增章节/);
    assert.doesNotMatch(result.remaining, /开书时的梗概|开书时的卷摘要|type="checkbox"/);
    assert.deepEqual(result.preparationAvailability, [
      {allowed:true,mounted:true},
      {allowed:false,mounted:false},
      {allowed:false,mounted:false},
    ]);
    assert.deepEqual(result.request, {
      method:"patch",url:"/outlines/outline/book-binding/source-changes",presentation:"inline",
      body:{sourceRevisionId:"new",expectedPolicyVersion:4,fields:[{nodeId:"volume",field:"summary"}]},
    });
    assert.equal(result.receipt.policyVersion, 5);
    assert.deepEqual(result.receipt.policy.rules, [
      {nodeId:"volume",field:"summary",mode:"preserve",value:"新修订的卷摘要"},
    ]);
  } finally {
    fs.rmSync(output, {force:true});
  }
});
