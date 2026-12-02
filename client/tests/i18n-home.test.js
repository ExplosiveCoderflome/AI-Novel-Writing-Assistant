import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {nodeStyles} from './support/nodeStyles.js';

test('home language changes preserve the saved novel, progress, and director route', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const output = path.join(root, 'tests', `.i18n-home-${process.pid}-${Date.now()}.mjs`);
  const {build} = createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin: {resolveDir: root, loader: 'tsx', contents: `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import Home from './src/pages/Home';
import {queryKeys} from './src/api/queryKeys';
import * as model from './src/pages/home/homeViewModel';
import {buildHomeJourney} from './src/pages/home/homeJourney';
import {setLocale} from './src/i18n';
export {setLocale,model,buildHomeJourney};
export function render(novels) {
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 client.setQueryData(queryKeys.novels.list(1,model.HOME_NOVEL_FETCH_LIMIT),{success:true,data:{items:novels}});
 client.setQueryData(queryKeys.tasks.overview,{success:true,data:{}});
 try{return renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter><Home/></MemoryRouter></QueryClientProvider>).replace(/<!--.*?-->/g,'').replace(/src="data:[^"]*"/g,'src="test-cover"');}finally{client.clear();}
}`}, bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', outfile: output, alias: {'@': path.join(root, 'src')}, loader: {'.webp': 'dataurl'}, define: {'import.meta.env': '{}'}, logLevel: 'silent', plugins: [nodeStyles, {
      name: 'unrelated-onboarding', setup(build) {build.onLoad({filter: /(?:CreationSetupNotice|FirstNovelJourneyStrip)\.tsx$/}, () => ({contents: 'export default function(){return null}', loader: 'js'}));},
    }]});
    const {render, setLocale, model, buildHomeJourney} = await import(pathToFileURL(output).href);
    const novel = {id: 'book', title: '原有中文小说名', directorVersion: 'v2', narrativeForm: 'long_novel', workspaceSourceRoute: '/lab/director/book', _count: {chapters: 30, characters: 2}, bookProgress: {writtenChapters: 1, targetChapters: 30, director: {runId: 'run', status: 'running'}}};
    const before = JSON.stringify(novel);
    const numericMetrics = () => model.buildHomeMetrics({novels: [novel]}).map(({id, value}) => ({id, value}));
    await setLocale('zh-CN');
    const chineseMetrics = numericMetrics();
    assert.match(render([novel]), /已保存 1 章正文，全书目标 30 章/);
    await setLocale('en');
    assert.match(render([]), /Turn a rough idea into a complete story/);
    const english = render([novel]);
    assert.match(english, /原有中文小说名/);
    assert.match(english, /1 chapter saved/);
    assert.match(english, /href="\/lab\/director\/book"/);
    assert.equal(model.buildHomeNextAction(novel).title, 'View writing progress');
    assert.equal(buildHomeJourney(null).stages[0].label, 'Project setup');
    assert.deepEqual(numericMetrics(), chineseMetrics);
    assert.equal(JSON.stringify(novel), before);
    await setLocale('zh-CN');
  } finally {if (fs.existsSync(output)) fs.unlinkSync(output);}
});
