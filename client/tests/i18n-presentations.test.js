import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('system status presenters change language without changing commands or saved analysis drafts',async()=>{
  const root=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(root,'tests',`.i18n-presentations-${process.pid}-${Date.now()}.mjs`);
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import {setLocale} from './src/i18n';
import {directorStatusLabel,directorDriverLabel} from './src/components/directorNext/DirectorBadge';
import {formatStatus,formatStage,syncDrafts,buildSectionUpdate} from './src/pages/bookAnalysis/bookAnalysis.utils';
import {getDesktopUpdateBadgeLabel,getDesktopUpdaterHint,getDesktopChannelLabel} from './src/components/layout/desktopUpdaterPresentation';
export async function present(locale) {
 await setLocale(locale);
 const view={mode:'paused',driver:'auto',availableActions:[{id:'resume',command:'resume'}]};
 const section={id:'s1',aiContent:'原有 AI 正文',editedContent:'用户保存的正文',notes:'我的笔记',focusInstruction:'继续中文创作',frozen:true};
 const draft=syncDrafts({sections:[section]}).s1;
 const updater={status:'downloaded',isSupported:true,isPackaged:true,isPortable:false,availableVersion:'0.8.8',progressPercent:42};
 return {director:directorStatusLabel(view.mode),driver:directorDriverLabel(view.driver),analysis:formatStatus('succeeded'),stage:formatStage('generating_sections'),badge:getDesktopUpdateBadgeLabel(updater,'v0.8.7'),download:getDesktopUpdateBadgeLabel({...updater,status:'update-available'},'v0.8.7'),progress:getDesktopUpdateBadgeLabel({...updater,status:'downloading'},'v0.8.7'),hint:getDesktopUpdaterHint(updater),channel:getDesktopChannelLabel('beta'),stable:getDesktopChannelLabel('latest'),release:getDesktopChannelLabel('release'),unknownChannel:getDesktopChannelLabel('internal'),draft,update:buildSectionUpdate(draft,draft),view};
}`},bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},outfile:output,logLevel:'silent'});
    const {present}=await import(pathToFileURL(output).href);
    const chinese=await present('zh-CN');
    const english=await present('en');
    assert.equal(chinese.director,'暂停中');
    assert.equal(english.director,'Paused');
    assert.equal(english.driver,'Fully automatic');
    assert.equal(english.analysis,'Succeeded');
    assert.equal(english.stage,'Generating analysis sections');
    assert.equal(chinese.badge,'重启安装');
    assert.equal(english.badge,'Restart and install');
    assert.equal(english.download,'Update now');
    assert.match(english.progress,/42%/);
    assert.match(english.hint,/Save/);
    assert.equal(english.channel,'Beta channel');
    assert.equal(english.release,english.stable);
    assert.equal(chinese.release,chinese.stable);
    assert.equal(english.unknownChannel,'internal channel');
    assert.deepEqual(english.draft,chinese.draft);
    assert.equal(english.draft.editedContent,'用户保存的正文');
    assert.equal(english.draft.focusInstruction,'继续中文创作');
    assert.deepEqual(english.update,chinese.update);
    assert.deepEqual(english.view,chinese.view);
  }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
