import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {nodeStyles} from './support/nodeStyles.js';

const clientDir=fileURLToPath(new URL('../',import.meta.url));
const output=path.join(clientDir,'tests',`.director-chapter-editing-${process.pid}.mjs`);
let run,dom,restore=[];

before(async()=>{
  // Reuse the repository's existing DOM dependency; no real server, browser or AI call.
  const {JSDOM}=createRequire(new URL('../../site/package.json',import.meta.url))('jsdom');
  dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'});
  Object.defineProperty(dom.window.navigator,'language',{configurable:true,value:'zh-CN'});
  Object.defineProperty(dom.window.navigator,'languages',{configurable:true,value:['zh-CN']});
  for(const name of ['window','document','navigator','HTMLElement','HTMLInputElement','Element','Node','NodeFilter','Event','CustomEvent','MutationObserver','getComputedStyle','sessionStorage','localStorage']) {
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,name);
    restore.push(()=>descriptor ? Object.defineProperty(globalThis,name,descriptor) : delete globalThis[name]);
    Object.defineProperty(globalThis,name,{configurable:true,value:dom.window[name]});
  }
  for(const [name,value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT:true,
    ResizeObserver:class {observe(){} unobserve(){} disconnect(){}},
    EventSource:class {constructor(){this.onmessage=null;} close(){}},
    requestAnimationFrame:fn=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,
    fetch:(_url,{signal}={})=>new Promise((_resolve,reject)=>signal?.addEventListener('abort',()=>reject(new Error('aborted')))),
  })) {
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,name);
    restore.push(()=>descriptor ? Object.defineProperty(globalThis,name,descriptor) : delete globalThis[name]);
    Object.defineProperty(globalThis,name,{configurable:true,value});
  }
  dom.window.HTMLElement.prototype.scrollIntoView=()=>{};
  dom.window.confirm=()=>true;
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  await build({stdin:{resolveDir:clientDir,loader:'tsx',contents:`
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Routes,Route} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import DirectorNovelPage from './src/pages/directorNext/DirectorNovelPage';
import {DirectorChapterEditor} from './src/pages/directorNext/workspace/editing/DirectorChapterEditor';
import {previewBook} from './src/pages/directorNext/workspace/previewBook';
import {queryKeys} from './src/api/queryKeys';
import {apiClient} from './src/api/client';
import {useLLMStore} from './src/store/llmStore';
import {characterProfileFields} from '@ai-novel/shared/types/director/characterProfile';
export async function run(scenario) {
  const requests=[];
  let finishPendingSave;
  const diagnostic=scenario.startsWith('diagnostic');
  const rewrite=scenario.startsWith('rewrite');
  const characterNavigation=scenario==='character-navigation';
  globalThis.__chapterFocusRanges=[];
  let chapter={...previewBook.chapters[0],content:'alpha\\n\\nbeta',wordCount:9,updatedAt:'2026-10-11T00:00:00.000Z'};
  const book={...previewBook,novel:{...previewBook.novel,id:'book'},chapters:[chapter],
    reviewContexts:[{type:'chapter_batch_closed',novelId:'book',runId:'run',controlVersion:1,from:1,to:1,chapterId:'c1'}]};
  const metadata={id:'book',directorVersion:'v2',description:'故事方向',chapters:[chapter]};
  const view={runId:'run',novelId:'book',driver:'assisted',mode:'completed',headline:'完成',detail:null,
    chapterProgress:null,nextLaunchRange:null,progress:{done:1,total:1,source:'artifact_ledger'},
    debts:{count:0,chapterOrders:[]},availableActions:[],sourceRoute:'/lab/director/book',
    sourceTrace:{controlStatus:'completed',controlVersion:1,pauseKind:null,planVersion:'v1'}};
  const followActivity=(version, artifactType) => ({novelId:'book',runId:'run',revision:'run:'+version,
    focus:{key:'run:'+version+':'+artifactType,artifactType,label:'准备本书资料'}});
  if(characterNavigation) {
    view.mode='waiting_gate';
    view.workspaceActivity=followActivity(1,'character_cast');
  }
  if(scenario==='review-prose') {
    book.chapters.push({...chapter,id:'c2',order:2,title:'第二章',content:'最近保存的正文'}, {...chapter,id:'c3',order:3,content:null});
    book.planning={volumes:[{id:'v1',sortOrder:1,title:'第一卷',chapters:[{id:'p3',volumeId:'v1',chapterOrder:3,title:'第三章',taskSheet:'本章任务',sceneCards:'本章场景'}]}],beatSheets:[]};
    book.reviewContexts=[{type:'chapter_task_sheet',novelId:'book',runId:'run',controlVersion:1,from:3,to:3,chapterId:'p3',volumeId:'v1'}];
    view.mode='waiting_gate';
    view.availableActions=[{id:'review:chapter_task_sheet',label:'去确认章节任务',kind:'navigate',target:'/lab/director/book?review=chapter_task_sheet'}];
  }
  const workspace={chapterMeta:{chapterId:'c1',order:1,title:chapter.title,wordCount:9,openIssueCount:0,updatedAt:chapter.updatedAt},
    macroContext:null,diagnosticCards:[],recommendedTask:null};
  if(diagnostic) {
    workspace.diagnosticCards=[
      {id:'problem-1',sourceIssueId:scenario.includes('issue') ? 'audit-1' : null,title:'开场重复',problemSummary:'开场信息重复',whyItMatters:'压紧开场',
        repairGoal:'压缩重复感受并保留关键线索',repairApproach:'合并没有新增信息的身体感受',mustPreserve:['保留黑石裂纹线索'],
        recommendedAction:'polish',recommendedScope:'selection',anchorRange:{from:0,to:5},paragraphLabel:'P1',severity:'medium',sourceTags:[]},
      {id:'problem-2',title:'后段情绪不足',problemSummary:'后段情绪不足',whyItMatters:'保留情绪变化',
        recommendedAction:'emotion',recommendedScope:'selection',anchorRange:{from:7,to:11},paragraphLabel:'P2',severity:'low',sourceTags:[]},
    ];
    workspace.recommendedTask={...workspace.diagnosticCards[0],summary:'压紧开场'};
    workspace.chapterMeta.openIssueCount=scenario.includes('issue') ? 1 : 0;
    if(scenario==='diagnostic-unknown') workspace.diagnosticCards[0].anchorRange={from:90,to:99};
    if(scenario==='diagnostic-stale') workspace.chapterMeta.updatedAt='2026-10-10T00:00:00.000Z';
    if(scenario==='diagnostic-layout') workspace.recommendedTask={...workspace.diagnosticCards[1],summary:'先让后段情绪变化成立'};
  }
  const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity,gcTime:0},mutations:{gcTime:0}}});
  client.setQueryData(queryKeys.directorNext.summary('book'),{success:true,data:view});
  client.setQueryData(queryKeys.directorNext.detail('book'),{success:true,data:{view,timeline:[]}});
  if(scenario==='review-prose' || characterNavigation) client.setQueryData([...queryKeys.directorNext.detail('book'),'run'],{success:true,data:{view,timeline:[]}});
  client.setQueryData(['directorBookWorkspace','book'],{success:true,data:book});
  client.setQueryData(['directorNovelMetadata','book'],{success:true,data:metadata});
  client.setQueryData(queryKeys.novels.detail('book'),{success:true,data:metadata});
  client.setQueryData(queryKeys.novels.chapterEditorWorkspace('book','c1'),{success:true,data:workspace});
  useLLMStore.getState().setSelection({provider:'deepseek',model:'deepseek-flash',temperature:0.7});
  apiClient.defaults.adapter=async config=>{
    const body=config.data ? JSON.parse(config.data) : null;
    requests.push({method:config.method,url:config.url,body,focusedRanges:[...globalThis.__chapterFocusRanges]});
    let data;
    if(config.url==='/novels/book/chapters/c1/editor/continue-preview') data={sessionId:'s1',scope:'selection',operation:body.operation,
      targetRange:{from:body.cursorOffset,to:body.cursorOffset,text:''},activeCandidateId:'candidate-1',candidates:[
        {id:'candidate-1',label:'候选一',content:'门外响起敲门声。',summary:'承接冲突',rationale:'承接冲突',diffChunks:[{id:'i1',type:'insert',text:'门外响起敲门声。'}]},
        {id:'candidate-2',label:'候选二',content:'他抬起了头。',summary:'保留停顿',rationale:'保留停顿',diffChunks:[{id:'i2',type:'insert',text:'他抬起了头。'}]}]};
    else if(config.url==='/novels/book/chapters/c1/editor/ai-revision-preview') data={sessionId:'s2',scope:'selection',mode:'revision',
      targetRange:body.selection,activeCandidateId:'candidate-3',candidates:[{id:'candidate-3',label:'改写一',content:'新的开场',summary:'压紧表达',rationale:'保持事实',
        diffChunks:[{id:'d1',type:'delete',text:body.selection.text},{id:'i3',type:'insert',text:'新的开场'}]}]};
    else if(config.url==='/novels/book/audit-issues/audit-1/resolve') {
      if(scenario==='diagnostic-issue-failure') throw new Error('问题状态更新失败');
      data={id:'audit-1',status:'resolved'};
    }
    else if(config.method==='post' && config.url==='/novels/book/snapshots') data={id:'snapshot'};
    else if(config.method==='patch' && config.url==='/novels/book/chapters/c1/provenance') {
      chapter={...chapter,authorProvenance:body.locked?'human_locked':'human_edited',updatedAt:body.locked?'2026-10-11T00:01:00.000Z':'2026-10-11T00:02:00.000Z'};
      data=chapter;
    }
    else if(config.method==='put' && config.url==='/novels/book/chapters/c1') {
      if(scenario==='save-conflict' || scenario==='reader-conflict') {
        chapter={...chapter,content:'另一窗口保存的正文',updatedAt:'2026-10-11T00:01:00.000Z'};
        throw Object.assign(new Error('保存冲突'),{config,response:{status:409,data:{success:false,error:'保存冲突'}}});
      }
      if(scenario==='cursor-save-pending') await new Promise(resolve=>{finishPendingSave=resolve;});
      if(scenario==='conflict' || scenario==='diagnostic-conflict') throw new Error('正文已被其他操作更新，请加载新保存版本。');
      chapter={...chapter,content:body.content,updatedAt:'2026-10-11T00:01:00.000Z'};data=chapter;
    } else if(config.url==='/novels/book') data={...metadata,chapters:[chapter]};
    else if(config.url==='/director-next/novels/book/workspace/chapters/c1') data={...chapter,contentVersion:1,syncStatus:'synced',provenance:chapter.provenance ?? 'ai_generated'};
    else if(config.url==='/director-next/novels/book/workspace') data={...book,chapters:[chapter]};
    else if(characterNavigation && config.url==='/director-next/novels/book/characters/lin/profile') {
      data={fields:{...Object.fromEntries(characterProfileFields.map(field=>[field,''])),name:'林渡',role:'主角'},
        editBlockedReason:null,renameBlockedReason:null};
    }
    else if(characterNavigation && config.url.endsWith('/appearances')) data={chapters:[]};
    else if(characterNavigation && (config.url.endsWith('/timeline') || config.url.endsWith('/profile/conversation'))) data=[];
    else if(config.url==='/novels/book/chapters/c1/editor/workspace') {
      if(scenario==='analysis-typing') return new Promise(()=>{});
      data=workspace;
    }
    else throw new Error('Unexpected request '+config.method+' '+config.url);
    if(scenario==='diagnostic-partial' && config.url.endsWith('/ai-revision-preview')) {
      data.candidates[0].content='AlphB';
      data.candidates[0].diffChunks=[{id:'d0',type:'delete',text:'a'},{id:'i0',type:'insert',text:'A'},
        {id:'equal',type:'equal',text:'lph'},{id:'d1',type:'delete',text:'a'},{id:'i1',type:'insert',text:'B'}];
    }
    return {status:200,statusText:'OK',headers:{},config,data:{success:true,data}};
  };
  localStorage.clear();sessionStorage.clear();
  localStorage.setItem('director-follow:book','true');
  const root=createRoot(document.getElementById('root'));
  const flush=async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,30));});};
  const click=async label=>{
    const button=[...document.querySelectorAll('button')].find(row=>row.textContent.trim()===label);
    if(!button) throw new Error('Button not found: '+label+'; '+document.body.textContent);
    await act(async()=>button.click());await flush();
  };
  try {
    if(scenario.startsWith('queue-')) {
      const queue=['问题甲','问题乙'].map((title,index)=>({chapterId:'c1',chapterOrder:1,focus:{key:'q'+index,proposalId:'p'+index,title,instruction:''}}));
      function Host() {
        const [index,setIndex]=React.useState(0);
        return <DirectorChapterEditor novelId='book' chapterId='c1' onClose={()=>{}} onSaved={async()=>{}}
          initialRevisionFocus={queue[index].focus} revisionQueue={queue} revisionQueueIndex={index} onSelectRevisionQueueIndex={setIndex}/>;
      }
      await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter><Host/></MemoryRouter></QueryClientProvider>));
      await flush();
      const prose=()=>document.querySelector('[data-testid=editor-prose]').textContent;
      const hasCandidate=()=>[...document.querySelectorAll('button')].some(row=>row.textContent.trim()==='插入正文');
      if(scenario==='queue-candidate') {await click('测试放置光标');await click('增加对话');}
      else await click('测试输入正文');
      const dirty={prose:prose(),candidate:hasCandidate()};
      await click('下一条');
      const banner=document.querySelector('[role=alert]')?.textContent ?? '';
      await click('继续编辑');
      const kept={prose:prose(),candidate:hasCandidate(),stillFirst:document.body.textContent.includes('问题 1 / 2')};
      await click('下一条');
      await click('放弃修改并切换');
      await act(async()=>{await new Promise(resolve=>setTimeout(resolve,500));});
      return {dirty,banner,kept,after:{prose:prose(),candidate:hasCandidate(),onSecond:document.body.textContent.includes('问题 2 / 2')},
        stored:sessionStorage.getItem('ai-novel:chapter-draft:v1:book:c1')};
    }
    const route='/lab/director/'+(scenario==='preview' ? 'preview' : 'book')+(scenario==='review' ? '?review=chapter_batch_closed' : scenario==='review-prose' ? '?review=chapter_task_sheet' : '');
    await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[route]}><Routes><Route path='/lab/director/:novelId' element={<DirectorNovelPage/>}/></Routes></MemoryRouter></QueryClientProvider>));
    await flush();
    if(scenario==='preview') return {hasEdit:document.body.textContent.includes('精修编辑') || document.body.textContent.includes('深入精修') || document.body.textContent.includes('直接编辑'),requests};
    if(scenario==='review-prose') {
      const before=document.body.textContent;
      await click('查看最新正文（第 2 章）');
      return {before,after:document.body.textContent,requests};
    }
    if(characterNavigation) {
      const heading=()=>document.querySelector('[data-chapter-scroll-viewport] h2')?.textContent;
      const dialogTitle=()=>document.querySelector('[role=dialog] h2')?.textContent;
      const publishFocus=async (version, artifactType)=>{
        await act(async()=>client.setQueryData([...queryKeys.directorNext.detail('book'),'run'],{success:true,data:{
          view:{...view,workspaceActivity:followActivity(version,artifactType)},timeline:[],
        }}));
        await flush();
      };
      const entry=document.querySelector('button[aria-label^="林渡，"]');
      await act(async()=>entry.click());await flush();
      const buttons=[...document.querySelectorAll('[data-chapter-scroll-viewport] button')];
      const adjust=buttons.find(button=>button.textContent.trim()==='查看与调整角色');
      const ai=buttons.find(button=>button.textContent.trim()==='与 AI 编辑角色资料');
      const peerActions=Boolean(adjust && ai && adjust.parentElement===ai.parentElement);
      await click('查看与调整角色');
      await publishFocus(2,'character_cast');
      const drawerWhileFollowing=dialogTitle();
      await click('关闭');
      const afterClosingDetails=heading();
      await click('与 AI 编辑角色资料');
      const directEditor=dialogTitle();
      const dialogCount=document.querySelectorAll('[role=dialog]').length;
      await publishFocus(3,'character_cast');
      await click('关闭');
      const afterClosingEditor=heading();
      await publishFocus(4,'world_skeleton');
      return {peerActions,drawerWhileFollowing,afterClosingDetails,directEditor,dialogCount,afterClosingEditor,afterNextFocus:heading()};
    }
    if(scenario==='reader-conflict') {
      await click('直接编辑');
      const input=[...document.querySelectorAll('textarea')].find(field=>field.value===chapter.content);
      if(!input) throw Error('Missing inline editor: '+document.body.textContent);
      const setter=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set;
      await act(async()=>{setter.call(input,'尚未保存的草稿');input.dispatchEvent(new Event('input',{bubbles:true}));});
      await click('保存修改');await flush();
      return {requests,retained:input.value,changed:document.body.textContent.includes('后台保存了新版本')};
    }
    const before=document.querySelector('article').textContent;
    await click(scenario==='review' ? '编辑正文' : '精修编辑');
    const follow=[...document.querySelectorAll('input[type=checkbox]')].find(input=>input.parentElement.textContent.includes('跟随生成'));
    const pausedFollow=follow.disabled && follow.checked;
    const dialog=document.querySelector('[data-unified-chapter-editor], [role=dialog]');
    if(!dialog) throw new Error('V2 editor did not open');
    if(scenario==='save-conflict') {
      await click('测试输入正文');await click('保存 · Ctrl/Cmd+S');await flush();
      const retained=dialog.querySelector('[data-testid=editor-prose]').textContent;
      const reload=[...dialog.querySelectorAll('button')].find(item=>item.textContent.trim()==='加载新保存版本');
      if(reload){await act(async()=>reload.click());await flush();}
      return {requests,retained,reloaded:dialog.querySelector('[data-testid=editor-prose]').textContent,canReload:!!reload};
    }
    if(scenario==='large-draft') {
      await click('测试输入正文');await click('测试粘贴超长正文');
      const key=Object.keys(sessionStorage).find(name=>name.includes('chapter-draft:'));
      const backup=key?JSON.parse(sessionStorage.getItem(key)):null;
      return {backup:backup?.content,length:dialog.querySelector('[data-testid=editor-prose]').textContent.length};
    }
    if(scenario==='lock-baseline') {
      for(const label of ['锁定定稿','解除锁定']) {
        const button=[...dialog.querySelectorAll('button')].find(item=>item.textContent.trim()===label);
        if(!button) throw Error('Missing lock control: '+label);
        await act(async()=>button.click());await flush();
      }
      return {requests};
    }
    const visibleTextareas=()=>[...dialog.querySelectorAll('textarea')].filter((field)=>!field.closest('[hidden]'));
    const enterInstruction=async()=>{
      const input=visibleTextareas()[0];
      const setter=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set;
      await act(async()=>{setter.call(input,'保留人物克制的语气');input.dispatchEvent(new Event('input',{bubbles:true}));});
      await flush();
    };
    if(scenario==='analysis-typing') {
      await enterInstruction();return {inputCount:visibleTextareas().length,instruction:visibleTextareas()[0].value};
    }
    if(scenario==='cursor-instruction') {
      await enterInstruction();await click('测试放置光标');
      const inputCount=visibleTextareas().length;
      await click('增加对话');return {inputCount,requests};
    }
    if(scenario==='chapter-to-selection') {
      await click('修改整章');await enterInstruction();await click('测试选择片段');
      await click('按要求修改');return {requests};
    }
    if(scenario==='cursor-save-pending') {
      await click('测试放置光标');await click('测试输入正文');await click('保存 · Ctrl/Cmd+S');
      const button=[...dialog.querySelectorAll('button')].find(row=>row.textContent.trim()==='增加对话');
      const disabled=button.disabled;await click('增加对话');return {disabled,requests};
    }
    if(diagnostic) {
      if(scenario==='diagnostic-layout') {
        const primary=dialog.querySelector('[aria-label="首要问题"]');
        const other=[...dialog.querySelectorAll('details')].find(item=>item.querySelector('summary')?.textContent.includes('其余问题'));
        const background=[...dialog.querySelectorAll('details')].find(item=>item.querySelector('summary')?.textContent.includes('章节背景'));
        return {primaryText:primary?.textContent??'',otherCollapsed:Boolean(other&&!other.open),backgroundCollapsed:Boolean(background&&!background.open),inputCount:visibleTextareas().length};
      }
      if(scenario==='diagnostic-supplement') await enterInstruction();
      if(scenario==='diagnostic-unknown') await click('测试选择片段');
      await click(scenario==='diagnostic-recommended' ? '生成修文方案' : '直接用 AI 处理');
      const previewHasCard=dialog.textContent.includes('开场重复');
      if(scenario==='diagnostic-unknown' || scenario==='diagnostic-stale') return {requests};
      if(scenario==='diagnostic-reject') await click('拒绝全部');
      else {
        if(scenario==='diagnostic-partial') {
          const toggle=[...dialog.querySelectorAll('input[type=checkbox]')].find(input=>input.parentElement.textContent.includes('改动 2'));
          await act(async()=>toggle.click());await flush();
        }
        await click(scenario==='diagnostic-partial' ? '接受已选' : '接受全部');
      }
      return {previewHasCard,content:chapter.content,editorText:dialog.querySelector('[data-testid="editor-prose"]').textContent,workspace:client.getQueryData(queryKeys.novels.chapterEditorWorkspace('book','c1')).data,
        candidateRetained:[...dialog.querySelectorAll('button')].some(button=>button.textContent.trim()==='接受全部' && !button.disabled),requests};
    }
    await click(rewrite ? '测试选择片段' : '测试放置光标');
    await click(rewrite ? 'AI 优化这段' : '增加对话');
    const previewText=dialog.textContent;
    const savedBeforeAccept=chapter.content;
    if(scenario==='dirty-close') {
      await click('阅读');
      const protectedCandidate=Boolean(document.querySelector('[data-unified-chapter-editor], [role=dialog]'));
      const hasConfirmBar=document.body.textContent.includes('离开编辑');
      await click('继续编辑');
      const stayedAfterCancel=Boolean(document.querySelector('[data-unified-chapter-editor], [role=dialog]')) && !document.body.textContent.includes('确认离开吗');
      await click('阅读');
      await click('离开编辑');
      const closedAfterConfirm=!document.querySelector('[data-unified-chapter-editor], [role=dialog]');
      return {protectedCandidate,hasConfirmBar,stayedAfterCancel,closedAfterConfirm,requests};
    }
    await click(rewrite ? '接受全部' : '插入正文');
    if(scenario==='conflict') return {content:chapter.content,candidateRetained:dialog.textContent.includes('插入正文'),requests};
    const editorText=dialog.querySelector('[data-testid="editor-prose"]').textContent;
    const saveButton=[...dialog.querySelectorAll('button')].find(row=>row.textContent.trim()==='保存 · Ctrl/Cmd+S');
    const saveDisabled=!saveButton || saveButton.disabled;
    const storedDraft=sessionStorage.getItem('ai-novel:chapter-draft:v1:book:c1');
    await act(async()=>window.dispatchEvent(new window.KeyboardEvent('keydown',{key:'s',ctrlKey:true,cancelable:true})));
    await flush();
    const writesAfterShortcut=requests.filter(row=>row.method==='put').length;
    if(scenario==='rewrite-then-edit') {await click('测试输入正文');await click('保存 · Ctrl/Cmd+S');}
    await click('阅读');
    return {before,pausedFollow,previewText,savedBeforeAccept,editorText,saveDisabled,storedDraft,writesAfterShortcut,content:chapter.content,reader:document.querySelector('article').textContent,
      dialogClosed:!document.querySelector('[data-unified-chapter-editor], [role=dialog]'),followRestored:!follow.disabled && follow.checked,
      routePreserved:document.body.textContent.includes(scenario==='review' ? '查看本阶段结果' : '大纲与正文'),requests};
  } finally {
    if(finishPendingSave) {await act(async()=>finishPendingSave());await flush();}
    await act(async()=>root.unmount());
    // Radix restores focus in a queued timer; drain it before restoring the DOM globals.
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});
    client.clear();
    delete globalThis.__chapterFocusRanges;
  }
}
`},bundle:true,platform:'node',format:'esm',packages:'external',alias:{'@':path.join(clientDir,'src')},
    define:{'import.meta.env':'{}'},outfile:output,plugins:[nodeStyles,{name:'editor-input-seam',setup(build){
      // Exercise the real V2 page, shell, toolbars, candidate acceptance and API adapter.
      // Shared document tests cover Slate's prose offsets independently of these actions.
      build.onLoad({filter:/ChapterTextEditor\.tsx$/},()=>({loader:'tsx',contents:`
import React,{useLayoutEffect} from 'react';
export default function Editor(props) {
  useLayoutEffect(()=>{if(props.focusRange) globalThis.__chapterFocusRanges.push({...props.focusRange});},[props.focusRange,props.focusRequestKey]);
  return <div><p data-testid="editor-prose">{props.value}</p>
  <button onClick={()=>props.onCursorChange(5)}>测试放置光标</button>
  <button onClick={()=>props.onSelectionChange({from:0,to:5,text:'alpha'})}>测试选择片段</button>
  <button onClick={()=>props.onChange(props.value+'末')}>测试输入正文</button>
  <button onClick={()=>props.onChange(props.value+'长'.repeat(500001))}>测试粘贴超长正文</button>
</div>;}` }));
    }}]});
  ({run}=await import(pathToFileURL(output).href));
});

