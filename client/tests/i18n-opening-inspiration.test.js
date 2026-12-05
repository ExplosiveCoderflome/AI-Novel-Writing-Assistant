import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import {nodeStyles} from "./support/nodeStyles.js";

test("opening inspiration and candidate discussions retain creative inputs across languages",async t=>{
  const client=fileURLToPath(new URL("..",import.meta.url)),output=path.join(client,"tests",`.opening-i18n-${process.pid}.mjs`);
  const {JSDOM}=createRequire(new URL("../../site/package.json",import.meta.url))("jsdom");
  const dom=new JSDOM('<main></main>',{url:"http://localhost/"}),restore=[];
  for(const [name,value]of [["clientWidth",760],["clientHeight",480]])Object.defineProperty(dom.window.HTMLElement.prototype,name,{configurable:true,get(){return this.classList.contains("sky-field")?value:0;}});
  const globals={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,localStorage:dom.window.localStorage,IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{observe(){}disconnect(){}}};
  for(const key of ["HTMLElement","HTMLInputElement","HTMLTextAreaElement","HTMLSelectElement","Node","Element","Event","CustomEvent","MutationObserver"])globals[key]=dom.window[key];
  for(const[key,value]of Object.entries(globals)){const old=Object.getOwnPropertyDescriptor(globalThis,key);restore.push(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);Object.defineProperty(globalThis,key,{configurable:true,value});}
  let h;
  try{
    const{build}=createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin:{resolveDir:client,loader:"tsx",contents:`
import React,{act,useRef,useState}from"react";import{createRoot}from"react-dom/client";import{QueryClient,QueryClientProvider}from"@tanstack/react-query";
import{i18n,setLocale,createUiMessageError}from"./src/i18n";import{apiClient}from"./src/api/client";
import Constellation from"./src/pages/novels/autoDirector/ideaConstellation/StoryConstellationDialog";
import{NextCandidateRound}from"./src/pages/novels/autoDirector/candidateReview/NextCandidateRound";
import{CandidateDiscussion}from"./src/pages/novels/autoDirector/candidateReview/CandidateDiscussion";
import{DIRECTOR_CORRECTION_PRESETS}from"@ai-novel/shared/types/novelDirector";
import{candidateFieldLabel}from"@ai-novel/shared/types/director/candidateReview";
import{IDEA_CONSTELLATION_CATEGORY_LABELS}from"./src/pages/novels/autoDirector/ideaConstellation/ideaConstellationState";
import{conversationState}from"conversation-fixture";
export async function mount(kind){await setLocale("zh-CN");const calls=[],selected=[],applied=[],used=[],state={failure:"",busy:false};
const options=[{id:"star-stable",category:"protagonist",label:"模型中文失忆医生",hint:"模型中文医生困境",relevance:"high"},{id:"setting-stable",category:"setting",label:"模型中文封闭城市",hint:"模型中文城市规则",relevance:"medium"}];
const genres=[{id:"genre-stable",label:"原始中文题材",hint:"原始中文题材提示"},{id:"genre-other",label:"另一中文题材",hint:"另一中文提示"}],modes=[{id:"mode-stable",label:"原始中文推进",hint:"原始中文推进提示"}];
const candidate={id:"candidate/stable",workingTitle:"用户中文书名",hookStrategy:"模型中文开篇",logline:"模型中文故事",reviewRevision:7};
const baseline=JSON.stringify({options,genres,modes,candidate,DIRECTOR_CORRECTION_PRESETS,candidateFieldLabel,IDEA_CONSTELLATION_CATEGORY_LABELS});
apiClient.defaults.adapter=async config=>{calls.push({url:config.url,method:config.method,body:config.data&&JSON.parse(config.data)});return{config,status:200,statusText:"OK",headers:{},data:{success:true,data:candidate}};};
const cache=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{retry:false,gcTime:0}}}),root=createRoot(document.querySelector("main"));let rerender;
function View(){const[feedback,setFeedback]=useState("用户中文初始要求"),[presets,setPresets]=useState([]),[draft,setDraft]=useState("用户中文讨论草稿");const heading=useRef(null);rerender=()=>setDraft(value=>value+"");
return kind==="constellation"?<Constellation open onOpenChange={value=>selected.push({open:value})} options={options} genreOptions={genres} storyModeOptions={modes} selectedGenreId="genre-stable" selectedStoryModeId="mode-stable" isUpdatingFoundation={false} isGenerating={false} isComposing={state.busy} onGenerate={()=>calls.push({generate:true})} onSelectGenre={async id=>{selected.push({genre:id});return true;}} onSelectStoryMode={async id=>{selected.push({mode:id});return true;}} onCompose={async rows=>{calls.push({compose:rows});if(state.failure){const error=state.failure==="typed"?createUiMessageError({key:"errors:serverError"}):new Error("模型原始中文冲突");throw Object.assign(error,{status:422});}return"  模型中文开书创意  ";}} onUseIdea={idea=>used.push(idea)}/>:kind==="round"?<NextCandidateRound feedback={feedback} onFeedbackChange={setFeedback} selectedPresets={presets} onTogglePreset={value=>setPresets(rows=>rows.includes(value)?rows.filter(row=>row!==value):[...rows,value])} onGenerate={()=>calls.push({feedback,presets})} disabled={state.busy} headingRef={heading}/>:<CandidateDiscussion taskId="task/stable" batchId="batch/stable" candidate={candidate} disabled={false} onApplied={(batch,result)=>applied.push({batch,result})} context={<p>原始中文上下文</p>} draft={draft} onDraftChange={setDraft}/>;
}
const render=()=>root.render(<QueryClientProvider client={cache}><View/></QueryClientProvider>),flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,20));});await flush(render);await flush();
return{calls,selected,applied,used,state,options,conversation:conversationState,flush,locale:value=>flush(()=>setLocale(value)),copy:key=>i18n.t(key,{ns:"novelSetup"}),unchanged:()=>baseline===JSON.stringify({options,genres,modes,candidate,DIRECTOR_CORRECTION_PRESETS,candidateFieldLabel,IDEA_CONSTELLATION_CATEGORY_LABELS}),cleanup:async()=>{await flush(()=>root.unmount());cache.clear();await setLocale("zh-CN");}};
}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(client,"src")},define:{"import.meta.env":"{}"},outfile:output,logLevel:"silent",plugins:[nodeStyles,{name:"opening-test-boundaries",setup(builder){
      builder.onResolve({filter:/^react(?:\/jsx-runtime)?$/},args=>({path:args.path,external:true}));
      builder.onResolve({filter:/^@\/components\/ui\/dialog$/},()=>({path:"dialog",namespace:"fixture"}));
      builder.onResolve({filter:/^@\/components\/agentConversation\/AgentConversation$|^conversation-fixture$/},()=>({path:"conversation",namespace:"fixture"}));
      builder.onLoad({filter:/.*/,namespace:"fixture"},({path:fixture})=>({loader:"jsx",contents:fixture==="dialog"?
        'import React from"react";export function Dialog({open,children}){return open?<div>{children}</div>:null;}export function AppDialogContent({children,title,description}){return <section aria-label={title}><p data-description>{description}</p>{children}</section>;}':
        'import React from"react";export const conversationState={props:null};const proposal={id:"proposal/stable",status:"pending",appliedFields:[],changes:[{field:"logline",before:"模型中文原故事",value:"模型中文新故事",reason:"模型中文调整理由"},{field:"hookStrategy",before:"模型中文旧悬念",value:"模型中文新悬念",reason:"模型中文悬念理由"}]};export function AgentConversation(props){conversationState.props=props;return <section><h2>{props.title}</h2><p>{props.welcome.title}</p><p>{props.welcome.body}</p><textarea value={props.value} onChange={event=>props.onChange(event.target.value)}/>{props.welcome.starters.map((row,index)=><button key={index} onClick={()=>props.adapter.send({text:row.text})}>{row.label}</button>)}{props.renderResult(proposal,false)}</section>;}'}));
    }}]});
    const{mount}=await import(pathToFileURL(output).href),text=()=>document.querySelector("main").textContent;
    const button=label=>{const node=[...document.querySelectorAll("button")].find(row=>row.textContent===label);assert.ok(node,label);return node;};
    const click=node=>h.flush(()=>node.click());
    const type=(node,value)=>h.flush(()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(node,value);node.dispatchEvent(new Event("input",{bubbles:true}));});
    const run=(name,body)=>t.test(name,async()=>{try{await body();assert.ok(h.unchanged());}finally{if(h){await h.cleanup();h=null;}}});
    await run("selected stars, layout, preference IDs and cached conflicts survive language changes",async()=>{
      h=await mount("constellation");const star=document.querySelector('.sky-star[data-kind="protagonist"]'),position=star.getAttribute("style");
      await click(document.querySelector(".sky-bookmark"));assert.equal(star.getAttribute("data-saved"),"true");
      await click(document.querySelector(".sky-saved"));const saved=document.querySelector(".sky-saved-list");
      await h.locale("en");assert.equal(document.querySelector('.sky-star[data-kind="protagonist"]'),star);assert.equal(star.getAttribute("style"),position);
      assert.equal(document.querySelector(".sky-saved-list"),saved);assert.equal(star.getAttribute("data-saved"),"true");
      assert.ok(star.getAttribute("aria-label").includes("Protagonist opening, saved"));assert.ok(text().includes("模型中文失忆医生"));
      await click(document.querySelector(".sky-tool[aria-expanded]"));const genre=document.querySelector("select");assert.equal(genre.value,"genre-stable");
      await h.flush(()=>{genre.value="genre-other";genre.dispatchEvent(new Event("change",{bubbles:true}));});assert.deepEqual(h.selected,[{genre:"genre-other"}]);
      h.state.failure="typed";await click(document.querySelector(".sky-primary"));assert.match(document.querySelector('[role="alert"]').textContent,/Server error/);
      await h.locale("zh-CN");assert.equal(document.querySelector('[role="alert"]').textContent,"服务器错误，请稍后重试。");
      h.state.failure="raw";await click(document.querySelector(".sky-primary"));await h.locale("en");assert.equal(document.querySelector('[role="alert"]').textContent,"模型原始中文冲突");
      h.state.failure="";await click(document.querySelector(".sky-primary"));assert.deepEqual(h.used,["模型中文开书创意"]);
      for(const call of h.calls)assert.deepEqual(call.compose,[{id:"star-stable",category:"protagonist",label:"模型中文失忆医生",hint:"模型中文医生困境"}]);
      assert.deepEqual(h.selected.at(-1),{open:false});
    });
    await run("next-round feedback and correction preset values remain unchanged",async()=>{
      h=await mount("round");const input=document.querySelector("textarea"),preset=document.querySelector("fieldset button");
      await type(input,"用户中文新一轮要求");await click(preset);assert.equal(preset.getAttribute("aria-pressed"),"true");
      await h.locale("en");assert.equal(document.querySelector("textarea"),input);assert.equal(input.value,"用户中文新一轮要求");
      assert.equal(document.querySelector("fieldset button"),preset);assert.equal(preset.getAttribute("aria-pressed"),"true");assert.notEqual(preset.textContent,"更抓人一点");
      await click(document.querySelector('button[type="submit"]'));assert.deepEqual(h.calls,[{feedback:"用户中文新一轮要求",presets:["more_hooky"]}]);
    });
    await run("discussion starters, selected fields and revision guards keep raw request contracts",async()=>{
      h=await mount("discussion");const draft=document.querySelector("textarea"),checks=[...document.querySelectorAll('input[type="checkbox"]')];
      await type(draft,"用户中文待发送草稿");await click(checks[0]);assert.equal(checks[0].checked,false);
      const starter=h.conversation.props.welcome.starters[0],raw=starter.text;
      await h.locale("en");assert.equal(document.querySelector("textarea"),draft);assert.equal(draft.value,"用户中文待发送草稿");
      assert.equal(document.querySelector('input[type="checkbox"]'),checks[0]);assert.equal(checks[0].checked,false);assert.equal(checks[1].checked,true);
      assert.ok(text().includes("模型中文新故事"));assert.ok(text().includes("模型中文调整理由"));assert.ok(text().includes("Original:"));
      assert.equal(h.conversation.props.welcome.starters[0].text,raw);assert.notEqual(h.conversation.props.welcome.starters[0].label,starter.label);
      assert.equal(h.conversation.props.followUpAction(null,3),"Follow up on round 3");assert.equal(h.conversation.props.versionLabel("2"),"Candidate draft 3");
      await click(button(h.conversation.props.welcome.starters[0].label));assert.deepEqual(h.calls[0].body,{text:raw,revision:7});
      assert.ok(h.calls[0].url.includes("task%2Fstable/batches/batch%2Fstable/candidates/candidate%2Fstable"));
      await click([...document.querySelectorAll("button")].find(node=>node.textContent.startsWith("Apply selected changes")));
      assert.deepEqual(h.calls[1].body,{fields:["hookStrategy"]});assert.ok(h.calls[1].url.endsWith("/proposals/proposal%2Fstable/apply"));
      assert.equal(h.applied[0].batch,"batch/stable");assert.equal(h.applied[0].result.id,"candidate/stable");
    });
  }finally{if(h)await h.cleanup();restore.reverse().forEach(reset=>reset());dom.window.close();if(fs.existsSync(output))fs.unlinkSync(output);}
});
