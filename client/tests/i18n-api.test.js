import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('the actual API interceptor keeps error identity facts and changes only display language',async()=>{
  const root=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(root,'tests',`.i18n-api-${process.pid}-${Date.now()}.mjs`);
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin:{resolveDir:root,loader:'ts',contents:`
import {AxiosError} from 'axios';
import {apiClient} from './src/api/client';
import {setLocale} from './src/i18n';
export {setLocale};
export {localizeStreamFrame} from "./src/i18n";
export async function request(customBody,status=500){
 let calls=0;const body=customBody??{success:false,error:'服务器错误，请稍后重试。',code:'INTERNAL_SERVER_ERROR',requestId:'request-fixture',uiMessage:{key:'errors:serverError'}};
 apiClient.defaults.adapter=async config=>{calls++;throw new AxiosError('transport message','ERR_BAD_RESPONSE',config,undefined,{status,statusText:'error',headers:{},config,data:body});};
 try{await apiClient.get('/fixture',{errorPresentation:'inline'});}catch(error){return {error,body,calls:()=>calls};}
}`},bundle:true,platform:'node',format:'esm',packages:'external',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
    const {request,setLocale,localizeStreamFrame}=await import(pathToFileURL(output).href);
    await setLocale('zh-CN');
    const {error,body,calls}=await request();
    assert.equal(error.message,'服务器错误，请稍后重试。');
    await setLocale('en');
    assert.equal(error.message,'Server error. Try again later.');
    assert.equal(error.details,body);
    assert.equal(error.code,'INTERNAL_SERVER_ERROR');
    assert.equal(error.requestId,'request-fixture');
    assert.equal(error.status,500);
    assert.equal(calls(),1);
    for(const key of ['providerApiKeyMissing','providerModelMissing','providerUrlMissing']){
      await setLocale('zh-CN');
      const result=await request({success:false,error:'fallback',uiMessage:{key:'errors:'+key,params:{provider:'Fixture'}}},400);
      assert.equal(result.error.status,400);
      assert.match(result.error.message,/Fixture/);
      assert.match(result.error.message,/模型与厂商/);
      await setLocale('en');
      assert.match(result.error.message,/Fixture/);
      assert.match(result.error.message,/Models & Providers/);
    }
    const patchFailure=await request({success:false,error:'目标片段不存在',code:'CHAPTER_PATCH_REPAIR_FAILED',
      uiMessage:{key:'errors:chapterPatchRepairFailed',params:{reason:'目标片段不存在'}}},422);
    assert.equal(patchFailure.error.status,422);
    assert.equal(patchFailure.error.code,'CHAPTER_PATCH_REPAIR_FAILED');
    assert.match(patchFailure.error.message,/Could not apply the chapter repair/);
    await setLocale('zh-CN');
    assert.match(patchFailure.error.message,/本次修文未能应用：目标片段不存在/);
    const invalidPlan=await request({success:false,error:'safe fallback',code:'CHAPTER_PATCH_REPAIR_FAILED',
      uiMessage:{key:'errors:chapterPatchPlanInvalid'}},422);
    assert.match(invalidPlan.error.message,/修文方案无法安全使用/);
    await setLocale('en');
    assert.match(invalidPlan.error.message,/Your draft is unchanged/);
    assert.doesNotMatch(invalidPlan.error.message,/JSON|schema|targetExcerpt/);
    const carryoverConflict=await request({success:false,error:'开书承接方案已更新，请重试开书。',
      uiMessage:{key:'directorNext:bookOpeningCarryoverChanged'}},409);
    assert.equal(carryoverConflict.error.status,409);
    assert.equal(carryoverConflict.error.message,'The reference writing plan has been updated. Try launching the novel again.');
    await setLocale('zh-CN');
    assert.equal(carryoverConflict.error.message,'开书承接方案已更新，请重试开书。');
    const frame={type:'run_status',runId:'repair',status:'succeeded',phase:'completed',message:'fallback',
      uiMessage:{key:'novelEditor:repairNoChange',params:{reason:'Model summary'}}};
    assert.match(localizeStreamFrame(frame).message,/无需修改/);
    await setLocale('en');
    assert.match(localizeStreamFrame(frame).message,/original draft is retained/);
    assert.match(localizeStreamFrame(frame).message,/Model summary/);
    await setLocale('zh-CN');
  }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
