import { nodeStyles } from "./support/nodeStyles.js";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

test("prompt controls translate while saved instructions, tokens, context and model output remain unchanged", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.i18n-prompt-workbench-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: { resolveDir: root, loader: "tsx", contents: `
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setLocale} from './src/i18n';
import {MemoryRouter} from 'react-router-dom';
import PromptWorkbenchPage from './src/pages/promptWorkbench/PromptWorkbenchPage';
import {PromptEditorShell} from './src/pages/promptWorkbench/components/PromptEditorShell';
import {PromptBodyEditor} from './src/pages/promptWorkbench/components/PromptBodyEditor';
import {PromptCatalogSidebar} from './src/pages/promptWorkbench/components/PromptCatalogSidebar';
import {ContextInjectionPanel} from './src/pages/promptWorkbench/components/ContextInjectionPanel';
import {PromptRunBar} from './src/pages/promptWorkbench/components/PromptRunBar';
import {PromptTestRunResultPanel} from './src/pages/promptWorkbench/components/PromptPreviewPanel';
import {buildPromptEditorSections} from './src/pages/promptWorkbench/hooks/usePromptDraftSlots';
import {parseTemplateToEditorValue,serializeEditorValueToTemplate} from './src/pages/promptWorkbench/templateTokenEditor';
import {promptUiError,presentPromptFeedback} from './src/pages/promptWorkbench/presentation/feedback';
const instruction='用户中文写作要求，保留 {{context.book_contract}} 和 {{input.chapterTitle}}';
const prompt={id:'writer-original',key:'writer-original@v1',shortDescription:'保存的中文提示词名',description:'保存的中文用途说明',taskType:'writer',mode:'text',outputType:'text',slotSupported:true,slots:[{key:'writer.voice',kind:'replace',label:'保存的中文槽位名称',description:'保存的中文槽位说明',default:'官方中文指令',requiredTokens:['{{context.book_contract}}']}],capabilities:{supportsAdvancedTemplate:false,isProseGeneration:true},contextRequirements:[{group:'book_contract',required:true}],contextPolicy:{maxTokensBudget:2600}};
const cachedSections=buildPromptEditorSections({prompt,scope:'global',drafts:{},globalSlotMap:{'writer.voice':{mode:'custom',value:instruction}},novelSlotMap:{}});
const preview={prompt,messages:[{role:'system',content:instruction},{role:'human',content:'用户中文任务'}],context:{blocks:[{id:'block-original',group:'book_contract',priority:100,required:true,estimatedTokens:1000,source:'原始中文资料来源',content:'用户中文上下文资料'}],selectedBlockIds:['block-original'],droppedBlockIds:[],summarizedBlockIds:[],estimatedInputTokens:1000},diagnostics:{entrypoint:'manual_test',missingRequiredGroups:[],resolverErrors:[],notes:['模型原始中文诊断']}};
const result={prompt,outputType:'text',outputText:'模型原始中文产出',output:'模型原始中文产出',context:preview.context,messages:preview.messages,meta:{provider:'provider-original',model:'model-original',latencyMs:1000,repairUsed:true,repairAttempts:1,tokenUsage:{totalTokens:1000,inputTokens:900,outputTokens:100}},diagnostics:{notes:['模型原始中文诊断']}};
const cachedGuard=promptUiError('selectNovelToApply');
const cachedApiError=Object.assign(new Error('旧中文系统提示'),{response:{status:400,data:{error:'旧中文系统提示',uiMessage:{key:'promptWorkbench:presentation.feedback.selectPromptToSave'}}}});
export async function render(locale,count=1){await setLocale(locale);const before=JSON.stringify({prompt,preview,result});const values=cachedSections.map(section=>[section.slotKey,section.value,section.persistedValue,section.source]);const noop=()=>{};const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});const wrap=node=>renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);return {
 management:wrap(<MemoryRouter><PromptWorkbenchPage/></MemoryRouter>),
 shell:wrap(<PromptEditorShell prompt={{...prompt,management:{slotScope:"global"}}} scope="global" entrypoint="manual_test" selectedNovelId="" novels={[]} selectedChapterId="" chapters={[]} bodyPanel={<p>{instruction}</p>} contextPanel={<p>用户中文上下文</p>} runBar={null}/>),
 body:wrap(<PromptBodyEditor prompt={prompt} sections={cachedSections} preview={preview} reconcile={null} reconcileMap={{}} showReconcile={false} onSlotChange={noop} onSlotReset={noop} onApplyOfficialSlots={noop} onKeepSlots={noop} onContextSelect={noop}/>),
 catalog:wrap(<PromptCatalogSidebar keyword="" onKeywordChange={noop} prompts={[prompt]} selectedKey={prompt.key} isLoading={false} isFetching={false} onSelect={noop} onRefresh={noop} onManagePlatforms={noop}/>),
 context:wrap(<ContextInjectionPanel preview={{...preview,context:{...preview.context,blocks:Array.from({length:count},(_,index)=>({...preview.context.blocks[0],id:index?'block-'+index:'block-original'}))}}} selectedBlockId="block-original" onSelectBlock={noop}/>),
 run:wrap(<PromptRunBar prompt={prompt} estimatedTokens={1000} dirtyCount={count} isPreviewPending={false} isSavePending={false} isSaveSuccess={false} saveDisabled={false} previewDisabled={false} resetDisabled={false} testLlm={{provider:'openai',model:'model-original'}} onTestLlmChange={noop} onGeneratePreview={noop} onRunTest={noop} onOpenOfficialVersion={noop} onSave={noop} onReset={noop}/>),
 result:wrap(<PromptTestRunResultPanel result={result}/>),guardMessage:cachedGuard.message,apiMessage:presentPromptFeedback(cachedApiError),rawMessage:presentPromptFeedback(new Error('模型原始中文错误')),sourceLabel:cachedSections[0].sourceLabel,values,roundTrip:serializeEditorValueToTemplate(parseTemplateToEditorValue(instruction)),unchanged:JSON.stringify({prompt,preview,result})===before};}
` },
      bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      alias: { "@": path.join(root, "src") }, define: { "import.meta.env": "{}" }, plugins: [nodeStyles], outfile: output, logLevel: "silent",
    });
    const { render } = await import(pathToFileURL(output).href);
    const en = await render("en");
    assert.match(en.catalog, /Prompt workbench/);
    assert.match(en.catalog, /保存的中文提示词名/);
    assert.match(en.management, /aria-label="Prompt management views"/);
    assert.match(en.management, /Writing workflow/);
    assert.match(en.management, /All prompts/);
    assert.match(en.shell, /Applies to all novels/);
    assert.match(en.shell, /aria-label="Resize the references panel"/);
    assert.match(en.shell, /用户中文写作要求/);
    assert.match(en.body, /Main adjustments/);
    assert.match(en.body, /用户中文写作要求，保留 {{context.book_contract}} 和 {{input.chapterTitle}}/);
    assert.match(en.context, /Book contract/);
    assert.match(en.context, /1 block/);
    assert.match((await render("en", 2)).context, /2 blocks/);
    assert.match(en.context, /用户中文上下文资料/);
    assert.match(en.run, /1 unsaved change/);
    assert.match((await render("en", 2)).run, /2 unsaved changes/);
    assert.match(en.run, /1,000 tokens/);
    assert.match(en.result, /Model test output/);
    assert.match(en.result, /模型原始中文产出/);
    assert.match(en.result, /模型原始中文诊断/);
    assert.equal(en.sourceLabel, "Global override");
    assert.equal(en.guardMessage, "Choose a novel to apply the template to.");
    assert.equal(en.apiMessage, "Select a prompt before saving.");
    assert.equal(en.rawMessage, "模型原始中文错误");
    assert.ok(en.unchanged);
    const zh = await render("zh-CN");
    assert.match(zh.management, /aria-label="提示词管理视图"/);
    assert.match(zh.shell, /应用范围：所有小说/);
    assert.match(zh.catalog, /提示词工作台/);
    assert.match(zh.body, /主要调整/);
    assert.match(zh.context, /全书合约/);
    assert.equal(zh.sourceLabel, "全局覆盖");
    assert.equal(zh.guardMessage, "请选择要应用模板的小说。");
    assert.equal(zh.apiMessage, "请选择提示词后再保存。");
    assert.equal(zh.rawMessage, en.rawMessage);
    assert.deepEqual(zh.values, en.values);
    assert.equal(zh.roundTrip, en.roundTrip);
    assert.ok(zh.unchanged);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
