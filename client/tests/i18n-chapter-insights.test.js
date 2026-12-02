import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

test("chapter diagnostics translate fixed guidance while preserving timelines, scene plans, resources and quality evidence",async()=>{
  const root=fileURLToPath(new URL("..",import.meta.url));
  const output=path.join(root,"tests",`.chapter-insights-${process.pid}.mjs`);
  const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';import {setLocale,localizeMessage} from './src/i18n';
import {ChapterExecutionOverviewPanel as Overview,ChapterExecutionReferencePanel as Reference,CharacterDynamicsPanel as Dynamics,ResourceRiskPanel as Resources,TimelinePanel as Timeline} from './src/pages/novels/components/chapterInsights';
import {readChapterQualityDebtDetails} from '@ai-novel/shared/types/chapterQualityLoop';
const noop=()=>{};
const scene={title:'模型中文场景',purpose:'模型中文场景目的',mustAdvance:['模型中文推进'],mustPreserve:['用户中文约束'],entryState:'模型中文起始',exitState:'模型中文结束',forbiddenExpansion:['用户中文禁止事项'],targetWordCount:1000};
const sceneCards=JSON.stringify({targetWordCount:3000,lengthBudget:{targetWordCount:3000,softMinWordCount:2550,softMaxWordCount:3450,hardMaxWordCount:3750},scenes:[0,1,2].map(index=>({...scene,key:'scene-'+index}))});
const riskFlags=JSON.stringify({qualityLoop:{source:'manual_review',terminalAction:'defer_and_continue',overallStatus:'risk',recommendedAction:'patch_repair',signals:[{status:'risk',reason:'模型中文原始诊断',issueCodes:['acceptance_gate_unavailable']}]}});
const chapter={id:'chapter-stable',novelId:'novel-stable',order:1000,title:'用户中文章节',content:'用户中文正文',targetWordCount:3000,taskSheet:'用户中文任务单',expectation:'用户中文章节目标',sceneCards,riskFlags,chapterStatus:'pending_review',generationState:'reviewed',updatedAt:'2026-11-30T00:00:00Z',repairHistory:'模型中文修复记录'};
const snapshot={sourceChapterId:chapter.id,summary:'模型中文状态摘要',characterStates:[{characterId:'character-stable',summary:'模型中文角色状态'}],relationStates:[],foreshadowStates:[{title:'模型中文伏笔',summary:'模型中文伏笔说明',status:'tracked'}],informationStates:[],rawStateJson:JSON.stringify({characterStates:[{characterName:'用户中文角色',summary:'模型中文角色状态'}]})};
const timeline={context:{currentChapterIndex:1000,currentTime:{storyDayIndex:1000,label:'模型中文时间'},openHooks:[{title:'模型中文钩子',description:'模型中文承接'}],plannedEventsThisChapter:[{title:'模型中文事件',summary:'模型中文事件说明'}],forbiddenEvents:[{title:'用户中文禁止事件',reason:'用户中文禁止原因'}],previousEvents:[]},latestReport:{status:'warning',score:0.8,issues:[{type:'future_leak',severity:'warning',message:'模型中文时间冲突',suggestedFix:'模型中文时间建议'}]}};
const resource={id:'resource-stable',name:'用户中文资源',summary:'模型中文资源说明',status:'available'};
const resourceContext={summary:'模型中文资源摘要',availableItems:[resource],setupNeededItems:[],blockedItems:[],highRiskCommittedItems:[]};
const proposal={id:'proposal-stable',summary:'模型中文资源变更',sourceType:'chapter_background_sync',evidence:['模型中文证据']};
const props={selectedChapter:chapter,onAssetTabChange:noop,chapterAuditReports:[],reviewResult:{issues:[{category:'用户中文分类',fixSuggestion:'模型中文修复建议'}]},openAuditIssues:[{id:'issue-stable',auditType:'continuity',fixSuggestion:'模型中文审校建议'}],repairStreamContent:'',isRepairStreaming:false,onAbortRepair:noop,onReplanChapter:noop,isReplanningChapter:false,latestStateSnapshot:snapshot};
export async function render(locale){await setLocale(locale);const before=JSON.stringify({chapter,snapshot,timeline,resourceContext,proposal});const wrap=child=>renderToStaticMarkup(<MemoryRouter>{child}</MemoryRouter>);const debt=readChapterQualityDebtDetails(riskFlags);return {
overview:wrap(<Overview selectedChapter={chapter}/>),reference:wrap(<Reference {...props} assetTab='taskSheet'/>),scenes:wrap(<Reference {...props} assetTab='sceneCards'/>),quality:wrap(<Reference {...props} assetTab='quality'/>),repair:wrap(<Reference {...props} assetTab='repair'/>),
dynamics:wrap(<Dynamics chapterStateSnapshot={snapshot}/>),timeline:wrap(<Timeline selectedChapter={chapter} chapterTimeline={timeline}/>),resources:wrap(<Resources selectedChapter={chapter} chapterResourceContext={resourceContext} pendingCharacterResourceProposals={[proposal]} resourceWorkflowMode='manual' onExtractChapterResources={noop} onConfirmCharacterResourceProposal={noop} onRejectCharacterResourceProposal={noop}/>),unknownResources:wrap(<Resources selectedChapter={chapter} chapterResourceContext={{...resourceContext,availableItems:[{...resource,status:'用户中文原始状态'}]}}/>),debtReason:localizeMessage(debt.reasonUiMessage,debt.reason),unchanged:before===JSON.stringify({chapter,snapshot,timeline,resourceContext,proposal})};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},define:{"import.meta.env":"{}"},loader:{".webp":"dataurl",".css":"empty"},outfile:output,logLevel:"silent"});
    const {render}=await import(pathToFileURL(output).href);
    const en=await render("en");
    assert.match(en.overview,/Chapter overview/);
    assert.match(en.overview,/Chapter 1,000/);
    assert.match(en.overview,/3,000 characters/);
    assert.match(en.reference,/Context diagnostics/);
    assert.match(en.reference,/review is incomplete/);
    assert.match(en.reference,/Manual review/);
    assert.match(en.reference,/用户中文任务单/);
    assert.match(en.reference,/stage=pipeline&amp;chapterId=chapter-stable/);
    assert.match(en.scenes,/Scene length plan/);
    assert.match(en.scenes,/模型中文场景目的/);
    assert.match(en.quality,/模型中文修复建议/);
    assert.match(en.repair,/模型中文修复记录/);
    assert.match(en.dynamics,/用户中文角色/);
    assert.match(en.dynamics,/Tracked/);
    assert.match(en.timeline,/Day 1,000/);
    assert.match(en.timeline,/模型中文时间冲突/);
    assert.match(en.resources,/Available resources/);
    assert.match(en.resources,/>Available</);
    assert.match(en.resources,/模型中文证据/);
    assert.match(en.unknownResources,/用户中文原始状态/);
    assert.match(en.debtReason,/review is incomplete/);
    assert.ok(en.unchanged);
    assert.doesNotMatch(Object.values(en).filter(value=>typeof value==='string').join(''),/NaN/);
    const zh=await render("zh-CN");
    assert.match(zh.overview,/章节概览/);
    assert.match(zh.reference,/手动审校/);
    assert.match(zh.dynamics,/已追踪/);
    assert.match(zh.debtReason,/审校未完成/);
    assert.ok(zh.unchanged);
  } finally {if(fs.existsSync(output))fs.unlinkSync(output);}
});
