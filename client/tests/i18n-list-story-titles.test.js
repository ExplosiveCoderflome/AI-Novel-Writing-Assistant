import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

test("book entry, short-story text and title actions preserve content and stable routes across UI languages", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.i18n-list-story-titles-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: { resolveDir: root, loader: "tsx", contents: `
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter,Routes,Route} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setLocale} from './src/i18n';import {NovelListHeader} from './src/pages/novels/components/list/NovelListHeader';import {NovelShelfCard,NovelContinueCard} from './src/pages/novels/components/list/NovelShelfCard';import {NovelListPagination} from './src/pages/novels/components/list/NovelListPagination';import {buildNovelListSummary,getProjectAssetRows,isNovelInContinueSection} from './src/pages/novels/components/list/novelListViewModel';import ShortStory from './src/pages/shortStory/ShortStoryStudioPage';import Suggestions from './src/pages/titles/components/TitleSuggestionList';
const novel={id:'novel-stable',title:'用户中文书名',description:'用户中文简介',status:'draft',narrativeForm:'long_novel',creationExperience:'simple',workspaceSourceRoute:'/lab/director/novel-stable',updatedAt:'2026-11-30T00:00:00Z',_count:{chapters:80,characters:0},bookProgress:{writtenChapters:3,targetChapters:80,director:null},latestAutoDirectorTask:null};
const story={novel:{id:'story-stable',title:'用户中文短篇'},intent:{understanding:'模型原始中文创作方向',direction:{premise:'用户中文故事前提'}},production:{status:'succeeded',progress:1,recoveryAction:null},segments:[{id:'segment-stable',content:'用户中文正文',version:1}],continuousContent:'用户中文正文',plan:{qualityDebt:[]}};
const suggestion={title:'模型原始中文标题',reason:'模型原始中文推荐理由',angle:'模型原始中文命名方向',style:'suspense',clickRate:88};const cachedSummary=buildNovelListSummary([novel]);
export async function render(locale){await setLocale(locale);const noop=()=>{};const before=JSON.stringify({novel,story,suggestion});const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});client.setQueryData(['short-story','story-stable'],{data:story});const wrap=node=>renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);return {
 header:wrap(<NovelListHeader page={1} totalPages={2} totalNovels={1000} recoveryCandidateCount={1} summary={cachedSummary} onOpenRecovery={noop} view="workbench" onViewChange={noop}/>),
 card:wrap(<NovelShelfCard novel={novel} onManageCover={noop} onDownload={noop} onDelete={noop}/>),
 continueCard:wrap(<NovelContinueCard novel={novel} onDownload={noop} onDelete={noop}/>),
 shelfStates:['draft','published'].flatMap(status=>[false,true].map(withCover=>({status,withCover,html:wrap(<NovelShelfCard novel={{...novel,status,primaryCover:withCover?{url:'/cover.png'}:null}} onDownload={noop} onDelete={noop}/>)}))),
 emptyProgress:[undefined,{...novel.bookProgress,writtenChapters:0}].map(bookProgress=>wrap(<NovelShelfCard novel={{...novel,bookProgress}} onDownload={noop} onDelete={noop}/>)),
 shortStoryStates:['failed','cancelled','running','queued','waiting_approval'].flatMap(status=>[false,true].map(completed=>{const item={...novel,narrativeForm:'short_story',workspaceSourceRoute:null,latestCreationStudioTask:{status,progress:0,pendingManualRecovery:true},bookProgress:{writtenChapters:0,targetChapters:null,director:null,writtenWords:18721,shortStoryCompleted:completed}};return {status,completed,eligible:isNovelInContinueSection(item),html:wrap(<NovelContinueCard novel={item} onDownload={noop} onDelete={noop}/>),shelf:wrap(<NovelShelfCard novel={item} onDownload={noop} onDelete={noop}/>)};})),
 pagination:wrap(<NovelListPagination page={1} totalPages={2} isFetching={false} onPageChange={noop}/>),
 storyActual:renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/novels/story-stable/story']}><Routes><Route path="/novels/:id/story" element={<ShortStory/>}/></Routes></MemoryRouter></QueryClientProvider>),
 copy:wrap(<Suggestions suggestions={[suggestion]} primaryActionLabel="Copy title" primaryActionKind="copy" onPrimaryAction={noop} onCopy={noop}/>),
 custom:wrap(<Suggestions suggestions={[suggestion]} primaryActionLabel="Apply to project" primaryActionKind="custom" onPrimaryAction={noop} onCopy={noop}/>),
 assets:getProjectAssetRows({...novel,narrativeForm:'short_story',targetWordCount:1000}),unchanged:JSON.stringify({novel,story,suggestion})===before};}
` },
      bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      alias: { "@": path.join(root, "src") }, define: { "import.meta.env": "{}" }, loader: { ".webp": "dataurl", ".css": "empty" }, outfile: output, logLevel: "silent",
    });
    const { render } = await import(pathToFileURL(output).href);
    const en = await render("en");
    assert.match(en.header, /Novel workspace/);
    assert.match(en.header, /Start with AI Auto Director/);
    assert.match(en.header, /1,000/);
    assert.match(en.card, /href="\/lab\/director\/novel-stable"/);
    assert.match(en.card, /用户中文书名/);
    assert.match(en.card, /3 chapters written/);
    assert.match(en.continueCard, /3 chapters written/);
    for (const { status, html } of en.shelfStates) {
      assert.match(html, /3 chapters written/);
      assert.doesNotMatch(html, /80 chapters written/);
      assert.match(html, new RegExp(status === "published" ? "\\bPublished\\b" : "\\bDraft\\b"));
    }
    for (const html of en.emptyProgress) assert.doesNotMatch(html, /chapters? written/);
    for (const item of en.shortStoryStates) {
      assert.match(item.html, /18,721 characters written/);
      assert.match(item.shelf, /18,721 characters written/);
      assert.equal(item.eligible, !item.completed);
      if (item.completed) {
        assert.match(item.html, /100%/);
        assert.doesNotMatch(item.html, /Needs recovery|(?:^|\D)0%|Resume writing/);
      }
    }
    assert.match(en.storyActual, /Complete draft/);
    assert.match(en.storyActual, /6 characters/);
    assert.match(en.storyActual, /用户中文正文/);
    assert.match(en.storyActual, /模型原始中文创作方向/);
    assert.match(en.copy, /Suspense/);
    assert.match(en.copy, /模型原始中文标题/);
    assert.equal((en.copy.match(/<button/g) ?? []).length, 1);
    assert.equal((en.custom.match(/<button/g) ?? []).length, 2);
    assert.match(en.custom, />Copy<\/button>/);
    assert.match(en.assets.find(row => row.label === "Target").value, /1,000 characters/);
    assert.ok(en.unchanged);
    const zh = await render("zh-CN");
    assert.match(zh.header, /小说工作台/);
    assert.match(zh.card, /已写 3 章/);
    assert.match(zh.continueCard, /已写 3 章/);
    for (const { status, html } of zh.shelfStates) {
      assert.match(html, /已写 3 章/);
      assert.doesNotMatch(html, /已写 80 章/);
      assert.match(html, status === "published" ? /已发布/ : /草稿/);
    }
    for (const html of zh.emptyProgress) assert.doesNotMatch(html, /已写 \d+ 章/);
    for (const item of zh.shortStoryStates.filter(item => item.completed)) {
      assert.match(item.html, /已写 18,721 字/);
      assert.match(item.html, /100%/);
      assert.doesNotMatch(item.html, /待恢复/);
    }
    assert.match(zh.storyActual, /完整成稿/);
    assert.match(zh.copy, /悬念感/);
    assert.ok(zh.unchanged);
  } finally { if (fs.existsSync(output)) fs.unlinkSync(output); }
});
