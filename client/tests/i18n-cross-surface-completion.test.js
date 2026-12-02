import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nodeStyles } from './support/nodeStyles.js';

test('connection probes and mobile records switch language without new requests or altered content', async () => {
  const clientDir = fileURLToPath(new URL('..', import.meta.url));
  const output = path.join(clientDir, 'tests', `.i18n-cross-surface-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL('../../site/package.json', import.meta.url))('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const restore = [];
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'Node', 'Element', 'Event', 'CustomEvent', 'MutationObserver']) globals[key] = dom.window[key];
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const computed = dom.window.getComputedStyle.bind(dom.window);
  dom.window.getComputedStyle = element => element.classList.contains('workspace-columns') ? { gridTemplateColumns: '240px 600px' } : computed(element);
  Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return this.hasAttribute('data-column-divider') ? 1 : 240; } });
  let harness;
  try {
    const { build } = createRequire(import.meta.resolve('vite'))('esbuild');
    await build({ stdin: { resolveDir: clientDir, loader: 'tsx', contents: `
import React,{act} from 'react';import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setLocale,createUiMessageError} from './src/i18n';
import Connection from './src/pages/knowledge/components/ConnectionTestControl';
import {MobileRecords} from './src/mobile/terminal/MobileRecords';
import {InvocationDetail} from './src/pages/novelUsage/components/InvocationDetail';
import {WorkspaceColumns} from './src/components/layout/resizableWorkspace/WorkspaceColumns';
const task={id:'task-stable',kind:'novel_workflow',title:'保存的中文标题',status:'queued',progress:0.25,sourceRoute:'/novels/novel-stable/edit',currentStage:'原始中文阶段',uiMessages:{title:{key:'tasks:taskRecords'}}};
const input={embeddingModel:'用户中文模型',embeddingApiKey:'draft-private-key'};
let calls=0,resolveProbe;
const runTest=()=>{calls++;return new Promise(resolve=>{resolveProbe=resolve})};
const result={ok:true,durationMs:1234,message:'原始中文成功信息',dimensions:3,uiMessage:{key:'knowledge:completion.probe.embeddingReady',params:{dimensions:3}}};
const payload={messages:[{role:'user',content:'用户中文提示词'}],response:'模型中文回答',parsed:null};
const invocation={item:{durationMs:10,attemptNumber:1,structuredMode:'json',finishReason:'stop',structureStatus:'valid',budgetTrace:{source:'automatic',automaticMaxTokens:1000,finalMaxTokens:1200}},chain:[],payload};
export async function mount(){
 await setLocale('zh-CN');const before=JSON.stringify({task,input,result,invocation});
 const q=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity,gcTime:Infinity}}});
 q.setQueryData(['mobileRecords',undefined],{success:true,data:{items:[task]}});
 q.setQueryData(['novel-invocation','novel-stable','call-stable'],{success:true,data:invocation});
 const root=createRoot(document.getElementById('root'));const flush=fn=>act(async()=>{await fn?.();await new Promise(resolve=>setTimeout(resolve,10))});
 await flush(()=>root.render(<QueryClientProvider client={q}><MemoryRouter><Connection input={input} label='测试向量连接' hint='保留的测试说明' disabled={false} runTest={runTest}/><WorkspaceColumns layoutId='i18n-test' left={{label:'Panel width',initial:'240px',min:160}}><div>Panel</div><main>Content</main></WorkspaceColumns><MobileRecords/><InvocationDetail novelId='novel-stable' invocationId='call-stable' onJump={()=>{}}/></MemoryRouter></QueryClientProvider>));
 return {flush,locale:lng=>flush(()=>setLocale(lng)),finish:()=>flush(()=>resolveProbe({success:true,data:result})),calls:()=>calls,unchanged:()=>JSON.stringify({task,input,result,invocation})===before,cleanup:async()=>{await flush(()=>root.unmount());q.clear();await setLocale('zh-CN')}};
}` }, bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic', alias: { '@': path.join(clientDir, 'src') }, define: { 'import.meta.env': '{}' }, plugins: [nodeStyles], outfile: output, logLevel: 'silent' });
    harness = await (await import(pathToFileURL(output).href)).mount();
    const doc = dom.window.document;
    const trigger = [...doc.querySelectorAll('button')].find(node => node.textContent === '测试连接');
    assert.ok(trigger);
    await harness.flush(() => trigger.click());
    assert.equal(harness.calls(), 1);
    assert.match(doc.body.textContent, /测试中/);
    const divider = doc.querySelector('[data-column-divider]');
    await harness.flush(() => divider.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key:'ArrowRight',bubbles:true})));
    const width = divider.parentElement.style.getPropertyValue('--left-preferred');
    assert.equal(width, '252px');
    assert.equal(divider.getAttribute('aria-valuetext'), '240 像素');
    await harness.locale('en');
    assert.equal(doc.querySelector('[data-column-divider]'), divider);
    assert.equal(divider.parentElement.style.getPropertyValue('--left-preferred'), width);
    assert.equal(divider.getAttribute('aria-valuetext'), '240 px');
    assert.match(divider.title, /Double-click to reset/);
    assert.equal(harness.calls(), 1);
    assert.equal(trigger.textContent.trim(), 'Testing…');
    assert.match(doc.body.textContent, /Queued/);
    assert.doesNotMatch(doc.body.textContent, /Standard task/);
    assert.match(doc.body.textContent, /Task records|Run records/);
    assert.match(doc.body.textContent, /原始中文阶段/);
    assert.match(doc.body.textContent, /Output budget 1,200 tokens · Automatic budget/);
    assert.match(doc.body.textContent, /Model finish reason · stop/);
    assert.match(doc.body.textContent, /Structure validation · Passed/);
    assert.match(doc.body.textContent, /用户中文提示词/);
    assert.match(doc.body.textContent, /模型中文回答/);
    await harness.finish();
    assert.equal(harness.calls(), 1);
    assert.match(doc.body.textContent, /test vector with 3 dimensions/);
    assert.match(doc.body.textContent, /Duration: 1,234 ms/);
    await harness.locale('zh-CN');
    assert.match(doc.body.textContent, /向量模型连接成功，已生成 3 维测试向量/);
    assert.equal(harness.calls(), 1);
    assert.ok(harness.unchanged());
  } finally {
    if (harness) await harness.cleanup();
    restore.reverse().forEach(fn => fn());
    dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});


test('tension curve displays follow message identities without changing points or analysis', async t => {
  const { setLocale, localizeMessage } = await import('../src/i18n/index.ts');
  const { analyzeTensionCurveShape, tensionCurveReferenceTemplates, buildReferenceCurveValues } = await import('../src/components/tensionCurve/tensionCurveAnalysis.ts');
  t.after(() => setLocale('zh-CN'));
  const points = [20, 21, 20, 80, 30, 20, 20, 20].map((value, i) => ({ id: 'point-' + i, chapterOrder: i + 1, value, beatKey: i < 3 ? 'first' : 'last' }));
  const hints = analyzeTensionCurveShape(points);
  const before = JSON.stringify({ points, hints, tensionCurveReferenceTemplates });
  const curve = buildReferenceCurveValues(tensionCurveReferenceTemplates[0], points.length);
  await setLocale('en');
  assert.equal(localizeMessage(tensionCurveReferenceTemplates[0].labelUiMessage, tensionCurveReferenceTemplates[0].label), 'Escalation');
  assert.equal(localizeMessage(hints[0].labelUiMessage, hints[0].label), 'Flat pacing');
  assert.match(localizeMessage(hints[0].detailUiMessage, hints[0].detail), /chapters 1–3/);
  assert.ok(hints.some(hint => localizeMessage(hint.labelUiMessage, hint.label) === 'Weak closing peak'));
  assert.deepEqual(buildReferenceCurveValues(tensionCurveReferenceTemplates[0], points.length), curve);
  assert.equal(JSON.stringify({ points, hints, tensionCurveReferenceTemplates }), before);
  await setLocale('zh-CN');
  assert.equal(localizeMessage(hints[0].labelUiMessage, hints[0].label), '节奏平坝');
});
