import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

test("director controls translate without changing task identity, saved scope or recovery commands", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.i18n-novel-editor-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: { resolveDir: root, loader: "tsx", contents: `
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {setLocale,i18n} from './src/i18n';
import {useNovelEditorDirectorPresentation} from './src/pages/novels/novelEditor/director/useNovelEditorDirectorPresentation';
import {resolveAutoExecutionScopeLabel,buildContinueAutoExecutionActionLabel,buildTakeoverTitle} from './src/pages/novels/novelEditTakeover.shared';
export async function render(locale,manual=false,pending=false,running=false,liveAction=null){
 await setLocale(locale);const calls=[];
 const task={id:'director-stable',kind:'novel_auto_director',status:'waiting_approval',checkpointType:'candidate_selection_required',pendingManualRecovery:manual,title:'用户中文任务名',meta:{seedPayload:{autoExecution:{scopeLabel:'保存的中文执行范围',totalChapterCount:4}}}};
 if(running){task.status='running';task.checkpointType='chapter_batch_ready';task.currentItemLabel='已暂停，点击继续';}
 if(manual)task.blockingReason='模型原始中文诊断';
 const before=JSON.stringify(task);const noop=()=>{};
 const mutation={isPending:pending,mutate:value=>calls.push(value)};
 const context={displayAutoDirectorTask:task,activeAutoDirectorTask:task,characters:[{id:'character-stable'}],chapters:[{id:'chapter-stable'}],activeDirectorSnapshot:liveAction?{dashboardView:{mode:'running',currentAction:liveAction},displayState:{currentAction:liveAction}}:null,bookAutomationProjection:null,novelDetailQuery:{data:{data:{title:'用户中文书名'}}},activeDirectorSession:null,activeChapterTitleWarning:null,hasUnsavedVolumeDraft:false,activeTab:'basic',setActiveTab:noop,setSelectedChapterId:noop,isDirectorExitActionExpanded:false,setIsDirectorExitActionExpanded:noop,setIsTaskDrawerOpen:noop};
 const commands={chapterTitleRepairMutation:mutation,openCandidateSelection:taskId=>calls.push({candidateTaskId:taskId}),continueAutoDirectorMutation:mutation,calibrateDirectorStepMutation:mutation,acceptManualChangesAndContinueMutation:mutation,continueAutoExecutionMutation:mutation,openChapterExecution:noop,openQualityRepair:noop,cancelAutoDirectorMutation:mutation,archiveCompletedAutoDirectorMutation:mutation,dismissTakeover:noop,consistencyIssue:null,reviewTab:null,openReviewStage:noop};
 let state;
 function Probe(){state=useNovelEditorDirectorPresentation(context,commands);return <div>{state.takeover?.title}{state.takeover?.actions.map((action,index)=><button key={index} disabled={action.disabled}>{action.label}</button>)}</div>;}
 const html=renderToStaticMarkup(<Probe/>);
 const primary=state.takeover.actions.find(action=>manual?action.label.includes(locale==='en'?'Continue':'继续'):action.label.includes(locale==='en'?'Confirm':'确认'));
 primary?.onClick();
 return {html,calls,currentAction:state.takeover.currentAction,oneChange:i18n.t('presentation.resourceChangesPending',{ns:'novelEditor',count:1}),twoChanges:i18n.t('presentation.resourceChangesPending',{ns:'novelEditor',count:2}),unchanged:JSON.stringify(task)===before,scope:resolveAutoExecutionScopeLabel(task),fallbackScope:resolveAutoExecutionScopeLabel({meta:{seedPayload:{autoExecution:{totalChapterCount:4}}}}),rangeButton:buildContinueAutoExecutionActionLabel('保存的中文执行范围',false),rangeTitle:buildTakeoverTitle({mode:'running',novelTitle:'用户中文书名',checkpointType:'chapter_batch_ready',scopeLabel:'保存的中文执行范围'})};
}
` },
      bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      alias: { "@": path.join(root, "src") }, define: { "import.meta.env": "{}" },
      outfile: output, logLevel: "silent",
    });
    const { render } = await import(pathToFileURL(output).href);
    const en = await render("en");
    assert.match(en.html, /Confirm the book direction/);
    assert.match(en.html, /用户中文书名/);
    assert.deepEqual(en.calls, [{ candidateTaskId: "director-stable" }]);
    assert.equal(en.scope, "保存的中文执行范围");
    assert.equal(en.fallbackScope, "Chapters 1–4");
    assert.equal(en.rangeButton, "Continue automatic execution: 保存的中文执行范围");
    assert.equal(en.rangeTitle, "用户中文书名: automatically executing 保存的中文执行范围");
    assert.ok(en.unchanged);
    assert.equal(en.oneChange, "Chapter resources reviewed; 1 change needs your decision.");
    assert.equal(en.twoChanges, "Chapter resources reviewed; 2 changes need your decision.");
    const running = await render("en", false, false, true);
    assert.equal(running.currentAction, "Continuing automatic execution: 保存的中文执行范围");
    assert.ok(running.unchanged);
    const live = await render("en", false, false, true, "AI 提供的当前进度原文");
    assert.equal(live.currentAction, "AI 提供的当前进度原文");
    const recovery = await render("en", true);
    assert.match(recovery.html, /Continue Auto Director/);
    assert.deepEqual(recovery.calls, [{ directorTaskId: "director-stable" }]);
    assert.equal(recovery.currentAction, "模型原始中文诊断");
    const pending = await render("en", true, true);
    assert.match(pending.html, /<button disabled="">Continuing…<\/button>/);
    const zh = await render("zh-CN");
    assert.match(zh.html, /去确认书级方向/);
    assert.equal(zh.fallbackScope, "第 1-4 章");
    assert.deepEqual(zh.calls, en.calls);
    assert.equal(zh.scope, en.scope);
    assert.ok(zh.unchanged);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
