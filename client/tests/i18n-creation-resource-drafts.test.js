import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';

test('locale changes preserve candidate drafts, recommendation requests, style bindings and reference routes', async () => {
  const root=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(root,'tests',`.creation-resource-drafts-${process.pid}.mjs`);
  const {JSDOM}=createRequire(new URL('../../site/package.json',import.meta.url))('jsdom');
  const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/',pretendToBeVisual:true});
  dom.window.matchMedia=()=>({matches:true,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
  const restore=[];
  let h;
  const globals={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true,getComputedStyle:dom.window.getComputedStyle.bind(dom.window),requestAnimationFrame:dom.window.requestAnimationFrame.bind(dom.window),cancelAnimationFrame:dom.window.cancelAnimationFrame.bind(dom.window)};
  for(const name of ['HTMLElement','SVGElement','HTMLFormElement','HTMLInputElement','HTMLTextAreaElement','HTMLSelectElement','HTMLButtonElement','Node','NodeFilter','Element','DocumentFragment','Event','CustomEvent','MutationObserver'])globals[name]=dom.window[name];
  for(const[name,value]of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    restore.push(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);
    Object.defineProperty(globalThis,name,{configurable:true,value});
  }
  try {
    const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
    const mock=`
export const calls=[];
export const control={resourceError:null,styleError:null};
export const resource={summary:'模型中文推荐摘要',genre:{id:'genre-stable',path:'模型中文题材',reason:'模型中文题材理由'},primaryStoryMode:{id:'primary-stable',path:'模型中文推进',reason:'模型中文推进理由'},secondaryStoryMode:null,caution:'模型中文注意事项'};
export const style={summary:'模型中文写法摘要',candidates:[{styleProfileId:'style-stable',styleProfileName:'模型中文写法',styleProfileDescription:'模型中文写法描述',fitScore:90,recommendationReason:'模型中文写法理由',caution:'模型中文写法注意'}]};
export const analyses=[{id:'analysis-1',documentId:'document-1',documentTitle:'用户中文原书一',title:'模型中文分析一'},{id:'analysis-2',documentId:'document-2',documentTitle:'用户中文原书二',title:'模型中文分析二'}];
export const recommendNovelCreateResources=async(...args)=>{calls.push(['resource',...args]);if(control.resourceError)throw control.resourceError;return{data:resource}};
export const getStyleBindings=async(...args)=>{calls.push(['get-bindings',...args]);return{data:[]}};
export const recommendStyleProfilesForNovel=async(...args)=>{calls.push(['style',...args]);if(control.styleError)throw control.styleError;return{data:style}};
export const createStyleBinding=async(...args)=>{calls.push(['bind',...args]);return{data:{id:'binding-stable'}}};
export const listBookAnalyses=async(...args)=>{calls.push(['analyses',...args]);return{data:analyses}};
`;
    await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React,{act,useState}from'react';import{createRoot}from'react-dom/client';import{MemoryRouter,useLocation}from'react-router-dom';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';
import{setLocale}from'./src/i18n';import{queryKeys}from'./src/api/queryKeys';import{useLLMStore}from'./src/store/llmStore';import{DIRECTOR_CORRECTION_PRESETS}from'@ai-novel/shared/types/novelDirector';
import Candidates from'./src/pages/novels/components/NovelAutoDirectorCandidateBatches';import Ideas from'./src/pages/novels/components/NovelAutoDirectorIdeaInspirationPanel';import Resource from'./src/pages/novels/components/NovelCreateResourceRecommendationCard';import Style from'./src/pages/novels/components/NovelStyleRecommendationCard';import Reference from'./src/pages/novels/components/ReferenceNovelStartDialog';
import{calls,control,resource,style,analyses}from'@/api/novel';
const candidate={id:'candidate-stable',workingTitle:'模型中文书名',logline:'模型中文梗概',sellingPoint:'模型中文卖点',coreConflict:'模型中文冲突',protagonistPath:'模型中文人物路径',positioning:'模型中文定位',hookStrategy:'模型中文钩子',progressionLoop:'模型中文推进',endingDirection:'模型中文结局',targetChapterCount:1000,toneKeywords:['模型中文关键词'],whyItFits:'模型中文推荐理由',titleOptions:[]};
const modelOption={title:'模型中文另一个书名',clickRate:70,style:'high_concept',angle:'当前方案书名',reason:'当前沿用导演候选方案的书名。'};
const batch={id:'batch-stable',roundLabel:'模型中文轮次',presets:['more_hooky'],candidates:[candidate]};
const ideas=[{angle:'模型中文角度',text:'模型中文灵感',tags:['模型中文标签']}];
const form={title:'用户中文书名',description:'用户中文概述',targetAudience:'用户中文读者',bookSellingPoint:'用户中文卖点',competingFeel:'',first30ChapterPromise:'',commercialTagsText:'标签甲， 标签乙, 标签丙',styleTone:'用户中文风格',writingMode:'original',projectMode:'novel',narrativePov:'third_person',pacePreference:'balanced',emotionIntensity:'medium',aiFreedom:'medium',genreId:'',primaryStoryModeId:'',secondaryStoryModeId:''};
export async function mount(kind){
 await setLocale('zh-CN');calls.length=0;control.resourceError=null;control.styleError=null;useLLMStore.setState({provider:'provider-stable',model:'model-stable'});
 const saved=[],inputCandidate=kind==='model-title'?{...candidate,titleOptions:[modelOption]}:candidate;
 const before=JSON.stringify({candidate,batch,modelOption,ideas,form,resource,style,analyses,presets:DIRECTOR_CORRECTION_PRESETS});
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity,staleTime:Infinity},mutations:{retry:false,gcTime:0}}});
 client.setQueryData(queryKeys.bookAnalysis.list('reference-novel-start-succeeded'),{data:analyses});
 function Scenario(){
  const[feedback,setFeedback]=useState(''),[patch,setPatch]=useState({}),[titles,setTitles]=useState({}),[presets,setPresets]=useState(['more_hooky']),[basic,setBasic]=useState(form),[open,setOpen]=useState(true);const location=useLocation();
  return <>{kind==='candidate'||kind==='model-title'?<><Candidates batches={[{...batch,candidates:[inputCandidate]}]} titlePatchFeedbacks={titles} onTitlePatchFeedbackChange={(id,value)=>setTitles({...titles,[id]:value})} isApplying={false} isRefiningTitle={false} isConfirming={false} openingMode='stage_review' onApplyCandidateTitleOption={(...args)=>saved.push(['title',...args])} onRefineTitle={(...args)=>saved.push(['refine',...args])} onConfirmCandidate={(...args)=>saved.push(['confirm',...args])}/><Ideas ideas={ideas} isGenerating={false} onGenerate={()=>saved.push(['ideas'])} onUseIdea={value=>saved.push(['idea',value])}/></>:kind==='resource'?<Resource basicForm={basic} contextHint='用户中文上下文' onApplySuggestion={patch=>{saved.push(['apply',patch]);setBasic({...basic,...patch})}}/>:kind==='style'?<Style novelId='novel-stable'/>:<Reference open={open} onOpenChange={value=>{saved.push(['open',value]);setOpen(value)}}/>}<output data-location>{location.pathname+location.search}</output></>;
 }
 const root=createRoot(document.getElementById('root')),flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,15))});
 await flush(()=>root.render(<QueryClientProvider client={client}><MemoryRouter><Scenario/></MemoryRouter></QueryClientProvider>));
 return{flush,locale:value=>flush(()=>setLocale(value)),calls,saved,candidate:inputCandidate,modelOption,control,form,unchanged:()=>before===JSON.stringify({candidate,batch,modelOption,ideas,form,resource,style,analyses,presets:DIRECTOR_CORRECTION_PRESETS}),cleanup:async()=>{await flush(()=>root.unmount());client.clear();await setLocale('zh-CN');await new Promise(resolve=>setTimeout(resolve,15))}};
}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},plugins:[{name:'no-network-creation-resources',setup(b){b.onResolve({filter:/^@\/api\/(novel|styleEngine|bookAnalysis)$/},()=>({path:'fixture',namespace:'creation-api'}));b.onLoad({filter:/.*/,namespace:'creation-api'},()=>({resolveDir:root,contents:mock,loader:'js'}));}}],outfile:output,logLevel:'silent'});
    const {mount}=await import(pathToFileURL(output).href),doc=dom.window.document;
    const button=text=>{const node=[...doc.querySelectorAll('button')].find(node=>node.textContent.includes(text));assert.ok(node,`Missing button: ${text}`);return node;};
    const change=(node,value)=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new dom.window.Event('input',{bubbles:true}));};

    h=await mount('candidate');
    const titleInput=doc.querySelector('input'),details=doc.querySelector('details'),detailRow=doc.querySelector('dt').parentElement;
    await h.flush(()=>{change(titleInput,'用户中文书名要求');details.open=true;});
    await h.locale('en');
    assert.ok(doc.querySelector('input')===titleInput);assert.ok(doc.querySelector('details')===details);assert.ok(doc.querySelector('dt').parentElement===detailRow);assert.ok(details.open);
    assert.equal(titleInput.value,'用户中文书名要求');assert.equal(h.calls.length,0);
    for(const text of ['Story appeal','A stronger hook','Uses the title from this direction.','模型中文书名','模型中文卖点'])assert.ok(doc.body.textContent.includes(text),text);
    assert.ok(![...doc.querySelectorAll('button')].some(node=>node.textContent.includes('Uses the title from this direction.')),'Fallback title reason should render as plain text');
    assert.ok(!doc.querySelector('.candidate-title-options [aria-pressed]'),'Fallback title branch should not expose aria-pressed controls');
    await h.flush(()=>{button('Choose and confirm each stage').click();button('Choose and prepare automatically').click();button('Regenerate titles with AI').click();button('模型中文灵感').click();});
    const confirmations=h.saved.filter(row=>row[0]==='confirm');assert.equal(confirmations.length,2);assert.ok(confirmations.every(row=>row[1]===h.candidate&&row[2].id==='batch-stable'));assert.deepEqual(confirmations.map(row=>row[3]),['stage_review','auto_to_ready']);
    assert.deepEqual(h.saved.find(row=>row[0]==='refine'),['refine','batch-stable',h.candidate,'用户中文书名要求']);
    assert.equal(h.saved.find(row=>row[0]==='title'),undefined);assert.deepEqual(h.saved.find(row=>row[0]==='idea'),['idea','模型中文灵感']);
    await h.locale('zh-CN');assert.ok(doc.querySelector('input')===titleInput);assert.equal(titleInput.value,'用户中文书名要求');assert.ok(details.open);assert.ok(h.unchanged());await h.cleanup();h=null;

    h=await mount('model-title');await h.locale('en');assert.ok(doc.body.textContent.includes('当前沿用导演候选方案的书名。'),'Model text matching a fallback is still model content.');assert.ok(!doc.body.textContent.includes('Uses the title from this direction.'));await h.flush(()=>button('模型中文另一个书名').click());assert.ok(h.saved[0][3]===h.modelOption);assert.ok(h.unchanged());await h.cleanup();h=null;

    h=await mount('resource');await h.flush(()=>button('AI 推荐资源组合').click());await h.flush();assert.equal(h.calls.length,1);
    const request=h.calls[0][1];assert.equal(request.title,h.form.title);assert.equal(request.description,h.form.description);assert.deepEqual(request.commercialTags,['标签甲','标签乙','标签丙']);assert.equal(request.provider,'provider-stable');assert.equal(request.model,'model-stable');assert.equal(request.temperature,0.3);
    await h.locale('en');assert.equal(h.calls.length,1);assert.ok(!doc.body.textContent.includes('The book setup has changed.'));assert.ok(doc.body.textContent.includes('模型中文推荐摘要'));
    await h.flush(()=>button('Apply to this form').click());assert.deepEqual(h.saved,[['apply',{genreId:'genre-stable',primaryStoryModeId:'primary-stable',secondaryStoryModeId:''}]]);assert.ok(doc.body.textContent.includes('The recommended genre and progression are in this form.'));
    await h.locale('zh-CN');assert.ok(doc.body.textContent.includes('已将 AI 推荐的题材基底和推进模式填入当前表单。'));assert.equal(h.calls.length,1);assert.ok(h.unchanged());await h.cleanup();h=null;

    h=await mount('style');await h.flush(()=>button('生成 2-3 套写法推荐').click());await h.flush();const requests=h.calls.length;
    assert.deepEqual(h.calls.find(row=>row[0]==='style'),['style','novel-stable',{provider:'provider-stable',model:'model-stable',temperature:0.3}]);
    await h.locale('en');assert.equal(h.calls.length,requests);assert.equal(h.calls.filter(row=>row[0]==='bind').length,0);assert.ok(doc.body.textContent.includes('模型中文写法理由'));
    await h.flush(()=>button('Set as this novel’s default style').click());await h.flush();assert.deepEqual(h.calls.find(row=>row[0]==='bind'),['bind',{styleProfileId:'style-stable',targetType:'novel',targetId:'novel-stable',priority:1,weight:1,enabled:true}]);assert.ok(doc.body.textContent.includes('The default style is set.'));
    await h.locale('zh-CN');assert.ok(doc.body.textContent.includes('本书默认写法已设置。'));assert.equal(h.calls.filter(row=>row[0]==='bind').length,1);assert.ok(h.unchanged());await h.cleanup();h=null;

    h=await mount('reference');await h.flush(()=>button('用户中文原书二').click());await h.flush(()=>button('短篇').click());const selected=doc.querySelector('[role="radio"][aria-checked="true"]'),short=button('短篇');
    await h.locale('en');assert.ok(doc.querySelector('[role="radio"][aria-checked="true"]')===selected);assert.ok(button('Short story')===short);assert.equal(short.getAttribute('aria-pressed'),'true');assert.ok(button('Continue the original').disabled);assert.equal(h.calls.length,0);
    await h.flush(()=>button('Create a new short story').click());const route=new URL(doc.querySelector('[data-location]').textContent,'http://localhost');assert.equal(route.pathname,'/create');assert.deepEqual(Object.fromEntries(route.searchParams),{referenceMode:'adaptation',bookAnalysisId:'analysis-2',sourceDocumentId:'document-2',referenceTitle:'用户中文原书二',form:'short_story'});assert.deepEqual(h.saved,[['open',false]]);assert.ok(h.unchanged());await h.cleanup();h=null;

    h=await mount('resource');h.control.resourceError=new Error('原始中文接口错误');await h.flush(()=>button('AI 推荐资源组合').click());await h.flush();await h.locale('en');assert.ok(doc.body.textContent.includes('原始中文接口错误'));await h.cleanup();h=null;
    h=await mount('style');h.control.styleError={unknown:true};await h.flush(()=>button('生成 2-3 套写法推荐').click());await h.flush();await h.locale('en');assert.ok(doc.body.textContent.includes('Style recommendations failed.'));await h.locale('zh-CN');assert.ok(doc.body.textContent.includes('写法推荐失败，请稍后再试。'));
  } finally {
    if(h)await h.cleanup();
    for(const reset of restore.reverse())reset();
    dom.window.close();
    if(fs.existsSync(output))fs.unlinkSync(output);
  }
});