after(()=>{if(fs.existsSync(output)) fs.unlinkSync(output);dom?.window.close();restore.reverse().forEach(fn=>fn());});

test('V2 reader opens editor, previews dialogue, inserts only on acceptance and reloads saved prose',async()=>{
  const result=await run('continue');
  assert.equal(result.pausedFollow,true);assert.equal(result.followRestored,true,JSON.stringify(result));
  assert.equal(result.savedBeforeAccept,'alpha\n\nbeta');
  assert.match(result.previewText,/候选一/);assert.match(result.previewText,/候选二/);
  assert.equal(result.content,'alpha门外响起敲门声。\n\nbeta');
  assert.equal(result.editorText,result.content);assert.equal(result.saveDisabled,true);assert.equal(result.storedDraft,null);
  assert.equal(result.writesAfterShortcut,1);
  assert.match(result.reader,/门外响起敲门声/);assert.equal(result.dialogClosed,true);
  const writes=result.requests.filter(row=>row.method!=='get');
  assert.deepEqual(writes.map(row=>row.url),['/novels/book/chapters/c1/editor/continue-preview','/novels/book/snapshots','/novels/book/chapters/c1']);
  assert.equal(writes[0].body.operation,'dialogue');assert.equal(writes[0].body.cursorOffset,5);
  assert.equal(writes[2].body.expectedUpdatedAt,'2026-10-11T00:00:00.000Z');
  assert.equal(writes[2].body.expectedContent,'alpha\n\nbeta');
  assert.ok(result.requests.some(row=>row.url==='/director-next/novels/book/workspace'));
});

