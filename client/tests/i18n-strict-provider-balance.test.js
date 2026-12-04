import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {nodeStyles} from './support/nodeStyles.js';

test('provider cards translate producer errors and preserve unknown upstream diagnostics and balance facts', async () => {
  const root=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(root,'tests',`.strict-balance-${process.pid}.mjs`);
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import Card from './src/pages/settings/components/ProviderStatusCard';import {setLocale} from './src/i18n';
const provider={provider:'deepseek',kind:'builtin',name:'DeepSeek',isConfigured:true,isActive:true,currentModel:'中文模型',currentBaseURL:'https://example.invalid',models:['中文模型'],hiddenModels:[],supportsImageGeneration:false};
export async function present(locale,balance){await setLocale(locale);const before=JSON.stringify({provider,balance});const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});const noop=()=>{};
const html=renderToStaticMarkup(<QueryClientProvider client={client}><Card item={{provider,balance,isBalanceLoading:false,isBalanceRefreshing:false,canRefreshBalance:true,isTesting:false,isReasoningUpdating:false}} onOpenConfig={noop} onTest={noop} onRefreshModels={noop} onRefreshBalance={noop} onSetReasoning={noop} onSetHiddenModels={noop} onRemove={noop} isRemoving={false} isRefreshingModels={false}/></QueryClientProvider>);client.clear();return{html,unchanged:before===JSON.stringify({provider,balance})};}
`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},plugins:[nodeStyles],outfile:output,logLevel:'silent'});
    const {present}=await import(pathToFileURL(output).href);
    const balance={provider:'deepseek',status:'error',availableBalance:null,message:'余额查询失败，请稍后重试。',error:'DeepSeek 未返回可用余额信息。',uiMessage:{key:'settingsPages:modelManagement.balanceQueryFailed'},errorUiMessage:{key:'settingsPages:modelManagement.balanceDataMissing',params:{provider:'DeepSeek'}}};
    const english=await present('en',balance);assert.match(english.html,/DeepSeek did not return usable balance data\./);assert.doesNotMatch(english.html,/DeepSeek 未返回/);assert.ok(english.unchanged);
    const chinese=await present('zh-CN',balance);assert.match(chinese.html,/DeepSeek 未返回可用余额信息/);assert.ok(chinese.unchanged);
    const unknown=await present('en',{...balance,error:'原始上游诊断 Ω',errorUiMessage:undefined});assert.match(unknown.html,/原始上游诊断 Ω/);assert.ok(unknown.unchanged);
    const http=await present('en',{...balance,error:'请求失败（429）',errorUiMessage:{key:'settingsPages:modelManagement.balanceHttpError',params:{status:429}}});assert.match(http.html,/Request failed \(HTTP 429\)\./);
    const zero=await present('en',{...balance,status:'available',availableBalance:0,currency:'CNY',error:null});assert.match(zero.html,/0\.00/);assert.ok(zero.unchanged);
  } finally { if(fs.existsSync(output))fs.unlinkSync(output); }
});
