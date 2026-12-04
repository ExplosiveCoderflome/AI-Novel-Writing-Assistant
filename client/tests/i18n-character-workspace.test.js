import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';

test('character workspace translates fixed labels while preserving character records, suggestions and conversation content',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),output=path.join(root,'tests',`.character-workspace-${process.pid}.mjs`);
 try{
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {setLocale,localizeMessage} from './src/i18n';import {CharacterOverviewTab as Overview,CharacterProfileTab as Profile,CharacterVisibleProfileTab as Visible,CharacterDialogueStage as Dialogue,CharacterResourceTab as Resource,buildRelationshipGraphModel} from './src/pages/novels/components/characterWorkspace';
const noop=()=>{},character={id:'character-stable',name:'用户中文角色',role:'用户中文定位',castRole:'protagonist',currentState:'用户中文原始状态',currentGoal:'用户中文原始目标',secret:'用户中文秘密',appearance:'用户中文外貌'};
const form={name:character.name,role:character.role,gender:'female',currentState:character.currentState,currentGoal:character.currentGoal,personality:'用户中文性格',background:'用户中文背景',development:'用户中文成长弧',appearance:character.appearance};
const suggestion={characterId:character.id,characterName:character.name,fields:{appearance:'模型中文外貌建议'},skippedFields:{voiceTexture:'模型中文保留原因'},warnings:['模型中文提醒']};
const session={id:'session-stable',turns:[{id:'turn-stable',role:'character',content:'模型中文谈话正文',uncertainty:'模型中文不确定性',evidence:[{chapterOrder:1000,label:'原始中文证据',sourceRef:'chapter-stable'}]}],latestInfluence:null};
const resources=[{id:'resource-stable',name:'用户中文信物',summary:'模型中文资源说明',status:'available',narrativeFunction:'clue',constraints:['模型中文限制'],readerKnows:true,expectedUseStartChapterOrder:1000,expectedUseEndChapterOrder:1001},{id:'resource-unknown-start',name:'用户中文另一信物',summary:'',status:'available',narrativeFunction:'clue',constraints:[],readerKnows:false,expectedUseEndChapterOrder:1002}];
export async function render(locale){await setLocale(locale);const before=JSON.stringify({character,form,suggestion,session,resources});const html=renderToStaticMarkup(<><Overview selectedCharacter={character} lastAppearanceChapter={1000} resourceCount={1} pendingCharacterResourceCount={0}/><Profile characterForm={form} onCharacterFormChange={noop} onSaveCharacter={noop} isSavingCharacter={false} onSyncTimeline={noop} isSyncingTimeline={false} onSyncAllTimeline={noop} isSyncingAllTimeline={false} onWorldCheck={noop} isCheckingWorld={false}/><Visible characters={[character]} selectedCharacter={character} selectedCharacterId={character.id} onGenerateVisibleProfile={noop} isGeneratingVisibleProfile={false} visibleProfileSuggestion={suggestion} onApplyVisibleProfile={noop} isApplyingVisibleProfile={false} onGenerateBatchVisibleProfiles={noop} isGeneratingBatchVisibleProfiles={false} onApplyBatchVisibleProfiles={noop} isApplyingBatchVisibleProfiles={false}/><Dialogue characterName={character.name} interactionPolicy='novel_influence' session={session} isLoading={false} isCreating={false} isSending={false} isActivating={false} isDismissing={false} error={null} message='用户中文未发送消息' onMessageChange={noop} onCreate={noop} onSend={noop} onActivate={noop} onDismiss={noop}/><Resource selectedCharacter={character} selectedCharacterResources={resources} pendingCharacterResourceCount={0} isBackfillingCharacterResources={false}/></>);return{html,unchanged:before===JSON.stringify({character,form,suggestion,session,resources})};}
export async function graph(locale,input){await setLocale(locale);const model=buildRelationshipGraphModel(input);return{model,labels:model.edges.map(edge=>localizeMessage(edge.uiMessages?.label,edge.label)),names:model.edges.map(edge=>[localizeMessage(edge.uiMessages?.sourceName,edge.sourceName),localizeMessage(edge.uiMessages?.targetName,edge.targetName)])};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},plugins:[{name:'empty-test-css',setup(b){b.onResolve({filter:/\.css$/},a=>({path:a.path,namespace:'test-css'}));b.onLoad({filter:/.*/,namespace:'test-css'},()=>({contents:'',loader:'js'}));}}],outfile:output,logLevel:'silent'});
  const {render,graph}=await import(pathToFileURL(output).href);const en=await render('en');
  for(const pattern of [/Character status/,/Basic profile/,/Recognizable appearance/,/Chat with 用户中文角色/,/Chapter 1,000/,/Available/])assert.ok(pattern.test(en.html),String(pattern));
  assert.ok(en.html.includes('Use window: chapters 1,000–1,001'));assert.ok(en.html.includes('Use window: chapters ?–1,002'));assert.ok(!en.html.includes('NaN'));
  for(const content of ['用户中文角色','用户中文原始状态','用户中文外貌','模型中文外貌建议','模型中文保留原因','模型中文谈话正文','模型中文不确定性','原始中文证据','用户中文未发送消息','模型中文资源说明'])assert.ok(en.html.includes(content),content);
  assert.ok(en.unchanged);const zh=await render('zh-CN');assert.match(zh.html,/角色运行状态/);assert.ok(zh.unchanged);
  const input={characters:[{id:'named',name:'未知角色',castRole:'protagonist'},{id:'blank',name:''},{id:'third',name:'用户中文第三人'}],staticRelations:[{id:'r1',sourceCharacterId:'named',targetCharacterId:'blank',surfaceRelation:''},{id:'r2',sourceCharacterId:'named',targetCharacterId:'third',surfaceRelation:'关系'}],dynamicRelations:[],selectedCharacterId:'blank',mode:'all'};
  const graphEn=await graph('en',input),graphZh=await graph('zh-CN',input);assert.deepEqual(graphEn.model,graphZh.model);
  assert.ok(graphEn.labels.includes('Relationship'));assert.ok(graphEn.labels.includes('关系'),'An authored label matching system copy must remain original.');
  const reversed=await graph('en',{...input,mode:'current'});assert.deepEqual(reversed.names[0],['Unknown character','未知角色']);
  const dynamic=await graph('en',{...input,dynamicRelations:[{id:'stage-stable',sourceCharacterId:'named',targetCharacterId:'blank',stageLabel:'用户中文动态关系',isCurrent:true}]});
  assert.ok(dynamic.labels.includes('用户中文动态关系'));
 }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});

