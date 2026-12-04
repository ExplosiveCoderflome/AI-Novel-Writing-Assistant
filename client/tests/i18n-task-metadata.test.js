import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

test("task records render producer metadata without rewriting records, custom labels or source links",async()=>{
  const root=fileURLToPath(new URL("..",import.meta.url)),output=path.join(root,"tests",`.task-metadata-${process.pid}.mjs`);
  try {
    const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';import {setLocale} from './src/i18n';
import Detail from './src/pages/tasks/components/TaskCenterDetailPanel';import {getTaskRecordUiMessages,getTaskStepDefinitions} from '@ai-novel/shared/taskUi';
const noop=()=>{};const task={id:'record-stable',kind:'knowledge_document',title:'用户中文任务',ownerId:'document-stable',ownerLabel:'用户中文文档',status:'failed',progress:0.5,currentStage:'embedding',attemptCount:1,maxAttempts:3,sourceRoute:'/knowledge?documentId=document-stable',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z',retryCountLabel:'1/3',meta:{},lastError:'原始中文诊断',recoveryHint:'建议检查知识文档版本、分块结果、向量模型和共享 RAG 队列占用情况后再重试。',uiMessages:getTaskRecordUiMessages('knowledge_document','failed','embedding')};
const steps=getTaskStepDefinitions('knowledge_document').map(item=>({...item,status:'running'})).concat([{key:'custom-stable',label:'用户中文自定义步骤',status:'idle'}]);
export async function render(locale){await setLocale(locale);const before=JSON.stringify({task,steps});const html=renderToStaticMarkup(<MemoryRouter><Detail task={task} loading={false} onRetryLoad={noop} isAutoDirectorTask={false} currentModelLabel='' noticeSeverity='warning' noticeTitle='' failureIsQualityReminder={false} steps={steps} milestones={[]}/></MemoryRouter>);return {html,unchanged:before===JSON.stringify({task,steps})};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},define:{"import.meta.env":"{}"},outfile:output,logLevel:"silent"});
    const {render}=await import(pathToFileURL(output).href);
    const en=await render("en");
    assert.match(en.html,/Building the semantic index/);
    assert.match(en.html,/Check the document version/);
    assert.match(en.html,/Reading the document/);
    assert.match(en.html,/用户中文任务/);
    assert.match(en.html,/用户中文文档/);
    assert.match(en.html,/用户中文自定义步骤/);
    assert.match(en.html,/原始中文诊断/);
    assert.match(en.html,/href="\/knowledge\?documentId=document-stable"/);
    assert.ok(en.unchanged);
    const zh=await render("zh-CN");
    assert.match(zh.html,/生成向量/);
    assert.match(zh.html,/读取文档/);
    assert.ok(zh.unchanged);
  } finally {if(fs.existsSync(output))fs.unlinkSync(output);}
});
