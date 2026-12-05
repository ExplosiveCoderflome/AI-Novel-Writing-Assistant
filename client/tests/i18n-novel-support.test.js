import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

test("novel title, usage and snapshot controls translate without changing creative content or counters", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.i18n-novel-support-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: { resolveDir: root, loader: "tsx", contents: `
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter,Routes,Route} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setLocale} from './src/i18n';import {queryKeys} from './src/api/queryKeys';import UsagePage from './src/pages/novelUsage/NovelUsagePage';import {InvocationDetail} from './src/pages/novelUsage/components/InvocationDetail';import VersionHistory from './src/pages/novels/components/VersionHistoryTab';import TitleWorkshop from './src/pages/novels/components/titleWorkshop/NovelTitleWorkshop';import QuickFill from './src/pages/novels/components/titleWorkshop/NovelCreateTitleQuickFill';import {createDefaultNovelBasicFormState} from './src/pages/novels/basicInfo';import {usageCoverageNotes,usageFiltersFromParams,usageStageLabel,formatUsageDuration} from './src/pages/novelUsage/presentation';
const summary={recordedCallCount:1,promptTokens:600,completionTokens:400,totalTokens:1000,cacheHitTokens:0,cacheMissTokens:600,unknownUsageCallCount:1,cacheReportedCallCount:0,failedCallCount:0,partialCallCount:1};
const chapter={id:'chapter-stable',order:1,title:'用户中文章节'};
const item={invocationId:'invoke-stable',chapterId:chapter.id,chapter,provider:'provider-stable',model:'model-stable',stage:'chapter_writer',status:'completed',startedAt:'2026-11-30T00:00:00Z',durationMs:1500,firstTokenMs:100,attemptNumber:1,structuredMode:null,promptTokens:600,completionTokens:400,totalTokens:1000,inputCache:{cacheUsageStatus:'reported',cacheHitTokens:0,cacheMissTokens:600}};
const data={novel:{id:'novel-stable',title:'用户中文书名'},summary,filteredSummary:summary,chapterBreakdown:[{...summary,chapterId:chapter.id,label:'第 1 章 · 用户中文章节'},{...summary,chapterId:null,label:'书级规划及未归属章节的调用'}],facets:{chapters:[chapter],stages:['chapter_writer'],providers:['provider-stable'],models:['model-stable']},items:[item],nextCursor:null,firstRecordedAt:item.startedAt,timing:{averageMs:1500,slowest:{invocationId:item.invocationId,durationMs:1500},chapters:[{chapterId:chapter.id,steps:[{stage:'chapter_writer',durationMs:1500}]}]}};
const detail={item,chain:[item],payload:{messages:[{role:'user',content:'用户中文提示词'}],response:'模型中文原始回答',parsed:{正文:'用户中文正文'},error:'上游原始中文诊断'}};
const snapshot={id:'snapshot-stable',label:'用户中文版本名',triggerType:'manual',createdAt:item.startedAt};const form={...createDefaultNovelBasicFormState(),title:'用户中文草稿标题',description:'用户中文创作简报'};
export async function render(locale){await setLocale(locale);const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});client.setQueryData(['novelInvocationUsage','novel-stable',{}],{pages:[{data}],pageParams:[undefined]});client.setQueryData(['novel-invocation','novel-stable','invoke-stable'],{data:detail});client.setQueryData(queryKeys.novels.snapshots('novel-stable'),{data:[snapshot]});const before=JSON.stringify({data,detail,snapshot,form});const wrap=node=>renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);return {
usage:renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/novels/novel-stable/ai-usage']}><Routes><Route path='/novels/:id/ai-usage' element={<UsagePage/>}/></Routes></MemoryRouter></QueryClientProvider>),detail:wrap(<InvocationDetail novelId='novel-stable' invocationId='invoke-stable' onJump={()=>{}}/>),versions:wrap(<VersionHistory novelId='novel-stable'/>),workshop:wrap(<TitleWorkshop novelId='novel-stable' currentTitle='用户中文书名' onApplyTitle={()=>{}}/>),quick:wrap(<QuickFill basicForm={form} onApplyTitle={()=>{}}/>),notes:usageCoverageNotes(summary),pluralNotes:usageCoverageNotes({...summary,unknownUsageCallCount:2,partialCallCount:2}),filters:usageFiltersFromParams(new URLSearchParams('chapterId=chapter-stable&stage=chapter_writer&provider=provider-stable&status=completed&invocation=ignored')),stage:usageStageLabel('未识别的原始阶段'),duration:formatUsageDuration(1500),unchanged:before===JSON.stringify({data,detail,snapshot,form})};}
` },
      bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic", alias: { "@": path.join(root, "src") }, define: { "import.meta.env": "{}" }, loader: { ".webp": "dataurl" }, outfile: output, logLevel: "silent",
      // Expose dialog/tab content to SSR without a portal or browser interaction.
      plugins: [{ name: "inline-dialog-and-tabs", setup(builder) {
        builder.onLoad({ filter: /components[\\/]ui[\\/](dialog|tabs)\.tsx$/ }, args => {
          const names = args.path.endsWith("dialog.tsx") ? ["Dialog", "DialogContent", "AppDialogContent", "DialogDescription", "DialogHeader", "DialogTitle", "DialogFooter", "DialogTrigger", "DialogClose"] : ["Tabs", "TabsList", "TabsTrigger", "TabsContent"];
          return { contents: `import React from 'react';${names.map(name => `export const ${name}=({children})=><div>{children}</div>;`).join("")}`, loader: "tsx" };
        });
      } }],
    });
    const { render } = await import(pathToFileURL(output).href);
    const en = await render("en");
    assert.match(en.usage, /AI usage and call history/);
    assert.match(en.usage, /Chapter 1 · 用户中文章节/);
    assert.match(en.usage, /Book planning and calls without a chapter/);
    assert.match(en.usage, /1,000/);
    assert.match(en.usage, /0 retries/);
    assert.match(en.usage, /Chapter writing/);
    assert.match(en.usage, /value="chapter_writer"/);
    assert.match(en.usage, /用户中文书名/);
    assert.match(en.usage, /href="\/lab\/director\/novel-stable"/);
    assert.match(en.detail, /Attempt chain \(1 attempt\)/);
    assert.match(en.detail, /用户中文提示词/);
    assert.match(en.detail, /模型中文原始回答/);
    assert.match(en.detail, /用户中文正文/);
    assert.match(en.detail, /上游原始中文诊断/);
    assert.match(en.versions, /Version history/);
    assert.match(en.versions, /Manual save/);
    assert.match(en.versions, /用户中文版本名/);
    assert.match(en.workshop, /Project title workshop/);
    assert.match(en.quick, /Quick title selection/);
    assert.match(en.quick, /用户中文创作简报/);
    assert.ok(en.notes.some(note => /1 call did not report/.test(note)));
    assert.ok(en.notes.some(note => /1 call returned only partially/.test(note)));
    assert.ok(en.pluralNotes.some(note => /2 calls did not report/.test(note)));
    assert.ok(en.pluralNotes.some(note => /2 calls returned only partially/.test(note)));
    assert.ok(en.versions.includes(new Date("2026-11-30T00:00:00Z").toLocaleString("en")));
    assert.equal(en.duration, "1.5 s");
    assert.equal(en.stage, "Creative stage");
    assert.deepEqual(en.filters, {chapterId:"chapter-stable",stage:"chapter_writer",provider:"provider-stable",status:"completed"});
    assert.ok(en.unchanged);
    const zh = await render("zh-CN");
    assert.match(zh.usage, /AI 用量与调用日志/);
    assert.match(zh.versions, /手动保存/);
    assert.match(zh.quick, /标题快速选填/);
    assert.ok(zh.unchanged);
  } finally { if (fs.existsSync(output)) fs.unlinkSync(output); }
});