test('locale changes preserve unsaved profile and guidance fields, their DOM nodes and expanded analysis',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),output=path.join(root,'tests',`.character-drafts-${process.pid}.mjs`);
 const {JSDOM}=createRequire(new URL('../../site/package.json',import.meta.url))('jsdom'),dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'}),restore=[];let h;
 for(const [name,value]of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,HTMLFormElement:dom.window.HTMLFormElement,HTMLInputElement:dom.window.HTMLInputElement,HTMLSelectElement:dom.window.HTMLSelectElement,Node:dom.window.Node,Event:dom.window.Event,CustomEvent:dom.window.CustomEvent,MutationObserver:dom.window.MutationObserver,getComputedStyle:dom.window.getComputedStyle.bind(dom.window),IS_REACT_ACT_ENVIRONMENT:true})){
  const old=Object.getOwnPropertyDescriptor(globalThis,name);restore.push(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);Object.defineProperty(globalThis,name,{configurable:true,value});
 }
 try{
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React,{act,useState} from 'react';import {createRoot} from 'react-dom/client';import {setLocale,useTranslation} from './src/i18n';import {CharacterProfileTab as Profile,CharacterVisibleProfileTab as Visible,CharacterMindSceneAnalysis as Mind} from './src/pages/novels/components/characterWorkspace';
const noop=()=>{},character={id:'character-stable',name:'用户中文角色',castRole:'protagonist'};
const initial={name:'用户中文角色',role:'用户中文角色定位',gender:'female',currentState:'用户中文状态',currentGoal:'用户中文目标',personality:'',background:'',development:'',appearance:'',physique:'',attireStyle:'',signatureDetail:'',voiceTexture:'',presenceImpression:''};
const mind={currentInterpretation:'模型中文场景判断',misbeliefs:[],beliefs:['模型中文信念'],evidence:['模型中文证据'],sourceType:'bootstrap',confidence:0.8};
export async function mount(){await setLocale('zh-CN');const saved=[],generated=[];function Scenario(){useTranslation('novelCharacterWorkspace');const [form,setForm]=useState(initial);return <><Profile characterForm={form} onCharacterFormChange={(field,value)=>setForm(old=>({...old,[field]:value}))} onSaveCharacter={()=>saved.push(form)} isSavingCharacter={false} onSyncTimeline={noop} isSyncingTimeline={false} onSyncAllTimeline={noop} isSyncingAllTimeline={false} onWorldCheck={noop} isCheckingWorld={false}/><Visible characters={[character]} selectedCharacter={character} selectedCharacterId={character.id} onGenerateVisibleProfile={value=>generated.push(['single',value])} isGeneratingVisibleProfile={false} onApplyVisibleProfile={noop} isApplyingVisibleProfile={false} onGenerateBatchVisibleProfiles={value=>generated.push(['batch',value])} isGeneratingBatchVisibleProfiles={false} onApplyBatchVisibleProfiles={noop} isApplyingBatchVisibleProfiles={false}/><Mind characterName={character.name} mind={mind}/></>};const root=createRoot(document.getElementById('root'));const flush=fn=>act(async()=>{await fn?.()});await flush(()=>root.render(<Scenario/>));return{flush,locale:locale=>flush(()=>setLocale(locale)),saved,generated,cleanup:async()=>{await flush(()=>root.unmount());await setLocale('zh-CN')}};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},plugins:[{name:'empty-test-css',setup(b){b.onResolve({filter:/\.css$/},a=>({path:a.path,namespace:'test-css'}));b.onLoad({filter:/.*/,namespace:'test-css'},()=>({contents:'',loader:'js'}));}}],outfile:output,logLevel:'silent'});
  h=await(await import(pathToFileURL(output).href)).mount();
  const doc=dom.window.document,name=doc.querySelector('input'),guidance=[...doc.querySelectorAll('textarea')].find(node=>node.placeholder.startsWith('补全倾向'));
  const change=(node,value)=>{const prototype=node.tagName==='INPUT'?dom.window.HTMLInputElement.prototype:dom.window.HTMLTextAreaElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(node,value);node.dispatchEvent(new dom.window.Event('input',{bubbles:true}));};
  await h.flush(()=>{change(name,'用户中文未保存姓名');change(guidance,'用户中文未保存生成倾向');});
  const expand=[...doc.querySelectorAll('button')].find(node=>node.textContent.includes('查看完整分析'));await h.flush(()=>expand.click());
  await h.locale('en');
  assert.ok(doc.querySelector('input')===name,'The profile input must retain its DOM node.');
  assert.ok([...doc.querySelectorAll('textarea')].includes(guidance),'The guidance textarea must retain its DOM node.');
  assert.equal(name.value,'用户中文未保存姓名');assert.equal(guidance.value,'用户中文未保存生成倾向');
  assert.ok(doc.body.textContent.includes('Collapse full analysis'));assert.ok(doc.body.textContent.includes('模型中文信念'));
  const buttons=[...doc.querySelectorAll('button')];
  await h.flush(()=>buttons.find(node=>node.textContent.trim()==='Save character asset').click());
  await h.flush(()=>buttons.find(node=>node.textContent.includes('Complete appearance and voice with AI')).click());
  await h.flush(()=>buttons.find(node=>node.textContent.includes('Complete appearance and voice for all characters')).click());
  assert.equal(h.saved[0].name,'用户中文未保存姓名');assert.equal(h.saved[0].gender,'female');
  assert.deepEqual(h.generated,[['single','用户中文未保存生成倾向'],['batch','用户中文未保存生成倾向']]);
  await h.locale('zh-CN');assert.equal(name.value,'用户中文未保存姓名');assert.equal(guidance.value,'用户中文未保存生成倾向');
 }finally{await h?.cleanup();restore.reverse().forEach(fn=>fn());dom.window.close();if(fs.existsSync(output))fs.unlinkSync(output);}
});
