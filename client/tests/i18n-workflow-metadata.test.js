import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('real workflow summary metadata renders in run history and the book shelf without changing content or navigation',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),output=path.join(root,'tests',`.workflow-metadata-${process.pid}.mjs`);
 const {mapNovelAutoDirectorTaskSummary}=createRequire(import.meta.url)(fileURLToPath(new URL('../../server/dist/services/task/novelWorkflowTaskSummary.js',import.meta.url)));
 const summary=mapNovelAutoDirectorTaskSummary({id:'stable-workflow',status:'waiting_approval',progress:0.5,currentStage:'chapter_execution',currentItemKey:'chapter_execution',currentItemLabel:'用户中文章节',checkpointType:'chapter_batch_ready',checkpointSummary:'用户中文历史记录',lastError:null,updatedAt:new Date('2026-12-01T00:00:00Z')});
 try{
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';
import {setLocale} from './src/i18n';import Detail from './src/pages/tasks/components/TaskCenterDetailPanel';import {buildWorkflowDisplay} from './src/pages/novels/components/list/novelListViewModel';import {getWorkflowBadge,getWorkflowDescription,canContinueDirector,canEnterChapterExecution} from './src/lib/novelWorkflowTaskUi';
const noop=()=>{};
export async function render(locale,summary){await setLocale(locale);const task={...summary,kind:'novel_workflow',title:'用户中文任务',ownerId:'stable-novel',ownerLabel:'用户中文书名',attemptCount:1,maxAttempts:3,sourceRoute:'/lab/director/stable-novel?directorTaskId=stable-workflow',createdAt:'2026-12-01T00:00:00Z',retryCountLabel:'1/3',meta:{}};const before=JSON.stringify({task,summary});const html=renderToStaticMarkup(<MemoryRouter><Detail task={task} loading={false} onRetryLoad={noop} isAutoDirectorTask={false} currentModelLabel='' noticeSeverity='warning' noticeTitle='' failureIsQualityReminder={false} steps={[]} milestones={[]}/></MemoryRouter>);return {html,display:buildWorkflowDisplay({id:'stable-novel',narrativeForm:'long_novel',latestAutoDirectorTask:summary}),badge:getWorkflowBadge(summary),description:getWorkflowDescription(summary),canContinue:canContinueDirector(summary),canEnter:canEnterChapterExecution(summary),unchanged:before===JSON.stringify({task,summary})};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
  const {render}=await import(pathToFileURL(output).href);
  const en=await render('en',summary);
  assert.match(en.html,/Chapters 1–10 ready for chapter writing/);
  assert.match(en.html,/Pacing and chapter planning/);
  assert.match(en.html,/用户中文任务/);
  assert.match(en.html,/用户中文章节/);
  assert.match(en.html,/用户中文历史记录/);
  assert.match(en.html,/href="\/lab\/director\/stable-novel\?directorTaskId=stable-workflow"/);
  assert.match(en.display.label,/Chapters 1–10 ready/);
  assert.equal(en.badge.label,en.display.label);
  assert.match(en.description,/chapters 1–10/);
  assert.equal(en.display.currentStage,'Chapter writing');
  assert.equal(en.display.lastHealthyStage,'Pacing and chapter planning');
  assert.ok(en.unchanged);
  const zh=await render('zh-CN',summary);
  assert.match(zh.html,/第 1-10 章已可进入章节执行/);
  assert.equal(en.canContinue,zh.canContinue);
  assert.equal(en.canEnter,zh.canEnter);
  assert.ok(zh.unchanged);
 }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