test('V2 editor selection rewrite preserves unselected prose and uses the same protected save',async()=>{
  const result=await run('rewrite');
  assert.equal(result.content,'新的开场\n\nbeta');
  assert.equal(result.editorText,result.content);assert.equal(result.saveDisabled,true);assert.equal(result.storedDraft,null);
  assert.equal(result.writesAfterShortcut,1);
  assert.equal(result.requests.filter(row=>row.method!=='get').length,3);
  assert.ok(result.requests.every(row=>!row.url.includes('director/commands')));
});

test('manual editing and saving after accepting a rewrite retains the accepted prose',async()=>{
  const result=await run('rewrite-then-edit');
  assert.equal(result.editorText,'新的开场\n\nbeta');assert.equal(result.writesAfterShortcut,1);
  assert.equal(result.content,'新的开场\n\nbeta末');
  const saves=result.requests.filter(row=>row.method==='put');
  assert.equal(saves.length,2);assert.equal(saves[1].body.content,result.content);
  assert.equal(saves[1].body.expectedContent,'新的开场\n\nbeta');
});

test('V2 chapter review opens editing and returns to the same review context',async()=>{
  const result=await run('review');
  assert.match(result.before,/查看本阶段结果/);assert.match(result.reader,/查看本阶段结果/);
  assert.match(result.reader,/门外响起敲门声/);
});

