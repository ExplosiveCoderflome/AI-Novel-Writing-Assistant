import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

test("switching language keeps a real live subscription and its raw session identity", async () => {
  const {JSDOM}=createRequire(new URL("../../site/package.json",import.meta.url))("jsdom");
  const dom=new JSDOM('<div id="root"></div>',{url:"http://localhost/",pretendToBeVisual:true});
  const restore=[];
  const root=fileURLToPath(new URL("../",import.meta.url));
  const output=path.join(root,"tests",`.i18n-live-feed-${process.pid}-${Date.now()}.mjs`);
  let h;
  try {
    for(const [name,value]of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true})){
      const original=Object.getOwnPropertyDescriptor(globalThis,name);restore.push(()=>original?Object.defineProperty(globalThis,name,original):delete globalThis[name]);Object.defineProperty(globalThis,name,{configurable:true,value});
    }
    const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {useLlmLiveFeed} from './src/hooks/useLlmLiveFeed';import {setLocale,useTranslation,localizeMessage} from './src/i18n';
export async function mount(){await setLocale('zh-CN');const requests=[];const originalFetch=globalThis.fetch;globalThis.fetch=async(url,options)=>{const request={url,signal:options.signal};requests.push(request);const body=new ReadableStream({start(controller){request.send=frame=>controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(frame)+'\\n\\n'))}});return {ok:true,body};};let feed;function Harness(){useTranslation('liveExecution');feed=useLlmLiveFeed({enabled:true,taskId:'task-stable'});return <output>{feed.latestSession?localizeMessage(feed.latestSession.phaseUiMessage,feed.latestSession.phaseMessage):''}</output>;}const root=createRoot(document.getElementById('root'));const flush=async fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,100))});await flush(()=>root.render(<Harness/>));return {requests,get feed(){return feed},flush,locale:async value=>flush(()=>setLocale(value)),cleanup:async()=>{await flush(()=>root.unmount());globalThis.fetch=originalFetch;await setLocale('zh-CN')}};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},define:{"import.meta.env":"{}"},outfile:output,logLevel:"silent"});
    h=await (await import(pathToFileURL(output).href)).mount();
    assert.equal(h.requests.length,1);
    const snapshot={context:{interactionId:"session-stable",label:"用户中文调用名",mode:"text",taskId:"task-stable",promptText:"用户中文提示词"},seq:2,phase:"validating",phaseMessage:"正在检查生成结果",phaseUiMessage:{key:"liveExecution:presentation.systemChecking"},preview:"模型中文正文",reasoning:"模型中文推理",totalChars:6,totalReasoningChars:6,startedAt:"2026-12-01T00:00:00Z",updatedAt:"2026-12-01T00:00:01Z"};
    await h.flush(()=>h.requests[0].send({type:"snapshot",sessions:[snapshot]}));
    const original=h.feed.latestSession;
    const before=JSON.stringify(original);
    assert.equal(dom.window.document.querySelector("output").textContent,"正在检查生成结果");
    await h.locale("en");
    assert.equal(dom.window.document.querySelector("output").textContent,"Checking the generated result");
    assert.equal(h.feed.latestSession,original);
    assert.equal(JSON.stringify(h.feed.latestSession),before);
    assert.equal(h.requests.length,1);
    assert.equal(h.requests[0].signal.aborted,false);
    assert.match(h.requests[0].url,/taskId=task-stable/);
    await h.flush(()=>h.requests[0].send({type:"event",event:{type:"phase_changed",seq:3,at:"2026-12-01T00:00:02Z",interactionId:"session-stable",phase:"applying",message:"旧服务端原始说明"}}));
    assert.equal(h.feed.latestSession.phaseUiMessage,undefined);
    assert.equal(dom.window.document.querySelector("output").textContent,"旧服务端原始说明");
    assert.equal(h.feed.latestSession.preview,"模型中文正文");
    assert.equal(h.feed.latestSession.reasoning,"模型中文推理");
    assert.equal(h.requests.length,1);
    await h.locale("zh-CN");
    assert.equal(h.requests.length,1);
  } finally {
    await h?.cleanup();
    if(fs.existsSync(output))fs.unlinkSync(output);
    dom.window.close();restore.reverse().forEach(fn=>fn());
  }
});
