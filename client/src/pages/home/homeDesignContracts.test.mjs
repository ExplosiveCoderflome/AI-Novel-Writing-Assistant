import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath, pathToFileURL} from "node:url";

test("home hero renders the creation journey and the saved cover without changing chapter metrics", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const output = path.join(root, "tests", `.home-design-${process.pid}-${Date.now()}.mjs`);
  const {build} = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({stdin: {resolveDir: root, loader: "tsx", contents: `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {HomeNextActionPanel} from './src/pages/home/components/HomeNextActionPanel';
import {buildHomeNextAction,buildHomeMetrics} from './src/pages/home/homeViewModel';
import {setLocale} from './src/i18n';
export async function render(){
 await setLocale('zh-CN');
 const novel={id:'book',title:'保留作品名',narrativeForm:'long_novel',_count:{chapters:2,characters:1},primaryCover:{url:'https://example.com/saved-cover.png'}};
 return {html:renderToStaticMarkup(<MemoryRouter><HomeNextActionPanel action={buildHomeNextAction(novel)} primaryNovel={novel} renderNovelPrimaryAction={()=>null}/></MemoryRouter>),metrics:buildHomeMetrics({novels:[novel]})};
}`}, bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic", outfile: output, alias: {"@": path.join(root, "src")}, loader: {".webp": "dataurl"}, define: {"import.meta.env": "{}"}, logLevel: "silent"});
    const {render} = await import(pathToFileURL(output).href);
    const {html, metrics} = await render();
    assert.match(html, /继续你的故事/);
    assert.match(html, /整本创作旅程/);
    assert.match(html, /src="https:\/\/example.com\/saved-cover.png"/);
    assert.match(html, /保留作品名/);
    assert.equal(metrics.find(metric => metric.id === "chapters").value, 2);
  } finally {if (fs.existsSync(output)) fs.unlinkSync(output);}
});