test('chapter-plan review opens the latest saved prose without changing the waiting gate',async()=>{
  const result=await run('review-prose');
  assert.match(result.before,/确认结果并继续/);
  assert.match(result.after,/最近保存的正文/);
  assert.match(result.after,/去确认章节任务/);
  assert.doesNotMatch(result.after,/确认结果并继续/);
  assert.equal(result.requests.some(({method})=>method!=='get'),false);
});

test('failed save keeps the original chapter and the unaccepted continuation candidate',async()=>{
  const result=await run('conflict');
  assert.equal(result.content,'alpha\n\nbeta');assert.equal(result.candidateRetained,true);
});

test('closing the editor requires confirmation before discarding a ready AI candidate',async()=>{
  let confirmCalls=0;
  dom.window.confirm=()=>{confirmCalls+=1;return true;};
  const result=await run('dirty-close');
  assert.equal(confirmCalls,0);
  assert.equal(result.protectedCandidate,true);
  assert.equal(result.hasConfirmBar,true);
  assert.equal(result.stayedAfterCancel,true);
  assert.equal(result.closedAfterConfirm,true);
});

test('same-chapter queue switch warns about discarding and clears draft and candidate only after confirmation',async()=>{
  const draft=await run('queue-draft');
  assert.equal(draft.dirty.prose,'alpha\n\nbeta末');
  assert.match(draft.banner,/放弃的内容无法恢复/);
  assert.doesNotMatch(draft.banner,/可从草稿恢复/);
  assert.deepEqual(draft.kept,{prose:'alpha\n\nbeta末',candidate:false,stillFirst:true});
  assert.deepEqual(draft.after,{prose:'alpha\n\nbeta',candidate:false,onSecond:true});
  assert.equal(draft.stored,null);
  const candidate=await run('queue-candidate');
  assert.equal(candidate.dirty.candidate,true);
  assert.equal(candidate.kept.candidate,true);
  assert.deepEqual(candidate.after,{prose:'alpha\n\nbeta',candidate:false,onSecond:true});
  assert.equal(candidate.stored,null);
});

