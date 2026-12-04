import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

test("comic character controls translate while prompts, appearance, assets and facts remain original", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.i18n-comic-characters-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: { resolveDir: root, loader: "tsx", contents: `
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {setLocale} from './src/i18n';import {CharactersPanel} from './src/pages/comic/project/CharactersPanel';
const character={id:'character-stable',projectId:'project-stable',name:'用户中文角色',gender:'female',persona:'用户中文人设',visualAnchor:JSON.stringify({description:'用户中文外貌',visualSpec:{faceShapeOverride:'用户中文脸型'}}),sheetData:JSON.stringify({status:'done',version:1,prompt:'用户中文图像提示词',assets:{expression:{status:'error',error:'模型原始中文诊断'}}})};
const assets=[{id:'asset-stable',characterId:character.id,projectId:character.projectId,name:'用户中文服装',description:'用户中文资产描述',assetType:'costume',imageData:JSON.stringify({status:'done'})}];const facts=[{id:'fact-stable',projectId:character.projectId,episodeOrder:1,category:'completed',text:'模型原始中文事实'}];
export async function render(locale){await setLocale(locale);const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});client.setQueryData(['comic','character-assets',character.id],assets);client.setQueryData(['comic','facts',character.projectId],facts);const before=JSON.stringify({character,assets,facts});const wrap=node=>renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);return {html:wrap(<CharactersPanel project={{id:character.projectId,characters:[character]}} provider='provider-stable'/>),empty:wrap(<CharactersPanel project={{id:'project-empty',characters:[]}} provider='provider-stable'/>),unchanged:before===JSON.stringify({character,assets,facts})};}
` },
      bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic", alias: { "@": path.join(root, "src") }, define: { "import.meta.env": "{}" }, outfile: output, logLevel: "silent",
      plugins: [{ name: "native-select-for-ssr", setup(builder) {
        builder.onLoad({filter:/components[\\/]common[\\/]SelectControl\.tsx$/},()=>({contents:"import React from 'react';export default function SelectControl({children,...props}){return <select {...props}>{children}</select>}",loader:"tsx"}));
      }}],
    });
    const { render } = await import(pathToFileURL(output).href);
    const en = await render("en");
    assert.match(en.html, /Character list/);
    assert.match(en.html, /1 character/);
    assert.match(en.html, /Character asset library/);
    assert.match(en.html, /Episode 1/);
    assert.match(en.html, /value="female" selected=""/);
    assert.match(en.html, /Female/);
    assert.match(en.html, /用户中文角色/);
    assert.match(en.html, /用户中文人设/);
    assert.match(en.html, /用户中文外貌/);
    assert.match(en.html, /用户中文脸型/);
    assert.match(en.html, /用户中文图像提示词/);
    assert.match(en.html, /用户中文服装/);
    assert.match(en.html, /用户中文资产描述/);
    assert.match(en.html, /模型原始中文事实/);
    assert.match(en.html, /模型原始中文诊断/);
    assert.match(en.empty, /No characters yet/);
    assert.ok(en.unchanged);
    const zh = await render("zh-CN");
    assert.match(zh.html, /角色列表/);
    assert.match(zh.empty, /暂无角色/);
    assert.ok(zh.unchanged);
    if (process.env.I18N_COMIC_SNAPSHOT) fs.writeFileSync(process.env.I18N_COMIC_SNAPSHOT, zh.html);
  } finally { if (fs.existsSync(output)) fs.unlinkSync(output); }
});
