import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('director metadata reaches real task summary and progress panel while preserving snapshot, actions and routes',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),output=path.join(root,'tests',`.director-metadata-${process.pid}.mjs`);
 const load=createRequire(import.meta.url);
 const {buildDirectorDisplayState}=load(fileURLToPath(new URL('../../server/dist/services/novel/director/projections/DirectorDisplayStateBuilder.js',import.meta.url)));
 const {buildDirectorDashboardView}=load(fileURLToPath(new URL('../../server/dist/services/novel/director/projections/DirectorDashboardViewBuilder.js',import.meta.url)));
 const task={id:'director-stable',kind:'novel_workflow',status:'waiting_approval',title:'用户中文书名',ownerId:'novel-stable',ownerLabel:'用户中文书名',currentStage:'structured_outline',currentItemKey:'beat_sheet',currentItemLabel:'用户中文章节',checkpointType:'chapter_batch_ready',checkpointSummary:'用户中文检查点',progress:0.5,attemptCount:1,maxAttempts:3,retryCountLabel:'1/3',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z',sourceRoute:'/lab/director/novel-stable',meta:{}};
 const displayState=buildDirectorDisplayState({task,projection:null,factStep:null});
 const dashboardView=buildDirectorDashboardView({task,projection:null,displayState});
 const snapshot={task,displayState,dashboardView,projection:null,recentEvents:[]};
 try{
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {setLocale} from './src/i18n';import {queryKeys} from './src/api/queryKeys';import Summary from './src/pages/tasks/components/TaskCenterDetailSummary';import Panel from './src/pages/novels/components/NovelAutoDirectorProgressPanel';
const noop=()=>{};
export async function render(locale,snapshot){await setLocale(locale);const before=JSON.stringify(snapshot),client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});client.setQueryData(queryKeys.tasks.directorTaskSnapshot(snapshot.task.id),{data:{snapshot}});const wrap=node=>renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);return{summary:wrap(<Summary task={snapshot.task} isAutoDirectorTask={true} currentModelLabel='' dashboardView={snapshot.dashboardView}/>),panel:wrap(<Panel mode='execution_progress' task={snapshot.task} taskId={snapshot.task.id} onConfirmAndContinue={noop}/>),unchanged:before===JSON.stringify(snapshot)};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},loader:{'.webp':'dataurl'},outfile:output,logLevel:'silent'});
  const {render}=await import(pathToFileURL(output).href);
  const en=await render('en',snapshot);
  assert.match(en.summary,/Pacing and chapter planning/);
  assert.match(en.summary,/Waiting for confirmation/);
  assert.match(en.summary,/用户中文章节/);
  assert.match(en.panel,/Confirm and continue/);
  assert.match(en.panel,/Pacing and chapter planning/);
  assert.match(en.panel,/Pacing and chapter plan ready for writing/);
  assert.match(en.panel,/用户中文书名/);
  assert.ok(en.unchanged);
  const zh=await render('zh-CN',snapshot);
  assert.match(zh.summary,/节奏 \/ 拆章/);
  assert.match(zh.panel,/确认并继续/);
  assert.equal(snapshot.dashboardView.primaryAction.type,'confirm_and_continue');
  assert.equal(snapshot.dashboardView.progressPercent,50);
  assert.equal(snapshot.task.sourceRoute,'/lab/director/novel-stable');
  assert.ok(zh.unchanged);
 }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});

test('translated takeover actions preserve button identity, focus and callbacks',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),output=path.join(root,'tests',`.director-focus-${process.pid}.mjs`);
 const {JSDOM}=createRequire(new URL('../../site/package.json',import.meta.url))('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'}),restore=[];let handle;
 for(const [name,value]of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true})){
  const previous=Object.getOwnPropertyDescriptor(globalThis,name);restore.push(()=>previous?Object.defineProperty(globalThis,name,previous):delete globalThis[name]);Object.defineProperty(globalThis,name,{configurable:true,value});
 }
 try{
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {setLocale,useTranslation,localizeMessage} from './src/i18n';import {getDirectorUiMessage} from '@ai-novel/shared/directorUi';import Container from './src/components/workflow/AITakeoverContainer';
export async function mount(){await setLocale('zh-CN');let clicks=0;const clicked=()=>{clicks++};function Scenario(){useTranslation('directorMetadata');return <Container mode='waiting' title='用户中文书名' description='用户中文说明' actions={[{id:'confirm_and_continue',label:localizeMessage(getDirectorUiMessage('action.confirm_and_continue'),'确认并继续'),onClick:clicked},{label:localizeMessage(getDirectorUiMessage('action.open_task_center'),'查看执行详情'),onClick:clicked}]}/>};const root=createRoot(document.getElementById('root'));const flush=fn=>act(async()=>{await fn?.()});await flush(()=>root.render(<Scenario/>));return{flush,clicks:()=>clicks,locale:locale=>flush(()=>setLocale(locale)),cleanup:async()=>{await flush(()=>root.unmount());await setLocale('zh-CN')}};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
  handle=await(await import(pathToFileURL(output).href)).mount();
  const buttons=[...dom.window.document.querySelectorAll('button')];buttons[0].focus();await handle.flush(()=>buttons[0].click());
  assert.equal(handle.clicks(),1);await handle.locale('en');
  const translated=[...dom.window.document.querySelectorAll('button')];
  assert.ok(translated[0]===buttons[0],'The identified action button must retain its DOM node.');
  assert.ok(translated[1]===buttons[1],'The legacy action button must retain its DOM node.');
  assert.ok(dom.window.document.activeElement===buttons[0],'Changing the UI language must preserve button focus.');
  assert.equal(buttons[0].textContent,'Confirm and continue');
  await handle.flush(()=>buttons[0].click());assert.equal(handle.clicks(),2);
  await handle.locale('zh-CN');assert.ok(dom.window.document.querySelector('button')===buttons[0]);
 }finally{await handle?.cleanup();restore.reverse().forEach(fn=>fn());dom.window.close();if(fs.existsSync(output))fs.unlinkSync(output);}
});
