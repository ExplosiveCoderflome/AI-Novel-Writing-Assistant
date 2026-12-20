import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

test('locale preference defaults safely when saved data or storage is unavailable', async () => {
  const {readPreferredLocale} = await import('../src/i18n/locale.ts');
  assert.equal(readPreferredLocale({getItem: () => 'en'}), 'en');
  assert.equal(readPreferredLocale({getItem: () => 'EN'}), 'en');
  for (const value of [null, '', 'fr', '{broken}', 'zh-CN']) {
    assert.equal(readPreferredLocale({getItem: () => value}), 'zh-CN');
  }
  assert.equal(readPreferredLocale({getItem() { throw new Error('blocked storage'); }}), 'zh-CN');
});

test('saving the UI locale touches only its own preference and tolerates blocked writes', async () => {
  const {persistLocale} = await import('../src/i18n/locale.ts');
  const saved = new Map([['ai-novel.theme.preference', 'existing-theme']]);
  persistLocale('en', {setItem: (key, value) => saved.set(key, value)});
  assert.equal(saved.get('ai-novel.ui.locale'), 'en');
  assert.equal(saved.get('ai-novel.theme.preference'), 'existing-theme');
  assert.doesNotThrow(() => persistLocale('en', {setItem() { throw new Error('quota'); }}));
});

test('desktop language is a startup fallback and explicit renderer preferences take precedence', async t => {
  const {readPreferredLocale} = await import('../src/i18n/locale.ts');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const desktop = {__AI_NOVEL_RUNTIME__: {mode:'desktop',uiLocale:'en'},localStorage:{getItem:()=>null}};
  Object.defineProperty(globalThis, 'window', {configurable:true,value:desktop});
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'window',previous);else delete globalThis.window;});
  assert.equal(readPreferredLocale(), 'en');
  desktop.localStorage.getItem=()=>'zh-CN';
  assert.equal(readPreferredLocale(), 'zh-CN');
  desktop.localStorage.getItem=()=>'unsupported';
  assert.equal(readPreferredLocale(), 'zh-CN');
  Object.defineProperty(desktop,'localStorage',{get(){throw Error('blocked');}});
  assert.equal(readPreferredLocale(), 'en');
});

test('desktop synchronization follows language changes and a missing or failing bridge cannot block the UI', async t => {
  const {setLocale,getLocale} = await import('../src/i18n/index.ts');
  const previous = Object.getOwnPropertyDescriptor(globalThis,'window');const calls=[];
  const desktop={__AI_NOVEL_RUNTIME__:{mode:'desktop'},__AI_NOVEL_DESKTOP__:{setUiLocale:async locale=>{calls.push(locale);throw Error('read-only preference');}}};
  Object.defineProperty(globalThis,'window',{configurable:true,value:desktop});
  t.after(async()=>{if(previous)Object.defineProperty(globalThis,'window',previous);else delete globalThis.window;await setLocale('zh-CN');});
  await setLocale('en');assert.equal(getLocale(),'en');
  await setLocale('zh-CN');assert.equal(getLocale(),'zh-CN');
  assert.deepEqual(calls,['en','zh-CN']);
  desktop.__AI_NOVEL_DESKTOP__={};
  await setLocale('en');assert.equal(getLocale(),'en');
});

test('switching locale updates display metadata and the next non-component translation', async t => {
  const {i18n, setLocale, getLocale} = await import('../src/i18n/index.ts');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const saved = new Map();
  const document = {documentElement: {lang: ''}, title: ''};
  Object.defineProperty(globalThis, 'window', {configurable: true, value: {localStorage: {setItem: (k, v) => saved.set(k, v)}}});
  Object.defineProperty(globalThis, 'document', {configurable: true, value: document});
  t.after(async () => {
    await setLocale('zh-CN');
    for (const [key, descriptor] of [['window', originalWindow], ['document', originalDocument]]) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  await setLocale('en');
  assert.equal(getLocale(), 'en');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(document.title, 'AI Novel Writing Workspace | Biz Novel Studio');
  assert.equal(saved.get('ai-novel.ui.locale'), 'en');
  assert.equal(i18n.t('networkUnavailable', {ns: 'errors'}), 'Unable to connect. Check your network and try again.');
  await setLocale('zh-CN');
  assert.equal(document.documentElement.lang, 'zh-CN');
  assert.equal(i18n.t('novels', {ns: 'navigation'}), '小说列表');
});

test('a blocked localStorage getter cannot prevent an in-memory language change', async t => {
  const {setLocale, getLocale} = await import('../src/i18n/index.ts');
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {configurable: true, value: {get localStorage() { throw new Error('disabled'); }}});
  t.after(async () => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else delete globalThis.window;
    await setLocale('zh-CN');
  });
  await setLocale('en');
  assert.equal(getLocale(), 'en');
});

