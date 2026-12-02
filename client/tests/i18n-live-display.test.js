import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

test("the actual live dialog displays current system language and preserves raw call content", async () => {
  const root=fileURLToPath(new URL("../",import.meta.url));
  const output=path.join(root,"tests",`.i18n-live-display-${process.pid}-${Date.now()}.mjs`);
  const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import LiveExecutionDialog from './src/components/liveExecution/LiveExecutionDialog';import {setLocale} from './src/i18n';
const session={context:{interactionId:'session-stable',label:'用户中文调用名',mode:'structured',provider:'provider-stable',model:'model-stable',promptText:'用户中文提示词'},seq:5,phase:'validating',phaseMessage:'正在检查生成结果',phaseUiMessage:{key:'liveExecution:presentation.systemChecking'},preview:'模型原始中文输出',reasoning:'模型原始中文推理',totalChars:8,totalReasoningChars:1000,startedAt:new Date(Date.now()-1500).toISOString(),updatedAt:new Date().toISOString(),tokenUsage:{promptTokens:1000,completionTokens:5,reasoningTokens:null,totalTokens:1005,inputCache:{cacheUsageStatus:'reported',cacheHitTokens:0,cacheMissTokens:1000}}};
export async function render(locale,unknown=false){await setLocale(locale);const current=unknown?{...session,phase:'failed',phaseMessage:'上游原始中文诊断',phaseUiMessage:{key:'unknown:phase'}}:session;globalThis.__liveDisplayFeed={clearSessions:()=>{},connected:true,connectionState:'connected',sessions:[current]};const before=JSON.stringify(current);const html=renderToStaticMarkup(<LiveExecutionDialog autoOpenOnActivity={false}/>);delete globalThis.__liveDisplayFeed;return {html,unchanged:before===JSON.stringify(current)};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},define:{"import.meta.env":"{}"},outfile:output,logLevel:"silent",plugins:[{name:"inline-live-view",setup(builder){
      // Test actual dialog content without a portal or browser acceptance flow.
      builder.onResolve({filter:/^@radix-ui\/react-dialog$/},()=>({path:"dialog",namespace:"inline-live"}));
      builder.onLoad({filter:/.*/,namespace:"inline-live"},()=>({contents:"import React from 'react';"+["Root","Portal","Content","Title","Description","Close"].map(name=>"export const "+name+"=({children})=><div>{children}</div>;").join(""),loader:"tsx",resolveDir:root}));
      builder.onLoad({filter:/hooks[\\/]useLlmLiveFeed\.ts$/},()=>({contents:"export function useLlmLiveFeed(){return globalThis.__liveDisplayFeed}",loader:"ts"}));
    }}]});
    const {render}=await import(pathToFileURL(output).href);
    const en=await render("en");
    assert.match(en.html,/Checking the generated result/);
    assert.match(en.html,/1 active generation/);
    assert.match(en.html,/1,000/);
    assert.match(en.html,/Reasoning · 1,000 characters/);
    assert.match(en.html,/用户中文调用名/);
    assert.match(en.html,/模型原始中文输出/);
    assert.match(en.html,/模型原始中文推理/);
    assert.match(en.html,/provider-stable/);
    assert.doesNotMatch(en.html,/正在检查生成结果/);
    assert.ok(en.unchanged);
    const unknown=await render("en",true);
    assert.match(unknown.html,/上游原始中文诊断/);
    assert.doesNotMatch(unknown.html,/unknown:phase/);
    const zh=await render("zh-CN");
    assert.match(zh.html,/正在检查生成结果/);
    assert.ok(zh.unchanged);
  } finally {if(fs.existsSync(output))fs.unlinkSync(output);delete globalThis.__liveDisplayFeed;}
});
