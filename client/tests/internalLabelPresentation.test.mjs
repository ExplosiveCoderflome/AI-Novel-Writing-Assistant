import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

test('unknown labels use bilingual defaults and never expose prototype names',async()=>{
 const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
 const result=await build({stdin:{contents:`import {presentLabel,presentStatus,presentationFallback} from './src/i18n/presentation/labels.ts';import {i18n} from './src/i18n/index.ts';export {presentLabel,presentStatus,presentationFallback,i18n};`,resolveDir:fileURLToPath(new URL('..',import.meta.url)),loader:'ts'},bundle:true,write:false,platform:'node',format:'esm',packages:'external',define:{'import.meta.env':'{}'},tsconfig:fileURLToPath(new URL('../tsconfig.json',import.meta.url))});
 const target=new URL(`./.issue311-labels-${Date.now()}.mjs`,import.meta.url);
 await writeFile(target,result.outputFiles[0].text);
 try{
  const {presentLabel,presentStatus,presentationFallback,i18n}=await import(target.href);
  assert.equal(presentLabel({ready:'可写'},'ready','待核对'),'可写');
  assert.equal(presentLabel({},'toString','待核对'),'待核对');
  for(const [locale,running,unknown] of [['zh-CN','进行中','状态待核对'],['en','In progress','Status needs review']]){
   await i18n.changeLanguage(locale);
   assert.equal(presentStatus('running'),running);
   assert.equal(presentStatus('brand_new_internal_code'),unknown);
   assert.notEqual(presentationFallback('stage'),'brand_new_internal_code');
  }
 }finally{await rm(target);}
});
