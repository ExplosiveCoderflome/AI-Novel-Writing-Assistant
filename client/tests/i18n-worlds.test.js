import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';

test('world controls and guidance follow UI locale while saved rules and answer payloads remain Chinese',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url));const output=path.join(root,'tests',`.i18n-worlds-${process.pid}-${Date.now()}.mjs`);const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
 try{
  await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {setLocale} from './src/i18n';
import RuleSection from './src/pages/worlds/components/workspace/handbook/WorldHandbookRuleSection';
import Deepening,{collectWorldAnswerDrafts} from './src/pages/worlds/components/workspace/WorldDeepeningTab';
import Overview from './src/pages/worlds/components/workspace/WorldOverviewTab';
import Scale from './src/pages/worlds/components/generator/WorldGeneratorStepTwo';
import UiText from './src/components/i18n/LocalizedText';
const structure={profile:{identity:'用户世界身份',summary:'用户世界摘要',coreConflict:'原有核心冲突',tone:'用户世界氛围',themes:[]},rules:{summary:'原有世界规则总纲',axioms:[{id:'rule-original',name:'中文规则名',summary:'用户保存的规则正文',cost:'记忆',boundary:'不能违背因果',enforcement:''}],taboo:[],sharedConsequences:[]},forces:[],factions:[],locations:[],relations:{forceRelations:[],locationControls:[]}};
const questions=[{id:'q-original',question:'原有世界问题',answer:'用户保存的中文答案',status:'answered',quickOptions:['用户中文方向'],integratedSummary:null}];
const original=JSON.stringify({structure,questions});
export function plural(){return renderToStaticMarkup(<UiText namespace="worlds" messageKey="presentation.coreRuleCount" count={2} values={{quantity:<strong>2</strong>}}/>);}
export async function render(locale,submitPending=false){await setLocale(locale);const noop=()=>{};return {rules:renderToStaticMarkup(<RuleSection draftStructure={structure} setDraftStructure={noop}/>),answers:renderToStaticMarkup(<Deepening questions={questions} answerDrafts={{}} setAnswerDrafts={noop} llmQuickOptions={{}} generatePending={false} submitPending={submitPending} onGenerate={noop} onSubmit={noop}/>),overview:renderToStaticMarkup(<Overview structure={structure} summary="中文世界概要" sections={[]} visualization={null} onOpenStructure={noop} onOpenLayers={noop} onOpenHandbook={noop}/>),scale:renderToStaticMarkup(<Scale preset="standard" counts={{rules:1,factionGroups:1,forces:1,locations:1,conflicts:1,storyEntrySuggestions:1}} generating={false} onPresetChange={noop} onCountChange={noop} onGenerateSkeleton={noop}/>),payload:collectWorldAnswerDrafts(questions,{}),unchanged:JSON.stringify({structure,questions})===original};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},plugins:[{name:'ssr-styles',setup(build){build.onResolve({filter:/\.css$/},args=>({path:args.path,namespace:'ssr-styles'}));build.onLoad({filter:/.*/,namespace:'ssr-styles'},()=>({contents:'',loader:'js'}));}}],outfile:output,logLevel:'silent'});
  const {render,plural}=await import(pathToFileURL(output).href);const en=await render('en');
  assert.match(en.rules,/Core rules/);assert.match(en.rules,/Add core rule/);assert.match(en.rules,/Describe how this rule affects characters/);
  assert.match(en.rules,/value="中文规则名"/);assert.match(en.rules,/>用户保存的规则正文<\/textarea>/);assert.match(en.rules,/原有世界规则总纲/);
  assert.match(en.answers,/Fill key world details/);assert.match(en.answers,/Submit and integrate answers/);assert.match(en.answers,/原有世界问题/);assert.match(en.answers,/用户中文方向/);assert.match(en.answers,/>用户保存的中文答案<\/textarea>/);
  assert.deepEqual(en.payload,{'q-original':'用户保存的中文答案'});assert.ok(en.unchanged);
  assert.match(en.overview,/1<\/strong> core rule<\/span>/);
  assert.equal(plural(),'<strong>2</strong> core rules');
  assert.match(en.overview,/用户世界身份/);assert.match(en.scale,/Standard long-form/);
  const pending=await render('en',true);assert.match(pending.answers,/<button[^>]*disabled=""[^>]*>Integrating…<\/button>/);
  const zh=await render('zh-CN');assert.match(zh.rules,/核心规则/);assert.match(zh.answers,/提交并整合回答/);assert.match(zh.scale,/标准长篇/);assert.deepEqual(zh.payload,en.payload);assert.ok(zh.unchanged);
 }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