test('V2 sample preview has no editor or network mutation entrypoint',async()=>{
  const result=await run('preview');assert.equal(result.hasEdit,false);assert.deepEqual(result.requests,[]);
});

test('direct diagnostic handling positions prose before requesting a candidate',async()=>{
  const result=await run('diagnostic');
  const request=result.requests.find(row=>row.url.endsWith('/ai-revision-preview'));
  assert.deepEqual(request.focusedRanges.at(-1),{from:0,to:5});
  assert.deepEqual(request.body.selection,{from:0,to:5,text:'alpha'});
});

test('accepting and saving a complete diagnostic removes only its card and reanchors later cards without another diagnosis',async()=>{
  const result=await run('diagnostic');
  assert.equal(result.previewHasCard,true);
  assert.equal(result.content,'新的开场\n\nbeta');
  assert.equal(result.editorText,result.content);
  assert.deepEqual(result.workspace.diagnosticCards.map(row=>row.id),['problem-2']);
  assert.deepEqual(result.workspace.diagnosticCards[0].anchorRange,{from:6,to:10});
  assert.equal(result.workspace.recommendedTask,null);
  const saveIndex=result.requests.findIndex(row=>row.method==='put');
  assert.equal(result.requests[saveIndex].body.expectedContent,'alpha\n\nbeta');
  assert.ok(result.requests.slice(saveIndex+1).every(row=>!row.url.endsWith('/editor/workspace')));
});

