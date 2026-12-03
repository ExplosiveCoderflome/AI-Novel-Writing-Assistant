import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript-legacy';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import axios from 'axios';
import * as modelErrors from '@ai-novel/shared/errors';

async function interceptorHarness(){
 const root=fileURLToPath(new URL('..',import.meta.url));
 const output=path.join(root,'tests',`.director-polling-${process.pid}-${Date.now()}.mjs`);
 const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
 try{
  await build({stdin:{resolveDir:root,loader:'ts',contents:`export {apiClient as client} from './src/api/client';export {notices} from '@/components/ui/toast';export {setLocale} from './src/i18n';`},bundle:true,platform:'node',format:'esm',packages:'external',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent',plugins:[{name:'capture-notifications',setup(build){build.onResolve({filter:/components\/ui\/toast$/},()=>({path:'toast',namespace:'test-toast'}));build.onLoad({filter:/.*/,namespace:'test-toast'},()=>({contents:'export const notices=[];export const toast={error:(...args)=>notices.push(args)};',loader:'js'}));}}]});
  const harness=await import(pathToFileURL(output).href);
  await harness.setLocale('zh-CN');
  return harness;
 }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
}
test('three failed polling requests stay inline and rejected; one failed user command raises one toast',async()=>{
 const {client,notices}=await interceptorHarness();let calls=0;
 const adapter=async config=>{calls++;throw new axios.AxiosError('request failed','ERR_BAD_RESPONSE',config,null,
  {status:503,statusText:'Unavailable',headers:{},config,data:{success:false,error:'正文运行服务未就绪。',code:'director_projection_unavailable',requestId:'correlation'}});};
 for(let i=0;i<3;i++)await assert.rejects(client.get('/director-next/records',{adapter,errorPresentation:'inline'}),
  error=>error.status===503&&error.code==='director_projection_unavailable'&&error.requestId==='correlation');
 assert.equal(calls,3);assert.equal(notices.length,0);
 await assert.rejects(client.post('/director-next/commands',{}, {adapter}));assert.equal(notices.length,1);
 const result=await client.get('/director-next/records',{errorPresentation:'inline',adapter:async config=>({status:200,statusText:'OK',headers:{},config,data:{success:true,data:[]}})});
 assert.equal(result.data.success,true);assert.equal(notices.length,1);
});
test('network failures in polling remain observable without a global toast',async()=>{
 const {client,notices}=await interceptorHarness();
 await assert.rejects(client.get('/director-next/records',{errorPresentation:'inline',adapter:async config=>{throw new axios.AxiosError('lost network','ERR_NETWORK',config);}}),/网络连接失败/);
 assert.equal(notices.length,0);
});

for(const format of ['txt','zip'])test(`${format} download conflicts preserve the final-review message and recovery action`,async()=>{
 const {client,notices}=await interceptorHarness();
 const payload={success:false,error:'请在导演台确认完稿检查，再导出全书。',
  sourceRoute:'/lab/director/finished?delivery=review',sourceActionLabel:'打开完稿检查',requestId:'export-conflict'};
 const adapter=async config=>{throw new axios.AxiosError('Request failed with status code 409','ERR_BAD_RESPONSE',config,null,
  {status:409,statusText:'Conflict',headers:{'content-type':'application/json'},config,data:new Blob([JSON.stringify(payload)],{type:'application/json'})});};
 await assert.rejects(client.get(`/novels/finished/export?format=${format}`,{responseType:'blob',adapter}),error=>{
  assert.equal(error.message,'请在导演台确认完稿检查，再导出全书。');assert.equal(error.status,409);
  assert.equal(error.requestId,'export-conflict');assert.deepEqual(error.details,payload);return true;
 });
 assert.equal(notices.length,1);assert.equal(notices[0][0],'请在导演台确认完稿检查，再导出全书。');
 assert.equal(notices[0][1].action.label,'打开完稿检查');
 const previous=globalThis.window,locations=[];
 try{globalThis.window={location:{assign:route=>locations.push(route)}};notices[0][1].action.onClick();}
 finally{if(previous===undefined)delete globalThis.window;else globalThis.window=previous;}
 assert.deepEqual(locations,['/lab/director/finished?delivery=review']);
});

test('inline download failures retain decoded errors without a global toast',async()=>{
 const {client,notices}=await interceptorHarness();
 const adapter=async config=>{throw new axios.AxiosError('request failed','ERR_BAD_RESPONSE',config,null,
  {status:503,statusText:'Unavailable',headers:{},config,data:new Blob([JSON.stringify({success:false,error:'导出服务暂不可用。',code:'export_unavailable'})])});};
 await assert.rejects(client.get('/export',{responseType:'blob',adapter,errorPresentation:'inline'}),error=>error.message==='导出服务暂不可用。'&&error.code==='export_unavailable'&&error.status===503);
 assert.equal(notices.length,0);
});

test('non-JSON download failures retain their original HTTP status and fallback message',async()=>{
 const {client,notices}=await interceptorHarness();
 const adapter=async config=>{throw new axios.AxiosError('Request failed with status code 409','ERR_BAD_RESPONSE',config,null,
  {status:409,statusText:'Conflict',headers:{},config,data:new Blob(['<html>Unavailable</html>'],{type:'text/html'})});};
 await assert.rejects(client.get('/export',{responseType:'blob',adapter}),error=>error.status===409&&error.message==='Request failed with status code 409');
 assert.equal(notices.length,1);assert.equal(notices[0][1]?.action,undefined);
});

test('decoded download errors cannot offer an external recovery destination',async()=>{
 const {client,notices}=await interceptorHarness();
 const adapter=async config=>{throw new axios.AxiosError('request failed','ERR_BAD_RESPONSE',config,null,
  {status:409,statusText:'Conflict',headers:{},config,data:new Blob([JSON.stringify({success:false,error:'稿件待确认。',sourceRoute:'//outside.invalid/review'})])});};
 await assert.rejects(client.get('/export',{responseType:'blob',adapter}),/稿件待确认/);
 assert.equal(notices.length,1);assert.equal(notices[0][1]?.action,undefined);
});

test('successful binary downloads keep their Blob and do not raise error notices',async()=>{
 const {client,notices}=await interceptorHarness(),blob=new Blob([new Uint8Array([0x50,0x4b,0x03,0x04])],{type:'application/zip'});
 const result=await client.get('/export',{responseType:'blob',adapter:async config=>({status:200,statusText:'OK',headers:{},config,data:blob})});
 assert.equal(result.data,blob);assert.equal(notices.length,0);
});

for (const [message, expected] of [
 ['402 Insufficient Balance', /账户余额不足.*控制台.*充值/],
 ['429 {"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}', /可用额度已耗尽.*消费上限/],
 ['429 Too Many Requests', /请求过于频繁或并发已满.*稍等/],
 ['401 Incorrect API key provided: sk-private', /密钥验证失败.*API Key/],
]) test(`provider error is explained for both inline callers and toasts: ${message.slice(0, 30)}`, async () => {
 const {client,notices}=await interceptorHarness();
 const adapter=async config=>{throw new axios.AxiosError('request failed','ERR_BAD_RESPONSE',config,null,
  {status:502,statusText:'Bad Gateway',headers:{},config,data:{success:false,error:message,requestId:'provider-error'}});};
 await assert.rejects(client.get('/generate',{adapter}), error=>{
  assert.match(error.message,expected);assert.equal(error.status,502);assert.equal(error.requestId,'provider-error');
  assert.equal(error.details.error,message);assert.ok(!error.message.includes('sk-private'));return true;
 });
 assert.equal(notices.length,1);assert.match(notices[0][0],expected);
 await assert.rejects(client.get('/generate',{adapter,errorPresentation:'inline'}),expected);
 assert.equal(notices.length,1);
});

test('request timeout has its own explanation',async()=>{
 const {client}=await interceptorHarness();
 await assert.rejects(client.get('/generate',{errorPresentation:'inline',adapter:async config=>{
  throw new axios.AxiosError('timeout of 1000ms exceeded','ECONNABORTED',config);
 }}),/请求等待超时/);
});

test('a provider error in the backend description receives the same explanation',async()=>{
 const {client}=await interceptorHarness();
 await assert.rejects(client.get('/generate',{errorPresentation:'inline',adapter:async config=>{
  throw new axios.AxiosError('request failed','ERR_BAD_RESPONSE',config,null,
   {status:500,statusText:'Error',headers:{},config,data:{success:false,error:'服务器错误，请稍后重试。',message:'402 Insufficient Balance'}});
 }}),/账户余额不足.*充值/);
});

test('application access verification keeps its message and access-required event',async()=>{
 const previous=globalThis.window,events=[];
 try {
  globalThis.window={dispatchEvent:event=>events.push(event.type)};
  const {client}=await interceptorHarness();
  await assert.rejects(client.get('/novels',{errorPresentation:'inline',adapter:async config=>{
   throw new axios.AxiosError('unauthorized','ERR_BAD_REQUEST',config,null,
    {status:401,statusText:'Unauthorized',headers:{},config,data:{success:false,error:'请输入访问密码。'}});
  }}),/请输入访问密码/);
  assert.deepEqual(events,['ai-novel:access-required']);
 } finally {if(previous===undefined)delete globalThis.window;else globalThis.window=previous;}
});
