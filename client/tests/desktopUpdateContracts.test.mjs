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
  const version=JSON.parse(read('../desktop/package.json')).version;
  const root=fileURLToPath(new URL('..',import.meta.url));
  const output=path.join(root,'tests',`.desktop-i18n-${process.pid}-${Date.now()}.mjs`);
    const {build}=createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin:{resolveDir:root,loader:'ts',contents:`
import {setLocale} from './src/i18n';
import {getDesktopUpdateBadgeLabel, getDesktopUpdaterHint, getDesktopUpdaterErrorToastKey, getDesktopUpdaterStatusLabel} from './src/components/layout/desktopUpdaterPresentation';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import AppVersionBadge from './src/components/layout/AppVersionBadge';
import DesktopUpdatePanel from './src/components/layout/DesktopUpdatePanel';
import {ReleaseNotesContent} from './src/components/layout/DesktopReleaseNotesDialog';
export {currentRelease} from './src/components/layout/desktopReleaseNotes';
import {CURRENT_DESKTOP_RELEASE_NOTES as notes} from './src/components/layout/desktopReleaseNotes';
function snapshot(overrides){return {status:'error',message:'',currentVersion:'0.9.1',availableVersion:null,progressPercent:null,bytesPerSecond:null,channel:'release',isPortable:false,isPackaged:true,isSupported:true,canInstall:false,updatedAt:'',lastCheckedAt:null,...overrides};}
export async function present(locale){
  await setLocale(locale);
  return {
    badge:renderToStaticMarkup(createElement(AppVersionBadge)),
    content:renderToStaticMarkup(createElement(ReleaseNotesContent)),
    credits:notes.credits,
    available:getDesktopUpdateBadgeLabel({status:'update-available'},'v0.8.7'),
    downloaded:getDesktopUpdateBadgeLabel({status:'downloaded'},'v0.8.7'),
    title:notes.title,summary:notes.summary,items:notes.items,version:notes.version,
    hintManifestMissing:getDesktopUpdaterHint(snapshot({errorCode:'manifest-missing'})),
    hintNetwork:getDesktopUpdaterHint(snapshot({errorCode:'network'})),
    hintUnknown:getDesktopUpdaterHint(snapshot({errorCode:'unknown'})),
    hintLegacy:getDesktopUpdaterHint(snapshot({})),
    hintNotAvailable:getDesktopUpdaterHint(snapshot({status:'not-available'})),
    statusNotAvailable:getDesktopUpdaterStatusLabel('not-available'),
    toastManifestMissing:getDesktopUpdaterErrorToastKey('manifest-missing'),
    toastNetwork:getDesktopUpdaterErrorToastKey('network'),
    toastUnknown:getDesktopUpdaterErrorToastKey('unknown'),
    toastLegacy:getDesktopUpdaterErrorToastKey(undefined),
    panelError:renderToStaticMarkup(createElement(DesktopUpdatePanel,{updater:snapshot({errorCode:'manifest-missing'})})),
    panelCurrent:renderToStaticMarkup(createElement(DesktopUpdatePanel,{updater:snapshot({status:'not-available'})})),
  };
}
`},bundle:true,jsx:'automatic',platform:'node',format:'esm',packages:'external',alias:{'@':path.join(root,'src')},define:{'import.meta.env':JSON.stringify({VITE_APP_VERSION:version})},loader:{'.md':'text'},outfile:output,logLevel:'silent'});
    const {present,currentRelease}=await import(pathToFileURL(output).href);
    const chinese=await present('zh-CN');
    const english=await present('en');
    assert.equal(chinese.available,'立即更新');
    assert.equal(english.available,'Update now');
    assert.equal(chinese.downloaded,'重启安装');
    assert.equal(english.downloaded,'Restart and install');
    assert.equal(chinese.title,'本次更新介绍');
    assert.equal(english.title,'About this update');
    assert.match(chinese.hintManifestMissing,/更新清单/);
    assert.match(english.hintManifestMissing,/update manifest/i);
    assert.match(chinese.hintNetwork,/无法连接更新服务器/);
    assert.match(english.hintNetwork,/Unable to reach the update server/i);
    assert.match(chinese.hintUnknown,/未能完成版本检查或更新下载/);
    assert.match(english.hintUnknown,/Unable to complete the update check or download/i);
    assert.match(chinese.hintLegacy,/确认网络连接后重试/);
    assert.match(english.hintLegacy,/Check your network connection/i);
    assert.match(chinese.hintNotAvailable,/暂无适用于此设备的可用更新/);
    assert.doesNotMatch(chinese.hintNotAvailable,/最新完整版本|符合此更新通道的最新版本/);
    assert.match(english.hintNotAvailable,/No update is currently available for this device/i);
    assert.doesNotMatch(english.hintNotAvailable,/up to date|latest complete version/i);
    assert.equal(chinese.statusNotAvailable,'暂无更新');
    assert.equal(english.statusNotAvailable,'No updates');
    assert.equal(chinese.toastManifestMissing,'updateManifestMissing');
    assert.equal(chinese.toastNetwork,'updateNetworkFailed');
    assert.equal(chinese.toastUnknown,'updateFailed');
    assert.equal(chinese.toastLegacy,'updateFailed');
    assert.match(chinese.panelError,/前往 GitHub Releases 下载/);
    assert.match(english.panelError,/Download from GitHub Releases/);
    assert.doesNotMatch(chinese.panelCurrent,/前往 GitHub Releases 下载/);
    assert.doesNotMatch(english.panelCurrent,/Download from GitHub Releases/);
    assert.equal(chinese.version,version);
    assert.equal(english.version,chinese.version);
    assert.match(chinese.badge,/aria-haspopup="dialog"/);
    assert.ok(chinese.badge.includes('本次更新介绍 v'+version));
    assert.ok(!chinese.badge.includes('桌面版'));
    assert.match(read('src/components/layout/DesktopUpdateDialog.tsx'),/<ReleaseNotesContent \/>/);
    const sample = ['### 2026-01-01 · v1.0.0','First','#### 致谢','- [@old](https://github.com/old)',
      '### 2026-01-01 · v1.0.1','Second','#### 新增','- change','#### 致谢','- @new PR #42',
      '#### 修复','- fix','### 2026-01-02','- unrelated'].join('\r\n');
    const result=currentRelease(sample,'1.0.1');
    assert.deepEqual(result.items,['change','fix']);
    assert.equal(result.summary,'Second');
    assert.deepEqual(result.credits,['@new PR #42']);
    assert.deepEqual(currentRelease(sample,'1.0.0').credits,['@old']);
    assert.deepEqual(currentRelease(sample,'1.0.2').credits,[]);
    if (version === '0.9.5') {
      assert.match(chinese.content, /感谢每一位/);
      assert.match(chinese.content, /@ZeratulZh.*#485.*#486/);
    }
    if (chinese.credits.length) {
      assert.match(chinese.content,/>致谢</);
      assert.match(english.content,/>Acknowledgements</);
      for (const credit of chinese.credits) {
        assert.ok(chinese.content.includes(credit.match(/@[a-zA-Z0-9-]+/)?.[0] ?? credit));
        assert.ok(!chinese.items.includes(credit));
      }
    }
    assert.deepEqual(english.items,chinese.items);
  }finally{if(fs.existsSync(output))fs.unlinkSync(output);}
});