test('a rejected diagnostic candidate keeps its pending card',async()=>{
  const result=await run('diagnostic-reject');
  assert.equal(result.workspace.diagnosticCards.length,2);assert.equal(result.content,'alpha\n\nbeta');
});

test('a failed diagnostic save keeps its pending card and candidate',async()=>{
  const result=await run('diagnostic-conflict');
  assert.equal(result.workspace.diagnosticCards.length,2);assert.equal(result.content,'alpha\n\nbeta');
  assert.equal(result.candidateRetained,true);
});

test('partial diagnostic acceptance keeps the card pending',async()=>{
  const result=await run('diagnostic-partial');
  assert.equal(result.editorText,result.content);
  assert.equal(result.content,'Alpha\n\nbeta');assert.equal(result.workspace.diagnosticCards.length,2);
});

test('accepting a sourced diagnostic resolves only its real audit issue after saving prose',async()=>{
  const result=await run('diagnostic-issue');
  assert.deepEqual(result.requests.filter(row=>row.method!=='get').map(row=>row.url),[
    '/novels/book/chapters/c1/editor/ai-revision-preview','/novels/book/snapshots','/novels/book/chapters/c1','/novels/book/audit-issues/audit-1/resolve']);
  assert.equal(result.workspace.chapterMeta.openIssueCount,0);
  assert.deepEqual(result.workspace.diagnosticCards.map(row=>row.id),['problem-2']);
});

