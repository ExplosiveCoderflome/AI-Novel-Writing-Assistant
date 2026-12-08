import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath, pathToFileURL} from "node:url";

test("short-story handoff keeps the agreed idea and reference without offering long-novel controls", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.book-opening-handoff-${process.pid}.mjs`);
  const {build} = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({stdin: {resolveDir: root, loader: "tsx", contents: `
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setLocale,i18n} from './src/i18n';
import {BookOpeningBriefPanel,buildShortStoryCreationHref} from './src/pages/directorNext/openingAgent/BookOpeningBriefPanel';
import CreationStudio from './src/pages/creationStudio/CreationStudioPage';
const brief={narrativeForm:'short_story',workingTitle:'明日小店',alternateTitles:[],logline:'修表匠保留最后的选择',positioning:'完整短篇，5 章以内',sellingPoint:'温暖的告别',coreConflict:'最后一次校准',protagonistPath:'作出选择',endingDirection:'共进晚饭',hookStrategy:'',first30ChapterPromise:'不应显示的长篇承诺',toneKeywords:[],estimatedChapterCount:null,writingLanguage:'zh-CN',worldSetupMode:'skip',runMode:'stage_review',referenceBookAnalysisId:'ref-A',referenceBookTitle:'参考书',referenceCarryoverSummary:'学习悬念与节奏'};
export async function render(locale,closenessMode){await setLocale(locale);brief.referenceClosenessMode=closenessMode;const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
client.setQueryData(['short-story-reference','ref-A'],{data:{id:'ref-A',documentId:'doc-A',documentTitle:'参考书',status:'succeeded',sections:[]}});
const wrap=(node,url='/')=>renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}>{node}</MemoryRouter></QueryClientProvider>);
const props={brief,readyToLaunch:true,missingNotes:[],launchedNovelId:null,launchedTitle:null,isBusy:false,isLaunching:false,onLaunch:()=>{throw Error('short stories cannot launch a director');}};
const href=buildShortStoryCreationHref(brief,'我选的书名','只要完整短篇，5 章以内');
return {href,panel:wrap(<BookOpeningBriefPanel {...props}/>),
 empty:wrap(<BookOpeningBriefPanel {...props} brief={null} hasConversation otherSession={{sessionId:'other',title:'另一场故事'}}/>),
 creation:wrap(<CreationStudio/>,href),mismatch:wrap(<CreationStudio/>,href+'&sourceDocumentId=wrong'),
 unavailable:i18n.t('referenceUnavailableMessage',{ns:'creationStudio'}),
 detached:buildShortStoryCreationHref({...brief,referenceBookAnalysisId:null},'无参考')};}
`}, bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      alias: {"@": path.join(root, "src")}, define: {"import.meta.env": "{}"},
      loader: {".webp": "dataurl", ".css": "empty"}, outfile: output, logLevel: "silent"});
    const {render} = await import(pathToFileURL(output).href);
    for (const locale of ["en", "zh-CN"]) for (const mode of ["structure_only", "same_genre_skeleton"]) {
      const result = await render(locale, mode);
      const params = new URL(result.href, "http://local").searchParams;
      assert.equal(params.get("form"), "short_story");
      assert.equal(params.get("bookAnalysisId"), "ref-A");
      assert.equal(params.get("referenceClosenessMode"), mode);
      assert.equal(params.has("referenceMode"), false);
      assert.equal(params.get("writingLanguage"), "zh-CN");
      assert.match(params.get("idea"), /我选的书名/);
      assert.match(params.get("idea"), /5 章以内/);
      assert.match(result.creation, /我选的书名/);
      assert.match(result.creation, /参考书/);
      assert.ok(!result.creation.includes(result.unavailable), "an analysis-only handoff resolves its document from the loaded analysis");
      assert.ok(result.mismatch.includes(result.unavailable), "an explicit mismatched document remains invalid");
      assert.doesNotMatch(result.panel, /不应显示的长篇承诺|30 chapters|30 章|进入导演台|Start Book/);
      assert.match(result.panel, locale === "en" ? /Continue in Short Story Creation/ : /转到短篇创作/);
      assert.match(result.empty, /opening-chat\?sessionId=other/);
      assert.doesNotMatch(result.detached, /bookAnalysisId|referenceClosenessMode|referenceMode/);
    }
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
