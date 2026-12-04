import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('actual feature panels translate controls while preserving source routes, recovery availability, and saved content',async()=>{
  const root=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(root,'tests',`.i18n-features-${process.pid}-${Date.now()}.mjs`);
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setLocale} from './src/i18n';
import GenreTreeItem from './src/pages/genres/components/GenreTreeItem';
import BookAnalysisWorkspaceToolbar from './src/pages/bookAnalysis/components/BookAnalysisWorkspaceToolbar';
import DirectorBadge from './src/components/directorNext/DirectorBadge';
const saved={genre:{id:'genre-original',name:'中文题材',description:'用户保存的题材说明',novelCount:3,childCount:0,children:[]},analysis:{id:'analysis-original',title:'中文拆书标题',status:'failed',lastError:'budget_exceeded',budgetTokens:60000,usedTokens:60001,sections:[]},view:{mode:'paused',driver:'auto',headline:'原始运行诊断',runId:'run-original',sourceTrace:{controlVersion:7},availableActions:[{id:'source',kind:'navigate',label:'原始来源动作',target:'/novels/novel-original?directorTaskId=run-original',primary:true}]}};
const initial=JSON.stringify(saved);
const noop=()=>{};
export async function render(locale){
 await setLocale(locale);
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const wrap=child=>renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter>{child}</MemoryRouter></QueryClientProvider>);
 const genre=wrap(<GenreTreeItem node={saved.genre} onCreateChild={noop} onEdit={noop} onDelete={noop}/>);
 const toolbar=wrap(<BookAnalysisWorkspaceToolbar selectedAnalysis={saved.analysis} selectedNovelId="novel-original" dualPaneAvailable={false} isDualPane={false} pending={{}} onCopy={noop} onRebuild={noop} onArchive={noop} onPublish={noop} onCreateStyleProfile={noop} onCreateFromReference={noop} onDownload={noop} onDualPaneChange={noop} onOpenBudgetAdjust={noop} onOpenBudgetResume={noop}/>);
 const director=wrap(<DirectorBadge view={saved.view} novelId="novel-original" preview/>);
 client.clear();
 return {genre,toolbar,director,unchanged:JSON.stringify(saved)===initial};
}`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
    const {render}=await import(pathToFileURL(output).href);
    const chinese=await render('zh-CN');
    const english=await render('en');
    assert.ok(chinese.unchanged&&english.unchanged);
    assert.match(chinese.genre,/新增子类/);
    assert.match(english.genre,/Add Subcategory/i);
    assert.match(english.genre,/中文题材/);
    assert.match(english.genre,/用户保存的题材说明/);
    assert.match(english.genre,/<button(?=[^>]*disabled="")(?=[^>]*title="[^"]+")[^>]*>/);
    assert.match(english.director,/Paused/);
    assert.match(english.director,/原始运行诊断/);
    assert.match(english.director,/href="\/novels\/novel-original\?directorTaskId=run-original"/);
    assert.match(english.toolbar,/href="\/tasks\?kind=book_analysis&amp;id=analysis-original"/);
    assert.match(chinese.toolbar,/扩容预算并续跑/);
    const recoveryButton=english.toolbar.match(/<button\b([^>]*)>Expand budget and resume<\/button>/i);
    assert.ok(recoveryButton,'budget recovery remains available on the source toolbar');
    assert.doesNotMatch(recoveryButton[1],/\sdisabled(?:=|$)/);
  }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
