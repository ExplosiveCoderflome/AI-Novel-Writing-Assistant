import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import{createRequire}from'node:module';import{fileURLToPath,pathToFileURL}from'node:url';

test('macro locale changes preserve uncommitted list text, field locks, callbacks and readiness',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),output=path.join(root,'tests',`.macro-drafts-${process.pid}.mjs`),{JSDOM}=createRequire(new URL('../../site/package.json',import.meta.url))('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'}),restore=[];let h;
 const globals={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true,getComputedStyle:dom.window.getComputedStyle.bind(dom.window)};
 for(const name of['HTMLElement','HTMLFormElement','HTMLInputElement','HTMLTextAreaElement','Node','NodeFilter','Element','DocumentFragment','Event','CustomEvent','MutationObserver'])globals[name]=dom.window[name];
 for(const[name,value]of Object.entries(globals)){const old=Object.getOwnPropertyDescriptor(globalThis,name);restore.push(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);Object.defineProperty(globalThis,name,{configurable:true,value});}
 try{
 const{build}=createRequire(import.meta.resolve('vite'))('esbuild');await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React,{act,useState}from'react';import{createRoot}from'react-dom/client';import{setLocale}from'./src/i18n';import Studio from'./src/pages/novels/components/storyMacroPlan/StoryEngineStudio';import{ENGINE_TEXT_FIELDS,SUMMARY_FIELDS}from'./src/pages/novels/components/StoryMacroPlanTab.shared';
const initial={selling_point:'模型中文卖点',core_conflict:'模型中文冲突',main_hook:'模型中文钩子',progression_loop:'模型中文回路',growth_path:'模型中文成长',ending_flavor:'模型中文结局',major_payoffs:['模型中文兑现']};
export async function mount(){await setLocale('zh-CN');const saved=[],catalog=[...ENGINE_TEXT_FIELDS,...SUMMARY_FIELDS],keys=catalog.map(item=>item.field),raw=JSON.stringify(initial);let snapshot;
 function Scenario(){const[story,setStory]=useState('用户中文故事'),[decomposition,setDecomposition]=useState(initial),[lockedFields,setLocks]=useState({main_hook:true});snapshot={story,decomposition,lockedFields};
 return <Studio tab={{storyInput:story,hasPlan:true,decomposition,lockedFields,constraintEngine:null,issues:[],regeneratingField:'',onStoryInputChange:value=>{saved.push(['story',value]);setStory(value)},onFieldChange:(field,value)=>{saved.push(['field',field,value]);setDecomposition({...decomposition,[field]:value})},onToggleLock:field=>{saved.push(['lock',field]);setLocks({...lockedFields,[field]:!lockedFields[field]})},onRegenerateField:field=>saved.push(['regenerate',field]),onDecompose:()=>saved.push(['decompose']),onBuildConstraintEngine:()=>saved.push(['build']),onSaveEdits:()=>saved.push(['save'])}}/>;}
 const root=createRoot(document.getElementById('root')),flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,15))});await flush(()=>root.render(<Scenario/>));return{flush,locale:value=>flush(()=>setLocale(value)),saved,snapshot:()=>snapshot,catalog,keys,rawUnchanged:()=>raw===JSON.stringify(initial),cleanup:async()=>{await flush(()=>root.unmount());await setLocale('zh-CN')}};
}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
 const{mount}=await import(pathToFileURL(output).href),doc=dom.window.document,change=(node,value)=>{Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype,'value').set.call(node,value);node.dispatchEvent(new dom.window.Event('input',{bubbles:true}));};
 h=await mount();const catalogEntry=h.catalog[0],story=doc.querySelector('textarea'),fieldBox=text=>{const label=[...doc.querySelectorAll('label')].find(node=>node.textContent===text);assert.ok(label,text);return label.closest('.min-w-0');};
 await h.flush(()=>change(story,'用户中文未保存故事'));
 const payoffBox=fieldBox('关键兑现点'),edit=payoffBox.querySelector('[role="button"]');await h.flush(()=>edit.click());const draft=payoffBox.querySelector('textarea'),typed='用户中文第一行\n\n用户中文第二行\n';await h.flush(()=>change(draft,typed));
 const before=JSON.stringify(h.snapshot()),saved=h.saved.length,bar=[...doc.querySelectorAll('[style]')].find(node=>node.style.width==='100%');assert.ok(bar);
 await h.locale('en');assert.ok(doc.querySelector('textarea')===story);assert.ok(fieldBox('Key payoffs')===payoffBox);assert.ok(payoffBox.querySelector('textarea')===draft);assert.equal(draft.value,typed);assert.equal(story.value,'用户中文未保存故事');assert.equal(h.saved.length,saved);assert.equal(JSON.stringify(h.snapshot()),before);assert.ok(h.catalog[0]===catalogEntry);assert.equal(catalogEntry.label,'Strengthened premise');assert.deepEqual(h.catalog.map(item=>item.field),h.keys);assert.equal(bar.style.width,'100%');
 assert.ok(payoffBox.querySelector('button[aria-label="Finish editing Key payoffs"]'));
 assert.deepEqual(h.saved.find(row=>row[0]==='field'),['field','major_payoffs',['用户中文第一行','用户中文第二行']]);
 const core=fieldBox('Core appeal'),coreLock=[...core.querySelectorAll('button')].find(node=>node.textContent==='Lock');await h.flush(()=>coreLock.click());assert.deepEqual(h.saved.at(-1),['lock','selling_point']);assert.ok([...core.querySelectorAll('button')].find(node=>node.textContent.includes('Regenerate')).disabled);
 const ending=fieldBox('Ending tone'),regenerate=[...ending.querySelectorAll('button')].find(node=>node.textContent.includes('Regenerate'));await h.flush(()=>regenerate.click());assert.deepEqual(h.saved.at(-1),['regenerate','ending_flavor']);
 const count=h.saved.length;await h.locale('zh-CN');assert.equal(h.saved.length,count);assert.equal(h.snapshot().lockedFields.selling_point,true);assert.equal(catalogEntry.label,'强化前提');assert.equal(draft.value,typed);assert.ok(h.rawUnchanged());
 }finally{if(h)await h.cleanup();for(const reset of restore.reverse())reset();dom.window.close();if(fs.existsSync(output))fs.unlinkSync(output);}
});
