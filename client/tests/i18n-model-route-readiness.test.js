import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import {nodeStyles} from "./support/nodeStyles.js";
import {formatConnectivityStatus,formatStructuredStatus,buildRouteSavePayload,isSameRouteDraft,parseMaxTokens,parseStructuredRetryCount,resolveConnectivityState} from "../src/pages/settings/modelRoutes.utils.ts";
import {
  buildHealthCooldownPayload,
  buildRouteFallbackSavePayload,
  buildStructuredOverridesPatch,
  moveArrayItem,
  routeFallbackDraftHasErrors,
  structuredOverrideToDraft,
  validateHealthCooldownDraft,
} from "../src/pages/settings/models/routes/fallbackConfig.utils.ts";

test("native route formatting and payload rules retain diagnostics, zero latency, retry bounds and protocol values",()=>{
  assert.equal(formatConnectivityStatus(),"尚未检测生效路由。");assert.equal(formatStructuredStatus(null),"结构化诊断：未执行");
  assert.equal(formatConnectivityStatus({provider:"服务商",model:"model",plain:{ok:true,latency:0},structured:null}),"服务商 / model · 普通连通正常 · 0ms · 结构化诊断：未执行");
  assert.equal(formatStructuredStatus({ok:true,requestProtocol:null,strategy:null,reasoningForcedOff:true}),"结构化正常 · auto · prompt_json · 会关闭 thinking");
  assert.equal(formatStructuredStatus({ok:false,errorCategory:"future_category",error:"外部中文诊断"}),"结构化异常 · future_category · 外部中文诊断");
  assert.equal(formatStructuredStatus({ok:false,errorCategory:null,error:""}),"结构化异常 · unknown · ");
  assert.equal(resolveConnectivityState({plain:{ok:true},structured:{ok:false}},false),"failed");assert.equal(resolveConnectivityState(undefined,true),"checking");
  assert.deepEqual([-2,0,2.9,9,NaN].map(value=>parseStructuredRetryCount(String(value))),[0,0,2,3,1]);
  const draft={provider:"deepseek",model:" 用户模型 ",temperature:"0.3",maxTokens:"9000",requestProtocol:"anthropic",structuredResponseFormat:"prompt_json"};
  assert.deepEqual(buildRouteSavePayload("planner",draft),{taskType:"planner",provider:"deepseek",model:" 用户模型 ",temperature:0.3,maxTokens:9000,requestProtocol:"anthropic",structuredResponseFormat:"prompt_json",reasoningEffort:null});
  assert.equal(parseMaxTokens("9000.8"),undefined);
  assert.equal(parseMaxTokens("9000"),9000);
  assert.equal(isSameRouteDraft(draft,{...buildRouteSavePayload("planner",draft),model:"用户模型"}),true);
  assert.equal(isSameRouteDraft({...draft,maxTokens:""},{...buildRouteSavePayload("planner",draft),model:"用户模型",maxTokens:null}),true);
  assert.equal(buildRouteSavePayload("planner",{...draft,temperature:""},0.3).temperature,0.3);
  assert.equal(isSameRouteDraft({...draft,temperature:""},{taskType:"planner",provider:"deepseek",model:"用户模型",temperature:0.3,maxTokens:9000,requestProtocol:"anthropic",structuredResponseFormat:"prompt_json",reasoningEffort:null},0.3),true);

  assert.deepEqual(validateHealthCooldownDraft({enabled:true,failureThreshold:"0",cooldownSeconds:"4"}),{failureThreshold:true,cooldownSeconds:true});
  assert.deepEqual(validateHealthCooldownDraft({enabled:true,failureThreshold:"11",cooldownSeconds:"301"}),{failureThreshold:true,cooldownSeconds:true});
  assert.deepEqual(validateHealthCooldownDraft({enabled:true,failureThreshold:"1",cooldownSeconds:"5"}),{});
  assert.deepEqual(buildHealthCooldownPayload({enabled:true,failureThreshold:"3",cooldownSeconds:"30"}),{enabled:true,failureThreshold:3,cooldownMs:30000});
  assert.deepEqual(moveArrayItem(["a","b","c"],2,-1),["a","c","b"]);
  assert.equal(routeFallbackDraftHasErrors({enabled:true,healthCooldown:{enabled:true,failureThreshold:"2",cooldownSeconds:"60"},chains:{planner:[{...draft,model:""}]}}),true);
  assert.deepEqual(buildRouteFallbackSavePayload({enabled:true,healthCooldown:{enabled:false,failureThreshold:"2",cooldownSeconds:"60"},chains:{planner:[{...draft,model:" m1 ",temperature:"",maxTokens:""}]}}),{
    enabled:true,
    healthCooldown:{enabled:false,failureThreshold:2,cooldownMs:60000},
    chains:{planner:[{provider:"deepseek",model:"m1",requestProtocol:"anthropic",structuredResponseFormat:"prompt_json",reasoningEffort:null}]},
  });
  assert.deepEqual(
    buildStructuredOverridesPatch(
      {planner:{enabled:true,provider:"deepseek",model:"old"},writer:{enabled:false}},
      {planner:{enabled:true,provider:"deepseek",model:"new",temperature:"",maxTokens:"",retryCount:"2",requestProtocol:"auto",structuredResponseFormat:"auto",reasoningEffort:"",overrideProtocol:false,overrideFormat:false,overrideEffort:false}},
    ),
    {writer:null,planner:{enabled:true,provider:"deepseek",model:"new",retryCount:2}},
  );
  const nullLimitDraft=structuredOverrideToDraft({enabled:true,provider:"deepseek",model:"m-null",maxTokens:null});
  const inheritLimitDraft=structuredOverrideToDraft({enabled:true,provider:"deepseek",model:"m-inherit"});
  const customLimitDraft=structuredOverrideToDraft({enabled:true,provider:"deepseek",model:"m-custom",maxTokens:4096});
  assert.equal(nullLimitDraft.maxTokens,"");
  assert.equal(nullLimitDraft.maxTokensMode,"system_default");
  assert.equal(inheritLimitDraft.maxTokens,"");
  assert.equal(inheritLimitDraft.maxTokensMode,"inherit");
  assert.equal(customLimitDraft.maxTokens,"4096");
  assert.equal(customLimitDraft.maxTokensMode,"inherit");
  assert.deepEqual(
    buildStructuredOverridesPatch(
      {writer:{enabled:true,provider:"deepseek",model:"m-null",maxTokens:null},planner:{enabled:true,provider:"deepseek",model:"m-inherit"}},
      {
        writer:nullLimitDraft,
        planner:inheritLimitDraft,
        summarizer:{...customLimitDraft,maxTokens:"",maxTokensMode:"system_default"},
      },
    ),
    {
      writer:{enabled:true,provider:"deepseek",model:"m-null",maxTokens:null},
      planner:{enabled:true,provider:"deepseek",model:"m-inherit"},
      summarizer:{enabled:true,provider:"deepseek",model:"m-custom",maxTokens:null},
    },
  );
});

