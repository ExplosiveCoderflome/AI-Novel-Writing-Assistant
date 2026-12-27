import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

test("chapter execution translates display while preserving content, quality-debt classification and queue decisions",async()=>{
  const root=fileURLToPath(new URL("..",import.meta.url));
  const output=path.join(root,"tests",`.chapter-execution-${process.pid}.mjs`);
  const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';
import {setLocale} from './src/i18n';import {ChapterExecutionActionPanel as Action,ChapterExecutionQueueCard as Queue,ChapterExecutionResultPanel as Result,ChapterRuntimeLengthCard as Length,resolveChapterExecutionFlow,resolveDisplayedChapterStatus,chapterMatchesQueueFilter,chapterHasContinuableQualityLoop,parseRiskFlags,chapterSuggestedActionLabel,chapterStatusLabel} from './src/pages/novels/components/chapterExecution';
const noop=()=>{};
const riskFlags=JSON.stringify({qualityLoop:{overallStatus:'risk',recommendedAction:'patch_repair',terminalAction:'defer_and_continue',signals:[{artifactType:'prose_quality',status:'risk'}]},custom:['用户中文风险']});
const blockedRiskFlags=JSON.stringify({qualityLoop:{overallStatus:'valid',recommendedAction:'continue',completionBlocked:true}});
const chapter={id:'chapter-stable',novelId:'novel-stable',order:1000,title:'用户中文章节',content:'用户中文正文'.repeat(500),wordCount:3000,chapterStatus:'needs_repair',generationState:'reviewed',taskSheet:'用户中文任务单',expectation:'用户中文章节目标',riskFlags};
const blockedChapter={...chapter,riskFlags:blockedRiskFlags};
export async function render(locale){await setLocale(locale);const before=JSON.stringify(chapter);const wrap=child=>renderToStaticMarkup(<MemoryRouter>{child}</MemoryRouter>);const flow=resolveChapterExecutionFlow({selectedChapter:chapter,chapterAuditReports:[],backgroundActivities:[{kind:'state_snapshot',status:'running',chapterId:chapter.id}]});const decisions={displayed:resolveDisplayedChapterStatus(chapter),continuable:chapterHasContinuableQualityLoop(chapter),filters:['all','setup','draft','review','completed'].map(key=>[key,chapterMatchesQueueFilter(chapter,key)]),stages:flow.stages.map(({key,status})=>({key,status})),currentKey:flow.currentStage.key};const blockedDecisions={displayed:resolveDisplayedChapterStatus(blockedChapter),continuable:chapterHasContinuableQualityLoop(blockedChapter)};return {
queue:wrap(<Queue chapters={[chapter]} selectedChapterId={chapter.id} queueFilter='all' queueFilters={[{key:'all',label:locale==='en'?'All':'全部',count:1}]} onQueueFilterChange={noop} onSelectChapter={noop} onRemoveChapter={noop}/>),
result:wrap(<Result selectedChapter={chapter} onOpenReferencePanel={noop} chapterPlan={null} streamContent='' isStreaming={false} onAbortStream={noop} onRunFullAudit={noop} isRunningFullAudit={false} onAutoRepair={noop} isRepairStreaming={false}/>),
action:wrap(<Action novelId='novel-stable' selectedChapter={chapter} hasCharacters strategy={{runMode:'fast',wordSize:'medium',conflictLevel:5,pace:'balanced',aiFreedom:'medium'}} chapterAuditReports={[]} backgroundSyncActivities={[]} onGenerateChapterPlan={noop} onRunFullAudit={noop} onAutoRepair={noop} onGenerateSelectedChapter={noop} manualDirectorHandoff={{enabled:true,isAccepting:false,onAccept:noop}}/>),
auditAction:wrap(<Action novelId='novel-stable' selectedChapter={{...chapter,chapterStatus:'pending_review',generationState:'drafted'}} hasCharacters strategy={{runMode:'fast',wordSize:'medium',conflictLevel:5,pace:'balanced',aiFreedom:'medium'}} chapterAuditReports={[]} onRunFullAudit={noop}/>),
runningAuditAction:wrap(<Action novelId='novel-stable' selectedChapter={{...chapter,chapterStatus:'pending_review',generationState:'drafted'}} hasCharacters strategy={{runMode:'fast',wordSize:'medium',conflictLevel:5,pace:'balanced',aiFreedom:'medium'}} chapterAuditReports={[]} onRunFullAudit={noop} isRunningFullAudit/>),
length:wrap(<Length runtimePackage={null}/>),decisions,blockedDecisions,risks:parseRiskFlags(riskFlags),blockedRisks:parseRiskFlags(blockedRiskFlags),unknown:parseRiskFlags('用户中文原始风险'),suggested:chapterSuggestedActionLabel(chapter),blockedSuggested:chapterSuggestedActionLabel(blockedChapter),status:chapterStatusLabel('pending_review'),flowLabels:flow.stages.map(stage=>stage.label),note:flow.currentStage.note,unchanged:before===JSON.stringify(chapter)};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},define:{"import.meta.env":"{}"},loader:{".webp":"dataurl",".css":"empty"},outfile:output,logLevel:"silent"});
    const {render}=await import(pathToFileURL(output).href);
    const en=await render("en");
    assert.match(en.queue,/Chapter queue/);
    assert.match(en.queue,/Chapter 1,000/);
    assert.match(en.queue,/用户中文章节/);
    assert.match(en.queue,/3,000/);
    assert.match(en.result,/用户中文正文/);
    assert.match(en.action,/Confirm edits and continue/);
    assert.match(en.action,/href="\/novels\/novel-stable\/chapters\/chapter-stable"/);
    assert.equal((en.action.match(/href="\/novels\/novel-stable\/chapters\/chapter-stable"/g)??[]).length,1);
    assert.equal((en.auditAction.match(/>Run full review</g)??[]).length,1);
    assert.equal((en.runningAuditAction.match(/>Running a full review…</g)??[]).length,1);
    assert.match(en.length,/Length control and execution history/);
    assert.equal(en.status,"Reviewed");
    assert.equal(en.suggested,"Continue to the next chapter");
    assert.deepEqual(en.risks,["Quality debt recorded","Prose naturalness and degradation check","用户中文风险"]);
    assert.deepEqual(en.unknown,["用户中文原始风险"]);
    assert.equal(en.decisions.displayed,"pending_review");
    assert.equal(en.decisions.continuable,true);
    assert.equal(en.blockedDecisions.displayed,"needs_repair");
    assert.equal(en.blockedDecisions.continuable,false);
    assert.equal(en.blockedSuggested,"Fix issues");
    assert.equal(en.blockedRisks.includes("Quality allows continuation"),false);
    assert.ok(en.unchanged);
    const zh=await render("zh-CN");
    assert.match(zh.queue,/章节队列/);
    assert.equal(zh.status,"已审校");
    assert.equal(zh.suggested,"继续下一章");
    assert.deepEqual(zh.decisions,en.decisions);
    assert.deepEqual(zh.blockedDecisions,en.blockedDecisions);
    assert.equal(zh.blockedSuggested,"一键修复");
    assert.equal(zh.blockedRisks.includes("质量允许继续"),false);
    assert.ok(zh.unchanged);
    assert.notDeepEqual(zh.flowLabels,en.flowLabels);
    assert.notEqual(zh.note,en.note);
  } finally {if(fs.existsSync(output))fs.unlinkSync(output);}
});
