import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

test('writing style controls change language while binding values, drafts and model output stay intact', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const output = path.join(root, 'tests', `.i18n-writing-formula-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({
      stdin: { resolveDir: root, loader: 'tsx', contents: `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {setLocale} from './src/i18n';
import Workbench from './src/pages/writingFormula/components/WritingFormulaWorkbenchPanel';
import Landing from './src/pages/writingFormula/components/WritingFormulaLanding';
import {buildLandingProfileItems} from './src/pages/writingFormula/writingFormulaLandingItems';
import {buildReadableRuleEntries} from './src/pages/writingFormula/writingFormulaRulePresentation';
import {writingFeedback,presentWritingFeedback,writingFeedbackError} from './src/pages/writingFormula/presentation/feedback';
const bindingForm={targetType:'chapter',novelId:'novel-original',chapterId:'chapter-original',taskTargetId:'task-original',priority:7,weight:0.8};
const bindings=[{id:'binding-original',targetType:'chapter',targetId:'chapter-original',priority:7,weight:0.8}];
const novelOptions=[{id:'novel-original',title:'用户小说名'}];
const chapterOptions=[{id:'chapter-original',order:3,title:'用户章节名'}];
const profile={id:'style-original',name:'用户中文写法',description:'用户中文读感',sourceType:'manual',sourceRefId:null,narrativeRules:{summary:'用户中文剧情摘要',progressionMode:'goal_driven',multiPov:false},characterRules:{summary:'用户中文人物摘要'},languageRules:{summary:'用户中文语言摘要'},rhythmRules:{summary:'用户中文节奏摘要'},tags:['用户标签'],applicableGenres:['用户中文题材'],antiAiRules:[],sourceContent:'用户中文来源',extractedFeatures:[{enabled:true,fingerprintRisk:0.8}],extractionPresets:[{key:'balanced',label:'模型中文预设'}],selectedExtractionPresetKey:'balanced',extractionAntiAiRuleKeys:[],updatedAt:'2026-11-30T08:05:00Z'};
const cachedFeedback=writingFeedback('created',{name:profile.name});
const cachedError=writingFeedbackError('sourceRequired');
export async function render(locale,mode='rewrite',pending=false){
 await setLocale(locale);const noop=()=>{};
 const testWriteForm={mode,topic:'用户中文试写要求',sourceText:'用户中文原稿',targetLength:1200};
 const input={bindingForm,bindings,novelOptions,chapterOptions,testWriteForm};const before=JSON.stringify(input);
 const html=renderToStaticMarkup(<Workbench selectedProfileId="style-original" {...input} createBindingPending={pending} onBindingFormChange={noop} onCreateBinding={noop} onDeleteBinding={noop} testWriteOutput="模型生成的中文试写正文" testWritePending={pending} onTestWriteFormChange={noop} onRunTestWrite={noop}/>);
 const profileBefore=JSON.stringify(profile);const items=buildLandingProfileItems({profiles:[profile],allBindings:[{styleProfileId:profile.id,targetType:'novel',targetId:'novel-original',updatedAt:profile.updatedAt}],novelTitleMap:{'novel-original':'用户小说名'}});
 const landing=renderToStaticMarkup(<Landing onOpenCreate={noop} onSelectProfile={noop} onEditProfile={noop} onOpenWorkbench={noop} onUseProfileForClean={noop} onDeleteProfile={noop} onOpenPromptLab={noop} onRetry={noop} loading={false} deletePending={false} profileItems={items} selectedProfileId={profile.id}/>);
 return {html,landing,entries:buildReadableRuleEntries('narrativeRules',profile.narrativeRules),feedback:presentWritingFeedback(cachedFeedback),error:cachedError.message,rawDiagnostic:presentWritingFeedback('未知中文原始诊断'),unchanged:JSON.stringify(input)===before&&JSON.stringify(profile)===profileBefore};
}
` },
      bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic',
      alias: { '@': path.join(root, 'src') }, define: { 'import.meta.env': '{}' }, outfile: output, logLevel: 'silent',
    });
    const { render } = await import(pathToFileURL(output).href);
    const en = await render('en');
    assert.match(en.html, /Test this style in your story/);
    assert.match(en.html, /Binding level/);
    assert.match(en.html, /aria-label="Choose an option"/);
    assert.match(en.html, />Chapter<\/div>/);
    assert.match(en.html, /Target chapter-original · Priority 7 · Influence 0.8/);
    assert.match(en.html, />用户中文原稿<\/textarea>/);
    assert.match(en.html, /模型生成的中文试写正文/);
    assert.ok(en.unchanged);
    assert.match(en.landing, /aria-label="Actions for 用户中文写法"/);
    assert.match(en.landing, /1 target/);
    assert.match(en.landing, /1 feature/);
    assert.match(en.landing, /模型中文预设/);
    assert.match(en.landing, /用户中文剧情摘要/);
    assert.match(en.landing, /用户小说名/);
    assert.deepEqual(en.entries.find(entry => entry.key === 'progressionMode'), {key:'progressionMode',label:'Progression mode',value:'Goal-driven progression'});
    assert.equal(en.feedback, 'Style “用户中文写法” created. Refine its rules, write a sample or link a target.');
    assert.equal(en.error, 'Prepare a source sample first.');
    assert.equal(en.rawDiagnostic, '未知中文原始诊断');
    const generate = await render('en', 'generate');
    assert.match(generate.html, /value="用户中文试写要求"/);
    const pending = await render('en', 'rewrite', true);
    assert.match(pending.html, /<button[^>]*disabled=""[^>]*>[\s\S]*?Writing a sample…<\/button>/);
    const zh = await render('zh-CN');
    assert.match(zh.html, /把写法放进故事里验证/);
    assert.match(zh.html, /绑定层级/);
    assert.match(zh.html, />章节<\/div>/);
    assert.match(zh.html, /模型生成的中文试写正文/);
    assert.match(zh.landing, /aria-label="用户中文写法的操作"/);
    assert.match(zh.landing, /用户中文剧情摘要/);
    assert.equal(zh.entries.find(entry => entry.key === 'progressionMode').value, '目标驱动推进');
    assert.match(zh.feedback, /写法“用户中文写法”已创建/);
    assert.equal(zh.error, '请先准备原文样本。');
    assert.ok(zh.unchanged);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