test('the configured runtime falls back to a Chinese message missing from English', async t => {
  const {i18n, setLocale} = await import('../src/i18n/index.ts');
  i18n.addResource('zh-CN', 'errors', 'migrationFixture', '保留可读提示');
  t.after(async () => {
    delete i18n.getResourceBundle('zh-CN', 'errors').migrationFixture;
    await setLocale('zh-CN');
  });
  await setLocale('en');
  assert.equal(i18n.t('migrationFixture', {ns: 'errors'}), '保留可读提示');
});

test('bundled languages cover the same messages and their own plural categories', async () => {
  const {resources} = await import('../src/i18n/resources.ts');
  const flatten = (value, prefix = '') => Object.entries(value).flatMap(([key, text]) =>
    typeof text === 'string' ? [[`${prefix}${key}`, text]] : flatten(text, `${prefix}${key}.`));
  const catalogs = Object.fromEntries(Object.entries(resources).map(([locale, resource]) => [locale, new Map(flatten(resource))]));
  const pluralSuffix = /_(zero|one|two|few|many|other)$/;
  const pluralBases = new Set(Object.values(catalogs).flatMap(catalog => [...catalog.keys()].filter(key => key.endsWith('_other')).map(key => key.slice(0, -6))));
  const semanticKey = key => {
    const base = key.replace(pluralSuffix, '');
    return pluralBases.has(base) ? base : key;
  };
  const grouped = catalog => {
    const groups = new Map();
    for (const [key, text] of catalog) {
      const identity = semanticKey(key);
      const entries = groups.get(identity) ?? [];
      entries.push([key, text]);
      groups.set(identity, entries);
    }
    return groups;
  };
  const chinese = grouped(catalogs['zh-CN']);
  const params = value => [...value.matchAll(/{{\s*([^},]+)[^}]*}}/g)].map(m => m[1].trim()).sort();
  for (const [locale, catalog] of Object.entries(catalogs)) {
    const groups = grouped(catalog);
    assert.deepEqual([...groups.keys()].sort(), [...chinese.keys()].sort(), `${locale} message identities`);
    for (const [key, entries] of groups) {
      const reference = chinese.get(key)[0][1];
      for (const [variant, text] of entries) {
        assert.ok(text.trim(), `${locale}:${variant} must have a readable value`);
        assert.deepEqual(params(text), params(reference), `${locale}:${variant} interpolation parameters`);
      }
      // A nonplural Chinese sentence can use one base key. Explicit plural groups
      // must cover the categories used by their own language, not another locale.
      if (pluralBases.has(key) && entries.some(([variant]) => variant !== key)) {
        for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
          assert.ok(catalog.has(`${key}_${category}`), `${locale}:${key} needs the ${category} plural form`);
        }
      }
    }
  }
});

