import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=path.resolve(fileURLToPath(new URL('../..',import.meta.url)));
const require=createRequire(import.meta.url);
const compiler=path.join(path.dirname(require.resolve('typescript/package.json')),'bin','tsc');

test('product build scripts use the installed TypeScript 7 compiler',()=>{
  assert.match(execFileSync(process.execPath,[compiler,'--version'],{encoding:'utf8'}),/Version 7\./);
  for(const name of ['client','server','desktop','shared']){
    const pkg=JSON.parse(fs.readFileSync(path.join(root,name,'package.json'),'utf8'));
    for(const script of ['build','build:desktop','typecheck','lint']){
      if(pkg.scripts?.[script])assert.ok(!pkg.scripts[script].includes('typescript-legacy/bin'),`${name}:${script} must use the product compiler`);
    }
  }
});

test('TypeScript 7 can check client settings and emit runnable CommonJS for server and desktop',()=>{
  const tempRoot=path.join(root,'.tmp');fs.mkdirSync(tempRoot,{recursive:true});
  const scratch=fs.mkdtempSync(path.join(tempRoot,'ts7-build-'));
  try{
    const base=JSON.parse(fs.readFileSync(path.join(root,'tsconfig.base.json'),'utf8')).compilerOptions;
    for(const name of ['client','server','desktop']){
      const actual=JSON.parse(fs.readFileSync(path.join(root,name,'tsconfig.json'),'utf8')).compilerOptions;
      const dir=path.join(scratch,name);fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'package.json'),'{}');
      fs.writeFileSync(path.join(dir,'entry.ts'),'import {value} from "./value"; console.log(value); void import("./value.js").then(module => console.log(module.value));');
      fs.writeFileSync(path.join(dir,'value.ts'),'export const value: string = "ts7-build-ok";');
      const options={...base,...actual,rootDir:'.',outDir:'dist',types:[],typeRoots:[],incremental:false};delete options.tsBuildInfoFile;
      fs.writeFileSync(path.join(dir,'tsconfig.json'),JSON.stringify({compilerOptions:options,files:['entry.ts','value.ts']}));
      const result=spawnSync(process.execPath,[compiler,'-p',path.join(dir,'tsconfig.json'),'--pretty','false'],{encoding:'utf8'});
      assert.equal(result.status,0,`${name}: ${result.stdout}\n${result.stderr}`);
      if(name!=='client')assert.equal(execFileSync(process.execPath,[path.join(dir,'dist','entry.js')],{encoding:'utf8'}).trim().replaceAll('\r\n','\n'),'ts7-build-ok\nts7-build-ok');
    }
  }finally{
    assert.ok(path.resolve(scratch).startsWith(path.resolve(tempRoot)+path.sep));fs.rmSync(scratch,{recursive:true,force:true});
  }
});
