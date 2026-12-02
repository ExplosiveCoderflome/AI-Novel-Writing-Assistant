import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

test("appearance language changes preserve the same draft and face presets save their original creative snippets", async () => {
  const {JSDOM} = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', {url:"http://localhost/",pretendToBeVisual:true});
  const restore = [];
  const clientRoot = fileURLToPath(new URL("../", import.meta.url));
  const output = path.join(clientRoot,"tests",`.comic-appearance-${process.pid}-${Date.now()}.mjs`);
  let harness;
  try {
    for (const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,Element:dom.window.Element,Node:dom.window.Node,Document:dom.window.Document,Event:dom.window.Event,CustomEvent:dom.window.CustomEvent,IS_REACT_ACT_ENVIRONMENT:true})) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis,name);
      restore.push(()=>descriptor?Object.defineProperty(globalThis,name,descriptor):delete globalThis[name]);
      Object.defineProperty(globalThis,name,{configurable:true,value});
    }
    const {build} = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin:{resolveDir:clientRoot,loader:"tsx",contents:`
import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {VisualAnchorEditor} from './src/pages/comic/project/characters/appearance/VisualAnchorEditor';import {apiClient} from './src/api/client';import {setLocale} from './src/i18n';
export async function mount(){await setLocale('zh-CN');const requests=[];apiClient.defaults.adapter=async config=>{requests.push({method:config.method,url:config.url,data:typeof config.data==='string'?JSON.parse(config.data):config.data});return {data:{success:true,data:{}},status:200,statusText:'OK',headers:{},config};};const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0},mutations:{retry:false,gcTime:0}}});const root=createRoot(document.getElementById('root'));const flush=async fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,15))});const character={id:'character-stable',name:'用户中文角色',visualAnchor:JSON.stringify({description:'旧中文外貌'})};await flush(()=>root.render(<QueryClientProvider client={client}><VisualAnchorEditor character={character}/></QueryClientProvider>));return {requests,flush,locale:async value=>flush(()=>setLocale(value)),cleanup:async()=>{await flush(()=>root.unmount());client.clear();await setLocale('zh-CN')}};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(clientRoot,"src")},define:{"import.meta.env":"{}"},outfile:output,logLevel:"silent"});
    harness = await (await import(pathToFileURL(output).href)).mount();
    const button = label => [...dom.window.document.querySelectorAll("button")].find(node=>node.textContent.trim()===label);
    await harness.flush(()=>button("编辑").click());
    const [appearance,override] = dom.window.document.querySelectorAll("textarea");
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype,"value").set;
    await harness.flush(()=>{setter.call(appearance,"用户未保存中文外貌");appearance.dispatchEvent(new dom.window.Event("input",{bubbles:true}));});
    await harness.flush(()=>button("+ 圆脸").click());
    const round = "脸型圆润饱满，下巴线条柔和不尖锐，round soft face, gentle rounded jawline";
    const square = "脸型方正，下颌角清晰，square face shape, defined jawline angle";
    assert.equal(override.value,round);
    assert.deepEqual(harness.requests,[]);
    await harness.locale("en");
    const fields = dom.window.document.querySelectorAll("textarea");
    assert.equal(fields[0],appearance);
    assert.equal(fields[1],override);
    assert.equal(appearance.value,"用户未保存中文外貌");
    assert.equal(override.value,round);
    assert.ok(button("+ Round face"));
    assert.deepEqual(harness.requests,[]);
    await harness.flush(()=>button("+ Square face").click());
    assert.equal(override.value,`${round}；${square}`);
    await harness.flush(()=>button("Save").click());
    assert.equal(harness.requests.length,1);
    assert.equal(harness.requests[0].method,"patch");
    assert.equal(harness.requests[0].url,"/comic/characters/character-stable/visual-anchor");
    assert.deepEqual(harness.requests[0].data,{appearance:"用户未保存中文外貌",faceShapeOverride:`${round}；${square}`});
  } finally {
    await harness?.cleanup();
    if (fs.existsSync(output)) fs.unlinkSync(output);
    dom.window.close();
    restore.reverse().forEach(fn=>fn());
  }
});
