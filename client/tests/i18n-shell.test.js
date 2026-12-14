import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';

test('language controls, appearance settings, and mobile navigation render the selected language', async () => {
  const clientDir = fileURLToPath(new URL('..', import.meta.url));
  const output = path.join(clientDir, 'tests', `.i18n-shell-${process.pid}-${Date.now()}.mjs`);
  const {build} = createRequire(import.meta.resolve('vite'))('esbuild');
  try {
    await build({stdin: {resolveDir: clientDir, loader: 'tsx', contents: `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {I18nextProvider} from 'react-i18next';
import {i18n,setLocale} from './src/i18n/index';
import LanguageSelect from './src/components/i18n/LanguageSelect';
import Appearance from './src/pages/settings/views/AppearanceSettingsPage';
import {ThemeProvider} from './src/components/theme/ThemeProvider';
import {MobileTerminal} from './src/mobile/terminal/MobileTerminal';
import DesktopBootstrapShell from './src/components/layout/DesktopBootstrapShell';
import LocalizedText from './src/components/i18n/LocalizedText';
export async function render(locale) {
 await setLocale(locale);
 const wrap = child => renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThemeProvider><MemoryRouter initialEntries={['/settings/appearance']}>{child}</MemoryRouter></ThemeProvider></I18nextProvider>);
 const snapshot={state:'launching',stage:'launching',title:'正在启动桌面工作区',detail:'准备本地服务',logDir:'',logFile:'',updatedAt:'',canRetry:false};
 const errorSnapshot={...snapshot,state:'error',stage:'error',canRetry:true};
 return {select:wrap(<LanguageSelect/>),appearance:wrap(<Appearance/>),mobile:wrap(<MobileTerminal/>),desktop:wrap(<DesktopBootstrapShell snapshot={snapshot}/>),desktopError:wrap(<DesktopBootstrapShell snapshot={errorSnapshot}/>),rich:wrap(<LocalizedText namespace="home" messageKey="cover" values={{title:<em>原有中文标题</em>}}/>),escaped:wrap(<LocalizedText namespace="home" messageKey="cover" values={{title:'<script>unsafe</script>'}}/>)};
}`}, bundle: true, platform: 'node', format: 'esm', packages: 'external', alias: {'@': path.join(clientDir, 'src')}, define: {'import.meta.env': '{}'}, loader: {'.webp': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl'}, outfile: output});
    const {render} = await import(pathToFileURL(output).href);
    const english = await render('en');
    assert.match(english.select, /role="combobox"[^>]*aria-label="Interface language"[\s\S]*>English</);
    assert.match(english.appearance, /Appearance and language/);
    assert.match(english.appearance, /Interface text size/);
    assert.match(english.appearance, /does not change your novels/);
    assert.match(english.appearance, /href="\/settings\/models"/);
    assert.match(english.appearance, /href="\/settings\/model-routes"/);
    assert.match(english.mobile, /Mobile navigation/);
    assert.match(english.mobile, /Open this tool on a computer/);
    assert.match(english.mobile, /role="combobox"/);
    assert.match(english.desktop, /Starting your writing workspace/);
    assert.match(english.desktop, /Preparing to start/);
    assert.match(english.desktopError, /Startup status/);
    assert.match(english.desktopError, /Restart application/);
    assert.match(english.rich, /Cover of <em>原有中文标题<\/em>/);
    assert.match(english.escaped, /&lt;script&gt;unsafe&lt;\/script&gt;/);
    assert.doesNotMatch(english.escaped, /<script>/);
    const chinese = await render('zh-CN');
    assert.match(chinese.select, /role="combobox"[^>]*aria-label="界面语言"[\s\S]*>简体中文</);
    assert.match(chinese.appearance, /外观与语言/);
    assert.match(chinese.appearance, /界面文字大小/);
    assert.match(chinese.mobile, /手机导航/);
    assert.match(chinese.rich, /《<em>原有中文标题<\/em>》封面/);
  } finally {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
