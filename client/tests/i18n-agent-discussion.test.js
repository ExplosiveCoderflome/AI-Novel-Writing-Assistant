import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import {nodeStyles} from "./support/nodeStyles.js";

test("discussion locale changes retain Chinese starter requests, routes, selected suggestions and retry identities", async () => {
  const clientDir=fileURLToPath(new URL('..',import.meta.url)),output=path.join(clientDir,'tests',`.agent-discussion-${process.pid}.mjs`);
  const {JSDOM}=createRequire(new URL('../../site/package.json',import.meta.url))('jsdom');
  const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'}),restore=[];let harness;
  const globals={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true};
  for(const name of ['HTMLElement','HTMLInputElement','HTMLTextAreaElement','Node','Element','Event','CustomEvent','MutationObserver'])globals[name]=dom.window[name];
  for(const[name,value]of Object.entries(globals)){const before=Object.getOwnPropertyDescriptor(globalThis,name);restore.push(()=>before?Object.defineProperty(globalThis,name,before):delete globalThis[name]);Object.defineProperty(globalThis,name,{configurable:true,value});}
  const api=`
export const calls=[],control={history:false,failNext:false};
export const base={personality:'原始中文性格',storyFunction:'原始中文作用',currentGoal:'原始中文目标'};
export const proposal={id:'proposal-stable',status:'proposed',changes:[{field:'personality',before:base.personality,value:'模型中文新性格',reason:'模型中文原因'},{field:'storyFunction',before:base.storyFunction,value:'模型中文新作用',reason:'模型中文原因'},{field:'currentGoal',before:base.currentGoal,value:'模型中文新目标',reason:'模型中文原因'}]};
export const turns=[{id:'turn-stable',status:'completed',requestText:'保存的中文要求',replyText:'模型中文回复',contextVersion:'version-stable',result:proposal,thinking:[{stage:'模型中文阶段',text:'模型中文思考'}]}];
export const apiClient={get:async(...args)=>{calls.push(['get',...args]);return{data:{data:control.history?turns:[]}}},post:async(...args)=>{calls.push(['post',...args]);if(control.failNext){control.failNext=false;throw new Error('原始中文接口错误')}return{}},getUri:({url})=>url};`;
  try{
    const{build}=createRequire(import.meta.resolve('vite'))('esbuild');
    await build({stdin:{resolveDir:clientDir,loader:'tsx',contents:`
import React,{act,useState}from'react';import{createRoot}from'react-dom/client';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';import{setLocale}from'./src/i18n';import{ReviewDiscussion}from'./src/pages/directorNext/workspace/editing/discussion/ReviewDiscussion';import{calls,control,base,proposal,turns}from'@/api/client';
export async function mount(scope,history=false){await setLocale('zh-CN');calls.length=0;control.history=history;control.failNext=false;const before=JSON.stringify({base,proposal,turns}),saved=[],q=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity,gcTime:Infinity},mutations:{retry:false,gcTime:0}}}),root=createRoot(document.getElementById('root'));
function Scenario(){const[message,setMessage]=useState(''),[draft,setDraft]=useState({...base,currentGoal:'用户中文已改目标'});return <ReviewDiscussion novelId='novel/stable' runId='run/stable' version={7} scope={scope} subject={{id:'subject/stable',title:'用户中文主题'}} base={base} draft={draft} disabled={false} message={message} onMessage={setMessage} lockedField='storyFunction' onAccept={changes=>{saved.push(changes);setDraft(previous=>({...previous,...Object.fromEntries(changes.map(c=>[c.field,c.value]))}));}}/>;}
const flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,15))});await flush(()=>root.render(<QueryClientProvider client={q}><Scenario/></QueryClientProvider>));await flush();return{calls,control,saved,proposal,flush,locale:locale=>flush(()=>setLocale(locale)),unchanged:()=>before===JSON.stringify({base,proposal,turns}),cleanup:async()=>{await flush(()=>root.unmount());q.clear();await setLocale('zh-CN')}};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(clientDir,'src')},define:{'import.meta.env':'{}'},plugins:[nodeStyles,{name:'no-network-discussion',setup(builder){builder.onResolve({filter:/^@\/api\/client$/},()=>({path:'api',namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:api,loader:'js',resolveDir:clientDir}));}}],outfile:output,logLevel:'silent'});
    const{mount}=await import(pathToFileURL(output).href),doc=dom.window.document;
    const input=(node,text)=>{Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype,'value').set.call(node,text);node.dispatchEvent(new dom.window.Event('input',{bubbles:true}));};
    const scopes=[
      [{type:'character_profile'},'保留这个人的关键经历，给出能让人物更有辨识度的改法。','/characters/subject%2Fstable/profile/conversation'],
      [{type:'final_review',sourceHash:'source-stable',finding:0},'针对选中的检查问题，给出可以逐段采纳的修改建议。','/final-review/chapters/subject%2Fstable/source-stable/findings/0/conversation'],
      [{type:'chapter_batch_closed',bodyHash:'body/stable'},'读一遍本章，告诉我哪里节奏慢，为什么。','/prose-review/7/versions/body%2Fstable/chapters/subject%2Fstable/conversation'],
      [{type:'chapter_task_sheet',planVersionId:'plan/stable'},'结合本章路线，解释主角要做什么、会遇到什么阻力。','/chapter-review/7/plans/plan%2Fstable/chapters/subject%2Fstable/conversation'],
      [{type:'volume_strategy',planVersionId:'plan/stable'},'这卷的高潮能兑现前面给读者的期待吗？说说你的判断。','/volume-review/7/plans/plan%2Fstable/volumes/subject%2Fstable/conversation'],
      [{type:'character_cast'},'结合开书方向，说说这个角色最想做成什么事，为什么。','/cast-review/7/characters/subject%2Fstable/conversation'],
    ];
    for(const[scope,originalRequest,suffix]of scopes){
      harness=await mount(scope);const starter=doc.querySelector('.agent-starters button'),editor=doc.querySelector('textarea');assert.ok(starter);
      await harness.locale('en');assert.equal(doc.querySelector('.agent-starters button'),starter);assert.equal(doc.querySelector('textarea'),editor);
      assert.doesNotMatch(starter.textContent,/\p{Script=Han}/u);assert.equal(harness.calls.filter(c=>c[0]==='get').length,1);
      await harness.flush(()=>starter.click());assert.equal(editor.value,originalRequest);
      await harness.locale('zh-CN');assert.equal(editor.value,originalRequest);assert.equal(doc.querySelector('textarea'),editor);
      await harness.locale('en');harness.control.failNext=true;
      await harness.flush(()=>doc.querySelector('button[type="submit"]').click());assert.ok(doc.body.textContent.includes('原始中文接口错误'));
      await harness.locale('zh-CN');await harness.flush(()=>doc.querySelector('button[type="submit"]').click());
      const posts=harness.calls.filter(c=>c[0]==='post');assert.equal(posts.length,2);assert.ok(posts[0][1].includes('novel%2Fstable'));assert.ok(posts[0][1].endsWith(suffix+'/turns'),posts[0][1]);
      assert.deepEqual(posts[0],posts[1]);assert.equal(posts[0][2].requestText,originalRequest);assert.match(posts[0][2].requestId,/^[a-f0-9]{32}$/);assert.equal(posts[0][2].base.personality,'原始中文性格');assert.equal(posts[0][2].draft.currentGoal,'用户中文已改目标');assert.equal(posts[0][2].lng,undefined);assert.equal(posts[0][2].locale,undefined);assert.ok(harness.unchanged());await harness.cleanup();harness=null;
    }
    harness=await mount({type:'character_cast'},true);
    await harness.flush(()=>doc.querySelector('.agent-result-link').click());
    const boxes=[...doc.querySelectorAll('input[type="checkbox"]')];assert.equal(boxes.length,3);assert.equal(boxes[1].disabled,true);assert.equal(boxes[2].disabled,true);
    await harness.flush(()=>boxes[0].click());assert.equal(boxes[0].checked,false);
    await harness.locale('en');assert.equal(doc.querySelector('input[type="checkbox"]'),boxes[0]);assert.equal(boxes[0].checked,false);assert.equal(boxes[1].disabled,true);
    for(const text of ['Personality','Story role','Current goal','模型中文回复','模型中文思考','原始中文性格','模型中文新性格'])assert.ok(doc.body.textContent.includes(text),text);
    const accept=()=>[...doc.querySelectorAll('button')].find(b=>b.textContent.includes('Accept selected changes'));assert.ok(accept().disabled);
    await harness.flush(()=>boxes[0].click());await harness.flush(()=>accept().click());assert.deepEqual(harness.saved,[[harness.proposal.changes[0]]]);assert.ok(doc.body.textContent.includes('Added to the draft'));assert.equal(harness.calls.length,1);assert.ok(harness.unchanged());
  }finally{
    if(harness)await harness.cleanup();restore.reverse().forEach(reset=>reset());dom.window.close();if(fs.existsSync(output))fs.unlinkSync(output);
  }
});
