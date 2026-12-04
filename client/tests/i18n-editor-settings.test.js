import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('editor instructions and budget validation follow UI language while retaining Chinese content and numeric limits',async()=>{
  const root=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(root,'tests',`.i18n-editor-settings-${process.pid}-${Date.now()}.mjs`);
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setLocale} from './src/i18n';import {queryKeys} from './src/api/queryKeys';
import ChapterEditorActions from './src/pages/novels/components/chapterEditor/assistant/ChapterEditorActions';
import ChapterEditorDirectorPanel from './src/pages/novels/components/chapterEditor/ChapterEditorDirectorPanel';
import {ChapterBudgetSettingsSection} from './src/pages/settings/director/ChapterBudgetSettingsSection';
import {getSaveStatusLabel,buildAiRevisionRequest} from './src/pages/novels/components/chapterEditor/document/editorDocument';
const card={id:'original-card',title:'用户人物动机',paragraphLabel:'原文段落',problemSummary:'原有诊断正文',whyItMatters:'原有阅读影响',repairApproach:'原有修文方案',repairGoal:'保留原始剧情',mustPreserve:['中文人物姓名']};
export async function render(locale,tokenLimit){
 await setLocale(locale);const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
 client.setQueryData(queryKeys.settings.directorChapterBudget,{success:true,data:{tokenLimit}});
 const noop=()=>{};
 const editor=renderToStaticMarkup(<ChapterEditorActions actionContext="diagnostic" selectedDiagnosticCard={card} canRunSelectionRevision={true} isGenerating={false} revisionScope="selection" revisionInstruction="保留中文创作要求" cursorTargetDescription="原文光标" selectionTargetDescription="用户选段" onScopeChange={noop} onInstructionChange={noop} onRunSelectedDiagnostic={noop} onRunFreeform={noop} onRunCursorOperation={noop} onRunSelectionOperation={noop}/>);
 const budget=renderToStaticMarkup(<QueryClientProvider client={client}><ChapterBudgetSettingsSection/></QueryClientProvider>);
 const cursor=renderToStaticMarkup(<ChapterEditorActions actionContext="cursor" selectedDiagnosticCard={null} canRunSelectionRevision={false} isGenerating={false} revisionScope="selection" revisionInstruction="中文要求" cursorTargetDescription="原文光标" selectionTargetDescription="" onScopeChange={noop} onInstructionChange={noop} onRunSelectedDiagnostic={noop} onRunFreeform={noop} onRunCursorOperation={noop} onRunSelectionOperation={noop}/>);
 const request=buildAiRevisionRequest({source:'preset',scope:'selection',presetOperation:'polish',instruction:'保留中文要求',selection:{from:0,to:1,text:'甲'},content:'甲\\n\\n乙'});
 const candidate={id:'candidate-original',label:'中文候选名',content:'保留的续写正文',summary:'原有续写候选摘要'};
 const session={sessionId:'original-session',scope:'selection',targetRange:{from:0,to:0,text:''},candidates:[candidate],activeCandidateId:candidate.id,status:'ready',viewMode:'block',mode:'continuation',continuationOperation:'dialogue',requestLabel:'任意中文诊断标签'};
 const review=renderToStaticMarkup(<ChapterEditorDirectorPanel session={session} activeCandidate={candidate} diffChanges={[]} selectedDiffChangeIds={new Set()} hasSelectedChanges={false} isApplying={false} actionContext="cursor" selectedDiagnosticCard={null} canRunSelectionRevision={false} isGenerating={false} revisionScope="selection" revisionInstruction="中文要求" cursorTargetDescription="原文光标" selectionTargetDescription="" workspace={null} workspaceStatus="ready" onScopeChange={noop} onInstructionChange={noop} onRunSelectedDiagnostic={noop} onRunFreeform={noop} onRunCursorOperation={noop} onRunSelectionOperation={noop} onSelectCandidate={noop} onToggleDiffChange={noop} onSelectAllChanges={noop} onChangeViewMode={noop} onAccept={noop} onReject={noop} onRegenerate={noop}/>);
 client.clear();return {editor,budget,cursor,review,saveLabel:getSaveStatusLabel('saved',false),request};
}`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
    const {render}=await import(pathToFileURL(output).href);
    const english=await render('en',100000);
    assert.match(english.editor,/Additional instructions/);
    assert.match(english.editor,/用户人物动机/);
    assert.match(english.editor,/保留中文创作要求/);
    assert.match(english.editor,/中文人物姓名/);
    assert.match(english.cursor,/Add dialogue/);
    assert.match(english.review,/Continuation at the cursor: Add dialogue/);
    assert.doesNotMatch(english.review,/任意中文诊断标签/);
    assert.match(english.review,/中文候选名/);
    assert.equal(english.saveLabel,'Saved');
    assert.equal(english.request.contentSnapshot,'甲\n\n乙');
    assert.equal(english.request.instruction,'保留中文要求');
    assert.equal(english.request.presetOperation,'polish');
    assert.equal(Object.hasOwn(english.request,'locale'),false);
    assert.match(english.budget,/AI usage limit per chapter/);
    assert.match(english.budget,/value="100000"/);
    assert.match(english.budget,/min="16001".*max="10000000"/);
    const invalid=await render('en',16000);
    assert.match(invalid.budget,/aria-invalid="true"/);
    assert.match(invalid.budget,/Enter an integer between 16,001 and 10,000,000/);
    assert.match(invalid.budget,/<button[^>]*disabled=""/);
    const chinese=await render('zh-CN',100000);
    assert.match(chinese.editor,/补充要求/);
    assert.match(chinese.budget,/单章 AI 用量上限/);
  }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
