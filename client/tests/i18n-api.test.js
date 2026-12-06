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
export async function request(customBody,status=500){
 let calls=0;const body=customBody??{success:false,error:'服务器错误，请稍后重试。',code:'INTERNAL_SERVER_ERROR',requestId:'request-fixture',uiMessage:{key:'errors:serverError'}};
 apiClient.defaults.adapter=async config=>{calls++;throw new AxiosError('transport message','ERR_BAD_RESPONSE',config,undefined,{status,statusText:'error',headers:{},config,data:body});};
 try{await apiClient.get('/fixture',{errorPresentation:'inline'});}catch(error){return {error,body,calls:()=>calls};}
}`},bundle:true,platform:'node',format:'esm',packages:'external',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
    const {request,setLocale}=await import(pathToFileURL(output).href);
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
    await setLocale('zh-CN');
  }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
