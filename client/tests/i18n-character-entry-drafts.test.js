import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';

test('locale changes preserve character payloads and drafts through a native select adapter',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),output=path.join(root,'tests',`.character-entry-drafts-${process.pid}.mjs`);
 const {JSDOM}=createRequire(new URL('../../site/package.json',import.meta.url))('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'}),restore=[];let h;
 const globals={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true,getComputedStyle:dom.window.getComputedStyle.bind(dom.window)};
 for(const name of ['HTMLElement','HTMLFormElement','HTMLInputElement','HTMLTextAreaElement','HTMLSelectElement','HTMLButtonElement','Node','NodeFilter','Element','DocumentFragment','Event','CustomEvent','MutationObserver'])globals[name]=dom.window[name];
 for(const[name,value]of Object.entries(globals)){
  const old=Object.getOwnPropertyDescriptor(globalThis,name);restore.push(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);Object.defineProperty(globalThis,name,{configurable:true,value});
 }
 try{
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  const mockApi=`export const calls=[];
export const getCharacterCastOptions=async()=>({data:[]});export const getCharacterRelations=async()=>({data:[]});
export const generateCharacterCastOptions=async(...args)=>{calls.push(['generate',...args]);return{data:[]}};
export const applyCharacterCastOption=async()=>({});export const deleteCharacterCastOption=async()=>({});export const clearCharacterCastOptions=async()=>({});
export const getNovelWorldSlice=async()=>({data:{hasWorld:true,slice:{activeForces:[{id:'force-stable',name:'用户中文势力'}]}}});
export const getCharacterCandidates=async()=>({data:[]});export const getCharacterDynamicsOverview=async()=>({data:{characters:[],assignments:[],relations:[]}});
export const confirmCharacterCandidate=async()=>({});export const mergeCharacterCandidate=async()=>({});export const rebuildCharacterDynamics=async()=>({});
export const getCharacterMindState=async()=>({});export const refreshCharacterMindState=async()=>({});
export const updateCharacterDynamicState=async(...args)=>{calls.push(['update',...args]);return{}};`;
  await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React,{act,useState} from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {setLocale} from './src/i18n';import {queryKeys} from './src/api/queryKeys';
import Create from './src/pages/novels/components/characterPanel/CharacterCreateDialog';import Supplemental from './src/pages/novels/components/characterPanel/SupplementalCharacterDialog';import Cast from './src/pages/novels/components/CharacterCastOptionsSection';import Dynamics from './src/pages/novels/components/CharacterDynamicsSection';import {calls as castCalls} from '@/api/novel';import{calls as dynamicsCalls}from '@/api/novelCharacterDynamics';
const noop=()=>{},character={id:'character-stable',name:'用户中文角色',role:'用户中文定位',castRole:'ally',gender:'female',currentState:'原始状态',currentGoal:'原始目标'};
const candidate={name:'模型中文新角色',role:'模型中文定位',castRole:'ally',gender:'female',summary:'模型中文简介',relations:[]};
export async function mount(kind){await setLocale('zh-CN');const saved=[],generated=[],applied=[];castCalls.length=0;dynamicsCalls.length=0;const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity,staleTime:Infinity},mutations:{retry:false,gcTime:0}}});
client.setQueryData(queryKeys.novels.characterCastOptions('novel-stable'),{data:[]});client.setQueryData(queryKeys.novels.characterRelations('novel-stable'),{data:[]});client.setQueryData(queryKeys.novels.worldSlice('novel-stable'),{data:{hasWorld:true,slice:{activeForces:[{id:'force-stable',name:'用户中文势力'}]}}});client.setQueryData(queryKeys.novels.characterCandidates('novel-stable'),{data:[]});client.setQueryData(queryKeys.novels.characterDynamicsOverview('novel-stable'),{data:{characters:[],assignments:[],relations:[]}});
function Scenario(){const[form,setForm]=useState({name:'',role:'主角'});return kind==='create'?<Create open onOpenChange={noop} quickCharacterForm={form} onQuickCharacterFormChange={(field,value)=>setForm(old=>({...old,[field]:value}))} onQuickCreateCharacter={value=>saved.push(value)} isQuickCreating={false} baseCharacters={[]} selectedBaseCharacterId='' onSelectedBaseCharacterChange={noop} importedBaseCharacterIds={new Set()} onImportBaseCharacter={noop} isImportingBaseCharacter={false}/>:kind==='supplemental'?<Supplemental open onOpenChange={noop} characters={[character]} selectedCharacterId={character.id} isGeneratingSupplementalCharacters={false} isApplyingSupplementalCharacter={false} onGenerateSupplementalCharacters={async input=>{generated.push(input);return generated.length===1?{data:{mode:input.mode,candidates:[candidate]}}:{message:'接口中文说明',data:{mode:input.mode,candidates:[]}}}} onApplySupplementalCharacter={async value=>{applied.push(value);return{data:{character:{name:candidate.name},relationCount:1000}}}}/>:<><Cast novelId='novel-stable' characters={[character]} selectedCharacter={character} onSelectedCharacterChange={noop} llmProvider='openai' llmModel='stable-model'/><Dynamics novelId='novel-stable' selectedCharacter={character} selectedCharacterId={character.id} onSelectedCharacterChange={noop}/></>}
const root=createRoot(document.getElementById('root'));const flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,10))});await flush(()=>root.render(<QueryClientProvider client={client}><MemoryRouter><Scenario/></MemoryRouter></QueryClientProvider>));return{flush,locale:value=>flush(()=>setLocale(value)),saved,generated,applied,castCalls,dynamicsCalls,cleanup:async()=>{await flush(()=>root.unmount());client.clear();await setLocale('zh-CN')}};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},plugins:[
// Native controls isolate form/locale contracts from popup focus management in JSDOM.
{name:'native-select-test-adapter',setup(b){b.onResolve({filter:/^@\/components\/common\/SelectControl$/},()=>({path:'native-select',namespace:'character-select'}));b.onLoad({filter:/.*/,namespace:'character-select'},()=>({resolveDir:root,contents:`import React from 'react';export default function SelectControl({children,...props}){return React.createElement('select',props,children)}`,loader:'tsx'}));}},
{name:'mock-character-api',setup(b){b.onResolve({filter:/^@\/api\/(novel|novelCharacterDynamics|novelWorldSlice)$/},a=>({path:a.path,namespace:'character-api'}));b.onLoad({filter:/.*/,namespace:'character-api'},()=>({contents:mockApi,loader:'js'}));}},
{name:'empty-test-css',setup(b){b.onResolve({filter:/\.css$/},a=>({path:a.path,namespace:'test-css'}));b.onLoad({filter:/.*/,namespace:'test-css'},()=>({contents:'',loader:'js'}));}}
],outfile:output,logLevel:'silent'});
  const {mount}=await import(pathToFileURL(output).href),doc=dom.window.document;
  const change=(node,value)=>{const prototype=node.tagName==='INPUT'?dom.window.HTMLInputElement.prototype:node.tagName==='SELECT'?dom.window.HTMLSelectElement.prototype:dom.window.HTMLTextAreaElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(node,value);node.dispatchEvent(new dom.window.Event(node.tagName==='SELECT'?'change':'input',{bubbles:true}));};
  const button=text=>[...doc.querySelectorAll('button')].find(node=>node.textContent.includes(text));
  const select=async(trigger,label)=>{const option=[...trigger.options].find(node=>node.textContent===label);assert.ok(option,'Select option: '+label);await h.flush(()=>change(trigger,option.value));};

  h=await mount('create');
  const fields=[...doc.querySelectorAll('input:not([type="checkbox"])')],role=doc.querySelector('select'),auto=doc.querySelector('input[type="checkbox"]');
  assert.ok(role,'The real select control must be mounted.');
  await h.flush(()=>{fields.forEach((node,index)=>change(node,['用户中文未保存姓名','用户中文关系','用户中文故事职能','用户中文关键词'][index]));auto.click();});await select(role,'配角');
  await h.locale('en');
  assert.ok(doc.querySelector('input')===fields[0],'Creation input retains its DOM node.');assert.equal(fields[0].value,'用户中文未保存姓名');assert.equal(auto.checked,false);assert.equal(role.value,'配角');assert.ok(role.selectedOptions[0].textContent.includes('Supporting Character'));
  await h.flush(()=>button('Generate character profile with AI').click());
  assert.deepEqual(h.saved,[{name:'用户中文未保存姓名',role:'配角',relationToProtagonist:'用户中文关系',storyFunction:'用户中文故事职能',keywords:'用户中文关键词',autoGenerateProfile:false}]);
  await h.cleanup();h=null;

  h=await mount('supplemental');
  const selects=[...doc.querySelectorAll('select')],prompt=doc.querySelector('textarea'),checks=[...doc.querySelectorAll('input[type="checkbox"]')];
  await select(selects[0],'基于现有角色衍生关系角色');await select(selects[1],'同盟');const count=doc.querySelector('#supplemental-character-count');assert.ok(count);await h.flush(()=>change(count,'2'));
  await h.flush(()=>{change(prompt,'  用户中文补位要求  ');checks[0].click();checks.at(-1).click();});
  await h.locale('en');assert.ok(doc.querySelector('textarea')===prompt,'Supplemental guidance retains its DOM node.');assert.equal(prompt.value,'  用户中文补位要求  ');assert.deepEqual(selects.map(node=>node.value),['linked','ally']);assert.equal(doc.querySelector('#supplemental-character-count'),count);assert.equal(count.value,'2');assert.ok(selects[0].selectedOptions[0].textContent.includes('existing'));assert.ok(selects[1].selectedOptions[0].textContent.includes('Ally'));
  await h.flush(()=>button('Generate supporting character candidates').click());
  assert.deepEqual(h.generated,[{mode:'linked',anchorCharacterIds:['character-stable'],targetCastRole:'ally',count:2,userPrompt:'用户中文补位要求',useWorldContext:false,worldFocusHints:undefined}]);assert.ok(doc.body.textContent.includes('Supporting character candidates generated.'));assert.ok(doc.body.textContent.includes('Female'));assert.ok(doc.body.textContent.includes('模型中文简介'));
  await h.locale('zh-CN');assert.ok(doc.body.textContent.includes('补充角色候选已生成。'));assert.equal(prompt.value,'  用户中文补位要求  ');
  await h.locale('en');await h.flush(()=>button('Create this character').click());assert.equal(h.applied.length,1);assert.equal(h.applied[0].name,'模型中文新角色');assert.equal(h.applied[0].gender,'female');assert.ok(doc.body.textContent.includes('模型中文新角色 added to this novel with 1,000 relationships.'));
  await h.locale('zh-CN');assert.ok(doc.body.textContent.includes('模型中文新角色 已加入当前小说，并同步 1,000 条关系。'));
  await h.locale('en');await h.flush(()=>button('Generate supporting character candidates').click());assert.ok(doc.body.textContent.includes('接口中文说明'));await h.locale('zh-CN');assert.ok(doc.body.textContent.includes('接口中文说明'));
  await h.cleanup();h=null;

  h=await mount('workspace');
  const story=doc.querySelector('textarea'),manual=[...doc.querySelectorAll('input:not([type="checkbox"])')],summary=[...doc.querySelectorAll('textarea')].at(-1),worldChecks=[...doc.querySelectorAll('input[type="checkbox"]')],faction=doc.querySelector('select');
  await select(faction,'用户中文势力');await h.flush(()=>{change(story,'  用户中文阵容要求  ');worldChecks[1].click();manual.forEach((node,index)=>change(node,['用户中文新状态','用户中文新目标','用户中文阵营','用户中文立场'][index]));change(summary,'  用户中文决策说明  ');});
  await h.locale('en');assert.ok(doc.querySelector('textarea')===story,'Cast guidance retains its DOM node.');assert.ok([...doc.querySelectorAll('input')].includes(manual[0]),'Manual dynamics retains its DOM node.');assert.equal(story.value,'  用户中文阵容要求  ');assert.equal(faction.value,'用户中文势力');assert.equal(worldChecks[1].checked,false);assert.equal(manual[0].value,'用户中文新状态');
  await h.flush(()=>button('Generate three cast options').click());
  assert.deepEqual(h.castCalls,[['generate','novel-stable',{provider:'openai',model:'stable-model',temperature:0.6,storyInput:'用户中文阵容要求',useWorldContext:true,worldFocusHints:{preferFaction:'用户中文势力',forceCompliance:false}}]]);assert.ok(doc.body.textContent.includes('Character cast plans generated.'));
  await h.locale('zh-CN');assert.ok(doc.body.textContent.includes('角色阵容方案已生成。'));assert.equal(manual[0].value,'用户中文新状态');await h.locale('en');
  await h.flush(()=>button('Save current state').click());
  assert.deepEqual(h.dynamicsCalls,[['update','novel-stable','character-stable',{currentState:'用户中文新状态',currentGoal:'用户中文新目标',factionLabel:'用户中文阵营',stanceLabel:'用户中文立场',summary:'用户中文决策说明',decisionNote:'用户中文决策说明'}]]);
  await h.flush(()=>button('New character candidates').click());await h.locale('zh-CN');assert.ok(doc.body.textContent.includes('还没有待确认的新角色候选'));
 }finally{if(h)await h.cleanup();for(const reset of restore.reverse())reset();dom.window.close();if(fs.existsSync(output))fs.unlinkSync(output);}
});
