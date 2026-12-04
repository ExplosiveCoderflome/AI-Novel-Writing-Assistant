import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

test("rich sentences format numeric primitives while retaining literal text and React children",async()=>{
  const root=fileURLToPath(new URL("..",import.meta.url));
  const output=path.join(root,"tests",`.rich-numbers-${process.pid}.mjs`);
  try {
    const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {i18n,setLocale} from './src/i18n';import Text from './src/components/i18n/LocalizedText';
export async function render(locale){await setLocale(locale);i18n.addResourceBundle(locale,'common',{richNumericRegression:'{{amount, number}} · {{zero, number}} · {{plain}} · {{literal}} · {{link}} · {{empty}}'});return renderToStaticMarkup(<Text namespace='common' messageKey='richNumericRegression' values={{amount:1000,zero:0,plain:1000,literal:'<用户中文 & {{amount}}> ',link:<a href='/stable'>用户中文链接</a>,empty:null}}/>);}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},outfile:output,logLevel:"silent"});
    const {render}=await import(pathToFileURL(output).href);
    for(const locale of ["en","zh-CN"]){
      const html=await render(locale);
      assert.match(html,/1,000 · 0 · 1000/);
      assert.match(html,/&lt;用户中文 &amp; \{\{amount\}\}&gt;/);
      assert.match(html,/<a href="\/stable">用户中文链接<\/a>/);
      assert.doesNotMatch(html,/NaN|\uE000/);
    }
  } finally {if(fs.existsSync(output))fs.unlinkSync(output);}
});

test("numeric formatting and reordered translations preserve a stateful React child",async()=>{
  const root=fileURLToPath(new URL("..",import.meta.url));
  const output=path.join(root,"tests",`.rich-number-child-${process.pid}.mjs`);
  const {JSDOM}=createRequire(new URL("../../site/package.json",import.meta.url))("jsdom");
  const dom=new JSDOM('<div id="root"></div>',{url:"http://localhost/"});
  const restore=[];let h;
  for(const [name,value]of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true})){
    const before=Object.getOwnPropertyDescriptor(globalThis,name);
    restore.push(()=>before?Object.defineProperty(globalThis,name,before):delete globalThis[name]);
    Object.defineProperty(globalThis,name,{configurable:true,value});
  }
  try {
    const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React,{act,useState} from 'react';import {createRoot} from 'react-dom/client';import {i18n,setLocale} from './src/i18n';import Text from './src/components/i18n/LocalizedText';
function Stateful(){const [count,setCount]=useState(0);return <button onClick={()=>setCount(count+1)}>用户中文内容 {count}</button>}
export async function mount(){await setLocale('zh-CN');i18n.addResourceBundle('zh-CN','common',{richChildRegression:'{{child}} · {{amount, number}}'});i18n.addResourceBundle('en','common',{richChildRegression:'{{amount, number}} · {{child}}'});const root=createRoot(document.getElementById('root'));const flush=fn=>act(async()=>{await fn?.()});await flush(()=>root.render(<Text namespace='common' messageKey='richChildRegression' values={{amount:1000,child:<Stateful/>}}/>));return {flush,locale:value=>flush(()=>setLocale(value)),cleanup:async()=>{await flush(()=>root.unmount());await setLocale('zh-CN')}};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},outfile:output,logLevel:"silent"});
    h=await (await import(pathToFileURL(output).href)).mount();
    const button=dom.window.document.querySelector("button");
    await h.flush(()=>button.click());
    assert.match(button.textContent,/用户中文内容 1/);
    await h.locale("en");
    assert.equal(dom.window.document.querySelector("button"),button);
    assert.match(button.textContent,/用户中文内容 1/);
    assert.match(dom.window.document.getElementById("root").textContent,/^1,000 · 用户中文内容 1/);
    await h.locale("zh-CN");
    assert.equal(dom.window.document.querySelector("button"),button);
    assert.match(button.textContent,/用户中文内容 1/);
  } finally {
    await h?.cleanup();restore.reverse().forEach(fn=>fn());dom.window.close();
    if(fs.existsSync(output))fs.unlinkSync(output);
  }
});
