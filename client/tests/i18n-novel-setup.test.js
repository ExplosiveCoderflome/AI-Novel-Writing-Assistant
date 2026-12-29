import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('novel setup and prepared resources translate controls while keeping story values and generation choices unchanged',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url));const output=path.join(root,'tests',`.i18n-novel-setup-${process.pid}-${Date.now()}.mjs`);
 const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
 try{
  await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setLocale} from './src/i18n';
import Manual from './src/pages/novels/components/NovelBasicInfoForm';
import Basic from './src/pages/novels/autoDirector/StageBasicSetup';
import WorldStyle from './src/pages/novels/autoDirector/StageWorldStyle';
import Source from './src/pages/novels/components/novelWorld/NovelWorldSourcePanel';
import Materials from './src/pages/novels/simpleCreation/SimpleCreationMaterialsPanel';
import {WRITING_PLATFORM_OPTIONS,buildNovelCreatePayload,buildNovelUpdatePayload,createDefaultNovelBasicFormState,patchNovelBasicForm} from './src/pages/novels/novelBasicInfo.shared';
const basicForm={title:'用户中文书名',penName:'用户中文笔名',description:'用户中文故事简介',targetAudience:'用户中文读者定位',commercialTagsText:'用户中文标签',competingFeel:'用户中文参考读感',bookSellingPoint:'用户中文卖点',first30ChapterPromise:'用户中文前期承诺',genreId:'genre-original',primaryStoryModeId:'mode-original',secondaryStoryModeId:'',worldId:'world-original',status:'draft',writingMode:'original',projectMode:'co_pilot',readerChannelPreference:'ai_judge',powerSystemPreference:'none',writingPlatformPreference:'ai_recommend',narrativePov:'third_person',pacePreference:'balanced',styleTone:'用户中文文风',emotionIntensity:'medium',aiFreedom:'medium',postGenerationStyleReviewEnabled:true,defaultChapterLength:3000,estimatedChapterCount:400,estimatedChapterCountSource:'user',projectStatus:'in_progress',storylineStatus:'in_progress',outlineStatus:'in_progress',resourceReadyScore:0,continuationSourceType:'novel',sourceNovelId:'',sourceKnowledgeDocumentId:'',continuationBookAnalysisId:'',continuationBookAnalysisSections:[],referenceBookAnalysisId:'',referenceBookAnalysisSections:[]};
const materials={description:'用户中文故事简介',story:{coreSellingPoint:'用户中文卖点',readingPromise:'用户中文阅读承诺',protagonistFantasy:'',first30ChapterPromise:'用户中文前期承诺'},characterCount:1,volumeCount:1,world:{name:'用户中文世界',summary:'用户中文世界摘要'},characters:[{id:'character-original',name:'用户中文角色',role:'用户中文角色身份',storyFunction:'用户中文人物职责',currentGoal:'用户中文当前目标'}],volumes:[{id:'volume-original',order:1,title:'用户中文卷名',chapterCount:1,mainPromise:'用户中文卷承诺'}]};
export async function render(locale,pending=false){await setLocale(locale);const before=JSON.stringify({basicForm,materials});const noop=()=>{};const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});const wrap=node=>renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);const manual=(length,penName)=>wrap(<Manual basicForm={{...basicForm,defaultChapterLength:length,penName}} genreOptions={[]} storyModeOptions={[]} worldOptions={[]} sourceNovelOptions={[]} sourceKnowledgeOptions={[]} sourceNovelBookAnalysisOptions={[]} availableBookAnalysisSections={[]} onFormChange={noop} onSubmit={noop} submitLabel="Save book"/>);
return {manual: [manual(100,"ok"),manual(10000,"x".repeat(41)),manual(500,"x".repeat(40)),manual(10000,""),manual(500.5,"")],basic:wrap(<Basic basicForm={basicForm} genreOptions={[]} idea="用户中文起始想法" onBasicFormChange={noop} onBack={noop} onConfirm={noop}/>),world:wrap(<WorldStyle basicForm={basicForm} worldOptions={[{id:'world-original',name:'用户中文世界'}]} styleProfileOptions={[]} selectedStyleProfileId="style-original" selectedStyleSummary={{stageSummaryLines:['用户保存的写法摘要']}} onStyleProfileChange={noop} onBasicFormChange={noop} onBack={noop} onConfirm={noop}/>),source:wrap(<Source worldOptions={[]} selectedWorldId="" isImporting={false} isGenerating={pending} isCreatingManual={false} onImport={noop} onCreateManual={noop} onGenerate={noop}/>),materials:wrap(<Materials materials={materials}/>),choices:WRITING_PLATFORM_OPTIONS.map(option=>option.value),createPayload:buildNovelCreatePayload(basicForm),updatePayload:buildNovelUpdatePayload(basicForm),defaults:createDefaultNovelBasicFormState(),patched:patchNovelBasicForm(basicForm,{primaryStoryModeId:'same',secondaryStoryModeId:'same'}),unchanged:JSON.stringify({basicForm,materials})===before};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
  const {render}=await import(pathToFileURL(output).href);const en=await render('en');
  for (const index of [0,1,4]) assert.match(en.manual[index], /<button[^>]*disabled=""[^>]*>Save book<\/button>/);
  for (const index of [2,3]) assert.doesNotMatch(en.manual[index], /<button[^>]*disabled=""[^>]*>Save book<\/button>/);
  assert.match(en.manual[0], /500 and 10,000/);
  assert.match(en.manual[1], /41\/40/);
  assert.match(en.basic,/Set the feel of your novel/);assert.match(en.basic,/Target audience/);assert.match(en.basic,/value="用户中文读者定位"/);
  assert.match(en.basic,/<input[^>]*id="director-basic-estimated"[^>]*max="2000"[^>]*value="400"/);
  assert.match(en.basic,/Try a smaller scope first/);assert.match(en.basic,/Let AI recommend a platform style/);
  assert.match(en.basic,/without ranks or level progression/);
  assert.match(en.world,/Give your story a world/);assert.match(en.world,/用户中文世界/);assert.match(en.world,/用户保存的写法摘要/);
  assert.match(en.source,/Choose this novel’s world source/);assert.match(en.source,/Generate this novel’s world/);
  assert.match(en.materials,/AI-prepared creative resources/);assert.match(en.materials,/1 character/);assert.match(en.materials,/1 volume/);
  for(const text of ['用户中文卖点','用户中文世界摘要','用户中文角色','用户中文卷名','用户中文卷承诺'])assert.ok(en.materials.includes(text));
  assert.deepEqual(en.choices,['ai_recommend','fanqie_free','qidian_male','jinjiang_female']);assert.ok(en.unchanged);
  assert.equal(en.createPayload.styleTone,'用户中文文风');assert.equal(en.createPayload.title,'用户中文书名');assert.equal(en.createPayload.projectMode,'co_pilot');assert.equal(en.createPayload.worldId,'world-original');assert.equal(en.createPayload.writingPlatformPreference,'ai_recommend');assert.equal(en.patched.secondaryStoryModeId,'');
  const pending=await render('en',true);assert.match(pending.source,/<button[^>]*disabled=""[^>]*>[\s\S]*?Generating(?:…|\.{3})<\/button>/);
  const zh=await render('zh-CN');assert.match(zh.basic,/先定这本书的手感/);assert.match(zh.world,/给故事一个世界底色/);assert.match(zh.materials,/AI 已准备的创作资源/);assert.deepEqual(zh.choices,en.choices);assert.deepEqual(zh.createPayload,en.createPayload);assert.deepEqual(zh.updatePayload,en.updatePayload);assert.deepEqual(zh.defaults,en.defaults);assert.deepEqual(zh.patched,en.patched);assert.ok(zh.unchanged);
 }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
