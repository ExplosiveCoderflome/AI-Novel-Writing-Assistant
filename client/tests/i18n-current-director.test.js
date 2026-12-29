import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const clientDir = fileURLToPath(new URL("..", import.meta.url));
const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
const buildOptions = { bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic", alias: { "@": path.join(clientDir, "src") }, define: { "import.meta.env": "{}" }, loader: { ".css": "empty" }, logLevel: "silent" };

test("expression states and final review links translate without changing reports or warning severity", async () => {
  const output = path.join(clientDir, "tests", `.current-director-ssr-${process.pid}.mjs`);
  try {
    await build({ ...buildOptions, outfile: output, stdin: { resolveDir: clientDir, loader: "tsx", contents: `
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {setLocale} from './src/i18n';
import {ChapterRuntimeStyleReviewCard as Style} from './src/pages/novels/components/ChapterRuntimePanels';import Delivery from './src/pages/novels/components/NovelBookDeliveryActions';
const report={riskScore:1000,summary:'模型中文总结',violations:Array.from({length:7},(_,i)=>({ruleId:'rule-'+i,ruleName:'模型中文规则名',reason:'模型中文证据',suggestion:'模型中文建议'}))};
const cases=[undefined,{autoRewritten:false,report:null},{autoRewritten:false,report:{...report,violations:[]}},{autoRewritten:false,report},{autoRewritten:true,report}];
const completion={status:'completed',completedChapters:1000,firstChapterId:'chapter/中文',finalReviewRoute:'/novels/novel-id/edit?finalReview=1'};
export async function render(locale){await setLocale(locale);const before=JSON.stringify({cases,completion});const styles=cases.map(styleReview=>renderToStaticMarkup(<Style styleReview={styleReview}/>));const q=new QueryClient();const delivery=renderToStaticMarkup(<QueryClientProvider client={q}><MemoryRouter><Delivery novelId='novel-id' title='用户中文书名' completion={completion}/></MemoryRouter></QueryClientProvider>);q.clear();return{styles,delivery,unchanged:before===JSON.stringify({cases,completion})};}
` } });
    const { render } = await import(pathToFileURL(output).href);
    const en = await render("en"), zh = await render("zh-CN");
    ["Awaiting review", "Review incomplete", "Natural expression", "Expression notes", "Local revision complete"].forEach((text, i) => assert.ok(en.styles[i].includes(text), text));
    for (const text of ["模型中文总结", "模型中文规则名", "模型中文证据", "模型中文建议", "1,000", "Additional expression notes: 1."]) assert.ok(en.styles[3].includes(text), text);
    assert.ok(en.delivery.includes("Review the completed manuscript"));
    assert.ok(en.delivery.includes('href="/novels/novel-id/edit?finalReview=1"'));
    assert.ok(en.delivery.includes("chapter%2F%E4%B8%AD%E6%96%87"));
    const badge = html => html.match(/<div class="([^"]*)">(?:Expression notes|Local revision complete|有表达提醒|已完成局部修订)<\/div>/)?.[1];
    assert.ok(badge(en.styles[3]));
    assert.equal(badge(en.styles[3]), badge(zh.styles[3]));
    assert.notEqual(badge(en.styles[3]), badge(en.styles[4]));
    assert.ok(en.unchanged && zh.unchanged);
  } finally { if (fs.existsSync(output)) fs.unlinkSync(output); }
});

