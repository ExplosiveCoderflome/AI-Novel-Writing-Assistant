import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire}from'node:module';import{fileURLToPath,pathToFileURL}from'node:url';

test('director preparation, handoff, policy and delivery translate while retaining workflow data',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),output=path.join(root,'tests',`.director-controls-${process.pid}.mjs`);
 try{
 const{build}=createRequire(import.meta.resolve('vite'))('esbuild');
 await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';import{renderToStaticMarkup}from'react-dom/server';import{MemoryRouter}from'react-router-dom';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';import{setLocale}from'./src/i18n';import{queryKeys}from'./src/api/queryKeys';import{DIRECTOR_ISSUE_POLICY_PRESETS}from'@ai-novel/shared/types/directorIssue';
import Journey from'./src/pages/novels/components/NovelDirectorPreparationJourney';import Handoff from'./src/pages/novels/components/NovelProductionExperienceHandoff';import Delivery from'./src/pages/novels/components/NovelBookDeliveryActions';import Entry from'./src/pages/novels/components/DirectorTakeoverEntryPanel';import Policy from'./src/pages/novels/components/NovelDirectorIssuePolicyCard';import Calibration from'./src/pages/novels/components/DirectorStepCalibrationDialog';import Facts from'./src/pages/novels/components/DirectorFactDebugDialog';
const noop=()=>{},steps=[{key:'stable-stage',label:'用户中文步骤'}],policy={override:{},effectivePolicy:DIRECTOR_ISSUE_POLICY_PRESETS[0].policy},completion={status:'completed',firstChapterId:'chapter-stable',completedChapters:1000};
export async function render(locale){await setLocale(locale);const before=JSON.stringify({steps,policy,completion}),client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity,staleTime:Infinity}}});client.setQueryData(queryKeys.tasks.directorIssuePolicy('novel-stable'),{data:policy});const html=renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter><Journey steps={steps} statuses={['completed']} onboardingStorageKey='stable-key' chapterProgress={{completed:1000,total:1001}}/><Handoff novelId='novel-stable' taskId='task-stable' novelTitle='用户中文书名'/><Delivery novelId='novel-stable' title='用户中文书名' completion={completion}/><Entry title='用户中文入口' description='用户中文说明' entry={<button>用户中文回调</button>}/><Policy novelId='novel-stable'/><Calibration taskId='task-stable' enabled isSubmitting={false} onSubmit={noop}/><Facts novelId='novel-stable'/></MemoryRouter></QueryClientProvider>);client.clear();return{html,unchanged:before===JSON.stringify({steps,policy,completion})};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
 const{render}=await import(pathToFileURL(output).href),en=await render('en');
 for(const text of ['Creative resources','Use reading bookshelf','Export full book','Adjust other steps','Progress inspection'])assert.ok(en.html.includes(text),text);
 for(const text of ['用户中文书名','用户中文步骤','用户中文入口','用户中文说明'])assert.ok(en.html.includes(text),text);assert.ok(en.unchanged);
 assert.ok(en.html.includes('1,000'));assert.ok(en.html.includes('chapter-stable'));
 const zh=await render('zh-CN');assert.ok(zh.html.includes('创作资源准备'));assert.ok(zh.unchanged);
 }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