test('formatters follow the explicit UI locale and keep invalid dates readable', async t => {
  const {setLocale, formatNumber, formatDateTime} = await import('../src/i18n/index.ts');
  t.after(() => setLocale('zh-CN'));
  await setLocale('en');
  assert.equal(formatNumber(12345.6), '12,345.6');
  assert.equal(formatDateTime('2026-11-30T09:00:00Z', {year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC'}), 'November 30, 2026');
  assert.equal(formatDateTime('not-a-date'), 'Unknown time');
  await setLocale('zh-CN');
  assert.equal(formatDateTime('2026-11-30T09:00:00Z', {year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC'}), '2026年11月30日');
});

test('HTML startup uses the bundled English preference before React is mounted', async () => {
  const {createStartupLocaleScript} = await import('../src/i18n/bootstrap.ts');
  const nodes = {startupTitle: {textContent: ''}, startupDescription: {textContent: ''}};
  const document = {documentElement: {lang: ''}, title: '', querySelectorAll: () => Object.entries(nodes).map(([key, node]) => ({getAttribute: () => key, set textContent(value) { node.textContent = value; }}))};
  vm.runInNewContext(createStartupLocaleScript(), {document, localStorage: {getItem: () => 'en'}});
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(document.title, 'AI Novel Writing Workspace | Biz Novel Studio');
  assert.equal(nodes.startupTitle.textContent, 'Loading your writing workspace');
  assert.equal(nodes.startupDescription.textContent, 'Your workspace will open when the interface and local writing service are ready.');
});

test('HTML startup remains readable when browser storage is disabled', async () => {
  const {createStartupLocaleScript} = await import('../src/i18n/bootstrap.ts');
  const document = {documentElement: {lang: ''}, title: '', querySelectorAll: () => []};
  vm.runInNewContext(createStartupLocaleScript(), {document, get localStorage() { throw new Error('blocked'); }});
  assert.equal(document.documentElement.lang, 'zh-CN');
  assert.equal(document.title, 'AI 小说创作工作台 | Biz Novel Studio');
});

test('HTML startup uses the native desktop preference with the same renderer override order', async () => {
  const {createStartupLocaleScript} = await import('../src/i18n/bootstrap.ts');
  const document={documentElement:{lang:''},title:'',querySelectorAll:()=>[]};
  const window={__AI_NOVEL_RUNTIME__:{mode:'desktop',uiLocale:'en'}};
  vm.runInNewContext(createStartupLocaleScript(),{document,window,localStorage:{getItem:()=>null}});
  assert.equal(document.documentElement.lang,'en');
  vm.runInNewContext(createStartupLocaleScript(),{document,window,localStorage:{getItem:()=>'zh-CN'}});
  assert.equal(document.documentElement.lang,'zh-CN');
  vm.runInNewContext(createStartupLocaleScript(),{document,window,get localStorage(){throw Error('blocked');}});
  assert.equal(document.documentElement.lang,'en');
});

test('display interpolation keeps nullable JSX values empty and refuses rich content coercion',async()=>{
  const {toUiText}=await import('../src/i18n/index.ts');
  assert.equal(toUiText(null),'');
  assert.equal(toUiText(undefined),'');
  assert.equal(toUiText(false),'');
  assert.equal(toUiText(false,'template'),'false');
  assert.equal(toUiText(4),4);
  assert.equal(toUiText('原有正文'),'原有正文');
  assert.throws(()=>toUiText({type:'p',content:'正文'}),/primitive/i);
});

test('first-launch system locale detection protects Chinese environments and prioritizes saved preferences', async t => {
  const {resolveSystemLocale, readPreferredLocale} = await import('../src/i18n/locale.ts');
  for (const list of [
    ['zh-CN'],
    ['zh-CN', 'en-US'],
    ['zh-Hans-CN', 'en'],
    ['zh-TW'],
    ['zh-HK'],
    ['zh_CN.UTF-8'],
    ['ja-JP', 'zh-CN'],
    [],
    null,
    ['C'],
    ['POSIX'],
    ['C.UTF-8'],
  ]) {
    assert.equal(resolveSystemLocale(list), 'zh-CN', JSON.stringify(list));
  }
  for (const list of [
    ['en-US'],
    ['en-GB', 'en'],
    ['en_US.UTF-8'],
    ['en-US', 'zh-CN'],
    ['fr-FR'],
    ['ja-JP'],
    ['de-DE', 'en-US'],
  ]) {
    assert.equal(resolveSystemLocale(list), 'en', JSON.stringify(list));
  }

  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const browser = {
    navigator: {languages: ['en-US', 'en'], language: 'en-US'},
    localStorage: {getItem: () => null},
  };
  Object.defineProperty(globalThis, 'window', {configurable: true, value: browser});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  });

  // First launch in English browser picks English automatically.
  assert.equal(readPreferredLocale(), 'en');
  // Explicit saved Chinese preference always overrides an English browser.
  browser.localStorage.getItem = () => 'zh-CN';
  assert.equal(readPreferredLocale(), 'zh-CN');
  // First launch in Chinese browser (even with English secondary) stays Chinese.
  browser.localStorage.getItem = () => null;
  browser.navigator = {languages: ['zh-CN', 'en-US'], language: 'zh-CN'};
  assert.equal(readPreferredLocale(), 'zh-CN');
  browser.navigator = {languages: ['zh-TW'], language: 'zh-TW'};
  assert.equal(readPreferredLocale(), 'zh-CN');
});

test('HTML startup detects browser language on first launch without overriding saved preferences', async () => {
  const {createStartupLocaleScript} = await import('../src/i18n/bootstrap.ts');
  const run = (env) => {
    const document = {documentElement: {lang: ''}, title: '', querySelectorAll: () => []};
    vm.runInNewContext(createStartupLocaleScript(), {document, ...env});
    return document.documentElement.lang;
  };
  assert.equal(run({window: {navigator: {languages: ['en-US']}}, localStorage: {getItem: () => null}}), 'en');
  assert.equal(run({window: {navigator: {languages: ['zh-CN', 'en-US']}}, localStorage: {getItem: () => null}}), 'zh-CN');
  assert.equal(run({window: {navigator: {languages: ['zh-HK']}}, localStorage: {getItem: () => null}}), 'zh-CN');
  assert.equal(run({window: {navigator: {languages: ['en-US']}}, localStorage: {getItem: () => 'zh-CN'}}), 'zh-CN');
  assert.equal(run({window: {navigator: {languages: ['zh-CN']}}, localStorage: {getItem: () => 'en'}}), 'en');
});
