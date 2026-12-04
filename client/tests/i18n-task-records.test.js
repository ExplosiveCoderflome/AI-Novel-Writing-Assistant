import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

test("run records translate filters and diagnostics without rewriting task content or source links", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.i18n-task-records-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: { resolveDir: root, loader: "tsx", contents: `
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setLocale} from './src/i18n';
import Filter from './src/pages/tasks/components/TaskCenterFilterPanel';
import List from './src/pages/tasks/components/TaskCenterListPanel';
import Detail from './src/pages/tasks/components/TaskCenterDetailPanel';
import Summary from './src/pages/tasks/components/TaskCenterSummaryCards';
import Policy from './src/pages/tasks/components/TaskCenterRuntimePolicyCard';
import Page from './src/pages/tasks/TaskCenterPage';
import {getTaskQueueTone,getTaskNoticeSeverity,getTaskNoticeTitle,formatCheckpoint,serializeListParams} from './src/pages/tasks/taskCenterUtils';
const task={id:'task-stable',kind:'novel_workflow',ownerId:'novel-stable',title:'保存的中文任务标题',ownerLabel:'保存的中文作品名',status:'failed',progress:0.5,attemptCount:1,maxAttempts:3,retryCountLabel:'1 / 3',createdAt:'2026-11-30T00:00:00Z',updatedAt:'2026-11-30T01:00:00Z',heartbeatAt:'2026-11-30T01:00:00Z',currentStage:'保存的中文阶段',currentItemLabel:'保存的中文当前进度',executionScopeLabel:'保存的中文章节范围',checkpointType:'chapter_batch_ready',checkpointSummary:'保存的中文检查点描述',failureCode:'PIPELINE_QUALITY_REVIEW',failureSummary:'模型原始中文质量提醒',lastError:'模型原始中文错误',sourceRoute:'/novels/novel-stable/edit?stage=chapter',sourceResource:{type:'novel',id:'novel-stable'},resumeTarget:{route:'/novels/:id/edit',novelId:'novel-stable',stage:'chapter'},provider:'provider-original',model:'model-original',meta:{lane:'auto_director'},steps:[{key:'step-stable',label:'保存的中文步骤',status:'succeeded'}]};
const snapshot={policy:{mode:'run_until_gate',allowExpensiveReview:false,mayOverwriteUserContent:false}};
export async function render(locale,count=1){
 await setLocale(locale);const before=JSON.stringify({task,snapshot});const noop=()=>{};const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
 const wrap=node=>renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);
 return {filter:wrap(<Filter kind="novel_workflow" status="failed" keyword="用户中文搜索" onlyAnomaly={false} sortMode="updated_desc" onKindChange={noop} onStatusChange={noop} onKeywordChange={noop} onOnlyAnomalyChange={noop} onSortModeChange={noop}/>),list:wrap(<List tasks={Array.from({length:count},(_,index)=>({...task,id:'task-'+index}))} selectedKind={null} selectedId={null} loading={false} onRetry={noop} onSelectTask={noop}/>),detail:wrap(<Detail task={task} loading={false} onRetryLoad={noop} isAutoDirectorTask={true} currentModelLabel="provider-original / model-original" noticeSeverity={getTaskNoticeSeverity(task)} noticeTitle={getTaskNoticeTitle(task)} failureIsQualityReminder={true} steps={task.steps} milestones={[{checkpointType:'character_setup_required',createdAt:'2026-11-30T00:00:00Z',summary:'保存的中文里程碑'}]}/>),summary:wrap(<Summary activeCount={1000} waitingActionCount={2} mustHandleCount={0} qualityReminderCount={1}/>),policy:wrap(<Policy taskId="task-stable" snapshot={snapshot}/>),page:wrap(<Page/>),tone:getTaskQueueTone(task),checkpoint:formatCheckpoint('chapter_batch_ready',task.executionScopeLabel),query:serializeListParams({kind:'novel_workflow',status:'failed',keyword:' 用户中文搜索 '}),unchanged:JSON.stringify({task,snapshot})===before};
}
` },
      bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      alias: { "@": path.join(root, "src") }, define: { "import.meta.env": "{}" }, outfile: output, logLevel: "silent",
      // Radix registers options in browser effects. Use the same declarative
      // select props with a native SSR control to inspect labels and stable values.
      plugins: [{ name: "native-select-ssr", setup(build) {
        build.onResolve({ filter: /SelectControl(?:\.[tj]sx?)?$/ }, args => ({ path: args.path, namespace: "native-select-ssr" }));
        build.onLoad({ filter: /.*/, namespace: "native-select-ssr" }, () => ({ contents: "import React from 'react';export default function NativeSelect(props){return <select {...props}/>;}", loader: "tsx", resolveDir: root }));
      } }],
    });
    const { render } = await import(pathToFileURL(output).href);
    const en = await render("en");
    assert.match(en.page, /Run records/);
    assert.match(en.filter, /aria-label="Filter by task type"/);
    assert.match(en.filter, /<option value="novel_workflow" selected="">Novel creation<\/option>/);
    assert.match(en.filter, /<option value="failed" selected="">Failed<\/option>/);
    assert.match(en.filter, /value="用户中文搜索"/);
    assert.match(en.list, /Showing 1 record\./);
    assert.match((await render("en", 2)).list, /Showing 2 records\./);
    assert.match(en.detail, /Open source page/);
    assert.match(en.detail, /href="\/novels\/novel-stable\/edit\?stage=chapter"/);
    assert.match(en.detail, /Quality reminder/);
    assert.doesNotMatch(en.detail, />(?:Continue|Retry|Cancel|Archive|Save policy)<\/button>/);
    for (const content of ["保存的中文任务标题", "保存的中文当前进度", "保存的中文步骤", "保存的中文里程碑", "模型原始中文质量提醒"]) assert.ok(en.detail.includes(content));
    assert.match(en.summary, /1,000/);
    assert.match(en.policy, /Continue to a checkpoint/);
    assert.match(en.policy, /<button[^>]*disabled=""[^>]*>Save policy<\/button>/);
    assert.equal(en.tone, "warning");
    assert.equal(en.checkpoint, "Automatic execution paused: 保存的中文章节范围");
    assert.equal(en.query, '{"kind":"novel_workflow","status":"failed","keyword":"用户中文搜索"}');
    assert.ok(en.unchanged);
    const zh = await render("zh-CN");
    assert.match(zh.page, /运行记录/);
    assert.match(zh.filter, /按任务类型筛选/);
    assert.match(zh.detail, /打开来源页面/);
    assert.match(zh.policy, /推进到检查点/);
    assert.equal(zh.query, en.query);
    assert.equal(zh.tone, en.tone);
    assert.ok(zh.unchanged);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
