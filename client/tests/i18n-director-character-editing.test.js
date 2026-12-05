import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath, pathToFileURL} from "node:url";
import {nodeStyles} from "./support/nodeStyles.js";

test("director character editors preserve drafts, impact identities, future boundaries and raw profile data across locales", async () => {
  const client = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(client, "tests", `.character-locale-${process.pid}.mjs`);
  const {JSDOM} = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', {url: "http://localhost/"});
  const restore = [];
  const globals = {window: dom.window, document: dom.window.document, navigator: dom.window.navigator, localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true};
  for (const key of ["HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "Element", "Node", "Event", "CustomEvent", "MutationObserver"]) globals[key] = dom.window[key];
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
    Object.defineProperty(globalThis, key, {configurable: true, value});
  }
  let h;
  try {
    const {build} = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin: {loader: "tsx", resolveDir: client, contents: `
import React,{act,createRef} from "react";import{createRoot}from"react-dom/client";
import{QueryClient,QueryClientProvider}from"@tanstack/react-query";
import{setLocale}from"./src/i18n";import{apiClient}from"./src/api/client";
import{CharacterProfileEditor}from"./src/pages/directorNext/workspace/characters/CharacterProfileEditor";
import{CharacterForwardAdjustDialog}from"./src/pages/directorNext/workspace/characters/CharacterForwardAdjustDialog";
import{CharacterDetail}from"./src/pages/directorNext/workspace/assets/CharacterDetail";
import{characterProfileFields,characterProfileLabels as rawLabels}from"@ai-novel/shared/types/director/characterProfile";
import{characterFieldLabel,characterProfileResourceLabel}from"./src/pages/directorNext/workspace/characters/presentation";
import{getDirectorCharacterProfile}from"./src/api/directorCharacterProfile";
export const fields=Object.fromEntries(characterProfileFields.map(field=>[field,field==="name"?"阿黎":field==="role"?"船长":"用户中文"+field]));
const suggestion=(id,resourceType,applyMode)=>({candidateId:id,resourceType,resourceId:"resource-"+id,title:"模型中文资料"+id,field:"content",before:"原始中文资料",after:applyMode==="replace"?"模型中文建议":null,updatedAt:"updated-stable",reason:"模型中文理由",confidence:0.9,applyMode,...(resourceType==="prose"?{paragraphs:[{paragraph:2,before:"第二段原文"}]}:{})});
export async function mount(kind,blocked=false){await setLocale("zh-CN");const calls=[],ref=createRef(),state={empty:false,conflict:false},profile={fields:{...fields},editBlockedReason:null,renameBlockedReason:blocked?"原始中文改名限制":null},preview={effectiveFromChapterOrder:3,fingerprint:"a".repeat(64),fields:{currentState:"中文原状态",currentGoal:"中文原目标",development:"中文成长弧"},blockedReason:null,affectedPlans:[{planId:"plan-stable",chapterOrder:4,title:"用户中文章节",characterIds:["character-stable"]}]},suggestions=[suggestion("replace-stable","synopsis","replace"),suggestion("review-stable","world","review"),suggestion("prose-stable","prose","review")];
apiClient.defaults.adapter=async config=>{const body=config.data&&JSON.parse(config.data);calls.push({url:config.url,method:config.method,body,params:config.params});let data;if(state.empty)data=null;else if(config.url.endsWith("/conversation"))data=[];else if(config.url.endsWith("/profile/impact/apply"))data={appliedSuggestionCount:body.suggestions.length,proseSuggestions:body.suggestions.filter(s=>s.resourceType==="prose")};else if(config.url.endsWith("/profile/impact"))data={character:{id:"character-stable",name:fields.name,before:fields,after:{...fields,...Object.fromEntries(body.changes.map(c=>[c.field,c.after]))},updatedAt:"character-updated-stable"},candidates:suggestions.map(s=>({...s,id:s.candidateId,evidence:"模型中文证据"})),suggestions,prompt:null};else if(config.url.endsWith("/profile"))data=profile;else if(config.url.endsWith("/forward-adjust/preview"))data=preview;else if(config.url.endsWith("/forward-adjust")){if(state.conflict)throw Object.assign(new Error("中文版本冲突"),{config,response:{status:409,data:{error:"中文版本冲突"}}});data={effectiveFromChapterOrder:3};}else throw Error("Unexpected mock endpoint "+config.url);return{config,status:200,statusText:"OK",headers:{},data:{success:true,data}};};
const root=createRoot(document.getElementById("root")),cache=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{retry:false,gcTime:0}}});let saved=[],closed=0,exited=0;const character={id:"character-stable",name:fields.name,...fields};const flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,15))});await flush(()=>root.render(<QueryClientProvider client={cache}>{kind==="profile"?<CharacterProfileEditor novelId="novel-stable" character={character} ref={ref} onSaved={result=>saved.push(result)}/>:kind==="forward"?<CharacterForwardAdjustDialog novelId="novel-stable" character={character} initialPreview={preview} onClose={()=>closed++}/>:<CharacterDetail character={kind==="empty"?{id:character.id,name:character.name}:character} onCharacter={()=>{}} onEditCharacter={()=>{}} canAdjust/>}</QueryClientProvider>));await flush();return{calls,state,profile,preview,suggestions,ref,flush,locale:value=>flush(()=>setLocale(value)),saved:()=>saved,closed:()=>closed,exited:()=>exited,requestExit:()=>flush(()=>ref.current.requestExit(()=>exited++)),keys:()=>cache.getQueryCache().getAll().map(q=>JSON.stringify(q.queryKey)),emptyProfile:()=>getDirectorCharacterProfile("novel-stable","character-stable"),labels:()=>({name:rawLabels.name,field:characterFieldLabel("name"),unknown:characterFieldLabel("constructor"),resource:characterProfileResourceLabel("prose"),custom:characterProfileResourceLabel("模型自定义类型")}),cleanup:async()=>{await flush(()=>root.unmount());cache.clear();await setLocale("zh-CN")}};}
`}, bundle: true, platform: "node", packages: "external", jsx: "automatic", format: "esm", outfile: output,
      alias: {"@": path.join(client, "src")}, define: {"import.meta.env": "{}"}, logLevel: "silent",
      plugins: [nodeStyles, {name: "character-dialog-shell", setup(builder) {
        builder.onResolve({filter: /^@\/components\/ui\/dialog$/}, () => ({path: "dialog", namespace: "fixture"}));
        builder.onLoad({filter: /.*/, namespace: "fixture"}, () => ({loader: "tsx", contents: 'import React from "react";export const Dialog=({children,onOpenChange})=><section><button data-close onClick={()=>onOpenChange(false)}>close fixture</button>{children}</section>;export const AppDialogContent=({title,description,footer,children})=><section><h2>{title}</h2><p>{description}</p>{children}<footer>{footer}</footer></section>;', resolveDir: client}));
      }}],
    });
    const runtime = await import(pathToFileURL(output).href), doc = dom.window.document;
    const button = text => {const node = [...doc.querySelectorAll("button")].find(el => el.textContent.trim() === text);assert.ok(node, "Missing button: " + text);return node;};
    const field = text => {const label = [...doc.querySelectorAll("label")].find(el => el.firstElementChild?.textContent === text || el.htmlFor && el.textContent === text);assert.ok(label, "Missing field: " + text);return label.htmlFor ? doc.getElementById(label.htmlFor) : label.querySelector("input,textarea");};
    const change = (node, value) => {assert.ok(node);Object.getOwnPropertyDescriptor(node.tagName === "INPUT" ? dom.window.HTMLInputElement.prototype : dom.window.HTMLTextAreaElement.prototype, "value").set.call(node, value);node.dispatchEvent(new dom.window.Event("input", {bubbles: true}));};
    const click = node => h.flush(() => node.click());

    h = await runtime.mount("profile");
    const role = field("角色身份"), name = field("姓名"), original = JSON.stringify(h.profile);
    await h.flush(() => change(role, " "));
    await click(button("检查受影响资料"));
    assert.ok(doc.body.textContent.includes("请填写角色身份。"));
    await h.locale("en");
    assert.ok(doc.body.textContent.includes("Enter the character’s role."));
    assert.equal(field("Character Identity").value, " ");
    assert.equal(h.calls.some(call => call.method !== "get"), false);
    await h.locale("zh-CN");
    await h.flush(() => change(role, " 用户中文新身份 "));
    const message = doc.querySelector(".agent-conversation textarea");
    assert.ok(message);
    await h.flush(() => change(message, "用户中文未发送讨论"));
    const calls = h.calls.length, keys = h.keys();
    role.focus();
    await h.locale("en");
    assert.equal(field("Character Identity"), role);
    assert.equal(field("Name"), name);
    assert.equal(doc.activeElement, role);
    assert.equal(role.value, " 用户中文新身份 ");
    assert.equal(message.value, "用户中文未发送讨论");
    assert.equal(h.calls.length, calls);
    assert.deepEqual(h.keys(), keys);
    assert.deepEqual(h.labels(), {name: "姓名", field: "Name", unknown: "constructor", resource: "Manuscript", custom: "模型自定义类型"});
    await click(button("Check affected material"));
    const checkboxes = [...doc.querySelectorAll('input[type="checkbox"]')];
    assert.deepEqual(checkboxes.map(el => [el.checked, el.disabled]), [[true, false], [false, true], [true, false]]);
    await click(checkboxes[0]);
    await h.locale("zh-CN");
    assert.deepEqual([...doc.querySelectorAll('input[type="checkbox"]')], checkboxes);
    assert.deepEqual(checkboxes.map(el => el.checked), [false, false, true]);
    assert.ok(doc.body.textContent.includes("模型中文理由"));
    await click(button("确认保存并应用所选建议"));
    const save = h.calls.find(call => call.url.endsWith("/impact/apply"));
    assert.deepEqual(save.body.changes, [{field: "role", before: "船长", after: "用户中文新身份"}]);
    assert.equal(save.body.expectedCharacterUpdatedAt, "character-updated-stable");
    assert.deepEqual(save.body.suggestions, [h.suggestions[2]]);
    assert.deepEqual(h.saved()[0].proseSuggestions, [h.suggestions[2]]);
    assert.equal(JSON.stringify(h.profile), original);
    await h.cleanup();h = null;

    h = await runtime.mount("profile", true);
    assert.equal(field("姓名").readOnly, true);
    await h.flush(() => change(field("角色身份"), "用户中文待丢弃草稿"));
    await h.requestExit();
    await h.locale("en");
    assert.equal(field("Name").readOnly, true);
    assert.ok(doc.body.textContent.includes("Choose Change name to select a rename method"));
    assert.equal(h.exited(), 0);
    await click(button("Continue editing"));
    assert.equal(field("Character Identity").value, "用户中文待丢弃草稿");
    await h.requestExit();
    await click(button("Discard changes"));
    assert.equal(h.exited(), 1);
    assert.equal(h.calls.some(call => call.method !== "get"), false);
    h.state.empty = true;
    const emptyError = await h.emptyProfile().catch(error => error);
    assert.equal(emptyError.message, "No character profile was returned.");
    await h.locale("zh-CN");
    assert.equal(emptyError.message, "没有读取到角色资料。");
    await h.cleanup();h = null;

    h = await runtime.mount("forward");
    const state = field("当前状态"), fingerprint = h.preview.fingerprint;
    await h.flush(() => change(state, " 用户中文后续状态 "));
    await h.locale("en");
    assert.equal(field("Current state"), state);
    assert.equal(state.value, " 用户中文后续状态 ");
    assert.ok(doc.body.textContent.includes("Chapters 1–2 are unaffected"));
    assert.ok(doc.body.textContent.includes("用户中文章节"));
    assert.equal(h.calls.length, 0);
    await click(doc.querySelector("[data-close]"));
    assert.ok(button("Continue editing"));
    await click(button("Continue editing"));
    h.state.conflict = true;
    await click(button("Save adjustments"));
    const forward = h.calls.find(call => call.method === "post");
    assert.deepEqual(forward.body, {effectiveFromChapterOrder: 3, fingerprint, fields: {currentState: "用户中文后续状态"}});
    await h.locale("zh-CN");
    assert.equal(button("保存调整").disabled, true);
    assert.equal(state.value, " 用户中文后续状态 ");
    assert.ok(doc.body.textContent.includes("中文版本冲突"));
    assert.equal(h.closed(), 0);
    await click(button("重新预览并重置表单"));
    assert.equal(state.value, "中文原状态");
    await h.flush(() => change(state, "用户中文最终状态"));
    h.state.conflict = false;
    await click(button("保存调整"));
    assert.equal(h.closed(), 1);
    await h.cleanup();h = null;

    h = await runtime.mount("detail");
    const savedRow = [...doc.querySelectorAll("dl > div")].find(el => el.querySelector("dt").textContent === "故事作用");
    const value = savedRow.querySelector("dd").textContent;
    await h.locale("en");
    assert.equal([...doc.querySelectorAll("dl > div")].find(el => el.querySelector("dt").textContent === "Story role"), savedRow);
    assert.equal(savedRow.querySelector("dd").textContent, value);
    assert.equal(h.calls.length, 0);
    await h.cleanup();h = null;
    h = await runtime.mount("empty");
    await h.locale("en");
    assert.equal([...doc.querySelectorAll("p")].filter(el => el.textContent === "No detailed settings have been saved for this section.").length, 4);
  } finally {
    if (h) await h.cleanup();
    restore.reverse().forEach(reset => reset());
    dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
