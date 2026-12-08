import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

test("current director catalog labels preserve their Chinese meaning and expose matching English metadata", async () => {
  const {getPromptCatalogShortDescription, getPromptCatalogDescription, getPromptCatalogPresentation, getPromptContextReferencePresentation, promptMetadataResources} = await import("@ai-novel/shared/promptUi");
  for (const [id, zh, en] of [
    ["novel.director.candidates", "开书方案展开", "Develop book proposals"],
    ["novel.director.direction_pair", "开书方向构思", "Explore book directions"],
    ["novel.director.final_inspection", "导演全书完稿检查", "Director's full manuscript review"],
    ["outline.volume_beats", "按卷安排节奏段与章节归属", "Arrange story beats and chapters by volume"],
  ]) {
    const key = getPromptCatalogPresentation(id).shortDescriptionUiMessage.key.split(":")[1];
    assert.equal(getPromptCatalogShortDescription(id), zh);
    assert.equal(promptMetadataResources["zh-CN"][key], zh);
    assert.equal(promptMetadataResources.en[key], en);
  }
  assert.match(getPromptCatalogDescription("novel.director.candidates"), /两条已定方向/);
  const carryover = getPromptContextReferencePresentation({promptId:"novel.chapter.writer",group:"adaptation_carryover"});
  assert.equal(carryover.labelUiMessage.key,"promptMetadata:reference.context.adaptation_carryover");
  const key = carryover.labelUiMessage.key.split(":")[1];
  assert.equal(promptMetadataResources["zh-CN"][key],"参考创作承接");
  assert.equal(promptMetadataResources.en[key],"Reference writing plan");
});

test("catalog, cached slot sections and live titles translate while saved values and injected copy stay unchanged",async()=>{
  const root=fileURLToPath(new URL("../",import.meta.url));
  const output=path.join(root,"tests",`.i18n-prompt-metadata-${process.pid}-${Date.now()}.mjs`);
  const {build}=createRequire(import.meta.resolve("vite"))("esbuild");
  try{
    await build({stdin:{resolveDir:root,loader:"tsx",contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {getPromptCatalogPresentation,getPromptSlotPresentation,getPromptSlotOptionUiMessage,getPromptLiveLabelUiMessage} from '@ai-novel/shared/promptUi';import {setLocale,localizeMessage} from './src/i18n';import {PromptCatalogSidebar} from './src/pages/promptWorkbench/components/PromptCatalogSidebar';import {PromptBodyEditor} from './src/pages/promptWorkbench/components/PromptBodyEditor';import {PromptEditorShell} from './src/pages/promptWorkbench/components/PromptEditorShell';import {buildPromptEditorSections} from './src/pages/promptWorkbench/hooks/usePromptDraftSlots';import {promptCatalogTitle} from './src/pages/promptWorkbench/presentation/metadata';
const id='novel.chapter.writer';const slots=[{key:'writer.pov',kind:'choice',label:'叙事视角',description:'控制正文使用第几人称叙述。',default:'third_limited',options:[{value:'third_limited',label:'第三人称有限视角',copy:'原始中文视角注入文本'}]},{key:'writer.customConstraints',kind:'append',label:'自定义写法约束',description:'追加你对这个提示词的额外约束，作为上下文块注入到生成中。留空则不追加。',default:'',maxLength:4000,placeholderHint:'例如：禁止主角在本书第一卷使用系统能力；每次出现「黑暗」一词时改用「深沉」……'},{key:'writer.wordCountHint',kind:'token',label:'全局默认字数提示',description:'当章节任务未指定字数时，用作兜底提示（仅描述性文字，不强制限制）。',patternHint:'数字 + 单位（如 2000 字、5000 字左右）',default:'2000 字左右'}].map(slot=>({...slot,...getPromptSlotPresentation(id,slot.key),...(slot.options?{options:slot.options.map(option=>({...option,labelUiMessage:getPromptSlotOptionUiMessage(id,slot.key,option.value)}))}:{})}));
const prompt={id,key:id+'@v1',version:'v1',taskType:'writer',mode:'text',language:'zh-CN',shortDescription:'章节正文生成',description:'根据章节任务、角色状态、世界规则和风格约束生成章节正文。',...getPromptCatalogPresentation(id,'writer'),slots,slotSupported:true,capabilities:{supportsAdvancedTemplate:true,isProseGeneration:true},contextRequirements:[],contextPolicy:{maxTokensBudget:2600}};
const cached=buildPromptEditorSections({prompt,scope:'global',drafts:{'writer.customConstraints':'用户中文未保存约束'},globalSlotMap:{},novelSlotMap:{}});const liveDescriptor=getPromptLiveLabelUiMessage({promptId:id,promptVersion:'v1',taskType:'writer',semanticRetryAttempts:1000});
export async function render(locale){await setLocale(locale);const before=JSON.stringify(prompt);const values=cached.map(section=>({key:section.slotKey,value:section.value,persisted:section.persistedValue,default:section.defaultValue}));const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});const noop=()=>{};const wrap=node=>renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);const body=<PromptBodyEditor prompt={prompt} sections={cached} preview={null} reconcile={null} reconcileMap={{}} showReconcile={false} onSlotChange={noop} onSlotReset={noop} onApplyOfficialSlots={noop} onKeepSlots={noop} onContextSelect={noop}/>;return {body:wrap(body),catalog:wrap(<PromptCatalogSidebar keyword='' onKeywordChange={noop} prompts={[prompt]} selectedKey={prompt.key} isLoading={false} isFetching={false} onSelect={noop} onRefresh={noop} onManagePlatforms={noop}/>),shell:wrap(<PromptEditorShell prompt={prompt} entrypoint='manual_test' onEntrypointChange={noop} scope='global' onScopeChange={noop} selectedNovelId='' onNovelChange={noop} novels={[]} selectedChapterId='' onChapterChange={noop} chapters={[]} bodyPanel={body} runBar={null}/>),live:localizeMessage(liveDescriptor,'原始实况标签'),unknown:promptCatalogTitle({...prompt,shortDescription:'用户中文自定义名称',shortDescriptionUiMessage:{key:'unknown:label'}}),labels:cached.map(section=>section.label),values,unchanged:before===JSON.stringify(prompt)};}
`},bundle:true,platform:"node",format:"esm",packages:"external",jsx:"automatic",alias:{"@":path.join(root,"src")},define:{"import.meta.env":"{}"},loader:{".css":"empty"},outfile:output,logLevel:"silent"});
    const {render}=await import(pathToFileURL(output).href);
    const en=await render("en");
    assert.match(en.catalog,/Chapter writing/);
    assert.match(en.shell,/Writes a chapter using its task/);
    assert.match(en.body,/Point of view/);
    assert.match(en.body,/Third-person limited/);
    assert.match(en.body,/原始中文视角注入文本/);
    assert.match(en.body,/用户中文未保存约束/);
    assert.match(en.body,/2,000 characters/);
    assert.match(en.body,/value="2000 字左右"/);
    assert.match(en.live,/Chapter writing · novel.chapter.writer@v1 · Validation retries: 1,000/);
    assert.equal(en.unknown,"用户中文自定义名称");
    assert.ok(en.unchanged);
    const zh=await render("zh-CN");
    assert.match(zh.catalog,/章节正文生成/);
    assert.match(zh.body,/第三人称有限视角/);
    assert.deepEqual(zh.values,en.values);
    assert.notDeepEqual(zh.labels,en.labels);
    assert.ok(zh.unchanged);
  }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
