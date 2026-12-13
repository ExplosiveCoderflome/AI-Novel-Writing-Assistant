import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import {nodeStyles} from "./support/nodeStyles.js";
import {serializeCreationFlowMessages} from "../src/pages/promptWorkbench/creationFlow/templateContent.ts";

test("creation-flow clipboard serialization preserves source content, role fallbacks and exact newlines",()=>{
  const messages=[{role:"system",content:"原始中文规则〈主角〉"},{role:"user",content:"用户中文输入\n【原始标题】"},{role:"future_role",content:"Unknown role content"}];
  const before=structuredClone(messages);
  assert.equal(serializeCreationFlowMessages(messages),"【系统指令】\n原始中文规则〈主角〉\n\n【任务输入】\n用户中文输入\n【原始标题】\n\n【future_role】\nUnknown role content");
  assert.deepEqual(messages,before);assert.equal(serializeCreationFlowMessages([]),"");
});

test("creation maps, tours, readers and searches preserve their source identities across languages",async t=>{
  const client=fileURLToPath(new URL("..",import.meta.url)),output=path.join(client,"tests",`.creation-flow-i18n-${process.pid}.mjs`);
  const{JSDOM}=createRequire(new URL("../../site/package.json",import.meta.url))("jsdom");
  const dom=new JSDOM('<main></main>',{url:"http://localhost/"}),restore=[];
  Object.defineProperty(dom.window.navigator,"language",{configurable:true,value:"zh-CN"});
  Object.defineProperty(dom.window.navigator,"languages",{configurable:true,value:["zh-CN"]});
  dom.window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
  const clipboard=[];Object.defineProperty(dom.window.navigator,"clipboard",{value:{writeText:async value=>clipboard.push(value)}});
  const globals={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,localStorage:dom.window.localStorage,IS_REACT_ACT_ENVIRONMENT:true,
    ResizeObserver:class{observe(){}disconnect(){}},IntersectionObserver:class{observe(){}disconnect(){}},requestAnimationFrame:fn=>{fn();return 1;},cancelAnimationFrame(){}};
  for(const key of ["HTMLElement","HTMLButtonElement","HTMLInputElement","HTMLTextAreaElement","HTMLSelectElement","Node","Element","Event","CustomEvent","MutationObserver"])globals[key]=dom.window[key];
  for(const[key,value]of Object.entries(globals)){const old=Object.getOwnPropertyDescriptor(globalThis,key);restore.push(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);Object.defineProperty(globalThis,key,{configurable:true,value});}
  let h;
  try{
    const{build}=createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin:{resolveDir:client,loader:"tsx",contents:`
import React,{act}from"react";import{createRoot}from"react-dom/client";import{QueryClient,QueryClientProvider}from"@tanstack/react-query";
import{i18n,setLocale}from"./src/i18n";import{apiClient}from"./src/api/client";import{queryKeys}from"./src/api/queryKeys";
import{BookOverview}from"./src/pages/promptWorkbench/creationFlow/BookOverview";import{PromptAtlas}from"./src/pages/promptWorkbench/creationFlow/atlas/PromptAtlas";
import{stages,stageSteps,locateFlowStep}from"./src/pages/promptWorkbench/creationFlow/flowDefinition";import{atlasScopes,relatedAtlasLocation}from"./src/pages/promptWorkbench/creationFlow/atlas/atlasTopics";
import{indexAtlasPrompts}from"./src/pages/promptWorkbench/creationFlow/atlas/atlasIndex";import{stepPromptRelations}from"./src/pages/promptWorkbench/creationFlow/atlas/stepPromptRelations";
import{layoutBookMap}from"./src/pages/promptWorkbench/creationFlow/overview/bookMapLayout";import{tourStops,tourPlayback,closedTour}from"./src/pages/promptWorkbench/creationFlow/overview/tourPlayback";
import * as display from"./src/pages/promptWorkbench/creationFlow/presentation";import{flowState}from"flow-fixture";
export{setLocale};
const rawBaseline=JSON.stringify({stages,atlasScopes,stepPromptRelations,tourStops});
export function survey(){return [
 ...stages.flatMap(stage=>[display.flowStageText(stage),display.flowStageText(stage,"description"),...stageSteps(stage).flatMap(step=>[...["title","artifact","input","output"].map(field=>display.flowStepText(step,field)),...(step.templates??[]).map(([key,title])=>display.flowTemplateTitle(step,key,title))]),...(stage.branches??[]).map(branch=>display.flowBranchLabel(branch.steps[0].id,branch.label))]),
 ...atlasScopes.flatMap(scope=>[display.atlasScopeTitle(scope),...scope.topics.flatMap(topic=>[display.atlasTopicText(topic),display.atlasTopicText(topic,"description"),...topic.prompts.map(([id,title])=>display.atlasPromptTitleById(id,title))])])
];}
export function rawSurvey(){return [
 ...stages.flatMap(stage=>[stage.title,stage.description,...stageSteps(stage).flatMap(step=>[step.title,step.artifact,step.input,step.output,...(step.templates??[]).map(([,title])=>title)]),...(stage.branches??[]).map(branch=>branch.label)]),
 ...atlasScopes.flatMap(scope=>[scope.title,...scope.topics.flatMap(topic=>[topic.title,topic.description,...topic.prompts.map(([,title])=>title)])])
];}
export function modelSnapshot(){return JSON.stringify({stages,atlasScopes,stepPromptRelations,tourStops,layouts:[layoutBookMap(stages,false),layoutBookMap(stages,true)].map(layout=>({stations:layout.stations,links:layout.links,sections:layout.sections,bounds:layout.bounds,routeBounds:layout.routeBounds,promptLinks:layout.promptLinks})),locations:stages.flatMap(stage=>stageSteps(stage).map(step=>relatedAtlasLocation(stage.id,step.id)))});}
export function unknownLabels(){return [display.flowStepText({id:"constructor",title:"用户中文步骤"}),display.atlasPromptTitleById("unknown.prompt","用户中文提示词"),display.atlasTopicTitleById("toString","用户中文主题"),display.flowBranchLabel("__proto__","用户中文分支"),display.presentPromptRole("future_role")];}
export function returns(){return [false,true].flatMap(expanded=>layoutBookMap(stages,expanded).links.filter(link=>link.kind==="return").map(link=>({source:link.source,target:link.target,raw:link.label,label:display.flowRouteLabel(link)})));}
export function playback(){return tourPlayback(tourPlayback(closedTour,"toggle"),{seek:5});}
export function rawUnchanged(){return rawBaseline===JSON.stringify({stages,atlasScopes,stepPromptRelations,tourStops});}
export async function mount(kind){await setLocale("zh-CN");flowState.reset();const calls=[],selected=[];
const messages=[{role:"system",content:"原始中文规则〈主角〉"},{role:"user",content:"用户中文输入\\n【原始标题】"},{role:"future_role",content:"Unknown role content"}];
const catalog=[{id:"novel.director.idea_inspiration",key:"novel.director.idea_inspiration@1.0.0",version:"1.0.0",outputType:"text",shortDescription:"服务端中文用途"},{id:"novel.director.idea_inspiration",key:"novel.director.idea_inspiration@2.0.0",version:"2.0.0",outputType:"text",shortDescription:"服务端中文用途"},{id:"novel.director.idea_constellation_options",key:"novel.director.idea_constellation_options@1.0.0",version:"1.0.0",outputType:"json",shortDescription:"另一服务端中文用途"}];
const baseline=JSON.stringify({messages,catalog});apiClient.defaults.adapter=async config=>{calls.push({url:config.url,method:config.method,body:config.data});if(!config.url.startsWith("/prompt-workbench/creation-flow/templates/"))throw new Error("Unexpected request: "+config.url);const key=decodeURIComponent(config.url.split("/").at(-1));return{config,status:200,statusText:"OK",headers:{},data:{success:true,data:{id:"novel.director.idea_inspiration",version:key.includes("1.0.0")?"1.0.0":"2.0.0",messages}}};};
const cache=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity,staleTime:Infinity},mutations:{retry:false}}});cache.setQueryData(queryKeys.promptWorkbench.catalog(JSON.stringify({keyword:""})),{success:true,data:catalog});
const root=createRoot(document.querySelector("main")),open=value=>selected.push(value),enter=stage=>selected.push({stage:stage.id}),atlas=value=>selected.push(value);
const flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,20));});
await flush(()=>root.render(<QueryClientProvider client={cache}>{kind==="book"?<BookOverview enter={enter} onOpenCatalog={open} openAtlas={atlas}/>:<PromptAtlas initial={{scope:"opening",topic:"ideas"}} back={()=>selected.push({back:true})} onOpenCatalog={open}/>}</QueryClientProvider>));await flush();
return{calls,selected,messages,catalog,graphs:flowState.graphs,camera:flowState.camera,flush,locale:value=>flush(()=>setLocale(value)),copy:key=>i18n.t(key,{ns:"promptWorkbench"}),pan:()=>{flowState.view={x:-432,y:157,zoom:0.93};},view:()=>({...flowState.view}),keys:()=>cache.getQueryCache().getAll().map(query=>JSON.stringify(query.queryKey)),unchanged:()=>baseline===JSON.stringify({messages,catalog})&&rawUnchanged(),cleanup:async()=>{await flush(()=>root.unmount());cache.clear();await setLocale("zh-CN");}};
}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(client,"src")},define:{"import.meta.env":"{}"},outfile:output,logLevel:"silent",plugins:[nodeStyles,{name:"react-flow-rendering-boundary",setup(builder){
      builder.onResolve({filter:/^react(?:\/jsx-runtime)?$/},args=>({path:args.path,external:true}));
      builder.onResolve({filter:/^@xyflow\/react$|^flow-fixture$/},()=>({path:"flow",namespace:"fixture"}));
      builder.onLoad({filter:/.*/,namespace:"fixture"},()=>({loader:"jsx",contents:`
import React from"react";
export const flowState={graphs:new Map(),camera:[],view:{x:0,y:0,zoom:1},reset(){this.graphs.clear();this.camera.length=0;this.view={x:0,y:0,zoom:1};}};
const store={getState:()=>({width:1400,height:800,transform:[flowState.view.x,flowState.view.y,flowState.view.zoom],domNode:null})};
const api={viewportInitialized:true,getViewport:()=>({...flowState.view}),setViewport:async view=>{flowState.camera.push({viewport:view});flowState.view={...view};},setCenter:async(x,y,options)=>{flowState.camera.push({center:[x,y],options});},zoomIn:async()=>{},zoomOut:async()=>{},fitBounds:async()=>{},getNodes:()=>[],getNodesBounds:()=>({x:0,y:0,width:800,height:300})};
export const Position={Left:"left",Right:"right",Top:"top",Bottom:"bottom"},MarkerType={ArrowClosed:"arrow"},BackgroundVariant={Cross:"cross"};
export const useStore=selector=>selector(store.getState()),useStoreApi=()=>store,useReactFlow=()=>api,useNodesInitialized=()=>true,getViewportForBounds=()=>({x:0,y:0,zoom:0.5});
export function ReactFlow(props){const name=props.id??(props.nodes.some(node=>node.type==="cover")?"book":"stage");flowState.graphs.set(name,props);return <div data-graph={name}>{props.nodes.map(node=>{const Component=props.nodeTypes[node.type];return <Component key={node.id} id={node.id} data={node.data}/>;})}{props.edges.map(edge=>{const Component=props.edgeTypes?.[edge.type];return <div key={edge.id} data-edge-id={edge.id} aria-label={edge.ariaLabel}><svg>{Component?<Component {...edge} sourceX={0} sourceY={0} targetX={100} targetY={100}/>:null}</svg></div>;})}{props.children}</div>;}
export const Handle=()=>null,Controls=()=>null,Background=()=>null;
export function BaseEdge({label}){return label?<text data-edge-label>{label}</text>:null;}
export function Panel({children}){return <div>{children}</div>;}
`}));
    }}]});
    const module=await import(pathToFileURL(output).href),text=()=>document.querySelector("main").textContent;
    const click=node=>{assert.ok(node);return h.flush(()=>node.click());};
    const type=(node,value)=>h.flush(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(node,value);node.dispatchEvent(new Event("input",{bubbles:true}));});
    const run=(name,body)=>t.test(name,async()=>{try{await body();if(h)assert.ok(h.unchanged());}finally{if(h){await h.cleanup();h=null;}await module.setLocale("zh-CN");}});
    await run("all official display records translate while pure models and return routes retain their contracts",async()=>{
      assert.deepEqual(module.survey(),module.rawSurvey());const before=module.modelSnapshot(),playback=module.playback();
      await module.setLocale("en");assert.ok(module.survey().every(value=>typeof value==="string"&&!/\p{Script=Han}/u.test(value)));
      assert.equal(module.modelSnapshot(),before);assert.deepEqual(module.playback(),playback);assert.ok(module.rawUnchanged());
      assert.deepEqual(module.unknownLabels(),["用户中文步骤","用户中文提示词","用户中文主题","用户中文分支","future_role"]);
      for(const route of module.returns())assert.equal(route.label,route.target==="mission"?"Prepare the next chapter":"Plan the next volume");
      await module.setLocale("zh-CN");for(const route of module.returns())assert.equal(route.label,route.raw);
    });
    await run("the overview retains collapsed branches, tour progress, graph nodes and camera position",async()=>{
      h=await module.mount("book");await click(document.querySelector(".atlas-branches"));assert.equal(document.querySelector(".atlas-branches").getAttribute("aria-pressed"),"false");
      await click(document.querySelector(".atlas-play"));const seek=document.querySelector(".tour-seek");await type(seek,"5");
      assert.equal(seek.value,"5");const before=h.graphs.get("book"),cover=document.querySelector(".book-map-cover"),cameraCount=h.camera.length;
      h.pan();const view=h.view();await h.locale("en");
      assert.equal(document.querySelector(".tour-seek"),seek);assert.equal(seek.value,"5");assert.equal(document.querySelector(".book-map-cover"),cover);
      assert.equal(document.querySelector(".atlas-branches").getAttribute("aria-pressed"),"false");
      assert.equal(h.graphs.get("book").nodes,before.nodes);assert.notEqual(h.graphs.get("book").edges,before.edges);
      assert.deepEqual(h.graphs.get("book").edges.map(({ariaLabel,...edge})=>edge),before.edges.map(({ariaLabel,...edge})=>edge));
      assert.equal(h.camera.length,cameraCount);assert.deepEqual(h.view(),view);assert.ok(!/\p{Script=Han}/u.test(cover.textContent));
      assert.ok(!/\p{Script=Han}/u.test(document.querySelector('[data-graph="book"]').textContent));
      assert.ok(h.graphs.get("book").edges.every(edge=>!/\p{Script=Han}/u.test(edge.ariaLabel)));assert.equal(h.calls.length,0);
    });
    await run("atlas search refreshes translated names without rebuilding layout or clearing its input",async()=>{
      h=await module.mount("atlas");const search=document.querySelector('input[type="search"]');await h.flush(()=>search.focus());await type(search,"Generate");
      assert.ok(document.querySelector('.atlas-results [role="status"]'));const before=h.graphs.get("prompt-atlas-index"),cameraCount=h.camera.length;
      h.pan();const view=h.view();await h.locale("en");
      assert.equal(document.querySelector('input[type="search"]'),search);assert.equal(search.value,"Generate");assert.equal(document.activeElement,search);
      assert.ok(document.querySelector(".atlas-results button"));assert.equal(h.graphs.get("prompt-atlas-index").nodes,before.nodes);
      assert.ok(!/\p{Script=Han}/u.test(document.querySelector('[data-graph="prompt-atlas-index"]').textContent));
      assert.equal(h.camera.length,cameraCount);assert.deepEqual(h.view(),view);assert.equal(h.calls.length,0);
      await click(document.querySelector(".atlas-results button"));assert.equal(search.value,"");assert.equal(document.querySelector(".flow-reader code").textContent,"novel.director.idea_inspiration");
    });
    await run("reading versions, focus, original prompt text and clipboard contents survive language changes",async()=>{
      h=await module.mount("atlas");await click(document.querySelector('[data-prompt-id="novel.director.idea_inspiration"]'));await h.flush();
      assert.equal(h.calls.length,1);const version=document.querySelector(".atlas-version select");assert.equal(version.value,"novel.director.idea_inspiration@2.0.0");
      await h.flush(()=>{version.value="novel.director.idea_inspiration@1.0.0";version.dispatchEvent(new Event("change",{bubbles:true}));});await h.flush();
      assert.equal(h.calls.length,2);const heading=document.querySelector(".reader-paper h2"),prose=document.querySelector(".reader-prose"),keys=h.keys();
      await h.flush(()=>version.focus());await h.locale("en");assert.equal(document.querySelector(".atlas-version select"),version);assert.equal(version.value,"novel.director.idea_inspiration@1.0.0");
      assert.equal(document.querySelector(".reader-paper h2"),heading);assert.equal(document.activeElement,version);assert.equal(document.querySelector(".reader-prose"),prose);
      assert.equal(prose.textContent,"原始中文规则〈主角〉");assert.ok(document.querySelector(".reader-message h4").textContent.includes("System instructions"));
      assert.equal(h.calls.length,2);assert.deepEqual(h.keys(),keys);await click(document.querySelector(".reader-copy"));
      assert.equal(clipboard.at(-1),serializeCreationFlowMessages(h.messages));assert.equal(document.querySelector(".reader-copy").textContent,"Copied");
      await h.locale("zh-CN");assert.equal(document.querySelector(".reader-copy").textContent,"已复制");assert.equal(h.calls.length,2);
      await click(document.querySelector(".reader-copy"));assert.equal(clipboard.at(-1),clipboard.at(-2));
      await click(document.querySelector(".reader-note button"));assert.deepEqual(h.selected,[{id:"novel.director.idea_inspiration",version:"1.0.0"}]);
    });
  }finally{if(h)await h.cleanup();restore.reverse().forEach(reset=>reset());dom.window.close();if(fs.existsSync(output))fs.unlinkSync(output);}
});
