import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('read-only contract preview shows server mission/boundary and an explicit task/scene resync warning',async()=>{
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  const clientDir=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(clientDir,'tests',`.contract-render-${Date.now()}.mjs`);
  try {
    await build({stdin:{contents:`import React from 'react';
      import {renderToStaticMarkup} from 'react-dom/server';
      import {ChapterContractPreviewContent} from './src/pages/directorNext/workspace/assets/ChapterContractPreview';
      const preview={chapterId:'c',confirmed:true,needsSync:false,chapterMission:{objective:'服务端写作目标',summary:'独立剧情概要'},
        chapterBoundary:{exclusiveEvent:'服务端核心事件',entryState:'入场位置',endingState:'结尾位置',nextChapterEntryState:'后续入口',
          doNotCross:['不得越过本章结束态：结尾位置'],protectedReveals:['未揭露真相']}};
      export const ready=renderToStaticMarkup(<ChapterContractPreviewContent preview={preview}/>);
      export const stale=renderToStaticMarkup(<ChapterContractPreviewContent preview={{...preview,needsSync:true}}/>);`,
      resolveDir:clientDir,loader:'tsx'},outfile:output,bundle:true,platform:'node',format:'esm',packages:'external',
      jsx:'automatic',define:{'import.meta.env':'{}'},tsconfig:path.join(clientDir,'tsconfig.json')});
    const {ready,stale}=await import(pathToFileURL(output).href);
    for(const value of ['写作合同预览（只读）','服务端写作目标','独立剧情概要','服务端核心事件','结尾位置','不可越界','未揭露真相']) assert.ok(ready.includes(value),value);
    assert.doesNotMatch(ready,/<(?:input|textarea|button)\b/,'preview cannot edit or mutate a workflow');
    assert.ok(!ready.includes('需重新同步'));
    assert.match(stale,/任务单与场景卡需重新同步/);
    assert.match(stale,/以下内容暂不能用于写作/);
  } finally {if(fs.existsSync(output)) fs.unlinkSync(output);}
});