test('failure to resolve an audit issue keeps its card while retaining the successfully saved prose',async()=>{
  const result=await run('diagnostic-issue-failure');
  assert.equal(result.content,'新的开场\n\nbeta');assert.equal(result.workspace.diagnosticCards.length,2);
  assert.equal(result.workspace.chapterMeta.openIssueCount,1);assert.equal(result.candidateRetained,false);
});

test('recommended diagnostic handling also positions prose and completes the associated card',async()=>{
  const result=await run('diagnostic-recommended');
  const request=result.requests.find(row=>row.url.endsWith('/ai-revision-preview'));
  assert.deepEqual(request.focusedRanges.at(-1),{from:0,to:5});
  assert.deepEqual(result.workspace.diagnosticCards.map(row=>row.id),['problem-2']);
});

test('an invalid diagnostic anchor never falls back to an unrelated manual selection',async()=>{
  const result=await run('diagnostic-unknown');
  assert.ok(result.requests.every(row=>row.method==='get'));
});

test('a diagnostic from another saved prose version requires renewed analysis before repair',async()=>{
  const result=await run('diagnostic-stale');
  assert.ok(result.requests.every(row=>row.method==='get'));
});

test('diagnostic repair sends its concrete goal and protected information without asking the user to retype them',async()=>{
  const result=await run('diagnostic');
  const request=result.requests.find(row=>row.url.endsWith('/ai-revision-preview'));
  assert.deepEqual(request.body.repairBrief,{title:'开场重复',problemSummary:'开场信息重复',whyItMatters:'压紧开场',
    repairGoal:'压缩重复感受并保留关键线索',repairApproach:'合并没有新增信息的身体感受',mustPreserve:['保留黑石裂纹线索']});
});

