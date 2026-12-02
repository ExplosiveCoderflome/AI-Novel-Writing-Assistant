import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("desktop updates retain version facts and localize actions and release headings", async () => {
  const notesDialog = read("src/components/layout/DesktopReleaseNotesDialog.tsx");
  const navbar = read("src/components/layout/Navbar.tsx");
  assert.match(notesDialog, /localStorage/);
  assert.match(notesDialog, /SEEN_PREFIX/);
  assert.match(navbar, /DesktopReleaseNotesDialog/);
  const root=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(root,'tests',`.desktop-i18n-${process.pid}-${Date.now()}.mjs`);
  const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin:{resolveDir:root,loader:'ts',contents:`
import {setLocale} from './src/i18n';
import {getDesktopUpdateBadgeLabel} from './src/components/layout/desktopUpdaterPresentation';
import {CURRENT_DESKTOP_RELEASE_NOTES as notes} from './src/components/layout/desktopReleaseNotes';
export async function present(locale){await setLocale(locale);return {available:getDesktopUpdateBadgeLabel({status:'update-available'},'v0.8.7'),downloaded:getDesktopUpdateBadgeLabel({status:'downloaded'},'v0.8.7'),title:notes.title,summary:notes.summary,items:notes.items,version:notes.version};}
`},bundle:true,platform:'node',format:'esm',packages:'external',alias:{'@':path.join(root,'src')},define:{'import.meta.env':'{}'},loader:{'.md':'text'},outfile:output,logLevel:'silent'});
    const {present}=await import(pathToFileURL(output).href);
    const chinese=await present('zh-CN');
    const english=await present('en');
    assert.equal(chinese.available,'立即更新');
    assert.equal(english.available,'Update now');
    assert.equal(chinese.downloaded,'重启安装');
    assert.equal(english.downloaded,'Restart and install');
    assert.equal(chinese.title,'本次更新介绍');
    assert.equal(english.title,'About this update');
    assert.equal(english.version,chinese.version);
    assert.deepEqual(english.items,chinese.items);
  }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
