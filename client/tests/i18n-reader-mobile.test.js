import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {nodeStyles} from './support/nodeStyles.js';

test('reader and mobile workspace language changes preserve chapters, exports, navigation and save actions',async()=>{
 const clientDir=fileURLToPath(new URL('..',import.meta.url)),output=path.join(clientDir,'tests',`.reader-mobile-${process.pid}.mjs`);
 const {JSDOM}=createRequire(new URL('../../site/package.json',import.meta.url))('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'}),restore=[],blobs=[],downloads=[],copied=[];let h;
 dom.window.matchMedia=()=>({matches:true,addEventListener(){},removeEventListener(){}});
 Object.defineProperty(dom.window.navigator,'clipboard',{value:{writeText:async value=>copied.push(value)}});
 const globals={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true};
 for(const key of ['HTMLElement','HTMLInputElement','HTMLTextAreaElement','Node','Element','Event','CustomEvent','MutationObserver'])globals[key]=dom.window[key];
 for(const[key,value]of Object.entries(globals)){const previous=Object.getOwnPropertyDescriptor(globalThis,key);restore.push(()=>previous?Object.defineProperty(globalThis,key,previous):delete globalThis[key]);Object.defineProperty(globalThis,key,{configurable:true,value});}
 const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL,oldClick=dom.window.HTMLAnchorElement.prototype.click;
 URL.createObjectURL=blob=>{blobs.push(blob);return 'blob:fixture'};URL.revokeObjectURL=()=>{};dom.window.HTMLAnchorElement.prototype.click=function(){downloads.push(this.download);};
 const api=`export const calls=[];export const novel={id:'novel-stable',title:'用户中文书名',status:'draft',projectMode:'novel'};export const chapters=[{id:'chapter-2',order:1000,title:'用户中文第二章',content:'  第二章中文正文\\n保留内部换行  ',chapterStatus:'needs_repair'},{id:'chapter-1',order:1,title:'用户中文第一章',content:'第一章中文正文 co-author writes 2026!',chapterStatus:'completed'}];export async function getNovelDetail(id){calls.push(['novel',id]);return{data:novel}}export async function getNovelChapters(id){calls.push(['chapters',id]);return{data:chapters}}export async function downloadNovelExport(...args){calls.push(['export',...args]);return{blob:new Blob(['原始中文全书']),fileName:'用户中文全书.txt'}}`;
 const dialog=`import React,{createContext,useContext}from'react';const C=createContext(null);export const Dialog=p=><C.Provider value={p}>{p.children}</C.Provider>;export const DialogTrigger=({children})=>{const p=useContext(C);return React.cloneElement(children,{onClick:()=>p.onOpenChange(!p.open)})};export const DialogContent=({children})=>useContext(C).open?<section data-tools-dialog>{children}</section>:null;export const DialogHeader=({children})=><header>{children}</header>;export const DialogTitle=({children})=><h2>{children}</h2>;export const DialogDescription=({children})=><p>{children}</p>;`;
 try{
  const{build}=createRequire(import.meta.resolve('vite'))('esbuild');
  await build({stdin:{resolveDir:clientDir,loader:'tsx',contents:`
import React,{act,useState}from'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useLocation}from'react-router-dom';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';import{setLocale,useTranslation,i18n}from'./src/i18n';import Reader from'./src/pages/novels/NovelPreview';import Mobile from'./src/pages/novels/mobile/MobileNovelEditView';import{getMobileNovelSaveState}from'./src/pages/novels/mobile/mobileNovelWorkspaceUtils';import{calls,novel,chapters}from'@/api/novel';
const commands=[],save=()=>commands.push(['save-basic']),props={id:'novel-stable',basicTab:{basicForm:{title:'用户中文书名'},isSaving:false,onSave:save},chapterTab:{chapters},pipelineTab:{pipelineForm:{qualityThreshold:60},chapterReports:[{overall:50}]},worldTab:{},characterTab:{},outlineTab:{},structuredTab:{},storyMacroTab:{},exportControls:{canExportCurrentStep:true,onExportCurrent:format=>commands.push(['current',format]),onExportFull:format=>commands.push(['full',format])}};
export async function mount(kind){await setLocale('zh-CN');calls.length=0;commands.length=0;const before=JSON.stringify({novel,chapters}),q=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity,gcTime:Infinity},mutations:{retry:false,gcTime:0}}}),root=createRoot(document.getElementById('root'));function Scenario(){useTranslation('mobile');const[tab,setTab]=useState('basic'),location=useLocation();return<>{kind==='reader'?<Routes><Route path='/novels/:id/preview' element={<Reader/>}/></Routes>:<Mobile {...props} activeTab={tab} workflowCurrentTab='chapter' onActiveTabChange={value=>{commands.push(['tab',value]);setTab(value)}} takeover={{mode:'waiting',title:'用户中文运行标题',description:'模型中文恢复建议',checkpointLabel:'原始中文检查点',progress:50,actions:[{label:i18n.t('viewTaskProgress',{ns:'mobile'}),onClick:()=>commands.push(['takeover'])}]}}/>}<output data-location>{location.pathname+location.search}</output></>};const flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,15))});await flush(()=>root.render(<QueryClientProvider client={q}><MemoryRouter initialEntries={['/novels/novel-stable/preview?chapterId=chapter-1']}><Scenario/></MemoryRouter></QueryClientProvider>));await flush();return{calls,commands,chapters,flush,locale:locale=>flush(()=>setLocale(locale)),unchanged:()=>before===JSON.stringify({novel,chapters}),sameSave:()=>getMobileNovelSaveState('basic',props).onSave===save,cleanup:async()=>{await flush(()=>root.unmount());q.clear();await setLocale('zh-CN')}};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(clientDir,'src')},define:{'import.meta.env':'{}'},plugins:[nodeStyles,{name:'isolated-reader-mobile',setup(builder){
   builder.onResolve({filter:/^@\/api\/novel$/},()=>({path:'api',namespace:'fixture'}));
   builder.onResolve({filter:/^sonner$/},()=>({path:'toast',namespace:'fixture'}));
   builder.onResolve({filter:/^@\/components\/ui\/dialog$/},()=>({path:'dialog',namespace:'fixture'}));
   builder.onResolve({filter:/^(?:\.\.\/components\/|@\/components\/directorVersion\/)/},args=>args.importer.endsWith('MobileNovelEditView.tsx')?{path:'panel',namespace:'fixture'}:undefined);
   builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'tsx',resolveDir:clientDir,contents:args.path==='api'?api:args.path==='dialog'?dialog:args.path==='toast'?'export const toast={success(){},error(){}};':'import React from "react";export default function IsolatedPanel(){return <div data-isolated-panel/>;}'}));
  }}],outfile:output,logLevel:'silent'});
  const{mount}=await import(pathToFileURL(output).href),doc=dom.window.document;
  const button=text=>{const found=[...doc.querySelectorAll('button')].find(node=>node.textContent.trim()===text);assert.ok(found,text);return found;};
  h=await mount('reader');assert.equal(h.calls.length,2);await h.flush(()=>[...doc.querySelectorAll('nav button')].find(b=>b.textContent.includes('用户中文第二章')).click());
  const selected=doc.querySelector('[data-location]').textContent;assert.ok(selected.endsWith('chapterId=chapter-2'));
  const chapterLengths=()=>[...doc.querySelectorAll('aside nav button')].map(row=>row.querySelector('span:nth-child(2)').textContent);
  assert.deepEqual(chapterLengths(),['10 字','13 字']);
  await h.locale('en');assert.equal(h.calls.length,2);assert.equal(doc.querySelector('[data-location]').textContent,selected);for(const text of ['Chapter 1,000','Needs revision','Table of contents','用户中文书名','第二章中文正文'])assert.ok(doc.body.textContent.includes(text),text);
  assert.deepEqual(chapterLengths(),['Length: 10','Length: 13']);
  assert.ok(doc.querySelector('main').textContent.includes('Length: 23 (Chinese characters, English words and numbers) · Chapters written: 2/2'));
  assert.ok(doc.querySelector('aside').textContent.includes('Chapters: 2/2 · Length: 23'));
  await h.flush(()=>button('Copy this chapter').click());assert.equal(copied.at(-1),h.chapters[0].content.trim());
  await h.flush(()=>doc.querySelector('button[aria-label="Download this chapter"]').click());assert.equal(downloads.at(-1),'用户中文书名-第1000章-用户中文第二章.txt');assert.equal(await blobs.at(-1).text(),'第 1000 章 用户中文第二章\n\n'+h.chapters[0].content.trim());
  await h.flush(()=>doc.querySelector('button[aria-label="Download the full book"]').click());assert.deepEqual(h.calls.at(-1),['export','novel-stable','txt','full','用户中文书名']);assert.equal(downloads.at(-1),'用户中文全书.txt');
  await h.flush(()=>doc.querySelector('button[title="Close table of contents"]').click());assert.equal(doc.querySelector('aside'),null);await h.locale('zh-CN');assert.equal(doc.querySelector('aside'),null);assert.equal(doc.querySelector('[data-location]').textContent,selected);assert.ok(h.unchanged());await h.cleanup();h=null;
  h=await mount('mobile');const action=button('查看任务进度');await h.flush(()=>doc.querySelector('button[aria-label="打开创作工具"]').click());const tools=doc.querySelector('[data-tools-dialog]');assert.ok(tools);await h.locale('en');assert.equal(doc.querySelector('[data-tools-dialog]'),tools);assert.equal(button('View task progress'),action);assert.ok(doc.body.textContent.includes('Writing tools'));assert.ok(doc.body.textContent.includes('Save basic information'));assert.ok(doc.body.textContent.includes('Current step:'));assert.ok(doc.body.textContent.includes('模型中文恢复建议'));assert.ok(h.sameSave());
  await h.flush(()=>{button('Save basic information').click();action.click();button('TXT manuscript').click();const markdown=[...tools.querySelectorAll('button')].filter(b=>b.textContent==='Markdown');markdown[0].click();markdown[1].click();const json=[...tools.querySelectorAll('button')].filter(b=>b.textContent==='JSON');json[0].click();json[1].click();});
  assert.deepEqual(h.commands,[['save-basic'],['takeover'],['full','txt'],['current','markdown'],['full','markdown'],['current','json'],['full','json']]);
  const chapterStep=[...doc.querySelectorAll('.mobile-novel-step-nav button')].find(b=>b.textContent.includes('Chapter execution'));assert.ok(chapterStep);await h.flush(()=>chapterStep.click());assert.deepEqual(h.commands.at(-1),['tab','chapter']);await h.locale('zh-CN');assert.ok(doc.querySelector('[data-tools-dialog]')===tools);assert.ok(h.unchanged());assert.equal(h.calls.length,0);
 }finally{
  if(h)await h.cleanup();URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;dom.window.HTMLAnchorElement.prototype.click=oldClick;restore.reverse().forEach(reset=>reset());dom.window.close();if(fs.existsSync(output))fs.unlinkSync(output);
 }
});
