import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath, pathToFileURL} from "node:url";
import {nodeStyles} from "./support/nodeStyles.js";

test("saved director assets keep their identities, evidence and review guards across languages", async t => {
  const client = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(client, "tests", `.director-assets-${process.pid}.mjs`);
  const {JSDOM} = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', {url:"http://localhost/"});
  const restore = [];
  const globals = {window:dom.window, document:dom.window.document, navigator:dom.window.navigator,
    localStorage:dom.window.localStorage, getComputedStyle:dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT:true};
  for (const key of ["HTMLElement", "HTMLFormElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "SVGElement", "DocumentFragment", "Node", "Element", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "MutationObserver"]) globals[key] = dom.window[key];
  if (!dom.window.HTMLElement.prototype.scrollIntoView) dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  if (!dom.window.HTMLElement.prototype.hasPointerCapture) dom.window.HTMLElement.prototype.hasPointerCapture = () => false;
  if (!dom.window.HTMLElement.prototype.releasePointerCapture) dom.window.HTMLElement.prototype.releasePointerCapture = () => {};
  if (!dom.window.ResizeObserver) dom.window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globals.ResizeObserver = dom.window.ResizeObserver;
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
    Object.defineProperty(globalThis, key, {configurable:true, value});
  }
  let h;
  try {
    const {build} = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin:{resolveDir:client, loader:"tsx", contents:`
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {i18n,setLocale} from "./src/i18n";
import {apiClient} from "./src/api/client";
import {previewBook} from "./src/pages/directorNext/workspace/previewBook";
import {StoryDetail} from "./src/pages/directorNext/workspace/assets/StoryDetail";
import {WorldDetail} from "./src/pages/directorNext/workspace/assets/WorldDetail";
import {PlanningOverview} from "./src/pages/directorNext/workspace/assets/PlanningOverview";
import {PlanningDetail} from "./src/pages/directorNext/workspace/PlanningDetail";
import {ReviewDetail} from "./src/pages/directorNext/workspace/ReviewDetail";
import {resolveSavedReview} from "./src/pages/directorNext/workspace/review";
import {ResourceLedger} from "./src/pages/directorNext/workspace/ledgers/ResourceLedger";
import {ForeshadowLedger} from "./src/pages/directorNext/workspace/ledgers/ForeshadowLedger";
import {SourceChapter} from "./src/pages/directorNext/workspace/ledgers/SavedSources";
import {chapterWindow as rawChapterWindow} from "./src/pages/directorNext/workspace/ledgers/model";
import {chapterWindow} from "./src/pages/directorNext/workspace/ledgers/presentation";
import {assetFieldLabel} from "./src/pages/directorNext/workspace/presentation";
import {VolumeEmphasisProvider} from "./src/pages/directorNext/workspace/reading/VolumeSummaryEmphasis";
import {WorldMapView} from "./src/pages/directorNext/workspace/visualizations/WorldMapView";
import {projectSavedWorldVisualization as rawWorld} from "./src/pages/directorNext/workspace/visualizations/worldProjection";
import {projectSavedWorldVisualization} from "./src/pages/directorNext/workspace/visualizations/presentation";
import {canvasState} from "world-canvas-fixture";

export async function mount(kind) {
  await setLocale("zh-CN");
  const selected=[],calls=[];
  const world={id:"world-stable",name:"用户中文世界",source:"novel",summary:"模型中文世界概述",warnings:["外部中文警告"],legacyLayers:{background:"历史中文设定"},structure:{
    profile:{identity:"模型中文身份",coreConflict:"模型中文冲突",tone:"模型中文氛围",themes:["模型中文主题"]},
    forces:[{id:"force-stable",name:"模型中文势力",type:"organization",controlledLocationIds:["gate-stable"]}],
    factions:[],locations:[{id:"gate-stable",name:"模型中文城门",x:17,y:61,controllingForceIds:["force-stable"]},{id:"market-stable",name:"模型中文集市",controllingForceIds:[]}],
    rules:{summary:"模型中文规则",axioms:[{id:"rule-stable",name:"模型中文雷法",summary:"模型中文伤痕",cost:"模型中文代价",boundary:"模型中文边界",enforcement:"模型中文约束"}],taboo:[],sharedConsequences:[]},
    relations:{forceRelations:[],locationControls:[],locationConnections:[{id:"route-stable",sourceLocationId:"gate-stable",targetLocationId:"market-stable",connectionType:"模型中文道路",distanceHint:"半日",narrativeUse:"模型中文封锁"}]}
  }};
  const plan={id:"plan-stable",chapterOrder:2,title:"模型中文章节规划",purpose:"模型中文剧情目标",summary:"模型中文章节概述",exclusiveEvent:"模型中文专属事件",endingState:"模型中文结束状态",taskSheet:"模型中文章节任务",sceneCards:"模型中文场景安排"};
  const volume={id:"volume-stable",sortOrder:1,title:"模型中文分卷",summary:"模型中文冲突转折",mainPromise:"模型中文阅读期待",chapters:[plan],openPayoffs:[]};
  const book={...previewBook,novel:{...previewBook.novel,id:"book-stable"},chapters:[{id:"chapter-stable",order:2,title:"用户中文来源章",content:"用户中文正文"}],
    materials:{...previewBook.materials,world,description:"用户中文故事简介",story:{coreSellingPoint:"模型中文卖点",chapter3Payoff:"模型中文阶段回报",absoluteRedLines:["用户中文边界"]},characters:[{id:"hero-stable",name:"用户中文主角"},{id:"ally-stable",name:"用户中文同伴"}],volumes:[]},
    planning:{volumes:[volume],beatSheets:[],strategyPlan:{readerRewardLadder:"模型中文回报递进",escalationLadder:"模型中文冲突递进"}},
    reviewContextError:undefined,reviewContexts:[{type:"chapter_task_sheet",novelId:"book-stable",runId:"run-stable",controlVersion:9,from:2,to:2,volumeId:"volume-stable",chapterId:"plan-stable"}],
    outlineBinding:{plannedPayoffs:[{nodeId:"planned-stable",title:"模型中文计划伏笔",state:"unlinked",setupDescription:"模型中文埋设方向",payoffDescription:"模型中文兑现方向",setupChapterOrders:[2],payoffChapterOrders:[5,8]}]}};
  const baseResource={novelId:"book-stable",holderCharacterId:"hero-stable",holderCharacterName:"用户中文主角",ownerName:"用户中文同伴",summary:"模型中文资源说明",constraints:["模型中文使用限制"],sourceRefs:[{refLabel:"用户中文来源",chapterId:"chapter-stable"}],evidence:[{summary:"模型中文证据",chapterId:"chapter-stable"}],riskSignals:[],readerKnows:true,holderKnows:false,introducedChapterId:"chapter-stable",introducedChapterOrder:2,expectedUseStartChapterOrder:5,expectedUseEndChapterOrder:8};
  const resources=[{...baseResource,id:"used-stable",name:"模型中文旧信物",status:"consumed",narrativeFunction:"key"},{...baseResource,id:"unknown-stable",name:"模型中文未知资源",status:"future_status",narrativeFunction:"future_function"},{...baseResource,id:"foreign-stable",novelId:"other-book",name:"外书资源",status:"available",narrativeFunction:"tool"}];
  const data={novelId:"book-stable",resources,resourceEvents:[{id:"event-stable",resourceId:"used-stable",eventType:"future_event",summary:"模型中文变化",evidence:["模型中文变化证据"],chapterId:"chapter-stable"}],pendingResources:[{id:"proposal-stable",summary:"模型中文待核对",validationNotes:["模型中文核对理由"],evidence:["模型中文候选证据"],chapterId:"chapter-stable"}],warnings:[]};
  const payoffs=[{id:"payoff-stable",novelId:"book-stable",title:"模型中文刀的来历",summary:"模型中文伏笔",currentStatus:"pending_payoff",targetStartChapterOrder:5,targetEndChapterOrder:8,setupChapterId:"chapter-stable",firstSeenChapterOrder:2,sourceRefs:[],evidence:[{summary:"模型中文刀纹证据",chapterId:"chapter-stable"}],riskSignals:[]},{id:"foreign-payoff",novelId:"other-book",title:"外书伏笔",currentStatus:"pending_payoff"}];
  const baseline=JSON.stringify({book,data,payoffs}),projection=projectSavedWorldVisualization(world),raw=rawWorld(world);
  let review=resolveSavedReview(book,new URLSearchParams("review=chapter_task_sheet"));
  apiClient.defaults.adapter=async config=>{calls.push({url:config.url,method:config.method,body:config.data&&JSON.parse(config.data)});if(!config.url.endsWith("/volume-summary-emphasis"))throw new Error("Unexpected request: "+config.url);return{config,status:200,statusText:"OK",headers:{},data:{success:true,data:[{id:"volume-stable",summary:volume.summary,conflict:"冲突",turn:"转折"}]}};};
  const cache=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity,gcTime:Infinity},mutations:{retry:false}}});
  const root=createRoot(document.getElementById("root"));
  const body=()=>kind==="story"?<StoryDetail materials={book.materials}/>:kind==="world"?<WorldDetail world={world}/>:kind==="overview"?<VolumeEmphasisProvider book={book}><PlanningOverview book={book} onSelect={value=>selected.push(value)}/></VolumeEmphasisProvider>:kind==="planning"?<PlanningDetail book={book} selected={{kind:"plan",id:"plan-stable"}} onSelect={value=>selected.push(value)}/>:kind==="review"?<ReviewDetail book={book} review={review} readingDisplay={{fontSize:17,font:"default"}} onReadingDisplayChange={()=>{}}/>:kind==="resource"?<ResourceLedger book={book} data={data} characterId="hero-stable" onSelect={value=>selected.push(value)}/>:kind==="payoff"?<ForeshadowLedger book={book} items={payoffs} onSelect={value=>selected.push(value)}/>:kind==="sources"?<><SourceChapter book={book} source={{chapterId:"deleted-stable",chapterOrder:2}} onSelect={value=>selected.push(value)}/><SourceChapter book={book} source={{chapterOrder:2}} onSelect={value=>selected.push(value)}/><SourceChapter book={{...book,chapters:[...book.chapters,{id:"duplicate-stable",order:2,title:"重复章"}]}} source={{chapterOrder:2}} onSelect={value=>selected.push(value)}/></>:<WorldMapView book={book} onOpenWorld={()=>selected.push({kind:"world"})}/>;
  const render=()=>root.render(<QueryClientProvider client={cache}>{body()}</QueryClientProvider>);
  const flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,20));});
  await flush(render);await flush();
  return {book,data,selected,calls,raw,projection,canvas:canvasState,review:()=>review,
    copy:(key,ns="directorNext")=>i18n.t(key,{ns}),flush,locale:value=>flush(()=>setLocale(value)),
    ranges:()=>[chapterWindow(),chapterWindow(5),chapterWindow(null,8),chapterWindow(5,5),chapterWindow(5,8)],
    rawRanges:()=>[rawChapterWindow(),rawChapterWindow(5),rawChapterWindow(null,8),rawChapterWindow(5,5),rawChapterWindow(5,8)],
    unknownField:()=>assetFieldLabel("用户自定字段"),
    reviewFor:patch=>resolveSavedReview({...book,...patch},new URLSearchParams("review=chapter_task_sheet")),
    showReview:value=>flush(()=>{review=value;render();}),
    unchanged:()=>baseline===JSON.stringify({book,data,payoffs}),
    cleanup:async()=>{await flush(()=>root.unmount());cache.clear();await setLocale("zh-CN");}
  };
}
`}, bundle:true, platform:"node", format:"esm", packages:"external", jsx:"automatic",
      alias:{"@":path.join(client,"src")}, define:{"import.meta.env":"{}"}, outfile:output,
      logLevel:"silent", plugins:[nodeStyles, {name:"world-canvas-boundary",setup(builder) {
        builder.onResolve({filter:/^react(?:\/jsx-runtime)?$/}, args => ({path:args.path,external:true}));
        builder.onResolve({filter:/WorldGraphCanvas$|^world-canvas-fixture$/}, () => ({path:"canvas",namespace:"fixture"}));
        builder.onResolve({filter:/^@\/components\/common\/SelectControl$/}, () => ({path:"select",namespace:"fixture"}));
        builder.onLoad({filter:/.*/,namespace:"fixture"}, ({path:fixture}) => ({loader:"jsx",contents:fixture === "canvas"
          ? 'import React from "react";export const canvasState={props:null};export default function Canvas(props){canvasState.props=props;return <div data-canvas={props.layout??"faction"}>{props.title}</div>;}'
          : 'import React from "react";export default function Select(props){return <select {...props}/>;}'}));
      }}]});
    const {mount} = await import(pathToFileURL(output).href);
    const text = () => document.getElementById("root").textContent;
    const button = label => {const found = [...document.querySelectorAll("button")].find(node => node.textContent === label);assert.ok(found, label);return found;};
    const click = node => h.flush(() => node.click());
    const statusPill = value => {const found = document.querySelector(`button[data-status-filter="${value}"]`);assert.ok(found, value);return found;};
    const selectOption = async (trigger, label) => {
      await h.flush(() => { trigger.focus(); trigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", {key:"Enter",bubbles:true})); });
      const option = [...document.querySelectorAll('[role="option"]')].find(el => el.textContent.trim() === label);
      assert.ok(option, label);
      await click(option);
    };
    const input = (node,value) => h.flush(() => {Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(node,value);node.dispatchEvent(new Event("input",{bubbles:true}));});
    const close = async () => {assert.ok(h.unchanged(), "readers cannot mutate saved creative content");await h.cleanup();h=null;};
    const run = (name,body) => t.test(name,async () => {
      try {await body();} finally {if(h){await h.cleanup();h=null;}}
    });

    await run("story and world field rows retain DOM identity and expanded sections", async () => {
      for (const kind of ["story","world"]) {
        h = await mount(kind);
        const row = document.querySelector("dl > div"), beforeLabel = row.querySelector("dt").textContent;
        const rawValue = row.querySelector("dd").textContent, section = document.querySelector("details");
        section.open=true;
        await h.locale("en");
        assert.equal(document.querySelector("dl > div"),row);
        assert.notEqual(row.querySelector("dt").textContent,beforeLabel);
        assert.equal(row.querySelector("dd").textContent,rawValue);
        assert.equal(document.querySelector("details"),section);assert.equal(section.open,true);
        assert.equal(h.unknownField(),"用户自定字段");assert.equal(h.calls.length,0);
        if(kind==="world")for(const raw of ["外部中文警告","历史中文设定","模型中文雷法","模型中文代价","模型中文城门"])assert.ok(text().includes(raw),raw);
        await close();
      }
    });
    await run("volume highlights and source callbacks survive a language change without another request", async () => {
      h=await mount("overview");
      assert.deepEqual(h.calls.map(row=>row.body),[{volumeIds:["volume-stable"]}]);
      const highlight=document.querySelector("strong"), section=document.querySelector("details");
      assert.equal(highlight.textContent,"冲突转折");section.open=true;
      const keys=[...document.querySelectorAll("li")];
      await h.locale("en");
      assert.equal(document.querySelector("strong"),highlight);assert.equal(section.open,true);
      assert.deepEqual([...document.querySelectorAll("li")],keys);assert.equal(h.calls.length,1);
      await click(button("模型中文分卷"));assert.deepEqual(h.selected,[{kind:"volume",id:"volume-stable"}]);
      assert.ok(text().includes("模型中文阅读期待"));await close();
      h=await mount("planning");const row=document.querySelector("dl > div");await h.locale("en");
      assert.equal(document.querySelector("dl > div"),row);assert.ok(text().includes("模型中文剧情目标"));
      await click(button("模型中文分卷"));assert.deepEqual(h.selected,[{kind:"volume",id:"volume-stable"}]);await close();
    });
    await run("saved review descriptors translate the same object while keeping authorization fields", async () => {
      h=await mount("review");const ready=h.review();assert.equal(ready.ready,true);
      assert.equal(ready.runId,"run-stable");assert.equal(ready.controlVersion,9);
      const rawLabel=ready.label, heading=document.querySelector("h2");
      await h.locale("en");assert.equal(document.querySelector("h2"),heading);assert.notEqual(heading.textContent,rawLabel);
      assert.equal(h.review(),ready);assert.equal(ready.label,rawLabel);assert.ok(text().includes("模型中文章节任务"));
      const context={...h.book.reviewContexts[0]};
      for(const [taskSheet,sceneCards,fragment] of [["","模型中文场景安排","saved task"],["模型中文章节任务","","saved scene plan"],["","","saved task and scene plan"]]) {
        const chapter={...h.book.planning.volumes[0].chapters[0],taskSheet,sceneCards};
        const missing=h.reviewFor({planning:{...h.book.planning,volumes:[{...h.book.planning.volumes[0],chapters:[chapter]}]}});
        assert.equal(missing.ready,false);assert.equal(missing.canRegenerate,true);assert.equal(missing.runId,context.runId);assert.equal(missing.controlVersion,context.controlVersion);
        const rawError=missing.error;await h.showReview(missing);assert.ok(document.querySelector('[role="alert"]').textContent.includes(fragment));
        await h.locale("zh-CN");assert.equal(document.querySelector('[role="alert"]').textContent,rawError);await h.locale("en");
      }
      const notice=h.reviewFor({reviewContexts:[]});await h.showReview(notice);
      assert.ok(document.querySelector('[role="status"]'));assert.equal(document.querySelector('[role="alert"]'),null);assert.equal(notice.ready,false);
      const diagnostic="无法定位完整的本阶段结果，请重新读取本书或返回导演台查看确认入口。";
      const external=h.reviewFor({reviewContextError:diagnostic});await h.showReview(external);
      assert.equal(external.errorUiMessage,undefined);assert.equal(document.querySelector('[role="alert"]').textContent,diagnostic);
      for(const contexts of [[{...context,novelId:"other-book"}],[context,context]])assert.equal(h.reviewFor({reviewContexts:contexts}).ready,false);
      assert.equal(h.calls.length,0);await close();
    });
    await run("inventory preserves filter values, expanded evidence and unknown codes", async () => {
      h=await mount("resource");const character=document.querySelector('[role="combobox"]');
      assert.ok(character.textContent.includes("用户中文主角"));assert.ok(!text().includes("外书资源"));
      for(const fallback of ["状态待核对","用途待补充","资源变动","模型中文候选证据"])assert.ok(text().includes(fallback),fallback);
      for(const raw of ["future_status","future_function","future_event"])assert.ok(!text().includes(raw),raw);
      const consumedPill=statusPill("consumed");await click(consumedPill);const evidence=document.querySelector("section details");evidence.open=true;
      await h.locale("en");assert.equal(statusPill("consumed"),consumedPill);assert.equal(consumedPill.getAttribute("aria-pressed"),"true");
      assert.equal(document.querySelector('[role="combobox"]'),character);assert.ok(character.textContent.includes("用户中文主角"));
      assert.equal(document.querySelector("section details"),evidence);assert.equal(evidence.open,true);
      assert.ok(text().includes("Consumed"));assert.ok(text().includes("Key item"));assert.ok(text().includes("模型中文证据"));
      assert.ok(!text().includes("模型中文未知资源"));assert.ok(text().includes("模型中文待核对"));
      await click([...document.querySelectorAll("button")].find(node=>node.textContent.includes("用户中文来源章")));
      assert.deepEqual(h.selected,[{kind:"chapter",id:"chapter-stable"}]);
      await selectOption(character,"用户中文同伴");assert.deepEqual(h.selected.at(-1),{kind:"character_resources",id:"ally-stable"});
      await click(statusPill("all"));
      for(const fallback of ["Status needs review","Purpose not specified","Resource change"])assert.ok(text().includes(fallback),fallback);
      for(const raw of ["future_status","future_function","future_event"])assert.ok(!text().includes(raw),raw);
      assert.deepEqual(h.ranges(),["No chapter range specified","From chapter 5","Through chapter 8","Chapter 5","Chapters 5–8"]);
      assert.deepEqual(h.rawRanges(),["未指定章节范围","第 5 章起","截至第 8 章","第 5 章","第 5—8 章"]);
      assert.equal(h.calls.length,0);await close();
    });
    await run("foreshadow plans stay separate from saved ledger rows during filtering", async () => {
      h=await mount("payoff");const pendingPill=statusPill("pending_payoff");await click(pendingPill);
      const evidence=document.querySelector("details");evidence.open=true;await h.locale("en");
      assert.equal(statusPill("pending_payoff"),pendingPill);assert.equal(pendingPill.getAttribute("aria-pressed"),"true");
      assert.equal(document.querySelector("details"),evidence);assert.equal(evidence.open,true);
      for(const raw of ["模型中文计划伏笔","模型中文刀的来历","模型中文刀纹证据"])assert.ok(text().includes(raw),raw);
      assert.ok(!text().includes("外书伏笔"));assert.ok(text().includes("Payoff pending"));
      await click(statusPill("paid_off"));assert.ok(text().includes("模型中文计划伏笔"));assert.ok(!text().includes("模型中文刀的来历"));await close();
    });
    await run("unavailable source IDs and duplicate chapter orders never create guessed links", async () => {
      h=await mount("sources");assert.equal(document.querySelectorAll("button").length,1);
      const link=document.querySelector("button");await h.locale("en");assert.equal(document.querySelector("button"),link);
      assert.equal(document.querySelectorAll("button").length,1);await click(link);
      assert.deepEqual(h.selected,[{kind:"chapter",id:"chapter-stable"}]);assert.ok(text().includes("unavailable"));await close();
    });
    await run("world map keeps graph references and refreshes localized rule search", async () => {
      h=await mount("map");const canvas=document.querySelector("[data-canvas]"), props=h.canvas.props;
      assert.equal(canvas.getAttribute("data-canvas"),"map");
      assert.equal(props.nodes[0].id,"gate-stable");assert.equal(props.nodes[0].x,17);
      assert.deepEqual(h.projection.geographyMap,h.raw.geographyMap);assert.deepEqual(h.projection.factionGraph,h.raw.factionGraph);
      assert.ok(h.raw.powerTree[0].description.includes("代价："));
      await h.locale("en");assert.equal(document.querySelector("[data-canvas]"),canvas);
      assert.equal(h.canvas.props.nodes,props.nodes);assert.equal(h.canvas.props.edges,props.edges);
      await click(button(h.copy("presentation.powerSystem","worlds")));
      const row=[...document.querySelectorAll(".text-primary")].find(node=>node.textContent==="模型中文雷法").parentElement;
      assert.ok(row.textContent.includes("Cost: 模型中文代价"));
      await h.locale("zh-CN");assert.equal([...document.querySelectorAll(".text-primary")].find(node=>node.textContent==="模型中文雷法").parentElement,row);
      assert.ok(row.textContent.includes("代价：模型中文代价"));
      const search=document.querySelector("input");await input(search,"Cost");assert.ok(!text().includes("模型中文雷法"));
      await h.locale("en");assert.equal(document.querySelector("input"),search);assert.equal(search.value,"Cost");
      assert.ok(text().includes("模型中文雷法"));assert.ok(h.projection.powerTree[0].description.includes("Boundary: 模型中文边界"));
      assert.equal(h.calls.length,0);await close();
    });
  } finally {
    if(h)await h.cleanup();restore.reverse().forEach(reset=>reset());dom.window.close();
    if(fs.existsSync(output))fs.unlinkSync(output);
  }
});
