import assert from "node:assert/strict";
import { unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
const { build } = createRequire(import.meta.resolve("vite"))("esbuild");

test("whole-episode regeneration requires confirmation, uses its own estimate and keeps polling on retry", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url:"http://localhost/",pretendToBeVisual:true });
  const { window } = dom;
  const globals = {window,document:window.document,navigator:window.navigator,localStorage:window.localStorage,
    getComputedStyle:window.getComputedStyle.bind(window),IS_REACT_ACT_ENVIRONMENT:true,
    requestAnimationFrame:window.requestAnimationFrame.bind(window),cancelAnimationFrame:window.cancelAnimationFrame.bind(window),
    ResizeObserver:class {observe(){} unobserve(){} disconnect(){}}};
  for (const key of ["HTMLElement","HTMLInputElement","HTMLButtonElement","HTMLSelectElement","HTMLFormElement","DocumentFragment","Node","NodeFilter","Element","Event","CustomEvent","MutationObserver"]) globals[key]=window[key];
  const restore=Object.entries(globals).map(([key,value])=>{
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    return ()=>previous?Object.defineProperty(globalThis,key,previous):delete globalThis[key];
  });
  window.HTMLElement.prototype.scrollIntoView??=()=>{};
  const intervals=new Map();let timer=0;
  const originalSet=globalThis.setInterval,originalClear=globalThis.clearInterval;
  globalThis.setInterval=callback=>{intervals.set(++timer,callback);return timer;};
  globalThis.clearInterval=id=>intervals.delete(id);
  restore.push(()=>{globalThis.setInterval=originalSet;globalThis.clearInterval=originalClear;});
  const output=fileURLToPath(new URL(`.comic-batch-${process.pid}.mjs`,import.meta.url));
  let harness;
  try {
    await build({stdin:{loader:"tsx",resolveDir:fileURLToPath(new URL("../",import.meta.url)),contents:`
      import React,{act} from "react";
      import {createRoot} from "react-dom/client";
      import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
      import {BatchBar} from "./src/pages/comic/project/batch/BatchBar";
      import {PanelImageHistory} from "./src/pages/comic/project/images/PanelImageHistory";
      import {apiClient} from "./src/api/client";
      import {AxiosError} from "axios";
      import {setLocale} from "./src/i18n";
      export async function createHarness(){
        await setLocale("en");
        const root=createRoot(document.getElementById("root"));
        const cache=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{gcTime:Infinity}}});
        const requests=[];let status="running",done=0,pollError=0;
        apiClient.defaults.adapter=async config=>{
          requests.push({method:config.method,url:config.url,payload:config.data?JSON.parse(config.data):null,errorPresentation:config.errorPresentation});
          let data;
          if(config.url.includes("/estimate")) data={totalPanels:2,pendingPanels:0,targetPanels:config.url.includes("skipDone=false")?2:0,estimatedCentsCost:config.url.includes("skipDone=false")?8:0};
          else if(config.method==="post") data={jobId:"job"};
          else if(pollError) throw new AxiosError("Polling failed", "ERR_BAD_RESPONSE", config, null, {
            config,status:pollError,statusText:"Unavailable",headers:{},data:{success:false,message:"Polling failed"}
          });
          else data={id:"job",status,progress:JSON.stringify({total:2,done:status==="completed"?2:0,failed:status==="partial"?1:0,failedPanelIds:status==="partial"?["panel"]:[],status})};
          return {config,status:200,statusText:"OK",headers:{},data:{success:true,data}};
        };
        const flush=work=>act(async()=>{await work();await new Promise(resolve=>setTimeout(resolve,15));});
        return {requests,flush,status:value=>{status=value},pollError:value=>{pollError=value},completed:()=>done,
          language:locale=>flush(()=>setLocale(locale)),
          show:()=>flush(()=>root.render(<QueryClientProvider client={cache}><BatchBar episodeId="episode" provider="openai" onComplete={()=>done++}/>
            <PanelImageHistory history={[{version:1,url:"/api/comic/panel-images/panel/panel/v1"}]}/></QueryClientProvider>)),
          cleanup:async()=>{await flush(()=>root.unmount());cache.clear();}
        };
      }
    `},bundle:true,jsx:"automatic",format:"esm",platform:"node",packages:"external",alias:{"@":fileURLToPath(new URL("../src",import.meta.url))},define:{"import.meta.env":"{}"},outfile:output,logLevel:"silent"});
    harness=await(await import(pathToFileURL(output).href)).createHarness();
    await harness.show();
    await harness.flush(() => {});
    const buttons=()=>[...document.querySelectorAll("button")];
    const button=text=>{const node=buttons().find(item=>item.textContent.trim()===text);assert.ok(node,`${text}: ${document.body.textContent}`);return node;};
    const click=text=>harness.flush(()=>button(text).click());
    const writes=()=>harness.requests.filter(request=>request.method==="post");
    assert.equal(button("Regenerate all 2 panels").disabled,false);
    assert.equal(buttons()[0].disabled,true);
    await click("Regenerate all 2 panels");
    assert.equal(writes().length,0);
    assert.match(document.querySelector('[role="dialog"]').textContent,/2 panels, approximately 8 cents/);
    await harness.language("zh-CN");
    assert.match(document.querySelector('[role="dialog"]').textContent,/共 2 格，预估 8 美分/);
    await harness.language("en");
    await click("Cancel");assert.equal(writes().length,0);
    await click("Regenerate all 2 panels");
    await click("Confirm regeneration");
    assert.deepEqual(writes()[0].payload,{provider:"openai",concurrency:3,skipDone:false});
    assert.equal(button("Regenerate all 2 panels").disabled,true);
    harness.status("partial");
    await harness.flush(async()=>{for(const poll of [...intervals.values()])await poll();});
    assert.equal(harness.completed(),1);
    harness.status("running");
    const retry=buttons().find(item=>item.textContent.includes("Retry"));
    assert.ok(retry);await harness.flush(()=>retry.click());
    assert.equal(writes()[1].url,"/comic/batch-jobs/job/retry");
    assert.equal(button("Regenerate all 2 panels").disabled,true);
    harness.status("completed");
    await harness.flush(async()=>{for(const poll of [...intervals.values()])await poll();});
    assert.equal(harness.completed(),2);
    assert.equal(button("Regenerate all 2 panels").disabled,false);
    // A polling outage must not unlock another paid generation, even before the first response.
    harness.status("running");
    harness.pollError(500);
    await click("Regenerate all 2 panels");
    await click("Confirm regeneration");
    const tick=()=>harness.flush(async()=>{for(const poll of [...intervals.values()])await poll();});
    await tick();
    assert.equal(document.querySelector('[role="alert"]'),null);
    // One successful response resets the consecutive failure count.
    harness.pollError(0);await tick();
    harness.pollError(500);await tick();await tick();
    assert.equal(document.querySelector('[role="alert"]'),null);
    await tick();
    assert.equal(intervals.size,0);
    assert.match(document.querySelector('[role="alert"]').textContent,/Unable to read progress/);
    assert.equal(button("Regenerate all 2 panels").disabled,true);
    assert.equal(document.querySelector(".animate-spin"),null);
    const writesBeforeCheck=writes().length;
    harness.pollError(0);
    await click("Check progress again");
    assert.equal(writes().length,writesBeforeCheck);
    assert.equal(document.querySelector('[role="alert"]'),null);
    assert.equal(intervals.size,1);
    harness.status("completed");await tick();
    assert.equal(harness.completed(),3);
    assert.equal(button("Regenerate all 2 panels").disabled,false);
    // A confirmed missing record refreshes results and returns control to the user.
    harness.status("running");harness.pollError(404);
    await click("Regenerate all 2 panels");await click("Confirm regeneration");
    await harness.flush(()=>{});
    assert.equal(intervals.size,0);
    assert.equal(harness.completed(),4);
    assert.match(document.querySelector('[role="alert"]').textContent,/Task record not found/);
    assert.equal(button("Regenerate all 2 panels").disabled,false);
    assert.equal(writes().length,writesBeforeCheck+1);
    assert.ok(harness.requests.filter(request=>request.method==="get"&&request.url==="/comic/batch-jobs/job")
      .every(request=>request.errorPresentation==="inline"));
    assert.ok(document.querySelector('a[href$="/api/comic/panel-images/panel/panel/v1"]'));
    assert.ok(harness.requests.some(request=>request.url.endsWith("/estimate?provider=openai")));
    assert.ok(harness.requests.some(request=>request.url.endsWith("/estimate?provider=openai&skipDone=false")));
  } finally {
    await harness?.cleanup();for(const undo of restore.reverse())undo();dom.window.close();await unlink(output).catch(()=>{});
  }
});