test("route settings and opening readiness preserve drafts and requests across UI languages",async t=>{
  const client=fileURLToPath(new URL("..",import.meta.url)),output=path.join(client,"tests",`.route-readiness-${process.pid}.mjs`);
  const{JSDOM}=createRequire(new URL("../../site/package.json",import.meta.url))("jsdom"),dom=new JSDOM('<main></main>',{url:"http://localhost/"}),restore=[];
  const globals={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,localStorage:dom.window.localStorage,IS_REACT_ACT_ENVIRONMENT:true};
  for(const key of ["HTMLElement","HTMLInputElement","HTMLSelectElement","Node","Element","Event","CustomEvent","MutationObserver"])globals[key]=dom.window[key];
  for(const[key,value]of Object.entries(globals)){const old=Object.getOwnPropertyDescriptor(globalThis,key);restore.push(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);Object.defineProperty(globalThis,key,{configurable:true,value});}
  let h;
  try{const{build}=createRequire(import.meta.resolve("vite"))("esbuild");await build({stdin:{resolveDir:client,loader:"tsx",contents:`
import React,{act,useState}from"react";import{createRoot}from"react-dom/client";import{MemoryRouter}from"react-router-dom";import{QueryClient,QueryClientProvider}from"@tanstack/react-query";
import{i18n,setLocale}from"./src/i18n";import{apiClient}from"./src/api/client";import{queryKeys}from"./src/api/queryKeys";
import Routes from"./src/pages/settings/ModelRoutesPage";import Stage from"./src/pages/novels/autoDirector/StageModelRun";
import{MODEL_ROUTE_LABELS}from"./src/pages/settings/modelRouteLabels";import{formatConnectivityStatus}from"./src/pages/settings/models/routes/presentation";
import{createDefaultNovelBasicFormState}from"./src/pages/novels/novelBasicInfo.shared";import{DIRECTOR_ISSUE_POLICY_PRESETS}from"@ai-novel/shared/types/directorIssue";
export async function mount(kind,options={}){await setLocale("zh-CN");const fallbackMode=options.fallbackMode??"ready";const calls=[],selected=[];
const providers=[{provider:"deepseek",displayName:"用户中文服务商",isConfigured:true,isActive:true,currentModel:"model-stable",models:["model-stable","model-other"]}];
const routes={taskTypes:["planner","writer"],routes:["planner","writer"].map(taskType=>({taskType,provider:"deepseek",model:"model-stable",temperature:0.7,maxTokens:null,requestProtocol:"auto",structuredResponseFormat:"auto",reasoningEffort:null}))};
const statuses={testedAt:"2026-12-01T12:34:56Z",statuses:["planner","writer"].map(taskType=>({taskType,provider:"deepseek",model:"model-stable",testedProtocol:"auto",testedFormat:"auto",testedReasoningEffort:null,requestProtocol:"auto",recommendation:{requestProtocol:"openai_compatible",structuredResponseFormat:"json_schema"},plain:{ok:taskType==="planner",latency:0,error:taskType==="writer"?"外部中文连接诊断":null},structured:{ok:true,requestProtocol:"auto",strategy:"prompt_json",reasoningForcedOff:true,fallbackAvailable:false}}))};
const fallback={enabled:false,provider:"deepseek",model:"model-stable",temperature:0.2,maxTokens:null,retryCount:1,requestProtocol:"openai_responses",structuredResponseFormat:"json_schema",reasoningEffort:"high"};
const routeFallback={enabled:false,healthCooldown:{enabled:false,failureThreshold:2,cooldownMs:60000},chains:{},coolingDownTargets:[]};
const loadedFallback={enabled:true,provider:"deepseek",model:"saved-structured-model",temperature:0.4,maxTokens:4096,retryCount:2,requestProtocol:"openai_compatible",structuredResponseFormat:"json_schema",reasoningEffort:"low",healthCooldown:{enabled:true,failureThreshold:3,cooldownMs:45000},overrides:{writer:{enabled:true,provider:"deepseek",model:"saved-override-model",retryCount:1}}};
const loadedRouteFallback={enabled:true,healthCooldown:{enabled:true,failureThreshold:5,cooldownMs:120000},chains:{writer:[{provider:"deepseek",model:"saved-backup-model",requestProtocol:"auto",structuredResponseFormat:"auto",reasoningEffort:null}]},coolingDownTargets:[]};
const policy=DIRECTOR_ISSUE_POLICY_PRESETS[0].policy,baseline=JSON.stringify({providers,routes,statuses,fallback,routeFallback,policy});let serverRoutes=routes,serverFallback=fallbackMode==="ready"?fallback:loadedFallback,serverRouteFallback=fallbackMode==="ready"?routeFallback:loadedRouteFallback;let failFallbackGets=fallbackMode==="error";const deferredResolvers=[];let deferredCount=0;
apiClient.defaults.adapter=async config=>{const body=config.data&&JSON.parse(config.data);calls.push({url:config.url,method:config.method,body});let data;if(config.url==="/llm/model-routes"||config.url==="/llm/model-routes/batch"){if(config.method==="put"){const updates=Array.isArray(body.routes)?body.routes:[body];serverRoutes={...serverRoutes,routes:serverRoutes.routes.map(row=>updates.find(update=>update.taskType===row.taskType)??row)};data=null;}else data=serverRoutes;}else if(config.url==="/llm/model-routes/fallback"){if(config.method==="put"){serverRouteFallback={...serverRouteFallback,...body,coolingDownTargets:serverRouteFallback.coolingDownTargets};data=serverRouteFallback;}else if(fallbackMode==="loading"&&deferredCount<2){deferredCount++;return await new Promise(resolve=>{deferredResolvers.push(()=>resolve({config,status:200,statusText:"OK",headers:{},data:{success:true,data:serverRouteFallback}}));});}else if(failFallbackGets){throw new Error("route fallback GET failed");}else data=serverRouteFallback;}else if(config.url==="/llm/structured-fallback"){if(config.method==="put"){const nextOverrides={...(serverFallback.overrides??{})};if(body.overrides){for(const[k,v]of Object.entries(body.overrides)){if(v===null)delete nextOverrides[k];else nextOverrides[k]=v;}}serverFallback={...serverFallback,...body,...(body.overrides?{overrides:nextOverrides}:{})};data=serverFallback;}else if(fallbackMode==="loading"&&deferredCount<2){deferredCount++;return await new Promise(resolve=>{deferredResolvers.push(()=>resolve({config,status:200,statusText:"OK",headers:{},data:{success:true,data:serverFallback}}));});}else if(failFallbackGets){throw new Error("structured fallback GET failed");}else data=serverFallback;}else if(config.url==="/llm/model-routes/connectivity")data=statuses;else if(config.url==="/llm/model-routes/presets")data=[];else if(config.url==="/settings/api-keys")data=providers;else throw new Error("Unexpected request: "+config.url);return{config,status:200,statusText:"OK",headers:{},data:{success:true,data}};};
const cache=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity,staleTime:Infinity},mutations:{retry:false,gcTime:0}}});const seeded=[[queryKeys.settings.apiKeys,providers],[queryKeys.settings.modelRoutes,routes],[queryKeys.settings.modelRouteConnectivity,statuses],[queryKeys.settings.modelRoutePresets,[]]];if(fallbackMode==="ready")seeded.push([queryKeys.settings.structuredFallback,fallback],[queryKeys.settings.routeFallback,routeFallback]);for(const[key,data]of seeded)cache.setQueryData(key,{success:true,data});
const root=createRoot(document.querySelector("main"));let allow=false;
function View(){const[version,setVersion]=useState("v2"),[form,setForm]=useState(()=>({...createDefaultNovelBasicFormState(),postGenerationStyleReviewEnabled:false}));return kind==="routes"?<Routes/>:<Stage directorVersion={version} availableDirectorVersions={["v1","v2"]} onDirectorVersionChange={value=>{selected.push({version:value});setVersion(value);}} basicForm={form} onBasicFormChange={patch=>{selected.push(patch);setForm(current=>({...current,...patch}));}} canGenerate={allow} generationDisabledReasons={["外部中文禁用原因"]} directorVersionsError={false} onRetryDirectorVersions={()=>selected.push({retry:true})} isGenerating={false} onBack={()=>selected.push({back:true})} onGenerate={()=>selected.push({generate:true})} issuePolicy={policy} issuePolicyLoading={false} onIssuePolicyChange={value=>selected.push({policy:value})}/>;}
const render=()=>root.render(<MemoryRouter><QueryClientProvider client={cache}><View/></QueryClientProvider></MemoryRouter>),flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,20));});await flush(render);await flush();
return{calls,selected,policy,flush,resolveFallbackLoads:()=>flush(()=>{while(deferredResolvers.length)deferredResolvers.shift()();}),setFailFallbackGets:value=>{failFallbackGets=value;},locale:value=>flush(()=>setLocale(value)),allow:value=>flush(()=>{allow=value;render();}),copy:(key,params={})=>i18n.t(key,{ns:kind==="routes"?"settingsPages":"novelSetup",...params}),label:taskType=>MODEL_ROUTE_LABELS[taskType].title,status:()=>formatConnectivityStatus(statuses.statuses[1]),keys:()=>cache.getQueryCache().getAll().map(query=>JSON.stringify(query.queryKey)),unchanged:()=>baseline===JSON.stringify({providers,routes,statuses,fallback,routeFallback,policy}),cleanup:async()=>{await flush(()=>root.unmount());cache.clear();await setLocale("zh-CN");}};
}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(client,"src")},define:{"import.meta.env":"{}"},outfile:output,logLevel:"silent",plugins:[nodeStyles,{name:"settings-test-leaves",setup(builder){
      builder.onResolve({filter:/^react(?:\/jsx-runtime)?$/},args=>({path:args.path,external:true}));
      builder.onResolve({filter:/^@\/components\/ui\/select$/},()=>({path:"select",namespace:"fixture"}));
      builder.onResolve({filter:/^@\/components\/common\/SearchableSelect$/},()=>({path:"search",namespace:"fixture"}));
      builder.onResolve({filter:/^@\/components\/common\/LLMSelector$/},()=>({path:"model",namespace:"fixture"}));
      builder.onResolve({filter:/^@\/components\/ui\/dialog$/},()=>({path:"dialog",namespace:"fixture"}));
      builder.onLoad({filter:/.*/,namespace:"fixture"},({path:fixture})=>({loader:"jsx",contents:fixture==="select"?
       'import React from"react";export function Select({value,onValueChange,disabled,children}){return <select value={value} disabled={disabled} onChange={event=>onValueChange(event.target.value)}>{children}</select>;}export const SelectTrigger=()=>null,SelectValue=()=>null;export function SelectContent({children}){return <>{children}</>;}export function SelectItem({value,children}){return <option value={value}>{children}</option>;}':fixture==="search"?
       'import React from"react";export default function Search({value,onValueChange,options,placeholder,disabled}){return <select value={value??""} disabled={disabled} onChange={event=>onValueChange(event.target.value)}><option value="">{placeholder}</option>{options.map(row=><option key={row.value} value={row.value}>{row.label??row.value}</option>)}</select>;}':fixture==="model"?
       'import React from"react";export default function Model(){return <p>用户中文模型参数</p>;}':
       'import React from"react";export function Dialog({open,children}){return open?<div>{children}</div>:null;}const Box=({children})=><div>{children}</div>;export const DialogContent=Box,DialogDescription=Box,DialogHeader=Box,DialogTitle=Box,AppDialogContent=({title,description,children,footer})=><div><div>{title}</div>{description?<div>{description}</div>:null}{children}{footer}</div>;'}));
    }}]});
    const{mount}=await import(pathToFileURL(output).href),text=()=>document.querySelector("main").textContent;
    const button=(label,scope=document)=>{const node=[...scope.querySelectorAll("button")].find(row=>row.textContent===label||row.textContent.trim().startsWith(label));assert.ok(node,label);return node;};
    const card=label=>{const node=[...document.querySelectorAll("h3")].find(row=>row.textContent.startsWith(label));assert.ok(node,label);return node.closest(".bg-card");};
    const openResilienceTab=async()=>{await click(button(h.copy("tabs.resilience")));};
    const openAdvancedRoutes=async()=>{
      await click(button(h.copy("modelManagement.routeSetupMode.tasksTab")));
      const details=document.querySelector('[data-testid="advanced-all-routes-details"]');
      assert.ok(details,"expected advanced routes details");
      await h.flush(()=>{details.open=true;});
    };
    const expandRow=async(rowCard)=>{const toggle=rowCard.querySelector('button[aria-expanded]');if(toggle&&toggle.getAttribute("aria-expanded")==="false")await click(toggle);};
    const expandStructuredAdvanced=async(structuredCard)=>{const toggle=structuredCard.querySelector('button[aria-expanded]');if(toggle&&toggle.getAttribute("aria-expanded")==="false")await click(toggle);};
    const click=node=>h.flush(()=>node.click()),type=(node,value)=>h.flush(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(node,value);node.dispatchEvent(new Event("input",{bubbles:true}));});
    const select=(node,value)=>h.flush(()=>{node.value=value;node.dispatchEvent(new Event("change",{bubbles:true}));});
    const run=(name,body)=>t.test(name,async()=>{try{await body();assert.ok(h.unchanged());}finally{if(h){await h.cleanup();h=null;}}});
    await run("manual route drafts and protocol adjustments survive locale changes and save unchanged payloads",async()=>{
      h=await mount("routes");await openAdvancedRoutes();const planner=card(h.label("planner"));await expandRow(planner);const input=planner.querySelector("input"),inputs=planner.querySelectorAll("input"),protocol=planner.querySelectorAll("select")[2];
      assert.equal([...document.querySelectorAll("button")].some(node=>node.textContent.includes(h.copy("saveAllChanges",{value1:""}))),false);
      await type(planner.querySelectorAll("input")[1],"9");assert.ok(planner.textContent.includes("请输入 0 到 2 之间的数字。"));
      await click(button(h.copy("saveRoute"),planner));assert.equal(h.calls.length,0);assert.ok(text().includes("请先改正无效的温度或输出上限，再保存。"));
      await type(planner.querySelectorAll("input")[1],"0.7");
      await type(input," 用户中文模型 ");await type(inputs[2],"9999");await select(protocol,"anthropic");assert.equal(planner.querySelectorAll("select")[3].value,"prompt_json");
      const keys=h.keys();await h.locale("en");assert.equal(card(h.label("planner")),planner);assert.equal(planner.querySelector("input"),input);assert.equal(input.value," 用户中文模型 ");assert.equal(protocol.value,"anthropic");assert.equal(inputs[2].value,"9999");
      assert.equal(h.calls.length,0);assert.deepEqual(h.keys(),keys);assert.ok(text().includes("用户中文服务商"));assert.ok(h.status().includes("外部中文连接诊断"));assert.ok(h.status().includes("Chat connection failed"));
      assert.equal([...planner.querySelectorAll("button")].some(node=>node.textContent===h.copy("routesUseRecommendation")),false,"changed drafts cannot apply a result from another configuration");
      await click(button(h.copy("saveRoute"),planner));const saved=h.calls.find(call=>call.method==="put");
      assert.deepEqual(saved.body,{taskType:"planner",provider:"deepseek",model:" 用户中文模型 ",temperature:0.7,maxTokens:9999,requestProtocol:"anthropic",structuredResponseFormat:"prompt_json",reasoningEffort:null});
      assert.ok(text().includes("Saved. This task will use the new route."));const count=h.calls.length;await h.locale("zh-CN");assert.equal(h.calls.length,count);assert.ok(text().includes("保存完成，这个任务会使用新路由。"));
    });
    await run("bulk and fallback settings retain their scopes, null limits and retry clamps",async()=>{
      h=await mount("routes");await openAdvancedRoutes();const planner=card(h.label("planner"));await expandRow(planner);await click(button(h.copy("routesUseRecommendation"),planner));
      assert.equal(planner.querySelectorAll("select")[2].value,"openai_compatible");assert.equal(planner.querySelectorAll("select")[3].value,"json_schema");
      const bulk=card(h.copy("applyAModelToMultipleTasks"));await click(bulk.querySelector('[role="switch"]'));await select(bulk.querySelectorAll("select")[1],"model-other");await click(button(h.copy("quickSwitch.fillDraftsButton",{count:2}),bulk));
      await h.locale("en");assert.equal(h.calls.length,0);assert.ok(text().includes("Model settings filled in for 2 tasks. Save to apply them."));
      await click(button(h.copy("saveAllChanges",{value1:" (2)"}),bulk));const batch=h.calls.find(call=>call.method==="put"&&call.url==="/llm/model-routes/batch");assert.deepEqual(batch.body.routes.map(route=>[route.taskType,route.model,route.maxTokens,route.requestProtocol,route.structuredResponseFormat,route.reasoningEffort]),[["planner","model-other",undefined,"auto","auto",null],["writer","model-other",undefined,"auto","auto",null]]);
      await openResilienceTab();
      const fallback=card(h.copy("structuredRequestRecovery")),retry=fallback.querySelector('input[type="number"]');
      assert.equal(fallback.querySelectorAll("select")[2].value,"openai_responses");assert.equal(fallback.querySelectorAll("select")[3].value,"json_schema");assert.equal(fallback.querySelectorAll("select")[4].value,"high");
      await type(retry,"9");await type(fallback.querySelectorAll("input")[1],"fallback-model");await click(fallback.querySelector('[role="switch"]'));
      const control=fallback.querySelector('[role="switch"]');await h.locale("zh-CN");assert.equal(fallback.querySelector('[role="switch"]'),control);assert.equal(control.getAttribute("aria-checked"),"true");assert.equal(retry.value,"9");
      await click(button(h.copy("saveRecoverySettings"),fallback));assert.deepEqual(h.calls.filter(call=>call.method==="put").at(-1).body,{enabled:true,provider:"deepseek",model:"fallback-model",temperature:0.2,maxTokens:null,retryCount:3,requestProtocol:"openai_responses",structuredResponseFormat:"json_schema",reasoningEffort:"high"});
    });
    await run("route fallback chains (#618) and structured overrides/cooldown (#549) validate, preserve drafts across locales, and send exact payloads",async()=>{
      h=await mount("routes");
      await openResilienceTab();
      const chainCard=card(h.copy("routeFallbackTitle"));
      assert.ok(chainCard.textContent.includes(h.copy("routeFallbackStatusOff")));
      const thresholdInput=chainCard.querySelector("#route-fallback-threshold");
      const cooldownInput=chainCard.querySelector("#route-fallback-cooldown");
      await type(thresholdInput,"99");
      await click(button(h.copy("routeFallbackSaveButton"),chainCard));
      assert.equal(h.calls.filter(c=>c.url==="/llm/model-routes/fallback").length,0);
      assert.ok(chainCard.textContent.includes(h.copy("healthCooldownThresholdError",{min:1,max:10})));

      await type(thresholdInput,"3");
      await type(cooldownInput,"45");
      await click(chainCard.querySelectorAll('[role="switch"]')[0]);
      await click(chainCard.querySelectorAll('[role="switch"]')[1]);
      await click(button(h.copy("routeFallbackAddChain"),chainCard));
      await click(button(h.copy("routeFallbackAddTarget"),chainCard));
      const modelInputs=[...chainCard.querySelectorAll('input[aria-label]')].filter(el=>el.getAttribute("aria-label")===h.copy("routesEnterAModelNameManually"));
      assert.equal(modelInputs.length,2);
      await type(modelInputs[0],"backup-first");
      await type(modelInputs[1],"backup-second");
      await click(chainCard.querySelectorAll(`button[aria-label="${h.copy("routeFallbackMoveUp")}"]`)[1]);
      await h.locale("en");
      assert.ok(chainCard.textContent.includes("Task route fallback chains"));
      assert.equal(modelInputs[0].value,"backup-second");
      assert.equal(modelInputs[1].value,"backup-first");
      await click(button(h.copy("routeFallbackSaveButton"),chainCard));
      const savedChain=h.calls.find(c=>c.method==="put"&&c.url==="/llm/model-routes/fallback");
      assert.deepEqual(savedChain.body,{
        enabled:true,
        healthCooldown:{enabled:true,failureThreshold:3,cooldownMs:45000},
        chains:{
          planner:[
            {provider:"deepseek",model:"backup-second",requestProtocol:"auto",structuredResponseFormat:"auto",reasoningEffort:null},
            {provider:"deepseek",model:"backup-first",requestProtocol:"auto",structuredResponseFormat:"auto",reasoningEffort:null},
          ],
        },
      });

      const structuredCard=card(h.copy("structuredRequestRecovery"));
      await expandStructuredAdvanced(structuredCard);
      await type(structuredCard.querySelector("#structured-fallback-threshold"),"4");
      await type(structuredCard.querySelector("#structured-fallback-cooldown"),"90");
      const switches=structuredCard.querySelectorAll('[role="switch"]');
      await click(switches[1]);
      await click(button(h.copy("structuredOverridesAdd"),structuredCard));
      const overrideRetry=structuredCard.querySelector(`input[aria-label="${h.copy("structuredOverridesRetryAria",{task:h.label("planner")})}"]`);
      await type(overrideRetry,"2");
      await click(button(h.copy("saveRecoverySettings"),structuredCard));
      const savedStructured=h.calls.filter(c=>c.method==="put"&&c.url==="/llm/structured-fallback").at(-1);
      assert.deepEqual(savedStructured.body.healthCooldown,{enabled:true,failureThreshold:4,cooldownMs:90000});
      assert.deepEqual(savedStructured.body.overrides,{
        planner:{enabled:true,provider:"deepseek",model:"model-stable",retryCount:2},
      });

      await click(button(h.copy("structuredOverridesRemove"),structuredCard));
      await click(button(h.copy("saveRecoverySettings"),structuredCard));
      const removedStructured=h.calls.filter(c=>c.method==="put"&&c.url==="/llm/structured-fallback").at(-1);
      assert.deepEqual(removedStructured.body.overrides,{planner:null});
    });
    await run("structured override preserves null maxTokens and validation prompt points to the right fields",async()=>{
      h=await mount("routes",{fallbackMode:"loading"});
      await openResilienceTab();
      await h.resolveFallbackLoads();
      const structuredCard=card(h.copy("structuredRequestRecovery"));
      await expandStructuredAdvanced(structuredCard);
      const existingMaxTokensInput=structuredCard.querySelectorAll(`input[aria-label="${h.copy("maximumOutputTokensPerCall")}"]`)[1];
      assert.equal(existingMaxTokensInput.getAttribute("placeholder"),h.copy("routeFallbackInheritPlaceholder"));

      await click(button(h.copy("structuredOverridesAdd"),structuredCard));
      const addedModeSelect=[...structuredCard.querySelectorAll("label")]
        .filter(el=>el.textContent.includes(h.copy("structuredOverridesMaxTokensModeLabel")))
        .at(-1)
        ?.querySelector("select");
      assert.ok(addedModeSelect);
      assert.equal(addedModeSelect.value,"inherit");
      const addedMaxTokensInput=[...structuredCard.querySelectorAll(`input[aria-label="${h.copy("maximumOutputTokensPerCall")}"]`)].at(-1);
      assert.equal(addedMaxTokensInput.getAttribute("placeholder"),h.copy("routeFallbackInheritPlaceholder"));

      await select(addedModeSelect,"system_default");
      assert.equal(addedMaxTokensInput.getAttribute("placeholder"),h.copy("routesLeaveBlankForTheSystemDefault"));

      // Invalid health cooldown threshold -> routeFallbackValidationFailed (NOT routesFixInvalidRouteValuesBeforeSaving)
      const putCountBefore=h.calls.filter(c=>c.method==="put").length;
      const thresholdInput=structuredCard.querySelector("#structured-fallback-threshold");
      await type(thresholdInput,"99");
      await click(button(h.copy("saveRecoverySettings"),structuredCard));
      assert.equal(h.calls.filter(c=>c.method==="put").length,putCountBefore);
      assert.ok(text().includes(h.copy("routeFallbackValidationFailed")));
      assert.equal(text().includes(h.copy("routesFixInvalidRouteValuesBeforeSaving")),false);

      // Fix threshold; invalid override retryCount -> routeFallbackValidationFailed
      await type(thresholdInput,"3");
      const overrideRetry=structuredCard.querySelector(`input[aria-label="${h.copy("structuredOverridesRetryAria",{task:h.label("planner")})}"]`);
      await type(overrideRetry,"9");
      await click(button(h.copy("saveRecoverySettings"),structuredCard));
      assert.equal(h.calls.filter(c=>c.method==="put").length,putCountBefore);
      assert.ok(text().includes(h.copy("routeFallbackValidationFailed")));
      assert.equal(text().includes(h.copy("routesFixInvalidRouteValuesBeforeSaving")),false);

      // Fix retryCount; invalid base temperature -> routesFixInvalidRouteValuesBeforeSaving
      await type(overrideRetry,"2");
      const baseTemperature=structuredCard.querySelector(`input[aria-label="${h.copy("temperature")}"]`);
      await type(baseTemperature,"9");
      await click(button(h.copy("saveRecoverySettings"),structuredCard));
      assert.equal(h.calls.filter(c=>c.method==="put").length,putCountBefore);
      assert.ok(text().includes(h.copy("routesFixInvalidRouteValuesBeforeSaving")));

      // Fix base temperature and save -> planner has explicit maxTokens: null, writer keeps omitted inheritance
      await type(baseTemperature,"0.4");
      await click(button(h.copy("saveRecoverySettings"),structuredCard));
      const saved=h.calls.filter(c=>c.method==="put"&&c.url==="/llm/structured-fallback").at(-1);
      assert.deepEqual(saved.body.overrides.planner,{enabled:true,provider:"deepseek",model:"model-stable",maxTokens:null,retryCount:2});
      assert.equal("maxTokens" in saved.body.overrides.writer,false);

      // Switch writer to system_default, re-edit planner retry, verify writer maxTokens: null persists
      const writerModeSelect=[...structuredCard.querySelectorAll("label")]
        .filter(el=>el.textContent.includes(h.copy("structuredOverridesMaxTokensModeLabel")))
        .at(0)
        ?.querySelector("select");
      assert.ok(writerModeSelect);
      await select(writerModeSelect,"system_default");
      await click(button(h.copy("saveRecoverySettings"),structuredCard));
      const savedBothNull=h.calls.filter(c=>c.method==="put"&&c.url==="/llm/structured-fallback").at(-1);
      assert.equal(savedBothNull.body.overrides.writer.maxTokens,null);
      assert.equal(savedBothNull.body.overrides.planner.maxTokens,null);
    });
    await run("fallback and structured recovery cards block editing and saving while loading until GET succeeds",async()=>{
      h=await mount("routes",{fallbackMode:"loading"});
      await openResilienceTab();
      const chainCard=card(h.copy("routeFallbackTitle"));
      const structuredCard=card(h.copy("structuredRequestRecovery"));
      await expandStructuredAdvanced(structuredCard);
      assert.ok(chainCard.querySelector('[role="status"]').textContent.includes(h.copy("routeFallbackLoading")));
      assert.ok(structuredCard.querySelector('[role="status"]').textContent.includes(h.copy("structuredFallbackLoading")));
      assert.equal(chainCard.querySelector("h3").textContent.includes(h.copy("routeFallbackStatusOff")),false);
      assert.equal(button(h.copy("routeFallbackSaveButton"),chainCard).disabled,true);
      assert.equal(button(h.copy("saveRecoverySettings"),structuredCard).disabled,true);
      assert.equal(button(h.copy("routeFallbackAddChain"),chainCard).disabled,true);
      assert.equal(button(h.copy("structuredOverridesAdd"),structuredCard).disabled,true);
      for(const el of [...chainCard.querySelectorAll("input,select,[role='switch']"),...structuredCard.querySelectorAll("input,select,[role='switch']")]){
        assert.equal(el.disabled,true);
      }
      await h.locale("en");
      assert.ok(chainCard.querySelector('[role="status"]').textContent.includes("Loading task route fallback chain settings"));
      assert.ok(structuredCard.querySelector('[role="status"]').textContent.includes("Loading structured request recovery settings"));
      await click(button(h.copy("routeFallbackSaveButton"),chainCard));
      await click(button(h.copy("saveRecoverySettings"),structuredCard));
      assert.equal(h.calls.filter(c=>c.method==="put").length,0);

      await h.resolveFallbackLoads();
      assert.equal(chainCard.querySelector('[role="status"]'),null);
      assert.equal(structuredCard.querySelector('[role="status"]'),null);
      assert.equal(button(h.copy("routeFallbackSaveButton"),chainCard).disabled,false);
      assert.equal(button(h.copy("saveRecoverySettings"),structuredCard).disabled,false);
      assert.equal(chainCard.querySelectorAll('[role="switch"]')[0].getAttribute("aria-checked"),"true");
      assert.equal(chainCard.querySelector("#route-fallback-threshold").value,"5");
      assert.ok([...chainCard.querySelectorAll("input")].some(el=>el.value==="saved-backup-model"));
      assert.equal(structuredCard.querySelector('[role="switch"]').getAttribute("aria-checked"),"true");
      assert.ok([...structuredCard.querySelectorAll("input")].some(el=>el.value==="saved-structured-model"));
      assert.ok([...structuredCard.querySelectorAll("input")].some(el=>el.value==="saved-override-model"));
    });
    await run("fallback and structured recovery cards block editing and saving on load failure and recover on reload",async()=>{
      h=await mount("routes",{fallbackMode:"error"});
      await openResilienceTab();
      const chainCard=card(h.copy("routeFallbackTitle"));
      const structuredCard=card(h.copy("structuredRequestRecovery"));
      await expandStructuredAdvanced(structuredCard);
      assert.ok(chainCard.querySelector('[role="alert"]').textContent.includes(h.copy("routeFallbackLoadFailed")));
      assert.ok(structuredCard.querySelector('[role="alert"]').textContent.includes(h.copy("structuredFallbackLoadFailed")));
      assert.equal(chainCard.querySelector("h3").textContent.includes(h.copy("routeFallbackStatusOff")),false);
      assert.equal(button(h.copy("routeFallbackSaveButton"),chainCard).disabled,true);
      assert.equal(button(h.copy("saveRecoverySettings"),structuredCard).disabled,true);
      assert.equal(button(h.copy("routeFallbackAddChain"),chainCard).disabled,true);
      assert.equal(button(h.copy("structuredOverridesAdd"),structuredCard).disabled,true);
      for(const el of [...chainCard.querySelectorAll("input,select,[role='switch']"),...structuredCard.querySelectorAll("input,select,[role='switch']")]){
        assert.equal(el.disabled,true);
      }
      await h.locale("en");
      assert.ok(chainCard.querySelector('[role="alert"]').textContent.includes("Failed to load task route fallback chain settings"));
      assert.ok(structuredCard.querySelector('[role="alert"]').textContent.includes("Failed to load structured request recovery settings"));
      await click(button(h.copy("routeFallbackSaveButton"),chainCard));
      await click(button(h.copy("saveRecoverySettings"),structuredCard));
      assert.equal(h.calls.filter(c=>c.method==="put").length,0);

      h.setFailFallbackGets(false);
      await click(button(h.copy("reload"),chainCard));
      await click(button(h.copy("reload"),structuredCard));
      assert.equal(chainCard.querySelector('[role="alert"]'),null);
      assert.equal(structuredCard.querySelector('[role="alert"]'),null);
      assert.equal(button(h.copy("routeFallbackSaveButton"),chainCard).disabled,false);
      assert.equal(button(h.copy("saveRecoverySettings"),structuredCard).disabled,false);
      assert.ok([...chainCard.querySelectorAll("input")].some(el=>el.value==="saved-backup-model"));
      assert.ok([...structuredCard.querySelectorAll("input")].some(el=>el.value==="saved-structured-model"));
      assert.ok([...structuredCard.querySelectorAll("input")].some(el=>el.value==="saved-override-model"));
    });
    await run("opening readiness preserves its version, policy and generation gate",async()=>{
      h=await mount("stage");const version=document.querySelector("#opening-director-version"),toggle=document.querySelector('[role="switch"]'),modelPill=document.querySelector('[data-testid="active-route-model-pill"]');
      assert.ok(modelPill,"expected read-only ActiveRouteModelPill in StageModelRun");
      await select(version,"v1");await click(toggle);const generate=button(h.copy("generateDirections"));assert.equal(generate.disabled,true);
      await h.locale("en");assert.equal(document.querySelector("#opening-director-version"),version);assert.equal(version.value,"v1");assert.equal(document.querySelector('[role="switch"]'),toggle);assert.equal(toggle.getAttribute("aria-checked"),"true");
      assert.equal(generate.disabled,true);assert.ok(text().includes("外部中文禁用原因"));assert.ok(!text().includes("优先完成整本书"));assert.equal(h.calls.length,0);
      await h.allow(true);assert.equal(generate.disabled,false);await click(generate);assert.deepEqual(h.selected,[{version:"v1"},{postGenerationStyleReviewEnabled:true},{generate:true}]);
    });
  }finally{if(h)await h.cleanup();restore.reverse().forEach(reset=>reset());dom.window.close();if(fs.existsSync(output))fs.unlinkSync(output);}
});
