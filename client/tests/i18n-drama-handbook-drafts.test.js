import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";

test("switching languages preserves the episode tab, handbook edits, and save payloads", async () => {
  const client = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(client, "tests", `.i18n-drama-handbook-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true };
  for (const key of ["HTMLElement", "HTMLFormElement", "HTMLSelectElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement", "Node", "NodeFilter", "Element", "DocumentFragment", "Event", "CustomEvent", "MutationObserver"]) globals[key] = dom.window[key];
  const restore = Object.entries(globals).map(([key, value]) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    return () => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key];
  });
  let h;
  try {
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: { resolveDir: client, loader: "tsx", contents: `
import React,{act,useState} from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter,Routes,Route} from "react-router-dom";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {queryKeys} from "./src/api/queryKeys";
import {apiClient} from "./src/api/client";
import {setLocale} from "./src/i18n";
import Drama from "./src/pages/drama/DramaProjectPage";
import Handbook from "./src/pages/worlds/components/workspace/WorldHandbookEditor";
import {dramaProjectLabel,dramaTrackLabel} from "./src/pages/drama/dramaDisplay";
const project = { id:"project-7",title:"我的短剧",source:"original",status:"strategized",track:"counterattack",targetEpisodes:12,
  sourceBundle:{synopsis:"原有故事",beats:'[{"summary":"模型中文节拍"}]',hardFacts:"[]"},strategy:'{"positioning":"中文策略正文","外部字段":"扩展策略正文"}',
  episodes:[{id:"ep-7",order:7,title:"第七集标题",content:"原始中文台本",status:"needs_repair",
    qualityFlags:JSON.stringify({status:"repairable",score:{hook:7},flags:[{severity:"high",code:"custom-code",evidence:"模型的证据",suggestion:"模型的建议"}]})}] };
const structure={profile:{identity:"手册原文",summary:"世界原文",coreConflict:"",tone:"",themes:[]},rules:{summary:"",axioms:[],sharedConsequences:[]},forces:[],locations:[],relations:{forceRelations:[]}};
const bindingSupport={};
const worldSaves=[],requests=[];
function World(){
  const [draft,setDraft]=useState(null);
  return <Handbook draft={draft} setDraft={setDraft} initialPayload={{structure,bindingSupport}} onSave={async(...args)=>{worldSaves.push(args);throw new Error("simulated failure")}}/>;
}
export async function mount(){
  await setLocale("zh-CN");
  const cache=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity,staleTime:Infinity},mutations:{gcTime:Infinity}}});
  cache.setQueryData(queryKeys.drama.project(project.id),{data:project});
  for (const key of [queryKeys.drama.characterLibrary(project.id),queryKeys.drama.videoProviders,queryKeys.drama.ttsProviders]) cache.setQueryData(key,{data:[]});
  apiClient.defaults.adapter=async config=>{
    requests.push([config.method,config.url,config.data && JSON.parse(config.data)]);
    return {status:200,statusText:"OK",headers:{},config,data:{data:config.url==="/drama/projects/project-7"?project:[]}};
  };
  const root=createRoot(document.getElementById("root"));
  const flush=fn=>act(async()=>{await fn();await new Promise(resolve=>setTimeout(resolve,10))});
  await flush(()=>root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={["/drama/projects/project-7"]}><Routes><Route path="/drama/projects/:id" element={<div id="drama"><Drama/></div>}/></Routes></MemoryRouter><div id="handbook"><World/></div></QueryClientProvider>));
  return {flush,requests,worldSaves,locale:language=>flush(()=>setLocale(language)),unknownLabels:[dramaProjectLabel("status","new-status"),dramaTrackLabel("自定义赛道")],
    cleanup:async()=>{await flush(()=>root.unmount());cache.clear();await setLocale("zh-CN")}};
}
` },
      bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      alias: { "@": path.join(client, "src") }, define: { "import.meta.env": "{}" }, plugins: [nodeStyles], outfile: output, logLevel: "silent",
    });
    h = await (await import(pathToFileURL(output).href)).mount();
    const drama = document.getElementById("drama");
    const handbook = document.getElementById("handbook");
    const click = (area, label) => h.flush(() => {
      const button = [...area.querySelectorAll("button")].find(node => node.textContent.trim() === label);
      assert.ok(button, label);
      button.click();
    });
    const change = (node, text) => h.flush(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value").set.call(node, text);
      node.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    assert.deepEqual(h.unknownLabels, ["new-status", "自定义赛道"]);
    await click(drama, "分集台本");
    await click(handbook, "整理世界概要");
    const script = drama.querySelectorAll("textarea")[2];
    const identity = handbook.querySelector("input");
    await change(script, "手改中文台本");
    await change(identity, "手改世界身份");
    await click(handbook, "保存手册");
    assert.match(handbook.querySelector('[role="alert"]').textContent, /手册保存失败/);
    const callsBeforeSwitch = h.requests.length;
    await h.locale("en");
    assert.equal(h.requests.length, callsBeforeSwitch);
    assert.equal(drama.querySelectorAll("textarea")[2], script);
    assert.equal(handbook.querySelector("input"), identity);
    assert.equal(script.value, "手改中文台本");
    assert.equal(identity.value, "手改世界身份");
    assert.match(drama.textContent, /This episode has unsaved changes/);
    assert.match(drama.textContent, /Revise episode 7/);
    assert.match(drama.textContent, /Opening hook/);
    assert.match(drama.textContent, /Major/);
    assert.match(drama.textContent, /模型的证据/);
    assert.match(handbook.textContent, /Your handbook has unsaved changes/);
    assert.match(handbook.querySelector('[role="alert"]').textContent, /Couldn’t save the handbook/);
    assert.equal(h.worldSaves[0][0].profile.identity, "手改世界身份");
    assert.equal(h.worldSaves.length, 1);
    await click(drama, "Drama strategy");
    assert.match(drama.textContent, /Target audience/);
    assert.match(drama.textContent, /中文策略正文/);
    assert.match(drama.textContent, /外部字段/);
    await click(drama, "Episode scripts");
    assert.equal(drama.querySelectorAll("textarea")[2].value, "手改中文台本");
    await click(drama, "Save edits");
    const writes = h.requests.filter(([method]) => method !== "get");
    assert.deepEqual(writes, [["patch", "/drama/projects/project-7/episodes/7", { title: "第七集标题", hookOpening: null, cliffhanger: null, content: "手改中文台本", durationSec: null }]]);
  } finally {
    if (h) await h.cleanup();
    restore.reverse().forEach(fn => fn());
    dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