test('the AI recommended issue is foregrounded while other issues remain collapsed',async()=>{
  const result=await run('diagnostic-layout');
  assert.match(result.primaryText,/后段情绪不足/);assert.equal(result.otherCollapsed,true);assert.equal(result.backgroundCollapsed,true);assert.equal(result.inputCount,1);
});

test('the single instruction field accompanies cursor operations after target changes',async()=>{
  const result=await run('cursor-instruction');
  assert.equal(result.inputCount,1);
  assert.equal(result.requests.find(row=>row.url.endsWith('/continue-preview')).body.instruction,'保留人物克制的语气');
});

test('additional user instructions supplement the original diagnostic repair brief',async()=>{
  const result=await run('diagnostic-supplement');
  const request=result.requests.find(row=>row.url.endsWith('/ai-revision-preview'));
  assert.equal(request.body.instruction,'保留人物克制的语气');
  assert.equal(request.body.repairBrief.repairGoal,'压缩重复感受并保留关键线索');
});

test('users can enter instructions while optional AI chapter diagnosis is loading',async()=>{
  const result=await run('analysis-typing');assert.equal(result.inputCount,1);
  assert.equal(result.instruction,'保留人物克制的语气');
});

test('selecting prose after whole-chapter mode makes the next custom request local to that selection',async()=>{
  const result=await run('chapter-to-selection');
  const request=result.requests.find(row=>row.url.endsWith('/ai-revision-preview'));
  assert.equal(request.body.scope,'selection');
  assert.deepEqual(request.body.selection,{from:0,to:5,text:'alpha'});
});

test('saving prose disables cursor generation until the protected save has completed',async()=>{
  const result=await run('cursor-save-pending');
  assert.equal(result.disabled,true);
  assert.ok(result.requests.every(row=>!row.url.endsWith('/continue-preview')));
});

test('character details open either drawer directly and closing keeps the role when the director reports cast focus',async()=>{
  const result=await run('character-navigation');
  assert.equal(result.peerActions,true);
  assert.equal(result.drawerWhileFollowing,'林渡');
  assert.equal(result.afterClosingDetails,'林渡');
  assert.equal(result.directEditor,'编辑角色资料 · 林渡');
  assert.equal(result.dialogCount,1);
  assert.equal(result.afterClosingEditor,'林渡');
  assert.equal(result.afterNextFocus,'雾原与移动之城');
});

test('director editor refreshes only the conflicting chapter and preserves unsaved prose until reload',async()=>{
  const result=await run('save-conflict');
  const afterSave=result.requests.slice(result.requests.findIndex(row=>row.method==='put')+1);
  assert.ok(afterSave.some(row=>row.method==='get' && row.url==='/director-next/novels/book/workspace/chapters/c1'));
  assert.equal(result.retained,'alpha\n\nbeta末');
  assert.equal(result.canReload,true);
  assert.equal(result.reloaded,'另一窗口保存的正文');
});

test('director editor lock and unlock send the last saved text and updated version',async()=>{
  const {requests}=await run('lock-baseline');
  assert.deepEqual(requests.filter(row=>row.url.endsWith('/provenance')).map(row=>row.body),[
    {locked:true,expectedUpdatedAt:'2026-10-11T00:00:00.000Z',expectedContent:'alpha\n\nbeta'},
    {locked:false,expectedUpdatedAt:'2026-10-11T00:01:00.000Z',expectedContent:'alpha\n\nbeta'},
  ]);
});

test('an oversized edit keeps the last restorable draft, including a pending autosave',async()=>{
  const result=await run('large-draft');
  assert.ok(result.length>500000);
  assert.equal(result.backup,'alpha\n\nbeta末');
});

test('inline reader refreshes the conflicting chapter without discarding typed prose',async()=>{
  const result=await run('reader-conflict');
  const save=result.requests.findIndex(row=>row.method==='put');
  assert.ok(save>=0 && result.requests.slice(save+1).some(row=>row.url==='/director-next/novels/book/workspace/chapters/c1'));
  assert.equal(result.retained,'尚未保存的草稿');
  assert.ok(result.changed);
});