test("final manuscript locale changes retain paragraph edits, discussion drafts and exact confirmation inputs", async () => {
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const output = path.join(clientDir, "tests", `.current-director-drafts-${process.pid}.mjs`), restore = [];
  let harness;
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true };
  for (const key of ["HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "HTMLFormElement", "HTMLButtonElement", "Node", "Element", "Event", "CustomEvent", "MutationObserver"]) globals[key] = dom.window[key];
  for (const [key, value] of Object.entries(globals)) { const previous = Object.getOwnPropertyDescriptor(globalThis, key); restore.push(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]); Object.defineProperty(globalThis, key, { configurable: true, value }); }
  const api = `export const calls=[];export const book={version:'original-book-hash',confirmedVersion:null,chapters:[{id:'chapter-stable',order:1000,title:'用户中文章节',content:'  用户中文第一段\\r\\n\\r\\n用户中文第二段  ',sourceHash:'original-chapter-hash',findings:[{paragraph:1,problem:'模型中文问题',quote:'用户中文第一段',advice:'模型中文意见'}]},{id:'chapter-second',order:1001,title:'用户中文下一章',content:'下一章正文',sourceHash:'next-chapter-hash',findings:[]}]};export async function readFinalReview(id){calls.push(['read',id]);return book;}export async function readFinalDeliveryReadiness(){return null;}export async function inspectChapter(...args){calls.push(['inspect',...args]);return [];}export async function approveManuscript(...args){calls.push(['approve',...args]);return{confirmedVersion:'confirmed-book-hash'};}export async function downloadFinalManuscript(...args){calls.push(['download',...args]);}`;
  try {
    await build({ ...buildOptions, outfile: output, stdin: { resolveDir: clientDir, loader: "tsx", contents: `
import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {setLocale} from './src/i18n';import {FinalReviewDialog} from './src/pages/directorNext/workspace/finalReview/FinalReviewDialog';import {calls,book} from './src/pages/directorNext/workspace/finalReview/api';
export async function mount(){await setLocale('zh-CN');const before=JSON.stringify(book),client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity,gcTime:Infinity},mutations:{retry:false,gcTime:0}}}),root=createRoot(document.getElementById('root'));let closed=0;const flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,20));});await flush(()=>root.render(<QueryClientProvider client={client}><FinalReviewDialog novelId='novel-stable' onClose={()=>closed++}/></QueryClientProvider>));await flush();return{flush,calls,book,closed:()=>closed,locale:locale=>flush(()=>setLocale(locale)),unchanged:()=>before===JSON.stringify(book),cleanup:async()=>{await flush(()=>root.unmount());client.clear();await setLocale('zh-CN');}};}
` }, plugins: [{ name: "controlled-final-review", setup(builder) {
      builder.onResolve({ filter: /(?:\.\/api|finalReview\/api)$/ }, args => args.importer.includes("finalReview") || args.path.includes("finalReview/") ? { path: "final-api", namespace: "fixture" } : undefined);
      builder.onResolve({ filter: /ReviewDiscussion$/ }, () => ({ path: "discussion", namespace: "fixture" }));
      builder.onResolve({ filter: /^@\/components\/ui\/dialog$/ }, () => ({ path: "dialog", namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "tsx", resolveDir: clientDir, contents: args.path === "final-api" ? api : args.path === "dialog" ? "import React from 'react';export const Dialog=({children})=><>{children}</>;export const AppDialogContent=({title,description,children,footer})=><section><h2>{title}</h2><p>{description}</p>{children}<footer>{footer}</footer></section>;" : "import React from 'react';export function ReviewDiscussion(p){return <aside><textarea data-discussion value={p.message} onChange={e=>p.onMessage(e.target.value)}/><button data-accept onClick={()=>p.onAccept([{field:'1',before:p.base['1'],value:'模型中文修订段',reason:'模型中文理由'}])}>Accept fixture suggestion</button></aside>;}" }));
    } }] });
    const { mount } = await import(pathToFileURL(output).href); harness = await mount();
    const doc = dom.window.document, discussion = doc.querySelector("[data-discussion]");
    assert.ok(discussion);
    const button = text => { const node = [...doc.querySelectorAll("button")].find(node => node.textContent === text); assert.ok(node, text); return node; };
    await harness.flush(() => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(discussion, "用户中文未保存问题\n保留原句"); discussion.dispatchEvent(new dom.window.Event("input", { bubbles: true })); doc.querySelector("[data-accept]").click(); });
    await harness.locale("en");
    assert.equal(doc.querySelector("[data-discussion]"), discussion);
    assert.equal(discussion.value, "用户中文未保存问题\n保留原句");
    for (const text of ["Review the completed manuscript", "Chapter 1,000", "Paragraph 1", "模型中文问题", "模型中文修订段", "用户中文第二段"]) assert.ok(doc.body.textContent.includes(text), text);
    assert.deepEqual(harness.calls, [["read", "novel-stable"]]);
    // Simulate unavailable localStorage so Back triggers the localized discard confirmation instead of silent draft persistence.
    const originalSetItem = dom.window.Storage.prototype.setItem;
    dom.window.Storage.prototype.setItem = () => { throw new Error("QuotaExceededError"); };
    try {
      await harness.flush(() => button("Back").click());
    } finally {
      dom.window.Storage.prototype.setItem = originalSetItem;
    }
    assert.ok(doc.body.textContent.includes("Discard unconfirmed paragraph changes and your input?"));
    await harness.flush(() => button("Continue reviewing").click());
    await harness.locale("zh-CN");
    assert.equal(discussion.value, "用户中文未保存问题\n保留原句");
    await harness.locale("en");
    await harness.flush(() => button("Confirm and export the full manuscript as TXT").click());
    assert.deepEqual(harness.calls.slice(1), [["approve", "novel-stable", { version: "original-book-hash", edits: [{ chapterId: "chapter-stable", content: "  模型中文修订段\r\n\r\n用户中文第二段  " }] }], ["download", "novel-stable", "confirmed-book-hash"]]);
    assert.equal(harness.closed(), 1);
    assert.ok(harness.unchanged());
  } finally {
    if (harness) await harness.cleanup();
    restore.reverse().forEach(reset => reset()); dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
